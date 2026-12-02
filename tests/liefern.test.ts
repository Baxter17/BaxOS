import { pushGeschuetzt } from '../src/main/policy'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Project, Task } from '../src/shared/types'
import type { ShipState } from '../src/shared/implementTypes'
import type { FetchFn } from '../src/main/github'
import { aufChatBranch, aufraeumenAlt, ChatArbeitStore, chatArbeitsort, chatBranchName, Lieferung, lieferSperre, type LieferStand, type LieferZiel } from '../src/main/liefern'
import { gitRunner, Projects, type Runner } from '../src/main/projects'
import { NOTE, PASS, PLAN, setup } from './pipelineSetup'

/*
 * LIEFERN: Branch je Chat und Ausliefern mit echtem Git. „GitHub“ ist ein lokales Bare-Repo (insteadOf), die REST-API
 * ein Schein, der Pull Requests wirklich im Bare-Repo zusammenführt und Branches dort löscht.
 */

const TOKEN = 'ghp_LIEFERNTOKEN0123456789abc'
const REPO = 'baxter17/app'
// Echter Pfad: macOS legt tmpdir unter /var an (Link auf /private/var), Windows nutzt Kurznamen wie RUNNER~1.
// git meldet immer den echten Pfad, die Tests vergleichen deshalb mit ihm.
const tmp = (): string => realpathSync.native(mkdtempSync(join(tmpdir(), 'baxos-liefern-')))
const git = (cwd: string, ...args: string[]): string => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=t@example.com', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', HOME: cwd } }).trim()

function redirected(bare: string, seen: { args: string[] }[]): Runner {
  const real = gitRunner()
  return (args, opts) => {
    const env: NodeJS.ProcessEnv = { ...opts.env, HOME: tmpdir(), GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 't@example.com' }
    const n = Number(env.GIT_CONFIG_COUNT ?? '0')
    env.GIT_CONFIG_COUNT = String(n + 1)
    env[`GIT_CONFIG_KEY_${n}`] = `url.${bare}.insteadOf`
    env[`GIT_CONFIG_VALUE_${n}`] = `https://github.com/${REPO}.git`
    seen.push({ args })
    return real(args, { ...opts, env })
  }
}

/** Schein-GitHub über dem Bare-Repo: Pull Requests, Prüfungen, echtes Zusammenführen (merge commit), Branch löschen. */
class FakeGitHub {
  calls: { method: string; path: string; body?: string; auth: string }[] = []
  pulls: { number: number; head: string; base: string; state: 'open' | 'closed'; merged: boolean }[] = []
  checks: { runs: unknown[] }[] = [{ runs: [{ name: 'test', status: 'completed', conclusion: 'success' }] }]
  mergeableState = 'clean'
  merges: string[] = []
  constructor(
    private readonly bare: string,
    private readonly work: string
  ) {}
  rev(branch: string): string {
    try {
      return git(dirname(this.bare), '--git-dir', this.bare, 'rev-parse', '--verify', '--quiet', `refs/heads/${branch}`)
    } catch {
      return ''
    }
  }
  fetch: FetchFn = async (url, init) => {
    const path = url.replace('https://api.github.com', '')
    this.calls.push({ method: init.method, path, body: init.body, auth: init.headers.Authorization })
    const ok = (status: number, json: unknown): Awaited<ReturnType<FetchFn>> => ({ ok: status < 300, status, json: async () => json })
    const pr = (n: number) => this.pulls.find((p) => p.number === n)
    if (init.method === 'POST' && path === `/repos/${REPO}/pulls`) {
      const b = JSON.parse(init.body!) as { head: string; base: string }
      if (this.pulls.some((p) => p.head === b.head && p.state === 'open')) return ok(422, { message: 'Validation Failed', errors: [{ message: 'A pull request already exists' }] })
      const n = this.pulls.length + 1
      this.pulls.push({ number: n, head: b.head, base: b.base, state: 'open', merged: false })
      return ok(201, { html_url: `https://github.com/${REPO}/pull/${n}` })
    }
    if (init.method === 'GET' && path.startsWith(`/repos/${REPO}/pulls?head=`)) return ok(200, this.pulls.filter((p) => p.state === 'open' && path.includes(encodeURIComponent(`baxter17:${p.head}`))).map((p) => ({ html_url: `https://github.com/${REPO}/pull/${p.number}` })))
    const m = /^\/repos\/baxter17\/app\/pulls\/(\d+)(\/merge)?$/.exec(path)
    if (m && init.method === 'GET') {
      const p = pr(Number(m[1]))
      if (!p) return ok(404, { message: 'Not Found' })
      return ok(200, { state: p.state, merged: p.merged, mergeable: this.mergeableState !== 'dirty', mergeable_state: this.mergeableState, head: { sha: this.rev(p.head) }, base: { ref: p.base }, html_url: `https://github.com/${REPO}/pull/${p.number}` })
    }
    if (m && m[2] && init.method === 'PUT') {
      const p = pr(Number(m[1]))!
      const b = JSON.parse(init.body!) as { sha: string; commit_title?: string }
      if (b.sha !== this.rev(p.head)) return ok(409, { message: 'Head branch was modified.' })
      // Echt zusammenführen, wie GitHub es täte (merge commit).
      const dir = join(this.work, `merge-${p.number}-${this.merges.length}`)
      git(this.work, 'clone', '-q', this.bare, dir)
      git(dir, 'checkout', '-q', p.base)
      git(dir, 'merge', '--no-ff', '-q', '-m', b.commit_title ?? 'Merge', `origin/${p.head}`)
      git(dir, 'push', '-q', 'origin', `HEAD:refs/heads/${p.base}`)
      Object.assign(p, { merged: true, state: 'closed' })
      this.merges.push(b.sha)
      return ok(200, { merged: true, sha: git(dir, 'rev-parse', 'HEAD') })
    }
    if (/\/check-runs/.test(path)) {
      const c = this.checks.length > 1 ? this.checks.shift()! : this.checks[0]
      return ok(200, { total_count: c.runs.length, check_runs: c.runs })
    }
    if (/\/status\?/.test(path)) return ok(200, { state: 'pending', statuses: [] })
    if (init.method === 'GET' && path === `/repos/${REPO}`) return ok(200, { allow_merge_commit: true })
    const ref = /^\/repos\/baxter17\/app\/git\/refs?\/heads\/(.+)$/.exec(path)
    if (ref && init.method === 'GET') {
      const sha = this.rev(ref[1])
      return sha ? ok(200, { object: { sha } }) : ok(404, { message: 'Not Found' })
    }
    if (ref && init.method === 'DELETE') {
      git(dirname(this.bare), '--git-dir', this.bare, 'update-ref', '-d', `refs/heads/${ref[1]}`)
      return ok(204, null)
    }
    return ok(404, { message: 'Not Found' })
  }
}

async function welt() {
  const base = tmp()
  const bare = join(base, 'origin.git')
  git(base, 'init', '--bare', '-b', 'main', bare)
  const seed = join(base, 'seed')
  git(base, 'clone', '-q', bare, seed)
  execFileSync('mkdir', ['-p', join(seed, 'lib')])
  writeFileSync(join(seed, 'README.md'), '# App\n')
  writeFileSync(join(seed, 'lib', 'app.dart'), 'class App {\n  int v = 1;\n}\n')
  git(seed, 'add', '.')
  git(seed, 'commit', '-q', '-m', 'Start')
  git(seed, 'push', '-q', 'origin', 'main')
  const seen: { args: string[] }[] = []
  const projects = new Projects({ run: redirected(bare, seen), root: join(base, 'projects') })
  const p0 = await projects.connectRepo(REPO, TOKEN)
  const project: Project = { ...p0, id: 'p1' }
  const store = new ChatArbeitStore()
  const gh = new FakeGitHub(bare, base)
  const clock = { t: Date.parse('2026-12-02T10:00:00Z') }
  const ortDeps = { git: projects, store, token: () => TOKEN, worktrees: join(base, 'wt'), chatExists: () => true }
  const ort = (chatId: string, text = 'Login-Maske bauen') => chatArbeitsort(ortDeps, { project, chatId, text })
  const lieferung = new Lieferung({ git: projects, token: () => TOKEN, fetch: gh.fetch, tempRoot: join(base, 'tmpwt'), now: () => clock.t, sleep: async (ms) => void (clock.t += ms), limits: { intervalMs: 30_000, graceMs: 60_000, timeoutMs: 10 * 60_000 } })
  const stand = (start: Partial<ShipState> = {}): LieferStand & { said: string[]; s: () => ShipState } => {
    let s: ShipState = { phase: 'pruefen', at: '', ...start }
    const said: string[] = []
    return { said, s: () => s, get: () => s, set: (patch) => void (s = { ...s, ...patch }), say: (t) => void said.push(t) }
  }
  const ziel = (branch: string, o: Partial<LieferZiel> = {}): LieferZiel => ({ repo: REPO, projectPath: project.path, branch, target: 'main', defaultBranch: 'main', title: 'Login-Maske', body: 'Ergebnis', bis: 'merge', ...o })
  const commit = (dir: string, file: string, text: string, msg: string): void => {
    execFileSync('mkdir', ['-p', dirname(join(dir, file))])
    writeFileSync(join(dir, file), text)
    git(dir, 'add', '.')
    git(dir, 'commit', '-q', '-m', msg)
  }
  /** Ein anderer Rechner (oder GitHub selbst) schreibt auf origin. */
  const anderswo = join(base, 'anderswo')
  git(base, 'clone', '-q', bare, anderswo)
  const aufGitHub = (branch: string, file: string, text: string, msg: string): void => {
    git(anderswo, 'fetch', '-q', 'origin')
    git(anderswo, 'checkout', '-q', '-B', branch, `origin/${branch}`)
    commit(anderswo, file, text, msg)
    git(anderswo, 'push', '-q', 'origin', `HEAD:refs/heads/${branch}`)
  }
  /** „Update branch“ auf GitHub: main in den Branch des Pull Requests zusammenführen (merge commit auf GitHub). */
  const updateBranch = (branch: string): string => {
    git(anderswo, 'fetch', '-q', 'origin')
    git(anderswo, 'checkout', '-q', '-B', branch, `origin/${branch}`)
    git(anderswo, 'merge', '--no-ff', '-q', '-m', `Merge branch 'main' into ${branch}`, 'origin/main')
    git(anderswo, 'push', '-q', 'origin', `HEAD:refs/heads/${branch}`)
    return git(anderswo, 'rev-parse', 'HEAD')
  }
  const pushes = (): string[][] => seen.filter((x) => x.args[0] === 'push').map((x) => x.args)
  const remote = (ref: string): string => {
    try {
      return git(base, '--git-dir', bare, 'rev-parse', '--verify', '--quiet', ref)
    } catch {
      return ''
    }
  }
  return { base, bare, projects, project, store, gh, clock, ort, ortDeps, lieferung, stand, ziel, commit, aufGitHub, updateBranch, pushes, remote, seen }
}

/** Nie erzwungen, nie rebase: kein --force, kein +refspec, kein rebase in irgendeinem Git-Aufruf. */
function nieErzwungen(w: Awaited<ReturnType<typeof welt>>): void {
  for (const p of w.pushes()) {
    expect(p.join(' ')).not.toMatch(/--force|--force-with-lease|--mirror|--delete/)
    expect(p.some((a) => a.startsWith('+') || a.startsWith(':'))).toBe(false)
    expect(p).toContain('origin')
  }
  expect(w.seen.some((x) => x.args.includes('rebase'))).toBe(false)
}

describe('LIEFERN: Branch je Chat', () => {
  it('erster Chat im Projektordner, Folgenachricht auf demselben Branch, zweiter Chat in einer Arbeitskopie', async () => {
    const w = await welt()
    const a1 = await w.ort('chat-mfa1x-aa11', 'Login-Maske bauen')
    expect(a1).toMatchObject({ projectId: 'p1', path: w.project.path, worktree: false, chat: true, branch: 'baxos/login-maske-bauen-aa11' })
    expect(a1.note).toMatch(/im Projektordner, vom Stand auf GitHub \(main\)/)
    expect(git(w.project.path, 'branch', '--show-current')).toBe(a1.branch)
    w.commit(w.project.path, 'lib/login.dart', 'class Login {}\n', 'Login-Maske')
    // Folgenachricht im selben Chat: gleicher Branch, gleicher Ort, die Arbeit von vorher ist da.
    const a2 = await w.ort('chat-mfa1x-aa11', 'Noch ein Feld')
    expect(a2).toMatchObject({ branch: a1.branch, path: w.project.path, worktree: false })
    expect(a2.note).toMatch(/Weiter auf baxos\/login-maske-bauen-aa11 im Projektordner/)
    expect(existsSync(join(w.project.path, 'lib/login.dart'))).toBe(true)
    // Zweiter Chat: der Ordner ist belegt, eigene Arbeitskopie mit eigenem Branch vom Stand auf GitHub.
    const b1 = await w.ort('chat-mfa1x-bb22', 'Profilseite')
    expect(b1.worktree).toBe(true)
    expect(b1.path).not.toBe(w.project.path)
    expect(b1.branch).toBe('baxos/profilseite-bb22')
    expect(b1.note).toMatch(/anderer Chat/)
    expect(existsSync(join(b1.path, 'lib/login.dart'))).toBe(false)
    // Seine Folgenachricht bleibt in seiner Arbeitskopie, auch wenn der Ordner inzwischen frei wäre.
    w.store.remove('chat-mfa1x-aa11')
    const b2 = await w.ort('chat-mfa1x-bb22', 'Profilseite, Teil 2')
    expect(b2).toMatchObject({ branch: b1.branch, path: b1.path, worktree: true })
  })

  it('schmutziger Ordner auf main: nichts wird angefasst oder auf main committet, der Chat arbeitet in einer Arbeitskopie', async () => {
    const w = await welt()
    writeFileSync(join(w.project.path, 'README.md'), '# App\nlokal geändert\n')
    const mainVorher = git(w.project.path, 'rev-parse', 'main')
    const a = await w.ort('chat-mfa1x-cc33', 'Login')
    expect(a.worktree).toBe(true)
    expect(a.note).toBe(`Im Projektordner ist 1 Änderung auf main nicht committet, die BaxOS nicht anfasst: dieser Chat arbeitet deshalb in einer eigenen Arbeitskopie auf ${a.branch}, deine laufende App sieht seine Änderungen erst nach dem Zusammenführen.`)
    w.commit(a.path, 'lib/x.dart', 'class X {}\n', 'Team-Commit')
    expect(git(w.project.path, 'branch', '--show-current')).toBe('main')
    expect(git(w.project.path, 'rev-parse', 'main')).toBe(mainVorher)
    expect(readFileSync(join(w.project.path, 'README.md'), 'utf8')).toContain('lokal geändert')
    expect(w.store.holder('p1')).toBeNull()
    // Vor der Ausführung: steht die Arbeitskopie auf ihrem Branch? Ja, nichts zu tun.
    expect(await aufChatBranch(w.projects, { ...a, project: 'app' })).toBe('')
  })

  it('vor jeder Ausführung: von Hand gewechselter Ordner geht sauber zurück, mit offenen Änderungen hält es an', async () => {
    const w = await welt()
    const a = await w.ort('chat-mfa1x-dd44')
    const ws = { projectId: 'p1', project: 'app', branch: a.branch, path: a.path, worktree: false, chat: true }
    git(w.project.path, 'switch', '-q', 'main')
    expect(await aufChatBranch(w.projects, ws)).toMatch(/war main ausgecheckt. BaxOS hat wieder auf baxos\/login-maske-bauen-dd44 gewechselt/)
    expect(git(w.project.path, 'branch', '--show-current')).toBe(a.branch)
    git(w.project.path, 'switch', '-q', 'main')
    writeFileSync(join(w.project.path, 'README.md'), 'eigene Arbeit\n')
    await expect(aufChatBranch(w.projects, ws)).rejects.toThrow(/main ausgecheckt, mit offenen Änderungen. BaxOS arbeitet nur auf/)
    expect(git(w.project.path, 'branch', '--show-current')).toBe('main')
    // Folgenachricht des Chats in diesem Zustand: der Chat zieht mit seinem Branch in eine Arbeitskopie, main bleibt.
    const weiter = await w.ort('chat-mfa1x-dd44')
    expect(weiter).toMatchObject({ branch: a.branch, worktree: true })
    expect(weiter.note).toMatch(/Im Projektordner ist gerade main ausgecheckt, mit 1 offenen Änderung/)
    expect(git(w.project.path, 'branch', '--show-current')).toBe('main')
  })

  it('Belegung übersteht einen Neustart, Branch-Namen sind lesbar und eindeutig', () => {
    const file = join(tmp(), 'chat-branches.json')
    const a = new ChatArbeitStore(file)
    a.set({ chatId: 'chat-x-ab12', projectId: 'p1', branch: 'baxos/login-ab12', path: '/p', worktree: false, since: '2026-12-02' })
    const b = new ChatArbeitStore(file)
    expect(b.holder('p1')).toMatchObject({ chatId: 'chat-x-ab12', branch: 'baxos/login-ab12' })
    expect(b.holder('p1', () => false)).toBeNull()
    expect(chatBranchName('chat-mfa1x-ab12', 'Größe der Übersicht ändern!', () => false)).toBe('baxos/groesse-der-uebersicht-ab12')
    expect(chatBranchName('coding', 'Neuer Chat', (x) => x === 'baxos/neuer-chat-ding')).toBe('baxos/neuer-chat-ding-2')
    expect(chatBranchName('chat-a-zz99', '!!!', () => false)).toBe('baxos/zz99')
  })
})

describe('LIEFERN: Ausliefern nach „Freigeben“', () => {
  it('Push nach Namen, Pull Request, CI grün, zusammengeführt; danach Ordner auf neuem main, Chat-Branch lokal und auf GitHub weg', async () => {
    const w = await welt()
    const a = await w.ort('chat-mfa1x-ee55', 'Login-Maske')
    w.commit(w.project.path, 'lib/login.dart', 'class Login {}\n', 'Login-Maske')
    const head = git(w.project.path, 'rev-parse', 'HEAD')
    w.gh.checks = [{ runs: [{ name: 'test', status: 'in_progress' }] }, { runs: [{ name: 'test', status: 'completed', conclusion: 'success' }] }]
    const st = w.stand()
    const r = await w.lieferung.run(w.ziel(a.branch), st)
    expect(r).toMatchObject({ ok: true, merged: true, nr: 1, prUrl: `https://github.com/${REPO}/pull/1`, sha: head })
    expect(w.pushes()).toEqual([['push', '--set-upstream', 'origin', `refs/heads/${a.branch}:refs/heads/${a.branch}`]])
    expect(w.gh.merges).toEqual([head])
    // Projektordner: zurück auf main, nur vorwärts, mit dem zusammengeführten Stand.
    expect(git(w.project.path, 'branch', '--show-current')).toBe('main')
    expect(git(w.project.path, 'rev-parse', 'main')).toBe(w.remote('refs/heads/main'))
    expect(readFileSync(join(w.project.path, 'lib/login.dart'), 'utf8')).toBe('class Login {}\n')
    expect(git(w.project.path, 'status', '--porcelain')).toBe('')
    // Chat-Branch weg: lokal und auf GitHub.
    expect(git(w.project.path, 'branch', '--list', a.branch)).toBe('')
    expect(w.remote(`refs/heads/${a.branch}`)).toBe('')
    expect(st.said.join('\n')).toMatch(/Gepusht: baxos\/login-maske-ee55[\s\S]*Pull Request angelegt[\s\S]*wartet auf die Prüfungen/)
    expect(r.ok && r.hinweise.join(' ')).toMatch(/Projektordner steht wieder auf main/)
    // Das Token steht nur in der Kopfzeile, nie in Adresse oder Git-Argumenten.
    expect(w.gh.calls.every((c) => c.auth === `Bearer ${TOKEN}` && !c.path.includes(TOKEN))).toBe(true)
    expect(JSON.stringify(w.seen)).not.toContain(TOKEN)
    nieErzwungen(w)
  })

  it('„Update branch“ auf GitHub: BaxOS holt den Merge-Commit, führt lokal zusammen und pusht ohne Zwang', async () => {
    const w = await welt()
    const a = await w.ort('chat-mfa1x-ff66', 'Login-Maske')
    w.commit(w.project.path, 'lib/login.dart', 'class Login {}\n', 'Login-Maske')
    // Erst nur bis zum Pull Request, dann wird main weiter und jemand klickt auf GitHub „Update branch“.
    const st = w.stand()
    expect(await w.lieferung.run(w.ziel(a.branch, { bis: 'pr' }), st)).toMatchObject({ ok: true, merged: false, nr: 1 })
    w.aufGitHub('main', 'lib/neu_auf_main.dart', 'class Neu {}\n', 'Neues auf main')
    const update = w.updateBranch(a.branch)
    // Hier arbeitet das Team im selben Chat weiter: lokal und GitHub haben jetzt verschiedene Commits.
    w.commit(w.project.path, 'lib/login.dart', 'class Login { bool ok = true; }\n', 'Login-Maske: Folgenachricht')
    const zweite = w.stand({ prUrl: st.s().prUrl, prNumber: st.s().prNumber })
    const r = await w.lieferung.run(w.ziel(a.branch), zweite)
    expect(r).toMatchObject({ ok: true, merged: true, nr: 1 })
    expect(zweite.said.join('\n')).toMatch(/verschiedene Commits auf baxos\/login-maske-ff66. BaxOS hat sie hier zusammengeführt, ohne Konflikt/)
    // Der Merge-Commit von GitHub ist erhalten (kein Überschreiben), und alles landet auf main.
    const main = w.remote('refs/heads/main')
    expect(git(w.base, '--git-dir', w.bare, 'merge-base', '--is-ancestor', update, main)).toBe('')
    expect(w.pushes()).toHaveLength(2)
    expect(w.gh.merges).toHaveLength(1)
    expect(readFileSync(join(w.project.path, 'lib/neu_auf_main.dart'), 'utf8')).toBe('class Neu {}\n')
    expect(readFileSync(join(w.project.path, 'lib/login.dart'), 'utf8')).toContain('bool ok')
    nieErzwungen(w)
  })

  it('GitHub ist auf dem Branch weiter, hier nichts Neues: vorwärts übernehmen, kein Push nötig', async () => {
    const w = await welt()
    const a = await w.ort('chat-mfa1x-gg77')
    w.commit(w.project.path, 'lib/login.dart', 'class Login {}\n', 'Login')
    const st = w.stand()
    await w.lieferung.run(w.ziel(a.branch, { bis: 'pr' }), st)
    w.aufGitHub('main', 'lib/neu.dart', 'class Neu {}\n', 'Neu auf main')
    const update = w.updateBranch(a.branch)
    const r = await w.lieferung.run(w.ziel(a.branch), w.stand({ prUrl: st.s().prUrl, prNumber: st.s().prNumber }))
    expect(r).toMatchObject({ ok: true, merged: true, sha: update })
    expect(w.pushes()).toHaveLength(1)
    expect(w.gh.merges).toEqual([update])
    nieErzwungen(w)
  })

  it('main ist weiter ohne Konflikt: lokal zusammenführen, Projektprüfung erneut, dann pushen', async () => {
    const w = await welt()
    const a = await w.ort('chat-mfa1x-hh88')
    w.commit(w.project.path, 'lib/login.dart', 'class Login {}\n', 'Login')
    w.aufGitHub('main', 'lib/neu.dart', 'class Neu {}\n', 'Neu auf main')
    const ran: string[] = []
    const l = new Lieferung({ git: w.projects, token: () => TOKEN, fetch: w.gh.fetch, tempRoot: join(w.base, 'tmpwt'), sleep: async () => {}, runChecks: async (dir, cmds) => (ran.push(dir), cmds.map((c) => ({ label: c.argv.join(' '), ok: true, code: 0, tail: '', ms: 1 }))), limits: { intervalMs: 1, graceMs: 0, timeoutMs: 100 } })
    const st = w.stand()
    const r = await l.run(w.ziel(a.branch, { checks: [{ dir: '', argv: ['flutter', 'test'] }] }), st)
    expect(r.ok).toBe(true)
    expect(st.said.join('\n')).toMatch(/main war weiter. BaxOS hat es hier in baxos\/login-maske-bauen-hh88 zusammengeführt, ohne Konflikt[\s\S]*Projektprüfung grün: flutter test/)
    expect(ran).toEqual([w.project.path])
    nieErzwungen(w)
  })

  it('Konflikt: klare Meldung mit Dateien, nichts gepusht; das Team löst ihn im selben Ordner, dann geht es durch', async () => {
    const w = await welt()
    const a = await w.ort('chat-mfa1x-ii99')
    w.commit(w.project.path, 'lib/app.dart', 'class App {\n  int v = 2;\n}\n', 'v auf 2')
    w.aufGitHub('main', 'lib/app.dart', 'class App {\n  int v = 3;\n}\n', 'v auf 3')
    const st = w.stand()
    const r = await w.lieferung.run(w.ziel(a.branch), st)
    expect(r).toMatchObject({ ok: false, art: 'konflikt', phase: 'pruefen', dateien: ['lib/app.dart'], gegen: 'origin/main' })
    expect(!r.ok && r.grund).toBe('Konflikt mit main in lib/app.dart.')
    expect(st.s()).toMatchObject({ phase: 'offen', stoppedAt: 'pruefen', art: 'konflikt' })
    expect(w.pushes()).toHaveLength(0)
    expect(git(w.project.path, 'status', '--porcelain')).toBe('')
    // „Team löst den Konflikt“: BaxOS beginnt das Zusammenführen, die Marker stehen in der Datei.
    expect(await w.projects.startConflictMerge(w.project.path, 'refs/remotes/origin/main', `main in ${a.branch} zusammengeführt`)).toEqual(['lib/app.dart'])
    expect(readFileSync(join(w.project.path, 'lib/app.dart'), 'utf8')).toMatch(/<<<<<<<[\s\S]*=======[\s\S]*>>>>>>>/)
    // Der Folgeauftrag landet auf demselben Branch und Ort (auch mit offenem Zusammenführen).
    expect(await w.ort('chat-mfa1x-ii99', 'Konflikt lösen')).toMatchObject({ branch: a.branch, path: w.project.path, worktree: false })
    writeFileSync(join(w.project.path, 'lib/app.dart'), 'class App {\n  int v = 3;\n  int w = 2;\n}\n')
    git(w.project.path, 'add', '.')
    git(w.project.path, 'commit', '-q', '--no-edit')
    const r2 = await w.lieferung.run(w.ziel(a.branch), w.stand())
    expect(r2).toMatchObject({ ok: true, merged: true })
    expect(readFileSync(join(w.project.path, 'lib/app.dart'), 'utf8')).toContain('int w = 2')
    nieErzwungen(w)
  })

  it('nicht committete Änderungen: Halt vor dem Push mit klarer Meldung', async () => {
    const w = await welt()
    const a = await w.ort('chat-mfa1x-jj00')
    w.commit(w.project.path, 'lib/login.dart', 'class Login {}\n', 'Login')
    writeFileSync(join(w.project.path, 'lib/halb.dart'), 'class Halb {}\n')
    const r = await w.lieferung.run(w.ziel(a.branch), w.stand())
    expect(r).toMatchObject({ ok: false, art: 'ungesichert' })
    expect(!r.ok && r.grund).toMatch(/Im Projektordner ist 1 Änderung auf baxos\/login-maske-bauen-jj00 nicht committet/)
    expect(w.pushes()).toHaveLength(0)
  })

  it('CI rot: kein Zusammenführen, die roten Prüfungen stehen im Grund', async () => {
    const w = await welt()
    const a = await w.ort('chat-mfa1x-kk11')
    w.commit(w.project.path, 'lib/login.dart', 'class Login {}\n', 'Login')
    w.gh.checks = [{ runs: [{ name: 'flutter test', status: 'completed', conclusion: 'failure' }, { name: 'analyze', status: 'completed', conclusion: 'success' }] }]
    const st = w.stand()
    const r = await w.lieferung.run(w.ziel(a.branch), st)
    expect(r).toMatchObject({ ok: false, art: 'rot', phase: 'warten', dateien: ['flutter test'] })
    expect(!r.ok && r.grund).toMatch(/Prüfungen von GitHub sind rot: flutter test/)
    expect(w.gh.merges).toEqual([])
    // Branch und Ordner bleiben, der Pull Request bleibt offen.
    expect(git(w.project.path, 'branch', '--show-current')).toBe(a.branch)
    expect(st.s().prNumber).toBe(1)
  })

  it('Ziel weiter, während auf die Prüfungen gewartet wird („behind“): neue Runde mit lokalem Zusammenführen', async () => {
    const w = await welt()
    const a = await w.ort('chat-mfa1x-ll22')
    w.commit(w.project.path, 'lib/login.dart', 'class Login {}\n', 'Login')
    let n = 0
    const fetch: FetchFn = async (url, init) => {
      // Beim ersten Blick auf den Pull Request ist main inzwischen weiter.
      if (init.method === 'GET' && /\/pulls\/1$/.test(url) && n++ === 0) {
        w.aufGitHub('main', 'lib/neu.dart', 'class Neu {}\n', 'Neu auf main')
        w.gh.mergeableState = 'behind'
      } else if (n > 1) w.gh.mergeableState = 'clean'
      return w.gh.fetch(url, init)
    }
    const l = new Lieferung({ git: w.projects, token: () => TOKEN, fetch, tempRoot: join(w.base, 'tmpwt'), sleep: async () => {}, limits: { intervalMs: 1, graceMs: 0, timeoutMs: 1000 } })
    const st = w.stand()
    const r = await l.run(w.ziel(a.branch), st)
    expect(r).toMatchObject({ ok: true, merged: true })
    expect(st.said.join('\n')).toMatch(/main ist inzwischen weiter. BaxOS holt den Stand und führt ihn hier zusammen/)
    expect(w.pushes()).toHaveLength(2)
    expect(st.s().runden).toBe(1)
    nieErzwungen(w)
  })

  it('zweiter Chat in der Arbeitskopie: Ausliefern entfernt Arbeitskopie und Branch, der Projektordner bleibt, wie er ist', async () => {
    const w = await welt()
    const a = await w.ort('chat-mfa1x-mm33', 'Login')
    const b = await w.ort('chat-mfa1x-nn44', 'Profil')
    expect(b.worktree).toBe(true)
    w.commit(b.path, 'lib/profil.dart', 'class Profil {}\n', 'Profil')
    const r = await w.lieferung.run(w.ziel(b.branch), w.stand())
    expect(r).toMatchObject({ ok: true, merged: true, entfernt: true })
    expect(existsSync(b.path)).toBe(false)
    expect(git(w.project.path, 'branch', '--list', b.branch)).toBe('')
    // Der Ordner gehört weiter Chat a und bleibt auf seinem Branch.
    expect(git(w.project.path, 'branch', '--show-current')).toBe(a.branch)
  })

  it('Branch nirgends ausgecheckt und main weiter: Zusammenführen in einer vorübergehenden Arbeitskopie', async () => {
    const w = await welt()
    const a = await w.ort('chat-mfa1x-oo55')
    w.commit(w.project.path, 'lib/login.dart', 'class Login {}\n', 'Login')
    git(w.project.path, 'switch', '-q', 'main')
    w.aufGitHub('main', 'lib/neu.dart', 'class Neu {}\n', 'Neu auf main')
    const r = await w.lieferung.run(w.ziel(a.branch), w.stand())
    expect(r).toMatchObject({ ok: true, merged: true })
    expect(git(w.project.path, 'worktree', 'list').split('\n')).toHaveLength(1)
    expect(git(w.project.path, 'branch', '--show-current')).toBe('main')
  })
})

describe('LIEFERN: Sperre und Wettlauf mit dem Gedächtnis-Pfleger (A1)', () => {
  const t = (o: Partial<Task>): Task => ({ id: 'x', team: 'coding', text: 'Aufgabe', status: 'freigegeben', attempts: 1, tokens: 0, budget: 0, createdAt: '', chatId: 'chat-a', workspace: { projectId: 'p1', project: 'app', branch: 'baxos/a', path: '/p', chat: true }, ...o })

  it('sperrt nur, solange auf dem Branch wirklich gearbeitet wird', () => {
    const fertig = t({ id: '1' })
    expect(lieferSperre(fertig, [fertig])).toBe('')
    expect(lieferSperre(fertig, [fertig, t({ id: '2', status: 'ausfuehrung', text: 'Folgenachricht' })])).toMatch(/arbeitet auf baxos\/a gerade an „Folgenachricht“/)
    expect(lieferSperre(fertig, [fertig, t({ id: '2', status: 'angehalten' })])).toMatch(/angehalten/)
    expect(lieferSperre(fertig, [fertig, t({ id: '2', status: 'ausfuehrung', workspace: { projectId: 'p1', project: 'app', branch: 'baxos/b' } })])).toBe('')
    expect(lieferSperre(fertig, [fertig, t({ id: '2', status: 'verworfen' }), t({ id: '3', status: 'freigegeben' })])).toBe('')
  })

  it('„Ergebnis prüfen“ kommt erst nach dem Gedächtnis-Pfleger; in dessen Zeit sperrt nichts, danach geht das Ausliefern durch', async () => {
    const w = await welt()
    let ws: Awaited<ReturnType<typeof w.ort>> | undefined
    let pflegerLaeuft = false
    let weiter!: () => void
    const pfleger = new Promise<void>((r) => (weiter = r))
    const s = setup({}, 1000, {
      run: async (_lane, req) => {
        if (req.role === 'orchestrator') return { text: PLAN, tokens: 1 }
        if (req.role === 'executor') {
          w.commit(ws!.path, 'lib/hooks.dart', 'class Hooks {}\n', 'Drei Hooks')
          return { text: 'Drei Hooks.\n\nErledigt:\n- Hooks\n\nOffen: nichts', sessionId: 's1', tokens: 1 }
        }
        if (req.role === 'analyzer') return { text: PASS, tokens: 1 }
        if (req.role === 'consolidator') {
          pflegerLaeuft = true
          await pfleger
          return { text: NOTE, tokens: 1 }
        }
        throw new Error(req.role)
      },
      prepare: async (task) => (ws = await chatArbeitsort(w.ortDeps, { project: w.project, chatId: task.chatId!, text: task.text })),
      vorAusfuehrung: (task) => aufChatBranch(w.projects, task.workspace),
      hasChanges: (task) => w.projects.hasChanges(task.workspace!.path!, 'main')
    })
    const lauf = s.p.start('coding', 'Drei Hooks', undefined, {}, 'chat-mfa1x-pp66')
    for (let i = 0; i < 200 && !pflegerLaeuft; i++) await new Promise((r) => setTimeout(r, 10))
    expect(pflegerLaeuft).toBe(true)
    const task = s.p.byChat('chat-mfa1x-pp66')!
    expect(task.status).toBe('freigegeben')
    // Der Pfleger läuft noch auf der Spur: kein „Ergebnis prüfen“ und keine Sperre „Das Team arbeitet noch“.
    expect(s.items.filter((i) => i.kind === 'ergebnis')).toEqual([])
    expect(lieferSperre(task, s.p.all())).toBe('')
    weiter()
    await lauf
    expect(s.items.filter((i) => i.kind === 'ergebnis')).toHaveLength(1)
    expect(s.items.find((i) => i.kind === 'ergebnis')!.chatId).toBe('chat-mfa1x-pp66')
    const r = await w.lieferung.run(w.ziel(task.workspace!.branch), w.stand())
    expect(r).toMatchObject({ ok: true, merged: true })
    expect(git(w.project.path, 'branch', '--show-current')).toBe('main')
    expect(existsSync(join(w.project.path, 'lib/hooks.dart'))).toBe(true)
  })
})

describe('LIEFERN: Aufräumen alter Arbeitskopien', () => {
  it('entfernt zusammengeführte Arbeitskopien und Branches, lässt offene, laufende und den Projektordner stehen', async () => {
    const w = await welt()
    const alt = await w.projects.ensureWorktree(w.project.path, '1700000000-alt1', join(w.base, 'wt'))
    w.commit(alt.path, 'lib/alt.dart', 'class Alt {}\n', 'Alt')
    git(alt.path, 'push', '-q', w.bare, `HEAD:refs/heads/main`)
    const offen = await w.projects.ensureWorktree(w.project.path, '1700000000-off2', join(w.base, 'wt'))
    writeFileSync(join(offen.path, 'README.md'), 'offen\n')
    const laeuft = await w.projects.ensureWorktree(w.project.path, '1700000000-lau3', join(w.base, 'wt'))
    const r = await aufraeumenAlt(w.projects, w.project, { token: TOKEN, inArbeit: new Set([laeuft.branch]) })
    expect(r).toEqual({ kopien: 1, branches: 1, behalten: [offen.path] })
    expect(existsSync(alt.path)).toBe(false)
    expect(git(w.project.path, 'branch', '--list', alt.branch)).toBe('')
    expect(existsSync(offen.path)).toBe(true)
    expect(existsSync(laeuft.path)).toBe(true)
  })
})

describe('LIEFERN + PROJEKTWISSEN: Wissensdateien unter .claude gehen mit, Einstellungen nicht', () => {
  it('pushGeschuetzt: Markdown in rules, skills, agents, commands und .claude/CLAUDE.md frei, Rest geschützt', () => {
    for (const f of ['.claude/rules/frontend/buttons.md', '.claude/skills/impeccable/SKILL.md', '.claude/agents/code-reviewer.md', '.claude/commands/feature.md', '.claude/agent-memory/x/notiz.md', '.claude/CLAUDE.md']) expect(pushGeschuetzt(f)).toBe(false)
    for (const f of ['.claude/settings.json', '.claude/settings.local.json', '.claude/hooks/log.ps1', '.claude/agenticos/run.mjs', '.claude/skills/x/script.sh', '.codex/config.toml', '.env', 'lib/keys/app.pem']) expect(pushGeschuetzt(f)).toBe(true)
    expect(pushGeschuetzt('lib/app.dart')).toBe(false)
  })

  it('Branch mit geänderter Regel wird gepusht, Branch mit .claude/settings.json nicht', async () => {
    const w = await welt()
    const a = await w.ort('chat-mfa1x-cc33', 'Regel für Buttons ergänzen')
    w.commit(w.project.path, '.claude/rules/frontend/buttons.md', '---\npaths: lib/**\n---\nButtons immer mit AppButton.\n', 'Regel Buttons')
    expect(await w.projects.pushBranch(w.project.path, a.branch, TOKEN, 'main')).toBe('ok')
    expect(w.remote(`refs/heads/${a.branch}`)).not.toBe('')
    w.commit(w.project.path, '.claude/settings.json', '{"hooks":{}}\n', 'Hooks')
    const r = await w.projects.pushBranch(w.project.path, a.branch, TOKEN, 'main')
    expect(r).toMatchObject({ fehler: expect.stringContaining('.claude/settings.json') })
    nieErzwungen(w)
  })
})
