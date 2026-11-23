import { execFileSync } from 'node:child_process'
import { appendFileSync, chownSync, existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Project, Task } from '../src/shared/types'
import type { RemoteTaskState } from '../src/shared/remoteTypes'
import type { StepRequest, StepResult } from '../src/main/pipeline'
import { GITHUB_SECRET, RemoteHub, TARGET_SECRET, TOKEN_SECRET } from '../src/main/remote'

/*
 * Echter Weg über ssh localhost, nur mit REMOTE_E2E=1 (braucht sshd auf 127.0.0.1:2222, Benutzer baxos mit
 * BAXOS_RUNNER_FAKE=1 in ~/.ssh/environment und einen Build in out/main). Start → Status → Bundle → ff-merge.
 */
const on = process.env.REMOTE_E2E === '1'
const TOKEN = 'sk-ant-oat01-e2eTESTtoken_0123456789abcdefghij'
const git = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

describe.skipIf(!on)('Cloud-Coding über ssh localhost (echt)', () => {
  it('Einrichtung, Start, Status, Bundle, ff-merge, Nachbesserung, Probelauf, Abbrechen, Trennen', { timeout: 20 * 60_000 }, async () => {
    const root = mkdtempSync(join(tmpdir(), 'remote-e2e-'))
    const secrets: Record<string, string> = { [TARGET_SECRET]: 'baxos@127.0.0.1:2222', [TOKEN_SECRET]: TOKEN }
    const local = mkdtempSync(join(tmpdir(), 'remote-e2e-repo-'))
    git(local, 'init', '-q', '-b', 'main')
    git(local, 'config', 'user.name', 'Thomas')
    git(local, 'config', 'user.email', 'thomas@example.com')
    writeFileSync(join(local, 'README.md'), '# Test\n')
    git(local, 'add', '.')
    git(local, 'commit', '-q', '-m', 'Anfang')
    git(local, 'switch', '-q', '-c', 'baxos/e2e')
    const remote: RemoteTaskState = { state: 'gewaehlt' }
    const task: Task = { id: '1732400000000-e2e01', team: 'coding', text: 'Datei ändern', status: 'cloud', attempts: 1, tokens: 0, budget: 1, createdAt: new Date().toISOString(), workspace: { projectId: 'p', project: 'test', branch: 'baxos/e2e', path: local, worktree: true }, remote }
    const tasks = [task]
    const resumed: StepResult[] = []
    const said: string[] = []
    const project: Project = { id: 'p', name: 'test', path: local, teams: ['coding'], defaultBranch: 'main', allowedCommands: [] }
    const hub = new RemoteHub({
      root,
      runnerDir: resolve('out/main'),
      sdkVersion: () => JSON.parse(readFileSync(resolve('node_modules/@anthropic-ai/claude-agent-sdk/package.json'), 'utf8')).version,
      secret: (n) => secrets[n],
      setSecret: (n, v) => ((v ? (secrets[n] = v) : delete secrets[n]), ''),
      tasks: () => tasks,
      task: (id) => tasks.find((t) => t.id === id) ?? null,
      projectOf: () => project,
      workPath: (t) => t.workspace?.path ?? null,
      env: () => ({ PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '' }),
      enqueue: (_t, job) => void job(),
      resume: async (_id, r) => {
        resumed.push(r)
        // Wie die Pipeline nach der Prüfung mit Mängeln: noch nicht fertig, der Aufgabenordner bleibt.
        task.status = 'wartet'
      },
      failed: (_id, m) => {
        throw new Error(m)
      },
      setRemote: (_id, p) => void (task.remote = { ...task.remote!, ...p }),
      discard: () => void (task.status = 'verworfen'),
      say: (_t, _r, _w, text) => void said.push(text),
      attention: () => {},
      book: () => {},
      autoApprove: () => false,
      probeModel: () => 'sonnet',
      claude: () => null,
      changed: () => {}
    })

    // Schlüssel erzeugen und wie Thomas beim Benutzer baxos eintragen.
    const pub = await hub.ensureKey()
    expect(pub).toMatch(/^ssh-ed25519 /)
    const ak = '/home/baxos/.ssh/authorized_keys'
    appendFileSync(ak, `${pub}\n`)
    const { uid, gid } = statSync('/home/baxos')
    chownSync(ak, uid, gid)

    const setup = await hub.setup()
    expect(setup, hub.status().message).toBe('Eingerichtet. Mach einen Probelauf.')
    expect(hub.status().doctor).toMatchObject({ ok: true, user: 'baxos', token: true, sdkOk: true, root: false })
    expect((statSync('/home/baxos/baxos/secret.env').mode & 0o777).toString(8)).toBe('600')

    // Erster Job: volles Bundle, Attrappe ändert und committet, Abholen per ff-merge.
    const req: StepRequest = { role: 'executor', model: 'sonnet', system: 'S', prompt: 'P', tools: true, stream: true, maxBudgetUsd: 1 }
    const head0 = git(local, 'rev-parse', 'HEAD')
    const { jobId } = await hub.start(task, req)
    task.remote = { ...task.remote, state: 'laeuft', jobId, jobs: 1 }
    // Kein Geheimnis in der Prozessliste.
    expect(execFileSync('ps', ['-u', 'baxos', '-o', 'args'], { encoding: 'utf8' })).not.toContain(TOKEN)
    await wait(1500)
    await hub.poll()
    expect(task.remote.lines?.join('\n')).toContain('git push')
    for (let i = 0; i < 20 && !resumed.length; i++) {
      await wait(1500)
      await hub.poll()
    }
    expect(resumed).toHaveLength(1)
    expect(resumed[0].text).toContain('cloud-probe.txt')
    expect(existsSync(join(local, 'cloud-probe.txt'))).toBe(true)
    expect(git(local, 'rev-list', '--count', `${head0}..HEAD`)).toBe('1')
    expect(git(local, 'rev-parse', 'refs/remotes/baxos-cloud/baxos/e2e')).toBe(git(local, 'rev-parse', 'HEAD'))
    expect(git(local, 'log', '-1', '--format=%an')).toBe('Thomas')
    expect(said.join('\n')).toContain('1 Commit')
    // Ohne GitHub-Token: kein Push, alles wie geplant.
    expect(resumed[0]).not.toHaveProperty('pushed')
    expect(said.join('\n')).not.toContain('gepusht')

    // Nachbesserung: zweiter Job im selben Aufgabenordner, ohne Bundle (gleicher Stand).
    task.status = 'cloud'
    const second = await hub.start(task, { ...req, resume: resumed[0].sessionId })
    expect(second.jobId).toBe('t-1732400000000e2e01-2')
    task.remote = { ...task.remote, state: 'laeuft', jobId: second.jobId, jobs: 2 }
    for (let i = 0; i < 20 && resumed.length < 2; i++) {
      await wait(1500)
      await hub.poll()
    }
    expect(resumed).toHaveLength(2)
    expect(git(local, 'rev-list', '--count', `${head0}..HEAD`)).toBe('2')

    // Lokal weiter, dann dritter Job mit Zuwachs-Bundle, gleich wieder abbrechen.
    writeFileSync(join(local, 'lokal.txt'), 'lokal\n')
    git(local, 'add', 'lokal.txt')
    git(local, 'commit', '-q', '-m', 'Lokal')
    task.status = 'cloud'
    const third = await hub.start(task, req)
    task.remote = { ...task.remote, state: 'laeuft', jobId: third.jobId, jobs: 3 }
    expect(await hub.cancel(task.id)).toBe('')
    expect(task.status).toBe('verworfen')
    await wait(1000)
    // Verworfen: beim nächsten Abgleich wird der Aufgabenordner gelöscht.
    await hub.poll()
    expect(task.remote.cleaned).toBe(true)
    expect(existsSync('/home/baxos/baxos/tasks/t-1732400000000e2e01')).toBe(false)

    // Probelauf (mit der Attrappe).
    expect(await hub.probe()).toBe('')
    for (let i = 0; i < 12 && hub.status().probe?.state === 'gestartet'; i++) await wait(2500)
    expect(hub.status().probe).toMatchObject({ state: 'fertig' })

    // Trennen: Token und Schlüssel auf dem Server weg, lokal alles vergessen.
    expect(await hub.disconnect()).toBe('')
    expect(existsSync('/home/baxos/baxos/secret.env')).toBe(false)
    expect(readFileSync(ak, 'utf8')).not.toContain(pub.split(' ')[1])
    expect(hub.status()).toMatchObject({ target: false, token: false, ready: false, publicKey: '' })
  })

  it('mit GitHub-Token und Einwilligung pusht der Runner den Arbeits-Branch selbst (bare-Repo als origin)', { timeout: 10 * 60_000 }, async () => {
    const root = mkdtempSync(join(tmpdir(), 'remote-e2e-gh-'))
    const GH = 'ghp_e2eTESTtoken0123456789abcdefABCD'
    const secrets: Record<string, string> = { [TARGET_SECRET]: 'baxos@127.0.0.1:2222', [TOKEN_SECRET]: TOKEN, [GITHUB_SECRET]: GH }
    const local = mkdtempSync(join(tmpdir(), 'remote-e2e-ghrepo-'))
    git(local, 'init', '-q', '-b', 'main')
    git(local, 'config', 'user.name', 'Thomas')
    git(local, 'config', 'user.email', 'thomas@example.com')
    writeFileSync(join(local, 'README.md'), '# Push\n')
    git(local, 'add', '.')
    git(local, 'commit', '-q', '-m', 'Anfang')
    // origin: bare-Repo, für baxos beschreibbar (auf dem echten Server: GitHub).
    const origin = mkdtempSync(join(tmpdir(), 'remote-e2e-origin-'))
    execFileSync('git', ['clone', '-q', '--bare', local, join(origin, 'o.git')])
    execFileSync('chmod', ['755', origin])
    execFileSync('chown', ['-R', 'baxos:baxos', join(origin, 'o.git')])
    git(local, 'switch', '-q', '-c', 'baxos/gh')
    const task: Task = { id: '1732400000000-gh001', team: 'coding', text: 'Push', status: 'cloud', attempts: 1, tokens: 0, budget: 1, createdAt: new Date().toISOString(), workspace: { projectId: 'p', project: 'test', branch: 'baxos/gh', path: local, worktree: true }, remote: { state: 'gewaehlt' } }
    const resumed: StepResult[] = []
    const said: string[] = []
    const project: Project = { id: 'p', name: 'test', path: local, teams: ['coding'], defaultBranch: 'main', allowedCommands: [], implement: { merge: true } }
    const hub = new RemoteHub({
      root,
      runnerDir: resolve('out/main'),
      sdkVersion: () => JSON.parse(readFileSync(resolve('node_modules/@anthropic-ai/claude-agent-sdk/package.json'), 'utf8')).version,
      secret: (n) => secrets[n],
      setSecret: (n, v) => ((v ? (secrets[n] = v) : delete secrets[n]), ''),
      tasks: () => [task],
      task: () => task,
      projectOf: () => project,
      workPath: (t) => t.workspace?.path ?? null,
      env: () => ({ PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '' }),
      enqueue: (_t, job) => void job(),
      resume: async (_id, r) => void (resumed.push(r), (task.status = 'wartet')),
      failed: (_id, m) => {
        throw new Error(m)
      },
      setRemote: (_id, p) => void (task.remote = { ...task.remote!, ...p }),
      discard: () => {},
      say: (_t, _r, _w, text) => void said.push(text),
      attention: () => {},
      book: () => {},
      autoApprove: () => false,
      probeModel: () => 'sonnet',
      claude: () => null,
      originUrl: () => join(origin, 'o.git'),
      changed: () => {}
    })
    const pub = await hub.ensureKey()
    const ak = '/home/baxos/.ssh/authorized_keys'
    appendFileSync(ak, `${pub}\n`)
    expect(await hub.setup(), hub.status().message).toBe('Eingerichtet. Mach einen Probelauf.')
    expect(hub.status().doctor?.githubToken).toBe(true)
    expect(readFileSync('/home/baxos/baxos/secret.env', 'utf8')).toContain('GITHUB_TOKEN=')
    const { jobId } = await hub.start(task, { role: 'executor', model: 'sonnet', system: 'S', prompt: 'P', tools: true, stream: true, maxBudgetUsd: 1 })
    task.remote = { ...task.remote!, state: 'laeuft', jobId, jobs: 1 }
    expect(execFileSync('ps', ['-u', 'baxos', '-o', 'args'], { encoding: 'utf8' })).not.toContain(GH)
    for (let i = 0; i < 20 && !resumed.length; i++) {
      await wait(1500)
      await hub.poll()
    }
    expect(resumed).toHaveLength(1)
    const head = git(local, 'rev-parse', 'HEAD')
    expect(said.join('\n'), said.join('\n')).toContain('schon auf GitHub gepusht')
    // Der Server hat gepusht, ohne Force, nur den Arbeits-Branch; lokal ist der Stand von origin nachgetragen.
    expect(execFileSync('git', ['-c', 'safe.directory=*', 'rev-parse', 'refs/heads/baxos/gh'], { cwd: join(origin, 'o.git'), encoding: 'utf8' }).trim()).toBe(head)
    expect(execFileSync('git', ['-c', 'safe.directory=*', 'rev-parse', 'refs/heads/main'], { cwd: join(origin, 'o.git'), encoding: 'utf8' }).trim()).toBe(git(local, 'rev-parse', 'main'))
    expect(git(local, 'rev-parse', 'refs/remotes/origin/baxos/gh')).toBe(head)
    expect(task.remote?.pushedHead).toBe(head)
    expect(said.join('\n')).toContain('schon auf GitHub gepusht')
    // Kein Token in der Git-Konfiguration des Aufgabenordners auf dem Server.
    expect(readFileSync('/home/baxos/baxos/tasks/t-1732400000000gh001/repo/.git/config', 'utf8')).not.toContain(GH)
    expect(await hub.disconnect()).toBe('')
  })
})
