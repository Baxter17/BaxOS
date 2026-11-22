import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowUp, Check, ChevronDown, Sparkles, X } from 'lucide-react'
import { TEAMS, type AttentionItem, type Card, type ChatTarget, type Task, type TeamId, type UsageSummary } from '../../shared/types'
import type { CheckState } from '../../shared/uiTypes'
import { failedStep, isLoginError } from './labels'
import { AttentionCard, needsYou, useAttention } from './Master'
import { useMic } from './Mic'
import { dayLabel, useAgenda } from './Termine'
import { AutoTextarea, CARD_KIND, fmt, IconButton, InfoTip, Menu, PageHeader, plain, STATUS_LABEL, STEP_OF, STEPS, teamColor, teamName, Tip, useMedia } from './ui'
import { TodoWaiting } from './Handover'

interface Props {
  busy: Record<string, boolean>
  usage: UsageSummary | null
  onOpenTeam: (team: TeamId) => void
  /** Den neuen Chat aus dem Schnellfeld öffnen. */
  onOpenChat?: (chatId: string) => void
  onOpenCard: (id: string) => void
  onOpenMaster: () => void
  onOpenBoard: () => void
  onOpenTermine: () => void
  onOpenConnections: (focus?: string) => void
  onSent: (team: TeamId) => void
}

const day = new Intl.DateTimeFormat('de-DE', { weekday: 'long', day: 'numeric', month: 'long' })
const clock = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' })
const short = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit' })
const WAITING = new Set(['wartet', 'eskaliert'])

/** Startbildschirm: was dich braucht, was die Teams tun, was entstanden ist. */
export function Overview({ busy, usage, onOpenTeam, onOpenChat, onOpenCard, onOpenMaster, onOpenBoard, onOpenTermine, onOpenConnections, onSent }: Props): React.JSX.Element {
  const { items } = useAttention()
  const [tasks, setTasks] = useState<Partial<Record<TeamId, Task | null>>>({})
  const [recent, setRecent] = useState<Card[] | null>(null)

  const loadRecent = useCallback(() => void window.bax.cards('', '').then((c) => setRecent([...c].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 6))), [])

  useEffect(() => {
    for (const t of TEAMS) void window.bax.task(t.id).then((task) => setTasks((m) => ({ ...m, [t.id]: task })))
    loadRecent()
    const offAgent = window.bax.onAgentEvent((e) => {
      if (e.type === 'task') setTasks((m) => ({ ...m, [e.team]: e.task }))
    })
    const offBoard = window.bax.onBoardChanged(loadRecent)
    const offImages = window.bax.onImagesChanged(loadRecent)
    return () => {
      offAgent()
      offBoard()
      offImages()
    }
  }, [loadRecent])

  // Fehler zählen nicht zu „Braucht dich“. Eine fehlende Anmeldung zeigen wir trotzdem, sie blockiert alles.
  const open = items ? needsYou(items) : []
  const faults = items?.filter((i) => !i.resolved && (i.kind === 'fehler' || i.kind === 'neustart')) ?? []
  const login = faults.find(loginProblem)
  const otherFaults = faults.filter((i) => i !== login)
  const now = new Date()
  // In niedrigen Fenstern zeigt der Block weniger Punkte, damit die Teams im Blick bleiben.
  const max = useMedia('(max-height: 700px)') ? 2 : 3
  const quick = useRef<HTMLTextAreaElement>(null)
  const [start, setStart] = useState(false)

  return (
    <>
      <PageHeader crumb="Übersicht" title={day.format(now)} />
      <div className={start ? 'overview with-start' : 'overview'}>
        <StartList tasks={tasks} onOpenConnections={onOpenConnections} onFocusQuick={() => quick.current?.focus()} onShown={setStart} />
        <section className="panel ov-needs" aria-labelledby="ov-needs">
          <div className="ov-head">
            <h2 id="ov-needs" className="grow">
              Braucht dich
            </h2>
            {open.length > 0 && <span className="count">{open.length}</span>}
            <button className="btn ghost" onClick={onOpenMaster}>
              Zum Master
            </button>
          </div>
          {!items && (
            <p className="muted" role="status">
              Lädt
            </p>
          )}
          {items && open.length === 0 && !login && <p className="muted">Nichts offen.</p>}
          <div className="ov-attention">
            {login && <LoginAttention item={login} onOpenTeam={onOpenTeam} onOpenConnections={() => onOpenConnections('claude')} />}
            {open.slice(0, login ? max - 1 : max).map((i, k) => (
              // Die pinke Hauptaktion gehört der Startliste, solange sie da ist, sonst dem obersten Eintrag.
              <AttentionCard key={i.id} item={i} onOpenTeam={onOpenTeam} compact lead={!start && !login && k === 0} />
            ))}
          </div>
          {otherFaults.length > 0 && (
            <p className="ov-faults">
              <span className="dot" aria-hidden="true" style={{ background: 'var(--error)' }} />
              <span className="grow">
                {otherFaults.length === 1 ? 'Ein Fehler oder eine Unterbrechung' : `${otherFaults.length} Fehler oder Unterbrechungen`} im Master
              </span>
              <button className="keep" onClick={onOpenMaster}>
                Ansehen
              </button>
            </p>
          )}
          {open.length > (login ? max - 1 : max) && (
            <button className="keep" onClick={onOpenMaster}>
              {open.length - (login ? max - 1 : max)} weitere im Master
            </button>
          )}
        </section>

        <div className="ov-side">
          {onOpenChat && <TodoWaiting onOpenChat={onOpenChat} />}
          <QuickTask busy={busy} onSent={onSent} area={quick} onOpenChat={onOpenChat} onOpenConnections={() => onOpenConnections('diktat')} />
          <TodayEvents onOpen={onOpenTermine} onConnect={() => onOpenConnections('kalender')} />
          <section className="panel ov-usage" aria-labelledby="ov-usage">
            <h2 id="ov-usage" className="with-tip">
              Token heute
              {usage && <InfoTip label="Hinweis zu Token heute" text={`${fmt.format(usage.runs)} Modell-Läufe, ${fmt.format(usage.cacheReadTokens)} Token aus dem Cache.`} />}
            </h2>
            <div className="ov-number mono">{usage ? fmt.format(usage.inputTokens + usage.outputTokens) : '–'}</div>
            {usage && usage.runs > 0 && (
              <dl className="ov-byteam">
                {TEAMS.map((t) => (
                  <div key={t.id}>
                    <dt>
                      <span className="dot" aria-hidden="true" style={{ background: teamColor(t.id) }} />
                      {t.name}
                    </dt>
                    <dd className="mono">{fmt.format(usage.byTeam[t.id]?.tokens ?? 0)}</dd>
                  </div>
                ))}
              </dl>
            )}
          </section>
          <section className="panel ov-recent" aria-labelledby="ov-recent">
            <div className="ov-head">
              <h2 id="ov-recent" className="grow">
                Zuletzt entstanden
              </h2>
              <button className="btn ghost" onClick={onOpenBoard}>
                Zum Board
              </button>
            </div>
            {!recent && (
              <p className="muted" role="status">
                Lädt
              </p>
            )}
            {recent?.length === 0 && <p className="muted">Noch nichts im Board.</p>}
            {recent && recent.length > 0 && (
              <div className="ov-strip">
                {recent.map((c) => {
                  const at = new Date(c.createdAt)
                  return (
                    <button key={c.id} className="ov-item" onClick={() => onOpenCard(c.id)} title={c.title}>
                      {c.kind === 'image' ? <img src={`bax-asset://a/${c.asset}`} alt="" loading="lazy" /> : <span className="ov-item-kind">{c.kind === 'text' && c.text ? plain(c.text).slice(0, 140) : CARD_KIND[c.kind]}</span>}
                      <span className="ellipsis">{c.title}</span>
                      <span className="muted">
                        {CARD_KIND[c.kind]}
                        {c.team ? ` · ${teamName(c.team)}` : ''} · <span className="mono">{at.toDateString() === now.toDateString() ? clock.format(at) : short.format(at)}</span>
                      </span>
                    </button>
                  )
                })}
              </div>
            )}
          </section>
        </div>

        <section className="panel ov-teams" aria-labelledby="ov-teams">
          <h2 id="ov-teams">Teams</h2>
          <ul className="ov-team-list">
            {TEAMS.map((t) => {
              const task = tasks[t.id]
              const working = !!busy[t.id]
              const waiting = task && WAITING.has(task.status)
              const failed = task?.status === 'fehler'
              const broke = task ? failedStep(task) : null
              const step = task ? STEP_OF[task.status] : -1
              const state = task?.paused ? 'wartet auf dich' : task?.interrupted ? 'durch Neustart beendet' : working ? (task ? STATUS_LABEL[task.status] : 'arbeitet') : waiting ? 'wartet auf dich' : failed ? 'Fehler' : task?.status === 'freigegeben' && task.approval !== 'nutzer' ? 'Prüfung bestanden, Freigabe offen' : 'frei'
              const lamp = task?.paused || waiting ? 'var(--warn)' : working ? 'var(--accent)' : failed || task?.interrupted ? 'var(--error)' : 'var(--text-muted)'
              const where = task?.paused ? task.paused.reason : broke !== null ? `gescheitert bei ${STEPS[broke]}` : task && step >= 0 && step < STEPS.length ? `Schritt ${step + 1} von ${STEPS.length}, ${STEPS[step]}` : task?.status === 'freigegeben' && task.approval === 'nutzer' ? 'abgeschlossen' : ''
              return (
                <li key={t.id}>
                  <button className="ov-team" onClick={() => onOpenTeam(t.id)} aria-label={`${t.name}: ${state}${task ? `, ${task.text}` : ''}`}>
                    <span className="ov-team-name">
                      <span className="dot" aria-hidden="true" style={{ background: teamColor(t.id) }} />
                      {t.name}
                    </span>
                    {task && (
                      <span className="ov-team-task ellipsis" title={task.text}>
                        {task.text}
                      </span>
                    )}
                    <span className="ov-team-state">
                      <span className="dot" aria-hidden="true" style={{ background: lamp }} />
                      {state}
                      {where && <span className="muted">· {where}</span>}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        </section>

      </div>
    </>
  )
}

function QuickTask({ busy, onSent, area, onOpenChat, onOpenConnections }: { busy: Record<string, boolean>; onSent: (team: TeamId) => void; area: React.RefObject<HTMLTextAreaElement | null>; onOpenChat?: (chatId: string) => void; onOpenConnections: () => void }): React.JSX.Element {
  // Wie „Neuer Chat“: der Master wählt das Team (vorgewählt) oder du wählst es selbst. Jede Aufgabe bekommt einen neuen Chat.
  const [team, setTeam] = useState<ChatTarget>('master')
  const [text, setText] = useState('')
  const [sent, setSent] = useState<{ text: string; chatId?: string; error?: boolean }>({ text: '' })
  const [pick, setPick] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const mic = useMic({ target: area, value: text, setValue: (v) => (setText(v), setSent({ text: '' })), onOpenConnections })
  const label = team === 'master' ? 'Master entscheidet' : teamName(team)
  const submit = (): void => {
    const t = text.trim()
    if (!t) return
    if (team !== 'master') onSent(team)
    const queued = team !== 'master' && busy[team]
    void window.bax.newChat(t, team).then((r) => {
      if (r.error || !r.chatId) return setSent({ text: r.error || 'Der Chat ließ sich nicht anlegen.', error: true })
      if (r.team) onSent(r.team)
      setSent({ text: r.routing ? 'Neuer Chat, der Master wählt das Team' : `Neuer Chat bei ${teamName(r.team)}${queued || (r.team && busy[r.team]) ? ', eingereiht' : ''}`, chatId: r.chatId })
    })
    setText('')
    area.current?.focus()
  }
  return (
    <form
      className="composer ov-quick"
      aria-label="Aufgabe an Team"
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
    >
      <AutoTextarea
        ref={area}
        className="composer-plain"
        aria-label={team === 'master' ? 'Aufgabe an den Master' : `Aufgabe an das ${teamName(team)}-Team`}
        placeholder={team === 'master' ? 'Was soll passieren' : `Was soll ${teamName(team)} tun`}
        rows={2}
        value={text}
        onChange={(e) => {
          setText(e.target.value)
          setSent({ text: '' })
        }}
        onEnter={submit}
      />
      {mic.status}
      <div className="composer-bar">
        <div className="chip-wrap">
          <button ref={trigger} type="button" className="chip-btn" aria-haspopup="menu" aria-expanded={pick} aria-label={`${team === 'master' ? 'Master entscheidet' : `Team ${label}`}, ändern`} onClick={() => setPick((x) => !x)}>
            {team === 'master' ? <Sparkles size={16} strokeWidth={1.5} aria-hidden="true" /> : <span className="dot" aria-hidden="true" style={{ background: teamColor(team) }} />}
            {label}
            <ChevronDown size={16} strokeWidth={1.5} aria-hidden="true" />
          </button>
          {pick && (
            <Menu
              label="Team"
              className="up"
              items={[
                { id: 'master', label: 'Master entscheidet', checked: team === 'master', lead: <Sparkles size={16} strokeWidth={1.5} aria-hidden="true" /> },
                ...TEAMS.map((t) => ({ id: t.id, label: t.name, checked: t.id === team, hint: busy[t.id] ? 'arbeitet' : undefined, lead: <span className="dot" aria-hidden="true" style={{ background: teamColor(t.id) }} /> }))
              ]}
              onClose={(restore) => {
                setPick(false)
                if (restore) trigger.current?.focus()
              }}
              onSelect={(id) => {
                setTeam(id as ChatTarget)
                setPick(false)
                area.current?.focus()
              }}
            />
          )}
        </div>
        <span className={sent.error ? 'error-text grow ov-quick-hint' : 'muted grow ov-quick-hint'} role="status">
          {sent.text || (team !== 'master' && busy[team] ? `${teamName(team)} arbeitet, wird eingereiht` : '')}
        </span>
        {sent.chatId && onOpenChat && (
          <button type="button" className="keep" onClick={() => onOpenChat(sent.chatId!)}>
            Öffnen
          </button>
        )}
        {mic.button}
        <Tip text={team !== 'master' && busy[team] ? 'Neuer Chat, eingereiht (Enter)' : 'Neuer Chat (Enter)'}>
          <button className="send" type="submit" aria-label={team !== 'master' && busy[team] ? 'Einreihen' : 'Senden'} disabled={!text.trim() || mic.recording}>
            <ArrowUp size={16} strokeWidth={2} aria-hidden="true" />
          </button>
        </Tip>
      </div>
    </form>
  )
}

/** Termine von heute und morgen. Ohne Kalender ein Satz, wie man ihn verbindet. */
function TodayEvents({ onOpen, onConnect }: { onOpen: () => void; onConnect: () => void }): React.JSX.Element {
  const { view, days, today } = useAgenda(2)
  return (
    <section className="panel ov-events" aria-labelledby="ov-events">
      <div className="ov-head">
        <h2 id="ov-events" className="grow">
          Termine
        </h2>
        <button className="btn ghost" onClick={onOpen}>
          Zu den Terminen
        </button>
      </div>
      {!view && (
        <p className="muted" role="status">
          Lädt
        </p>
      )}
      {view?.source === 'none' && (
        <p className="muted ov-empty">
          <span className="grow">Noch kein Kalender verbunden.</span>
          <button className="keep" onClick={onConnect}>
            Verbinden
          </button>
        </p>
      )}
      {view?.error && <p className="error-text">{view.error}</p>}
      {view &&
        view.source !== 'none' &&
        days.map((d) => (
          <div key={d.date} className="ov-day">
            <h3 className="ov-day-head">
              {d.date === today && <span className="dot" aria-hidden="true" style={{ background: 'var(--accent)' }} />}
              {dayLabel(d.date, today).split(' · ')[0]}
            </h3>
            {d.items.length === 0 ? (
              <p className="muted">Keine Termine</p>
            ) : (
              <ul className="ov-event-list">
                {d.items.slice(0, 4).map((it) => (
                  <li key={`${it.event.id}-${it.time}`}>
                    <span className="mono muted">{it.time}</span>
                    <span className="ellipsis" title={it.event.title}>
                      {it.event.title}
                    </span>
                  </li>
                ))}
                {d.items.length > 4 && <li className="muted">{d.items.length - 4} weitere</li>}
              </ul>
            )}
          </div>
        ))}
    </section>
  )
}

/** Anmeldefehler aus dem Master: ohne Abschneiden, mit Sprung zur Anleitung. */
const loginProblem = (i: AttentionItem): boolean => i.kind === 'fehler' && isLoginError(i.detail.split('\n').slice(1).join('\n'))

function LoginAttention({ item, onOpenTeam, onOpenConnections }: { item: AttentionItem; onOpenTeam: (team: TeamId) => void; onOpenConnections: () => void }): React.JSX.Element {
  const task = /^„(.*)“$/m.exec(item.detail)?.[1]
  return (
    <article className="attention compact" aria-label="Fehler: Claude ist nicht angemeldet">
      <div className="card-head">
        <span className="dot" aria-hidden="true" style={{ background: 'var(--error)' }} />
        <h2 className="grow">Claude ist nicht angemeldet</h2>
        <span className="chip state-fehler">Fehler</span>
      </div>
      <p className="card-text">
        {task ? `„${task}“ ist nicht gestartet.` : 'Eine Aufgabe ist nicht gestartet.'} Melde dich unter Verbindungen an und versuch es dann im Chat noch einmal.
      </p>
      <div className="card-actions">
        <button className="btn" onClick={onOpenConnections}>
          Zu Verbindungen
        </button>
        <button className="btn ghost" onClick={() => onOpenTeam(item.team)}>
          <span className="dot" aria-hidden="true" style={{ background: teamColor(item.team) }} />
          Zum {teamName(item.team)}-Chat
        </button>
        <button className="btn ghost" onClick={() => void window.bax.resolveAttention(item.id, 'ok')}>
          Gelesen
        </button>
      </div>
    </article>
  )
}

const START_KEY = 'bax.startliste.v1'

/** Startliste für den ersten Abend: Claude anmelden, Projekt verbinden, erste Aufgabe. Verschwindet, wenn alles erledigt ist. */
function StartList({ tasks, onOpenConnections, onFocusQuick, onShown }: { tasks: Partial<Record<TeamId, Task | null>>; onOpenConnections: (focus?: string) => void; onFocusQuick: () => void; onShown: (shown: boolean) => void }): React.JSX.Element | null {
  const [dismissed, setDismissed] = useState(() => localStorage.getItem(START_KEY) === 'weg')
  const [claude, setClaude] = useState<CheckState | null>(null)
  const [project, setProject] = useState<boolean | null>(null)
  const [asked, setAsked] = useState<boolean | null>(null)
  useEffect(() => {
    if (dismissed) return
    void window.bax.health().then((h) => setClaude(h.items.find((i) => i.id === 'claude')?.state ?? 'unbekannt'), () => setClaude('unbekannt'))
    void window.bax.projects().then((p) => setProject(p.length > 0))
    void Promise.all(TEAMS.map((t) => window.bax.history(t.id))).then((all) => setAsked(all.some((m) => m.some((x) => x.role === 'user'))))
  }, [dismissed])
  const anyTask = Object.values(tasks).some(Boolean)
  const steps = [
    {
      id: 'claude',
      title: 'Claude anmelden',
      done: claude === 'ok',
      text: claude === 'ok' ? '' : claude === 'fehlt' ? 'Ohne Anmeldung arbeitet kein Team.' : claude === 'unbekannt' ? 'Wird beim ersten Auftrag geprüft.' : 'Wird geprüft',
      action: 'Anleitung öffnen',
      run: () => onOpenConnections('claude')
    },
    { id: 'project', title: 'Projekt verbinden', done: project === true, text: project ? '' : 'Ein Repo oder Ordner, in dem Coding arbeitet.', action: 'Projekt verbinden', run: () => onOpenConnections('github') },
    { id: 'task', title: 'Erste Aufgabe geben', done: asked === true || anyTask, text: asked || anyTask ? '' : 'Im Schnellfeld rechts.', action: 'Aufgabe schreiben', run: onFocusQuick }
  ]
  const loaded = claude !== null && project !== null && asked !== null
  const all = loaded && steps.every((x) => x.done)
  const shown = !dismissed && loaded && !all
  useEffect(() => onShown(shown), [shown, onShown])
  if (!shown) return null
  const current = steps.findIndex((x) => !x.done)
  const done = steps.filter((x) => x.done).length
  return (
    <section className="panel ov-start" aria-labelledby="ov-start">
      <div className="ov-head">
        <h2 id="ov-start" className="grow">
          Erste Schritte
        </h2>
        <span className="muted">
          <span className="mono">{done}</span> von <span className="mono">3</span> erledigt
        </span>
        <IconButton
          icon={X}
          label="Erste Schritte ausblenden"
          onClick={() => {
            localStorage.setItem(START_KEY, 'weg')
            setDismissed(true)
          }}
        />
      </div>
      <ol className="start-steps">
        {steps.map((x, i) => (
          <li key={x.id} className={x.done ? 'done' : i === current ? 'now' : ''} aria-current={i === current ? 'step' : undefined}>
            <span className="start-num" aria-hidden="true">
              {x.done ? <Check size={14} strokeWidth={2} /> : <span className="mono">{i + 1}</span>}
            </span>
            <span className="grow start-body">
              <span className="start-title">
                {x.title}
                <span className="sr-only">{x.done ? ', erledigt' : ', offen'}</span>
              </span>
              {x.text && <span className="muted">{x.text}</span>}
            </span>
            {!x.done && (
              <button className={i === current ? 'btn primary' : 'btn'} onClick={x.run}>
                {x.action}
              </button>
            )}
            {x.done && <span className="chip ok">erledigt</span>}
          </li>
        ))}
      </ol>
    </section>
  )
}
