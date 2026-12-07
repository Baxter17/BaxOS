import { useEffect, useMemo, useState } from 'react'
import { type LucideIcon } from 'lucide-react'
import { boardCanTake, fileKind, fileSize, MAX_PASTE_BYTES, parseAttachmentSection, type FileKind, type OutgoingFile, type SavedFile } from '../../shared/attachments'
import { Tip } from './ui'
import { IconCross, IconDocument, IconFilm, IconNote, IconPicture } from './icons'

/** Datei-Anhang im Eingabefeld, bis die Nachricht abgeht. preview ist die Bildvorschau. */
export interface ChatFile {
  id: string
  name: string
  size: number
  out: OutgoingFile
  preview?: string
}

const ICON: Record<FileKind, LucideIcon> = { bild: IconPicture, video: IconFilm, audio: IconNote, datei: IconDocument }
const PREVIEW_MAX = 8 * 1024 * 1024

/** Gewählte, gezogene oder eingefügte Datei: mit Pfad nur der Pfad, sonst die Bytes. Ein Satz, wenn sie sich nicht lesen lässt. */
export async function readChatFile(f: File): Promise<ChatFile | string> {
  const name = f.name || (f.type.startsWith('image/') ? `bild.${f.type.slice(6).split('+')[0] || 'png'}` : 'datei')
  try {
    const path = window.bax.filePath(f)
    if (!path && f.size > MAX_PASTE_BYTES) return `„${name}“ ist zu groß zum Einfügen. Zieh die Datei aus dem Ordner ins Feld.`
    const out: OutgoingFile = path ? { name, path } : { name, data: await f.arrayBuffer() }
    const preview =
      f.type.startsWith('image/') && f.size <= PREVIEW_MAX
        ? await new Promise<string | undefined>((done) => {
            const r = new FileReader()
            r.onload = () => done(typeof r.result === 'string' ? r.result : undefined)
            r.onerror = () => done(undefined)
            r.readAsDataURL(f)
          })
        : undefined
    return { id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`, name, size: f.size, out, preview }
  } catch {
    return `„${name}“ ließ sich nicht lesen.`
  }
}

/** Ein Anhang in der Reihe über dem Eingabefeld. */
export function FileChip({ file, onRemove }: { file: ChatFile; onRemove: () => void }): React.JSX.Element {
  const I = ICON[fileKind(file.name)]
  return (
    <li className={file.preview ? 'attach thumb' : 'attach'} title={`${file.name}, ${fileSize(file.size)}`}>
      {file.preview ? (
        <img src={file.preview} alt={file.name} />
      ) : (
        <>
          <I size={16} strokeWidth={1.5} aria-hidden="true" />
          <span className="attach-meta">
            <span className="ellipsis">{file.name}</span>
            <span className="attach-size num">{fileSize(file.size)}</span>
          </span>
        </>
      )}
      <Tip text="Entfernen">
        <button type="button" className="attach-remove" aria-label={`${file.name} entfernen`} onClick={onRemove}>
          <IconCross size={12} strokeWidth={2} aria-hidden="true" />
        </button>
      </Tip>
    </li>
  )
}

/** Dateien an der gesendeten Nachricht. Ins Board kommt eine nur über den Knopf. */
export function SentFiles({ text }: { text: string }): React.JSX.Element | null {
  const files = useMemo(() => parseAttachmentSection(text), [text])
  if (!files.length) return null
  return (
    <ul className="msg-files" aria-label="Angehängte Dateien">
      {files.map((f) => (
        <SentFile key={f.path} file={f} />
      ))}
    </ul>
  )
}

function SentFile({ file }: { file: SavedFile }): React.JSX.Element {
  const [state, setState] = useState<'' | 'laeuft' | 'ok'>('')
  const [error, setError] = useState('')
  useEffect(() => {
    setState('')
    setError('')
  }, [file.path])
  const I = ICON[fileKind(file.name)]
  const add = (): void => {
    setState('laeuft')
    setError('')
    void window.bax
      .attachmentToBoard(file.path)
      .catch(() => 'Die Datei ließ sich nicht hinzufügen.')
      .then((err) => {
        setError(err)
        setState(err ? '' : 'ok')
      })
  }
  return (
    <li className="msg-file">
      <I size={16} strokeWidth={1.5} aria-hidden="true" />
      <span className="ellipsis" title={file.name}>
        {file.name}
      </span>
      <span className="attach-size num">{fileSize(file.size)}</span>
      <span className="grow" />
      {state === 'ok' ? (
        <span className="msg-file-done" role="status">
          Im Board-Eingang
        </span>
      ) : (
        boardCanTake(file.name) && (
          <button type="button" className="btn compact" disabled={state === 'laeuft'} onClick={add}>
            Zum Board hinzufügen
          </button>
        )
      )}
      {error && (
        <span className="error-text msg-file-error" role="alert">
          {error}
        </span>
      )}
    </li>
  )
}
