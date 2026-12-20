import { randomUUID } from 'node:crypto'
import { mkdirSync, openAsBlob, statSync } from 'node:fs'
import { basename, join } from 'node:path'
import { clipInfoAus } from '../shared/clipInfo'
import {
  facebookArt,
  istFreiTarif,
  UP_API,
  UP_NAME,
  UP_PLATTFORMEN,
  UP_TARIF_HINWEIS,
  upFehlerText,
  upFormFelder,
  upGesamt,
  upKontenAus,
  upStandAus,
  upTextProbleme,
  upUploadAntwort,
  upVerlaufAus,
  upVideoProbleme,
  ytTitel,
  type UpErgebnis,
  type UpPlattform,
  type UpPost,
  type UpPostEingabe,
  type UpStatus
} from '../shared/uploadPost'
import { isArray, isObject, readJson, writeJson } from './store'
import { Secrets, type Cipher } from './secrets'

/*
 * POSTING-DIENST: Videos über Upload-Post auf TikTok, Instagram, YouTube und Facebook posten.
 * Ablauf: ein multipart-POST an /api/upload mit allen gewählten Plattformen. Sofort: async_upload mit eigener
 * request_id, dann /api/uploadposts/status abfragen. Geplant: scheduled_date, Upload-Post hält den Post auf dem
 * eigenen Server bis zum Termin (dein Rechner darf dann aus sein); BaxOS fragt nur den Stand ab.
 * Der API-Schlüssel bleibt verschlüsselt im Main-Prozess. Gepostet wird nur auf Klick. Kein Agent-Werkzeug.
 */

export interface UpDeps {
  /** Ordner für posts.json, konto.json und key.json. */
  dir: string
  fetch: (url: string, init?: RequestInit) => Promise<Response>
  /** API-Schlüssel in eigener, verschlüsselter Ablage. set gibt optional eine Fehlermeldung zurück. */
  key: { get(): string | null; set(k: string | null): string | void }
  /** Videodatei und Titel einer Board-Karte. null = keine Videokarte. */
  datei: (karte: string) => { pfad: string; titel: string } | null
  /** Ausgabe von „ffmpeg -i“. Fehlt oder scheitert = nur Format und Größe prüfen. */
  probe?: (pfad: string) => Promise<string>
  /** Mindestlatte: ist das Video gut genug zum Posten? fehlt nennt, was noch fehlt. */
  freigabe: (karte: string) => { ok: boolean; fehlt: string[] }
  changed: () => void
  now?: () => Date
  /** Warten zwischen zwei Statusabfragen (Tests ersetzen es). */
  pause?: (ms: number) => Promise<void>
  log?: (t: string) => void
  /** IANA-Zeitzone für geplante Posts. Fehlt = Zeitzone des Rechners. */
  zeitzone?: () => string
  /** Videodatei als Blob, ohne sie ganz in den Speicher zu laden (Tests ersetzen es). */
  lesen?: (pfad: string) => Promise<Blob>
}

/** Gespeicherter Post: dazu, was BaxOS für die Abfrage des Stands braucht. Geht nie an die Oberfläche. */
interface PostEintrag extends UpPost {
  trotzdem?: boolean
  /** Kennung des Uploads im Hintergrund (sofort). */
  requestId?: string
  /** Kennung des geplanten Jobs bei Upload-Post. */
  jobId?: string
}

interface KontoDatei {
  profil?: string
  profile: string[]
  /** Konten je Profil, Wert = Anzeigename. */
  konten: Record<string, Partial<Record<UpPlattform, string>>>
  /** Konten je Profil, deren Verbindung abgelaufen ist. */
  abgelaufen: Record<string, UpPlattform[]>
  plan?: string
  nutzung?: { genutzt: number; max: number | null }
}

/** Abstand der Statusabfragen direkt nach dem Upload (Doku: alle 5 bis 10 Sekunden). */
export const UP_POLL_MS = 10_000
export const UP_POLL_MAX = 90 // 90 × 10 s = 15 Minuten, danach übernimmt der Takt
/** Takt für geplante und noch laufende Posts, solange BaxOS läuft. */
export const UP_TICK_MS = 10 * 60_000
/** upPosts() fragt höchstens so oft nach. */
export const UP_AUFFRISCHEN_MS = 60_000
/** Ein geplanter Post, den Upload-Post so lange nach dem Termin nicht kennt, gilt als verloren. */
export const UP_VERLOREN_MS = 6 * 60 * 60_000

export const UP_UNTERBROCHEN = 'BaxOS wurde beim Hochladen beendet. Upload-Post hat das Video nicht bekommen. Starte den Post neu.'

const STATI = new Set(['geplant', 'laeuft', 'veroeffentlicht', 'teilweise', 'fehler', 'abgebrochen'])
const istPost = (v: unknown): v is PostEintrag =>
  isObject(v) && typeof v.id === 'string' && typeof v.karte === 'string' && typeof v.caption === 'string' && typeof v.status === 'string' && STATI.has(v.status) && isArray(v.plattformen) && isObject(v.ergebnisse)
const LEER: KontoDatei = { profile: [], konten: {}, abgelaufen: {} }

/** Schlüssel-Ablage außerhalb von secrets.json: so landet er nie in der Umgebung der Agent-Läufe. */
export function upKeyAblage(dir: string, cipher: Cipher): { get(): string | null; set(k: string | null): string } {
  mkdirSync(dir, { recursive: true })
  const s = new Secrets(join(dir, 'key.json'), cipher)
  return { get: () => s.get('UPLOAD_POST_API_KEY') ?? null, set: (k) => s.set('UPLOAD_POST_API_KEY', k ?? '') }
}

class UpFehler extends Error {
  constructor(
    msg: string,
    readonly http?: number
  ) {
    super(msg)
  }
}

export class UploadPostHub {
  private posts: PostEintrag[]
  private konto: KontoDatei
  private keyFehler = ''
  private timer: ReturnType<typeof setInterval> | null = null
  /** Posts, die gerade in diesem Prozess hochladen oder abgefragt werden. Schutz vor doppeltem Posten. */
  private laufend = new Set<string>()
  private abbruch = new Map<string, AbortController>()
  private tickLaeuft = false
  private aufgefrischt = 0
  private kontenAt = 0
  private readonly file: string
  private readonly kontoFile: string

  constructor(private readonly d: UpDeps) {
    mkdirSync(d.dir, { recursive: true })
    this.file = join(d.dir, 'posts.json')
    this.kontoFile = join(d.dir, 'konto.json')
    this.posts = readJson<PostEintrag[]>(this.file, [], { valid: (v): v is PostEintrag[] => isArray(v) && v.every(istPost) })
    this.konto = readJson<KontoDatei>(this.kontoFile, { ...LEER }, { valid: (v): v is KontoDatei => isObject(v) && isArray(v.profile) && isObject(v.konten) && isObject(v.abgelaufen) })
  }

  private now(): Date {
    return this.d.now?.() ?? new Date()
  }

  private log(t: string): void {
    this.d.log?.(`[upload-post] ${t}`)
  }

  private save(): void {
    writeJson(this.file, this.posts)
  }

  private melden(): void {
    this.save()
    this.d.changed()
  }

  private oeffentlich(p: PostEintrag): UpPost {
    const { trotzdem: _t, requestId: _r, jobId: _j, ...rest } = p
    return { ...rest, plattformen: [...rest.plattformen], ergebnisse: { ...rest.ergebnisse } }
  }

  private pause(ms: number): Promise<void> {
    return (this.d.pause ?? ((x) => new Promise((r) => setTimeout(r, x))))(ms)
  }

  // ── API ──

  private async api<T>(pfad: string, o: { method?: 'GET' | 'POST' | 'DELETE'; body?: BodyInit; key?: string; headers?: Record<string, string>; signal?: AbortSignal; erlaubt?: number[] } = {}): Promise<{ body: T; http: number }> {
    const key = o.key ?? this.d.key.get()
    if (!key) throw new UpFehler('Der Posting-Dienst ist nicht verbunden.')
    let r: Response
    try {
      r = await this.d.fetch(`${UP_API}/${pfad.replace(/^\//, '')}`, { method: o.method ?? 'GET', headers: { Authorization: `Apikey ${key}`, ...(o.headers ?? {}) }, ...(o.body ? { body: o.body } : {}), ...(o.signal ? { signal: o.signal } : {}) })
    } catch (e) {
      if (o.signal?.aborted) throw new UpFehler('Abgebrochen.')
      throw new UpFehler(`Keine Verbindung zu Upload-Post. Prüfe das Internet.${(e as Error)?.message ? ` (${(e as Error).message.slice(0, 120)})` : ''}`, 0)
    }
    const text = await r.text().catch(() => '')
    let body: unknown = text
    try {
      body = text ? JSON.parse(text) : {}
    } catch {
      /* Text bleibt */
    }
    if (!r.ok && !(o.erlaubt ?? []).includes(r.status)) {
      const satz = upFehlerText(body, r.status)
      if (r.status === 401) this.keyFehler = satz
      throw new UpFehler(satz, r.status)
    }
    return { body: body as T, http: r.status }
  }

  // ── Verbindung ──

  status(): UpStatus {
    const key = !!this.d.key.get()
    const s: UpStatus = { verbunden: key && !this.keyFehler }
    if (this.konto.profile.length) s.profile = [...this.konto.profile]
    if (this.konto.profil) {
      s.profil = this.konto.profil
      s.konten = { ...(this.konto.konten[this.konto.profil] ?? {}) }
    }
    if (this.konto.plan) s.plan = this.konto.plan
    if (this.konto.nutzung) s.nutzung = { ...this.konto.nutzung }
    const ab = this.konto.profil ? (this.konto.abgelaufen[this.konto.profil] ?? []) : []
    if (this.keyFehler) s.fehler = this.keyFehler
    else if (!key && this.konto.profile.length) s.fehler = 'Der API-Schlüssel fehlt. Verbinde den Posting-Dienst neu.'
    else if (key && this.konto.profile.length > 1 && !this.konto.profil) s.fehler = 'Wähle ein Profil.'
    else if (key && !this.konto.profile.length) s.fehler = 'Lege auf upload-post.com ein Profil an und verbinde dort deine Konten.'
    else if (ab.length) s.fehler = `Verbindung abgelaufen bei ${ab.map((p) => UP_NAME[p]).join(', ')}. Verbinde auf upload-post.com unter Manage Users neu.`
    return s
  }

  /** Profile und Konten neu holen (GET /uploadposts/users). */
  private async kontenHolen(key?: string): Promise<KontoDatei> {
    const { body } = await this.api<{ profiles?: unknown[]; plan?: string }>('uploadposts/users', { key })
    const neu: KontoDatei = { ...this.konto, profile: [], konten: {}, abgelaufen: {} }
    for (const p of body.profiles ?? []) {
      if (!isObject(p) || typeof p.username !== 'string' || !p.username) continue
      const { konten, abgelaufen } = upKontenAus(p)
      neu.profile.push(p.username)
      neu.konten[p.username] = konten
      neu.abgelaufen[p.username] = abgelaufen
    }
    if (typeof body.plan === 'string' && !neu.plan) neu.plan = body.plan
    if (neu.profil && !neu.profile.includes(neu.profil)) delete neu.profil
    if (!neu.profil && neu.profile.length === 1) neu.profil = neu.profile[0]
    this.kontenAt = Date.now()
    return neu
  }

  /** Tarif und Kontingent (GET /uploadposts/me). Gilt zugleich als Prüfung des Schlüssels. */
  private async ichHolen(key?: string): Promise<Pick<KontoDatei, 'plan' | 'nutzung'>> {
    const { body } = await this.api<{ plan?: string; api_usage?: { used?: number | null; limit?: number | null; unlimited?: boolean } | null }>('uploadposts/me', { key })
    const u = body.api_usage
    return {
      ...(typeof body.plan === 'string' ? { plan: body.plan } : {}),
      ...(u && (u.unlimited || typeof u.used === 'number') ? { nutzung: { genutzt: typeof u.used === 'number' ? u.used : 0, max: u.unlimited ? null : typeof u.limit === 'number' ? u.limit : null } } : {})
    }
  }

  async verbinden(roh: string): Promise<UpStatus> {
    const key = roh.trim()
    if (!key) return { ...this.status(), fehler: 'Bitte einen API-Schlüssel eingeben.' }
    if (key.length > 4000 || /\s/.test(key)) return { ...this.status(), fehler: 'Das sieht nicht wie ein API-Schlüssel aus.' }
    let ich: Pick<KontoDatei, 'plan' | 'nutzung'>
    let konten: KontoDatei
    try {
      ich = await this.ichHolen(key)
      konten = await this.kontenHolen(key)
    } catch (e) {
      // Ein abgelehnter neuer Schlüssel ist kein Fehler am alten.
      if ((e as UpFehler).http === 401) this.keyFehler = ''
      return { ...this.status(), fehler: (e as Error).message }
    }
    const err = this.d.key.set(key)
    if (typeof err === 'string' && err) return { ...this.status(), fehler: err }
    this.keyFehler = ''
    this.konto = { ...konten, ...ich, plan: ich.plan ?? konten.plan }
    writeJson(this.kontoFile, this.konto)
    this.log(`verbunden, Tarif ${this.konto.plan ?? '?'}, Profile: ${this.konto.profile.join(', ') || 'keins'}`)
    this.d.changed()
    return this.status()
  }

  async profilWaehlen(profil: string): Promise<UpStatus> {
    if (!this.d.key.get()) return { ...this.status(), fehler: 'Der Posting-Dienst ist nicht verbunden.' }
    try {
      this.konto = await this.kontenHolen()
    } catch (e) {
      return { ...this.status(), fehler: (e as Error).message }
    }
    if (!this.konto.profile.includes(profil)) {
      writeJson(this.kontoFile, this.konto)
      return { ...this.status(), fehler: `Das Profil „${profil}“ gibt es bei Upload-Post nicht.` }
    }
    this.konto.profil = profil
    writeJson(this.kontoFile, this.konto)
    this.d.changed()
    return this.status()
  }

  /**
   * Trennen: geplante Posts bei Upload-Post vorher abbrechen, sonst gingen sie ohne Kontrolle aus BaxOS raus.
   * Was sich nicht abbrechen lässt, bleibt mit Hinweis stehen.
   */
  async trennen(): Promise<UpStatus> {
    for (const p of this.posts.filter((x) => x.status === 'geplant' && x.jobId)) await this.jobLoeschen(p).catch(() => undefined)
    // Was nicht abgebrochen ist, liegt weiter bei Upload-Post. Mit demselben Schlüssel holt BaxOS den Stand wieder.
    for (const p of this.posts) {
      if (this.offen(p)) p.fehler = p.fehler ?? 'Getrennt, BaxOS sieht den Stand nicht mehr. Schau im Dashboard von Upload-Post nach.'
    }
    this.d.key.set(null)
    this.keyFehler = ''
    this.konto = { ...LEER }
    writeJson(this.kontoFile, this.konto)
    this.melden()
    return this.status()
  }

  // ── Posts ──

  liste(): UpPost[] {
    return [...this.posts].sort((a, b) => (b.geplantFuer ?? b.at).localeCompare(a.geplantFuer ?? a.at)).map((p) => this.oeffentlich(p))
  }

  /** Für upPosts(): Liste sofort, Stand im Hintergrund auffrischen (höchstens einmal pro Minute). */
  listeAuffrischen(): UpPost[] {
    if (Date.now() - this.aufgefrischt > UP_AUFFRISCHEN_MS && this.posts.some((p) => this.offen(p))) {
      this.aufgefrischt = Date.now()
      void this.tick()
    }
    return this.liste()
  }

  /** Plattformen dieser Karte, die schon gepostet, geplant oder unterwegs sind. */
  private belegt(karte: string, plattformen: UpPlattform[]): { pl: UpPlattform; p: PostEintrag }[] {
    const out: { pl: UpPlattform; p: PostEintrag }[] = []
    for (const pl of plattformen) {
      const p = this.posts.find((x) => x.karte === karte && x.plattformen.includes(pl) && (x.status === 'geplant' || x.status === 'laeuft' || x.ergebnisse[pl]?.ok))
      if (p) out.push({ pl, p })
    }
    return out
  }

  /** Prüft alles vor dem Posten. '' = in Ordnung. */
  private async pruefen(e: UpPostEingabe): Promise<string> {
    if (!this.d.key.get() || this.keyFehler) return this.keyFehler || 'Der Posting-Dienst ist nicht verbunden. Verbinde ihn unter Einstellungen, Konten und Verbindungen.'
    if (!e.plattformen.length) return 'Wähle mindestens eine Plattform.'
    if (Date.now() - this.kontenAt > 5 * 60_000) {
      try {
        this.konto = await this.kontenHolen()
        writeJson(this.kontoFile, this.konto)
      } catch (x) {
        if ((x as UpFehler).http === 401) return (x as Error).message
        /* sonst mit dem letzten Stand weiter */
      }
    }
    const profil = this.konto.profil
    if (!profil) return this.konto.profile.length ? 'Wähle unter Einstellungen ein Profil von Upload-Post.' : 'Lege auf upload-post.com ein Profil an und verbinde dort deine Konten.'
    const konten = this.konto.konten[profil] ?? {}
    const fehlt = e.plattformen.filter((p) => !konten[p])
    if (fehlt.length) return `Im Profil „${profil}“ ist kein Konto verbunden für ${fehlt.map((p) => UP_NAME[p]).join(', ')}. Verbinde es auf upload-post.com unter Manage Users.`
    const ab = e.plattformen.filter((p) => (this.konto.abgelaufen[profil] ?? []).includes(p))
    if (ab.length) return `Die Verbindung zu ${ab.map((p) => UP_NAME[p]).join(', ')} ist abgelaufen. Verbinde auf upload-post.com unter Manage Users neu.`
    if (e.plattformen.includes('tiktok') && istFreiTarif(this.konto.plan)) return UP_TARIF_HINWEIS
    const doppelt = this.belegt(e.karte, e.plattformen)
    if (doppelt.length) {
      const teile = doppelt.map(({ pl, p }) => (p.ergebnisse[pl]?.ok ? `auf ${UP_NAME[pl]} schon veröffentlicht${p.ergebnisse[pl]?.url ? ` (${p.ergebnisse[pl]?.url})` : ''}` : `für ${UP_NAME[pl]} schon ${p.status === 'geplant' ? 'geplant' : 'unterwegs'}`))
      return `Dieses Video ist ${teile.join(', ')}.`
    }
    const f = this.d.datei(e.karte)
    if (!f) return 'Das Video ist nicht mehr da.'
    const text = upTextProbleme(e, f.titel)
    if (text.length) return text.join(' ')
    let groesse = 0
    try {
      groesse = statSync(f.pfad).size
    } catch {
      return 'Die Videodatei fehlt.'
    }
    const ausgabe = this.d.probe ? await this.d.probe(f.pfad).catch(() => '') : ''
    const probleme = e.plattformen.flatMap((p) => upVideoProbleme(p, { datei: f.pfad, bytes: groesse, ausgabe: ausgabe || null }))
    if (probleme.length) return `Das Video passt nicht: ${probleme.join(' ')}`
    if (!e.trotzdem) {
      const g = this.d.freigabe(e.karte)
      if (!g.ok) return `Unter der Mindestlatte: ${g.fehlt.join(', ') || 'nicht freigegeben'}.`
    }
    return ''
  }

  async posten(e: UpPostEingabe): Promise<UpPost | { fehler: string }> {
    // Zwei schnelle Klicks: der zweite sieht den ersten schon in der Liste, bevor geprüft wird.
    const sperre = `karte:${e.karte}`
    if (this.laufend.has(sperre)) return { fehler: 'Dieses Video wird gerade geprüft.' }
    this.laufend.add(sperre)
    try {
      const fehler = await this.pruefen(e)
      if (fehler) return { fehler }
      const jetzt = this.now()
      const wann = e.wann ? Date.parse(e.wann) : NaN
      const geplant = Number.isFinite(wann) && wann > jetzt.getTime() + 60_000
      if (geplant && wann > jetzt.getTime() + 365 * 24 * 3600_000) return { fehler: 'Planen geht höchstens ein Jahr im Voraus.' }
      const f = this.d.datei(e.karte)!
      const p: PostEintrag = {
        id: `bax-${randomUUID()}`,
        karte: e.karte,
        ...(e.produktion ? { produktion: e.produktion } : {}),
        titel: f.titel || 'Video',
        plattformen: UP_PLATTFORMEN.filter((x) => e.plattformen.includes(x)),
        caption: e.caption,
        status: 'laeuft',
        schritt: 'Hochladen',
        ...(geplant ? { geplantFuer: new Date(wann).toISOString() } : {}),
        at: jetzt.toISOString(),
        ergebnisse: {},
        ...(e.trotzdem ? { trotzdem: true } : {})
      }
      this.posts.push(p)
      this.melden()
      this.log(`${geplant ? 'plant' : 'startet'}: ${p.titel} auf ${p.plattformen.join(', ')} (${p.id})`)
      void this.hochladen(p.id, e)
      return this.oeffentlich(p)
    } finally {
      this.laufend.delete(sperre)
    }
  }

  /** Lädt einmal zu allen Plattformen hoch. Nie zweimal: Sperre im Prozess, requestId/jobId im Eintrag, Idempotency-Key. */
  private async hochladen(id: string, e: UpPostEingabe): Promise<void> {
    const p = this.posts.find((x) => x.id === id)
    if (!p || p.requestId || p.jobId || this.laufend.has(id) || p.status !== 'laeuft') return
    this.laufend.add(id)
    const ctrl = new AbortController()
    this.abbruch.set(id, ctrl)
    try {
      const f = this.d.datei(p.karte)
      if (!f) throw new UpFehler('Das Video ist nicht mehr da.')
      const ausgabe = this.d.probe ? await this.d.probe(f.pfad).catch(() => '') : ''
      const info = ausgabe ? clipInfoAus(ausgabe) : null
      const form = new FormData()
      for (const [k, v] of upFormFelder({
        id: p.id,
        profil: this.konto.profil!,
        plattformen: p.plattformen,
        caption: p.caption,
        titel: ytTitel(e, f.titel),
        ...(e.beschreibung ? { beschreibung: e.beschreibung } : {}),
        ...(e.tags ? { tags: e.tags } : {}),
        ...(p.geplantFuer ? { wann: p.geplantFuer, zeitzone: this.d.zeitzone?.() ?? Intl.DateTimeFormat().resolvedOptions().timeZone } : {}),
        facebook: facebookArt(info)
      }))
        form.append(k, v)
      const blob = await (this.d.lesen ?? ((x: string) => openAsBlob(x, { type: 'video/mp4' })))(f.pfad)
      form.append('video', blob, basename(f.pfad))
      let antwort: { body: unknown; http: number }
      try {
        antwort = await this.api('upload', { method: 'POST', body: form, headers: { 'Idempotency-Key': p.id }, signal: ctrl.signal, erlaubt: [400, 401, 403, 404, 409, 413, 429, 500, 502, 503] })
      } catch (x) {
        // Unklar, ob Upload-Post den Upload bekommen hat: nachsehen statt neu senden.
        if (ctrl.signal.aborted) return await this.nachAbbruch(p)
        const da = await this.nachsehen(p).catch(() => false)
        if (!da) throw x
        return
      }
      const a = upUploadAntwort(antwort.body, antwort.http)
      if (antwort.http === 401 && a.art === 'fehler') this.keyFehler = a.text
      if (a.art === 'fehler') throw new UpFehler(a.text, antwort.http)
      if (a.art === 'geplant') {
        p.jobId = a.jobId
        p.status = 'geplant'
        if (a.wann && Number.isFinite(Date.parse(a.wann))) p.geplantFuer = new Date(a.wann).toISOString()
        delete p.schritt
        delete p.fehler
        this.log(`geplant bei Upload-Post: ${p.titel} für ${p.geplantFuer} (Job ${a.jobId})`)
        this.melden()
        return
      }
      if (a.art === 'fertig') {
        this.abschliessen(p, a.ergebnisse)
        return
      }
      p.requestId = a.requestId ?? p.id
      p.schritt = 'Plattformen verarbeiten'
      this.melden()
      this.abbruch.delete(id)
      for (let i = 0; i < UP_POLL_MAX && p.status === 'laeuft'; i++) {
        await this.pause(UP_POLL_MS)
        await this.standHolen(p).catch((x) => this.log(`Status ${p.id}: ${(x as Error).message}`))
      }
      if (p.status === 'laeuft') {
        p.schritt = 'Plattformen verarbeiten noch. BaxOS schaut alle 10 Minuten nach.'
        this.melden()
      }
    } catch (x) {
      if (p.status === 'laeuft' && !p.requestId && !p.jobId) {
        p.status = 'fehler'
        p.fehler = x instanceof UpFehler ? x.message : `Unerwarteter Fehler: ${(x as Error).message}`
        delete p.schritt
        this.log(`fehler: ${p.titel}: ${p.fehler}`)
        this.melden()
      }
    } finally {
      this.laufend.delete(id)
      this.abbruch.delete(id)
    }
  }

  /** Nach einem abgebrochenen Upload: kam er trotzdem an? Geplant wird dann gelöscht, sofort läuft weiter. */
  private async nachAbbruch(p: PostEintrag): Promise<void> {
    const da = await this.nachsehen(p).catch(() => false)
    if (da && p.status === 'geplant' && p.jobId) await this.jobLoeschen(p).catch(() => undefined)
    if (!da) {
      p.status = 'abgebrochen'
      delete p.schritt
      this.melden()
    } else if (p.status === 'laeuft') {
      p.fehler = 'Abbrechen kam zu spät: Upload-Post hatte das Video schon.'
      this.melden()
    }
  }

  /**
   * Kam der Upload bei Upload-Post an? Sofort: Status zur eigenen request_id. Geplant: Liste der geplanten Posts
   * nach external_id. true = gefunden, Eintrag ist angepasst.
   */
  private async nachsehen(p: PostEintrag): Promise<boolean> {
    if (p.geplantFuer) {
      const { body } = await this.api<{ scheduled_posts?: { job_id?: string; external_id?: string; scheduled_date?: string }[] }>(`uploadposts/schedule?profile_username=${encodeURIComponent(this.konto.profil ?? '')}`)
      const j = (body.scheduled_posts ?? []).find((x) => x.external_id === p.id && x.job_id)
      if (!j) return false
      p.jobId = j.job_id
      p.status = 'geplant'
      delete p.schritt
      this.melden()
      return true
    }
    const { body, http } = await this.api<unknown>(`uploadposts/status?request_id=${encodeURIComponent(p.id)}`, { erlaubt: [404] })
    const s = upStandAus(body, http, p.plattformen)
    if (s.unbekannt) return false
    p.requestId = p.id
    p.schritt = 'Plattformen verarbeiten'
    this.stand(p, s)
    return true
  }

  /** Ergebnisse übernehmen und den Gesamtstatus setzen. */
  private abschliessen(p: PostEintrag, e: Partial<Record<UpPlattform, UpErgebnis>>): void {
    p.ergebnisse = { ...p.ergebnisse, ...e }
    for (const pl of p.plattformen) if (!p.ergebnisse[pl]) p.ergebnisse[pl] = { ok: false, fehler: 'Upload-Post hat für diese Plattform kein Ergebnis gemeldet.' }
    p.status = upGesamt(p.plattformen, p.ergebnisse)
    delete p.schritt
    if (p.status !== 'fehler') delete p.fehler
    else p.fehler = p.plattformen.map((pl) => p.ergebnisse[pl]?.fehler).find(Boolean) ?? 'Nichts veröffentlicht.'
    this.log(`${p.status}: ${p.titel} ${p.plattformen.map((pl) => `${pl}=${p.ergebnisse[pl]?.ok ? (p.ergebnisse[pl]?.url ?? 'ok') : 'fehler'}`).join(' ')}`)
    this.melden()
  }

  private stand(p: PostEintrag, s: ReturnType<typeof upStandAus>): void {
    if (s.fertig) return this.abschliessen(p, s.ergebnisse)
    const vorher = JSON.stringify([p.ergebnisse, p.status])
    p.ergebnisse = { ...p.ergebnisse, ...s.ergebnisse }
    if (p.jobId && !s.wartet && p.status === 'geplant') {
      p.status = 'laeuft'
      p.schritt = 'Plattformen verarbeiten'
    }
    if (JSON.stringify([p.ergebnisse, p.status]) !== vorher) this.melden()
  }

  /** Einmal den Stand eines laufenden oder fälligen Posts abfragen. */
  private async standHolen(p: PostEintrag): Promise<void> {
    if (p.requestId) {
      const { body, http } = await this.api<unknown>(`uploadposts/status?request_id=${encodeURIComponent(p.requestId)}`, { erlaubt: [404] })
      const s = upStandAus(body, http, p.plattformen)
      if (!s.unbekannt) this.stand(p, s)
      return
    }
    if (!p.jobId) return
    const { body, http } = await this.api<unknown>(`uploadposts/status?job_id=${encodeURIComponent(p.jobId)}`, { erlaubt: [404] })
    const s = upStandAus(body, http, p.plattformen)
    if (!s.unbekannt) return this.stand(p, s)
    // Nach dem Veröffentlichen steht der Job im Verlauf.
    const v = await this.api<unknown>(`uploadposts/history?job_id=${encodeURIComponent(p.jobId)}&limit=10`)
    const e = upVerlaufAus(v.body)
    if (p.plattformen.some((pl) => e[pl])) return this.abschliessen(p, e)
    const faellig = p.geplantFuer ? Date.parse(p.geplantFuer) : 0
    if (this.now().getTime() - faellig > UP_VERLOREN_MS) {
      p.status = 'fehler'
      p.fehler = 'Upload-Post kennt den geplanten Post nicht mehr. Schau im Dashboard von Upload-Post nach.'
      delete p.schritt
      this.melden()
    }
  }

  /** Noch nicht abgeschlossen: läuft oder ist geplant. */
  private offen(p: PostEintrag): boolean {
    return p.status === 'laeuft' || p.status === 'geplant'
  }

  /** DELETE /uploadposts/schedule/{job}. 404: erst nachsehen, ob er schon raus ist. */
  private async jobLoeschen(p: PostEintrag): Promise<void> {
    const { http } = await this.api(`uploadposts/schedule/${encodeURIComponent(p.jobId!)}`, { method: 'DELETE', erlaubt: [404] })
    if (http === 404) {
      await this.standHolen(p).catch(() => undefined)
      if (p.status !== 'geplant') return
    }
    p.status = 'abgebrochen'
    delete p.fehler
    delete p.schritt
    this.log(`abgebrochen: ${p.titel} (Job ${p.jobId})`)
    this.melden()
  }

  async abbrechen(id: string): Promise<UpPost[]> {
    const p = this.posts.find((x) => x.id === id)
    if (p?.status === 'geplant' && p.jobId) {
      try {
        await this.jobLoeschen(p)
      } catch (e) {
        p.fehler = `Abbrechen ging nicht: ${(e as Error).message}`
        this.melden()
      }
    } else if (p?.status === 'laeuft' && !p.requestId && !p.jobId) {
      // Nur während des Hochladens. Danach liegt der Post bei Upload-Post und läuft.
      this.abbruch.get(id)?.abort()
    }
    return this.liste()
  }

  /** Stand aller offenen Posts holen: laufende immer, geplante ab ihrem Termin. Hängende Uploads klären. */
  async tick(): Promise<void> {
    if (this.tickLaeuft || !this.d.key.get()) return
    this.tickLaeuft = true
    try {
      const jetzt = this.now().getTime()
      for (const p of this.posts.filter((x) => this.offen(x) && !this.laufend.has(x.id))) {
        try {
          if (p.status === 'laeuft' && !p.requestId && !p.jobId) {
            // BaxOS wurde beim Hochladen beendet. Nie neu senden, nur nachsehen.
            const da = await this.nachsehen(p)
            if (!da) {
              p.status = 'fehler'
              p.fehler = UP_UNTERBROCHEN
              delete p.schritt
              this.melden()
            }
          } else if (p.status === 'laeuft' || (p.geplantFuer && Date.parse(p.geplantFuer) <= jetzt)) {
            await this.standHolen(p)
          }
        } catch (e) {
          this.log(`Stand ${p.id}: ${(e as Error).message}`)
        }
      }
    } finally {
      this.tickLaeuft = false
    }
  }

  start(): void {
    if (this.timer) return
    this.timer = setInterval(() => void this.tick(), UP_TICK_MS)
    void this.tick()
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    this.save()
  }
}
