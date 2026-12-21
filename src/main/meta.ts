import { randomUUID } from 'node:crypto'
import { mkdirSync, statSync, rmSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { captionFehler, istInstagramToken, META_GRAPH, META_IG_GRAPH, META_RECHTE, META_RECHTE_IG, META_UPLOAD, metaFehlerText, videoProbleme, type MetaKonto, type MetaPost, type MetaPostEingabe, type MetaStatus } from '../shared/meta'
import { isArray, isObject, readJson, writeJson } from './store'
import { Secrets, type Cipher } from './secrets'
import { ffmpegInfo } from './video'

/*
 * META: Reels auf Instagram posten (Graph API, Content Publishing mit Resumable Upload).
 * Ablauf: Container anlegen (POST /{ig}/media, REELS, resumable) → Bytes an rupload.facebook.com → Status abfragen
 * bis FINISHED → POST /{ig}/media_publish → Permalink holen. Das Token bleibt im Main-Prozess; die Oberfläche sieht
 * nur „verbunden“. Gepostet wird nur auf Klick oder zu einem Termin, den du geplant hast. Kein Agent-Werkzeug.
 */

export interface MetaDeps {
  /** Ordner für posts.json und konto.json. */
  dir: string
  fetch: (url: string, init?: RequestInit) => Promise<Response>
  /** Token im Schlüsselbund. set gibt optional eine Fehlermeldung zurück (z. B. keine sichere Ablage). */
  token: { get(): string | null; set(t: string | null): void | string }
  /** Videodatei und Titel einer Board-Karte. null = keine Videokarte. */
  datei: (karte: string) => { pfad: string; titel: string } | null
  ffmpeg: () => string | null
  /** Mindestlatte: ist das Video gut genug zum Posten? fehlt nennt, was noch fehlt. */
  freigabe: (karte: string) => { ok: boolean; fehlt: string[] }
  changed: () => void
  now?: () => Date
  log?: (t: string) => void
  /** Ausgabe von „ffmpeg -i“ (Tests ersetzen sie). */
  probe?: (ffmpeg: string, datei: string) => Promise<string>
  /** Warten zwischen zwei Statusabfragen (Tests ersetzen es). */
  pause?: (ms: number) => Promise<void>
  /**
   * REEL-FORMAT: wandelt das Video vor dem Hochladen in das genaue Reel-Format um (H.264 High, yuv420p, 30 fps,
   * AAC 128 kbps, Index am Dateianfang). Liefert den Pfad der neuen Datei oder null (dann geht das Original hoch).
   */
  vorbereiten?: (quelle: string, id: string) => Promise<string | null>
}

/** Gespeicherter Post: dazu, was BaxOS für einen späteren Lauf braucht. */
interface PostEintrag extends MetaPost {
  trotzdem?: boolean
  container?: string
}

export const META_POLL_MS = 5_000
export const META_POLL_MAX = 120 // 120 × 5 s = 10 Minuten
/** Ein Termin, den BaxOS um mehr als so viel verpasst hat (Rechner aus), wird nicht mehr gepostet. */
export const META_VERPASST_MS = 2 * 60 * 60_000
export const META_TICK_MS = 60_000

export const META_UNTERBROCHEN = 'BaxOS wurde beendet, während der Post lief. Schau auf Instagram nach, ob er erschienen ist, bevor du ihn neu planst.'

const STATI = new Set(['geplant', 'laeuft', 'veroeffentlicht', 'fehler', 'abgebrochen'])
const istPost = (v: unknown): v is PostEintrag => isObject(v) && typeof v.id === 'string' && typeof v.karte === 'string' && typeof v.caption === 'string' && typeof v.status === 'string' && STATI.has(v.status)

/** Token-Ablage außerhalb von secrets.json: so landet es nie in der Umgebung der Agent-Läufe. */
export function metaTokenAblage(dir: string, cipher: Cipher): { get(): string | null; set(t: string | null): string } {
  mkdirSync(dir, { recursive: true })
  const s = new Secrets(join(dir, 'token.json'), cipher)
  return { get: () => s.get('META_ACCESS_TOKEN') ?? null, set: (t) => s.set('META_ACCESS_TOKEN', t ?? '') }
}

class MetaFehler extends Error {}

export class MetaHub {
  private posts: PostEintrag[]
  private konto: MetaKonto | null
  private tokenFehler = ''
  private limit: { genutzt: number; max: number } | undefined
  private limitAt = 0
  private timer: ReturnType<typeof setInterval> | null = null
  /** Posts, die gerade in diesem Prozess laufen. Schutz vor doppeltem Posten. */
  private laufend = new Set<string>()
  private abbruch = new Set<string>()
  private tickLaeuft = false
  private readonly file: string
  private readonly kontoFile: string

  constructor(private readonly d: MetaDeps) {
    mkdirSync(d.dir, { recursive: true })
    this.file = join(d.dir, 'posts.json')
    this.kontoFile = join(d.dir, 'konto.json')
    this.posts = readJson<PostEintrag[]>(this.file, [], { valid: (v): v is PostEintrag[] => isArray(v) && v.every(istPost) })
    const k = readJson<MetaKonto | null>(this.kontoFile, null, { valid: (v): v is MetaKonto | null => v === null || (isObject(v) && typeof v.igUserId === 'string') })
    this.konto = k
    // Nach einem Absturz oder Beenden mitten im Posten: nie von selbst wiederholen, sondern klar melden.
    let geaendert = false
    for (const p of this.posts) {
      if (p.status === 'laeuft') {
        p.status = 'fehler'
        p.fehler = META_UNTERBROCHEN
        delete p.schritt
        geaendert = true
      }
    }
    if (geaendert) this.save()
  }

  private now(): Date {
    return this.d.now?.() ?? new Date()
  }

  private log(t: string): void {
    this.d.log?.(`[meta] ${t}`)
  }

  private save(): void {
    writeJson(this.file, this.posts)
  }

  private melden(): void {
    this.save()
    this.d.changed()
  }

  private oeffentlich(p: PostEintrag): MetaPost {
    const { trotzdem: _t, container: _c, ...rest } = p
    return { ...rest }
  }

  // ── Graph API ──

  private async graph<T>(pfad: string, o: { method?: 'GET' | 'POST'; params?: Record<string, string>; token?: string; api?: 'facebook' | 'instagram' } = {}): Promise<T> {
    const token = o.token ?? this.d.token.get()
    if (!token) throw new MetaFehler('Instagram ist nicht verbunden.')
    // GET: Angaben in der Adresse. POST: im Formular-Körper (Bildunterschriften sind lang).
    const qs = new URLSearchParams(o.params ?? {}).toString()
    const post = o.method === 'POST'
    // Instagram Login hat einen eigenen Server; Facebook Login (Seite mit Instagram) läuft über graph.facebook.com.
    const basis = (o.api ?? this.konto?.api ?? 'facebook') === 'instagram' ? META_IG_GRAPH : META_GRAPH
    const url = `${basis}/${pfad.replace(/^\//, '')}${qs && !post ? `?${qs}` : ''}`
    let r: Response
    try {
      r = await this.d.fetch(url, post ? { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body: qs } : { method: 'GET', headers: { Authorization: `Bearer ${token}` } })
    } catch {
      throw new MetaFehler('Keine Verbindung zu Instagram. Prüfe das Internet.')
    }
    const text = await r.text().catch(() => '')
    let body: unknown = text
    try {
      body = text ? JSON.parse(text) : {}
    } catch {
      /* Text bleibt */
    }
    if (!r.ok || (isObject(body) && 'error' in body)) {
      const satz = metaFehlerText(body, r.status)
      const code = isObject(body) && isObject(body.error) ? body.error.code : undefined
      if (code === 190) this.tokenFehler = satz
      throw new MetaFehler(satz)
    }
    return body as T
  }

  // ── Verbindung ──

  status(): MetaStatus {
    const verbunden = !!this.konto && !!this.d.token.get()
    const s: MetaStatus = { verbunden }
    if (this.konto) s.konto = { ...this.konto }
    if (this.tokenFehler) s.fehler = this.tokenFehler
    else if (this.konto && !this.d.token.get()) s.fehler = 'Das Token fehlt. Verbinde Instagram neu.'
    if (verbunden && this.limit) s.limit = { ...this.limit }
    if (verbunden && Date.now() - this.limitAt > 5 * 60_000) void this.limitHolen().catch(() => undefined)
    return s
  }

  /** Kontingent für Posts über die API (rollende 24 Stunden). */
  private async limitHolen(): Promise<{ genutzt: number; max: number } | undefined> {
    if (!this.konto) return undefined
    this.limitAt = Date.now()
    const r = await this.graph<{ data?: { quota_usage?: number; config?: { quota_total?: number } }[] }>(`${this.konto.igUserId}/content_publishing_limit`, { params: { fields: 'config,quota_usage' } })
    const x = r.data?.[0]
    if (!x || typeof x.quota_usage !== 'number') return this.limit
    const neu = { genutzt: x.quota_usage, max: typeof x.config?.quota_total === 'number' ? x.config.quota_total : 50 }
    const anders = !this.limit || this.limit.genutzt !== neu.genutzt || this.limit.max !== neu.max
    this.limit = neu
    if (anders) this.d.changed()
    return neu
  }

  async verbinden(tokenRoh: string): Promise<MetaStatus> {
    const token = tokenRoh.trim()
    if (!token) return { ...this.status(), fehler: 'Bitte ein Token eingeben.' }
    if (token.length > 4000 || /\s/.test(token)) return { ...this.status(), fehler: 'Das sieht nicht wie ein Token aus.' }
    // INSTAGRAM LOGIN: Tokens aus dem Anwendungsfall „Instagram API“ (IG…) gehören zu graph.instagram.com.
    if (istInstagramToken(token)) return this.verbindenInstagram(token)
    let konto: MetaKonto | null = null
    const weitere: string[] = []
    let fehler = ''
    let meFehlt = false
    try {
      // Nutzer-Token: Seiten mit verknüpftem Instagram-Konto.
      const r = await this.graph<{ data?: { name?: string; instagram_business_account?: { id?: string; username?: string } }[] }>('me/accounts', { token, params: { fields: 'name,instagram_business_account{id,username}', limit: '100' } })
      for (const s of r.data ?? []) {
        const ig = s.instagram_business_account
        if (!ig?.id) continue
        const k: MetaKonto = { igUserId: ig.id, ...(ig.username ? { username: ig.username } : {}), ...(s.name ? { seite: s.name } : {}) }
        if (!konto) konto = k
        else weitere.push(ig.username ? `@${ig.username}` : (s.name ?? ig.id))
      }
    } catch (e) {
      fehler = (e as Error).message
    }
    if (!konto) {
      // Seiten-Token: /me ist die Seite selbst.
      try {
        const s = await this.graph<{ name?: string; instagram_business_account?: { id?: string; username?: string } }>('me', { token, params: { fields: 'name,instagram_business_account{id,username}' } })
        const ig = s.instagram_business_account
        if (ig?.id) konto = { igUserId: ig.id, ...(ig.username ? { username: ig.username } : {}), ...(s.name ? { seite: s.name } : {}) }
      } catch {
        // Bei einem Nutzer-Token gibt es das Feld an /me nicht. Zählt nur, wenn auch /me/accounts scheiterte.
        meFehlt = true
      }
    }
    if (!konto && fehler && meFehlt) {
      // Vielleicht doch ein Token aus dem Instagram Login ohne das übliche IG am Anfang.
      const ig = await this.verbindenInstagram(token, true)
      if (ig.verbunden) return ig
    }
    if (!konto) {
      const grund = fehler && meFehlt ? fehler : 'Kein Instagram-Business- oder Creator-Konto gefunden. Verknüpfe es mit einer Facebook-Seite und gib dem Token die Rechte ' + META_RECHTE.join(', ') + '.'
      return { ...this.status(), fehler: grund }
    }
    // Fehlende Rechte nennen, wenn Meta sie verrät (geht nur mit Nutzer-Token).
    try {
      const p = await this.graph<{ data?: { permission?: string; status?: string }[] }>('me/permissions', { token })
      const da = new Set((p.data ?? []).filter((x) => x.status === 'granted').map((x) => x.permission))
      const fehlt = META_RECHTE.filter((r) => !da.has(r))
      if (p.data?.length && fehlt.length) return { ...this.status(), fehler: `Dem Token fehlen Rechte: ${fehlt.join(', ')}.` }
    } catch {
      /* Seiten-Token: Rechte lassen sich so nicht abfragen. */
    }
    const err = this.d.token.set(token)
    if (typeof err === 'string' && err) return { ...this.status(), fehler: err }
    this.konto = konto
    this.tokenFehler = ''
    this.limit = undefined
    this.limitAt = 0
    writeJson(this.kontoFile, konto)
    this.log(`verbunden als ${konto.username ?? konto.igUserId}${weitere.length ? `, weitere Konten: ${weitere.join(', ')}` : ''}`)
    this.d.changed()
    const s = this.status()
    return weitere.length ? { ...s, fehler: `Verbunden mit ${konto.username ? `@${konto.username}` : konto.igUserId}. Weitere Konten am Token: ${weitere.join(', ')}.` } : s
  }

  /** Instagram Login: das Token gehört direkt zum Instagram-Konto (ohne Facebook-Seite). */
  private async verbindenInstagram(token: string, still = false): Promise<MetaStatus> {
    let me: { id?: string; user_id?: string; username?: string; account_type?: string }
    try {
      me = await this.graph('me', { token, api: 'instagram', params: { fields: 'user_id,username,account_type' } })
    } catch (e) {
      return { ...this.status(), ...(still ? {} : { fehler: `Instagram Login: ${(e as Error).message}` }) }
    }
    const id = me.user_id ?? me.id
    if (!id) return { ...this.status(), fehler: 'Instagram hat kein Konto zum Token genannt.' }
    if (me.account_type && !['BUSINESS', 'MEDIA_CREATOR', 'CREATOR'].includes(me.account_type.toUpperCase()))
      return { ...this.status(), fehler: `@${me.username ?? id} ist ein privates Konto. Stell es in Instagram auf ein professionelles Konto (Business oder Creator) um.` }
    const konto: MetaKonto = { igUserId: String(id), api: 'instagram', ...(me.username ? { username: me.username } : {}) }
    const err = this.d.token.set(token)
    if (typeof err === 'string' && err) return { ...this.status(), fehler: err }
    this.konto = konto
    this.tokenFehler = ''
    this.limit = undefined
    this.limitAt = 0
    writeJson(this.kontoFile, konto)
    this.log(`verbunden über Instagram Login als ${konto.username ?? konto.igUserId} (Rechte: ${META_RECHTE_IG.join(', ')})`)
    this.d.changed()
    return this.status()
  }

  trennen(): MetaStatus {
    this.d.token.set(null)
    this.konto = null
    this.tokenFehler = ''
    this.limit = undefined
    writeJson(this.kontoFile, null)
    // Geplante Posts laufen ohne Verbindung ins Leere: abbrechen statt später scheitern.
    for (const p of this.posts) {
      if (p.status === 'geplant') {
        p.status = 'abgebrochen'
        p.fehler = 'Instagram wurde getrennt.'
      }
    }
    this.melden()
    return this.status()
  }

  // ── Posts ──

  liste(): MetaPost[] {
    return [...this.posts].sort((a, b) => (b.geplantFuer ?? b.at).localeCompare(a.geplantFuer ?? a.at)).map((p) => this.oeffentlich(p))
  }

  /** Prüft alles vor dem Posten. '' = in Ordnung. */
  private async pruefen(karte: string, caption: string, trotzdem: boolean): Promise<string> {
    if (!this.konto || !this.d.token.get()) return 'Instagram ist nicht verbunden. Verbinde es unter Einstellungen, Konten und Verbindungen.'
    const c = captionFehler(caption)
    if (c) return c
    const f = this.d.datei(karte)
    if (!f) return 'Das Video ist nicht mehr da.'
    let bytes = 0
    try {
      bytes = statSync(f.pfad).size
    } catch {
      return 'Die Videodatei fehlt.'
    }
    const ff = this.d.ffmpeg()
    const ausgabe = ff ? await (this.d.probe ?? ffmpegInfo)(ff, f.pfad).catch(() => '') : null
    const probleme = videoProbleme({ datei: f.pfad, bytes, ausgabe: ausgabe === '' ? null : ausgabe })
    if (probleme.length) return `Das Video passt nicht für Reels: ${probleme.join(' ')}`
    if (!trotzdem) {
      const g = this.d.freigabe(karte)
      if (!g.ok) return `Unter der Mindestlatte: ${g.fehlt.join(', ') || 'nicht freigegeben'}.`
    }
    return ''
  }

  async posten(e: MetaPostEingabe): Promise<MetaPost | { fehler: string }> {
    const doppelt = this.posts.find((p) => p.karte === e.karte && (p.status === 'geplant' || p.status === 'laeuft' || p.status === 'veroeffentlicht'))
    if (doppelt) {
      if (doppelt.status === 'veroeffentlicht') return { fehler: `Dieses Video ist schon veröffentlicht${doppelt.permalink ? `: ${doppelt.permalink}` : '.'}` }
      return { fehler: doppelt.status === 'laeuft' ? 'Dieses Video wird gerade gepostet.' : 'Für dieses Video ist schon ein Post geplant.' }
    }
    const fehler = await this.pruefen(e.karte, e.caption, !!e.trotzdem)
    if (fehler) return { fehler }
    const jetzt = this.now()
    const wann = e.wann ? Date.parse(e.wann) : NaN
    const geplant = Number.isFinite(wann) && wann > jetzt.getTime() + 60_000
    const p: PostEintrag = {
      id: randomUUID(),
      karte: e.karte,
      ...(e.produktion ? { produktion: e.produktion } : {}),
      titel: this.d.datei(e.karte)?.titel ?? 'Video',
      caption: e.caption,
      status: geplant ? 'geplant' : 'laeuft',
      ...(geplant ? { geplantFuer: new Date(wann).toISOString() } : {}),
      at: jetzt.toISOString(),
      ...(e.trotzdem ? { trotzdem: true } : {})
    }
    this.posts.push(p)
    this.melden()
    this.log(`${geplant ? 'geplant' : 'startet'}: ${p.titel} (${p.id})`)
    if (!geplant) void this.ausfuehren(p.id)
    return this.oeffentlich(p)
  }

  abbrechen(id: string): MetaPost[] {
    const p = this.posts.find((x) => x.id === id)
    if (p?.status === 'geplant') {
      p.status = 'abgebrochen'
      this.melden()
    } else if (p?.status === 'laeuft' && p.schritt !== 'Veröffentlichen') {
      // Vor dem Veröffentlichen hält der Lauf an. Danach ist es zu spät.
      this.abbruch.add(id)
    }
    return this.liste()
  }

  /** Führt einen Post aus. Nie zweimal: Sperre im Prozess, mediaId im Eintrag. */
  async ausfuehren(id: string): Promise<void> {
    const p = this.posts.find((x) => x.id === id)
    if (!p || p.mediaId || this.laufend.has(id) || (p.status !== 'laeuft' && p.status !== 'geplant')) return
    this.laufend.add(id)
    const schritt = (s: string): void => {
      p.schritt = s
      this.melden()
    }
    const halt = (): boolean => {
      if (!this.abbruch.has(id)) return false
      p.status = 'abgebrochen'
      delete p.schritt
      this.melden()
      return true
    }
    try {
      p.status = 'laeuft'
      delete p.fehler
      schritt('Prüfen')
      // Geplante Posts kurz vor dem Lauf erneut prüfen: Datei, Verbindung, Mindestlatte.
      const fehler = await this.pruefen(p.karte, p.caption, !!p.trotzdem)
      if (fehler) throw new MetaFehler(fehler)
      const konto = this.konto!
      const token = this.d.token.get()!
      const f = this.d.datei(p.karte)!
      const limit = await this.limitHolen().catch(() => undefined)
      if (limit && limit.genutzt >= limit.max) throw new MetaFehler(`Tageslimit erreicht: ${limit.genutzt} von ${limit.max} Posts in 24 Stunden.`)

      schritt('Video vorbereiten')
      // REEL-FORMAT: Der Upload-Server von Meta lehnt Dateien abseits der Reel-Vorgabe oft mit „Request processing
      // failed“ ab (etwa Ton über 128 kbps oder Index am Dateiende). Darum erst umwandeln, sonst das Original.
      const vorbereitet = this.d.vorbereiten ? await this.d.vorbereiten(f.pfad, p.id).catch(() => null) : null
      const daten = await readFile(vorbereitet ?? f.pfad)
      if (halt()) return
      schritt('Hochladen')
      const container = async (): Promise<{ id: string; uri?: string }> => {
        const c = await this.graph<{ id?: string; uri?: string }>(`${konto.igUserId}/media`, { method: 'POST', token, params: { media_type: 'REELS', upload_type: 'resumable', caption: p.caption, share_to_feed: 'true' } })
        if (!c.id) throw new MetaFehler('Instagram hat keinen Upload angelegt.')
        p.container = c.id
        this.save()
        return { id: c.id, ...(c.uri ? { uri: c.uri } : {}) }
      }
      const hochladen = async (c: { id: string; uri?: string }): Promise<string | null> => {
        let up: Response
        try {
          up = await this.d.fetch(c.uri || `${META_UPLOAD}/${c.id}`, { method: 'POST', headers: { Authorization: `OAuth ${token}`, offset: '0', file_size: String(daten.byteLength), 'Content-Type': 'application/octet-stream' }, body: new Uint8Array(daten.buffer, daten.byteOffset, daten.byteLength) as unknown as BodyInit })
        } catch {
          return 'Hochladen abgebrochen. Prüfe das Internet.'
        }
        const upText = await up.text().catch(() => '')
        let upBody: unknown = upText
        try {
          upBody = upText ? JSON.parse(upText) : {}
        } catch {
          /* Text bleibt */
        }
        if (up.ok && !(isObject(upBody) && (upBody.success === false || 'error' in upBody || 'debug_info' in upBody))) return null
        return metaFehlerText(upBody, up.status)
      }
      // Bis zu drei Versuche: derselbe Upload noch einmal (Aussetzer bei Meta), dann ein neuer Upload.
      let c = await container()
      let upFehler = await hochladen(c)
      for (const [nr, neu] of [[2, false], [3, true]] as const) {
        if (!upFehler || halt()) break
        this.log(`Upload-Versuch ${nr - 1} fehlgeschlagen: ${upFehler}`)
        schritt(`Hochladen (Versuch ${nr})`)
        await (this.d.pause ?? ((ms) => new Promise((r) => setTimeout(r, ms))))(neu ? 8000 : 3000)
        if (neu) c = await container()
        upFehler = await hochladen(c)
      }
      // Die umgewandelte Datei wird nach dem Hochladen nicht mehr gebraucht.
      if (vorbereitet) rmSync(vorbereitet, { force: true })
      if (halt()) return
      if (upFehler) throw new MetaFehler(`Hochladen fehlgeschlagen (3 Versuche${vorbereitet ? ', Video im Reel-Format' : ''}). ${upFehler}`)

      schritt('Instagram verarbeitet')
      let fertig = false
      for (let i = 0; i < META_POLL_MAX && !fertig; i++) {
        if (halt()) return
        const s = await this.graph<{ status_code?: string; status?: string }>(c.id, { token, params: { fields: 'status_code,status' } })
        if (s.status_code === 'FINISHED') fertig = true
        else if (s.status_code === 'ERROR') throw new MetaFehler(`Instagram konnte das Video nicht verarbeiten.${s.status ? ` (${s.status})` : ''}`)
        else if (s.status_code === 'EXPIRED') throw new MetaFehler('Der Upload ist abgelaufen. Plane den Post neu.')
        else if (s.status_code === 'PUBLISHED') throw new MetaFehler('Dieser Upload ist schon veröffentlicht. Schau auf Instagram nach.')
        else await (this.d.pause ?? ((ms) => new Promise((r) => setTimeout(r, ms))))(META_POLL_MS)
      }
      if (!fertig) throw new MetaFehler('Instagram verarbeitet seit 10 Minuten. Schau später auf Instagram nach, ob der Post erschienen ist.')
      if (halt()) return

      schritt('Veröffentlichen')
      // Ab hier kein zweiter Versuch: ein Fehler nach dem Absenden könnte trotzdem veröffentlicht haben.
      const pub = await this.graph<{ id?: string }>(`${konto.igUserId}/media_publish`, { method: 'POST', token, params: { creation_id: c.id } })
      if (!pub.id) throw new MetaFehler('Instagram hat keine Medien-ID zurückgegeben. Schau auf Instagram nach.')
      p.mediaId = pub.id
      p.status = 'veroeffentlicht'
      delete p.schritt
      this.melden()
      try {
        const m = await this.graph<{ permalink?: string }>(pub.id, { token, params: { fields: 'permalink' } })
        if (m.permalink) p.permalink = m.permalink
      } catch {
        /* Permalink ist nur Zugabe. */
      }
      if (this.limit) this.limit = { ...this.limit, genutzt: this.limit.genutzt + 1 }
      this.log(`veröffentlicht: ${p.titel} ${p.permalink ?? p.mediaId}`)
      this.melden()
    } catch (e) {
      if (p.status !== 'veroeffentlicht') {
        p.status = 'fehler'
        p.fehler = e instanceof MetaFehler ? e.message : `Unerwarteter Fehler: ${(e as Error).message}`
        delete p.schritt
        this.log(`fehler: ${p.titel}: ${p.fehler}`)
        this.melden()
      }
    } finally {
      this.laufend.delete(id)
      this.abbruch.delete(id)
    }
  }

  /** Fällige geplante Posts nacheinander ausführen. Weit verpasste Termine (Rechner aus) werden nicht nachgeholt. */
  async tick(): Promise<void> {
    if (this.tickLaeuft) return
    this.tickLaeuft = true
    try {
      const jetzt = this.now().getTime()
      const faellig = this.posts.filter((p) => p.status === 'geplant' && p.geplantFuer && Date.parse(p.geplantFuer) <= jetzt).sort((a, b) => a.geplantFuer!.localeCompare(b.geplantFuer!))
      for (const p of faellig) {
        if (jetzt - Date.parse(p.geplantFuer!) > META_VERPASST_MS) {
          p.status = 'fehler'
          p.fehler = 'Termin verpasst, BaxOS war zu der Zeit aus. Plane den Post neu.'
          this.melden()
          continue
        }
        await this.ausfuehren(p.id)
      }
    } finally {
      this.tickLaeuft = false
    }
  }

  start(): void {
    if (this.timer) return
    this.timer = setInterval(() => void this.tick(), META_TICK_MS)
    void this.tick()
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    this.save()
  }
}
