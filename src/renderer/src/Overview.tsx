import { useCallback, useEffect, useRef, useState } from 'react'
import { Activity, ArrowRight, ArrowUp, Check, CheckCheck, ChevronDown, CircleCheck, Inbox, Sparkles, Sunset, TriangleAlert, X, Zap } from 'lucide-react'
import { TEAMS, type AttentionItem, type Card, type ChatTarget, type ChatView, type Task, type TeamId, type UsageSummary } from '../../shared/types'
import type { CheckState } from '../../shared/uiTypes'
import { failedStep, isLoginError } from './labels'
import { AttentionCard, KIND, needsYou, useAttention } from './Master'
import { kindTone } from './accent'
import { greeting, standSentence } from './greeting'
import { useMic } from './Mic'
import { dayLabel, useAgenda } from './Termine'
import { AutoTextarea, CARD_KIND, fmt, IconButton, Kpi, listDate, Menu, plain, ProgressBar, STATUS_LABEL, STEP_OF, STEPS, StatePill, TeamTile, teamName, Tip, useMedia, useUserName, type PillTone } from './ui'
import { TodoWaiting } from './Handover'

interface Props {
  busy: Record<string, boolean>
  usage: UsageSummary | null
  /** Alle Chats (aus App), für „Heute erledigt“, „Dein Tag“ und Ereignisse. */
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
}

const day = new Intl.DateTimeFormat('de-DE', { weekday: 'long', day: 'numeric', month: 'long' })
const clock = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' })
const short = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit' })
const WAITING = new Set(['wartet', 'eskaliert'])

type TeamRow = { tone: PillTone; state: string; where: string; done: number; current: number; running: boolean }

/** Zustand, Ort im Ablauf und Fortschritt eines Teams für die Tabelle (gleiche Regeln wie bisher, nur als Pille). */
function teamRow(task: Task | null | undefined, working: boolean): TeamRow {
  const waiting = !!task && WAITING.has(task.status)
  const failed = task?.status === 'fehler'
  const broke = task ? failedStep(task) : null
  const step = task ? STEP_OF[task.status] : -1
  const passed = task?.status === 'freigegeben'
  const state = task?.paused ? 'wartet auf dich' : task?.interrupted ? 'durch Neustart beendet' : working ? (task ? STATUS_LABEL[task.status] : 'arbeitet') : waiting ? 'wartet auf dich' : failed ? 'Fehler' : passed && task.approval !== 'nutzer' ? 'Prüfung bestanden' : passed ? 'freigegeben' : 'frei'
  const tone: PillTone = task?.paused || (waiting && !working) ? 'wait' : task?.interrupted || (failed && !working) ? 'error' : working ? 'live' : passed ? 'ok' : 'idle'
  const where = task?.paused ? task.paused.reason : broke !== null ? `gescheitert bei ${STEPS[broke]}` : working && step >= 0 && step < STEPS.length ? `Schritt ${step + 1} von ${STEPS.length}, ${STEPS[step]}` : passed && task.approval !== 'nutzer' ? 'Freigabe durch dich offen' : passed ? 'abgeschlossen' : waiting ? `Schritt ${step + 1} von ${STEPS.length}, ${STEPS[step]}` : ''
  // Erledigte Schritte und der aktuelle: Freigabe zählt erst, wenn du freigegeben hast.
  const done = !task ? 0 : passed ? (task.approval === 'nutzer' ? 4 : 3) : broke !== null ? broke : Math.max(0, step)
  return { tone, state, where, done, current: done, running: working }
}

const BAR_COLOR: Record<PillTone, string> = { live: 'var(--accent)', wait: 'var(--warn)', ok: 'var(--ok)', error: 'var(--error)', idle: 'var(--text-muted)', accent: 'var(--accent)' }

type OvEvent = { id: string; team?: TeamId; text: string; meta: string; at: string; tone: PillTone; pill: string; chatId?: string }

/** Startbildschirm als Dashboard: Begrüßung, Eingabe, Kennzahlen, Teams, was dich braucht, dein Tag, Ereignisse. */
export function Overview({ busy, usage, chats, onOpenTeam, onOpenChat, onOpenCard, onOpenMaster, onOpenBoard, onOpenTermine, onOpenConnections, onSent }: Props): React.JSX.Element {
  const { items } = useAttention()
  const name = useUserName()
  const [tasks, setTasks] = useState<Partial<Record<TeamId, Task | null>>>({})
  const [recent, setRecent] = useState<Card[] | null>(null)
  /** Aufgaben der Chats, die heute beschrieben wurden (für „Heute erledigt“, „Dein Tag“ und Ereignisse). */
  const [today, setToday] = useState<Record<string, Task | null>>({})

  const loadRecent = useCallback(() => void window.bax.cards('', '').then((c) => setRecent([...c].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 6))), [])

  useEffect(() => {
    for (const t of TEAMS) void window.bax.task(t.id).then((task) => setTasks((m) => ({ ...m, [t.id]: task })))
    loadRecent()
    const offAgent = window.bax.onAgentEvent((e) => {
      if (e.type === 'task') {
        setTasks((m) => ({ ...m, [e.team]: e.task }))
        if (e.task.chatId) setToday((m) => (e.task.chatId! in m ? { ...m, [e.task.chatId!]: e.task } : m))
      }
    })
    const offBoard = window.bax.onBoardChanged(loadRecent)
    const offImages = window.bax.onImagesChanged(loadRecent)
    return () => {
      offAgent()
      offBoard()
      offImages()
    }
  }, [loadRecent])

  const now = new Date()
  const isToday = (iso: string): boolean => new Date(iso).toDateString() === now.toDateString()
  const todayChats = (chats ?? []).filter((c) => c.team && !c.archived && isToday(c.updatedAt)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 16)
  const todayKey = todayChats.map((c) => `${c.id}:${c.updatedAt}:${c.state}`).join('|')
  useEffect(() => {
    let alive = true
    const ids = todayKey ? todayKey.split('|').map((x) => x.split(':')[0]) : []
    void Promise.all(ids.map((id) => window.bax.chatTask(id).then((t) => [id, t] as const))).then((pairs) => alive && setToday(Object.fromEntries(pairs)))
    return () => {
      alive = false
    }
  }, [todayKey])

  // Fehler zählen nicht zu „Braucht dich“. Eine fehlende Anmeldung zeigen wir trotzdem, sie blockiert alles.
  const open = items ? needsYou(items) : []
  const faults = items?.filter((i) => !i.resolved && (i.kind === 'fehler' || i.kind === 'neustart')) ?? []
  const login = faults.find(loginProblem)
  const otherFaults = faults.filter((i) => i !== login)
  // In niedrigen Fenstern zeigt der Block weniger Punkte, damit die Teams im Blick bleiben.
  const max = useMedia('(max-height: 700px)') ? 2 : 3
  const quick = useRef<HTMLTextAreaElement>(null)
  const [start, setStart] = useState(false)

  const running = TEAMS.filter((t) => busy[t.id])
  const doneToday = todayChats.filter((c) => {
    const t = today[c.id]
    return t?.status === 'freigegeben' && isToday(t.createdAt)
  })
  const fresh = !!chats && chats.length === 0 && !!items && items.length === 0
  const kinds = Object.entries(open.reduce<Record<string, number>>((m, i) => ({ ...m, [i.kind]: (m[i.kind] ?? 0) + 1 }), {}))
    .map(([k, n]) => `${n} ${KIND[k as AttentionItem['kind']]}`)
    .join(', ')
  const tokens = usage ? usage.inputTokens + usage.outputTokens : null

  // Letzte Ereignisse: Master-Einträge und heutige Aufgaben, jüngste zuerst. Nur was die App wirklich weiß.
  const events: OvEvent[] = [
    ...(items ?? []).map((i): OvEvent => {
      const tone = i.resolved ? 'ok' : kindTone(i.kind) === 'error' ? 'error' : kindTone(i.kind) === 'accent' ? 'accent' : 'wait'
      return { id: i.id, team: i.actions.some((a) => a.id.startsWith('team:')) ? undefined : i.team, text: i.title, meta: i.actions.some((a) => a.id.startsWith('team:')) ? 'Master' : teamName(i.team), at: i.at, tone, pill: i.resolved ? 'erledigt' : KIND[i.kind], chatId: i.chatId }
    }),
    ...todayChats.flatMap((c): OvEvent[] => {
      const t = today[c.id]
      if (!t || !c.team) return []
      const row = teamRow(t, c.state === 'arbeitet')
      if (row.tone === 'idle' || row.tone === 'wait') return []
      return [{ id: `chat-${c.id}`, team: c.team, text: c.title, meta: teamName(c.team), at: c.updatedAt, tone: row.tone, pill: row.state, chatId: c.id }]
    })
  ]
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 6)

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
            {items && chats ? standSentence({ running: running.length, waiting: open.length, done: doneToday.length, fresh, teams: TEAMS.length }) : ' '}
          </p>
        </div>
      </header>
      <div className={start ? 'overview dash with-start' : 'overview dash'}>
        <div className="ov-compose">
          <QuickTask busy={busy} onSent={onSent} area={quick} onOpenChat={onOpenChat} onOpenConnections={() => onOpenConnections('diktat')} />
        </div>
          <section className="panel ov-day glow" aria-labelledby="ov-day">
            <div className="ov-head">
              <span className="ov-day-icon" aria-hidden="true">
                <Sunset size={16} strokeWidth={1.75} />
              </span>
              <h2 id="ov-day" className="grow">
                Dein Tag
              </h2>
            </div>
            <p className="ov-day-sum">
              {doneToday.length || running.length || open.length ? (
                <>
                  <b className="num">{doneToday.length}</b> erledigt, <b className="num">{running.length}</b> {running.length === 1 ? 'läuft' : 'laufen'}, <b className="num">{open.length}</b> {open.length === 1 ? 'wartet' : 'warten'} auf dich.
                </>
              ) : (
                'Heute ist noch nichts passiert. Ein Satz reicht für den Anfang.'
              )}
            </p>
            {(doneToday.length > 0 || running.length > 0) && (
              <ul className="ov-day-list">
                {doneToday.slice(0, 3).map((c) => (
                  <li key={c.id}>
                    <CircleCheck size={16} strokeWidth={1.75} aria-hidden="true" className="ov-day-ok" />
                    <span className="ellipsis grow" title={c.title}>
                      {c.title}
                    </span>
                    <span className="sr-only">, {teamName(c.team)}</span>
                    {c.team && <TeamTile team={c.team} size="s" />}
                  </li>
                ))}
                {running.slice(0, Math.max(0, 3 - doneToday.length)).map((t) => (
                  <li key={t.id}>
                    <span className="ov-day-live" aria-hidden="true" />
                    <span className="ellipsis grow" title={tasks[t.id]?.text}>
                      {tasks[t.id]?.text ?? 'arbeitet'}
                    </span>
                    <span className="sr-only">, {t.name}</span>
                    <TeamTile team={t.id} size="s" />
                  </li>
                ))}
              </ul>
            )}
            <div className="ov-day-actions">
              {open.length > 0 ? (
                <button type="button" className="btn" onClick={onOpenMaster}>
                  Offenes ansehen
                  <ArrowRight size={16} strokeWidth={1.75} aria-hidden="true" />
                </button>
              ) : (
                <button type="button" className="btn" onClick={() => quick.current?.focus()}>
                  Aufgabe geben
                  <ArrowRight size={16} strokeWidth={1.75} aria-hidden="true" />
                </button>
              )}
            </div>
          </section>


        <div className="ov-kpis" role="group" aria-label="Kennzahlen heute">
          <Kpi label="Braucht dich" icon={Inbox} value={items ? open.length : '–'} sub={open.length ? kinds : 'Nichts offen'} lit={open.length > 0} onClick={onOpenMaster} />
          <Kpi label="Läuft gerade" icon={Activity} value={running.length} sub={running.length ? running.map((t) => t.name).join(', ') : 'Alle Teams frei'} />
          <Kpi label="Heute erledigt" icon={CheckCheck} value={chats ? doneToday.length : '–'} sub={todayChats.length ? `${todayChats.length === 1 ? '1 Chat' : `${todayChats.length} Chats`} heute aktiv` : 'Noch nichts heute'} />
          <Tip text={usage ? `${fmt.format(usage.runs)} Modell-Läufe, ${fmt.format(usage.cacheReadTokens)} Token aus dem Cache.` : 'Token heute'}>
            <button type="button" className="panel kpi" aria-label={`Verbrauch heute: ${tokens === null ? 'unbekannt' : `${fmt.format(tokens)} Token`}`}>
              <span className="kpi-head">
                <span className="kpi-label">Verbrauch heute</span>
                <span className="kpi-icon" aria-hidden="true">
                  <Zap size={16} strokeWidth={1.75} />
                </span>
              </span>
              <span className="kpi-value num">{tokens === null ? '–' : fmt.format(tokens)}</span>
              <span className="kpi-sub">{usage && usage.runs > 0 ? `Token, ${usage.runs === 1 ? '1 Lauf' : `${fmt.format(usage.runs)} Läufe`}` : 'Token, noch kein Lauf'}</span>
            </button>
          </Tip>
        </div>

        <StartList tasks={tasks} onOpenConnections={onOpenConnections} onFocusQuick={() => quick.current?.focus()} onShown={setStart} />
        {(open.length > 0 || login || otherFaults.length > 0) && (
            <section className="panel ov-needs" aria-labelledby="ov-needs">
              <div className="ov-head">
                <h2 id="ov-needs">
                  Braucht dich
                  {open.length > 0 && <span className="count">{open.length}</span>}
                </h2>
                <span className="grow" />
                <button className="btn ghost compact" onClick={onOpenMaster}>
                  Zum Master
                </button>
              </div>
              <div className="ov-attention">
                {login && <LoginAttention item={login} onOpenTeam={onOpenTeam} onOpenConnections={() => onOpenConnections('claude')} />}
                {open.slice(0, login ? max - 1 : max).map((i, k) => (
                  // Die pinke Hauptaktion gehört der Startliste, solange sie da ist, sonst dem obersten Eintrag.
                  <AttentionCard key={i.id} item={i} onOpenTeam={onOpenTeam} compact lead={!start && !login && k === 0} />
                ))}
              </div>
              {otherFaults.length > 0 && (
                <p className="ov-faults">
                  <TriangleAlert size={16} strokeWidth={1.75} aria-hidden="true" className="ov-fault-icon" />
                  <span className="grow">
                    {otherFaults.length === 1 ? 'Ein Fehler oder eine Unterbrechung' : `${otherFaults.length} Fehler oder Unterbrechungen`} im Master
                  </span>
                  <button className="btn compact" onClick={onOpenMaster}>
                    Ansehen
                  </button>
                </p>
              )}
              {open.length > (login ? max - 1 : max) && (
                <button className="btn compact self-start" onClick={onOpenMaster}>
                  {open.length - (login ? max - 1 : max)} weitere im Master
                </button>
              )}
            </section>
          )}

          <section className="panel ov-teams" aria-labelledby="ov-teams">
            <div className="ov-head">
              <h2 id="ov-teams">
                Teams
                <span className="count quiet">{TEAMS.length}</span>
              </h2>
            </div>
            <div className="ov-table" role="presentation">
              <div className="ov-trow ov-thead" aria-hidden="true">
                <span>Team</span>
                <span>Aufgabe</span>
                <span>Zustand</span>
                <span>Fortschritt</span>
                <span className="r">Heute</span>
              </div>
              <ul className="ov-team-list">
                {TEAMS.map((t) => {
                  const task = tasks[t.id]
                  const r = teamRow(task, !!busy[t.id])
                  const spent = usage?.byTeam[t.id]?.tokens ?? 0
                  return (
                    <li key={t.id}>
                      <button className="ov-trow ov-team list-row" onClick={() => onOpenTeam(t.id)} aria-label={`${t.name}: ${r.state}${task ? `, ${task.text}` : ''}`}>
                        <span className="ov-team-name">
                          <TeamTile team={t.id} />
                          <span className="ellipsis">{t.name}</span>
                        </span>
                        <span className="ov-team-task">
                          {task ? (
                            <>
                              <span className="ellipsis ov-task-title" title={task.text}>
                                {task.text}
                              </span>
                              <span className="ellipsis ov-task-meta">{r.where || teamName(t.id)}</span>
                            </>
                          ) : (
                            <span className="ellipsis ov-task-meta">{t.focus}</span>
                          )}
                        </span>
                        <span className="ov-team-state">
                          <StatePill tone={r.tone}>{r.state}</StatePill>
                        </span>
                        <span className="ov-team-bar">
                          {task ? <ProgressBar value={r.running ? (r.done + 0.5) / 4 : r.done / 4} color={BAR_COLOR[r.tone]} label={r.running ? `Schritt ${r.done + 1} von 4 läuft` : `${r.done} von 4 Schritten erledigt`} text={`${r.running ? r.done + 1 : r.done}/4`} /> : <span className="muted">–</span>}
                        </span>
                        <span className={spent ? 'ov-team-spent num' : 'ov-team-spent num muted'}>{spent ? fmt.format(spent) : '–'}</span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            </div>
          </section>

        <div className="ov-main">
          <section className="panel ov-events-list" aria-labelledby="ov-activity">
            <div className="ov-head">
              <h2 id="ov-activity" className="grow">
                Letzte Ereignisse
              </h2>
            </div>
            {events.length === 0 ? (
              <p className="muted">Noch keine Ereignisse. Hier steht, was erledigt ist und was auf dich wartet.</p>
            ) : (
              <ul className="ov-activity">
                {events.map((e) => (
                  <li key={e.id}>
                    <button type="button" className="ov-act list-row" disabled={!e.chatId && !e.team} onClick={() => (e.chatId && onOpenChat ? onOpenChat(e.chatId) : e.team && onOpenTeam(e.team))}>
                      <TeamTile team={e.team ?? 'master'} size="s" />
                      <span className="ov-act-body">
                        <span className="ellipsis ov-act-text">{e.text}</span>
                        <span className="ov-act-meta">
                          {e.meta} · <span className="num">{listDate(e.at)}</span>
                        </span>
                      </span>
                      <StatePill tone={e.tone} small>
                        {e.pill}
                      </StatePill>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="panel ov-recent" aria-labelledby="ov-recent">
            <div className="ov-head">
              <h2 id="ov-recent" className="grow">
                Zuletzt entstanden
              </h2>
              <button className="btn ghost compact" onClick={onOpenBoard}>
                Zum Board
              </button>
            </div>
            {!recent && (
              <p className="muted" role="status">
                Lädt
              </p>
            )}
            {recent?.length === 0 && <p className="muted">Noch nichts im Board. Ergebnisse der Teams landen hier.</p>}
            {recent && recent.length > 0 && (
              <div className="ov-strip">
                {recent.map((c) => {
                  const at = new Date(c.createdAt)
                  return (
                    <button key={c.id} className="ov-item" onClick={() => onOpenCard(c.id)} title={c.title}>
                      {c.kind === 'image' ? <img src={`bax-asset://a/${c.asset}`} alt="" loading="lazy" /> : <span className="ov-item-kind">{c.kind === 'text' && c.text ? plain(c.text).slice(0, 140) : CARD_KIND[c.kind]}</span>}
                      <span className="ellipsis ov-item-title">{c.title}</span>
                      <span className="muted">
                        {CARD_KIND[c.kind]}
                        {c.team ? ` · ${teamName(c.team)}` : ''} · <span className="num">{at.toDateString() === now.toDateString() ? clock.format(at) : short.format(at)}</span>
                      </span>
                    </button>
                  )
                })}
              </div>
            )}
          </section>
        </div>

        <div className="ov-side">
          {onOpenChat && <TodoWaiting onOpenChat={onOpenChat} />}

          <TodayEvents onOpen={onOpenTermine} onConnect={() => onOpenConnections('kalender')} />
        </div>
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
          {sent.text || (team !== 'master' && busy[team] ? `${teamName(team)} arbeitet, wird eingereiht` : '')}
        </span>
        {sent.chatId && onOpenChat && (
          <button type="button" className="btn compact" onClick={() => onOpenChat(sent.chatId!)}>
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
        <button className="btn ghost compact" onClick={onOpen}>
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
          <button className="btn compact" onClick={onConnect}>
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
                    <span className="num muted">{it.time}</span>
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
    { id: 'task', title: 'Erste Aufgabe geben', done: asked === true || anyTask, text: asked || anyTask ? '' : 'Im Feld oben.', action: 'Aufgabe schreiben', run: onFocusQuick }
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
