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
  role: 'user' | 'assistant' | 'error'
  text: string
  at: string
}

export interface UsageEntry {
  at: string
  team: TeamId
  model: string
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
  | { team: TeamId; type: 'done'; message: ChatMessage }
  | { team: TeamId; type: 'error'; message: ChatMessage }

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
}

/** Nachrichten zwischen Main-Prozess und Agent-Worker. */
export type WorkerRequest =
  | { type: 'run'; prompt: string; model: string; systemPrompt: string; cwd: string; vaultDir: string; sessionId?: string }
  | { type: 'cancel' }

export type WorkerEvent =
  | { type: 'delta'; text: string }
  | { type: 'done'; text: string; sessionId: string; usage: Omit<UsageEntry, 'at' | 'team'>[] }
  | { type: 'error'; message: string }
