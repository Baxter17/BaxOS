import type { AttentionItem, ChatMessage, Plan, Project, Task } from '../shared/types'
import type { CheckCommand, CheckRun, GateState, ImplementOptions, ImplementProject, ImplementRequest, ImplementResult, ImplementSettingsPatch, ImplementSettingsView, ImplementState, ShipPhase, ShipState } from '../shared/implementTypes'
import { parseSummary } from '../shared/facts'
import { commitChecks, decide, getPull, mergePull, prNumber, type FetchFn } from './github'
import { chatTitle, cleanName, implementPlan } from './implementPrompt'
import { detectChecks, formatCheck, isFlutter, parseCheckLines, validChecks, type ScanDir } from './projectChecks'
import { pullRequest, scrub, TARGET_BRANCH, type Projects } from './projects'

/*
 * Umsetzungs-Auftrag: freigegebene Canvas-Elemente im Projekt umsetzen lassen, selbst prüfen und nach
 * Einwilligung pushen und zusammenführen. Ablauf:
 * 1. request: eigener Chat „Umsetzung: …“, Aufgabe des Coding-Teams mit festem Plan (implementPrompt.ts).
 * 2. gate (nach jeder Ausführung, vor Prüfung und Kritik): Arbeitskopie committet, Commit vorhanden,
 *    Prüfbefehle des Projekts grün. Befunde gehen als Mängel an den Ausführer zurück.
 * 3. handOff (nach bestandener Prüfung): nur mit Einwilligung des Projekts, sonst bleibt „Ergebnis prüfen“.
 * 4. ship: Konfliktprüfung gegen den Zielzweig, Push, Pull Request, Prüfungen von GitHub abwarten,
 *    zusammenführen. Jeder Schritt steht an der Aufgabe und ist nach einem Neustart ohne Doppelwirkung wiederholbar.
 * Nie: erzwungener Push, Push auf den Zielzweig, Umgehen von Schutzregeln, Zusammenführen bei roten oder
 * laufenden Prüfungen oder bei Konflikt.
 */

/** Zugriff auf den Canvas, an einer Stelle gekapselt. Fable verdrahtet ihn mit dem Canvas von CANVAS. */
export interface CanvasPort {
  /** Elemente mit Name und Zustand; unbekannte Kennungen fehlen. null = kein Canvas verbunden. */
  elements(ids: string[]): Promise<{ id: string; name: string; state: 'entwurf' | 'freigegeben' | 'umgesetzt' }[] | null>
  /** Elemente auf „umgesetzt“ setzen, nach dem Zusammenführen. */
  markImplemented(ids: string[], taskId: string): Promise<void>
}

/** Solange CANVAS nicht verdrahtet ist: kein Element ist bekannt, also startet keine Umsetzung. */
export const unwiredCanvas: CanvasPort = { elements: async () => null, markImplemented: async () => {} }

export interface Limits {
  /** Abstand zwischen zwei Abfragen bei GitHub. */
  intervalMs: number
  /** So lange wird gewartet, ob nach dem Push noch Prüfungen starten. */
  graceMs: number
  /** Höchstens so lange wird auf Prüfungen und Zusammenführbarkeit gewartet. */
  timeoutMs: number
}
export const LIMITS: Limits = { intervalMs: 30_000, graceMs: 90_000, timeoutMs: 45 * 60_000 }
/** Abstand und Höchstdauer, wenn das Coding-Team beim Start beschäftigt ist. */
export const BUSY_POLL_MS = 5_000
export const BUSY_MAX_MS = 6 * 60 * 60_000
const MAX_ELEMENTS = 8
const ELEMENT_ID = /^[A-Za-z0-9_-]{1,64}$/

export interface ImplementDeps {
  projects(): Project[]
  /** Ändert die gespeicherte Projektliste. */
  updateProjects(fn: (list: Project[]) => void): void
  git: Projects
  task(id: string): Task | null
  tasks(): Task[]
  setImplement(taskId: string, im: ImplementState): void
  /** Push- und PR-Stand wie beim Klick des Nutzers (pipeline.ship). */
  shipped(taskId: string, patch: Partial<NonNullable<Task['shipped']>>): void
  say(task: Pick<Task, 'team' | 'chatId'>, role: ChatMessage['role'], who: string, text: string): void
  attention(item: Omit<AttentionItem, 'id' | 'at'>): void
  token(): string | undefined
  fetch: FetchFn
  canvas: CanvasPort
  openEditor(path: string): Promise<'geoeffnet' | 'fehlt'>
  openUrl(url: string): void
  runChecks(dir: string, commands: CheckCommand[]): Promise<CheckRun[]>
  scan(dir: string): ScanDir[]
  exists(path: string): boolean
  createChat(title: string): string
  /** Startet die Aufgabe im Chat (send mit festem Plan). */
  start(chatId: string, text: string, preset: { plan: Plan; workflowId: string; name: string; implement: ImplementState }): Promise<void>
  /** Arbeitet dieser Chat gerade? Andere Aufgaben des Teams laufen parallel und halten nichts auf. */
  busy(chatId: string): boolean
  now?(): number
  sleep?(ms: number): Promise<void>
  defer?(fn: () => void): void
  limits?: Limits
}

export const WORKFLOW_ID = 'umsetzung'

export class Implementer {
  private readonly running = new Set<string>()
  private readonly opening = new Set<string>()

  constructor(private readonly d: ImplementDeps) {}

  private now(): number {
    return this.d.now ? this.d.now() : Date.now()
  }
  private sleep(ms: number): Promise<void> {
    return this.d.sleep ? this.d.sleep(ms) : new Promise((r) => setTimeout(r, ms))
  }
  private defer(fn: () => void): void {
    if (this.d.defer) this.d.defer(fn)
    else setTimeout(fn, 0)
  }
  private get limits(): Limits {
    return this.d.limits ?? LIMITS
  }

  private iso(): string {
    return new Date(this.now()).toISOString()
  }

  private project(id: string | undefined): Project | null {
    return (id && this.d.projects().find((p) => p.id === id)) || null
  }

  private target(p: Project): string {
    return p.implement?.target && TARGET_BRANCH.test(p.implement.target) ? p.implement.target : p.defaultBranch
  }

  private mergeBlocked(p: Project): string | undefined {
    if (!p.repo) return 'Zusammenführen geht nur bei Projekten auf GitHub.'
    if (!this.d.token()) return 'Für das Zusammenführen fehlt das GitHub-Token. Trag es unter Verbindungen ein.'
    return undefined
  }

  /** Prüfbefehle: von Thomas gesetzt, sonst im Ordner erkannt. */
  checksFor(p: Project, dir = p.path): CheckCommand[] {
    return validChecks(p.implement?.checks) ?? detectChecks(this.d.scan(dir))
  }

  /** Stand an der Aufgabe ändern, immer auf dem neuesten Stand aufbauend. */
  private patch(taskId: string, fn: (im: ImplementState) => Partial<ImplementState>): ImplementState | null {
    const im = this.d.task(taskId)?.implement
    if (!im) return null
    const next = { ...im, ...fn(im) }
    this.d.setImplement(taskId, next)
    return next
  }

  private patchShip(taskId: string, patch: Partial<ShipState>): ShipState | null {
    const im = this.patch(taskId, (x) => ({ ship: { phase: 'pruefen', ...x.ship, ...patch, at: this.iso() } }))
    return im?.ship ?? null
  }

  // ── Fenster und Einstellungen ──────────────────────────────────────────────

  private view(p: Project): ImplementProject {
    const blocked = this.mergeBlocked(p)
    return { id: p.id, name: p.name, ...(p.repo ? { repo: p.repo } : {}), target: this.target(p), merge: typeof p.implement?.merge === 'boolean' ? p.implement.merge : null, ...(blocked ? { mergeBlocked: blocked } : {}) }
  }

  async options(elementIds: unknown): Promise<ImplementOptions> {
    const ids = Array.isArray(elementIds) ? [...new Set(elementIds.filter((x): x is string => typeof x === 'string' && ELEMENT_ID.test(x)))] : []
    if (!ids.length) return { elements: [], projects: [], error: 'Wähl ein freigegebenes Element aus.' }
    if (ids.length > MAX_ELEMENTS) return { elements: [], projects: [], error: `Höchstens ${MAX_ELEMENTS} Elemente auf einmal.` }
    const found = await this.d.canvas.elements(ids)
    if (!found) return { elements: [], projects: [], error: 'Der Canvas ist noch nicht verbunden.' }
    const elements = ids.map((id) => found.find((e) => e.id === id)).filter((e): e is NonNullable<typeof e> => !!e)
    const missing = ids.find((id) => !elements.some((e) => e.id === id))
    const list = elements.map((e) => ({ id: e.id, name: cleanName(e.name, e.id) }))
    if (missing) return { elements: list, projects: [], error: `Das Element ${missing} gibt es nicht mehr.` }
    const draft = elements.find((e) => e.state !== 'freigegeben')
    if (draft) return { elements: list, projects: [], error: draft.state === 'umgesetzt' ? `„${cleanName(draft.name, draft.id)}“ ist schon umgesetzt.` : `Nur freigegebene Elemente lassen sich umsetzen. „${cleanName(draft.name, draft.id)}“ ist noch ein Entwurf.` }
    const projects = this.d
      .projects()
      .filter((p) => p.teams.includes('coding') && this.d.exists(p.path))
      .map((p) => this.view(p))
    if (!projects.length) return { elements: list, projects: [], error: 'Für das Coding-Team ist kein Projekt verbunden. Verbinde es unter Verbindungen.' }
    return { elements: list, projects }
  }

  async request(raw: unknown): Promise<ImplementResult> {
    const req = (raw && typeof raw === 'object' ? raw : {}) as Partial<ImplementRequest>
    const opts = await this.options(req.elementIds)
    if (opts.error) return { error: opts.error }
    const chosen = typeof req.projectId === 'string' ? opts.projects.find((p) => p.id === req.projectId) : opts.projects.length === 1 ? opts.projects[0] : undefined
    if (!chosen) return { ask: true }
    const merge = typeof req.merge === 'boolean' ? req.merge : chosen.merge
    if (merge === null) return { ask: true }
    if (merge && chosen.mergeBlocked) return { error: chosen.mergeBlocked }
    if (req.remember === true && typeof req.merge === 'boolean') {
      const m = req.merge
      this.d.updateProjects((list) => {
        const p = list.find((x) => x.id === chosen.id)
        if (p) p.implement = { ...p.implement, merge: m, decidedAt: this.iso() }
      })
    }
    const p = this.project(chosen.id)!
    const target = this.target(p)
    const pubspec = this.d.scan(p.path).find((s) => s.dir === '')?.pubspec
    const plan = implementPlan({ project: p.name, flutter: pubspec !== undefined && isFlutter(pubspec), elements: opts.elements, checks: this.checksFor(p), target, merge })
    const implement: ImplementState = { elements: opts.elements, projectId: p.id, merge, target }
    const title = chatTitle(opts.elements)
    const chatId = this.d.createChat(title)
    const text = `${title}\nProjekt ${p.name}${merge ? `, danach zusammenführen in ${target}` : ', zusammenführen machst du selbst'}.`
    const preset = { plan, workflowId: WORKFLOW_ID, name: 'Umsetzung', implement }
    if (this.d.busy(chatId)) {
      this.d.say({ team: 'coding', chatId }, 'note', 'Master', 'Das Coding-Team arbeitet gerade. Die Umsetzung startet, sobald es frei ist.')
      void this.whenFree(chatId, text, preset)
    } else void this.d.start(chatId, text, preset)
    return { chatId }
  }

  /**
   * „Aufgabe neu starten“ nach einem Neustart mitten in der Umsetzung: gleiche Elemente, gleiches Projekt,
   * gleiche Wahl, im selben Chat und wieder mit festem Plan. Gibt false zurück, wenn es nicht geht.
   */
  async restart(task: Task): Promise<boolean> {
    const im = task.implement
    const p = this.project(im?.projectId)
    if (!im || !p || !task.chatId) return false
    const pubspec = this.d.scan(p.path).find((s) => s.dir === '')?.pubspec
    const plan = implementPlan({ project: p.name, flutter: pubspec !== undefined && isFlutter(pubspec), elements: im.elements, checks: this.checksFor(p), target: this.target(p), merge: im.merge })
    const implement: ImplementState = { elements: im.elements, projectId: p.id, merge: im.merge, target: this.target(p) }
    const preset = { plan, workflowId: WORKFLOW_ID, name: 'Umsetzung', implement }
    if (this.d.busy(task.chatId)) void this.whenFree(task.chatId, task.text, preset)
    else void this.d.start(task.chatId, task.text, preset)
    return true
  }

  private async whenFree(chatId: string, text: string, preset: Parameters<ImplementDeps['start']>[2]): Promise<void> {
    const until = this.now() + BUSY_MAX_MS
    while (this.d.busy(chatId)) {
      if (this.now() > until) {
        this.d.say({ team: 'coding', chatId }, 'note', 'Master', 'Das Coding-Team war zu lange beschäftigt. Starte die Umsetzung im Canvas noch einmal.')
        return
      }
      await this.sleep(BUSY_POLL_MS)
    }
    await this.d.start(chatId, text, preset)
  }

  settings(projectId: unknown): ImplementSettingsView | null {
    const p = typeof projectId === 'string' ? this.project(projectId) : null
    if (!p) return null
    const custom = validChecks(p.implement?.checks)
    const detected = this.d.exists(p.path) ? detectChecks(this.d.scan(p.path)).map(formatCheck) : []
    const blocked = this.mergeBlocked(p)
    return { projectId: p.id, merge: typeof p.implement?.merge === 'boolean' ? p.implement.merge : null, target: this.target(p), defaultBranch: p.defaultBranch, checks: custom ? custom.map(formatCheck) : detected, custom: !!custom, detected, ...(blocked ? { mergeBlocked: blocked } : {}) }
  }

  setSettings(projectId: unknown, raw: unknown): string {
    const p = typeof projectId === 'string' ? this.project(projectId) : null
    const patch = (raw && typeof raw === 'object' ? raw : {}) as ImplementSettingsPatch
    if (!p) return 'Das Projekt gibt es nicht mehr.'
    let checks: CheckCommand[] | null | undefined
    if (typeof patch.checks === 'string') {
      const r = parseCheckLines(patch.checks)
      if (r.error) return r.error
      checks = r.commands.length ? r.commands : null
    } else if (patch.checks === null) checks = null
    let target: string | null | undefined
    if (typeof patch.target === 'string') {
      const t = patch.target.trim()
      if (t && !TARGET_BRANCH.test(t)) return 'Gib den Zielzweig als einfachen Namen an, zum Beispiel main.'
      target = t && t !== p.defaultBranch ? t : null
    }
    if (patch.merge === true) {
      const blocked = this.mergeBlocked(p)
      if (blocked) return blocked
    }
    this.d.updateProjects((list) => {
      const q = list.find((x) => x.id === p.id)
      if (!q) return
      const next = { ...q.implement }
      if (patch.merge === true || patch.merge === false) Object.assign(next, { merge: patch.merge, decidedAt: this.iso() })
      if (patch.merge === null) {
        delete next.merge
        delete next.decidedAt
      }
      if (checks === null) delete next.checks
      else if (checks) next.checks = checks
      if (target === null) delete next.target
      else if (target) next.target = target
      if (Object.keys(next).length) q.implement = next
      else delete q.implement
    })
    return ''
  }

  // ── Während der Aufgabe ────────────────────────────────────────────────────

  /** Bei jeder Änderung der Aufgabe: sobald die Arbeitskopie steht, einmal VS Code öffnen. */
  onTask(task: Task): void {
    const im = task.implement
    const path = task.workspace?.path
    if (!im || im.editor || !path || this.opening.has(task.id) || task.status === 'verworfen') return
    this.opening.add(task.id)
    void this.d
      .openEditor(path)
      .catch(() => 'fehlt' as const)
      .then((r) => {
        this.patch(task.id, () => ({ editor: r }))
        if (r === 'geoeffnet') this.d.say(task, 'note', 'Master', 'Die Arbeitskopie ist in VS Code geöffnet, du kannst zusehen.')
      })
      .finally(() => this.opening.delete(task.id))
  }

  /**
   * Projektprüfung durch BaxOS nach der Ausführung. Gibt Befunde für den Ausführer zurück, leer = bestanden.
   * Ohne erkennbare Prüfbefehle gilt sie für die Pipeline als bestanden, BaxOS führt dann aber nicht selbst zusammen.
   */
  async gate(task: Task): Promise<string[]> {
    const im = task.implement
    if (!im) return []
    const p = this.project(im.projectId)
    const dir = task.workspace?.path
    if (!p) throw new Error('Das Projekt der Umsetzung ist nicht mehr verbunden.')
    if (!dir || !this.d.exists(dir)) throw new Error('Die Arbeitskopie der Umsetzung fehlt.')
    const round = Math.max(1, task.attempts)
    const set = (g: Omit<GateState, 'at' | 'round'>): void => void this.patch(task.id, () => ({ gate: { ...g, round, at: this.iso() } }))
    set({ state: 'laeuft', runs: [], problems: [] })
    const problems: string[] = []
    const st = await this.d.git.status(dir)
    if (!st.clean) problems.push(`In der Arbeitskopie ${st.dirty === 1 ? 'ist eine Änderung' : `sind ${st.dirty} Änderungen`} nicht committet. Committe alles.`)
    if ((await this.d.git.ahead(dir, im.target)) === 0) problems.push(`Es gibt noch keinen Commit mit der Umsetzung gegenüber ${im.target}.`)
    const commands = this.checksFor(p, dir)
    const runs = commands.length ? await this.d.runChecks(dir, commands) : []
    for (const r of runs.filter((x) => !x.ok)) problems.push(`Projektprüfung rot: „${r.label}“ ${r.timedOut ? 'wurde nach der Frist abgebrochen' : `endet mit Code ${r.code}`}.${r.tail ? ` Ende der Ausgabe:\n${r.tail}` : ''}`)
    const state = problems.length ? 'rot' : commands.length ? 'ok' : 'keine'
    set({ state, runs, problems })
    if (state === 'ok') this.d.say(task, 'note', 'BaxOS', `Projektprüfung grün: ${runs.map((r) => r.label).join(', ')}.`)
    if (state === 'keine') this.d.say(task, 'note', 'BaxOS', 'Für dieses Projekt sind keine Prüfbefehle bekannt. BaxOS führt deshalb nicht selbst zusammen. Trag sie unter Verbindungen beim Projekt ein.')
    return problems
  }

  /** Warum nach bestandener Prüfung nicht selbst zusammengeführt wird, oder '' wenn alles passt. */
  blocker(task: Task): string {
    const im = task.implement
    if (!im) return 'Keine Umsetzung.'
    const p = this.project(im.projectId)
    if (!p) return 'Das Projekt ist nicht mehr verbunden.'
    if (p.implement?.merge !== true) return 'Zusammenführen ist für dieses Projekt abgeschaltet.'
    const blocked = this.mergeBlocked(p)
    if (blocked) return blocked
    if (im.gate?.state !== 'ok' || im.gate.round !== Math.max(1, task.attempts)) return 'Die Projektprüfung ist nicht grün.'
    const open = parseSummary(task.result ?? '').open
    if (open.length) return `Unter „Offen“ steht noch: ${open.join('; ')}.`
    if (!task.workspace?.path) return 'Die Arbeitskopie fehlt.'
    return ''
  }

  /** Nach bestandener Prüfung (Pipeline). true = Push und Zusammenführen übernimmt dieser Ablauf. */
  handOff(task: Task): boolean {
    const im = task.implement
    if (!im?.merge) return false
    const why = this.blocker(task)
    if (why) {
      this.d.say(task, 'note', 'Master', `${why} BaxOS führt deshalb nicht selbst zusammen, die Freigabe liegt bei dir.`)
      return false
    }
    this.patchShip(task.id, { phase: 'pruefen' })
    this.defer(() => void this.ship(task.id))
    return true
  }

  /** Nach einem Neustart: angefangene Abläufe fortsetzen, ohne Schritte doppelt auszuführen. */
  resume(): void {
    for (const t of this.d.tasks()) {
      const s = t.implement?.ship
      if (!s || s.phase === 'offen' || (s.phase === 'fertig' && s.finished)) continue
      this.d.say(t, 'note', 'Master', 'Nach dem Neustart geht die Umsetzung weiter.')
      this.defer(() => void this.ship(t.id))
    }
  }

  /** Aktionen aus dem Master (umsetzung:…). */
  resolve(item: Pick<AttentionItem, 'taskId'>, action: string): void {
    const task = item.taskId ? this.d.task(item.taskId) : null
    const s = task?.implement?.ship
    if (!task || !s) return
    if (action === 'umsetzung:pr' && s.prUrl) return this.d.openUrl(s.prUrl)
    if (action === 'umsetzung:editor' && task.workspace?.path && this.d.exists(task.workspace.path)) return void this.d.openEditor(task.workspace.path)
    if (action === 'umsetzung:retry' && s.phase === 'offen') {
      const from = s.stoppedAt ?? 'pruefen'
      this.patchShip(task.id, { phase: from, stoppedAt: undefined, reason: undefined, ...(from === 'warten' ? { waitSince: this.iso() } : {}) })
      this.d.say(task, 'note', 'Master', 'Neuer Versuch.')
      void this.ship(task.id)
    }
  }

  // ── Push, Pull Request, Abwarten, Zusammenführen ───────────────────────────

  async ship(taskId: string): Promise<void> {
    if (this.running.has(taskId)) return
    this.running.add(taskId)
    try {
      await this.steps(taskId)
    } catch (err) {
      const phase = this.d.task(taskId)?.implement?.ship?.phase
      const token = this.d.token()
      const msg = scrub(err instanceof Error ? err.message : String(err), token)
      if (phase && phase !== 'offen' && phase !== 'fertig') this.stop(taskId, phase, msg)
    } finally {
      this.running.delete(taskId)
    }
  }

  private async steps(taskId: string): Promise<void> {
    for (;;) {
      const task = this.d.task(taskId)
      const im = task?.implement
      const s = im?.ship
      if (!task || !im || !s) return
      const p = this.project(im.projectId)
      const token = this.d.token()
      const dir = task.workspace?.path
      const branch = task.workspace?.branch ?? ''
      if (s.phase === 'offen' || (s.phase === 'fertig' && s.finished)) return
      if (s.phase === 'fertig') return this.finish(task, p)
      // Vor jedem Schritt erneut: Einwilligung, Repo, Token. Wird etwas davon entzogen, hält es an.
      if (!p) return this.stop(taskId, s.phase, 'Das Projekt ist nicht mehr verbunden.')
      if (p.implement?.merge !== true) return this.stop(taskId, s.phase, 'Zusammenführen ist für dieses Projekt inzwischen abgeschaltet.')
      if (!p.repo || !token) return this.stop(taskId, s.phase, this.mergeBlocked(p) ?? 'GitHub ist nicht verbunden.')

      if (s.phase === 'pruefen') {
        if (!dir || !this.d.exists(dir)) return this.stop(taskId, 'pruefen', 'Die Arbeitskopie fehlt.')
        const st = await this.d.git.status(dir)
        if (st.branch !== branch) return this.stop(taskId, 'pruefen', `In der Arbeitskopie ist ${st.branch || 'kein Branch'} ausgecheckt, nicht ${branch}.`)
        if (!st.clean) return this.stop(taskId, 'pruefen', 'In der Arbeitskopie gibt es nicht committete Änderungen.')
        await this.d.git.fetchTarget(dir, im.target, token)
        const files = await this.d.git.conflicts(dir, im.target)
        if (files.length) return this.stop(taskId, 'pruefen', `Konflikt mit ${im.target} in ${files.slice(0, 5).join(', ')}${files.length > 5 ? ' und weiteren' : ''}. BaxOS löst Konflikte nicht selbst.`)
        this.patchShip(taskId, { phase: 'push' })
        continue
      }
      if (s.phase === 'push') {
        if (!dir || !this.d.exists(dir)) return this.stop(taskId, 'push', 'Die Arbeitskopie fehlt.')
        // Nie erzwungen, nie der Zielzweig: push() nimmt nur den baxos/…-Branch.
        if (branch === im.target || branch === p.defaultBranch) return this.stop(taskId, 'push', 'Der Zielzweig wird nie direkt gepusht.')
        await this.d.git.push(dir, token, p.defaultBranch)
        const sha = await this.d.git.head(dir)
        this.d.shipped(taskId, { pushed: true })
        this.patchShip(taskId, { phase: 'pr', sha })
        this.d.say(task, 'note', 'Master', `Gepusht: ${branch}.`)
        continue
      }
      if (s.phase === 'pr') {
        const url = await pullRequest(p.repo, token, branch, im.target, task.text.split('\n')[0].slice(0, 72), this.prBody(task), this.d.fetch)
        const n = prNumber(url)
        if (!n) return this.stop(taskId, 'pr', 'GitHub hat keine Adresse für den Pull Request geliefert.')
        this.d.shipped(taskId, { pushed: true, prUrl: url })
        this.patchShip(taskId, { phase: 'warten', prUrl: url, prNumber: n, waitSince: s.waitSince ?? this.iso() })
        this.d.say(task, 'note', 'Master', `Pull Request angelegt: ${url}\nBaxOS wartet auf die Prüfungen von GitHub.`)
        continue
      }
      if (s.phase === 'warten') {
        if (!s.sha || !s.prNumber) return this.stop(taskId, 'warten', 'Der gepushte Stand ist unbekannt.')
        const checks = await commitChecks(p.repo, token, s.sha, this.d.fetch)
        const pull = await getPull(p.repo, token, s.prNumber, this.d.fetch)
        const waited = this.now() - Date.parse(s.waitSince ?? this.iso())
        const d = decide(pull, checks, s.sha, waited, this.limits)
        this.patchShip(taskId, { checks })
        if (d.next === 'warten') {
          await this.sleep(this.limits.intervalMs)
          continue
        }
        if (d.next === 'offen') return this.stop(taskId, 'warten', d.reason)
        this.patchShip(taskId, d.next === 'fertig' ? { phase: 'fertig' } : { phase: 'zusammenfuehren' })
        continue
      }
      if (s.phase === 'zusammenfuehren') {
        if (!s.sha || !s.prNumber) return this.stop(taskId, 'zusammenfuehren', 'Der gepushte Stand ist unbekannt.')
        // Erst nachsehen: nach einem Neustart kann es schon geschehen sein.
        const pull = await getPull(p.repo, token, s.prNumber, this.d.fetch)
        if (pull.merged) {
          this.patchShip(taskId, { phase: 'fertig' })
          continue
        }
        if (pull.state === 'closed') return this.stop(taskId, 'zusammenfuehren', 'Der Pull Request wurde geschlossen.')
        if (pull.headSha && pull.headSha !== s.sha) return this.stop(taskId, 'zusammenfuehren', 'Auf dem Branch liegt inzwischen ein neuerer Stand. BaxOS führt nur zusammen, was es selbst geprüft hat.')
        const r = await mergePull(p.repo, token, s.prNumber, s.sha, `${task.text.split('\n')[0].slice(0, 120)} (#${s.prNumber})`, this.d.fetch)
        if (!r.merged) return this.stop(taskId, 'zusammenfuehren', r.reason)
        this.patchShip(taskId, { phase: 'fertig', mergedSha: r.sha })
        continue
      }
      return
    }
  }

  private prBody(task: Task): string {
    const im = task.implement!
    const g = im.gate
    const summary = parseSummary(task.result ?? '')
    const critics = (task.critiques ?? []).map((c) => c.blickwinkel)
    return [
      'Umsetzung aus BaxOS.',
      `Elemente: ${im.elements.map((e) => `${e.name} (${e.id})`).join(', ')}`,
      summary.done.length ? `Umgesetzt:\n${summary.done.map((x) => `- ${x}`).join('\n')}` : '',
      `Projektprüfung durch BaxOS: ${g?.runs.length ? g.runs.map((r) => `${r.label} ${r.ok ? 'grün' : 'rot'}`).join(', ') : 'keine Befehle'}`,
      `Prüfung bestanden${task.attempts > 1 ? ` nach ${task.attempts - 1} Nachbesserung(en)` : ''}${critics.length ? `, Kritik: ${critics.join(', ')}` : ''}.`
    ]
      .filter(Boolean)
      .join('\n\n')
  }

  /** Hält an: Grund im Chat und im Master, mit Link. Was schon geschehen ist, bleibt; nichts wird zurückgedreht. */
  private stop(taskId: string, at: ShipPhase, reason: string): void {
    const task = this.d.task(taskId)
    if (!task?.implement) return
    const stoppedAt = at === 'offen' || at === 'fertig' ? 'pruefen' : at
    const s = this.patchShip(taskId, { phase: 'offen', stoppedAt, reason })
    const pushed = !!s?.sha
    const url = s?.prUrl
    this.d.say(task, 'note', 'Master', `Nicht zusammengeführt: ${reason}${url ? `\nDer Pull Request bleibt offen: ${url}` : pushed ? '\nDer Branch ist gepusht, einen Pull Request gibt es noch nicht.' : '\nEs wurde nichts gepusht.'}`)
    this.d.attention({
      team: task.team,
      taskId,
      ...(task.chatId ? { chatId: task.chatId } : {}),
      kind: 'ergebnis',
      title: url ? 'Pull Request bleibt offen' : pushed ? 'Gepusht, nicht zusammengeführt' : 'Nicht gepusht',
      detail: `„${task.text.split('\n')[0].slice(0, 120)}“\n${reason}${url ? `\n${url}` : ''}`,
      actions: url
        ? [
            { id: 'umsetzung:pr', label: 'Pull Request öffnen', primary: true },
            { id: 'umsetzung:retry', label: 'Nochmal prüfen und zusammenführen' },
            { id: 'umsetzung:ok', label: 'Gelesen' }
          ]
        : [
            { id: 'umsetzung:editor', label: 'In VS Code öffnen', primary: true },
            { id: 'umsetzung:retry', label: 'Nochmal versuchen' },
            { id: 'umsetzung:ok', label: 'Gelesen' }
          ]
    })
  }

  /** Nach dem Zusammenführen: Arbeitskopie aufräumen, Elemente auf „umgesetzt“, kurze Meldung im Chat. Kein Master-Eintrag. */
  private async finish(task: Task, p: Project | null): Promise<void> {
    const im = task.implement!
    const s = im.ship!
    const extra: string[] = []
    const dir = task.workspace?.path
    if (p && dir && task.workspace?.worktree && this.d.exists(dir) && !task.shipped?.removed) {
      try {
        await this.d.git.removeWorktree(p.path, dir, p.defaultBranch)
        this.d.shipped(task.id, { removed: true })
      } catch (err) {
        extra.push(`Die Arbeitskopie blieb liegen: ${err instanceof Error ? err.message : String(err)}`)
      }
    }
    try {
      await this.d.canvas.markImplemented(im.elements.map((e) => e.id), task.id)
    } catch {
      extra.push('Die Elemente ließen sich im Canvas nicht auf „umgesetzt“ setzen.')
    }
    this.patchShip(task.id, { finished: true })
    const g = im.gate?.runs.map((r) => r.label) ?? []
    const c = s.checks
    const gh = !c || c.state === 'keine' ? 'GitHub hatte keine eigenen Prüfungen' : `${c.total} Prüfung${c.total === 1 ? '' : 'en'} von GitHub grün`
    this.d.say(task, 'note', 'Master', [`Zusammengeführt in ${im.target}: ${s.prUrl ?? ''}`.trim(), `Geprüft: ${g.length ? g.join(', ') : 'keine Projektbefehle'}, Prüfung und Kritik, ${gh}.`, ...extra].join('\n'))
  }
}
