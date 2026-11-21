import { useEffect, useRef, useState } from 'react'
import { PanelRight } from 'lucide-react'
import type { ChatMessage, Task, TeamDef, TeamId } from '../../shared/types'
import { Markdown } from './Markdown'
import { AutoTextarea, fmt, IconButton, PageHeader, STATUS_LABEL, STEP_OF, STEPS, useMedia } from './ui'

interface Props {
  team: TeamDef
  hidden: boolean
  busy: boolean
  onSend: (team: TeamId) => void
}

export function Chat({ team, hidden, busy, onSend }: Props): React.JSX.Element | null {
  const [messages, setMessages] = useState<ChatMessage[] | null>(null)
  const [task, setTask] = useState<Task | null>(null)
  const [draft, setDraft] = useState('')
  const [live, setLive] = useState('')
  // In schmalen Fenstern bekommt der Chat den Platz, der Ablauf ist einen Klick entfernt.
  const narrow = useMedia('(max-width: 1099px)')
  const [choice, setChoice] = useState<boolean | null>(null)
  const panel = choice ?? !narrow
  const end = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    void window.bax.history(team.id).then(setMessages)
    void window.bax.task(team.id).then(setTask)
    return window.bax.onAgentEvent((e) => {
      if (e.team !== team.id) return
      if (e.type === 'delta') setLive((l) => l + e.text)
      else if (e.type === 'message') setMessages((m) => (!m ? [e.message] : m.some((x) => x.id === e.message.id) ? m : [...m, e.message]))
      else if (e.type === 'task') {
        setTask(e.task)
        if (e.task.status !== 'ausfuehrung' && e.task.status !== 'nachbessern') setLive('')
      } else setLive('')
    })
  }, [team.id])

  useEffect(() => {
    if (!hidden) end.current?.scrollIntoView({ block: 'end' })
  }, [messages, live, hidden])

  // Beim Öffnen des Chats steht der Cursor im Eingabefeld.
  useEffect(() => {
    if (!hidden) input.current?.focus()
  }, [hidden])

  if (hidden) return null

  const submit = (): void => {
    const text = draft.trim()
    if (!text || busy) return
    setDraft('')
    onSend(team.id)
    void window.bax.send(team.id, text)
    input.current?.focus()
  }

  const color = `var(${team.colorVar})`
  const who = (m: ChatMessage): string => m.who ?? (m.role === 'user' ? 'Du' : m.role === 'error' ? 'Fehler' : `${team.name}-Team`)
  return (
    <>
      <PageHeader crumb={`Teams / ${team.name}`} title={team.name}>
        {busy && (
          <button className="btn" onClick={() => void window.bax.cancel(team.id)}>
            Abbrechen
          </button>
        )}
        {task && <IconButton icon={PanelRight} label={panel ? 'Ablauf ausblenden' : 'Ablauf einblenden'} aria-pressed={panel} onClick={() => setChoice(!panel)} />}
      </PageHeader>
      <div className="chat-layout">
        <section className="panel chat" aria-label={`Chat ${team.name}`}>
          <div className="thread" aria-live="polite">
            {!messages && (
              <p className="empty" role="status">
                Lädt
              </p>
            )}
            {messages?.length === 0 && !live && (
              <div className="empty">
                <p>Gib dem {team.name}-Team eine Aufgabe.</p>
                <p className="muted">Schwerpunkt: {team.focus}</p>
              </div>
            )}
            {messages?.map((m) =>
              m.role === 'note' ? (
                <div key={m.id} className="note-line">
                  <strong>{who(m)}</strong> {m.text}
                </div>
              ) : (
                <Message
                  key={m.id}
                  who={who(m)}
                  text={m.text}
                  rich={m.role === 'assistant'}
                  color={m.role === 'user' ? 'var(--text)' : m.who ? 'var(--role)' : color}
                  error={m.role === 'error'}
                  onKeep={m.role === 'assistant' && !m.who ? () => window.bax.addText(m.text.replace(/^#+\s*/, '').split('\n')[0].slice(0, 60), m.text, 'chat', team.id) : undefined}
                />
              )
            )}
            {live && <Message who={`${team.name}-Team`} text={live} color={color} rich />}
            {busy && !live && (
              <div className="note-line working" role="status">
                <span className="dot live" aria-hidden="true" />
                {task ? STATUS_LABEL[task.status] : 'arbeitet'}
              </div>
            )}
            <div ref={end} />
          </div>
          <form
            className="composer"
            onSubmit={(e) => {
              e.preventDefault()
              submit()
            }}
          >
            <AutoTextarea ref={input} aria-label={`Aufgabe an das ${team.name}-Team`} placeholder={busy ? 'Das Team arbeitet, du kannst schon weiterschreiben' : 'Aufgabe an das Team'} rows={1} value={draft} onChange={(e) => setDraft(e.target.value)} onEnter={submit} />
            <button className="btn primary" type="submit" disabled={busy || !draft.trim()} title="Enter sendet, Umschalt+Enter macht eine neue Zeile">
              Senden
            </button>
          </form>
        </section>
        {task && panel && <TaskPanel task={task} />}
      </div>
    </>
  )
}

function TaskPanel({ task }: { task: Task }): React.JSX.Element {
  const at = STEP_OF[task.status]
  const share = Math.min(100, Math.round((task.tokens / Math.max(1, task.budget)) * 100))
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
        <span className={`chip state-${task.status}`}>{STATUS_LABEL[task.status]}</span>
      </div>
      <p className="task-text" title={task.text}>
        {task.text}
      </p>
      <ol className="steps">
        {STEPS.map((s, i) => (
          <li key={s} className={i < at ? 'done' : i === at ? 'now' : ''} aria-current={i === at ? 'step' : undefined}>
            <span aria-hidden="true">{i + 1}</span>
            {s}
          </li>
        ))}
      </ol>
      {task.plan && !task.plan.rueckfrage && task.plan.kriterien.length > 0 && (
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
      <div className="task-meta">
        <div className="muted">
          {task.model ? `Modell ${task.model} · ` : ''}Versuch {Math.max(1, task.attempts)}
        </div>
        <div className="muted mono">
          {fmt.format(task.tokens)} von {fmt.format(task.budget)} Token
        </div>
        <div className="meter" role="img" aria-label={`${share} Prozent des Budgets verbraucht`}>
          <div style={{ width: `${share}%`, background: share >= 80 ? 'var(--warn)' : 'var(--text-muted)' }} />
        </div>
      </div>
      {task.status === 'freigegeben' && !task.workflowId && !task.plan?.rueckfrage && (
        <form
          className="save-flow"
          onSubmit={(e) => {
            e.preventDefault()
            void window.bax.saveWorkflow(task.team, flowName).then((w) => setSaved(w ? `Als Workflow „${w.name}“ gespeichert` : 'Speichern nicht möglich. Gib einen anderen Namen ein.'))
          }}
        >
          <input aria-label="Name des Workflows" placeholder="Name des Workflows" value={flowName} onChange={(e) => setFlowName(e.target.value)} />
          <button className="btn" type="submit" disabled={!flowName.trim() || saved.startsWith('Als')}>
            Als Workflow speichern
          </button>
          {saved && (
            <span className="muted" role="status">
              {saved}
            </span>
          )}
        </form>
      )}
    </aside>
  )
}

function Message({ who, text, color, error, rich, onKeep }: { who: string; text: string; color: string; error?: boolean; rich?: boolean; onKeep?: () => Promise<unknown> }): React.JSX.Element {
  const [kept, setKept] = useState<'' | 'ok' | 'fehler'>('')
  return (
    <div className={error ? 'msg error' : 'msg'} role={error ? 'alert' : undefined}>
      <span className="msg-who">
        <span className="dot" aria-hidden="true" style={{ background: error ? 'var(--error)' : color }} />
        {who}
      </span>
      {rich ? <Markdown text={text} /> : <div className="msg-text">{text}</div>}
      {onKeep && (
        <button
          className="keep"
          disabled={kept === 'ok'}
          onClick={() =>
            void onKeep().then(
              () => setKept('ok'),
              () => setKept('fehler')
            )
          }
        >
          {kept === 'ok' ? 'Im Board abgelegt' : kept === 'fehler' ? 'Ablegen fehlgeschlagen, noch einmal' : 'Zum Board'}
        </button>
      )}
    </div>
  )
}
