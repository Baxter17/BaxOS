import { mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync, statSync } from 'node:fs'
import { join, relative, basename, sep } from 'node:path'
import type { Note, NoteMeta } from '../shared/types'

interface ParsedNote extends NoteMeta {
  body: string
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
      if (i > 0) meta[line.slice(0, i).trim()] = line.slice(i + 1).trim()
    }
  }
  const id = basename(relPath).replace(/\.md$/i, '')
  const heading = /^#\s+(.+)$/m.exec(body)
  const parts = relPath.split(/[\\/]/)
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
  return {
    id,
    title: meta.title || heading?.[1].trim() || id,
    type: meta.type || 'fact',
    team: meta.team || (parts[0] === 'teams' && parts[1] ? parts[1] : 'shared'),
    tags,
    links,
    excerpt,
    body
  }
}

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name.startsWith('.')) continue
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (name.toLowerCase().endsWith('.md')) out.push(p)
  }
  return out
}

export class Vault {
  private notes = new Map<string, ParsedNote>()

  constructor(readonly dir: string) {}

  /** Liest den Vault neu ein. Die Markdown-Dateien sind die einzige Quelle, der Index ist jederzeit neu aufbaubar. */
  reload(): void {
    this.notes.clear()
    if (!existsSync(this.dir)) return
    for (const file of walk(this.dir)) {
      const rel = relative(this.dir, file).split(sep).join('/')
      const note = parseNote(readFileSync(file, 'utf8'), rel)
      this.notes.set(note.id, note)
    }
  }

  private meta(n: ParsedNote): NoteMeta {
    const { body: _body, ...meta } = n
    return meta
  }

  list(): NoteMeta[] {
    return [...this.notes.values()].map((n) => this.meta(n)).sort((a, b) => a.title.localeCompare(b.title, 'de'))
  }

  search(query: string): NoteMeta[] {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
    if (!terms.length) return this.list()
    const scored: { n: ParsedNote; score: number }[] = []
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
    return { ...n, backlinks }
  }

  /** Kompakter Index für den System-Prompt: nur Titel und Kurztext, begrenzt auf maxChars. */
  indexText(team: string, maxChars = 4000): string {
    const lines: string[] = []
    let used = 0
    const ordered = this.list().sort((a, b) => Number(b.team === team) - Number(a.team === team))
    for (const n of ordered) {
      if (n.team !== team && n.team !== 'shared' && n.team !== 'core') continue
      const line = `- ${n.id} (${n.type}): ${n.excerpt.slice(0, 80)}`
      if (used + line.length > maxChars) break
      lines.push(line)
      used += line.length + 1
    }
    return lines.join('\n')
  }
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
    if (!existsSync(p)) writeFileSync(p, text, 'utf8')
  }
}
