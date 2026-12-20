import { clipInfoAus, sekText, type ClipInfo } from './clipInfo'

/*
 * POSTING-DIENST (Upload-Post): fertige Videos auf TikTok, Instagram, YouTube und Facebook posten, mit einem
 * einzigen Aufruf an api.upload-post.com. Geplante Posts liegen auf dem Server von Upload-Post und gehen auch raus,
 * wenn dein Rechner aus ist. Reine Logik ohne Netz und ohne Electron, getestet in tests/uploadPost.test.ts.
 * Main-Prozess: src/main/uploadPost.ts (UploadPostHub), IPC: src/main/uploadPostIpc.ts.
 * Posten ist nach außen sichtbar: Auslöser sind nur ein Klick in BaxOS, nie ein Agent.
 */

export type UpPlattform = 'tiktok' | 'instagram' | 'youtube' | 'facebook'
export const UP_PLATTFORMEN: UpPlattform[] = ['tiktok', 'instagram', 'youtube', 'facebook']
export const UP_NAME: Record<UpPlattform, string> = { tiktok: 'TikTok', instagram: 'Instagram', youtube: 'YouTube', facebook: 'Facebook' }

export interface UpStatus {
  verbunden: boolean
  /** Gewähltes Profil bei Upload-Post (geht als „user“ in jeden Upload). */
  profil?: string
  /** Alle Profile am API-Schlüssel. */
  profile?: string[]
  /** Verbundene Konten im gewählten Profil, Wert = Anzeigename. */
  konten?: Partial<Record<UpPlattform, string>>
  fehler?: string
  /** Tarif laut Upload-Post (Default = kostenlos, Basic, Professional, …). */
  plan?: string
  /** Uploads im laufenden 30-Tage-Fenster. max null = unbegrenzt. */
  nutzung?: { genutzt: number; max: number | null }
}

export interface UpPostEingabe {
  karte: string
  produktion?: string
  plattformen: UpPlattform[]
  /** Text für TikTok, Instagram und Facebook. */
  caption: string
  /** YouTube-Titel. Fehlt = Titel der Videokarte. */
  titel?: string
  /** YouTube-Beschreibung. Fehlt = Caption. */
  beschreibung?: string
  /** YouTube-Tags. */
  tags?: string[]
  /** ISO-Zeit; fehlt = sofort */
  wann?: string
  /** Postet trotz verfehlter Mindestlatte (nur auf ausdrücklichen Klick) */
  trotzdem?: boolean
}

export type UpPostStatus = 'geplant' | 'laeuft' | 'veroeffentlicht' | 'teilweise' | 'fehler' | 'abgebrochen'

export interface UpErgebnis {
  ok: boolean
  url?: string
  fehler?: string
}

export interface UpPost {
  id: string
  karte: string
  produktion?: string
  titel: string
  plattformen: UpPlattform[]
  caption: string
  status: UpPostStatus
  geplantFuer?: string
  at: string
  ergebnisse: Partial<Record<UpPlattform, UpErgebnis>>
  fehler?: string
  schritt?: string
}

export interface UploadPostApi {
  upStatus(): Promise<UpStatus>
  upVerbinden(apiKey: string): Promise<UpStatus>
  upProfil(profil: string): Promise<UpStatus>
  upTrennen(): Promise<UpStatus>
  upPosten(e: UpPostEingabe): Promise<UpPost | { fehler: string }>
  upPosts(): Promise<UpPost[]>
  upAbbrechen(id: string): Promise<UpPost[]>
  onUpChanged(cb: () => void): () => void
}

/** Server von Upload-Post. Anmeldung: Kopfzeile „Authorization: Apikey …“. */
export const UP_API = 'https://api.upload-post.com/api'

/** Grenzen laut Doku von Upload-Post (Upload Video, Video Requirements) und der Plattformen. */
export const UP_GRENZEN = {
  captionMax: 2200,
  igHashtagsMax: 30,
  igMentionsMax: 20,
  tiktokMentionsMax: 30,
  ytTitelMax: 100,
  /** YouTube zählt die Beschreibung in Bytes. */
  ytBeschreibungBytes: 5000,
  /** Alle Tags zusammen, mit Kommas (Tags mit Leerzeichen zählen 2 Zeichen mehr). */
  ytTagsMax: 500,
  /** Direkt hochgeladene Datei bei Upload-Post. */
  maxBytes: 4 * 1024 ** 3,
  tiktokMaxBytes: 3 * 1024 ** 3,
  igMaxBytes: 300 * 1024 ** 2,
  minSek: 3,
  tiktokMaxSek: 600,
  igMaxSek: 15 * 60,
  /** YouTube Shorts: hochkant und höchstens 3 Minuten. */
  shortMaxSek: 180,
  /** Facebook-Seitenvideos: höchstens 4 Stunden. */
  fbMaxSek: 4 * 3600,
  fpsMin: 23,
  fpsMax: 60,
  /** Abweichung von 9:16, die noch als 9:16 gilt (z. B. 1080×1918). */
  toleranz: 0.01
} as const

/** Tarif-Hinweis, wie ihn Upload-Post im Dezember 2026 anbietet. */
export const UP_TARIF_HINWEIS = 'TikTok geht erst ab dem Basic-Tarif von Upload-Post (16 $ im Monat bei jährlicher Zahlung, sonst 24 $). Der kostenlose Tarif hat 10 Uploads im Monat und kein TikTok.'

const HASHTAG = /(?:^|[^\p{L}\p{N}_&])#[\p{L}\p{N}_]+/gu
const MENTION = /(?:^|[^\p{L}\p{N}_.])@[A-Za-z0-9_.]+/gu
const zeichen = (t: string): number => Array.from(t).length
const bytes = (t: string): number => new TextEncoder().encode(t).length

/** Kostenloser Tarif bei Upload-Post (heißt dort „Default“). */
export const istFreiTarif = (plan: string | undefined): boolean => !!plan && /^(default|free)$/i.test(plan.trim())

/** YouTube-Titel: eigener Titel, sonst Kartentitel (gekürzt auf 100 Zeichen), sonst erste Zeile der Caption. */
export function ytTitel(e: Pick<UpPostEingabe, 'titel' | 'caption'>, kartenTitel?: string): string {
  if (e.titel?.trim()) return e.titel.trim()
  const roh = (kartenTitel?.trim() || e.caption.split(/\r?\n/).find((z) => z.trim())?.trim() || 'Video').replace(/[<>]/g, '')
  if (zeichen(roh) <= UP_GRENZEN.ytTitelMax) return roh
  const kurz = Array.from(roh).slice(0, UP_GRENZEN.ytTitelMax - 1).join('')
  const wort = kurz.replace(/\s+\S*$/, '')
  return `${wort.length > 40 ? wort : kurz}…`
}

/** Prüft die Texte für die gewählten Plattformen. Leere Liste = in Ordnung. */
export function upTextProbleme(e: Pick<UpPostEingabe, 'plattformen' | 'caption' | 'titel' | 'beschreibung' | 'tags'>, kartenTitel?: string): string[] {
  const p: string[] = []
  const c = e.caption
  const n = zeichen(c)
  const tags = c.match(HASHTAG)?.length ?? 0
  const erwaehnt = c.match(MENTION)?.length ?? 0
  for (const pl of e.plattformen) {
    if ((pl === 'tiktok' || pl === 'instagram') && n > UP_GRENZEN.captionMax) p.push(`${UP_NAME[pl]}: Die Caption hat ${n} Zeichen. Erlaubt sind höchstens ${UP_GRENZEN.captionMax}.`)
    if (pl === 'instagram' && tags > UP_GRENZEN.igHashtagsMax) p.push(`Instagram: Die Caption hat ${tags} Hashtags. Erlaubt sind höchstens ${UP_GRENZEN.igHashtagsMax}.`)
    if (pl === 'instagram' && erwaehnt > UP_GRENZEN.igMentionsMax) p.push(`Instagram: Die Caption erwähnt ${erwaehnt} Konten. Erlaubt sind höchstens ${UP_GRENZEN.igMentionsMax}.`)
    if (pl === 'tiktok' && erwaehnt > UP_GRENZEN.tiktokMentionsMax) p.push(`TikTok: Die Caption erwähnt ${erwaehnt} Konten. Erlaubt sind höchstens ${UP_GRENZEN.tiktokMentionsMax}.`)
    if (pl === 'youtube') {
      const t = ytTitel(e, kartenTitel)
      if (zeichen(t) > UP_GRENZEN.ytTitelMax) p.push(`YouTube: Der Titel hat ${zeichen(t)} Zeichen. Erlaubt sind höchstens ${UP_GRENZEN.ytTitelMax}.`)
      if (/[<>]/.test(t)) p.push('YouTube: Der Titel darf kein < oder > enthalten.')
      const b = e.beschreibung ?? c
      if (bytes(b) > UP_GRENZEN.ytBeschreibungBytes) p.push(`YouTube: Die Beschreibung ist zu lang (${bytes(b)} Bytes). Erlaubt sind höchstens ${UP_GRENZEN.ytBeschreibungBytes}.`)
      if (/[<>]/.test(b)) p.push('YouTube: Die Beschreibung darf kein < oder > enthalten.')
      const tg = (e.tags ?? []).map((x) => x.trim()).filter(Boolean)
      const laenge = tg.reduce((s, x) => s + zeichen(x) + (/\s/.test(x) ? 2 : 0), 0) + Math.max(0, tg.length - 1)
      if (laenge > UP_GRENZEN.ytTagsMax) p.push(`YouTube: Die Tags haben zusammen ${laenge} Zeichen. Erlaubt sind höchstens ${UP_GRENZEN.ytTagsMax}.`)
      if (tg.some((x) => /[<>]/.test(x))) p.push('YouTube: Tags dürfen kein < oder > enthalten.')
    }
  }
  return p
}

/** Hochkant im Verhältnis 9:16 (mit kleiner Toleranz). */
export const istHochkant = (info: Pick<ClipInfo, 'breite' | 'hoehe'> | null): boolean => !!info?.breite && !!info.hoehe && Math.abs(info.breite / info.hoehe - 9 / 16) <= UP_GRENZEN.toleranz

/** YouTube macht aus einem hochkanten Video bis 3 Minuten einen Short, sonst ein normales Video. */
export const istShort = (info: ClipInfo | null): boolean => istHochkant(info) && info!.dauer !== null && info!.dauer <= UP_GRENZEN.shortMaxSek

/** Facebook: hochkant bis 90 s als Reel, sonst als normales Seitenvideo (Querformat, lange Tutorials). */
export const facebookArt = (info: ClipInfo | null): 'REELS' | 'VIDEO' => (info === null || istHochkant(info) ? 'REELS' : 'VIDEO')

/** Wie das Video auf der Plattform erscheint, für Hinweise in der Oberfläche. */
export function upArt(pl: UpPlattform, info: ClipInfo | null): string {
  if (pl === 'youtube') return istShort(info) ? 'Short' : 'Video'
  if (pl === 'facebook') return facebookArt(info) === 'REELS' && (info?.dauer ?? 0) <= 90 ? 'Reel' : 'Seitenvideo'
  return pl === 'instagram' ? 'Reel' : 'Video'
}

const gb = (b: number): string => (b >= 1024 ** 3 ? `${Math.round((b / 1024 ** 3) * 10) / 10} GB` : `${Math.round(b / 1024 ** 2)} MB`)

/**
 * Prüft ein Video für eine Plattform. ausgabe: Text von „ffmpeg -i“ oder null (dann nur Format und Größe).
 * Codecs prüft BaxOS nicht: Upload-Post wandelt bei Bedarf selbst um. Leere Liste = in Ordnung.
 */
export function upVideoProbleme(pl: UpPlattform, o: { datei: string; bytes: number; ausgabe: string | null }): string[] {
  const p: string[] = []
  const n = UP_NAME[pl]
  const endung = /\.([a-z0-9]+)$/i.exec(o.datei)?.[1]?.toLowerCase() ?? ''
  if (endung !== 'mp4' && endung !== 'mov') p.push(`${n}: Format ${endung ? endung.toUpperCase() : 'unbekannt'}. Nötig ist MP4 oder MOV.`)
  const max = pl === 'instagram' ? UP_GRENZEN.igMaxBytes : pl === 'tiktok' ? UP_GRENZEN.tiktokMaxBytes : UP_GRENZEN.maxBytes
  if (o.bytes > max) p.push(`${n}: Die Datei hat ${gb(o.bytes)}. Erlaubt sind höchstens ${gb(max)}.`)
  if (o.ausgabe === null) return p
  const info = clipInfoAus(o.ausgabe)
  if (!info) return [...p, `${n}: Keine Videospur gefunden.`]
  const d = info.dauer
  if (pl === 'tiktok' || pl === 'instagram') {
    if (info.breite && info.hoehe && !istHochkant(info)) p.push(`${n}: Seitenverhältnis ${info.breite}×${info.hoehe}. Nötig ist 9:16 hochkant, etwa 1080×1920.`)
    const maxSek = pl === 'tiktok' ? UP_GRENZEN.tiktokMaxSek : UP_GRENZEN.igMaxSek
    if (d !== null && d < UP_GRENZEN.minSek) p.push(`${n}: Länge ${sekText(d)} s. Nötig sind mindestens ${UP_GRENZEN.minSek} s.`)
    if (d !== null && d > maxSek) p.push(`${n}: Länge ${sekText(d)} s. Erlaubt sind höchstens ${maxSek / 60} Minuten.`)
    if (info.fps !== null && (info.fps < UP_GRENZEN.fpsMin || info.fps > UP_GRENZEN.fpsMax)) p.push(`${n}: Bildrate ${info.fps} fps. Erlaubt sind ${UP_GRENZEN.fpsMin} bis ${UP_GRENZEN.fpsMax} fps.`)
    if (pl === 'tiktok' && info.breite && info.hoehe && Math.min(info.breite, info.hoehe) < 360) p.push(`TikTok: ${info.breite}×${info.hoehe} ist zu klein. Die kurze Seite braucht mindestens 360 Pixel.`)
  }
  if (pl === 'youtube' && d !== null && d < 1) p.push(`YouTube: Länge ${sekText(d)} s ist zu kurz.`)
  if (pl === 'facebook') {
    if (d !== null && facebookArt(info) === 'REELS' && d < UP_GRENZEN.minSek) p.push(`Facebook: Länge ${sekText(d)} s. Reels brauchen mindestens ${UP_GRENZEN.minSek} s.`)
    if (d !== null && d > UP_GRENZEN.fbMaxSek) p.push(`Facebook: Länge ${sekText(d)} s. Erlaubt sind höchstens 4 Stunden.`)
  }
  return p
}

/** Zeit als Ortszeit in einer IANA-Zeitzone, ohne Versatz (so erwartet Upload-Post scheduled_date mit timezone). */
export function ortszeit(iso: string, zone: string): string {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
  const t = Object.fromEntries(f.formatToParts(new Date(iso)).map((x) => [x.type, x.value]))
  return `${t.year}-${t.month}-${t.day}T${t.hour}:${t.minute}:${t.second}`
}

/**
 * Formularfelder für POST /api/upload (multipart, die Videodatei kommt als Feld „video“ dazu). Paare, weil
 * platform[] und tags[] mehrfach vorkommen. Sofort: async_upload mit eigener request_id. Geplant: scheduled_date
 * in Ortszeit plus timezone, dann hält Upload-Post den Post bis zum Termin auf dem eigenen Server.
 */
export function upFormFelder(o: {
  id: string
  profil: string
  plattformen: UpPlattform[]
  caption: string
  titel: string
  beschreibung?: string
  tags?: string[]
  wann?: string
  zeitzone?: string
  facebook?: 'REELS' | 'VIDEO'
}): [string, string][] {
  const f: [string, string][] = [['user', o.profil]]
  for (const p of o.plattformen) f.push(['platform[]', p])
  f.push(['title', o.titel])
  const c = o.caption.trim()
  if (o.plattformen.includes('tiktok')) {
    if (c) f.push(['tiktok_title', c])
    // Sichtbarkeit bleibt beim Standard des Kontos (öffentlich bei einem öffentlichen Konto). Direkt veröffentlichen, kein Entwurf.
    f.push(['post_mode', 'DIRECT_POST'])
  }
  if (o.plattformen.includes('instagram')) {
    if (c) f.push(['instagram_description', c])
    f.push(['media_type', 'REELS'], ['share_to_feed', 'true'])
  }
  if (o.plattformen.includes('facebook')) {
    if (c) f.push(['facebook_description', c])
    f.push(['facebook_media_type', o.facebook ?? 'REELS'])
  }
  if (o.plattformen.includes('youtube')) {
    f.push(['youtube_title', o.titel], ['youtube_description', (o.beschreibung ?? c).trim() || o.titel])
    for (const t of (o.tags ?? []).map((x) => x.trim()).filter(Boolean)) f.push(['tags[]', t])
    f.push(['privacyStatus', 'public'], ['selfDeclaredMadeForKids', 'false'])
  }
  f.push(['external_id', o.id])
  if (o.wann) {
    let zone = o.zeitzone || 'UTC'
    let zeit: string
    try {
      zeit = ortszeit(o.wann, zone)
    } catch {
      zone = 'UTC'
      zeit = ortszeit(o.wann, zone)
    }
    f.push(['scheduled_date', zeit], ['timezone', zone])
  } else {
    f.push(['async_upload', 'true'], ['request_id', o.id])
  }
  return f
}

// ── Antworten von Upload-Post ──

const obj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined)
const istPlattform = (v: unknown): v is UpPlattform => typeof v === 'string' && (UP_PLATTFORMEN as string[]).includes(v)
const kurz = (t: string): string => t.replace(/\s+/g, ' ').slice(0, 200)

/** Fehler von Upload-Post als kurzer deutscher Satz. body: geparstes JSON (oder Text), http: Statuscode. */
export function upFehlerText(body: unknown, http?: number, pl?: UpPlattform): string {
  const o = obj(body) ? body : {}
  const code = str(o.error_code) ?? str(o.code) ?? ''
  const text = str(o.message) ?? str(o.error) ?? str(o.error_message) ?? (typeof body === 'string' ? str(body) : undefined) ?? ''
  const wo = pl ? `${UP_NAME[pl]}: ` : ''
  const c = code.toLowerCase()
  let satz: string
  if (http === 401 || c === 'unauthorized' || /invalid or expired token/i.test(text)) satz = 'Der API-Schlüssel ist ungültig oder abgelaufen. Erzeuge auf upload-post.com einen neuen und verbinde neu.'
  else if (c === 'plan_required' || (http === 403 && /plan/i.test(text) && /tiktok/i.test(text))) satz = UP_TARIF_HINWEIS
  else if (c === 'api_key_ip_not_allowed') satz = 'Der API-Schlüssel ist auf andere IP-Adressen beschränkt. Ändere das unter API Keys bei Upload-Post.'
  else if (c === 'monthly_limit_reached' || (http === 429 && /monthly limit/i.test(text))) satz = 'Das Monatskontingent bei Upload-Post ist aufgebraucht (kostenlos: 10 Uploads im Monat). Warte auf den nächsten Zeitraum oder wechsle den Tarif.'
  else if (c === 'scheduled_posts_limit') satz = 'Dein Tarif hat schon die meisten geplanten Posts. Warte, bis einige raus sind, oder brich welche ab.'
  else if (http === 413 || /too large|file size/i.test(text)) satz = 'Die Datei ist zu groß für Upload-Post. Direkt hochgeladen gehen höchstens 4 GB.'
  else if (c === 'profile_platform_mapping_invalid' || /none of the requested platforms|no \w+ account configured/i.test(text)) satz = `${wo}Im Profil ist dafür kein Konto verbunden. Verbinde es auf upload-post.com unter Manage Users.`
  else if (c.endsWith('reauth_required') || c.endsWith('reconnect_required') || c === 'account_permission_denied') satz = `${wo}Die Verbindung zum Konto ist abgelaufen. Verbinde es auf upload-post.com unter Manage Users neu.`
  else if (c === 'profile_not_found' || c === 'profile_blocked_by_plan' || (http === 404 && /user not found|profile not found/i.test(text))) satz = 'Das Profil gibt es bei Upload-Post nicht mehr oder es fehlt im Tarif. Wähle ein anderes Profil.'
  else if (['daily_cap_reached', 'instagram_publishing_limit_reached', 'youtube_channel_daily_limit', 'youtube_api_quota_exceeded', 'youtube_project_daily_upload_limit', 'reached_active_user_cap', 'platform_rate_limited', 'cost_cap_reached'].includes(c)) satz = `${wo}Tageslimit der Plattform erreicht. Versuch es morgen oder plane den Post.`
  else if (['invalid_video_file', 'media_invalid_format', 'tiktok_media_rejected'].includes(c)) satz = `${wo}Die Plattform nimmt das Video nicht an (Format, Länge oder Bildrate).`
  else if (c === 'tiktok_privacy_unavailable') satz = 'TikTok: Das Konto erlaubt diese Sichtbarkeit nicht. Prüf die Einstellungen des Kontos.'
  else if (c === 'content_duplicate') satz = `${wo}Die Plattform lehnt das Video als doppelt ab.`
  else if (c === 'content_rejected' || c === 'account_restricted') satz = `${wo}Die Plattform lehnt den Inhalt ab oder hat das Konto eingeschränkt.`
  else if (c === 'upload_interrupted' || c === 'x_unknown_outcome') satz = `${wo}Hochladen unterbrochen. Schau im Konto nach, ob der Post erschienen ist, bevor du ihn neu startest.`
  else if (c === 'platform_unavailable' || c === 'platform_integration_paused') satz = `${wo}Die Plattform ist gerade nicht erreichbar. Versuch es später.`
  else if (http === 429) satz = 'Zu viele Anfragen an Upload-Post. Versuch es gleich noch mal.'
  else if (http !== undefined && http >= 500) satz = `Upload-Post hat einen Serverfehler (${http}).`
  else satz = `${wo}Upload-Post meldet einen Fehler${http && http >= 400 ? ` (${http})` : ''}.`
  const zusatz = text ? kurz(text) : ''
  return zusatz && !satz.includes(zusatz) ? `${satz} (${zusatz}${code ? `, ${code}` : ''})` : code ? `${satz} (${code})` : satz
}

/** Ein Ergebnis einer Plattform: aus Upload, Status oder Verlauf. null = noch offen. */
export function upErgebnisAus(e: Record<string, unknown>, endgueltig: boolean, pl?: UpPlattform): UpErgebnis | null {
  const s = str(e.status)?.toLowerCase()
  const fertig = endgueltig || s === 'completed' || s === 'failed' || s === 'skipped' || e.skipped === true
  if (!fertig) return null
  const url = [e.post_url, e.url].map(str).find((u) => !!u && /^https?:\/\//.test(u))
  if (e.skipped === true || s === 'skipped') return { ok: false, fehler: upFehlerText({ error_code: 'profile_platform_mapping_invalid' }, undefined, pl) }
  if (e.fallback_to_inbox === true) return { ok: false, fehler: 'TikTok: Das Video liegt in deinen TikTok-Entwürfen (Tageslimit von TikTok). Veröffentliche es in der TikTok-App.' }
  const ok = s === 'completed' || (s !== 'failed' && s !== 'retryable' && e.success === true)
  if (ok) return url ? { ok: true, url } : { ok: true }
  return { ok: false, fehler: upFehlerText({ error_code: e.error_code, message: e.error ?? e.error_message ?? e.message }, undefined, pl) }
}

/** Ergebnisse aus „results“ (Objekt je Plattform beim direkten Upload, Liste beim Status). Offene fehlen. */
export function upErgebnisseAus(results: unknown, endgueltig: boolean): Partial<Record<UpPlattform, UpErgebnis>> {
  const out: Partial<Record<UpPlattform, UpErgebnis>> = {}
  const eintraege: [unknown, unknown][] = Array.isArray(results) ? results.map((r) => [obj(r) ? r.platform : undefined, r]) : obj(results) ? Object.entries(results) : []
  for (const [pl, r] of eintraege) {
    if (!istPlattform(pl) || !obj(r)) continue
    const e = upErgebnisAus(r, endgueltig, pl)
    if (e) out[pl] = e
  }
  return out
}

export type UpUploadAntwort =
  | { art: 'fertig'; ergebnisse: Partial<Record<UpPlattform, UpErgebnis>> }
  | { art: 'laeuft'; requestId?: string }
  | { art: 'geplant'; jobId: string; wann?: string }
  | { art: 'fehler'; text: string }

/** Antwort von POST /api/upload: sofort fertig, im Hintergrund, geplant oder Fehler. */
export function upUploadAntwort(body: unknown, http: number): UpUploadAntwort {
  if (http >= 400 || !obj(body) || body.success === false) return { art: 'fehler', text: upFehlerText(body, http) }
  const job = str(body.job_id)
  if (job) return { art: 'geplant', jobId: job, ...(str(body.scheduled_date) ? { wann: str(body.scheduled_date) } : {}) }
  if (obj(body.results) || Array.isArray(body.results)) return { art: 'fertig', ergebnisse: upErgebnisseAus(body.results, true) }
  return { art: 'laeuft', ...(str(body.request_id) ? { requestId: str(body.request_id) } : {}) }
}

export interface UpStand {
  /** Jede Plattform hat ein Ergebnis oder der Lauf ist beendet. */
  fertig: boolean
  /** Der Job ist angenommen, aber noch nicht dran (geplant). */
  wartet: boolean
  /** Upload-Post kennt die Kennung nicht. */
  unbekannt: boolean
  ergebnisse: Partial<Record<UpPlattform, UpErgebnis>>
  fehler?: string
}

const LAUFEND = new Set(['queued', 'processing', 'in_progress'])
const WARTEND = new Set(['pending', 'pending_approval', 'draft', 'approving'])
const BEENDET = new Set(['completed', 'failed', 'retryable', 'rejected', 'withdrawn', 'expired'])

/** Antwort von GET /api/uploadposts/status für die gewählten Plattformen. */
export function upStandAus(body: unknown, http: number, plattformen: UpPlattform[]): UpStand {
  const leer = { ergebnisse: {} as Partial<Record<UpPlattform, UpErgebnis>> }
  const s = obj(body) ? str(body.status)?.toLowerCase() : undefined
  if (http === 404 || s === 'not_found') return { fertig: false, wartet: false, unbekannt: true, ...leer }
  if (http >= 400 || !obj(body)) return { fertig: false, wartet: false, unbekannt: false, ...leer, fehler: upFehlerText(body, http) }
  const ende = !!s && BEENDET.has(s)
  const ergebnisse = upErgebnisseAus(body.results, ende)
  if (ende) {
    const grund = s === 'completed' ? 'Upload-Post hat für diese Plattform kein Ergebnis gemeldet.' : str(body.message) ? `Upload-Post: ${kurz(str(body.message)!)}` : 'Upload-Post hat den Post nicht abgeschlossen.'
    for (const p of plattformen) if (!ergebnisse[p]) ergebnisse[p] = { ok: false, fehler: grund }
  }
  const alle = plattformen.every((p) => !!ergebnisse[p])
  return { fertig: ende || alle, wartet: !ende && !!s && WARTEND.has(s) && !Object.keys(ergebnisse).length, unbekannt: false, ergebnisse }
}

/** Zeilen aus GET /api/uploadposts/history (je Plattform eine Zeile) als Ergebnisse. */
export function upVerlaufAus(body: unknown): Partial<Record<UpPlattform, UpErgebnis>> {
  const h = obj(body) && Array.isArray(body.history) ? body.history : []
  return upErgebnisseAus(h, true)
}

/** Gesamtstatus aus den Ergebnissen: alle gut, einige gut, keins gut. */
export function upGesamt(plattformen: UpPlattform[], e: Partial<Record<UpPlattform, UpErgebnis>>): 'veroeffentlicht' | 'teilweise' | 'fehler' {
  const ok = plattformen.filter((p) => e[p]?.ok).length
  return ok === plattformen.length ? 'veroeffentlicht' : ok > 0 ? 'teilweise' : 'fehler'
}

/** Verbundene Konten eines Profils aus GET /api/uploadposts/users. Leere Werte heißen: nicht verbunden. */
export function upKontenAus(profil: unknown): { konten: Partial<Record<UpPlattform, string>>; abgelaufen: UpPlattform[] } {
  const konten: Partial<Record<UpPlattform, string>> = {}
  const abgelaufen: UpPlattform[] = []
  const sa = obj(profil) && obj(profil.social_accounts) ? profil.social_accounts : {}
  for (const p of UP_PLATTFORMEN) {
    const a = sa[p]
    if (!obj(a)) continue
    const h = str(a.handle)
    konten[p] = h ? `@${h.replace(/^@/, '')}` : (str(a.display_name) ?? str(a.username) ?? 'verbunden')
    if (a.reauth_required === true) abgelaufen.push(p)
  }
  return { konten, abgelaufen }
}

/** Prüft eine Eingabe von der Oberfläche. Gibt die bereinigte Eingabe oder einen Fehlertext. */
export function upEingabeAus(v: unknown): UpPostEingabe | string {
  if (!obj(v)) return 'Ungültige Eingabe.'
  if (typeof v.karte !== 'string' || !v.karte || v.karte.length > 200) return 'Kein Video gewählt.'
  if (!Array.isArray(v.plattformen) || !v.plattformen.every(istPlattform)) return 'Ungültige Plattform.'
  if (typeof v.caption !== 'string' || v.caption.length > 10_000) return 'Ungültige Caption.'
  if (v.produktion !== undefined && (typeof v.produktion !== 'string' || v.produktion.length > 200)) return 'Ungültige Produktion.'
  if (v.titel !== undefined && (typeof v.titel !== 'string' || v.titel.length > 1000)) return 'Ungültiger Titel.'
  if (v.beschreibung !== undefined && (typeof v.beschreibung !== 'string' || v.beschreibung.length > 20_000)) return 'Ungültige Beschreibung.'
  if (v.tags !== undefined && (!Array.isArray(v.tags) || v.tags.length > 100 || !v.tags.every((t) => typeof t === 'string' && t.length <= 200))) return 'Ungültige Tags.'
  if (v.wann !== undefined && v.wann !== null && v.wann !== '' && (typeof v.wann !== 'string' || !Number.isFinite(Date.parse(v.wann)))) return 'Ungültige Zeit.'
  const tags = (v.tags as string[] | undefined)?.map((t) => t.trim()).filter(Boolean)
  return {
    karte: v.karte,
    plattformen: [...new Set(v.plattformen as UpPlattform[])],
    caption: v.caption,
    ...(typeof v.produktion === 'string' && v.produktion ? { produktion: v.produktion } : {}),
    ...(typeof v.titel === 'string' && v.titel.trim() ? { titel: v.titel.trim() } : {}),
    ...(typeof v.beschreibung === 'string' && v.beschreibung.trim() ? { beschreibung: v.beschreibung } : {}),
    ...(tags?.length ? { tags } : {}),
    ...(typeof v.wann === 'string' && v.wann ? { wann: new Date(v.wann).toISOString() } : {}),
    ...(v.trotzdem === true ? { trotzdem: true } : {})
  }
}
