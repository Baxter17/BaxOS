import type { TeamId } from './types'

/*
 * Skills importieren: aus einer ZIP-Datei, einer einzelnen Markdown-Datei (SKILL.md) oder einem GitHub-Repo.
 * Erst entsteht eine Vorschau (was gefunden wurde), dann übernimmst du die gewählten Skills in die Teams.
 */

/** Ein gefundener Skill in der Quelle. */
export interface SkillImportItem {
  /** Kennung im Import: Ordner der SKILL.md in der Quelle, '' = oberste Ebene. */
  id: string
  /** Ordner in der Quelle, zum Anzeigen ('' = oberste Ebene). */
  path: string
  name: string
  slug: string
  description: string
  /** Weitere Dateien neben der SKILL.md, relativ zum Skill-Ordner (höchstens 200 genannt). */
  files: string[]
  /** Anzahl weiterer Dateien. */
  fileCount: number
  /** Größe aller Dateien in Byte, SKILL.md eingeschlossen. */
  bytes: number
  /** Dateien mit ausführbarem Code (Skripte). */
  scripts: string[]
  /** Hinweise, je ein Satz. */
  notes: string[]
  /** Grund, warum der Skill nicht übernommen werden kann. Dann ist er nicht wählbar. */
  invalid?: string
}

export interface SkillImportPreview {
  id: string
  /** Woher: Dateiname oder github.com/owner/repo. */
  source: string
  kind: 'zip' | 'datei' | 'github'
  items: SkillImportItem[]
  /** Hinweise zur ganzen Quelle, je ein Satz. */
  notes: string[]
}

/** Auswahl beim Übernehmen: welcher Skill in welches Team. */
export interface SkillImportPick {
  id: string
  team: TeamId
}

export interface SkillImportResult {
  installed: { team: TeamId; name: string; slug: string; version: string; updated: boolean; unchanged: boolean; files: number }[]
  errors: string[]
}

/** Antwort beim Laden einer Quelle: Vorschau, Fehlersatz oder null (Auswahl abgebrochen). */
export type SkillImportLoad = SkillImportPreview | { error: string } | null

export interface SkillImportApi {
  /** Dateiauswahl: ZIP-Archiv oder Markdown-Datei. */
  skillImportPick(kind: 'zip' | 'datei'): Promise<SkillImportLoad>
  /** GitHub: owner/repo oder Adresse, auch mit /tree/<branch>/<ordner>. */
  skillImportGithub(input: string): Promise<SkillImportLoad>
  /** Hineingezogene Datei (.zip oder .md). */
  skillImportFile(file: File): Promise<SkillImportLoad>
  /** Anleitung eines gefundenen Skills, für die Vorschau. */
  skillImportBody(previewId: string, itemId: string): Promise<string>
  skillImportInstall(previewId: string, picks: SkillImportPick[]): Promise<SkillImportResult | { error: string }>
  skillImportCancel(previewId: string): Promise<void>
}
