import { useEffect, useRef, useState } from 'react'
import { Activity, ArrowRight, ArrowUp, CalendarDays, Check, ChevronDown, ChevronRight, CircleDollarSign, Inbox, LayoutGrid, MessagesSquare, Plus, Sparkles, TriangleAlert, X, type LucideIcon } from 'lucide-react'
import { TEAMS, type AttentionItem, type ChatTarget, type ChatView, type Task, type TeamDef, type TeamId, type UsageSummary } from '../../shared/types'
import type { CheckState } from '../../shared/uiTypes'
import { isLoginError } from './labels'
import { KIND, needsYou, useAttention } from './Master'
import { kindTone } from './accent'
import { greeting, standSentence } from './greeting'
import { useMic } from './Mic'
import { AutoTextarea, IconButton, Menu, STATUS_LABEL, STEP_OF, STEPS, StatePill, TeamTile, teamName, Tip, useUserName, type PillTone } from './ui'
import { TodoWaiting } from './Handover'

interface Props {
  busy: Record<string, boolean>
  /** Alle Chats (aus App), für den Satz unter der Begrüßung. */
  chats: ChatView[] | null
  onOpenTeam: (team: TeamId) => void
  /** Den neuen Chat aus dem Schnellfeld öffnen. */
  onOpenChat?: (chatId: string) => void
  onOpenCard: (id: string) => void
  onOpenMaster: () => void
  onOpenBoard: () => void
  onOpenTermine: () => void
  onOpenConnections: (focus?: string) => void
  onSent: (team: TeamId) => void
  /** „Neuer Chat“ an der Kopfleiste öffnen. */
  onNewChat: () => void
}

const day = new Intl.DateTimeFormat('de-DE', { weekday: 'long', day: 'numeric', month: 'long' })

/** Wo eine laufende Aufgabe steht, in Worten. */
function whereNow(task: Task | null | undefined): string {
  if (!task) return 'arbeitet'
  if (task.paused) return `wartet: ${task.paused.reason}`
  const step = STEP_OF[task.status]
  return step >= 0 && step < STEPS.length ? `Schritt ${step + 1} von ${STEPS.length}, ${STEPS[step]}` : STATUS_LABEL[task.status]
}

/**
 * Startbildschirm (0.30), bewusst schlank: Begrüßung und Tag, ein Feld für die nächste Aufgabe, was gerade läuft,
 * was auf dich wartet (mit Verweis auf den Master) und Schnellzugriffe. Keine Ereignisliste, kein Verbrauch.
 */
export function Overview({ busy, chats, onOpenTeam, onOpenChat, onOpenMaster, onOpenBoard, onOpenTermine, onOpenConnections, onSent, onNewChat }: Props): React.JSX.Element {
  const { items } = useAttention()
  const name = useUserName()
  const [tasks, setTasks] = useState<Partial<Record<TeamId, Task | null>>>({})
  const [usage, setUsage] = useState<UsageSummary | null>(null)
  useEffect(() => {
    // PRO: Verbrauch heute für die Kennzahlen; nach jedem Ende einer Aufgabe neu.
    const loadUsage = (): void => void window.bax.usageToday().then(setUsage, () => setUsage(null))
    loadUsage()
    const offIdle = window.bax.onAgentEvent((e) => e.type === 'idle' && loadUsage())
    for (const t of TEAMS) void window.bax.task(t.id).then((task) => setTasks((m) => ({ ...m, [t.id]: task })))
    const offTask = window.bax.onAgentEvent((e) => {
      if (e.type === 'task') setTasks((m) => ({ ...m, [e.team]: e.task }))
    })
    return () => {
      offIdle()
      offTask()
    }
  }, [])

  const now = new Date()
  const isToday = (iso: string): boolean => new Date(iso).toDateString() === now.toDateString()
  // Fehler zählen nicht zu „Wartet auf dich“. Eine fehlende Anmeldung zeigen wir trotzdem, sie blockiert alles.
  const open = items ? needsYou(items) : []
  const faults = items?.filter((i) => !i.resolved && (i.kind === 'fehler' || i.kind === 'neustart')) ?? []
  const login = faults.find(loginProblem)
  const otherFaults = faults.filter((i) => i !== login)
  const quick = useRef<HTMLTextAreaElement>(null)
  const running = TEAMS.filter((t) => busy[t.id])
  const doneToday = Object.values(tasks).filter((t) => t?.status === 'freigegeben' && isToday(t.createdAt)).length
  const fresh = !!chats && chats.length === 0 && !!items && items.length === 0
  const kinds = Object.entries(open.reduce<Record<string, number>>((m, i) => ({ ...m, [i.kind]: (m[i.kind] ?? 0) + 1 }), {}))
    .map(([k, n]) => `${n} ${KIND[k as AttentionItem['kind']]}`)
    .join(', ')

  return (
    <>
      <header className="header ov-hero">
        <div className="grow">
          <div className="crumb">{day.format(now)}</div>
          <h1 className="title ov-greet">
            {greeting(now)}
            {name && (
              <>
                , <span className="ov-name">{name}</span>
              </>
            )}
          </h1>
          <p className="ov-stand" role="status">
            {items && chats ? standSentence({ running: running.length, waiting: open.length, done: doneToday, fresh, teams: TEAMS.length }) : ' '}
          </p>
        </div>
      </header>
      <div className="overview ov2">
        <QuickTask busy={busy} onSent={onSent} area={quick} onOpenChat={onOpenChat} onOpenConnections={() => onOpenConnections('diktat')} />
        <nav className="ov2-quick" aria-label="Schnellzugriffe">
          <button type="button" className="btn ghost" onClick={onNewChat}>
            <Plus size={16} strokeWidth={1.5} aria-hidden="true" />
            Neuer Chat
          </button>
          <button type="button" className="btn ghost" onClick={onOpenBoard}>
            <LayoutGrid size={16} strokeWidth={1.5} aria-hidden="true" />
            Referenz-Board
          </button>
          <button type="button" className="btn ghost" onClick={onOpenTermine}>
            <CalendarDays size={16} strokeWidth={1.5} aria-hidden="true" />
            Termine
          </button>
        </nav>

        {login && <LoginAttention item={login} onOpenTeam={onOpenTeam} onOpenConnections={() => onOpenConnections('claude')} />}
        <StartList tasks={tasks} onOpenConnections={onOpenConnections} onFocusQuick={() => quick.current?.focus()} />

        <Kpis running={running.length} open={open.length} kinds={kinds} chats={chats} usage={usage} />

        <div className="ov2-grid pro-grid">
          <section className="pro-teams" aria-labelledby="ov2-teams">
            <div className="pro-sec-head">
              <h2 id="ov2-teams" className="ov2-h">
                Agent-Teams
                <span className="count quiet">{TEAMS.length}</span>
              </h2>
              <span className="pro-sec-meta">
                <span className="num">{running.length}</span> aktiv · <span className="num">{TEAMS.length - running.length}</span> bereit
              </span>
            </div>
            <ul className="pro-team-grid">
              {TEAMS.map((t) => (
                <li key={t.id}>
                  <TeamCard team={t} task={tasks[t.id]} busy={!!busy[t.id]} waiting={open.find((i) => i.team === t.id)?.title} chats={(chats ?? []).filter((c) => c.team === t.id && !c.archived).length} onOpen={() => onOpenTeam(t.id)} />
                </li>
              ))}
            </ul>
          </section>

          <section className={open.length ? 'panel ov2-card lit' : 'panel ov2-card'} aria-labelledby="ov2-wait">
            <h2 id="ov2-wait" className="ov2-h">
              Wartet auf dich
              {open.length > 0 && <span className="count">{open.length}</span>}
            </h2>
            {!items ? (
              <p className="ov2-empty" role="status">
                Lädt
              </p>
            ) : open.length === 0 ? (
              <p className="ov2-empty">Nichts offen. Der Master meldet sich, wenn er dich braucht.</p>
            ) : (
              <>
                <p className="ov2-sum">{kinds}</p>
                <ul className="ov2-list">
                  {open.slice(0, 3).map((i) => {
                    const tone = kindTone(i.kind)
                    const pill: PillTone = tone === 'warn' ? 'wait' : tone
                    const unassigned = i.actions.some((a) => a.id.startsWith('team:'))
                    return (
                      <li key={i.id}>
                        <button type="button" className="ov2-row" onClick={onOpenMaster}>
                          <TeamTile team={unassigned ? 'master' : i.team} size="s" />
                          <span className="ov2-row-body">
                            <span className="ellipsis ov2-row-title" title={i.title}>
                              {i.title}
                            </span>
                            <span className="ellipsis ov2-row-meta">{unassigned ? 'Master' : teamName(i.team)}</span>
                          </span>
                          <StatePill tone={pill} small>
                            {KIND[i.kind]}
                          </StatePill>
                        </button>
                      </li>
                    )
                  })}
                </ul>
              </>
            )}
            {otherFaults.length > 0 && (
              <p className="ov2-faults">
                <TriangleAlert size={16} strokeWidth={1.75} aria-hidden="true" />
                {otherFaults.length === 1 ? 'Ein Fehler oder eine Unterbrechung' : `${otherFaults.length} Fehler oder Unterbrechungen`}
              </p>
            )}
            <button type="button" className="btn ov2-more" onClick={onOpenMaster}>
              Zum Master
              <ArrowRight size={16} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </section>
        </div>
        {onOpenChat && <TodoWaiting onOpenChat={onOpenChat} />}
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
    void window.bax.newChat(t, team).then((r) => {
      if (r.error || !r.chatId) return setSent({ text: r.error || 'Der Chat ließ sich nicht anlegen.', error: true })
      if (r.team) onSent(r.team)
      setSent({ text: r.routing ? 'Neuer Chat, der Master wählt das Team' : `Neuer Chat bei ${teamName(r.team)}`, chatId: r.chatId })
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
            {team === 'master' ? <Sparkles size={16} strokeWidth={1.5} aria-hidden="true" /> : <TeamTile team={team} size="s" />}
            {label}
            <ChevronDown size={16} strokeWidth={1.5} aria-hidden="true" />
          </button>
          {pick && (
            <Menu
              label="Team"
              className="up"
              items={[
                { id: 'master', label: 'Master entscheidet', checked: team === 'master', lead: <Sparkles size={16} strokeWidth={1.5} aria-hidden="true" /> },
                ...TEAMS.map((t) => ({ id: t.id, label: t.name, checked: t.id === team, hint: busy[t.id] ? 'arbeitet' : undefined, lead: <TeamTile team={t.id} size="s" /> }))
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
          {sent.text}
        </span>
        {sent.chatId && onOpenChat && (
          <button type="button" className="btn compact" onClick={() => onOpenChat(sent.chatId!)}>
            Öffnen
          </button>
        )}
        {mic.button}
        <Tip text="Neuer Chat (Enter)">
          <button className="send" type="submit" aria-label="Senden" disabled={!text.trim() || mic.recording}>
            <ArrowUp size={16} strokeWidth={2} aria-hidden="true" />
          </button>
        </Tip>
      </div>
    </form>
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
        {task ? `„${task}“ ist nicht gestartet.` : 'Eine Aufgabe ist nicht gestartet.'} Melde dich unter Einstellungen an und versuch es dann im Chat noch einmal.
      </p>
      <div className="card-actions">
        <button className="btn" onClick={onOpenConnections}>
          Zur Anmeldung
        </button>
        <button className="btn ghost" onClick={() => onOpenTeam(item.team)}>
          <TeamTile team={item.team} size="s" />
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
function StartList({ tasks, onOpenConnections, onFocusQuick }: { tasks: Partial<Record<TeamId, Task | null>>; onOpenConnections: (focus?: string) => void; onFocusQuick: () => void }): React.JSX.Element | null {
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
    { id: 'task', title: 'Erste Aufgabe geben', done: asked === true || anyTask, text: asked || anyTask ? '' : 'Im Feld oben.', action: 'Aufgabe schreiben', run: onFocusQuick }
  ]
  const loaded = claude !== null && project !== null && asked !== null
  const all = loaded && steps.every((x) => x.done)
  const shown = !dismissed && loaded && !all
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
          <span className="num">{done}</span> von <span className="num">3</span> erledigt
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
              {x.done ? <Check size={14} strokeWidth={2} /> : <span className="num">{i + 1}</span>}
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

          </li>
        ))}
      </ol>
    </section>
  )
}

const usd = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** PRO: Kennzahlen der Zentrale. Nur, was BaxOS wirklich weiß: Teams, offene Punkte, Chats, Verbrauch heute. */
function Kpis({ running, open, kinds, chats, usage }: { running: number; open: number; kinds: string; chats: ChatView[] | null; usage: UsageSummary | null }): React.JSX.Element {
  const live = (chats ?? []).filter((c) => !c.archived && c.state !== 'ruhig')
  const fresh = live.filter((c) => c.unread || c.state === 'neu').length
  const tiles: { id: string; label: string; value: string; sub: string; Icon: LucideIcon; tone?: 'warn' | 'live' }[] = [
    { id: 'teams', label: 'Teams aktiv', value: String(running), sub: `von ${TEAMS.length} Teams`, Icon: Activity, tone: running > 0 ? 'live' : undefined },
    { id: 'wait', label: 'Wartet auf dich', value: String(open), sub: open ? kinds : 'Nichts offen', Icon: Inbox, tone: open > 0 ? 'warn' : undefined },
    { id: 'chats', label: 'Chats in Bewegung', value: String(live.length), sub: fresh ? `${fresh} mit neuer Antwort` : 'Keine neuen Antworten', Icon: MessagesSquare },
    { id: 'cost', label: 'Verbrauch heute', value: usage ? usd.format(usage.costUsd) : '–', sub: usage ? `${usage.runs} ${usage.runs === 1 ? 'Lauf' : 'Läufe'}` : 'Noch keine Daten', Icon: CircleDollarSign }
  ]
  return (
    <ul className="pro-kpis" aria-label="Kennzahlen">
      {tiles.map(({ id, label, value, sub, Icon, tone }) => (
        <li key={id} className={tone ? `pro-kpi ${tone}` : 'pro-kpi'}>
          <span className="pro-kpi-label">
            <Icon size={14} strokeWidth={1.75} aria-hidden="true" />
            {label}
          </span>
          <span className="pro-kpi-value num">{value}</span>
          <span className="pro-kpi-sub ellipsis" title={sub}>
            {sub}
          </span>
        </li>
      ))}
    </ul>
  )
}

/** PRO: Karte eines Agent-Teams. Zustand mit Lampe und Wort, laufende Aufgabe mit den vier Schritten und dem Budget. */
function TeamCard({ team, task, busy, waiting, chats, onOpen }: { team: TeamDef; task: Task | null | undefined; busy: boolean; waiting?: string; chats: number; onOpen: () => void }): React.JSX.Element {
  const active = busy && !!task
  const step = task ? STEP_OF[task.status] : -1
  const state = waiting !== undefined ? { cls: 'wait', lamp: 'wartet', word: 'wartet auf dich' } : busy ? { cls: 'live', lamp: 'arbeitet', word: 'arbeitet' } : { cls: 'idle', lamp: 'ruhig', word: 'bereit' }
  const share = task?.costUsd !== undefined && task.budgetUsd ? Math.min(1, task.costUsd / task.budgetUsd) : null
  return (
    <button type="button" className={`pro-team ${state.cls}`} onClick={onOpen} aria-label={`${team.name}, ${state.word}${active ? `: ${task!.text}` : ''}`}>
      <span className="pro-team-head">
        <TeamTile team={team.id} />
        <span className="pro-team-id">
          <span className="pro-team-name">{team.name}</span>
          <span className="pro-team-focus ellipsis" title={team.focus}>
            {team.focus}
          </span>
        </span>
        <span className={`pro-team-state ${state.cls}`}>
          <span className={`chat-lamp lamp-${state.lamp}`} aria-hidden="true" />
          {state.word}
        </span>
      </span>
      {active ? (
        <span className="pro-team-task">
          <span className="pro-team-text" title={task!.text}>
            {task!.text}
          </span>
          <span className="pro-steps" aria-hidden="true">
            {STEPS.map((label, i) => (
              <span key={label} className={i < step ? 'pro-step done' : i === step ? 'pro-step now' : 'pro-step'} title={label} />
            ))}
          </span>
          <span className="pro-team-meta">
            <span className="ellipsis">{whereNow(task)}</span>
            {share !== null && (
              <span className="num pro-team-cost">
                {usd.format(task!.costUsd!)} von {usd.format(task!.budgetUsd!)}
              </span>
            )}
          </span>
        </span>
      ) : (
        <span className="pro-team-idle">{waiting ? <span className="pro-team-text" title={waiting}>{waiting}</span> : busy ? `${team.name} arbeitet` : 'Bereit für die nächste Aufgabe'}</span>
      )}
      <span className="pro-team-foot">
        <span>
          <span className="num">{chats}</span> {chats === 1 ? 'Chat' : 'Chats'}
        </span>
        <span className="pro-team-go">
          Öffnen
          <ChevronRight size={14} strokeWidth={1.75} aria-hidden="true" />
        </span>
      </span>
    </button>
  )
}
