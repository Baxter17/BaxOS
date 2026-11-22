import { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowUpRight, Check, ChevronRight, CircleAlert, CircleCheck, CircleSlash, CircleX, FileText, Hourglass, Image as ImageIcon, Layers, Link2, Plug, Puzzle, type LucideIcon } from 'lucide-react'
import { TEAMS, type Card, type SkillInfo, type Suggestion, type Task, type TeamDef } from '../../shared/types'
import type { RoleModels } from '../../shared/uiTypes'
import { connectorName, openItems, parseSummary, restingAgents, teamAgents, type AgentView, type OpenItem } from '../../shared/facts'
import { Disclosure, ProgressBar, StatePill, STATUS_LABEL, Tip, type PillTone } from './ui'
import { budgetUse, taskSteps } from './labels'
import { factsFocus } from './accent'
import './facts.css'
import { ImplementFlow } from './ImplementFlow'
import { StandBody, StandDialog, TodosBody, UsedChats, useHandover } from './Handover'

/*
 * Rechte Leiste im Chat: ein ruhiger, aufklappbarer Baum, der zeigt, wo die Arbeit steht und worauf sie sich
 * stützt. Abschnitte: Fortschritt, Ergebnis, Offen, Benutzt, Team, Vorschläge. Welche Abschnitte zu sind,
 * merkt sich die Leiste je Team. Ohne Aufgabe zeigt sie das Team in Ruhe.
 */

interface Props {
  team: TeamDef
  task: Task | null
  /** Eingeschaltete Verbindungen und Konten des Teams (wie im Eingabefeld). */
  links: { id: string; label: string }[]
  /** Änderungen im Projekt mit Diff, Push und Pull Request, bei Projekt-Aufgaben. */
  changes?: React.ReactNode
  /** Chat der Leiste: Stand-Datei und Todos. */
  chatId?: string
  /** Das Team arbeitet gerade (dann wartet „Todos abarbeiten“). */
  busy?: boolean
  /** „Todos abarbeiten“: schickt den Auftrag in diesen Chat. */
  onWorkTodos?: () => void
}

type SectionId = 'umsetzung' | 'fortschritt' | 'ergebnis' | 'offen' | 'stand' | 'todos' | 'benutzt' | 'team' | 'vorschlaege'

const storeKey = (team: string): string => `baxos.facts.${team}`
function loadClosed(team: string): Set<SectionId> {
  try {
    const v = JSON.parse(localStorage.getItem(storeKey(team)) ?? '[]') as unknown
    return new Set(Array.isArray(v) ? (v.filter((x) => typeof x === 'string') as SectionId[]) : [])
  } catch {
    return new Set()
  }
}

const KIND_ICON: Record<Card['kind'], LucideIcon> = { image: ImageIcon, url: Link2, text: FileText, artifact: FileText, video: ImageIcon, model: FileText }
const STEP_ICON = { done: Check, failed: CircleX, stopped: CircleSlash, wait: Hourglass } as const
/** Zustand rechts neben dem Schritt, wie im Ablauf der Umsetzung. */
const STEP_STATE: Record<string, string> = { done: 'erledigt', now: 'läuft', wait: 'wartet', failed: 'gescheitert', stopped: 'beendet' }
const SOURCE: Record<OpenItem['source'], string> = { ausfuehrung: 'Aus der Antwort', pruefung: 'Prüfung', kritik: 'Kritik', rueckfrage: 'Rückfrage', verbindung: 'Verbindung', wartet: 'Wartet auf dich' }
const teamName = (id: string): string => TEAMS.find((t) => t.id === id)?.name ?? id
const ownText = (text: string): string => text.split(/\n\n(?:Referenz-Karten im Board:|Verbindliche Skills für diese Aufgabe:|Bausteine der Marke \()/)[0]

/** Fragen zu Skills anderer Teams für dieses Team (A2): übernehmen oder neue Fassung einer Kopie. */
export const teamQuestions = (list: Suggestion[], team: string): Suggestion[] => list.filter((s) => s.status === 'offen' && s.toTeam === team && s.fromTeam !== team && (s.kind === 'skill' || s.kind === 'skill-update'))

export function Facts({ team, task, links, changes, chatId, busy = false, onWorkTodos }: Props): React.JSX.Element {
  const [ho] = useHandover(chatId)
  const [standOpen, setStandOpen] = useState(false)
  const [closed, setClosed] = useState<Set<SectionId>>(() => loadClosed(team.id))
  const [skills, setSkills] = useState<SkillInfo[]>([])
  const [sugs, setSugs] = useState<Suggestion[]>([])
  const [models, setModels] = useState<RoleModels | null>(null)
  const load = useCallback(() => {
    void window.bax.skills().then(setSkills)
    void window.bax.suggestions().then(setSugs)
  }, [])
  useEffect(() => {
    load()
    void window.bax.roleModels().then(setModels, () => setModels(null))
    return window.bax.onLibraryChanged(load)
  }, [load])
  useEffect(() => setClosed(loadClosed(team.id)), [team.id])
  const toggle = (id: SectionId): void =>
    setClosed((c) => {
      const next = new Set(c)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      localStorage.setItem(storeKey(team.id), JSON.stringify([...next]))
      return next
    })
  const questions = useMemo(() => teamQuestions(sugs, team.id), [sugs, team.id])
  const own = skills.filter((s) => s.team === team.id)
  // tone: Schimmer des Abschnitts (Akzent-Regel, docs/DESIGN.md); countTone: Zähler als pinke Schrift oder gefüllte Marke.
  const sec = (id: SectionId, title: string, body: React.ReactNode, count?: number, tone?: 'accent' | 'warn', countTone?: 'accent' | 'warn'): React.JSX.Element => (
    <Section key={id} team={team.id} id={id} title={title} count={count} tone={tone} countTone={countTone} open={!closed.has(id)} onToggle={() => toggle(id)}>
      {body}
    </Section>
  )
  const services = links.map((l) => connectorName(l.id, l.label))
  // Stand und Todos des Chats, in Ruhe wie bei laufender Aufgabe.
  const fresh = ho?.incoming.filter((t) => t.state === 'offen').length ?? 0
  const handover = ho ? (
    <>
      {sec('stand', 'Stand', <StandBody view={ho} onOpen={() => setStandOpen(true)} />)}
      {(ho.incoming.length > 0 || ho.outgoing.length > 0) && sec('todos', 'Todos', <TodosBody view={ho} busy={busy} onWork={() => onWorkTodos?.()} />, fresh || undefined, undefined, 'accent')}
      {standOpen && chatId && <StandDialog chatId={chatId} onClose={() => setStandOpen(false)} />}
    </>
  ) : null

  if (!task) {
    return (
      <aside className="panel fk" aria-label={`Team ${team.name}`}>
        <div className="fk-top">
          <div className="fk-head">
            <h2>{team.name}</h2>
            <StatePill tone="idle">in Ruhe</StatePill>
          </div>
          <p className="fk-task">{team.focus}</p>
        </div>
        {sec(
          'team',
          'Besetzung',
          <dl className="fk-pairs">
            <dt>Agenten</dt>
            <Tip text={restingAgents(models).map((a) => `${a.label}: ${a.model ?? 'Modell unbekannt'}`).join(' · ')}>
              <dd>{restingAgents(models).map((a) => a.label).join(', ')}</dd>
            </Tip>
            <dt>Skills</dt>
            <dd>
              {own.length ? (
                <Tip text={own.map((s) => s.name).join(', ')}>
                  <button className="fk-link num" onClick={() => void window.bax.openInApp({ kind: 'skills' })}>
                    {own.length}
                  </button>
                </Tip>
              ) : (
                <span className="num">0</span>
              )}
            </dd>
            <dt>Dienste</dt>
            <dd>{services.length ? services.join(', ') : 'keine'}</dd>
          </dl>
        )}
        {handover}
        {questions.length > 0 && sec('vorschlaege', 'Vorschläge', <Questions list={questions} onDone={load} />, questions.length, undefined, 'accent')}
      </aside>
    )
  }

  const steps = taskSteps(task)
  const use = budgetUse(task)
  const summary = task.result ? parseSummary(task.result) : null
  const open = openItems(task)
  const agents = teamAgents(task, models)
  const usedSkills = (task.skillsUsed ?? []).map((ref) => {
    const [t, slug] = ref.split('/')
    const s = skills.find((x) => x.team === t && x.slug === slug)
    return { ref, name: s?.name ?? slug, team: t, exists: !!s }
  })
  const conns = task.connections ?? []
  // Läuft die Aufgabe, leuchtet der arbeitende Agent; hat sie die Prüfung bestanden, das Ergebnis. Nie beides.
  const focus = factsFocus(task, !!(summary?.done.length || task.outputs?.length || changes))
  const chip = task.interrupted ? 'durch Neustart beendet' : task.paused ? 'wartet auf dich' : task.status === 'freigegeben' && task.approval !== 'nutzer' ? 'Prüfung bestanden' : STATUS_LABEL[task.status]
  return (
    <aside className="panel fk" aria-label="Aufgabe">
      <div className="fk-top">
        <div className="fk-head">
          <h2>Aufgabe</h2>
          <StatePill tone={pillTone(task)}>{chip}</StatePill>
        </div>
        <p className="fk-task" title={ownText(task.text)}>
          {ownText(task.text)}
        </p>
      </div>

      {sec(
        'fortschritt',
        'Fortschritt',
        <>
          <ol className="steps fk-steps" aria-label="Ablauf der Aufgabe">
            {steps.map((st, i) => {
              const Icon = st.state === 'done' ? CircleCheck : st.state in STEP_ICON ? STEP_ICON[st.state as keyof typeof STEP_ICON] : null
              const current = st.state === 'now' || st.state === 'wait' || st.state === 'failed' || st.state === 'stopped'
              return (
                <li key={i} className={st.state} aria-current={current ? 'step' : undefined}>
                  <span className="step-mark" aria-hidden="true">
                    {i + 1}
                  </span>
                  <div className="step-body">
                    {st.label}
                    {st.note && <small className="step-note">{st.note}</small>}
                  </div>
                  <span className="step-state">
                    {st.state === 'now' ? <span className="step-lamp" aria-hidden="true" /> : Icon && <Icon size={14} strokeWidth={1.75} aria-hidden="true" />}
                    {STEP_STATE[st.state] ?? ''}
                  </span>
                </li>
              )
            })}
          </ol>
          <dl className="fk-pairs">
            <dt>Versuch</dt>
            <dd className="num">{Math.max(1, task.attempts)}</dd>
            <dt>Budget</dt>
            <dd>
              <ProgressBar value={use.share / 100} color={use.share >= 80 ? 'var(--warn)' : 'var(--accent)'} label={`${use.share} Prozent des Budgets verbraucht`} text={`${use.share} %`} />
            </dd>
          </dl>
          {!!task.plan?.kriterien.length && (
            <Disclosure small className="tech" summary={<>Geprüft wird ({task.plan.kriterien.length})</>}>
              <div className="tech-body"><ul className="fk-list">
                {task.plan.kriterien.map((k) => (
                  <li key={k}>{k}</li>
                ))}
              </ul></div>
            </Disclosure>
          )}
          <Disclosure small className="tech" summary="Details">
            <div className="tech-body"><span className="code">{[use.detail, task.plan && `Stufe ${task.plan.komplexitaet}`, task.model && `Modell ${task.model}`, task.workspace && `Branch ${task.workspace.branch}`].filter(Boolean).join(' · ')}</span></div>
          </Disclosure>
        </>
      )}

      {task.implement && sec('umsetzung', 'Umsetzung', <ImplementFlow task={task} />)}

      {sec(
        'ergebnis',
        'Ergebnis',
        <>
          {!summary && !task.outputs?.length && !changes && <p className="fk-empty">Noch kein Ergebnis</p>}
          {summary && summary.done.length > 0 && (
            <ul className="fk-list fk-done" title={summary.formatted ? undefined : 'Anfang der Antwort'}>
              {summary.done.map((d) => (
                <li key={d}>{d}</li>
              ))}
            </ul>
          )}
          {task.outputs && task.outputs.length > 0 && (
            <ul className="fk-rows" aria-label="Entstanden">
              {task.outputs.map((o) => {
                const Icon = KIND_ICON[o.kind] ?? FileText
                return (
                  <li key={o.cardId}>
                    <Tip text="Im Board öffnen">
                      <button className="fk-row fk-out" onClick={() => void window.bax.openInApp({ kind: 'card', id: o.cardId })}>
                        <Icon size={16} strokeWidth={1.5} aria-hidden="true" />
                        <span className="grow ellipsis">{o.title || 'Ohne Titel'}</span>
                        <ArrowUpRight size={16} strokeWidth={1.5} aria-hidden="true" className="fk-go" />
                      </button>
                    </Tip>
                  </li>
                )
              })}
            </ul>
          )}
          {changes}
        </>,
        task.outputs?.length || undefined,
        focus === 'result' ? 'accent' : undefined
      )}
      {task.status === 'freigegeben' && !task.workflowId && !task.plan?.rueckfrage && <SaveFlow task={task} />}

      {sec(
        'offen',
        'Offen',
        open.length === 0 ? (
          <p className="fk-none">
            <Check size={16} strokeWidth={1.5} aria-hidden="true" />
            Nichts offen
          </p>
        ) : (
          <ul className="fk-open">
            {open.map((o) => (
              <Tip key={o.text} text={SOURCE[o.source]} describe={false}>
                <li>
                  <CircleAlert size={16} strokeWidth={1.5} aria-hidden="true" />
                  <span>
                    <span className="sr-only">{SOURCE[o.source]}: </span>
                    {o.text}
                  </span>
                </li>
              </Tip>
            ))}
          </ul>
        ),
        open.length || undefined,
        open.length ? 'warn' : undefined,
        'warn'
      )}

      {handover}

      {sec(
        'benutzt',
        'Benutzt',
        <dl className="fk-pairs stack">
          <dt>Skills</dt>
          <dd>
            {usedSkills.length === 0
              ? 'keine'
              : usedSkills.map((s) => (
                  <button key={s.ref} className="fk-link fk-chip" onClick={() => void window.bax.openInApp({ kind: 'skills' })}>
                    <Puzzle size={16} strokeWidth={1.5} aria-hidden="true" />
                    <span className="fk-chip-text">
                      {s.name}
                      {s.team !== team.id && <span className="muted"> · {teamName(s.team)}</span>}
                    </span>
                  </button>
                ))}
          </dd>
          {!!task.canvasUsed?.length && (
            <>
              <dt>Canvas</dt>
              <dd>
                {task.canvasUsed.map((c) => (
                  <span key={c.id} className="fk-chip">
                    <Layers size={16} strokeWidth={1.5} aria-hidden="true" />
                    <span className="fk-chip-text">{c.name}</span>
                  </span>
                ))}
              </dd>
            </>
          )}
          {!!task.blocksUsed?.length && (
            <>
              <dt>Bausteine</dt>
              <dd>
                {task.blocksUsed.map((b) => (
                  <span key={b.id} className="fk-chip">
                    <Layers size={16} strokeWidth={1.5} aria-hidden="true" />
                    <span className="fk-chip-text">{b.name}</span>
                  </span>
                ))}
              </dd>
            </>
          )}
          {!!task.chatsUsed?.length && (
            <>
              <dt>Chats</dt>
              <dd>
                <UsedChats ids={task.chatsUsed} />
              </dd>
            </>
          )}
          <dt>Verbindungen</dt>
          <dd>
            {conns.length === 0
              ? 'keine'
              : conns.map((c) => (
                  <span key={c} className="fk-chip">
                    <Plug size={16} strokeWidth={1.5} aria-hidden="true" />
                    <span className="fk-chip-text">{c}</span>
                  </span>
                ))}
          </dd>
        </dl>
      )}

      {sec('team', 'Team', <Agents list={agents} live={focus === 'agent'} />, agents.filter((a) => a.state === 'arbeitet').length || undefined, undefined, 'accent')}

      {questions.length > 0 && sec('vorschlaege', 'Vorschläge', <Questions list={questions} onDone={load} />, questions.length, undefined, 'accent')}
    </aside>
  )
}

/** Ton der Zustands-Pille im Kopf der Leiste: läuft, wartet, bestanden, Fehler. */
function pillTone(task: Task): PillTone {
  if (task.interrupted || task.status === 'fehler') return 'error'
  if (task.paused || task.status === 'wartet' || task.status === 'eskaliert') return 'wait'
  if (task.status === 'freigegeben') return 'ok'
  if (task.status === 'verworfen') return 'idle'
  return 'live'
}

/** Abschnitt mit Knopf zum Auf- und Zuklappen (Muster „Disclosure“). */
function Section({ team, id, title, count, tone, countTone, open, onToggle, children }: { team: string; id: SectionId; title: string; count?: number; tone?: 'accent' | 'warn'; countTone?: 'accent' | 'warn'; open: boolean; onToggle: () => void; children: React.ReactNode }): React.JSX.Element {
  const bodyId = `fk-${team}-${id}`
  return (
    <section className={tone ? `fk-sec fk-hl ${tone}` : 'fk-sec'} aria-labelledby={`${bodyId}-h`}>
      <h3 id={`${bodyId}-h`}>
        <button className="fk-toggle" aria-expanded={open} aria-controls={bodyId} onClick={onToggle}>
          <ChevronRight size={16} strokeWidth={1.5} aria-hidden="true" className="fk-chev" />
          <span className="fk-title">{title}</span>
          {count !== undefined && <span className={`count ${countTone === 'warn' ? 'open' : countTone === 'accent' ? 'lit' : 'quiet'}`}>{count}</span>}
          <span className="grow" />
        </button>
      </h3>
      <div id={bodyId} className="fk-body" hidden={!open}>
        {children}
      </div>
    </section>
  )
}

const STATE_CLASS: Record<AgentView['state'], string> = { arbeitet: 'live', fertig: 'ok', fehler: 'err', 'kommt noch': 'idle', 'nicht gebraucht': 'off', 'wartet auf dich': 'wait' }

/** Agenten mit Rolle und Zustand. Lampe und Text, nie nur Farbe. Modell, Läufe und Kostenanteil als Tooltip und unter Details. */
function Agents({ list, live }: { list: AgentView[]; live: boolean }): React.JSX.Element {
  return (
    <>
      <ul className="fk-agents">
        {list.map((a) => (
          <Tip key={a.key} text={[a.model && `Modell ${a.model}`, a.runs ? `${a.runs} ${a.runs === 1 ? 'Lauf' : 'Läufe'}` : '', a.share ? `${a.share} % der Kosten` : ''].filter(Boolean).join(' · ') || a.state} describe={false}>
            <li className={`fk-agent ${STATE_CLASS[a.state]}${live && a.state === 'arbeitet' ? ' now' : ''}`}>
              {a.state === 'fertig' ? <Check size={12} strokeWidth={2} aria-hidden="true" className="fk-tick" /> : <span className="fk-lamp" aria-hidden="true" />}
              <span className="grow fk-agent-name">
                {a.label}
                {a.angle && <span className="muted"> · {a.angle}</span>}
              </span>
              <span className="fk-state">{a.state}</span>
            </li>
          </Tip>
        ))}
      </ul>
      <Disclosure small className="tech" summary="Details">
        <div className="tech-body"><span className="code">{list.filter((a) => a.model).map((a) => `${a.label}${a.angle ? ` (${a.angle})` : ''}: ${a.model}${a.runs ? `, ${a.runs}×, ${a.share} %` : ''}`).join(' · ')}</span></div>
      </Disclosure>
    </>
  )
}

/** Skill-Fragen zwischen Teams: „Übernehmen“ oder „Nicht für dieses Team“. */
function Questions({ list, onDone }: { list: Suggestion[]; onDone: () => void }): React.JSX.Element {
  const [busy, setBusy] = useState('')
  const decide = (id: string, accept: boolean): void => {
    setBusy(id)
    void window.bax.decideSuggestion(id, accept).finally(() => {
      setBusy('')
      onDone()
    })
  }
  return (
    <ul className="fk-questions">
      {list.map((s, i) => (
        <li key={s.id} className="fk-qcard">
          <p className="fk-q">{s.title}</p>
          <p className="fk-why">{s.why}</p>
          <div className="fk-actions">
            {/* Die eine deutliche Aktion der Leiste: „Übernehmen“ der obersten Frage. */}
            <button className={i === 0 ? 'btn primary' : 'btn'} disabled={!!busy} onClick={() => decide(s.id, true)}>
              Übernehmen
            </button>
            <button className="btn" disabled={!!busy} onClick={() => decide(s.id, false)}>
              Nicht für dieses Team
            </button>
          </div>
        </li>
      ))}
    </ul>
  )
}

/** Den Ablauf einer freigegebenen Aufgabe als Workflow speichern (wie bisher im Aufgabenpanel). */
function SaveFlow({ task }: { task: Task }): React.JSX.Element {
  const [name, setName] = useState('')
  const [saved, setSaved] = useState('')
  useEffect(() => {
    setName('')
    setSaved('')
  }, [task.id])
  return (
    <form
      className="save-flow"
      onSubmit={(e) => {
        e.preventDefault()
        if (!name.trim() || saved.startsWith('Als')) return
        void window.bax.saveWorkflow(task.team, name, task.id).then((w) => setSaved(w ? `Als Workflow „${w.name}“ gespeichert` : 'Speichern nicht möglich. Gib einen anderen Namen ein.'))
      }}
    >
      <label className="save-flow-label" htmlFor={`flow-name-${task.id}`}>
        Als Workflow wiederverwenden
      </label>
      <div className="save-flow-row">
        <input id={`flow-name-${task.id}`} placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} />
        {name.trim() && !saved.startsWith('Als') && (
          <button className="btn compact" type="submit">
            Speichern
          </button>
        )}
      </div>
      {saved && (
        <span className="muted" role="status">
          {saved}
        </span>
      )}
    </form>
  )
}
