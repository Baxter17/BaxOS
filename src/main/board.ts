import { createHash } from 'node:crypto'
import { createReadStream, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { copyFile, open, rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { isObject, readJson, writeFileAtomic, writeJson } from './store'
import { CATEGORIES, TEAMS, type Artifact, type ArtifactKind, type ArtifactView, type Block, type Card, type Category, type TeamId, type VideoHerkunft } from '../shared/types'
import { BLOCK_LABEL, blockDetail, blocksFor, isBlockKind, normalizeBlock } from './blocks'
import { checkMedia, imageSize, isAnimated, KNOWN_EXT, linkOrigin, MEDIA_LIMIT_TEXT, MEDIA_MAX, ratioOf, READ_WHOLE_MAX, sniffMedia, type MediaKind } from './media'
import { istMedium, MEDIEN_QUELLEN } from '../shared/boardShared'

const KIND_NAME: Record<MediaKind, string> = { image: 'kein Bild', video: 'kein Video', model: 'kein 3D-Modell' }

/** Was Thomas selbst sammelt, landet zuerst im Eingang. 'cloud' = vom Handy über den Cloud-Eingang. */
const INBOX_SOURCES = new Set<Card['source']>(['drop', 'paste', 'url', 'cloud'])
const ARTIFACT_EXT: Record<ArtifactKind, string> = { html: 'html', markdown: 'md', text: 'txt' }
export const ASSET_NAME = /^[a-f0-9]{16}\.[a-z0-9]{2,5}$/

export const isCategory = (v: unknown): v is Category => CATEGORIES.includes(v as Category)

const cleanTags = (tags: unknown): string[] =>
  Array.isArray(tags) ? [...new Set(tags.filter((t): t is string => typeof t === 'string').map((t) => t.trim().toLowerCase()).filter(Boolean))].slice(0, 6) : []

export interface FileOpts {
  title?: string
  note?: string
  category?: Category
  tags?: string[]
  team?: TeamId
  only?: MediaKind
  poster?: Buffer
  ratio?: number
  url?: string
  origin?: string
}

interface Store {
  cards: Card[]
  artifacts: Artifact[]
  /** Fehlt in Board-Dateien vor Version 0.13. */
  blocks?: Block[]
}

/**
 * Referenz-Board: Karten und Artifacts in board.json, Dateien nach Inhalt benannt im Asset-Ordner.
 * Gleicher Inhalt wird nur einmal gespeichert, Artifact-Versionen werden nie überschrieben.
 */
/** Lesegröße von board_get. Längere Texte kommen in Stücken, damit ein langer Video-Brief nicht abgeschnitten wird. */
export const BOARD_STUECK = 8000

/** Ein Stück Text ab Zeichen ab, mit Hinweis, wie es weitergeht. */
export function stueck(text: string, ab: unknown): string {
  const start = typeof ab === 'number' && Number.isInteger(ab) && ab > 0 ? Math.min(ab, text.length) : 0
  const ende = Math.min(text.length, start + BOARD_STUECK)
  const teil = text.slice(start, ende)
  const vorn = start > 0 ? `[Zeichen ${start} bis ${ende} von ${text.length}]\n` : ''
  return ende < text.length ? `${vorn}${teil}\n\n[gekürzt: noch ${text.length - ende} Zeichen, weiter mit ab: ${ende}]` : `${vorn}${teil}`
}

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
    // Ältere Dateien kennen keine Bausteine; Unlesbares an dieser Stelle wird verworfen, die Karten bleiben.
    if (this.store.blocks !== undefined && !Array.isArray(this.store.blocks)) delete this.store.blocks
    if (this.store.blocks) this.store.blocks = this.store.blocks.filter((b) => isObject(b) && typeof b.id === 'string' && typeof b.name === 'string' && isBlockKind(b.kind) && Array.isArray(b.cards))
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

  /** MEDIEN: Sammelt Thomas selbst, was schon als Medium da ist (gleiche Datei, gleicher Link), wird es eine Referenz. */
  private alsReferenz(c: Card, source: Card['source']): Card {
    if (!istMedium(c) || MEDIEN_QUELLEN.includes(source)) return c
    c.referenz = true
    this.save()
    return c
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
        const hay = `${c.title} ${c.note} ${c.tags.join(' ')} ${c.text ?? ''} ${c.url ?? ''} ${c.origin ?? ''}`.toLowerCase()
        return terms.every((t) => hay.includes(t))
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }

  card(id: string): Card | null {
    return this.store.cards.find((c) => c.id === id && !c.archived) ?? null
  }

  /** Karte über ihre ID oder, bei Artifacts, über die Artifact-ID (Agents verwechseln beide leicht). */
  cardOrArtifact(id: string): Card | null {
    return this.card(id) ?? this.store.cards.find((c) => !c.archived && c.kind === 'artifact' && c.artifactId === id) ?? null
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
    if (existing) return this.alsReferenz(existing, source)
    const origin = linkOrigin(u.href)
    return this.add({ kind: 'url', title: opts.title?.trim().slice(0, 120) || u.hostname + (u.pathname.length > 1 ? u.pathname : ''), note: '', url: u.href, category: opts.category ?? 'Sonstiges', tags: cleanTags(opts.tags), source, team: opts.team, review: !opts.category, ...(origin ? { origin } : {}), ...(INBOX_SOURCES.has(source) ? { inbox: true } : {}) })
  }

  /** Nimmt gängige Bildformate an. Dasselbe Bild ergibt keine zweite Karte. */
  addImage(name: string, data: Buffer, source: Card['source'], opts: { title?: string; note?: string; category?: Category; tags?: string[]; team?: TeamId } = {}): Card | null {
    const r = this.addFile(name, data, source, { ...opts, only: 'image' })
    return typeof r === 'string' ? null : r
  }

  /**
   * Bild, Video oder 3D-Modell. Die Art erkennt BaxOS am Inhalt, eine fremde Endung oder zu große Datei
   * wird abgelehnt (Fehlersatz). Dieselbe Datei ergibt keine zweite Karte.
   */
  addFile(name: string, data: Buffer, source: Card['source'], opts: FileOpts = {}): Card | string {
    const m = checkMedia(name, data)
    if ('error' in m) return m.error
    if (opts.only && m.kind !== opts.only) return `„${name}“ ist ${KIND_NAME[opts.only]}.`
    const asset = this.putAsset(data, m.ext)
    return this.fileCard(name, asset, m.kind, data, data.length, source, opts)
  }

  /**
   * Wie addFile, aber von einer Datei auf der Platte. Kleine Dateien werden ganz gelesen, große (Videos bis 2 GB)
   * nur gestreamt: Kopf prüfen, Prüfsumme beim Lesen, dann in den Asset-Ordner verschieben (move) oder kopieren.
   * So liegt ein großes Video nie ganz im Speicher.
   */
  async addFilePath(file: string, name: string, source: Card['source'], opts: FileOpts & { move?: boolean; sha256?: string } = {}): Promise<Card | string> {
    let size: number
    try {
      const st = await stat(file)
      if (!st.isFile()) return `„${name}“ ist keine Datei.`
      size = st.size
    } catch {
      return `„${name}“ ließ sich nicht lesen.`
    }
    const done = async <T>(r: T): Promise<T> => {
      if (opts.move) await rm(file, { force: true }).catch(() => undefined)
      return r
    }
    if (size <= READ_WHOLE_MAX) return done(this.addFile(name, readFileSync(file), source, opts))
    const ext = (name.split('.').pop() ?? '').toLowerCase()
    if (!KNOWN_EXT.has(ext)) return done(`„${name}“ ist keine unterstützte Datei. Angenommen werden ${MEDIA_LIMIT_TEXT}.`)
    const head = Buffer.alloc(64 * 1024)
    const fh = await open(file, 'r')
    let n = 0
    try {
      n = (await fh.read(head, 0, head.length, 0)).bytesRead
    } finally {
      await fh.close()
    }
    const m = sniffMedia(head.subarray(0, n))
    if (!m || m.kind === 'image') return done(`„${name}“ ließ sich nicht als Video oder 3D-Modell lesen.`)
    if (opts.only && m.kind !== opts.only) return done(`„${name}“ ist ${KIND_NAME[opts.only]}.`)
    if (size > MEDIA_MAX[m.kind]) return done(`„${name}“ ist zu groß. Erlaubt sind ${MEDIA_LIMIT_TEXT}.`)
    // Prüfsumme: schon beim Herunterladen berechnet (Cloud-Abgleich) oder hier gestreamt.
    let digest = opts.sha256 && /^[a-f0-9]{64}$/.test(opts.sha256) ? opts.sha256 : ''
    if (!digest) {
      const hash = createHash('sha256')
      for await (const chunk of createReadStream(file, { highWaterMark: 1024 * 1024 })) hash.update(chunk as Buffer)
      digest = hash.digest('hex')
    }
    const asset = `${digest.slice(0, 16)}.${m.ext}`
    const target = join(this.assets, asset)
    if (!existsSync(target)) {
      const tmp = `${target}.${process.pid}.tmp`
      try {
        if (opts.move) await rename(file, tmp).catch(() => copyFile(file, tmp))
        else await copyFile(file, tmp)
        await rename(tmp, target)
      } catch {
        await rm(tmp, { force: true }).catch(() => undefined)
        return done(`„${name}“ ließ sich nicht im Board ablegen.`)
      }
    }
    return done(this.fileCard(name, asset, m.kind, null, size, source, opts))
  }

  /**
   * 3D: eigene Karte einer Blender-Szene. Gibt es die Karte (karteId), bekommt sie die neue Datei, das neue
   * Vorschaubild und die neue Notiz (eine Karte je Szene, auch wenn eine andere Szene dieselbe Datei hat).
   * Sonst entsteht eine neue Karte, ohne Zusammenlegung mit gleichen Dateien. Die vorige Datei wird gelöscht,
   * wenn keine Karte sie mehr nutzt.
   */
  async putSceneModel(karteId: string | undefined, file: string, opts: { title: string; note: string; team?: TeamId; poster?: Buffer }): Promise<Card | string> {
    let size: number
    try {
      size = (await stat(file)).size
    } catch {
      return 'Die 3D-Ansicht ließ sich nicht lesen.'
    }
    if (size > MEDIA_MAX.model) return `Die 3D-Ansicht ist größer als ${Math.round(MEDIA_MAX.model / 1024 / 1024)} MB und kommt nicht ins Board.`
    const data = readFileSync(file)
    const m = sniffMedia(data.subarray(0, 64 * 1024))
    if (!m || m.kind !== 'model') return 'Die 3D-Ansicht ist kein .glb.'
    const asset = this.putAsset(data, m.ext)
    const poster = opts.poster ? this.posterAsset(opts.poster) : null
    const existing = karteId ? this.card(karteId) : null
    if (existing && existing.kind === 'model') {
      const old = existing.asset
      Object.assign(existing, { asset, size, title: opts.title.slice(0, 120), note: opts.note.slice(0, 2000) }, poster ? { poster: poster.asset, ...(poster.ratio ? { ratio: poster.ratio } : {}) } : {})
      this.save()
      if (old && old !== asset && ASSET_NAME.test(old) && !this.store.cards.some((c) => c.asset === old)) await rm(join(this.assets, old), { force: true }).catch(() => undefined)
      return existing
    }
    return this.add({ kind: 'model', title: opts.title.slice(0, 120) || '3D-Szene', note: opts.note.slice(0, 2000), asset, category: 'Motion', tags: cleanTags(['3d', 'blender', 'szene']), source: 'generiert', team: opts.team, review: false, size, ...(poster ? { poster: poster.asset, ...(poster.ratio ? { ratio: poster.ratio } : {}) } : {}) })
  }

  /** Karte zu einem abgelegten Asset. data nur für Bilder (Maße, Animation). Dieselbe Datei ergibt keine zweite Karte. */
  private fileCard(name: string, asset: string, kind: MediaKind, data: Buffer | null, size: number, source: Card['source'], opts: FileOpts): Card {
    const m = { kind }
    const existing = this.store.cards.find((c) => !c.archived && c.asset === asset)
    if (existing) return this.alsReferenz(existing, source)
    const fallback = m.kind === 'image' ? 'Bild' : m.kind === 'video' ? 'Video' : '3D-Modell'
    const title = opts.title?.trim().slice(0, 120) || name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim().slice(0, 120) || fallback
    const extra: Partial<Card> = {}
    if (m.kind === 'image' && data) {
      const ratio = ratioOf(imageSize(data))
      if (ratio) extra.ratio = ratio
      if (isAnimated(data)) extra.animated = true
    } else {
      extra.size = size
      const poster = opts.poster ? this.posterAsset(opts.poster) : null
      if (poster) {
        extra.poster = poster.asset
        if (poster.ratio) extra.ratio = poster.ratio
      }
      if (typeof opts.ratio === 'number' && Number.isFinite(opts.ratio) && opts.ratio > 0) extra.ratio = ratioOf({ w: opts.ratio, h: 1 })
    }
    if (INBOX_SOURCES.has(source)) extra.inbox = true
    return this.add({ kind: m.kind, title, note: (opts.note ?? '').slice(0, 2000), asset, category: opts.category ?? 'Sonstiges', tags: cleanTags(opts.tags), source, team: opts.team, review: !opts.category, ...(opts.url ? { url: opts.url } : {}), ...(opts.origin ? { origin: opts.origin } : {}), ...extra })
  }

  /** Speichert ein Vorschaubild, wenn es ein echtes Bild bis 50 MB ist. */
  private posterAsset(data: Buffer): { asset: string; ratio?: number } | null {
    const m = sniffMedia(data)
    if (!m || m.kind !== 'image' || data.length > MEDIA_MAX.image) return null
    return { asset: this.putAsset(data, m.ext), ratio: ratioOf(imageSize(data)) }
  }

  /** Eigenes Vorschaubild für Video, 3D-Modell, Link oder Text (zum Beispiel ein Bildschirmfoto). */
  setPoster(id: string, data: Buffer): Card | string {
    const c = this.card(id)
    if (!c) return 'Karte nicht gefunden.'
    if (c.kind === 'image') return 'Bilder brauchen kein Vorschaubild.'
    const p = this.posterAsset(data)
    if (!p) return 'Das Vorschaubild muss ein Bild sein (PNG, JPG, WebP oder GIF bis 50 MB).'
    c.poster = p.asset
    if (p.ratio && (c.kind !== 'video' || !c.ratio)) c.ratio = p.ratio
    this.save()
    return c
  }

  /** Ergebnis der Link-Vorschau: Titel nur, solange Thomas ihn nicht selbst geändert hat, Bild nur ohne eigenes. */
  applyPreview(id: string, preview: { title?: string; image?: { data: Buffer } }, defaultTitle: string): Card | null {
    const c = this.card(id)
    if (!c || c.kind !== 'url') return null
    let changed = false
    if (preview.title && c.title === defaultTitle) {
      c.title = preview.title.slice(0, 120)
      changed = true
    }
    if (preview.image && !c.poster) {
      const p = this.posterAsset(preview.image.data)
      if (p) {
        c.poster = p.asset
        if (p.ratio) c.ratio = p.ratio
        changed = true
      }
    }
    if (changed) this.save()
    return changed ? c : null
  }

  /** Eingang: Karten in die Sammlung übernehmen (optional mit Kategorie) oder verwerfen. */
  triage(ids: string[], action: 'keep' | 'discard', category?: Category): number {
    let n = 0
    for (const id of new Set(ids)) {
      const c = this.card(id)
      if (!c) continue
      if (action === 'discard') c.archived = true
      else {
        delete c.inbox
        if (category && isCategory(category)) {
          c.category = category
          c.review = false
        }
      }
      n++
    }
    if (n) this.save()
    return n
  }

  blocks(): Block[] {
    const live = new Set(this.store.cards.filter((c) => !c.archived).map((c) => c.id))
    return (this.store.blocks ?? []).map((b) => ({ ...b, cards: b.cards.filter((id) => live.has(id)) }))
  }

  block(id: string): Block | null {
    return this.blocks().find((b) => b.id === id) ?? null
  }

  /** Legt an (ohne id) oder ändert. Gibt den Baustein oder einen Fehlersatz zurück. */
  saveBlock(input: Partial<Block>): Block | string {
    const list = (this.store.blocks ??= [])
    const existing = typeof input.id === 'string' ? list.find((b) => b.id === input.id) : undefined
    if (typeof input.id === 'string' && !existing) return 'Baustein nicht gefunden.'
    const b = normalizeBlock(input, existing, { id: () => `b${this.id()}`, now: new Date().toISOString(), cardExists: (id) => !!this.card(id) })
    if (typeof b === 'string') return b
    if (existing) list[list.indexOf(existing)] = b
    else list.push(b)
    // Karten eines Bausteins verlassen den Eingang.
    for (const id of b.cards) {
      const c = this.card(id)
      if (c?.inbox) delete c.inbox
    }
    this.save()
    return b
  }

  removeBlock(id: string): void {
    const before = this.store.blocks?.length ?? 0
    this.store.blocks = (this.store.blocks ?? []).filter((b) => b.id !== id)
    if (this.store.blocks.length !== before) this.save()
  }

  /** VERBESSERN: Herkunft einer Video-Karte ergänzen (nur bekannte Felder, kurze Werte). */
  setHerkunft(id: string, patch: VideoHerkunft): Card | null {
    const c = this.card(id)
    if (!c || c.kind !== 'video') return null
    const next: VideoHerkunft = { ...(c.herkunft ?? {}) }
    if (patch.team && TEAMS.some((t) => t.id === patch.team)) next.team = patch.team
    for (const k of ['brief', 'bewertung', 'vorgaenger'] as const) {
      const v = patch[k]
      if (typeof v === 'string' && /^[a-z0-9]{1,40}$/i.test(v)) next[k] = v
    }
    if (Array.isArray(patch.referenzen)) next.referenzen = [...new Set(patch.referenzen.filter((x) => typeof x === 'string' && /^[a-z0-9]{1,40}$/i.test(x)))].slice(0, 4)
    // Projektordner kommt später in eine Nachricht an das Team: eine Zeile, ohne Steuerzeichen.
    if (typeof patch.projekt === 'string' && /^[^\x00-\x1f\x7f]{1,200}$/.test(patch.projekt.trim())) next.projekt = patch.projekt.trim()
    if (typeof patch.komposition === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(patch.komposition)) next.komposition = patch.komposition
    if (typeof patch.szene === 'string' && /^[a-z0-9]{6,24}$/.test(patch.szene)) next.szene = patch.szene
    if (typeof patch.branch === 'string' && /^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/.test(patch.branch) && !patch.branch.includes('..')) next.branch = patch.branch
    c.herkunft = next
    this.save()
    return c
  }

  update(id: string, patch: Partial<Pick<Card, 'title' | 'note' | 'category' | 'tags' | 'review' | 'referenz'>>): Card | null {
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
    // MEDIEN: „Als Referenz merken“ (true) oder zurück in die Medien (false, nur bei Karten von Agenten).
    if (typeof patch.referenz === 'boolean') {
      if (patch.referenz) c.referenz = true
      else delete c.referenz
    }
    const a = c.artifactId ? this.store.artifacts.find((x) => x.id === c.artifactId) : null
    if (a) a.title = c.title
    this.save()
    return c
  }

  /** ZUSCHAUEN: Abschnitt „Gesehen“ einer Video-Karte setzen oder entfernen (watch.ts). */
  setWatch(id: string, w: Card['watch']): Card | null {
    const c = this.card(id)
    if (!c || c.kind !== 'video') return null
    if (w) c.watch = w
    else delete c.watch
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

  saveArtifact(title: string, kind: ArtifactKind, content: string, opts: { team?: TeamId; category?: Category; source?: Card['source']; play?: string } = {}): { artifact: Artifact; card: Card } {
    const play = opts.play && /^[a-f0-9]{64}$/.test(opts.play) ? { play: opts.play } : {}
    const artifact: Artifact = { id: this.id(), title: title.trim().slice(0, 120) || 'Artifact', kind, team: opts.team, cardId: '', versions: [{ n: 1, file: this.putAsset(content, ARTIFACT_EXT[kind]), at: new Date().toISOString(), ...play }] }
    this.store.artifacts.push(artifact)
    const card = this.add({ kind: 'artifact', title: artifact.title, note: '', artifactId: artifact.id, category: opts.category ?? 'Sonstiges', tags: [], source: opts.source ?? 'agent', team: opts.team, review: !opts.category })
    artifact.cardId = card.id
    this.save()
    return { artifact, card }
  }

  /** Neue Version. Unveränderter Inhalt (samt spielbarem Paket) erzeugt keine neue Version. */
  addVersion(artifactId: string, content: string, play?: string): Artifact | null {
    const a = this.store.artifacts.find((x) => x.id === artifactId)
    if (!a) return null
    const file = this.putAsset(content, ARTIFACT_EXT[a.kind])
    const p = play && /^[a-f0-9]{64}$/.test(play) ? play : undefined
    const last = a.versions[a.versions.length - 1]
    if (last.file !== file || last.play !== p) {
      a.versions.push({ n: a.versions.length + 1, file, at: new Date().toISOString(), ...(p ? { play: p } : {}) })
      this.save()
    }
    return a
  }

  artifact(id: string, version?: number): ArtifactView | null {
    const a = this.store.artifacts.find((x) => x.id === id)
    if (!a) return null
    const v = a.versions.find((x) => x.n === version) ?? a.versions[a.versions.length - 1]
    const p = join(this.assets, v.file)
    return { artifact: a, version: v.n, content: existsSync(p) ? readFileSync(p, 'utf8') : '', ...(v.play ? { play: v.play } : {}) }
  }

  /** Antworten für die Agent-Werkzeuge, immer als kurzer Text. */
  tool(method: string, p: Record<string, unknown>, team: TeamId): { text: string; changed?: Card; used?: Block[]; blockChanged?: boolean } {
    const str = (k: string): string => (typeof p[k] === 'string' ? (p[k] as string) : '')
    const category = isCategory(p.kategorie) ? p.kategorie : undefined
    if (method === 'board_search') {
      // MEDIEN: Referenzen (von Thomas gesammelt) und Medien (von Teams erzeugt) getrennt suchbar, Standard beide.
      const ablage = p.ablage === 'referenzen' || p.ablage === 'medien' ? p.ablage : 'alle'
      const hits = this.cards(str('suche'), category ?? '')
        .filter((c) => ablage === 'alle' || (ablage === 'medien') === istMedium(c))
        .slice(0, 12)
      if (!hits.length) return { text: 'Keine Karten gefunden.' }
      return { text: hits.map((c) => `${c.id} | ${istMedium(c) ? `Medium${c.team ? ` von ${c.team}` : ''}` : 'Referenz'} | ${c.kind} | ${c.category} | ${c.title}${c.tags.length ? ` | ${c.tags.join(', ')}` : ''}${c.note ? ` | ${c.note.slice(0, 80)}` : ''}`).join('\n') }
    }
    if (method === 'board_get') {
      const c = this.cardOrArtifact(str('id'))
      if (!c) return { text: 'Karte nicht gefunden.' }
      const head = `Titel: ${c.title}\nArt: ${c.kind}\nKategorie: ${c.category}\nTags: ${c.tags.join(', ') || '–'}\nNotiz: ${c.note || '–'}`
      const poster = c.poster ? `\nVorschaubild: ${join(this.assets, c.poster)}` : ''
      if (c.kind === 'image') return { text: `${head}\nBilddatei: ${join(this.assets, c.asset!)}` }
      if (c.kind === 'video') return { text: `${head}\nVideodatei: ${join(this.assets, c.asset!)}${poster}` }
      if (c.kind === 'model') return { text: `${head}\n3D-Modell: ${join(this.assets, c.asset!)}${poster}` }
      if (c.kind === 'url') return { text: `${head}\nLink: ${c.url}${c.origin ? `\nHerkunft: ${c.origin}` : ''}${poster}` }
      if (c.kind === 'artifact') {
        const v = this.artifact(c.artifactId!)
        return { text: `${head}\nArtifact-ID: ${c.artifactId} (Version ${v?.version})\n\n${stueck(v?.content ?? '', p.ab)}` }
      }
      return { text: `${head}\n\n${stueck(c.text ?? '', p.ab)}` }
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
      return { text: `Gespeichert als Artifact ${artifact.id}, Version 1, Karte ${card.id}. Gib anderen Teams und Werkzeugen die Karten-ID.`, changed: card }
    }
    if (method === 'artifact_update') {
      const a = str('inhalt').trim() ? this.addVersion(str('id'), str('inhalt')) : null
      if (!a) return { text: 'Artifact nicht gefunden oder Inhalt leer.' }
      return { text: `Artifact ${a.id} ist jetzt bei Version ${a.versions.length}.`, changed: this.card(a.cardId) ?? undefined }
    }
    if (method === 'baustein_get') {
      const id = str('id').trim()
      if (!id) {
        const list = blocksFor(this.blocks(), team)
        return { text: list.length ? list.map((b) => `${b.id} | ${BLOCK_LABEL[b.kind]} | ${b.name}${b.standard ? ' | Standard' : ''} | ${b.purpose || '–'}`).join('\n') : 'Es gibt noch keine Bausteine für dein Team.' }
      }
      const b = this.block(id)
      if (!b || (b.teams !== 'alle' && !b.teams.includes(team))) return { text: 'Baustein nicht gefunden.' }
      return { text: blockDetail(b, (cid) => this.card(cid), this.assets), used: [b] }
    }
    if (method === 'baustein_vorschlag') {
      const art = isBlockKind(p.art) ? p.art : 'stil'
      const karten = Array.isArray(p.karten) ? p.karten.filter((x): x is string => typeof x === 'string') : []
      const b = this.saveBlock({ name: str('name'), kind: art, purpose: str('wofuer'), usage: str('verwenden'), details: str('beschreibung'), cards: karten, teams: 'alle', standard: false, draft: true })
      if (typeof b === 'string') return { text: `Nicht abgelegt: ${b}` }
      return { text: `Als Entwurf abgelegt: Baustein ${b.id}. Thomas bestätigt ihn im Board unter Bausteine.`, blockChanged: true }
    }
    return { text: 'Unbekanntes Werkzeug.' }
  }
}
