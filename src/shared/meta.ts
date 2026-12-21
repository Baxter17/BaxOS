import { clipInfoAus, sekText, type ClipInfo } from './clipInfo'

/*
 * META: fertige Videos als Reel auf Instagram posten, sofort oder zu einer geplanten Zeit. Reine Logik ohne Netz und
 * ohne Electron, getestet in tests/meta.test.ts. Main-Prozess: src/main/meta.ts (MetaHub), IPC: src/main/metaIpc.ts.
 * Posten ist nach außen sichtbar: Auslöser sind nur ein Klick in BaxOS oder ein geplanter Termin, nie ein Agent.
 */

export interface MetaKonto {
  igUserId: string
  /** Weg des Tokens: Facebook Login (Seite mit Instagram) oder Instagram Login (Token beginnt mit IG). Fehlt = facebook. */
  api?: 'facebook' | 'instagram'
  username?: string
  seite?: string
}

export interface MetaStatus {
  verbunden: boolean
  konto?: MetaKonto
  fehler?: string
  limit?: { genutzt: number; max: number }
}

export type MetaPostStatus = 'geplant' | 'laeuft' | 'veroeffentlicht' | 'fehler' | 'abgebrochen'

export interface MetaPost {
  id: string
  karte: string
  produktion?: string
  titel: string
  caption: string
  status: MetaPostStatus
  geplantFuer?: string
  at: string
  permalink?: string
  mediaId?: string
  fehler?: string
  schritt?: string
}

export interface MetaPostEingabe {
  karte: string
  caption: string
  produktion?: string
  /** ISO-Zeit; fehlt = sofort */
  wann?: string
  /** Postet trotz verfehlter Mindestlatte (nur auf ausdrücklichen Klick) */
  trotzdem?: boolean
}

export interface MetaApi {
  metaStatus(): Promise<MetaStatus>
  metaVerbinden(token: string): Promise<MetaStatus>
  metaTrennen(): Promise<MetaStatus>
  metaPosten(e: MetaPostEingabe): Promise<MetaPost | { fehler: string }>
  metaPosts(): Promise<MetaPost[]>
  metaPostAbbrechen(id: string): Promise<MetaPost[]>
  onMetaChanged(cb: () => void): () => void
}

/** Feste Fassung der Graph API. Neue Fassung erst nach Blick ins Changelog von Meta. */
export const META_API_VERSION = 'v26.0'
export const META_GRAPH = `https://graph.facebook.com/${META_API_VERSION}`
export const META_UPLOAD = `https://rupload.facebook.com/ig-api-upload/${META_API_VERSION}`
/** Instagram Login (Anwendungsfall „Instagram API“ einer Meta-App): eigener Server, Token beginnt mit IG. */
export const META_IG_GRAPH = `https://graph.instagram.com/${META_API_VERSION}`
/** Rechte für Reels über Instagram Login. */
export const META_RECHTE_IG = ['instagram_business_basic', 'instagram_business_content_publish'] as const
/** Token aus dem Instagram Login (etwa IGAA…), nicht aus dem Facebook Login (EAA…). */
export const istInstagramToken = (t: string): boolean => /^IG[A-Za-z]/.test(t.trim())

/** Rechte, die das Token für Reels über Facebook Login braucht. */
export const META_RECHTE = ['instagram_basic', 'instagram_content_publish', 'pages_show_list', 'pages_read_engagement', 'business_management'] as const

/** Grenzen laut Instagram für Reels über die Content Publishing API. */
export const REEL = {
  captionMax: 2200,
  hashtagsMax: 30,
  mentionsMax: 20,
  minSek: 3,
  /** 15 Minuten. Längere Reels nimmt die API nicht an. */
  maxSek: 15 * 60,
  maxBytes: 300 * 1024 * 1024,
  fpsMin: 23,
  fpsMax: 60,
  maxBreite: 1920,
  /** Abweichung von 9:16, die noch als 9:16 gilt (z. B. 1080×1918). */
  toleranz: 0.01
} as const

/** Ein Post gilt frühestens so lange nach jetzt als planbar. */
export const SLOT_VORLAUF_MS = 10 * 60_000

const HASHTAG = /(?:^|[^\p{L}\p{N}_&])#[\p{L}\p{N}_]+/gu
const MENTION = /(?:^|[^\p{L}\p{N}_.])@[A-Za-z0-9_.]+/gu

/** Prüft die Bildunterschrift. null = in Ordnung, sonst ein Satz, was nicht passt. */
export function captionFehler(caption: string): string | null {
  const zeichen = Array.from(caption).length
  if (zeichen > REEL.captionMax) return `Die Bildunterschrift hat ${zeichen} Zeichen. Instagram erlaubt höchstens ${REEL.captionMax}.`
  const tags = caption.match(HASHTAG)?.length ?? 0
  if (tags > REEL.hashtagsMax) return `Die Bildunterschrift hat ${tags} Hashtags. Instagram erlaubt höchstens ${REEL.hashtagsMax}.`
  const erwaehnt = caption.match(MENTION)?.length ?? 0
  if (erwaehnt > REEL.mentionsMax) return `Die Bildunterschrift erwähnt ${erwaehnt} Konten. Instagram erlaubt höchstens ${REEL.mentionsMax}.`
  return null
}

/** Audiocodec der ersten Tonspur aus der Ausgabe von „ffmpeg -i“. null = keine Tonspur. */
export function audioCodecAus(ausgabe: string): string | null {
  return /Stream #\d+:\d+.*: Audio:\s*([a-z0-9_]+)/i.exec(ausgabe)?.[1]?.toLowerCase() ?? null
}

const mb = (b: number): string => `${Math.round(b / (1024 * 1024))} MB`

/**
 * Prüft ein Video gegen die Grenzen für Reels. ausgabe: Text von „ffmpeg -i“ oder null, wenn ffmpeg fehlt (dann
 * nur Format und Größe). Leere Liste = in Ordnung.
 */
export function videoProbleme(o: { datei: string; bytes: number; ausgabe: string | null }): string[] {
  const p: string[] = []
  const endung = /\.([a-z0-9]+)$/i.exec(o.datei)?.[1]?.toLowerCase() ?? ''
  if (endung !== 'mp4' && endung !== 'mov') p.push(`Format: ${endung ? endung.toUpperCase() : 'unbekannt'}. Instagram nimmt nur MP4 oder MOV.`)
  if (o.bytes > REEL.maxBytes) p.push(`Größe: ${mb(o.bytes)}. Erlaubt sind höchstens ${mb(REEL.maxBytes)}.`)
  if (o.ausgabe === null) return p
  const info: ClipInfo | null = clipInfoAus(o.ausgabe)
  if (!info) {
    p.push('Keine Videospur gefunden.')
    return p
  }
  if (info.codec && info.codec !== 'h264' && info.codec !== 'hevc') p.push(`Videocodec: ${info.codec}. Instagram braucht H.264 oder HEVC.`)
  const ton = audioCodecAus(o.ausgabe)
  if (ton && ton !== 'aac') p.push(`Tonspur: ${ton}. Instagram braucht AAC.`)
  if (info.breite && info.hoehe) {
    const v = info.breite / info.hoehe
    if (Math.abs(v - 9 / 16) > REEL.toleranz) p.push(`Seitenverhältnis: ${info.breite}×${info.hoehe}. Reels brauchen 9:16, etwa 1080×1920.`)
    if (info.breite > REEL.maxBreite) p.push(`Breite: ${info.breite} Pixel. Erlaubt sind höchstens ${REEL.maxBreite}.`)
  }
  if (info.dauer !== null) {
    if (info.dauer < REEL.minSek) p.push(`Länge: ${sekText(info.dauer)} s. Reels brauchen mindestens ${REEL.minSek} s.`)
    if (info.dauer > REEL.maxSek) p.push(`Länge: ${sekText(info.dauer)} s. Reels dürfen höchstens ${REEL.maxSek / 60} Minuten lang sein.`)
  }
  if (info.fps !== null && (info.fps < REEL.fpsMin || info.fps > REEL.fpsMax)) p.push(`Bildrate: ${info.fps} fps. Erlaubt sind ${REEL.fpsMin} bis ${REEL.fpsMax} fps.`)
  return p
}

const HHMM = /^([01]?\d|2[0-3]):([0-5]\d)$/

/**
 * Nächste freie Postzeit (Ortszeit) aus festen Uhrzeiten („18:30“), frühestens SLOT_VORLAUF_MS nach jetzt und nicht
 * in derselben Minute wie ein schon belegter Termin. Ohne gültige Uhrzeiten: jetzt plus Vorlauf, auf 5 Minuten
 * aufgerundet. Ergebnis als ISO-Zeit.
 */
export function naechsterSlot(zeiten: string[], jetzt: Date, belegt: string[]): string {
  const ab = jetzt.getTime() + SLOT_VORLAUF_MS
  const besetzt = belegt.map((b) => Date.parse(b)).filter((t) => Number.isFinite(t))
  const frei = (t: number): boolean => !besetzt.some((b) => Math.abs(b - t) < 60_000)
  const uhr = [...new Set(zeiten.map((z) => z.trim()).filter((z) => HHMM.test(z)))]
    .map((z) => z.split(':').map(Number) as [number, number])
    .sort((a, b) => a[0] - b[0] || a[1] - b[1])
  if (uhr.length) {
    for (let tag = 0; tag < 60; tag++) {
      for (const [h, m] of uhr) {
        const d = new Date(jetzt.getFullYear(), jetzt.getMonth(), jetzt.getDate() + tag, h, m, 0, 0)
        if (d.getTime() >= ab && frei(d.getTime())) return d.toISOString()
      }
    }
  }
  const schritt = 5 * 60_000
  let t = Math.ceil(ab / schritt) * schritt
  while (!frei(t)) t += schritt
  return new Date(t).toISOString()
}

/** Fehler der Graph API als kurzer deutscher Satz. body: geparstes JSON (oder Text), http: Statuscode. */
export function metaFehlerText(body: unknown, http?: number): string {
  const e = body && typeof body === 'object' ? ((body as { error?: unknown }).error ?? (body as { debug_info?: unknown }).debug_info) : undefined
  if (!e || typeof e !== 'object') {
    if (typeof body === 'string' && body.trim()) return `Instagram antwortet mit einem Fehler${http ? ` (${http})` : ''}: ${body.trim().slice(0, 160)}`
    return http ? `Instagram antwortet mit Fehler ${http}.` : 'Instagram antwortet nicht verständlich.'
  }
  const x = e as { message?: unknown; code?: unknown; error_subcode?: unknown; error_user_msg?: unknown; type?: unknown }
  const code = typeof x.code === 'number' ? x.code : undefined
  const sub = typeof x.error_subcode === 'number' ? x.error_subcode : undefined
  const text = (typeof x.error_user_msg === 'string' && x.error_user_msg.trim()) || (typeof x.message === 'string' && x.message.trim()) || ''
  const kurz = text.replace(/\s+/g, ' ').slice(0, 200)
  let satz: string
  if (code === 190 || (x.type === 'OAuthException' && /token/i.test(kurz))) satz = 'Das Token ist abgelaufen oder ungültig. Erzeuge ein neues und verbinde Instagram neu.'
  else if (code === 10 || (code !== undefined && code >= 200 && code < 300)) satz = `Dem Token fehlt ein Recht. Nötig sind ${META_RECHTE.join(', ')}.`
  else if (code === 4 || code === 17 || code === 32 || code === 613 || sub === 2207042) satz = 'Zu viele Anfragen oder Tageslimit erreicht. Versuch es später.'
  else if (sub === 2207026 || sub === 2207023) satz = 'Instagram nimmt das Videoformat nicht an. Nötig: MP4 oder MOV, H.264, AAC, 9:16.'
  else if (code === 100) satz = 'Instagram lehnt eine Angabe ab.'
  else if (code === 24) satz = 'Instagram findet das Medium nicht mehr.'
  else satz = 'Instagram meldet einen Fehler.'
  // Upload-Server (rupload): debug_info mit type (etwa ProcessingFailedError) und retriable.
  const art = typeof x.type === 'string' && x.type !== 'OAuthException' ? x.type : ''
  const kennung = [code !== undefined ? `Code ${code}` : '', sub !== undefined ? `${sub}` : '', art].filter(Boolean).join('/')
  return [satz, kurz && kurz !== satz ? `(${kurz}${kennung ? `, ${kennung}` : ''})` : kennung ? `(${kennung})` : ''].filter(Boolean).join(' ')
}

/** Prüft eine Eingabe von der Oberfläche. Gibt die bereinigte Eingabe oder einen Fehlertext. */
export function postEingabeAus(v: unknown): MetaPostEingabe | string {
  if (!v || typeof v !== 'object') return 'Ungültige Eingabe.'
  const o = v as Record<string, unknown>
  if (typeof o.karte !== 'string' || !o.karte || o.karte.length > 200) return 'Kein Video gewählt.'
  if (typeof o.caption !== 'string' || o.caption.length > 10_000) return 'Ungültige Bildunterschrift.'
  if (o.produktion !== undefined && (typeof o.produktion !== 'string' || o.produktion.length > 200)) return 'Ungültige Produktion.'
  if (o.wann !== undefined && o.wann !== null && o.wann !== '' && (typeof o.wann !== 'string' || !Number.isFinite(Date.parse(o.wann)))) return 'Ungültige Zeit.'
  return {
    karte: o.karte,
    caption: o.caption,
    ...(typeof o.produktion === 'string' && o.produktion ? { produktion: o.produktion } : {}),
    ...(typeof o.wann === 'string' && o.wann ? { wann: new Date(o.wann).toISOString() } : {}),
    ...(o.trotzdem === true ? { trotzdem: true } : {})
  }
}
