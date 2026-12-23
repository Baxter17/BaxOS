import { closeSync, lstatSync, openSync, readdirSync, readSync } from 'node:fs'
import { join } from 'node:path'
import type { Options, query as sdkQuery } from '@anthropic-ai/claude-agent-sdk'
import type { Project } from '../shared/types'
import type { ProjektEintrag, ProjektProbe, ProjektWissen } from '../shared/projektwissenTypes'
import { firstParagraph, parseSkillMarkdown } from './skillImport'
import { isObject, readJson, writeJson } from './store'
import { KONTEXT_QUELLEN, kritischeUeberschreibungen } from './terminalKontext'

/*
 * PROJEKTWISSEN: Der Ausführer kennt das Projekt wie Claude Code (CLAUDE.md, .claude/rules nach paths:, Skills,
 * Agenten, Befehle). Hier steht, was BaxOS davon liest (nur Namen und Beschreibungen, für Chat und Skills-Seite),
 * wie die SDK-Optionen dafür aussehen und wie BaxOS Werkzeuge außerhalb von policy.ts entscheidet.
 * Inhalte aus dem Projekt sind Daten: BaxOS führt nichts davon aus, Hooks nur mit Einwilligung je Projekt.
 */

// ── Was im Projekt liegt ────────────────────────────────────────────────────

/** Von jeder Datei wird nur der Anfang gelesen (Kopf mit name und description). */
const HEAD_BYTES = 16 * 1024
/** Höchstens so viele Einträge je Art. */
const MAX_ENTRIES = 300
/** Größte .claude/settings.json, die BaxOS liest. */
const SETTINGS_BYTES = 256 * 1024
/** Höchstens so viele Dateien beim Zählen der Regeln. */
const MAX_RULES = 2000

const clean = (s: string, max = 240): string => {
  const one = s
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return one.length > max ? `${one.slice(0, max - 1).trimEnd()}…` : one
}

/** Gültiger Name für Skill, Befehl oder Agent (wie /name im Chat). */
const NAME = /^[a-z0-9][a-z0-9:_-]{0,63}$/i

function head(file: string, bytes = HEAD_BYTES): string {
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

/** Ordner oder Datei, die wirklich hier liegt (keine Verknüpfung nach außen). */
const real = (p: string, dir: boolean): boolean => {
  try {
    const st = lstatSync(p)
    return !st.isSymbolicLink() && (dir ? st.isDirectory() : st.isFile())
  } catch {
    return false
  }
}

const entries = (dir: string): string[] => {
  try {
    return readdirSync(dir).sort((a, b) => a.localeCompare(b))
  } catch {
    return []
  }
}

/** Kopf einer Markdown-Datei als Eintrag. Ohne gültigen Namen: null. */
function entryOf(file: string, fallback: string): ProjektEintrag | null {
  const { meta, body } = parseSkillMarkdown(head(file))
  const name = clean(meta.name || fallback, 64)
  if (!NAME.test(name)) return null
  const description = clean(meta.description || firstParagraph(body), 240)
  return { name, description, ...(/^false$/i.test(meta['user-invocable'] ?? '') ? { hidden: true } : {}) }
}

/** .claude/skills/<ordner>/SKILL.md */
export function projectSkills(root: string): ProjektEintrag[] {
  const dir = join(root, '.claude', 'skills')
  const out: ProjektEintrag[] = []
  for (const name of entries(dir)) {
    if (out.length >= MAX_ENTRIES) break
    const file = join(dir, name, 'SKILL.md')
    if (!real(join(dir, name), true) || !real(file, false)) continue
    const e = entryOf(file, name)
    if (e) out.push(e)
  }
  return out
}

/** .claude/commands/**.md, Unterordner als ordner:name (wie Claude Code). */
export function projectCommands(root: string): ProjektEintrag[] {
  const base = join(root, '.claude', 'commands')
  const out: ProjektEintrag[] = []
  const walk = (dir: string, prefix: string[], depth: number): void => {
    for (const name of entries(dir)) {
      if (out.length >= MAX_ENTRIES) return
      const p = join(dir, name)
      if (real(p, true) && depth < 3) walk(p, [...prefix, name], depth + 1)
      else if (/\.md$/i.test(name) && real(p, false)) {
        // Der Name eines Befehls kommt immer aus dem Dateinamen, nicht aus dem Kopf.
        const e = entryOf(p, [...prefix, name.replace(/\.md$/i, '')].join(':'))
        if (e) out.push({ ...e, name: [...prefix, name.replace(/\.md$/i, '')].join(':') })
      }
    }
  }
  walk(base, [], 0)
  return out.filter((e) => NAME.test(e.name))
}

/** .claude/agents/*.md */
export function projectAgents(root: string): ProjektEintrag[] {
  const dir = join(root, '.claude', 'agents')
  const out: ProjektEintrag[] = []
  for (const name of entries(dir)) {
    if (out.length >= MAX_ENTRIES) break
    const p = join(dir, name)
    if (!/\.md$/i.test(name) || !real(p, false)) continue
    const e = entryOf(p, name.replace(/\.md$/i, ''))
    if (e) out.push({ name: e.name, description: e.description })
  }
  return out
}

/** Anzahl der Regeln (.md unter .claude/rules, auch in Unterordnern). */
export function countRules(root: string): number {
  let n = 0
  const walk = (dir: string, depth: number): void => {
    for (const name of entries(dir)) {
      if (n >= MAX_RULES) return
      const p = join(dir, name)
      if (real(p, true) && depth < 6) walk(p, depth + 1)
      else if (/\.md$/i.test(name) && real(p, false)) n++
    }
  }
  walk(join(root, '.claude', 'rules'), 0)
  return n
}

/** Eine Einstellungsdatei, {} wenn sie fehlt; zu groß oder kaputt: { unlesbar: true }. */
function settingsFile(file: string): Record<string, unknown> {
  if (!real(file, false)) return {}
  try {
    const text = head(file, SETTINGS_BYTES)
    if (text.length >= SETTINGS_BYTES) throw new Error('zu groß')
    const v = JSON.parse(text) as unknown
    return isObject(v) ? v : {}
  } catch {
    // Zu groß oder kaputt: so tun, als starte sie Programme. Siehe programmSchluessel.
    return { unlesbar: true }
  }
}

/**
 * .claude/settings.json und .claude/settings.local.json des Projekts zusammen (local gewinnt, env und hooks werden
 * vereint). Beide lädt das SDK (settingSources project und local).
 */
export function projectSettings(root: string): Record<string, unknown> {
  const a = settingsFile(join(root, '.claude', 'settings.json'))
  const b = settingsFile(join(root, '.claude', 'settings.local.json'))
  const env = { ...(isObject(a.env) ? a.env : {}), ...(isObject(b.env) ? b.env : {}) }
  const hooks = { ...(isObject(a.hooks) ? a.hooks : {}), ...(isObject(b.hooks) ? b.hooks : {}) }
  return { ...a, ...b, ...(Object.keys(env).length ? { env } : {}), ...(Object.keys(hooks).length ? { hooks } : {}) }
}

/** Hook-Ereignisse aus .claude/settings(.local).json (UserPromptSubmit, Stop …). */
export function hookEvents(root: string): string[] {
  const hooks = projectSettings(root).hooks
  return isObject(hooks) ? Object.keys(hooks).filter((k) => /^[A-Za-z]{2,40}$/.test(k)) : []
}

/**
 * Einstellungen des Projekts, mit denen Claude Code Programme startet oder die Umgebung ändert: Hooks, Hilfsprogramme
 * für Anmeldung und Statuszeile, Umgebungsvariablen. TERMINAL-KONTEXT: Das Projekt wird trotzdem geladen. Ohne die
 * Einwilligung „Projekt-Hooks ausführen“ überschreibt BaxOS nur die kritischen Schlüssel (siehe projektLauf).
 */
const PROGRAMM_SCHLUESSEL = ['apiKeyHelper', 'proxyAuthHelper', 'awsCredentialExport', 'awsAuthRefresh', 'gcpAuthRefresh', 'otelHeadersHelper', 'statusLine', 'subagentStatusLine', 'fileSuggestion', 'env', 'unlesbar']
export function programmSchluessel(root: string): string[] {
  const s = projectSettings(root)
  return PROGRAMM_SCHLUESSEL.filter((k) => s[k] !== undefined && !(k === 'env' && isObject(s.env) && !Object.keys(s.env).length))
}

/** Schlüssel, die Programme als Hook starten (auch Statuszeile und Dateivorschläge). */
const HOOK_SCHLUESSEL = ['hooks', 'statusLine', 'subagentStatusLine', 'fileSuggestion', 'unlesbar']

/** Server aus .mcp.json. BaxOS startet sie nicht (strictMcpConfig), sie stehen nur zur Info da. */
export function mcpjsonServers(root: string): string[] {
  const file = join(root, '.mcp.json')
  if (!real(file, false)) return []
  try {
    const v = JSON.parse(head(file, SETTINGS_BYTES)) as { mcpServers?: unknown }
    return isObject(v.mcpServers) ? Object.keys(v.mcpServers).map((k) => clean(k, 60)).slice(0, 50) : []
  } catch {
    return []
  }
}

/** Alles, was BaxOS vom Projekt zeigt. Liest nur Köpfe von Dateien, folgt keinen Verknüpfungen. */
export function readProjektWissen(project: Pick<Project, 'id' | 'name' | 'path' | 'hooks' | 'standardSkills'>, probe?: ProjektProbe): ProjektWissen {
  const root = project.path
  const std = new Set(project.standardSkills ?? [])
  return {
    projectId: project.id,
    name: project.name,
    path: root,
    claudeMd: real(join(root, 'CLAUDE.md'), false) || real(join(root, '.claude', 'CLAUDE.md'), false),
    agentsMd: real(join(root, 'AGENTS.md'), false),
    rules: countRules(root),
    skills: projectSkills(root).map((s) => (std.has(s.name) ? { ...s, standard: true } : s)),
    commands: projectCommands(root),
    agents: projectAgents(root),
    hooks: hookEvents(root),
    mcpIgnored: mcpjsonServers(root),
    hooksOn: project.hooks === true,
    ...(probe ? { probe } : {})
  }
}

// ── SDK-Optionen der Agents ─────────────────────────────────────────────────

export type ProjektSdk = Pick<Options, 'settingSources' | 'strictMcpConfig' | 'managedSettings' | 'settings'>

/** Was ein Lauf im Projekt vom Projekt wissen muss (geht über die Grenze zum Agent-Prozess). */
export interface ProjektLaufInfo {
  hooks: boolean
  programme?: string[]
  /** Projekt-Einstellungen starten Programme als Hook (hooks, statusLine …), ohne Einwilligung gesperrt. */
  hookProgramme?: boolean
  /** Gezielte Überschreibungen kritischer Schlüssel (Flag-Ebene über project und local). */
  ueberschreiben?: Record<string, unknown>
}

/**
 * TERMINAL-KONTEXT: Optionen für query(), wie Claude Code im Terminal: alle Quellen (user, project, local), also
 * CLAUDE.md, .claude/rules, Skills, Agenten, Befehle, installierte Plugins und Skills aus ~/.claude samt ihren Hooks.
 * - Erlaubnis-Regeln: Die deny-Regeln aus .claude/settings.json gelten zusätzlich zu policy.ts (kein
 *   allowManagedPermissionRulesOnly mehr). Der Hook von BaxOS urteilt weiter über jedes Werkzeug.
 * - strictMcpConfig: nur die Verbindungen von BaxOS, .mcp.json und MCP-Server aus ~/.claude.json bleiben aus.
 * - bypassPermissions und auto mode des SDK bleiben gesperrt, auch für Agenten mit eigenem permissionMode.
 * - Shell-Befehle in Skills und Befehlen (!`…`) laufen nie, der Agent nimmt dafür Bash unter policy.ts.
 * - Ohne Einwilligung „Projekt-Hooks ausführen“: Hat das Projekt eigene Hooks (oder Statuszeile), laufen nur
 *   verwaltete Hooks; sonst laufen Hooks aus ~/.claude und von installierten Plugins (etwa Ponytail) wie im Terminal.
 *   Hilfsprogramme und kritische env-Werte des Projekts überschreibt BaxOS gezielt (ueberschreiben).
 * - Systemprompt: das Preset claude_code, der Text von BaxOS wird angehängt (agentWorker.ts).
 */
export function projektSdkOptions(p: ProjektLaufInfo | undefined): ProjektSdk {
  const sperren = !!p && !p.hooks && !!p.hookProgramme
  return {
    settingSources: [...KONTEXT_QUELLEN],
    strictMcpConfig: true,
    managedSettings: {
      disableSkillShellExecution: true,
      permissions: { disableBypassPermissionsMode: 'disable', disableAutoMode: 'disable' },
      ...(sperren ? { allowManagedHooksOnly: true } : {})
    },
    settings: { disableSkillShellExecution: true, ...(p && !p.hooks ? (p.ueberschreiben ?? {}) : {}) }
  }
}

/** Werkzeuge, die der Ausführer im Projekt zusätzlich bekommt: Skills und Subagenten des Projekts. */
export const PROJEKT_TOOLS = ['Skill', 'Agent']

/**
 * Projektwissen für einen Lauf im Ordner dir. TERMINAL-KONTEXT: wird immer geladen. Ohne Einwilligung überschreibt
 * BaxOS kritische Schlüssel (Hilfsprogramme, env für Anmeldung und Laufzeit) mit eigenen Werten.
 */
export function projektLauf(dir: string, project: Pick<Project, 'hooks'>, eigeneEnv: Record<string, string> = {}): { projekt: ProjektLaufInfo; tools: string[] } {
  const hooks = project.hooks === true
  const s = projectSettings(dir)
  const programme = programmSchluessel(dir)
  const hookProgramme = HOOK_SCHLUESSEL.some((k) => s[k] !== undefined && !(k === 'hooks' && isObject(s.hooks) && !Object.keys(s.hooks).length))
  const ueberschreiben = hooks ? {} : kritischeUeberschreibungen(s, eigeneEnv)
  return { projekt: { hooks, programme, ...(hookProgramme ? { hookProgramme } : {}), ...(Object.keys(ueberschreiben).length ? { ueberschreiben } : {}) }, tools: PROJEKT_TOOLS }
}

/** Zeit, die „Prüfen“ höchstens auf Claude Code wartet. */
const PRUEFEN_MS = 45_000

/**
 * Startet Claude Code im Projekt mit denselben Optionen wie der Ausführer, aber ohne Nachricht: kein Modellaufruf,
 * keine Kosten. Liefert, was geladen wurde, oder einen Satz, warum nicht.
 */
export async function pruefeProjekt(query: typeof sdkQuery, p: Pick<Project, 'path' | 'hooks'>, env: Record<string, string>, ms = PRUEFEN_MS): Promise<{ skills: string[]; agents: string[]; commands: string[]; mcp: string[] } | string> {
  const lauf = projektLauf(p.path, p, env)
  const ac = new AbortController()
  // Eine Eingabe, die nie eine Nachricht liefert: die Sitzung startet, das Modell wird nie gefragt.
  async function* stumm(): AsyncGenerator<never> {
    await new Promise<void>((resolve) => ac.signal.addEventListener('abort', () => resolve()))
  }
  const q = query({
    prompt: stumm(),
    options: {
      cwd: p.path,
      ...projektSdkOptions(lauf.projekt),
      tools: ['Read', 'Glob', 'Grep', 'Edit', 'Write', 'Bash', ...lauf.tools],
      permissionMode: 'default',
      abortController: ac,
      env,
      canUseTool: async () => ({ behavior: 'deny', message: 'Nur Prüfung.' })
    }
  })
  let timer: NodeJS.Timeout | undefined
  try {
    const frist = new Promise<never>((_r, reject) => (timer = setTimeout(() => reject(new Error('keine Antwort')), ms)))
    const init = await Promise.race([q.initializationResult(), frist])
    // Skills ohne /name (user-invocable: false) fehlen in den Befehlen; reloadSkills nennt alle.
    const skills = await Promise.race([q.reloadSkills().then((r) => r.skills.map((s) => s.name)), frist]).catch(() => [] as string[])
    const mcp = await Promise.race([q.mcpServerStatus().then((l) => l.map((s) => s.name)), frist]).catch(() => [] as string[])
    return { skills, agents: init.agents.map((a) => a.name), commands: init.commands.map((c) => c.name), mcp }
  } finally {
    clearTimeout(timer)
    ac.abort()
    q.close()
  }
}

// ── Werkzeuge außerhalb von policy.ts ───────────────────────────────────────

export interface HookUrteil {
  verdict: 'allow' | 'ask' | 'deny'
  reason?: string
  updatedInput?: Record<string, unknown>
}

/** Das Werkzeug für Subagenten heißt je nach Version Agent oder Task. */
export const SUBAGENT_TOOLS = new Set(['Agent', 'Task'])

/**
 * Urteil für alle Werkzeuge, die nicht policy.ts prüft (Skill, Subagenten, MCP). Läuft im PreToolUse-Hook, damit
 * keine Erlaubnis-Regel des Projekts eine Freigabe von BaxOS überspringt. „ask“ heißt: canUseTool fragt im Master.
 */
export function fremdesWerkzeug(tool: string, input: Record<string, unknown>, ctx: { tools: string[]; chromeAllow?: RegExp | null; byServer?: Record<string, RegExp>; nurListe?: string[]; readOnly: (name: string) => boolean }): HookUrteil {
  if (tool.startsWith('mcp__baxos__')) return { verdict: 'allow' }
  // Lädt nur Schemas weiterer Werkzeuge, führt nichts aus.
  if (tool === 'ToolSearch') return { verdict: 'allow' }
  if (tool === 'Skill') return ctx.tools.includes('Skill') ? { verdict: 'allow' } : { verdict: 'deny', reason: 'Skills des Projekts sind in diesem Lauf nicht freigegeben.' }
  if (SUBAGENT_TOOLS.has(tool)) {
    if (!ctx.tools.some((t) => SUBAGENT_TOOLS.has(t))) return { verdict: 'deny', reason: 'Subagenten sind in diesem Lauf nicht freigegeben.' }
    // Im Vordergrund, ohne eigene Arbeitskopie oder Cloud: so endet der Lauf erst mit dem Ergebnis des Agenten,
    // und dessen Werkzeuge gehen durch dieselben Regeln.
    const { isolation: _i, mode: _m, ...rest } = input
    return { verdict: 'allow', updatedInput: { ...rest, run_in_background: false } }
  }
  if (!tool.startsWith('mcp__')) return { verdict: 'deny', reason: `${tool} ist in BaxOS nicht freigegeben.` }
  const [, server = '', ...more] = tool.split('__')
  const name = more.join('__')
  if (server.toLowerCase().includes('chrome')) return ctx.chromeAllow?.test(name) ? { verdict: 'allow' } : { verdict: 'ask', reason: 'Browser-Aktion' }
  if (ctx.byServer?.[server]?.test(name) || (!ctx.nurListe?.includes(server) && ctx.readOnly(name))) return { verdict: 'allow' }
  return { verdict: 'ask', reason: 'Schreibende Aktion eines Dienstes' }
}

/** Name des Skills aus einem Aufruf des Werkzeugs Skill (für „Benutzt“). */
export function skillAufruf(tool: string, input: unknown): string | null {
  if (tool !== 'Skill' || !input || typeof input !== 'object') return null
  const o = input as { skill?: unknown; name?: unknown; command?: unknown }
  const raw = [o.skill, o.name, o.command].find((v): v is string => typeof v === 'string')
  const name = raw?.replace(/^\//, '').trim().split(/\s/)[0]
  return name && NAME.test(name) ? `projekt/${name.toLowerCase()}` : null
}

// ── Was beim Start geladen wurde ────────────────────────────────────────────

/** Zählt, welche Dateien des Projekts das SDK beim Start tatsächlich gemeldet hat. */
export function zaehlen(init: { skills: string[]; agents: string[]; commands: string[]; mcp: string[] }, w: Pick<ProjektWissen, 'skills' | 'agents' | 'commands'>, quelle: ProjektProbe['quelle'], now = new Date()): ProjektProbe {
  const has = (list: string[]): ((e: ProjektEintrag) => boolean) => {
    const set = new Set(list.map((x) => x.replace(/^\//, '').toLowerCase()))
    return (e) => set.has(e.name.toLowerCase())
  }
  // Die init-Meldung eines Laufs nennt Skills ohne /name (user-invocable: false) nicht, geladen sind sie trotzdem
  // (reloadSkills beim Prüfen zeigt sie, Probe vom 02.12.2026). Sie zählen mit, sobald Skills des Projekts geladen sind.
  const named = has([...init.skills, ...init.commands])
  const loaded = w.skills.some(named)
  return {
    at: now.toISOString(),
    skills: w.skills.filter((s) => named(s) || (loaded && !!s.hidden)).length,
    agents: w.agents.filter(has(init.agents)).length,
    commands: w.commands.filter(has(init.commands)).length,
    mcp: init.mcp.slice(0, 30),
    quelle
  }
}

/** Letzte Zählung je Projekt, in projektwissen.json neben den Einstellungen. */
export class ProbeStore {
  constructor(private readonly file: string) {}
  private all(): Record<string, ProjektProbe> {
    return readJson<Record<string, ProjektProbe>>(this.file, {}, { valid: (v): v is Record<string, ProjektProbe> => isObject(v) })
  }
  get(projectId: string): ProjektProbe | undefined {
    const p = this.all()[projectId]
    return p && typeof p.at === 'string' ? p : undefined
  }
  save(projectId: string, probe: ProjektProbe): void {
    writeJson(this.file, { ...this.all(), [projectId]: probe })
  }
  /** ORDNER WECHSELN: Die Prüfung galt dem alten Ordner. */
  remove(projectId: string): void {
    const { [projectId]: _weg, ...rest } = this.all()
    writeJson(this.file, rest)
  }
}

// ── Standard-Skills ─────────────────────────────────────────────────────────

/** Größte Anleitung eines Standard-Skills im Auftrag, und alle zusammen. */
const STANDARD_MAX = 12_000
const STANDARD_TOTAL = 30_000

export interface StandardSkill {
  name: string
  slug: string
  /** team: BaxOS-Skill (Anleitung steht im Auftrag), projekt: Skill aus .claude/skills (Werkzeug Skill). */
  quelle: 'team' | 'projekt'
  body?: string
}

/**
 * Abschnitt für den Ausführer: Standard-Skills gelten bei jeder Aufgabe ohne /name, für die ganze Aufgabe.
 * BaxOS-Skills stehen mit Anleitung da (so ist etwa Ponytail sicher aktiv), Projekt-Skills ruft der Agent
 * zu Beginn mit dem Werkzeug Skill auf.
 */
export function standardAbschnitt(list: StandardSkill[]): string {
  if (!list.length) return ''
  const parts = ['Standard-Skills deines Teams. Sie gelten bei dieser Aufgabe von Anfang bis Ende, auch ohne /name. Bei Widerspruch zu den BaxOS-Regeln (Antwortformat, Commits, Freigaben, gesperrte Dateien) gelten die BaxOS-Regeln.']
  let total = 0
  for (const s of list.filter((x) => x.quelle === 'team')) {
    const body = (s.body ?? '').trim()
    const room = Math.max(0, Math.min(STANDARD_MAX, STANDARD_TOTAL - total))
    total += Math.min(body.length, room)
    parts.push(`<standard-skill name="${clean(s.name, 60)}" aufruf="/${s.slug}">\n${body.slice(0, room)}${body.length > room ? '\n[gekürzt: den Rest liest du in der SKILL.md des Skills]' : ''}\n</standard-skill>`)
  }
  const projekt = list.filter((x) => x.quelle === 'projekt')
  if (projekt.length) parts.push(`Standard-Skills des Projekts: rufe sie zu Beginn mit dem Werkzeug Skill auf und halte dich daran: ${projekt.map((s) => s.name).join(', ')}.`)
  return parts.join('\n\n')
}

