import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { LAMP_LABEL } from '../../shared/chats'
import type { ChatLamp, ChatView, TeamDef } from '../../shared/types'
import { IconButton, listDate, PageHeader } from './ui'
import { IconArchive, IconArchiveRestore, IconPencil, IconPlus } from './icons'

/** Alle Chats mit Zustand, live über das Ereignis „chats:changed“. */
export function useChats(): ChatView[] | null {
  const [list, setList] = useState<ChatView[] | null>(null)
  useEffect(() => {
    let alive = true
    const load = (): void => void window.bax.chats().then((x) => alive && setList(x))
    load()
    const off = window.bax.onChatsChanged(load)
    return () => {
      alive = false
      off()
    }
  }, [])
  return list
}

/** Statuslampe eines Chats: Form und Farbe je Zustand, der Text steht für Vorleser daneben. */
export function ChatLampDot({ state, speak = true }: { state: ChatLamp; speak?: boolean }): React.JSX.Element {
  return (
    <>
      <span className={`chat-lamp lamp-${state}`} aria-hidden="true" />
      {speak && state !== 'ruhig' && <span className="sr-only">, {LAMP_LABEL[state]}</span>}
    </>
  )
}

/** „Alle“: alle Chats eines Teams, mit Umbenennen, Archiv und Archiv-Ansicht. */
export function ChatsScreen({ team, chats, onOpen, onNew }: { team: TeamDef; chats: ChatView[] | null; onOpen: (id: string) => void; onNew: () => void }): React.JSX.Element {
  const [archive, setArchive] = useState(false)
  const [editing, setEditing] = useState<string | null>(null)
  const own = useMemo(() => (chats ?? []).filter((c) => c.team === team.id).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)), [chats, team.id])
  const shown = own.filter((c) => !!c.archived === archive)
  const archived = own.filter((c) => c.archived).length
  return (
    <>
      <PageHeader
        crumb={`Teams / ${team.name}`}
        title="Alle Chats"
        bar={
          <div className="segment" role="group" aria-label="Welche Chats">
            <button type="button" aria-pressed={!archive} onClick={() => setArchive(false)}>
              Aktuell
            </button>
            <button type="button" aria-pressed={archive} onClick={() => setArchive(true)}>
              <IconArchive size={16} strokeWidth={1.5} aria-hidden="true" />
              Archiv
              {archived > 0 && <span className="count quiet">{archived}</span>}
            </button>
          </div>
        }
      />
      <div className="scroll">
        {!chats && (
          <p className="muted" role="status">
            Lädt
          </p>
        )}
        {chats && shown.length === 0 && (
          <div className="panel empty-card chats-empty">
            <span className="grow">{archive ? 'Nichts im Archiv.' : 'Noch kein Chat in diesem Team.'}</span>
            {!archive && (
              <button type="button" className="btn" onClick={onNew}>
                <IconPlus size={16} strokeWidth={1.5} aria-hidden="true" />
                Neuer Chat
              </button>
            )}
          </div>
        )}
        {shown.length > 0 && (
          <ul className="panel chats-list" aria-label={archive ? 'Archivierte Chats' : `Chats von ${team.name}`}>
            {shown.map((c) => (
              <li key={c.id} className="chats-row">
                {editing === c.id ? (
                  <RenameField chat={c} onDone={() => setEditing(null)} />
                ) : (
                  <button type="button" className="chats-open" onClick={() => onOpen(c.id)}>
                    <ChatLampDot state={c.state} speak={false} />
                    <span className="grow ellipsis">{c.title}</span>
                    {c.state !== 'ruhig' && <span className="chats-state">{LAMP_LABEL[c.state]}</span>}
                    <span className="chats-when">{listDate(c.updatedAt)}</span>
                  </button>
                )}
                <span className="row-tools">
                  {editing !== c.id && <IconButton icon={IconPencil} className="icon-btn compact" label={`„${c.title}“ umbenennen`} onClick={() => setEditing(c.id)} />}
                  <IconButton icon={c.archived ? IconArchiveRestore : IconArchive} className="icon-btn compact" label={c.archived ? `„${c.title}“ aus dem Archiv holen` : `„${c.title}“ archivieren`} onClick={() => void window.bax.archiveChat(c.id, !c.archived)} />
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  )
}

/** Titel eines Chats ändern: Enter speichert, Esc bricht ab. */
export function RenameField({ chat, onDone, className }: { chat: { id: string; title: string }; onDone: () => void; className?: string }): React.JSX.Element {
  const [value, setValue] = useState(chat.title)
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    ref.current?.focus()
    ref.current?.select()
  }, [])
  const save = useCallback(() => {
    const v = value.trim()
    if (v && v !== chat.title) void window.bax.renameChat(chat.id, v)
    onDone()
  }, [value, chat.id, chat.title, onDone])
  return (
    <form
      className={className ?? 'rename-form'}
      onSubmit={(e) => {
        e.preventDefault()
        save()
      }}
    >
      <input
        ref={ref}
        aria-label="Titel des Chats"
        value={value}
        maxLength={80}
        onChange={(e) => setValue(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            onDone()
          }
        }}
      />
    </form>
  )
}
