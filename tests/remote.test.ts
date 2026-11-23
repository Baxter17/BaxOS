import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { AttentionItem, Project, Task } from '../src/shared/types'
import type { RemoteJob, RemoteJobStatus, RemoteTaskState } from '../src/shared/remoteTypes'
import type { StepRequest, StepResult } from '../src/main/pipeline'
import { CHECK_COMMAND, execBytes, GITHUB_SECRET, frameJob, HOST_KEY_COMMAND, INSTALL_COMMAND, jobAction, jobIdOf, KEEP_FAILED_MS, parseCheck, parseFingerprints, parseTarget, partialUsage, RemoteHub, runnerCommand, runnerFiles, serverPackage, serverRepo, sshArgs, sshProblem, stepResultOf, taskKey, TARGET_SECRET, TOKEN_SECRET, UPLOAD_JS, type Exec } from '../src/main/remote'

const TOKEN = 'sk-ant-oat01-GEHEIM_abcdefghijklmnopqrstuvwxyz0123456789'

describe('SSH-Argumente und Befehle', () => {
  it('liest das Ziel streng', () => {
    expect(parseTarget('baxos@server.de')).toEqual({ user: 'baxos', host: 'server.de', port: 22 })
    expect(parseTarget('baxos@1.2.3.4:2222')).toEqual({ user: 'baxos', host: '1.2.3.4', port: 2222 })
    for (const bad of ['server.de', '-oProxyCommand=x@h', 'baxos@-oProxyCommand=x', 'baxos@h;rm', 'baxos@h:0', 'baxos@h:99999', 'ba xos@h', 'baxos@h $(id)']) expect(parseTarget(bad), bad).toBeNull()
  })

  it('BatchMode, ohne Benutzer-Konfiguration und Weiterleitungen, eigener Schlüssel, eigene known_hosts, kein Geheimnis in argv', () => {
    const args = sshArgs({ user: 'baxos', host: 'h.de', port: 2222 }, { key: '/r/mein ssh/baxos_ed25519', knownHosts: '/r/mein ssh/known_hosts' }, runnerCommand('secret'))
    expect(args.slice(0, 2)).toEqual(['-F', 'none'])
    expect(args).toEqual(expect.arrayContaining(['BatchMode=yes', 'IdentitiesOnly=yes', 'UserKnownHostsFile="/r/mein ssh/known_hosts"', 'StrictHostKeyChecking=yes', 'ForwardAgent=no', 'ClearAllForwardings=yes', 'UpdateHostKeys=no', '/r/mein ssh/baxos_ed25519', '2222', 'baxos@h.de']))
    expect(args.indexOf('--')).toBe(args.indexOf('baxos@h.de') - 1)
    expect(args.join(' ')).not.toContain('sk-ant')
    expect(args.at(-1)).toBe('cd "$HOME/baxos" && exec node runner.js secret')
    // Nur beim ersten Kontakt nimmt ssh einen unbekannten Server-Schlüssel an (in eine eigene Datei).
    expect(sshArgs({ user: 'baxos', host: 'h.de', port: 22 }, { key: 'k', knownHosts: 'n' }, 'x', true)).toContain('StrictHostKeyChecking=accept-new')
  })

  it('liest Fingerabdrücke aus ssh-keygen -lf', () => {
    expect(parseFingerprints('256 SHA256:abcDEF+/123= [127.0.0.1]:2222 (ED25519)\nquatsch\n')).toEqual([{ bits: '256', fingerprint: 'SHA256:abcDEF+/123=', type: 'ED25519' }])
    expect(HOST_KEY_COMMAND).toBe('ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub')
  })

  it('Runner-Befehle nur mit harmlosen Argumenten', () => {
    expect(runnerCommand('cleanup', ['t-abc-1', '--repo'])).toContain('runner.js cleanup t-abc-1 --repo')
    expect(() => runnerCommand('status', ['x; rm -rf ~'])).toThrow()
    expect(() => runnerCommand('status', ['$(id)'])).toThrow()
    expect(() => runnerCommand('rm -rf'))
      .toThrow()
  })

  it('Aufgabenordner und Job-IDs', () => {
    expect(taskKey('1732345678901-ab3cd')).toBe('t-1732345678901ab3cd')
    expect(jobIdOf('1732345678901-ab3cd', 2)).toBe('t-1732345678901ab3cd-2')
    expect(serverRepo('/home/baxos', '1-ab')).toBe('/home/baxos/baxos/tasks/t-1ab/repo')
  })

  it('Hochlade-Skript und Paketdatei', () => {
    expect(UPLOAD_JS).not.toContain("'")
    expect(JSON.parse(serverPackage('0.3.330'))).toMatchObject({ type: 'module', dependencies: { '@anthropic-ai/claude-agent-sdk': '0.3.330' } })
    expect(INSTALL_COMMAND).toContain('npm install')
    expect(parseCheck('NODE=v22.1.0\nGIT=git version 2.43\nNPM=10.1\nUID=1001\nHOME=/home/baxos\n')).toEqual({ node: 'v22.1.0', git: 'git version 2.43', npm: '10.1', uid: 1001, home: '/home/baxos' })
    expect(CHECK_COMMAND).toContain('id -u')
  })

  it('übersetzt ssh-Fehler in einen Satz', () => {
    expect(sshProblem('baxos@h: Permission denied (publickey).', 255)).toContain('authorized_keys')
    expect(sshProblem('Host key verification failed.', 255)).toContain('Server-Schlüssel')
    expect(sshProblem('ssh: connect to host h port 22: Connection refused', 255)).toContain('nicht erreichbar')
  })

  it('nimmt runner.js mit allen Chunks, auch über Umwege', () => {
    const files: Record<string, string> = {
      'runner.js': 'import { a } from "./chunks/policy-1.js";\nconst sdk = await import("@anthropic-ai/claude-agent-sdk")',
      'chunks/policy-1.js': 'import { b } from "./facts-2.js"\nimport { x } from "node:fs"',
      'chunks/facts-2.js': 'export const b = 1'
    }
    const got = runnerFiles('/out/main', (p) => Buffer.from(files[p.replace(/\\/g, '/').replace('/out/main/', '')]))
    expect(got.map((f) => f.path).sort()).toEqual(['chunks/facts-2.js', 'chunks/policy-1.js', 'runner.js'])
  })
})

describe('Job-Format und Zustände', () => {
  it('erste Zeile JSON, dann genau das Bundle', () => {
    const job = { id: 't-a-1', taskKey: 't-a', branch: 'baxos/a', baseSha: 'f'.repeat(40), bundleBytes: 0, full: true, model: 'm', systemPrompt: 's', prompt: 'p', maxBudgetUsd: 1, maxTurns: 5, allowedCommands: [], autoApprove: false } satisfies RemoteJob
    const buf = frameJob(job, Buffer.from([1, 2, 3, 10, 4]))
    const nl = buf.indexOf(10)
    expect(JSON.parse(buf.subarray(0, nl).toString())).toMatchObject({ id: 't-a-1', bundleBytes: 5 })
    expect([...buf.subarray(nl + 1)]).toEqual([1, 2, 3, 10, 4])
  })

  it('Teilkosten: SDK-Kosten gelten, sonst Schätzung aus den Token', () => {
    const u = { model: 'sonnet', inputTokens: 1_000_000, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0 }
    expect(partialUsage({ costUsd: 0, tokens: 1_000_000, usage: [u] })).toMatchObject({ costUsd: 3, usage: [{ costUsd: 3 }] })
    expect(partialUsage({ costUsd: 0.5, tokens: 1_000_000, usage: [u] })).toMatchObject({ costUsd: 0.5, usage: [{ costUsd: 0.5 }] })
    expect(partialUsage({ costUsd: 0.2, tokens: 10, usage: [] })).toMatchObject({ costUsd: 0.2, usage: [{ model: 'unbekannt', costUsd: 0.2 }] })
    expect(partialUsage({ costUsd: 0, tokens: 0, usage: [] })).toMatchObject({ costUsd: 0, usage: [] })
  })

  it('bildet Job-Zustände auf die Aufgabe ab', () => {
    const base: RemoteJobStatus = { id: 'j', taskKey: 't', state: 'laeuft', startedAt: '', updatedAt: '', tail: ['a', 'b'] }
    expect(jobAction(base)).toEqual({ kind: 'laeuft', lines: ['a', 'b'] })
    expect(jobAction({ ...base, state: 'fertig', result: { text: 'ok', costUsd: 1, tokens: 2, commits: 1 } }).kind).toBe('fertig')
    expect(jobAction({ ...base, state: 'fehler', error: 'npm fehlt' })).toMatchObject({ kind: 'fehler', state: 'fehler', message: expect.stringContaining('npm fehlt') })
    expect(jobAction({ ...base, state: 'abgebrochen' })).toMatchObject({ kind: 'fehler', state: 'abgebrochen' })
    expect(jobAction({ ...base, state: 'fehler', error: 'x', partial: { costUsd: 0.3, tokens: 5, usage: [] } })).toMatchObject({ partial: { costUsd: 0.3 } })
    expect(jobAction(undefined)).toMatchObject({ kind: 'fehler', message: expect.stringContaining('nicht mehr da') })
    expect(stepResultOf({ text: 't', sessionId: 's', costUsd: 0.5, tokens: 9, commits: 2, stopped: 'budget' })).toEqual({ text: 't', sessionId: 's', tokens: 9, costUsd: 0.5, stopped: 'budget', connections: ['Cloud-Server'] })
  })
})

// ── Hub mit echtem git und einer ssh-Attrappe ──────────────────────────────────

const git = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@x', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@x' } }).trim()

function repo(): { dir: string; head: string } {
  const dir = mkdtempSync(join(tmpdir(), 'remote-hub-'))
  git(dir, 'init', '-q', '-b', 'main')
  git(dir, 'config', 'user.name', 'Thomas')
  git(dir, 'config', 'user.email', 'thomas@example.com')
  writeFileSync(join(dir, 'a.txt'), 'eins\n')
  git(dir, 'add', 'a.txt')
  git(dir, 'commit', '-q', '-m', 'Anfang')
  git(dir, 'switch', '-q', '-c', 'baxos/abc')
  return { dir, head: git(dir, 'rev-parse', 'HEAD') }
}

interface Call {
  cmd: string
  args: string[]
  input?: Buffer
}

/** Öffentlicher Host-Schlüssel des „Servers“ für den ersten Kontakt (ssh-keygen -lf liest ihn wirklich). */
let hostPub = ''
function hostKey(): string {
  if (hostPub) return hostPub
  const d = mkdtempSync(join(tmpdir(), 'remote-hostkey-'))
  execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', join(d, 'k')])
  hostPub = execFileSync('cat', [join(d, 'k.pub')], { encoding: 'utf8' }).trim().split(' ').slice(0, 2).join(' ')
  return hostPub
}

function hub(opts: { ssh: (remoteCmd: string, input?: Buffer) => { code?: number; out: string | Buffer; err?: string }; tasks?: Task[]; ready?: boolean; github?: string; remotePush?: boolean; now?: () => number }) {
  const root = mkdtempSync(join(tmpdir(), 'remote-root-'))
  const calls: Call[] = []
  const secrets: Record<string, string> = { [TARGET_SECRET]: 'baxos@server.test:22', [TOKEN_SECRET]: TOKEN, ...(opts.github ? { [GITHUB_SECRET]: opts.github } : {}) }
  const tasks = opts.tasks ?? []
  const log = { resumed: [] as [string, StepResult][], failed: [] as string[], partials: [] as ({ costUsd: number; tokens: number } | undefined)[], usage: [] as { costUsd: number }[], patches: [] as [string, Partial<RemoteTaskState>][], said: [] as string[], items: [] as Omit<AttentionItem, 'id' | 'at'>[], discarded: [] as string[], booked: 0 }
  const exec: Exec = async (cmd, args, o) => {
    calls.push({ cmd, args, input: o.input })
    if (cmd !== 'ssh') return execBytes(cmd, args, o)
    // Erster Kontakt: ssh schreibt den Server-Schlüssel in die angegebene Datei.
    if (args.includes('StrictHostKeyChecking=accept-new')) {
      const file = args[args.findIndex((a) => a.startsWith('UserKnownHostsFile=')) as number].replace(/^UserKnownHostsFile="(.*)"$/, '$1')
      writeFileSync(file, `server.test ${hostKey()}\n`)
    }
    const r = opts.ssh(args.at(-1)!, o.input)
    return { code: r.code ?? 0, stdout: Buffer.isBuffer(r.out) ? r.out : Buffer.from(r.out), stderr: r.err ?? '' }
  }
  const runnerDir = join(root, 'out')
  mkdirSync(join(runnerDir, 'chunks'), { recursive: true })
  writeFileSync(join(runnerDir, 'runner.js'), 'import { p } from "./chunks/policy-x.js"\n')
  writeFileSync(join(runnerDir, 'chunks', 'policy-x.js'), 'export const p = 1\n')
  if (opts.ready) {
    mkdirSync(join(root, 'ssh'), { recursive: true })
    writeFileSync(join(root, 'ssh', 'baxos_ed25519'), 'key')
    writeFileSync(join(root, 'ssh', 'baxos_ed25519.pub'), 'ssh-ed25519 AAAATEST baxos-desktop')
    writeFileSync(join(root, 'ssh', 'known_hosts'), 'server.test ssh-ed25519 AAAAHOST\n')
    writeFileSync(join(root, 'remote.json'), JSON.stringify({ ready: true, home: '/home/baxos' }))
  }
  const project: Project = { id: 'p1', name: 'immomvp', repo: 'thomas/immomvp', path: '/x', teams: ['coding'], defaultBranch: 'main', allowedCommands: ['npm test'], implement: { merge: true }, ...(opts.remotePush !== undefined ? { remotePush: opts.remotePush } : {}) }
  const h = new RemoteHub({
    root,
    runnerDir,
    sdkVersion: () => '0.3.330',
    secret: (n) => secrets[n],
    setSecret: (n, v) => {
      if (v) secrets[n] = v
      else delete secrets[n]
      return ''
    },
    tasks: () => tasks,
    task: (id) => tasks.find((t) => t.id === id) ?? null,
    projectOf: () => project,
    workPath: (t) => t.workspace?.path ?? null,
    env: () => ({ ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@x', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@x' }),
    enqueue: (_team, job) => void job(),
    resume: async (id, r) => void log.resumed.push([id, r]),
    failed: (id, m, _s, partial) => {
      log.failed.push(m)
      log.partials.push(partial)
      const t = tasks.find((x) => x.id === id)
      if (t) t.status = 'fehler'
    },
    setRemote: (id, patch) => {
      log.patches.push([id, patch])
      const t = tasks.find((x) => x.id === id)
      if (t) t.remote = { ...t.remote!, ...patch }
    },
    discard: (id) => {
      log.discarded.push(id)
      const t = tasks.find((x) => x.id === id)
      if (t) t.status = 'verworfen'
    },
    say: (_t, _r, _w, text) => void log.said.push(text),
    attention: (i) => void log.items.push(i),
    book: (_team, usage) => void ((log.booked += usage.length), log.usage.push(...usage)),
    autoApprove: () => true,
    probeModel: () => 'sonnet',
    claude: () => '/Programme/Claude Code/claude',
    changed: () => {},
    exec,
    ...(opts.now ? { now: opts.now } : {})
  })
  return { h, calls, log, root, secrets, tasks }
}

const req: StepRequest = { role: 'executor', model: 'sonnet', system: 'REMOTE-SYSTEM', prompt: 'Auftrag', tools: true, stream: true, maxBudgetUsd: 3, resume: undefined }
const taskOf = (dir: string, remote?: RemoteTaskState): Task => ({ id: '1732345678901-ab3cd', team: 'coding', text: 'Export bauen', status: 'cloud', attempts: 1, tokens: 0, budget: 1, createdAt: '2026-11-23T10:00:00Z', chatId: 'c-1', workspace: { projectId: 'p1', project: 'immomvp', branch: 'baxos/abc', path: dir, worktree: true }, ...(remote ? { remote } : {}) })

/** Bytes der Bundles in allen ssh-Aufrufen dürfen das Token nie enthalten, argv sowieso nicht. */
function noSecretInArgs(calls: Call[]): void {
  for (const c of calls) expect(c.args.join(' '), c.cmd).not.toContain(TOKEN)
}

describe('RemoteHub: Start mit Basis-Bundle', () => {
  it('erster Job: ganzes Bundle des Branches über stdin, Job-Felder aus Aufgabe und Projekt', async () => {
    const r = repo()
    const inputs: Buffer[] = []
    const { h, calls, log } = hub({ ready: true, ssh: (cmd, input) => (inputs.push(input ?? Buffer.alloc(0)), cmd.includes('runner.js start') ? { out: '{"ok":true}' } : { code: 1, out: '' }) })
    const t = taskOf(r.dir, { state: 'gewaehlt' })
    log.patches.length = 0
    expect(await h.start(t, req)).toEqual({ jobId: 't-1732345678901ab3cd-1', jobs: 1 })
    const buf = inputs[0]
    const nl = buf.indexOf(10)
    const job = JSON.parse(buf.subarray(0, nl).toString()) as RemoteJob
    expect(job).toMatchObject({ id: 't-1732345678901ab3cd-1', taskKey: 't-1732345678901ab3cd', branch: 'baxos/abc', baseSha: r.head, full: true, model: 'sonnet', systemPrompt: 'REMOTE-SYSTEM', prompt: 'Auftrag', maxBudgetUsd: 3, allowedCommands: ['npm test'], autoApprove: true, author: { name: 'Thomas', email: 'thomas@example.com' } })
    expect(job.bundleBytes).toBe(buf.length - nl - 1)
    // Job-Nummer steht an der Aufgabe, bevor gesendet wird.
    expect(log.patches[0]).toEqual([t.id, { jobs: 1, jobId: 't-1732345678901ab3cd-1' }])
    const file = join(r.dir, '..', `remote-test-${Date.now()}.bundle`)
    writeFileSync(file, buf.subarray(nl + 1))
    expect(git(r.dir, 'bundle', 'list-heads', file)).toContain('refs/heads/baxos/abc')
    noSecretInArgs(calls)
  })

  it('Nachbesserung: nur der Zuwachs seit dem Server-Stand, bei „need-full“ einmal das volle Bundle', async () => {
    const r = repo()
    writeFileSync(join(r.dir, 'b.txt'), 'zwei\n')
    git(r.dir, 'add', 'b.txt')
    git(r.dir, 'commit', '-q', '-m', 'Lokal weiter')
    const jobs: RemoteJob[] = []
    let refuse = true
    const { h } = hub({
      ready: true,
      ssh: (_cmd, input) => {
        const b = input!
        jobs.push(JSON.parse(b.subarray(0, b.indexOf(10)).toString()))
        if (refuse) {
          refuse = false
          return { code: 3, out: '{"ok":false,"error":"Dem Server fehlt die Basis des Bundles.","code":"need-full"}' }
        }
        return { out: '{"ok":true}' }
      }
    })
    const t = taskOf(r.dir, { state: 'fertig', jobs: 1, serverHead: r.head })
    expect((await h.start(t, { ...req, resume: 'srv-1' })).jobId).toBe('t-1732345678901ab3cd-2')
    expect(jobs[0]).toMatchObject({ full: false, resume: 'srv-1' })
    expect(jobs[1]).toMatchObject({ full: true })
    expect(jobs[0].bundleBytes).toBeLessThan(jobs[1].bundleBytes)
  })

  it('Antwort verloren: derselbe Job wird nachgefragt und bei „doppelt“ übernommen, nicht zweimal gestartet', async () => {
    const r = repo()
    const cmds: string[] = []
    let starts = 0
    const { h } = hub({
      ready: true,
      ssh: (cmd) => {
        cmds.push(cmd)
        if (cmd.includes('runner.js start')) return ++starts === 1 ? { code: 255, out: '', err: 'Connection reset by peer' } : { code: 1, out: '{"ok":false,"error":"Den Job gibt es schon.","code":"doppelt"}' }
        if (cmd.includes('runner.js status t-1732345678901ab3cd-1')) return { out: JSON.stringify({ ok: true, jobs: [{ id: 't-1732345678901ab3cd-1', taskKey: 't-1732345678901ab3cd', state: 'laeuft', startedAt: '', updatedAt: '' }] }) }
        return { out: '{"ok":true}' }
      }
    })
    expect(await h.start(taskOf(r.dir, { state: 'gewaehlt' }), req)).toEqual({ jobId: 't-1732345678901ab3cd-1', jobs: 1 })
    expect(starts).toBe(2)
    expect(cmds.some((c) => c.includes('cancel'))).toBe(false)
  })

  it('nur mit eigener Arbeitskopie (worktree)', async () => {
    const r = repo()
    const { h } = hub({ ready: true, ssh: () => ({ out: '{"ok":true}' }) })
    const t = taskOf(r.dir)
    t.workspace = { ...t.workspace!, worktree: false }
    await expect(h.start(t, req)).rejects.toThrow('eigener Arbeitskopie')
  })

  it('gleicher Stand wie auf dem Server: kein Bundle', async () => {
    const r = repo()
    const jobs: RemoteJob[] = []
    const { h } = hub({ ready: true, ssh: (_c, input) => (jobs.push(JSON.parse(input!.subarray(0, input!.indexOf(10)).toString())), { out: '{"ok":true}' }) })
    await h.start(taskOf(r.dir, { state: 'fertig', jobs: 1, serverHead: r.head }), req)
    expect(jobs[0]).toMatchObject({ bundleBytes: 0, full: false })
  })

  it('verweigert nicht Committetes und fremde Branches', async () => {
    const r = repo()
    const { h } = hub({ ready: true, ssh: () => ({ out: '{"ok":true}' }) })
    writeFileSync(join(r.dir, 'a.txt'), 'geändert\n')
    await expect(h.start(taskOf(r.dir), req)).rejects.toThrow('nicht committete')
    git(r.dir, 'checkout', '-q', '--', 'a.txt')
    git(r.dir, 'switch', '-q', 'main')
    await expect(h.start(taskOf(r.dir), req)).rejects.toThrow('ausgecheckt')
  })
})

describe('RemoteHub: Einrichtung', () => {
  it('lädt Runner samt Chunks hoch, installiert das SDK in fester Version, Token nur über stdin', async () => {
    const seen: { cmd: string; input: string }[] = []
    const doctor = { ok: true, node: '22.1.0', nodeOk: true, git: 'git 2.43', gitOk: true, npm: '10', freeMb: 9000, diskOk: true, sdk: '0.3.330', sdkOk: true, token: true, home: '/home/baxos', user: 'baxos', root: false, problems: [] }
    const { h, calls, root } = hub({
      ssh: (cmd, input) => {
        seen.push({ cmd, input: input?.toString('utf8') ?? '' })
        if (cmd === CHECK_COMMAND) return { out: 'NODE=v22.1.0\nGIT=git version 2.43\nNPM=10.1\nUID=1001\nHOME=/home/baxos\n' }
        if (cmd.includes('runner.js doctor 0.3.330')) return { out: JSON.stringify({ ok: true, doctor }) }
        if (cmd.includes('runner.js secret')) return { out: '{"ok":true}' }
        return { out: '{"ok":true}' }
      }
    })
    // Erster Kontakt: nur Fingerabdruck, nichts hochgeladen, kein Token übertragen.
    expect(await h.setup()).toContain('Fingerabdruck')
    const fp = h.status().hostKey
    expect(fp?.confirmed).toBe(false)
    expect(fp?.fingerprints[0].fingerprint).toMatch(/^SHA256:/)
    expect(fp?.fingerprints[0].type).toBe('ED25519')
    expect(seen.map((x) => x.cmd)).toEqual([CHECK_COMMAND])
    expect(calls.find((c) => c.cmd === 'ssh')!.args).toContain('StrictHostKeyChecking=accept-new')
    expect(existsSync(join(root, 'ssh', 'known_hosts'))).toBe(false)
    expect(h.ready()).toBe(false)
    // Ohne Bestätigung verbindet BaxOS nicht weiter.
    expect(await h.doctor()).toContain('Fingerabdruck')
    expect(await h.confirmHost(true)).toBe('Eingerichtet. Mach einen Probelauf.')
    expect(h.status().hostKey?.confirmed).toBe(true)
    expect(existsSync(join(root, 'ssh', 'known_hosts'))).toBe(true)
    // Nach der Bestätigung nur noch streng gegen known_hosts.
    expect(calls.filter((c) => c.cmd === 'ssh').slice(1).every((c) => c.args.includes('StrictHostKeyChecking=yes'))).toBe(true)
    expect(existsSync(join(root, 'ssh', 'baxos_ed25519'))).toBe(true)
    expect(h.ready()).toBe(true)
    expect(h.home()).toBe('/home/baxos')
    const upload = seen.find((x) => x.cmd.includes('node -e'))!
    const files = (JSON.parse(upload.input) as { files: { path: string; data: string }[] }).files
    expect(files.map((f) => f.path).sort()).toEqual(['chunks/policy-x.js', 'package.json', 'runner.js'])
    expect(Buffer.from(files.find((f) => f.path === 'package.json')!.data, 'base64').toString()).toContain('"@anthropic-ai/claude-agent-sdk": "0.3.330"')
    expect(seen.some((x) => x.cmd === INSTALL_COMMAND)).toBe(true)
    // Das Token geht genau einmal über stdin an „runner secret“ und nie in argv.
    expect(seen.filter((x) => x.input.includes(TOKEN)).map((x) => x.cmd)).toEqual([runnerCommand('secret')])
    // Ohne GitHub-Token in BaxOS wird ein altes auf dem Server aktiv gelöscht.
    expect(seen.find((x) => x.cmd === runnerCommand('secret', ['github']))?.input).toBe('')
    noSecretInArgs(calls)
    expect(h.status()).toMatchObject({ ready: true, token: true, targetLabel: 'baxos@server.test', tokenCommand: '"/Programme/Claude Code/claude" setup-token' })
  })

  it('„Stimmt nicht“ verwirft den Fingerabdruck, nichts wird übertragen', async () => {
    const seen: string[] = []
    const { h, root } = hub({ ssh: (cmd) => (seen.push(cmd), cmd === CHECK_COMMAND ? { out: 'NODE=v22.1.0\nGIT=g\nNPM=1\nUID=1001\nHOME=/home/baxos\n' } : { out: '{"ok":true}' }) })
    expect(await h.setup()).toContain('Fingerabdruck')
    expect(await h.confirmHost(false)).toBe('')
    expect(h.status().hostKey).toBeUndefined()
    expect(h.status().message).toContain('nichts übertragen')
    expect(existsSync(join(root, 'ssh', 'known_hosts'))).toBe(false)
    expect(existsSync(join(root, 'ssh', 'known_hosts.neu'))).toBe(false)
    expect(seen).toEqual([CHECK_COMMAND])
    expect(await h.confirmHost(true)).toContain('keinen Fingerabdruck')
  })

  it('verweigert root und zu altes Node', async () => {
    let check = 'NODE=v22.1.0\nGIT=g\nNPM=1\nUID=0\nHOME=/root\n'
    const { h } = hub({ ssh: (cmd) => (cmd === CHECK_COMMAND ? { out: check } : { out: '{"ok":true}' }) })
    expect(await h.setup()).toContain('Fingerabdruck')
    expect(await h.confirmHost(true)).toContain('root')
    check = 'NODE=v18.2.0\nGIT=g\nNPM=1\nUID=1001\nHOME=/home/baxos\n'
    expect(await h.setup()).toContain('Node v18.2.0')
    expect(h.setTarget('root@server.de')).toContain('Nicht als root')
    expect(h.setTarget('quatsch')).toContain('So sieht das Ziel aus')
  })
})

describe('RemoteHub: Abgleich und Abholen', () => {
  /** „Server“: Klon der Arbeitskopie mit einem neuen Commit, daraus das Rück-Bundle. */
  function serverResult(local: string, base: string): Buffer {
    const srv = mkdtempSync(join(tmpdir(), 'remote-srv-'))
    git(srv, 'clone', '-q', '-b', 'baxos/abc', local, 'repo')
    const repoDir = join(srv, 'repo')
    writeFileSync(join(repoDir, 'cloud.txt'), 'aus der Cloud\n')
    git(repoDir, 'add', 'cloud.txt')
    git(repoDir, 'commit', '-q', '-m', 'Cloud')
    return execFileSync('git', ['bundle', 'create', '-q', '-', `${base}..refs/heads/baxos/abc`], { cwd: repoDir })
  }

  it('fertiger Job: Bundle nach refs/remotes/baxos-cloud, ff-merge, Kosten im Master, Pipeline läuft weiter', async () => {
    const r = repo()
    const bundle = serverResult(r.dir, r.head)
    const t = taskOf(r.dir, { state: 'laeuft', jobId: 't-1732345678901ab3cd-1', jobs: 1 })
    const cmds: string[] = []
    const status: RemoteJobStatus = { id: 't-1732345678901ab3cd-1', taskKey: 't-1732345678901ab3cd', state: 'fertig', startedAt: '', updatedAt: '', result: { text: 'Gebaut.', sessionId: 'srv-1', costUsd: 0.42, tokens: 10, commits: 1, usage: [{ model: 'sonnet', inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0.42 }] } }
    const { h, log } = hub({
      ready: true,
      tasks: [t],
      ssh: (cmd) => {
        cmds.push(cmd)
        if (cmd.includes('runner.js status')) return { out: JSON.stringify({ ok: true, jobs: [status] }) }
        if (cmd.includes('runner.js bundle')) return { out: bundle }
        return { out: '{"ok":true}' }
      }
    })
    await h.poll()
    // Windows-git ist langsamer: bis zu 15 s auf das Abholen warten statt fester 300 ms
    for (let i = 0; i < 150 && !log.resumed.length && !log.failed.length; i++) await new Promise((res) => setTimeout(res, 100))
    expect(log.failed).toEqual([])
    expect(existsSync(join(r.dir, 'cloud.txt'))).toBe(true)
    expect(git(r.dir, 'rev-parse', 'refs/remotes/baxos-cloud/baxos/abc')).toBe(git(r.dir, 'rev-parse', 'HEAD'))
    expect(git(r.dir, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('baxos/abc')
    expect(log.resumed).toHaveLength(1)
    expect(log.resumed[0][1]).toMatchObject({ text: 'Gebaut.', sessionId: 'srv-1', costUsd: 0.42 })
    expect(log.items[0]).toMatchObject({ kind: 'rueckfrage', title: 'Cloud-Aufgabe fertig', chatId: 'c-1' })
    expect(log.items[0].detail).toMatch(/0,42/)
    expect(log.booked).toBe(1)
    expect(t.remote?.serverHead).toBe(git(r.dir, 'rev-parse', 'HEAD'))
    expect(cmds.some((c) => c.includes('runner.js cleanup t-1732345678901ab3cd-1'))).toBe(true)
  })

  it('laufend: letzte Zeilen; gescheitert: Fehler an der Aufgabe; verworfen: Job beenden und aufräumen', async () => {
    const r = repo()
    const a = taskOf(r.dir, { state: 'laeuft', jobId: 't-aaa-1', jobs: 1 })
    const b = { ...taskOf(r.dir, { state: 'laeuft', jobId: 't-bbb-1', jobs: 1 }), id: 'b' }
    const c = { ...taskOf(r.dir, { state: 'laeuft', jobId: 't-ccc-1', jobs: 1 }), id: 'c', status: 'verworfen' as const }
    const jobs: RemoteJobStatus[] = [
      { id: 't-aaa-1', taskKey: 't-aaa', state: 'laeuft', startedAt: '', updatedAt: '', tail: ['Bash: npm test', 'Abgelehnt: git push'] },
      { id: 't-bbb-1', taskKey: 't-bbb', state: 'fehler', startedAt: '', updatedAt: '', error: 'Der Job lief nicht mehr.' },
      { id: 't-ccc-1', taskKey: 't-ccc', state: 'laeuft', startedAt: '', updatedAt: '' }
    ]
    const cmds: string[] = []
    const { h, log } = hub({ ready: true, tasks: [a, b, c], ssh: (cmd) => (cmds.push(cmd), cmd.includes('status') ? { out: JSON.stringify({ ok: true, jobs }) } : { out: '{"ok":true}' }) })
    await h.poll()
    expect(a.remote?.lines).toEqual(['Bash: npm test', 'Abgelehnt: git push'])
    expect(log.failed[0]).toContain('Der Job lief nicht mehr.')
    expect(cmds).toEqual(expect.arrayContaining([expect.stringContaining('cancel t-ccc-1'), expect.stringContaining('cleanup t-ccc-1 --repo')]))
    expect(c.remote?.cleaned).toBe(true)
  })

  it('gescheitert mit Teilkosten: Ledger und Aufgabe bekommen sie, einmal', async () => {
    const r = repo()
    const a = taskOf(r.dir, { state: 'laeuft', jobId: 't-aaa-1', jobs: 1 })
    const partial = { costUsd: 0, tokens: 1_000_000, usage: [{ model: 'sonnet', inputTokens: 1_000_000, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0 }] }
    const jobs: RemoteJobStatus[] = [{ id: 't-aaa-1', taskKey: 't-aaa', state: 'fehler', startedAt: '', updatedAt: '', error: 'Zeit', partial }]
    const { h, log } = hub({ ready: true, tasks: [a], ssh: (cmd) => (cmd.includes('status') ? { out: JSON.stringify({ ok: true, jobs }) } : { out: '{"ok":true}' }) })
    await h.poll()
    expect(log.partials[0]).toEqual({ costUsd: 3, tokens: 1_000_000 })
    expect(log.usage).toEqual([expect.objectContaining({ model: 'sonnet', costUsd: 3 })])
    expect(a.remote?.booked).toBe('t-aaa-1')
  })

  it('verworfen nach Abbruch: Teilkosten ins Ledger, dann aufräumen', async () => {
    const r = repo()
    const c = { ...taskOf(r.dir, { state: 'abgebrochen', jobId: 't-ccc-1', jobs: 1 }), status: 'verworfen' as const }
    const jobs: RemoteJobStatus[] = [{ id: 't-ccc-1', taskKey: 't-ccc', state: 'abgebrochen', startedAt: '', updatedAt: '', partial: { costUsd: 0.25, tokens: 9, usage: [] } }]
    const { h, log } = hub({ ready: true, tasks: [c], ssh: (cmd) => (cmd.includes('status') ? { out: JSON.stringify({ ok: true, jobs }) } : { out: '{"ok":true}' }) })
    await h.poll()
    expect(log.usage).toEqual([expect.objectContaining({ costUsd: 0.25 })])
    expect(c.remote?.cleaned).toBe(true)
  })

  it('Aufgaben mit Fehler: Aufgabenordner auf dem Server nach 7 Tagen weg, vorher nicht', async () => {
    const r = repo()
    const now = Date.parse('2026-11-23T12:00:00Z')
    const old = { ...taskOf(r.dir, { state: 'fehler', jobId: 't-old-1', jobs: 1, endedAt: new Date(now - KEEP_FAILED_MS - 1000).toISOString() }), id: 'old', status: 'fehler' as const }
    const fresh = { ...taskOf(r.dir, { state: 'fehler', jobId: 't-new-1', jobs: 1, endedAt: new Date(now - 60_000).toISOString() }), id: 'new', status: 'fehler' as const }
    const cmds: string[] = []
    const { h } = hub({ ready: true, now: () => now, tasks: [old, fresh], ssh: (cmd) => (cmds.push(cmd), cmd.includes('status') ? { out: '{"ok":true,"jobs":[]}' } : { out: '{"ok":true}' }) })
    await h.poll()
    expect(cmds.some((x) => x.includes('cleanup t-old-1 --repo'))).toBe(true)
    expect(cmds.some((x) => x.includes('t-new-1'))).toBe(false)
    expect(old.remote?.cleaned).toBe(true)
    expect(fresh.remote?.cleaned).toBeUndefined()
  })

  it('„Server aufräumen“ behält nur laufende Cloud-Aufgaben', async () => {
    const r = repo()
    const running = taskOf(r.dir, { state: 'laeuft', jobId: 't-1732345678901ab3cd-1', jobs: 1 })
    const done = { ...taskOf(r.dir, { state: 'fertig', jobId: 't-x-1', jobs: 1 }), id: 'x', status: 'wartet' as const }
    let input = ''
    const { h } = hub({ ready: true, tasks: [running, done], ssh: (cmd, i) => (cmd.includes('runner.js prune') ? ((input = i?.toString() ?? ''), { out: '{"ok":true,"jobs":2,"tasks":1}' }) : { out: '{"ok":true}' }) })
    expect(await h.pruneServer()).toBe('')
    expect(JSON.parse(input)).toEqual({ keep: ['t-1732345678901ab3cd'] })
    expect(done.remote?.cleaned).toBe(true)
    expect(running.remote?.cleaned).toBeUndefined()
    expect(h.status().message).toContain('1 Aufgabenordner')
  })

  it('offline: Fehler am Stand, die Aufgabe bleibt in der Cloud', async () => {
    const r = repo()
    const a = taskOf(r.dir, { state: 'laeuft', jobId: 't-aaa-1', jobs: 1 })
    const { h } = hub({ ready: true, tasks: [a], ssh: () => ({ code: 255, out: '', err: 'ssh: connect to host server.test port 22: Connection refused' }) })
    await h.poll()
    expect(a.status).toBe('cloud')
    expect(a.remote?.error).toBe('Der Server ist nicht erreichbar.')
  })

  it('Abbrechen beendet den Job und verwirft die Aufgabe', async () => {
    const r = repo()
    const a = taskOf(r.dir, { state: 'laeuft', jobId: 't-aaa-1', jobs: 1 })
    const cmds: string[] = []
    const { h, log } = hub({ ready: true, tasks: [a], ssh: (cmd) => (cmds.push(cmd), { out: '{"ok":true}' }) })
    expect(await h.cancel(a.id)).toBe('')
    expect(cmds[0]).toContain('runner.js cancel t-aaa-1')
    expect(log.discarded).toEqual([a.id])
    expect(await h.cancel(a.id)).toContain('nicht in der Cloud')
  })
})

describe('RemoteHub: optionaler Push vom Server', () => {
  const GH = 'ghp_TESTtoken0123456789abcdefABCDEF'
  const jobOf = async (o: { github?: string; remotePush?: boolean }): Promise<RemoteJob> => {
    const r = repo()
    let job: RemoteJob | null = null
    const { h, calls } = hub({ ready: true, ...o, ssh: (_c, input) => ((job = JSON.parse(input!.subarray(0, input!.indexOf(10)).toString())), { out: '{"ok":true}' }) })
    await h.start(taskOf(r.dir), req)
    for (const c of calls) expect(c.args.join(' ')).not.toContain(GH)
    expect(job ? JSON.stringify(job) : '').not.toContain(GH)
    return job!
  }

  it('pushBranch nur mit GitHub-Token und der eigenen Einwilligung „vor der Prüfung pushen“ (nicht implement.merge)', async () => {
    expect(await jobOf({ github: GH, remotePush: true })).toMatchObject({ pushBranch: true, pushUrl: 'https://github.com/thomas/immomvp.git' })
    expect((await jobOf({ github: GH, remotePush: false })).pushBranch).toBeUndefined()
    // implement.merge = true steht im Projekt der Tests, reicht aber nicht.
    expect((await jobOf({ github: GH })).pushBranch).toBeUndefined()
    expect((await jobOf({ remotePush: true })).pushBranch).toBeUndefined()
  })

  it('GitHub-Token geht nur über stdin an „runner secret github“, leer löscht', async () => {
    const seen: { cmd: string; input: string }[] = []
    const doctor = { ok: true, node: '22', nodeOk: true, git: 'g', gitOk: true, npm: '1', freeMb: 9000, diskOk: true, sdk: '0.3.330', sdkOk: true, token: true, githubToken: true, home: '/home/baxos', user: 'baxos', root: false, problems: [] }
    const { h, calls, secrets } = hub({ ready: true, ssh: (cmd, input) => (seen.push({ cmd, input: input?.toString() ?? '' }), cmd.includes('doctor') ? { out: JSON.stringify({ ok: true, doctor }) } : { out: '{"ok":true}' }) })
    expect(await h.setGithubToken('kein token!')).toContain('GitHub-Token')
    expect(await h.setGithubToken(GH)).toBe('')
    expect(secrets[GITHUB_SECRET]).toBe(GH)
    expect(seen.filter((x) => x.input.includes(GH)).map((x) => x.cmd)).toEqual([runnerCommand('secret', ['github'])])
    noSecretInArgs(calls)
    for (const c of calls) expect(c.args.join(' ')).not.toContain(GH)
    expect(await h.setGithubToken('')).toBe('')
    expect(secrets[GITHUB_SECRET]).toBeUndefined()
    expect(seen.at(-2)).toEqual({ cmd: runnerCommand('secret', ['github']), input: '' })
    expect(h.status().githubToken).toBe(false)
  })

  it('GitHub-Token entfernen: ehrlich, wenn der Server es nicht löschen konnte', async () => {
    const { h, secrets } = hub({ ready: true, github: GH, ssh: () => ({ code: 255, out: '', err: 'Connection refused' }) })
    const msg = await h.setGithubToken('')
    expect(secrets[GITHUB_SECRET]).toBeUndefined()
    expect(msg).toContain('Lokal entfernt, auf dem Server aber nicht gelöscht')
    expect(msg).toContain('secret.env')
    // Ohne Verbindung (nie eingerichtet): ebenfalls ehrlich.
    const other = hub({ github: GH, ssh: () => ({ out: '{"ok":true}' }) })
    expect(await other.h.setGithubToken('')).toContain('keine Verbindung')
  })

  it('schon vom Server gepusht: lokaler Stand von origin wird nachgetragen, kein zweiter Push nötig', async () => {
    const r = repo()
    const srv = mkdtempSync(join(tmpdir(), 'remote-srv-'))
    git(srv, 'clone', '-q', '-b', 'baxos/abc', r.dir, 'repo')
    writeFileSync(join(srv, 'repo', 'c.txt'), 'c\n')
    git(join(srv, 'repo'), 'add', 'c.txt')
    git(join(srv, 'repo'), 'commit', '-q', '-m', 'Cloud')
    const head = git(join(srv, 'repo'), 'rev-parse', 'HEAD')
    const bundle = execFileSync('git', ['bundle', 'create', '-q', '-', `${r.head}..refs/heads/baxos/abc`], { cwd: join(srv, 'repo') })
    const t = taskOf(r.dir, { state: 'laeuft', jobId: 't-p-1', jobs: 1 })
    const status: RemoteJobStatus = { id: 't-p-1', taskKey: 't-p', state: 'fertig', startedAt: '', updatedAt: '', result: { text: 'ok', costUsd: 0.1, tokens: 1, commits: 1, head, pushed: true } }
    const { h, log } = hub({ ready: true, tasks: [t], ssh: (cmd) => (cmd.includes('status') ? { out: JSON.stringify({ ok: true, jobs: [status] }) } : cmd.includes('bundle') ? { out: bundle } : { out: '{"ok":true}' }) })
    await h.poll()
    for (let i = 0; i < 150 && !log.said.join(' ').includes('schon auf GitHub gepusht') && !log.failed.length; i++) await new Promise((res) => setTimeout(res, 100))
    expect(git(r.dir, 'rev-parse', 'refs/remotes/origin/baxos/abc')).toBe(head)
    expect(t.remote?.pushedHead).toBe(head)
    expect(log.said.join(' ')).toContain('schon auf GitHub gepusht')
  })
})
