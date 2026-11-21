import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { basename, join, posix, win32 } from 'node:path'
import type { CheckState, HealthItem, HealthReport } from '../shared/uiTypes'

/*
 * Start-Selbsttest und Suchpfad.
 *
 * Alles hier läuft ohne Modellaufruf: der Anmeldestatus kommt aus „claude auth status --json“
 * des mitgelieferten Claude-Code-Programms, die übrigen Programme werden nur im Suchpfad gesucht.
 * Befehle gehen immer als feste Argumentliste an execFile, nie als Shell-Text aus Eingaben.
 */

export interface RunResult {
  code: number
  stdout: string
  /** Programm nicht gefunden (ENOENT). */
  missing?: boolean
  timedOut?: boolean
}
export type Runner = (cmd: string, args: string[], opts: { timeout: number; env?: NodeJS.ProcessEnv }) => Promise<RunResult>

/** Standard-Runner: execFile mit Frist, Ausgabe höchstens 256 KB. */
export const execRunner: Runner = (cmd, args, opts) =>
  new Promise((resolve) => {
    execFile(cmd, args, { timeout: opts.timeout, env: opts.env, maxBuffer: 256 * 1024, windowsHide: true }, (err, stdout) => {
      const e = err as (NodeJS.ErrnoException & { killed?: boolean; signal?: string; code?: number | string }) | null
      if (!e) return resolve({ code: 0, stdout: String(stdout) })
      resolve({ code: typeof e.code === 'number' ? e.code : 1, stdout: String(stdout ?? ''), missing: e.code === 'ENOENT', timedOut: !!e.killed || e.signal === 'SIGTERM' })
    })
  })

// ── Suchpfad aus der Anmelde-Shell ─────────────────────────────────────────

export const PATH_MARK = '__BAXOS_PFAD__'

/** Übliche Orte, falls die Shell nichts liefert. */
export function commonDirs(home: string, platform: NodeJS.Platform): string[] {
  if (platform === 'win32') return []
  return [...(platform === 'darwin' ? ['/opt/homebrew/bin', '/opt/homebrew/sbin'] : []), '/usr/local/bin', posix.join(home, '.local/bin')]
}

/** Feste Argumente, die den Suchpfad zwischen Markern ausgeben. fish kennt $PATH nur als Liste. */
export function shellCommand(shell: string): { cmd: string; args: string[] } {
  const fish = basename(shell) === 'fish'
  // ${PATH} mit Klammern: ohne sie läse die Shell den Marker als Teil des Variablennamens.
  const body = fish ? `printf '%s' '${PATH_MARK}'(string join : $PATH)'${PATH_MARK}'` : `printf '%s' "${PATH_MARK}\${PATH}${PATH_MARK}"`
  return { cmd: shell, args: fish ? ['-l', '-c', body] : ['-ilc', body] }
}

/** Liest den Suchpfad zwischen den Markern. Begrüßungstexte der Shell davor oder danach stören nicht. */
export function parseShellPath(out: string): string | null {
  const end = out.lastIndexOf(PATH_MARK)
  const start = end > 0 ? out.lastIndexOf(PATH_MARK, end - 1) : -1
  if (start < 0) return null
  const value = out.slice(start + PATH_MARK.length, end).trim()
  if (!value || /[\r\n\0]/.test(value) || !value.includes('/')) return null
  return value
}

/** Vereint Pfade ohne Doppelte, Reihenfolge: zuerst a, dann b, dann extra. */
export function mergePath(a: string, b: string, extra: string[], sep = ':'): string {
  const out: string[] = []
  for (const p of [...a.split(sep), ...b.split(sep), ...extra]) if (p && !out.includes(p)) out.push(p)
  return out.join(sep)
}

/**
 * Übernimmt beim Start den Suchpfad der Anmelde-Shell. Aus dem Finder gestartet erbt die App ihn
 * nicht, git, npm, claude, codex oder whisper wären sonst nicht auffindbar. Bei Fehlschlag bleibt
 * der alte Pfad, ergänzt um übliche Orte.
 */
export async function importLoginPath(opts: { env?: NodeJS.ProcessEnv; platform?: NodeJS.Platform; home?: string; run?: Runner; timeout?: number } = {}): Promise<HealthReport['path']> {
  const env = opts.env ?? process.env
  const platform = opts.platform ?? process.platform
  if (platform === 'win32') return 'unveraendert'
  const home = opts.home ?? homedir()
  const current = env.PATH ?? ''
  const extra = commonDirs(home, platform)
  const shell = env.SHELL && env.SHELL.startsWith('/') ? env.SHELL : platform === 'darwin' ? '/bin/zsh' : '/bin/sh'
  const { cmd, args } = shellCommand(shell)
  try {
    const r = await (opts.run ?? execRunner)(cmd, args, { timeout: opts.timeout ?? 4000, env: { ...env, TERM: 'dumb' } })
    const found = r.code === 0 || r.stdout ? parseShellPath(r.stdout) : null
    if (found) {
      env.PATH = mergePath(found, current, extra)
      return 'uebernommen'
    }
  } catch {
    // weiter mit dem alten Pfad
  }
  env.PATH = mergePath(current, '', extra)
  return 'ergaenzt'
}

// ── Programme finden ────────────────────────────────────────────────────────

/** Sucht ein Programm im Suchpfad, ohne es zu starten. */
export function findOnPath(name: string, opts: { path?: string; platform?: NodeJS.Platform; exists?: (p: string) => boolean } = {}): string | null {
  const platform = opts.platform ?? process.platform
  const P = platform === 'win32' ? win32 : posix
  const exists = opts.exists ?? existsSync
  const dirs = (opts.path ?? process.env.PATH ?? '').split(platform === 'win32' ? ';' : ':').filter(Boolean)
  const exts = platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : ['']
  for (const d of dirs) for (const x of exts) if (exists(P.join(d, name + x))) return P.join(d, name + x)
  return null
}

/** Das mit dem Agent-SDK mitgelieferte Claude-Code-Programm, sonst „claude“ aus dem Suchpfad. */
export function claudeBinary(platform: NodeJS.Platform = process.platform, arch: string = process.arch): string | null {
  const req = createRequire(import.meta.url)
  const ext = platform === 'win32' ? '.exe' : ''
  const pkgs = platform === 'linux' ? [`linux-${arch}`, `linux-${arch}-musl`] : [`${platform}-${arch}`]
  for (const p of pkgs) {
    try {
      const file = req.resolve(`@anthropic-ai/claude-agent-sdk-${p}/claude${ext}`)
      if (existsSync(file)) return file
    } catch {
      // nicht installiert
    }
  }
  return findOnPath('claude', { platform })
}

/** Wertet die Ausgabe von „claude auth status --json“ aus. */
export function readAuthStatus(r: RunResult): { state: CheckState; detail: string } {
  if (r.missing) return { state: 'unbekannt', detail: 'Claude Code ist auf diesem Rechner nicht auffindbar. Geprüft wird beim ersten Auftrag.' }
  if (r.timedOut) return { state: 'unbekannt', detail: 'Die Prüfung hat zu lange gedauert. Geprüft wird beim ersten Auftrag.' }
  try {
    const j = JSON.parse(r.stdout.slice(r.stdout.indexOf('{'))) as { loggedIn?: unknown; authMethod?: unknown; apiProvider?: unknown }
    if (j.loggedIn === true) {
      const how = j.authMethod === 'api_key' ? 'mit API-Schlüssel' : j.apiProvider && j.apiProvider !== 'firstParty' ? 'über einen Cloud-Anbieter' : 'mit deinem Claude-Konto'
      return { state: 'ok', detail: `Angemeldet ${how}.` }
    }
    if (j.loggedIn === false) return { state: 'fehlt', detail: 'Nicht angemeldet. Ohne Anmeldung kann kein Team arbeiten.' }
  } catch {
    // unlesbar
  }
  return { state: 'unbekannt', detail: 'Der Anmeldestatus ließ sich nicht lesen. Geprüft wird beim ersten Auftrag.' }
}

export interface HealthDeps {
  run?: Runner
  env?: NodeJS.ProcessEnv
  claude?: string | null
  find?: (name: string) => string | null
  findCode?: () => string | null
  path?: HealthReport['path']
}

const item = (id: HealthItem['id'], label: string, found: boolean, ok: string, missing: string): HealthItem => ({ id, label, state: found ? 'ok' : 'fehlt', detail: found ? ok : missing })

/** Selbsttest: Claude-Anmeldung und Programme. Jede Prüfung hat eine kurze Frist und verbraucht kein Modell. */
export async function checkHealth(d: HealthDeps = {}): Promise<HealthReport> {
  const find = d.find ?? ((n: string) => findOnPath(n))
  const bin = d.claude === undefined ? claudeBinary() : d.claude
  const auth = bin ? readAuthStatus(await (d.run ?? execRunner)(bin, ['auth', 'status', '--json'], { timeout: 8000, env: d.env })) : readAuthStatus({ code: 1, stdout: '', missing: true })
  const items: HealthItem[] = [
    { id: 'claude', label: 'Claude', ...auth },
    item('git', 'Git', !!find('git'), 'Gefunden. Projekte lassen sich verbinden.', 'Nicht gefunden. Ohne Git kann das Coding-Team nicht in deinen Projekten arbeiten. Unter macOS installierst du es mit den Entwicklerwerkzeugen von Apple.'),
    item('codex', 'Codex', !!find('codex'), 'Gefunden. Bilder über das ChatGPT-Abo sind möglich.', 'Nicht gefunden. Nur nötig für Bilder über das ChatGPT-Abo.'),
    item('whisper', 'Whisper', !!find('whisper'), 'Gefunden. Diktat und Videos werden auf diesem Rechner erkannt.', 'Nicht gefunden. Nur nötig, wenn Diktat und Videos auf diesem Rechner erkannt werden sollen.'),
    item('code', 'VS Code', !!(d.findCode ? d.findCode() : find('code')), 'Gefunden. Projekte und Änderungen öffnen sich in VS Code.', 'Nicht gefunden. Nur nötig, um Projekte aus BaxOS in VS Code zu öffnen.')
  ]
  return { at: new Date().toISOString(), items, path: d.path ?? 'unveraendert' }
}

// ── Anmeldung aus BaxOS heraus ──────────────────────────────────────────────

/**
 * Argumente für die offizielle Anmeldung von Claude Code. Das Programm öffnet selbst den Browser und
 * nimmt die Antwort über einen Rückruf auf localhost entgegen; BaxOS sieht dabei keine Zugangsdaten.
 */
export const LOGIN_ARGS = ['auth', 'login', '--claudeai']
/** So lange darf die Anmeldung im Browser dauern. */
export const LOGIN_TIMEOUT = 5 * 60 * 1000

/** Deutet das Ende des Anmeldeprogramms. */
export function readLogin(r: RunResult): string {
  if (r.missing) return 'Claude Code ist auf diesem Rechner nicht auffindbar. Melde dich im Terminal mit „claude auth login“ an.'
  if (r.timedOut) return 'Die Anmeldung wurde nicht abgeschlossen. Starte sie noch einmal oder melde dich im Terminal mit „claude auth login“ an.'
  if (r.code !== 0) return 'Die Anmeldung hat nicht geklappt. Versuch es noch einmal oder melde dich im Terminal mit „claude auth login“ an.'
  return ''
}
