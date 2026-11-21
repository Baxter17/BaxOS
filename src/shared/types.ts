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

export type Role = 'orchestrator' | 'executor' | 'analyzer' | 'consolidator' | 'categorizer'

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
  workflowId?: string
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

export const CATEGORIES = ['UI-Design', 'Content', 'Marketing', 'Motion', 'Coding', 'Sonstiges'] as const
export type Category = (typeof CATEGORIES)[number]

export interface Card {
  id: string
  kind: 'image' | 'url' | 'text' | 'artifact'
  title: string
  note: string
  category: Category
  tags: string[]
  source: 'drop' | 'paste' | 'url' | 'chat' | 'agent' | 'claude'
  team?: TeamId
  url?: string
  text?: string
  /** Dateiname im Asset-Ordner (Bilder). */
  asset?: string
  artifactId?: string
  /** true = Kategorie ist unsicher und sollte von Thomas geprüft werden. */
  review: boolean
  createdAt: string
  archived?: boolean
}

export type ArtifactKind = 'html' | 'markdown' | 'text'

export interface Artifact {
  id: string
  title: string
  kind: ArtifactKind
  team?: TeamId
  cardId: string
  versions: { n: number; file: string; at: string }[]
}

export interface ArtifactView {
  artifact: Artifact
  version: number
  content: string
}

export interface SkillInfo {
  team: TeamId
  name: string
  slug: string
  description: string
  version: string
  updated: string
  versions: string[]
  derivedFrom?: string
}

export interface Workflow {
  id: string
  name: string
  team: TeamId
  auftrag: string
  kriterien: string[]
  komplexitaet: Plan['komplexitaet']
  modell: Plan['modell']
  runs: number
  createdAt: string
}

export interface Suggestion {
  id: string
  /** skill = Skill eines anderen Teams übernehmen, skill-neu = neuer Skill aus Lernmaterial, notiz = Gedächtnis-Notiz verknüpfen. */
  kind: 'skill' | 'skill-neu' | 'notiz'
  title: string
  fromTeam: TeamId | 'lernen'
  toTeam: TeamId
  why: string
  ref: string
  payload?: { description: string; body: string }
  status: 'offen' | 'angenommen' | 'abgelehnt'
  at: string
}

export interface MotionNode {
  id: string
  type: 'referenz' | 'prompt' | 'generierung' | 'ergebnis'
  x: number
  y: number
  data: { cardId?: string; label?: string; text?: string; art?: 'bild' | 'video'; format?: string; dauer?: number }
}

export interface MotionBoard {
  id: string
  name: string
  nodes: MotionNode[]
  edges: { id: string; source: string; target: string }[]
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
  team: TeamId | 'system'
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
  cards(query: string, category: string): Promise<Card[]>
  addText(title: string, text: string, source: Card['source'], team?: TeamId): Promise<Card>
  addUrl(url: string): Promise<Card | null>
  addImage(name: string, data: ArrayBuffer, source: Card['source']): Promise<Card | null>
  updateCard(id: string, patch: Partial<Pick<Card, 'title' | 'note' | 'category' | 'tags'>>): Promise<void>
  removeCard(id: string): Promise<void>
  artifact(id: string, version?: number): Promise<ArtifactView | null>
  onBoardChanged(cb: (openedCardId?: string) => void): () => void
  skills(): Promise<SkillInfo[]>
  skillBody(team: TeamId, slug: string, version?: string): Promise<string>
  skillRollback(team: TeamId, slug: string, version: string): Promise<void>
  workflows(): Promise<Workflow[]>
  saveWorkflow(team: TeamId, name: string): Promise<Workflow | null>
  runWorkflow(id: string, team: TeamId, input: string): Promise<string>
  removeWorkflow(id: string): Promise<void>
  suggestions(): Promise<Suggestion[]>
  decideSuggestion(id: string, accept: boolean): Promise<void>
  onLibraryChanged(cb: () => void): () => void
  learnText(team: TeamId | 'shared', title: string, text: string): Promise<string>
  learnFile(team: TeamId | 'shared'): Promise<string>
  onLearnStatus(cb: (status: string) => void): () => void
  motion(): Promise<MotionBoard[]>
  saveMotion(board: MotionBoard): Promise<void>
  removeMotion(id: string): Promise<void>
  runMotion(id: string, team: TeamId): Promise<string>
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
  /** true = der Lauf bekommt die BaxOS-Werkzeuge für Board und Artifacts. */
  boardTools?: boolean
  extraDirs?: string[]
}

export type WorkerRequest = RunRequest | { type: 'cancel' } | { type: 'permission-reply'; permId: string; allow: boolean } | { type: 'rpc-reply'; rpcId: string; result: string }

export type WorkerEvent =
  | { type: 'delta'; runId: string; text: string }
  | { type: 'permission'; runId: string; permId: string; tool: string; input: string }
  | { type: 'rpc'; runId: string; rpcId: string; method: string; params: Record<string, unknown> }
  | { type: 'done'; runId: string; text: string; sessionId: string; usage: Omit<UsageEntry, 'at' | 'team' | 'role'>[] }
  | { type: 'error'; runId: string; message: string }
