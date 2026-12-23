import type { Project, TeamId } from '../shared/types'
import { ROBLOX_OHNE_RUECKFRAGE } from './settings'

/*
 * Das Team „Roblox“ arbeitet wie Coding, aber an genau einem Repo. Abweichend von Coding liefert BaxOS seine
 * Arbeit nach bestandener Prüfung selbst aus (Push und Pull Request, Entscheidung von Thomas, 2026-12-23),
 * nur in ROBLOX_REPO. Zusammenführen in main bleibt bei Thomas. Der Agent selbst pusht nie ohne Nachfrage (policy.ts).
 */

export const ROBLOX_TEAM = 'roblox' as const
export const ROBLOX_REPO = 'Baxter17/Clean-a-Haunted-Hotel'

const gleich = (a?: string, b?: string): boolean => !!a && !!b && a.toLowerCase() === b.toLowerCase()

/** Zusatzregeln für den Ausführer des Teams (fest je Team, der Prompt-Cache bleibt erhalten). */
export const ROBLOX_EXECUTOR_RULES = [
  '- Du arbeitest am Roblox-Spiel (Luau). Ist die Verbindung „Roblox Studio“ an, liest du dort Skripte, Spielbaum, Konsole und Screenshots, öffnest und schließt Places und startest und steuerst das Testspiel ohne Rückfrage. Änderungen in Studio (multi_edit, execute_luau, Assets einfügen, Generieren) können Thomas fragen; veröffentlichen tust du nie ohne seine Freigabe.',
  '- Vor close_place speicherst du mit save_place, wenn es ungespeicherte Änderungen gibt (auch von Hand in Studio). Im Zweifel speicherst du.',
  '- Hast du am Spiel etwas geändert, baust du zum Schluss die Spieldatei neu, auf dem Weg aus der CLAUDE.md des Projekts (bau/….rbxl). Thomas öffnet genau diese Datei mit „In Roblox Studio öffnen“ und testet damit. Ist sie jünger als dein letzter Bau, hat er sie in Studio gespeichert: Leg vorher eine Kopie daneben und sag es ihm. Klappt der Bau nicht, sagst du auch das.',
  '- Was im Repo liegen soll, schreibst du als Datei im Arbeitsordner und committest es. Änderungen nur in Studio gehen nicht nach GitHub.'
].join('\n')

/** Darf Arbeit dieses Teams in dieses Repo? Roblox nur in ROBLOX_REPO, andere Teams ohne Einschränkung hier. */
export const repoErlaubt = (team: TeamId, repo?: string): boolean => team !== ROBLOX_TEAM || gleich(repo, ROBLOX_REPO)

/** Liefert BaxOS das Ergebnis selbst aus, ohne Klick auf „Ergebnis prüfen“? */
export const liefertSelbst = (team: TeamId, p: Pick<Project, 'repo' | 'ablage'> | null | undefined): boolean => team === ROBLOX_TEAM && !!p && !p.ablage && repoErlaubt(team, p.repo)

const STUDIO = 'mcp__roblox-studio__'
const AENDERT_NICHTS = new RegExp(ROBLOX_OHNE_RUECKFRAGE)

/**
 * Je Lauf: Hat das Team in Roblox Studio seit dem letzten save_place etwas geändert? Dann wird close_place abgelehnt,
 * bis gespeichert ist. Jeder Versuch zählt als Änderung, ein Speichern erst, wenn save_place wirklich laufen darf.
 * shortcut: Änderungen von Hand in Studio sieht das nicht, dafür gilt die Regel im Prompt (ROBLOX_EXECUTOR_RULES).
 */
export class RobloxSpeicherstand {
  private ungespeichert = false

  /** Vor dem Aufruf. Liefert den Grund zum Ablehnen oder null. */
  vorher(tool: string): string | null {
    if (!tool.startsWith(STUDIO)) return null
    const name = tool.slice(STUDIO.length)
    if (name === 'close_place' && this.ungespeichert) return 'Erst mit save_place speichern: In Studio gibt es ungespeicherte Änderungen. Danach close_place erneut aufrufen.'
    if (name !== 'save_place' && !AENDERT_NICHTS.test(name)) this.ungespeichert = true
    return null
  }

  /** Der Aufruf darf laufen. */
  laeuft(tool: string): void {
    if (tool === `${STUDIO}save_place`) this.ungespeichert = false
  }
}
