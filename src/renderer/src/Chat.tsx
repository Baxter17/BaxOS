import { useEffect, useRef, useState } from 'react'
import type { ChatMessage, Task, TaskStatus, TeamDef, TeamId } from '../../shared/types'

interface Props {
  team: TeamDef
  hidden: boolean
  busy: boolean
  onSend: (team: TeamId) => void
}

const fmt = new Intl.NumberFormat('de-DE')
const STEPS = ['Plan mit Kriterien', 'Ausführung', 'Prüfung durch Analyzer', 'Freigabe']
const STEP_OF: Record<TaskStatus, number> = { planung: 0, ausfuehrung: 1, nachbessern: 1, pruefung: 2, freigegeben: 4, wartet: 2, eskaliert: 2, verworfen: -1, fehler: -1 }
const LABEL: Record<TaskStatus, string> = {
  planung: 'Fable plant',
  ausfuehrung: 'in Arbeit',
  nachbessern: 'Nachbesserung',
  pruefung: 'Haiku prüft',
  freigegeben: 'freigegeben',
  wartet: 'wartet auf dich',
  eskaliert: 'wartet auf dich',
  verworfen: 'verworfen',
  fehler: 'Fehler'
}

export function Chat({ team, hidden, busy, onSend }: Props): React.JSX.Element | null {
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [task, setTask] = useState<Task | null>(null)
  const [draft, setDraft] = useState('')
  const [live, setLive] = useState('')
  const end = useRef<HTMLDivElement>(null)

  useEffect(() => {
    void window.bax.history(team.id).then(setMessages)
    void window.bax.task(team.id).then(setTask)
    return window.bax.onAgentEvent((e) => {
      if (e.team !== team.id) return
      if (e.type === 'delta') setLive((l) => l + e.text)
      else if (e.type === 'message') setMessages((m) => (m.some((x) => x.id === e.message.id) ? m : [...m, e.message]))
      else if (e.type === 'task') {
        setTask(e.task)
        if (e.task.status !== 'ausfuehrung' && e.task.status !== 'nachbessern') setLive('')
      } else setLive('')
    })
  }, [team.id])

  useEffect(() => {
    if (!hidden) end.current?.scrollIntoView({ block: 'end' })
  }, [messages, live, hidden])

  if (hidden) return null

  const submit = (): void => {
    const text = draft.trim()
    if (!text || busy) return
    setDraft('')
    onSend(team.id)
    void window.bax.send(team.id, text)
  }

  const color = `var(${team.colorVar})`
  const who = (m: ChatMessage): string => m.who ?? (m.role === 'user' ? 'Du' : m.role === 'error' ? 'Fehler' : `${team.name}-Team`)
  return (
    <>
      <header className="header">
        <div className="grow">
          <div className="crumb">Teams / {team.name}</div>
          <h1 className="title">{team.name}</h1>
        </div>
        {busy && (
          <button className="btn" onClick={() => void window.bax.cancel(team.id)}>
            Abbrechen
          </button>
        )}
      </header>
      <div className="chat-layout">
        <section className="panel chat" aria-label={`Chat ${team.name}`}>
          <div className="thread">
            {messages.length === 0 && !live && <p className="empty">Gib dem {team.name}-Team eine Aufgabe. Schwerpunkt: {team.focus}.</p>}
            {messages.map((m) =>
              m.role === 'note' ? (
                <div key={m.id} className="note-line">
                  <strong>{who(m)}</strong> {m.text}
                </div>
              ) : (
                <Message key={m.id} who={who(m)} text={m.text} color={m.role === 'user' ? 'var(--text)' : m.who ? 'var(--role)' : color} error={m.role === 'error'} onKeep={m.role === 'assistant' && !m.who ? () => void window.bax.addText(m.text.split('\n')[0].slice(0, 60), m.text, 'chat', team.id) : undefined} />
              )
            )}
            {live && <Message who={`${team.name}-Team`} text={live} color={color} />}
            {busy && !live && task && <div className="note-line">{LABEL[task.status]} …</div>}
            <div ref={end} />
          </div>
          <form
            className="composer"
            onSubmit={(e) => {
              e.preventDefault()
              submit()
            }}
          >
            <textarea
              aria-label={`Aufgabe an das ${team.name}-Team`}
              placeholder="Aufgabe an das Team …"
              rows={1}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  submit()
                }
              }}
            />
            <button className="btn primary" type="submit" disabled={busy || !draft.trim()}>
              Senden
            </button>
          </form>
        </section>
        {task && <TaskPanel task={task} />}
      </div>
    </>
  )
}

function TaskPanel({ task }: { task: Task }): React.JSX.Element {
  const at = STEP_OF[task.status]
  const share = Math.min(100, Math.round((task.tokens / task.budget) * 100))
  const [flowName, setFlowName] = useState('')
  const [saved, setSaved] = useState('')
  useEffect(() => {
    setFlowName('')
    setSaved('')
  }, [task.id])
  return (
    <aside className="panel task" aria-label="Aktuelle Aufgabe">
      <div className="task-head">
        <h2>Aufgabe</h2>
        <span className={`chip state-${task.status}`}>{LABEL[task.status]}</span>
      </div>
      <p className="task-text">{task.text}</p>
      <ol className="steps">
        {STEPS.map((s, i) => (
          <li key={s} className={i < at ? 'done' : i === at ? 'now' : ''}>
            <span aria-hidden="true">{i + 1}</span>
            {s}
          </li>
        ))}
      </ol>
      {task.plan && !task.plan.rueckfrage && (
        <div>
          <div className="muted">Akzeptanzkriterien</div>
          <ul className="criteria">
            {task.plan.kriterien.map((k) => (
              <li key={k}>{k}</li>
            ))}
          </ul>
        </div>
      )}
      {task.verdict && !task.verdict.pass && (
        <div>
          <div className="muted">Offene Mängel</div>
          <ul className="criteria">
            {task.verdict.verletzt.map((k) => (
              <li key={k}>{k}</li>
            ))}
          </ul>
        </div>
      )}
      <div className="muted">
        {task.model ? `Modell ${task.model} · ` : ''}Versuch {Math.max(1, task.attempts)} · {fmt.format(task.tokens)} von {fmt.format(task.budget)} Token
      </div>
      <div className="meter" role="img" aria-label={`${share} Prozent des Budgets verbraucht`}>
        <div style={{ width: `${share}%`, background: share >= 80 ? 'var(--warn)' : 'var(--ok)' }} />
      </div>
      {task.status === 'freigegeben' && !task.workflowId && !task.plan?.rueckfrage && (
        <form
          className="save-flow"
          onSubmit={(e) => {
            e.preventDefault()
            void window.bax.saveWorkflow(task.team, flowName).then((w) => setSaved(w ? `Als Workflow „${w.name}“ gespeichert.` : 'Speichern nicht möglich.'))
          }}
        >
          <input aria-label="Name des Workflows" placeholder="Name des Workflows" value={flowName} onChange={(e) => setFlowName(e.target.value)} />
          <button className="btn" type="submit" disabled={!flowName.trim() || !!saved}>
            Als Workflow speichern
          </button>
          {saved && <span className="muted" role="status">{saved}</span>}
        </form>
      )}
    </aside>
  )
}

function Message({ who, text, color, error, onKeep }: { who: string; text: string; color: string; error?: boolean; onKeep?: () => void }): React.JSX.Element {
  const [kept, setKept] = useState(false)
  return (
    <div className={error ? 'msg error' : 'msg'}>
      <span className="badge" aria-hidden="true" style={{ background: error ? 'var(--error)' : color, flex: 'none' }}>
        {who[0]}
      </span>
      <div className="msg-body">
        <span className="msg-who">{who}</span>
        <div className="msg-text">{text}</div>
        {onKeep && (
          <button
            className="keep"
            disabled={kept}
            onClick={() => {
              onKeep()
              setKept(true)
            }}
          >
            {kept ? 'Im Board abgelegt' : 'Zum Board'}
          </button>
        )}
      </div>
    </div>
  )
}
