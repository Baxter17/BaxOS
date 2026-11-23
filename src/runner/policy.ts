import { autoApproves, bashVerdict, isSensitive, projectAllows, toolVerdict, type Roots } from '../main/policy'
import { authHeader } from '../main/projects'

/*
 * Rechte des Agenten auf dem Server. Dieselbe Kette wie lokal (toolVerdict → bashVerdict →
 * projectAllows → autoApproves), aber ohne Rückfrage: Was BaxOS lokal bei Thomas nachfragen würde, wird hier
 * sofort abgelehnt. Dazu eine eigene, breite Sperrliste für alles, was nach außen wirkt (Deploy, Push,
 * Veröffentlichen, Verbindungen zu anderen Rechnern). Diese Datei läuft im Runner und in den Tests.
 */

/** Werkzeuge des Agenten auf dem Server, nur im Aufgabenordner. */
export const REMOTE_TOOLS = ['Read', 'Glob', 'Grep', 'Edit', 'Write', 'Bash'] as const

/** Hinweis an den Agenten bei jeder Ablehnung, die lokal eine Frage gewesen wäre. */
export const NO_ASK = 'Auf dem Server gibt es keine Rückfrage. Lass den Schritt weg und nenne ihn am Ende unter „Offen“ mit dem genauen Befehl.'

/** Zugangsdaten für Claude selbst. Der SDK-Prozess braucht sie, Bash-Befehle des Agenten nie. */
export const SCRUB_VARS = ['CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'GITHUB_TOKEN', 'GH_TOKEN'] as const
/**
 * Vorsatz vor jedem erlaubten Bash-Befehl. Die Bash-Werkzeuge von Claude Code erben die Umgebung des
 * Claude-Prozesses; ohne diesen Vorsatz könnte ein Befehl (oder ein Testskript des Projekts) das Token lesen.
 * „unset“ läuft in derselben Shell wie der Befehl, ein „cd“ des Agenten wirkt also wie gewohnt weiter.
 */
export const SCRUB_PREFIX = `unset ${SCRUB_VARS.join(' ')}; `

/** Befehl mit Vorsatz, genau einmal. */
export const scrubbed = (command: string): string => (command.startsWith(SCRUB_PREFIX) ? command : SCRUB_PREFIX + command)

/** Programme, die auf dem Server nie laufen: Deploy, GitHub, andere Rechner. */
const BLOCKED = new Map<string, string>([
  ['firebase', 'Deploy'],
  ['gcloud', 'Deploy'],
  ['vercel', 'Deploy'],
  ['netlify', 'Deploy'],
  ['wrangler', 'Deploy'],
  ['fly', 'Deploy'],
  ['flyctl', 'Deploy'],
  ['gh', 'GitHub'],
  ['hub', 'GitHub'],
  ['ssh', 'Verbindung zu anderen Rechnern'],
  ['scp', 'Verbindung zu anderen Rechnern'],
  ['sftp', 'Verbindung zu anderen Rechnern'],
  ['rsync', 'Verbindung zu anderen Rechnern']
])
/** Vorsätze, hinter denen das eigentliche Programm steht. */
const WRAPPERS = new Set(['sudo', 'doas', 'env', 'nohup', 'time', 'nice', 'command', 'exec', 'builtin', 'xargs', 'timeout', 'npx', 'bunx', 'pnpx'])
/** Zwei Wörter als Vorsatz (npm exec vercel, pnpm dlx wrangler …). */
const WRAPPER_PAIRS = new Set(['npm exec', 'npm x', 'pnpm exec', 'pnpm dlx', 'yarn exec', 'yarn dlx', 'bun x'])
const PUBLISHERS = new Set(['npm', 'pnpm', 'yarn', 'bun'])

const ASSIGN = /^[A-Za-z_][A-Za-z0-9_]*=/

/** Grobe Zerlegung: Einzelbefehle an Verknüpfungen, Ersetzungen und Klammern, Wörter ohne Anführungszeichen. */
function segments(command: string): string[][] {
  return command
    .split(/\|\||&&|[;|&\n\r()`]|\$\(/)
    .map((seg) =>
      seg
        .trim()
        .split(/\s+/)
        .map((w) => w.replace(/^['"]+|['"]+$/g, ''))
        .filter(Boolean)
    )
    .filter((w) => w.length > 0)
}

/** Das eigentliche Programm eines Einzelbefehls und seine Argumente, ohne Variablen und Vorsätze davor. */
function program(words: string[]): { cmd: string; args: string[] } | null {
  let i = 0
  for (;;) {
    while (i < words.length && ASSIGN.test(words[i])) i++
    if (i >= words.length) return null
    const w = words[i].split('/').pop()!.toLowerCase()
    if (WRAPPER_PAIRS.has(`${w} ${(words[i + 1] ?? '').toLowerCase()}`)) {
      i += 2
    } else if (WRAPPERS.has(w)) {
      i++
      // Optionen des Vorsatzes überspringen (env -i, timeout 10, nice -n 5, npx --yes).
      while (i < words.length && (words[i].startsWith('-') || /^\d+[smhd]?$/.test(words[i]))) i++
    } else return { cmd: w.replace(/\.(cmd|exe)$/, ''), args: words.slice(i + 1) }
  }
}

/** Unterbefehl nach globalen Optionen (git -C x push, npm --prefix y publish). */
function subcommand(args: string[], withValue: Set<string>): string {
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (a.startsWith('-')) {
      if (withValue.has(a)) i++
      continue
    }
    return a.toLowerCase()
  }
  return ''
}

/**
 * Grund, warum ein Befehl auf dem Server gesperrt ist, sonst ''. Gilt zusätzlich zu bashVerdict und kann nur
 * strenger machen. Deploy-Werkzeuge, GitHub-CLI, git push, Veröffentlichen von Paketen, ssh und Verwandte,
 * heruntergeladene Skripte direkt ausführen.
 */
export function serverBlock(command: string): string {
  const text = command.trim()
  if (/\b(curl|wget)\b[^|]*\|\s*(sudo\s+)?(ba|z|da|k)?sh\b/i.test(text) || /\b(curl|wget)\b[^|]*\|\s*(python3?|node|perl|ruby)\b/i.test(text)) return 'Heruntergeladene Skripte direkt auszuführen ist auf dem Server gesperrt.'
  for (const seg of segments(text)) {
    const p = program(seg)
    if (!p) continue
    const why = BLOCKED.get(p.cmd)
    if (why) return `${p.cmd} ist auf dem Server gesperrt (${why}).`
    if (p.cmd === 'git' && subcommand(p.args, new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace'])) === 'push') return 'git push ist auf dem Server gesperrt. Pushen löst Thomas auf seinem PC aus.'
    if (PUBLISHERS.has(p.cmd) && ['publish', 'unpublish', 'deprecate', 'dist-tag', 'owner', 'login', 'adduser'].includes(subcommand(p.args, new Set(['--prefix', '-C', '--cwd', '--dir'])))) return `${p.cmd} ${subcommand(p.args, new Set())} ist auf dem Server gesperrt.`
  }
  return ''
}

export interface RemoteRights {
  /** Exakte Befehlstexte „Für dieses Projekt immer erlauben“. */
  allowedCommands: string[]
  /** Automatik-Modus von Thomas: Test-, Analyse- und Installationsbefehle ohne Nachfrage. */
  autoApprove: boolean
}

export interface RemoteDecision {
  allow: boolean
  reason: string
  /** Bei erlaubten Bash-Befehlen: Eingabe mit Vorsatz, der die Zugangsdaten aus der Umgebung nimmt. */
  input?: Record<string, unknown>
}

/**
 * Urteil für jeden Werkzeugaufruf des Agenten auf dem Server. Kein „ask“: was lokal eine Frage wäre, wird mit
 * Hinweis abgelehnt. Erlaubte Bash-Befehle bekommen den Vorsatz SCRUB_PREFIX.
 */
export function remoteVerdict(tool: string, input: Record<string, unknown>, roots: Roots, rights: RemoteRights): RemoteDecision {
  if (!(REMOTE_TOOLS as readonly string[]).includes(tool)) return { allow: false, reason: `${tool} gibt es auf dem Server nicht.` }
  const command = tool === 'Bash' && typeof input.command === 'string' ? input.command : ''
  if (tool === 'Bash') {
    const blocked = serverBlock(command)
    if (blocked) return { allow: false, reason: `${blocked} ${NO_ASK}` }
  }
  const d = toolVerdict(tool, input, roots)
  if (d.verdict === 'deny') return { allow: false, reason: d.reason }
  const allowBash = (): RemoteDecision => ({ allow: true, reason: '', input: { ...input, command: scrubbed(command) } })
  if (d.verdict === 'allow') return tool === 'Bash' ? allowBash() : { allow: true, reason: '' }
  // Lokal käme jetzt die Frage. Dauerhaft Erlaubtes und der Automatik-Modus gelten wie lokal, nur für Bash.
  if (tool === 'Bash' && input.run_in_background !== true && bashVerdict(command, roots).verdict === 'ask') {
    if (projectAllows(command, rights.allowedCommands, roots)) return allowBash()
    if (rights.autoApprove && autoApproves(command, roots)) return allowBash()
  }
  return { allow: false, reason: `${d.reason} ${NO_ASK}`.trim() }
}

// ── Push des Arbeits-Branches durch den Runner (optional, mit GitHub-Token) ───

/** Ziel eines Pushs: GitHub über https oder (nur für Tests) ein absoluter Pfad. Nie Zugangsdaten in der Adresse. */
export const PUSH_URL = /^(https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?(\.git)?|\/[A-Za-z0-9_./-]+)$/

/**
 * Grund, warum der Runner nicht pushen darf, sonst ''. Nur baxos/…-Branches, nie der Zielbranch, keine
 * Schlüsseldateien in den Commits, keine neuen Commits = nichts zu tun.
 */
export function pushBlock(branch: string, url: string | undefined, changed: string[], commits: number): string {
  if (!/^baxos\/[A-Za-z0-9._-]{1,64}$/.test(branch)) return 'Gepusht wird nur ein Arbeits-Branch von BaxOS (baxos/…).'
  if (!url || !PUSH_URL.test(url) || url.includes('..')) return 'Kein gültiges Ziel für den Push.'
  if (!commits) return 'Keine neuen Commits.'
  const bad = changed.filter((f) => f && isSensitive(f))
  if (bad.length) return `Die Commits enthalten geschützte Dateien (${bad.slice(0, 3).join(', ')}). Der Server pusht sie nicht.`
  return ''
}

/**
 * Umgebung für genau einen git-push-Aufruf: Token nur als Kopfzeile über GIT_CONFIG_* (nie in argv, URL oder
 * .git/config), angehängt an die Einträge aus agentEnv (Hooks aus, kein Credential-Helper).
 */
export function pushEnv(base: Record<string, string>, token: string): Record<string, string> {
  const env = { ...base }
  const n = Number(env.GIT_CONFIG_COUNT ?? '0') || 0
  env[`GIT_CONFIG_KEY_${n}`] = 'http.https://github.com/.extraheader'
  env[`GIT_CONFIG_VALUE_${n}`] = authHeader(token)
  env.GIT_CONFIG_COUNT = String(n + 1)
  env.GIT_TERMINAL_PROMPT = '0'
  return env
}

/** Refspec ohne „+“: kein Force, Ziel ist derselbe baxos/…-Branch. */
export const pushRefspec = (branch: string): string => `refs/heads/${branch}:refs/heads/${branch}`
