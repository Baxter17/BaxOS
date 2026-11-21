import { useEffect, useRef, useState } from 'react'
import { Bug, PanelRight, X } from 'lucide-react'
import type { ChatMessage, Task, TaskChanges, TeamDef, TeamId } from '../../shared/types'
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
  const [project, setProject] = useState<{ name: string; mode: string } | null>(null)
  const [debug, setDebug] = useState(false)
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

  // Ob das Team ein Projekt hat, entscheidet über „Fehler untersuchen“.
  useEffect(() => {
    if (!hidden) void window.bax.teamProject(team.id).then(setProject)
  }, [hidden, team.id])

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
            {project && (
              <button className="btn with-icon" type="button" disabled={busy} onClick={() => setDebug(true)} title={`Fehler in ${project.name} untersuchen lassen`}>
                <Bug size={16} strokeWidth={1.5} aria-hidden="true" />
                Fehler untersuchen
              </button>
            )}
            <button className="btn primary" type="submit" disabled={busy || !draft.trim()} title="Enter sendet, Umschalt+Enter macht eine neue Zeile">
              Senden
            </button>
          </form>
        </section>
        {task && panel && <TaskPanel task={task} />}
      </div>
      {debug && project && (
        <DebugForm
          project={project.name}
          onClose={() => setDebug(false)}
          onSubmit={async (r) => {
            const err = await window.bax.startDebug(team.id, r)
            if (!err) {
              onSend(team.id)
              setDebug(false)
            }
            return err
          }}
        />
      )}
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
      {task.workspace && <Changes task={task} />}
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

/** Was die Aufgabe im Projekt geändert hat. Push und Pull Request löst nur Thomas aus. */
const RUNNING = new Set(['planung', 'ausfuehrung', 'pruefung', 'nachbessern'])

function Changes({ task }: { task: Task }): React.JSX.Element {
  const [c, setC] = useState<TaskChanges | null>(null)
  const [editor, setEditor] = useState(false)
  const [removing, setRemoving] = useState(false)
  useEffect(() => void window.bax.editorStatus().then((s) => setEditor(s.found)), [])
  const [open, setOpen] = useState(false)
  const [working, setWorking] = useState('')
  const [error, setError] = useState('')
  const load = (): void => void window.bax.taskChanges(task.team).then(setC)
  // Neu laden, wenn sich Status oder Versuch der Aufgabe ändern (nach jeder Ausführung).
  useEffect(load, [task.id, task.status, task.attempts, task.team])
  const act = (label: string, job: () => Promise<string>): void => {
    setWorking(label)
    setError('')
    void job()
      .then(setError, () => setError('Das hat nicht geklappt. Versuch es noch einmal.'))
      .finally(() => {
        setWorking('')
        load()
      })
  }
  if (!c) return <div className="changes muted">Änderungen werden gelesen</div>
  const plus = c.files.reduce((n, f) => n + f.added, 0)
  const minus = c.files.reduce((n, f) => n + f.removed, 0)
  return (
    <section className="changes" aria-label="Änderungen im Projekt">
      <h3>Änderungen</h3>
      <div className="path">
        {c.project} · {c.branch}
      </div>
      {c.note && <p className="muted">{c.note}</p>}
      {c.error && (
        <p className="error-text" role="alert">
          {c.error}
        </p>
      )}
      {!c.error && c.files.length === 0 && <p className="muted">Noch keine Änderungen gegenüber {c.base}.</p>}
      {c.files.length > 0 && (
        <>
          <div className="muted mono">
            {c.files.length} {c.files.length === 1 ? 'Datei' : 'Dateien'} · <span className="plus-text">+{plus}</span> <span className="minus-text">−{minus}</span>
          </div>
          <ul className="files">
            {c.files.map((f) => (
              <li key={f.path} title={f.path}>
                <span className="fname">{f.path}</span>
                {f.sensitive ? <span className="minus">geschützt</span> : f.untracked ? <span className="muted">neu</span> : f.binary ? <span className="muted">binär</span> : <><span className="plus">+{f.added}</span><span className="minus">−{f.removed}</span></>}
              </li>
            ))}
          </ul>
        </>
      )}
      {c.files.some((f) => f.sensitive) && (
        <p className="error-text" role="alert">
          Der Branch enthält eine geschützte Datei wie .env. BaxOS pusht ihn so nicht.
        </p>
      )}
      {c.uncommitted > 0 && <p className="muted">{c.uncommitted} {c.uncommitted === 1 ? 'Änderung ist' : 'Änderungen sind'} nicht committet und gehen beim Push nicht mit.</p>}
      {c.worktree && !c.removed && c.path && <p className="muted">Eigene Arbeitskopie, dein Projektordner bleibt unberührt.</p>}
      {c.removed && <p className="muted">Arbeitskopie entfernt. Der Branch {c.branch} bleibt im Repo.</p>}
      <div className="change-actions">
        {c.diff && (
          <button className="btn" onClick={() => setOpen(true)}>
            Diff ansehen
          </button>
        )}
        {editor && c.path && !c.removed && (
          <button className="btn" onClick={() => act('VS Code wird geöffnet', () => window.bax.openTaskInEditor(task.team))}>
            {c.worktree ? 'Arbeitskopie in VS Code öffnen' : 'In VS Code öffnen'}
          </button>
        )}
        {c.approved && !c.pushed && c.files.length > 0 && (
          <button className="btn primary" disabled={!!working} onClick={() => act('Wird gepusht', () => window.bax.pushTask(task.team))}>
            Zu GitHub pushen
          </button>
        )}
        {c.pushed && (
          <button className={c.prUrl ? 'btn' : 'btn primary'} disabled={!!working || !c.repo || (!c.tokenSet && !c.prUrl)} onClick={() => act('Pull Request wird erstellt', () => window.bax.pullRequest(task.team))}>
            {c.prUrl ? 'Pull Request öffnen' : 'Pull Request erstellen'}
          </button>
        )}
      </div>
      {!c.approved && c.files.length > 0 && <p className="muted">Pushen kannst du nach der Freigabe.</p>}
      {c.worktree && !c.removed && c.path && !RUNNING.has(task.status) && (c.pushed || task.status !== 'freigegeben' || c.files.length === 0) && !removing && (
        <button className="btn ghost self-start" onClick={() => setRemoving(true)}>
          Arbeitskopie entfernen
        </button>
      )}
      {removing && (
        <div className="confirm" role="group" aria-label="Arbeitskopie entfernen">
          <p className={(c.unpushed ?? 0) > 0 || c.uncommitted > 0 ? 'error-text' : 'muted'}>
            {(c.unpushed ?? 0) > 0 || c.uncommitted > 0
              ? `In der Arbeitskopie ${[(c.unpushed ?? 0) > 0 ? `liegen ${c.unpushed} nicht gepushte Commits` : '', c.uncommitted > 0 ? `gibt es ${c.uncommitted} nicht committete Änderungen` : ''].filter(Boolean).join(' und ')}. Die Commits bleiben im Branch, offene Änderungen gehen verloren.`
              : 'Die Arbeitskopie wird gelöscht, der Branch bleibt im Repo.'}
          </p>
          <div className="change-actions">
            <button
              className="btn danger"
              onClick={() => {
                setRemoving(false)
                act('Arbeitskopie wird entfernt', () => window.bax.removeWorktree(task.team, (c.unpushed ?? 0) > 0 || c.uncommitted > 0))
              }}
            >
              {(c.unpushed ?? 0) > 0 || c.uncommitted > 0 ? 'Trotzdem entfernen' : 'Entfernen'}
            </button>
            <button className="btn ghost" onClick={() => setRemoving(false)}>
              Abbrechen
            </button>
          </div>
        </div>
      )}
      {c.pushed && !c.prUrl && <p className="muted">Branch {c.branch} ist auf GitHub.</p>}
      {c.pushed && !c.repo && <p className="muted">Das Projekt liegt nicht auf GitHub, einen Pull Request gibt es deshalb nicht.</p>}
      {c.pushed && c.repo && !c.tokenSet && !c.prUrl && <p className="muted">Für den Pull Request fehlt das GitHub-Token unter Verbindungen.</p>}
      {working && (
        <p className="muted notice" role="status">
          <span className="dot live" aria-hidden="true" />
          {working}
        </p>
      )}
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      {open && <DiffView title={`${c.project} · ${c.branch}`} diff={c.diff} truncated={c.truncated} onClose={() => setOpen(false)} onOpenFile={editor && c.path && !c.removed ? (file, line) => void window.bax.openTaskInEditor(task.team, file, line).then((err) => err && setError(err)) : undefined} />}
    </section>
  )
}

/** Diff in Mono, Zeilen mit + und − nur über die Textfarbe gekennzeichnet, dazu das Zeichen selbst. */
function DiffView({ title, diff, truncated, onClose, onOpenFile }: { title: string; diff: string; truncated: boolean; onClose: () => void; onOpenFile?: (file: string, line: number) => void }): React.JSX.Element {
  const close = useRef<HTMLButtonElement>(null)
  useEffect(() => close.current?.focus(), [])
  const lines = diff.split('\n')
  const cls = (l: string): string => (l.startsWith('diff --git') ? 'file' : l.startsWith('+++') || l.startsWith('---') || l.startsWith('index ') ? 'hunk' : l.startsWith('@@') ? 'hunk' : l.startsWith('+') ? 'add' : l.startsWith('-') ? 'del' : '')
  return (
    <div className="diff-backdrop" onClick={onClose}>
      <div className="diff-dialog panel" role="dialog" aria-modal="true" aria-label={`Diff ${title}`} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
        <div className="diff-head">
          <h2>{title}</h2>
          {truncated && <span className="chip state-wartet">gekürzt</span>}
          <button ref={close} type="button" className="icon-btn" aria-label="Diff schließen" title="Schließen (Esc)" onClick={onClose}>
            <X size={16} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </div>
        <div className="diff" tabIndex={0} role="document">
          {lines.map((l, i) => {
            // Dateikopf und Abschnittskopf öffnen die Datei in VS Code, an der Zeile des Abschnitts.
            const file = /^diff --git a\/(.+) b\/(.+)$/.exec(l)?.[2]
            const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(l)
            const current = hunk ? [...lines.slice(0, i)].reverse().map((x) => /^diff --git a\/(.+) b\/(.+)$/.exec(x)?.[2]).find(Boolean) : undefined
            if (onOpenFile && (file || (hunk && current)))
              return (
                <div key={i} className={cls(l)}>
                  <button type="button" className="diff-link" onClick={() => onOpenFile(file ?? current!, hunk ? Number(hunk[1]) : 1)} title="In VS Code öffnen">
                    {l}
                  </button>
                </div>
              )
            return (
              <div key={i} className={cls(l)}>
                {l}
              </div>
            )
          })}
        </div>
      </div>
    </div>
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

/** Formular „Fehler untersuchen“: daraus wird eine Aufgabe mit festem Plan. */
function DebugForm({ project, onClose, onSubmit }: { project: string; onClose: () => void; onSubmit: (r: { fehler: string; schritte: string; erwartet: string }) => Promise<string> }): React.JSX.Element {
  const [fehler, setFehler] = useState('')
  const [schritte, setSchritte] = useState('')
  const [erwartet, setErwartet] = useState('')
  const [error, setError] = useState('')
  const [sending, setSending] = useState(false)
  return (
    <div className="diff-backdrop" onClick={onClose}>
      <form
        className="panel debug-form"
        role="dialog"
        aria-modal="true"
        aria-labelledby="debug-title"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === 'Escape' && onClose()}
        onSubmit={(e) => {
          e.preventDefault()
          if (!fehler.trim() || sending) return
          setSending(true)
          void onSubmit({ fehler, schritte, erwartet })
            .then(setError, () => setError('Die Aufgabe ließ sich nicht starten.'))
            .finally(() => setSending(false))
        }}
      >
        <div className="diff-head flush">
          <h2 id="debug-title">Fehler untersuchen in {project}</h2>
          <button type="button" className="icon-btn" aria-label="Schließen" title="Schließen (Esc)" onClick={onClose}>
            <X size={16} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </div>
        <p className="muted">Das Coding-Team sucht die Ursache, schreibt einen Test, der den Fehler nachstellt, behebt ihn und lässt Tests und Analyse laufen. Es arbeitet in einer eigenen Arbeitskopie, du kannst parallel debuggen.</p>
        <label>
          Fehlermeldung oder Stacktrace
          <textarea className="mono" autoFocus value={fehler} onChange={(e) => setFehler(e.target.value)} placeholder="Einfügen, was die Konsole oder VS Code zeigt" />
        </label>
        <label>
          Schritte zum Nachstellen
          <textarea value={schritte} onChange={(e) => setSchritte(e.target.value)} placeholder="Zum Beispiel: Login öffnen, leeres Passwort, Absenden" />
        </label>
        <label>
          Erwartetes Verhalten
          <textarea value={erwartet} onChange={(e) => setErwartet(e.target.value)} placeholder="Was stattdessen passieren soll" />
        </label>
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
        <div className="change-actions">
          <button className="btn primary" type="submit" disabled={!fehler.trim() || sending}>
            Untersuchung starten
          </button>
          <button className="btn ghost" type="button" onClick={onClose}>
            Abbrechen
          </button>
        </div>
      </form>
    </div>
  )
}
