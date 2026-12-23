import type { Project, TeamId } from '../shared/types'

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
  '- Du arbeitest am Roblox-Spiel (Luau). Ist die Verbindung „Roblox Studio“ an, liest du dort Skripte, Spielbaum, Konsole und Screenshots ohne Rückfrage. Änderungen in Studio (multi_edit, execute_luau, save_place, Assets einfügen, Generieren) fragen Thomas; veröffentlichen tust du nie ohne seine Freigabe.',
  '- Was im Repo liegen soll, schreibst du als Datei im Arbeitsordner und committest es. Änderungen nur in Studio gehen nicht nach GitHub.'
].join('\n')

/** Darf Arbeit dieses Teams in dieses Repo? Roblox nur in ROBLOX_REPO, andere Teams ohne Einschränkung hier. */
export const repoErlaubt = (team: TeamId, repo?: string): boolean => team !== ROBLOX_TEAM || gleich(repo, ROBLOX_REPO)

/** Liefert BaxOS das Ergebnis selbst aus, ohne Klick auf „Ergebnis prüfen“? */
export const liefertSelbst = (team: TeamId, p: Pick<Project, 'repo' | 'ablage'> | null | undefined): boolean => team === ROBLOX_TEAM && !!p && !p.ablage && repoErlaubt(team, p.repo)
