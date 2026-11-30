import { constants, existsSync, mkdirSync, realpathSync, statSync } from 'node:fs'
import { copyFile, writeFile } from 'node:fs/promises'
import { basename, extname, isAbsolute, join, relative, sep } from 'node:path'
import { isSensitive } from './policy'
import { MAX_ATTACHMENT_BYTES, MAX_ATTACHMENTS, MAX_PASTE_BYTES, tooLarge, tooMany, type SavedFile } from '../shared/attachments'

/*
 * Datei-Anhänge im Chat. Beim Absenden liegen sie unter <board>/assets/anhaenge/<chat-id>/. Diesen Ordner dürfen alle
 * Teams und Spuren schon lesen (board.assets), an den Rechten ändert sich nichts. Eine Board-Karte entsteht nicht:
 * dafür gibt es „Zum Board hinzufügen“ an der gesendeten Nachricht.
 */

/** Dateiname ohne Ordner, Steuer- und Sonderzeichen, höchstens 80 Zeichen, mit Endung. */
export function safeName(raw: string): string {
  const base = raw.split(/[\\/]/).pop() ?? ''
  const clean = [...base]
    .filter((c) => c.charCodeAt(0) >= 32 && !'<>:"|?*'.includes(c))
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .replace(/[. ]+$/, '')
  const ext = extname(clean).slice(0, 12)
  const stem = clean.slice(0, clean.length - extname(clean).length).slice(0, 80 - ext.length).trim()
  return stem ? `${stem}${ext}` : `datei${ext}`
}

export type Incoming = { name: string; path: string; size: number } | { name: string; data: Uint8Array; size: number }

/** Liegt die Datei echt (ohne Verknüpfung nach außen) im Ordner der Anhänge? Gibt den echten Pfad zurück. */
export function insideAttachments(root: string, file: unknown): string | null {
  if (typeof file !== 'string' || !isAbsolute(file)) return null
  try {
    const real = realpathSync(file)
    const rel = relative(realpathSync(root), real)
    return rel && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel) && statSync(real).isFile() ? real : null
  } catch {
    return null
  }
}

/** Prüft, was das Fenster schickt: höchstens zehn Dateien, je bis 500 MB, keine Schlüsseldateien. Fehler als kurzer Satz. */
export function parseAttachments(v: unknown): { files: Incoming[]; error?: string } {
  if (v === undefined || v === null) return { files: [] }
  if (!Array.isArray(v)) return { files: [], error: 'Die Anhänge ließen sich nicht lesen.' }
  if (v.length > MAX_ATTACHMENTS) return { files: [], error: tooMany }
  const files: Incoming[] = []
  for (const f of v) {
    const o = f as { name?: unknown; path?: unknown; data?: unknown } | null
    if (!o || typeof o.name !== 'string') return { files: [], error: 'Ein Anhang ließ sich nicht lesen.' }
    const name = safeName(o.name)
    // Den Originalnamen prüfen: safeName nimmt den Punkt vorn weg, aus „.env“ würde sonst „env“.
    const raw = o.name.split(/[\\/]/).pop() ?? ''
    const secret = { files: [], error: `„${raw || name}“ sieht nach einer Schlüsseldatei aus und wird nicht angehängt.` }
    if (isSensitive(raw) || isSensitive(name)) return secret
    if (typeof o.path === 'string' && isAbsolute(o.path)) {
      let real: string
      let size: number
      try {
        real = realpathSync(o.path)
        const st = statSync(real)
        if (!st.isFile()) return { files: [], error: `„${raw || name}“ ist keine Datei.` }
        size = st.size
      } catch {
        return { files: [], error: `„${raw || name}“ ließ sich nicht lesen.` }
      }
      if (isSensitive(o.path) || isSensitive(real)) return secret
      if (!size) return { files: [], error: `„${raw || name}“ ist leer.` }
      if (size > MAX_ATTACHMENT_BYTES) return { files: [], error: tooLarge(raw || name) }
      files.push({ name, path: real, size })
    } else if (o.data instanceof ArrayBuffer || o.data instanceof Uint8Array) {
      const data = o.data instanceof Uint8Array ? o.data : new Uint8Array(o.data)
      if (!data.byteLength) return { files: [], error: `„${raw || name}“ ist leer.` }
      if (data.byteLength > MAX_PASTE_BYTES) return { files: [], error: `„${raw || name}“ ist zu groß zum Einfügen. Zieh die Datei aus dem Ordner ins Feld.` }
      files.push({ name, data, size: data.byteLength })
    } else return { files: [], error: `„${raw || name}“ ließ sich nicht lesen.` }
  }
  return { files }
}

/** Freie Namen: „bild.png“, dann „bild-2.png“ und so weiter. */
function nth(name: string, i: number): string {
  if (i < 2) return name
  const ext = extname(name)
  return `${name.slice(0, name.length - ext.length)}-${i}${ext}`
}

/**
 * Legt die Dateien im Ordner des Chats ab, Vorhandenes wird nie überschrieben. Große Dateien werden kopiert, nie ganz
 * in den Speicher gelesen. Liegt eine Datei schon bei den Anhängen (erneut versuchen), wird sie nicht noch einmal kopiert.
 */
export async function saveAttachments(root: string, chatId: string, files: Incoming[]): Promise<SavedFile[]> {
  if (!files.length) return []
  const dir = join(root, safeName(chatId))
  mkdirSync(dir, { recursive: true })
  const out: SavedFile[] = []
  for (const f of files) {
    const known = 'path' in f ? insideAttachments(root, f.path) : null
    if (known) {
      out.push({ name: basename(known), path: known, size: f.size })
      continue
    }
    for (let i = 1; ; i++) {
      const path = join(dir, nth(f.name, i))
      if (existsSync(path)) continue
      try {
        if ('path' in f) await copyFile(f.path, path, constants.COPYFILE_EXCL)
        else await writeFile(path, f.data, { flag: 'wx' })
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'EEXIST') continue
        throw err
      }
      out.push({ name: basename(path), path, size: f.size })
      break
    }
  }
  return out
}
