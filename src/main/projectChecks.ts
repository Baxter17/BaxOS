import { execFile } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, posix, win32 } from 'node:path'
import type { CheckCommand, CheckRun } from '../shared/implementTypes'

/*
 * Prüfbefehle eines Projekts: erkennen (reine Funktion), als Zeilen lesen und schreiben, und von BaxOS selbst
 * starten. Gestartet wird nur, was in dieser Liste steht, nie ein Vorschlag des Modells: mit execFile und
 * Argumentliste, ohne Shell, ohne Geheimnisse in der Umgebung, mit Frist.
 */

/** Was BaxOS in einem Ordner des Projekts findet. dir relativ zur Wurzel, '' = Wurzel. */
export interface ScanDir {
  dir: string
  pubspec?: string
  packageJson?: string
  /** Es gibt einen Ordner test/. */
  hasTest: boolean
  lock?: 'npm' | 'pnpm' | 'yarn'
}

/** Platzhalter, den npm init als Test-Skript einträgt. Er scheitert immer und prüft nichts. */
const NPM_PLACEHOLDER = /no test specified/i
/** Skripte für Typprüfung, Lint und Test, in dieser Reihenfolge, je Art das erste vorhandene. */
const SCRIPT_KINDS: string[][] = [['typecheck', 'type-check', 'tsc', 'check-types'], ['lint'], ['test']]

function scriptsOf(json: string): Record<string, string> {
  try {
    const j = JSON.parse(json) as { scripts?: unknown }
    if (!j.scripts || typeof j.scripts !== 'object') return {}
    return Object.fromEntries(Object.entries(j.scripts as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === 'string'))
  } catch {
    return {}
  }
}

/** Flutter-Projekt (sdk: flutter in den Abhängigkeiten) oder reines Dart-Paket. */
export const isFlutter = (pubspec: string): boolean => /^\s*sdk:\s*flutter\s*$/m.test(pubspec) || /^\s*flutter:\s*$/m.test(pubspec)

/**
 * Prüfbefehle aus dem, was im Projekt liegt. Flutter: flutter analyze und flutter test (Test nur, wenn es
 * test/ gibt). Dart: dart analyze und dart test. Node: vorhandene Skripte für Typprüfung, Lint und Test mit
 * dem Paketmanager der Sperrdatei. Unterordner nur mit eigener pubspec.yaml oder package.json.
 */
export function detectChecks(scan: ScanDir[]): CheckCommand[] {
  const out: CheckCommand[] = []
  for (const s of [...scan].sort((a, b) => (a.dir === '' ? -1 : b.dir === '' ? 1 : a.dir.localeCompare(b.dir)))) {
    if (s.pubspec !== undefined) {
      const tool = isFlutter(s.pubspec) ? 'flutter' : 'dart'
      out.push({ dir: s.dir, argv: [tool, 'analyze'] })
      if (s.hasTest) out.push({ dir: s.dir, argv: [tool, 'test'] })
    }
    if (s.packageJson !== undefined) {
      const scripts = scriptsOf(s.packageJson)
      for (const names of SCRIPT_KINDS) {
        const name = names.find((n) => scripts[n] !== undefined && !(n === 'test' && NPM_PLACEHOLDER.test(scripts[n])))
        if (!name) continue
        const pm = s.lock ?? 'npm'
        out.push({ dir: s.dir, argv: pm === 'yarn' ? ['yarn', name] : [pm, 'run', name] })
      }
    }
  }
  return out
}

/** Ordner, die nie ein eigenes Paket sind (Plattformen von Flutter, Abhängigkeiten, Ausgaben). */
const SKIP = new Set(['node_modules', 'build', 'dist', 'out', 'ios', 'android', 'web', 'linux', 'macos', 'windows', 'lib', 'test', 'assets', 'example', 'coverage'])

/** Liest Wurzel und direkte Unterordner des Projekts. Nur Lesen, nichts wird gestartet. */
export function scanProject(root: string): ScanDir[] {
  const read = (p: string): string | undefined => {
    try {
      return statSync(p).size < 512_000 ? readFileSync(p, 'utf8') : undefined
    } catch {
      return undefined
    }
  }
  const one = (dir: string): ScanDir | null => {
    const abs = dir ? join(root, dir) : root
    const pubspec = read(join(abs, 'pubspec.yaml'))
    const packageJson = read(join(abs, 'package.json'))
    if (pubspec === undefined && packageJson === undefined) return null
    const lock = existsSync(join(abs, 'pnpm-lock.yaml')) ? 'pnpm' : existsSync(join(abs, 'yarn.lock')) ? 'yarn' : 'npm'
    let hasTest = false
    try {
      hasTest = statSync(join(abs, 'test')).isDirectory()
    } catch {
      hasTest = false
    }
    return { dir, pubspec, packageJson, hasTest, lock }
  }
  const out: ScanDir[] = []
  const top = one('')
  if (top) out.push(top)
  let names: string[] = []
  try {
    names = readdirSync(root, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith('.') && !SKIP.has(d.name))
      .map((d) => d.name)
  } catch {
    names = []
  }
  for (const n of names.sort()) {
    const s = one(n)
    if (s) out.push(s)
  }
  return out
}

// ── Als Zeilen für die Einstellungen ────────────────────────────────────────

/** Programmname ohne Pfad: gestartet wird nur, was im Suchpfad liegt, nie eine Datei aus dem Repo. */
const PROGRAM = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
const ARG = /^[A-Za-z0-9_@%+=:,./-]{1,200}$/
const DIR = /^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*$/

export const formatCheck = (c: CheckCommand): string => `${c.dir ? `${c.dir}: ` : ''}${c.argv.join(' ')}`

/**
 * Liest Zeilen wie „flutter analyze“ oder „backend: dart test“. Erlaubt sind einfache Wörter ohne
 * Zeichen, die eine Shell auswerten würde, kein Pfad als Programm und kein Ordner außerhalb des Projekts.
 */
export function parseCheckLines(text: string): { commands: CheckCommand[]; error: string } {
  const commands: CheckCommand[] = []
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  if (lines.length > 12) return { commands: [], error: 'Höchstens zwölf Befehle.' }
  for (const line of lines) {
    const m = /^([^\s:]+):\s+(.+)$/.exec(line)
    const dir = m ? m[1].replace(/\\/g, '/').replace(/\/+$/, '') : ''
    const argv = (m ? m[2] : line).split(/\s+/).filter(Boolean)
    if (dir && (!DIR.test(dir) || dir.split('/').some((p) => p === '..' || p === '.'))) return { commands: [], error: `„${line}“: Der Ordner muss im Projekt liegen, zum Beispiel backend.` }
    if (!argv.length || !PROGRAM.test(argv[0])) return { commands: [], error: `„${line}“: Das Programm muss ein einfacher Name sein, zum Beispiel flutter oder npm.` }
    if (argv.slice(1).some((a) => !ARG.test(a))) return { commands: [], error: `„${line}“: Nur einfache Wörter, keine Zeichen wie ; | & $ > oder Anführungszeichen.` }
    commands.push({ dir, argv })
  }
  return { commands, error: '' }
}

/** Gespeicherte Befehle aus der Einstellungsdatei streng prüfen (sie könnte von Hand geändert sein). */
export function validChecks(v: unknown): CheckCommand[] | undefined {
  if (!Array.isArray(v)) return undefined
  const text = v.filter((c): c is CheckCommand => !!c && typeof c === 'object' && typeof (c as CheckCommand).dir === 'string' && Array.isArray((c as CheckCommand).argv)).map(formatCheck).join('\n')
  const r = parseCheckLines(text)
  return r.error ? undefined : r.commands
}

// ── Starten ─────────────────────────────────────────────────────────────────

export interface Resolved {
  file: string
  args: string[]
  shell: boolean
}

/** Zeichen, die cmd.exe auch innerhalb von Anführungszeichen auswertet. */
const CMD_UNSAFE = /["%!\r\n^&|<>]/

/**
 * Programm im Suchpfad finden. Unter Windows sind npm und flutter .cmd- bzw. .bat-Skripte, die nur über
 * cmd.exe starten: dann geht ein selbst gebauter, gequoteter Aufruf mit geprüften Argumenten an die Shell.
 */
export function resolveProgram(argv: string[], platform: NodeJS.Platform, env: Record<string, string | undefined>, exists: (p: string) => boolean): Resolved | null {
  const [name, ...args] = argv
  if (!name || !PROGRAM.test(name)) return null
  if (platform !== 'win32') {
    const dirs = (env.PATH ?? '').split(posix.delimiter).filter(Boolean)
    const hit = dirs.map((d) => posix.join(d, name)).find((p) => posix.isAbsolute(p) && exists(p))
    return hit ? { file: hit, args, shell: false } : null
  }
  const dirs = (env.PATH ?? env.Path ?? '').split(win32.delimiter).filter(Boolean)
  const exts = (env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').split(';').map((e) => e.toLowerCase()).filter((e) => ['.exe', '.com', '.cmd', '.bat'].includes(e))
  for (const d of dirs)
    for (const ext of exts) {
      const p = win32.join(d, name.toLowerCase().endsWith(ext) ? name : `${name}${ext}`)
      if (!win32.isAbsolute(p) || !exists(p)) continue
      if (ext === '.exe' || ext === '.com') return { file: p, args, shell: false }
      if ([p, ...args].some((a) => CMD_UNSAFE.test(a))) return null
      return { file: `"${p}" ${args.map((a) => `"${a}"`).join(' ')}`.trim(), args: [], shell: true }
    }
  return null
}

export type Exec = (r: Resolved, opts: { cwd: string; env: Record<string, string>; timeoutMs: number }) => Promise<{ code: number; out: string; timedOut: boolean }>

/** Echter Start mit execFile. Ausgabe gekürzt auf das Ende, Frist mit Abbruch. */
export const execCheck: Exec = (r, opts) =>
  new Promise((done) => {
    execFile(r.file, r.args, { cwd: opts.cwd, env: opts.env, timeout: opts.timeoutMs, maxBuffer: 16 * 1024 * 1024, windowsHide: true, shell: r.shell }, (err, stdout, stderr) => {
      const e = err as (NodeJS.ErrnoException & { killed?: boolean; signal?: string }) | null
      const raw = e?.code
      const code = !e ? 0 : typeof raw === 'number' ? raw : 1
      done({ code, out: `${String(stdout)}\n${String(stderr)}`, timedOut: !!e?.killed || e?.signal === 'SIGTERM' })
    })
  })

/** Frist je Prüfbefehl. flutter test braucht beim ersten Lauf in einer frischen Arbeitskopie länger. */
export const CHECK_TIMEOUT_MS = 20 * 60_000
const TAIL_LINES = 40
const TAIL_CHARS = 3000

export function tail(out: string): string {
  const lines = out.replace(/\r/g, '').split('\n').filter((l) => l.trim())
  const t = lines.slice(-TAIL_LINES).join('\n')
  return t.length > TAIL_CHARS ? t.slice(-TAIL_CHARS) : t
}

/**
 * Umgebung für Prüfbefehle: die Umgebung der Agent-Prozesse (agentEnv) ohne die Claude-Anmeldung und
 * ohne alles, was nach Zugangsdaten aussieht. Tests des Projekts sind fremder Code.
 */
export function checkEnv(base: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(base)) if (!/^(ANTHROPIC_|CLAUDE_)/i.test(k) && !/(TOKEN|SECRET|PASSWORD|PASSWD|API_KEY|APIKEY|PRIVATE_KEY|CREDENTIAL|ACCESS_KEY)/i.test(k)) out[k] = v
  return out
}

export interface RunDeps {
  exec: Exec
  /** Umgebung ohne Geheimnisse (agentEnv aus policy.ts). */
  env: Record<string, string>
  platform: NodeJS.Platform
  exists: (p: string) => boolean
  now?: () => number
  timeoutMs?: number
}

/** Startet die Befehle nacheinander in der Arbeitskopie. Alle laufen, damit der Ausführer alle Befunde auf einmal sieht. */
export async function runChecks(root: string, commands: CheckCommand[], d: RunDeps): Promise<CheckRun[]> {
  const now = d.now ?? Date.now
  const env = { ...checkEnv(d.env), CI: 'true' }
  const out: CheckRun[] = []
  for (const c of commands) {
    const label = formatCheck(c)
    const cwd = c.dir ? join(root, ...c.dir.split('/')) : root
    const r = resolveProgram(c.argv, d.platform, env, d.exists)
    if (!r) {
      out.push({ label, ok: false, code: 127, tail: `${c.argv[0]} wurde auf diesem Rechner nicht gefunden.`, ms: 0 })
      continue
    }
    if (!d.exists(cwd)) {
      out.push({ label, ok: false, code: 1, tail: `Den Ordner ${c.dir} gibt es in der Arbeitskopie nicht.`, ms: 0 })
      continue
    }
    const t0 = now()
    const res = await d.exec(r, { cwd, env, timeoutMs: d.timeoutMs ?? CHECK_TIMEOUT_MS })
    out.push({ label, ok: res.code === 0 && !res.timedOut, code: res.code, tail: res.timedOut ? `Nach ${Math.round((d.timeoutMs ?? CHECK_TIMEOUT_MS) / 60_000)} Minuten abgebrochen.\n${tail(res.out)}` : tail(res.out), ms: now() - t0, ...(res.timedOut ? { timedOut: true } : {}) })
  }
  return out
}
