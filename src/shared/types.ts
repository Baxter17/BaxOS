export type TeamId = 'coding' | 'design' | 'marketing' | 'content'

export interface TeamDef {
  id: TeamId
  name: string
  colorVar: string
  focus: string
}

export const TEAMS: TeamDef[] = [
  { id: 'coding', name: 'Coding', colorVar: '--team-coding', focus: 'Softwareentwicklung, Code-Review, Architektur' },
  { id: 'design', name: 'Design', colorVar: '--team-design', focus: 'UI-Design, Design-Tokens, Layouts' },
  { id: 'marketing', name: 'Marketing', colorVar: '--team-marketing', focus: 'Kampagnen, Anzeigen, Positionierung' },
  { id: 'content', name: 'Content', colorVar: '--team-content', focus: 'Artikel, Social-Media-Texte, Redaktionsplan' }
]

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant' | 'error' | 'note'
  /** Anzeigename des Absenders, z. B. „Fable“ oder „Haiku“. */
  who?: string
  text: string
  at: string
}

export type Role = 'orchestrator' | 'executor' | 'analyzer' | 'consolidator'

export type TaskStatus = 'planung' | 'ausfuehrung' | 'pruefung' | 'nachbessern' | 'freigegeben' | 'wartet' | 'eskaliert' | 'verworfen' | 'fehler'

export interface Plan {
  rueckfrage?: string
  komplexitaet: 'S' | 'M' | 'L'
  modell: 'standard' | 'stark'
  kriterien: string[]
  auftrag: string
}

export interface Verdict {
  pass: boolean
  verletzt: string[]
  hinweise: string
}

export interface Task {
  id: string
  team: TeamId
  text: string
  status: TaskStatus
  plan?: Plan
  model?: string
  /** Anzahl der Ausführungen (1 = erster Versuch). */
  attempts: number
  result?: string
  verdict?: Verdict
  lastFingerprint?: string
  tokens: number
  budget: number
  createdAt: string
}

export type AttentionKind = 'rueckfrage' | 'eskalation' | 'budget' | 'freigabe' | 'fehler'

export interface AttentionItem {
  id: string
  team: TeamId
  taskId?: string
  kind: AttentionKind
  title: string
  detail: string
  actions: { id: string; label: string; primary?: boolean }[]
  at: string
  resolved?: string
}

export interface GraphData {
  nodes: { id: string; title: string; team: string; type: string; degree: number }[]
  edges: [string, string][]
}

export interface ConnectorInfo {
  id: string
  label: string
  enabled: boolean
  teams: string
  hint: string
}

export interface UsageEntry {
  at: string
  team: TeamId
  model: string
  role?: Role
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  costUsd: number
}

export interface UsageSummary {
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  costUsd: number
  runs: number
  byTeam: Record<string, { tokens: number; runs: number }>
}

export type AgentEvent =
  | { team: TeamId; type: 'delta'; text: string }
  | { team: TeamId; type: 'message'; message: ChatMessage }
  | { team: TeamId; type: 'task'; task: Task }
  | { team: TeamId; type: 'idle' }

export interface NoteMeta {
  id: string
  title: string
  type: string
  team: string
  tags: string[]
  links: string[]
  excerpt: string
}

export interface Note extends NoteMeta {
  body: string
  backlinks: string[]
}

export interface BaxApi {
  platform: string
  history(team: TeamId): Promise<ChatMessage[]>
  send(team: TeamId, text: string): Promise<void>
  cancel(team: TeamId): Promise<void>
  onAgentEvent(cb: (e: AgentEvent) => void): () => void
  usageToday(): Promise<UsageSummary>
  notes(query: string): Promise<NoteMeta[]>
  note(id: string): Promise<Note | null>
  onVaultChanged(cb: () => void): () => void
  openVault(): Promise<void>
  busy(): Promise<TeamId[]>
  task(team: TeamId): Promise<Task | null>
  attention(): Promise<AttentionItem[]>
  onAttention(cb: () => void): () => void
  resolveAttention(id: string, action: string): Promise<void>
  graph(): Promise<GraphData>
  connectors(): Promise<ConnectorInfo[]>
  openSettings(): Promise<void>
}

/** Nachrichten zwischen Main-Prozess und Agent-Worker. */
export interface RunRequest {
  type: 'run'
  runId: string
  model: string
  systemPrompt: string
  prompt: string
  /** Eingebaute Werkzeuge, z. B. Read, Glob, Grep. Leer = reine Textantwort. */
  tools: string[]
  cwd: string
  vaultDir: string
  sessionId?: string
  maxTurns: number
  stream: boolean
  mcpServers?: Record<string, unknown>
  extraArgs?: Record<string, string | null>
  /** Regex-Quelle: MCP-Werkzeuge mit passendem Namen laufen ohne Rückfrage. */
  autoAllow?: string
}

export type WorkerRequest = RunRequest | { type: 'cancel' } | { type: 'permission-reply'; permId: string; allow: boolean }

export type WorkerEvent =
  | { type: 'delta'; runId: string; text: string }
  | { type: 'permission'; runId: string; permId: string; tool: string; input: string }
  | { type: 'done'; runId: string; text: string; sessionId: string; usage: Omit<UsageEntry, 'at' | 'team' | 'role'>[] }
  | { type: 'error'; runId: string; message: string }
