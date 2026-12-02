import type { TeamId } from './types'

/*
 * PROJEKTWISSEN: was BaxOS vom Projekt kennt (CLAUDE.md, .claude/rules, skills, agents, commands)
 * und welche Skills als „Standard“ bei jeder Aufgabe gelten. Daten fürs Fenster, Logik in src/main/projektwissen.ts.
 */

/** Ein Skill, Befehl oder Agent aus .claude des Projekts. Name und Beschreibung aus der Datei, sonst nichts. */
export interface ProjektEintrag {
  name: string
  description: string
  /** Nur Skills: Standard für dieses Projekt, gilt bei jeder Aufgabe ohne /name. */
  standard?: boolean
  /** Nur Skills: nicht für /name gedacht (user-invocable: false), der Agent ruft ihn selbst auf. */
  hidden?: boolean
}

/** Stand des letzten Starts im Projekt: was das SDK tatsächlich geladen hat. */
export interface ProjektProbe {
  at: string
  skills: number
  agents: number
  commands: number
  /** Namen der MCP-Server der Sitzung (die von BaxOS, nie die aus .mcp.json). */
  mcp: string[]
  /** Woher: ein Lauf des Ausführers oder „Prüfen“ in Verbindungen. */
  quelle: 'lauf' | 'pruefen'
}

export interface ProjektWissen {
  projectId: string
  name: string
  path: string
  claudeMd: boolean
  agentsMd: boolean
  /** Dateien unter .claude/rules. */
  rules: number
  skills: ProjektEintrag[]
  commands: ProjektEintrag[]
  agents: ProjektEintrag[]
  /** Hook-Ereignisse in .claude/settings.json (UserPromptSubmit, Stop …). */
  hooks: string[]
  /** Server aus .mcp.json: BaxOS lädt sie nicht. */
  mcpIgnored: string[]
  /** Einwilligung „Projekt-Hooks ausführen“. */
  hooksOn: boolean
  probe?: ProjektProbe
}

/** Skills, die im Chat eines Teams zusätzlich zu den BaxOS-Skills angeboten werden. */
export interface TeamProjektSkills {
  project: string
  skills: ProjektEintrag[]
  commands: ProjektEintrag[]
}

export interface ProjektWissenApi {
  /** Alle verbundenen Projekte mit dem, was in ihrem .claude-Ordner liegt. */
  projektWissen(): Promise<ProjektWissen[]>
  /** Projekt-Skills und -Befehle für das Eingabefeld eines Teams, null ohne Projekt. */
  projektSkills(team: TeamId): Promise<TeamProjektSkills | null>
  /** „Projekt-Hooks ausführen“ an oder aus. */
  projektHooks(projectId: string, on: boolean): Promise<void>
  /** Startet das SDK im Projekt ohne Modellaufruf und zählt, was es lädt. Fehlertext oder leer. */
  projektPruefen(projectId: string): Promise<string>
  /** Standard-Skill eines Teams (BaxOS-Skill) oder eines Projekts (Projekt-Skill) an oder aus. */
  setStandardSkill(target: { team: TeamId; slug: string } | { projectId: string; name: string }, on: boolean): Promise<void>
  /** Einwilligung, Standard-Skills oder Zählung haben sich geändert. */
  onProjektWissenChanged(cb: () => void): () => void
}
