import { appendFileSync, closeSync, existsSync, fsyncSync, openSync, readFileSync, readSync, renameSync, rmSync, statSync, writeSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

/**
 * Sicheres Lesen und Schreiben aller Dateien von BaxOS.
 * Geschrieben wird immer in eine Nachbardatei, die danach in einem Schritt umbenannt wird.
 * Ein Absturz mitten im Schreiben lässt so entweder die alte oder die neue Fassung zurück, nie eine halbe.
 * Eine Datei, die sich nicht lesen lässt, wird als <name>.kaputt-<datum> gesichert und nie stillschweigend überschrieben.
 */

export interface Corruption {
  /** Die Datei, die sich nicht lesen ließ. */
  file: string
  /** Wohin sie gesichert wurde. */
  backup: string
  at: string
}

type Listener = (c: Corruption) => void

const pending: Corruption[] = []
let listener: Listener | null = null

/**
 * Meldet jede gesicherte kaputte Datei, auch die, die vor dem Anmelden schon gefunden wurden.
 * So kann die App es dem Nutzer einmal sagen, auch wenn die Datei beim Start gelesen wurde.
 */
export function onCorrupt(fn: Listener | null): void {
  listener = fn
  if (!fn) return
  for (const c of pending.splice(0)) fn(c)
}

function report(c: Corruption): void {
  if (listener) listener(c)
  else pending.push(c)
}

const LABELS: [RegExp, string][] = [
  [/settings\.json$/, 'die Einstellungen'],
  [/secrets\.json$/, 'die gespeicherten Zugangsdaten'],
  [/board\.json$/, 'die Karten im Referenz-Board'],
  [/library\.json$/, 'die Workflows und Vorschläge'],
  [/images\.json$/, 'die Liste der Bildaufträge'],
  [/attention\.json$/, 'die Einträge im Master'],
  [/compact\.json$/, 'die Pflege des Gedächtnisses'],
  [/stats\.json$/, 'die Erfolgsquote eines Skills'],
  [/chats\.json$/, 'die Liste der Chats'],
  [/[\\/]chats[\\/][^\\/]+\.json$/, 'den Chatverlauf']
]

/** Alltagsname einer Datei für die Meldung an den Nutzer, passend zu „Die Datei für … ließ sich nicht lesen“. */
export function fileLabel(file: string): string {
  return LABELS.find(([re]) => re.test(file))?.[1] ?? basename(file)
}

const stamp = (d: Date): string => d.toISOString().slice(0, 19).replace(/:/g, '-')

/** Sichert eine Datei unter einem freien Namen <name>.kaputt-<datum>[-n] und gibt den Pfad zurück. */
export function quarantine(file: string, now: Date = new Date()): string {
  const base = `${file}.kaputt-${stamp(now)}`
  let target = base
  for (let i = 2; existsSync(target); i++) target = `${base}-${i}`
  renameWithRetry(file, target)
  report({ file, backup: target, at: now.toISOString() })
  return target
}

const sleep = (ms: number): void => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

/** Unter Windows schlägt Umbenennen auf eine gerade geöffnete Datei gelegentlich fehl. Dann kurz warten und erneut versuchen. */
export const RENAME_TRIES = 6
const RETRY = new Set(['EPERM', 'EBUSY', 'EACCES'])

export function renameWithRetry(from: string, to: string, rename: (a: string, b: string) => void = renameSync): void {
  for (let i = 1; ; i++) {
    try {
      rename(from, to)
      return
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code ?? ''
      if (!RETRY.has(code) || i >= RENAME_TRIES) throw err
      sleep(15 * i)
    }
  }
}

/** Nachbardatei für das Schreiben. Ein fester Name: eine halb geschriebene Fassung wird beim nächsten Mal einfach ersetzt. */
export const tmpName = (file: string): string => join(dirname(file), `.${basename(file)}.schreiben`)

/** Schreibt Text oder Bytes atomar. */
export function writeFileAtomic(file: string, data: string | Uint8Array, rename?: (a: string, b: string) => void): void {
  const tmp = tmpName(file)
  const fd = openSync(tmp, 'w')
  try {
    const buf = typeof data === 'string' ? Buffer.from(data, 'utf8') : data
    let off = 0
    while (off < buf.length) off += writeSync(fd, buf, off, buf.length - off)
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
  try {
    renameWithRetry(tmp, file, rename)
  } catch (err) {
    rmSync(tmp, { force: true })
    throw err
  }
}

export function writeJson(file: string, value: unknown): void {
  writeFileAtomic(file, JSON.stringify(value, null, 2))
}

export interface ReadOptions<T> {
  /** Prüft die Form der gelesenen Daten. Passt sie nicht, gilt die Datei als kaputt. */
  valid?: (v: unknown) => v is T
  /** Wird aufgerufen, wenn die Datei kaputt war und gesichert wurde. */
  onCorrupt?: (backup: string) => void
}

/**
 * Liest eine JSON-Datei. Fehlt sie, kommt der Fallback. Ist sie kaputt (kein JSON oder falsche Form),
 * wird sie gesichert, gemeldet und der Fallback geliefert. Die Sicherung wird nie überschrieben.
 */
export function readJson<T>(file: string, fallback: T, opts: ReadOptions<T> = {}): T {
  if (!existsSync(file)) return fallback
  let value: unknown
  try {
    value = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    const backup = quarantine(file)
    opts.onCorrupt?.(backup)
    return fallback
  }
  if (opts.valid && !opts.valid(value)) {
    const backup = quarantine(file)
    opts.onCorrupt?.(backup)
    return fallback
  }
  return value as T
}

export const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
export const isArray = (v: unknown): v is unknown[] => Array.isArray(v)

/**
 * Hängt einen Eintrag an ein JSONL-Protokoll. Endet die Datei nach einem Absturz ohne Zeilenumbruch,
 * beginnt der neue Eintrag auf einer eigenen Zeile, damit nur die kaputte Zeile verloren ist.
 */
export function appendJsonl(file: string, entry: unknown): void {
  let lead = ''
  if (existsSync(file) && statSync(file).size > 0) {
    const fd = openSync(file, 'r')
    try {
      const b = Buffer.alloc(1)
      readSync(fd, b, 0, 1, statSync(file).size - 1)
      if (b[0] !== 0x0a) lead = '\n'
    } finally {
      closeSync(fd)
    }
  }
  appendFileSync(file, `${lead}${JSON.stringify(entry)}\n`, 'utf8')
}

/** Liest ein JSONL-Protokoll. Kaputte Zeilen, auch eine halb geschriebene letzte, werden übersprungen. */
export function readJsonl<T>(file: string): T[] {
  if (!existsSync(file)) return []
  const out: T[] = []
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue
    try {
      out.push(JSON.parse(line) as T)
    } catch {
      // beschädigte Zeile überspringen
    }
  }
  return out
}
