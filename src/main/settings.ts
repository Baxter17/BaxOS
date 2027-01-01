import { existsSync, readFileSync } from 'node:fs'
import { TOKEN_SCHWELLE_STANDARD, tokenSchwelle } from './anfrageFreigabe'
import { isObject, readJson, writeJson } from './store'
import { ACCOUNT_IDS, TEAMS, type Account, type AccountId, type AccountInfo, type ConnectorInfo, type ImageProviderId, type Project, type TeamId } from '../shared/types'

export interface ConnectorConfig {
  label: string
  enabled: boolean
  /** Teams, die den Dienst nutzen dürfen, oder "alle". */
  teams: TeamId[] | 'alle'
  /** "mcp" = MCP-Server laut mcp, "chrome" = Chrome-Erweiterung von Claude. */
  kind: 'mcp' | 'chrome'
  /** MCP-Server-Konfiguration: { command, args, env } oder { type: "http", url, headers }. Env-Werte mit $NAME kommen aus der Umgebung. */
  mcp?: Record<string, unknown>
  /** Werkzeugnamen, die ohne Rückfrage laufen dürfen (Regex). Alles andere braucht eine Freigabe im Master. */
  autoAllow: string
  hint: string
  /** Selbst angelegt (Einstellungen › Erweitert › Eigene Verbindung). Nur solche lassen sich wieder entfernen. */
  custom?: boolean
  /** Fest: Teams, Server und Lese-Liste kommen immer aus der App, nur An/Aus aus der Datei. Ohne Rückfrage läuft nur autoAllow, die allgemeine Lese-Regel (mcpReadOnly) gilt nicht. */
  fest?: boolean
}

export interface Settings {
  models: { orchestrator: string; executorDefault: string; executorHeavy: string; analyzer: string; critic: string }
  /** Stand der Modell-Vorgabe (MODELL_STAND). Fehlt er, galt noch sonnet als Vorgabe für die Ausführung. */
  modellStand?: number
  connectors: Record<string, ConnectorConfig>
  images: { provider: ImageProviderId; openaiModel: string; geminiModel: string; dailyLimit: number; agentsMayGenerate: boolean }
  /** Verbundene Code-Projekte. Je Team gilt das erste passende. */
  projects: Project[]
  /** Konten, die Agents über die Chrome-Erweiterung im angemeldeten Browser bedienen. Ohne Zugangsdaten. */
  accounts: Record<AccountId, Account>
  /** Wie BaxOS dich nennt („Guten Abend, Thomas“). Leer oder fehlend: nur die Begrüßung. */
  name?: string
  /** Budget je Aufgabe: knapp (halb), normal, großzügig (dreifach). */
  budget?: BudgetLevel
  /** Unriskante Rückfragen (Test-, Analyse- und Installationsbefehle) gibt BaxOS selbst frei. Gilt nur mit freigabe 'anfrage'. */
  autoApprove?: boolean
  /** Freigaben: fehlt = Auto-Modus (nur Heikles fragt), 'anfrage' = eine Freigabe pro Anfrage wie früher. */
  freigabe?: 'anfrage'
  /** Ergebnisse von Prüfung und Kritik bewerten lassen (mit Nachbesserung). Standard: aus, das Ergebnis kommt direkt. */
  review?: boolean
  /** Ab so vielen Token braucht eine Aufgabe eine eigene Freigabe (anfrageFreigabe.ts). Fehlt: Standard. */
  tokenSchwelle?: number
  /** PROJEKTWISSEN: Standard-Skills je Team (Kurznamen), gelten bei jeder Aufgabe ohne /name. */
  standardSkills?: Partial<Record<TeamId, string[]>>
  /**
   * TERMINAL-KONTEXT: Standard-Skills für Coding. Jedes Coding-Team nutzt sie bei jeder Aufgabe automatisch.
   * Namen von installierten Plugins oder Skills (~/.claude) oder BaxOS-Skills. Fehlt: CODING_SKILLS_STANDARD.
   */
  codingSkills?: string[]
  /** Figma-Dateien mit Bauteilen (etwa das iOS-UI-Kit), aus denen Agenten Elemente 1:1 holen (figmaBibliothek.ts). */
  figmaBibliotheken?: { name: string; key: string }[]
}

export type BudgetLevel = 'knapp' | 'normal' | 'gross'
export const BUDGET_FACTOR: Record<BudgetLevel, number> = { knapp: 0.5, normal: 1, gross: 3 }
export const budgetLevel = (v: unknown): BudgetLevel => (v === 'knapp' || v === 'gross' ? v : 'normal')

const READ_ONLY = '^(get|list|search|read|find|fetch|describe|query|show|view|insights?)([_A-Z-]|$)|_(get|list|search|read|insights)($|_)'

/**
 * Roblox Studio ohne Rückfrage: lesen (Skripte, Spielbaum, Konsole, Screenshots), Place öffnen und schließen, Testspiel
 * starten und steuern (Wunsch von Thomas, 2026-12-23). close_place erst nach save_place (robloxTeam.ts). Neue oder unklare fragen nach.
 */
export const ROBLOX_OHNE_RUECKFRAGE =
  '^(script_read|script_search|script_grep|search_game_tree|inspect_instance|get_studio_state|get_console_output|screen_capture|list_place|list_roblox_studios|open_place|close_place|start_stop_play|character_navigation|user_keyboard_input|user_mouse_input)$'

/** 1: Die Ausführung nutzt ab Werk opus statt sonnet (Thomas, 2027-01-01). */
export const MODELL_STAND = 1

export const DEFAULT_SETTINGS: Settings = {
  models: { orchestrator: 'opus', executorDefault: 'opus', executorHeavy: 'opus', analyzer: 'haiku', critic: 'sonnet' },
  images: { provider: 'chatgpt', openaiModel: 'gpt-image-2', geminiModel: 'gemini-3.1-flash-image', dailyLimit: 40, agentsMayGenerate: true },
  projects: [],
  accounts: {
    instagram: { label: 'Instagram', handle: '', enabled: false, teams: ['marketing', 'content'] },
    tiktok: { label: 'TikTok', handle: '', enabled: false, teams: ['marketing', 'content'] },
    youtube: { label: 'YouTube', handle: '', enabled: false, teams: ['marketing', 'content'] },
    chatgpt: { label: 'ChatGPT', handle: '', enabled: false, teams: ['design', 'marketing', 'content'] },
    gemini: { label: 'Gemini', handle: '', enabled: false, teams: ['design', 'marketing', 'content'] }
  },
  connectors: {
    'meta-ads': {
      label: 'Meta Ads',
      enabled: false,
      teams: ['marketing'],
      kind: 'mcp',
      mcp: { type: 'http', url: 'https://mcp.facebook.com/ads', headers: { Authorization: 'Bearer $META_ADS_TOKEN' } },
      autoAllow: READ_ONLY,
      hint: 'Offizieller Ads-MCP-Server von Meta. Trage dein Zugangstoken ein und schalte die Verbindung an.'
    },
    lexware: {
      label: 'Lexware Office',
      enabled: false,
      teams: 'alle',
      kind: 'mcp',
      mcp: { command: 'npx', args: ['-y', '@lazyants/lexware-mcp-server'], env: { LEXWARE_API_TOKEN: '$LEXWARE_API_TOKEN' } },
      autoAllow: READ_ONLY,
      hint: 'Lexware hat keinen eigenen MCP-Server. Voreingestellt ist ein inoffizielles Community-Paket, bitte vor dem Aktivieren prüfen. Den API-Schlüssel erstellst du in Lexware Office unter den öffentlichen Schnittstellen.'
    },
    motion: {
      label: 'Bild- und Videogenerierung',
      enabled: false,
      teams: ['marketing', 'design', 'content'],
      kind: 'mcp',
      mcp: { type: 'http', url: '$MOTION_MCP_URL', headers: { Authorization: 'Bearer $MOTION_MCP_TOKEN' } },
      autoAllow: READ_ONLY,
      hint: 'MCP-Server eines Generierungsdienstes für das Motion-Board. Zum Beispiel Higgsfield. Trage Adresse und Token des Dienstes ein. Jede Generierung fragt vorher im Master nach.'
    },
    chrome: {
      label: 'Chrome-Erweiterung',
      enabled: false,
      teams: 'alle',
      kind: 'chrome',
      autoAllow: '^(tabs_context|read_page|get_page_text|find|read_console_messages|read_network_requests)',
      hint: 'Nutzt die Claude-Erweiterung in deinem Chrome. Erweiterung installieren und in Chrome anmelden, dann die Verbindung anschalten.'
    },
    github: {
      label: 'GitHub (Issues und Pull Requests)',
      enabled: false,
      teams: ['coding'],
      kind: 'mcp',
      mcp: { type: 'http', url: 'https://api.githubcopilot.com/mcp/', headers: { Authorization: 'Bearer $GITHUB_TOKEN' } },
      autoAllow: READ_ONLY,
      hint: 'Zusätzlich zum Projekt-Klon: Issues, Pull Requests und Reviews über den MCP-Server von GitHub. Nutzt dasselbe Token wie die Projekte. Die Adresse ist nicht gegen den echten Dienst geprüft.'
    },
    // Eingebauter MCP-Server von Roblox Studio (create.roblox.com/docs/studio/mcp), lokal über stdio. %LOCALAPPDATA% setzt cmd.exe ein.
    'roblox-studio': {
      label: 'Roblox Studio',
      enabled: false,
      teams: ['roblox'],
      kind: 'mcp',
      mcp: { command: 'cmd.exe', args: ['/c', '%LOCALAPPDATA%\\Roblox\\mcp.bat'] },
      autoAllow: ROBLOX_OHNE_RUECKFRAGE,
      fest: true,
      hint: 'Eingebauter MCP-Server von Roblox Studio, läuft auf diesem Rechner (Windows). Nur für das Roblox-Team. Studio öffnen und den MCP-Server dort einschalten, dann die Verbindung anschalten. Lesen, Testspiel und Änderungen im Place laufen ohne Rückfrage. Veröffentlichen, Hochladen und Löschen fragen immer im Master nach.'
    }
  }
}

/** Anzeigename: eine Zeile, ohne Steuerzeichen, höchstens 40 Zeichen. Sonst leer. */
export const cleanName = (v: unknown): string => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40) : '')

export function loadSettings(file: string): Settings {
  // Eine kaputte Datei wird gesichert (settings.json.kaputt-<datum>), damit Projekte und Konten nicht verloren gehen.
  const stored = readJson<Partial<Settings>>(file, {}, { valid: (v): v is Partial<Settings> => isObject(v) })
  const accounts = Object.fromEntries(ACCOUNT_IDS.map((id) => [id, { ...DEFAULT_SETTINGS.accounts[id], ...stored.accounts?.[id], label: DEFAULT_SETTINGS.accounts[id].label }])) as Settings['accounts']
  const projects = Array.isArray(stored.projects) ? stored.projects.filter((p) => p && typeof p.id === 'string' && typeof p.path === 'string' && Array.isArray(p.teams)) : []
  const name = cleanName(stored.name)
  const merged: Settings = { models: { ...DEFAULT_SETTINGS.models, ...stored.models }, images: { ...DEFAULT_SETTINGS.images, ...stored.images }, connectors: { ...DEFAULT_SETTINGS.connectors }, projects, accounts, ...(name ? { name } : {}), ...(budgetLevel(stored.budget) !== 'normal' ? { budget: budgetLevel(stored.budget) } : {}), ...(stored.autoApprove === true ? { autoApprove: true } : {}), ...(stored.freigabe === 'anfrage' ? { freigabe: 'anfrage' as const } : {}), ...(stored.review === true ? { review: true } : {}), ...(tokenSchwelle(stored.tokenSchwelle) !== TOKEN_SCHWELLE_STANDARD ? { tokenSchwelle: tokenSchwelle(stored.tokenSchwelle) } : {}) }
  // Einmalig: Die alte Vorgabe sonnet stand in jeder Datei, darum wird sie gehoben. Was danach gewählt wird, bleibt.
  if ((stored.modellStand ?? 0) < MODELL_STAND && merged.models.executorDefault === 'sonnet') merged.models.executorDefault = 'opus'
  merged.modellStand = Math.max(MODELL_STAND, stored.modellStand ?? 0)
  // PROJEKTWISSEN: Standard-Skills je Team, nur bekannte Teams und gültige Kurznamen.
  const std = standardSkillsOf(stored.standardSkills)
  if (std) merged.standardSkills = std
  if (Array.isArray(stored.codingSkills)) merged.codingSkills = codingSkillsOf(stored.codingSkills)
  const figma = figmaBibliothekenOf(stored.figmaBibliotheken)
  if (figma.length) merged.figmaBibliotheken = figma
  // Hinweistexte kommen immer aus der App, damit sie nach einem Update stimmen.
  for (const [id, c] of Object.entries(stored.connectors ?? {})) {
    const d = DEFAULT_SETTINGS.connectors[id]
    // Feste Verbindungen: aus der Datei zählt nur An/Aus, Team und Werkzeug-Regeln lassen sich dort nicht umbiegen.
    merged.connectors[id] = d?.fest ? { ...d, enabled: c?.enabled === true } : { ...d, ...c, ...(d ? { hint: d.hint } : {}) }
  }
  // Neue Standardwerte (z. B. neue Verbindungen) in die Datei nachtragen, eigene Einträge bleiben.
  const text = JSON.stringify(merged, null, 2)
  if (!existsSync(file) || readFileSync(file, 'utf8') !== text) writeJson(file, merged)
  return merged
}

function resolveEnv(value: unknown, env: NodeJS.ProcessEnv, missing: string[]): unknown {
  if (typeof value === 'string') {
    return value.replace(/\$([A-Z0-9_]+)/g, (_m, name: string) => {
      if (env[name] === undefined) missing.push(name)
      return env[name] ?? ''
    })
  }
  if (Array.isArray(value)) return value.map((v) => resolveEnv(v, env, missing))
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, resolveEnv(v, env, missing)]))
  return value
}

export interface ResolvedConnectors {
  labels: string[]
  mcpServers: Record<string, unknown>
  extraArgs: Record<string, string | null>
  autoAllow: string
  /** Lese-Liste je MCP-Server. Ein Muster gilt nur für die eigene Verbindung. */
  autoAllowBy: Record<string, string>
  /** Server fester Verbindungen: dort gilt nur autoAllowBy, nicht die allgemeine Lese-Regel. */
  nurListe: string[]
  /** Lese-Liste der Chrome-Erweiterung, leer wenn sie für das Team aus ist. */
  chromeAllow: string
  /** Aktivierte Verbindungen, denen eine Umgebungsvariable fehlt. Sie werden übersprungen. */
  skipped: string[]
}

/** Übersetzt die aktivierten Verbindungen eines Teams in Optionen für den Agent-Lauf. */
export function connectorsFor(settings: Settings, team: TeamId, env: NodeJS.ProcessEnv): ResolvedConnectors {
  const out: ResolvedConnectors = { labels: [], mcpServers: {}, extraArgs: {}, autoAllow: '', autoAllowBy: {}, nurListe: [], chromeAllow: '', skipped: [] }
  const patterns: string[] = []
  for (const [id, c] of Object.entries(settings.connectors)) {
    if (!c.enabled || (c.teams !== 'alle' && !c.teams.includes(team))) continue
    if (c.kind === 'chrome') {
      out.extraArgs.chrome = null
      out.chromeAllow = c.autoAllow
    } else if (c.mcp) {
      const missing: string[] = []
      const mcp = resolveEnv(c.mcp, env, missing) as Record<string, unknown>
      if (missing.length) {
        out.skipped.push(`${c.label} (fehlt: ${missing.join(', ')})`)
        continue
      }
      out.mcpServers[id] = mcp
      if (c.autoAllow) out.autoAllowBy[id] = c.autoAllow
      if (c.fest) out.nurListe.push(id)
    } else continue
    out.labels.push(c.label)
    if (c.autoAllow) patterns.push(`(?:${c.autoAllow})`)
  }
  out.autoAllow = patterns.join('|')
  return out
}

/** Figma-Bibliotheken aus der Datei: gültiger Dateischlüssel, Name als eine Zeile, jeder Schlüssel einmal, höchstens 12. */
export function figmaBibliothekenOf(v: unknown): { name: string; key: string }[] {
  if (!Array.isArray(v)) return []
  const out: { name: string; key: string }[] = []
  for (const x of v) {
    if (!isObject(x) || typeof x.key !== 'string' || !/^[A-Za-z0-9]{10,40}$/.test(x.key) || out.some((o) => o.key === x.key)) continue
    out.push({ key: x.key, name: (typeof x.name === 'string' ? x.name : '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 60) || x.key })
    if (out.length >= 12) break
  }
  return out
}

/** TERMINAL-KONTEXT: vorbelegte Standard-Skills für Coding. */
export const CODING_SKILLS_STANDARD = ['ponytail']

/** Standard-Skills für Coding prüfen: Namen wie ponytail oder ponytail:ponytail-review, ohne Doppelte, höchstens 20. */
export function codingSkillsOf(v: unknown): string[] {
  if (!Array.isArray(v)) return []
  return [...new Set(v.filter((x): x is string => typeof x === 'string').map((x) => x.trim().replace(/^\//, '').toLowerCase()).filter((x) => /^[a-z0-9][a-z0-9_-]{0,63}(:[a-z0-9][a-z0-9_-]{0,63})?$/.test(x)))].slice(0, 20)
}

/** Die Liste, die gilt: gespeichert oder vorbelegt. */
export const codingSkills = (st: Pick<Settings, 'codingSkills'>): string[] => st.codingSkills ?? CODING_SKILLS_STANDARD

/** PROJEKTWISSEN: Standard-Skills aus der Datei prüfen. */
function standardSkillsOf(v: unknown): Settings['standardSkills'] {
  if (!isObject(v)) return undefined
  const out: Partial<Record<TeamId, string[]>> = {}
  for (const [team, list] of Object.entries(v)) {
    if (!TEAMS.some((t) => t.id === team) || !Array.isArray(list)) continue
    const slugs = [...new Set(list.filter((x): x is string => typeof x === 'string' && /^[a-z0-9][a-z0-9-]{0,63}$/.test(x)))].slice(0, 20)
    if (slugs.length) out[team as TeamId] = slugs
  }
  return Object.keys(out).length ? out : undefined
}

export function saveSettings(file: string, settings: Settings): void {
  writeJson(file, settings)
}

// ── Eigene Verbindungen: beliebige MCP-Server über eine Webadresse ──────────

/** Adresse eines eigenen MCP-Servers: https, oder http nur auf diesem Rechner. Sonst null. */
export function customUrl(v: unknown): string | null {
  if (typeof v !== 'string' || v.length > 500 || /[\s$]/.test(v.trim())) return null
  try {
    const u = new URL(v.trim())
    if (u.username || u.password) return null
    if (u.protocol === 'https:') return u.toString()
    if (u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)) return u.toString()
  } catch {
    // keine gültige Adresse
  }
  return null
}

/** Name der Kopfzeile für den Schlüssel. Leer: Authorization mit „Bearer“. */
const customHeader = (v: unknown): string | null => {
  const h = typeof v === 'string' ? v.trim() : ''
  if (!h) return 'Authorization'
  return /^[A-Za-z][A-Za-z0-9-]{0,39}$/.test(h) && !/^(host|cookie|content-length|connection|transfer-encoding)$/i.test(h) ? h : null
}

/**
 * Legt eine eigene Verbindung an. Gibt die neue ID zurück oder eine Fehlermeldung.
 * Der Schlüssel steht nie in der Datei: Die Konfiguration verweist auf $EIGEN_…_TOKEN aus der sicheren Ablage.
 * Agenten sehen den Namen nicht in ihrer Umgebung (policy.ts, agentEnv: alles mit TOKEN fehlt dort).
 */
export function addCustomConnector(settings: Settings, input: { label?: unknown; url?: unknown; header?: unknown; token?: unknown }): { id: string; secret: string | null } | { error: string } {
  const label = cleanName(input.label)
  if (!label) return { error: 'Gib der Verbindung einen Namen.' }
  const url = customUrl(input.url)
  if (!url) return { error: 'Die Adresse muss mit https:// beginnen (http:// nur für localhost).' }
  const header = customHeader(input.header)
  if (!header) return { error: 'Der Name der Kopfzeile ist ungültig. Leer lassen für „Authorization: Bearer …“.' }
  if (Object.values(settings.connectors).some((c) => c.label.toLowerCase() === label.toLowerCase())) return { error: `Eine Verbindung „${label}“ gibt es schon.` }
  // ID wird zum Servernamen der Werkzeuge (mcp__eigen-uizze__…). „chrome“ im Namen würde als Browser behandelt.
  let slug = label.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'dienst'
  if (/chrome|baxos/.test(slug)) slug = 'dienst'
  let id = `eigen-${slug}`
  for (let n = 2; settings.connectors[id]; n++) id = `eigen-${slug}-${n}`
  const secret = input.token === false ? null : `EIGEN_${id.slice(6).toUpperCase().replace(/-/g, '_')}_TOKEN`
  const headers = secret ? { [header]: header === 'Authorization' ? `Bearer $${secret}` : `$${secret}` } : undefined
  settings.connectors[id] = {
    label,
    enabled: true,
    teams: 'alle',
    kind: 'mcp',
    mcp: { type: 'http', url, ...(headers ? { headers } : {}) },
    autoAllow: READ_ONLY,
    hint: `Eigene Verbindung zu ${new URL(url).host}. Lese-Werkzeuge laufen ohne Rückfrage, alles andere fragt vorher im Master nach.`,
    custom: true
  }
  return { id, secret }
}

/** Entfernt eine eigene Verbindung. Gibt die Namen ihrer Zugangsdaten zurück (zum Löschen aus der Ablage). */
export function removeCustomConnector(settings: Settings, id: unknown): string[] | null {
  const c = typeof id === 'string' ? settings.connectors[id] : undefined
  if (!c?.custom || typeof id !== 'string') return null
  delete settings.connectors[id]
  return secretNames(c)
}

const SECRET_LABELS: Record<string, string> = { META_ADS_TOKEN: 'Zugangstoken', LEXWARE_API_TOKEN: 'API-Schlüssel', MOTION_MCP_URL: 'Server-Adresse', MOTION_MCP_TOKEN: 'Token', OPENAI_API_KEY: 'API-Schlüssel', GEMINI_API_KEY: 'API-Schlüssel', GITHUB_TOKEN: 'Token', FIGMA_TOKEN: 'Token', BLENDKIT_API_KEY: 'API-Schlüssel', ELEVENLABS_API_KEY: 'API-Schlüssel', GCAL_ICS_URL: 'iCal-Adresse', GOOGLE_CLIENT_ID: 'Client-ID', GOOGLE_CLIENT_SECRET: 'Client-Secret' }

/** Namen der Zugangsdaten, die eine Verbindung braucht ($NAME in ihrer Konfiguration). */
export function secretNames(c: ConnectorConfig): string[] {
  return [...new Set([...JSON.stringify(c.mcp ?? {}).matchAll(/\$([A-Z0-9_]+)/g)].map((m) => m[1]))]
}

export function connectorInfos(settings: Settings, has: (name: string) => boolean): ConnectorInfo[] {
  return Object.entries(settings.connectors).map(([id, c]) => {
    const secrets = secretNames(c).map((name) => ({ name, label: SECRET_LABELS[name] ?? name, set: has(name) }))
    const url = c.custom && typeof c.mcp?.url === 'string' ? c.mcp.url : undefined
    return { id, label: c.label, enabled: c.enabled, teams: c.teams, hint: c.hint, secrets: secrets.map((x) => (/^EIGEN_\w+_TOKEN$/.test(x.name) ? { ...x, label: 'Token' } : x)), ready: secrets.every((x) => x.set), ...(c.custom ? { custom: true, url } : {}) }
  })
}

/** Alle Namen, die über die Oberfläche gesetzt werden dürfen. */
export function allowedSecrets(settings: Settings): Set<string> {
  // GOOGLE_REFRESH_TOKEN fehlt hier bewusst: es setzt nur der Main-Prozess nach der Anmeldung.
  return new Set(['OPENAI_API_KEY', 'GEMINI_API_KEY', 'GITHUB_TOKEN', 'FIGMA_TOKEN', 'BLENDKIT_API_KEY', 'ELEVENLABS_API_KEY', 'GCAL_ICS_URL', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', ...Object.values(settings.connectors).flatMap(secretNames)])
}

/** true, wenn die Chrome-Erweiterung an ist und das Team sie nutzen darf. */
export function chromeFor(settings: Settings, team: TeamId): boolean {
  return Object.values(settings.connectors).some((c) => c.kind === 'chrome' && c.enabled && (c.teams === 'alle' || c.teams.includes(team)))
}

/** Konten, die für ein Team wirken: eingeschaltet, dem Team zugeordnet und Chrome für das Team an. */
export function accountsFor(settings: Settings, team: TeamId): (Account & { id: AccountId })[] {
  if (!chromeFor(settings, team)) return []
  return ACCOUNT_IDS.filter((id) => settings.accounts[id].enabled && settings.accounts[id].teams.includes(team)).map((id) => ({ id, ...settings.accounts[id] }))
}

export function accountInfos(settings: Settings): AccountInfo[] {
  const chromeOn = Object.values(settings.connectors).some((c) => c.kind === 'chrome' && c.enabled)
  return ACCOUNT_IDS.map((id) => ({ id, ...settings.accounts[id], chrome: chromeOn }))
}

/**
 * Warum ein Browser-Anbieter für Bilder gerade nicht wählbar ist, oder '' wenn er es ist.
 * Die Aufgabe geht ans Design-Team, also müssen Konto und Chrome für Design an sein.
 */
export function browserImageBlocker(settings: Settings, which: 'chatgpt' | 'gemini'): string {
  const a = settings.accounts[which]
  const missing: string[] = []
  if (!a.enabled) missing.push(`das Konto ${a.label}`)
  else if (!a.teams.includes('design')) missing.push(`das Konto ${a.label} für das Design-Team`)
  if (!chromeFor(settings, 'design')) missing.push('die Chrome-Erweiterung für das Design-Team')
  return missing.length ? `Dafür fehlt ${missing.join(' und ')}. Das schaltest du unter Verbindungen an.` : ''
}
