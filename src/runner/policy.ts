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
    if (p.cmd === 'git') {
      const sub = subcommand(p.args, new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace']))
      if (sub === 'push') return 'git push ist auf dem Server gesperrt. Pushen löst Thomas auf seinem PC aus.'
      const why = gitHistoryBlock(sub, p.args)
      if (why) return why
    }
    if (PUBLISHERS.has(p.cmd) && ['publish', 'unpublish', 'deprecate', 'dist-tag', 'owner', 'login', 'adduser'].includes(subcommand(p.args, new Set(['--prefix', '-C', '--cwd', '--dir'])))) return `${p.cmd} ${subcommand(p.args, new Set())} ist auf dem Server gesperrt.`
  }
  return ''
}

/**
 * Git-Befehle, die den Arbeits-Branch wechseln oder seine Geschichte umschreiben. Der Runner holt am Ende genau
 * refs/heads/<branch> ab und prüft, dass der Ausgangsstand darin liegt; diese Befehle würden das unterlaufen.
 */
function gitHistoryBlock(sub: string, args: string[]): string {
  const rest = args.slice(args.findIndex((a) => a.toLowerCase() === sub) + 1)
  const msg = (what: string): string => `git ${what} ist auf dem Server gesperrt: der Agent bleibt auf dem Arbeits-Branch und schreibt keine Geschichte um.`
  if (['checkout', 'switch', 'rebase', 'filter-branch', 'filter-repo', 'update-ref', 'symbolic-ref', 'worktree', 'replace'].includes(sub)) return msg(sub)
  if (sub === 'reset' && rest.some((a) => a === '--hard' || a === '--keep' || a === '--merge')) return msg('reset --hard')
  if (sub === 'commit' && rest.some((a) => a === '--amend' || a.startsWith('--fixup') || a.startsWith('--squash'))) return msg('commit --amend')
  if (sub === 'branch' && rest.some((a) => /^-[a-zA-Z]*[fDdMmCc]/.test(a) || ['--force', '--delete', '--move', '--copy', '--set-upstream-to', '--unset-upstream'].includes(a))) return msg('branch mit Ändern, Löschen oder Umbenennen')
  if (sub === 'config' && !rest.some((a) => ['--get', '--get-all', '--list', '-l', '--get-regexp'].includes(a))) return msg('config')
  return ''
}

export interface RemoteRights {
  /** Exakte Befehlstexte „Für dieses Projekt immer erlauben“. Gilt nur mit Sandbox. */
  allowedCommands: string[]
  /** Automatik-Modus von Thomas: Test-, Analyse- und Installationsbefehle ohne Nachfrage. Gilt nur mit Sandbox. */
  autoApprove: boolean
  /**
   * bubblewrap-Sandbox für jeden erlaubten Bash-Befehl. Ohne Sandbox (bwrap fehlt oder geht nicht) laufen nur
   * die ohnehin erlaubten Lese- und git-Befehle; „immer erlauben“ und Automatik-Modus gelten dann nicht.
   */
  sandbox?: Sandbox | null
}

export interface RemoteDecision {
  allow: boolean
  reason: string
  /** Bei erlaubten Bash-Befehlen: Eingabe mit Sandbox (oder ohne Sandbox mit Vorsatz, der Zugangsdaten entfernt). */
  input?: Record<string, unknown>
}

/** Hinweis an den Agenten, wenn ein Befehl nur mit Sandbox ginge. */
export const NO_SANDBOX = 'Auf diesem Server gibt es keine Sandbox (bubblewrap fehlt). Ohne sie laufen nur lesende und git-Befehle.'

/**
 * Urteil für jeden Werkzeugaufruf des Agenten auf dem Server. Kein „ask“: was lokal eine Frage wäre, wird mit
 * Hinweis abgelehnt. Erlaubte Bash-Befehle laufen in der Sandbox (oder ohne sie mit Vorsatz SCRUB_PREFIX).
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
  const sb = rights.sandbox ?? null
  const allowBash = (): RemoteDecision => ({ allow: true, reason: '', input: { ...input, command: sb ? sandboxed(command, sb) : scrubbed(command) } })
  if (d.verdict === 'allow') return tool === 'Bash' ? allowBash() : { allow: true, reason: '' }
  // Lokal käme jetzt die Frage. Dauerhaft Erlaubtes und der Automatik-Modus gelten wie lokal, nur für Bash und nur in der Sandbox.
  if (tool === 'Bash' && input.run_in_background !== true && bashVerdict(command, roots).verdict === 'ask') {
    const wanted = projectAllows(command, rights.allowedCommands, roots) || (rights.autoApprove && autoApproves(command, roots))
    if (wanted && sb) return allowBash()
    if (wanted) return { allow: false, reason: `${NO_SANDBOX} ${NO_ASK}` }
  }
  return { allow: false, reason: `${d.reason} ${NO_ASK}`.trim() }
}

// ── Sandbox (bubblewrap) für Bash-Befehle des Agenten ───────────────────────

export interface Sandbox {
  /** Pfad zu bwrap. */
  bwrap: string
  /** Heimatordner von baxos. */
  home: string
  /** ~/baxos: Runner, secret.env, Jobs, andere Aufgaben. In der Sandbox leer. */
  base: string
  /** Aufgabenordner (Arbeitskopie), der einzige beschreibbare Ort außer /tmp. */
  repo: string
  /** Weitere Ordner, die in der Sandbox leer erscheinen (~/.claude, ~/.ssh …), nur vorhandene. */
  hideDirs: string[]
  /** Dateien, die in der Sandbox leer erscheinen (~/.claude.json …), nur vorhandene. */
  hideFiles: string[]
  /** Umgebung in der Sandbox, ohne Zugangsdaten (sandboxEnv). */
  env: Record<string, string>
}

/** Ein Wort für die Shell, in einfachen Anführungszeichen. Nichts darin wird von außen ausgewertet. */
export const shq = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`

/** Variablen, die aus der Umgebung des Runners in die Sandbox dürfen (keine Zugangsdaten). */
const PASS_ENV = ['LANG', 'LC_ALL', 'LC_CTYPE', 'TZ', 'TERM', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'SSL_CERT_DIR', 'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'no_proxy']

/**
 * Umgebung der Sandbox: PATH, HOME (beschreibbar in /tmp), LANG, CI und Git-Hooks aus. Proxy-Adressen mit
 * Zugangsdaten (user:pass@) bleiben draußen, Tokens kommen nie hinein.
 */
export function sandboxEnv(env: NodeJS.ProcessEnv, nodeDir: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const k of PASS_ENV) {
    const v = env[k]
    if (v && !v.includes('@')) out[k] = v
  }
  out.PATH = [...new Set([nodeDir, '/usr/local/sbin', '/usr/local/bin', '/usr/sbin', '/usr/bin', '/sbin', '/bin'])].join(':')
  out.HOME = '/tmp/home'
  out.LANG = out.LANG ?? 'C.UTF-8'
  out.CI = '1'
  out.npm_config_cache = '/tmp/home/.npm'
  out.GIT_CONFIG_COUNT = '3'
  out.GIT_CONFIG_KEY_0 = 'core.hooksPath'
  out.GIT_CONFIG_VALUE_0 = '/dev/null'
  out.GIT_CONFIG_KEY_1 = 'core.fsmonitor'
  out.GIT_CONFIG_VALUE_1 = 'false'
  out.GIT_CONFIG_KEY_2 = 'credential.helper'
  out.GIT_CONFIG_VALUE_2 = ''
  out.GIT_TERMINAL_PROMPT = '0'
  return out
}

/**
 * Argumente für bwrap: alles nur lesbar, ~/baxos leer, eigener PID-Namensraum (keine fremden /proc/<pid>/environ),
 * leere Umgebung plus sandboxEnv. Beschreibbar sind nur der Aufgabenordner und ein leeres /tmp. In .git darf
 * der Agent committen, aber .git selbst, .git/config und .git/hooks sind fest (kein Umbenennen, keine Hooks,
 * keine Proxy- oder insteadOf-Einträge). Netz bleibt (npm install).
 */
export function sandboxArgs(sb: Sandbox): string[] {
  const git = `${sb.repo}/.git`
  const a = ['--die-with-parent', '--unshare-pid', '--unshare-ipc', '--new-session', '--ro-bind', '/', '/', '--proc', '/proc', '--dev', '/dev', '--tmpfs', '/tmp', '--dir', '/tmp/home', '--tmpfs', sb.base]
  for (const d of sb.hideDirs) a.push('--tmpfs', d)
  for (const f of sb.hideFiles) a.push('--ro-bind', '/dev/null', f)
  a.push('--bind', sb.repo, sb.repo, '--bind', git, git, '--ro-bind', `${git}/config`, `${git}/config`, '--ro-bind', `${git}/hooks`, `${git}/hooks`, '--chdir', sb.repo, '--clearenv')
  for (const [k, v] of Object.entries(sb.env)) a.push('--setenv', k, v)
  return a
}

/**
 * Befehl des Agenten in der Sandbox: der ganze Text als ein einziges Argument an bash -c. bwrap selbst startet
 * mit leerer Umgebung (env -i): sein Init-Prozess im PID-Namensraum behält sonst die Umgebung der Claude-CLI,
 * und /proc/1/environ zeigte das Token.
 */
export function sandboxed(command: string, sb: Sandbox): string {
  return ['/usr/bin/env', '-i', sb.bwrap, ...sandboxArgs(sb), '--', '/bin/bash', '-c', command].map(shq).join(' ')
}

// ── Push des Arbeits-Branches durch den Runner (optional, mit GitHub-Token) ───

/** Ziel eines Pushs: GitHub über https oder (nur im Testmodus des Runners) ein absoluter Pfad. Nie Zugangsdaten in der Adresse. */
export const PUSH_URL = /^(https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?(\.git)?|\/[A-Za-z0-9_./-]+)$/
const GITHUB_URL = /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?(\.git)?$/

/** Gültiges Push-Ziel. Absolute Pfade nur im Testmodus (Attrappe). */
export const validPushUrl = (url: string | undefined, testMode: boolean): boolean => !!url && !url.includes('..') && (GITHUB_URL.test(url) || (testMode && PUSH_URL.test(url)))

/**
 * Dateien, die CI auslösen oder steuern (GitHub Actions und andere). Ein Push mit Änderungen daran würde
 * ungeprüften Code mit den Rechten der CI laufen lassen.
 */
export function isCiFile(path: string): boolean {
  const p = path.replace(/^\.\//, '')
  return /^\.github\//.test(p) || /^\.circleci\//.test(p) || /^\.gitlab-ci\.ya?ml$/.test(p) || /^\.gitlab\//.test(p) || /(^|\/)cloudbuild\.ya?ml$/.test(p) || /^azure-pipelines\.ya?ml$/.test(p) || /(^|\/)Jenkinsfile$/.test(p) || /^bitbucket-pipelines\.ya?ml$/.test(p)
}

/**
 * Grund, warum der Runner nicht pushen darf, sonst ''. Nur baxos/…-Branches, nie der Zielbranch, keine
 * Schlüsseldateien und keine CI-Dateien in den Commits, keine neuen Commits = nichts zu tun.
 */
export function pushBlock(branch: string, url: string | undefined, changed: string[], commits: number, testMode = false): string {
  if (!/^baxos\/[A-Za-z0-9._-]{1,64}$/.test(branch)) return 'Gepusht wird nur ein Arbeits-Branch von BaxOS (baxos/…).'
  if (!validPushUrl(url, testMode)) return 'Kein gültiges Ziel für den Push.'
  if (!commits) return 'Keine neuen Commits.'
  const bad = changed.filter((f) => f && isSensitive(f))
  if (bad.length) return `Die Commits enthalten geschützte Dateien (${bad.slice(0, 3).join(', ')}). Der Server pusht sie nicht.`
  const ci = changed.filter((f) => f && isCiFile(f))
  if (ci.length) return `Die Commits ändern CI-Dateien (${ci.slice(0, 3).join(', ')}). Der Server pusht sie nicht vor der Prüfung; das geht nach der Freigabe von deinem PC.`
  return ''
}

/**
 * Umgebung für genau einen git-push-Aufruf: Token nur als Kopfzeile über GIT_CONFIG_* (nie in argv, URL oder
 * .git/config), angehängt an die Einträge aus agentEnv (Hooks aus, kein Credential-Helper). Globale und
 * System-Konfiguration aus, Proxy leer, TLS-Prüfung an.
 */
export function pushEnv(base: Record<string, string>, token: string): Record<string, string> {
  const env = { ...base }
  let n = Number(env.GIT_CONFIG_COUNT ?? '0') || 0
  const set = (k: string, v: string): void => {
    env[`GIT_CONFIG_KEY_${n}`] = k
    env[`GIT_CONFIG_VALUE_${n}`] = v
    n++
  }
  set('http.proxy', '')
  set('http.sslVerify', 'true')
  set('core.askPass', '')
  set('http.https://github.com/.extraheader', authHeader(token))
  env.GIT_CONFIG_COUNT = String(n)
  env.GIT_CONFIG_GLOBAL = '/dev/null'
  env.GIT_CONFIG_NOSYSTEM = '1'
  env.GIT_TERMINAL_PROMPT = '0'
  for (const k of ['HTTP_PROXY', 'HTTPS_PROXY', 'http_proxy', 'https_proxy', 'ALL_PROXY', 'all_proxy', 'GIT_SSL_NO_VERIFY', 'GIT_PROXY_COMMAND']) delete env[k]
  return env
}

/** Refspec ohne „+“: kein Force, Ziel ist derselbe baxos/…-Branch. */
export const pushRefspec = (branch: string): string => `refs/heads/${branch}:refs/heads/${branch}`
