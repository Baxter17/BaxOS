import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowUp } from 'lucide-react'
import { TEAMS, type Card, type Task, type TeamId, type UsageSummary } from '../../shared/types'
import { AttentionCard, useAttention } from './Master'
import { dayLabel, useAgenda } from './Termine'
import { AutoTextarea, CARD_KIND, fmt, PageHeader, plain, STATUS_LABEL, STEP_OF, STEPS, teamColor, teamName, useMedia } from './ui'

interface Props {
  busy: Record<string, boolean>
  usage: UsageSummary | null
  onOpenTeam: (team: TeamId) => void
  onOpenCard: (id: string) => void
  onOpenMaster: () => void
  onOpenBoard: () => void
  onOpenTermine: () => void
  onSent: (team: TeamId) => void
}

const day = new Intl.DateTimeFormat('de-DE', { weekday: 'long', day: 'numeric', month: 'long' })
const clock = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' })
const short = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit' })
const WAITING = new Set(['wartet', 'eskaliert'])

/** Startbildschirm: was dich braucht, was die Teams tun, was entstanden ist. */
export function Overview({ busy, usage, onOpenTeam, onOpenCard, onOpenMaster, onOpenBoard, onOpenTermine, onSent }: Props): React.JSX.Element {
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

  const open = items?.filter((i) => !i.resolved) ?? []
  const now = new Date()
  // In niedrigen Fenstern zeigt der Block weniger Punkte, damit die Teams im Blick bleiben.
  const max = useMedia('(max-height: 700px)') ? 2 : 3

  return (
    <>
      <PageHeader crumb="Übersicht" title={day.format(now)} />
      <div className="overview">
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
          {items && open.length === 0 && <p className="muted">Nichts offen. Hier erscheint, was eine Entscheidung, Freigabe oder Antwort von dir braucht.</p>}
          <div className="ov-attention">
            {open.slice(0, max).map((i) => (
              <AttentionCard key={i.id} item={i} onOpenTeam={onOpenTeam} compact />
            ))}
          </div>
          {open.length > max && (
            <button className="keep" onClick={onOpenMaster}>
              {open.length - max} weitere im Master
            </button>
          )}
        </section>

        <div className="ov-side">
          <QuickTask busy={busy} onSent={onSent} />
          <TodayEvents onOpen={onOpenTermine} />
          <section className="panel ov-usage" aria-labelledby="ov-usage">
            <h2 id="ov-usage">Token heute</h2>
            <div className="ov-number mono">{usage ? fmt.format(usage.inputTokens + usage.outputTokens) : '–'}</div>
            <div className="muted">
              {usage ? (
                <>
                  <span className="mono">{fmt.format(usage.runs)}</span> Modell-Läufe · <span className="mono">{fmt.format(usage.cacheReadTokens)}</span> aus Cache
                </>
              ) : (
                'Lädt'
              )}
            </div>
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
            {recent?.length === 0 && <p className="muted">Noch nichts im Board. Bilder, Artifacts und abgelegte Antworten erscheinen hier.</p>}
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
              const step = task ? STEP_OF[task.status] : -1
              const state = working ? (task ? STATUS_LABEL[task.status] : 'arbeitet') : waiting ? 'wartet auf dich' : failed ? 'Fehler' : 'frei'
              const lamp = working ? 'var(--accent)' : waiting ? 'var(--warn)' : failed ? 'var(--error)' : 'var(--text-muted)'
              const where = task && step >= 0 && step < STEPS.length ? `Schritt ${step + 1} von ${STEPS.length}, ${STEPS[step]}` : task?.status === 'freigegeben' ? 'abgeschlossen' : ''
              return (
                <li key={t.id}>
                  <button className="ov-team" onClick={() => onOpenTeam(t.id)} aria-label={`${t.name}: ${state}${task ? `, ${task.text}` : ''}`}>
                    <span className="ov-team-name">
                      <span className="dot" aria-hidden="true" style={{ background: teamColor(t.id) }} />
                      {t.name}
                    </span>
                    <span className="ov-team-task ellipsis" title={task?.text}>
                      {task ? task.text : <span className="muted">Noch keine Aufgabe</span>}
                    </span>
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

function QuickTask({ busy, onSent }: { busy: Record<string, boolean>; onSent: (team: TeamId) => void }): React.JSX.Element {
  const [team, setTeam] = useState<TeamId>('coding')
  const [text, setText] = useState('')
  const [sent, setSent] = useState('')
  const area = useRef<HTMLTextAreaElement>(null)
  const submit = (): void => {
    const t = text.trim()
    if (!t || busy[team]) return
    onSent(team)
    void window.bax.send(team, t)
    setText('')
    setSent(`An ${teamName(team)} gesendet`)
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
      <div className="segment" role="group" aria-label="Team">
        {TEAMS.map((t) => (
          <button key={t.id} type="button" aria-pressed={team === t.id} onClick={() => setTeam(t.id)} title={busy[t.id] ? `${t.name} arbeitet gerade` : undefined}>
            {t.name}
          </button>
        ))}
      </div>
      <AutoTextarea
        ref={area}
        className="composer-plain"
        aria-label={`Aufgabe an das ${teamName(team)}-Team`}
        placeholder={`Was soll ${teamName(team)} tun`}
        rows={2}
        value={text}
        onChange={(e) => {
          setText(e.target.value)
          setSent('')
        }}
        onEnter={submit}
      />
      <div className="composer-bar">
        <span className="muted grow" role="status">
          {busy[team] ? `${teamName(team)} arbeitet gerade. Du kannst schreiben und später senden.` : sent || 'Enter sendet, Umschalt+Enter macht eine neue Zeile'}
        </span>
        <button className="send" type="submit" aria-label="Senden" title="Senden (Enter)" disabled={!text.trim() || !!busy[team]}>
          <ArrowUp size={16} strokeWidth={2} aria-hidden="true" />
        </button>
      </div>
    </form>
  )
}

/** Termine von heute und morgen. Ohne Kalender ein Satz, wie man ihn verbindet. */
function TodayEvents({ onOpen }: { onOpen: () => void }): React.JSX.Element {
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
      {view?.source === 'none' && <p className="muted">Noch kein Kalender verbunden. Unter Verbindungen richtest du Google Kalender ein.</p>}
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
