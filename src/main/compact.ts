import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { renameWithRetry, writeFileAtomic } from './store'
import { ARCHIVE_DIR, type Vault, type VaultEntry } from './vault'

/**
 * Verdichtung des Gedächtnisses: Hat ein Team mehr als COMPACT_THRESHOLD Sitzungsnotizen, fasst ein Modell
 * die ältesten zu wenigen Faktennotizen zusammen. Die Originale wandern nach teams/<team>/archiv.
 * Gelöscht wird nichts. Der Dateiname und damit die Notiz-ID bleibt gleich, [[Verweise]] bleiben gültig.
 * Der Modellaufruf wird hineingereicht, alles andere ist ohne Modell testbar.
 */

/** Ab mehr als so vielen aktiven Sitzungsnotizen eines Teams wird verdichtet. */
export const COMPACT_THRESHOLD = 20
/** So viele der neuesten Sitzungsnotizen bleiben immer unverdichtet. */
export const COMPACT_KEEP = 10
/** Höchstens so viele Notizen je Lauf, damit der Auftrag an das Modell klein bleibt. */
export const COMPACT_BATCH = 20
/** Höchstens so viele Faktennotizen entstehen je Lauf. */
export const MAX_FACT_NOTES = 4
/** Schlagwort der Faktennotizen, die aus einer Verdichtung entstehen. */
export const COMPACT_TAG = 'verdichtet'

export const COMPACT_SYSTEM = [
  'Du verdichtest das Gedächtnis eines Teams von BaxOS. Du bekommst ältere Sitzungsnotizen, jede mit ihrer ID.',
  'Fasse das, was auch in Monaten noch nützlich ist, zu wenigen Faktennotizen zusammen: Entscheidungen, feste Angaben, bewährte Vorgehen, bekannte Probleme.',
  'Lass Einmaliges weg (wer wann was getan hat), ausser es ist eine bleibende Entscheidung. Keine Vermutungen.',
  'Antworte ausschließlich mit einem JSON-Objekt, ohne Text davor oder danach:',
  `{"fakten": [{"titel": string, "punkte": string[], "quellen": string[]}]}`,
  'Regeln:',
  `- höchstens ${MAX_FACT_NOTES} Einträge in fakten, nach Thema getrennt.`,
  '- titel: höchstens 6 Wörter.',
  '- punkte: je Eintrag 1 bis 10 kurze Aussagen.',
  '- quellen: die IDs der Sitzungsnotizen, aus denen die Punkte stammen.'
].join('\n')

export type CompactState = Record<string, string>

/** Läuft höchstens einmal je Team und Tag. */
export const compactDue = (state: CompactState, team: string, today: string): boolean => state[team] !== today

/** Aktive (nicht archivierte) Sitzungsnotizen eines Teams in teams/<team>/, die ältesten zuerst. */
export function sessionNotes(entries: VaultEntry[], team: string): VaultEntry[] {
  return entries
    .filter((e) => e.type === 'session' && e.team === team && !e.archived && e.rel.startsWith(`teams/${team}/`))
    .sort((a, b) => a.updated.localeCompare(b.updated) || a.rel.localeCompare(b.rel))
}

/** Welche Notizen verdichtet werden: erst ab mehr als threshold, die neuesten keep bleiben, höchstens batch. */
export function selectForCompaction<T>(sessions: T[], threshold = COMPACT_THRESHOLD, keep = COMPACT_KEEP, batch = COMPACT_BATCH): T[] {
  if (sessions.length <= threshold) return []
  return sessions.slice(0, Math.max(0, Math.min(sessions.length - keep, batch)))
}

export function compactPrompt(team: string, notes: Pick<VaultEntry, 'id' | 'body' | 'updated'>[]): string {
  return [`Team: ${team}`, ...notes.map((n) => `### ${n.id} (${n.updated})\n${n.body.trim().slice(0, 1500)}`)].join('\n\n')
}

export interface FactDraft {
  titel: string
  punkte: string[]
  quellen: string[]
}

/** Prüft die Antwort des Modells. null, wenn sie unbrauchbar ist; dann wird nichts verschoben. */
export function parseFacts(text: string, ids: string[]): FactDraft[] | null {
  const a = text.indexOf('{')
  const b = text.lastIndexOf('}')
  if (a < 0 || b <= a) return null
  let j: unknown
  try {
    j = JSON.parse(text.slice(a, b + 1))
  } catch {
    return null
  }
  const list = (j as { fakten?: unknown })?.fakten
  if (!Array.isArray(list)) return null
  const known = new Set(ids)
  const str = (v: unknown): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '')
  const out: FactDraft[] = []
  for (const f of list) {
    if (!f || typeof f !== 'object') continue
    const o = f as Record<string, unknown>
    const titel = str(o.titel).slice(0, 80)
    const punkte = (Array.isArray(o.punkte) ? o.punkte : []).map(str).filter(Boolean).slice(0, 10)
    const quellen = [...new Set((Array.isArray(o.quellen) ? o.quellen : []).map(str).filter((x) => known.has(x)))]
    if (titel && punkte.length) out.push({ titel, punkte, quellen })
    if (out.length >= MAX_FACT_NOTES) break
  }
  return out.length ? out : null
}

export function factNoteText(team: string, f: FactDraft, today: string, fallbackSources: string[]): string {
  const sources = f.quellen.length ? f.quellen : fallbackSources
  return [
    `---\ntype: fact\nteam: ${team}\ntags: [${COMPACT_TAG}]\nupdated: ${today}\n---`,
    `# ${f.titel}`,
    f.punkte.map((p) => `- ${p}`).join('\n'),
    `Zusammengefasst aus: ${sources.map((s) => `[[${s}]]`).join(' ')}`
  ].join('\n\n') + '\n'
}

/** Setzt die Archiv-Felder im Frontmatter. Vorhandene Felder bleiben, gleichnamige werden ersetzt. */
export function archivedText(text: string, today: string, summaryIds: string[]): string {
  const fields = [`archived: true`, `archived_on: ${today}`, summaryIds.length ? `summarized_in: [${summaryIds.join(', ')}]` : ''].filter(Boolean)
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text)
  if (!m) return `---\n${fields.join('\n')}\n---\n${text}`
  const kept = m[1].split(/\r?\n/).filter((l) => !/^(archived|archived_on|summarized_in)\s*:/.test(l))
  return `---\n${[...kept, ...fields].join('\n')}\n---\n${text.slice(m[0].length)}`
}

/**
 * Verschiebt eine Notiz ins Archiv ihres Teams und markiert sie im Frontmatter.
 * Erst umbenennen (ein Schritt), dann das Feld setzen: Bricht es dazwischen ab, erkennt der Vault die Notiz am Ordner.
 */
export function moveToArchive(vaultDir: string, rel: string, team: string, today: string, summaryIds: string[]): string {
  const dir = join(vaultDir, 'teams', team, ARCHIVE_DIR)
  mkdirSync(dir, { recursive: true })
  const target = join(dir, basename(rel))
  renameWithRetry(join(vaultDir, rel), target)
  writeFileAtomic(target, archivedText(readFileSync(target, 'utf8'), today, summaryIds))
  return `teams/${team}/${ARCHIVE_DIR}/${basename(rel)}`
}

export type CompactResult =
  | { status: 'nichts' }
  | { status: 'beschaeftigt' }
  | { status: 'fehler'; message: string }
  | { status: 'ok'; facts: string[]; archived: string[] }

export interface CompactOptions {
  vault: Vault
  team: string
  /** JJJJ-MM-TT */
  today: string
  /** Modellaufruf (Haiku): bekommt System und Auftrag, liefert den Antworttext. */
  summarize: (system: string, prompt: string) => Promise<string>
  /** true, solange das Team arbeitet. Dann wird nichts verändert. */
  isBusy: () => boolean
  threshold?: number
  keep?: number
  batch?: number
}

/** Verdichtet die ältesten Sitzungsnotizen eines Teams, falls nötig. Verändert nichts, wenn das Modell scheitert oder das Team arbeitet. */
export async function compactTeam(o: CompactOptions): Promise<CompactResult> {
  const { vault, team, today } = o
  vault.reload()
  const entries = vault.entries()
  const picked = selectForCompaction(sessionNotes(entries, team), o.threshold, o.keep, o.batch)
  if (!picked.length) return { status: 'nichts' }
  if (o.isBusy()) return { status: 'beschaeftigt' }

  // Nach einem Abbruch zwischen Faktennotiz und Verschieben: schon Zusammengefasstes nur noch verschieben.
  const covered = new Map<string, string[]>()
  for (const e of entries) {
    if (e.archived || e.type !== 'fact' || !e.tags.includes(COMPACT_TAG)) continue
    for (const l of e.links) covered.set(l, [...(covered.get(l) ?? []), e.id])
  }
  const open = picked.filter((p) => !covered.has(p.id))
  const archived: string[] = []
  const facts: string[] = []
  if (open.length) {
    let text: string
    try {
      text = await o.summarize(COMPACT_SYSTEM, compactPrompt(team, open))
    } catch (err) {
      return { status: 'fehler', message: err instanceof Error ? err.message : String(err) }
    }
    const drafts = parseFacts(text, open.map((p) => p.id))
    if (!drafts) return { status: 'fehler', message: 'Die Zusammenfassung war unbrauchbar. Es wurde nichts verschoben.' }
    if (o.isBusy()) return { status: 'beschaeftigt' }
    const ids = open.map((p) => p.id)
    for (const d of drafts) {
      const id = vault.write(`teams/${team}`, `fakten-${today}-${d.titel}`, factNoteText(team, d, today, ids))
      facts.push(id)
      for (const s of d.quellen.length ? d.quellen : ids) covered.set(s, [...(covered.get(s) ?? []), id])
    }
  }
  for (const p of picked) {
    if (!existsSync(join(vault.dir, p.rel))) continue
    moveToArchive(vault.dir, p.rel, team, today, covered.get(p.id) ?? facts)
    archived.push(p.id)
  }
  vault.reload()
  return { status: 'ok', facts, archived }
}
