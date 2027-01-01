import { closeSync, existsSync, openSync, readdirSync, readSync, realpathSync, statSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, parse, resolve, sep } from 'node:path'
import { checkImportUrl } from './imports'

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

// PROJEKTWISSEN: Für die Werkzeuge der Agents ist .claude eines Projekts lesbar (CLAUDE.md, rules, skills, agents,
// commands). Gesperrt bleiben ~/.claude (Anmeldung und Sitzungen von Claude Code), .codex, Schlüsselordner und
// Schlüsseldateien. Geschrieben wird unter .claude nur Markdown in den Wissensordnern (siehe configLocked).
// isSensitive selbst bleibt streng: Diff, Push und Anhänge behandeln .claude weiter als geschützt.
const SECRET_DIRS = new Set(['.ssh', '.aws', '.codex', '.gnupg'])
const SECRET_NAME = [...SENSITIVE_NAME, /^\.credentials\.json$/i, /^\.claude\.json$/i]

/** Liegt der Pfad in ~/.claude (auch als „~/.claude“ geschrieben)? Groß/Klein egal. */
function inUserClaude(path: string, home: string): boolean {
  if (/^~[\\/]+\.claude([\\/]|$)/i.test(path)) return true
  if (!isAbsolute(path)) return false
  const low = path.toLowerCase()
  return [home, realRoot(home)].some((h) => {
    const dir = join(h, '.claude').toLowerCase()
    return low === dir || low.startsWith(dir + sep)
  })
}

/** Für Lesen und Schreiben der Agents: wie isSensitive, aber .claude eines Projekts ist kein Geheimnis. */
export function isSecret(path: string, home = homedir()): boolean {
  const parts = path.split(/[\\/]+/).filter(Boolean)
  if (parts.some((p) => SECRET_DIRS.has(p.toLowerCase()))) return true
  const name = parts[parts.length - 1] ?? ''
  // Persönliche Einstellungen des Projekts (oft mit env und Schlüsseln) bleiben gesperrt.
  if (/^settings\.local\.json$/i.test(name) && parts.some((p) => p.toLowerCase() === '.claude')) return true
  return SECRET_NAME.some((re) => re.test(name)) || inUserClaude(path, home)
}

/** Ordner unter .claude, in denen der Agent Markdown schreiben darf (Wissen des Projekts, Gedächtnis seiner Agenten). */
const CLAUDE_WRITABLE = new Set(['rules', 'skills', 'agents', 'commands', 'agent-memory'])

/**
 * Grund, warum der Agent hier nicht schreiben darf, sonst null. Unter .claude sind settings*.json, Hook-Skripte,
 * .claude/agenticos und alles außer Markdown in den Wissensordnern gesperrt: dort stehen Hooks und Erlaubnisse,
 * die Claude Code ohne Rückfrage ausführt.
 */
export function configLocked(path: string): string | null {
  const parts = path.split(/[\\/]+/).filter(Boolean)
  const i = parts.findIndex((x) => x.toLowerCase() === '.claude')
  if (i < 0) return null
  const rest = parts.slice(i + 1)
  if (rest.length === 1 && rest[0].toLowerCase() === 'claude.md') return null
  if (rest.length >= 2 && CLAUDE_WRITABLE.has(rest[0].toLowerCase()) && /\.md$/i.test(rest[rest.length - 1])) return null
  return 'Einstellungen, Hooks und Skripte unter .claude ändert der Agent nicht.'
}

/**
 * Für Diff und Push: wie isSensitive, aber die Wissensdateien eines Projekts unter .claude (Markdown in rules,
 * skills, agents, commands, agent-memory und .claude/CLAUDE.md) gehören zum Code und gehen mit. Was der Agent dort
 * schreiben darf, darf er also auch ausliefern. Einstellungen, Hooks, Skripte und Schlüssel bleiben geschützt.
 */
export function pushGeschuetzt(path: string): boolean {
  if (!isSensitive(path)) return false
  const parts = path.split(/[\\/]+/).filter(Boolean)
  if (!parts.some((p) => p.toLowerCase() === '.claude')) return true
  return isSecret(path) || configLocked(path) !== null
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
  const abs = hasDotDot(raw) && !/^[A-Za-z]:(?![\\/])/.test(raw) ? walkDotDot(isAbsolute(raw) ? raw : `${cwd}${sep}${raw}`) : resolve(cwd, raw)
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

/** Enthält der Pfad ein „..“ als eigenen Teil? */
function hasDotDot(p: string): boolean {
  return p.split(/[\\/]+/).includes('..')
}

/**
 * Löst „..“ wie das Betriebssystem auf: erst die Verknüpfung davor, dann eine Ebene hoch. link/../x führt so aus dem
 * Ziel des Links heraus und nicht zurück in den Ordner des Links (path.resolve rechnet nur mit dem Text).
 */
function walkDotDot(abs: string): string {
  const { root } = parse(abs)
  let cur = root
  for (const part of abs.slice(root.length).split(/[\\/]+/)) {
    if (!part || part === '.') continue
    if (part === '..') {
      try {
        cur = realpathSync.native(cur)
      } catch {
        // Gibt es den Ordner nicht, gibt es auch keine Verknüpfung: mit dem Text weiter.
      }
      cur = dirname(cur)
    } else cur = join(cur, part)
  }
  return cur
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
// PROJEKTWISSEN: 20 000 statt 4000 Einträge, damit Grep über ein ganzes Projekt wie ImmoMVP (rund 10 000) geht.
export function hasSensitiveBelow(dir: string, limit = 20_000, test: (p: string) => boolean = isSensitive): boolean {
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
      if (test(p)) return true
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
      if (isSecret(p, home)) return deny(`${basename(p)} ist eine geschützte Datei.`)
      if (!within(p, roots.read)) return deny(`${p} liegt außerhalb der freigegebenen Ordner.`)
    }
    // Grep liest Inhalte. Liegt im durchsuchten Ordner eine Schlüsseldatei, muss ein Dateimuster
    // sie sicher ausschließen, sonst wird abgelehnt.
    if (tool === 'Grep') {
      const p = canonical(targets[0], roots.cwd, home)
      if (isDir(p) && !safeFilter(str('glob'), str('type')) && hasSensitiveBelow(p, undefined, (x) => isSecret(x, home))) return deny('Im durchsuchten Ordner liegen geschützte Dateien. Durchsuche einen Unterordner oder gib ein Dateimuster wie *.ts an.')
    }
    return ok()
  }
  if (WRITE_TOOLS.has(tool)) {
    const f = str('file_path')
    if (!f) return deny('Kein Pfad angegeben.')
    const p = canonical(f, roots.cwd, home)
    if (isSecret(p, home)) return deny(`${basename(p)} ist eine geschützte Datei.`)
    if (!roots.write.length) return deny('In diesem Lauf darf nichts geschrieben werden.')
    if (!within(p, roots.write)) return deny(`${p} liegt außerhalb des Projektordners.`)
    if (inGitDir(p)) return deny('Im .git-Ordner wird nichts geändert.')
    // PROJEKTWISSEN: Einstellungen, Hooks und Skripte unter .claude nicht schreiben.
    const locked = configLocked(p)
    if (locked) return deny(locked)
    return ok()
  }
  return deny(`${tool} ist in BaxOS nicht freigegeben.`)
}

// ── Shell-Befehle ───────────────────────────────────────────────────────────

interface Redirect {
  /** Teil des Befehls (Index in segments), zu dem die Umleitung gehört. */
  seg: number
  /** > schreibt (auch >>, >|, <>, &>, >&datei), < liest. */
  dir: '>' | '<'
  /** Ziel. Kanäle (2>&1, >&-) stehen als „&1“ bzw. „&-“ da. */
  target: string
}

interface Lexed {
  segments: string[][]
  /** Verknüpfung vor jedem Teil („“ beim ersten, sonst ;, &&, ||, |). Gleich lang wie segments. */
  joins: string[]
  /** Gründe, die sofort eine Nachfrage auslösen (Ersetzung, Hintergrund, Here-Dokument, Klammer-Erweiterung). */
  asks: string[]
  /** Umleitungen je Teil. */
  redirects: Redirect[]
}

/**
 * Zerlegt einen Befehl grob wie eine POSIX-Shell: Anführungszeichen, Escapes, Verknüpfungen, Umleitungen je
 * Teil. Alles, was Code nachlädt, sich nicht sicher auflösen lässt oder die Shell anders sieht als BaxOS
 * (Ersetzung, Klammer-Erweiterung, Here-Dokumente), wird als Grund zur Nachfrage gesammelt.
 */
export function lex(cmd: string): Lexed {
  const segments: string[][] = [[]]
  const joins: string[] = ['']
  const asks: string[] = []
  const raw: Redirect[] = []
  let word = ''
  let hasWord = false
  let quote: '' | "'" | '"' = ''
  let pendingRedirect: '' | '>' | '<' = ''
  let pendingAmp = false
  /** Unzitierte { im aktuellen Wort: kommt danach eine unzitierte }, erweitert bash das Wort womöglich ({a,b}, {'a',b}, {1..3}). */
  let braceOpen = false
  const push = (): void => {
    braceOpen = false
    if (hasWord) {
      if (pendingRedirect) {
        const seg = segments.length - 1
        if (pendingAmp && /^(\d+|-)$/.test(word)) raw.push({ seg, dir: pendingRedirect, target: `&${word}` })
        else if (pendingAmp && pendingRedirect === '<') asks.push('Umleitung <& auf ein Wort.')
        else raw.push({ seg, dir: pendingRedirect, target: word })
        pendingRedirect = ''
        pendingAmp = false
      } else segments[segments.length - 1].push(word)
    }
    word = ''
    hasWord = false
  }
  const cut = (join: string): void => {
    push()
    if (pendingRedirect) {
      asks.push('Umleitung ohne Ziel.')
      pendingRedirect = ''
      pendingAmp = false
    }
    segments.push([])
    joins.push(join)
  }
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i]
    const n = cmd[i + 1]
    if (c === '\n' || c === '\r') {
      asks.push('Der Befehl enthält einen Zeilenumbruch.')
      if (!quote) cut(';')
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
      cut('&&')
      i++
      continue
    }
    if (c === '|' && n === '|') {
      cut('||')
      i++
      continue
    }
    if (c === ';' || c === '|') {
      cut(c)
      if (c === '|' && n === '&') i++
      continue
    }
    // &> und &>> leiten Ausgabe und Fehler zugleich in eine Datei.
    if (c === '&' && n === '>') {
      push()
      i++
      while (cmd[i + 1] === '>' || cmd[i + 1] === '|') i++
      pendingRedirect = '>'
      continue
    }
    if (c === '&') {
      asks.push('Hintergrundprozess mit &.')
      cut(';')
      continue
    }
    if (c === '<' || c === '>') {
      if (n === '(') asks.push('Prozessersetzung.')
      else if (c === '<' && n === '<') asks.push('Here-Dokument.')
      // Ziffer davor (2>) gehört zur Umleitung, nicht zum Wort.
      if (/^\d+$/.test(word) && hasWord) {
        word = ''
        hasWord = false
      }
      push()
      // <> öffnet die Datei auch zum Schreiben (und legt sie an).
      let kind: '>' | '<' = c === '<' && n === '>' ? '>' : c
      let amp = false
      while (cmd[i + 1] === '>' || cmd[i + 1] === '&' || cmd[i + 1] === '|' || (c === '<' && cmd[i + 1] === '<')) {
        if (cmd[i + 1] === '&') amp = true
        if (cmd[i + 1] === '>') kind = '>'
        i++
      }
      pendingRedirect = kind
      pendingAmp = amp
      continue
    }
    if (c === '{') braceOpen = true
    else if (c === '}' && braceOpen) asks.push('Klammer-Erweiterung wie {a,b} wird nachgefragt.')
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
  if (pendingRedirect) asks.push('Umleitung ohne Ziel.')
  // Leere Teile fallen weg; Umleitungen eines leeren Teils (z. B. „> datei“ allein) hängen am vorigen.
  const keep: number[] = []
  const map = new Map<number, number>()
  segments.forEach((x, i) => {
    if (x.length) keep.push(i)
    map.set(i, Math.max(0, keep.length - 1))
  })
  return {
    segments: keep.map((i) => segments[i]),
    joins: keep.map((i, k) => (k === 0 ? '' : joins[i])),
    asks,
    redirects: raw.map((r) => ({ ...r, seg: map.get(r.seg) ?? 0 }))
  }
}

/** Ausgabe-Umleitung ohne Wirkung auf Dateien: /dev/null, ein Kanal (&1, &-), unter Windows NUL. */
export const harmlessRedirect =(t: string): boolean => t === '/dev/null' || /^&(\d+|-)$/.test(t) || (process.platform === 'win32' && /^nul$/i.test(t))

const ASSIGN = /^[A-Za-z_][A-Za-z0-9_]*=/
const GLOB_CHARS = /[*?[\]{}]/
const BRANCH_NAME = /^(?!-)(?!.*\.\.)[A-Za-z0-9._/@^~-]+$/

const READERS = new Set(['cat', 'head', 'tail', 'wc', 'grep', 'egrep', 'fgrep', 'rg', 'sort', 'uniq', 'diff', 'ls', 'find', 'dirname', 'basename', 'pwd', 'echo', 'which', 'mkdir', 'touch', 'tree', 'stat', 'du', 'file', 'realpath', 'readlink', 'cut', 'tr', 'nl', 'tac', 'rev', 'comm', 'cmp', 'md5sum', 'sha1sum', 'sha256sum', 'column', 'printf', 'true', 'false', 'sed'])
const CONTENT_READERS = new Set(['cat', 'head', 'tail', 'wc', 'grep', 'egrep', 'fgrep', 'rg', 'sort', 'uniq', 'diff', 'cut', 'nl', 'tac', 'rev', 'comm', 'cmp', 'md5sum', 'sha1sum', 'sha256sum', 'column', 'file', 'stat', 'du', 'tree', 'sed'])
const NO_PATH_ARGS = new Set(['echo', 'which', 'pwd', 'dirname', 'basename', 'tr', 'printf', 'true', 'false'])
/** Höchstens so viele Treffer prüft BaxOS bei einem Platzhalter wie src/*.ts selbst, mehr wird nachgefragt. */
export const GLOB_MAX = 2000
const WRITERS = new Set(['mkdir', 'touch'])
const NEVER = new Set(['sudo', 'su', 'doas', 'pkexec'])
const RUNS_CODE = new Set(['eval', 'exec', 'source', '.', 'xargs', 'env', 'command', 'builtin', 'nohup', 'time', 'nice', 'timeout', 'watch', 'sh', 'bash', 'zsh', 'fish', 'dash', 'ksh', 'csh', 'pwsh', 'powershell'])
const FIND_BAD = /^-(exec|execdir|delete|ok|okdir|fprint|fprint0|fprintf|fls)$/
const GIT_READ = new Set(['status', 'diff', 'log', 'show', 'rev-parse', 'ls-files', 'blame', 'grep', 'add', 'commit'])

/**
 * Ein Teil eines Platzhalter-Musters als regulärer Ausdruck. Nur *, ? und einfache Klassen wie [abc] oder [a-z];
 * alles andere (POSIX-Klassen, Klammern, **) lehnt checkGlob vorher ab. null = ungültiges Muster.
 */
function globPart(part: string): RegExp | null {
  let re = ''
  for (let i = 0; i < part.length; i++) {
    const c = part[i]
    if (c === '*') re += '[^/\\\\]*'
    else if (c === '?') re += '[^/\\\\]'
    else if (c === '[') {
      const end = part.indexOf(']', i + 2)
      if (end < 0) re += '\\['
      else {
        const inner = part.slice(i + 1, end).replace(/^!/, '^').replace(/\\/g, '\\\\')
        re += `[${inner}]`
        i = end
      }
    } else re += c.replace(/[.+^$()|{}\\]/g, '\\$&')
  }
  try {
    // Windows und macOS unterscheiden Groß/Klein im Dateisystem meist nicht: dort jeden möglichen Treffer prüfen.
    return new RegExp(`^${re}$`, process.platform === 'win32' || process.platform === 'darwin' ? 'i' : '')
  } catch {
    return null
  }
}

/** Netzwerkpfad (\\rechner\freigabe oder //rechner): schon das Prüfen würde eine Verbindung aufbauen. */
const isNetworkPath = (p: string): boolean => /^[\\/]{2}/.test(p) || /^[a-z]+:\/\//i.test(p)

/**
 * Löst ein Platzhalter-Muster (src/*.ts, lib/*\/x.dart) gegen die Platte auf, so wie bash es täte, damit BaxOS
 * jede Datei selbst prüfen kann. null = nicht sicher auflösbar (zu viele Einträge, ungültiges Muster).
 */
export function expandGlob(pattern: string, cwd: string, home = homedir()): string[] | null {
  if (isNetworkPath(pattern)) return null
  let raw = pattern
  if (raw === '~' || raw.startsWith('~/') || raw.startsWith('~\\')) raw = join(home, raw.slice(2))
  const abs = isAbsolute(raw)
  const parts = raw.split(/[\\/]+/).filter((x, i) => x !== '' || i === 0)
  let current = [abs ? (parts[0] === '' ? sep : parts[0] + sep) : cwd]
  const rest = abs ? parts.slice(1) : parts
  let seen = 0
  for (const part of rest) {
    if (part === '' || part === '.') continue
    if (!GLOB_CHARS.test(part)) {
      current = current.map((d) => join(d, part))
      continue
    }
    const re = globPart(part)
    if (!re) return null
    const dots = part.startsWith('.')
    const next: string[] = []
    for (const d of current) {
      let names: string[] = []
      try {
        names = readdirSync(d)
      } catch {
        continue
      }
      for (const name of names) {
        if (++seen > GLOB_MAX) return null
        if (!dots && name.startsWith('.')) continue
        if (re.test(name)) next.push(join(d, name))
      }
    }
    current = next
    if (!current.length) return []
  }
  return current.filter((p) => existsSync(p))
}

/**
 * Pfadargument mit Platzhaltern: jeden Treffer prüfen. Ohne Treffer gibt bash das Muster wörtlich weiter.
 * Nachgefragt wird, was BaxOS nicht genau wie die Shell auflösen kann: POSIX-Klassen ([[:alpha:]]), ** (in zsh
 * rekursiv), Muster mit „..“ und Punkt-Muster wie .? (ältere bash trifft damit auch ..).
 */
function checkGlob(arg: string, roots: Roots, write: boolean): Decision {
  if (!GLOB_CHARS.test(arg)) return checkPath(arg, roots, write)
  if (isNetworkPath(arg)) return deny('Netzwerkpfade sind gesperrt.')
  if (/^~[^/\\]/.test(arg)) return ask(`${arg} verweist auf den Ordner eines Nutzers.`)
  if (/[{}]/.test(arg) || /\[[:=.]/.test(arg) || arg.includes('**')) return ask('Platzhalter, die BaxOS nicht sicher auflösen kann.')
  const parts = arg.split(/[\\/]/)
  if (parts.includes('..')) return ask('Platzhalter mit „..“ werden nachgefragt.')
  if (parts.some((x) => x.startsWith('.') && GLOB_CHARS.test(x))) return ask('Platzhalter für Punktdateien werden nachgefragt.')
  const hits = expandGlob(arg, roots.cwd, roots.home)
  if (hits === null) return ask('Der Platzhalter trifft zu viele Dateien oder ist ungültig.')
  if (!hits.length) return checkPath(globBase(arg), roots, write)
  return strictest(...hits.map((h) => checkPath(h, roots, write)))
}

/** Prüft ein einzelnes Pfadargument. */
function checkPath(arg: string, roots: Roots, write: boolean): Decision {
  const home = roots.home ?? homedir()
  if (isNetworkPath(arg)) return deny('Netzwerkpfade sind gesperrt.')
  // ~name (~root, ~thomas, ~+, ~-) löst die Shell anders auf als BaxOS.
  if (/^~[^/\\]/.test(arg)) return ask(`${arg} verweist auf den Ordner eines Nutzers.`)
  if (/^(\/|~|\$HOME)$/.test(arg) && write) return deny('Ziel ist das Wurzel- oder Heimatverzeichnis.')
  const p = canonical(arg, roots.cwd, home)
  if (isSecret(p, home) || isSecret(arg, home)) return deny(`${basename(p) || arg} ist eine geschützte Datei.`)
  const allowed = write ? roots.write : roots.read
  if (!within(p, allowed)) return deny(`${arg} liegt außerhalb der freigegebenen Ordner.`)
  if (write && inGitDir(p)) return deny('Im .git-Ordner wird nichts geändert.')
  // PROJEKTWISSEN: Einstellungen, Hooks und Skripte unter .claude nicht schreiben.
  const locked = write ? configLocked(p) : null
  if (locked) return deny(locked)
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
    for (const s of starts.length ? starts : ['.']) results.push(checkGlob(s, roots, false))
    for (const a of args) if (isSecret(a, roots.home)) results.push(deny(`${a} ist eine geschützte Datei.`))
    return strictest(...results)
  }
  if (cmd === 'sort' && args.some((a) => /^(-o|--output|--compress-program)/.test(a))) return ask('sort schreibt eine Datei oder startet ein Programm.')
  // Dateilisten aus einer Datei (sort, wc, du): die Namen darin prüft BaxOS nicht.
  if (args.some((a) => /^--files0-from/.test(a))) return ask(`${cmd} liest eine Liste weiterer Dateien.`)
  if (cmd === 'tree' && args.some((a) => /^(--output|--fromfile)/.test(a) || /^-[a-zA-Z]*[oRH]/.test(a))) return ask('tree schreibt Dateien oder liest eine Liste.')
  if (cmd === 'file' && args.some((a) => /^(-C|--compile|-m|--magic-file|-f|--files-from)/.test(a) || /^-[a-zA-Z]*[Cmf]/.test(a))) return ask('file mit -C, -m oder -f schreibt oder liest weitere Dateien.')
  if (cmd === 'diff' && args.some((a) => /^(-[a-zA-Z]*r|--recursive|--from-file|--to-file)/.test(a))) return ask('diff über ganze Ordner wird nachgefragt.')
  if (cmd === 'rg' && args.some((a) => /^--(pre(-glob)?|hostname-bin|hyperlink-format)\b/.test(a))) return ask('rg mit --pre oder --hostname-bin startet ein Programm.')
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
    // -R und rg -L folgen Verknüpfungen, auch solchen nach außen: nachfragen.
    if (args.some((a) => /^(-[a-zA-Z]*R[a-zA-Z]*|--dereference-recursive|--follow)$/.test(a) || (cmd === 'rg' && /^-[a-zA-Z]*L/.test(a)))) return ask(`${cmd} folgt Verknüpfungen, auch nach außerhalb.`)
    const recursive = cmd === 'rg' || args.some((a) => /^(-[a-zA-Z]*[rR][a-zA-Z]*|--recursive|--dereference-recursive)$/.test(a))
    if (recursive) {
      for (const d of paths.length ? paths : ['.']) {
        const p = canonical(d, roots.cwd, roots.home)
        if (isDir(p) && hasSensitiveBelow(p, undefined, (x) => isSecret(x, roots.home))) results.push(deny('Im durchsuchten Ordner liegen geschützte Dateien. Durchsuche einen Unterordner.'))
      }
    }
  }
  if (cmd === 'uniq' && positional.length > 1) return ask('uniq mit zweitem Dateinamen schreibt eine Datei.')
  if (cmd === 'sed') {
    // Nur Lesen: sed -n '10,40p' datei. Alles andere (-i, w, e, s///) wird nachgefragt.
    const opts = args.filter((a) => a.startsWith('-'))
    if (!opts.length || opts.some((o) => !/^(-n|-E|-r|-s|--quiet|--silent|-nE|-En|-nr|-rn)$/.test(o)) || !opts.some((o) => /n|quiet|silent/.test(o))) return ask('sed wird nur mit -n und einem Druckbereich ohne Nachfrage ausgeführt.')
    const [script, ...files] = positional
    if (!script || !/^((\d+|\$)(,(\d+|\$|\+\d+))?p;?)+$/.test(script)) return ask('sed wird nur mit einem Druckbereich wie 10,40p ohne Nachfrage ausgeführt.')
    paths = files
  }
  const write = WRITERS.has(cmd)
  // Jeden Treffer eines Platzhalters und jedes Wort einer Klammer-Erweiterung prüfen, wie die Shell sie auflöst.
  for (const p of paths) results.push(checkGlob(p, roots, write))
  for (const v of values) if (v && (isAbsolute(v) || v.startsWith('~') || v.includes('..') || isSecret(v, roots.home))) results.push(checkPath(v, roots, false))
  return strictest(...results)
}

function gitVerdict(args: string[], roots: Roots): Decision {
  // Globale Optionen vor dem Unterbefehl (-c, -C, --exec-path …) können Programme starten.
  if (!args.length) return ok()
  // git -C ordner …: wie cd. Ohne Nachfrage nur im Projekt selbst (Git schreibt auch bei add, commit, checkout).
  if (args[0] === '-C' && args[1] !== undefined) {
    const dir = checkPath(args[1], roots, true)
    if (dir.verdict === 'deny' && checkPath(args[1], roots, false).verdict === 'allow') return ask('git -C außerhalb des Projektordners.')
    if (dir.verdict !== 'allow') return dir
    return gitVerdict(args.slice(2), { ...roots, cwd: canonical(args[1], roots.cwd, roots.home) })
  }
  // Nach cd in einen nur lesbaren Ordner (Vault): Git dort nur lesend.
  const writable = within(canonical('.', roots.cwd, roots.home), roots.write)
  if (!writable && !['status', 'diff', 'log', 'show', 'rev-parse', 'ls-files', 'blame', 'grep'].includes(args[0])) return ask(`git ${args[0]} außerhalb des Projektordners.`)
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
  // Optionen, die Programme starten, Dateien schreiben oder außerhalb des Repos lesen, auch bei lesenden Unterbefehlen.
  const risky = rest.find((a) => /^(--output|--ext-diff|--textconv|-O|--open-files-in-pager|--exec|--upload-pack|--receive-pack|--template|--no-index)/.test(a))
  if (risky) return ask(`git ${sub} mit ${risky}.`)
  // git add -f nimmt auch ignorierte Dateien auf (etwa .env), ein späterer Push würde sie veröffentlichen.
  if (sub === 'add' && rest.some((a) => a === '-f' || a === '--force' || /^-[a-zA-Z]*f/.test(a))) return ask('git add -f nimmt auch ignorierte Dateien auf.')
  // rev:pfad (HEAD:datei) liest aus der Historie, nur bei show und grep; sonst ist ein Wort mit : ein Pfad.
  const revPath = sub === 'show' || sub === 'grep'
  const files = (words: string[]): Decision => {
    const { positional, values } = pathArgs(words)
    const ds: Decision[] = []
    for (const p of positional) {
      // Revisionsangaben wie HEAD~1 oder main..feature sind keine Pfade.
      if (/^[A-Za-z0-9._/@^~-]*\.\.\.?[A-Za-z0-9._/@^~-]*$/.test(p) && !p.includes('/..') && !p.startsWith('..')) continue
      if (revPath && p.includes(':') && !isAbsolute(p)) {
        const file = p.slice(p.indexOf(':') + 1)
        if (isSensitive(file)) ds.push(deny(`${file} ist eine geschützte Datei.`))
        continue
      }
      ds.push(checkGlob(p, roots, false))
    }
    for (const v of values) if (isAbsolute(v) || v.startsWith('~') || v.includes('..') || isSensitive(v) || GLOB_CHARS.test(v)) ds.push(checkGlob(v, roots, false))
    return strictest(...ds)
  }
  // LIEFERN: Jeder Chat arbeitet auf seinem eigenen Branch, BaxOS liefert ihn aus. Branch wechseln, Commits umschreiben
  // (--amend, rebase, reset --hard) und pushen fragt deshalb nach; git add und git commit bleiben ohne Rückfrage.
  if (sub === 'commit' && rest.some((a) => a === '--amend' || a.startsWith('--amend='))) return ask('git commit --amend schreibt einen schon gemachten Commit um. Nach einem Push passt der Branch dann nicht mehr zu GitHub.')
  if (sub === 'switch' || sub === 'checkout') return ask(`git ${sub} wechselt den Branch oder setzt Dateien zurück. Jeder Chat arbeitet auf seinem eigenen Branch, den BaxOS ausliefert.`)
  // LIEFERN Ende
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
  return ask(`git ${sub} wird nachgefragt.`)
}

function rmVerdict(args: string[], roots: Roots): Decision {
  const { positional } = pathArgs(args)
  for (const t of positional) {
    if (/^(\/|\/\*|~|~\/|~\/\*|\$HOME|\$\{HOME\}|\$HOME\/|\.\.|\*)$/.test(t)) return deny(`rm auf ${t} ist gesperrt.`)
    if (t.startsWith('$')) return deny('rm mit Variablen ist gesperrt.')
    const p = canonical(t, roots.cwd, roots.home)
    if (!roots.write.length || !within(p, roots.write)) return deny(`rm außerhalb des Projekts (${t}) ist gesperrt.`)
    if (isSecret(p, roots.home)) return deny(`${t} ist eine geschützte Datei.`)
    const locked = configLocked(p) // PROJEKTWISSEN
    if (locked) return deny(locked)
  }
  return ask('rm löscht Dateien.')
}

export function segmentVerdict(words: string[], roots: Roots): Decision {
  if (ASSIGN.test(words[0])) {
    // Umgebungsvariablen vor dem Befehl (GIT_SSH_COMMAND=…, LD_PRELOAD=…) können alles umlenken.
    const rest = words.slice(words.findIndex((w) => !ASSIGN.test(w)))
    const inner = rest.length && !ASSIGN.test(rest[0]) ? segmentVerdict(rest, roots) : ok()
    return strictest(inner, ask('Umgebungsvariablen vor dem Befehl.'))
  }
  const [cmd0, ...args] = words
  const cmd = cmd0
  // Sensible Dateien als Argument sind bei jedem Befehl gesperrt.
  const sensitive = args.find((a) => !a.startsWith('-') && isSecret(a.replace(/^[^=]*=/, ''), roots.home))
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
  if (cmd === 'ffprobe') return ffprobeVerdict(args, roots)
  return ask(`${cmd} wird nachgefragt.`)
}

// ── ffprobe: Angaben einer Mediendatei lesen ────────────────────────────────

/*
 * Video-Teams messen mit ffprobe Länge, Größe und Spuren von Musik, Geräuschen und Renderings. Ohne Nachfrage
 * nur in dieser engen Form: genau eine ausgeschriebene Mediendatei in einem Ordner, den das Team lesen darf, und
 * nur Optionen, die Angaben ausgeben. Alles, was ffprobe ins Netz, an andere Dateien oder an Rohdaten bringt
 * (URLs und Protokolle, -f, -o, -report, -show_data, -show_packets, -show_frames, Bildfolgen mit %), bleibt eine
 * Nachfrage. ffmpeg erkennt das Format am Inhalt, nicht an der Endung: Eine Datei, die wie eine Wiedergabeliste
 * auf andere Dateien zeigt (ffconcat, HLS, DASH, SDP, IMF), wird deshalb am Inhalt erkannt und nachgefragt.
 */
const FFPROBE_FLAGS = new Set(['-hide_banner', '-show_format', '-show_streams', '-count_packets', '-pretty', '-sexagesimal', '-unit', '-prefix', '-byte_binary_prefix'])
const FFPROBE_VALUES: Record<string, RegExp> = {
  '-v': /^(quiet|panic|fatal|error|warning|info|verbose|-8|0|8|16|24|32|40)$/,
  '-loglevel': /^(quiet|panic|fatal|error|warning|info|verbose|-8|0|8|16|24|32|40)$/,
  '-of': /^(default|csv|flat|ini|json|xml|compact)(=[A-Za-z0-9_=:]*)?$/,
  '-print_format': /^(default|csv|flat|ini|json|xml|compact)(=[A-Za-z0-9_=:]*)?$/,
  '-output_format': /^(default|csv|flat|ini|json|xml|compact)(=[A-Za-z0-9_=:]*)?$/,
  // Nur Abschnitte zu Datei und Spuren, etwa format=duration oder stream=width,height:format=duration.
  '-show_entries': /^(format|format_tags|stream|streams|stream_tags|stream_disposition)(=[A-Za-z0-9_,]*)?(:(format|format_tags|stream|streams|stream_tags|stream_disposition)(=[A-Za-z0-9_,]*)?)*$/,
  '-select_streams': /^([avstdV](:\d{1,3})?|\d{1,3})$/
}
/** Endungen echter Mediendateien. */
const FFPROBE_MEDIA = /\.(mp3|wav|ogg|oga|opus|flac|aac|m4a|mp4|m4v|mov|webm|mkv|avi|gif|png|jpe?g|webp)$/i
/** Kennzeichen von Formaten, die auf weitere Dateien verweisen (ffconcat, HLS, DASH, SDP, IMF). */
const FFPROBE_VERWEIS = /ffconcat version|#EXTM3U|<MPD|c=IN IP|<CompositionPlaylist/i
/** So viel liest ffmpeg höchstens, um das Format zu erkennen (PROBE_BUF_MAX, ohne -formatprobesize). */
const FFPROBE_PROBE = 1 << 20

/** true, wenn die Datei fehlt, keine normale Datei ist oder in ihrem Anfang auf andere Dateien verweist. */
function verweistWeiter(p: string): boolean {
  let fd: number | undefined
  try {
    if (!statSync(p).isFile()) return true
    fd = openSync(p, 'r')
    const buf = Buffer.alloc(FFPROBE_PROBE)
    const n = readSync(fd, buf, 0, buf.length, 0)
    return FFPROBE_VERWEIS.test(buf.toString('latin1', 0, n))
  } catch {
    return true
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
}

function ffprobeVerdict(args: string[], roots: Roots): Decision {
  const inputs: string[] = []
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (FFPROBE_FLAGS.has(a)) continue
    if (Object.hasOwn(FFPROBE_VALUES, a)) {
      const v = args[i + 1]
      if (v === undefined || !FFPROBE_VALUES[a].test(v)) return ask(`ffprobe ${a} ${v ?? ''} wird nachgefragt.`.replace(/ +wird/, ' wird'))
      i++
      continue
    }
    if (a === '-i') {
      if (args[i + 1] === undefined) return ask('ffprobe -i ohne Datei.')
      inputs.push(args[++i])
      continue
    }
    if (a.startsWith('-')) return ask(`ffprobe mit ${a} wird nachgefragt.`)
    inputs.push(a)
  }
  if (inputs.length !== 1) return ask('ffprobe ohne genau eine Datei wird nachgefragt.')
  const input = inputs[0]
  // Ein Doppelpunkt heißt bei ffmpeg Protokoll (http:, file:, concat:, pipe:). Erlaubt ist nur ein Laufwerk unter Windows.
  const ohneLaufwerk = process.platform === 'win32' ? input.replace(/^[A-Za-z]:[\\/]/, '') : input
  if (ohneLaufwerk.includes(':') || input.includes('|')) return ask('ffprobe mit Adresse oder Protokoll wird nachgefragt.')
  if (!FFPROBE_MEDIA.test(input)) return ask('ffprobe liest ohne Nachfrage nur Audio-, Video- und Bilddateien.')
  // Ein Platzhalter könnte einen Dateinamen treffen, den ffmpeg als Protokoll liest: nur ausgeschriebene Dateien.
  if (GLOB_CHARS.test(input)) return ask('ffprobe mit Platzhalter wird nachgefragt.')
  // %d, %03d …: ffmpeg liest dann eine ganze Bildfolge statt einer Datei.
  if (input.includes('%')) return ask('ffprobe mit %-Muster (Bildfolge) wird nachgefragt.')
  const d = checkPath(input, roots, false)
  if (d.verdict !== 'allow') return d
  return verweistWeiter(canonical(input, roots.cwd, roots.home)) ? ask('ffprobe: Die Datei fehlt oder verweist auf andere Dateien.') : d
}

interface Analysis {
  decision: Decision
  /** Regeln, die die Nachfragen aufheben würden („npx vitest run“). Leer, wenn ruleReason gesetzt ist. */
  rules: string[]
  /** Warum es für diesen Befehl kein „Immer erlauben“ gibt (Zerlegung, cd, Umleitung, Werkzeug ohne Regel). */
  ruleReason: string
}

/**
 * Ein Durchlauf für Urteil und Regeln: Nachfragen aus Zerlegung, cd und Umleitungen kann keine Regel aufheben,
 * nur Nachfragen eines Werkzeugs (segmentVerdict) mit passender Regel (segmentRule).
 */
function analyze(command: string, roots: Roots): Analysis {
  const text = command.trim()
  if (!text) return { decision: deny('Leerer Befehl.'), rules: [], ruleReason: 'Leerer Befehl.' }
  if (text.length > 4000) return { decision: ask('Der Befehl ist sehr lang.'), rules: [], ruleReason: 'Der Befehl ist sehr lang.' }
  const results: Decision[] = []
  const rules: string[] = []
  let ruleReason = ''
  /** Urteil, das keine Regel aufheben kann. */
  const fixed = (d: Decision): void => {
    results.push(d)
    if (d.verdict !== 'allow' && !ruleReason) ruleReason = d.reason
  }
  // Muster, die unabhängig von der Zerlegung gesperrt sind.
  if (/:\s*\(\s*\)\s*\{/.test(text)) fixed(deny('Forkbombe.'))
  if (/\b(curl|wget)\b[^|]*\|\s*(sudo\s+)?(ba|z|da|k)?sh\b/.test(text) || /\b(curl|wget)\b[^|]*\|\s*(python3?|node|perl|ruby)\b/.test(text)) fixed(deny('Ein heruntergeladenes Skript direkt auszuführen ist gesperrt.'))
  const lexed = lex(text)
  for (const r of new Set(lexed.asks)) fixed(ask(r))
  if (!lexed.segments.length) fixed(ask('Der Befehl ließ sich nicht zerlegen.'))
  // cd wechselt den Ordner für die folgenden Teile. Sicher gilt der neue Ordner nur in einer reinen &&-Kette
  // (scheitert cd, läuft dann nichts mehr). Sonst wird alles Folgende gegen jeden möglichen Ordner geprüft.
  const allAnd = lexed.joins.every((j) => j === '' || j === '&&')
  let cwds = [roots.cwd]
  lexed.segments.forEach((seg, i) => {
    const here = cwds
    if (seg[0] === 'cd') {
      const target = seg[1]
      if (seg.length !== 2 || !target || target.startsWith('-') || GLOB_CHARS.test(target) || /^~[^/\\]/.test(target)) fixed(ask('cd ohne klares Ziel.'))
      else {
        const next: string[] = []
        for (const cwd of cwds) {
          fixed(checkPath(target, { ...roots, cwd }, false))
          next.push(canonical(target, cwd, roots.home))
        }
        cwds = allAnd ? [...new Set(next)] : [...new Set([...cwds, ...next])]
      }
    } else {
      for (const cwd of cwds) {
        const r = { ...roots, cwd }
        const d = segmentVerdict(seg, r)
        results.push(d)
        if (d.verdict === 'deny') {
          if (!ruleReason) ruleReason = d.reason
        } else if (d.verdict === 'ask') {
          const x = segmentRule(seg, r)
          if (x.rule) {
            if (!rules.includes(x.rule)) rules.push(x.rule)
          } else if (!ruleReason) ruleReason = x.reason ?? 'Für diesen Befehl gibt es kein „Immer erlauben“.'
        }
      }
    }
    // Umleitungen dieses Teils gelten in dem Ordner, in dem der Teil läuft.
    for (const rd of lexed.redirects) {
      if (rd.seg !== i) continue
      for (const cwd of here) {
        const r = { ...roots, cwd }
        if (rd.dir === '<') fixed(checkGlob(rd.target, r, false))
        else if (!harmlessRedirect(rd.target)) fixed(strictest(checkGlob(rd.target, r, true), ask('Ausgabe wird in eine Datei umgeleitet.')))
      }
    }
  })
  const d = strictest(...results)
  return { decision: d.verdict === 'allow' ? ok('Lesender oder lokaler Befehl.') : d, rules: ruleReason ? [] : rules, ruleReason }
}

/**
 * Urteil für einen Shell-Befehl des Agenten. Nur eine enge Liste lesender oder lokaler Befehle
 * läuft ohne Rückfrage. Alles, was Projektcode ausführt, ins Netz geht oder sich nicht sicher
 * zerlegen lässt, wird nachgefragt. Zerstörerisches und sensible Dateien sind gesperrt.
 */
export function bashVerdict(command: string, roots: Roots): Decision {
  return analyze(command, roots).decision
}

// ── Umgebung der Agent-Prozesse ─────────────────────────────────────────────

/** Diese Namen verlassen den Main-Prozess nie. */
export const SECRET_ENV = ['FIGMA_TOKEN', 'BLENDKIT_API_KEY', 'GITHUB_TOKEN', 'GH_TOKEN', 'OPENAI_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'META_ADS_TOKEN', 'LEXWARE_API_TOKEN', 'MOTION_MCP_TOKEN', 'MOTION_MCP_URL', 'GCAL_ICS_URL', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_REFRESH_TOKEN', /* REMOTE */ 'REMOTE_CLAUDE_TOKEN', 'REMOTE_SSH_TARGET', 'REMOTE_GITHUB_TOKEN']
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
  // Jeder Shell-Aufruf beginnt wieder im Arbeitsordner: ein cd aus einem früheren Aufruf gilt nicht weiter,
  // denn policy.ts prüft jeden Befehl gegen den Arbeitsordner der Aufgabe.
  out.CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR = '1'
  // CDPATH ließe „cd src“ in einen ganz anderen Ordner führen, als BaxOS prüft.
  delete out.CDPATH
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

/** WEB: Werkzeuge zum Suchen und Lesen im Internet, für alle Teams. */
export const WEB_TOOLS = ['WebSearch', 'WebFetch']
/** Längere Suchen und Adressen könnten Inhalte aus Dateien nach außen tragen. */
const WEB_QUERY_MAX = 300
const WEB_URL_MAX = 500
/** Schlüssel bekannter Dienste oder lange Zufallsfolgen: gehören nie in eine Suche oder Adresse. */
const GEHEIM = /\b(sk-[\w-]{16,}|gh[pousr]_\w{20,}|github_pat_\w{20,}|AIza[\w-]{30,}|xox[abprs]-[\w-]{10,}|eyJ[\w-]{20,}\.[\w-]{10,})/

/**
 * WEB: Suchen und Lesen läuft ohne Rückfrage, damit die Teams recherchieren können. Gesperrt ist, was Daten nach außen
 * tragen oder ins eigene Netz zeigen könnte: Schlüssel, sehr lange Texte, Adressen ohne https, mit Zugangsdaten oder im Heimnetz.
 */
export function webVerdict(tool: string, input: Record<string, unknown>): Decision {
  const text = typeof input[tool === 'WebSearch' ? 'query' : 'url'] === 'string' ? (input[tool === 'WebSearch' ? 'query' : 'url'] as string).trim() : ''
  if (!text) return deny(tool === 'WebSearch' ? 'Kein Suchbegriff angegeben.' : 'Keine Adresse angegeben.')
  if (GEHEIM.test(text)) return deny('Darin steht etwas, das wie ein Schlüssel aussieht. Schlüssel gehen nie ins Internet.')
  if (tool === 'WebSearch') return text.length > WEB_QUERY_MAX ? deny(`Der Suchbegriff ist zu lang (höchstens ${WEB_QUERY_MAX} Zeichen). Such nach dem Thema, nicht mit ganzen Texten.`) : ok()
  if (text.length > WEB_URL_MAX) return deny(`Die Adresse ist zu lang (höchstens ${WEB_URL_MAX} Zeichen).`)
  // WebFetch hebt http selbst auf https an.
  const c = checkImportUrl(text.replace(/^http:/i, 'https:'))
  return 'error' in c ? deny(c.error) : ok()
}

/** Urteil für jedes eingebaute Werkzeug eines Agent-Laufs. */
export function toolVerdict(tool: string, input: Record<string, unknown>, roots: Roots): Decision {
  if (tool === 'Bash') {
    const command = typeof input.command === 'string' ? input.command : ''
    const d = bashVerdict(command, roots)
    return input.run_in_background === true ? strictest(d, ask('Der Befehl soll im Hintergrund laufen.')) : d
  }
  if (WEB_TOOLS.includes(tool)) return webVerdict(tool, input)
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
const BAD_OPTION = /^--?(registry|prefix|global|g|userconfig|globalconfig|script-shell|node-options|cache|workspace-root|location|config|dir|cwd|C|exec|call|c|upgrade|unsafe-perm|foreground-scripts|ignore-scripts=false|package|p)(=|$)/i

/**
 * Darf dieser Befehl im Master „Für dieses Projekt immer erlauben“ anbieten? Leerer Grund = ja.
 * Prüft nur die Form des Befehls. Ob er heute nachgefragt wird, entscheidet bashVerdict.
 */
export function persistableReason(command: string, roots: Roots): string {
  const text = command.trim()
  if (!text || text.length > 300) return 'Der Befehl ist leer oder zu lang.'
  const lexed = lex(text)
  if (lexed.asks.length || lexed.redirects.some((r) => r.dir === '<' || !harmlessRedirect(r.target))) return 'Umleitung, Ersetzung, Variablen oder Hintergrund.'
  if (lexed.segments.length !== 1) return 'Mehrere Befehle sind verkettet.'
  const words = lexed.segments[0]
  if (ASSIGN.test(words[0])) return 'Umgebungsvariablen vor dem Befehl.'
  const [cmd, ...args] = words
  const subs = PERSISTABLE[cmd]
  if (!subs) return `${cmd} ist kein Test-, Analyse- oder Installationsbefehl.`
  const positional = args.filter((a) => !a.startsWith('-'))
  const sub = positional[0] ?? ''
  if (!subs.has('*') && !subs.has(sub)) return `${cmd} ${sub} ist kein Test-, Analyse- oder Installationsbefehl.`
  if (isDeploy(text) || args.some((a) => DANGER_WORD.test(a) || DANGER_OPTION.test(a))) return 'Deploys, Veröffentlichen und erzwungene Änderungen bleiben Einzelfragen.'
  if ((sub === 'run' || sub === 'run-script') && (!positional[1] || DANGER_SCRIPT.test(positional[1]))) return 'Dieses Skript bleibt eine Einzelfrage.'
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
  return (
    /(^|[\s;&|(])(firebase(\.cmd)?\s+(?:\S+\s+)*deploy|gcloud(\.cmd)?\s+(?:\S+\s+)*deploy)\b/i.test(command) ||
    // Auch über npx und andere Anbieter (firebase-tools, vercel, netlify, wrangler, fly, heroku, railway, surge).
    /(^|[\s;&|(/])(firebase-tools|vercel|netlify|netlify-cli|wrangler|flyctl|fly|heroku|railway|surge)(\.cmd)?\b[^;&|]*\b(deploy|publish|--prod|up)\b/i.test(command) ||
    /(^|[\s;&|(])(vercel|surge)(\.cmd)?(\s|$)/i.test(command)
  )
}

// ── „Immer erlauben“: Regeln aus Programm und Unterbefehl ───────────────────

/*
 * Thomas gibt einen nachgefragten Befehl einmal frei, danach laufen gleichartige Befehle im Projekt ohne
 * Rückfrage. Gespeichert wird eine Regel aus Programm und Unterbefehl („npx vitest …“, „npm run build …“,
 * „node scripts/x.mjs …“), nicht der ganze Text, sonst fragt jede andere Testdatei erneut.
 *
 * Regeln gibt es nur für Entwickler-Werkzeuge, die im Projekt arbeiten (RULE_TOOLS). Nie für Löschen, Git,
 * Netz, Shells, Deploy oder Veröffentlichen: die bleiben Einzelfragen. Jeder andere Teil des Befehls muss
 * für sich ohnehin erlaubt sein (Lesen im Projekt), Gesperrtes bleibt gesperrt.
 */

/**
 * Programme, für die es Regeln gibt. Wert: wie viele Befehlswörter nach dem Programm zur Regel gehören
 * („npx vitest run“ = 2). Interpreter (INTERPRETERS) nehmen stattdessen das Skript in die Regel.
 */
const RULE_TOOLS: Record<string, number> = {
  npm: 1, pnpm: 1, yarn: 1, bun: 1, npx: 2, pnpx: 2,
  node: 1, deno: 1, tsx: 1, 'ts-node': 1, python: 1, python3: 1, py: 1, pytest: 0,
  tsc: 0, vitest: 1, jest: 0, eslint: 0, prettier: 0, vite: 1, 'electron-vite': 1, 'vue-tsc': 0, playwright: 1,
  flutter: 1, dart: 1, cargo: 1, go: 1, make: 1, gradle: 1, './gradlew': 1, mvn: 1, dotnet: 1
}
const INTERPRETERS = new Set(['node', 'deno', 'tsx', 'ts-node', 'python', 'python3', 'py'])
/** Unterbefehle, die nie eine Regel bekommen (Veröffentlichen, Anmelden, Code aus dem Netz, globale Änderungen). */
const RULE_NEVER_SUB = /^(publish|unpublish|deprecate|login|logout|adduser|owner|token|access|team|dist-tag|link|unlink|set|config|exec|x|dlx|create|init|upgrade|self-update|deploy|push|release|upload|add|remove|uninstall|update|get|install-test)$/i
/** Wörter, bei denen ein Befehl nie dauerhaft erlaubt wird, egal an welcher Stelle. */
const DANGER_WORD = /^(deploy|undeploy|publish|unpublish|release|migrate|reset|rollback|destroy|drop|delete|remove|rm|purge|wipe|prune|push|upload|apply|eject|uninstall|seed|nuke)$/i
const DANGER_OPTION = /^--(prod|production|force|force-[\w-]+|yes|no-verify|delete|purge|allow-root|unsafe[\w-]*)(=|$)/i
/** Skriptnamen bei „npm run X“, die nie eine Regel bekommen. */
const DANGER_SCRIPT = /deploy|publish|release|upload|push|migrat|reset|prod|seed|drop|destroy|purge/i
/** Optionen, mit denen ein Interpreter Code aus dem Befehl selbst ausführt (nur vor dem Skript). */
const INLINE_CODE: Record<string, RegExp> = {
  node: /^(-e|-p|--eval|--print|-r|--require|--import|--loader|--experimental-loader|-i|--interactive)(=|$)/,
  deno: /^(-e|--eval)(=|$)/,
  tsx: /^(-e|-p|--eval|--print|-r|--require|--import|-i)(=|$)/,
  'ts-node': /^(-e|-p|--eval|--print|-r|--require|-i|--interactive)(=|$)/,
  python: /^-[a-zA-Z]*c$/,
  python3: /^-[a-zA-Z]*c$/,
  py: /^-[a-zA-Z]*c$/
}
const PACKAGE_MANAGERS = new Set(['npm', 'pnpm', 'yarn', 'bun', 'npx', 'pnpx'])
/** Ein Wort, das wie ein Unterbefehl aussieht (kein Pfad, keine Datei). */
const COMMAND_WORD = /^[a-z][a-z0-9:_-]*$/i

/** Regel für einen einzelnen nachgefragten Teil oder Grund, warum es keine gibt. */
function segmentRule(words: string[], roots: Roots): { rule?: string; reason?: string } {
  if (ASSIGN.test(words[0])) return { reason: 'Umgebungsvariablen vor dem Befehl.' }
  const [cmd, ...args] = words
  const n = RULE_TOOLS[cmd]
  if (n === undefined) return { reason: `Für ${cmd} gibt es kein „Immer erlauben“, das bleibt eine Einzelfrage.` }
  // Optionen des Programms selbst stehen vor dem ersten Positionsargument (Skript, Werkzeug, Unterbefehl).
  const firstPos = args.findIndex((a) => !a.startsWith('-'))
  const own = firstPos < 0 ? args : args.slice(0, firstPos)
  const inline = INLINE_CODE[cmd]
  for (const a of own) if (inline?.test(a)) return { reason: `${cmd} ${a} führt Code direkt aus dem Befehl aus.` }
  if (PACKAGE_MANAGERS.has(cmd)) {
    const end = cmd === 'npx' || cmd === 'pnpx' ? (firstPos < 0 ? args.length : firstPos) : args.includes('--') ? args.indexOf('--') : args.length
    for (const a of args.slice(0, end)) if (BAD_OPTION.test(a)) return { reason: `Die Option ${a} lenkt Ziel oder Ausführung um.` }
  }
  if (cmd === 'make' && own.some((a) => !/^(-j\d*|-s|-k|-n|-B|--silent|--keep-going)$/.test(a))) return { reason: 'make mit dieser Option bleibt eine Einzelfrage.' }
  for (const a of args) {
    if (DANGER_WORD.test(a) || DANGER_OPTION.test(a)) return { reason: `„${a}“ bleibt eine Einzelfrage.` }
    if (cmd === 'make' && a.includes('=')) return { reason: 'make mit Variablen bleibt eine Einzelfrage.' }
    const v = a.includes('=') ? a.slice(a.indexOf('=') + 1) : a
    if (isNetworkPath(v) || /:\/\/|^git\+|^file:|^github:|^git@|^npm:|^link:|^workspace:/i.test(v)) return { reason: 'Ziel im Netz oder außerhalb des Projekts.' }
    if (/^~[^/\\]/.test(v)) return { reason: `${v} verweist auf den Ordner eines Nutzers.` }
    if (isSensitive(v)) return { reason: `${v} ist eine geschützte Datei.` }
    if (v.startsWith('/') || v.startsWith('~') || /^[a-z]:[\\/]/i.test(v) || v.split(/[\\/]/).includes('..')) {
      const p = canonical(v, roots.cwd, roots.home)
      if (!within(p, roots.write.length ? roots.write : [roots.cwd])) return { reason: `${v} liegt außerhalb des Projekts.` }
    }
  }
  const positional = args.filter((a) => !a.startsWith('-'))
  // python -m modul: -m steht vor dem ersten Positionsargument (dem Modul).
  const mi = cmd.startsWith('py') && cmd !== 'pytest' ? args.indexOf('-m') : -1
  const pyModule = mi >= 0 && (firstPos < 0 || mi < firstPos) && args[mi + 1] ? args[mi + 1] : ''
  let subs: string[]
  if (pyModule) subs = ['-m', pyModule]
  else if (INTERPRETERS.has(cmd)) subs = positional.slice(0, 1)
  else {
    // Bei npx zählt das Werkzeug mit: „npx vitest run“, aber „npx eslint“ (src danach ist ein Ordner).
    const limit = (cmd === 'npx' || cmd === 'pnpx') && positional[0] ? 1 + (RULE_TOOLS[positional[0]] ?? 1) : n
    subs = []
    for (const w of positional) {
      if (subs.length >= limit || !COMMAND_WORD.test(w)) break
      subs.push(w)
    }
  }
  // Ohne Unterbefehl (npx @paket, node --version) gäbe die Regel „npx …“ bzw. „node …“ alles frei.
  if (n > 0 && !subs.length) return { reason: `${cmd} ohne klaren Unterbefehl bleibt eine Einzelfrage.` }
  if ((cmd === 'npx' || cmd === 'pnpx') && !COMMAND_WORD.test(positional[0] ?? '')) return { reason: `${cmd} mit diesem Paket bleibt eine Einzelfrage.` }
  for (const w of subs) if (RULE_NEVER_SUB.test(w)) return { reason: `${cmd} ${w} bleibt eine Einzelfrage.` }
  const sub = subs[0] ?? ''
  if (cmd === 'go' && /^(run|install|generate|mod|work|env|tool)$/.test(sub)) return { reason: `go ${sub} bleibt eine Einzelfrage.` }
  if (cmd === 'cargo' && /^(install|run|login|owner|yank)$/.test(sub)) return { reason: `cargo ${sub} bleibt eine Einzelfrage.` }
  const pm = cmd === 'npm' || cmd === 'pnpm' || cmd === 'yarn' || cmd === 'bun'
  if (pm && INSTALL.has(sub) && positional.length > 1) return { reason: 'Installieren nur ohne Paketnamen, also aus der Projektdatei.' }
  if ((cmd === 'flutter' || cmd === 'dart') && sub === 'pub' && positional[1] !== 'get') return { reason: 'Bei pub nur „pub get“.' }
  // npm run build: das Skript gehört zur Regel, sonst hieße „npm run“ jedes Skript.
  const script = pm && (sub === 'run' || sub === 'run-script') ? positional[1] : undefined
  if (pm && (sub === 'run' || sub === 'run-script') && !script) return { reason: 'npm run ohne Skriptnamen.' }
  if (script && DANGER_SCRIPT.test(script)) return { reason: `Das Skript „${script}“ bleibt eine Einzelfrage.` }
  return { rule: [cmd, ...subs, ...(script && !subs.includes(script) ? [script] : [])].join(' ') }
}

/**
 * Regeln, die einen Befehl erlauben würden: eine je Teil, den bashVerdict nachfragt. reason gesetzt = für
 * diesen Befehl gibt es kein „Immer erlauben“ (dann bleibt es bei „Einmal“ oder „Für diese Aufgabe“).
 */
export function commandRules(command: string, roots: Roots): { rules: string[]; reason: string } {
  const text = command.trim()
  if (!text || text.length > 2000) return { rules: [], reason: 'Der Befehl ist leer oder zu lang.' }
  if (isDeploy(text)) return { rules: [], reason: 'Deploys gibst du immer einzeln frei.' }
  const a = analyze(text, roots)
  if (a.decision.verdict === 'deny') return { rules: [], reason: a.decision.reason }
  if (a.ruleReason) return { rules: [], reason: a.ruleReason }
  return a.rules.length ? { rules: a.rules, reason: '' } : { rules: [], reason: 'Der Befehl wird gar nicht nachgefragt.' }
}

/** So steht eine Regel in der Liste des Projekts (mit „…“, damit sichtbar ist: gilt für alle Varianten). */
export const ruleEntry = (rule: string): string => `${rule} …`

/** Regeln, die BaxOS im Automatik-Modus selbst freigibt: Test, Prüfung, Analyse, Bauen, Installieren aus der Projektdatei. */
const LIGHT_RULE = /^((npm|pnpm|yarn|bun) (test|t|ci|install|i|audit|outdated|ls|lint|typecheck|run (test|test:[\w:-]+|build|build:[\w:-]+|lint|lint:[\w:-]+|typecheck|check|format:check|vendor:[\w:-]+))|(npx|pnpx) (vitest|jest|tsc|eslint|prettier|vue-tsc|electron-vite|vite|playwright)( (run|build|test|check|preview))?|tsc|vitest( run)?|jest|eslint|vue-tsc|flutter (test|analyze|pub)|dart (test|analyze|format|pub)|cargo (test|check|clippy|build|fmt)|go (test|vet|build)|pytest|(python|python3|py) -m pytest|mvn (test|verify)|gradle (test|check|build)|\.\/gradlew (test|check|build))$/

/** true = eine Regel für leichte Werkzeuge (Test, Typprüfung, Analyse, Bauen). Nur dann ist „Immer erlauben“ der Hauptknopf. */
export const isLightRule = (rule: string): boolean => LIGHT_RULE.test(rule)

/**
 * true, wenn BaxOS einen nachgefragten Befehl im Automatik-Modus selbst freigeben darf: jeder nachgefragte
 * Teil ist ein leichtes Werkzeug (Test, Typprüfung, Analyse, Bauen, Installieren aus der Projektdatei), auch
 * verkettet mit Lesebefehlen oder cd. Skripte nur mit bekannten Namen (npm run build, nicht npm run deploy).
 * Alles andere bleibt eine Frage an Thomas.
 */
export function autoApproves(command: string, roots: Roots): boolean {
  if (isDeploy(command) || bashVerdict(command, roots).verdict !== 'ask') return false
  const r = commandRules(command, roots)
  return !r.reason && r.rules.every((x) => LIGHT_RULE.test(x))
}

/**
 * true, wenn ein nachgefragter Befehl dauerhaft erlaubt ist: exakt gleicher Text in der Liste des Projekts
 * (ältere Einträge) oder jede nötige Regel steht dort („npx vitest …“). bashVerdict darf ihn nicht sperren.
 */
export function projectAllows(command: string, allowed: string[] | undefined, roots: Roots): boolean {
  const text = command.trim()
  if (!allowed?.length) return false
  if (bashVerdict(text, roots).verdict !== 'ask') return false
  if (allowed.includes(text) && !persistableReason(text, roots)) return true
  const r = commandRules(text, roots)
  return !r.reason && r.rules.every((x) => allowed.includes(ruleEntry(x)))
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
