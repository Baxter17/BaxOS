import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/*
 * KLANG: Musik und Geräusche für Videos von ElevenLabs (Music und Sound Effects), mit demselben Schlüssel wie der
 * Erzähler. Jeder Prompt baut auf dem Klang-Baustein der Marke auf: So klingen Videos wiedererkennbar, aber nie
 * gleich. Gewählte Stücke liegen unter ROOT/video/klang als <id>.mp3 mit <id>.json. Was der Render selbst erzeugt,
 * bekommt eine feste ID aus Prompt und Länge: Ein zweiter Render desselben Drehbuchs klingt gleich und kostet nichts.
 */

export type KlangArt = 'musik' | 'geraeusch'
export const KLANG_ID = /^[0-9a-f]{16}$/
export const KLANG_MAX_BYTES = 40 * 1024 * 1024
export const MUSIK_MS = { min: 3000, max: 600_000 } as const
export const GERAEUSCH_SEK = { min: 0.5, max: 30 } as const
/** Zeitgrenzen: Musik braucht bei ElevenLabs bis zu einige Minuten. */
export const KLANG_TIMEOUT = { musik: 240_000, geraeusch: 60_000 } as const
/** Höchstlänge der Prompts (Zeichen). */
export const PROMPT_MAX = { musik: 600, geraeusch: 300 } as const
const API = 'https://api.elevenlabs.io/v1'

export interface KlangAntwort {
  ok: boolean
  status: number
  text(): Promise<string>
  arrayBuffer(): Promise<ArrayBuffer>
  headers?: { get(name: string): string | null }
  body?: { getReader(): { read(): Promise<{ done: boolean; value?: Uint8Array }>; cancel(): Promise<void> } } | null
}
export type KlangFetch = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<KlangAntwort>

export interface KlangMeta {
  id: string
  art: KlangArt
  beschreibung: string
  prompt: string
  /** Länge in Sekunden, wie bestellt. */
  dauer: number
  at: string
}

const zeile = (s: string): string => s.replace(/\s+/g, ' ').trim()
const kappen = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s)
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))

/**
 * Prompt aus Beschreibung und Markenklang. Die Beschreibung bleibt ganz, der Markenklang füllt den Rest bis zur
 * Höchstlänge. Gesang schließt ElevenLabs über force_instrumental aus, dafür braucht es keine Worte.
 */
export function klangPrompt(art: KlangArt, beschreibung: string, marke?: string): string {
  const max = PROMPT_MAX[art]
  const b = kappen(zeile(beschreibung), max)
  const m = zeile(marke ?? '')
  if (!m) return b
  if (!b) return kappen(m, max)
  // Steht der Markenklang schon in der Beschreibung (etwa vorbelegt im Editor), nicht doppelt schicken.
  if (b.toLowerCase().includes(m.toLowerCase())) return b
  const vor = art === 'musik' ? ' Markenklang, immer einhalten: ' : ' Passend zum Markenklang: '
  const rest = max - b.length - vor.length
  return rest >= 20 ? `${b}${/[.!?]$/.test(b) ? '' : '.'}${vor}${kappen(m, rest - 1)}` : b
}

/** Text des Klang-Bausteins für den Prompt: wofür, so verwenden, Beschreibung, höchstens 400 Zeichen. */
export function markenklang(b: { purpose: string; usage: string; details: string } | undefined | null): string {
  if (!b) return ''
  return kappen(zeile([b.purpose, b.usage, b.details].filter(Boolean).join(' ')), 400)
}

/** Länge der bestellten Musik in ms: etwas länger als das Video, damit das Ausblenden nicht abschneidet. */
export const musikMs = (dauer: number): number => clamp(Math.round((dauer + 1.5) * 1000), MUSIK_MS.min, MUSIK_MS.max)
/** Länge eines Geräuschs in Sekunden, auf 0,1 s gerundet. */
export const geraeuschSek = (dauer: number): number => Math.round(clamp(dauer, GERAEUSCH_SEK.min, GERAEUSCH_SEK.max) * 10) / 10

/** Anfrage an ElevenLabs bauen. Der Schlüssel steht nur im Kopf, nie in der Adresse. */
export function klangAnfrage(art: KlangArt, prompt: string, dauer: number, key: string): { url: string; init: { method: string; headers: Record<string, string>; body: string } } {
  const headers = { 'xi-api-key': key, 'Content-Type': 'application/json', Accept: 'audio/mpeg' }
  if (art === 'musik') return { url: `${API}/music?output_format=mp3_44100_128`, init: { method: 'POST', headers, body: JSON.stringify({ prompt, music_length_ms: musikMs(dauer), force_instrumental: true }) } }
  return { url: `${API}/sound-generation?output_format=mp3_44100_128`, init: { method: 'POST', headers, body: JSON.stringify({ text: prompt, duration_seconds: geraeuschSek(dauer), prompt_influence: 0.4 }) } }
}

async function lesen(res: KlangAntwort, ctrl: AbortController): Promise<Buffer> {
  const len = Number(res.headers?.get('content-length') ?? 0)
  if (len > KLANG_MAX_BYTES) throw new Error('Die Datei von ElevenLabs ist zu groß.')
  const reader = res.body?.getReader?.()
  if (!reader) {
    const buf = Buffer.from(await res.arrayBuffer())
    if (buf.length > KLANG_MAX_BYTES) throw new Error('Die Datei von ElevenLabs ist zu groß.')
    return buf
  }
  const parts: Buffer[] = []
  let n = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (!value) continue
    n += value.length
    if (n > KLANG_MAX_BYTES) {
      ctrl.abort()
      await reader.cancel().catch(() => undefined)
      throw new Error('Die Datei von ElevenLabs ist zu groß.')
    }
    parts.push(Buffer.from(value))
  }
  return Buffer.concat(parts)
}

/** Musik oder Geräusch bei ElevenLabs erzeugen. Liefert die MP3 oder wirft einen verständlichen Fehler. */
export async function erzeugeKlang(deps: { key: string; fetch: KlangFetch; timeoutMs?: number }, art: KlangArt, prompt: string, dauer: number): Promise<Buffer> {
  if (!zeile(prompt)) throw new Error('Die Beschreibung fehlt.')
  const { url, init } = klangAnfrage(art, prompt, dauer, deps.key)
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), deps.timeoutMs ?? KLANG_TIMEOUT[art])
  try {
    const res = await deps.fetch(url, { ...init, signal: ctrl.signal })
    if (!res.ok) {
      let detail = ''
      try {
        detail = (await res.text()).slice(0, 300)
      } catch {
        /* leer */
      }
      const recht = `ElevenLabs erlaubt das mit diesem Schlüssel nicht. Gib ihm unter Verbindungen das Recht „${art === 'musik' ? 'Music' : 'Sound Effects'}“.`
      if (res.status === 401 && /permission/i.test(detail)) throw new Error(recht)
      if (res.status === 401) throw new Error('ElevenLabs lehnt den Schlüssel ab. Prüf ihn unter Verbindungen, Video.')
      if (res.status === 402 || /quota|credits/i.test(detail)) throw new Error('Das ElevenLabs-Kontingent ist aufgebraucht.')
      if (res.status === 429) throw new Error('ElevenLabs bremst gerade. Versuch es in einer Minute noch einmal.')
      if (res.status === 422) throw new Error('ElevenLabs nimmt diese Beschreibung nicht an. Formulier sie einfacher.')
      if (res.status === 403) throw new Error(recht)
      throw new Error(`ElevenLabs antwortet mit ${res.status}.`)
    }
    const buf = await lesen(res, ctrl)
    if (buf.length < 1000) throw new Error('ElevenLabs lieferte keinen Ton.')
    return buf
  } catch (e) {
    if (ctrl.signal.aborted && !(e instanceof Error && /zu groß/.test(e.message))) throw new Error(art === 'musik' ? 'ElevenLabs brauchte für die Musik zu lange.' : 'ElevenLabs brauchte für das Geräusch zu lange.')
    throw e
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Datei hinter bax-asset://a/klang/<id>.mp3, sonst null. Streng: nur 16 Hex-Zeichen, kein anderer Ordner.
 */
export function klangAssetFile(dir: string, pathname: string): string | null {
  const m = /^\/klang\/([0-9a-f]{16})\.mp3$/.exec(pathname)
  return m ? join(dir, `${m[1]}.mp3`) : null
}

/** Ablage der Klänge unter ROOT/video/klang. */
export class Klaenge {
  constructor(readonly dir: string) {}

  /** Pfad der MP3 zu einer ID, wenn es sie gibt. */
  file(id: string): string | null {
    if (!KLANG_ID.test(id)) return null
    const f = join(this.dir, `${id}.mp3`)
    try {
      return statSync(f).isFile() ? f : null
    } catch {
      return null
    }
  }

  get(id: string): KlangMeta | null {
    if (!KLANG_ID.test(id) || !this.file(id)) return null
    try {
      const m = JSON.parse(readFileSync(join(this.dir, `${id}.json`), 'utf8')) as KlangMeta
      return m && m.id === id ? m : null
    } catch {
      return null
    }
  }

  /** Alle Klänge, neueste zuerst. */
  list(art?: KlangArt): KlangMeta[] {
    if (!existsSync(this.dir)) return []
    return readdirSync(this.dir)
      .filter((f) => /^[0-9a-f]{16}\.json$/.test(f))
      .map((f) => this.get(f.slice(0, 16)))
      .filter((m): m is KlangMeta => !!m && (!art || m.art === art))
      .sort((a, b) => b.at.localeCompare(a.at))
  }

  private ablegen(id: string, mp3: Buffer, meta: Omit<KlangMeta, 'id' | 'at'>): KlangMeta {
    mkdirSync(this.dir, { recursive: true })
    const m: KlangMeta = { id, ...meta, at: new Date().toISOString() }
    const tmp = join(this.dir, `${id}.${process.pid}.tmp`)
    writeFileSync(tmp, mp3)
    renameSync(tmp, join(this.dir, `${id}.mp3`))
    writeFileSync(join(this.dir, `${id}.json`), JSON.stringify(m, null, 2))
    return m
  }

  /** Neues Stück mit zufälliger ID (jede Anfrage klingt anders, so entstehen Varianten). */
  async create(deps: { key: string; fetch: KlangFetch }, art: KlangArt, beschreibung: string, prompt: string, dauer: number): Promise<KlangMeta> {
    const mp3 = await erzeugeKlang(deps, art, prompt, dauer)
    let id = randomBytes(8).toString('hex')
    while (existsSync(join(this.dir, `${id}.mp3`))) id = randomBytes(8).toString('hex')
    return this.ablegen(id, mp3, { art, beschreibung: zeile(beschreibung).slice(0, 300), prompt, dauer })
  }

  /** Feste ID für den Render: gleiche Art, gleicher Prompt, gleiche (gerundete) Länge = gleiche Datei. */
  static schluessel(art: KlangArt, prompt: string, dauer: number): { id: string; dauer: number } {
    // Musik auf ganze Sekunden aufgerundet (etwas länger schadet nicht, sie wird abgeschnitten), Geräusche auf 0,1 s.
    const d = art === 'musik' ? Math.ceil(dauer) : geraeuschSek(dauer)
    return { id: createHash('sha256').update(`${art}\n${zeile(prompt)}\n${d}`).digest('hex').slice(0, 16), dauer: d }
  }

  /** Für den Render: vorhandene Datei nehmen, sonst einmal erzeugen und ablegen. */
  async cached(deps: { key: string; fetch: KlangFetch }, art: KlangArt, beschreibung: string, prompt: string, dauer: number): Promise<{ id: string; file: string; neu: boolean }> {
    const k = Klaenge.schluessel(art, prompt, dauer)
    const da = this.file(k.id)
    if (da) return { id: k.id, file: da, neu: false }
    const mp3 = await erzeugeKlang(deps, art, prompt, k.dauer)
    this.ablegen(k.id, mp3, { art, beschreibung: zeile(beschreibung).slice(0, 300), prompt, dauer: k.dauer })
    return { id: k.id, file: join(this.dir, `${k.id}.mp3`), neu: true }
  }
}
