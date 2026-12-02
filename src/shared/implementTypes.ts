/*
 * Typen für den Umsetzungs-Auftrag: ein freigegebenes Canvas-Element wird im Projekt umgesetzt, von BaxOS
 * geprüft und nach Einwilligung gepusht und zusammengeführt. Eigene Datei, damit types.ts nur wenige
 * Zeilen dafür braucht (BaxApi erweitert ImplementApi, Task und Project je ein Feld).
 */

/** Ein Prüfbefehl des Projekts: Programm und Argumente, im Ordner dir (relativ, '' = Projektwurzel). */
export interface CheckCommand {
  dir: string
  argv: string[]
}

/** Einstellungen eines Projekts für Umsetzungen. Fehlt das Feld am Projekt, wurde Thomas noch nicht gefragt. */
export interface ProjectImplement {
  /** true = nach bestandener Schranke selbst pushen und zusammenführen. Fehlt = noch nicht gefragt. */
  merge?: boolean
  /** Zielzweig. Fehlt er, gilt der Standard-Branch des Projekts. */
  target?: string
  /** Von Thomas gesetzte Prüfbefehle. Fehlen sie, gelten die erkannten. */
  checks?: CheckCommand[]
  /** Zeitpunkt der Entscheidung (ISO). */
  decidedAt?: string
}

/** Ergebnis eines Prüfbefehls, von BaxOS selbst gestartet. */
export interface CheckRun {
  label: string
  ok: boolean
  code: number
  /** Ende der Ausgabe, gekürzt. */
  tail: string
  ms: number
  /** true = nach der Frist abgebrochen. */
  timedOut?: boolean
}

/** Projektprüfung durch BaxOS nach der Ausführung, je Runde. keine = keine Prüfbefehle erkannt. */
export interface GateState {
  state: 'laeuft' | 'ok' | 'rot' | 'keine'
  round: number
  runs: CheckRun[]
  /** Befunde in Alltagssprache (Arbeitskopie, Commits, Befehle). */
  problems: string[]
  at: string
}

/**
 * Schritte nach bestandener Prüfung. Jeder Schritt ist wiederholbar ohne Doppelwirkung: Push ohne Zwang,
 * Pull Request wird bei Bedarf wiedergefunden, vor dem Zusammenführen wird nachgesehen, ob es schon geschah.
 */
export type ShipPhase = 'pruefen' | 'push' | 'pr' | 'warten' | 'zusammenfuehren' | 'fertig' | 'offen'

export interface ShipState {
  phase: ShipPhase
  /** Bei phase 'offen': der Schritt, an dem es hielt. Dort setzt „Nochmal versuchen“ an. */
  stoppedAt?: Exclude<ShipPhase, 'fertig' | 'offen'>
  /** Grund in Alltagssprache, wenn es hielt. */
  reason?: string
  /** Gepushter Stand (Commit). */
  sha?: string
  prUrl?: string
  prNumber?: number
  /** Beginn des Abwartens der GitHub-Prüfungen (ISO), für die Frist auch über einen Neustart. */
  waitSince?: string
  /** Letzter Stand der Prüfungen von GitHub. */
  checks?: { state: ChecksState; total: number; failed: string[]; pending: string[] }
  mergedSha?: string
  /** Aufräumen und Meldung nach dem Zusammenführen sind erledigt. */
  finished?: boolean
  at: string
  // ── LIEFERN: gemeinsamer Ablauf für „Freigeben“ und Umsetzungen (liefern.ts) ──
  /** Wie weit ausgeliefert wird: nur pushen, bis zum Pull Request oder bis zum Zusammenführen (Standard). */
  bis?: 'push' | 'pr' | 'merge'
  /** Wie oft der Ablauf nach einem neuen Stand auf GitHub von vorn begann (begrenzt). */
  runden?: number
  /** Art des Halts: Konflikt, rote Prüfungen, nicht committete Änderungen oder anderes. Daran hängen die Knöpfe. */
  art?: 'konflikt' | 'rot' | 'ungesichert' | 'offen'
  /** Dateien mit Konflikt oder rote Prüfungen, für den Auftrag an das Team. */
  dateien?: string[]
  /** Bei einem Konflikt: der Stand, mit dem er besteht (origin/main oder origin/<branch>). */
  gegen?: string
}

export type ChecksState = 'gruen' | 'rot' | 'laeuft' | 'keine'

/** Umsetzung an der Aufgabe. CANVAS' Sperre „erst Entwurf, dann Arbeit“ liest elements: diese Aufgaben gelten als freigegeben. */
export interface ImplementState {
  elements: { id: string; name: string }[]
  projectId: string
  /** Wahl beim Start: am Ende zusammenführen. Gilt nur, solange das Projekt noch einwilligt. */
  merge: boolean
  target: string
  gate?: GateState
  ship?: ShipState
  /** VS Code wurde für die Arbeitskopie geöffnet (oder fehlte). Nur einmal je Aufgabe. */
  editor?: 'geoeffnet' | 'fehlt'
}

/** Schritte für die rechte Leiste. */
export type FlowStepId = 'umsetzung' | 'projektpruefung' | 'pruefung' | 'push' | 'github' | 'zusammengefuehrt'
/** done, now, open, failed, wait wie in der Leiste; off = fällt weg (du führst selbst zusammen). */
export type FlowStepState = 'done' | 'now' | 'open' | 'failed' | 'wait' | 'off'
export interface FlowStep {
  id: FlowStepId
  label: string
  state: FlowStepState
  note?: string
}

/** Projekt zur Auswahl im Fenster für die Einwilligung. */
export interface ImplementProject {
  id: string
  name: string
  repo?: string
  /** Zielzweig, wie er gerade gilt. */
  target: string
  /** null = noch nicht gefragt. */
  merge: boolean | null
  /** Ohne GitHub-Repo oder Token geht nur „Nur umsetzen“. Dann steht hier der Grund. */
  mergeBlocked?: string
}

export interface ImplementOptions {
  elements: { id: string; name: string }[]
  projects: ImplementProject[]
  /** Fehler, der den Start verhindert (Element kein freigegebener Entwurf, kein Projekt). */
  error?: string
}

export interface ImplementRequest {
  elementIds: string[]
  projectId?: string
  /** Wahl im Fenster. Mit remember wird sie für das Projekt gemerkt. */
  merge?: boolean
  remember?: boolean
}

export interface ImplementResult {
  chatId?: string
  error?: string
  /** Fenster nötig: Projekt wählen oder Einwilligung geben. */
  ask?: boolean
}

/** Block „Umsetzung“ beim Projekt unter Verbindungen. */
export interface ImplementSettingsView {
  projectId: string
  merge: boolean | null
  target: string
  defaultBranch: string
  /** Gültige Prüfbefehle als Zeilen. */
  checks: string[]
  /** true = von dir gesetzt, false = erkannt. */
  custom: boolean
  /** Was BaxOS im Projekt erkennt. */
  detected: string[]
  mergeBlocked?: string
}

export interface ImplementSettingsPatch {
  merge?: boolean | null
  target?: string
  /** Zeilen mit Befehlen; null = wieder die erkannten nehmen. */
  checks?: string | null
}

export interface ImplementApi {
  implementOptions(elementIds: string[]): Promise<ImplementOptions>
  implement(req: ImplementRequest): Promise<ImplementResult>
  implementSettings(projectId: string): Promise<ImplementSettingsView | null>
  /** Gibt einen Fehlersatz zurück oder ''. */
  setImplementSettings(projectId: string, patch: ImplementSettingsPatch): Promise<string>
}
