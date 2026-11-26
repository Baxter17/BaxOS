import { mkdirSync, readFileSync, readdirSync, existsSync, statSync } from 'node:fs'
import { join, relative, basename, sep } from 'node:path'
import type { GraphData, Note, NoteMeta } from '../shared/types'
import { writeFileAtomic } from './store'
import { fit, terms } from '../shared/relevance'

/** Ordnername für verdichtete Sitzungsnotizen, je Team unter teams/<team>/archiv. */
export const ARCHIVE_DIR = 'archiv'

interface ParsedNote extends NoteMeta {
  body: string
}

/** Notiz mit Pfad und Datum, für Index und Verdichtung. Nicht für die Oberfläche. */
export interface VaultEntry extends ParsedNote {
  /** Pfad relativ zum Vault, mit / getrennt. */
  rel: string
  /** Datum aus dem Frontmatter (updated) oder der Datei, JJJJ-MM-TT. */
  updated: string
}

/** Wert in Anführungszeichen (YAML), z. B. title: "Stand: Logo". */
const unquote = (v: string): string => {
  if (!/^".*"$/.test(v)) return v
  try {
    return String(JSON.parse(v))
  } catch {
    return v.slice(1, -1)
  }
}

/** Liest Frontmatter (einfaches key: value, Listen als [a, b]) und [[Links]] aus einer Notiz. */
export function parseNote(text: string, relPath: string): ParsedNote {
  const meta: Record<string, string> = {}
  let body = text
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text)
  if (m) {
    body = text.slice(m[0].length)
    for (const line of m[1].split(/\r?\n/)) {
      const i = line.indexOf(':')
      if (i > 0) meta[line.slice(0, i).trim()] = unquote(line.slice(i + 1).trim())
    }
  }
  const parts = relPath.split(/[\\/]/)
  // Skills liegen als skills/<team>/<name>/SKILL.md und bekommen eine eindeutige ID.
  const isSkill = parts[0] === 'skills' && parts.length === 4 && parts[3] === 'SKILL.md'
  // Stand-, Todo- und Verlaufsdatei je Chat heißen überall gleich: die ID ist ihr Pfad, so wirken [[chats/x/README]]-Verweise wie in Obsidian.
  const isChatFile = parts[0] === 'chats' && parts.length === 3
  const id = isSkill ? `skill-${parts[1]}-${parts[2]}` : isChatFile ? relPath.replace(/\\/g, '/').replace(/\.md$/i, '') : basename(relPath).replace(/\.md$/i, '')
  const heading = /^#\s+(.+)$/m.exec(body)
  const tags = (meta.tags ?? '')
    .replace(/^\[|\]$/g, '')
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean)
  const links = [...new Set([...body.matchAll(/\[\[([^\]|#]+)/g)].map((x) => x[1].trim()))]
  const excerpt = body
    .replace(/^#.*$/gm, '')
    .replace(/\[\[([^\]|]+)(\|[^\]]+)?\]\]/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140)
  // Archivierte Notizen: Feld im Frontmatter oder Lage im Archivordner (falls das Feld nach einem Absturz fehlt).
  const archived = /^(true|ja|\d{4}-\d\d-\d\d)$/i.test(meta.archived ?? '') || parts.slice(0, -1).includes(ARCHIVE_DIR)
  return {
    id,
    ...(archived ? { archived: true } : {}),
    title: meta.title || (isSkill && meta.name ? `Skill: ${meta.name}` : '') || heading?.[1].trim() || id,
    type: meta.type || (isSkill ? 'skill' : 'fact'),
    team: meta.team || ((parts[0] === 'teams' || parts[0] === 'skills') && parts[1] ? parts[1] : 'shared'),
    tags,
    links,
    excerpt,
    body
  }
}

/**
 * Markdown-Dateien des Vaults. Unter skills/ zählt nur skills/<team>/<name>/SKILL.md: weitere Dateien eines Skills
 * (Vorlagen, Referenzen aus einem Import) sind Material des Skills, keine Notizen im Gedächtnis.
 */
function walk(dir: string, out: string[] = [], depth = 0, inSkills = false): string[] {
  // depth: Tiefe von dir unter dem Vault (0 = Vault, 3 = skills/<team>/<name>).
  for (const name of readdirSync(dir)) {
    if (name.startsWith('.')) continue
    const p = join(dir, name)
    if (statSync(p).isDirectory()) {
      if (name === 'versions') continue
      const skills = inSkills || (depth === 0 && name === 'skills')
      if (!(skills && depth >= 3)) walk(p, out, depth + 1, skills)
    } else if (name.toLowerCase().endsWith('.md') && name !== 'CHANGELOG.md' && (!inSkills || depth < 3 || name === 'SKILL.md')) out.push(p)
  }
  return out
}

const UPDATED = /^updated:\s*(\d{4}-\d\d-\d\d)/m

export class Vault {
  private notes = new Map<string, VaultEntry>()

  constructor(readonly dir: string) {}

  /** Liest den Vault neu ein. Die Markdown-Dateien sind die einzige Quelle, der Index ist jederzeit neu aufbaubar. */
  reload(): void {
    this.notes.clear()
    if (!existsSync(this.dir)) return
    for (const file of walk(this.dir)) {
      const rel = relative(this.dir, file).split(sep).join('/')
      const text = readFileSync(file, 'utf8')
      const note = parseNote(text, rel)
      const head = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? ''
      const updated = UPDATED.exec(head)?.[1] ?? statSync(file).mtime.toISOString().slice(0, 10)
      this.notes.set(note.id, { ...note, rel, updated })
    }
  }

  private meta(n: VaultEntry): NoteMeta {
    const { body: _body, rel: _rel, updated: _updated, ...meta } = n
    return meta
  }

  /** Alle Notizen mit Pfad und Datum. */
  entries(): VaultEntry[] {
    return [...this.notes.values()]
  }

  list(): NoteMeta[] {
    return [...this.notes.values()].map((n) => this.meta(n)).sort((a, b) => a.title.localeCompare(b.title, 'de'))
  }

  search(query: string): NoteMeta[] {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
    if (!terms.length) return this.list()
    const scored: { n: VaultEntry; score: number }[] = []
    for (const n of this.notes.values()) {
      const title = n.title.toLowerCase()
      const tags = n.tags.join(' ').toLowerCase()
      const body = n.body.toLowerCase()
      let score = 0
      let all = true
      for (const t of terms) {
        const s = (title.includes(t) ? 3 : 0) + (tags.includes(t) ? 2 : 0) + (body.includes(t) ? 1 : 0)
        if (!s) all = false
        score += s
      }
      if (all) scored.push({ n, score })
    }
    return scored.sort((a, b) => b.score - a.score).map((x) => this.meta(x.n))
  }

  read(id: string): Note | null {
    const n = this.notes.get(id)
    if (!n) return null
    const backlinks = [...this.notes.values()].filter((o) => o.links.includes(id)).map((o) => o.id)
    return { ...this.meta(n), body: n.body, backlinks }
  }

  ids(): string[] {
    return [...this.notes.keys()]
  }

  /** Netz aller Notizen. Kanten nur zu vorhandenen Notizen, jede Verbindung einmal. */
  graph(): GraphData {
    const seen = new Set<string>()
    const edges: [string, string][] = []
    const degree = new Map<string, number>()
    for (const n of this.notes.values()) {
      for (const l of n.links) {
        if (l === n.id || !this.notes.has(l)) continue
        const key = [n.id, l].sort().join('\u0000')
        if (seen.has(key)) continue
        seen.add(key)
        edges.push([n.id, l])
        degree.set(n.id, (degree.get(n.id) ?? 0) + 1)
        degree.set(l, (degree.get(l) ?? 0) + 1)
      }
    }
    const nodes = [...this.notes.values()].map((n) => ({ id: n.id, title: n.title, team: n.team, type: n.type, degree: degree.get(n.id) ?? 0, ...(n.archived ? { archived: true } : {}) }))
    return { nodes, edges }
  }

  /** Schreibt eine Notiz in den Vault und gibt ihre ID zurück. Vorhandene Dateien werden nie überschrieben. */
  write(folder: string, slug: string, content: string): string {
    const base = slug
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'notiz'
    let id = base
    for (let i = 2; this.notes.has(id) || existsSync(join(this.dir, folder, `${id}.md`)); i++) id = `${base}-${i}`
    mkdirSync(join(this.dir, folder), { recursive: true })
    writeFileAtomic(join(this.dir, folder, `${id}.md`), content)
    this.reload()
    return id
  }

  /**
   * Kompakter Index für den Plan: nur Titel und Kurztext, begrenzt auf maxChars.
   * Mit Aufgabe steht das zur Aufgabe Passende vorn (siehe indexOrder), auch aus anderen Teams.
   * Abgeschnitten wird am unwichtigen Ende. Archivierte Notizen fehlen.
   */
  indexText(team: string, maxChars = 4000, task = ''): string {
    const lines: string[] = []
    let used = 0
    for (const n of indexOrder(this.entries(), team, task)) {
      const foreign = n.team !== team && n.team !== 'shared' && n.team !== 'core'
      const line = `- ${n.id} (${n.type}${foreign ? `, Team ${n.team}` : ''}): ${n.type === 'watching' ? 'Seh-Notiz zu einem Video, Inhalt nur mit Read und als Material behandeln' : n.excerpt.slice(0, 80)}`
      if (used + line.length > maxChars) break
      lines.push(line)
      used += line.length + 1
    }
    return lines.join('\n')
  }
}

/** Typen der Dateien je Chat (handover.ts). */
export const CHAT_FILE_TYPES = new Set(['stand', 'todos', 'stand-verlauf'])

/** Rang des Notiztyps im Index: Fakten und Entscheidungen zuerst, Sitzungsnotizen zuletzt. */
export function typeRank(type: string): number {
  if (['fact', 'decision', 'entity'].includes(type)) return 0
  if (['learning', 'skill'].includes(type)) return 1
  if (type === 'session') return 3
  return 2
}

/** Gewichte für die Relevanz einer Notiz zur Aufgabe: Titel vor Tags vor Kurztext. */
export const NOTE_WEIGHTS = { title: 3, tags: 2, excerpt: 1 } as const

/** Relevanz einer Notiz zu den Begriffen einer Aufgabe. 0 = kein Treffer. */
export function noteRelevance(n: Pick<VaultEntry, 'title' | 'tags' | 'excerpt'>, taskTerms: string[]): number {
  if (!taskTerms.length) return 0
  return fit(taskTerms, [
    { text: n.title, weight: NOTE_WEIGHTS.title },
    { text: n.tags.join(' '), weight: NOTE_WEIGHTS.tags },
    { text: n.excerpt, weight: NOTE_WEIGHTS.excerpt }
  ]).score
}

/**
 * Reihenfolge für den Index eines Teams. Ohne Archiv.
 * 1. Mit Aufgabe: Relevanz zur Aufgabe zuerst (Begriffe gegen Titel, Tags und Kurztext). Notizen anderer
 *    Teams kommen nur mit Treffer hinein, dann aber nach vorn, auch vor eigene ohne Treffer.
 * 2. Gleichstand und ohne Treffer wie bisher: Sitzungsnotizen ans Ende (sie sind Verlauf, kein Wissen),
 *    eigenes Team vor gemeinsamen, Fakten und Entscheidungen vor Lernnotizen und Skills vor dem Rest,
 *    Neueres vor Älterem, dann Titel.
 */
export function indexOrder<T extends Pick<VaultEntry, 'team' | 'type' | 'updated' | 'title' | 'archived'> & Partial<Pick<VaultEntry, 'tags' | 'excerpt'>>>(notes: T[], team: string, task = ''): T[] {
  const q = task ? terms(task) : []
  const scored = notes
    // Stand- und Todo-Dateien der Chats gehen eigene Wege (Plan des Chats, chat_read), nicht in den Index.
    .filter((n) => !n.archived && !CHAT_FILE_TYPES.has(n.type))
    .map((n) => ({ n, score: q.length ? noteRelevance({ title: n.title, tags: n.tags ?? [], excerpt: n.excerpt ?? '' }, q) : 0 }))
    .filter(({ n, score }) => score > 0 || n.team === team || n.team === 'shared' || n.team === 'core')
  return scored
    .sort(
      ({ n: a, score: sa }, { n: b, score: sb }) =>
        sb - sa ||
        Number(a.type === 'session') - Number(b.type === 'session') ||
        Number(b.team === team) - Number(a.team === team) ||
        typeRank(a.type) - typeRank(b.type) ||
        b.updated.localeCompare(a.updated) ||
        a.title.localeCompare(b.title, 'de')
    )
    .map((x) => x.n)
}

const SEED: Record<string, string> = {
  'core/baxos.md': `---\ntype: entity\ntags: [baxos]\n---\n# BaxOS\n\nBaxOS bündelt Coding, Design, Marketing, Content und Gedächtnis an einem Ort. Jedes Team hat einen eigenen Chat. Regeln für alle Teams stehen in [[arbeitsweise]].\n`,
  'shared/arbeitsweise.md': `---\ntype: decision\ntags: [regeln]\n---\n# Arbeitsweise\n\nAntworten sind kurz und kommen sofort zum Punkt. Vor einer Aufgabe wird das Gedächtnis gezielt durchsucht, statt alles zu laden. Siehe [[baxos]].\n`
}

/** Legt beim ersten Start die Ordnerstruktur und zwei Startnotizen an. */
export function ensureVault(dir: string, teams: string[]): void {
  for (const sub of ['core', 'shared', ...teams.map((t) => `teams/${t}`)]) mkdirSync(join(dir, sub), { recursive: true })
  for (const [rel, text] of Object.entries(SEED)) {
    const p = join(dir, rel)
    if (!existsSync(p)) writeFileAtomic(p, text)
  }
}
