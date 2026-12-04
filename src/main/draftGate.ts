import { join } from 'node:path'
import { isObject, readJson, writeJson } from './store'
import type { Plan, Task, TeamId } from '../shared/types'

/*
 * Erst Entwurf, dann Arbeit. Hier liegen: die Erkennung ohne Modell, ob eine Aufgabe Oberfläche baut
 * (Netz, falls Fable das Planfeld nicht setzt), der Stand je Aufgabe (Entwurf freigegeben, Ausnahme
 * „Ohne Entwurf“) und die festen Prompt-Bausteine. Die eigentliche Sperre steht in policy.ts.
 */

/** Teams, für die die Reihenfolge Entwurf → Freigabe → Umsetzung gilt. */
export const UI_TEAMS: TeamId[] = ['coding', 'design', 'baxos']

/**
 * ENTWURF: Teams, die nur entwerfen. Sie schreiben nie Code im Projekt (lesen dürfen sie es), bekommen keine
 * Arbeitskopie und liefern nichts nach GitHub. Nach der Freigabe durch Thomas setzt das Coding-Team den Entwurf um.
 * Hintergrund: Design setzte nach der Freigabe selbst Code um und brach am Ende ab, weil es nicht pushen darf.
 */
export const ENTWURF_TEAMS: readonly TeamId[] = ['design']
export const nurEntwurf = (team: TeamId | undefined): boolean => !!team && ENTWURF_TEAMS.includes(team)

const UI_TERMS = [
  /\b(ui|ux|gui|frontend|front-end|layout|screen|screens|widget|widgets|button|buttons|dialog|modal|navbar|sidebar|toolbar|dashboard|onboarding|landing ?page|css|scss|tailwind|stylesheet|theme|dark ?mode|design-?system)\b/i,
  /oberfläche|bildschirm|ansicht|seitenleiste|knopf|knöpfe|schaltfläche|eingabefeld|formular|maske|menü|kopfleiste|fußleiste|kachel|karte(?:n)?-?(?:design|layout)|farbe|farben|schrift|abstände|abstand|rundung|aussehen|gestaltung|optik|darstellung|animation|symbol|icon/i,
  /\.(tsx|jsx|vue|svelte|css|scss|html)\b/i,
  /\b\w+(screen|page|widget|view)\.dart\b/i
]
/** Wörter, die zeigen, dass es nicht um Oberfläche geht, obwohl ein Begriff passt. */
const NOT_UI = /\b(test(s)?|refactor|datenbank|migration|api|backend|server|skript|cron|log(s)?|bug in der berechnung)\b/i

/**
 * Netz ohne Modell: sieht der Auftrag nach neuer oder sichtbar geänderter Oberfläche aus?
 * Mindestens ein Begriff der Oberfläche und ein Wort fürs Bauen oder Ändern.
 */
export function detectUiWork(text: string): boolean {
  const t = text.slice(0, 4000)
  const hits = UI_TERMS.filter((re) => re.test(t)).length
  if (!hits) return false
  const doing = /(?<![\p{L}])(bau|baue|bauen|erstell|erstelle|erstellen|gestalt|gestalte|gestalten|entwirf|entwerfen|änder|ändere|ändern|anpass|passe|anpassen|neu|neue|neuen|neues|füge|hinzufügen|umbau|umbauen|redesign|verschieb|mach|mache|design|build|create|add|change|implement|implementier|implementiere|umsetzen|setze)/iu.test(t)
  if (!doing) return false
  // Reine Technik-Aufgaben mit nur einem schwachen Treffer zählen nicht.
  return !(hits === 1 && NOT_UI.test(t) && !/\.(tsx|jsx|vue|svelte|css|scss|html)\b|oberfläche|bildschirm|\bui\b/i.test(t))
}

/** Liest das Planfeld oder nimmt das Netz, wenn Fable es nicht gesetzt hat. */
export function planUiFlag(value: unknown, task: string): boolean {
  if (typeof value === 'boolean') return value
  return detectUiWork(task)
}

/** Fester Prüfpunkt für die Prüfung bei Oberflächen-Aufgaben. */
export const UI_CRITERION = 'Die Umsetzung entspricht dem freigegebenen Entwurf auf dem Canvas (mit allen Handänderungen von Thomas) und benutzt nur Tokens des Design-Systems.'
/** ENTWURF: Prüfpunkt für Teams, die nur entwerfen. */
export const ENTWURF_CRITERION = 'Der Entwurf liegt auf dem Canvas, ist von Thomas freigegeben (mit allen seinen Handänderungen) und benutzt nur Tokens des Design-Systems.'

export function uiCriterion(team: TeamId | undefined): string {
  return nurEntwurf(team) ? ENTWURF_CRITERION : UI_CRITERION
}

/** Satz im Orchestrator-Prompt (fester Systemprompt je Team). */
export function uiPlanRule(team: TeamId): string {
  if (!UI_TEAMS.includes(team)) return ''
  if (nurEntwurf(team))
    return '- Zusätzliches Feld "oberflaeche": true, wenn die Aufgabe neue Oberfläche entwirft oder bestehende sichtbar ändert (dann gilt: Entwurf auf dem Canvas, Freigabe durch Thomas; den Code schreibt danach das Coding-Team), sonst false.\n- Dieses Team entwirft nur. Plane nie Code im Projekt, Commits, Push oder Pull Requests; das Ergebnis ist der freigegebene Entwurf auf dem Canvas.'
  return '- Zusätzliches Feld "oberflaeche": true, wenn die Aufgabe neue Oberfläche baut oder bestehende sichtbar ändert (dann gilt: erst Entwurf auf dem Canvas, Freigabe durch Thomas, dann Code), sonst false.'
}

/** Regel im festen Systemprompt des Ausführers. */
export function canvasRule(team: TeamId): string {
  if (!UI_TEAMS.includes(team)) return ''
  if (nurEntwurf(team))
    return '- Du entwirfst nur, auf dem Canvas im Referenz-Board (canvas_list, canvas_get, canvas_add, canvas_set). Code im Projekt schreibst du nie, du committest und pushst nichts; das Projekt liest du nur, um vorhandene Oberfläche und Tokens zu kennen. Nach der Freigabe durch Thomas setzt das Coding-Team den Entwurf um. Freigegebene Elemente änderst du danach nicht mehr; neue Wünsche gehen als neuer Entwurf wieder zur Freigabe. Was Thomas auf dem Canvas von Hand ändert, gilt; überschreib es nie.'
  return '- Der Canvas im Referenz-Board ist die verbindliche Vorlage für Oberfläche (canvas_list, canvas_get). Was Thomas dort von Hand ändert, gilt und wird im Code nachgezogen; überschreib es nie.'
}

/** Feste Schritte für den Ausführer einer Oberflächen-Aufgabe (in der Nutzernachricht). */
export const UI_STEPS = [
  'Diese Aufgabe baut Oberfläche. Reihenfolge, technisch abgesichert: Oberflächen-Dateien kannst du erst nach der Freigabe schreiben.',
  '1. Lies das Design-System mit design_get und vorhandene Elemente mit canvas_list.',
  '2. Lege den Entwurf als HTML und CSS mit canvas_add an (nur Tokens des Systems als var(--name)); bei größeren Dingen zwei bis drei Varianten nebeneinander (variante_von).',
  '3. Frag mit ask_approval um Freigabe und nenne darin die Element-IDs. Warte die Antwort ab.',
  '4. Nach „Freigegeben“: lies jedes Element mit canvas_get (es kann Handänderungen von Thomas enthalten) und setze genau diese Fassung im Code um. Bei „Ändern“: überarbeite mit canvas_set und frag erneut.'
].join('\n')

/** ENTWURF: Schritte für Teams, die nur entwerfen. Die Umsetzung startet BaxOS nach der Freigabe im Coding. */
export const ENTWURF_STEPS = [
  'Diese Aufgabe entwirft Oberfläche. Du schreibst keinen Code: den setzt nach der Freigabe das Coding-Team um, BaxOS startet das selbst.',
  '1. Lies das Design-System mit design_get und vorhandene Elemente mit canvas_list.',
  '2. Lege den Entwurf als HTML und CSS mit canvas_add an (nur Tokens des Systems als var(--name)); bei größeren Dingen zwei bis drei Varianten nebeneinander (variante_von).',
  '3. Frag mit ask_approval um Freigabe und nenne darin die Element-IDs. Warte die Antwort ab.',
  '4. Nach „Freigegeben“ bist du fertig: fasse in zwei, drei Sätzen zusammen, was freigegeben ist (Element-IDs und wofür). Bei „Ändern“: überarbeite mit canvas_set und frag erneut.'
].join('\n')

export function uiSteps(team: TeamId): string {
  return nurEntwurf(team) ? ENTWURF_STEPS : UI_STEPS
}

export interface GateEntry {
  taskId: string
  team: TeamId
  /** Elemente des Entwurfs. */
  elements: string[]
  approvedAt?: string
  exempt?: boolean
  /** Thomas wurde über einen abgewiesenen Schreibzugriff schon informiert. */
  notified?: boolean
}

/** Stand „Entwurf freigegeben“ und „Ohne Entwurf“ je Aufgabe, übersteht einen Neustart. */
export class DraftGate {
  private entries: GateEntry[]

  constructor(private readonly file: string) {
    this.entries = readJson<GateEntry[]>(file, [], { valid: (v): v is GateEntry[] => Array.isArray(v) }).filter((e) => isObject(e) && typeof e.taskId === 'string')
  }

  static at(root: string): DraftGate {
    return new DraftGate(join(root, 'canvas', 'gates.json'))
  }

  private save(): void {
    // Nur die jüngsten Aufgaben behalten.
    this.entries = this.entries.slice(-300)
    writeJson(this.file, this.entries)
  }

  get(taskId: string | undefined): GateEntry | undefined {
    return taskId ? this.entries.find((e) => e.taskId === taskId) : undefined
  }

  private entry(taskId: string, team: TeamId): GateEntry {
    let e = this.get(taskId)
    if (!e) {
      e = { taskId, team, elements: [] }
      this.entries.push(e)
    }
    return e
  }

  /** Elemente, die eine Aufgabe als Entwurf angelegt oder geändert hat. */
  addElements(taskId: string, team: TeamId, ids: string[]): void {
    const e = this.entry(taskId, team)
    const before = e.elements.length
    e.elements = [...new Set([...e.elements, ...ids])].slice(-30)
    if (e.elements.length !== before) this.save()
  }

  approve(taskId: string, team: TeamId, ids: string[], at = new Date().toISOString()): GateEntry {
    const e = this.entry(taskId, team)
    e.elements = [...new Set([...e.elements, ...ids])].slice(-30)
    e.approvedAt = at
    this.save()
    return e
  }

  exempt(taskId: string, team: TeamId): GateEntry {
    const e = this.entry(taskId, team)
    e.exempt = true
    this.save()
    return e
  }

  /** true beim ersten abgewiesenen Schreibzugriff einer Aufgabe (dann Thomas einmal informieren). */
  firstBlock(taskId: string, team: TeamId): boolean {
    const e = this.entry(taskId, team)
    if (e.notified) return false
    e.notified = true
    this.save()
    return true
  }

  /** Gesperrt: die Aufgabe ist als Oberflächen-Arbeit geplant, kein Entwurf freigegeben, keine Ausnahme. */
  locked(task: Pick<Task, 'id' | 'plan'> | null | undefined): boolean {
    if (!task?.plan?.oberflaeche) return false
    const e = this.get(task.id)
    return !(e?.approvedAt || e?.exempt)
  }
}

/** Planfeld lesen (für parsePlan). Gibt das Feld nur zurück, wenn es true ist, damit alte Pläne gleich bleiben. */
export function uiPlanField(j: Record<string, unknown> | null, task: string, team?: TeamId): Pick<Plan, 'oberflaeche'> {
  if (team && !UI_TEAMS.includes(team)) return {}
  return planUiFlag(j?.oberflaeche, task) ? { oberflaeche: true } : {}
}
