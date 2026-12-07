import { useCallback, useEffect, useId, useMemo, useState } from 'react'
import { type LucideIcon } from 'lucide-react'
import { TEAMS, type Card, type SkillInfo, type Suggestion, type Task, type TeamDef } from '../../shared/types'
import { ownText } from '../../shared/attachments'
import type { RoleModels } from '../../shared/uiTypes'
import { agentGroups, agentMs, budgetLine, connectorName, dauerLabel, groupLabel, openItems, parseSummary, restingAgents, sectionOpen, sinceLabel, splitAngle, teamAgents, toggleSection, usedSummary, type AgentGroup, type AgentView, type OpenItem } from '../../shared/facts'
import { Disclosure, ProgressBar, StatePill, STATUS_LABEL, Tip, type PillTone } from './ui'
import { budgetUse, taskSteps, type StepView } from './labels'
import { factsFocus, isRunning } from './accent'
import './facts.css'
import { ImplementFlow } from './ImplementFlow'
import { StandBody, StandDialog, TodosBody, UsedChats, useHandover } from './Handover'
import { IconAlert, IconArrowUpRight, IconCheck, IconChevronRight, IconCircleCross, IconCircleSlash, IconDocument, IconHourglass, IconLayers, IconLink, IconPicture, IconPlug, IconPuzzle, IconTick } from './icons'

/*
 * Rechte Leiste im Chat: auf einen Blick lesbar. Oben „Jetzt“ (Schritt, Laufzeit, Kosten als dünner Balken),
 * darunter Ergebnis und Offen, sobald es sie gibt, das Team als knappe Zeilen (Kritiker als eine Zeile mit ihren
 * Blickwinkeln zum Aufklappen) und „Benutzt“ zugeklappt mit Kurzform im Kopf. Leere Abschnitte fallen weg, alles
 * Weitere steht hinter einer Aufklappzeile oder einem Tooltip. Welche Abschnitte auf- oder zu sind, merkt sich die
 * Leiste je Team. Ohne Aufgabe zeigt sie das Team in Ruhe.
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

type SectionId = 'umsetzung' | 'ergebnis' | 'offen' | 'stand' | 'todos' | 'benutzt' | 'team' | 'vorschlaege'

const storeKey = (team: string): string => `baxos.facts.${team}`
/** Was vom Standard abweicht, je Team: „id“ zugeklappt, „+id“ aufgeklappt (sectionOpen in shared/facts.ts). */
function loadClosed(team: string): Set<string> {
  try {
    const v = JSON.parse(localStorage.getItem(storeKey(team)) ?? '[]') as unknown
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
  } catch {
    return new Set()
  }
}

const KIND_ICON: Record<Card['kind'], LucideIcon> = { image: IconPicture, url: IconLink, text: IconDocument, artifact: IconDocument, video: IconPicture, model: IconDocument }
const STEP_ICON = { done: IconTick, failed: IconCircleCross, stopped: IconCircleSlash, wait: IconHourglass } as const
/** Zustand rechts neben dem Schritt, wie im Ablauf der Umsetzung. */
const STEP_STATE: Record<string, string> = { done: 'erledigt', now: 'läuft', wait: 'wartet', failed: 'gescheitert', stopped: 'beendet' }
const SOURCE: Record<OpenItem['source'], string> = { ausfuehrung: 'Aus der Antwort', pruefung: 'Prüfung', kritik: 'Kritik', rueckfrage: 'Rückfrage', verbindung: 'Verbindung', wartet: 'Wartet auf dich' }
const teamName = (id: string): string => TEAMS.find((t) => t.id === id)?.name ?? id
/** Schritt, in dem die Aufgabe gerade steht (läuft, wartet, gescheitert, beendet), sonst -1. */
const currentStep = (steps: StepView[]): number => steps.findIndex((s) => s.state === 'now' || s.state === 'wait' || s.state === 'failed' || s.state === 'stopped')
const BAR_COLOR = { ok: undefined, knapp: 'var(--warn)', voll: 'var(--error)' } as const

/** Fragen zu Skills anderer Teams für dieses Team (A2): übernehmen oder neue Fassung einer Kopie. */
export const teamQuestions = (list: Suggestion[], team: string): Suggestion[] => list.filter((s) => s.status === 'offen' && s.toTeam === team && s.fromTeam !== team && (s.kind === 'skill' || s.kind === 'skill-update'))

interface SecOptions {
  count?: number
  /** Schimmer des Abschnitts (Akzent-Regel, docs/DESIGN.md). */
  tone?: 'accent' | 'warn'
  /** Zähler als pinke Schrift oder gefüllte Marke. */
  countTone?: 'accent' | 'warn'
  /** Kurzform im Kopf, solange der Abschnitt zu ist („4 Skills, keine Verbindung“). */
  meta?: string
  /** Standard ohne eigene Wahl: offen (true) oder zu (false). */
  defaultOpen?: boolean
}

export function Facts({ team, task, links, changes, chatId, busy = false, onWorkTodos }: Props): React.JSX.Element {
  const [ho] = useHandover(chatId)
  const [standOpen, setStandOpen] = useState(false)
  const [closed, setClosed] = useState<Set<string>>(() => loadClosed(team.id))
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
  // Laufzeit im Kopf: läuft oder wartet die Aufgabe, zählt die Leiste jede halbe Minute neu.
  const ticking = !!task && (isRunning(task) || !!task.paused || task.status === 'cloud')
  const [, setTick] = useState(0)
  useEffect(() => {
    if (!ticking) return
    const t = setInterval(() => setTick((n) => n + 1), 30_000)
    return () => clearInterval(t)
  }, [ticking])
  const toggle = (id: SectionId, defaultOpen: boolean): void =>
    setClosed((c) => {
      const next = toggleSection(c, id, defaultOpen)
      localStorage.setItem(storeKey(team.id), JSON.stringify([...next]))
      return next
    })
  const questions = useMemo(() => teamQuestions(sugs, team.id), [sugs, team.id])
  const own = skills.filter((s) => s.team === team.id)
  const sec = (id: SectionId, title: string, body: React.ReactNode, o: SecOptions = {}): React.JSX.Element => {
    const def = o.defaultOpen ?? true
    return (
      <Section key={id} team={team.id} id={id} title={title} count={o.count} tone={o.tone} countTone={o.countTone} meta={o.meta} open={sectionOpen(closed, id, def)} onToggle={() => toggle(id, def)}>
        {body}
      </Section>
    )
  }
  const services = links.map((l) => connectorName(l.id, l.label))
  // Stand und Todos des Chats, in Ruhe wie bei laufender Aufgabe. Ein leerer Stand bleibt zugeklappt.
  const fresh = ho?.incoming.filter((t) => t.state === 'offen').length ?? 0
  const standEmpty = !!ho && !ho.stand.length && !ho.offen.length
  const handover = ho ? (
    <>
      {sec('stand', 'Stand', <StandBody view={ho} onOpen={() => setStandOpen(true)} />, { meta: standEmpty ? 'noch leer' : undefined, defaultOpen: !standEmpty })}
      {(ho.incoming.length > 0 || ho.outgoing.length > 0) && sec('todos', 'Todos', <TodosBody view={ho} busy={busy} onWork={() => onWorkTodos?.()} />, { count: fresh || undefined, countTone: 'accent' })}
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
            {services.length > 0 && (
              <>
                <dt>Dienste</dt>
                <dd>{services.join(', ')}</dd>
              </>
            )}
          </dl>
        )}
        {handover}
        {questions.length > 0 && sec('vorschlaege', 'Vorschläge', <Questions list={questions} onDone={load} />, { count: questions.length, countTone: 'accent' })}
      </aside>
    )
  }

  const steps = taskSteps(task)
  const use = budgetUse(task)
  const line = budgetLine(task)
  const summary = task.result ? parseSummary(task.result) : null
  const open = openItems(task)
  const agents = teamAgents(task, models)
  const working = agents.filter((a) => a.state === 'arbeitet').length
  const usedSkills = (task.skillsUsed ?? []).map((ref) => {
    const [t, slug] = ref.split('/')
    const s = skills.find((x) => x.team === t && x.slug === slug)
    // PROJEKTWISSEN: Projekt-Skills (projekt/name) und Standard-Skills des Teams sind gekennzeichnet.
    return { ref, name: s?.name ?? slug, team: t, exists: !!s, standard: !!s?.standard }
  })
  const conns = task.connections ?? []
  const usedMeta = usedSummary({ skills: usedSkills.length, connections: conns.length, canvas: task.canvasUsed?.length, blocks: task.blocksUsed?.length, chats: task.chatsUsed?.length })
  const hasResult = !!(summary?.done.length || task.outputs?.length || changes)
  // Läuft die Aufgabe, leuchtet der arbeitende Agent; hat sie die Prüfung bestanden, das Ergebnis. Nie beides.
  const focus = factsFocus(task, hasResult)
  const chip = task.interrupted ? 'durch Neustart beendet' : task.paused ? 'wartet auf dich' : task.status === 'freigegeben' && task.approval !== 'nutzer' ? 'Prüfung bestanden' : STATUS_LABEL[task.status]
  const at = currentStep(steps)
  const step = at >= 0 ? steps[at] : null
  // ANHALTEN: seit wann sie angehalten ist, nicht seit wann sie lief.
  const since = task.status === 'angehalten' ? sinceLabel(task.halt?.at) : task.paused ? sinceLabel(task.paused.since) : step?.state === 'now' ? sinceLabel(task.status === 'cloud' ? (task.remote?.since ?? task.createdAt) : task.createdAt) : ''
  // Den Grund einer Pause nennt „Offen“ schon ganz; am Schritt reicht dann die Kurzform.
  const note = task.paused && open.some((o) => o.source === 'wartet') ? 'wartet auf dich' : step?.note
  const tech = [use.detail, task.plan && `Stufe ${task.plan.komplexitaet}`, task.model && `Modell ${task.model}`, task.workspace && `Branch ${task.workspace.branch}`].filter(Boolean).join(' · ')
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

        {/* Jetzt: der Schritt, in dem die Aufgabe steht, seit wann, und was sie bisher kostet. */}
        <div className="fk-now" role="group" aria-label="Jetzt">
          {step && (
            <div className={`fk-now-step ${step.state}`}>
              <StepMark step={step} n={at + 1} />
              <div className="fk-now-text">
                <span className="fk-now-label">
                  <span className="sr-only">
                    Schritt {at + 1} von {steps.length}:{' '}
                  </span>
                  {step.label}
                </span>
                {note && <span className="fk-now-note">{note}</span>}
              </div>
              {since && <span className="fk-now-since num">{since}</span>}
            </div>
          )}
          <div className="fk-cost">
            <span className="fk-cost-label">{line.label}</span>
            <ProgressBar value={line.share} color={BAR_COLOR[line.level]} label={`${line.label}: ${line.text}, ${Math.round(line.share * 100)} % des Budgets dieser Aufgabe`} text={line.text} />
          </div>
          <Disclosure small className="tech fk-more" summary="Ablauf und Details">
            <div className="tech-body">
              <ol className="steps fk-steps" aria-label="Ablauf der Aufgabe">
                {steps.map((st, i) => {
                  const Icon = st.state === 'done' ? IconCheck : st.state in STEP_ICON ? STEP_ICON[st.state as keyof typeof STEP_ICON] : null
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
                <dt>Kosten</dt>
                <dd className="num">{(task.costUsd ?? 0).toLocaleString('de-DE', { style: 'currency', currency: 'USD' })}</dd>
              </dl>
              {!!task.plan?.kriterien.length && (
                <div className="fk-crit">
                  <span className="fk-sub">Geprüft wird ({task.plan.kriterien.length})</span>
                  <ul className="fk-list">
                    {task.plan.kriterien.map((k) => (
                      <li key={k}>{k}</li>
                    ))}
                  </ul>
                </div>
              )}
              {tech && <span className="code">{tech}</span>}
            </div>
          </Disclosure>
        </div>
      </div>

      {task.implement && sec('umsetzung', 'Umsetzung', <ImplementFlow task={task} />)}

      {hasResult &&
        sec(
          'ergebnis',
          'Ergebnis',
          <>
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
                  const Icon = KIND_ICON[o.kind] ?? IconDocument
                  return (
                    <li key={o.cardId}>
                      <Tip text="Öffnen">
                        <button className="fk-row fk-out" onClick={() => void window.bax.openInApp({ kind: 'card', id: o.cardId })}>
                          <Icon size={16} strokeWidth={1.5} aria-hidden="true" />
                          <span className="grow ellipsis">{o.title || 'Ohne Titel'}</span>
                          <IconArrowUpRight size={16} strokeWidth={1.5} aria-hidden="true" className="fk-go" />
                        </button>
                      </Tip>
                    </li>
                  )
                })}
              </ul>
            )}
            {changes}
            {task.status === 'freigegeben' && open.length === 0 && (
              <p className="fk-none">
                <IconTick size={16} strokeWidth={1.5} aria-hidden="true" />
                Nichts offen
              </p>
            )}
          </>,
          { count: task.outputs?.length || undefined, tone: focus === 'result' ? 'accent' : undefined }
        )}

      {open.length > 0 &&
        sec(
          'offen',
          'Offen',
          <ul className="fk-open">
            {open.map((o) => (
              <Tip key={o.text} text={SOURCE[o.source]} describe={false}>
                <li>
                  <IconAlert size={16} strokeWidth={1.5} aria-hidden="true" />
                  <span>
                    <span className="sr-only">{SOURCE[o.source]}: </span>
                    {o.text}
                  </span>
                </li>
              </Tip>
            ))}
          </ul>,
          { count: open.length, tone: 'warn', countTone: 'warn' }
        )}
      {task.status === 'freigegeben' && !task.workflowId && !task.plan?.rueckfrage && <SaveFlow task={task} />}

      {agents.length > 0 && sec('team', 'Team', <Agents list={agents} live={focus === 'agent'} />, { count: working || undefined, countTone: 'accent' })}

      {handover}

      {usedMeta &&
        sec(
          'benutzt',
          'Benutzt',
          <dl className="fk-pairs stack">
            {usedSkills.length > 0 && (
              <>
                <dt>Skills</dt>
                <dd>
                  {usedSkills.map((s) => (
                    <button key={s.ref} className="fk-link fk-chip" onClick={() => void window.bax.openInApp({ kind: 'skills' })}>
                      <IconPuzzle size={16} strokeWidth={1.5} aria-hidden="true" />
                      <span className="fk-chip-text">
                        {s.name}
                        {s.team !== team.id && <span className="muted"> · {s.team === 'projekt' ? 'Projekt' : teamName(s.team)}</span>}
                        {s.standard && <span className="muted"> · Standard</span>}
                      </span>
                    </button>
                  ))}
                </dd>
              </>
            )}
            {!!task.canvasUsed?.length && (
              <>
                <dt>Canvas</dt>
                <dd>
                  {task.canvasUsed.map((c) => (
                    <span key={c.id} className="fk-chip">
                      <IconLayers size={16} strokeWidth={1.5} aria-hidden="true" />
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
                      <IconLayers size={16} strokeWidth={1.5} aria-hidden="true" />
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
            {conns.length > 0 && (
              <>
                <dt>Verbindungen</dt>
                <dd>
                  {conns.map((c) => (
                    <span key={c} className="fk-chip">
                      <IconPlug size={16} strokeWidth={1.5} aria-hidden="true" />
                      <span className="fk-chip-text">{c}</span>
                    </span>
                  ))}
                </dd>
              </>
            )}
          </dl>,
          { meta: usedMeta, defaultOpen: false }
        )}

      {questions.length > 0 && sec('vorschlaege', 'Vorschläge', <Questions list={questions} onDone={load} />, { count: questions.length, countTone: 'accent' })}
    </aside>
  )
}

/** Ton der Zustands-Pille im Kopf der Leiste: läuft, wartet, bestanden, Fehler. */
function pillTone(task: Task): PillTone {
  if (task.interrupted || task.status === 'fehler') return 'error'
  if (task.paused || task.status === 'wartet' || task.status === 'eskaliert' || task.status === 'angehalten') return 'wait'
  if (task.status === 'freigegeben') return 'ok'
  if (task.status === 'verworfen') return 'idle'
  return 'live'
}

/** Marke des aktuellen Schritts: Ziffer (läuft), Sanduhr (wartet), Kreuz (gescheitert), Strich (beendet). */
function StepMark({ step, n }: { step: StepView; n: number }): React.JSX.Element {
  const Icon = step.state in STEP_ICON ? STEP_ICON[step.state as keyof typeof STEP_ICON] : null
  return (
    <span className="step-mark" aria-hidden="true">
      {Icon && step.state !== 'done' ? <Icon size={14} strokeWidth={1.75} /> : n}
    </span>
  )
}

/** Abschnitt mit Knopf zum Auf- und Zuklappen (Muster „Disclosure“). */
function Section({ team, id, title, count, tone, countTone, meta, open, onToggle, children }: { team: string; id: SectionId; title: string; count?: number; tone?: 'accent' | 'warn'; countTone?: 'accent' | 'warn'; meta?: string; open: boolean; onToggle: () => void; children: React.ReactNode }): React.JSX.Element {
  const bodyId = `fk-${team}-${id}`
  return (
    <section className={tone ? `fk-sec fk-hl ${tone}` : 'fk-sec'} aria-labelledby={`${bodyId}-h`}>
      <h3 id={`${bodyId}-h`}>
        <button className="fk-toggle" aria-expanded={open} aria-controls={bodyId} onClick={onToggle}>
          <IconChevronRight size={16} strokeWidth={1.5} aria-hidden="true" className="fk-chev" />
          <span className="fk-title">{title}</span>
          {count !== undefined && <span className={`count ${countTone === 'warn' ? 'open' : countTone === 'accent' ? 'lit' : 'quiet'}`}>{count}</span>}
          <span className="grow" />
          {meta && !open && <span className="fk-meta">{meta}</span>}
        </button>
      </h3>
      <div id={bodyId} className="fk-body" hidden={!open}>
        {children}
      </div>
    </section>
  )
}

const STATE_CLASS: Record<AgentView['state'], string> = { arbeitet: 'live', fertig: 'ok', fehler: 'err', 'kommt noch': 'idle', 'nicht gebraucht': 'off', 'wartet auf dich': 'wait' }

/** Häkchen für fertig, sonst die Lampe in der Farbe des Zustands. Der Zustand steht immer auch als Wort daneben. */
const Mark = ({ state }: { state: AgentView['state'] }): React.JSX.Element =>
  state === 'fertig' ? <IconTick size={12} strokeWidth={2} aria-hidden="true" className="fk-tick" /> : <span className="fk-lamp" aria-hidden="true" />

/**
 * Team als knappe Zeilen: je Rolle eine Zeile mit Lampe und Zustand, Kritiker als eine Zeile „Kritik · 3 Blickwinkel“,
 * deren Blickwinkel sich aufklappen. Modell, Läufe und Kostenanteil als Tooltip und unter Details.
 */
function Agents({ list, live }: { list: AgentView[]; live: boolean }): React.JSX.Element {
  const groups = agentGroups(list)
  // TEMPO: Solange ein Agent arbeitet, läuft seine Dauer sichtbar mit (einmal je Sekunde).
  const [now, setNow] = useState(() => Date.now())
  const ticking = list.some((a) => a.seit)
  useEffect(() => {
    if (!ticking) return
    setNow(Date.now())
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [ticking])
  const gesamt = dauerLabel(list.reduce((k, a) => k + agentMs(a, now), 0))
  return (
    <>
      <ul className="fk-agents">{groups.map((g) => (g.angled ? <AgentGroupRow key={g.key} group={g} live={live} now={now} /> : <AgentRow key={g.key} a={g.members[0]} live={live} now={now} />))}</ul>
      <Disclosure small className="tech" summary="Details">
        <div className="tech-body">
          <span className="code">{list.filter((a) => a.model).map((a) => `${a.label}${a.angle ? ` (${splitAngle(a.angle).name})` : ''}: ${a.model}${a.runs ? `, ${a.runs}×, ${a.share} %` : ''}${agentMs(a, now) >= 1000 ? `, ${dauerLabel(agentMs(a, now))}` : ''}`).join(' · ')}</span>
          {gesamt && <span className="code">Agenten zusammen: {gesamt}</span>}
        </div>
      </Disclosure>
    </>
  )
}

/** TEMPO: Dauer eines Agenten oder einer Gruppe neben dem Zustand, ruhig und in Ziffern gleicher Breite. */
const Dauer = ({ ms }: { ms: number }): React.JSX.Element | null => {
  const t = dauerLabel(ms)
  return t ? <span className="fk-dur num">{t}</span> : null
}

function AgentRow({ a, live, now }: { a: AgentView; live: boolean; now: number }): React.JSX.Element {
  const ms = agentMs(a, now)
  return (
    <Tip text={[a.model && `Modell ${a.model}`, a.runs ? `${a.runs} ${a.runs === 1 ? 'Lauf' : 'Läufe'}` : '', ms >= 1000 ? `${dauerLabel(ms)} Laufzeit` : '', a.share ? `${a.share} % der Kosten` : ''].filter(Boolean).join(' · ') || a.state} describe={false}>
      <li className={`fk-agent ${STATE_CLASS[a.state]}${live && a.state === 'arbeitet' ? ' now' : ''}`}>
        <Mark state={a.state} />
        <span className="grow fk-agent-name">{a.label}</span>
        <Dauer ms={ms} />
        <span className="fk-state">{a.state}</span>
      </li>
    </Tip>
  )
}

/** Kritiker (oder Prüfung mit Blickwinkel) als eine Zeile; der Knopf klappt Blickwinkel und Fragen auf. */
function AgentGroupRow({ group, live, now }: { group: AgentGroup; live: boolean; now: number }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const listId = useId()
  const parts = group.members.map((m) => ({ m, ...splitAngle(m.angle ?? '') }))
  // Haben die Blickwinkel verschiedene Zustände, steht der Zustand an jedem; sonst nur einmal an der Zeile.
  const mixed = new Set(group.members.map((m) => m.state)).size > 1
  const button = (
    <button type="button" className="fk-group-toggle" aria-expanded={open} aria-controls={listId} onClick={() => setOpen((v) => !v)}>
      <span className="fk-agent-name">{groupLabel(group)}</span>
      <IconChevronRight size={16} strokeWidth={1.5} aria-hidden="true" className="fk-chev" />
    </button>
  )
  return (
    <li className={`fk-agent fk-group ${STATE_CLASS[group.state]}${live && group.state === 'arbeitet' ? ' now' : ''}`}>
      <div className="fk-group-row">
        <Mark state={group.state} />
        {parts.length > 1 ? <Tip text={parts.map((p) => p.name).join(' · ')}>{button}</Tip> : button}
        {/* Dauer und Zustand bleiben zusammen, auch wenn ein langer Blickwinkel die Zeile umbricht. */}
        <span className="fk-group-end">
          <Dauer ms={group.members.reduce((k, m) => k + agentMs(m, now), 0)} />
          <span className="fk-state">{group.state}</span>
        </span>
      </div>
      <ul id={listId} className="fk-angles" hidden={!open} aria-label="Blickwinkel">
        {parts.map(({ m, name, question }) => (
          <li key={m.key} className={`fk-angle ${STATE_CLASS[m.state]}`}>
            <span className="fk-angle-head">
              <span className="fk-angle-name">{name}</span>
              {mixed && <span className="fk-state">{m.state}</span>}
            </span>
            {question && <span className="fk-angle-q">{question}</span>}
          </li>
        ))}
      </ul>
    </li>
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
