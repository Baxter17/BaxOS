import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'

/*
 * OPENVERSE: freie Musik und Geräusche (Creative Commons) für Videos, über die offene Schnittstelle von
 * openverse.org. Ohne Konto. Nur Lizenzen, die gewerbliche Nutzung und Bearbeitung erlauben (CC0, BY, BY-SA,
 * Public Domain). Die Namensnennung landet in der Notiz der Video-Karte.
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

/** Suche nach Musik oder Geräuschen. art: musik = Stücke ab 20 s, geraeusch = kurze Klänge. */
export async function searchAudio(fetch: Fetch, q: string, art: 'musik' | 'geraeusch' = 'musik'): Promise<Track[] | string> {
  const query = q.replace(/\s+/g, ' ').trim().slice(0, 120)
  if (!query) return 'Suchbegriff fehlt.'
  const params = new URLSearchParams({ q: query, license_type: 'commercial,modification', page_size: '12', mature: 'false' })
  params.set('length', art === 'musik' ? 'medium,long' : 'shortest,short')
  if (art === 'musik') params.set('category', 'music')
  else params.set('category', 'sound_effect')
  const res = await fetch(`${OPENVERSE_API}?${params}`, { headers: { Accept: 'application/json' } })
  if (res.status === 429) return 'Openverse bremst gerade. In einer Minute noch einmal versuchen.'
  if (!res.ok) return `Openverse antwortet mit ${res.status}.`
  const j = (await res.json()) as { results?: unknown[] }
  return (j.results ?? []).map((r) => toTrack(r as Record<string, unknown>)).filter((t): t is Track => !!t)
}

/** Ein Stück per ID: Angaben von Openverse, Datei im Zwischenspeicher (einmal geladen). */
export async function fetchTrack(fetch: Fetch, id: string, cacheDir: string): Promise<{ file: string; track: Track }> {
  if (!isId(id)) throw new Error('Ungültige Openverse-ID.')
  mkdirSync(cacheDir, { recursive: true })
  const meta = join(cacheDir, `${id}.json`)
  let track: Track | null = existsSync(meta) ? (JSON.parse(readFileSync(meta, 'utf8')) as Track) : null
  if (!track) {
    const res = await fetch(`${OPENVERSE_API}${id}/`, { headers: { Accept: 'application/json' } })
    if (!res.ok) throw new Error(res.status === 404 ? 'Dieses Stück gibt es bei Openverse nicht mehr.' : `Openverse antwortet mit ${res.status}.`)
    track = toTrack((await res.json()) as Record<string, unknown>)
    if (!track) throw new Error('Openverse lieferte keine Datei zu diesem Stück.')
    writeFileSync(meta, JSON.stringify(track))
  }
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
  if (!ts.length) return 'Nichts gefunden. Versuch andere, allgemeinere Begriffe auf Englisch (z. B. "calm corporate", "upbeat electronic", "whoosh").'
  return ts.map((t) => `- ${t.id} | ${t.title} | ${t.creator} | ${t.dauer ? `${t.dauer} s` : '? s'} | ${t.license} | ${t.tags.join(', ')}`).join('\n') + '\n\nIm Drehbuch einsetzen: "musik": "openverse:<id>" (ganzes Video) oder in einer Szene "geraeusch": "openverse:<id>".'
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
