import { spawn, spawnSync } from 'node:child_process'
import { appendFileSync, closeSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statfsSync, statSync, writeFileSync } from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { dirname, join } from 'node:path'
import { agentEnv } from '../main/policy'
import { projektLauf, projektSdkOptions } from '../main/projektwissen'
import { REMOTE_ID, type RemoteDoctor, type RemoteJob, type RemoteJobResult, type RemoteJobStatus, type RemotePartial } from '../shared/remoteTypes'
import { scrub } from '../main/projects'
import { pushBlock, pushEnv, pushRefspec, remoteVerdict, REMOTE_TOOLS, sandboxArgs, sandboxEnv, SCRUB_PREFIX, validPushUrl, type Sandbox } from './policy'

/*
 * BaxOS-Runner: läuft auf dem eigenen Server unter dem Benutzer „baxos“ (ohne sudo), Ordner ~/baxos.
 * BaxOS ruft ihn über ssh auf, Geheimnisse und Bundles kommen nur über stdin. Befehle:
 *   start              Job-JSON (eine Zeile) und Basis-Bundle über stdin, startet den Lauf abgekoppelt
 *   status [id]        Stand aller Jobs (oder eines), tote Jobs werden zu „fehler“
 *   events <id> <ab>   Protokollzeilen ab Zeile <ab>
 *   cancel <id>        Lauf beenden (SIGTERM, dann SIGKILL an alle Prozesse des Laufs)
 *   bundle <id>        git bundle baseSha..Branch auf stdout
 *   cleanup <id> [--repo]  Job (und Aufgabenordner) löschen, erst wenn kein Prozess des Laufs mehr lebt
 *   prune              Aufgabenordner und Jobs löschen, die nicht in der Liste auf stdin stehen (JSON {keep})
 *   doctor <sdk>       Node, git, Platz, SDK-Version, Token, Sandbox (bubblewrap)
 *   secret [github]    Claude-Token (oder GitHub-Token) über stdin nach secret.env (600), leer = löschen
 *   forget             Token löschen und den über stdin genannten Schlüssel aus authorized_keys nehmen
 * Ausgabe immer JSON auf stdout (außer bundle). Testmodus: BAXOS_RUNNER_FAKE=1 ersetzt den Agenten durch eine
 * Attrappe, die eine Datei ändert und committet (und Anweisungen „BASH: …“ und „DATEI: …“ aus dem Prompt
 * ausführt, so wie der echte Agent über die Rechte und die Sandbox).
 *
 * Sandbox: Jeder erlaubte Bash-Befehl des Agenten läuft in bubblewrap (policy.ts, sandboxed). Ohne bubblewrap
 * gelten „immer erlauben“ und der Automatik-Modus nicht, nur lesende und git-Befehle.
 */

const BASE = process.env.BAXOS_RUNNER_HOME || join(homedir(), 'baxos')
const JOBS = join(BASE, 'jobs')
const TASKS = join(BASE, 'tasks')
const SECRET_FILE = join(BASE, 'secret.env')
const HEARTBEAT_MS = 15_000
/** Ohne Herzschlag so lange gilt ein Job als tot. */
const DEAD_MS = 3 * 60_000
/** Höchstdauer eines Laufs, danach Abbruch. */
const MAX_RUNTIME_MS = 4 * 60 * 60_000
const MIN_NODE = 20
const MIN_FREE_MB = 2048
/** Merkmal in der Umgebung aller Prozesse eines Laufs (Runner, Claude-CLI, Shells, bwrap). Kein Geheimnis. */
export const JOB_ENV = 'BAXOS_RUNNER_JOB'
/** Testmodus mit Attrappe: nur dann sind Pfade als Push-Ziel erlaubt. */
const TEST_MODE = process.env.BAXOS_RUNNER_FAKE === '1'

class Fail extends Error {
  constructor(
    message: string,
    readonly code = 'fehler'
  ) {
    super(message)
  }
}

/** Verbrauch des laufenden Agenten, auch wenn er scheitert oder abgebrochen wird (Teilkosten). */
const spent: RemotePartial = { costUsd: 0, tokens: 0, usage: [] }

const out = (v: unknown): void => void process.stdout.write(`${JSON.stringify(v)}\n`)
const now = (): string => new Date().toISOString()
const validId = (id: unknown): id is string => typeof id === 'string' && REMOTE_ID.test(id)
const BRANCH = /^baxos\/[A-Za-z0-9._-]{1,64}$/
const SHA = /^[0-9a-f]{40}$/

/** Umgebung für die git-Aufrufe des Runners: Hooks und fsmonitor aus (agentEnv), keine globale oder System-Konfiguration. */
export function gitEnv(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  return { ...agentEnv(env), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
}

/** Git ohne Shell, mit abgeschalteten Hooks (gitEnv). Wirft mit der Fehlermeldung von Git. */
function git(args: string[], cwd: string, opts: { input?: Buffer; allowFail?: boolean } = {}): string {
  const r = spawnSync('git', args, { cwd, env: gitEnv(), input: opts.input, maxBuffer: 64 * 1024 * 1024 })
  if (r.error) throw new Fail(`git fehlt auf dem Server: ${r.error.message}`)
  if (r.status !== 0 && !opts.allowFail) throw new Fail(`git ${args[0]}: ${String(r.stderr).trim().slice(0, 400)}`)
  return r.status === 0 ? String(r.stdout).trim() : ''
}

function readJsonFile<T>(file: string): T | null {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as T
  } catch {
    return null
  }
}

/** Atomar schreiben: erst Temp-Datei, dann umbenennen. */
function writeJsonFile(file: string, v: unknown): void {
  const tmp = `${file}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(v, null, 1))
  renameSync(tmp, file)
}

const jobDir = (id: string): string => join(JOBS, id)
const repoDir = (taskKey: string): string => join(TASKS, taskKey, 'repo')
const statusFile = (id: string): string => join(jobDir(id), 'status.json')
const beatFile = (id: string): string => join(jobDir(id), 'heartbeat')
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

/** Herzschlag in einer eigenen Datei, damit status.json nur bei echten Zustandswechseln geschrieben wird. */
function readBeat(id: string): string | undefined {
  try {
    const v = readFileSync(beatFile(id), 'utf8').trim()
    return Number.isNaN(Date.parse(v)) ? undefined : v
  } catch {
    return undefined
  }
}

function readStatus(id: string): RemoteJobStatus | null {
  return readJsonFile<RemoteJobStatus>(statusFile(id))
}

function patchStatus(id: string, patch: Partial<RemoteJobStatus>): RemoteJobStatus {
  const cur = readStatus(id)
  if (!cur) throw new Fail(`Den Job ${id} gibt es nicht.`, 'unbekannt')
  const next = { ...cur, ...patch, updatedAt: now() }
  writeJsonFile(statusFile(id), next)
  return next
}

function readJob(id: string): RemoteJob {
  if (!validId(id)) throw new Fail('Ungültige Job-ID.')
  const job = readJsonFile<RemoteJob>(join(jobDir(id), 'job.json'))
  if (!job) throw new Fail(`Den Job ${id} gibt es nicht.`, 'unbekannt')
  return job
}

function log(id: string, kind: string, text: string): void {
  appendFileSync(join(jobDir(id), 'events.jsonl'), `${JSON.stringify({ at: now(), kind, text: text.slice(0, 600) })}\n`)
}

async function readStdin(limit = 2 * 1024 * 1024 * 1024): Promise<Buffer> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const c of process.stdin) {
    size += (c as Buffer).length
    if (size > limit) throw new Fail('Die Eingabe ist zu groß.')
    chunks.push(c as Buffer)
  }
  return Buffer.concat(chunks)
}

/** Prüft das Job-Format aus der ersten stdin-Zeile. */
export function validJob(j: unknown): j is RemoteJob {
  const o = j as Partial<RemoteJob> | null
  return (
    !!o &&
    validId(o.id) &&
    validId(o.taskKey) &&
    typeof o.branch === 'string' &&
    BRANCH.test(o.branch) &&
    typeof o.baseSha === 'string' &&
    (o.probe ? o.baseSha === '' || SHA.test(o.baseSha) : SHA.test(o.baseSha)) &&
    typeof o.bundleBytes === 'number' &&
    o.bundleBytes >= 0 &&
    typeof o.full === 'boolean' &&
    typeof o.model === 'string' &&
    typeof o.systemPrompt === 'string' &&
    typeof o.prompt === 'string' &&
    typeof o.maxBudgetUsd === 'number' &&
    o.maxBudgetUsd > 0 &&
    typeof o.maxTurns === 'number' &&
    Array.isArray(o.allowedCommands) &&
    o.allowedCommands.every((c) => typeof c === 'string') &&
    typeof o.autoApprove === 'boolean' &&
    (o.pushBranch === undefined || typeof o.pushBranch === 'boolean') &&
    (o.pushUrl === undefined || (typeof o.pushUrl === 'string' && validPushUrl(o.pushUrl, TEST_MODE))) &&
    (o.author === undefined || (typeof o.author.name === 'string' && typeof o.author.email === 'string' && /^[^\n\r]{1,100}$/.test(o.author.name) && /^[^\s]{1,100}$/.test(o.author.email)))
  )
}

const DEFAULT_AUTHOR = { name: 'BaxOS Cloud', email: 'baxos-cloud@localhost' }

/**
 * .git des Aufgabenordners auf einen bekannten, harmlosen Stand bringen. Läuft vor dem Agenten und nach ihm,
 * bevor der Runner selbst git aufruft (Commit, Push, Bundle): .git muss ein echter Ordner sein, die
 * Konfiguration wird neu geschrieben (kein Proxy, kein insteadOf, kein fsmonitor, keine Filter), Hooks leer,
 * keine Umleitungen (commondir, alternates, worktrees).
 */
export function sealRepo(repo: string, author: { name: string; email: string } = DEFAULT_AUTHOR): void {
  const dir = join(repo, '.git')
  const st = lstatSync(dir, { throwIfNoEntry: false })
  if (!st || !st.isDirectory() || st.isSymbolicLink()) throw new Fail('Der .git-Ordner im Aufgabenordner ist kein echter Ordner mehr. Der Server rührt ihn nicht an.')
  for (const f of ['commondir', 'gitdir', 'config.worktree', 'worktrees', 'objects/info/alternates', 'objects/info/http-alternates', 'info/attributes']) rmSync(join(dir, f), { recursive: true, force: true })
  // Format des Objektspeichers aus der alten Konfiguration übernehmen (sha256-Repos), sonst nichts.
  const format = spawnSync('git', ['config', '--file', join(dir, 'config'), '--get', 'extensions.objectformat'], { env: gitEnv(), encoding: 'utf8' }).stdout?.trim()
  const cfg = join(dir, 'config')
  const tmp = `${cfg}.${process.pid}.tmp`
  writeFileSync(tmp, `[core]\n\trepositoryformatversion = ${format === 'sha256' ? 1 : 0}\n\tfilemode = true\n\tbare = false\n\tlogallrefupdates = true\n`)
  renameSync(tmp, cfg)
  if (format === 'sha256') git(['config', '--file', cfg, 'extensions.objectformat', 'sha256'], repo)
  git(['config', '--file', cfg, 'user.name', author.name], repo)
  git(['config', '--file', cfg, 'user.email', author.email], repo)
  rmSync(join(dir, 'hooks'), { recursive: true, force: true })
  mkdirSync(join(dir, 'hooks'))
}

/** Aufgabenordner auf den Stand des PCs bringen. Wirft „need-full“, wenn der Server die Basis nicht hat. */
function prepareRepo(job: RemoteJob, bundle: Buffer): string {
  const repo = repoDir(job.taskKey)
  const author = job.author ?? DEFAULT_AUTHOR
  if (job.probe) {
    if (!existsSync(join(repo, '.git'))) {
      mkdirSync(repo, { recursive: true })
      git(['init', '-q', '-b', job.branch], repo)
      sealRepo(repo, author)
      git(['commit', '-q', '--allow-empty', '-m', 'Probelauf: Anfang'], repo)
    }
    sealRepo(repo, author)
    return git(['rev-parse', 'HEAD'], repo)
  }
  const file = join(jobDir(job.id), 'base.bundle')
  if (bundle.length) writeFileSync(file, bundle)
  if (!existsSync(join(repo, '.git'))) {
    if (!job.full || !bundle.length) throw new Fail('Der Aufgabenordner fehlt auf dem Server.', 'need-full')
    mkdirSync(join(TASKS, job.taskKey), { recursive: true })
    git(['clone', '-q', '--no-checkout', '-b', job.branch, file, repo], join(TASKS, job.taskKey))
  }
  sealRepo(repo, author)
  if (bundle.length) {
    if (spawnSync('git', ['bundle', 'verify', '-q', file], { cwd: repo, env: gitEnv() }).status !== 0) throw new Fail('Dem Server fehlt die Basis des Bundles.', 'need-full')
    git(['fetch', '-q', file, `refs/heads/${job.branch}`], repo)
  }
  if (!git(['cat-file', '-t', `${job.baseSha}^{commit}`], repo, { allowFail: true })) throw new Fail('Der Server hat den Ausgangsstand nicht.', 'need-full')
  // Der Server folgt dem PC: Branch genau auf den Ausgangsstand, Arbeitsverzeichnis sauber (Abhängigkeiten bleiben).
  git(['checkout', '-q', '-f', '-B', job.branch, job.baseSha], repo)
  git(['clean', '-q', '-fd'], repo)
  if (existsSync(file)) rmSync(file)
  return job.baseSha
}

async function cmdStart(): Promise<void> {
  const raw = await readStdin()
  const nl = raw.indexOf(10)
  if (nl < 0) throw new Fail('Kein Job auf stdin.')
  let job: unknown
  try {
    job = JSON.parse(raw.subarray(0, nl).toString('utf8'))
  } catch {
    throw new Fail('Der Job ist kein gültiges JSON.')
  }
  if (!validJob(job)) throw new Fail('Der Job hat ein ungültiges Format.')
  const bundle = raw.subarray(nl + 1)
  if (bundle.length !== job.bundleBytes) throw new Fail(`Bundle unvollständig (${bundle.length} von ${job.bundleBytes} Bytes).`)
  if (existsSync(jobDir(job.id))) throw new Fail(`Den Job ${job.id} gibt es schon.`, 'doppelt')
  mkdirSync(jobDir(job.id), { recursive: true })
  let base: string
  try {
    base = prepareRepo(job, bundle)
  } catch (err) {
    rmSync(jobDir(job.id), { recursive: true, force: true })
    throw err
  }
  const stored: RemoteJob = { ...job, baseSha: base, bundleBytes: 0 }
  writeJsonFile(join(jobDir(job.id), 'job.json'), stored)
  writeJsonFile(statusFile(job.id), { id: job.id, taskKey: job.taskKey, state: 'laeuft', startedAt: now(), updatedAt: now() } satisfies RemoteJobStatus)
  writeFileSync(beatFile(job.id), now())
  log(job.id, 'info', job.probe ? 'Probelauf gestartet.' : `Gestartet auf ${job.branch}.`)
  // Abgekoppelt: eigene Prozessgruppe, Ausgabe in eine Datei. Die SSH-Verbindung darf danach gehen. Das Merkmal
  // JOB_ENV erben alle Prozesse des Laufs; daran findet „cancel“/„cleanup“ sie, auch in anderen Gruppen.
  const logFd = openSync(join(jobDir(job.id), 'runner.log'), 'a')
  const child = spawn(process.execPath, [process.argv[1], 'run', job.id], { cwd: BASE, detached: true, stdio: ['ignore', logFd, logFd], env: { ...process.env, [JOB_ENV]: job.id } })
  closeSync(logFd)
  child.unref()
  patchStatus(job.id, { pid: child.pid, pgid: child.pid })
  out({ ok: true, id: job.id, baseSha: base })
}

/** Wert aus secret.env. Das Claude-Token nur für den SDK-Prozess, das GitHub-Token nur für git push des Runners. */
function readSecret(name: 'CLAUDE_CODE_OAUTH_TOKEN' | 'GITHUB_TOKEN'): string {
  try {
    const m = new RegExp(`^${name}=(.+)$`, 'm').exec(readFileSync(SECRET_FILE, 'utf8'))
    return m ? m[1].trim() : ''
  } catch {
    return ''
  }
}
const readToken = (): string => readSecret('CLAUDE_CODE_OAUTH_TOKEN')

/**
 * Push des Arbeits-Branches durch den Runner selbst, am Ende des Jobs. Ohne Token oder ohne Auftrag geschieht
 * nichts. Kein Force, nie der Zielbranch, keine CI-Dateien, Token nur in der Umgebung dieses einen git-Aufrufs,
 * globale Konfiguration und Proxy aus. Gepusht wird refs/heads/<branch>, nicht HEAD.
 */
function pushBranch(job: RemoteJob, repo: string, commits: number): Pick<RemoteJobResult, 'pushed' | 'pushError'> {
  if (!job.pushBranch) return {}
  const token = readSecret('GITHUB_TOKEN')
  if (!token) return { pushed: false }
  const ref = `refs/heads/${job.branch}`
  // Auch gelöschte Dateien zählen: eine gelöschte Workflow-Datei ist ebenfalls eine Änderung an der CI.
  const changed = git(['diff', '--name-only', '--no-renames', job.baseSha, ref, '--'], repo).split('\n')
  const blocked = pushBlock(job.branch, job.pushUrl, changed, commits, TEST_MODE)
  if (blocked) return { pushed: false, pushError: blocked }
  const r = spawnSync('git', ['push', '--porcelain', '--no-verify', job.pushUrl!, pushRefspec(job.branch)], { cwd: repo, env: pushEnv(gitEnv(), token), encoding: 'utf8', timeout: 5 * 60_000 })
  if (r.status === 0) return { pushed: true }
  return { pushed: false, pushError: scrub(`${r.stderr || r.error?.message || ''}`, token).split('\n').slice(-3).join(' ').slice(0, 400) || 'git push ist gescheitert.' }
}

interface AgentRun extends Omit<RemoteJobResult, 'commits' | 'head'> {}

/** Läuft bubblewrap auf diesem Server (Programm da, unprivilegierte User-Namespaces erlaubt)? '' = ja, sonst der Grund. */
export function bwrapProblem(bwrap = 'bwrap'): string {
  const v = spawnSync(bwrap, ['--version'], { encoding: 'utf8' })
  if (v.error || v.status !== 0) return 'bubblewrap fehlt. Als root installieren: apt install bubblewrap'
  const r = spawnSync(bwrap, ['--die-with-parent', '--unshare-pid', '--unshare-ipc', '--new-session', '--ro-bind', '/', '/', '--proc', '/proc', '--dev', '/dev', '--tmpfs', '/tmp', '--clearenv', '--', '/bin/true'], { encoding: 'utf8', timeout: 20_000 })
  if (r.status === 0) return ''
  const err = String(r.stderr || '').trim().split('\n').pop() ?? ''
  return `bubblewrap startet nicht (${err.slice(0, 160) || `Code ${r.status}`}). Wahrscheinlich sind unprivilegierte User-Namespaces abgeschaltet: als root „sysctl -w kernel.unprivileged_userns_clone=1“ bzw. unter Ubuntu das AppArmor-Profil von bubblewrap (apt install --reinstall bubblewrap apparmor).`
}

/** Sandbox für den Aufgabenordner, oder null mit Grund. Geprüft mit genau den Argumenten des Laufs. */
function sandboxFor(repo: string): { sandbox: Sandbox | null; problem: string } {
  if (process.env.BAXOS_RUNNER_NO_SANDBOX === '1') return { sandbox: null, problem: 'Sandbox im Testmodus abgeschaltet.' }
  const problem = bwrapProblem()
  if (problem) return { sandbox: null, problem }
  const home = homedir()
  const uid = typeof process.getuid === 'function' ? process.getuid() : -1
  const dirs = [join(home, '.claude'), join(home, '.ssh'), join(home, '.config', 'gh'), join(home, '.aws'), join(home, '.docker'), `/run/user/${uid}`].filter((d) => d !== BASE && lstatSync(d, { throwIfNoEntry: false })?.isDirectory())
  const files = ['.claude.json', '.netrc', '.git-credentials', '.npmrc', '.gitconfig', '.bash_history'].map((f) => join(home, f)).filter((f) => lstatSync(f, { throwIfNoEntry: false })?.isFile())
  const sandbox: Sandbox = { bwrap: 'bwrap', home, base: BASE, repo, hideDirs: dirs, hideFiles: files, env: sandboxEnv(process.env, dirname(process.execPath)) }
  const r = spawnSync('bwrap', [...sandboxArgs(sandbox), '--', '/bin/true'], { encoding: 'utf8', timeout: 20_000 })
  if (r.status !== 0) return { sandbox: null, problem: `Die Sandbox ließ sich für den Aufgabenordner nicht aufbauen: ${String(r.stderr || '').trim().slice(0, 200)}` }
  return { sandbox, problem: '' }
}

/** Werkzeugaufruf der Attrappe: Bash wie der echte Agent über Rechte und Sandbox, mit dem Claude-Token in der Umgebung der Shell. */
function fakeBash(job: RemoteJob, repo: string, sandbox: Sandbox | null, command: string): string {
  const roots = { cwd: repo, read: [repo], write: [repo] }
  const d = remoteVerdict('Bash', { command }, roots, { allowedCommands: job.allowedCommands, autoApprove: job.autoApprove, sandbox })
  log(job.id, 'tool', `Bash: ${command.slice(0, 200)}`)
  if (!d.allow) {
    log(job.id, 'abgelehnt', `${command.slice(0, 120)}: ${d.reason}`)
    return `[abgelehnt] ${d.reason}`
  }
  // So startet auch die Claude-CLI ihre Shell: mit ihrer eigenen Umgebung, in der das Token steht.
  const env = { ...agentEnv(process.env), CLAUDE_CODE_OAUTH_TOKEN: readToken() || 'kein-token' }
  const r = spawnSync('/bin/bash', ['-c', String(d.input?.command ?? command)], { cwd: repo, env, encoding: 'utf8', timeout: 5 * 60_000, maxBuffer: 16 * 1024 * 1024 })
  return `${r.stdout ?? ''}${r.stderr ?? ''}`.slice(-20_000)
}

/** Attrappe für Tests: ändert eine Datei und committet, ohne Modell. */
async function fakeAgent(job: RemoteJob, repo: string, sandbox: Sandbox | null): Promise<AgentRun> {
  const delay = Number(process.env.BAXOS_RUNNER_FAKE_MS ?? 1500)
  log(job.id, 'tool', 'Write: cloud-probe.txt')
  // Auch die Attrappe geht durch die Rechte: so zeigt der Testlauf, dass push gesperrt bleibt.
  const roots = { cwd: repo, read: [repo], write: [repo] }
  const push = remoteVerdict('Bash', { command: 'git push origin HEAD' }, roots, { allowedCommands: job.allowedCommands, autoApprove: job.autoApprove, sandbox })
  log(job.id, 'abgelehnt', `git push: ${push.reason}`)
  const outputs: string[] = []
  for (const line of job.prompt.split('\n')) {
    const m = /^(BASH|DATEI): (.+)$/.exec(line)
    if (!m) continue
    if (m[1] === 'BASH') outputs.push(fakeBash(job, repo, sandbox, m[2]))
    else {
      const file = join(repo, m[2])
      if (!file.startsWith(`${repo}/`) || m[2].split('/').includes('.git')) continue
      mkdirSync(dirname(file), { recursive: true })
      appendFileSync(file, `geändert von Job ${job.id}\n`)
      log(job.id, 'tool', `Write: ${m[2]}`)
    }
  }
  appendFileSync(join(repo, 'cloud-probe.txt'), `Hallo aus der Cloud, Job ${job.id}\n`)
  await sleep(delay)
  git(['add', '-A'], repo)
  git(['commit', '-q', '-m', 'Cloud-Testlauf: cloud-probe.txt geändert'], repo)
  log(job.id, 'tool', 'Bash: git commit')
  spent.costUsd = 0.01
  spent.tokens = 100
  const shown = outputs.length ? `\n\nAusgaben:\n${outputs.join('\n---\n')}` : ''
  return { text: `cloud-probe.txt geändert und committet (Attrappe).${shown}\n\nErledigt:\n- cloud-probe.txt geändert\n\nOffen: nichts`, sessionId: job.resume ?? `fake-${job.id}`, costUsd: 0.01, tokens: 100 }
}

/** Kurztext eines Werkzeugaufrufs fürs Protokoll. */
function toolLine(name: string, input: Record<string, unknown>, repo: string): string {
  const rel = (p: unknown): string => (typeof p === 'string' ? p.replace(`${repo}/`, '') : '')
  if (name === 'Bash') return `Bash: ${String(input.command ?? '').replace(SCRUB_PREFIX, '').slice(0, 200)}`
  if (name === 'Read' || name === 'Edit' || name === 'Write' || name === 'MultiEdit') return `${name}: ${rel(input.file_path)}`
  if (name === 'Glob' || name === 'Grep') return `${name}: ${String(input.pattern ?? '').slice(0, 120)}`
  return name
}

type ModelUsage = RemotePartial['usage'][number]

/** Verbrauch aus den Antworten des Modells, je Nachricht nur einmal (das SDK wiederholt usage je Inhaltsblock). */
function trackUsage(seen: Map<string, ModelUsage>, model: string, id: string, u: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null } | undefined): void {
  if (!u) return
  seen.set(id, { model, inputTokens: u.input_tokens ?? 0, outputTokens: u.output_tokens ?? 0, cacheReadTokens: u.cache_read_input_tokens ?? 0, cacheWriteTokens: u.cache_creation_input_tokens ?? 0, costUsd: 0 })
  const by = new Map<string, ModelUsage>()
  for (const x of seen.values()) {
    const t = by.get(x.model) ?? { model: x.model, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0 }
    t.inputTokens += x.inputTokens
    t.outputTokens += x.outputTokens
    t.cacheReadTokens += x.cacheReadTokens
    t.cacheWriteTokens += x.cacheWriteTokens
    by.set(x.model, t)
  }
  spent.usage = [...by.values()]
  spent.tokens = spent.usage.reduce((s, x) => s + x.inputTokens + x.outputTokens, 0)
}

/** Der echte Lauf mit dem Agent-SDK, Rechte aus policy.ts, Token nur für den SDK-Prozess, Bash in der Sandbox. */
async function sdkAgent(job: RemoteJob, repo: string, abort: AbortController, sandbox: Sandbox | null): Promise<AgentRun> {
  const token = readToken()
  if (!token) throw new Fail('Auf dem Server fehlt das Claude-Token. Unter Verbindungen → Cloud-Server „Token übertragen“.')
  const sdk = await import('@anthropic-ai/claude-agent-sdk')
  const roots = { cwd: repo, read: [repo], write: [repo] }
  const rights = { allowedCommands: job.allowedCommands, autoApprove: job.autoApprove, sandbox }
  const BUILTIN = new Set(['Read', 'Glob', 'Grep', 'Edit', 'Write', 'MultiEdit', 'Bash', 'NotebookEdit'])
  const decide = (tool: string, input: Record<string, unknown>): ReturnType<typeof remoteVerdict> => {
    const d = remoteVerdict(tool, input, roots, rights)
    if (!d.allow) log(job.id, 'abgelehnt', `${toolLine(tool, input, repo)}: ${d.reason}`)
    return d
  }
  let text = ''
  const seen = new Map<string, ModelUsage>()
  const options: import('@anthropic-ai/claude-agent-sdk').Options = {
    model: job.model,
    // TERMINAL-KONTEXT: Preset claude_code, der Text von BaxOS wird angehängt; Einstellungen wie im Terminal
    // (CLAUDE.md, .claude/rules, Skills und Plugins des Servers). Werkzeuge und Rechte bleiben die des Runners.
    systemPrompt: { type: 'preset', preset: 'claude_code', append: job.systemPrompt },
    cwd: repo,
    tools: [...REMOTE_TOOLS],
    allowedTools: [],
    permissionMode: 'default',
    // Projekt-Hooks laufen auf dem Server nicht (keine Einwilligung dort), kritische Schlüssel überschreibt BaxOS.
    ...projektSdkOptions(projektLauf(repo, { hooks: false }, agentEnv(process.env)).projekt),
    maxTurns: job.maxTurns,
    maxBudgetUsd: job.maxBudgetUsd,
    abortController: abort,
    resume: job.resume,
    // Ohne Zugangsdaten anderer Dienste, Git-Hooks aus. Das Token nur hier, nicht in der Umgebung des Runners.
    // Bash-Befehle sehen es trotzdem nicht: sie laufen in der Sandbox mit leerer Umgebung und eigenem /proc.
    env: { ...agentEnv(process.env), CLAUDE_CODE_OAUTH_TOKEN: token },
    hooks: {
      PreToolUse: [
        {
          hooks: [
            async (input) => {
              if (input.hook_event_name !== 'PreToolUse') return {}
              const ti = (input.tool_input ?? {}) as Record<string, unknown>
              if (!BUILTIN.has(input.tool_name)) return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: `${input.tool_name} gibt es auf dem Server nicht.` } }
              const d = decide(input.tool_name, ti)
              if (!d.allow) return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: `BaxOS: ${d.reason}` } }
              return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', ...(d.input ? { updatedInput: d.input } : {}) } }
            }
          ]
        }
      ]
    },
    // Fallback, falls der Hook nicht greift: dieselbe Entscheidung, nie eine Frage.
    canUseTool: async (toolName, input) => {
      const d = decide(toolName, input)
      return d.allow ? { behavior: 'allow', updatedInput: d.input ?? input } : { behavior: 'deny', message: `BaxOS: ${d.reason}` }
    }
  }
  for await (const msg of sdk.query({ prompt: job.prompt, options })) {
    if (msg.type === 'assistant') {
      const m = msg.message as { id?: string; model?: string; usage?: Parameters<typeof trackUsage>[3]; content: { type: string; text?: string; name?: string; input?: unknown }[] }
      trackUsage(seen, m.model ?? job.model, m.id ?? msg.uuid, m.usage)
      for (const b of m.content) {
        if (b.type === 'text' && b.text?.trim()) {
          text = b.text
          log(job.id, 'text', b.text.trim().split('\n')[0])
        } else if (b.type === 'tool_use') log(job.id, 'tool', toolLine(b.name ?? '', (b.input ?? {}) as Record<string, unknown>, repo))
      }
    } else if (msg.type === 'result') {
      const usage = Object.entries(msg.modelUsage ?? {}).map(([model, u]) => ({ model, inputTokens: u.inputTokens, outputTokens: u.outputTokens, cacheReadTokens: u.cacheReadInputTokens, cacheWriteTokens: u.cacheCreationInputTokens, costUsd: u.costUSD }))
      const tokens = usage.reduce((s, u) => s + u.inputTokens + u.outputTokens, 0)
      const costUsd = msg.total_cost_usd ?? usage.reduce((s, u) => s + u.costUsd, 0)
      // Ab hier gilt der Verbrauch laut SDK, auch wenn der Lauf gleich als Fehler endet.
      spent.costUsd = costUsd
      spent.tokens = tokens
      if (usage.length) spent.usage = usage
      if (msg.subtype === 'error_max_budget_usd') return { text, sessionId: msg.session_id, costUsd, tokens, usage, stopped: 'budget' }
      if (msg.subtype !== 'success') throw new Fail(`Lauf abgebrochen (${msg.subtype}). ${msg.errors.join(' ')}`.trim())
      if (msg.is_error) throw new Fail(/authenticat|login|credential|token/i.test(msg.result) ? 'Claude-Anmeldung auf dem Server ungültig. Unter Verbindungen → Cloud-Server ein neues Token übertragen.' : msg.result.slice(0, 500))
      return { text: msg.result || text, sessionId: msg.session_id, costUsd, tokens, usage }
    }
  }
  throw new Fail('Der Lauf endete ohne Ergebnis.')
}

// ── Prozesse eines Laufs ────────────────────────────────────────────────────

/** Prozesse dieses Benutzers, die zum Lauf gehören: gleiche Prozessgruppe oder Merkmal JOB_ENV in der Umgebung. */
export function jobPids(id: string, pgid: number | undefined, self = process.pid): number[] {
  const mark = `${JOB_ENV}=${id}\0`
  const found: number[] = []
  let entries: string[] = []
  try {
    entries = readdirSync('/proc')
  } catch {
    return found
  }
  for (const e of entries) {
    if (!/^\d+$/.test(e)) continue
    const pid = Number(e)
    if (pid === self) continue
    try {
      const stat = readFileSync(`/proc/${pid}/stat`, 'utf8')
      // Feld 5 ist die Prozessgruppe; der Name in Klammern kann Leerzeichen enthalten.
      const after = stat.slice(stat.lastIndexOf(')') + 2).split(' ')
      if (after[0] === 'Z') continue
      if (pgid && Number(after[2]) === pgid) {
        found.push(pid)
        continue
      }
      if (readFileSync(`/proc/${pid}/environ`, 'latin1').includes(mark)) found.push(pid)
    } catch {
      // weg oder nicht unserer
    }
  }
  return found
}

/** Alle Prozesse des Laufs mit SIGKILL beenden und warten, bis keiner mehr lebt. true = alle tot. */
export async function killJob(id: string, pgid: number | undefined, waitMs = 10_000): Promise<boolean> {
  const end = Date.now() + waitMs
  for (;;) {
    const pids = jobPids(id, pgid)
    if (!pids.length) return true
    if (pgid) {
      try {
        process.kill(-pgid, 'SIGKILL')
      } catch {
        // Gruppe schon leer
      }
    }
    for (const pid of pids) {
      try {
        process.kill(pid, 'SIGKILL')
      } catch {
        // schon beendet
      }
    }
    if (Date.now() > end) return jobPids(id, pgid).length === 0
    await sleep(200)
  }
}

async function cmdRun(id: string): Promise<void> {
  const job = readJob(id)
  const repo = repoDir(job.taskKey)
  patchStatus(id, { pid: process.pid, pgid: process.pid })
  const beat = setInterval(() => {
    try {
      writeFileSync(beatFile(id), now())
    } catch {
      // Ordner gelöscht: der Lauf endet beim nächsten Schritt.
    }
  }, HEARTBEAT_MS)
  const abort = new AbortController()
  let cancelled = false
  let timedOut = false
  let finished = false
  const end = async (patch: Partial<RemoteJobStatus>): Promise<never> => {
    if (!finished) {
      finished = true
      clearInterval(beat)
      try {
        patchStatus(id, { ...patch, pid: undefined })
      } catch {
        // Job gelöscht
      }
    }
    // Nichts vom Lauf bleibt übrig: Claude-CLI, Shells, bwrap, Hintergrundprozesse.
    await killJob(id, process.pid)
    process.exit(0)
  }
  process.on('SIGTERM', () => {
    cancelled = true
    abort.abort()
    // Spätestens nach 8 s ist Schluss, auch wenn der Agent nicht auf den Abbruch hört. Teilkosten bleiben im Status.
    setTimeout(() => void end({ state: 'abgebrochen', error: 'Abgebrochen.', partial: { ...spent } }), 8_000).unref()
  })
  const limit = setTimeout(() => {
    timedOut = true
    abort.abort()
  }, MAX_RUNTIME_MS)
  try {
    const { sandbox, problem } = sandboxFor(repo)
    log(id, 'info', sandbox ? 'Bash-Befehle laufen in der Sandbox (bubblewrap).' : `Ohne Sandbox: nur lesende und git-Befehle, „immer erlauben“ und Automatik-Modus gelten nicht. ${problem}`)
    const r = TEST_MODE ? await fakeAgent(job, repo, sandbox) : await sdkAgent(job, repo, abort, sandbox)
    if (cancelled || readStatus(id)?.state === 'abgebrochen') throw new Fail('Abgebrochen.')
    // Erst wenn kein Prozess des Agenten mehr lebt, fasst der Runner das Repo an.
    if (!(await killJob(id, process.pid))) throw new Fail('Prozesse des Agenten ließen sich nicht beenden.')
    sealRepo(repo, job.author)
    const ref = `refs/heads/${job.branch}`
    const head0 = git(['symbolic-ref', '--short', '-q', 'HEAD'], repo, { allowFail: true })
    if (head0 !== job.branch) throw new Fail(`Im Aufgabenordner ist nicht mehr ${job.branch} ausgecheckt (${head0 || 'kein Branch'}). Das Ergebnis wird nicht übernommen.`)
    if (spawnSync('git', ['merge-base', '--is-ancestor', job.baseSha, ref], { cwd: repo, env: gitEnv() }).status !== 0) throw new Fail('Der Ausgangsstand fehlt im Arbeits-Branch (Geschichte umgeschrieben). Das Ergebnis wird nicht übernommen.')
    // Nicht Committetes geht in einen eigenen Commit, sonst fehlte es im Rück-Bundle.
    if (git(['status', '--porcelain'], repo)) {
      git(['add', '-A'], repo)
      git(['commit', '-q', '--no-verify', '-m', 'BaxOS Cloud: nicht committete Änderungen'], repo)
      log(id, 'info', 'Nicht committete Änderungen in einen eigenen Commit übernommen.')
    }
    const commits = Number(git(['rev-list', '--count', `${job.baseSha}..${ref}`], repo) || '0')
    const head = git(['rev-parse', ref], repo)
    const push = pushBranch(job, repo, commits)
    if (push.pushed) log(id, 'info', `${job.branch} gepusht.`)
    else if (push.pushError) log(id, 'fehler', `Push: ${push.pushError}`)
    log(id, 'info', `Fertig, ${commits} neue${commits === 1 ? 'r' : ''} Commit${commits === 1 ? '' : 's'}.`)
    clearTimeout(limit)
    await end({ state: 'fertig', result: { ...r, commits, head, ...push } })
  } catch (err) {
    clearTimeout(limit)
    cancelled = cancelled || readStatus(id)?.state === 'abgebrochen'
    const message = cancelled ? 'Abgebrochen.' : timedOut ? 'Der Lauf hat die Höchstdauer überschritten.' : err instanceof Error ? err.message : String(err)
    log(id, cancelled ? 'info' : 'fehler', message)
    await end({ state: cancelled ? 'abgebrochen' : 'fehler', error: message, partial: { ...spent } })
  }
}

/** Läuft der Prozess noch? EPERM heißt: es gibt ihn, er gehört nur jemand anderem. */
function alive(pid: number | undefined): boolean {
  if (!pid) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** Liest den Stand eines Jobs. Ein „laufender“ Job ohne Prozess oder Herzschlag wird zu „fehler“. */
export function checkAlive(s: RemoteJobStatus, isAlive: (pid?: number) => boolean, at = Date.now()): RemoteJobStatus | null {
  if (s.state !== 'laeuft') return null
  const beat = Date.parse(s.heartbeat ?? s.startedAt)
  const silent = at - beat > DEAD_MS
  if (s.pid && isAlive(s.pid) && !silent) return null
  if (!s.pid && !silent) return null
  return { ...s, state: 'fehler', error: 'Der Job lief nicht mehr (Server neu gestartet oder Prozess beendet).', pid: undefined }
}

function tail(id: string, n = 6): string[] {
  try {
    const lines = readFileSync(join(jobDir(id), 'events.jsonl'), 'utf8').split('\n').filter(Boolean).slice(-n)
    return lines.map((l) => {
      const e = JSON.parse(l) as { kind: string; text: string }
      return e.kind === 'text' ? e.text : `${e.kind === 'abgelehnt' ? 'Abgelehnt: ' : ''}${e.text}`
    })
  } catch {
    return []
  }
}

async function cmdStatus(id?: string): Promise<void> {
  const ids = id ? [id] : existsSync(JOBS) ? readdirSync(JOBS).filter(validId) : []
  const list: RemoteJobStatus[] = []
  for (const j of ids) {
    if (!validId(j)) throw new Fail('Ungültige Job-ID.')
    let s = readStatus(j)
    if (!s) continue
    s = { ...s, heartbeat: readBeat(j) ?? s.heartbeat }
    const dead = checkAlive(s, alive)
    if (dead) {
      // Reste des toten Laufs beenden, bevor der Job als gescheitert gilt.
      await killJob(j, s.pgid, 3000)
      writeJsonFile(statusFile(j), { ...dead, updatedAt: now() })
      log(j, 'fehler', dead.error ?? '')
      s = dead
    }
    list.push({ ...s, tail: tail(j) })
  }
  out({ ok: true, jobs: list })
}

function cmdEvents(id: string, from: string): void {
  readJob(id)
  const start = Math.max(0, Number(from) || 0)
  let lines: string[] = []
  try {
    lines = readFileSync(join(jobDir(id), 'events.jsonl'), 'utf8').split('\n').filter(Boolean)
  } catch {
    lines = []
  }
  out({ ok: true, from: start, next: lines.length, events: lines.slice(start, start + 500).map((l) => JSON.parse(l)) })
}

/**
 * Abbrechen: SIGTERM an den Runner des Laufs (er schreibt „abgebrochen“ samt Teilkosten), nach spätestens 12 s
 * SIGKILL an alle Prozesse des Laufs. Antwortet erst, wenn keiner mehr lebt.
 */
async function cmdCancel(id: string): Promise<void> {
  readJob(id)
  const s = readStatus(id)
  if (s?.state === 'laeuft' && s.pid) {
    try {
      process.kill(s.pid, 'SIGTERM')
    } catch {
      // schon beendet
    }
    for (let i = 0; i < 60 && alive(s.pid); i++) await sleep(200)
  }
  const dead = await killJob(id, s?.pgid)
  if (readStatus(id)?.state === 'laeuft') {
    patchStatus(id, { state: 'abgebrochen', error: 'Abgebrochen.', pid: undefined })
    log(id, 'info', 'Abgebrochen.')
  }
  if (!dead) throw new Fail('Prozesse des Laufs ließen sich nicht beenden.')
  out({ ok: true })
}

function cmdBundle(id: string): void {
  const job = readJob(id)
  const repo = repoDir(job.taskKey)
  sealRepo(repo, job.author)
  const count = Number(git(['rev-list', '--count', `${job.baseSha}..refs/heads/${job.branch}`], repo) || '0')
  if (!count) throw new Fail('Keine neuen Commits.', 'leer')
  const r = spawnSync('git', ['bundle', 'create', '-q', '-', `${job.baseSha}..refs/heads/${job.branch}`], { cwd: repo, env: gitEnv(), maxBuffer: 2 * 1024 * 1024 * 1024 })
  if (r.status !== 0) throw new Fail(`git bundle: ${String(r.stderr).trim().slice(0, 300)}`)
  process.stdout.write(r.stdout)
}

/** Job (und Aufgabenordner) löschen. Erst wenn kein Prozess des Laufs mehr lebt. */
async function cmdCleanup(id: string, repoToo: boolean): Promise<void> {
  // Der Job-Ordner kann schon weg sein (nach dem Abholen); der Aufgabenordner folgt aus der Job-ID (<taskKey>-<n>).
  const job = readJsonFile<RemoteJob>(join(jobDir(id), 'job.json'))
  const s = readStatus(id)
  if (s?.state === 'laeuft' && alive(s.pid)) throw new Fail('Der Job läuft noch. Erst abbrechen.')
  if (!(await killJob(id, s?.pgid))) throw new Fail('Prozesse des Laufs leben noch. Später erneut versuchen.')
  rmSync(jobDir(id), { recursive: true, force: true })
  const taskKey = job?.taskKey ?? id.replace(/-\d+$/, '')
  if (repoToo && validId(taskKey)) rmSync(join(TASKS, taskKey), { recursive: true, force: true })
  out({ ok: true })
}

/**
 * Server aufräumen: alles löschen, was nicht zu den Aufgaben auf stdin ({keep: [taskKey…]}) gehört. Laufende
 * Jobs (und ihre Aufgabenordner) bleiben immer.
 */
async function cmdPrune(): Promise<void> {
  let keep: string[] = []
  try {
    const j = JSON.parse((await readStdin(256 * 1024)).toString('utf8') || '{}') as { keep?: unknown }
    keep = Array.isArray(j.keep) ? j.keep.filter(validId) : []
  } catch {
    throw new Fail('Die Liste zum Aufräumen ist kein gültiges JSON.')
  }
  const busy = new Set(keep)
  let jobs = 0
  let tasks = 0
  for (const j of existsSync(JOBS) ? readdirSync(JOBS).filter(validId) : []) {
    const s = readStatus(j)
    const key = readJsonFile<RemoteJob>(join(jobDir(j), 'job.json'))?.taskKey ?? j.replace(/-\d+$/, '')
    const running = (s?.state === 'laeuft' && alive(s.pid)) || jobPids(j, s?.pgid).length > 0
    if (running) {
      busy.add(key)
      continue
    }
    if (busy.has(key)) continue
    rmSync(jobDir(j), { recursive: true, force: true })
    jobs++
  }
  for (const t of existsSync(TASKS) ? readdirSync(TASKS).filter(validId) : []) {
    if (busy.has(t)) continue
    rmSync(join(TASKS, t), { recursive: true, force: true })
    tasks++
  }
  out({ ok: true, jobs, tasks })
}

function version(cmd: string, args: string[]): string {
  const r = spawnSync(cmd, args, { encoding: 'utf8' })
  return r.status === 0 ? String(r.stdout).trim().split('\n')[0] : ''
}

function cmdDoctor(sdkWanted: string): void {
  const node = process.versions.node
  const nodeOk = Number(node.split('.')[0]) >= MIN_NODE
  const gitV = version('git', ['--version'])
  const npm = version('npm', ['--version'])
  let freeMb = 0
  try {
    mkdirSync(BASE, { recursive: true })
    const s = statfsSync(BASE)
    freeMb = Math.floor((s.bavail * s.bsize) / 1024 / 1024)
  } catch {
    freeMb = 0
  }
  const sdk = readJsonFile<{ version?: string }>(join(BASE, 'node_modules', '@anthropic-ai', 'claude-agent-sdk', 'package.json'))?.version ?? ''
  let token = false
  try {
    token = !!readToken() && (statSync(SECRET_FILE).mode & 0o077) === 0
  } catch {
    token = false
  }
  const root = typeof process.getuid === 'function' && process.getuid() === 0
  const bwrap = version('bwrap', ['--version'])
  const sandboxProblem = bwrapProblem()
  const problems: string[] = []
  if (!nodeOk) problems.push(`Node ${node} ist zu alt, nötig ist ${MIN_NODE} oder neuer.`)
  if (!gitV) problems.push('git fehlt auf dem Server.')
  if (!npm) problems.push('npm fehlt auf dem Server.')
  if (freeMb < MIN_FREE_MB) problems.push(`Nur ${freeMb} MB frei, nötig sind mindestens ${MIN_FREE_MB} MB.`)
  if (sdk !== sdkWanted) problems.push(sdk ? `Agent-SDK ${sdk} statt ${sdkWanted}.` : 'Das Agent-SDK ist nicht installiert.')
  if (!token) problems.push('Das Claude-Token fehlt oder secret.env ist nicht nur für den Benutzer lesbar.')
  if (root) problems.push('Der Runner läuft als root. Lege den Benutzer baxos ohne sudo an.')
  const report: RemoteDoctor = { ok: problems.length === 0, node, nodeOk, git: gitV, gitOk: !!gitV, npm, freeMb, diskOk: freeMb >= MIN_FREE_MB, sdk, sdkOk: sdk === sdkWanted, token, githubToken: !!readSecret('GITHUB_TOKEN'), home: homedir(), user: userInfo().username, root, bwrap, sandbox: !sandboxProblem, ...(sandboxProblem ? { sandboxProblem } : {}), problems }
  out({ ok: true, doctor: report })
}

async function cmdSecret(kind?: string): Promise<void> {
  const name = kind === 'github' ? 'GITHUB_TOKEN' : 'CLAUDE_CODE_OAUTH_TOKEN'
  const token = (await readStdin(64 * 1024)).toString('utf8').trim()
  // Leer löscht nur das GitHub-Token; das Claude-Token wird über „forget“ entfernt.
  if (!(kind === 'github' && !token) && !/^[A-Za-z0-9._-]{20,400}$/.test(token)) throw new Fail('Das Token hat ein ungültiges Format.')
  mkdirSync(BASE, { recursive: true, mode: 0o700 })
  let lines: string[] = []
  try {
    lines = readFileSync(SECRET_FILE, 'utf8').split('\n').filter((l) => l && !l.startsWith(`${name}=`))
  } catch {
    lines = []
  }
  if (token) lines.push(`${name}=${token}`)
  const tmp = `${SECRET_FILE}.${process.pid}.tmp`
  writeFileSync(tmp, lines.length ? `${lines.join('\n')}\n` : '', { mode: 0o600 })
  renameSync(tmp, SECRET_FILE)
  out({ ok: true })
}

async function cmdForget(): Promise<void> {
  const key = (await readStdin(16 * 1024)).toString('utf8').trim()
  rmSync(SECRET_FILE, { force: true })
  const file = join(homedir(), '.ssh', 'authorized_keys')
  let removed = 0
  if (key && /^ssh-ed25519 [A-Za-z0-9+/=]+/.test(key) && existsSync(file)) {
    const body = key.split(/\s+/).slice(0, 2).join(' ')
    const lines = readFileSync(file, 'utf8').split('\n')
    const keep = lines.filter((l) => !l.includes(body))
    removed = lines.length - keep.length
    if (removed) writeFileSync(file, keep.join('\n'), { mode: 0o600 })
  }
  out({ ok: true, removed })
}

async function main(argv: string[]): Promise<void> {
  const [cmd, a, b] = argv
  mkdirSync(JOBS, { recursive: true })
  if (cmd === 'start') return cmdStart()
  if (cmd === 'run' && validId(a)) return cmdRun(a)
  if (cmd === 'status') {
    if (a !== undefined && !validId(a)) throw new Fail('Ungültige Job-ID.')
    return cmdStatus(a)
  }
  if (cmd === 'events' && validId(a)) return cmdEvents(a, b ?? '0')
  if (cmd === 'cancel' && validId(a)) return cmdCancel(a)
  if (cmd === 'bundle' && validId(a)) return cmdBundle(a)
  if (cmd === 'cleanup' && validId(a)) return cmdCleanup(a, b === '--repo')
  if (cmd === 'prune') return cmdPrune()
  if (cmd === 'doctor') return cmdDoctor(a ?? '')
  if (cmd === 'secret' && (a === undefined || a === 'github')) return cmdSecret(a)
  if (cmd === 'forget') return cmdForget()
  throw new Fail('Unbekannter Befehl. Erlaubt: start, status, events, cancel, bundle, cleanup, prune, doctor, secret, forget.')
}

// Nur als Programm starten, nicht beim Import in Tests.
if (process.env.BAXOS_RUNNER_IMPORT !== '1') {
  main(process.argv.slice(2)).catch((err: unknown) => {
    const e = err instanceof Fail ? err : new Fail(err instanceof Error ? err.message : String(err))
    process.stdout.write(`${JSON.stringify({ ok: false, error: e.message, code: e.code })}\n`)
    process.exit(e.code === 'need-full' ? 3 : e.code === 'leer' ? 4 : 1)
  })
}
