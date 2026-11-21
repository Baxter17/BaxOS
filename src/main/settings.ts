import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import type { ConnectorInfo, TeamId } from '../shared/types'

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
}

export interface Settings {
  models: { orchestrator: string; executorDefault: string; executorHeavy: string; analyzer: string }
  connectors: Record<string, ConnectorConfig>
}

const READ_ONLY = '^(get|list|search|read|find|fetch|describe|query|show|view|insights?)([_A-Z-]|$)|_(get|list|search|read|insights)($|_)'

export const DEFAULT_SETTINGS: Settings = {
  models: { orchestrator: 'claude-fable-5-2', executorDefault: 'sonnet', executorHeavy: 'opus', analyzer: 'haiku' },
  connectors: {
    'meta-ads': {
      label: 'Meta Ads',
      enabled: false,
      teams: ['marketing'],
      kind: 'mcp',
      mcp: { type: 'http', url: 'https://mcp.facebook.com/ads', headers: { Authorization: 'Bearer $META_ADS_TOKEN' } },
      autoAllow: READ_ONLY,
      hint: 'Offizieller Ads-MCP-Server von Meta. Zugangstoken als Umgebungsvariable META_ADS_TOKEN setzen, dann enabled auf true.'
    },
    lexware: {
      label: 'Lexware Office',
      enabled: false,
      teams: 'alle',
      kind: 'mcp',
      mcp: { command: 'npx', args: ['-y', '@lazyants/lexware-mcp-server'], env: { LEXWARE_API_TOKEN: '$LEXWARE_API_TOKEN' } },
      autoAllow: READ_ONLY,
      hint: 'Lexware hat keinen eigenen MCP-Server. Voreingestellt ist ein inoffizielles Community-Paket, bitte vor dem Aktivieren prüfen. API-Token als Umgebungsvariable LEXWARE_API_TOKEN setzen.'
    },
    motion: {
      label: 'Bild- und Videogenerierung',
      enabled: false,
      teams: ['marketing', 'design', 'content'],
      kind: 'mcp',
      mcp: { type: 'http', url: '$MOTION_MCP_URL', headers: { Authorization: 'Bearer $MOTION_MCP_TOKEN' } },
      autoAllow: READ_ONLY,
      hint: 'MCP-Server eines Generierungsdienstes für das Motion-Board. Adresse und Token als Umgebungsvariablen MOTION_MCP_URL und MOTION_MCP_TOKEN setzen. Jede Generierung fragt vorher im Master nach.'
    },
    chrome: {
      label: 'Chrome-Erweiterung',
      enabled: false,
      teams: 'alle',
      kind: 'chrome',
      autoAllow: '^(tabs_context|read_page|get_page_text|find|read_console_messages|read_network_requests)',
      hint: 'Nutzt die Claude-Erweiterung in deinem Chrome. Erweiterung installieren und in Chrome anmelden, dann enabled auf true.'
    }
  }
}

export function loadSettings(file: string): Settings {
  let stored: Partial<Settings> = {}
  if (existsSync(file)) {
    try {
      stored = JSON.parse(readFileSync(file, 'utf8')) as Partial<Settings>
    } catch {
      return DEFAULT_SETTINGS
    }
  }
  const merged: Settings = { models: { ...DEFAULT_SETTINGS.models, ...stored.models }, connectors: { ...DEFAULT_SETTINGS.connectors } }
  for (const [id, c] of Object.entries(stored.connectors ?? {})) merged.connectors[id] = { ...DEFAULT_SETTINGS.connectors[id], ...c }
  // Neue Standardwerte (z. B. neue Verbindungen) in die Datei nachtragen, eigene Einträge bleiben.
  const text = JSON.stringify(merged, null, 2)
  if (!existsSync(file) || readFileSync(file, 'utf8') !== text) writeFileSync(file, text, 'utf8')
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
  /** Aktivierte Verbindungen, denen eine Umgebungsvariable fehlt. Sie werden übersprungen. */
  skipped: string[]
}

/** Übersetzt die aktivierten Verbindungen eines Teams in Optionen für den Agent-Lauf. */
export function connectorsFor(settings: Settings, team: TeamId, env: NodeJS.ProcessEnv): ResolvedConnectors {
  const out: ResolvedConnectors = { labels: [], mcpServers: {}, extraArgs: {}, autoAllow: '', skipped: [] }
  const patterns: string[] = []
  for (const [id, c] of Object.entries(settings.connectors)) {
    if (!c.enabled || (c.teams !== 'alle' && !c.teams.includes(team))) continue
    if (c.kind === 'chrome') out.extraArgs.chrome = null
    else if (c.mcp) {
      const missing: string[] = []
      const mcp = resolveEnv(c.mcp, env, missing) as Record<string, unknown>
      if (missing.length) {
        out.skipped.push(`${c.label} (fehlt: ${missing.join(', ')})`)
        continue
      }
      out.mcpServers[id] = mcp
    } else continue
    out.labels.push(c.label)
    if (c.autoAllow) patterns.push(`(?:${c.autoAllow})`)
  }
  out.autoAllow = patterns.join('|')
  return out
}

export function connectorInfos(settings: Settings): ConnectorInfo[] {
  return Object.entries(settings.connectors).map(([id, c]) => ({ id, label: c.label, enabled: c.enabled, teams: c.teams === 'alle' ? 'alle Teams' : c.teams.join(', '), hint: c.hint }))
}
