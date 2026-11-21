import type { Category, Task, TeamId } from '../../shared/types'

/*
 * Alltagssprache für die Oberfläche. Gespeicherte Werte (who „Fable“, „Haiku“, „Kritik“) bleiben,
 * wie sie sind; angezeigt wird, was die Rolle tut. Modellnamen und Technik wandern in „Details“.
 */

/** Sichtbarer Absender einer Chat-Meldung. */
export const ROLE_NAME: Record<string, string> = { Fable: 'Plan', Haiku: 'Prüfung', Kritik: 'Kritik', Master: 'Master', Analyzer: 'Prüfung', Sonnet: 'Ausführung', Opus: 'Ausführung' }

export function roleName(role: 'user' | 'assistant' | 'error' | 'note', who?: string): string {
  if (role === 'user') return 'Du'
  if (role === 'error') return 'Fehler'
  if (who) return ROLE_NAME[who] ?? who
  return 'Ausführung'
}

/** Trennt technische Angaben (Stufe, Modell, Branch) vom Satz für den Menschen. */
export function splitDetails(text: string): { main: string; details: string[] } {
  const details: string[] = []
  let main = text
  // „Plan steht (Stufe M, Modell sonnet).“ und „gestartet, ohne neuen Plan (Modell sonnet, von dir gewählt).“
  main = main.replace(/\s*\(((?:Stufe|Modell)\b[^)]*)\)/g, (_m, inner: string) => {
    for (const part of inner.split(/,\s*/)) if (part.trim()) details.push(part.trim())
    return ''
  })
  const branch = /^Arbeits-Branch (\S+) im Projekt (.+?)\.?$/.exec(main.trim())
  if (branch) {
    details.push(`Branch ${branch[1]}`)
    main = `Arbeitet auf einem eigenen Stand im Projekt ${branch[2]}.`
  }
  const retry = /^Neuer Versuch mit (\S+?)\.?$/.exec(main.trim())
  if (retry) {
    details.push(`Modell ${retry[1]}`)
    main = 'Neuer Versuch mit einem anderen Modell.'
  }
  main = main.replace(/\bAkzeptanzkriterien\b/g, 'Prüfpunkte')
  return { main, details }
}

/** Fehler, die auf eine fehlende Claude-Anmeldung zeigen. */
export function isLoginError(text: string): boolean {
  return /authenticat|not logged in|claude (auth )?login|\/login|credential|invalid api key|oauth token|unauthori[sz]ed|nicht angemeldet/i.test(text)
}

/** Schritt, an dem eine gescheiterte Aufgabe hängen blieb (0 Plan, 1 Ausführung, 2 Prüfung), sonst null. */
export function failedStep(task: Task): number | null {
  if (task.status !== 'fehler') return null
  // Liefert die Pipeline den Schritt selbst, gilt ihre Angabe.
  const given = (task as Task & { failedStep?: unknown }).failedStep
  if (typeof given === 'number' && given >= 0 && given <= 3) return given
  if (given === 'planung' || given === 'plan') return 0
  if (given === 'ausfuehrung') return 1
  if (given === 'pruefung') return 2
  if (!task.plan) return 0
  if (task.verdict || task.result !== undefined) return 2
  return 1
}

/** Kategorie im Board, die zu einem Team passt. */
export const TEAM_CATEGORY: Partial<Record<TeamId, Category>> = { coding: 'Coding', design: 'UI-Design', marketing: 'Marketing', content: 'Content' }

/** Einordnung aus dem Team übernehmen, wenn sonst keine bestimmt ist. */
export function categoryFromTeam(card: { review: boolean; category: Category; team?: TeamId }): Category | null {
  if (!card.review || !card.team || card.category !== 'Sonstiges') return null
  return TEAM_CATEGORY[card.team] ?? null
}

/** Texte für Verbindungen ohne Technikwörter. Schlüssel: ID der Verbindung. */
export const CONNECTOR_HINT: Record<string, string> = {
  'meta-ads': 'Anzeigen bei Meta lesen und vorbereiten, über den offiziellen Dienst von Meta. Trag dein Zugangstoken ein und schalte die Verbindung an.',
  lexware: 'Belege und Rechnungen in Lexware Office lesen. Lexware bietet dafür keinen eigenen Dienst, voreingestellt ist ein inoffizielles Zusatzpaket aus der Community: bitte vor dem Einschalten prüfen. Den API-Schlüssel erstellst du in Lexware Office unter den öffentlichen Schnittstellen.',
  motion: 'Dienst für Bild- und Videogenerierung, den das Motion-Board nutzt, zum Beispiel Higgsfield. Trag Adresse und Token des Dienstes ein. Jede Generierung fragt vorher im Master nach.',
  chrome: 'Die Teams nutzen die Claude-Erweiterung in deinem Chrome, mit deinen Anmeldungen. Erweiterung installieren und in Chrome anmelden, dann hier anschalten. Konten und Bilder im Browser hängen daran.',
  github: 'Issues, Pull Requests und Reviews auf GitHub lesen und vorbereiten. Nutzt dasselbe Token wie die Projekte oben. Die Adresse des Dienstes ist nicht gegen GitHub geprüft.'
}
