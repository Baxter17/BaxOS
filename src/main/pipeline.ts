import type { AttentionItem, ChatMessage, Plan, Role, Task, TeamId, Verdict } from '../shared/types'
import { ANALYZER_SYSTEM, CONSOLIDATOR_SYSTEM, analyzerPrompt, consolidatorPrompt, executorPrompt, orchestratorPrompt } from './prompts'

export interface StepRequest {
  role: Role
  model: string
  system: string
  prompt: string
  /** true = Lesewerkzeuge und Connectoren, false = reine Textantwort in einem Zug. */
  tools: boolean
  resume?: string
  stream: boolean
}

export interface StepResult {
  text: string
  sessionId?: string
  tokens: number
}

export interface SessionNote {
  titel: string
  zusammenfassung: string
  fakten: string[]
  links: string[]
}

export interface PipelineDeps {
  run(team: TeamId, req: StepRequest): Promise<StepResult>
  models(): { orchestrator: string; executorDefault: string; executorHeavy: string; analyzer: string }
  orchestratorSystem(team: TeamId): string
  executorSystem(team: TeamId): string
  memoryIndex(team: TeamId): string
  noteIds(): string[]
  say(team: TeamId, role: ChatMessage['role'], who: string, text: string): void
  onTask(task: Task): void
  attention(item: Omit<AttentionItem, 'id' | 'at'>): void
  saveSessionNote(team: TeamId, task: Task, note: SessionNote): string | null
  /** Kontext für die Gedächtnis- und Skill-Pflege nach einer Freigabe. */
  learnContext(team: TeamId): { skills: string; otherTeams: string }
  /** Skill-Vorschläge und Hinweise für andere Teams aus der Pflege. */
  learn(team: TeamId, task: Task, result: Record<string, unknown>, noteId: string | null): void
  getSession(team: TeamId): string | undefined
  setSession(team: TeamId, id: string | undefined): void
  /** Vor der ersten Ausführung: Projekt der Aufgabe vorbereiten (Arbeits-Branch). Ohne Projekt undefined. */
  prepare?(task: Task): Promise<Task['workspace'] | undefined>
  /** Heutiges Datum mit Wochentag und Zeitzone für die Planung. */
  today?(): string
  /** Bei Projekt-Aufgaben: Dateiliste und gekürzter Diff für den Analyzer. */
  review?(task: Task): Promise<string>
}

/** Token-Budget je Komplexitätsstufe (Eingabe plus Ausgabe, ohne Cache-Treffer). */
export const BUDGET = { S: 60_000, M: 200_000, L: 500_000 } as const
/** Erster Versuch plus höchstens zwei Nachbesserungen. */
export const MAX_ATTEMPTS = 3

/** Holt das erste JSON-Objekt aus einer Modellantwort, auch wenn Text oder ein Codeblock darum steht. */
export function extractJson<T>(text: string): T | null {
  const a = text.indexOf('{')
  const b = text.lastIndexOf('}')
  if (a < 0 || b <= a) return null
  try {
    return JSON.parse(text.slice(a, b + 1)) as T
  } catch {
    return null
  }
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.trim() !== '') : [])

export function parsePlan(text: string, task: string): Plan {
  const j = extractJson<Record<string, unknown>>(text)
  const kriterien = strings(j?.kriterien)
  const rueckfrage = typeof j?.rueckfrage === 'string' && j.rueckfrage.trim() ? j.rueckfrage.trim() : undefined
  return {
    rueckfrage,
    komplexitaet: j?.komplexitaet === 'S' || j?.komplexitaet === 'L' ? j.komplexitaet : 'M',
    modell: j?.modell === 'stark' ? 'stark' : 'standard',
    kriterien: kriterien.length ? kriterien.slice(0, 5) : ['Die Aufgabe ist vollständig und korrekt bearbeitet.'],
    auftrag: typeof j?.auftrag === 'string' && j.auftrag.trim() ? j.auftrag.trim() : task
  }
}

export function parseVerdict(text: string): Verdict {
  const j = extractJson<Record<string, unknown>>(text)
  if (!j || typeof j.pass !== 'boolean') return { pass: false, verletzt: ['Die Antwort des Analyzers war nicht lesbar.'], hinweise: '' }
  const verletzt = strings(j.verletzt)
  return { pass: j.pass && verletzt.length === 0, verletzt, hinweise: typeof j.hinweise === 'string' ? j.hinweise : '' }
}

const fingerprint = (v: Verdict): string => [...v.verletzt].map((s) => s.toLowerCase().trim()).sort().join('|')

/**
 * Ablauf einer Aufgabe: Plan (Fable) → Ausführung (Sonnet/Opus) → Prüfung (Haiku) → Freigabe.
 * Scheitert die Prüfung, wird höchstens zweimal nachgebessert. Danach, bei zweimal gleichem
 * Mangel oder bei knappem Budget geht die Aufgabe über den Master an Thomas.
 */
export class Pipeline {
  private tasks = new Map<string, Task>()
  private current = new Map<TeamId, string>()
  private lastContext = new Map<TeamId, string>()
  private defects = new Map<string, string[]>()

  constructor(private readonly d: PipelineDeps) {}

  task(team: TeamId): Task | null {
    const id = this.current.get(team)
    return (id && this.tasks.get(id)) || null
  }

  private update(task: Task, patch: Partial<Task>): void {
    Object.assign(task, patch)
    this.d.onTask({ ...task })
  }

  private async step(task: Task, req: StepRequest): Promise<StepResult> {
    const r = await this.d.run(task.team, req)
    task.tokens += r.tokens
    return r
  }

  /**
   * Startet eine Aufgabe. Mit fertigem Plan (Workflow) entfällt der Planungsschritt.
   * choice.modell ist die Wahl von Thomas im Eingabefeld und geht der Entscheidung des Plans vor.
   */
  async start(team: TeamId, text: string, preset?: { plan: Plan; workflowId: string; name: string }, choice: { modell?: Plan['modell'] } = {}): Promise<void> {
    const task: Task = { id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, team, text, status: 'planung', attempts: 0, tokens: 0, budget: BUDGET.M, createdAt: new Date().toISOString() }
    this.tasks.set(task.id, task)
    this.current.set(team, task.id)
    this.d.onTask({ ...task })
    try {
      const m = this.d.models()
      const pick = (plan: Plan): Plan => (choice.modell ? { ...plan, modell: choice.modell } : plan)
      const chosen = choice.modell ? ', von dir gewählt' : ''
      if (preset) {
        const plan = pick(preset.plan)
        const model = plan.modell === 'stark' ? m.executorHeavy : m.executorDefault
        this.update(task, { plan, model, budget: BUDGET[preset.plan.komplexitaet], workflowId: preset.workflowId })
        this.d.say(team, 'note', 'Master', `Workflow „${preset.name}“ gestartet, ohne neuen Plan (Modell ${model}${chosen}).`)
        await this.loop(task)
        return
      }
      const planned = await this.step(task, {
        role: 'orchestrator',
        model: m.orchestrator,
        system: this.d.orchestratorSystem(team),
        prompt: orchestratorPrompt(text, this.d.memoryIndex(team), this.lastContext.get(team) ?? '', this.d.today?.() ?? ''),
        tools: false,
        stream: false
      })
      const parsed = parsePlan(planned.text, text)
      const plan = parsed.rueckfrage ? parsed : pick(parsed)
      if (plan.rueckfrage) {
        this.lastContext.set(team, `Thomas: ${text.slice(0, 500)}\nFable fragte zurück: ${plan.rueckfrage}`)
        this.update(task, { plan, status: 'wartet' })
        this.d.say(team, 'assistant', 'Fable', plan.rueckfrage)
        this.d.attention({ team, taskId: task.id, kind: 'rueckfrage', title: 'Rückfrage von Fable', detail: plan.rueckfrage, actions: [{ id: 'ok', label: 'Gelesen', primary: true }] })
        return
      }
      const model = plan.modell === 'stark' ? m.executorHeavy : m.executorDefault
      this.update(task, { plan, model, budget: BUDGET[plan.komplexitaet] })
      this.d.say(team, 'note', 'Fable', `Plan steht (Stufe ${plan.komplexitaet}, Modell ${model}${chosen}). Geprüft wird:\n${plan.kriterien.map((k) => `• ${k}`).join('\n')}`)
      await this.loop(task)
    } catch (err) {
      this.fail(task, err)
    }
  }

  /** Ausführen und prüfen, bis freigegeben oder eine Abbruchgrenze greift. */
  private async loop(task: Task): Promise<void> {
    const plan = task.plan!
    if (task.attempts === 0 && !task.workspace && this.d.prepare) {
      const ws = await this.d.prepare(task)
      if (ws) {
        this.update(task, { workspace: ws })
        this.d.say(task.team, 'note', 'Master', ws.note ? ws.note : `Arbeits-Branch ${ws.branch} im Projekt ${ws.project}.`)
      }
    }
    for (;;) {
      this.update(task, { status: task.attempts === 0 ? 'ausfuehrung' : 'nachbessern', attempts: task.attempts + 1 })
      const exec = await this.step(task, {
        role: 'executor',
        model: task.model!,
        system: this.d.executorSystem(task.team),
        prompt: executorPrompt(plan, task.verdict?.verletzt, task.workspace),
        tools: true,
        resume: this.d.getSession(task.team),
        stream: true
      })
      this.d.setSession(task.team, exec.sessionId)
      this.update(task, { result: exec.text, status: 'pruefung' })

      // Bei Projekt-Aufgaben sieht der Analyzer, was sich im Code wirklich geändert hat.
      const changes = task.workspace && this.d.review ? await this.d.review(task).catch((e: unknown) => `Änderungen konnten nicht gelesen werden: ${e instanceof Error ? e.message : String(e)}`) : ''
      const checked = await this.step(task, { role: 'analyzer', model: this.d.models().analyzer, system: ANALYZER_SYSTEM, prompt: analyzerPrompt(plan, exec.text, changes), tools: false, stream: false })
      const verdict = parseVerdict(checked.text)
      const fp = fingerprint(verdict)
      const repeated = !verdict.pass && fp === task.lastFingerprint
      this.update(task, { verdict, lastFingerprint: fp })

      if (verdict.pass) return this.approve(task, false)
      if (repeated) return this.escalate(task, 'Derselbe Mangel trat zweimal auf.')
      if (task.attempts >= MAX_ATTEMPTS) return this.escalate(task, 'Zwei Nachbesserungen haben nicht gereicht.')
      if (task.tokens >= task.budget * 0.8) {
        this.update(task, { status: 'wartet' })
        this.d.attention({
          team: task.team,
          taskId: task.id,
          kind: 'budget',
          title: 'Budget fast aufgebraucht',
          detail: `„${task.text.slice(0, 120)}“ hat ${task.tokens.toLocaleString('de-DE')} von ${task.budget.toLocaleString('de-DE')} Token verbraucht und die Prüfung noch nicht bestanden.\nOffen: ${verdict.verletzt.join(' ')}`,
          actions: [
            { id: 'continue', label: 'Budget verdoppeln und weiter', primary: true },
            { id: 'approve', label: 'Ergebnis so übernehmen' },
            { id: 'discard', label: 'Verwerfen' }
          ]
        })
        return
      }
      this.defects.set(task.id, [...(this.defects.get(task.id) ?? []), ...verdict.verletzt])
      this.d.say(task.team, 'note', 'Haiku', `Nachbesserung nötig:\n${verdict.verletzt.map((v) => `• ${v}`).join('\n')}`)
    }
  }

  private async approve(task: Task, manual: boolean): Promise<void> {
    this.update(task, { status: 'freigegeben' })
    this.d.say(task.team, 'assistant', '', task.result ?? '')
    this.d.say(task.team, 'note', manual ? 'Master' : 'Haiku', manual ? 'Von dir freigegeben.' : `Geprüft und freigegeben${task.attempts > 1 ? ` nach ${task.attempts - 1} Nachbesserung(en)` : ''}.`)
    this.lastContext.set(task.team, `Thomas: ${task.text.slice(0, 400)}\nErgebnis (gekürzt): ${(task.result ?? '').slice(0, 600)}`)
    try {
      const r = await this.step(task, { role: 'consolidator', model: this.d.models().analyzer, system: CONSOLIDATOR_SYSTEM, prompt: consolidatorPrompt(task.text, task.result ?? '', this.d.noteIds(), { ...this.d.learnContext(task.team), defects: this.defects.get(task.id) ?? [] }), tools: false, stream: false })
      const j = extractJson<Record<string, unknown>>(r.text)
      if (j && typeof j.titel === 'string' && typeof j.zusammenfassung === 'string') {
        const noteId = this.d.saveSessionNote(task.team, task, { titel: j.titel, zusammenfassung: j.zusammenfassung, fakten: strings(j.fakten).slice(0, 5), links: strings(j.links) })
        this.d.learn(task.team, task, j, noteId)
      }
    } catch {
      // Die Gedächtnis-Pflege ist ein Zusatz. Ein Fehler hier ändert nichts an der freigegebenen Aufgabe.
    }
    this.d.onTask({ ...task })
  }

  private escalate(task: Task, reason: string): void {
    this.update(task, { status: 'eskaliert' })
    this.d.say(task.team, 'note', 'Master', `${reason} Die Aufgabe wartet auf deine Entscheidung.`)
    this.d.attention({
      team: task.team,
      taskId: task.id,
      kind: 'eskalation',
      title: 'Prüfung nicht bestanden',
      detail: `„${task.text.slice(0, 120)}“\n${reason}\nOffen: ${task.verdict?.verletzt.join(' ') ?? ''}`,
      actions: [
        { id: 'retry-strong', label: 'Nochmal mit Opus', primary: true },
        { id: 'approve', label: 'Ergebnis so übernehmen' },
        { id: 'discard', label: 'Verwerfen' }
      ]
    })
  }

  private fail(task: Task, err: unknown): void {
    const message = err instanceof Error ? err.message : String(err)
    const cancelled = message === 'Abgebrochen.'
    this.update(task, { status: cancelled ? 'verworfen' : 'fehler' })
    this.d.say(task.team, cancelled ? 'note' : 'error', cancelled ? 'Master' : '', message)
    if (!cancelled) this.d.attention({ team: task.team, taskId: task.id, kind: 'fehler', title: 'Aufgabe mit Fehler beendet', detail: `„${task.text.slice(0, 120)}“\n${message}`, actions: [{ id: 'ok', label: 'Gelesen', primary: true }] })
  }

  /** Entscheidung von Thomas aus dem Master. */
  async resolve(taskId: string, action: string): Promise<void> {
    const task = this.tasks.get(taskId)
    if (!task || (task.status !== 'eskaliert' && task.status !== 'wartet') || !task.plan || task.plan.rueckfrage) return
    try {
      if (action === 'approve') await this.approve(task, true)
      else if (action === 'discard') {
        this.update(task, { status: 'verworfen' })
        this.d.say(task.team, 'note', 'Master', 'Aufgabe verworfen.')
      } else if (action === 'continue') {
        task.budget *= 2
        this.d.say(task.team, 'note', 'Master', 'Budget verdoppelt, es geht weiter.')
        await this.loop(task)
      } else if (action === 'retry-strong') {
        // Ein zusätzlicher Versuch mit dem starken Modell und frischer Mängelzählung.
        Object.assign(task, { model: this.d.models().executorHeavy, attempts: MAX_ATTEMPTS - 1, lastFingerprint: undefined })
        if (task.tokens >= task.budget * 0.8) task.budget *= 2
        this.d.say(task.team, 'note', 'Master', `Neuer Versuch mit ${task.model}.`)
        await this.loop(task)
      }
    } catch (err) {
      this.fail(task, err)
    }
  }
}
