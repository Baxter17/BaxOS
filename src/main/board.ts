import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isObject, readJson, writeFileAtomic, writeJson } from './store'
import { CATEGORIES, type Artifact, type ArtifactKind, type ArtifactView, type Card, type Category, type TeamId } from '../shared/types'

const IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif'])
const ARTIFACT_EXT: Record<ArtifactKind, string> = { html: 'html', markdown: 'md', text: 'txt' }
export const ASSET_NAME = /^[a-f0-9]{16}\.[a-z0-9]{2,5}$/

export const isCategory = (v: unknown): v is Category => CATEGORIES.includes(v as Category)

const cleanTags = (tags: unknown): string[] =>
  Array.isArray(tags) ? [...new Set(tags.filter((t): t is string => typeof t === 'string').map((t) => t.trim().toLowerCase()).filter(Boolean))].slice(0, 6) : []

interface Store {
  cards: Card[]
  artifacts: Artifact[]
}

/**
 * Referenz-Board: Karten und Artifacts in board.json, Dateien nach Inhalt benannt im Asset-Ordner.
 * Gleicher Inhalt wird nur einmal gespeichert, Artifact-Versionen werden nie überschrieben.
 */
export class Board {
  private store: Store = { cards: [], artifacts: [] }
  private readonly file: string
  readonly assets: string

  constructor(root: string) {
    this.file = join(root, 'board.json')
    this.assets = join(root, 'assets')
    mkdirSync(this.assets, { recursive: true })
    // Beschädigte Datei: wird gesichert, leer starten, die Assets bleiben liegen.
    this.store = readJson<Store>(this.file, this.store, { valid: (v): v is Store => isObject(v) && Array.isArray(v.cards) && Array.isArray(v.artifacts) })
  }

  private save(): void {
    writeJson(this.file, this.store)
  }

  private id(): string {
    return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`
  }

  private putAsset(data: Buffer | string, ext: string): string {
    const name = `${createHash('sha256').update(data).digest('hex').slice(0, 16)}.${ext}`
    const p = join(this.assets, name)
    if (!existsSync(p)) writeFileAtomic(p, data)
    return name
  }

  private add(card: Omit<Card, 'id' | 'createdAt'>): Card {
    const full: Card = { ...card, id: this.id(), createdAt: new Date().toISOString() }
    this.store.cards.push(full)
    this.save()
    return full
  }

  cards(query = '', category = ''): Card[] {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
    return this.store.cards
      .filter((c) => !c.archived && (!category || (category === 'Zu prüfen' ? c.review : c.category === category)))
      .filter((c) => {
        const hay = `${c.title} ${c.note} ${c.tags.join(' ')} ${c.text ?? ''} ${c.url ?? ''}`.toLowerCase()
        return terms.every((t) => hay.includes(t))
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }

  card(id: string): Card | null {
    return this.store.cards.find((c) => c.id === id && !c.archived) ?? null
  }

  addText(title: string, text: string, source: Card['source'], opts: { team?: TeamId; category?: Category; tags?: string[] } = {}): Card {
    return this.add({ kind: 'text', title: title.trim().slice(0, 120) || 'Notiz', note: '', text, category: opts.category ?? 'Sonstiges', tags: cleanTags(opts.tags), source, team: opts.team, review: !opts.category })
  }

  /** Nur http(s)-Links. Gibt null zurück, wenn die Adresse nicht gültig ist. */
  addUrl(url: string, source: Card['source'], opts: { title?: string; team?: TeamId; category?: Category; tags?: string[] } = {}): Card | null {
    let u: URL
    try {
      u = new URL(url.trim())
    } catch {
      return null
    }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null
    const existing = this.store.cards.find((c) => !c.archived && c.url === u.href)
    if (existing) return existing
    return this.add({ kind: 'url', title: opts.title?.trim().slice(0, 120) || u.hostname + (u.pathname.length > 1 ? u.pathname : ''), note: '', url: u.href, category: opts.category ?? 'Sonstiges', tags: cleanTags(opts.tags), source, team: opts.team, review: !opts.category })
  }

  /** Nimmt gängige Bildformate an. Dasselbe Bild ergibt keine zweite Karte. */
  addImage(name: string, data: Buffer, source: Card['source'], opts: { title?: string; note?: string; category?: Category; tags?: string[]; team?: TeamId } = {}): Card | null {
    const ext = (name.split('.').pop() ?? '').toLowerCase()
    if (!IMAGE_EXT.has(ext) || data.length === 0) return null
    const asset = this.putAsset(data, ext)
    const existing = this.store.cards.find((c) => !c.archived && c.asset === asset)
    if (existing) return existing
    const title = opts.title?.trim().slice(0, 120) || name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim().slice(0, 120) || 'Bild'
    return this.add({ kind: 'image', title, note: (opts.note ?? '').slice(0, 2000), asset, category: opts.category ?? 'Sonstiges', tags: cleanTags(opts.tags), source, team: opts.team, review: !opts.category })
  }

  update(id: string, patch: Partial<Pick<Card, 'title' | 'note' | 'category' | 'tags' | 'review'>>): Card | null {
    const c = this.card(id)
    if (!c) return null
    if (typeof patch.title === 'string' && patch.title.trim()) c.title = patch.title.trim().slice(0, 120)
    if (typeof patch.note === 'string') c.note = patch.note.slice(0, 2000)
    if (patch.tags) c.tags = cleanTags(patch.tags)
    if (isCategory(patch.category)) {
      c.category = patch.category
      c.review = false
    }
    if (typeof patch.review === 'boolean') c.review = patch.review
    const a = c.artifactId ? this.store.artifacts.find((x) => x.id === c.artifactId) : null
    if (a) a.title = c.title
    this.save()
    return c
  }

  /** Karten werden nur ausgeblendet. Dateien und Versionen bleiben erhalten. */
  remove(id: string): void {
    const c = this.card(id)
    if (!c) return
    c.archived = true
    this.save()
  }

  saveArtifact(title: string, kind: ArtifactKind, content: string, opts: { team?: TeamId; category?: Category } = {}): { artifact: Artifact; card: Card } {
    const artifact: Artifact = { id: this.id(), title: title.trim().slice(0, 120) || 'Artifact', kind, team: opts.team, cardId: '', versions: [{ n: 1, file: this.putAsset(content, ARTIFACT_EXT[kind]), at: new Date().toISOString() }] }
    this.store.artifacts.push(artifact)
    const card = this.add({ kind: 'artifact', title: artifact.title, note: '', artifactId: artifact.id, category: opts.category ?? 'Sonstiges', tags: [], source: 'agent', team: opts.team, review: !opts.category })
    artifact.cardId = card.id
    this.save()
    return { artifact, card }
  }

  /** Neue Version. Unveränderter Inhalt erzeugt keine neue Version. */
  addVersion(artifactId: string, content: string): Artifact | null {
    const a = this.store.artifacts.find((x) => x.id === artifactId)
    if (!a) return null
    const file = this.putAsset(content, ARTIFACT_EXT[a.kind])
    if (a.versions[a.versions.length - 1].file !== file) {
      a.versions.push({ n: a.versions.length + 1, file, at: new Date().toISOString() })
      this.save()
    }
    return a
  }

  artifact(id: string, version?: number): ArtifactView | null {
    const a = this.store.artifacts.find((x) => x.id === id)
    if (!a) return null
    const v = a.versions.find((x) => x.n === version) ?? a.versions[a.versions.length - 1]
    const p = join(this.assets, v.file)
    return { artifact: a, version: v.n, content: existsSync(p) ? readFileSync(p, 'utf8') : '' }
  }

  /** Antworten für die Agent-Werkzeuge, immer als kurzer Text. */
  tool(method: string, p: Record<string, unknown>, team: TeamId): { text: string; changed?: Card } {
    const str = (k: string): string => (typeof p[k] === 'string' ? (p[k] as string) : '')
    const category = isCategory(p.kategorie) ? p.kategorie : undefined
    if (method === 'board_search') {
      const hits = this.cards(str('suche'), category ?? '').slice(0, 12)
      if (!hits.length) return { text: 'Keine Karten gefunden.' }
      return { text: hits.map((c) => `${c.id} | ${c.kind} | ${c.category} | ${c.title}${c.tags.length ? ` | ${c.tags.join(', ')}` : ''}${c.note ? ` | ${c.note.slice(0, 80)}` : ''}`).join('\n') }
    }
    if (method === 'board_get') {
      const c = this.card(str('id'))
      if (!c) return { text: 'Karte nicht gefunden.' }
      const head = `Titel: ${c.title}\nArt: ${c.kind}\nKategorie: ${c.category}\nTags: ${c.tags.join(', ') || '–'}\nNotiz: ${c.note || '–'}`
      if (c.kind === 'image') return { text: `${head}\nBilddatei: ${join(this.assets, c.asset!)}` }
      if (c.kind === 'url') return { text: `${head}\nLink: ${c.url}` }
      if (c.kind === 'artifact') {
        const v = this.artifact(c.artifactId!)
        return { text: `${head}\nArtifact-ID: ${c.artifactId} (Version ${v?.version})\n\n${(v?.content ?? '').slice(0, 8000)}` }
      }
      return { text: `${head}\n\n${(c.text ?? '').slice(0, 8000)}` }
    }
    if (method === 'board_add') {
      const opts = { team, category, tags: cleanTags(p.tags), title: str('titel') }
      const card = p.art === 'url' ? this.addUrl(str('inhalt'), 'agent', opts) : this.addText(str('titel'), str('inhalt'), 'agent', opts)
      return card ? { text: `Abgelegt als Karte ${card.id}.`, changed: card } : { text: 'Die URL ist ungültig. Nichts abgelegt.' }
    }
    if (method === 'artifact_save') {
      const kind = p.art === 'html' || p.art === 'markdown' ? p.art : 'text'
      if (!str('inhalt').trim()) return { text: 'Der Inhalt ist leer. Nichts gespeichert.' }
      const { artifact, card } = this.saveArtifact(str('titel'), kind, str('inhalt'), { team, category })
      return { text: `Gespeichert als Artifact ${artifact.id}, Version 1.`, changed: card }
    }
    if (method === 'artifact_update') {
      const a = str('inhalt').trim() ? this.addVersion(str('id'), str('inhalt')) : null
      if (!a) return { text: 'Artifact nicht gefunden oder Inhalt leer.' }
      return { text: `Artifact ${a.id} ist jetzt bei Version ${a.versions.length}.`, changed: this.card(a.cardId) ?? undefined }
    }
    return { text: 'Unbekanntes Werkzeug.' }
  }
}
