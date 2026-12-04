import { createHash, randomBytes } from 'node:crypto'
import { createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { CATEGORIES, type Card, type Category } from '../shared/types'
import type { CloudStatus } from '../shared/cloudTypes'
import type { Board } from './board'
import { ASSET_NAME } from './board'
import { MEDIA_MAX } from './media'
import { isObject, readJson, writeFileAtomic, writeJson } from './store'
import { istMedium } from '../shared/boardShared'

/*
 * Cloud-Eingang (Vercel). Zwei Teile:
 * - CloudSync holt, was vom Handy kam, in den Eingang des Boards, löscht es danach in der Cloud und schickt
 *   einen kleinen Board-Auszug (JSON, Vorschaubilder einzeln nach Inhalt benannt) zum Ansehen hoch.
 * - VercelCloud richtet das Projekt über die Vercel-REST-API ein (Projekt, privater Blob-Store, Schlüssel,
 *   Ausrollen der Dateien aus resources/cloud).
 * Schlüssel und Token kommen nur über Funktionen herein und gehen nie in Status, Protokoll oder Fehlertexte.
 */

export const CLOUD_PROJECT = 'baxos-cloud'
export const VERCEL_API = 'https://api.vercel.com'
export const VERCEL_TOKEN_PAGE = 'https://vercel.com/account/settings/tokens'
/** Geheimnisse in secrets.ts: Vercel-Token (nur für Einrichtung, Ausrollen, Schlüssel erneuern) und Cloud-Schlüssel. */
export const VERCEL_TOKEN = 'VERCEL_TOKEN'
export const CLOUD_KEY = 'CLOUD_INBOX_TOKEN'

// Sicherheitsnetz: der Marker erkennt Neues alle 20 s. Ein Vollabgleich (list, teure Operation) stündlich schont das Vercel-Kontingent.
export const SYNC_EVERY_MS = 60 * 60_000
/** Änderungsmarker: alle 20 s abfragen, bei Netzfehlern immer länger warten, höchstens 2 Minuten. */
export const STAMP_EVERY_MS = 20_000
export const STAMP_MAX_MS = 120_000
export type StampResult = 'off' | 'same' | 'changed' | 'error' | 'old'

/** Wartezeit bis zur nächsten Abfrage des Markers: nach Fehlern verdoppelt bis 2 Minuten, sonst 20 s. */
export function nextStampDelay(prev: number, r: StampResult): number {
  if (r === 'error') return Math.min(STAMP_MAX_MS, Math.max(STAMP_EVERY_MS, prev) * 2)
  // 'old' (Cloud ohne Marker) fragt nicht mehr im Netz nach, sondern prüft nur, ob inzwischen neu ausgerollt ist.
  return STAMP_EVERY_MS
}

/** Ab dieser Größe lädt BaxOS direkt vom Store statt durch die Funktion (wie READ_WHOLE_MAX). */
export const DIRECT_FROM = 64 * 1024 * 1024

/** Beim Fokus des Fensters höchstens einmal pro Minute. */
export const FOCUS_GAP_MS = 60_000
/** Board-Auszug: kurz warten, bis Änderungen zur Ruhe kommen, und höchstens alle 30 s hochladen. */
export const BOARD_DEBOUNCE_MS = 3_000
export const BOARD_GAP_MS = 30_000
/** Nicht mehr benutzte Vorschaubilder in der Cloud höchstens einmal am Tag abräumen. */
export const PRUNE_EVERY_MS = 24 * 60 * 60_000
export const THUMB_MAX = 400 * 1024
export const EXCERPT_MAX = 2000
/** Die Cloud liefert die Liste seitenweise (300 je Seite). So viele Seiten liest ein Abgleich höchstens. */
export const MAX_PAGES = 20
/** Während eines langen Abgleichs (viele Dateien vom Handy) das Board höchstens so oft neu laden lassen. */
export const PROGRESS_EVERY_MS = 2_000
/** Was in diesem Abstand nacheinander ankommt, zählt als eine Lieferung (Meldung „37 neue Referenzen“). */
export const ARRIVAL_WINDOW_MS = 2 * 60_000

export interface CloudConfig {
  url?: string
  projectId?: string
  storeId?: string
  storeConnected?: boolean
  deployedAt?: string
  /** Fassung der ausgerollten Dateien (cloudHash). Weicht sie vom Programm ab, ist die Seite veraltet. */
  deployedHash?: string
  /** Für diese Fassung wurde das automatische Ausrollen schon versucht (kein zweiter Versuch von selbst). */
  autoTried?: string
}

interface CloudState {
  lastSync?: string
  lastError?: string
  rejected: string[]
  /** Eingetragen, aber in der Cloud noch nicht gelöscht: nicht noch einmal importieren. */
  done: string[]
  boardHash?: string
  boardAt?: string
  lastPrune?: number
  /** Asset → Name des Vorschaubilds (Inhalts-Hash) */
  thumbs: Record<string, string>
  /** Assets, aus denen sich kein Vorschaubild machen ließ */
  failed: string[]
  /** Vorschaubilder, die schon in der Cloud liegen */
  uploaded: string[]
  /** Zuletzt gesehener Änderungsmarker der Cloud */
  stamp?: string
  /** Die ausgerollte Cloud kennt den Marker noch nicht: einmal „Neu ausrollen“. */
  outdated?: boolean
  /** Zuletzt angekommene Karten vom Handy (für die kurze Meldung) */
  arrived?: { count: number; at: string }
}

export interface CloudFile {
  name?: string
  size?: number
  contentType?: string
  /** Eigener Titel in einem gesammelten Eintrag (sonst der des Eintrags, sonst der Dateiname) */
  title?: string
}

export interface CloudEntry {
  id: string
  title?: string
  category?: string
  note?: string
  link?: string
  /** Ältere Seite: eine Datei je Eintrag */
  file?: CloudFile
  /** Neue Seite: fertige Uploads gesammelt eingetragen */
  files?: CloudFile[]
}

/** Abgelehntes für die Anzeige: höchstens fünf Gründe, der Rest als Zahl. */
export function rejectedSummary(list: string[]): string[] {
  return list.length <= 5 ? list : [...list.slice(0, 4), `Dazu ${list.length - 4} weitere.`]
}

export interface ExcerptCard {
  id: string
  kind: Card['kind']
  title: string
  category: Category
  tags: string[]
  note: string
  createdAt: string
  url?: string
  origin?: string
  ratio?: number
  thumb?: string
}

export type CloudBoard = Pick<Board, 'addFile' | 'addFilePath' | 'addUrl' | 'cards' | 'update' | 'assets'>

export interface CloudSyncDeps {
  /** Ordner für config.json, state.json und thumbs/ (ROOT/cloud) */
  dir: string
  fetch: (url: string, init?: RequestInit) => Promise<Response>
  board: CloudBoard
  key: () => string | undefined
  now?: () => number
  /** Neue Karten im Board: Oberfläche neu laden. */
  onBoardChanged?: () => void
  /** Neuer Link: Vorschau der Seite im Hintergrund holen. */
  onLinkAdded?: (card: Card) => void
  /** Stand hat sich geändert (für das Ereignis cloud:changed). */
  onChange?: () => void
}

const isCategory = (v: unknown): v is Category => CATEGORIES.includes(v as Category)
const isJpeg = (b: Uint8Array): boolean => b.length > 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff
const THUMB_NAME = /^[a-f0-9]{32}$/

export class CloudSync {
  private state: CloudState
  private running: Promise<void> | null = null
  /** Der letzte Abgleich hat die Liste der Cloud gelesen (für den Marker). */
  private listed = false
  private pushing: Promise<void> = Promise.resolve()
  private boardTimer: ReturnType<typeof setTimeout> | null = null
  private lastPush = 0
  /** Letzte Zwischenmeldung an die Oberfläche während eines Abgleichs */
  private lastNote = 0
  private readonly now: () => number

  constructor(private readonly d: CloudSyncDeps) {
    this.now = d.now ?? Date.now
    mkdirSync(join(d.dir, 'thumbs'), { recursive: true })
    const empty: CloudState = { rejected: [], done: [], thumbs: {}, failed: [], uploaded: [] }
    const s = readJson<CloudState>(this.stateFile, empty, { valid: (v): v is CloudState => isObject(v) && isObject(v.thumbs) && Array.isArray(v.done) })
    this.state = { ...empty, ...s }
  }

  private get stateFile(): string {
    return join(this.d.dir, 'state.json')
  }
  private get configFile(): string {
    return join(this.d.dir, 'config.json')
  }

  config(): CloudConfig {
    return readJson<CloudConfig>(this.configFile, {}, { valid: (v): v is CloudConfig => isObject(v) })
  }

  saveConfig(patch: Partial<CloudConfig>): CloudConfig {
    const c = { ...this.config(), ...patch }
    writeJson(this.configFile, c)
    // Neu ausgerollt: die Cloud kennt jetzt den Änderungsmarker.
    if (patch.deployedAt && this.state.outdated) {
      delete this.state.outdated
      this.save()
    }
    this.changed()
    return c
  }

  configured(): boolean {
    return !!this.config().url && !!this.d.key()
  }

  private save(): void {
    writeJson(this.stateFile, this.state)
  }

  private changed(): void {
    this.d.onChange?.()
  }

  status(): Omit<CloudStatus, 'tokenSet' | 'working' | 'setupError'> {
    const c = this.config()
    return {
      configured: this.configured(),
      ...(c.url ? { url: c.url } : {}),
      syncing: !!this.running,
      ...(this.state.lastSync ? { lastSync: this.state.lastSync } : {}),
      ...(this.state.lastError ? { lastError: this.state.lastError } : {}),
      newInInbox: this.d.board.cards().filter((x) => x.inbox && x.source === 'cloud').length,
      rejected: this.state.rejected,
      ...(this.state.boardAt ? { boardAt: this.state.boardAt } : {}),
      ...(this.state.arrived ? { arrived: this.state.arrived } : {}),
      ...(this.state.outdated ? { outdated: true } : {})
    }
  }

  private call(path: string, init: RequestInit = {}): Promise<Response> {
    const url = this.config().url
    const key = this.d.key()
    if (!url || !key) return Promise.reject(new Error('nicht eingerichtet'))
    return this.d.fetch(`${url.replace(/\/+$/, '')}${path}`, { ...init, headers: { ...(init.headers as Record<string, string> | undefined), Authorization: `Bearer ${key}` } })
  }

  private failWith(res: Response | null): void {
    this.state.lastError = !res
      ? 'Die Cloud ist nicht erreichbar. BaxOS versucht es später wieder.'
      : res.status === 401
        ? 'Der Cloud-Schlüssel passt nicht. Unter Verbindungen → Cloud neu ausrollen oder den Schlüssel erneuern.'
        : res.status === 503
          ? 'Die Cloud ist noch nicht fertig eingerichtet (Schlüssel fehlt dort). Unter Verbindungen → Cloud neu ausrollen.'
          : `Die Cloud antwortet nicht wie erwartet (${res.status}).`
    this.save()
  }

  /** Holt neue Einträge in den Eingang. Läuft nie doppelt; ein zweiter Aufruf wartet auf den ersten. */
  sync(): Promise<void> {
    if (!this.configured()) return Promise.resolve()
    if (this.running) return this.running
    // Nie eine unbehandelte Ablehnung: Aufrufer rufen oft nur void sync() auf.
    this.running = this.doSync()
      .catch(() => {
        this.state.lastError = 'Der Abgleich ist unerwartet abgebrochen. BaxOS versucht es später wieder.'
        try {
          this.save()
        } catch {
          // Zustand ließ sich nicht schreiben: beim nächsten Abgleich erneut.
        }
      })
      .finally(() => {
        this.running = null
        this.changed()
      })
    this.changed()
    return this.running
  }

  /**
   * Fragt nur den Änderungsmarker ab (GET /api/inbox?stamp=1, ein Lesezugriff über den Zwischenspeicher von Vercel)
   * und gleicht nur ab, wenn er sich geändert hat.
   */
  async checkStamp(): Promise<StampResult> {
    if (!this.configured()) return 'off'
    if (this.state.outdated) return 'old'
    let res: Response
    try {
      res = await this.call('/api/inbox?stamp=1')
    } catch {
      return 'error'
    }
    if (!res.ok) {
      if (res.status === 401 || res.status === 503) {
        this.failWith(res)
        this.changed()
      }
      return 'error'
    }
    let body: { stamp?: unknown; entries?: unknown }
    try {
      body = (await res.json()) as typeof body
    } catch {
      return 'error'
    }
    if (typeof body.stamp !== 'string') {
      // Ältere Cloud: sie liefert für ?stamp=1 die volle Liste. Nicht mehr fragen, Hinweis zum Neu-Ausrollen.
      this.state.outdated = true
      this.save()
      this.changed()
      return 'old'
    }
    if (body.stamp === this.state.stamp) return 'same'
    // Läuft schon ein Abgleich, hat er die Liste vielleicht vor dem neuen Eintrag gelesen: danach noch einmal.
    if (this.running) await this.running
    this.listed = false
    await this.sync()
    if (this.listed) {
      this.state.stamp = body.stamp
      this.save()
    }
    return 'changed'
  }

  private async doSync(): Promise<void> {
    const started = this.now()
    this.lastNote = started
    let added = 0
    let importError = ''
    let entriesSeen = 0
    let failed: Response | null | undefined
    let complete = false
    const rejected: string[] = []
    const ids = new Set<string>()
    const imported = (r: Card | null | string): void => {
      if (typeof r === 'string') rejected.push(r)
      else if (r) {
        added++
        // Viele Dateien vom Handy: das Board füllt sich sichtbar, nicht erst am Ende.
        if (this.now() - this.lastNote >= PROGRESS_EVERY_MS) {
          this.lastNote = this.now()
          this.d.onBoardChanged?.()
          this.changed()
        }
      }
    }
    // Wirft das Ablegen (etwa voller Datenträger): Eintrag bleibt in der Cloud, nächster Abgleich versucht es wieder.
    const attempt = async (work: () => Promise<Card | null | string | 'retry'>): Promise<Card | null | string | 'retry'> => {
      try {
        return await work()
      } catch {
        importError = 'Ein Eintrag aus der Cloud ließ sich nicht ins Board übernehmen. BaxOS versucht es beim nächsten Abgleich wieder.'
        return 'retry'
      }
    }
    let after = ''
    let pages = 0
    for (let page = 0; page < MAX_PAGES; page++) {
      let res: Response
      try {
        res = await this.call(`/api/inbox${after ? `?after=${encodeURIComponent(after)}` : ''}`)
      } catch {
        failed = null
        break
      }
      if (!res.ok) {
        failed = res
        break
      }
      let body: { entries?: unknown; more?: unknown; next?: unknown }
      try {
        body = (await res.json()) as typeof body
      } catch {
        failed = res
        break
      }
      const entries = Array.isArray(body.entries) ? (body.entries as CloudEntry[]).filter((e) => isObject(e) && typeof e.id === 'string') : []
      this.listed = true
      pages++
      entriesSeen += entries.length
      for (const e of entries) {
        ids.add(e.id)
        if (!this.state.done.includes(e.id)) {
          let open = false
          if (Array.isArray(e.files) && e.files.length) {
            // Gesammelter Eintrag: jede Datei einzeln merken, gelöscht wird erst, wenn alle durch sind.
            for (const [n, f] of e.files.entries()) {
              const part = `${e.id}#${n}`
              if (this.state.done.includes(part)) continue
              const r = await attempt(() => this.importFile(e, isObject(f) ? (f as CloudFile) : {}, n))
              if (r === 'retry') {
                open = true
                continue
              }
              imported(r)
              this.state.done.push(part)
              this.save()
            }
          } else {
            const r = await attempt(() => this.importEntry(e))
            if (r === 'retry') open = true
            else imported(r)
          }
          if (open) continue
          this.state.done = this.state.done.filter((x) => !x.startsWith(`${e.id}#`))
          this.state.done.push(e.id)
          this.save()
        }
        try {
          const del = await this.call(`/api/inbox?id=${encodeURIComponent(e.id)}`, { method: 'DELETE' })
          if (del.ok) this.state.done = this.state.done.filter((x) => x !== e.id)
        } catch {
          // Beim nächsten Abgleich noch einmal löschen, ohne erneuten Import.
        }
      }
      if (body.more !== true || typeof body.next !== 'string' || !body.next || body.next === after) {
        complete = true
        break
      }
      after = body.next
    }
    if (failed !== undefined && !pages) return this.failWith(failed)
    // Was die Cloud nicht mehr kennt, braucht keinen Merker mehr. Nur, wenn alle Seiten gelesen wurden.
    if (complete) this.state.done = this.state.done.filter((x) => ids.has(x.split('#')[0]))
    const at = new Date(this.now()).toISOString()
    // Eine Lieferung vom Handy (viele Dateien) kommt über mehrere Abgleiche: Zahl und Gründe zusammenzählen.
    const prev = this.state.arrived
    const recent = !!prev && started - Date.parse(prev.at) < ARRIVAL_WINDOW_MS
    if (failed === undefined) {
      this.state.lastSync = at
      if (importError) this.state.lastError = importError
      else delete this.state.lastError
    } else this.failWith(failed)
    // Die Meldung gilt für die letzte Lieferung, die etwas zu tun hatte.
    if (entriesSeen) this.state.rejected = rejectedSummary([...(recent ? this.state.rejected.filter((x) => !x.startsWith('Dazu ')) : []), ...rejected])
    if (added) this.state.arrived = { count: (recent && prev ? prev.count : 0) + added, at }
    this.save()
    if (added) {
      this.d.onBoardChanged?.()
      this.boardChanged()
    }
  }

  /** Eine Karte im Eingang anlegen. Card = neu, null = gab es schon, Text = abgelehnt, 'retry' = später noch mal. */
  private async importEntry(e: CloudEntry): Promise<Card | null | string | 'retry'> {
    const b = this.d.board
    const category = isCategory(e.category) ? e.category : undefined
    const title = typeof e.title === 'string' && e.title.trim() ? e.title.trim().slice(0, 120) : undefined
    const link = typeof e.link === 'string' ? e.link : undefined
    const before = b.cards().length
    if (e.file) return this.importFile(e, e.file)
    if (link) {
      const card = b.addUrl(link, 'cloud', { title, category })
      if (!card) return `Der Link „${link.slice(0, 80)}“ ist ungültig.`
      if (b.cards().length === before) return null
      const note = typeof e.note === 'string' ? e.note.slice(0, 2000) : ''
      if (note) b.update(card.id, { note })
      this.d.onLinkAdded?.(card)
      return card
    }
    return 'Leerer Eintrag.'
  }

  /**
   * Eine Datei eines Eintrags laden und als Karte ablegen. n: Nummer in einem gesammelten Eintrag. Titel: eigener,
   * sonst der des Eintrags, sonst macht das Board ihn aus dem Dateinamen.
   */
  private async importFile(e: CloudEntry, f: CloudFile, n?: number): Promise<Card | null | string | 'retry'> {
    const b = this.d.board
    const category = isCategory(e.category) ? e.category : undefined
    const own = typeof f.title === 'string' && f.title.trim() ? f.title : typeof e.title === 'string' ? e.title : ''
    const title = own.trim() ? own.trim().slice(0, 120) : undefined
    const note = typeof e.note === 'string' ? e.note.slice(0, 2000) : ''
    const link = typeof e.link === 'string' ? e.link : undefined
    const before = b.cards().length
    const name = (typeof f.name === 'string' && f.name.trim()) || 'datei'
    // Große Videos direkt vom Store (vorab signierte Adresse): eine Funktion darf auf Vercel Hobby nur 300 s laufen.
    const big = Number(f.size) > DIRECT_FROM
    let res: Response
    try {
      res = await this.call(`/api/file?id=${encodeURIComponent(e.id)}${n !== undefined ? `&n=${n}` : ''}${big ? '&direct=1' : ''}`)
      if (res.ok && big && /application\/json/.test(res.headers.get('content-type') ?? '')) {
        const d = (await res.json()) as { url?: unknown }
        if (typeof d.url !== 'string' || !/^https?:\/\//.test(d.url)) return 'retry'
        // Ohne Schlüssel: die Adresse ist selbst signiert und gilt nur für diese Datei.
        res = await this.d.fetch(d.url)
      }
    } catch {
      return 'retry'
    }
    if (res.status === 404) return `„${name}“ fehlt in der Cloud.`
    if (!res.ok) return 'retry'
    if (Number(res.headers.get('content-length') ?? 0) > MEDIA_MAX.video) return `„${name}“ ist zu groß.`
    if (!res.body) return 'retry'
    // Gestreamt auf die Platte, Prüfsumme nebenbei: ein Video mit bis zu 2 GB liegt nie ganz im Speicher.
    const tmpDir = join(this.d.dir, 'tmp')
    mkdirSync(tmpDir, { recursive: true })
    const tmp = join(tmpDir, `${e.id.replace(/[^a-z0-9-]/gi, '')}${n !== undefined ? `-${n}` : ''}.part`)
    try {
      const hash = createHash('sha256')
      let bytes = 0
      const count = new Transform({
        transform(chunk: Buffer, _enc, done) {
          bytes += chunk.length
          if (bytes > MEDIA_MAX.video) return done(new Error('zu groß'))
          hash.update(chunk)
          done(null, chunk)
        }
      })
      try {
        await pipeline(Readable.fromWeb(res.body as Parameters<typeof Readable.fromWeb>[0]), count, createWriteStream(tmp))
      } catch {
        return bytes > MEDIA_MAX.video ? `„${name}“ ist zu groß.` : 'retry'
      }
      let url: string | undefined
      try {
        url = link && /^https?:$/.test(new URL(link).protocol) ? new URL(link).href : undefined
      } catch {
        url = undefined
      }
      const r = await b.addFilePath(tmp, name, 'cloud', { title, note, category, move: true, sha256: hash.digest('hex'), ...(url ? { url } : {}) })
      if (typeof r === 'string') return r
      return b.cards().length > before ? r : null
    } finally {
      // Abbruch, Ablehnung oder Fehler beim Ablegen: kein halbes Video bleibt liegen.
      rmSync(tmp, { force: true })
    }
  }

  // ── Board-Auszug ─────────────────────────────────────────────────────────

  /** Sichtbare Karten ohne Archiv und ohne Eingang, ohne Originale: Titel, Kategorie, Tags, Notiz gekürzt, Vorschaubild. */
  excerpt(): { cards: ExcerptCard[]; needs: string[] } {
    const needs: string[] = []
    const cards = this.d.board
      .cards()
      // MEDIEN: aufs Handy nur das Referenz-Board, nicht die Ergebnisse der Teams.
      .filter((c) => !c.archived && !c.inbox && !istMedium(c))
      .slice(0, EXCERPT_MAX)
      .map((c): ExcerptCard => {
        const src = c.kind === 'image' ? c.asset : c.poster
        const thumb = src ? this.state.thumbs[src] : undefined
        if (src && !thumb && !this.state.failed.includes(src) && !needs.includes(src)) needs.push(src)
        return {
          id: c.id,
          kind: c.kind,
          title: c.title,
          category: c.category,
          tags: c.tags,
          note: c.note.slice(0, 300),
          createdAt: c.createdAt,
          ...(c.kind === 'url' && c.url ? { url: c.url } : {}),
          ...(c.origin ? { origin: c.origin } : {}),
          ...(c.ratio ? { ratio: c.ratio } : {}),
          ...(thumb ? { thumb } : {})
        }
      })
    return { cards, needs }
  }

  /** Nach jeder Board-Änderung: gedrosselt hochladen (kurz warten, höchstens alle 30 s). */
  boardChanged(): void {
    if (!this.configured() || this.boardTimer) return
    const wait = Math.max(BOARD_DEBOUNCE_MS, BOARD_GAP_MS - (this.now() - this.lastPush))
    this.boardTimer = setTimeout(() => {
      this.boardTimer = null
      this.lastPush = this.now()
      void this.pushBoard()
    }, wait)
  }

  /** Lädt neue Vorschaubilder und, wenn sich etwas geändert hat, den Auszug hoch. */
  pushBoard(): Promise<void> {
    this.pushing = this.pushing.then(() => this.doPush()).catch(() => undefined)
    return this.pushing
  }

  private async doPush(): Promise<void> {
    if (!this.configured()) return
    const { cards } = this.excerpt()
    const uploaded = new Set(this.state.uploaded)
    for (const h of [...new Set(cards.map((c) => c.thumb).filter((x): x is string => !!x))]) {
      if (uploaded.has(h)) continue
      const file = join(this.d.dir, 'thumbs', `${h}.jpg`)
      let ok = false
      try {
        if (existsSync(file)) {
          const res = await this.call(`/api/thumb?h=${h}`, { method: 'PUT', body: new Uint8Array(readFileSync(file)), headers: { 'Content-Type': 'image/jpeg' } })
          if (res.status === 401) return this.failWith(res)
          ok = res.ok
        }
      } catch {
        return this.failWith(null)
      }
      if (ok) uploaded.add(h)
      // Ohne Vorschaubild in der Cloud zeigt das Handy die Karte ohne Bild.
      else for (const c of cards) if (c.thumb === h) delete c.thumb
    }
    this.state.uploaded = [...uploaded]
    const hash = createHash('sha256').update(JSON.stringify(cards)).digest('hex')
    if (hash === this.state.boardHash) return this.save()
    const prune = this.now() - (this.state.lastPrune ?? 0) > PRUNE_EVERY_MS
    let res: Response
    try {
      res = await this.call(`/api/board${prune ? '?prune=1' : ''}`, { method: 'PUT', body: JSON.stringify({ updatedAt: new Date(this.now()).toISOString(), cards }), headers: { 'Content-Type': 'application/json' } })
    } catch {
      return this.failWith(null)
    }
    if (!res.ok) return this.failWith(res)
    this.state.boardHash = hash
    this.state.boardAt = new Date(this.now()).toISOString()
    if (prune) {
      this.state.lastPrune = this.now()
      const used = new Set(cards.map((c) => c.thumb))
      this.state.uploaded = this.state.uploaded.filter((h) => used.has(h))
    }
    this.save()
    this.changed()
  }

  // ── Vorschaubilder (erzeugt der Renderer per Canvas) ──────────────────────

  thumbJobs(): string[] {
    return this.configured() ? this.excerpt().needs.slice(0, 40) : []
  }

  /** Bilddatei für das Vorschaubild, nur aus dem Asset-Ordner und bis 50 MB. */
  thumbSource(asset: string): Buffer | null {
    if (!ASSET_NAME.test(asset)) return null
    const file = join(this.d.board.assets, asset)
    try {
      if (statSync(file).size > MEDIA_MAX.image) return null
      return readFileSync(file)
    } catch {
      return null
    }
  }

  /** Vorschaubild ablegen (JPEG, höchstens 400 KB) oder, ohne Daten, das Asset als nicht machbar merken. */
  putThumb(asset: string, jpeg: Uint8Array | null): void {
    if (!ASSET_NAME.test(asset)) return
    if (!jpeg || !isJpeg(jpeg) || jpeg.length > THUMB_MAX) {
      if (!this.state.failed.includes(asset)) this.state.failed.push(asset)
      this.save()
      return
    }
    const h = createHash('sha256').update(jpeg).digest('hex').slice(0, 32)
    if (!THUMB_NAME.test(h)) return
    writeFileAtomic(join(this.d.dir, 'thumbs', `${h}.jpg`), jpeg)
    this.state.thumbs[asset] = h
    this.save()
    this.boardChanged()
  }

  /**
   * Vor dem Trennen: Board-Auszug in der Cloud leeren und alle Vorschaubilder abräumen (PUT leer mit prune).
   * true = erledigt oder nichts zu tun, false = die Cloud hat nicht bestätigt.
   */
  async wipe(): Promise<boolean> {
    if (!this.configured()) return true
    if (this.boardTimer) clearTimeout(this.boardTimer)
    this.boardTimer = null
    await this.pushing.catch(() => undefined)
    try {
      const res = await this.call('/api/board?prune=1', { method: 'PUT', body: JSON.stringify({ updatedAt: new Date(this.now()).toISOString(), cards: [] }), headers: { 'Content-Type': 'application/json' } })
      return res.ok
    } catch {
      return false
    }
  }

  /** Trennen: alles Lokale zur Cloud vergessen. */
  reset(): void {
    if (this.boardTimer) clearTimeout(this.boardTimer)
    this.boardTimer = null
    rmSync(this.d.dir, { recursive: true, force: true })
    mkdirSync(join(this.d.dir, 'thumbs'), { recursive: true })
    this.state = { rejected: [], done: [], thumbs: {}, failed: [], uploaded: [] }
    this.changed()
  }

  dispose(): void {
    if (this.boardTimer) clearTimeout(this.boardTimer)
    this.boardTimer = null
  }
}

// ── Einrichtung über die Vercel-REST-API ────────────────────────────────────

export interface DeployFile {
  file: string
  data: Buffer
}

export interface VercelDeps {
  fetch: (url: string, init?: RequestInit) => Promise<Response>
  sync: CloudSync
  token: () => string | undefined
  key: () => string | undefined
  /** Speichert den Cloud-Schlüssel (secrets). Gibt einen Fehlersatz oder '' zurück. */
  setKey: (key: string) => string
  /** Dateien aus resources/cloud */
  files: () => DeployFile[]
  sleep?: (ms: number) => Promise<void>
  onStep?: (step: string | undefined) => void
  /** Wartezeit auf das fertige Deployment */
  deployTimeoutMs?: number
}

class SetupError extends Error {}

/** Fehlertext von Vercel, gekürzt und ohne Token oder Schlüssel, falls Vercel sie zurückspiegelt. */
export function vercelReason(message: unknown, secrets: (string | undefined)[]): string {
  if (typeof message !== 'string') return ''
  let m = message.replace(/\s+/g, ' ').trim()
  for (const x of secrets) if (x && x.length >= 8) m = m.split(x).join('***')
  return m.replace(/\.+$/, '').slice(0, 200)
}

/** Neuer Schlüssel: 32 Byte Zufall, URL-sicher. */
export const newCloudKey = (): string => randomBytes(32).toString('base64url')

/** Alle Dateien des Vercel-Projekts unter resources/cloud, ohne Probelauf (dev/) und Typdateien. */
export function cloudFiles(dir: string): DeployFile[] {
  const out: DeployFile[] = []
  const walk = (rel: string): void => {
    for (const e of readdirSync(join(dir, rel), { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name
      if (e.isDirectory()) {
        if (r !== 'dev' && r !== 'node_modules') walk(r)
      } else if (e.isFile() && !r.endsWith('.d.ts')) out.push({ file: r, data: readFileSync(join(dir, r)) })
    }
  }
  walk('')
  return out.sort((a, b) => a.file.localeCompare(b.file))
}

/** Fassung der Cloud-Dateien: Prüfsumme über Namen und Inhalt. Gleich wie ausgerollt = die Seite ist aktuell. */
export function cloudHash(files: DeployFile[]): string {
  const h = createHash('sha256')
  for (const f of [...files].sort((a, b) => a.file.localeCompare(b.file))) h.update(`${f.file}\0${f.data.length}\0`).update(f.data)
  return h.digest('hex').slice(0, 16)
}

/** Bevorzugt die kurze Produktionsadresse (baxos-cloud.vercel.app), sonst die kürzeste vercel.app-Adresse. */
export function pickAlias(aliases: unknown): string | undefined {
  const list = Array.isArray(aliases) ? aliases.filter((a): a is string => typeof a === 'string' && /^[a-z0-9.-]+$/i.test(a)) : []
  const own = list.find((a) => a === `${CLOUD_PROJECT}.vercel.app`)
  const best = own ?? list.filter((a) => a.endsWith('.vercel.app')).sort((a, b) => a.length - b.length)[0] ?? list[0]
  return best ? `https://${best}` : undefined
}

export class VercelCloud {
  private step: string | undefined
  private error: string | undefined
  private busy: Promise<string> | null = null
  private hash: string | undefined

  constructor(private readonly d: VercelDeps) {}

  status(): Pick<CloudStatus, 'working' | 'setupError' | 'stale'> {
    return { ...(this.step ? { working: this.step } : {}), ...(this.error ? { setupError: this.error } : {}), ...(this.stale() ? { stale: true } : {}) }
  }

  /** Fassung der Cloud-Dateien in diesem Programm ('' = Dateien fehlen). Einmal gelesen. */
  bundleHash(): string {
    if (this.hash === undefined) {
      try {
        this.hash = cloudHash(this.d.files())
      } catch {
        this.hash = ''
      }
    }
    return this.hash
  }

  /** Auf Vercel läuft eine ältere Fassung als die in diesem Programm (etwa nach einem Update von BaxOS). */
  stale(): boolean {
    const c = this.d.sync.config()
    return !!c.url && !!c.projectId && !!this.bundleHash() && c.deployedHash !== this.bundleHash()
  }

  /**
   * Nach einem Update von BaxOS: ist die Seite auf Vercel veraltet und das Token da, einmal von selbst neu ausrollen.
   * Je Fassung nur ein Versuch; scheitert er, bleiben Hinweis und Knopf „Neu ausrollen“. null = nichts zu tun.
   * Die Schnittstelle bleibt rückwärtsverträglich: ein Handy mit der alten Seite lädt währenddessen weiter hoch.
   */
  autoUpdate(): Promise<string> | null {
    if (!this.stale() || !this.d.sync.configured() || !this.d.token() || this.busy) return null
    const hash = this.bundleHash()
    if (this.d.sync.config().autoTried === hash) return null
    this.d.sync.saveConfig({ autoTried: hash })
    return this.redeploy()
  }

  private setStep(s: string | undefined): void {
    this.step = s
    this.d.onStep?.(s)
  }

  private sleep(ms: number): Promise<void> {
    return this.d.sleep ? this.d.sleep(ms) : new Promise((r) => setTimeout(r, ms))
  }

  private async api<T>(path: string, init: { method?: string; body?: unknown } = {}, ok: number[] = []): Promise<{ status: number; body: T }> {
    const token = this.d.token()
    if (!token) throw new SetupError('Das Vercel-Token fehlt.')
    let res: Response
    try {
      res = await this.d.fetch(`${VERCEL_API}${path}`, { method: init.method ?? 'GET', headers: { Authorization: `Bearer ${token}`, ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}) }, ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}) })
    } catch {
      throw new SetupError('Vercel ist nicht erreichbar. Prüf die Internetverbindung.')
    }
    const body = (await res.json().catch(() => ({}))) as T & { error?: { message?: string; code?: string } }
    if (res.ok || ok.includes(res.status)) return { status: res.status, body }
    if (res.status === 401 || res.status === 403) throw new SetupError('Vercel lehnt das Token ab. Leg ein neues an und füg es hier ein.')
    if (res.status === 402) throw new SetupError('Vercel verlangt für diesen Schritt eine Zahlungsangabe im Konto.')
    if (res.status === 429) throw new SetupError('Vercel bremst gerade (zu viele Anfragen). Versuch es in ein paar Minuten noch einmal.')
    const msg = typeof body?.error?.message === 'string' ? body.error.message.slice(0, 200) : ''
    throw new SetupError(`Vercel antwortet mit ${res.status}${msg ? `: ${msg}` : ''}.`)
  }

  /** Läuft immer nur einmal gleichzeitig. Ergebnis: '' oder ein Fehlersatz. */
  private run(work: () => Promise<void>): Promise<string> {
    if (this.busy) return Promise.resolve('Die Cloud wird gerade schon eingerichtet.')
    this.error = undefined
    this.busy = work()
      .then(() => '')
      .catch((err: unknown) => {
        this.error = err instanceof SetupError ? err.message : 'Die Einrichtung ist unerwartet abgebrochen.'
        return this.error
      })
      .finally(() => {
        this.busy = null
        this.setStep(undefined)
      })
    return this.busy
  }

  /** Projekt, privater Blob-Store samt Verbindung, Schlüssel, Ausrollen, Prüfen. Setzt nach einem Abbruch dort fort, wo es stand. */
  setup(): Promise<string> {
    return this.run(async () => {
      const sync = this.d.sync
      this.setStep('Token prüfen')
      await this.api('/v2/user')

      this.setStep('Projekt anlegen')
      let cfg = sync.config()
      let projectId = cfg.projectId
      if (projectId && (await this.api(`/v9/projects/${encodeURIComponent(projectId)}`, {}, [404])).status === 404) projectId = undefined
      if (!projectId) {
        const existing = await this.api<{ id?: string }>(`/v9/projects/${CLOUD_PROJECT}`, {}, [404])
        projectId = existing.status === 404 ? (await this.api<{ id?: string }>('/v11/projects', { method: 'POST', body: { name: CLOUD_PROJECT, framework: null, ssoProtection: null } })).body.id : existing.body.id
        if (!projectId) throw new SetupError('Vercel hat kein Projekt zurückgegeben.')
        cfg = sync.saveConfig({ projectId, storeId: undefined, storeConnected: false })
      }

      this.setStep('Speicher anlegen')
      let storeId = cfg.storeId
      if (!storeId) {
        const r = await this.api<{ store?: { id?: string }; error?: { message?: unknown } }>('/v1/storage/stores/blob', { method: 'POST', body: { name: CLOUD_PROJECT, access: 'private', region: 'fra1' } }, [400, 409])
        storeId = r.body.store?.id
        if (!storeId) {
          // Gibt es schon (etwa nach einer Neuinstallation): den vorhandenen Store gleichen Namens nehmen.
          const all = await this.api<{ stores?: { id?: string; name?: string; type?: string }[] }>('/v1/storage/stores')
          storeId = all.body.stores?.find((x) => x.name === CLOUD_PROJECT && (x.type ?? 'blob') === 'blob')?.id
          // Kein Store gleichen Namens: Vercels eigene Begründung zeigen (etwa Kontingent erreicht), ohne Geheimnisse.
          if (!storeId) {
            const why = vercelReason(r.body.error?.message, [this.d.token(), this.d.key()])
            throw new SetupError(`Vercel hat keinen Speicher angelegt${why ? `: ${why}` : ''}.`)
          }
        }
        cfg = sync.saveConfig({ storeId, storeConnected: false })
      }
      if (!cfg.storeConnected) {
        // Verbindet den Store mit dem Projekt; Vercel setzt dabei BLOB_STORE_ID und die OIDC-Anmeldung der Funktionen.
        await this.api(`/v1/storage/stores/${encodeURIComponent(storeId)}/connections`, { method: 'POST', body: { envVarEnvironments: ['production', 'preview'], projectId, type: 'integration' } }, [409])
        cfg = sync.saveConfig({ storeConnected: true })
      }

      this.setStep('Schlüssel setzen')
      const key = this.d.key() ?? newCloudKey()
      await this.setEnvKey(projectId, key)
      const err = this.d.setKey(key)
      if (err) throw new SetupError(err)

      await this.deployAndCheck(projectId)
    })
  }

  /** Neu ausrollen, etwa nach einem Update von BaxOS. */
  redeploy(): Promise<string> {
    return this.run(async () => {
      const projectId = this.d.sync.config().projectId
      if (!projectId) throw new SetupError('Die Cloud ist noch nicht eingerichtet.')
      await this.deployAndCheck(projectId)
    })
  }

  /** Neuer Schlüssel: Vercel bekommt ihn, dann wird neu ausgerollt, erst danach gilt er hier. Alte Geräte sind entkoppelt. */
  rotate(): Promise<string> {
    return this.run(async () => {
      const projectId = this.d.sync.config().projectId
      if (!projectId) throw new SetupError('Die Cloud ist noch nicht eingerichtet.')
      const old = this.d.key()
      const key = newCloudKey()
      this.setStep('Schlüssel setzen')
      await this.setEnvKey(projectId, key)
      try {
        await this.deploy(projectId)
      } catch (err) {
        // Sonst übernimmt das nächste Ausrollen einen Schlüssel, den dieser Rechner nicht kennt.
        if (old) await this.setEnvKey(projectId, old).catch(() => undefined)
        throw err
      }
      const e = this.d.setKey(key)
      if (e) throw new SetupError(e)
      await this.check()
    })
  }

  /**
   * Trennen: gekoppelte Geräte aussperren. BAXOS_KEY bekommt einen Zufallswert, den niemand kennt, und die
   * Seite wird neu ausgerollt (neue Umgebungswerte gelten erst danach). '' = gesperrt, sonst ein Fehlersatz.
   */
  lockOut(): Promise<string> {
    return this.run(async () => {
      const projectId = this.d.sync.config().projectId
      if (!projectId) throw new SetupError('Die Cloud ist noch nicht eingerichtet.')
      this.setStep('Zugang sperren')
      await this.setEnvKey(projectId, newCloudKey())
      await this.deploy(projectId)
    })
  }

  private async setEnvKey(projectId: string, key: string): Promise<void> {
    await this.api(`/v10/projects/${encodeURIComponent(projectId)}/env?upsert=true`, { method: 'POST', body: { key: 'BAXOS_KEY', value: key, type: 'sensitive', target: ['production', 'preview'], comment: 'Schlüssel von BaxOS für den Cloud-Eingang' } })
  }

  private async deployAndCheck(projectId: string): Promise<void> {
    await this.deploy(projectId)
    await this.check()
  }

  /** Lädt die Dateien inline hoch und wartet, bis Vercel fertig ist. Speichert die Adresse. */
  private async deploy(projectId: string): Promise<void> {
    this.setStep('Hochladen')
    const files = this.d.files()
    const deployedHash = cloudHash(files)
    if (!files.some((f) => f.file === 'public/index.html') || !files.some((f) => f.file.startsWith('api/'))) throw new SetupError('Die Dateien der Cloud fehlen im Programm. Lade das BaxOS-Update erneut.')
    const r = await this.api<{ id?: string; url?: string; readyState?: string; alias?: string[] }>('/v13/deployments?skipAutoDetectionConfirmation=1&forceNew=1', {
      method: 'POST',
      body: { name: CLOUD_PROJECT, project: projectId, target: 'production', files: files.map((f) => ({ file: f.file, data: f.data.toString('base64'), encoding: 'base64' })), projectSettings: { framework: null, buildCommand: null, installCommand: null, outputDirectory: 'public' } }
    })
    const id = r.body.id
    if (!id) throw new SetupError('Vercel hat das Ausrollen nicht bestätigt.')
    this.setStep('Warten auf Vercel')
    const deadline = Date.now() + (this.d.deployTimeoutMs ?? 5 * 60_000)
    let dep = r.body
    while (dep.readyState !== 'READY') {
      if (dep.readyState === 'ERROR' || dep.readyState === 'CANCELED') throw new SetupError('Vercel konnte die Seite nicht bauen. Im Vercel-Konto unter „Deployments“ steht der Grund.')
      if (Date.now() > deadline) throw new SetupError('Vercel braucht ungewöhnlich lange. Versuch später „Neu ausrollen“.')
      await this.sleep(3000)
      dep = (await this.api<typeof dep>(`/v13/deployments/${encodeURIComponent(id)}`)).body
    }
    let url = pickAlias(dep.alias)
    if (!url) {
      const p = await this.api<{ targets?: { production?: { alias?: string[] } } }>(`/v9/projects/${encodeURIComponent(projectId)}`)
      url = pickAlias(p.body.targets?.production?.alias) ?? (dep.url ? `https://${dep.url}` : undefined)
    }
    if (!url) throw new SetupError('Vercel hat keine Adresse genannt.')
    this.d.sync.saveConfig({ url, deployedAt: new Date().toISOString(), deployedHash })
  }

  /** Fragt die neue Seite mit dem Schlüssel ab. Neue Umgebungswerte brauchen manchmal einen Moment. */
  private async check(): Promise<void> {
    this.setStep('Verbindung prüfen')
    const url = this.d.sync.config().url
    const key = this.d.key()
    for (let i = 0; i < 5; i++) {
      try {
        const res = await this.d.fetch(`${url}/api/inbox`, { headers: { Authorization: `Bearer ${key}` } })
        if (res.ok) {
          void this.d.sync.sync()
          this.d.sync.boardChanged()
          return
        }
      } catch {
        // gleich noch einmal
      }
      await this.sleep(3000)
    }
    throw new SetupError('Ausgerollt, aber die Seite antwortet noch nicht richtig. In einer Minute „Jetzt abgleichen“, sonst „Neu ausrollen“.')
  }
}
