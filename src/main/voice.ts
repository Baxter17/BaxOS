import { execFile } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { VoiceResult, VoiceRoute, VoiceStatus } from '../shared/uiTypes'

/*
 * Diktat: Erkennung einer kurzen WAV-Aufnahme. Reihenfolge: lokales Whisper, dann OpenAI mit dem
 * Schlüssel aus den Verbindungen, sonst eine klare Meldung. Der Ton liegt nur für die Dauer der
 * Erkennung in einem eigenen Temp-Ordner und wird danach gelöscht, auch im Fehlerfall.
 */

export interface VoiceConfig {
  route: VoiceRoute
  /** Modell für Sprache-zu-Text bei OpenAI. Stand der Doku (November 2026): gpt-transcribe. */
  openaiModel: string
  language: string
  /** Whisper-Modell für das lokale Programm, leer = Standard des Programms. */
  whisperModel: string
}

export const VOICE_DEFAULTS: VoiceConfig = { route: 'auto', openaiModel: 'gpt-transcribe', language: 'de', whisperModel: '' }
export const OPENAI_TRANSCRIBE_URL = 'https://api.openai.com/v1/audio/transcriptions'
/** Höchstdauer einer Aufnahme in Sekunden. */
export const MAX_SECONDS = 300
export const SAMPLE_RATE = 16000
/** 16 kHz, 16 Bit, mono: 32 000 Byte je Sekunde, dazu Kopf und etwas Luft. */
export const MAX_BYTES = 44 + SAMPLE_RATE * 2 * (MAX_SECONDS + 5)

export function loadVoiceConfig(file: string): VoiceConfig {
  try {
    const j = JSON.parse(readFileSync(file, 'utf8')) as Partial<VoiceConfig>
    return {
      route: j.route === 'lokal' || j.route === 'openai' ? j.route : 'auto',
      openaiModel: typeof j.openaiModel === 'string' && /^[\w.-]{1,64}$/.test(j.openaiModel) ? j.openaiModel : VOICE_DEFAULTS.openaiModel,
      language: typeof j.language === 'string' && /^[a-z]{2,3}$/.test(j.language) ? j.language : VOICE_DEFAULTS.language,
      whisperModel: typeof j.whisperModel === 'string' && /^[\w.-]{0,32}$/.test(j.whisperModel) ? j.whisperModel : ''
    }
  } catch {
    return { ...VOICE_DEFAULTS }
  }
}

export function saveVoiceConfig(file: string, patch: Partial<VoiceConfig>): VoiceConfig {
  const next = loadVoiceConfig(file)
  if (patch.route === 'auto' || patch.route === 'lokal' || patch.route === 'openai') next.route = patch.route
  if (typeof patch.openaiModel === 'string' && /^[\w.-]{1,64}$/.test(patch.openaiModel.trim())) next.openaiModel = patch.openaiModel.trim()
  const tmp = `${file}.tmp`
  writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf8')
  // Umbenennen ist atomar: eine halbe Datei gibt es nie.
  renameSync(tmp, file)
  return next
}

export const MISSING_ANY = 'Für Diktat fehlt noch ein Weg zur Spracherkennung: das Programm Whisper auf diesem Rechner oder ein OpenAI-Schlüssel unter Verbindungen.'
export const MISSING_WHISPER = 'Für Diktat auf diesem Rechner fehlt noch das Programm Whisper. Installiere es oder wähle unter Verbindungen den Weg über OpenAI.'
export const MISSING_KEY = 'Für Diktat über OpenAI fehlt noch der API-Schlüssel. Trag ihn unter Verbindungen ein.'

/** Welcher Weg genommen wird. Automatisch bevorzugt lokal, weil der Ton dann das Gerät nicht verlässt. */
export function chooseRoute(pref: VoiceRoute, have: { whisper: boolean; openaiKey: boolean }): { route: 'lokal' | 'openai' } | { missing: string } {
  if (pref === 'lokal') return have.whisper ? { route: 'lokal' } : { missing: MISSING_WHISPER }
  if (pref === 'openai') return have.openaiKey ? { route: 'openai' } : { missing: MISSING_KEY }
  if (have.whisper) return { route: 'lokal' }
  if (have.openaiKey) return { route: 'openai' }
  return { missing: MISSING_ANY }
}

export function voiceStatus(cfg: VoiceConfig, have: { whisper: boolean; openaiKey: boolean }): VoiceStatus {
  const r = chooseRoute(cfg.route, have)
  return { route: cfg.route, active: 'route' in r ? r.route : null, missing: 'missing' in r ? r.missing : '', whisper: have.whisper, openaiKey: have.openaiKey, openaiModel: cfg.openaiModel, language: cfg.language }
}

/** Prüft den WAV-Kopf: RIFF/WAVE, PCM, mono, 16 kHz, 16 Bit. Gibt einen Fehlertext oder '' zurück. */
export function checkWav(b: Buffer): string {
  if (b.length > MAX_BYTES) return 'Die Aufnahme ist zu lang. Höchstens fünf Minuten am Stück.'
  if (b.length < 44 || b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WAVE' || b.toString('ascii', 12, 16) !== 'fmt ') return 'Die Aufnahme ist beschädigt. Versuch es noch einmal.'
  const pcm = b.readUInt16LE(20) === 1
  const mono = b.readUInt16LE(22) === 1
  const rate = b.readUInt32LE(24) === SAMPLE_RATE
  const bits = b.readUInt16LE(34) === 16
  if (!pcm || !mono || !rate || !bits) return 'Die Aufnahme hat ein unerwartetes Format. Versuch es noch einmal.'
  const data = b.readUInt32LE(40)
  if (data / (SAMPLE_RATE * 2) < 0.3) return 'Die Aufnahme war zu kurz. Klick auf das Mikrofon, sprich, und klick dann noch einmal.'
  return ''
}

/** Argumente für das lokale Whisper: dieselben wie bei der Transkription von Videos, dazu Sprache und optional Modell. */
// Diktat: ohne eigene Wahl das Modell „small“. Der Standard des Programms (turbo) braucht ohne Grafikkarte
// für vier Sätze rund 40 Sekunden, small etwa ein Viertel davon bei gutem Deutsch.
export const DIKTAT_MODEL = 'small'
export function whisperArgs(file: string, outDir: string, language: string, model = ''): string[] {
  return [file, '--output_format', 'txt', '--output_dir', outDir, '--language', language, '--task', 'transcribe', '--model', model || DIKTAT_MODEL, '--fp16', 'False']
}

export type Exec = (cmd: string, args: string[], opts: { timeout: number }) => Promise<void>
export const execPromise: Exec = (cmd, args, opts) =>
  new Promise((resolve, reject) => execFile(cmd, args, { timeout: opts.timeout, windowsHide: true }, (err) => (err ? reject(err) : resolve())))

export class VoiceError extends Error {
  constructor(
    message: string,
    readonly action?: 'connections'
  ) {
    super(message)
  }
}

/** Lokale Erkennung mit Whisper. Das Transkript liegt im selben Temp-Ordner wie der Ton. */
export async function whisperTranscribe(file: string, dir: string, cfg: VoiceConfig, exec: Exec = execPromise): Promise<string> {
  try {
    await exec('whisper', whisperArgs(file, dir, cfg.language, cfg.whisperModel), { timeout: 10 * 60 * 1000 })
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') throw new VoiceError(MISSING_WHISPER, 'connections')
    throw new VoiceError('Whisper konnte die Aufnahme nicht erkennen. Versuch es noch einmal.')
  }
  const txt = readdirSync(dir).find((f) => f.endsWith('.txt'))
  if (!txt) throw new VoiceError('Whisper hat keinen Text geliefert. Versuch es noch einmal.')
  return readFileSync(join(dir, txt), 'utf8')
}

type Fetch = (url: string, init: RequestInit) => Promise<Response>

/** Formularfelder für OpenAI. Neuere Modelle nehmen „languages[]“, ältere „language“. Nie beide. */
export function openaiForm(wav: Buffer, cfg: VoiceConfig): FormData {
  const f = new FormData()
  f.append('file', new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), 'diktat.wav')
  f.append('model', cfg.openaiModel)
  if (/^gpt-transcribe/.test(cfg.openaiModel)) f.append('languages[]', cfg.language)
  else f.append('language', cfg.language)
  return f
}

/** Fehlertext zu einer Antwort von OpenAI. Der Schlüssel taucht darin nie auf. */
export function openaiError(status: number): VoiceError {
  if (status === 401 || status === 403) return new VoiceError('OpenAI hat den API-Schlüssel abgelehnt. Prüf ihn unter Verbindungen.', 'connections')
  if (status === 404) return new VoiceError('OpenAI kennt das eingestellte Modell nicht. Prüf den Modellnamen unter Verbindungen, Abschnitt Diktat.', 'connections')
  if (status === 413) return new VoiceError('Die Aufnahme ist für OpenAI zu groß. Sprich in kürzeren Abschnitten.')
  if (status === 429) return new VoiceError('OpenAI meldet zu viele Anfragen oder ein aufgebrauchtes Guthaben. Versuch es später noch einmal.')
  return new VoiceError(`Die Erkennung bei OpenAI ist fehlgeschlagen (Fehler ${status}). Versuch es noch einmal.`)
}

export async function openaiTranscribe(wav: Buffer, key: string, cfg: VoiceConfig, fetch: Fetch): Promise<string> {
  let res: Response
  try {
    res = await fetch(OPENAI_TRANSCRIBE_URL, { method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: openaiForm(wav, cfg), signal: AbortSignal.timeout(120_000) })
  } catch {
    throw new VoiceError('OpenAI ist gerade nicht erreichbar. Prüf die Internetverbindung und versuch es noch einmal.')
  }
  if (!res.ok) throw openaiError(res.status)
  const j = (await res.json().catch(() => null)) as { text?: unknown } | null
  if (!j || typeof j.text !== 'string') throw new VoiceError('OpenAI hat keinen Text geliefert. Versuch es noch einmal.')
  return j.text
}

export interface TranscribeDeps {
  config: VoiceConfig
  have: { whisper: boolean; openaiKey: boolean }
  key: () => string | undefined
  fetch: Fetch
  exec?: Exec
  /** Ordner für den Temp-Ordner, Standard ist das Temp-Verzeichnis des Systems. */
  tmp?: string
}

/** Erkennt eine WAV-Aufnahme. Der Temp-Ordner mit Ton und Transkript ist danach in jedem Fall weg. */
export async function transcribeVoice(wav: Buffer, d: TranscribeDeps): Promise<VoiceResult> {
  const bad = checkWav(wav)
  if (bad) return { error: bad }
  const r = chooseRoute(d.config.route, d.have)
  if ('missing' in r) return { error: r.missing, action: 'connections' }
  const dir = mkdtempSync(join(d.tmp ?? tmpdir(), 'baxos-diktat-'))
  try {
    let text: string
    if (r.route === 'lokal') {
      const file = join(dir, 'diktat.wav')
      writeFileSync(file, wav, { mode: 0o600 })
      text = await whisperTranscribe(file, dir, d.config, d.exec)
    } else {
      const key = d.key()
      if (!key) return { error: MISSING_KEY, action: 'connections' }
      text = await openaiTranscribe(wav, key, d.config, d.fetch)
    }
    const clean = text.replace(/\s+/g, ' ').trim()
    return clean ? { text: clean } : { error: 'Es wurde keine Sprache erkannt. Sprich etwas näher am Mikrofon und versuch es noch einmal.' }
  } catch (err) {
    if (err instanceof VoiceError) return { error: err.message, action: err.action }
    return { error: 'Die Erkennung ist fehlgeschlagen. Versuch es noch einmal.' }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** true, solange noch ein Temp-Ordner des Diktats existiert. Für Tests. */
export const leftovers = (tmp: string): string[] => (existsSync(tmp) ? readdirSync(tmp).filter((f) => f.startsWith('baxos-diktat-')) : [])

// ── Rechte für das Mikrofon ─────────────────────────────────────────────────

export interface PermissionAsk {
  permission: string
  mediaTypes?: string[]
  requestingUrl: string
  /** true = Anfrage kommt aus dem Hauptfenster von BaxOS, nicht aus einem Webview. */
  appWindow: boolean
  /** Herkunft der eigenen Oberfläche im Entwicklungsmodus (z. B. http://localhost:5173), sonst null. */
  devOrigin: string | null
  /** ZUSCHAUEN: gewählte Bildschirmaufnahme (mic = mit Mikrofon), null = keine. Ohne Angabe gilt screenArmed(). */
  screen?: { mic: boolean } | null
}

// ── ZUSCHAUEN: Bildschirmaufnahme (watch.ts) ────────────────────────────────
// Nach der Wahl einer Quelle in BaxOS darf das Hauptfenster kurz Video (die Bildschirmquelle) anfordern,
// mit Mikrofon nur, wenn Thomas es eingeschaltet hat. Sonst bleibt alles wie beim Diktat.
let screenUntil = 0
let screenMic = false
export function armScreenCapture(ms: number, mic: boolean): void {
  screenUntil = Date.now() + ms
  screenMic = mic
}
export const screenArmed = (): { mic: boolean } | null => (Date.now() < screenUntil ? { mic: screenMic } : null)

/** Mikrofon nur für die eigene Oberfläche: Hauptfenster, eigene Adresse, nur Ton, keine Kamera. Ausnahme: gewählte Bildschirmaufnahme. */
export function micAllowed(p: PermissionAsk): boolean {
  if (p.permission !== 'media' || !p.appWindow) return false
  const types = p.mediaTypes ?? []
  if (types.includes('video')) {
    const screen = p.screen === undefined ? screenArmed() : p.screen
    if (!screen || (types.includes('audio') && !screen.mic)) return false
  } else if (!types.includes('audio')) return false
  if (p.requestingUrl.startsWith('file://')) return true
  if (!p.devOrigin) return false
  try {
    return new URL(p.requestingUrl).origin === new URL(p.devOrigin).origin
  } catch {
    return false
  }
}

/**
 * Entscheidung für jede Rechte-Anfrage. Nur „media“ (Mikrofon, Kamera) wird hier eingeschränkt;
 * alles andere bleibt wie bisher bei Electrons Standard, damit die Claude-Seite weiter funktioniert.
 */
export function permissionDecision(p: PermissionAsk): boolean {
  return p.permission === 'media' ? micAllowed(p) : true
}

/** Satz, wo man den Mikrofonzugriff im System wieder einschaltet. */
export function accessHint(platform: NodeJS.Platform): string {
  if (platform === 'darwin') return 'BaxOS darf das Mikrofon nicht benutzen. Schalte es in den Systemeinstellungen unter Datenschutz & Sicherheit, Mikrofon, für BaxOS ein und versuch es dann noch einmal.'
  if (platform === 'win32') return 'BaxOS darf das Mikrofon nicht benutzen. Schalte es in den Windows-Einstellungen unter Datenschutz und Sicherheit, Mikrofon, für Desktop-Apps ein und versuch es dann noch einmal.'
  return 'BaxOS darf das Mikrofon nicht benutzen. Prüf die Mikrofon-Freigabe in den Einstellungen deines Systems.'
}
