import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'

/*
 * OPENVERSE: freie Musik und Geräusche (Creative Commons) für Videos, über die offene Schnittstelle von
 * openverse.org. Ohne Konto. Nur CC0, CC BY und Public Domain Mark: BY-SA wäre bei Werbevideos ein Problem (Ton zum
 * Bild gilt als Bearbeitung, das ganze Video müsste dann BY-SA sein). Die Namensnennung landet in der Notiz der Video-Karte.
 */

export const OPENVERSE_API = 'https://api.openverse.org/v1/audio/'
export const MAX_AUDIO_BYTES = 40 * 1024 * 1024

type Fetch = (url: string, init?: { headers?: Record<string, string> }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown>; arrayBuffer(): Promise<ArrayBuffer>; headers?: { get(name: string): string | null } }>

export interface Track {
  id: string
  title: string
  creator: string
  /** Länge in Sekunden (falls bekannt). */
  dauer?: number
  license: string
  licenseUrl: string
  url: string
  landing: string
  source: string
  tags: string[]
  attribution: string
}

const isId = (s: string): boolean => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)
const str = (v: unknown, max = 300): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '')

export function toTrack(r: Record<string, unknown>): Track | null {
  const id = str(r.id, 40)
  const url = str(r.url, 1000)
  if (!isId(id) || !/^https:\/\//.test(url)) return null
  const lic = str(r.license, 20).toLowerCase()
  const ver = str(r.license_version, 10)
  const ms = typeof r.duration === 'number' ? r.duration : NaN
  return {
    id,
    title: str(r.title, 120) || 'Ohne Titel',
    creator: str(r.creator, 80) || 'unbekannt',
    ...(Number.isFinite(ms) && ms > 0 ? { dauer: Math.round(ms / 100) / 10 } : {}),
    license: lic === 'cc0' || lic === 'pdm' ? lic.toUpperCase() : `CC ${lic.toUpperCase()}${ver ? ` ${ver}` : ''}`,
    licenseUrl: str(r.license_url, 300),
    url,
    landing: str(r.foreign_landing_url, 300),
    source: str(r.source, 40) || str(r.provider, 40),
    tags: (Array.isArray(r.tags) ? r.tags : []).map((t) => str((t as { name?: unknown })?.name, 30)).filter(Boolean).slice(0, 6),
    attribution: str(r.attribution, 400)
  }
}

/** Liste von searchAudio, optional mit Hinweis (Rückfall ohne Filter). Bleibt ein ganz normales Array. */
export type TrackListe = Track[] & { hinweis?: string }

/** Nur CC0, CC BY (jede Version) und Public Domain Mark. BY-SA, NC und ND nie. */
export const lizenzErlaubt = (license: string): boolean => /^(CC0|PDM|CC BY( \d+(\.\d+)*)?)$/.test(license.trim())

const CACHE_TTL_MS = 6 * 60 * 60 * 1000
const CACHE_MAX = 100
const UNBEKANNTE_DROSSEL_S = 120
const suchCache = new Map<string, { at: number; results: unknown[] }>()
let drosselBis = 0
let drosselSekunden = 0

/** Für Tests: Suchspeicher und gemerkte Drosselung leeren. */
export function openverseZuruecksetzen(): void {
  suchCache.clear()
  drosselBis = 0
  drosselSekunden = 0
}

const wartezeit = (sek: number): string => {
  const min = Math.max(1, Math.round(sek / 60))
  if (sek < 2 * 3600) return min === 1 ? 'etwa einer Minute' : `etwa ${min} Minuten`
  const h = Math.round(sek / 3600)
  return `etwa ${h} Stunden`
}

function drosselText(restSek: number | null): string {
  if (restSek === null) return 'Openverse bremst BaxOS gerade und antwortet vorerst nicht. Weitere Suchen bringen bis dahin nichts: nimm Musik aus dem Board oder sag Thomas Bescheid.'
  const lang = restSek >= 2 * 3600
  return `Openverse ${lang ? 'hat das Tageslimit für BaxOS erreicht und' : 'bremst BaxOS gerade und'} ist erst in ${wartezeit(restSek)} wieder frei. Weitere Suchen bringen bis dahin nichts: nimm Musik aus dem Board oder sag Thomas Bescheid.`
}

/** Meldung, solange eine gemerkte Drosselung läuft, sonst null. */
function drosselAktiv(): string | null {
  if (Date.now() >= drosselBis) return null
  return drosselSekunden > 0 ? drosselText(Math.max(1, Math.ceil((drosselBis - Date.now()) / 1000))) : drosselText(null)
}

/** 429 auswerten (Retry-After, sonst "Expected available in N seconds" im Text), merken, Meldung liefern. */
async function drosselMerken(res: Awaited<ReturnType<Fetch>>): Promise<string> {
  let sek = Number(res.headers?.get('retry-after') ?? NaN)
  if (!Number.isFinite(sek) || sek <= 0) {
    sek = NaN
    try {
      const j = (await res.json()) as { detail?: unknown }
      const m = /(\d+)\s*seconds?/i.exec(typeof j?.detail === 'string' ? j.detail : '')
      if (m) sek = Number(m[1])
    } catch {
      /* kein JSON: Zeit unbekannt */
    }
  }
  const bekannt = Number.isFinite(sek) && sek > 0
  drosselSekunden = bekannt ? sek : 0
  drosselBis = Date.now() + (bekannt ? sek : UNBEKANNTE_DROSSEL_S) * 1000
  return drosselText(bekannt ? sek : null)
}

/** Eine Abfrage mit Speicher (6 h) und Drosselschutz: Trefferliste (roh) oder Fehlersatz. */
async function abfrage(fetch: Fetch, url: string): Promise<unknown[] | string> {
  const hit = suchCache.get(url)
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.results
  if (hit) suchCache.delete(url)
  const gedrosselt = drosselAktiv()
  if (gedrosselt) return gedrosselt
  const res = await fetch(url, { headers: { Accept: 'application/json' } })
  if (res.status === 429) return drosselMerken(res)
  if (!res.ok) return `Openverse antwortet mit ${res.status}.`
  const j = (await res.json()) as { results?: unknown[] }
  const results = Array.isArray(j.results) ? j.results : []
  suchCache.set(url, { at: Date.now(), results })
  while (suchCache.size > CACHE_MAX) suchCache.delete(suchCache.keys().next().value as string)
  return results
}

/**
 * Suche nach Musik oder Geräuschen. art: musik = Stücke ab 20 s, geraeusch = kurze Klänge.
 * Geräusche: ist die erste Suche leer, folgen zwei Rückfälle (ohne Kategorie, dann auch ohne Länge); der Hinweis steht in `hinweis`.
 */
export async function searchAudio(fetch: Fetch, q: string, art: 'musik' | 'geraeusch' = 'musik'): Promise<Track[] | string> {
  const query = q.replace(/\s+/g, ' ').trim().slice(0, 120)
  if (!query) return 'Suchbegriff fehlt.'
  const stufen: { kategorie?: string; laenge?: string; hinweis?: string }[] =
    art === 'musik'
      ? [{ kategorie: 'music', laenge: 'medium,long' }]
      : [
          { kategorie: 'sound_effect', laenge: 'shortest,short' },
          { laenge: 'shortest,short', hinweis: 'Ohne Kategorie-Filter gesucht, prüf, ob die Treffer wirklich Geräusche sind.' },
          { hinweis: 'Ohne Kategorie- und Längen-Filter gesucht, prüf, ob die Treffer wirklich kurze Geräusche sind.' }
        ]
  for (const st of stufen) {
    const params = new URLSearchParams({ q: query, license: 'cc0,by,pdm', page_size: '12', mature: 'false' })
    if (st.laenge) params.set('length', st.laenge)
    if (st.kategorie) params.set('category', st.kategorie)
    const roh = await abfrage(fetch, `${OPENVERSE_API}?${params}`)
    if (typeof roh === 'string') return roh
    const tracks: TrackListe = roh.map((r) => toTrack(r as Record<string, unknown>)).filter((t): t is Track => !!t && lizenzErlaubt(t.license))
    if (tracks.length) {
      if (st.hinweis) tracks.hinweis = st.hinweis
      return tracks
    }
  }
  return []
}

/** Ein Stück per ID: Angaben von Openverse, Datei im Zwischenspeicher (einmal geladen). */
export async function fetchTrack(fetch: Fetch, id: string, cacheDir: string): Promise<{ file: string; track: Track }> {
  if (!isId(id)) throw new Error('Ungültige Openverse-ID.')
  mkdirSync(cacheDir, { recursive: true })
  const meta = join(cacheDir, `${id}.json`)
  let track: Track | null = existsSync(meta) ? (JSON.parse(readFileSync(meta, 'utf8')) as Track) : null
  if (!track) {
    const gedrosselt = drosselAktiv()
    if (gedrosselt) throw new Error(gedrosselt)
    const res = await fetch(`${OPENVERSE_API}${id}/`, { headers: { Accept: 'application/json' } })
    if (res.status === 429) throw new Error(await drosselMerken(res))
    if (!res.ok) throw new Error(res.status === 404 ? 'Dieses Stück gibt es bei Openverse nicht mehr.' : `Openverse antwortet mit ${res.status}.`)
    track = toTrack((await res.json()) as Record<string, unknown>)
    if (!track) throw new Error('Openverse lieferte keine Datei zu diesem Stück.')
    writeFileSync(meta, JSON.stringify(track))
  }
  if (!lizenzErlaubt(track.license)) throw new Error(`Dieses Stück steht unter ${track.license}. Für Werbevideos nimmt BaxOS nur CC0, CC BY oder gemeinfreie Stücke. Such mit musik_suchen ein anderes.`)
  const ext = (/\.(mp3|ogg|wav|flac|m4a|aac|opus)(?:\?|$)/i.exec(track.url)?.[1] ?? 'mp3').toLowerCase()
  const file = join(cacheDir, `${id}.${ext}`)
  if (!existsSync(file)) {
    const res = await fetch(track.url)
    if (!res.ok) throw new Error(`Die Datei des Stücks ließ sich nicht laden (${res.status}).`)
    const len = Number(res.headers?.get('content-length') ?? 0)
    if (len > MAX_AUDIO_BYTES) throw new Error('Das Stück ist zu groß (über 40 MB).')
    const buf = Buffer.from(await res.arrayBuffer())
    if (buf.length > MAX_AUDIO_BYTES) throw new Error('Das Stück ist zu groß (über 40 MB).')
    if (buf.length < 1000) throw new Error('Die Datei des Stücks ist leer.')
    writeFileSync(file, buf)
  }
  return { file, track }
}

/** Namensnennung für die Notiz der Video-Karte. */
export const credit = (t: Track): string => `„${t.title}“ von ${t.creator} (${t.source}), ${t.license}${t.licenseUrl ? ` ${t.licenseUrl}` : ''}${t.landing ? `, Quelle ${t.landing}` : ''}`

/** Kurzliste für den Agenten. */
export function listText(ts: Track[]): string {
  if (!ts.length) return 'Nichts gefunden. Das ist kein Fehler: zu diesem Begriff gibt es keinen Treffer mit freier Lizenz (CC0, CC BY, gemeinfrei). Versuch andere, allgemeinere Begriffe auf Englisch (z. B. "calm corporate", "upbeat electronic", "whoosh").'
  const hinweis = (ts as TrackListe).hinweis
  return (hinweis ? `${hinweis}\n` : '') + ts.map((t) => `- ${t.id} | ${t.title} | ${t.creator} | ${t.dauer ? `${t.dauer} s` : '? s'} | ${t.license} | ${t.tags.join(', ')}`).join('\n') + '\n\nIm Drehbuch einsetzen: "musik": "openverse:<id>" (ganzes Video) oder in einer Szene "geraeusch": "openverse:<id>".'
}

/** Zielordner für musik_holen im Arbeitsordner root, oder ein Fehlersatz. Nie außerhalb, nie in .git oder node_modules. */
export function musikZiel(root: string, ordner: unknown): string | { fehler: string } {
  const ziel = resolve(root, typeof ordner === 'string' ? ordner.trim() : '.')
  const teile = relative(root, ziel).split(sep)
  if ((ziel !== root && !ziel.startsWith(root + sep)) || teile.some(gesperrt)) return { fehler: 'ordner muss im Arbeitsordner liegen, etwa "immomvp-launch/public".' }
  return ziel
}

/** .git und node_modules ohne Rücksicht auf Groß- und Kleinschreibung (macOS, Windows). */
const gesperrt = (t: string): boolean => t === '..' || t.toLowerCase() === '.git' || t.toLowerCase() === 'node_modules'

/** Liegt der echte Pfad (nach Auflösen von Verknüpfungen) im Arbeitsordner und nicht in .git oder node_modules? */
export function musikErlaubt(root: string, echt: string): boolean {
  if (echt !== root && !echt.startsWith(root + sep)) return false
  return !relative(root, echt).split(sep).some(gesperrt)
}
