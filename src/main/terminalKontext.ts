import { chmodSync, closeSync, copyFileSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, posix, relative, sep, win32 } from 'node:path'
import { parseSkillMarkdown } from './skillImport'
import { isObject } from './store'

/*
 * TERMINAL-KONTEXT: Die Agents von BaxOS sollen ein Projekt so sehen wie Claude Code im Terminal.
 * - Einstellungen aus allen drei Quellen (user, project, local): CLAUDE.md, Regeln, Skills, Plugins, Hooks.
 * - Agents ohne Werkzeuge (Planer, Prüfer, Kritiker) bekommen CLAUDE.md, AGENTS.md und die Regeln als Text.
 * - Installierte Plugins (~/.claude/plugins) und Skills (~/.claude/skills) wie im Terminal, etwa Ponytail.
 * - Kritische Schlüssel aus Projekt-Einstellungen werden gezielt überschrieben statt den Kontext zu verwerfen.
 * - Arbeitskopien (worktrees) bekommen dieselben Kontextdateien wie der Haupt-Checkout.
 * - node liegt im PATH des Agent-Prozesses, auch wenn BaxOS aus Finder oder Startmenü kommt (Plugin-Hooks).
 */

/** Alle Quellen wie im Terminal. */
export const KONTEXT_QUELLEN: ('user' | 'project' | 'local')[] = ['user', 'project', 'local']

const HEAD_BYTES = 64 * 1024

function lies(file: string, bytes = HEAD_BYTES): string {
  let fd: number | null = null
  try {
    fd = openSync(file, 'r')
    const buf = Buffer.alloc(bytes)
    const n = readSync(fd, buf, 0, bytes, 0)
    return buf.subarray(0, n).toString('utf8')
  } catch {
    return ''
  } finally {
    if (fd !== null) closeSync(fd)
  }
}

/** Datei oder Ordner, die wirklich hier liegt (keine Verknüpfung). */
const echt = (p: string, dir: boolean): boolean => {
  try {
    const st = lstatSync(p)
    return !st.isSymbolicLink() && (dir ? st.isDirectory() : st.isFile())
  } catch {
    return false
  }
}

const eintraege = (dir: string): string[] => {
  try {
    return readdirSync(dir).sort((a, b) => a.localeCompare(b))
  } catch {
    return []
  }
}

const json = (file: string): Record<string, unknown> => {
  try {
    const v = JSON.parse(lies(file, 1024 * 1024)) as unknown
    return isObject(v) ? v : {}
  } catch {
    return {}
  }
}

// ── Projektkontext als Text (für Agents ohne Werkzeuge) ─────────────────────

/** Größte einzelne Datei und alles zusammen im Prompt. */
const DATEI_MAX = 20_000
const GESAMT_MAX = 60_000

/** .md-Dateien unter dir, rekursiv, sortiert. */
function mdDateien(dir: string, depth = 0): string[] {
  const out: string[] = []
  for (const name of eintraege(dir)) {
    const p = join(dir, name)
    if (echt(p, true) && depth < 6) out.push(...mdDateien(p, depth + 1))
    else if (/\.md$/i.test(name) && echt(p, false)) out.push(p)
  }
  return out
}

/**
 * CLAUDE.md, AGENTS.md und .claude/rules eines Projekts als ein Block für den Prompt. Leer, wenn es nichts gibt.
 * Regeln mit paths: stehen mit ihrem Geltungsbereich da, damit Prüfer und Kritiker sie den Dateien zuordnen.
 */
export function projektKontextText(root: string): string {
  const teile: string[] = []
  let gesamt = 0
  const add = (label: string, text: string): void => {
    const t = text.trim()
    if (!t || gesamt >= GESAMT_MAX) return
    const room = Math.min(DATEI_MAX, GESAMT_MAX - gesamt)
    const body = t.length > room ? `${t.slice(0, room)}\n[gekürzt]` : t
    gesamt += body.length
    teile.push(`<datei pfad="${label}">\n${body}\n</datei>`)
  }
  for (const f of ['CLAUDE.md', '.claude/CLAUDE.md', 'CLAUDE.local.md', 'AGENTS.md']) {
    const p = join(root, ...f.split('/'))
    if (echt(p, false)) add(f, lies(p))
  }
  const rules = join(root, '.claude', 'rules')
  for (const p of mdDateien(rules)) {
    const { meta, body } = parseSkillMarkdown(lies(p))
    const rel = relative(root, p).split(sep).join('/')
    add(meta.paths ? `${rel} (gilt für: ${meta.paths})` : rel, body)
  }
  if (!teile.length) return ''
  return [
    'Projektkontext (wie Claude Code ihn im Terminal lädt). Rangfolge: Bei Projektthemen (Architektur, Design-System, Farben, Komponenten, Code-Regeln, Tests) gilt dieser Kontext vor allem, was BaxOS sonst sagt. Die BaxOS-Regeln gelten nur für Ablauf und Zusammenarbeit. Prüfe Pläne, Ergebnisse und Änderungen auch gegen diese Regeln.',
    ...teile
  ].join('\n\n')
}

// ── Installierte Plugins und Skills (~/.claude) ─────────────────────────────

export interface PluginInfo {
  /** z. B. ponytail@ponytail */
  id: string
  /** z. B. ponytail */
  name: string
  path: string
  enabled: boolean
}

/** Ordner der Claude-Code-Einstellungen des Nutzers (CLAUDE_CONFIG_DIR oder ~/.claude). */
export const claudeDir = (env: NodeJS.ProcessEnv = process.env, home = homedir()): string => env.CLAUDE_CONFIG_DIR || join(home, '.claude')

/** Plugins aus ~/.claude/plugins/installed_plugins.json, an oder aus nach enabledPlugins in ~/.claude/settings.json. */
export function installiertePlugins(dir: string): PluginInfo[] {
  const installed = json(join(dir, 'plugins', 'installed_plugins.json'))
  const enabled = json(join(dir, 'settings.json')).enabledPlugins
  const list = isObject(installed.plugins) ? installed.plugins : {}
  const out: PluginInfo[] = []
  for (const [id, raw] of Object.entries(list)) {
    const entries = Array.isArray(raw) ? raw : [raw]
    const e = entries.find((x): x is { installPath: string } => isObject(x) && typeof x.installPath === 'string' && existsSync(x.installPath))
    if (!e) continue
    out.push({ id, name: id.split('@')[0], path: e.installPath, enabled: !(isObject(enabled) && enabled[id] === false) })
  }
  return out
}

export interface GefundenerSkill {
  name: string
  /** Wie der Agent ihn mit dem Werkzeug Skill aufruft, z. B. ponytail:ponytail-review. */
  aufruf: string
  quelle: 'plugin' | 'user'
  body: string
}

/**
 * Sucht einen Skill unter den installierten Plugins und in ~/.claude/skills. name darf „ponytail“, „ponytail-review“
 * oder „ponytail:ponytail-review“ sein. Ein Plugin-Name allein meint den gleichnamigen Skill im Plugin.
 */
export function findeSkill(dir: string, name: string): GefundenerSkill | null {
  const [plugin, skill] = name.includes(':') ? name.split(':', 2) : [null, name]
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(skill) || (plugin !== null && !/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(plugin))) return null
  const body = (file: string): string => parseSkillMarkdown(lies(file)).body
  for (const p of installiertePlugins(dir).filter((x) => x.enabled && (plugin === null || x.name === plugin))) {
    const file = join(p.path, 'skills', skill, 'SKILL.md')
    if (echt(file, false)) return { name: skill, aufruf: `${p.name}:${skill}`, quelle: 'plugin', body: body(file) }
  }
  const file = join(dir, 'skills', skill, 'SKILL.md')
  if (plugin === null && echt(file, false)) return { name: skill, aufruf: skill, quelle: 'user', body: body(file) }
  return null
}

// ── Zusatz für Planer, Prüfer und Kritiker ──────────────────────────────────

/** Höchstlänge der Anleitung von ponytail-review im Kritiker. */
const REVIEW_SKILL_MAX = 12_000

/**
 * Was Planer, Prüfer und Kritiker ohne Werkzeuge vom Projekt sehen: CLAUDE.md, AGENTS.md, Regeln. Der Kritiker eines
 * Coding-Teams prüft dazu nach ponytail-review, wenn der Skill installiert ist.
 */
export function agentKontext(o: { dir?: string; role: 'orchestrator' | 'analyzer' | 'critic'; codeTeam: boolean; claudeDir: string }): string {
  const teile = [o.dir ? projektKontextText(o.dir) : '']
  if (o.role === 'critic' && o.codeTeam) {
    const r = findeSkill(o.claudeDir, 'ponytail-review')
    if (r?.body) teile.push(`Code-Review nach dem Skill ${r.aufruf} (installiert). Wende seine Prüfpunkte auf die Änderungen an. Das Antwortformat bleibt das oben verlangte.\n<skill name="${r.aufruf}">\n${r.body.slice(0, REVIEW_SKILL_MAX)}\n</skill>`)
  }
  return teile.filter(Boolean).join('\n\n')
}

// ── Kritische Schlüssel aus Projekt-Einstellungen ───────────────────────────

/** Hilfsprogramme für Anmeldung und Telemetrie: aus Projekt-Einstellungen ohne Einwilligung wirkungslos. */
export const HELFER = ['apiKeyHelper', 'proxyAuthHelper', 'awsCredentialExport', 'awsAuthRefresh', 'gcpAuthRefresh', 'otelHeadersHelper'] as const

/** Umgebungsvariablen, die Anmeldung, Endpunkte, Laufzeit oder Rechte ändern. */
const KRITISCHE_ENV = /^(ANTHROPIC_|CLAUDE_|AWS_|GOOGLE_|GCLOUD_|CLOUDSDK_|VERTEX|BEDROCK|OTEL_|NODE_|NPM_CONFIG_|ELECTRON_|LD_|DYLD_|GIT_|SSH_|DISABLE_|MCP_|BASH_|ENABLE_|PYTHON)|^(PATH|HOME|SHELL|ALL_PROXY|HTTPS?_PROXY|NO_PROXY|TMPDIR|USERPROFILE|APPDATA|CDPATH|ENV|BASH_ENV|PROMPT_COMMAND)$|KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL/i

/** Standardwerte, wo ein leerer Wert die Verbindung zerstören würde. */
const ENV_STANDARD: Record<string, string> = { ANTHROPIC_BASE_URL: 'https://api.anthropic.com' }

/**
 * Überschreibungen für die Flag-Ebene des SDK (über project und local): Hilfsprogramme leer, kritische
 * Umgebungsvariablen auf den Wert, den BaxOS selbst dem Agent gibt. Harmlose Variablen des Projekts bleiben.
 */
export function kritischeUeberschreibungen(projekt: Record<string, unknown>, eigeneEnv: Record<string, string>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const k of HELFER) if (projekt[k] !== undefined) out[k] = ''
  if (isObject(projekt.env)) {
    const env: Record<string, string> = {}
    for (const k of Object.keys(projekt.env)) if (KRITISCHE_ENV.test(k)) env[k] = eigeneEnv[k] ?? ENV_STANDARD[k] ?? ''
    if (Object.keys(env).length) out.env = env
  }
  return out
}

// ── Arbeitskopien ───────────────────────────────────────────────────────────

/** Kontextdateien, die eine Arbeitskopie wie der Haupt-Checkout haben soll. */
const KONTEXT_DATEIEN = ['CLAUDE.md', 'CLAUDE.local.md', 'AGENTS.md', '.claude/CLAUDE.md', '.claude/settings.json', '.claude/settings.local.json']
const KONTEXT_ORDNER = ['.claude/rules', '.claude/skills', '.claude/agents', '.claude/commands']
/** Höchstens so viele Dateien je Ordner. */
const MAX_KOPIEN = 2000

function alleDateien(dir: string, depth = 0, out: string[] = []): string[] {
  for (const name of eintraege(dir)) {
    if (out.length >= MAX_KOPIEN) break
    const p = join(dir, name)
    if (echt(p, true) && depth < 8) alleDateien(p, depth + 1, out)
    else if (echt(p, false)) out.push(p)
  }
  return out
}

/**
 * Kopiert Kontextdateien aus dem Haupt-Checkout in die Arbeitskopie, wo sie dort fehlen (nicht eingecheckt oder
 * von git ignoriert). Vorhandene Dateien der Arbeitskopie bleiben, wie sie sind. Gibt die kopierten Pfade relativ zurück.
 */
export function kontextInArbeitskopie(main: string, kopie: string): string[] {
  const rel: string[] = []
  for (const f of KONTEXT_DATEIEN) if (echt(join(main, ...f.split('/')), false)) rel.push(f)
  for (const d of KONTEXT_ORDNER) for (const p of alleDateien(join(main, ...d.split('/')))) rel.push(relative(main, p).split(sep).join('/'))
  const kopiert: string[] = []
  for (const r of rel) {
    const ziel = join(kopie, ...r.split('/'))
    if (existsSync(ziel)) continue
    try {
      mkdirSync(dirname(ziel), { recursive: true })
      copyFileSync(join(main, ...r.split('/')), ziel)
      kopiert.push(r)
    } catch {
      // eine Datei, die nicht kopierbar ist, hält die Arbeitskopie nicht auf
    }
  }
  return kopiert
}

// ── node im PATH ────────────────────────────────────────────────────────────

/** Orte, an denen node oft liegt, wenn der Suchpfad der GUI ihn nicht kennt. */
export function nodeOrte(home: string, platform: NodeJS.Platform): string[] {
  if (platform === 'win32') return [win32.join(home, 'AppData', 'Roaming', 'nvm'), 'C:\\Program Files\\nodejs', win32.join(home, '.volta', 'bin'), win32.join(home, 'scoop', 'shims')]
  const nvm = posix.join(home, '.nvm', 'versions', 'node')
  const nvmBins = eintraege(nvm)
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
    .map((v) => posix.join(nvm, v, 'bin'))
  return [...(platform === 'darwin' ? ['/opt/homebrew/bin'] : []), '/usr/local/bin', '/usr/bin', posix.join(home, '.volta', 'bin'), posix.join(home, '.local', 'bin'), posix.join(home, '.asdf', 'shims'), posix.join(home, '.local', 'share', 'mise', 'shims'), posix.join(home, '.fnm', 'aliases', 'default', 'bin'), ...nvmBins]
}

/**
 * Suchpfad, in dem node sicher liegt: Plugin-Hooks wie die von Ponytail starten mit „node …“. Findet sich keins,
 * legt BaxOS unter shimDir ein kleines node an, das das eigene Programm (Electron) als Node startet.
 */
export function pfadMitNode(o: { path: string; home: string; platform: NodeJS.Platform; shimDir: string; execPath: string; exists?: (p: string) => boolean }): string {
  const trenner = o.platform === 'win32' ? ';' : ':'
  const P = o.platform === 'win32' ? win32 : posix
  const exists = o.exists ?? existsSync
  const exe = o.platform === 'win32' ? ['node.exe', 'node.cmd'] : ['node']
  const hat = (d: string): boolean => exe.some((x) => exists(P.join(d, x)))
  const dirs = o.path.split(trenner).filter(Boolean)
  if (dirs.some(hat)) return o.path
  const ort = nodeOrte(o.home, o.platform).find(hat)
  if (ort) return [...dirs, ort].join(trenner)
  try {
    mkdirSync(o.shimDir, { recursive: true })
    if (o.platform === 'win32') writeFileSync(P.join(o.shimDir, 'node.cmd'), `@echo off\r\nset ELECTRON_RUN_AS_NODE=1\r\n"${o.execPath}" %*\r\n`)
    else {
      const f = P.join(o.shimDir, 'node')
      writeFileSync(f, `#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec '${o.execPath.replace(/'/g, `'\\''`)}' "$@"\n`)
      chmodSync(f, 0o755)
    }
    return [...dirs, o.shimDir].join(trenner)
  } catch {
    return o.path
  }
}
