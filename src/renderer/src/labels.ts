import type { Category, Task, TeamId } from '../../shared/types'

/*
 * Alltagssprache für die Oberfläche. Gespeicherte Werte (who „Fable“, „Haiku“, „Kritik“) bleiben,
 * wie sie sind; angezeigt wird, was die Rolle tut. Modellnamen und Technik wandern in „Details“.
 */

/** Sichtbarer Absender einer Chat-Meldung. */
export const ROLE_NAME: Record<string, string> = { Planer: 'Plan', Fable: 'Plan', Haiku: 'Prüfung', Kritik: 'Kritik', Master: 'Master', Analyzer: 'Prüfung', Sonnet: 'Ausführung', Opus: 'Ausführung' }

export function roleName(role: 'user' | 'assistant' | 'error' | 'note', who?: string): string {
  if (role === 'user') return 'Du'
  if (role === 'error') return 'Fehler'
  if (who) return ROLE_NAME[who] ?? who
  return 'Ausführung'
}

/** EINE STIMME: Im Chat spricht das Team. Seine inneren Rollen stehen nicht als Absender da, nur echte andere (Blender, ein anderes Team). */
const INNEN = new Set(['Plan', 'Prüfung', 'Kritik', 'Kritiker', 'Master', 'BaxOS', 'Ausführung'])
export function absender(team: string, role: 'user' | 'assistant' | 'error' | 'note', who?: string): string {
  const name = roleName(role, who)
  return INNEN.has(name) ? team : name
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
  // „Plan steht. Geprüft wird: …“: Im Verlauf genügt „Plan steht.“, die Prüfpunkte stehen in der Leiste und unter Details.
  const plan = /^(Plan steht\.)\s*Geprüft wird:\s*\n([\s\S]*)$/.exec(main.trim())
  if (plan) {
    main = plan[1]
    const lines = plan[2].split('\n').map((l) => l.trim()).filter(Boolean)
    const points = lines.filter((l) => l.startsWith('•')).map((l) => l.replace(/^•\s*/, ''))
    if (points.length) details.push(`Geprüft wird: ${points.join('; ')}`)
    for (const l of lines) if (!l.startsWith('•')) details.push(l.replace(/\.$/, ''))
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
  const given = task.failedStep
  if (given === 'planung') return 0
  if (given === 'ausfuehrung') return 1
  if (given === 'pruefung' || given === 'kritik') return 2
  if (given === 'freigabe') return 3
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

/** Texte für Verbindungen ohne Technikwörter, als Tooltip am Namen. Schlüssel: ID der Verbindung. */
export const CONNECTOR_HINT: Record<string, string> = {
  'meta-ads': 'Anzeigen bei Meta lesen und vorbereiten, über den offiziellen Dienst von Meta.',
  lexware: 'Belege und Rechnungen in Lexware Office lesen. Den API-Schlüssel erstellst du in Lexware Office unter den öffentlichen Schnittstellen.',
  motion: 'Dienst für Bild- und Videogenerierung im Motion-Board, zum Beispiel Higgsfield. Jede Generierung fragt vorher im Master nach.',
  chrome: 'Die Teams nutzen die Claude-Erweiterung in deinem Chrome mit deinen Anmeldungen. Erweiterung installieren, in Chrome anmelden, dann hier anschalten.',
  github: 'Issues, Pull Requests und Reviews lesen und vorbereiten, mit demselben Token wie die Projekte. Die Adresse des Dienstes ist nicht gegen GitHub geprüft.'
}

/** Warnungen, die sichtbar bleiben, weil ein Übersehen schadet. */
export const CONNECTOR_WARN: Record<string, string> = {
  lexware: 'Läuft über ein inoffizielles Zusatzpaket aus der Community. Prüf es vor dem Einschalten.'
}

// ── Ablauf einer Aufgabe ────────────────────────────────────────────────────

export type StepState = 'done' | 'now' | 'wait' | 'failed' | 'stopped' | 'open'

export interface StepView {
  label: string
  state: StepState
  /** Kurzer Zusatz zum Schritt, z. B. „wartet auf dich: Budget“. */
  note?: string
}

const RUNNING_AT: Partial<Record<Task['status'], number>> = { planung: 0, ausfuehrung: 1, nachbessern: 1, pruefung: 2, wartet: 2, eskaliert: 2, cloud: 1 }

/** true, wenn für diese Aufgabe Kritiker laufen oder gelaufen sind. */
export const hasCritics = (t: Task): boolean => !!(t.critiques?.length || t.plan?.kritiker?.length)

/**
 * Vier Schritte für die Anzeige: Plan, Ausführung, Prüfung (mit Kritik), dann „Prüfung bestanden“, bis
 * Thomas selbst freigibt, erst danach „Freigegeben“. Pausen, Neustarts und Fehler markieren den Schritt, in dem
 * die Aufgabe steht, statt einen falschen Schritt hervorzuheben.
 */
export function taskSteps(t: Task): StepView[] {
  const labels = ['Plan', 'Ausführung', hasCritics(t) ? 'Prüfung und Kritik' : 'Prüfung', t.approval === 'nutzer' ? 'Freigegeben' : t.status === 'freigegeben' ? 'Prüfung bestanden' : 'Abschluss']
  const failed = failedStep(t)
  if (t.status === 'freigegeben' && t.unchecked) {
    // Von Thomas übernommen, ohne dass die Prüfung bestanden war (etwa nach erreichter Kostengrenze).
    const noResult = !t.result?.trim() && !t.outputs?.length
    return [
      { label: labels[0], state: 'done' },
      noResult ? { label: labels[1], state: 'stopped', note: 'ohne Ergebnis angehalten' } : { label: labels[1], state: 'done' },
      { label: labels[2], state: 'stopped', note: 'nicht bestanden oder übersprungen' },
      { label: 'Von dir übernommen', state: 'done' }
    ]
  }
  if (t.status === 'freigegeben') {
    // Eine Freigabe durch Thomas gibt es nur bei Projekt-Aufgaben (Master „Ergebnis prüfen“), sonst endet der Ablauf mit der Prüfung.
    return labels.map((label, i) => (i < 3 || t.approval === 'nutzer' || !t.workspace ? { label, state: 'done' } : { label, state: 'wait', note: 'Freigabe durch dich offen' }))
  }
  // Wartet die Aufgabe mitten in der Ausführung (etwa auf eine Freigabe), steht sie in Schritt 2, nicht in der Prüfung.
  const pausedAt = t.paused && t.result === undefined && !t.verdict ? 1 : undefined
  // ANHALTEN: Eine angehaltene Aufgabe steht in dem Schritt, in dem sie anhielt.
  const haltAt = t.status === 'angehalten' && t.halt ? { planung: 0, ausfuehrung: 1, pruefung: 2, kritik: 2, freigabe: 3 }[t.halt.step] : undefined
  const at = failed ?? pausedAt ?? haltAt ?? RUNNING_AT[t.status] ?? -1
  return labels.map((label, i): StepView => {
    if (at < 0) return { label, state: 'open' }
    if (i < at) return { label, state: 'done' }
    if (i > at) return { label, state: 'open' }
    if (t.status === 'angehalten') return { label, state: 'wait', note: 'angehalten, wartet auf „Fortsetzen“' }
    if (t.interrupted) return { label, state: 'stopped', note: t.halt ? 'durch Neustart unterbrochen, fortsetzbar' : 'durch Neustart beendet' }
    if (failed !== null) return { label, state: 'failed', note: t.failedStep === 'kritik' ? 'gescheitert in der Kritik' : 'gescheitert' }
    if (t.paused) return { label, state: 'wait', note: /^wartet/i.test(t.paused.reason) ? t.paused.reason : `wartet auf dich: ${t.paused.reason}` }
    if (t.status === 'wartet' || t.status === 'eskaliert') return { label, state: 'wait', note: 'wartet auf dich' }
    if (t.status === 'cloud') return { label, state: 'now', note: 'in der Cloud' }
    if (t.status === 'nachbessern') return { label, state: 'now', note: `Nachbesserung, Versuch ${Math.max(1, t.attempts)}` }
    return { label, state: 'now' }
  })
}

/** Verbrauch der Aufgabe nach dem Wert, an dem die Bremse hängt: Kosten, wenn es sie gibt, sonst Token. */
export function budgetUse(t: Task): { share: number; text: string; detail: string } {
  const money = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const num = new Intl.NumberFormat('de-DE')
  if (typeof t.budgetUsd === 'number' && t.budgetUsd > 0) {
    const share = Math.min(100, Math.round(((t.costUsd ?? 0) / t.budgetUsd) * 100))
    return { share, text: `${share} % des Budgets dieser Aufgabe`, detail: `${money.format(t.costUsd ?? 0)} von ${money.format(t.budgetUsd)} · ${num.format(t.tokens)} Token` }
  }
  const share = Math.min(100, Math.round((t.tokens / Math.max(1, t.budget)) * 100))
  return { share, text: `${share} % des Budgets dieser Aufgabe`, detail: `${num.format(t.tokens)} von ${num.format(t.budget)} Token` }
}

// ── Fehlertexte ─────────────────────────────────────────────────────────────

const ERROR_CODES: [RegExp, string][] = [
  [/'origin' does not appear to be a git repository|Could not read from remote repository|No configured push destination/i, 'Das Projekt hat kein erreichbares Repo bei GitHub. Prüf unter Verbindungen, ob es mit GitHub verbunden ist.'],
  [/Authentication failed|Permission denied \(publickey\)|returned error: 403|Bad credentials/i, 'GitHub hat den Zugriff abgelehnt. Prüf das Token unter Verbindungen.'],
  [/error_max_turns/, 'Die Aufgabe brauchte mehr Schritte als erlaubt. Teile sie in kleinere Aufträge auf oder versuch es erneut.'],
  [/error_max_budget_usd/, 'Das Kostenbudget für diesen Lauf ist aufgebraucht.'],
  [/error_during_execution/, 'Beim Ausführen ist ein Fehler aufgetreten. Versuch es noch einmal.'],
  [/error_max_structured_output_retries/, 'Das Modell hat keine brauchbare Antwort geliefert. Versuch es noch einmal.'],
  [/overloaded|\b529\b/i, 'Claude ist gerade überlastet. Versuch es in ein paar Minuten noch einmal.'],
  [/rate.?limit|\b429\b/i, 'Das Nutzungslimit bei Claude ist gerade erreicht. Versuch es später noch einmal.'],
  [/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|network|fetch failed/i, 'Claude ist gerade nicht erreichbar. Prüf die Internetverbindung.'],
  [/process exited with code|exited unexpectedly|spawn .* ENOENT/i, 'Claude Code wurde unerwartet beendet. Versuch es noch einmal.']
]

/** Klartext für technische Fehlermeldungen; die Kennung kommt in die Details. Unbekanntes bleibt, wie es ist. */
export function explainError(text: string): { main: string; details: string } {
  for (const [re, plain] of ERROR_CODES) if (re.test(text)) return { main: plain, details: text }
  return { main: text, details: '' }
}

/** Ersetzt in einem mehrzeiligen Text (z. B. Master-Eintrag) jede technische Zeile durch Klartext. */
export function explainLines(text: string): { main: string; details: string } {
  const details: string[] = []
  const main = text
    .split('\n')
    .map((l) => {
      const e = explainError(l)
      if (e.details) details.push(e.details)
      return e.main
    })
    .join('\n')
  return { main, details: details.join('\n') }
}

export { MODEL_ALIASES, validModel } from '../../shared/models'
