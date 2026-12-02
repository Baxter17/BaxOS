import { existsSync, realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Project, Task, TaskStatus } from '../shared/types'
import type { CheckCommand, CheckRun, ShipPhase, ShipState } from '../shared/implementTypes'
import { commitChecks, decide, deleteBranch, getPull, mergePull, prNumber, type FetchFn } from './github'
import { pullRequest, scrub, TARGET_BRANCH, WORK_BRANCH, type Projects } from './projects'
import { Serial } from './serial'
import { isObject, readJson, writeJson } from './store'

/*
 * LIEFERN: Branch je Chat im Projektordner und Ausliefern nach „Freigeben“.
 *
 * Arbeitsort: Jeder Chat bekommt beim ersten Projekt-Auftrag einen eigenen Branch baxos/<chat>. Ist der Projektordner
 * frei und sauber, arbeitet das Team dort (die laufende App sieht die Änderungen sofort). Belegt ihn schon ein anderer
 * Chat oder liegen dort fremde, nicht committete Änderungen, arbeitet der Chat in einer eigenen Arbeitskopie. Folgende
 * Nachrichten im selben Chat arbeiten auf demselben Branch und am selben Ort weiter, bis er ausgeliefert oder
 * verworfen ist. Die Belegung steht in chat-branches.json und übersteht einen Neustart.
 *
 * Ausliefern (Lieferung.run): sauberer Stand → origin/<branch> und origin/<ziel> holen → neuere Commits auf GitHub
 * übernehmen (vorwärts, sonst lokal zusammenführen) → Ziel voraus: lokal zusammenführen (vorher merge-tree, bei Konflikt
 * halt mit Dateien) → Projektprüfung → Push nach Namen → Pull Request → CI abwarten → genau den gepushten Stand
 * zusammenführen → Projektordner auf den Standard-Branch (nur vorwärts), Arbeitskopie und Branch entfernen.
 * Nie rebase, nie erzwungen. Jeder Schritt ist wiederholbar und steht im ShipState an der Aufgabe.
 */

// ── Branch je Chat ───────────────────────────────────────────────────────────

export interface ChatArbeit {
  chatId: string
  projectId: string
  branch: string
  /** Ordner, in dem der Chat arbeitet: der Projektordner oder seine eigene Arbeitskopie. */
  path: string
  worktree: boolean
  since: string
}

const isArbeit = (v: unknown): v is ChatArbeit => isObject(v) && typeof v.chatId === 'string' && typeof v.projectId === 'string' && typeof v.branch === 'string' && WORK_BRANCH.test(v.branch) && typeof v.path === 'string' && typeof v.worktree === 'boolean'

export const samePath = (a: string, b: string): boolean => {
  const real = (p: string): string => {
    try {
      return realpathSync.native(p)
    } catch {
      return resolve(p)
    }
  }
  const x = real(a)
  const y = real(b)
  return process.platform === 'win32' ? x.toLowerCase() === y.toLowerCase() : x === y
}

/** Welcher Chat arbeitet auf welchem Branch und wo. Ohne Datei nur im Speicher (Tests). */
export class ChatArbeitStore {
  private list: ChatArbeit[]
  /** Arbeitsort-Wahl je Projekt nacheinander, damit zwei Chats den Ordner nie gleichzeitig nehmen. */
  readonly serial = new Serial()

  constructor(private readonly file?: string) {
    const raw = file ? readJson<unknown[]>(file, [], { valid: (v): v is unknown[] => Array.isArray(v) }) : []
    this.list = raw.filter(isArbeit)
  }

  private save(): void {
    if (this.file) writeJson(this.file, this.list)
  }

  all(): ChatArbeit[] {
    return this.list.map((a) => ({ ...a }))
  }

  get(chatId: string | undefined, projectId?: string): ChatArbeit | null {
    const a = chatId ? this.list.find((x) => x.chatId === chatId && (!projectId || x.projectId === projectId)) : undefined
    return a ? { ...a } : null
  }

  set(a: ChatArbeit): void {
    this.list = [...this.list.filter((x) => x.chatId !== a.chatId), { ...a }]
    this.save()
  }

  remove(chatId: string): void {
    const n = this.list.length
    this.list = this.list.filter((x) => x.chatId !== chatId)
    if (this.list.length !== n) this.save()
  }

  /** Chat, der den Projektordner belegt. Belegungen verschwundener Chats zählen nicht. */
  holder(projectId: string, chatExists: (chatId: string) => boolean = () => true): ChatArbeit | null {
    const a = this.list.find((x) => x.projectId === projectId && !x.worktree && chatExists(x.chatId))
    return a ? { ...a } : null
  }

  /** Chat, der auf diesem Branch arbeitet. */
  byBranch(projectId: string, branch: string): ChatArbeit | null {
    const a = this.list.find((x) => x.projectId === projectId && x.branch === branch)
    return a ? { ...a } : null
  }
}

/** Branch-Name für einen Chat: baxos/<titel-kurz>-<kennung>, in ASCII, frei gewählt (taken = schon vergeben). */
export function chatBranchName(chatId: string, title: string, taken: (branch: string) => boolean): string {
  const lang = title
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  // Höchstens 28 Zeichen, nur ganze Wörter.
  const slug = lang.length <= 28 ? lang : lang[28] === '-' ? lang.slice(0, 28) : lang.slice(0, 28).replace(/-[^-]*$/, '') || lang.slice(0, 28)
  const tail = chatId.toLowerCase().replace(/[^a-z0-9]/g, '').slice(-4) || 'chat'
  const base = `baxos/${slug && slug !== tail ? `${slug}-` : ''}${tail}`
  for (let n = 1; n < 100; n++) {
    const b = n === 1 ? base : `${base}-${n}`
    if (!taken(b)) return b
  }
  return `${base}-${Date.now().toString(36)}`
}

export interface OrtDeps {
  git: Projects
  store: ChatArbeitStore
  token(): string | undefined
  /** Ordner für Arbeitskopien, z. B. ~/BaxOS/worktrees. */
  worktrees: string
  /** Gibt es den Chat noch? Belegungen gelöschter Chats halten den Ordner nicht. */
  chatExists(chatId: string): boolean
  /** Titel des Chats für den Branch-Namen (Standardtitel: der Auftrag). */
  chatTitle?(chatId: string): string | undefined
  now?(): string
}

export interface ChatOrt {
  projectId: string
  project: string
  branch: string
  path: string
  worktree: boolean
  chat: true
  /** Stand des Branchs beim Start der Aufgabe: was danach dazukam, hat diese Aufgabe gemacht. */
  start?: string
  note?: string
}

const anz = (n: number, eins: string, viele: string): string => (n === 1 ? `1 ${eins}` : `${n} ${viele}`)

/**
 * Arbeitsort für eine Aufgabe eines Chats: derselbe Branch und Ort wie bei den Aufgaben davor, sonst ein neuer Branch,
 * im Projektordner, wenn er frei und sauber ist, sonst in einer eigenen Arbeitskopie. Nie auf dem Standard-Branch und
 * nie auf dem Branch eines anderen Chats; fremde, nicht committete Änderungen im Ordner bleiben unberührt.
 */
export function chatArbeitsort(d: OrtDeps, o: { project: Pick<Project, 'id' | 'name' | 'path' | 'defaultBranch' | 'repo'>; chatId: string; text: string; target?: string }): Promise<ChatOrt> {
  return d.store.serial.run(resolve(o.project.path), () => ortJetzt(d, o))
}

async function ortJetzt(d: OrtDeps, o: { project: Pick<Project, 'id' | 'name' | 'path' | 'defaultBranch' | 'repo'>; chatId: string; text: string; target?: string }): Promise<ChatOrt> {
  const p = o.project
  const git = d.git
  const now = d.now?.() ?? new Date().toISOString()
  const ort = async (branch: string, path: string, worktree: boolean, note: string): Promise<ChatOrt> => {
    d.store.set({ chatId: o.chatId, projectId: p.id, branch, path, worktree, since: d.store.get(o.chatId, p.id)?.since ?? now })
    const start = await git.rev(p.path, `refs/heads/${branch}`)
    return { projectId: p.id, project: p.name, branch, path, worktree, chat: true, ...(start ? { start } : {}), ...(note ? { note } : {}) }
  }

  // Folgeaufgabe: weiter auf dem Branch des Chats.
  const known = d.store.get(o.chatId, p.id)
  if (known && (await git.rev(p.path, `refs/heads/${known.branch}`))) {
    const at = await git.checkedOut(p.path, known.branch)
    if (at) return samePath(at, p.path) ? ort(known.branch, p.path, false, `Weiter auf ${known.branch} im Projektordner.`) : ort(known.branch, at, true, `Weiter auf ${known.branch} in der Arbeitskopie dieses Chats.`)
    if (known.worktree) {
      const w = await git.chatWorktree(p.path, known.branch, d.worktrees)
      return ort(known.branch, w.path, true, `Weiter auf ${known.branch} in der Arbeitskopie dieses Chats.`)
    }
    const st = await git.status(p.path)
    if (st.clean) {
      await git.switchBranch(p.path, known.branch)
      return ort(known.branch, p.path, false, `Der Projektordner stand auf ${st.branch || 'einem anderen Stand'}. BaxOS hat wieder auf ${known.branch} gewechselt, den Branch dieses Chats.`)
    }
    // Du arbeitest im Ordner gerade auf einem anderen Branch: der Chat zieht mit seinem Branch in eine Arbeitskopie.
    const w = await git.chatWorktree(p.path, known.branch, d.worktrees)
    return ort(known.branch, w.path, true, `Im Projektordner ist gerade ${st.branch || 'ein anderer Stand'} ausgecheckt, mit ${anz(st.dirty, 'offenen Änderung', 'offenen Änderungen')}. Dieser Chat arbeitet deshalb in einer eigenen Arbeitskopie weiter, auf ${known.branch}.`)
  }
  if (known) d.store.remove(o.chatId)

  // Neuer Branch vom Stand auf GitHub (Zielzweig), außer der lokale Zielzweig hat eigene Commits.
  const target = o.target && TARGET_BRANCH.test(o.target) ? o.target : p.defaultBranch
  const notes: string[] = []
  if (p.repo) {
    try {
      await git.fetchTarget(p.path, target, d.token())
    } catch (err) {
      notes.push(`GitHub war nicht erreichbar (${err instanceof Error ? err.message : String(err)}). Der Branch startet vom Stand auf diesem Rechner.`)
    }
  }
  const remote = TARGET_BRANCH.test(target) ? await git.rev(p.path, `refs/remotes/origin/${target}`) : null
  const local = TARGET_BRANCH.test(target) ? await git.rev(p.path, `refs/heads/${target}`) : null
  let base = 'HEAD'
  if (remote && (!local || (await git.contains(p.path, local, remote)))) base = `refs/remotes/origin/${target}`
  else if (local) {
    base = `refs/heads/${target}`
    if (remote) notes.push(`Dein lokales ${target} hat Commits, die nicht auf GitHub sind. Der Branch startet von deinem lokalen ${target}.`)
  }
  const branches = new Set(await git.branchNames(p.path))
  const title = d.chatTitle?.(o.chatId)?.trim() || o.text.split('\n')[0]
  const branch = chatBranchName(o.chatId, title, (b) => branches.has(b) || d.store.all().some((a) => a.branch === b && a.projectId === p.id))

  let holder = d.store.holder(p.id, d.chatExists)
  // Eine Belegung ohne Branch (von Hand gelöscht) hält den Ordner nicht mehr.
  if (holder && !(await git.rev(p.path, `refs/heads/${holder.branch}`))) {
    d.store.remove(holder.chatId)
    holder = null
  }
  const st = await git.status(p.path)
  if (!holder && st.clean) {
    await git.startChatBranch(p.path, branch, base)
    return ort(branch, p.path, false, [`Arbeits-Branch ${branch} im Projektordner, vom Stand ${base.startsWith('refs/remotes/') ? `auf GitHub (${target})` : `von ${base.replace(/^refs\/heads\//, '')}`}. Folgende Nachrichten in diesem Chat arbeiten darauf weiter.`, ...notes].join(' '))
  }
  const w = await git.chatWorktree(p.path, branch, d.worktrees, base)
  // Ein Satz im Chat: warum nicht im Ordner, wo stattdessen, was das für die laufende App heißt.
  const why = holder ? 'Im Projektordner arbeitet gerade ein anderer Chat' : `Im Projektordner ${st.dirty === 1 ? 'ist 1 Änderung' : `sind ${st.dirty} Änderungen`} auf ${st.branch || 'dem aktuellen Stand'} nicht committet, die BaxOS nicht anfasst`
  return ort(branch, w.path, true, [`${why}: dieser Chat arbeitet deshalb in einer eigenen Arbeitskopie auf ${branch}, deine laufende App sieht seine Änderungen erst nach dem Zusammenführen.`, ...notes].join(' '))
}

/**
 * Vor jeder Ausführung: Steht der Ordner des Chats noch auf seinem Branch? Sauber zurückwechseln geht, mit offenen
 * Änderungen auf einem anderen Branch hält die Aufgabe an (Fehler mit „Erneut versuchen“). Gibt einen Hinweis zurück.
 */
export async function aufChatBranch(git: Projects, ws: Task['workspace']): Promise<string> {
  if (!ws?.chat || !ws.path) return ''
  if (!existsSync(ws.path)) throw new Error(`Der Arbeitsordner dieses Chats (${ws.path}) fehlt.`)
  const st = await git.status(ws.path)
  if (st.branch === ws.branch) return ''
  const wo = ws.worktree ? 'In der Arbeitskopie' : 'Im Projektordner'
  if (!st.clean) throw new Error(`${wo} ist ${st.branch || 'ein anderer Stand'} ausgecheckt, mit offenen Änderungen. BaxOS arbeitet nur auf ${ws.branch}. Wechsle zurück oder committe deine Änderungen, dann „Erneut versuchen“.`)
  if (!(await git.rev(ws.path, `refs/heads/${ws.branch}`))) throw new Error(`Den Branch ${ws.branch} gibt es nicht mehr. Starte die Aufgabe neu.`)
  await git.switchBranch(ws.path, ws.branch)
  return `${wo} war ${st.branch || 'ein anderer Stand'} ausgecheckt. BaxOS hat wieder auf ${ws.branch} gewechselt.`
}

// ── Sperre: wer arbeitet noch auf dem Branch ─────────────────────────────────

/** Status, in denen eine Aufgabe den Branch noch verändern kann (oder gleich wieder wird). */
export const AM_BRANCH: TaskStatus[] = ['planung', 'ausfuehrung', 'pruefung', 'nachbessern', 'cloud', 'wartet', 'angehalten']

const gleicherBranch = (a: Task, b: Task): boolean => !!a.workspace && !!b.workspace && a.workspace.projectId === b.workspace.projectId && a.workspace.branch === b.workspace.branch

/**
 * Darf der Branch dieser Aufgabe jetzt ausgeliefert werden? '' = ja. Gesperrt nur, solange das Team auf dem Branch
 * wirklich arbeitet (planen, ausführen, prüfen) oder eine Aufgabe dort angehalten ist oder wartet. Der
 * Gedächtnis-Pfleger nach der Freigabe sperrt nicht: die Aufgabe steht dann schon auf „freigegeben“.
 */
export function lieferSperre(task: Task, all: Task[]): string {
  if (['planung', 'ausfuehrung', 'pruefung', 'nachbessern', 'cloud'].includes(task.status)) return 'Das Team arbeitet noch an dieser Aufgabe.'
  const andere = all.find((t) => t.id !== task.id && gleicherBranch(t, task) && AM_BRANCH.includes(t.status))
  if (!andere) return ''
  const was = `„${andere.text.split('\n')[0].slice(0, 60)}“`
  if (andere.status === 'angehalten') return `Auf ${task.workspace!.branch} ist ${was} angehalten. Setz sie fort oder verwirf sie, dann gib frei.`
  if (andere.status === 'wartet') return `Auf ${task.workspace!.branch} wartet ${was} noch auf ein anderes Team. Gib frei, wenn sie fertig ist.`
  return `Das Team arbeitet auf ${task.workspace!.branch} gerade an ${was}. Freigeben geht, sobald es damit fertig ist.`
}

/** Aufgaben, deren Ergebnis mit diesem Branch ausgeliefert wurde (gleiches Projekt, gleicher Branch). */
export function mitGeliefert(task: Task, all: Task[]): Task[] {
  return all.filter((t) => t.id !== task.id && gleicherBranch(t, task) && t.status === 'freigegeben' && !t.shipped?.merged)
}

// ── Ausliefern ───────────────────────────────────────────────────────────────

export interface Limits {
  /** Abstand zwischen zwei Abfragen bei GitHub. */
  intervalMs: number
  /** So lange wird gewartet, ob nach dem Push noch Prüfungen starten. */
  graceMs: number
  /** Höchstens so lange wird auf Prüfungen und Zusammenführbarkeit gewartet. */
  timeoutMs: number
}
export const LIMITS: Limits = { intervalMs: 30_000, graceMs: 90_000, timeoutMs: 45 * 60_000 }
/** So oft beginnt der Ablauf nach einem neuen Stand auf GitHub (Push abgelehnt, „Update branch“, Ziel weiter) von vorn. */
export const MAX_RUNDEN = 3

export interface LieferDeps {
  git: Projects
  token(): string | undefined
  fetch: FetchFn
  /** Prüfbefehle des Projekts starten (projectChecks.ts). */
  runChecks?(dir: string, commands: CheckCommand[]): Promise<CheckRun[]>
  /** Ordner für vorübergehende Arbeitskopien (Zusammenführen, wenn der Branch nirgends ausgecheckt ist). */
  tempRoot: string
  now?(): number
  sleep?(ms: number): Promise<void>
  limits?: Limits
}

export interface LieferZiel {
  repo: string
  /** Projektordner mit dem gemeinsamen .git. */
  projectPath: string
  branch: string
  /** Zielzweig des Pull Requests. */
  target: string
  defaultBranch: string
  title: string
  body: string
  bis: 'push' | 'pr' | 'merge'
  /** Prüfbefehle vor dem Push. Fehlen sie, prüft nur GitHub. */
  checks?: CheckCommand[]
  /** Stand, den die Projektprüfung schon grün gesehen hat (Umsetzung). Dann laufen die Befehle nur nach einem Zusammenführen. */
  geprueft?: string
  mergeArt?: () => Promise<'merge' | 'squash' | 'rebase'>
}

/** Gespeicherter Stand des Ablaufs an der Aufgabe: lesen, ändern, Zeile im Chat. */
export interface LieferStand {
  get(): ShipState | undefined
  set(patch: Partial<ShipState>): void
  say(text: string): void
}

export type LieferHalt = { ok: false; phase: Exclude<ShipPhase, 'fertig' | 'offen'>; art: NonNullable<ShipState['art']>; grund: string; dateien?: string[]; gegen?: string }
export type LieferErgebnis = { ok: true; merged: boolean; prUrl?: string; nr?: number; sha?: string; entfernt: boolean; hinweise: string[] } | LieferHalt

const liste = (files: string[]): string => `${files.slice(0, 5).join(', ')}${files.length > 5 ? ` und ${files.length - 5} weiteren` : ''}`

export class Lieferung {
  constructor(private readonly d: LieferDeps) {}

  private now(): number {
    return this.d.now ? this.d.now() : Date.now()
  }
  private sleep(ms: number): Promise<void> {
    return this.d.sleep ? this.d.sleep(ms) : new Promise((r) => setTimeout(r, ms))
  }
  private get limits(): Limits {
    return this.d.limits ?? LIMITS
  }

  /** Läuft ab dem gespeicherten Schritt bis zum Ende oder zum ersten Halt. Fehler werden zum Halt mit Grund. */
  async run(z: LieferZiel, st: LieferStand): Promise<LieferErgebnis> {
    try {
      return await this.schritte(z, st)
    } catch (err) {
      const s = st.get()
      const phase = !s || s.phase === 'offen' || s.phase === 'fertig' ? 'pruefen' : s.phase
      return this.halt(st, phase, 'offen', scrub(err instanceof Error ? err.message : String(err), this.d.token()))
    }
  }

  private halt(st: LieferStand, phase: LieferHalt['phase'], art: LieferHalt['art'], grund: string, dateien?: string[], gegen?: string): LieferHalt {
    st.set({ phase: 'offen', stoppedAt: phase, reason: grund, art, dateien, gegen })
    return { ok: false, phase, art, grund, ...(dateien?.length ? { dateien } : {}), ...(gegen ? { gegen } : {}) }
  }

  /** Neue Runde ab „prüfen“, wenn auf GitHub ein neuer Stand liegt. false = keine Runde mehr übrig. */
  private nochmal(st: LieferStand, text: string): boolean {
    const runden = st.get()?.runden ?? 0
    if (runden >= MAX_RUNDEN) return false
    st.set({ phase: 'pruefen', runden: runden + 1 })
    st.say(text)
    return true
  }

  private async schritte(z: LieferZiel, st: LieferStand): Promise<LieferErgebnis> {
    const git = this.d.git
    const token = this.d.token()
    const P = z.projectPath
    const lokal = `refs/heads/${z.branch}`
    const fern = `refs/remotes/origin/${z.branch}`
    const ziel = `refs/remotes/origin/${z.target}`
    if (!WORK_BRANCH.test(z.branch)) return this.halt(st, 'pruefen', 'offen', `${z.branch} ist kein Arbeits-Branch von BaxOS. Ausgeliefert werden nur baxos/…-Branches.`)
    if (!TARGET_BRANCH.test(z.target)) return this.halt(st, 'pruefen', 'offen', 'Ungültiger Zielzweig.')
    let fernDa = false
    for (;;) {
      const s = st.get() ?? { phase: 'pruefen' as const, at: '' }
      if (s.phase === 'offen') return { ok: false, phase: s.stoppedAt ?? 'pruefen', art: s.art ?? 'offen', grund: s.reason ?? 'Angehalten.' }

      if (s.phase === 'pruefen') {
        const at = await git.checkedOut(P, z.branch)
        if (at) {
          const c = await git.status(at)
          if (!c.clean) return this.halt(st, 'pruefen', 'ungesichert', `${samePath(at, P) ? 'Im Projektordner' : 'In der Arbeitskopie'} ${c.dirty === 1 ? 'ist 1 Änderung' : `sind ${c.dirty} Änderungen`} auf ${z.branch} nicht committet. Sie wären nicht dabei. Lass sie committen oder verwirf sie, dann noch einmal.`)
        }
        if (!(await git.rev(P, lokal))) return this.halt(st, 'pruefen', 'offen', `Den Branch ${z.branch} gibt es hier nicht mehr.`)
        fernDa = (await git.fetchForShip(P, z.branch, z.target, token)).remote
        let zusammengefuehrt = false
        if (fernDa) {
          const r = (await git.rev(P, fern))!
          const l = (await git.rev(P, lokal))!
          if (r !== l && (await git.contains(P, l, r))) {
            // GitHub ist weiter (etwa „Update branch“ oder ein Push vom Cloud-Server): vorwärts übernehmen.
            if (at) await git.mergeInto(at, fern, { ff: true })
            else await git.moveBranch(P, z.branch, r, l)
            zusammengefuehrt = true
            st.say(`Auf GitHub lagen neuere Commits auf ${z.branch}. BaxOS hat sie übernommen.`)
          } else if (r !== l && !(await git.contains(P, r, l))) {
            const files = await git.mergeTree(P, lokal, fern)
            if (files.length) return this.halt(st, 'pruefen', 'konflikt', `${z.branch} hat auf GitHub andere Commits als hier, mit Konflikt in ${liste(files)}.`, files, `origin/${z.branch}`)
            await this.mitCheckout(z, at, (dir) => git.mergeInto(dir, fern, { message: `Stand von GitHub in ${z.branch} übernommen` }))
            zusammengefuehrt = true
            st.say(`Auf GitHub und hier lagen verschiedene Commits auf ${z.branch}. BaxOS hat sie hier zusammengeführt, ohne Konflikt.`)
          }
        }
        if (!(await git.contains(P, ziel, lokal))) {
          const files = await git.mergeTree(P, lokal, ziel)
          if (files.length) return this.halt(st, 'pruefen', 'konflikt', `Konflikt mit ${z.target} in ${liste(files)}.`, files, `origin/${z.target}`)
          await this.mitCheckout(z, at, (dir) => git.mergeInto(dir, ziel, { message: `${z.target} in ${z.branch} zusammengeführt` }))
          zusammengefuehrt = true
          st.say(`${z.target} war weiter. BaxOS hat es hier in ${z.branch} zusammengeführt, ohne Konflikt.`)
        }
        const head = (await git.rev(P, lokal))!
        if (z.checks?.length && this.d.runChecks && (zusammengefuehrt || z.geprueft !== head)) {
          const runs = await this.mitCheckout(z, at, (dir) => this.d.runChecks!(dir, z.checks!))
          const rot = runs.filter((r) => !r.ok)
          if (rot.length) return this.halt(st, 'pruefen', 'rot', `Projektprüfung rot: ${rot.map((r) => `„${r.label}“ ${r.timedOut ? 'nach der Frist abgebrochen' : `endet mit Code ${r.code}`}`).join(', ')}.${rot[0].tail ? ` Ende der Ausgabe:\n${rot[0].tail.slice(-800)}` : ''}`, rot.map((r) => r.label))
          st.say(`Projektprüfung grün: ${runs.map((r) => r.label).join(', ')}.`)
        }
        if (await git.contains(P, lokal, ziel)) {
          // Alles schon in Ziel enthalten (etwa von Hand zusammengeführt): nichts zu pushen, nur aufräumen.
          st.say(`Alles auf ${z.branch} ist schon in ${z.target}.`)
          st.set({ phase: z.bis === 'merge' ? 'fertig' : 'pr', sha: head })
          if (z.bis !== 'merge') return { ok: true, merged: false, sha: head, entfernt: false, hinweise: [] }
          continue
        }
        st.set({ phase: 'push', sha: head })
        continue
      }

      if (s.phase === 'push') {
        const head = (await git.rev(P, lokal))!
        if (!fernDa) fernDa = !!(await git.rev(P, fern))
        if ((fernDa ? await git.rev(P, fern) : null) !== head) {
          const r = await git.pushBranch(P, z.branch, token, z.defaultBranch)
          if (r === 'abgelehnt') {
            if (this.nochmal(st, `Auf GitHub kam inzwischen etwas auf ${z.branch} dazu. BaxOS holt es und versucht es noch einmal, ohne Zwang.`)) continue
            return this.halt(st, 'push', 'offen', `GitHub nimmt den Push nicht an, weil ${z.branch} dort immer wieder neuer ist. BaxOS pusht nie erzwungen.`)
          }
          if (r !== 'ok') return this.halt(st, 'push', 'offen', r.fehler)
          st.say(`Gepusht: ${z.branch}.`)
        } else st.say(`${z.branch} ist auf GitHub schon auf diesem Stand.`)
        st.set({ phase: 'pr', sha: head })
        if (z.bis === 'push') return { ok: true, merged: false, sha: head, entfernt: false, hinweise: [] }
        continue
      }

      if (s.phase === 'pr') {
        if (!token) return this.halt(st, 'pr', 'offen', 'Für den Pull Request fehlt das GitHub-Token. Trag es unter Verbindungen ein.')
        let url = s.prUrl
        let nr = s.prNumber
        if (nr) {
          const pull = await getPull(z.repo, token, nr, this.d.fetch)
          if (pull.merged) {
            st.set({ phase: 'fertig' })
            continue
          }
          if (pull.state === 'closed') url = nr = undefined
        }
        const neu = !nr
        if (!nr) {
          url = await pullRequest(z.repo, token, z.branch, z.target, z.title, z.body, this.d.fetch)
          nr = prNumber(url) ?? undefined
          if (!nr) return this.halt(st, 'pr', 'offen', 'GitHub hat keine Adresse für den Pull Request geliefert.')
        }
        st.set({ prUrl: url, prNumber: nr })
        if (z.bis === 'pr') return { ok: true, merged: false, prUrl: url, nr, sha: s.sha, entfernt: false, hinweise: [] }
        st.set({ phase: 'warten', waitSince: new Date(this.now()).toISOString() })
        st.say(`${neu ? 'Pull Request angelegt' : `Pull Request #${nr}`}: ${url}\nBaxOS wartet auf die Prüfungen von GitHub.`)
        continue
      }

      if (s.phase === 'warten') {
        if (!token) return this.halt(st, 'warten', 'offen', 'Für das Zusammenführen fehlt das GitHub-Token. Trag es unter Verbindungen ein.')
        if (!s.sha || !s.prNumber) return this.halt(st, 'warten', 'offen', 'Der gepushte Stand ist unbekannt.')
        const checks = await commitChecks(z.repo, token, s.sha, this.d.fetch)
        const pull = await getPull(z.repo, token, s.prNumber, this.d.fetch)
        st.set({ checks })
        if (pull.merged) {
          st.set({ phase: 'fertig' })
          continue
        }
        if (pull.state === 'open' && pull.headSha && pull.headSha !== s.sha) {
          if (this.nochmal(st, `Auf GitHub liegt ein neuerer Stand auf ${z.branch} (etwa von „Update branch“). BaxOS holt ihn, führt hier zusammen und prüft neu.`)) continue
        } else if (pull.state === 'open' && checks.state !== 'rot' && (pull.mergeableState === 'behind' || pull.mergeableState === 'dirty' || pull.mergeable === false)) {
          if (this.nochmal(st, `${z.target} ist inzwischen weiter. BaxOS holt den Stand und führt ihn hier zusammen.`)) continue
        }
        const waited = this.now() - Date.parse(s.waitSince ?? new Date(this.now()).toISOString())
        const d = decide(pull, checks, s.sha, waited, this.limits)
        if (d.next === 'warten') {
          await this.sleep(this.limits.intervalMs)
          continue
        }
        if (d.next === 'offen') return this.halt(st, 'warten', checks.state === 'rot' ? 'rot' : 'offen', d.reason, checks.state === 'rot' ? checks.failed : undefined)
        st.set({ phase: d.next === 'fertig' ? 'fertig' : 'zusammenfuehren' })
        continue
      }

      if (s.phase === 'zusammenfuehren') {
        if (!token) return this.halt(st, 'zusammenfuehren', 'offen', 'Für das Zusammenführen fehlt das GitHub-Token. Trag es unter Verbindungen ein.')
        if (!s.sha || !s.prNumber) return this.halt(st, 'zusammenfuehren', 'offen', 'Der gepushte Stand ist unbekannt.')
        // Erst nachsehen: nach einem Neustart kann es schon geschehen sein.
        const pull = await getPull(z.repo, token, s.prNumber, this.d.fetch)
        if (pull.merged) {
          st.set({ phase: 'fertig' })
          continue
        }
        if (pull.state === 'closed') return this.halt(st, 'zusammenfuehren', 'offen', 'Der Pull Request wurde geschlossen.')
        if (pull.headSha && pull.headSha !== s.sha) {
          if (this.nochmal(st, `Auf GitHub liegt ein neuerer Stand auf ${z.branch}. BaxOS holt ihn und prüft neu.`)) continue
          return this.halt(st, 'zusammenfuehren', 'offen', 'Auf dem Branch liegt auf GitHub immer wieder ein neuerer Stand. BaxOS führt nur zusammen, was es selbst geprüft hat.')
        }
        const art = z.mergeArt ? await z.mergeArt().catch(() => 'merge' as const) : 'merge'
        const r = await mergePull(z.repo, token, s.prNumber, s.sha, `${z.title.slice(0, 120)} (#${s.prNumber})`, this.d.fetch, art)
        if (!r.merged) {
          if (r.status === 409 && this.nochmal(st, `Auf ${z.branch} kam auf GitHub etwas dazu. BaxOS holt es und prüft neu.`)) continue
          return this.halt(st, 'zusammenfuehren', 'offen', r.reason)
        }
        st.set({ phase: 'fertig', mergedSha: r.sha })
        continue
      }

      if (s.phase === 'fertig') return this.aufraeumen(z, s)
      return this.halt(st, 'pruefen', 'offen', 'Unbekannter Schritt.')
    }
  }

  /**
   * Führt fn dort aus, wo der Branch ausgecheckt ist. Ist er nirgends ausgecheckt, in einer vorübergehenden
   * Arbeitskopie, die danach wieder verschwindet (der Branch und seine Commits bleiben).
   */
  private async mitCheckout<T>(z: LieferZiel, at: string | null, fn: (dir: string) => Promise<T>): Promise<T> {
    if (at) return fn(at)
    const w = await this.d.git.chatWorktree(z.projectPath, z.branch, this.d.tempRoot)
    try {
      return await fn(w.path)
    } finally {
      if (w.created) await this.d.git.removeWorktree(z.projectPath, w.path, z.defaultBranch, true).catch(() => {})
    }
  }

  /** Nach dem Zusammenführen: Ordner auf den Standard-Branch (nur vorwärts), Arbeitskopie und Branch entfernen. */
  private async aufraeumen(z: LieferZiel, s: ShipState): Promise<LieferErgebnis> {
    const git = this.d.git
    const P = z.projectPath
    const hinweise: string[] = []
    const token = this.d.token()
    const at = await git.checkedOut(P, z.branch)
    const imOrdner = !!at && samePath(at, P)
    const h = await git.syncDefault(P, z.defaultBranch, token, { wechseln: imOrdner, nurVon: z.branch }).catch((e: unknown) => `Den lokalen Stand konnte BaxOS nicht nachziehen (${e instanceof Error ? e.message.slice(0, 160) : 'Fehler'}).`)
    if (h) hinweise.push(h)
    else if (imOrdner && (await git.status(P)).branch === z.defaultBranch) hinweise.push(`Der Projektordner steht wieder auf ${z.defaultBranch}, mit dem neuen Stand.`)
    let entfernt = false
    const lokal = await git.rev(P, `refs/heads/${z.branch}`)
    if (at && !imOrdner && existsSync(at)) {
      const c = await git.status(at).catch(() => null)
      if (c?.clean && c.branch === z.branch && lokal === s.sha) {
        try {
          await git.removeWorktree(P, at, z.defaultBranch, true)
          entfernt = true
        } catch (err) {
          hinweise.push(`Die Arbeitskopie blieb liegen: ${err instanceof Error ? err.message : String(err)}`)
        }
      } else hinweise.push(`Die Arbeitskopie ${at} bleibt, weil darin noch etwas offen ist.`)
    }
    if (lokal && s.sha && lokal === s.sha) {
      if (await git.removeBranch(P, z.branch, s.sha)) hinweise.push(`Branch ${z.branch} entfernt.`)
    } else if (lokal && s.sha && lokal !== s.sha) hinweise.push(`Auf ${z.branch} liegen hier neuere Commits als zusammengeführt. Der Branch bleibt.`)
    if (token && s.sha) await deleteBranch(z.repo, token, z.branch, s.sha, this.d.fetch).catch(() => 'fehler')
    return { ok: true, merged: true, prUrl: s.prUrl, nr: s.prNumber, sha: s.sha, entfernt, hinweise }
  }
}

// ── Aufräumen alter Arbeitskopien ────────────────────────────────────────────

/**
 * Einmal aufräumen: Arbeitskopien und lokale Branches baxos/…, deren Stand schon im Standard-Branch auf GitHub liegt
 * (oder genau so gepusht und als zusammengeführt bekannt ist). Nichts mit offenen Änderungen, nichts, woran ein Chat
 * gerade arbeitet, nie der Projektordner selbst.
 */
export async function aufraeumenAlt(git: Projects, p: { path: string; defaultBranch: string; repo?: string }, o: { token?: string; inArbeit: Set<string>; gemerged?: Set<string> }): Promise<{ kopien: number; branches: number; behalten: string[] }> {
  const out = { kopien: 0, branches: 0, behalten: [] as string[] }
  if (p.repo) await git.fetchTarget(p.path, p.defaultBranch, o.token).catch(() => {})
  const ziel = (await git.rev(p.path, `refs/remotes/origin/${p.defaultBranch}`)) ? `refs/remotes/origin/${p.defaultBranch}` : `refs/heads/${p.defaultBranch}`
  for (const b of await git.workBranches(p.path)) {
    if (o.inArbeit.has(b.branch)) continue
    const drin = await git.contains(p.path, b.sha, ziel)
    const bekannt = !!o.gemerged?.has(b.branch) && (await git.rev(p.path, `refs/remotes/origin/${b.branch}`)) === b.sha
    if (!drin && !bekannt) continue
    if (b.at) {
      if (samePath(b.at, p.path)) continue
      const c = await git.status(b.at).catch(() => null)
      if (!c?.clean) {
        out.behalten.push(b.at)
        continue
      }
      try {
        await git.removeWorktree(p.path, b.at, p.defaultBranch, true)
        out.kopien++
      } catch {
        out.behalten.push(b.at)
        continue
      }
    }
    if (await git.removeBranch(p.path, b.branch, b.sha)) out.branches++
  }
  return out
}
