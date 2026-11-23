import { execFile, spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, posix } from 'node:path'
import type { AttentionItem, ChatMessage, Project, Task, TeamId, UsageEntry } from '../shared/types'
import { REMOTE_ID, type RemoteDoctor, type RemoteJob, type RemoteJobResult, type RemoteJobStatus, type RemotePartial, type RemoteStatus, type RemoteTaskState } from '../shared/remoteTypes'
import type { StepRequest, StepResult } from './pipeline'
import { usageCost } from './ledger'
import { readJson, writeJson } from './store'

/*
 * Cloud-Coding auf dem eigenen Server (Teil 3), PC-Seite.
 *
 * - SSH nur über das System-ssh, BatchMode, ohne Benutzer-Konfiguration (-F none), ohne Agent- und
 *   Port-Weiterleitung, eigener Schlüssel und eigene known_hosts unter ROOT/ssh. Beim ersten Kontakt zeigt
 *   BaxOS den Fingerabdruck des Servers; erst nach Bestätigung gilt er und erst dann gehen Tokens hin.
 * - Geheimnisse gehen nur über stdin, nie in argv, Protokolle oder Chats. Das Ziel (user@host:port) liegt als
 *   Geheimnis REMOTE_SSH_TARGET in secrets.ts, das Claude-Token als REMOTE_CLAUDE_TOKEN.
 * - Der Stand der lokalen Arbeitskopie geht als git bundle hin, das Ergebnis als git bundle zurück
 *   (refs/remotes/baxos-cloud/<branch>, dann merge --ff-only). Ein GitHub-Token auf dem Server ist optional
 *   (REMOTE_GITHUB_TOKEN) und dient nur dem Push des Arbeits-Branches durch den Runner, und auch das nur mit
 *   eigener Einwilligung des Projekts (remotePush). Pull Request und Zusammenführen bleiben auf dem PC.
 * - Abgleich alle 30 s, solange BaxOS läuft, und sofort beim Start. Ein fertiger Job wird als eingereihter
 *   Team-Auftrag übernommen (busy/Warteschlange in index.ts), nie parallel zu einem lokalen Lauf.
 */

export const TARGET_SECRET = 'REMOTE_SSH_TARGET'
export const TOKEN_SECRET = 'REMOTE_CLAUDE_TOKEN'
/** Optional: GitHub-Token, damit der Runner den Arbeits-Branch pushen kann (nur mit Einwilligung des Projekts). */
export const GITHUB_SECRET = 'REMOTE_GITHUB_TOKEN'
export const POLL_MS = 30_000
/** Aufgabenordner von Aufgaben, die mit Fehler endeten, bleiben so lange auf dem Server (für „Erneut versuchen“). */
export const KEEP_FAILED_MS = 7 * 24 * 60 * 60_000
/** Ordner der Läufe auf dem Server, relativ zum Heimatordner von baxos. */
export const SERVER_DIR = 'baxos'
const KEY_NAME = 'baxos_ed25519'
const KEY_COMMENT = 'baxos-desktop'

// ── Reine Hilfen (getestet in tests/remote.test.ts) ───────────────────────────

export interface Target {
  user: string
  host: string
  port: number
}

/** user@host oder user@host:port. Kein Benutzer root, keine Zeichen, die ssh als Option lesen könnte. */
export function parseTarget(raw: string): Target | null {
  const m = /^([a-z_][a-z0-9_-]{0,31})@([A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?)(?::(\d{1,5}))?$/.exec(raw.trim())
  if (!m) return null
  const port = m[3] ? Number(m[3]) : 22
  if (port < 1 || port > 65535) return null
  return { user: m[1], host: m[2], port }
}

export interface SshPaths {
  key: string
  knownHosts: string
}

/**
 * Argumente für ssh. Nur Optionen, Ziel und der feste Befehl für den Server, nie ein Geheimnis: Token und
 * Bundles gehen über stdin. -F none: keine Benutzer-Konfiguration (ProxyCommand, Weiterleitungen …).
 * firstContact: nur beim allerersten Kontakt nimmt ssh den Server-Schlüssel an (in eine eigene Datei, die
 * Thomas erst bestätigt); sonst muss er in known_hosts stehen.
 */
export function sshArgs(t: Target, paths: SshPaths, command: string, firstContact = false): string[] {
  return [
    '-F',
    'none',
    '-i',
    paths.key,
    '-o',
    'BatchMode=yes',
    '-o',
    'IdentitiesOnly=yes',
    '-o',
    `UserKnownHostsFile="${paths.knownHosts}"`,
    '-o',
    `StrictHostKeyChecking=${firstContact ? 'accept-new' : 'yes'}`,
    '-o',
    'UpdateHostKeys=no',
    '-o',
    'ForwardAgent=no',
    '-o',
    'ForwardX11=no',
    '-o',
    'ClearAllForwardings=yes',
    '-o',
    'ConnectTimeout=15',
    '-o',
    'ServerAliveInterval=20',
    '-o',
    'LogLevel=ERROR',
    '-p',
    String(t.port),
    '--',
    `${t.user}@${t.host}`,
    command
  ]
}

/** Fingerabdrücke aus der Ausgabe von ssh-keygen -lf: „256 SHA256:… host (ED25519)“. */
export function parseFingerprints(out: string): { bits: string; fingerprint: string; type: string }[] {
  const list: { bits: string; fingerprint: string; type: string }[] = []
  for (const line of out.split('\n')) {
    const m = /^(\d+)\s+(SHA256:[A-Za-z0-9+/=]+)\s+.*\((\w+)\)\s*$/.exec(line.trim())
    if (m) list.push({ bits: m[1], fingerprint: m[2], type: m[3] })
  }
  return list
}

/** Befehl, mit dem Thomas auf dem Server den echten Fingerabdruck liest. */
export const HOST_KEY_COMMAND = 'ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub'

const SAFE_ARG = /^(--repo|[a-z0-9][a-z0-9.-]{0,63})$/

/** Befehl für den Runner auf dem Server. Argumente nur aus einer festen, harmlosen Zeichenmenge. */
export function runnerCommand(cmd: string, args: string[] = []): string {
  if (!/^[a-z]+$/.test(cmd)) throw new Error('Ungültiger Runner-Befehl.')
  for (const a of args) if (!SAFE_ARG.test(a)) throw new Error('Ungültiges Argument für den Runner.')
  return `cd "$HOME/${SERVER_DIR}" && exec node runner.js ${[cmd, ...args].join(' ')}`
}

/** Aufgabenordner auf dem Server, gleich für alle Jobs einer Aufgabe (Nachbesserung setzt die Sitzung dort fort). */
export const taskKey = (taskId: string): string => `t-${taskId.toLowerCase().replace(/[^a-z0-9]/g, '').slice(-24)}`
export const jobIdOf = (taskId: string, n: number): string => `${taskKey(taskId)}-${n}`
export const serverRepo = (home: string, taskId: string): string => posix.join(home || '~', SERVER_DIR, 'tasks', taskKey(taskId), 'repo')

/** Erste Zeile JSON, dann das Bundle. */
export function frameJob(job: RemoteJob, bundle: Buffer): Buffer {
  return Buffer.concat([Buffer.from(`${JSON.stringify({ ...job, bundleBytes: bundle.length })}\n`, 'utf8'), bundle])
}

/** Was mit einer Cloud-Aufgabe nach einem Abgleich passiert. */
export type JobAction = { kind: 'laeuft'; lines: string[] } | { kind: 'fertig'; result: RemoteJobResult } | { kind: 'fehler'; message: string; state: 'fehler' | 'abgebrochen'; partial?: RemotePartial }

export function jobAction(st: RemoteJobStatus | undefined): JobAction {
  if (!st) return { kind: 'fehler', message: 'Der Job ist auf dem Server nicht mehr da.', state: 'fehler' }
  if (st.state === 'laeuft') return { kind: 'laeuft', lines: (st.tail ?? []).slice(-6) }
  if (st.state === 'fertig' && st.result) return { kind: 'fertig', result: st.result }
  const partial = st.partial ? { partial: st.partial } : {}
  if (st.state === 'abgebrochen') return { kind: 'fehler', message: 'Der Cloud-Job wurde abgebrochen.', state: 'abgebrochen', ...partial }
  return { kind: 'fehler', message: `Der Cloud-Job ist gescheitert: ${st.error ?? 'ohne Meldung'}`, state: 'fehler', ...partial }
}

/** Teilkosten fürs Ledger und die Aufgabe. Meldet der Runner keine Kosten, wird aus den Token geschätzt (usageCost). */
export function partialUsage(p: RemotePartial): { costUsd: number; tokens: number; usage: RemotePartial['usage'] } {
  const usage = p.usage.map((u) => ({ ...u, costUsd: usageCost(u) }))
  const fromUsage = usage.reduce((s, u) => s + u.costUsd, 0)
  const costUsd = p.costUsd > 0 ? p.costUsd : fromUsage
  // Kosten ohne Aufteilung je Modell (Attrappe, sehr frühe Fehler): eine Zeile ohne Modell.
  if (!usage.length && costUsd > 0) usage.push({ model: 'unbekannt', inputTokens: 0, outputTokens: p.tokens, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd })
  else if (p.costUsd > 0 && fromUsage > 0 && Math.abs(fromUsage - p.costUsd) > 1e-9) for (const u of usage) u.costUsd = (u.costUsd / fromUsage) * p.costUsd
  return { costUsd, tokens: p.tokens, usage }
}

/** Ergebnis des Jobs als Schritt-Ergebnis für die Pipeline. */
export function stepResultOf(r: RemoteJobResult): StepResult {
  return { text: r.text, sessionId: r.sessionId, tokens: r.tokens, costUsd: r.costUsd, ...(r.stopped ? { stopped: r.stopped } : {}), connections: ['Cloud-Server'] }
}

/** Aufräumen, wenn die Aufgabe nicht mehr in die Cloud zurückkehren kann. */
export const finished = (t: Task): boolean => t.status === 'freigegeben' || t.status === 'verworfen'

/** Aufgabe mit Fehler, deren letzter Job älter als 7 Tage ist: ihr Aufgabenordner auf dem Server darf weg. */
export const staleFailure = (t: Task, at: number): boolean => t.status === 'fehler' && !!t.remote?.endedAt && at - Date.parse(t.remote.endedAt) > KEEP_FAILED_MS

/** runner.js und die Chunks, die es (auch über Umwege) importiert, mit Pfaden relativ zu out/main. */
export function runnerFiles(dir: string, read: (p: string) => Buffer = (p) => readFileSync(p)): { path: string; data: Buffer }[] {
  const seen = new Map<string, Buffer>()
  const visit = (rel: string): void => {
    if (seen.has(rel)) return
    const data = read(join(dir, rel))
    seen.set(rel, data)
    const text = data.toString('utf8')
    for (const m of text.matchAll(/(?:from|import)\s*\(?\s*"(\.\.?\/[^"]+)"/g)) {
      const next = posix.normalize(posix.join(posix.dirname(rel), m[1]))
      if (next.startsWith('..')) throw new Error(`Der Runner importiert ${m[1]} außerhalb von out/main.`)
      visit(next)
    }
  }
  visit('runner.js')
  return [...seen].map(([path, data]) => ({ path, data }))
}

/** Hochladen über stdin: ein kleines Node-Skript auf dem Server schreibt die Dateien. Keine einfachen Anführungszeichen darin. */
export const UPLOAD_JS =
  'const fs=require("fs"),p=require("path");let d="";process.stdin.setEncoding("utf8");process.stdin.on("data",c=>d+=c);process.stdin.on("end",()=>{const j=JSON.parse(d);fs.rmSync("chunks",{recursive:true,force:true});for(const f of j.files){if(!/^[A-Za-z0-9._-]+(\\/[A-Za-z0-9._-]+)*$/.test(f.path)||f.path.split("/").includes(".."))throw new Error("Pfad");fs.mkdirSync(p.dirname(f.path),{recursive:true});fs.writeFileSync(f.path+".tmp",Buffer.from(f.data,"base64"));fs.renameSync(f.path+".tmp",f.path)}console.log(JSON.stringify({ok:true,files:j.files.length}))})'

export const uploadCommand = (): string => `mkdir -p "$HOME/${SERVER_DIR}" && chmod 700 "$HOME/${SERVER_DIR}" && cd "$HOME/${SERVER_DIR}" && node -e '${UPLOAD_JS}'`

/** package.json auf dem Server: ESM für runner.js und das SDK in genau der Version aus package-lock.json. */
export const serverPackage = (sdk: string): string => JSON.stringify({ name: 'baxos-runner', private: true, type: 'module', dependencies: { '@anthropic-ai/claude-agent-sdk': sdk } }, null, 2)

export const INSTALL_COMMAND = `cd "$HOME/${SERVER_DIR}" && npm install --omit=dev --no-audit --no-fund --loglevel=error`
/** Prüft Node, git und npm und meldet Heimatordner und Benutzer-ID, ohne Shell-Variablen aus Eingaben. */
export const CHECK_COMMAND = 'echo "NODE=$(node -v 2>/dev/null)"; echo "GIT=$(git --version 2>/dev/null)"; echo "NPM=$(npm -v 2>/dev/null)"; echo "UID=$(id -u)"; echo "HOME=$HOME"'

export function parseCheck(out: string): { node: string; git: string; npm: string; uid: number; home: string } {
  const get = (k: string): string => new RegExp(`^${k}=(.*)$`, 'm').exec(out)?.[1]?.trim() ?? ''
  return { node: get('NODE'), git: get('GIT'), npm: get('NPM'), uid: Number(get('UID') || '-1'), home: get('HOME') }
}

/** Fehlermeldung von ssh in einem Satz für Thomas. */
export function sshProblem(stderr: string, code: number): string {
  const s = stderr.toLowerCase()
  if (code === 127 || s.includes('enoent')) return 'Auf diesem Rechner fehlt das Programm ssh.'
  if (s.includes('permission denied')) return 'Der Server lässt den Schlüssel nicht herein. Trag den öffentlichen Schlüssel beim Benutzer baxos in ~/.ssh/authorized_keys ein.'
  if (s.includes('host key verification failed') || s.includes('remote host identification has changed')) return 'Der Server-Schlüssel hat sich geändert. Aus Sicherheit verbindet BaxOS nicht. Wenn du den Server neu aufgesetzt hast: Trennen und neu einrichten.'
  if (s.includes('could not resolve hostname')) return 'Den Server-Namen gibt es nicht. Prüf das Ziel.'
  if (s.includes('connection refused') || s.includes('timed out') || s.includes('no route to host') || s.includes('network is unreachable')) return 'Der Server ist nicht erreichbar.'
  if (s.includes('node: not found') || s.includes('node: command not found')) return 'Auf dem Server fehlt Node.'
  return stderr.trim().split('\n').slice(-2).join(' ').slice(0, 300) || `ssh endete mit Code ${code}.`
}

// ── SSH und Git ausführen ─────────────────────────────────────────────────────

export interface ExecResult {
  code: number
  stdout: Buffer
  stderr: string
}
export type Exec = (cmd: string, args: string[], opts: { input?: Buffer; timeoutMs: number; env: NodeJS.ProcessEnv; cwd?: string }) => Promise<ExecResult>

/** Ohne Shell, stdout als Bytes (Bundles), stdin optional. */
export const execBytes: Exec = (cmd, args, opts) =>
  new Promise((resolve) => {
    let child
    try {
      child = spawn(cmd, args, { cwd: opts.cwd, env: opts.env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
    } catch (err) {
      resolve({ code: 127, stdout: Buffer.alloc(0), stderr: err instanceof Error ? err.message : String(err) })
      return
    }
    const out: Buffer[] = []
    let err = ''
    let done = false
    const finish = (r: ExecResult): void => {
      if (done) return
      done = true
      clearTimeout(timer)
      resolve(r)
    }
    const timer = setTimeout(() => {
      child.kill('SIGTERM')
      finish({ code: 124, stdout: Buffer.concat(out), stderr: `${err}\nZeitüberschreitung.` })
    }, opts.timeoutMs)
    child.stdout.on('data', (c: Buffer) => out.push(c))
    child.stderr.on('data', (c: Buffer) => (err = (err + c.toString('utf8')).slice(-8000)))
    child.on('error', (e: NodeJS.ErrnoException) => finish({ code: e.code === 'ENOENT' ? 127 : 1, stdout: Buffer.alloc(0), stderr: e.message }))
    child.on('close', (code) => finish({ code: code ?? 1, stdout: Buffer.concat(out), stderr: err }))
    child.stdin.on('error', () => {})
    child.stdin.end(opts.input ?? Buffer.alloc(0))
  })

// ── Hub ──────────────────────────────────────────────────────────────────────

export interface RemoteDeps {
  root: string
  /** Ordner mit runner.js (out/main). */
  runnerDir: string
  /** Version des Agent-SDK aus package-lock.json (installiert im App-Ordner). */
  sdkVersion(): string
  secret(name: string): string | undefined
  setSecret(name: string, value: string): string
  tasks(): Task[]
  task(id: string): Task | null
  projectOf(task: Task): Project | null
  workPath(task: Task): string | null
  /** Umgebung für ssh und git: ohne Zugangsdaten, Git-Hooks aus (agentEnv). */
  env(): NodeJS.ProcessEnv
  /** Auftrag des Teams einreihen (busy/Warteschlange), nie parallel zu einem lokalen Lauf. */
  enqueue(team: TeamId, job: () => Promise<void>): void
  resume(taskId: string, r: StepResult): Promise<void>
  failed(taskId: string, message: string, state: 'fehler' | 'abgebrochen', partial?: { costUsd: number; tokens: number }): void
  setRemote(taskId: string, patch: Partial<RemoteTaskState>): void
  discard(taskId: string, note: string): void
  say(task: Task, role: ChatMessage['role'], who: string, text: string): void
  attention(item: Omit<AttentionItem, 'id' | 'at'>): void
  /** Verbrauch der Cloud-Läufe im Ledger buchen. */
  book(team: TeamId, usage: Omit<UsageEntry, 'at' | 'team' | 'role'>[]): void
  autoApprove(): boolean
  /** Modell für den Probelauf. */
  probeModel(): string
  /** Pfad der mitgelieferten Claude-CLI für den Token-Befehl. */
  claude(): string | null
  /** Ziel für den Push vom Server. Standard: https://github.com/<repo>.git. Tests geben einen Pfad. */
  originUrl?(project: Project): string | undefined
  changed(): void
  platform?: NodeJS.Platform
  exec?: Exec
  now?: () => number
}

interface Stored {
  ready?: boolean
  doctor?: RemoteDoctor
  at?: string
  home?: string
  probe?: RemoteStatus['probe']
  /** Fingerabdruck des Servers beim ersten Kontakt; gilt erst nach Bestätigung durch Thomas. */
  hostKey?: { fingerprints: { bits: string; fingerprint: string; type: string }[]; confirmed: boolean }
}

/** Cloud-Server: Einrichtung, Start, Abgleich, Abholen, Abbrechen. */
export class RemoteHub {
  private readonly file: string
  private readonly sshDir: string
  private data: Stored
  private working = ''
  private message = ''
  private polling = false
  /** Jobs, deren Ergebnis gerade abgeholt wird oder eingereiht ist. */
  private collecting = new Set<string>()
  private readonly exec: Exec

  constructor(private readonly d: RemoteDeps) {
    this.file = join(d.root, 'remote.json')
    this.sshDir = join(d.root, 'ssh')
    this.data = readJson<Stored>(this.file, {})
    this.exec = d.exec ?? execBytes
  }

  private save(): void {
    writeJson(this.file, this.data)
    this.d.changed()
  }

  private get paths(): SshPaths {
    return { key: join(this.sshDir, KEY_NAME), knownHosts: join(this.sshDir, 'known_hosts') }
  }

  /** known_hosts vom ersten Kontakt, bis Thomas den Fingerabdruck bestätigt. */
  private get pendingHosts(): string {
    return join(this.sshDir, 'known_hosts.neu')
  }

  /** Server-Schlüssel bestätigt: nur dann verbindet BaxOS normal und überträgt Tokens. */
  hostConfirmed(): boolean {
    return existsSync(this.paths.knownHosts) && this.data.hostKey?.confirmed !== false
  }

  private target(): Target | null {
    const raw = this.d.secret(TARGET_SECRET)
    return raw ? parseTarget(raw) : null
  }

  /** Eingerichtet und doctor grün: nur dann bietet das Eingabefeld „Cloud“ an. */
  ready(): boolean {
    return !!this.data.ready && !!this.target() && existsSync(this.paths.key) && this.hostConfirmed()
  }

  home(): string {
    return this.data.home ?? this.data.doctor?.home ?? '~'
  }

  status(): RemoteStatus {
    const t = this.target()
    const claude = this.d.claude()
    const quoted = claude ? (/\s/.test(claude) ? `"${claude}"` : claude) : 'claude'
    return {
      target: !!t,
      ...(t ? { targetLabel: `${t.user}@${t.host}${t.port === 22 ? '' : `:${t.port}`}` } : {}),
      publicKey: this.publicKey(),
      token: !!this.d.secret(TOKEN_SECRET),
      githubToken: !!this.d.secret(GITHUB_SECRET),
      ready: this.ready(),
      ...(this.data.doctor ? { doctor: this.data.doctor } : {}),
      ...(this.data.at ? { at: this.data.at } : {}),
      ...(this.working ? { working: this.working } : {}),
      ...(this.message ? { message: this.message } : {}),
      tokenCommand: `${quoted} setup-token`,
      ...(this.data.probe ? { probe: this.data.probe } : {}),
      ...(this.data.hostKey ? { hostKey: { fingerprints: this.data.hostKey.fingerprints, confirmed: this.hostConfirmed() } } : existsSync(this.paths.knownHosts) ? { hostKey: { fingerprints: [], confirmed: true } } : {}),
      hostKeyCommand: HOST_KEY_COMMAND
    }
  }

  private publicKey(): string {
    try {
      return readFileSync(`${this.paths.key}.pub`, 'utf8').trim()
    } catch {
      return ''
    }
  }

  setTarget(raw: string): string {
    const v = raw.trim()
    if (!v) {
      this.d.setSecret(TARGET_SECRET, '')
      this.data = { ...this.data, ready: false }
      this.save()
      return ''
    }
    const t = parseTarget(v)
    if (!t) return 'So sieht das Ziel aus: baxos@dein-server.de oder baxos@1.2.3.4:22.'
    if (t.user === 'root') return 'Nicht als root. Lege auf dem Server den Benutzer baxos ohne sudo an.'
    const before = this.target()
    const err = this.d.setSecret(TARGET_SECRET, `${t.user}@${t.host}:${t.port}`)
    if (!err) {
      // Anderer Server: der bestätigte Fingerabdruck gilt nicht mehr.
      if (!before || before.host !== t.host || before.port !== t.port) this.forgetHost()
      this.data = { ...this.data, ready: false }
      this.save()
    }
    return err
  }

  private forgetHost(): void {
    rmSync(this.paths.knownHosts, { force: true })
    rmSync(this.pendingHosts, { force: true })
    const { hostKey: _drop, ...rest } = this.data
    this.data = rest
  }

  /** Token nur ablegen. Auf den Server geht es bei der Einrichtung, über stdin. */
  async setToken(raw: string): Promise<string> {
    const v = raw.trim()
    if (v && !/^[A-Za-z0-9._-]{20,400}$/.test(v)) return 'Das sieht nicht wie ein Token von claude setup-token aus.'
    const err = this.d.setSecret(TOKEN_SECRET, v)
    if (err) return err
    this.d.changed()
    if (v && this.ready()) {
      const r = await this.runner('secret', [], Buffer.from(v, 'utf8'))
      return r.ok ? '' : `Gespeichert, aber nicht auf den Server übertragen: ${r.error}`
    }
    return ''
  }

  /**
   * Optionales GitHub-Token nur für den Push des Arbeits-Branches vom Server. Geht nur über stdin nach
   * secret.env und wird dort nur vom Runner für git push benutzt, nie vom Agenten. Leer = löschen: BaxOS
   * versucht es immer auch auf dem Server und sagt ehrlich, wenn das nicht ging.
   */
  async setGithubToken(raw: string): Promise<string> {
    const v = raw.trim()
    if (v && !/^[A-Za-z0-9_]{20,255}$/.test(v)) return 'Das sieht nicht wie ein GitHub-Token aus (ghp_… oder github_pat_…).'
    const err = this.d.setSecret(GITHUB_SECRET, v)
    if (err) return err
    this.d.changed()
    const reachable = !!this.target() && existsSync(this.paths.key) && this.hostConfirmed()
    if (!reachable) return v ? '' : 'Lokal entfernt. Mit dem Server besteht keine Verbindung: lösch dort die Zeile GITHUB_TOKEN in ~/baxos/secret.env selbst oder entziehe das Token auf GitHub.'
    if (!v || this.ready()) {
      const r = await this.runner('secret', ['github'], Buffer.from(v, 'utf8'))
      if (!r.ok) return v ? `Gespeichert, aber nicht auf den Server übertragen: ${r.error}` : `Lokal entfernt, auf dem Server aber nicht gelöscht (${r.error}). Lösch dort die Zeile GITHUB_TOKEN in ~/baxos/secret.env selbst oder entziehe das Token auf GitHub.`
      if (this.ready()) await this.doctor()
    }
    return ''
  }

  /** Eigenes Schlüsselpaar unter ROOT/ssh, nur für den Benutzer lesbar. */
  async ensureKey(): Promise<string> {
    if (existsSync(this.paths.key) && this.publicKey()) return this.publicKey()
    mkdirSync(this.sshDir, { recursive: true, mode: 0o700 })
    const r = await this.exec('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', KEY_COMMENT, '-f', this.paths.key], { timeoutMs: 30_000, env: this.d.env() })
    if (r.code !== 0) throw new Error(r.code === 127 ? 'Auf diesem Rechner fehlt ssh-keygen (OpenSSH).' : `ssh-keygen: ${r.stderr.trim().slice(0, 200)}`)
    await this.lockKey()
    this.d.changed()
    return this.publicKey()
  }

  /** Schlüsseldatei nur für den eigenen Benutzer, sonst verweigert ssh sie. Unter Windows über icacls. */
  private async lockKey(): Promise<void> {
    if ((this.d.platform ?? process.platform) === 'win32') {
      const user = process.env.USERNAME
      if (user) await this.exec('icacls', [this.paths.key, '/inheritance:r', '/grant:r', `${user}:F`], { timeoutMs: 15_000, env: this.d.env() })
    } else chmodSync(this.paths.key, 0o600)
  }

  /** Befehl über ssh. Gibt stdout als Bytes, oder einen Fehlersatz. firstContact: nur für die erste Prüfung ohne bestätigten Schlüssel. */
  private async ssh(command: string, input?: Buffer, timeoutMs = 120_000, firstContact = false): Promise<{ ok: true; out: Buffer; code: number } | { ok: false; error: string; code: number; out: Buffer }> {
    const t = this.target()
    if (!t) return { ok: false, error: 'Kein Server eingetragen.', code: -1, out: Buffer.alloc(0) }
    if (!existsSync(this.paths.key)) return { ok: false, error: 'Es gibt noch keinen Schlüssel.', code: -1, out: Buffer.alloc(0) }
    if (!firstContact && !this.hostConfirmed()) return { ok: false, error: 'Erst den Fingerabdruck des Servers bestätigen (Einrichten).', code: -1, out: Buffer.alloc(0) }
    const env = { ...this.d.env() }
    delete env.SSH_AUTH_SOCK
    const paths = firstContact ? { ...this.paths, knownHosts: this.pendingHosts } : this.paths
    const r = await this.exec('ssh', sshArgs(t, paths, command, firstContact), { input, timeoutMs, env })
    if (r.code === 0) return { ok: true, out: r.stdout, code: 0 }
    // 255, 127, 124: ssh selbst (Verbindung, Programm, Frist). Sonst endete der Befehl auf dem Server mit Fehler.
    return { ok: false, error: r.code === 255 || r.code === 127 || r.code === 124 ? sshProblem(r.stderr, r.code) : r.stderr.trim().split('\n').slice(-3).join(' ').slice(0, 400), code: r.code, out: r.stdout }
  }

  /** Runner-Befehl mit JSON-Antwort. */
  private async runner<T = Record<string, unknown>>(cmd: string, args: string[] = [], input?: Buffer, timeoutMs = 120_000): Promise<({ ok: true } & T) | { ok: false; error: string; code?: string; exit: number }> {
    const r = await this.ssh(runnerCommand(cmd, args), input, timeoutMs)
    const line = r.out.toString('utf8').trim().split('\n').pop() ?? ''
    let j: ({ ok: boolean; error?: string; code?: string } & T) | null = null
    try {
      j = JSON.parse(line)
    } catch {
      j = null
    }
    if (r.ok && j?.ok) return j as { ok: true } & T
    if (j && !j.ok) return { ok: false, error: j.error ?? 'Fehler im Runner.', code: j.code, exit: r.code }
    return { ok: false, error: (!r.ok && r.error) || 'Der Runner auf dem Server antwortet nicht. Richte den Server unter Verbindungen neu ein.', exit: r.code }
  }

  private async step<T>(label: string, fn: () => Promise<T>): Promise<T> {
    this.working = label
    this.message = ''
    this.d.changed()
    try {
      return await fn()
    } finally {
      this.working = ''
      this.d.changed()
    }
  }

  /** Einrichtung in Schritten. Gibt einen Fehlersatz zurück oder ''. */
  async setup(): Promise<string> {
    if (this.working) return 'Es läuft schon etwas.'
    const done = (msg: string): string => {
      this.message = msg
      this.d.changed()
      return msg
    }
    if (!this.target()) return done('Trag zuerst das Ziel ein, zum Beispiel baxos@dein-server.de.')
    try {
      await this.ensureKey()
    } catch (err) {
      return done(err instanceof Error ? err.message : String(err))
    }
    // Erster Kontakt: Schlüssel des Servers in eine eigene Datei, Fingerabdruck zeigen, sonst nichts übertragen.
    if (!this.hostConfirmed()) {
      rmSync(this.pendingHosts, { force: true })
      const first = await this.step('Server zum ersten Mal kontaktieren', () => this.ssh(CHECK_COMMAND, undefined, 60_000, true))
      if (!first.ok) return done(first.error || 'Die erste Verbindung ging nicht.')
      const fp = await this.exec('ssh-keygen', ['-lf', this.pendingHosts], { timeoutMs: 15_000, env: this.d.env() })
      const fingerprints = parseFingerprints(fp.stdout.toString('utf8'))
      if (fp.code !== 0 || !fingerprints.length) return done('Den Fingerabdruck des Servers konnte BaxOS nicht lesen.')
      this.data = { ...this.data, hostKey: { fingerprints, confirmed: false }, ready: false }
      this.save()
      return done('Vergleiche den Fingerabdruck mit dem auf dem Server und bestätige ihn. Erst danach überträgt BaxOS Runner und Tokens.')
    }
    const check = await this.step('Verbindung und Node prüfen', () => this.ssh(CHECK_COMMAND, undefined, 60_000))
    if (!check.ok) return done(check.error || 'Die Prüfung auf dem Server ging nicht.')
    const c = parseCheck(check.out.toString('utf8'))
    if (c.uid === 0) return done('Der Server meldet root. BaxOS arbeitet nur als eigener Benutzer baxos ohne sudo.')
    const major = Number(/^v(\d+)/.exec(c.node)?.[1] ?? 0)
    if (major < 20) return done(c.node ? `Auf dem Server ist Node ${c.node}, nötig ist 20 oder neuer.` : 'Auf dem Server fehlt Node 20 oder neuer. Die Anleitung steht oben.')
    if (!c.git) return done('Auf dem Server fehlt git.')
    if (!c.npm) return done('Auf dem Server fehlt npm.')
    let files: { path: string; data: Buffer }[]
    try {
      files = runnerFiles(this.d.runnerDir)
    } catch {
      return done('Der Runner fehlt in dieser BaxOS-Fassung (out/main/runner.js).')
    }
    const sdk = this.d.sdkVersion()
    const payload = JSON.stringify({ files: [...files, { path: 'package.json', data: Buffer.from(serverPackage(sdk)) }].map((f) => ({ path: f.path, data: f.data.toString('base64') })) })
    const up = await this.step('Runner hochladen', () => this.ssh(uploadCommand(), Buffer.from(payload, 'utf8'), 120_000))
    if (!up.ok) return done(`Hochladen ging nicht: ${up.error || up.out.toString('utf8').slice(0, 200)}`)
    const inst = await this.step(`Agent-SDK ${sdk} installieren, das dauert einige Minuten`, () => this.ssh(INSTALL_COMMAND, undefined, 20 * 60_000))
    if (!inst.ok) return done(`npm install auf dem Server ging nicht: ${inst.error || 'siehe Server'}`)
    const token = this.d.secret(TOKEN_SECRET)
    if (token) {
      const s = await this.step('Token übertragen', () => this.runner('secret', [], Buffer.from(token, 'utf8')))
      if (!s.ok) return done(`Token übertragen ging nicht: ${s.error}`)
    }
    // Immer senden: ohne Token in BaxOS löscht das leere Token ein altes auf dem Server.
    const gh = this.d.secret(GITHUB_SECRET) ?? ''
    const s = await this.step(gh ? 'GitHub-Token übertragen' : 'Altes GitHub-Token auf dem Server löschen', () => this.runner('secret', ['github'], Buffer.from(gh, 'utf8')))
    if (!s.ok) return done(gh ? `GitHub-Token übertragen ging nicht: ${s.error}` : `Ein altes GitHub-Token auf dem Server ließ sich nicht löschen: ${s.error}`)
    const err = await this.doctor()
    if (err) return err
    return done(this.data.ready ? 'Eingerichtet. Mach einen Probelauf.' : 'Fast fertig, siehe Prüfung.')
  }

  /**
   * Fingerabdruck bestätigen (ok) oder verwerfen. Bestätigt: er gilt ab jetzt, die Einrichtung läuft weiter.
   * Verworfen: nichts wird übertragen, BaxOS vergisst den Schlüssel.
   */
  async confirmHost(ok: boolean): Promise<string> {
    if (!existsSync(this.pendingHosts) || !this.data.hostKey || this.data.hostKey.confirmed) return 'Es gibt keinen Fingerabdruck zu bestätigen. Starte die Einrichtung.'
    if (!ok) {
      this.forgetHost()
      this.message = 'Fingerabdruck verworfen. BaxOS hat nichts übertragen. Prüf, ob du mit dem richtigen Server verbunden bist.'
      this.save()
      return ''
    }
    renameSync(this.pendingHosts, this.paths.knownHosts)
    this.data = { ...this.data, hostKey: { ...this.data.hostKey, confirmed: true } }
    this.save()
    return this.setup()
  }

  /** doctor auf dem Server, Ergebnis merken. */
  async doctor(): Promise<string> {
    const r = await this.step('Server prüfen', () => this.runner<{ doctor: RemoteDoctor }>('doctor', [this.d.sdkVersion()], undefined, 60_000))
    if (!r.ok) {
      this.message = r.error
      this.data = { ...this.data, ready: false }
      this.save()
      return r.error
    }
    this.data = { ...this.data, doctor: r.doctor, home: r.doctor.home, ready: r.doctor.ok, at: new Date((this.d.now ?? Date.now)()).toISOString() }
    this.message = r.doctor.ok ? 'Server bereit.' : r.doctor.problems.join(' ')
    this.save()
    return ''
  }

  /** Hallo-Welt-Job in einem leeren Repo, mit dem echten Token. Läuft im Hintergrund weiter. */
  async probe(): Promise<string> {
    if (!this.ready()) return 'Erst einrichten.'
    const id = `probe-${(this.d.now ?? Date.now)().toString(36)}`
    const job: RemoteJob = {
      id,
      taskKey: id,
      branch: 'baxos/probe',
      baseSha: '',
      bundleBytes: 0,
      full: false,
      model: this.d.probeModel(),
      systemPrompt: 'Du bist ein Testagent von BaxOS auf einem Server. Antworte auf Deutsch in einem Satz.',
      prompt: 'Lege mit Write die Datei hallo.txt mit dem Inhalt „Hallo Welt“ an. Dann führe git add hallo.txt und git commit -m "Probelauf" aus. Antworte danach mit einem Satz.',
      maxBudgetUsd: 0.5,
      maxTurns: 10,
      allowedCommands: [],
      autoApprove: false,
      probe: true
    }
    const r = await this.runner('start', [], frameJob(job, Buffer.alloc(0)))
    if (!r.ok) return r.error
    this.data = { ...this.data, probe: { state: 'gestartet', at: new Date().toISOString() } }
    this.save()
    void this.watchProbe(id)
    return ''
  }

  private async watchProbe(id: string, everyMs = 5000, maxMs = 10 * 60_000): Promise<void> {
    const end = Date.now() + maxMs
    while (Date.now() < end) {
      await new Promise((r) => setTimeout(r, everyMs))
      const r = await this.runner<{ jobs: RemoteJobStatus[] }>('status', [id])
      const st = r.ok ? r.jobs[0] : undefined
      if (!st || st.state === 'laeuft') continue
      this.data = { ...this.data, probe: { state: st.state, text: st.result ? `${st.result.text.slice(0, 300)} (${st.result.commits} Commit${st.result.commits === 1 ? '' : 's'})` : st.error, costUsd: st.result?.costUsd, at: new Date().toISOString() } }
      this.save()
      await this.runner('cleanup', [id, '--repo'])
      return
    }
  }

  /** Trennen: Token und Schlüssel auf dem Server löschen, lokal alles vergessen. */
  async disconnect(): Promise<string> {
    if (this.d.tasks().some((t) => t.status === 'cloud')) return 'Es laufen noch Cloud-Aufgaben. Brich sie zuerst ab.'
    let note = ''
    if (this.target() && existsSync(this.paths.key)) {
      const r = await this.step('Auf dem Server aufräumen', () => this.runner('forget', [], Buffer.from(this.publicKey(), 'utf8')))
      if (!r.ok) note = ` Der Server war nicht erreichbar (${r.error}). Lösch dort ~/${SERVER_DIR}/secret.env und den Schlüssel in ~/.ssh/authorized_keys selbst.`
    }
    this.d.setSecret(TARGET_SECRET, '')
    this.d.setSecret(TOKEN_SECRET, '')
    this.d.setSecret(GITHUB_SECRET, '')
    rmSync(this.sshDir, { recursive: true, force: true })
    this.data = {}
    this.message = `Getrennt.${note}`
    this.save()
    return note.trim()
  }

  // ── Aufgaben ──────────────────────────────────────────────────────────────

  private async git(args: string[], cwd: string, input?: Buffer): Promise<ExecResult> {
    return this.exec('git', args, { cwd, input, timeoutMs: 10 * 60_000, env: this.d.env() })
  }

  private async gitText(args: string[], cwd: string): Promise<string> {
    const r = await this.git(args, cwd)
    if (r.code !== 0) throw new Error(`git ${args[0]}: ${r.stderr.trim().slice(0, 300)}`)
    return r.stdout.toString('utf8').trim()
  }

  /**
   * Startet die Ausführung als Job. Basis ist der Stand der lokalen Arbeitskopie: beim ersten Job die ganze
   * Historie des Branches, danach nur der Zuwachs seit dem letzten Abholen. Fehlt dem Server etwas, folgt
   * einmal das volle Bundle.
   */
  async start(task: Task, req: StepRequest): Promise<{ jobId: string; jobs: number }> {
    if (!this.ready()) throw new Error('Der Cloud-Server ist nicht eingerichtet.')
    const ws = task.workspace
    const dir = this.d.workPath(task)
    const project = this.d.projectOf(task)
    if (!ws || !dir || !existsSync(dir) || !project) throw new Error('Für die Cloud fehlt die lokale Arbeitskopie.')
    if (!ws.worktree) throw new Error('In die Cloud gehen nur Aufgaben mit eigener Arbeitskopie.')
    const branch = await this.gitText(['rev-parse', '--abbrev-ref', 'HEAD'], dir)
    if (branch !== ws.branch) throw new Error(`In der Arbeitskopie ist ${branch} ausgecheckt, nicht ${ws.branch}.`)
    if (!/^baxos\/[A-Za-z0-9._-]{1,64}$/.test(branch)) throw new Error('In die Cloud geht nur ein Arbeits-Branch von BaxOS (baxos/…).')
    if (await this.gitText(['status', '--porcelain'], dir)) throw new Error('In der Arbeitskopie gibt es nicht committete Änderungen. Sie kämen nicht in die Cloud. Committe sie oder verwirf sie.')
    const head = await this.gitText(['rev-parse', 'HEAD'], dir)
    const name = (await this.git(['config', 'user.name'], dir)).stdout.toString('utf8').trim()
    const email = (await this.git(['config', 'user.email'], dir)).stdout.toString('utf8').trim()
    const n = (task.remote?.jobs ?? 0) + 1
    const id = jobIdOf(task.id, n)
    // Nummer vor dem Senden festschreiben: geht die Antwort verloren, nimmt ein neuer Versuch nicht dieselbe ID
    // für einen anderen Auftrag, und der Abgleich kennt den Job schon.
    this.d.setRemote(task.id, { jobs: n, jobId: id })
    // Push vom Server nur mit GitHub-Token und der eigenen Einwilligung des Projekts (vor der Prüfung pushen).
    const pushUrl = this.d.originUrl ? this.d.originUrl(project) : project.repo ? `https://github.com/${project.repo}.git` : undefined
    const push = !!this.d.secret(GITHUB_SECRET) && project.remotePush === true && !!pushUrl
    const job: RemoteJob = {
      id,
      taskKey: taskKey(task.id),
      branch,
      baseSha: head,
      bundleBytes: 0,
      full: false,
      model: req.model,
      systemPrompt: req.system,
      prompt: req.prompt,
      ...(req.resume ? { resume: req.resume } : {}),
      // Keine echte Bremse mehr (Thomas' Wunsch), nur ein hoher Notanschlag gegen Endlosläufe auf dem Server.
      maxBudgetUsd: req.maxBudgetUsd ?? 500,
      maxTurns: 60,
      allowedCommands: project.allowedCommands ?? [],
      autoApprove: this.d.autoApprove(),
      ...(push ? { pushBranch: true, pushUrl } : {}),
      ...(name && email && !/[\r\n]/.test(name) && !/\s/.test(email) ? { author: { name: name.slice(0, 100), email: email.slice(0, 100) } } : {})
    }
    const send = async (full: boolean): Promise<Awaited<ReturnType<RemoteHub['runner']>>> => {
      const known = task.remote?.cleaned ? undefined : task.remote?.serverHead
      let bundle: Buffer = Buffer.alloc(0)
      if (full || !known) {
        const b = await this.git(['bundle', 'create', '-q', '-', `refs/heads/${branch}`], dir)
        if (b.code !== 0) throw new Error(`git bundle: ${b.stderr.trim().slice(0, 300)}`)
        bundle = b.stdout
        full = true
      } else if (known !== head) {
        const b = await this.git(['bundle', 'create', '-q', '-', `${known}..refs/heads/${branch}`], dir)
        if (b.code !== 0) return send(true)
        bundle = b.stdout
      }
      return this.runner('start', [], frameJob({ ...job, full }, bundle), 10 * 60_000)
    }
    let r = await send(false)
    if (!r.ok && r.code === 'need-full') r = await send(true)
    // Verbindung abgerissen (Antwort verloren): einmal mit derselben ID nachfragen. „doppelt“ heißt, der Job
    // läuft schon; dann wird er übernommen statt ein zweiter gestartet.
    if (!r.ok && !r.code) r = await send(false)
    if (!r.ok && r.code === 'doppelt') {
      const st = await this.runner<{ jobs: RemoteJobStatus[] }>('status', [id])
      if (st.ok && st.jobs[0]) return { jobId: id, jobs: n }
    }
    if (!r.ok) {
      // Was eventuell doch gestartet ist, nicht unbeobachtet laufen lassen.
      if (!r.code) void this.runner('cancel', [id]).catch(() => undefined)
      throw new Error(`Start in der Cloud ging nicht: ${r.error}`)
    }
    return { jobId: id, jobs: n }
  }

  /** Abgleich aller Cloud-Aufgaben: Zeilen aktualisieren, Fertiges einreihen, Gescheitertes melden, Erledigtes aufräumen. */
  async poll(): Promise<void> {
    if (this.polling || !this.target() || !existsSync(this.paths.key) || !this.hostConfirmed()) return
    const at = (this.d.now ?? Date.now)()
    const open = this.d.tasks().filter((t) => t.remote?.jobId && (t.status === 'cloud' || ((finished(t) || staleFailure(t, at)) && !t.remote.cleaned)))
    if (!open.length) return
    this.polling = true
    try {
      const r = await this.runner<{ jobs: RemoteJobStatus[] }>('status')
      if (!r.ok) {
        for (const t of open) if (t.status === 'cloud') this.d.setRemote(t.id, { error: r.error })
        return
      }
      for (const t of open) {
        const jobId = t.remote!.jobId!
        const st = r.jobs.find((j) => j.id === jobId)
        if (t.status !== 'cloud') {
          // Verworfen, während der Job noch lief: auf dem Server beenden. Sonst Aufgabenordner löschen.
          if (st?.state === 'laeuft') await this.runner('cancel', [jobId])
          // Teilkosten eines abgebrochenen Jobs (Verwerfen) kommen erst jetzt an: ins Ledger.
          const after = st?.state === 'laeuft' ? await this.runner<{ jobs: RemoteJobStatus[] }>('status', [jobId]) : null
          const last = after?.ok ? after.jobs[0] : st
          if (last?.partial) this.bookPartial(t, jobId, last.partial)
          const c = await this.runner('cleanup', [jobId, '--repo'])
          if (c.ok) this.d.setRemote(t.id, { cleaned: true, lines: undefined })
          continue
        }
        const a = jobAction(st)
        if (a.kind === 'laeuft') this.d.setRemote(t.id, { state: 'laeuft', lines: a.lines, error: undefined })
        else if (a.kind === 'fehler') {
          const p = a.partial ? this.bookPartial(t, jobId, a.partial) : undefined
          this.d.failed(t.id, a.message, a.state, p)
          if (st) void this.runner('cleanup', [jobId])
        }
        else if (!this.collecting.has(jobId)) {
          this.collecting.add(jobId)
          this.d.setRemote(t.id, { lines: ['Fertig, wird abgeholt.'], error: undefined })
          this.d.enqueue(t.team, () => this.collect(t.id, jobId, a.result).finally(() => this.collecting.delete(jobId)))
        }
      }
    } finally {
      this.polling = false
    }
  }

  /** Ergebnis abholen: Bundle → refs/remotes/baxos-cloud/<branch> → merge --ff-only, dann Pipeline fortsetzen. */
  private async collect(taskId: string, jobId: string, result: RemoteJobResult): Promise<void> {
    const task = this.d.task(taskId)
    if (!task || task.status !== 'cloud' || task.remote?.jobId !== jobId) return
    const ws = task.workspace!
    const dir = this.d.workPath(task)
    try {
      if (!dir || !existsSync(dir)) throw new Error('Die lokale Arbeitskopie fehlt.')
      if (result.commits > 0) {
        const b = await this.ssh(runnerCommand('bundle', [jobId]), undefined, 10 * 60_000)
        if (!b.ok) throw new Error(b.error || b.out.toString('utf8').slice(0, 200) || 'Das Bundle ließ sich nicht holen.')
        const tmp = join(this.d.root, 'tmp', `${jobId}.bundle`)
        mkdirSync(dirname(tmp), { recursive: true })
        writeFileSync(tmp, b.out)
        try {
          const ref = `refs/remotes/baxos-cloud/${ws.branch}`
          await this.gitText(['bundle', 'verify', '-q', tmp], dir)
          await this.gitText(['fetch', '-q', tmp, `+refs/heads/${ws.branch}:${ref}`], dir)
          const current = await this.gitText(['rev-parse', '--abbrev-ref', 'HEAD'], dir)
          if (current !== ws.branch) throw new Error(`In der Arbeitskopie ist ${current} ausgecheckt, nicht ${ws.branch}.`)
          await this.gitText(['merge', '--ff-only', '-q', ref], dir)
        } finally {
          rmSync(tmp, { force: true })
        }
      }
      const head = await this.gitText(['rev-parse', 'HEAD'], dir)
      this.d.setRemote(taskId, { serverHead: result.head ?? head, ...(result.pushed ? { pushedHead: result.head } : {}) })
      // Schon vom Server gepusht: lokal den Stand von origin nachtragen, damit nichts doppelt gepusht wird.
      if (result.pushed && result.head && result.head === head) await this.git(['update-ref', `refs/remotes/origin/${ws.branch}`, head], dir)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      this.d.failed(taskId, `Das Ergebnis aus der Cloud ließ sich nicht übernehmen: ${msg}`, 'fehler')
      return
    }
    void this.runner('cleanup', [jobId])
    if (result.usage?.length) this.d.book(task.team, result.usage)
    const usd = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'USD' }).format(result.costUsd)
    const pushNote = result.pushed ? ` Der Server hat ${ws.branch} schon auf GitHub gepusht.` : result.pushError ? ` Push vom Server ging nicht: ${result.pushError}` : ''
    this.d.say(task, 'note', 'Master', `Ergebnis aus der Cloud abgeholt: ${result.commits} Commit${result.commits === 1 ? '' : 's'}, etwa ${usd}. Prüfung und Kritik laufen jetzt hier.${pushNote}`)
    this.d.attention({ team: task.team, ...(task.chatId ? { chatId: task.chatId } : {}), kind: 'rueckfrage', title: 'Cloud-Aufgabe fertig', detail: `„${task.text.slice(0, 120)}“\nKosten in der Cloud etwa ${usd}, ${result.commits} Commit${result.commits === 1 ? '' : 's'}. Prüfung und Kritik laufen jetzt auf deinem PC.`, actions: [{ id: 'ok', label: 'Gelesen', primary: true }] })
    await this.d.resume(taskId, stepResultOf(result))
  }

  /** Teilkosten eines Jobs einmal ins Ledger buchen. Gibt Kosten und Token für die Aufgabe zurück (oder undefined, schon gebucht). */
  private bookPartial(t: Task, jobId: string, partial: RemotePartial): { costUsd: number; tokens: number } | undefined {
    if (t.remote?.booked === jobId) return undefined
    const p = partialUsage(partial)
    if (p.usage.length) this.d.book(t.team, p.usage)
    this.d.setRemote(t.id, { booked: jobId })
    return { costUsd: p.costUsd, tokens: p.tokens }
  }

  /**
   * „Server aufräumen“: alle Aufgabenordner und Jobs löschen, die nicht zu einer laufenden Cloud-Aufgabe gehören.
   * Laufende Jobs lässt der Runner immer stehen. Eine spätere Nachbesserung schickt dann wieder das volle Bundle.
   */
  async pruneServer(): Promise<string> {
    if (!this.ready()) return 'Erst einrichten.'
    const tasks = this.d.tasks()
    const keep = tasks.filter((t) => t.status === 'cloud' && t.remote).map((t) => taskKey(t.id))
    const r = await this.step('Server aufräumen', () => this.runner<{ jobs: number; tasks: number }>('prune', [], Buffer.from(JSON.stringify({ keep }), 'utf8')))
    if (!r.ok) return r.error
    for (const t of tasks) if (t.status !== 'cloud' && t.remote?.jobId && !t.remote.cleaned) this.d.setRemote(t.id, { cleaned: true, lines: undefined })
    this.message = `Server aufgeräumt: ${r.tasks} Aufgabenordner und ${r.jobs} Jobs gelöscht.`
    this.d.changed()
    return ''
  }

  /** „Verwerfen“ an der Aufgabe: Job auf dem Server beenden, Aufgabe verwerfen. */
  async cancel(taskId: string): Promise<string> {
    const task = this.d.task(taskId)
    if (!task || task.status !== 'cloud' || !task.remote?.jobId) return 'Die Aufgabe läuft nicht in der Cloud.'
    const r = await this.runner('cancel', [task.remote.jobId])
    this.d.setRemote(taskId, { state: 'abgebrochen' })
    this.d.discard(taskId, r.ok ? 'Cloud-Aufgabe verworfen, der Job auf dem Server ist beendet.' : `Cloud-Aufgabe verworfen. Der Server war nicht erreichbar (${r.error}), BaxOS beendet den Job beim nächsten Abgleich.`)
    return ''
  }
}

// ── IPC ───────────────────────────────────────────────────────────────────────

/** Eingaben aus dem Fenster: nur Text, alles Weitere prüft der Hub. */
const str = (v: unknown): string => (typeof v === 'string' ? v.slice(0, 2000) : '')

/**
 * IPC für Verbindungen → Cloud-Server und das Abbrechen einer Cloud-Aufgabe, dazu der Abgleich alle 30 s
 * und einmal sofort. Eine Zeile in index.ts ruft das auf.
 */
export function registerRemote(ipc: { handle(channel: string, fn: (e: unknown, ...args: unknown[]) => unknown): void }, hub: RemoteHub, everyMs = POLL_MS): () => void {
  ipc.handle('remote:status', () => hub.status())
  ipc.handle('remote:setTarget', (_e, v) => hub.setTarget(str(v)))
  ipc.handle('remote:setToken', (_e, v) => hub.setToken(str(v)))
  ipc.handle('remote:setGithubToken', (_e, v) => hub.setGithubToken(str(v)))
  ipc.handle('remote:key', () => hub.ensureKey().catch((err: unknown) => (err instanceof Error ? err.message : String(err))))
  ipc.handle('remote:setup', () => hub.setup())
  ipc.handle('remote:doctor', () => hub.doctor())
  ipc.handle('remote:probe', () => hub.probe())
  ipc.handle('remote:disconnect', () => hub.disconnect())
  ipc.handle('remote:cancel', (_e, id) => hub.cancel(str(id)))
  ipc.handle('remote:confirmHost', (_e, ok) => hub.confirmHost(ok === true))
  ipc.handle('remote:prune', () => hub.pruneServer())
  ipc.handle('remote:poll', () => hub.poll())
  const tick = (): void => void hub.poll().catch(() => {})
  tick()
  const timer = setInterval(tick, everyMs)
  return () => clearInterval(timer)
}
