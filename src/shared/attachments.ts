/*
 * Datei-Anhänge im Chat: Grenzen, Annahme im Eingabefeld und der Abschnitt im Aufgabentext. Main und Fenster benutzen
 * dieselben Regeln. Ein Anhang ist nie eine Board-Karte: ins Board kommt er nur über „Zum Board hinzufügen“.
 */

export const MAX_ATTACHMENTS = 10
export const MAX_ATTACHMENT_BYTES = 500 * 1024 * 1024
const MAX_TEXT = '500 MB'
/** Eingefügte Daten ohne Datei auf der Platte (etwa ein Bildschirmfoto) gehen als Bytes über IPC, nur bis zu dieser Größe. */
export const MAX_PASTE_BYTES = 64 * 1024 * 1024

/** Datei, wie sie das Fenster beim Absenden schickt: mit Pfad (gewählt, gezogen) oder mit Bytes (eingefügt). */
export type OutgoingFile = { name: string; path: string } | { name: string; data: ArrayBuffer }

/** Im Ordner des Chats abgelegte Datei. */
export interface SavedFile {
  name: string
  path: string
  size: number
}

export const tooLarge = (name: string): string => `„${name || 'Die Datei'}“ ist größer als ${MAX_TEXT}.`
export const tooMany = `Höchstens ${MAX_ATTACHMENTS} Dateien pro Nachricht.`

/** Welche der neuen Dateien noch dazukommen. Leere und zu große fallen heraus, über zehn ist Schluss. */
export function acceptFiles<T extends { name: string; size: number }>(have: number, incoming: T[]): { accepted: T[]; error: string } {
  const accepted: T[] = []
  const notes: string[] = []
  for (const f of incoming) {
    if (f.size === 0) notes.push(`„${f.name || 'Die Datei'}“ ist leer.`)
    else if (f.size > MAX_ATTACHMENT_BYTES) notes.push(tooLarge(f.name))
    else if (have + accepted.length >= MAX_ATTACHMENTS) {
      notes.push(tooMany)
      break
    } else accepted.push(f)
  }
  return { accepted, error: notes.join(' ') }
}

/** Größe für die Vorschau: „840 KB“, „1,2 MB“. */
export const fileSize = (n: number): string => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1).replace('.', ',').replace(',0', '')} MB`)

const ext = (name: string): string => /\.([^.]+)$/.exec(name)?.[1].toLowerCase() ?? ''
/** Nur diese Arten kennt das Board (wie KNOWN_EXT in media.ts). */
const BOARD_EXT = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'mp4', 'm4v', 'webm', 'mov', 'glb', 'gltf'])
export const boardCanTake = (name: string): boolean => BOARD_EXT.has(ext(name))

export type FileKind = 'bild' | 'video' | 'audio' | 'datei'
/** Symbol im Chat, nur nach der Endung. */
export function fileKind(name: string): FileKind {
  const e = ext(name)
  if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'heic', 'bmp'].includes(e)) return 'bild'
  if (['mp4', 'm4v', 'webm', 'mov', 'mkv', 'avi'].includes(e)) return 'video'
  if (['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'opus', 'aif', 'aiff'].includes(e)) return 'audio'
  return 'datei'
}

/** Beginn des Abschnitts. ownText schneidet hier ab, damit der Chat nur den Text von Thomas zeigt. */
const HEAD = 'Angehängte Dateien (lokal'
const EXPLAIN = `${HEAD}, keine Board-Karten; je Zeile Name, Größe in Bytes, Pfad. Text, PDF und Bilder öffnet Read, Audio, Video und Archive benutzt du über den Pfad):`

/** Abschnitt für Aufgabe und Chat, eine Zeile je Datei. Leer ohne Dateien. */
export function attachmentSection(files: SavedFile[]): string {
  if (!files.length) return ''
  return [EXPLAIN, ...files.map((f) => `- ${f.name} | ${f.size} | ${f.path}`)].join('\n')
}

/** Dateien aus dem Abschnitt zurücklesen (gesendete Nachricht, erneut versuchen, anderes Team). */
export function parseAttachmentSection(text: string): SavedFile[] {
  // Der letzte Abschnitt zählt: davor steht der Text von Thomas, der zufällig genauso beginnen könnte.
  const at = text.lastIndexOf(`\n\n${EXPLAIN}\n`)
  if (at < 0) return []
  const out: SavedFile[] = []
  for (const line of text.slice(at + EXPLAIN.length + 3).split('\n')) {
    const m = /^- ([^|]+) \| (\d+) \| (.+)$/.exec(line)
    if (!m) break
    out.push({ name: m[1], size: Number(m[2]), path: m[3] })
  }
  return out
}

/** Auftragstext ohne die angehängten Abschnitte für Karten, Dateien, Skills und Bausteine. */
export const ownText = (text: string): string => text.split(/\n\n(?:Referenz-Karten im Board:|Angehängte Dateien \(lokal|Verbindliche Skills für diese Aufgabe:|Bausteine der Marke \()/)[0]
