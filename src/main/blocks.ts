import { join } from 'node:path'
import { BLOCK_KINDS, TEAMS, type Block, type BlockKind, type Card, type Task, type TeamId } from '../shared/types'

/*
 * Bausteine der Marke: benannte, wiederverwendbare Teile aus Karten des Boards (Erzähler-Figur,
 * wiederkehrende Bewegung, Stil, Vorlage, Klang der Marke für Musik und Geräusche). Hier steht die reine Logik; gespeichert wird in board.json.
 */

import { BLOCK_LABEL } from '../shared/boardShared'
export { BLOCK_LABEL }
/** Teams, die die Liste der Bausteine bei jeder Aufgabe mitbekommen. */
export const BLOCK_TEAMS: TeamId[] = ['content', 'marketing', 'design', '3d']
export const MAX_BLOCK_CARDS = 24
/** Höchstzahl Referenzbilder aus Bausteinen je Bildauftrag. */
export const MAX_BLOCK_REFS = 6

export const isBlockKind = (v: unknown): v is BlockKind => BLOCK_KINDS.includes(v as BlockKind)
const isTeam = (v: unknown): v is TeamId => TEAMS.some((t) => t.id === v)
const line = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '')

/**
 * Legt einen Baustein an oder ändert einen vorhandenen. Unbekannte Karten fallen weg, Doppelte auch.
 * Gibt den Baustein oder einen Fehlersatz zurück.
 */
export function normalizeBlock(input: Partial<Block> | null | undefined, existing: Block | undefined, ctx: { id: () => string; now: string; cardExists: (id: string) => boolean }): Block | string {
  if (!input || typeof input !== 'object') return 'Der Baustein ist leer.'
  const name = input.name !== undefined ? line(input.name, 80) : (existing?.name ?? '')
  if (!name) return 'Der Baustein braucht einen Namen.'
  const kind = isBlockKind(input.kind) ? input.kind : existing?.kind
  if (!kind) return 'Unbekannte Art. Möglich sind Figur, Bewegung, Stil, Vorlage und Klang.'
  const cards = Array.isArray(input.cards) ? [...new Set(input.cards.filter((c): c is string => typeof c === 'string' && ctx.cardExists(c)))].slice(0, MAX_BLOCK_CARDS) : (existing?.cards ?? [])
  const teams = input.teams === 'alle' ? 'alle' : Array.isArray(input.teams) ? [...new Set(input.teams.filter(isTeam))] : (existing?.teams ?? 'alle')
  return {
    id: existing?.id ?? ctx.id(),
    name,
    kind,
    purpose: input.purpose !== undefined ? line(input.purpose, 240) : (existing?.purpose ?? ''),
    usage: input.usage !== undefined ? line(input.usage, 240) : (existing?.usage ?? ''),
    details: input.details !== undefined ? (typeof input.details === 'string' ? input.details.trim().slice(0, 4000) : '') : (existing?.details ?? ''),
    cards,
    teams: Array.isArray(teams) && teams.length === TEAMS.length ? 'alle' : teams,
    standard: typeof input.standard === 'boolean' ? input.standard : (existing?.standard ?? false),
    ...((typeof input.draft === 'boolean' ? input.draft : existing?.draft) ? { draft: true } : {}),
    createdAt: existing?.createdAt ?? ctx.now,
    updatedAt: ctx.now
  }
}

/** Bausteine, die ein Team benutzen darf: bestätigt, für das Team freigegeben, Standard zuerst. */
export function blocksFor(blocks: Block[], team: TeamId): Block[] {
  return blocks
    .filter((b) => !b.draft && (b.teams === 'alle' || b.teams.includes(team)))
    .sort((a, b) => Number(b.standard) - Number(a.standard) || a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name))
}

/**
 * Kurze Liste für die Nutzernachricht von Content, Marketing, Design und 3D: Name, Art, wofür. Kein Inhalt,
 * Einzelheiten holt der Agent mit baustein_get. Leer für andere Teams oder ohne Bausteine.
 */
export function blockBrief(blocks: Block[], team: TeamId, max = 12): string {
  if (!BLOCK_TEAMS.includes(team)) return ''
  const list = blocksFor(blocks, team)
  if (!list.length) return ''
  const rows = list.slice(0, max).map((b) => `- ${b.id} | ${BLOCK_LABEL[b.kind]} | ${b.name}${b.standard ? ' | Standard' : ''}${b.purpose ? ` | ${b.purpose}` : ''}`)
  if (list.length > max) rows.push(`- und ${list.length - max} weitere (baustein_get ohne id listet alle)`)
  return `Bausteine der Marke (Standard immer verwenden, die anderen wenn sie passen; bei einem Video-Brief gelten nur die Bausteine, die der Brief nennt; Einzelheiten mit baustein_get):\n${rows.join('\n')}`
}

/** Bilddatei einer Karte für Referenzen: das Bild selbst oder das Vorschaubild. */
export function cardImage(c: Card): string | undefined {
  if (c.kind === 'image' && c.asset) return c.asset
  return c.poster
}

/** Antwort für baustein_get: Beschreibung und Dateipfade der Karten. */
export function blockDetail(b: Block, card: (id: string) => Card | null, assets: string): string {
  const rows = b.cards.flatMap((id) => {
    const c = card(id)
    if (!c) return []
    const file = c.kind === 'image' || c.kind === 'video' || c.kind === 'model' ? c.asset : undefined
    const parts = [`${c.id} | ${c.kind} | ${c.title}`]
    if (file) parts.push(`Datei: ${join(assets, file)}`)
    if (c.poster) parts.push(`Vorschaubild: ${join(assets, c.poster)}`)
    if (c.url) parts.push(`Link: ${c.url}`)
    if (c.note) parts.push(`Notiz: ${c.note.slice(0, 200)}`)
    return [`- ${parts.join(' | ')}`]
  })
  return [
    `Baustein ${b.id}: ${b.name} (${BLOCK_LABEL[b.kind]}${b.standard ? ', Standard' : ''}${b.draft ? ', Entwurf' : ''})`,
    `Wofür: ${b.purpose || '–'}`,
    `So verwenden: ${b.usage || '–'}`,
    b.details ? `Beschreibung:\n${b.details}` : '',
    rows.length ? `Karten (Bilder mit Read ansehen):\n${rows.join('\n')}` : 'Karten: keine'
  ]
    .filter(Boolean)
    .join('\n')
}

/**
 * Referenzbilder aus Bausteinen für einen Bildauftrag: Bilder und Vorschaubilder der Karten, höchstens
 * MAX_BLOCK_REFS. Dazu ein Satz für den Prompt und ein Hinweis, was nicht als Bild mitgehen konnte.
 */
export function blockRefs(blocks: Block[], card: (id: string) => Card | null, assets: string, max = MAX_BLOCK_REFS): { files: string[]; prompt: string; skipped: number } {
  const files: string[] = []
  let skipped = 0
  for (const b of blocks)
    for (const id of b.cards) {
      const c = card(id)
      const img = c ? cardImage(c) : undefined
      const f = img ? join(assets, img) : undefined
      if (!f) skipped++
      else if (files.length >= max) skipped++
      else if (!files.includes(f)) files.push(f)
    }
  const prompt = blocks.map((b) => `Baustein „${b.name}“ (${BLOCK_LABEL[b.kind]}): ${[b.usage, b.details.slice(0, 600)].filter(Boolean).join(' ') || b.purpose}`).join('\n')
  return { files, prompt, skipped }
}

/** Merkt benutzte Bausteine an der Aufgabe. Gespeichert wird mit der nächsten Änderung der Aufgabe. */
export function noteBlocksUsed(task: Task | null, used: Block[]): void {
  if (!task || !used.length) return
  const list = [...(task.blocksUsed ?? [])]
  for (const b of used) if (!list.some((x) => x.id === b.id)) list.push({ id: b.id, name: b.name })
  task.blocksUsed = list
}
