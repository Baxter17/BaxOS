import { existsSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path'

/*
 * Rechte der Agent-Läufe. Alles hier ist bewusst streng: ein falsches „ask“ kostet einen Klick,
 * ein falsches „allow“ kann Schlüssel oder Daten kosten. Was sich nicht sicher einordnen lässt,
 * wird nachgefragt, nie durchgewunken.
 */

export type Verdict = 'allow' | 'ask' | 'deny'
export interface Decision {
  verdict: Verdict
  reason: string
}

export interface Roots {
  /** Arbeitsordner des Laufs. Relative Pfade gelten von hier aus. */
  cwd: string
  /** Lesen erlaubt unterhalb dieser Ordner (Projekt, Vault, Assets, Team-Arbeitsordner). */
  read: string[]
  /** Schreiben erlaubt unterhalb dieser Ordner (nur der Projektordner, sonst leer). */
  write: string[]
  /** Heimatordner für „~“. Für Tests einstellbar. */
  home?: string
}

const RANK: Record<Verdict, number> = { allow: 0, ask: 1, deny: 2 }
const ok = (reason = ''): Decision => ({ verdict: 'allow', reason })
const ask = (reason: string): Decision => ({ verdict: 'ask', reason })
const deny = (reason: string): Decision => ({ verdict: 'deny', reason })
/** Das strengste Urteil gewinnt. */
export const strictest = (...ds: Decision[]): Decision => ds.reduce((a, b) => (RANK[b.verdict] > RANK[a.verdict] ? b : a), ok())

// ── Sensible Dateien ────────────────────────────────────────────────────────

const SENSITIVE_DIRS = new Set(['.ssh', '.aws', '.codex', '.claude', '.gnupg'])
const SENSITIVE_NAME = [/^\.env$/i, /^\.env\..+/i, /\.pem$/i, /\.key$/i, /^id_rsa/i, /^id_ed25519/i, /^id_ecdsa/i, /\.p12$/i, /\.pfx$/i, /\.keystore$/i, /\.jks$/i, /^secrets\.json$/i, /^\.npmrc$/i, /^\.netrc$/i, /^\.git-credentials$/i]

/** true, wenn der Pfad eine Schlüssel- oder Zugangsdatei ist oder unter einem Schlüsselordner liegt. */
export function isSensitive(path: string): boolean {
  const parts = path.split(/[\\/]+/).filter(Boolean)
  if (parts.some((p) => SENSITIVE_DIRS.has(p.toLowerCase()))) return true
  const name = parts[parts.length - 1] ?? ''
  return SENSITIVE_NAME.some((re) => re.test(name))
}

// ── Pfade ───────────────────────────────────────────────────────────────────

/**
 * Absoluter, echter Pfad: „~“ aufgelöst, relativ gegen cwd, „..“ entfernt und Verknüpfungen
 * verfolgt. Für noch nicht vorhandene Dateien wird der tiefste vorhandene Elternordner aufgelöst,
 * damit ein Link im Projekt nicht nach außen führen kann.
 */
export function canonical(p: string, cwd: string, home = homedir()): string {
  let raw = p
  if (raw === '~') raw = home
  else if (raw.startsWith('~/') || raw.startsWith('~\\')) raw = join(home, raw.slice(2))
  const abs = resolve(cwd, raw)
  let head = abs
  const tail: string[] = []
  for (;;) {
    try {
      const real = realpathSync.native(head)
      return tail.length ? join(real, ...tail.reverse()) : real
    } catch {
      const up = dirname(head)
      if (up === head) return abs
      tail.push(basename(head))
      head = up
    }
  }
}

const realRoot = (r: string): string => {
  try {
    return realpathSync.native(r)
  } catch {
    return resolve(r)
  }
}

/** Liegt p (kanonisch) in einer der Wurzeln? */
export function within(p: string, roots: string[]): boolean {
  return roots.some((r) => {
    const root = realRoot(r)
    return p === root || p.startsWith(root.endsWith(sep) ? root : root + sep)
  })
}

const inGitDir = (p: string): boolean => p.split(/[\\/]+/).includes('.git')

/** Sucht begrenzt nach sensiblen Dateien unterhalb eines Ordners (für rekursives Durchsuchen). */
export function hasSensitiveBelow(dir: string, limit = 4000): boolean {
  const stack = [dir]
  let seen = 0
  while (stack.length) {
    const d = stack.pop()!
    let entries: import('node:fs').Dirent[]
    try {
      entries = readdirSync(d, { withFileTypes: true })
    } catch {
      continue
    }
    for (const e of entries) {
      if (++seen > limit) return true // zu groß zum Prüfen: lieber nachfragen
      if (e.name === '.git' || e.name === 'node_modules') continue
      const p = join(d, e.name)
      if (isSensitive(p)) return true
      if (e.isDirectory()) stack.push(p)
    }
  }
  return false
}

// ── Lese- und Schreibwerkzeuge ──────────────────────────────────────────────

const isDir = (p: string): boolean => {
  try {
    return statSync(p).isDirectory()
  } catch {
    return false
  }
}

const RISKY_EXT = /^(env|pem|key|p12|pfx|keystore|jks|json|npmrc|netrc)$/i
/** Ein Dateimuster wie *.ts oder **\/*.{ts,tsx}, das keine Schlüsseldatei treffen kann. */
function safeFilter(glob?: string, type?: string): boolean {
  if (glob) {
    const m = /^(\*\*\/)?\*\.(\{([A-Za-z0-9]+,)*[A-Za-z0-9]+\}|[A-Za-z0-9]+)$/.exec(glob.trim())
    if (!m) return false
    return m[2].replace(/[{}]/g, '').split(',').every((e) => !RISKY_EXT.test(e))
  }
  return !!type && /^[a-z0-9]+$/i.test(type) && !RISKY_EXT.test(type)
}

const READ_TOOLS = new Set(['Read', 'Glob', 'Grep'])
const WRITE_TOOLS = new Set(['Edit', 'Write', 'MultiEdit'])

/** Fester Anfang eines Glob-Musters, also alles vor dem ersten Platzhalter. */
function globBase(pattern: string): string {
  const parts = pattern.split(/[\\/]/)
  const fixed: string[] = []
  for (const part of parts) {
    if (/[*?[\]{}]/.test(part)) break
    fixed.push(part)
  }
  return fixed.join('/') || '.'
}

/**
 * Urteil für Read, Glob, Grep, Edit und Write. Lesen nur in den Wurzeln, Schreiben nur im Projekt
 * und nie in .git, sensible Dateien nirgends. Keine Nachfrage: was nicht passt, wird abgelehnt.
 */
export function pathVerdict(tool: string, input: Record<string, unknown>, roots: Roots): Decision {
  const str = (k: string): string | undefined => (typeof input[k] === 'string' && (input[k] as string).trim() ? (input[k] as string) : undefined)
  const home = roots.home ?? homedir()
  if (READ_TOOLS.has(tool)) {
    const targets: string[] = []
    if (tool === 'Read') {
      const f = str('file_path')
      if (!f) return deny('Kein Pfad angegeben.')
      targets.push(f)
    } else {
      const base = str('path') ?? roots.cwd
      targets.push(base)
      const pattern = str(tool === 'Glob' ? 'pattern' : 'glob')
      if (pattern) {
        if (pattern.split(/[\\/]/).includes('..')) return deny('Muster mit „..“ sind nicht erlaubt.')
        targets.push(isAbsolute(pattern) || pattern.startsWith('~') ? globBase(pattern) : join(canonical(base, roots.cwd, home), globBase(pattern)))
      }
    }
    for (const t of targets) {
      const p = canonical(t, roots.cwd, home)
      if (isSensitive(p)) return deny(`${basename(p)} ist eine geschützte Datei.`)
      if (!within(p, roots.read)) return deny(`${p} liegt außerhalb der freigegebenen Ordner.`)
    }
    // Grep liest Inhalte. Liegt im durchsuchten Ordner eine Schlüsseldatei, muss ein Dateimuster
    // sie sicher ausschließen, sonst wird abgelehnt.
    if (tool === 'Grep') {
      const p = canonical(targets[0], roots.cwd, home)
      if (isDir(p) && !safeFilter(str('glob'), str('type')) && hasSensitiveBelow(p)) return deny('Im durchsuchten Ordner liegen geschützte Dateien. Durchsuche einen Unterordner oder gib ein Dateimuster wie *.ts an.')
    }
    return ok()
  }
  if (WRITE_TOOLS.has(tool)) {
    const f = str('file_path')
    if (!f) return deny('Kein Pfad angegeben.')
    const p = canonical(f, roots.cwd, home)
    if (isSensitive(p)) return deny(`${basename(p)} ist eine geschützte Datei.`)
    if (!roots.write.length) return deny('In diesem Lauf darf nichts geschrieben werden.')
    if (!within(p, roots.write)) return deny(`${p} liegt außerhalb des Projektordners.`)
    if (inGitDir(p)) return deny('Im .git-Ordner wird nichts geändert.')
    return ok()
  }
  return deny(`${tool} ist in BaxOS nicht freigegeben.`)
}

// ── Shell-Befehle ───────────────────────────────────────────────────────────

interface Lexed {
  segments: string[][]
  /** Gründe, die sofort eine Nachfrage auslösen (Ersetzung, Umleitung, Hintergrund). */
  asks: string[]
  /** Umleitungsziele, die nach außerhalb führen könnten. */
  redirects: string[]
}

/**
 * Zerlegt einen Befehl grob wie eine POSIX-Shell: Anführungszeichen, Escapes, Verknüpfungen.
 * Alles, was Code nachlädt oder Ausgaben umleitet, wird als Grund zur Nachfrage gesammelt.
 */
function lex(cmd: string): Lexed {
  const segments: string[][] = [[]]
  const asks: string[] = []
  const redirects: string[] = []
  let word = ''
  let hasWord = false
  let quote: '' | "'" | '"' = ''
  let pendingRedirect = false
  const push = (): void => {
    if (hasWord) {
      if (pendingRedirect) {
        redirects.push(word)
        pendingRedirect = false
      } else segments[segments.length - 1].push(word)
    }
    word = ''
    hasWord = false
  }
  const cut = (): void => {
    push()
    segments.push([])
  }
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i]
    const n = cmd[i + 1]
    if (c === '\n' || c === '\r') {
      asks.push('Der Befehl enthält einen Zeilenumbruch.')
      if (!quote) cut()
      else word += c
      continue
    }
    if (quote === "'") {
      if (c === "'") quote = ''
      else word += c
      continue
    }
    // Außerhalb einfacher Anführungszeichen werden $ und Backticks von der Shell ausgewertet.
    if (c === '`') asks.push('Befehlsersetzung mit Backticks.')
    if (c === '$') asks.push(n === '(' ? 'Befehlsersetzung mit $( ).' : 'Variablen werden erst von der Shell eingesetzt.')
    if (quote === '"') {
      if (c === '\\' && n !== undefined) {
        word += n
        i++
      } else if (c === '"') quote = ''
      else word += c
      continue
    }
    if (c === '\\') {
      if (n !== undefined) {
        word += n
        hasWord = true
        i++
      }
      continue
    }
    if (c === "'" || c === '"') {
      quote = c
      hasWord = true
      continue
    }
    if (c === ' ' || c === '\t') {
      push()
      continue
    }
    if (c === '&' && n === '&') {
      cut()
      i++
      continue
    }
    if (c === '|' && n === '|') {
      cut()
      i++
      continue
    }
    if (c === ';' || c === '|') {
      cut()
      if (c === '|' && n === '&') i++
      continue
    }
    if (c === '&') {
      asks.push('Hintergrundprozess mit &.')
      cut()
      continue
    }
    if (c === '<' || c === '>') {
      asks.push(n === '(' ? 'Prozessersetzung.' : 'Umleitung von Ein- oder Ausgabe.')
      // Ziffer davor (2>) gehört zur Umleitung, nicht zum Wort.
      if (/^\d$/.test(word)) {
        word = ''
        hasWord = false
      }
      push()
      while (cmd[i + 1] === '>' || cmd[i + 1] === '&' || cmd[i + 1] === '|') i++
      if (c === '>') pendingRedirect = true
      continue
    }
    if (c === '(' || c === ')' || c === '{' || c === '}') {
      // Subshells und Gruppen ohne Anführungszeichen: nicht weiter auswerten.
      if (c === '(' || c === ')') asks.push('Subshell oder Klammergruppe.')
      word += c
      hasWord = true
      continue
    }
    word += c
    hasWord = true
  }
  if (quote) asks.push('Anführungszeichen sind nicht geschlossen.')
  push()
  return { segments: segments.filter((s) => s.length), asks, redirects }
}

const ASSIGN = /^[A-Za-z_][A-Za-z0-9_]*=/
const GLOB_CHARS = /[*?[\]{}]/
const BRANCH_NAME = /^(?!-)(?!.*\.\.)[A-Za-z0-9._/@^~-]+$/

const READERS = new Set(['cat', 'head', 'tail', 'wc', 'grep', 'egrep', 'fgrep', 'rg', 'sort', 'uniq', 'diff', 'ls', 'find', 'dirname', 'basename', 'pwd', 'echo', 'which', 'mkdir', 'touch'])
const CONTENT_READERS = new Set(['cat', 'head', 'tail', 'wc', 'grep', 'egrep', 'fgrep', 'rg', 'sort', 'uniq', 'diff'])
const NO_PATH_ARGS = new Set(['echo', 'which', 'pwd', 'dirname', 'basename'])
const WRITERS = new Set(['mkdir', 'touch'])
const NEVER = new Set(['sudo', 'su', 'doas', 'pkexec'])
const RUNS_CODE = new Set(['eval', 'exec', 'source', '.', 'xargs', 'env', 'command', 'builtin', 'nohup', 'time', 'nice', 'timeout', 'watch', 'sh', 'bash', 'zsh', 'fish', 'dash', 'ksh', 'csh', 'pwsh', 'powershell'])
const FIND_BAD = /^-(exec|execdir|delete|ok|okdir|fprint|fprint0|fprintf|fls)$/
const GIT_READ = new Set(['status', 'diff', 'log', 'show', 'rev-parse', 'ls-files', 'blame', 'grep', 'add', 'commit'])

/** Prüft ein einzelnes Pfadargument. */
function checkPath(arg: string, roots: Roots, write: boolean): Decision {
  const home = roots.home ?? homedir()
  if (/^(\/|~|\$HOME)$/.test(arg) && write) return deny('Ziel ist das Wurzel- oder Heimatverzeichnis.')
  const p = canonical(arg, roots.cwd, home)
  if (isSensitive(p) || isSensitive(arg)) return deny(`${basename(p) || arg} ist eine geschützte Datei.`)
  const allowed = write ? roots.write : roots.read
  if (!within(p, allowed)) return deny(`${arg} liegt außerhalb der freigegebenen Ordner.`)
  if (write && inGitDir(p)) return deny('Im .git-Ordner wird nichts geändert.')
  return ok()
}

/** Wörter eines Befehls, die Pfade sein können: Positionsargumente und Werte von --opt=wert. */
function pathArgs(words: string[]): { positional: string[]; values: string[] } {
  const positional: string[] = []
  const values: string[] = []
  let opts = true
  for (const w of words) {
    if (opts && w === '--') {
      opts = false
      continue
    }
    if (opts && w.startsWith('-') && w !== '-') {
      const eq = w.indexOf('=')
      if (eq > 0) values.push(w.slice(eq + 1))
      continue
    }
    positional.push(w)
  }
  return { positional, values }
}

function readerVerdict(cmd: string, args: string[], roots: Roots): Decision {
  if (NO_PATH_ARGS.has(cmd)) return ok()
  const results: Decision[] = []
  if (cmd === 'find') {
    const bad = args.find((a) => FIND_BAD.test(a))
    if (bad) return ask(`find mit ${bad} führt Befehle aus oder schreibt Dateien.`)
    // Bei find stehen die Startordner vor dem ersten Ausdruck.
    const starts: string[] = []
    for (const a of args) {
      if (a.startsWith('-') || a === '(' || a === '!' || a === ')') break
      starts.push(a)
    }
    for (const s of starts.length ? starts : ['.']) results.push(checkPath(s, roots, false))
    for (const a of args) if (isSensitive(a)) results.push(deny(`${a} ist eine geschützte Datei.`))
    return strictest(...results)
  }
  if (cmd === 'sort' && args.some((a) => /^(-o|--output|--compress-program)/.test(a))) return ask('sort schreibt eine Datei oder startet ein Programm.')
  if (cmd === 'rg' && args.some((a) => /^--pre(-glob)?\b/.test(a))) return ask('rg --pre startet ein Programm.')
  const { positional, values } = pathArgs(args)
  let paths = positional
  const isGrep = cmd === 'grep' || cmd === 'egrep' || cmd === 'fgrep' || cmd === 'rg'
  if (isGrep) {
    // Das erste Positionsargument ist das Suchmuster, außer es kam mit -e oder -f.
    const pos: string[] = []
    const files: string[] = []
    let explicit = false
    for (let i = 0; i < args.length; i++) {
      const a = args[i]
      if (a === '--') {
        pos.push(...args.slice(i + 1))
        break
      }
      if (/^(-[a-zA-Z]*e|--regexp)$/.test(a)) {
        explicit = true
        i++
      } else if (/^(-[a-zA-Z]*f|--file)$/.test(a)) {
        explicit = true
        if (args[i + 1] !== undefined) files.push(args[i + 1])
        i++
      } else if (/^(--regexp=|-e.)/.test(a)) explicit = true
      else if (a.startsWith('--file=')) {
        explicit = true
        files.push(a.slice(7))
      } else if (/^(-[gtTmABC]|--glob|--iglob|--type|--type-not|--max-count|--context|--after-context|--before-context|--include|--exclude|--exclude-dir)$/.test(a)) i++
      else if (!a.startsWith('-') || a === '-') pos.push(a)
    }
    paths = [...(explicit ? pos : pos.slice(1)), ...files]
    const recursive = cmd === 'rg' || args.some((a) => /^(-[a-zA-Z]*[rR][a-zA-Z]*|--recursive|--dereference-recursive)$/.test(a))
    if (recursive) {
      for (const d of paths.length ? paths : ['.']) {
        const p = canonical(d, roots.cwd, roots.home)
        if (isDir(p) && hasSensitiveBelow(p)) results.push(deny('Im durchsuchten Ordner liegen geschützte Dateien. Durchsuche einen Unterordner.'))
      }
    }
  }
  if (cmd === 'uniq' && positional.length > 1) return ask('uniq mit zweitem Dateinamen schreibt eine Datei.')
  if (CONTENT_READERS.has(cmd) && paths.some((p) => GLOB_CHARS.test(p))) results.push(ask('Platzhalter in Dateinamen werden erst von der Shell aufgelöst.'))
  const write = WRITERS.has(cmd)
  for (const p of paths) results.push(checkPath(p, roots, write))
  for (const v of values) if (v && (isAbsolute(v) || v.startsWith('~') || v.includes('..') || isSensitive(v))) results.push(checkPath(v, roots, false))
  return strictest(...results)
}

function gitVerdict(args: string[], roots: Roots): Decision {
  // Globale Optionen vor dem Unterbefehl (-c, -C, --exec-path …) können Programme starten.
  if (!args.length) return ok()
  if (args[0].startsWith('-')) {
    if (args.includes('push') && args.some((a) => /^(-f|--force|--force-with-lease.*|\+.*)$/.test(a))) return deny('Erzwungenes Pushen ist gesperrt.')
    return ask(`git mit globaler Option ${args[0]}.`)
  }
  const [sub, ...rest] = args
  if (sub === 'push') {
    if (rest.some((a) => /^(-f|--force|--force-with-lease.*|--force-if-includes|--mirror|--delete|-d)$/.test(a) || /^-[a-zA-Z]*f/.test(a) || a.startsWith('+') || a.startsWith(':'))) return deny('Erzwungenes Pushen oder Löschen auf dem Server ist gesperrt.')
    return ask('git push überträgt Code ins Netz. Pushen löst du in BaxOS selbst aus.')
  }
  if (sub === 'config') {
    if (rest.some((a) => a === '--global' || a === '--system')) return deny('Globale Git-Einstellungen sind gesperrt.')
    return ask('git config ändert Einstellungen.')
  }
  // Optionen, die Programme starten oder Dateien schreiben, auch bei lesenden Unterbefehlen.
  const risky = rest.find((a) => /^(--output|--ext-diff|--textconv|-O|--open-files-in-pager|--exec|--upload-pack|--receive-pack|--template)/.test(a))
  if (risky) return ask(`git ${sub} mit ${risky}.`)
  const files = (words: string[]): Decision => {
    const { positional, values } = pathArgs(words)
    const ds: Decision[] = []
    for (const p of positional) {
      // Revisionsangaben wie HEAD~1 oder main..feature sind keine Pfade.
      if (/^[A-Za-z0-9._/@^~-]*\.\.\.?[A-Za-z0-9._/@^~-]*$/.test(p) && !p.includes('/..') && !p.startsWith('..')) continue
      if (p.includes(':') && !isAbsolute(p)) {
        // HEAD:datei liest eine Datei aus der Historie.
        const file = p.slice(p.indexOf(':') + 1)
        if (isSensitive(file)) ds.push(deny(`${file} ist eine geschützte Datei.`))
        continue
      }
      ds.push(checkPath(p, roots, false))
    }
    for (const v of values) if (isAbsolute(v) || v.startsWith('~') || v.includes('..') || isSensitive(v)) ds.push(checkPath(v, roots, false))
    return strictest(...ds)
  }
  if (GIT_READ.has(sub)) {
    if (sub === 'commit') {
      // -m hat einen Text als Wert, der kein Pfad ist.
      const words: string[] = []
      for (let i = 0; i < rest.length; i++) {
        if (/^(-m|--message|-[a-zA-Z]*m)$/.test(rest[i])) {
          i++
          continue
        }
        if (/^(--message=|-m.)/.test(rest[i])) continue
        words.push(rest[i])
      }
      return files(words)
    }
    if (sub === 'grep' || sub === 'log') {
      const words = rest.filter((a, i) => !/^(-e|--grep|--author|-S|-G)$/.test(rest[i - 1] ?? ''))
      const { positional } = pathArgs(words)
      // Bei git grep ist das erste Positionsargument das Muster.
      return files(sub === 'grep' && !rest.some((a) => a === '-e') ? words.filter((w) => w !== positional[0]) : words)
    }
    return files(rest)
  }
  if (sub === 'branch') {
    const bad = rest.find((a) => /^(-d|-D|-m|-M|-c|-C|-f|--delete|--move|--copy|--force|-u|--set-upstream-to|--unset-upstream|--edit-description)/.test(a) || /^-[a-zA-Z]*[dDmMcCf]/.test(a))
    return bad ? ask(`git branch ${bad} ändert oder löscht Branches.`) : rest.every((a) => a.startsWith('-') || BRANCH_NAME.test(a)) ? ok() : ask('Unklarer Branch-Name.')
  }
  if (sub === 'stash') return rest[0] === 'list' ? ok() : ask(`git stash ${rest[0] ?? ''} verändert das Arbeitsverzeichnis.`.replace('  ', ' '))
  if (sub === 'switch' || sub === 'checkout') {
    const names: string[] = []
    for (const a of rest) {
      if (a === '-b' || a === '-c' || a === '--create' || (sub === 'switch' && a === '--detach')) continue
      if (a === '-') {
        names.push(a)
        continue
      }
      if (a.startsWith('-')) return ask(`git ${sub} ${a}.`)
      names.push(a)
    }
    if (!names.length || names.length > 2) return ask(`git ${sub} ohne klaren Branch.`)
    for (const n of names) {
      if (n === '-') continue
      if (!BRANCH_NAME.test(n) || n === '.') return ask(`git ${sub} ${n} sieht nicht wie ein Branch aus.`)
      // Ein vorhandener Pfad mit diesem Namen hieße: Datei zurücksetzen. Das fragt BaxOS nach.
      if (existsSync(resolve(roots.cwd, n))) return ask(`${n} ist auch ein Pfad. git ${sub} könnte Änderungen verwerfen.`)
    }
    return ok()
  }
  return ask(`git ${sub} wird nachgefragt.`)
}

function rmVerdict(args: string[], roots: Roots): Decision {
  const { positional } = pathArgs(args)
  for (const t of positional) {
    if (/^(\/|\/\*|~|~\/|~\/\*|\$HOME|\$\{HOME\}|\$HOME\/|\.\.|\*)$/.test(t)) return deny(`rm auf ${t} ist gesperrt.`)
    if (t.startsWith('$')) return deny('rm mit Variablen ist gesperrt.')
    const p = canonical(t, roots.cwd, roots.home)
    if (!roots.write.length || !within(p, roots.write)) return deny(`rm außerhalb des Projekts (${t}) ist gesperrt.`)
    if (isSensitive(p)) return deny(`${t} ist eine geschützte Datei.`)
  }
  return ask('rm löscht Dateien.')
}

function segmentVerdict(words: string[], roots: Roots): Decision {
  if (ASSIGN.test(words[0])) {
    // Umgebungsvariablen vor dem Befehl (GIT_SSH_COMMAND=…, LD_PRELOAD=…) können alles umlenken.
    const rest = words.slice(words.findIndex((w) => !ASSIGN.test(w)))
    const inner = rest.length && !ASSIGN.test(rest[0]) ? segmentVerdict(rest, roots) : ok()
    return strictest(inner, ask('Umgebungsvariablen vor dem Befehl.'))
  }
  const [cmd0, ...args] = words
  const cmd = cmd0
  // Sensible Dateien als Argument sind bei jedem Befehl gesperrt.
  const sensitive = args.find((a) => !a.startsWith('-') && isSensitive(a.replace(/^[^=]*=/, '')))
  if (NEVER.has(cmd)) return deny(`${cmd} ist gesperrt.`)
  if (sensitive && cmd !== 'echo') return deny(`${sensitive} ist eine geschützte Datei.`)
  if (cmd.includes('/') || cmd.includes('\\')) return ask(`${cmd} ist ein Programm aus einem Pfad.`)
  if (cmd === ':(){' || words.join(' ').includes(':(){')) return deny('Forkbombe.')
  if (cmd === 'chmod' || cmd === 'chown' || cmd === 'chgrp') {
    const recursive = args.some((a) => /^(-[a-zA-Z]*R|--recursive)/.test(a))
    const root = args.some((a) => /^(\/|~|~\/|\$HOME|\/\*)$/.test(a))
    return recursive && root ? deny(`${cmd} rekursiv auf / oder ~ ist gesperrt.`) : ask(`${cmd} ändert Rechte.`)
  }
  if (cmd === 'rm' || cmd === 'rmdir' || cmd === 'shred') return rmVerdict(args, roots)
  if (cmd === 'git') return gitVerdict(args, roots)
  if (RUNS_CODE.has(cmd)) return ask(`${cmd} führt weitere Befehle aus.`)
  if (READERS.has(cmd)) return readerVerdict(cmd, args, roots)
  return ask(`${cmd} wird nachgefragt.`)
}

/**
 * Urteil für einen Shell-Befehl des Agenten. Nur eine enge Liste lesender oder lokaler Befehle
 * läuft ohne Rückfrage. Alles, was Projektcode ausführt, ins Netz geht oder sich nicht sicher
 * zerlegen lässt, wird nachgefragt. Zerstörerisches und sensible Dateien sind gesperrt.
 */
export function bashVerdict(command: string, roots: Roots): Decision {
  const text = command.trim()
  if (!text) return deny('Leerer Befehl.')
  if (text.length > 4000) return ask('Der Befehl ist sehr lang.')
  const results: Decision[] = []
  // Muster, die unabhängig von der Zerlegung gesperrt sind.
  if (/:\s*\(\s*\)\s*\{/.test(text)) results.push(deny('Forkbombe.'))
  if (/\b(curl|wget)\b[^|]*\|\s*(sudo\s+)?(ba|z|da|k)?sh\b/.test(text) || /\b(curl|wget)\b[^|]*\|\s*(python3?|node|perl|ruby)\b/.test(text)) results.push(deny('Ein heruntergeladenes Skript direkt auszuführen ist gesperrt.'))
  const lexed = lex(text)
  for (const r of new Set(lexed.asks)) results.push(ask(r))
  for (const target of lexed.redirects) {
    if (target === '/dev/null') continue
    if (/^&?\d$/.test(target)) continue
    results.push(strictest(checkPath(target, roots, true), ask('Ausgabe wird in eine Datei umgeleitet.')))
  }
  if (!lexed.segments.length) results.push(ask('Der Befehl ließ sich nicht zerlegen.'))
  for (const seg of lexed.segments) results.push(segmentVerdict(seg, roots))
  const d = strictest(...results)
  return d.verdict === 'allow' ? ok('Lesender oder lokaler Befehl.') : d
}

// ── Umgebung der Agent-Prozesse ─────────────────────────────────────────────

/** Diese Namen verlassen den Main-Prozess nie. */
export const SECRET_ENV = ['FIGMA_TOKEN', 'GITHUB_TOKEN', 'GH_TOKEN', 'OPENAI_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'META_ADS_TOKEN', 'LEXWARE_API_TOKEN', 'MOTION_MCP_TOKEN', 'MOTION_MCP_URL', 'GCAL_ICS_URL', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_REFRESH_TOKEN', /* REMOTE */ 'REMOTE_CLAUDE_TOKEN', 'REMOTE_SSH_TARGET', 'REMOTE_GITHUB_TOKEN']
// Cloud-Eingang (Vercel): Token für die Einrichtung und Schlüssel der Cloud-Seite
SECRET_ENV.push('VERCEL_TOKEN', 'CLOUD_INBOX_TOKEN', 'ELEVENLABS_API_KEY')
/** Anmeldung bei Claude selbst muss bleiben, sonst läuft kein Agent. */
const KEEP = new Set(['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN'])
// REMOTE: SSH_TARGET (Ziel des Cloud-Servers) gilt ebenfalls als Geheimnis.
const SECRETISH = /(TOKEN|SECRET|PASSWORD|PASSWD|API_KEY|APIKEY|PRIVATE_KEY|CREDENTIAL|ACCESS_KEY|SSH_TARGET)/i

/**
 * Umgebung für Agent-Prozesse: ohne Zugangsdaten anderer Dienste, und Git-Hooks abgeschaltet,
 * damit ein Agent über eine selbst geschriebene Hook-Datei (etwa .husky) keinen Code
 * an der Befehlsprüfung vorbei ausführen kann. Die Werte über GIT_CONFIG_* schlagen die
 * Einstellungen des Repos.
 */
export function agentEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) continue
    if (KEEP.has(k)) out[k] = v
    else if (SECRET_ENV.includes(k) || SECRETISH.test(k) || /^GIT_CONFIG_/.test(k) || k === 'GIT_ASKPASS' || k === 'SSH_ASKPASS') continue
    else out[k] = v
  }
  const pairs: [string, string][] = [
    ['core.hooksPath', join(tmpdir(), 'baxos-keine-hooks')],
    ['core.fsmonitor', 'false'],
    ['core.pager', 'cat'],
    ['credential.helper', '']
  ]
  out.GIT_CONFIG_COUNT = String(pairs.length)
  pairs.forEach(([k, v], i) => {
    out[`GIT_CONFIG_KEY_${i}`] = k
    out[`GIT_CONFIG_VALUE_${i}`] = v
  })
  out.GIT_TERMINAL_PROMPT = '0'
  return out
}

// ── Freigaben für die laufende Aufgabe ──────────────────────────────────────

/**
 * „Für diese Aufgabe erlauben“: gilt je Team nur für die Aufgabe, in der es erteilt wurde,
 * und nur für genau denselben Schlüssel (Befehlstext oder Chrome-Server). Wechselt die
 * Aufgabe oder endet sie, ist alles vergessen.
 */
export class TaskGrants {
  private byTeam = new Map<string, { taskId: string; keys: Set<string> }>()

  grant(team: string, taskId: string | undefined, key: string): void {
    if (!taskId) return
    let g = this.byTeam.get(team)
    if (!g || g.taskId !== taskId) {
      g = { taskId, keys: new Set() }
      this.byTeam.set(team, g)
    }
    g.keys.add(key)
  }

  has(team: string, taskId: string | undefined, key: string): boolean {
    const g = this.byTeam.get(team)
    return !!taskId && !!g && g.taskId === taskId && g.keys.has(key)
  }

  end(team: string, taskId?: string): void {
    const g = this.byTeam.get(team)
    if (g && (!taskId || g.taskId === taskId)) this.byTeam.delete(team)
  }
}

/** Urteil für jedes eingebaute Werkzeug eines Agent-Laufs. */
export function toolVerdict(tool: string, input: Record<string, unknown>, roots: Roots): Decision {
  if (tool === 'Bash') {
    const command = typeof input.command === 'string' ? input.command : ''
    const d = bashVerdict(command, roots)
    return input.run_in_background === true ? strictest(d, ask('Der Befehl soll im Hintergrund laufen.')) : d
  }
  return pathVerdict(tool, input, roots)
}

// ── „Für dieses Projekt immer erlauben“ ─────────────────────────────────────

/*
 * Dauerhafte Erlaubnis je Projekt für Test-, Analyse- und Installationsbefehle. Sie gilt nur für
 * den exakten Befehlstext und nur für Fälle, die bashVerdict heute nachfragt. Gesperrtes bleibt
 * gesperrt, denn gesperrte Befehle erreichen den Master gar nicht. Zusätzlich hier ausgeschlossen:
 * Verkettung, Umleitung, Ersetzung, Variablen, Hintergrund, Pfade außerhalb des Projekts und
 * Ziele im Netz außer der Standard-Paketquelle.
 */

/** Unterbefehle je Werkzeug, die als Test, Analyse oder Installation gelten. */
const PERSISTABLE: Record<string, Set<string>> = {
  npm: new Set(['test', 't', 'run', 'run-script', 'ci', 'install', 'i', 'audit', 'outdated', 'ls']),
  pnpm: new Set(['test', 't', 'run', 'install', 'i', 'audit', 'outdated', 'ls', 'lint', 'typecheck']),
  yarn: new Set(['test', 'run', 'install', 'audit', 'outdated', 'lint', 'typecheck']),
  flutter: new Set(['test', 'analyze', 'pub']),
  dart: new Set(['test', 'analyze', 'pub', 'format']),
  cargo: new Set(['test', 'check', 'clippy', 'build', 'fmt']),
  go: new Set(['test', 'vet', 'build']),
  pytest: new Set(['*']),
  mvn: new Set(['test', 'verify']),
  gradle: new Set(['test', 'check', 'build']),
  './gradlew': new Set(['test', 'check', 'build'])
}
/** Installationsbefehle dürfen keine Pakete nennen, nur die Abhängigkeiten aus dem Projekt holen. */
const INSTALL = new Set(['install', 'i', 'ci'])
/** Optionen, die Ziel, Quelle oder Ausführung umlenken. */
const BAD_OPTION = /^--?(registry|prefix|global|g|userconfig|globalconfig|script-shell|node-options|cache|workspace-root|location|config|dir|cwd|C|exec|upgrade|unsafe-perm|foreground-scripts|ignore-scripts=false|package|p)(=|$)/i

/**
 * Darf dieser Befehl im Master „Für dieses Projekt immer erlauben“ anbieten? Leerer Grund = ja.
 * Prüft nur die Form des Befehls. Ob er heute nachgefragt wird, entscheidet bashVerdict.
 */
export function persistableReason(command: string, roots: Roots): string {
  const text = command.trim()
  if (!text || text.length > 300) return 'Der Befehl ist leer oder zu lang.'
  const lexed = lex(text)
  if (lexed.asks.length || lexed.redirects.length) return 'Umleitung, Ersetzung, Variablen oder Hintergrund.'
  if (lexed.segments.length !== 1) return 'Mehrere Befehle sind verkettet.'
  const words = lexed.segments[0]
  if (ASSIGN.test(words[0])) return 'Umgebungsvariablen vor dem Befehl.'
  const [cmd, ...args] = words
  const subs = PERSISTABLE[cmd]
  if (!subs) return `${cmd} ist kein Test-, Analyse- oder Installationsbefehl.`
  const positional = args.filter((a) => !a.startsWith('-'))
  const sub = positional[0] ?? ''
  if (!subs.has('*') && !subs.has(sub)) return `${cmd} ${sub} ist kein Test-, Analyse- oder Installationsbefehl.`
  if ((cmd === 'flutter' || cmd === 'dart') && sub === 'pub' && positional[1] !== 'get') return 'Bei pub nur „pub get“.'
  if (INSTALL.has(sub) && positional.length > 1) return 'Installieren nur ohne Paketnamen, also aus der Projektdatei.'
  for (const a of args) {
    if (BAD_OPTION.test(a)) return `Die Option ${a} lenkt Ziel oder Ausführung um.`
    const v = a.includes('=') ? a.slice(a.indexOf('=') + 1) : a
    if (/:\/\/|^git\+|^file:|^github:|^git@|^npm:|^link:|^workspace:/i.test(v)) return 'Ziel im Netz oder außerhalb des Projekts.'
    if (/@[\w.-]*$/.test(v) && INSTALL.has(sub)) return 'Installieren nur ohne Paketnamen.'
    if (v.startsWith('/') || v.startsWith('~') || v.split(/[\\/]/).includes('..')) {
      const p = canonical(v, roots.cwd, roots.home)
      if (!within(p, roots.write.length ? roots.write : [roots.cwd])) return `${v} liegt außerhalb des Projekts.`
    }
    if (isSensitive(v)) return `${v} ist eine geschützte Datei.`
  }
  return ''
}

/** true bei Befehlen, die etwas live schalten (firebase deploy, gcloud … deploy). Sie werden immer einzeln von Thomas freigegeben. */
export function isDeploy(command: string): boolean {
  return /(^|[\s;&|(])(firebase(\.cmd)?\s+(?:\S+\s+)*deploy|gcloud(\.cmd)?\s+(?:\S+\s+)*deploy)\b/i.test(command)
}

/**
 * true, wenn BaxOS einen nachgefragten Befehl im Automatik-Modus selbst freigeben darf: nur exakt die
 * Befehle, die auch „dauerhaft erlaubbar“ sind (Test, Analyse, Installation aus der Projektdatei), und nur,
 * wenn bashVerdict sie nicht sperrt. Alles andere bleibt eine Frage an Thomas.
 */
export function autoApproves(command: string, roots: Roots): boolean {
  return !isDeploy(command) && !persistableReason(command, roots) && bashVerdict(command, roots).verdict === 'ask'
}

/**
 * true, wenn ein nachgefragter Befehl dauerhaft erlaubt ist: exakt gleicher Text in der Liste des
 * Projekts, der Befehl ist weiterhin dauerhaft erlaubbar und bashVerdict sperrt ihn nicht.
 */
export function projectAllows(command: string, allowed: string[] | undefined, roots: Roots): boolean {
  const text = command.trim()
  if (!allowed?.includes(text)) return false
  if (persistableReason(text, roots)) return false
  return bashVerdict(text, roots).verdict === 'ask'
}

// ── Erst Entwurf, dann Code ─────────────────────────────────────────────────

/*
 * Für Aufgaben, die Oberfläche bauen oder sichtbar ändern, gilt: erst ein Entwurf auf dem Canvas,
 * dann die Freigabe durch Thomas, dann Code. Solange kein Entwurf freigegeben ist (und keine Ausnahme
 * „Ohne Entwurf“ gilt), werden Schreibzugriffe auf Oberflächen-Dateien abgewiesen. Diese Prüfung kommt
 * zu den Regeln oben dazu und macht sie nur strenger: sie kann ein „deny“ nie in ein „allow“ wandeln.
 */

/** Dateiarten der Oberfläche. Dart nur unter üblichen Oberflächen-Ordnern. */
export const UI_EXT = /\.(tsx|jsx|vue|svelte|css|scss|sass|less|html?)$/i
export const UI_DART_DIRS = new Set(['ui', 'screens', 'screen', 'widgets', 'widget', 'pages', 'page', 'views', 'view', 'components', 'presentation', 'theme', 'layouts'])

/** true, wenn der Pfad eine Oberflächen-Datei ist. */
export function isUiFile(path: string): boolean {
  const parts = path.split(/[\\/]+/).filter(Boolean)
  const name = parts[parts.length - 1] ?? ''
  if (UI_EXT.test(name)) return true
  if (/\.dart$/i.test(name)) return parts.slice(0, -1).some((p) => UI_DART_DIRS.has(p.toLowerCase())) || /(screen|page|widget|view)\.dart$/i.test(name) || /^design_?tokens\.dart$/i.test(name)
  return false
}

/**
 * Oberflächen-Dateien, die ein Werkzeugaufruf schreiben würde. Edit, Write, MultiEdit: die Zieldatei.
 * Bash: nur Befehle, die nicht ohnehin als rein lesend oder lokal gelten; dann jedes Wort, das wie
 * eine Oberflächen-Datei aussieht (auch Umleitungsziele). Lesen trifft die Sperre nie.
 */
export function uiWriteTargets(tool: string, input: Record<string, unknown>, roots: Roots): string[] {
  if (WRITE_TOOLS.has(tool) || tool === 'NotebookEdit') {
    const f = typeof input.file_path === 'string' ? input.file_path : typeof input.notebook_path === 'string' ? input.notebook_path : ''
    return f && isUiFile(f) ? [f] : []
  }
  if (tool === 'Bash') {
    const command = typeof input.command === 'string' ? input.command : ''
    if (!command.trim() || bashVerdict(command, roots).verdict === 'allow') return []
    const words = command.split(/[\s;|&<>()'"`=]+/).filter(Boolean)
    return [...new Set(words.filter((w) => isUiFile(w)))]
  }
  return []
}

/** Meldung, wenn die Sperre greift. */
export const DRAFT_LOCK_REASON = 'Erst Entwurf, dann Code: Für diese Aufgabe muss zuerst ein Entwurf auf dem Canvas freigegeben sein. Lege ihn mit canvas_add an und frag mit ask_approval (mit den Element-IDs) um Freigabe.'

/**
 * Urteil der Entwurfs-Sperre. locked = für die Aufgabe ist noch kein Entwurf freigegeben und keine
 * Ausnahme gegeben. Ergebnis immer mit dem bisherigen Urteil über strictest verbinden.
 */
export function draftLockVerdict(tool: string, input: Record<string, unknown>, roots: Roots, locked: boolean): Decision {
  if (!locked) return ok()
  const targets = uiWriteTargets(tool, input, roots)
  return targets.length ? deny(`${DRAFT_LOCK_REASON} (${targets.map((t) => basename(t)).join(', ')})`) : ok()
}


/**
 * Reine Lese-Aufrufe eines Connectors (z. B. get_operation, list_projects, show_scene) laufen ohne Freigabe.
 * Alles mit Schreib-, Kosten- oder Sendewirkung (create, generate, delete, send, publish, upload, run …) fragt weiter.
 */
const MCP_READ_WORD = /(^|_)(get|list|search|read|show|describe|find|view|whoami|status|fetch|query|lookup|inspect|preview|download|estimate|check)(_|$)/i
const MCP_WRITE_WORD = /(^|_)(create|generate|delete|remove|update|edit|set|send|publish|post|upload|write|deploy|run|execute|exec|buy|purchase|pay|book|invite|share|move|rename|archive|import|apply|merge|cancel|start|stop|connect|install|rent|submit|schedule|reply|comment|add|save|copy)(_|$)/i
export function mcpReadOnly(tool: string): boolean {
  const name = tool.split('__').pop() ?? tool
  return MCP_READ_WORD.test(name) && !MCP_WRITE_WORD.test(name)
}
