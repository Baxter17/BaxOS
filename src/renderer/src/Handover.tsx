import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowUpRight, Check, CircleAlert, FileText, ListTodo, MessagesSquare, Pencil, X } from 'lucide-react'
import { TEAMS, type ChatView } from '../../shared/types'
import { todoCount, type HandoverView, type TodoView } from '../../shared/handover'
import type { StandKey } from '../../shared/chatStand'
import { Markdown } from './Markdown'
import { InfoTip, Tip } from './ui'
import { useChats } from './Chats'
import './handover.css'

/*
 * Stand-Datei und Todos eines Chats in der Oberfläche: Abschnitte für die rechte Leiste, die Ansicht der ganzen
 * Datei mit Bearbeiten, die Marke in der Seitenleiste, der Chip im Kopf des Chats und die Zeile in der Übersicht.
 */

/** Stand und Todos eines Chats, live bei Änderungen an den Dateien und an Aufgaben. */
export function useHandover(chatId: string | undefined): [HandoverView | null, () => void] {
  const [view, setView] = useState<HandoverView | null>(null)
  const load = useCallback(() => {
    if (!chatId) return setView(null)
    void window.bax.handover(chatId).then(setView, () => setView(null))
  }, [chatId])
  useEffect(() => {
    load()
    const offH = window.bax.onHandoverChanged(load)
    const offA = window.bax.onAgentEvent((e) => e.type === 'task' && e.chatId === chatId && (e.task.status === 'freigegeben' || e.task.status === 'planung') && load())
    return () => {
      offH()
      offA()
    }
  }, [load, chatId])
  return [view, load]
}

const strip = (s: string): string => s.replace(/\[\[([^\]|]+)\|?([^\]]*)\]\]/g, (_m, a: string, b: string) => b || a)

/** Abschnitt „Stand“ der Leiste: Stand und Offen in Kurzform, „Ganz ansehen“. */
export function StandBody({ view, onOpen }: { view: HandoverView; onOpen: () => void }): React.JSX.Element {
  const empty = !view.stand.length && !view.offen.length
  return (
    <>
      {empty ? (
        <p className="fk-empty">Noch leer, füllt sich nach der ersten Aufgabe</p>
      ) : (
        <>
          {view.stand.length > 0 && (
            <ul className="fk-list ho-stand" aria-label="Stand">
              {view.stand.map((s) => (
                <li key={s}>{strip(s)}</li>
              ))}
            </ul>
          )}
          {view.offen.length > 0 && (
            <ul className="fk-open" aria-label="Offen laut Stand">
              {view.offen.map((o) => (
                <li key={o}>
                  <CircleAlert size={16} strokeWidth={1.5} aria-hidden="true" />
                  <span>
                    <span className="sr-only">Offen: </span>
                    {strip(o)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      <div className="ho-actions">
        <button type="button" className="btn ghost" onClick={onOpen}>
          <FileText size={16} strokeWidth={1.5} aria-hidden="true" />
          Ganz ansehen
        </button>
        <InfoTip label="Hinweis zum Stand" text="BaxOS pflegt diese Datei nach jeder Aufgabe. „Notizen von dir“ fasst es nie an." />
      </div>
    </>
  )
}

const STATE_ICON = { offen: CircleAlert, 'in Arbeit': ListTodo, erledigt: Check } as const

function TodoRow({ t, dir }: { t: TodoView; dir: 'in' | 'out' }): React.JSX.Element {
  const Icon = STATE_ICON[t.state]
  const team = t.other.team ? TEAMS.find((x) => x.id === t.other.team)?.name : undefined
  return (
    <li className={`ho-todo s-${t.state === 'in Arbeit' ? 'arbeit' : t.state}`}>
      <Icon size={16} strokeWidth={1.5} aria-hidden="true" className="ho-todo-icon" />
      <div className="ho-todo-body">
        <span className="ho-todo-text">
          <span className="mono muted">{t.id}</span> {t.text}
        </span>
        <span className="ho-todo-meta">
          <span className="ho-state">{t.state}</span>
          <span aria-hidden="true">·</span>
          {t.other.chatId ? (
            <Tip text={dir === 'in' ? 'Zum Chat, von dem es kam' : 'Zum Chat, der es erledigt'}>
              <button type="button" className="fk-link" onClick={() => void window.bax.openChatById(t.other.chatId!)}>
                {dir === 'in' ? 'von' : 'an'} {t.other.title}
                {team && dir === 'out' ? ` · ${team}` : ''}
              </button>
            </Tip>
          ) : (
            <span>von {t.other.title === 'du' ? 'dir' : t.other.title}</span>
          )}
        </span>
        {t.result && <span className="ho-result">Ergebnis: {t.result}</span>}
      </div>
    </li>
  )
}

/** Abschnitt „Todos“: eingegangene und abgegebene, „Todos abarbeiten“. */
export function TodosBody({ view, busy, onWork }: { view: HandoverView; busy: boolean; onWork: () => void }): React.JSX.Element {
  const fresh = view.incoming.filter((t) => t.state === 'offen').length
  const inOpen = view.incoming.filter((t) => t.state !== 'erledigt')
  const inDone = view.incoming.filter((t) => t.state === 'erledigt').slice(0, 3)
  const out = view.outgoing.filter((t) => t.state !== 'erledigt' || view.outgoing.length <= 4).slice(0, 6)
  return (
    <>
      {view.incoming.length > 0 && (
        <div className="ho-group">
          <h4>Eingegangen</h4>
          <ul className="ho-todos">
            {[...inOpen, ...inDone].map((t) => (
              <TodoRow key={`in-${t.id}`} t={t} dir="in" />
            ))}
          </ul>
          {fresh > 0 && (
            <div className="ho-actions">
              <button type="button" className="btn" disabled={busy} onClick={onWork}>
                <ListTodo size={16} strokeWidth={1.5} aria-hidden="true" />
                Todos abarbeiten
              </button>
              {busy && <span className="muted">wartet, das Team arbeitet</span>}
            </div>
          )}
        </div>
      )}
      {out.length > 0 && (
        <div className="ho-group">
          <h4>Abgegeben</h4>
          <ul className="ho-todos">
            {out.map((t) => (
              <TodoRow key={`out-${t.other.chatId}-${t.id}`} t={t} dir="out" />
            ))}
          </ul>
        </div>
      )}
    </>
  )
}

/** „Benutzt“: andere Chats, die die Aufgabe gelesen oder beschrieben hat, mit Sprung dorthin. */
export function UsedChats({ ids }: { ids: string[] }): React.JSX.Element {
  const [list, setList] = useState<{ id: string; title: string }[]>([])
  const key = ids.join(',')
  useEffect(() => {
    void window.bax.chatTitles(ids).then(setList)
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      {list.map((c) => (
        <button key={c.id} type="button" className="fk-link fk-chip" onClick={() => void window.bax.openChatById(c.id)}>
          <MessagesSquare size={16} strokeWidth={1.5} aria-hidden="true" />
          <span className="fk-chip-text">{c.title}</span>
        </button>
      ))}
    </>
  )
}

/** Die ganze Stand-Datei: jeder Abschnitt lesbar, „Bearbeiten“ je Abschnitt, „Notizen von dir“ zuerst bearbeitbar. */
export function StandDialog({ chatId, onClose }: { chatId: string; onClose: () => void }): React.JSX.Element {
  const [view, load] = useHandover(chatId)
  const [editing, setEditing] = useState<StandKey | null>(null)
  const [draft, setDraft] = useState('')
  const [error, setError] = useState('')
  const close = useRef<HTMLButtonElement>(null)
  const area = useRef<HTMLTextAreaElement>(null)
  useEffect(() => close.current?.focus(), [])
  useEffect(() => {
    if (editing) area.current?.focus()
  }, [editing])
  const save = (): void => {
    if (!editing) return
    void window.bax.saveStandSection(chatId, editing, draft).then((err) => {
      if (err) return setError(err)
      setEditing(null)
      setError('')
      load()
    })
  }
  return (
    <div className="diff-backdrop" onClick={onClose}>
      <div
        className="panel ho-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ho-title"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key !== 'Escape') return
          e.preventDefault()
          if (editing) setEditing(null)
          else onClose()
        }}
      >
        <div className="diff-head">
          <h2 id="ho-title">Stand: {view?.title ?? ''}</h2>
          <Tip text="Datei mit dem Programm öffnen, das du für Markdown nutzt, zum Beispiel Obsidian">
            <button type="button" className="btn ghost" onClick={() => void window.bax.openStandFile(chatId)}>
              <ArrowUpRight size={16} strokeWidth={1.5} aria-hidden="true" />
              Datei öffnen
            </button>
          </Tip>
          <button ref={close} type="button" className="icon-btn" aria-label="Stand schließen" onClick={onClose}>
            <X size={16} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </div>
        <div className="ho-scroll">
          {!view && (
            <p className="muted" role="status">
              Lädt
            </p>
          )}
          {view?.sections.map((s) => (
            <section key={s.key} className={s.key === 'notizen' ? 'ho-sec mine' : 'ho-sec'} aria-labelledby={`ho-${s.key}`}>
              <div className="ho-sec-head">
                <h3 id={`ho-${s.key}`}>{s.title}</h3>
                {s.key === 'notizen' ? <span className="chip">gehört dir</span> : s.edited && <span className="chip">von dir geändert</span>}
                {editing !== s.key && (
                  <button
                    type="button"
                    className="btn ghost"
                    onClick={() => {
                      setDraft(s.body)
                      setError('')
                      setEditing(s.key)
                    }}
                  >
                    <Pencil size={16} strokeWidth={1.5} aria-hidden="true" />
                    Bearbeiten
                    <span className="sr-only"> {s.title}</span>
                  </button>
                )}
              </div>
              {editing === s.key ? (
                <form
                  className="ho-edit"
                  onSubmit={(e) => {
                    e.preventDefault()
                    save()
                  }}
                >
                  <textarea ref={area} aria-label={s.title} value={draft} rows={Math.min(14, Math.max(4, draft.split('\n').length + 1))} onChange={(e) => setDraft(e.target.value)} />
                  {error && (
                    <p className="error-text" role="alert">
                      {error}
                    </p>
                  )}
                  <div className="ho-actions">
                    <button type="submit" className="btn primary">
                      Speichern
                    </button>
                    <button type="button" className="btn" onClick={() => setEditing(null)}>
                      Abbrechen
                    </button>
                  </div>
                </form>
              ) : s.body ? (
                <div className="ho-md">
                  <Markdown text={strip(s.body)} />
                </div>
              ) : (
                <p className="fk-empty">{s.key === 'notizen' ? 'Hier schreibst du, was jeder Agent in diesem Chat wissen soll.' : 'leer'}</p>
              )}
            </section>
          ))}
        </div>
        <p className="ho-path mono muted">{view ? `Gedächtnis / ${view.path}` : ''}</p>
      </div>
    </div>
  )
}

/** Marke in der Seitenleiste: eigene Form (Kästchen mit Zahl), Text für Vorleser. */
export function TodoMark({ n }: { n?: number }): React.JSX.Element | null {
  if (!n) return null
  return (
    <span className="todo-mark mono">
      <span aria-hidden="true">{n}</span>
      <span className="sr-only">, {todoCount(n)}</span>
    </span>
  )
}

/** Chip im Kopf des Chats. Klick zeigt die Todos in der Leiste. */
export function TodoChip({ n, onClick }: { n?: number; onClick: () => void }): React.JSX.Element | null {
  if (!n) return null
  return (
    <button type="button" className="todo-chip" onClick={onClick}>
      <ListTodo size={16} strokeWidth={1.5} aria-hidden="true" />
      {todoCount(n)}
    </button>
  )
}

/** Übersicht: eine Zeile je Team, in dem neue Todos warten. */
export function TodoWaiting({ onOpenChat }: { onOpenChat: (chatId: string) => void }): React.JSX.Element | null {
  const chats = useChats()
  const rows = TEAMS.map((t) => {
    const own = (chats ?? []).filter((c): c is ChatView & { todos: number } => c.team === t.id && !!c.todos && !c.archived).sort((a, b) => b.todos - a.todos)
    return { team: t, own, total: own.reduce((k, c) => k + c.todos, 0) }
  }).filter((r) => r.total > 0)
  if (!rows.length) return null
  return (
    <section className="panel ov-todos" aria-labelledby="ov-todos">
      <h2 id="ov-todos">Neue Todos</h2>
      <ul className="ov-todo-list">
        {rows.map((r) => (
          <li key={r.team.id}>
            <button type="button" className="ov-todo" onClick={() => onOpenChat(r.own[0].id)}>
              <span className="dot" aria-hidden="true" style={{ background: `var(${r.team.colorVar})` }} />
              <span className="ov-todo-team">{r.team.name}</span>
              <span className="grow ellipsis muted">{r.own.length === 1 ? `in „${r.own[0].title}“` : `in ${r.own.length} Chats, zuerst „${r.own[0].title}“`}</span>
              <span className="ov-todo-count">{todoCount(r.total)}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
