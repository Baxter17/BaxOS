import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { AttentionItem, Project, Task } from '../src/shared/types'
import type { CheckRun, ImplementState } from '../src/shared/implementTypes'
import { gitRunner, Projects, type Runner } from '../src/main/projects'
import { Implementer, type CanvasPort, type ImplementDeps } from '../src/main/implement'
import type { FetchFn } from '../src/main/github'

const TOKEN = 'ghp_UMSETZUNGTOKEN0123456789'
const REPO = 'baxter17/app'
const PR_URL = 'https://github.com/baxter17/app/pull/7'
const tmp = (): string => mkdtempSync(join(tmpdir(), 'baxos-um-'))
const git = (cwd: string, ...args: string[]): string => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=t@example.com', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', HOME: cwd } }).trim()

/** Echtes Git, https://github.com/baxter17/app.git zeigt auf ein lokales Bare-Repo. Alle Aufrufe werden mitgeschrieben. */
function redirected(bare: string, seen: { args: string[]; env: NodeJS.ProcessEnv }[]): Runner {
  const real = gitRunner()
  return (args, opts) => {
    const env: NodeJS.ProcessEnv = { ...opts.env, HOME: tmpdir(), GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 't@example.com' }
    const n = Number(env.GIT_CONFIG_COUNT ?? '0')
    env.GIT_CONFIG_COUNT = String(n + 1)
    env[`GIT_CONFIG_KEY_${n}`] = `url.${bare}.insteadOf`
    env[`GIT_CONFIG_VALUE_${n}`] = `https://github.com/${REPO}.git`
    seen.push({ args, env: opts.env ?? {} })
    return real(args, { ...opts, env })
  }
}

/** Schein-GitHub: Pull Requests, Prüfungen und Zusammenführen, Antworten je Aufruf einstellbar. */
class FakeGitHub {
  calls: { method: string; url: string; body?: string; auth: string }[] = []
  created = 0
  merges = 0
  merged = false
  /** Antworten auf die Check-Läufe nacheinander, die letzte wiederholt sich. */
  checks: { runs: unknown[]; statuses?: unknown[] }[] = [{ runs: [{ name: 'test', status: 'completed', conclusion: 'success' }] }]
  pull: { mergeable: boolean | null; mergeable_state: string; state?: string } = { mergeable: true, mergeable_state: 'clean' }
  mergeAnswer: { status: number; json: unknown } | null = null
  constructor(private readonly head: () => string) {}
  fetch: FetchFn = async (url, init) => {
    const path = url.replace('https://api.github.com', '')
    this.calls.push({ method: init.method, url, body: init.body, auth: init.headers.Authorization })
    const ok = (status: number, json: unknown): Awaited<ReturnType<FetchFn>> => ({ ok: status < 300, status, json: async () => json })
    if (init.method === 'POST' && path === `/repos/${REPO}/pulls`) {
      this.created++
      return this.created === 1 ? ok(201, { html_url: PR_URL }) : ok(422, { message: 'Validation Failed', errors: [{ message: 'A pull request already exists' }] })
    }
    if (init.method === 'GET' && path.startsWith(`/repos/${REPO}/pulls?head=`)) return ok(200, [{ html_url: PR_URL }])
    if (init.method === 'GET' && path === `/repos/${REPO}/pulls/7`) return ok(200, { state: this.merged ? 'closed' : (this.pull.state ?? 'open'), merged: this.merged, mergeable: this.pull.mergeable, mergeable_state: this.pull.mergeable_state, head: { sha: this.head() }, html_url: PR_URL })
    if (init.method === 'GET' && /\/check-runs/.test(path)) {
      const c = this.checks.length > 1 ? this.checks.shift()! : this.checks[0]
      ;(this as { lastStatuses?: unknown[] }).lastStatuses = c.statuses ?? []
      return ok(200, { total_count: c.runs.length, check_runs: c.runs })
    }
    if (init.method === 'GET' && /\/status\?/.test(path)) return ok(200, { state: 'pending', statuses: (this as { lastStatuses?: unknown[] }).lastStatuses ?? [] })
    if (init.method === 'PUT' && path === `/repos/${REPO}/pulls/7/merge`) {
      this.merges++
      if (this.mergeAnswer) return ok(this.mergeAnswer.status, this.mergeAnswer.json)
      this.merged = true
      return ok(200, { merged: true, sha: 'f'.repeat(40), message: 'Pull Request successfully merged' })
    }
    return ok(404, { message: 'Not Found' })
  }
}

interface Env {
  impl: Implementer
  deps: ImplementDeps
  task: () => Task
  tasks: Map<string, Task>
  project: Project
  said: string[]
  items: Omit<AttentionItem, 'id' | 'at'>[]
  marked: string[][]
  seen: { args: string[]; env: NodeJS.ProcessEnv }[]
  gh: FakeGitHub
  bare: string
  base: string
  wt: { path: string; branch: string }
  clock: { t: number }
  /** Neue Instanz wie nach einem Neustart: gleicher gespeicherter Stand. */
  restart(): Implementer
}

/** Projekt mit Klon, Arbeitskopie mit einem Commit und eine fertig geprüfte Umsetzungs-Aufgabe. */
async function env(o: { merge?: boolean | undefined; consent?: boolean; result?: string; gate?: CheckRun[] | null } = {}): Promise<Env> {
  const base = tmp()
  const bare = join(base, 'origin.git')
  git(base, 'init', '--bare', '-b', 'main', bare)
  const seed = join(base, 'seed')
  git(base, 'clone', bare, seed)
  writeFileSync(join(seed, 'README.md'), '# App\n')
  writeFileSync(join(seed, 'login.dart'), 'class Login {}\n')
  git(seed, 'add', '.')
  git(seed, 'commit', '-m', 'Start')
  git(seed, 'push', 'origin', 'main')
  const seen: { args: string[]; env: NodeJS.ProcessEnv }[] = []
  const projects = new Projects({ run: redirected(bare, seen), root: join(base, 'projects') })
  const p = await projects.connectRepo(REPO, TOKEN)
  const project: Project = { ...p, id: 'p1', ...(o.consent === false ? {} : { implement: { merge: true } }) }
  const wt = await projects.ensureWorktree(project.path, '1700000000-login', join(base, 'wt'))
  writeFileSync(join(wt.path, 'login_card.dart'), 'class LoginCard {}\n')
  git(wt.path, 'add', '.')
  git(wt.path, 'commit', '-m', 'Login-Karte')
  const clock = { t: Date.parse('2026-11-22T20:00:00Z') }
  const implement: ImplementState = { elements: [{ id: 'el-login', name: 'Login-Karte' }], projectId: 'p1', merge: o.merge ?? true, target: 'main', ...(o.gate === null ? {} : { gate: { state: 'ok', round: 1, runs: o.gate ?? [{ label: 'flutter analyze', ok: true, code: 0, tail: '', ms: 5 }], problems: [], at: '' } }) }
  const t0: Task = { id: '1700000000-login', team: 'coding', text: 'Umsetzung: Login-Karte\nProjekt app, danach zusammenführen in main.', status: 'freigegeben', approval: 'pruefung', attempts: 1, tokens: 0, budget: 0, createdAt: new Date(clock.t).toISOString(), chatId: 'chat-um', result: o.result ?? 'Login-Karte gebaut.\n\nErledigt:\n- Karte mit Laden und Fehler\n\nOffen: nichts', workspace: { projectId: 'p1', project: 'app', branch: wt.branch, path: wt.path, worktree: true }, implement }
  const tasks = new Map([[t0.id, t0]])
  const projectList = [project]
  const said: string[] = []
  const items: Omit<AttentionItem, 'id' | 'at'>[] = []
  const marked: string[][] = []
  const gh = new FakeGitHub(() => {
    try {
      return git(base, '--git-dir', bare, 'rev-parse', `refs/heads/${wt.branch}`)
    } catch {
      return ''
    }
  })
  const canvas: CanvasPort = { elements: async () => [], markImplemented: async (ids) => void marked.push(ids) }
  const deps: ImplementDeps = {
    projects: () => projectList,
    updateProjects: (fn) => fn(projectList),
    git: projects,
    task: (id) => tasks.get(id) ?? null,
    tasks: () => [...tasks.values()].map((t) => JSON.parse(JSON.stringify(t)) as Task),
    setImplement: (id, im) => {
      const t = tasks.get(id)
      if (t) tasks.set(id, { ...t, implement: JSON.parse(JSON.stringify(im)) as ImplementState })
    },
    shipped: (id, patch) => {
      const t = tasks.get(id)
      if (t) tasks.set(id, { ...t, shipped: { pushed: false, ...t.shipped, ...patch } })
    },
    say: (_t, role, who, text) => void said.push(`${role}:${who}:${text}`),
    attention: (i) => void items.push(i),
    token: () => TOKEN,
    fetch: gh.fetch,
    canvas,
    openEditor: async () => 'fehlt',
    openUrl: () => {},
    runChecks: async () => [],
    scan: () => [],
    exists: existsSync,
    createChat: () => 'chat-neu',
    start: async () => {},
    busy: () => false,
    now: () => clock.t,
    sleep: async (ms) => void (clock.t += ms),
    defer: (fn) => fn(),
    limits: { intervalMs: 30_000, graceMs: 60_000, timeoutMs: 10 * 60_000 }
  }
  const impl = new Implementer(deps)
  return { impl, deps, task: () => tasks.get(t0.id)!, tasks, project, said, items, marked, seen, gh, bare, base, wt, clock, restart: () => new Implementer(deps) }
}

const pushes = (e: Env): number => e.seen.filter((s) => s.args[0] === 'push').length
const start = async (e: Env): Promise<void> => {
  e.deps.setImplement(e.task().id, { ...e.task().implement!, ship: { phase: 'pruefen', at: '' } })
  await e.impl.ship(e.task().id)
}
/** Kein Token in Argumenten, Meldungen, Master-Einträgen, gespeicherten Aufgaben oder Adressen. */
function noTokenLeak(e: Env): void {
  for (const s of e.seen) expect(s.args.join(' ')).not.toContain(TOKEN)
  for (const c of e.gh.calls) {
    expect(c.url).not.toContain(TOKEN)
    expect(c.body ?? '').not.toContain(TOKEN)
  }
  expect(JSON.stringify(e.said)).not.toContain(TOKEN)
  expect(JSON.stringify(e.items)).not.toContain(TOKEN)
  expect(JSON.stringify([...e.tasks.values()])).not.toContain(TOKEN)
  expect(git(e.project.path, 'config', '--list')).not.toContain(TOKEN)
}

describe('Push, Pull Request, Abwarten, Zusammenführen', () => {
  it('läuft durch: Push, Pull Request, wartet auf laufende Prüfungen, führt genau den Stand zusammen, räumt auf', async () => {
    const e = await env()
    e.gh.checks = [{ runs: [{ name: 'test', status: 'in_progress' }] }, { runs: [{ name: 'test', status: 'completed', conclusion: 'success' }, { name: 'analyze', status: 'completed', conclusion: 'success' }] }]
    await start(e)
    const t = e.task()
    expect(t.implement!.ship).toMatchObject({ phase: 'fertig', finished: true, prNumber: 7, prUrl: PR_URL })
    expect(git(e.base, '--git-dir', e.bare, 'branch', '--list')).toContain(e.wt.branch)
    expect(git(e.base, '--git-dir', e.bare, 'rev-parse', 'refs/heads/main')).not.toBe(t.implement!.ship!.sha)
    expect(pushes(e)).toBe(1)
    expect(e.seen.find((s) => s.args[0] === 'push')!.args).not.toContain('--force')
    expect(e.gh.created).toBe(1)
    expect(e.gh.merges).toBe(1)
    const put = e.gh.calls.find((c) => c.method === 'PUT')!
    expect(JSON.parse(put.body!).sha).toBe(t.implement!.ship!.sha)
    // Eine Runde gewartet, solange die Prüfung lief.
    expect(e.gh.calls.filter((c) => /check-runs/.test(c.url)).length).toBe(2)
    expect(t.shipped).toMatchObject({ pushed: true, prUrl: PR_URL, removed: true })
    expect(existsSync(e.wt.path)).toBe(false)
    expect(e.marked).toEqual([['el-login']])
    const last = e.said[e.said.length - 1]
    expect(last).toMatch(/Zusammengeführt in main: https:\/\/github.com\/baxter17\/app\/pull\/7/)
    expect(last).toMatch(/Geprüft: flutter analyze, Prüfung und Kritik, 2 Prüfungen von GitHub grün/)
    expect(last.split('\n').length).toBeLessThanOrEqual(3)
    expect(e.items).toEqual([])
    noTokenLeak(e)
  })

  it('rote Prüfungen: kein Zusammenführen, Pull Request bleibt offen, Master mit Link', async () => {
    const e = await env()
    e.gh.checks = [{ runs: [{ name: 'test', status: 'completed', conclusion: 'failure' }] }]
    await start(e)
    expect(e.gh.merges).toBe(0)
    expect(e.task().implement!.ship).toMatchObject({ phase: 'offen', stoppedAt: 'warten' })
    expect(e.items).toHaveLength(1)
    expect(e.items[0]).toMatchObject({ kind: 'ergebnis', title: 'Pull Request bleibt offen', chatId: 'chat-um' })
    expect(e.items[0].detail).toContain(PR_URL)
    expect(e.items[0].detail).toMatch(/rot: test/)
    // LIEFERN: rote Prüfungen bessert das Team im selben Chat nach.
    expect(e.items[0].actions.map((a) => a.id)).toEqual(['liefern:nachbessern', 'umsetzung:pr', 'umsetzung:retry'])
    expect(existsSync(e.wt.path)).toBe(true)
    expect(e.marked).toEqual([])
    noTokenLeak(e)
  })

  it('hängende Prüfungen: wartet bis zur Frist, dann offen', async () => {
    const e = await env()
    e.gh.checks = [{ runs: [{ name: 'deploy-preview', status: 'queued' }] }]
    await start(e)
    expect(e.gh.merges).toBe(0)
    expect(e.task().implement!.ship!.reason).toMatch(/nach 10 Minuten noch: deploy-preview/)
    // Abstand und Frist: 10 Minuten bei 30 Sekunden Abstand.
    expect(e.gh.calls.filter((c) => /check-runs/.test(c.url)).length).toBeGreaterThanOrEqual(20)
  })

  it('Schutzregel verlangt eine Durchsicht: offen, nichts wird umgangen', async () => {
    const e = await env()
    e.gh.pull = { mergeable: true, mergeable_state: 'blocked' }
    await start(e)
    expect(e.gh.merges).toBe(0)
    expect(e.items[0].detail).toMatch(/Durchsicht/)
    // Nach der Durchsicht: „Nochmal prüfen und zusammenführen“ führt zusammen.
    e.gh.pull = { mergeable: true, mergeable_state: 'clean' }
    e.impl.resolve({ taskId: e.task().id }, 'umsetzung:retry')
    await new Promise((r) => setTimeout(r, 300))
    for (let i = 0; i < 50 && e.task().implement!.ship!.phase !== 'fertig'; i++) await new Promise((r) => setTimeout(r, 50))
    expect(e.gh.merges).toBe(1)
    expect(pushes(e)).toBe(1)
    expect(e.gh.created).toBe(1)
  })

  it('GitHub lehnt das Zusammenführen ab (405): offen mit Grund', async () => {
    const e = await env()
    e.gh.mergeAnswer = { status: 405, json: { message: 'Merge commits are not allowed on this repository.' } }
    await start(e)
    expect(e.task().implement!.ship).toMatchObject({ phase: 'offen', stoppedAt: 'zusammenfuehren' })
    expect(e.items[0].detail).toMatch(/Merge commits are not allowed/)
  })

  it('ohne Prüfungen bei GitHub: wartet die Schonfrist ab, dann gilt die eigene Projektprüfung', async () => {
    const e = await env()
    e.gh.checks = [{ runs: [] }]
    await start(e)
    expect(e.gh.merges).toBe(1)
    expect(e.gh.calls.filter((c) => /check-runs/.test(c.url)).length).toBe(3)
    expect(e.said[e.said.length - 1]).toMatch(/GitHub hatte keine eigenen Prüfungen/)
  })

  it('Konflikt mit dem Zielzweig: nichts wird gepusht, Master meldet es', async () => {
    const e = await env()
    const other = join(e.base, 'other')
    git(e.base, 'clone', e.bare, other)
    writeFileSync(join(other, 'login_card.dart'), 'class LoginCardAndersAufMain {}\n')
    git(other, 'add', '.')
    git(other, 'commit', '-m', 'parallel auf main')
    git(other, 'push', 'origin', 'main')
    await start(e)
    expect(pushes(e)).toBe(0)
    expect(git(e.base, '--git-dir', e.bare, 'branch', '--list')).not.toContain(e.wt.branch)
    expect(e.task().implement!.ship).toMatchObject({ phase: 'offen', stoppedAt: 'pruefen' })
    expect(e.items[0]).toMatchObject({ title: 'Nicht gepusht' })
    expect(e.items[0].detail).toMatch(/Konflikt mit main in login_card.dart/)
    // LIEFERN: kein „Löse ihn auf GitHub“ mehr, das Team löst den Konflikt im selben Chat.
    expect(e.items[0].actions.map((a) => a.id)).toEqual(['liefern:konflikt', 'umsetzung:retry', 'umsetzung:ok'])
    expect(e.task().implement!.ship).toMatchObject({ art: 'konflikt', dateien: ['login_card.dart'], gegen: 'origin/main' })
    expect(e.said.join('\n')).toMatch(/Es wurde nichts gepusht/)
    noTokenLeak(e)
  })

  it('Neustart mitten im Abwarten: kein zweiter Push, kein zweiter Pull Request, genau ein Zusammenführen', async () => {
    const e = await env()
    e.gh.checks = [{ runs: [{ name: 'test', status: 'in_progress' }] }]
    // Die erste Instanz bleibt im Abwarten stehen (die App wird beendet).
    let parked = false
    e.deps.sleep = () => ((parked = true), new Promise(() => {}))
    void start(e)
    for (let i = 0; i < 100 && !parked; i++) await new Promise((r) => setTimeout(r, 30))
    expect(e.task().implement!.ship!.phase).toBe('warten')
    expect(pushes(e)).toBe(1)
    // Neustart: neuer Prozess, gespeicherter Stand, Prüfung inzwischen grün.
    e.deps.sleep = async (ms) => void (e.clock.t += ms)
    e.gh.checks = [{ runs: [{ name: 'test', status: 'completed', conclusion: 'success' }] }]
    const fresh = e.restart()
    fresh.resume()
    for (let i = 0; i < 100 && !e.task().implement!.ship!.finished; i++) await new Promise((r) => setTimeout(r, 30))
    expect(e.task().implement!.ship!.phase).toBe('fertig')
    expect(pushes(e)).toBe(1)
    expect(e.gh.created).toBe(1)
    expect(e.gh.merges).toBe(1)
    expect(e.said.some((s) => s.includes('Nach dem Neustart'))).toBe(true)
  })

  it('Neustart nach dem Zusammenführen, bevor es gespeichert war: kein zweites Zusammenführen', async () => {
    const e = await env()
    await start(e)
    expect(e.gh.merges).toBe(1)
    // Stand wie vor dem Speichern: Phase „zusammenführen“, GitHub kennt es schon als zusammengeführt.
    const s = e.task().implement!.ship!
    e.deps.setImplement(e.task().id, { ...e.task().implement!, ship: { ...s, phase: 'zusammenfuehren', finished: undefined } })
    e.restart().resume()
    for (let i = 0; i < 100 && !e.task().implement!.ship!.finished; i++) await new Promise((r) => setTimeout(r, 30))
    expect(e.gh.merges).toBe(1)
    expect(e.task().implement!.ship!.phase).toBe('fertig')
  })

  it('Einwilligung inzwischen entzogen: hält vor dem Push an', async () => {
    const e = await env()
    e.project.implement = { merge: false }
    await start(e)
    expect(pushes(e)).toBe(0)
    expect(e.task().implement!.ship!.reason).toMatch(/abgeschaltet/)
  })
})

describe('Übergabe nach bestandener Prüfung', () => {
  it('mit Einwilligung: übernimmt, kein „Ergebnis prüfen“', async () => {
    const e = await env()
    const deferred: (() => void)[] = []
    e.deps.defer = (fn) => void deferred.push(fn)
    expect(e.impl.handOff(e.task())).toBe(true)
    expect(e.task().implement!.ship!.phase).toBe('pruefen')
    expect(deferred).toHaveLength(1)
  })
  it('ohne Einwilligung des Projekts: altes Verhalten, nichts wird gepusht', async () => {
    const e = await env({ consent: false })
    expect(e.impl.handOff(e.task())).toBe(false)
    expect(e.task().implement!.ship).toBeUndefined()
    expect(e.said.join('\n')).toMatch(/abgeschaltet/)
    expect(pushes(e)).toBe(0)
  })
  it('„Nur umsetzen“ gewählt: altes Verhalten ohne Meldung', async () => {
    const e = await env({ merge: false })
    expect(e.impl.handOff(e.task())).toBe(false)
    expect(e.said).toEqual([])
  })
  it('etwas steht unter „Offen“: nicht selbst zusammenführen', async () => {
    const e = await env({ result: 'Fertig.\n\nErledigt:\n- Karte\n\nOffen:\n- Endpunkt /api/login fehlt im Backend' })
    expect(e.impl.handOff(e.task())).toBe(false)
    expect(e.said.join('\n')).toMatch(/Unter „Offen“ steht noch: Endpunkt \/api\/login fehlt/)
  })
  it('keine Prüfbefehle bekannt: nicht selbst zusammenführen', async () => {
    const e = await env()
    e.deps.setImplement(e.task().id, { ...e.task().implement!, gate: { state: 'keine', round: 1, runs: [], problems: [], at: '' } })
    expect(e.impl.handOff(e.task())).toBe(false)
  })
  it('ohne GitHub-Token: nicht selbst zusammenführen', async () => {
    const e = await env()
    e.deps.token = () => undefined
    expect(e.impl.handOff(e.task())).toBe(false)
    expect(e.said.join('\n')).toMatch(/GitHub-Token/)
  })
})

describe('Projektprüfung durch BaxOS', () => {
  const run = (label: string, ok: boolean, tail = ''): CheckRun => ({ label, ok, code: ok ? 0 : 1, tail, ms: 1 })

  it('grün: alles committet, Commit vorhanden, Befehle grün', async () => {
    const e = await env({ gate: null })
    e.deps.scan = () => [{ dir: '', pubspec: 'dependencies:\n  flutter:\n    sdk: flutter\n', hasTest: true }]
    const seen: string[][] = []
    e.deps.runChecks = async (dir, cmds) => (seen.push([dir, ...cmds.map((c) => c.argv.join(' '))]), cmds.map((c) => run(c.argv.join(' '), true)))
    expect(await e.impl.gate(e.task())).toEqual([])
    expect(seen).toEqual([[e.wt.path, 'flutter analyze', 'flutter test']])
    expect(e.task().implement!.gate).toMatchObject({ state: 'ok', round: 1 })
    expect(e.said.join('\n')).toMatch(/Projektprüfung grün: flutter analyze, flutter test/)
  })
  it('Befehl rot: Befund mit Ende der Ausgabe geht zurück', async () => {
    const e = await env({ gate: null })
    e.deps.scan = () => [{ dir: '', pubspec: 'name: x\n', hasTest: true }]
    e.deps.runChecks = async (_d, cmds) => cmds.map((c) => run(c.argv.join(' '), c.argv[1] !== 'test', 'Expected: <3>\n  Actual: <2>'))
    const p = await e.impl.gate(e.task())
    expect(p).toHaveLength(1)
    expect(p[0]).toMatch(/Projektprüfung rot: „dart test“ endet mit Code 1\. Ende der Ausgabe:\nExpected: <3>/)
    expect(e.task().implement!.gate!.state).toBe('rot')
  })
  it('nicht committet und ohne Commit: zwei Befunde', async () => {
    const e = await env({ gate: null })
    git(e.wt.path, 'reset', '--hard', 'HEAD~1')
    writeFileSync(join(e.wt.path, 'neu.dart'), 'x\n')
    e.deps.runChecks = async (_d, cmds) => cmds.map((c) => run(c.argv.join(' '), true))
    e.deps.scan = () => [{ dir: '', pubspec: 'name: x\n', hasTest: false }]
    const p = await e.impl.gate(e.task())
    expect(p.join('\n')).toMatch(/nicht committet/)
    expect(p.join('\n')).toMatch(/noch keinen Commit/)
  })
  it('keine Prüfbefehle erkennbar: kein Mangel, aber Zustand „keine“ und Hinweis', async () => {
    const e = await env({ gate: null })
    expect(await e.impl.gate(e.task())).toEqual([])
    expect(e.task().implement!.gate!.state).toBe('keine')
    expect(e.said.join('\n')).toMatch(/keine Prüfbefehle bekannt/)
  })
  it('von dir gesetzte Prüfbefehle gehen den erkannten vor', async () => {
    const e = await env({ gate: null })
    e.project.implement = { merge: true, checks: [{ dir: 'backend', argv: ['dart', 'test'] }] }
    e.deps.scan = () => [{ dir: '', pubspec: 'name: x\n', hasTest: true }]
    const seen: string[] = []
    e.deps.runChecks = async (_d, cmds) => (seen.push(...cmds.map((c) => `${c.dir}:${c.argv.join(' ')}`)), cmds.map((c) => run(c.argv.join(' '), true)))
    await e.impl.gate(e.task())
    expect(seen).toEqual(['backend:dart test'])
  })
})
