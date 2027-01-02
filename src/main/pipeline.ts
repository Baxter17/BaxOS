import type { AgentRole, AttentionItem, ChatMessage, Critique, Lane, Plan, Role, Task, TaskAgent, TaskOutput, TaskStep, TeamId, Verdict } from '../shared/types'
import { laneOf } from '../shared/types'
import { anhaltbar, FORTSETZEN_PROMPT, fortsetzbar, fortsetzenText, HALT_ORT } from '../shared/anhalten'
import type { RemoteTaskState } from '../shared/remoteTypes'
import { tokenBis, tokenFragt, type TokenStand } from './anfrageFreigabe'
import { BAXOS_DONE_NOTE } from './baxosTeam'
import { uiCriterion, uiPlanField } from './draftGate'
import { CHECK_AND_CRITIC_SYSTEM, CRITIC_SYSTEM, checkAndCriticPrompt, cleanAngles, critAngle, critiqueForLearning, critiqueNote, criticPrompt, criticsFor, defectsFrom, parseCheckAndCritique, parseCritiques } from './critic'
import { parseHandoffs } from './handoverPrompts'
import { MERK_WUNSCH } from './merksaetze'
import { WENDE } from '../shared/chatStand'
import { istSchnellFrage } from '../shared/facts'
import { ANALYZER_SYSTEM, CONSOLIDATOR_SYSTEM, analyzerPrompt, consolidatorPrompt, executorPrompt, orchestratorPrompt } from './prompts'
import type { Abnahme } from '../shared/abnahme'
import { aenderungPrompt, mitAenderung, textMitAenderungen, vorgabenBlock } from '../shared/vorgaben'


/**
 * Aktionen für „Ergebnis prüfen“. Vorn steht „Freigeben und zusammenführen“ (Push, Pull Request und Merge auf GitHub,
 * danach der lokale Standard-Branch nachgezogen). Beim BaxOS-Team bleibt der Pull Request vorn: das sind Änderungen
 * an der App selbst, die Thomas auf GitHub ansieht.
 */
export function ergebnisAktionen(team: TeamId): { id: string; label: string; primary?: boolean }[] {
  const pr = team === 'baxos' || team === 'roblox'
  return [
    { id: 'open', label: 'Änderungen ansehen' },
    { id: 'approve-merge', label: 'Freigeben und zusammenführen', primary: !pr },
    { id: 'approve-pr', label: 'Freigeben und Pull Request erstellen', primary: pr },
    { id: 'approve-push', label: 'Freigeben und pushen' },
    { id: 'discard', label: 'Verwerfen' }
  ]
}

export interface StepRequest {
  role: Role
  model: string
  system: string
  prompt: string
  /** true = Lesewerkzeuge und Connectoren, false = reine Textantwort in einem Zug. */
  tools: boolean
  resume?: string
  stream: boolean
  /** Kostengrenze dieses Laufs in US-Dollar. */
  maxBudgetUsd?: number
  /** Höchstzahl der Züge des Agenten (Fragen: wenige, Aufgaben: Standard des Teams). */
  maxTurns?: number
  /** Blickwinkel bei Kritik (und bei der Prüfung mit Kritik in Stufe S), für die Anzeige der Agenten. */
  angle?: string
  /** ANHALTEN: Fehlt die Sitzung resume, läuft der Schritt frisch mit diesem Prompt (Plan und Hinweis). */
  fallbackPrompt?: string
  /** GESPRÄCH: resume ist die Sitzung der vorigen Nachricht dieses Chats, nicht ein unterbrochener Lauf dieser Aufgabe. */
  gespraech?: boolean
}

export interface StepResult {
  text: string
  sessionId?: string
  /** Eingabe plus Ausgabe, nur zur Anzeige. */
  tokens: number
  /** Kosten des Laufs in US-Dollar, Cache eingeschlossen. Daran hängt die Budgetbremse. */
  costUsd?: number
  /** true = der Lauf hat Webinhalte gelesen (WebFetch, WebSearch, Browser). */
  webContent?: boolean
  /** budget = das SDK hat den Lauf an der Kostengrenze angehalten. turns = an der Höchstzahl der Züge (wird fortgesetzt). */
  stopped?: 'budget' | 'turns'
  /** Benutzte Verbindungen mit verständlichem Namen (Web, Browser, Kalender, Board …). */
  connections?: string[]
  /** Gelesene Skills als „team/slug“. */
  skills?: string[]
}

export interface SessionNote {
  titel: string
  zusammenfassung: string
  fakten: string[]
  links: string[]
}

/** Ausgang einer beendeten Aufgabe für die Skill- und Workflow-Statistik (LERN). */
export interface TaskOutcome {
  team: TeamId
  taskId: string
  skills: string[]
  workflowId?: string
  passed: boolean
  attempts: number
  webContent: boolean
}

/** AUFTRAG: Antwort von delegation (auftraege.ts, index.ts). */
export type Delegation = 'warten' | { prompt: string; gemeldet?(): void } | null

export interface PipelineDeps {
  run(team: Lane, req: StepRequest): Promise<StepResult>
  models(): { orchestrator: string; executorDefault: string; executorHeavy: string; analyzer: string; critic?: string }
  orchestratorSystem(team: TeamId): string
  executorSystem(team: TeamId): string
  /** Gedächtnis-Übersicht für den Plan, mit Aufgabe nach Relevanz sortiert. */
  memoryIndex(team: TeamId, task?: string): string
  noteIds(): string[]
  /** chatId: Chat der Aufgabe. Fehlt er, gilt der zuletzt benutzte Chat des Teams. */
  say(team: TeamId, role: ChatMessage['role'], who: string, text: string, chatId?: string, extra?: Pick<ChatMessage, 'zwischen'>): void
  onTask(task: Task): void
  attention(item: Omit<AttentionItem, 'id' | 'at'>): void
  saveSessionNote(team: TeamId, task: Task, note: SessionNote): string | null
  /** Kontext für die Gedächtnis- und Skill-Pflege nach einer Freigabe. */
  learnContext(team: TeamId): { skills: string; otherTeams: string; merksaetze?: string }
  /** MERKSÄTZE: Block für den Planer (merksaetze.ts merksaetzeBlock), leer ohne Merksätze. */
  merksaetze?(team: TeamId): string
  /** RUNDEN: bisherige Bewertungen des Video-Kritikers in dieser Aufgabe (Fortschritt für die Fortsetzung). */
  runden?(task: Task): number
  /** Skill-Vorschläge und Hinweise für andere Teams aus der Pflege. */
  learn(team: TeamId, task: Task, result: Record<string, unknown>, noteId: string | null): void
  /** VORGABEN: Eine Änderung hat die Aufgabe kurz angehalten. Der Aufrufer reiht das Fortsetzen in ihrer Spur ein. */
  aenderungWeiter?(task: Task): void
  /** Vor der ersten Ausführung: Projekt der Aufgabe vorbereiten (Arbeits-Branch). Ohne Projekt undefined. */
  prepare?(task: Task): Promise<Task['workspace'] | undefined>
  /** LIEFERN: vor jeder lokalen Ausführung: steht der Ordner noch auf dem Branch der Aufgabe? Hinweis oder ''; Fehler hält an. */
  vorAusfuehrung?(task: Task): Promise<string>
  /** ABLAGE: Darf das Ergebnis nach GitHub (nur Code-Teams, nie aus einer Ablage)? Fehlt es, ja. */
  ausliefern?(task: Task): boolean
  /** Heutiges Datum mit Wochentag und Zeitzone für die Planung. */
  today?(): string
  /** Bei Projekt-Aufgaben: Dateiliste und gekürzter Diff für Prüfung und Kritik. */
  review?(task: Task): Promise<string>
  /** Gekürzte Inhalte der Artifacts und Bilder, die in dieser Aufgabe entstanden sind. */
  artifacts?(task: Task): string
  /** Skills des Teams, um die im Auftrag genannten zu erkennen. */
  skillsOf?(team: TeamId): { slug: string; name: string }[]
  /** Genau ein Aufruf je beendeter Aufgabe. */
  outcome?: (o: TaskOutcome) => void
  /** false = keine Prüfung und Kritik, das Ergebnis geht direkt an Thomas (nur rote Projekttests gehen zurück). Fehlt: mit Prüfung. */
  reviewOn?: () => boolean
  /** ENTSCHLACKT: true = nur die festen Sperren aus gate zählen (Content, Marketing), keine Prüfung und Kritik danach. */
  nurSperren?(task: Task): boolean
  /**
   * ABNAHME: Ein Kritiker sieht sich das fertige Bild oder Video an und vergleicht es mit den Referenzen (abnahme.ts).
   * los() meldet, dass der Kritiker anfängt. null = nichts abzunehmen. Ein Fehler heißt „ungeprüft“ und hält die Aufgabe nicht auf.
   */
  abnahme?(task: Task, los: () => void): Promise<Abnahme | null>
  /** ENTSCHLACKT: Hinweise, die nicht sperren (etwa Erzähler, Stimmenmix); sie stehen beim Ergebnis. */
  hinweise?(task: Task): Promise<string[]>
  /** Faktor auf das Budget je Aufgabe aus den Einstellungen (knapp 0,5, normal 1, großzügig 3). */
  budgetFactor?: () => number
  /** Schwelle, ab der eine Aufgabe als sehr token-intensiv gilt. Fehlt: keine Nachfrage. */
  tokenSchwelle?: () => number
  /** AUTO-MODUS: nur echter Verbrauch zählt, die Schätzung der Stufe fragt nicht schon vor dem Start. */
  tokenNurVerbrauch?: () => boolean
  /** Fragt Thomas, ob eine sehr token-intensive Aufgabe weiterarbeiten darf. */
  tokenFreigabe?(task: Task, stand: TokenStand): Promise<boolean>
  /** Verbindungen, die die Aufgabe dem Text nach braucht und die dem Team fehlen. */
  missing?(team: TeamId, text: string): string[]
  // ── Stand-Datei und Todos je Chat (handover.ts) ──
  /** Stand des Chats und offene Todos für den Plan, anstelle des bisherigen „vorheriger Stand“. */
  chatContext?(task: Task): string
  /** „So arbeiten wir“, „Offen“ und die Todos dieser Aufgabe für den Ausführer. fortgesetzt: die letzten Antworten kennt er schon. */
  executorContext?(task: Task, fortgesetzt?: boolean): string
  /** Regeln und Entscheidungen des Chats für den Konsolidierer. */
  consolidatorContext?(task: Task): string
  /**
   * TERMINAL-KONTEXT: Text, der an den Systemprompt von Planer, Prüfer und Kritiker angehängt wird. Sie haben keine
   * Werkzeuge, darum stehen CLAUDE.md, AGENTS.md und die Regeln des Projekts (und beim Kritiker ponytail-review) direkt da.
   */
  kontextFuer?(task: Task, role: 'orchestrator' | 'analyzer' | 'critic'): string
  /** VORGABEN: „So arbeiten wir“, „Entscheidungen“ und „Notizen von dir“ aus der Stand-Datei, für Prüfung und Kritik. */
  chatRegeln?(task: Task): string
  /** Nach dem Plan: Übergaben verteilen, Todos auf „in Arbeit“. */
  planned?(task: Task, plan: Plan): void
  /** Nach einer beendeten Aufgabe: Stand-Datei aktualisieren. j: Antwort des Konsolidierers, wenn er lief. */
  chatDone?(task: Task, j: Record<string, unknown> | null, noteId: string | null): void
  /** UMSETZUNG: Projektprüfung durch BaxOS nach jeder Ausführung. Befunde gehen als Mängel zurück, leer = bestanden. */
  gate?(task: Task): Promise<string[]>
  /** UMSETZUNG: Nach bestandener Prüfung. true = der Ablauf übernimmt Push und Zusammenführen, kein „Ergebnis prüfen“. */
  handOff?(task: Task): boolean
  /** Hat die Aufgabe etwas im Projekt verändert? Ohne Änderung gibt es nichts zu pushen und keine Freigabe. */
  hasChanges?(task: Task): Promise<boolean>
  /** Anzahl nicht committeter Dateien in der Arbeitskopie der Aufgabe. */
  uncommitted?(task: Task): Promise<number>
  /** Oberflächen-Aufgaben: Design-System, Handänderungen und feste Schritte für den Ausführer. */
  uiBrief?(task: Task): string
  // ── AUFTRAG: Aufträge an andere Teams mit Rückweg (auftraege.ts) ──
  /**
   * Nach einem Ausführungslauf: 'warten' = ein Auftrag läuft noch (die Aufgabe pausiert ohne Spur), { prompt } =
   * Ergebnisse sind da und gehen an dieselbe Sitzung, null = keine offenen Aufträge, weiter zur Prüfung.
   */
  /** AUFTRAG: warten, mit Ergebnissen fortsetzen (gemeldet() nach erfolgreichem Lauf) oder weiter wie gewohnt. */
  delegation?(task: Task): Delegation
  // ── REMOTE: Cloud-Coding auf dem eigenen Server (remote.ts) ──
  /** true = der Cloud-Server ist eingerichtet. Ohne läuft eine Cloud-Wahl lokal. */
  remoteReady?(): boolean
  /** System-Prompt und Aufgabenordner des Ausführers auf dem Server. */
  remoteExecutor?(task: Task): { system: string; dir: string }
  /** Schickt die Ausführung als Job auf den Server und wartet nicht auf das Ergebnis. jobs = Nummer des Jobs. */
  runRemote?(task: Task, req: StepRequest): Promise<{ jobId: string; jobs?: number }>
}

/** Token je Stufe, nur noch zur Anzeige im Aufgabenpanel. Die Bremse rechnet in US-Dollar (BUDGET_USD). */
export const BUDGET = { S: 60_000, M: 200_000, L: 500_000 } as const
/**
 * Budget je Stufe in US-Dollar, geschätzt aus den Kosten, die das SDK je Lauf meldet (inklusive
 * Cache-Lesen und -Schreiben). Grob: ein kurzer Sonnet-Lauf mit Prüfung kostet einige Cent, ein
 * Projektlauf mit vielen Zügen einen Dollar und mehr.
 */
export const BUDGET_USD = { S: 1.5, M: 5, L: 15 } as const
/** Der Plan zählt nicht ins Budget: es gilt für Ausführung, Prüfung und Kritik. Der Ausführung bleibt mindestens dieser Anteil. */
export const EXEC_FLOOR = 0.5
/** Pause, wenn so viel vom Budget verbraucht ist und die Prüfung noch nicht bestanden ist. */
export const PAUSE_SHARE = 0.8
/** Erster Versuch plus höchstens zwei Nachbesserungen. */
export const MAX_ATTEMPTS = 3

/** KLAR: Kurzname der Prüfung zu einem Mangel aus gate, für die Karte. */
export function pruefName(mangel: string): string {
  const m = /^(Safe-Zone|Erzähler|Stimmenmix)\b/.exec(mangel)
  return m ? m[1] : 'Projekttests'
}
/** So oft setzt die Ausführung automatisch fort, wenn ein Lauf die Höchstzahl an Schritten erreicht. */
export const MAX_TURN_CONTINUES = 4
/** AUFTRAG: Fortsetzungen mit Ergebnissen je Ausführung (höchstens 3 Aufträge, also 3 Ergebnis-Runden plus Reserve). */
const MAX_ORDER_ROUNDS = 4
export const CONTINUE_PROMPT = 'Du hast die Höchstzahl an Arbeitsschritten für einen Lauf erreicht. Mach genau dort weiter, wo du aufgehört hast, ohne Erledigtes zu wiederholen. Liefere am Ende das vollständige Ergebnis des Auftrags.'

/** Vor der Prüfung: Nicht Committetes fehlte sonst im Ergebnis und blockierte später das Zusammenführen. */
export const COMMIT_PROMPT = 'In deiner Arbeitskopie gibt es noch nicht committete Änderungen. Sieh sie mit git status an und committe lokal, was zu deinem Auftrag gehört (git add, git commit -m "…"), mit kurzer deutscher Nachricht. Was nicht dazugehört, lässt du unverändert liegen. Füge keine .env-Dateien oder Schlüssel hinzu. Verwirf nichts, lösch nichts, pushe nicht und vergib keine Aufträge an andere Teams. Antworte mit einem Satz, dein Ergebnis steht schon.'

/** Holt das erste JSON-Objekt aus einer Modellantwort, auch wenn Text oder ein Codeblock darum steht. */
export function extractJson<T>(text: string): T | null {
  const a = text.indexOf('{')
  const b = text.lastIndexOf('}')
  if (a < 0 || b <= a) return null
  try {
    return JSON.parse(text.slice(a, b + 1)) as T
  } catch {
    return null
  }
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.trim() !== '') : [])

export function parsePlan(text: string, task: string, team?: TeamId): Plan {
  const j = extractJson<Record<string, unknown>>(text)
  const kriterien = strings(j?.kriterien)
  const rueckfrage = typeof j?.rueckfrage === 'string' && j.rueckfrage.trim() ? j.rueckfrage.trim() : undefined
  const antwort = typeof j?.antwort === 'string' && !rueckfrage ? j.antwort.trim() : ''
  const kritiker = cleanAngles(j?.kritiker)
  const ui = uiPlanField(j, task, team)
  // Fragen bekommen eine direkte Antwort. Sobald Oberfläche gebaut werden soll, ist es keine Frage.
  const frage = j?.art === 'frage' && !ui.oberflaeche && !rueckfrage
  return {
    rueckfrage,
    ...(antwort ? { antwort } : {}),
    ...(frage ? { art: 'frage' as const } : {}),
    komplexitaet: j?.komplexitaet === 'S' || j?.komplexitaet === 'L' ? j.komplexitaet : 'M',
    modell: j?.modell === 'stark' ? 'stark' : 'standard',
    kriterien: frage ? [] : [...(kriterien.length ? kriterien.slice(0, 5) : ['Die Aufgabe ist vollständig und korrekt bearbeitet.']), ...(ui.oberflaeche ? [uiCriterion(team)] : [])],
    auftrag: typeof j?.auftrag === 'string' && j.auftrag.trim() ? j.auftrag.trim() : task,
    ...(kritiker ? { kritiker } : {}),
    ...(parseHandoffs(j?.uebergaben).length ? { uebergaben: parseHandoffs(j?.uebergaben) } : {}),
    ...ui
  }
}

export function parseVerdict(text: string): Verdict {
  const j = extractJson<Record<string, unknown>>(text)
  if (!j || typeof j.pass !== 'boolean') return { pass: false, verletzt: ['Die Antwort des Analyzers war nicht lesbar.'], hinweise: '' }
  const verletzt = strings(j.verletzt)
  return { pass: j.pass && verletzt.length === 0, verletzt, hinweise: typeof j.hinweise === 'string' ? j.hinweise : '' }
}

/** ANHALTEN: Der Ablauf endet hier, weil Thomas die Aufgabe angehalten hat. Kein Fehler. */
class Angehalten extends Error {
  constructor() {
    super('Angehalten.')
  }
}

const beendet = (t: Task): boolean => t.status === 'freigegeben' || t.status === 'verworfen'

/** GESPRÄCH: steht vor einer neuen Nachricht in einer fortgesetzten Sitzung. */
export const folgeHinweis = (verworfen: boolean): string =>
  `Neue Nachricht von Thomas im selben Chat. Du kennst das bisherige Gespräch: bau darauf auf. Es zählt der neue Auftrag, alte Mängel und alte offene Punkte nur, wenn er sich darauf bezieht.${verworfen ? ' Das letzte Ergebnis hat Thomas verworfen oder abgebrochen: seine Dateien können fehlen, sieh nach, bevor du darauf aufbaust.' : ' Dateien können sich seitdem geändert haben: lies sie neu, bevor du sie änderst.'}`

const fingerprint = (defects: string[]): string => [...defects].map((s) => s.toLowerCase().trim()).sort().join('|')

const STEP_OF_ROLE: Partial<Record<Role, TaskStep>> = { orchestrator: 'planung', executor: 'ausfuehrung', analyzer: 'pruefung', critic: 'kritik' }
/** Rolle eines Laufs in Alltagssprache, für die Agenten in der rechten Leiste. */
const AGENT_OF_ROLE: Partial<Record<Role, AgentRole>> = { orchestrator: 'plan', executor: 'ausfuehrung', analyzer: 'pruefung', critic: 'kritik', consolidator: 'gedaechtnis' }

/** Setzt den Agenten einer Rolle (und eines Blickwinkels) und gibt eine neue Liste zurück. */
export function withAgent(list: TaskAgent[] | undefined, role: AgentRole, angle: string | undefined, patch: (a: TaskAgent) => Partial<TaskAgent>, model = ''): TaskAgent[] {
  const all = list ?? []
  const i = all.findIndex((a) => a.role === role && (a.angle ?? '') === (angle ?? ''))
  const base: TaskAgent = i >= 0 ? all[i] : { role, ...(angle ? { angle } : {}), model, state: 'geplant', runs: 0, costUsd: 0 }
  const next = { ...base, ...patch(base) }
  return i >= 0 ? all.map((a, k) => (k === i ? next : a)) : [...all, next]
}

/** Vereinigung zweier Listen ohne Doppelte, Reihenfolge des ersten Auftretens. */
const union = (a: string[] | undefined, b: string[] | undefined): string[] => [...new Set([...(a ?? []), ...(b ?? [])])]

/** Skills des Teams, die in Aufgabe oder Auftrag mit /slug oder mit Namen genannt sind. */
export function namedSkills(texts: string[], skills: { slug: string; name: string }[]): string[] {
  const hay = texts.join('\n').toLowerCase()
  return skills.filter((s) => hay.includes(`/${s.slug}`) || (s.name.length >= 4 && hay.includes(s.name.toLowerCase()))).map((s) => s.slug)
}

/**
 * Ablauf einer Aufgabe: Plan (Planer) → Ausführung (Sonnet/Opus) → Prüfung (Haiku) und Kritik → Freigabe.
 * Scheitert die Prüfung oder hat die Kritik einen schweren Einwand, wird höchstens zweimal
 * nachgebessert. Danach, bei zweimal gleichem Mangel oder bei knappem Budget geht die Aufgabe über
 * den Master an Thomas.
 */
export class Pipeline {
  private tasks = new Map<string, Task>()
  /** PARALLEL: laufende Aufgabe je Spur (Team oder Team~n). */
  private current = new Map<string, string>()
  private lastContext = new Map<string, string>()
  private defects = new Map<string, string[]>()
  private stage = new Map<string, TaskStep>()
  private web = new Set<string>()
  private outcomes = new Set<string>()
  /** Status vor einer Pause, um danach dort weiterzumachen. */
  private beforePause = new Map<string, Task['status']>()
  /** Abgebrochene Aufgaben: kein weiterer Schritt. */
  /** Abgebrochene Aufgaben mit Grund (ohne Grund: der Chat zog in ein anderes Team um). */
  private aborted = new Map<string, string>()
  /** Rückfrage des Plans je Chat, für den nächsten Plan neben der Stand-Datei. */
  private askedBack = new Map<string, string>()
  /** ANHALTEN: Aufgaben, die gerade anhalten. Der laufende Schritt bricht ab, die Aufgabe bleibt fortsetzbar. */
  private halting = new Set<string>()
  /** ANHALTEN: angehalten, bevor ein neuer Versuch der Ausführung begann. Fortsetzen startet ihn wie gewohnt. */
  private neuerVersuch = new Set<string>()
  /** VORGABEN: Aufgaben, die für eine Änderung von Thomas anhalten (Text der Änderung). Danach geht es sofort weiter. */
  private aendernd = new Map<string, string>()
  /** Thomas hat „Anhalten“ gedrückt: eine offene Änderung wartet dann mit, bis er fortsetzt. */
  private nurAnhalten = new Set<string>()

  /** Aufgaben, die ohne Prüfung freigegeben werden (Meldung „Fertig.“ statt „Prüfung bestanden“). */
  private readonly unreviewed = new Set<string>()
  /** ABNAHME: Aufgaben, die unter der Mindestnote geliefert werden, und der zuletzt abgelehnte Stand je Aufgabe. */
  private readonly unterNote = new Set<string>()
  /** ERST ANTWORTEN: Zwischenmeldungen je laufender Aufgabe. */
  private readonly gesagt = new Map<string, string[]>()
  private readonly abnahmeStand = new Map<string, string>()

  constructor(private readonly d: PipelineDeps) {}

  task(team: Lane): Task | null {
    const id = this.current.get(team)
    return (id && this.tasks.get(id)) || null
  }

  byId(id: string): Task | null {
    return this.tasks.get(id) ?? null
  }

  /** Alle bekannten Aufgaben (laufende und beendete). */
  all(): Task[] {
    return [...this.tasks.values()]
  }

  /** Nach einem Neustart: gespeicherte Aufgaben übernehmen, die jüngste je Team ist die aktuelle. */
  restore(list: Task[]): void {
    for (const t of [...list].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
      this.tasks.set(t.id, { ...t })
      this.current.set(laneOf(t), t.id)
      // Aufgaben, die vor dem Neustart schon beendet waren, haben ihren Ausgang schon gemeldet.
      if (t.status === 'verworfen' || t.status === 'freigegeben' || t.interrupted) this.outcomes.add(t.id)
    }
  }

  private update(task: Task, patch: Partial<Task>): void {
    // AUFTRAG: Das Warten auf andere Teams endet mit jedem Wechsel weg von „wartet“ (verworfen, Fehler, Freigabe,
    // Fortsetzung). Sonst bliebe der Chat für immer gesperrt.
    if (patch.status && patch.status !== 'wartet' && task.auftragWarten && !('auftragWarten' in patch)) patch = { ...patch, auftragWarten: undefined }
    Object.assign(task, patch)
    this.d.onTask({ ...task })
  }

  /** Zeile im Chat der Aufgabe. */
  private note(task: Task, role: ChatMessage['role'], who: string, text: string, extra?: Pick<ChatMessage, 'zwischen'>): void {
    this.d.say(task.team, role, who, text, task.chatId, extra)
  }

  /**
   * ERST ANTWORTEN: Nachricht des Teams während der Arbeit. Sie steht sofort im Chat und zählt bei Prüfung und Kritik
   * mit: Eine dort schon beantwortete Frage fehlt in der Schlussantwort nicht.
   */
  zwischenmeldung(taskId: string, text: string): void {
    const task = this.tasks.get(taskId)
    const t = text.trim()
    if (!task || !t) return
    this.gesagt.set(taskId, [...(this.gesagt.get(taskId) ?? []), t].slice(-20))
    this.note(task, 'assistant', '', t, { zwischen: true })
  }

  /** Ergebnis für Prüfung und Kritik, mit dem, was Thomas während der Arbeit schon bekommen hat. */
  private mitGesagtem(task: Task, result: string): string {
    const g = this.gesagt.get(task.id)
    return g?.length ? `${result}\n\nDas hat Thomas während der Arbeit schon als Nachricht bekommen (zählt mit):\n${g.join('\n\n').slice(-4000)}` : result
  }

  /** Master-Eintrag, der in den Chat der Aufgabe führt. */
  private ask(task: Task, item: Omit<AttentionItem, 'id' | 'at' | 'chatId'>): void {
    this.d.attention(task.chatId ? { ...item, chatId: task.chatId } : item)
  }

  /** Vorheriger Stand für den Plan: je Chat, ältere Aufgaben ohne Chat je Team. */
  private contextKey(task: Task): string {
    return task.chatId ?? task.team
  }

  /** Jüngste Aufgabe eines Chats. */
  byChat(chatId: string): Task | null {
    let best: Task | null = null
    for (const t of this.tasks.values()) if (t.chatId === chatId && (!best || t.createdAt >= best.createdAt)) best = t
    return best
  }

  /**
   * Bricht eine Aufgabe nach dem laufenden Schritt ab (Chat in ein anderes Team verschoben). Der laufende
   * Schritt selbst wird über den Agent-Prozess abgebrochen; kommt seine Antwort trotzdem, geht es nicht weiter.
   */
  abort(taskId: string, reason = 'Abgebrochen, der Chat ist in ein anderes Team umgezogen.'): void {
    if (this.tasks.has(taskId)) this.aborted.set(taskId, reason)
  }

  private async step(task: Task, req: StepRequest): Promise<StepResult> {
    if (this.aborted.has(task.id)) throw new Error('Abgebrochen.')
    this.haltNow(task, req.role)
    const role = this.begin(task, req)
    const t0 = Date.now()
    let r: StepResult
    // TERMINAL-KONTEXT: Agents ohne Werkzeuge bekommen den Projektkontext direkt in den Systemprompt.
    const rolle = req.role === 'orchestrator' || req.role === 'analyzer' || req.role === 'critic' ? req.role : null
    const kontext = rolle ? this.safe(() => this.d.kontextFuer?.(task, rolle)) : ''
    try {
      r = await this.d.run(laneOf(task), kontext ? { ...req, system: `${req.system}\n\n${kontext}` } : req)
    } catch (err) {
      // Beim Anhalten ist der abgebrochene Agent nicht gescheitert: er kommt beim Fortsetzen wieder.
      const halting = this.halting.has(task.id) && !this.aborted.has(task.id)
      const ms = Date.now() - t0
      if (role) this.update(task, { agents: withAgent(task.agents, role, req.angle, (a) => ({ state: halting ? 'geplant' : 'fehler', ms: (a.ms ?? 0) + ms, seit: undefined }), req.model) })
      throw halting ? new Angehalten() : err
    }
    if (this.aborted.has(task.id)) throw new Error('Abgebrochen.')
    return this.book(task, req, r, Date.now() - t0)
  }

  /** VORGABEN: Originaltext, Änderungen während der Arbeit und Festlegungen des Chats für Prüfung und Kritik. */
  private vorgaben(task: Task): string {
    // Nur der Wortlaut von Thomas ist Vorgabe; Zusätze von BaxOS (Skills, Bausteine, Canvas-Hinweise) sind es nicht.
    return vorgabenBlock({ original: task.original ?? task.text, aenderungen: task.aenderungen, chat: this.safe(() => this.d.chatRegeln?.(task)) })
  }

  /**
   * ANHALTEN: Soll die Aufgabe anhalten, endet der Ablauf vor dem nächsten Schritt. Dieser Schritt ist dann der,
   * an dem „Fortsetzen“ weitermacht.
   */
  private haltNow(task: Task, role?: Role): void {
    if (!this.halting.has(task.id)) return
    const s = role ? STEP_OF_ROLE[role] : undefined
    if (s) this.stage.set(task.id, s)
    throw new Angehalten()
  }

  /** Schritt und Agent der Rolle als „arbeitet“ markieren. Live: wer gerade arbeitet, steht sofort in der Leiste. */
  private begin(task: Task, req: Pick<StepRequest, 'role' | 'angle' | 'model'>): AgentRole | undefined {
    const s = STEP_OF_ROLE[req.role]
    if (s) this.stage.set(task.id, s)
    const role = AGENT_OF_ROLE[req.role]
    if (role) this.update(task, { agents: withAgent(task.agents, role, req.angle, () => ({ state: 'arbeitet', model: req.model, seit: new Date().toISOString() }), req.model) })
    return role
  }

  /** Verbrauch, Webinhalte, Verbindungen und Agentenstand eines beendeten Laufs an der Aufgabe buchen. */
  private book(task: Task, req: Pick<StepRequest, 'role' | 'angle' | 'model'>, r: StepResult, ms = 0): StepResult {
    const role = AGENT_OF_ROLE[req.role]
    task.tokens += r.tokens
    task.costUsd = (task.costUsd ?? 0) + (r.costUsd ?? 0)
    if (r.webContent) {
      this.web.add(task.id)
      task.webContent = true
    }
    if (r.connections?.length) task.connections = union(task.connections, r.connections)
    if (r.skills?.length) task.skillsUsed = union(task.skillsUsed, r.skills)
    if (role) task.agents = withAgent(task.agents, role, req.angle, (a) => ({ state: 'fertig', runs: a.runs + 1, costUsd: a.costUsd + (r.costUsd ?? 0), ms: (a.ms ?? 0) + ms, seit: undefined }), req.model)
    return r
  }

  /**
   * Nach dem Plan: welche Agenten kommen (Ausführung, Prüfung, Kritik je Blickwinkel) und welche Skills sind
   * im Auftrag genannt. Für die Anzeige, ändert nichts am Ablauf.
   */
  private planned(task: Task, plan: Plan): Partial<Task> {
    const m = this.d.models()
    const { combined, angles } = criticsFor(plan, task.team)
    let agents = withAgent(task.agents, 'ausfuehrung', undefined, () => ({}), task.model ?? m.executorDefault)
    agents = withAgent(agents, 'pruefung', combined ? angles[0] : undefined, () => ({}), m.analyzer)
    // TEMPO: ein Kritik-Lauf für alle Blickwinkel.
    if (!combined) agents = withAgent(agents, 'kritik', critAngle(angles), () => ({}), m.critic ?? m.executorDefault)
    const named = this.d.skillsOf ? namedSkills([task.text, plan.auftrag], this.d.skillsOf(task.team)).map((x) => `${task.team}/${x}`) : []
    return { agents, ...(named.length ? { skillsUsed: union(task.skillsUsed, named) } : {}) }
  }

  /** Ein anderer Chat wurde in der Aufgabe gelesen oder beschrieben (für „Benutzt“). */
  useChat(taskId: string, chatId: string): void {
    const task = this.tasks.get(taskId)
    if (!task || task.chatId === chatId || task.chatsUsed?.includes(chatId)) return
    this.update(task, { chatsUsed: [...(task.chatsUsed ?? []), chatId] })
  }

  /** Stand-Datei aktualisieren. Ein Fehler dort hält die Aufgabe nicht auf. */
  private chatDone(task: Task, j: Record<string, unknown> | null = null, noteId: string | null = null): void {
    try {
      this.d.chatDone?.(task, j, noteId)
    } catch {
      // Die Stand-Datei ist ein Zusatz.
    }
  }

  /** Ein Artifact oder Bild ist in der Aufgabe entstanden. */
  addOutput(taskId: string, out: TaskOutput): void {
    const task = this.tasks.get(taskId)
    if (!task || task.outputs?.some((o) => o.cardId === out.cardId)) return
    this.update(task, { outputs: [...(task.outputs ?? []), out] })
  }

  private budgetUsd(task: Task): number {
    return task.budgetUsd ?? BUDGET_USD[task.plan?.komplexitaet ?? 'M']
  }

  /**
   * Startet eine Aufgabe. Mit fertigem Plan (Workflow) entfällt der Planungsschritt.
   * choice.modell ist die Wahl von Thomas im Eingabefeld und geht der Entscheidung des Plans vor.
   */
  async start(team: TeamId, text: string, preset?: { plan: Plan; workflowId: string; name: string; implement?: Task['implement'] }, choice: { modell?: Plan['modell']; cloud?: boolean; auftragVon?: Task['auftragVon']; uebergabe?: Task['uebergabe']; basis?: string; original?: string } = {}, chatId?: string, lane: Lane = team): Promise<void> {
    // REMOTE: „Cloud“ im Eingabefeld. Nur mit eingerichtetem Server, sonst läuft die Aufgabe lokal (Hinweis unten).
    const cloud = !!choice.cloud && !!this.d.remoteReady?.()
    const task: Task = { id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, team, text, status: 'planung', attempts: 0, tokens: 0, budget: BUDGET.M, costUsd: 0, budgetUsd: BUDGET_USD.M, createdAt: new Date().toISOString(), ...(lane !== team ? { lane } : {}), ...(chatId ? { chatId } : {}), ...(preset?.implement ? { implement: preset.implement } : {}), ...(cloud ? { remote: { state: 'gewaehlt' as const } } : {}), ...(choice.auftragVon ? { auftragVon: choice.auftragVon } : {}), ...(choice.uebergabe ? { uebergabe: choice.uebergabe } : {}), ...(choice.basis ? { basis: choice.basis } : {}), ...(choice.original?.trim() && choice.original.trim() !== text.trim() ? { original: choice.original.trim() } : {}) }
    const previous = this.task(lane)
    this.tasks.set(task.id, task)
    this.current.set(lane, task.id)
    if (previous?.queued?.length) task.queued = previous.queued
    const missing = this.d.missing?.(team, text) ?? []
    if (missing.length) task.missing = missing
    this.d.onTask({ ...task })
    if (choice.cloud && !cloud) this.note(task, 'note', 'Master', 'Der Cloud-Server ist nicht eingerichtet. Die Aufgabe läuft lokal.')
    try {
      if (preset) {
        const m = this.d.models()
        const plan = choice.modell ? { ...preset.plan, modell: choice.modell } : preset.plan
        const model = plan.modell === 'stark' ? m.executorHeavy : m.executorDefault
        this.update(task, { plan, model, budget: BUDGET[plan.komplexitaet], budgetUsd: this.sized(task, plan.komplexitaet), workflowId: preset.workflowId })
        this.update(task, this.planned(task, plan))
        this.note(task, 'note', 'Master', `Workflow „${preset.name}“ gestartet, ohne neuen Plan (Modell ${model}${choice.modell ? ', von dir gewählt' : ''}).`)
        if (preset.workflowId) this.zwischenmeldung(task.id, `Ich starte den Workflow „${preset.name}“.`)
        await this.loop(task)
        return
      }
      await this.plan(task, choice)
    } catch (err) {
      this.fail(task, err)
    }
  }

  private async plan(task: Task, choice: { modell?: Plan['modell'] } = {}): Promise<void> {
    const team = task.team
    const m = this.d.models()
    this.update(task, { status: 'planung', failedStep: undefined })
    // SCHNELLWEG: Eine kurze Frage ohne Arbeitsauftrag geht ohne Planer direkt an das Team, eine Antwort, keine Prüfung.
    if (!task.aenderungen?.length && !task.auftragVon && !task.uebergabe && !task.workflowId && istSchnellFrage(task.text)) {
      const plan: Plan = { art: 'frage', komplexitaet: 'S', modell: choice.modell ?? 'standard', kriterien: [], auftrag: task.text }
      this.update(task, { plan, model: plan.modell === 'stark' ? m.executorHeavy : m.executorDefault, budget: BUDGET.S, budgetUsd: this.sized(task, 'S') })
      this.update(task, this.planned(task, plan))
      await this.loop(task)
      return
    }
    // Mit Stand-Datei ersetzt sie den bisherigen „vorherigen Stand“; eine offene Rückfrage geht trotzdem mit.
    let chat = ''
    try {
      chat = this.d.chatContext?.(task) ?? ''
    } catch {
      chat = ''
    }
    const previous = chat ? (this.askedBack.get(this.contextKey(task)) ?? '') : (this.lastContext.get(this.contextKey(task)) ?? '')
    this.askedBack.delete(this.contextKey(task))
    const planned = await this.step(task, {
      role: 'orchestrator',
      model: m.orchestrator,
      system: this.d.orchestratorSystem(team),
      prompt: orchestratorPrompt(textMitAenderungen(task.text, task.aenderungen), this.d.memoryIndex(team, task.text), previous, this.d.today?.() ?? '', chat, this.safe(() => this.d.merksaetze?.(team)) ?? ''),
      tools: false,
      // ERST ANTWORTEN: Die Antwort steht im Plan vorn und erscheint schon, während der Rest entsteht.
      stream: true
    })
    const parsed = parsePlan(planned.text, task.text, team)
    const plan = parsed.rueckfrage || !choice.modell ? parsed : { ...parsed, modell: choice.modell }
    if (plan.rueckfrage) {
      this.lastContext.set(this.contextKey(task), `Thomas: ${task.text.slice(0, 500)}\nDer Planer fragte zurück: ${plan.rueckfrage}`)
      this.askedBack.set(this.contextKey(task), `Thomas: ${task.text.slice(0, 500)}\nDer Planer fragte zurück: ${plan.rueckfrage}`)
      this.update(task, { plan, status: 'wartet' })
      this.note(task, 'assistant', 'Planer', plan.rueckfrage)
      this.ask(task, { team, taskId: task.id, kind: 'rueckfrage', title: 'Rückfrage vom Planer', detail: plan.rueckfrage, actions: [{ id: 'ok', label: 'Gelesen', primary: true }] })
      return
    }
    const model = plan.modell === 'stark' ? m.executorHeavy : m.executorDefault
    this.update(task, { plan, model, budget: BUDGET[plan.komplexitaet], budgetUsd: this.sized(task, plan.komplexitaet) })
    this.update(task, this.planned(task, plan))
    try {
      this.d.planned?.(task, plan)
    } catch {
      // Übergaben sind ein Zusatz, der Plan gilt trotzdem.
    }
    const c = criticsFor(plan, team)
    const critics = c.combined ? '' : `\nKritik: ${c.angles.map((a) => `„${a}“`).join(', ')}.`
    this.note(task, 'note', 'Planer', `Plan steht (Stufe ${plan.komplexitaet}, Modell ${model}${choice.modell ? ', von dir gewählt' : ''}). Geprüft wird:\n${plan.kriterien.map((k) => `• ${k}`).join('\n')}${critics}`)
    this.zwischenmeldung(task.id, plan.antwort || (plan.art === 'frage' ? '' : `Verstanden, ich fange an. Am Ende muss stimmen:\n${plan.kriterien.map((k) => `- ${k}`).join('\n')}`))
    await this.loop(task)
  }

  /** Ausführen, prüfen und kritisieren, bis freigegeben oder eine Abbruchgrenze greift. */
  private async loop(task: Task): Promise<void> {
    if (task.attempts === 0 && !task.workspace && this.d.prepare) {
      const ws = await this.d.prepare(task)
      if (ws) {
        this.update(task, { workspace: ws })
        this.note(task, 'note', 'Master', ws.note ? ws.note : `Arbeits-Branch ${ws.branch} im Projekt ${ws.project}.`)
      }
    }
    for (;;) {
      // AUFTRAG: Läuft noch ein Auftrag (neuer Versuch nach einem Fehler), wartet die Aufgabe weiter. Sind Ergebnisse
      // noch nicht angekommen (die Fortsetzung scheiterte), geht es mit ihnen in derselben Sitzung weiter.
      const pending = this.delegationOf(task)
      if (pending === 'warten') {
        this.waitForOrders(task, task.result, task.sessionId)
        return
      }
      const ran = pending ? await this.continueWith(task, { text: task.result ?? '', sessionId: task.sessionId, tokens: 0 }, pending) : await this.runExecutor(task)
      // REMOTE: der Job läuft auf dem Server weiter, resumeRemote setzt fort.
      if (!ran) return
      // AUFTRAG: wartet die Aufgabe auf ein anderes Team, endet der Ablauf hier; continueOrders setzt fort.
      const exec = await this.orders(task, ran)
      if (!exec) return
      if (!(await this.afterExecute(task, exec))) return
    }
  }

  // ── AUFTRAG: Warten auf Aufträge an andere Teams ─────────────────────────────

  private delegationOf(task: Task): Delegation {
    try {
      return this.d.delegation?.(task) ?? null
    } catch {
      return null
    }
  }

  /**
   * Nach einem Lauf: laufen noch Aufträge, wartet die Aufgabe (Ergebnis und Sitzung gemerkt) und gibt null
   * zurück. Sind Ergebnisse da, geht es in derselben Sitzung mit ihnen weiter, so oft wie nötig.
   */
  private async orders(task: Task, exec: StepResult): Promise<StepResult | null> {
    // Jede Runde ist ein Modell-Lauf: höchstens so viele, wie es Aufträge geben kann, plus eine.
    for (let runde = 0; runde <= MAX_ORDER_ROUNDS; runde++) {
      const d = this.delegationOf(task)
      if (!d) return exec
      if (d === 'warten') return this.waitForOrders(task, exec.text, exec.sessionId)
      exec = await this.continueWith(task, exec, d)
    }
    return exec
  }

  /** Aufgabe wartet auf Aufträge: Ergebnis und Sitzung gemerkt, keine Spur belegt. */
  private waitForOrders(task: Task, text: string | undefined, sessionId: string | undefined): null {
    this.update(task, { result: text || task.result, sessionId: sessionId ?? task.sessionId, status: 'wartet', auftragWarten: { seit: new Date().toISOString() } })
    // VORGABEN: Eine offene Änderung geht mit dem nächsten Schritt mit (er hält dafür kurz an), also nach den Aufträgen.
    this.note(task, 'note', 'Master', this.aendernd.has(task.id) ? 'Wartet auf das Ergebnis des anderen Teams. Danach geht es hier mit deiner Änderung weiter.' : 'Wartet auf das Ergebnis des anderen Teams. Danach geht es hier von selbst weiter.')
    return null
  }

  /** Lauf mit den Ergebnissen; erst wenn er durchlief, gelten sie als gemeldet (sonst bekommt der nächste Versuch sie erneut). */
  private async continueWith(task: Task, prev: StepResult, d: Exclude<Delegation, 'warten' | null>): Promise<StepResult> {
    const exec = await this.continueRun(task, prev, d.prompt)
    try {
      d.gemeldet?.()
    } catch {
      // Merker sind ein Zusatz.
    }
    return exec
  }

  /**
   * Eigene Freigabe für sehr token-intensive Aufgaben: vor der Ausführung (Schätzung der Stufe) und vor jedem
   * weiteren Lauf (echter Verbrauch). Ohne Zustimmung endet die Aufgabe als verworfen.
   */
  private async tokenPruefen(task: Task): Promise<void> {
    this.haltNow(task, 'executor')
    if (!this.d.tokenSchwelle || !this.d.tokenFreigabe) return
    const stand: TokenStand = { schwelle: this.d.tokenSchwelle(), schaetzung: this.d.tokenNurVerbrauch?.() ? 0 : task.plan?.art === 'frage' ? BUDGET.S : BUDGET[task.plan?.komplexitaet ?? 'M'], verbraucht: task.tokens }
    if (!tokenFragt(stand, task.tokenFreigabe)) return
    const ok = await this.d.tokenFreigabe(task, stand)
    if (this.aborted.has(task.id)) throw new Error('Abgebrochen.')
    // ANHALTEN: Die offene Token-Frage schließt beim Anhalten mit Nein; das ist dann kein Verwerfen.
    this.haltNow(task, 'executor')
    if (!ok) {
      this.aborted.set(task.id, 'Verworfen: ohne Freigabe für die sehr token-intensive Aufgabe.')
      throw new Error('Abgebrochen.')
    }
    this.update(task, { tokenFreigabe: tokenBis(stand) })
  }

  /** Ausführung in derselben Sitzung mit einer neuen Nachricht (Ergebnisse der Aufträge). Zählt nicht als Nachbesserung. */
  private async continueRun(task: Task, prev: StepResult, prompt: string): Promise<StepResult> {
    const sessionId = prev.sessionId ?? task.sessionId
    this.update(task, { status: 'ausfuehrung', ...(sessionId ? { sessionId } : {}) })
    await this.tokenPruefen(task)
    // Ohne Sitzung (neuer Versuch in einer anderen Spur) kennt der Ausführer den Auftrag nicht: ganzer Auftrag vorweg.
    const full = sessionId ? prompt : [executorPrompt(task.plan!, undefined, task.workspace, undefined, task.text), this.safe(() => this.d.executorContext?.(task)), prompt].filter(Boolean).join('\n\n')
    return this.stepContinued(task, { role: 'executor', model: task.model!, system: this.d.executorSystem(task.team), prompt: full, tools: true, resume: sessionId, stream: true })
  }

  /** Aufgaben, die gerade auf Aufträge an andere Teams warten. */
  waitingForOrders(): Task[] {
    return [...this.tasks.values()].filter((t) => t.status === 'wartet' && !!t.auftragWarten)
  }

  /** Aufträge einer Aufgabe setzen (Stand der Kinder, „gemeldet“). */
  setOrders(taskId: string, auftraege: Task['auftraege']): void {
    const task = this.tasks.get(taskId)
    if (task) this.update(task, { auftraege })
  }

  /**
   * Die Ergebnisse sind da: die wartende Aufgabe läuft in ihrer Spur weiter (der Aufrufer reiht das ein, wenn
   * die Spur frei ist), danach wie gewohnt Prüfung und Freigabe.
   */
  async continueOrders(taskId: string): Promise<void> {
    const task = this.tasks.get(taskId)
    if (!task?.auftragWarten) return
    // Inzwischen verworfen oder anders beendet: nur den Merker aufräumen.
    if (task.status !== 'wartet' || !task.plan) return this.update(task, { auftragWarten: undefined })
    const d = this.delegationOf(task)
    if (d === 'warten') return
    this.current.set(laneOf(task), task.id)
    this.update(task, { auftragWarten: undefined })
    try {
      const prev: StepResult = { text: task.result ?? '', sessionId: task.sessionId, tokens: 0 }
      let exec = await this.continueWith(task, prev, d ?? { prompt: 'Die Aufträge an andere Teams sind abgeschlossen. Mach deinen Auftrag jetzt fertig und liefere das vollständige Ergebnis.' })
      const done = await this.orders(task, exec)
      if (!done) return
      exec = done
      if (await this.afterExecute(task, exec)) await this.loop(task)
    } catch (err) {
      this.fail(task, err)
    }
  }

  /**
   * REMOTE: Läuft dieser Versuch in der Cloud? Aufgaben mit Oberflächen-Entwurf oder Umsetzung brauchen den
   * Canvas und laufen lokal weiter, mit Hinweis. Ohne Projekt oder ohne eigene Arbeitskopie (worktree) gibt es
   * nichts, was sicher auf dem Server laufen könnte: ebenfalls lokal mit Hinweis.
   */
  private remoteFor(task: Task): { system: string; dir: string } | null {
    if (!task.remote) return null
    const plan = task.plan!
    const local = (why: string): null => {
      this.update(task, { remote: undefined })
      this.note(task, 'note', 'Master', why)
      return null
    }
    if (plan.oberflaeche || plan.umsetzung || task.implement) return local('Aufgaben mit Oberflächen-Entwurf laufen lokal, nicht in der Cloud: der Entwurf auf dem Canvas braucht deine Freigabe. Die Aufgabe läuft jetzt auf diesem PC.')
    if (task.workspace && !task.workspace.worktree) return local('In die Cloud gehen nur Aufgaben mit eigener Arbeitskopie. Die Aufgabe läuft auf diesem PC.')
    const where = task.workspace && this.d.runRemote ? this.d.remoteExecutor?.(task) : undefined
    if (!where) return local('Für die Cloud fehlt ein Projekt oder der Server. Die Aufgabe läuft lokal.')
    return where
  }

  /**
   * GESPRÄCH: Die zuletzt beendete Aufgabe dieses Chats, deren Sitzung weitergeführt wird, wie ein Gespräch in der
   * Claude App. null = neue Sitzung: erste Nachricht, anderes Team, Cloud-Lauf, oder die letzte Aufgabe endete mit
   * einem Fehler (ihre Sitzung könnte beschädigt sein). Benutzt eine offene Aufgabe die Sitzung noch, bleibt sie ihr.
   */
  private vorigeSitzung(task: Task): Task | null {
    if (!task.chatId) return null
    const chat = [...this.tasks.values()].filter((t) => t.id !== task.id && t.chatId === task.chatId && t.attempts > 0).sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    const vor = chat.at(-1)
    if (!vor?.sessionId || vor.team !== task.team || vor.remote || !beendet(vor)) return null
    return chat.some((t) => t.sessionId === vor.sessionId && !beendet(t)) ? null : vor
  }

  /**
   * Ein Ausführungsversuch. Lokal: das Ergebnis des Laufs. In der Cloud: null, sobald der Job auf dem Server
   * gestartet ist. Die Aufgabe steht dann auf „cloud“, belegt das Team nicht und wartet auf resumeRemote.
   */
  private async runExecutor(task: Task): Promise<StepResult | null> {
    const plan = task.plan!
    // ANHALTEN: vor dem neuen Versuch. Er zählt dann nicht als begonnen, Fortsetzen startet ihn wie gewohnt.
    if (this.halting.has(task.id)) {
      this.neuerVersuch.add(task.id)
      this.haltNow(task, 'executor')
    }
    const remote = this.remoteFor(task)
    this.update(task, { status: task.attempts === 0 ? 'ausfuehrung' : 'nachbessern', attempts: task.attempts + 1, failedStep: undefined })
    try {
      await this.tokenPruefen(task)
    } catch (err) {
      // Angehalten, während die Frage nach dem Token-Verbrauch offen war: der Versuch hat nicht begonnen.
      if (err instanceof Angehalten) {
        this.update(task, { attempts: task.attempts - 1 })
        this.neuerVersuch.add(task.id)
      }
      throw err
    }
    // In der Cloud nennt der Auftrag den Aufgabenordner auf dem Server, nicht den lokalen.
    const workspace = remote && task.workspace ? { ...task.workspace, path: remote.dir, worktree: false } : task.workspace
    // GESPRÄCH: Die erste Ausführung setzt das Gespräch dieses Chats fort. Nachbesserungen bleiben in der eigenen Sitzung.
    const vor = task.attempts === 1 && !remote ? this.vorigeSitzung(task) : null
    if (vor?.webContent) {
      // Gelesene Webinhalte stehen weiter in der Sitzung: die Vorsicht beim Lernen gilt auch hier.
      this.web.add(task.id)
      this.update(task, { webContent: true })
    }
    const auftrag = executorPrompt(plan, task.verdict?.verletzt, workspace, plan.oberflaeche ? this.d.uiBrief?.(task) : undefined, task.attempts > 1 ? undefined : textMitAenderungen(task.text, task.aenderungen))
    const mitKontext = (fortgesetzt: boolean): string => [fortgesetzt ? folgeHinweis(vor?.status === 'verworfen') : '', auftrag, this.safe(() => this.d.executorContext?.(task, fortgesetzt))].filter(Boolean).join('\n\n')
    const req: StepRequest = {
      role: 'executor',
      model: task.model!,
      system: remote ? remote.system : this.d.executorSystem(task.team),
      prompt: mitKontext(!!vor),
      tools: true,
      resume: task.attempts > 1 ? task.sessionId : vor?.sessionId,
      // Ist die Sitzung weg (anderer Ordner, aufgeräumt), startet der Lauf neu und bekommt die letzten Antworten mit.
      ...(vor ? { gespraech: true, fallbackPrompt: mitKontext(false) } : {}),
      stream: true,
      ...(plan.art === 'frage' ? { maxTurns: 15 } : {})
      // Keine Kostengrenze mehr: Thomas will keine Budget-Unterbrechungen. Kosten werden weiter gezählt und angezeigt.
    }
    if (!remote) {
      // LIEFERN: nie auf dem Standard-Branch oder dem Branch eines anderen Chats arbeiten.
      const hinweis = this.d.vorAusfuehrung ? await this.d.vorAusfuehrung(task) : ''
      if (hinweis) this.note(task, 'note', 'Master', hinweis)
      return this.stepContinued(task, req)
    }
    if (this.aborted.has(task.id)) throw new Error('Abgebrochen.')
    this.haltNow(task, 'executor')
    const role = this.begin(task, req)
    let job: { jobId: string; jobs?: number }
    try {
      job = await this.d.runRemote!(task, req)
    } catch (err) {
      if (role) this.update(task, { agents: withAgent(task.agents, role, undefined, () => ({ state: 'fehler' }), req.model) })
      throw err
    }
    // Die Nummer schreibt remote.ts vor dem Senden fest (task.remote.jobs); hier nur übernehmen.
    const jobs = job.jobs ?? (task.remote?.jobs ?? 0) + 1
    this.update(task, { status: 'cloud', remote: { ...task.remote, state: 'laeuft', jobId: job.jobId, jobs, since: new Date().toISOString(), lines: undefined, error: undefined, cleaned: undefined } })
    this.note(task, 'note', 'Master', jobs === 1 ? 'Läuft jetzt in der Cloud auf deinem Server. BaxOS darf geschlossen werden, das Ergebnis wird beim nächsten Abgleich abgeholt.' : 'Die Nachbesserung läuft in der Cloud.')
    return null
  }

  /**
   * Ausführung mit automatischer Fortsetzung: erreicht ein Lauf die Höchstzahl an Schritten, geht dieselbe
   * Sitzung mit „mach weiter“ weiter, höchstens MAX_TURN_CONTINUES Mal. Danach endet die Aufgabe mit Fehler
   * (erneut versuchbar), statt ein halbes Ergebnis als fertig zu prüfen.
   */
  private async stepContinued(task: Task, req: StepRequest): Promise<StepResult> {
    let r = await this.step(task, req)
    // Fragen sind kurz gedacht: höchstens eine Fortsetzung.
    const max = task.plan?.art === 'frage' ? 1 : MAX_TURN_CONTINUES
    // RUNDEN: Lief seit der letzten Fortsetzung eine neue Kritikerrunde, ist das Fortschritt und die Zählung beginnt neu.
    let runde = this.d.runden?.(task) ?? 0
    for (let n = 1; r.stopped === 'turns'; n++) {
      const jetzt = this.d.runden?.(task) ?? 0
      if (jetzt > runde) n = 1
      runde = jetzt
      if (n > max) throw new Error(`Die Aufgabe brauchte auch nach ${max} Fortsetzung${max === 1 ? '' : 'en'} noch mehr Schritte. Teile sie in kleinere Aufträge auf oder versuch es erneut.`)
      if (r.sessionId) this.update(task, { sessionId: r.sessionId })
      await this.tokenPruefen(task)
      this.note(task, 'note', 'Master', `Viele Arbeitsschritte: die Ausführung macht automatisch weiter (${n} von ${max}).`)
      r = await this.step(task, { ...req, resume: r.sessionId ?? req.resume, prompt: CONTINUE_PROMPT })
    }
    return r
  }

  /**
   * Bleibt nach der Ausführung etwas in der Arbeitskopie uncommittet, erinnert BaxOS das Team genau einmal in derselben
   * Sitzung. So scheitert „Freigeben und zusammenführen“ nicht erst nach der Entscheidung von Thomas. BaxOS committet
   * und verwirft selbst nichts; bleibt etwas übrig, steht es im Chat. Das Ergebnis des Laufs bleibt unverändert.
   */
  private async remindCommit(task: Task, exec: StepResult): Promise<StepResult> {
    if (!this.d.uncommitted || !(task.workspace?.worktree || task.workspace?.chat) || task.remote || task.plan?.art === 'frage' || exec.stopped === 'budget' || !(exec.sessionId ?? task.sessionId)) return exec
    const count = (): Promise<number> => this.d.uncommitted!(task).catch(() => 0)
    const n = await count()
    if (!n) return exec
    // Das Ergebnis schon merken: scheitert die Erinnerung, geht es nicht verloren.
    this.update(task, { result: exec.text || task.result })
    this.note(task, 'note', 'Master', n === 1 ? 'In der Arbeitskopie ist noch 1 Änderung nicht committet. Das Team sichert sie jetzt.' : `In der Arbeitskopie sind noch ${n} Änderungen nicht committet. Das Team sichert sie jetzt.`)
    const r = await this.continueRun(task, exec, COMMIT_PROMPT)
    const rest = await count()
    if (rest) this.note(task, 'note', 'Master', rest === 1 ? '1 Änderung ist nicht committet geblieben. Zusammenführen geht erst, wenn sie committet oder verworfen ist.' : `${rest} Änderungen sind nicht committet geblieben. Zusammenführen geht erst, wenn sie committet oder verworfen sind.`)
    return { ...exec, sessionId: r.sessionId ?? exec.sessionId }
  }

  /**
   * Nach der Ausführung: Prüfung, Kritik, dann Freigabe, Eskalation oder Pause. true = nachbessern, also
   * ein weiterer Versuch der Ausführung.
   */
  private async afterExecute(task: Task, ran: StepResult): Promise<boolean> {
    const plan = task.plan!
    const exec = await this.remindCommit(task, ran)
    this.unterNote.delete(task.id)
    this.update(task, { result: exec.text || task.result, sessionId: exec.sessionId ?? task.sessionId, status: 'pruefung' })
    // Frage: die Antwort geht direkt an Thomas, ohne Kriterien, Prüfung und Kritik.
    if (plan.art === 'frage' && exec.stopped !== 'budget') {
      this.update(task, { verdict: { pass: true, verletzt: [], hinweise: '' } })
      this.unreviewed.add(task.id)
      await this.approve(task, false)
      return false
    }
    if (exec.stopped === 'budget') {
      const empty = !task.result?.trim() && !task.outputs?.length
      this.budgetPause(task, [empty ? 'Die Kostengrenze war erreicht, bevor ein Ergebnis da war.' : 'Die Kostengrenze wurde während der Ausführung erreicht, das Ergebnis ist eventuell unvollständig.'], empty)
      return false
    }

    // Bei Projekt-Aufgaben sehen Prüfung und Kritik, was sich im Code wirklich geändert hat.
    const changes = task.workspace && this.d.review ? await this.d.review(task).catch((e: unknown) => `Änderungen konnten nicht gelesen werden: ${e instanceof Error ? e.message : String(e)}`) : ''
    const artifacts = this.d.artifacts?.(task) ?? ''
    // UMSETZUNG: Projektprüfung durch BaxOS vor Prüfung und Kritik. Rot geht ohne Modellaufruf als Mangel zurück.
    const gated = this.d.gate ? await this.d.gate(task) : []
    // EINFACH: Ohne „Ergebnisse prüfen lassen“ keine Prüfung und keine Kritik. Nur rote Projekttests gehen zurück.
    // ENTSCHLACKT: Bei Content und Marketing zählen nur die festen Sperren (Safe-Zone); der Rest ist ein Hinweis.
    let nurSperren = false
    try {
      nurSperren = this.d.nurSperren?.(task) === true
    } catch {
      /* Im Zweifel mit voller Prüfung. */
    }
    // ABNAHME: gilt auch ohne „Ergebnisse prüfen lassen“, sie ist der einzige Blick auf das fertige Bild oder Video.
    const abnahme = gated.length ? null : await this.abnehmen(task)
    if (abnahme && !abnahme.ok) {
      // Hat das Team nach einer Rückgabe nichts Neues geliefert, bringt eine weitere nichts.
      const neu = this.abnahmeStand.get(task.id) !== abnahme.stand
      this.abnahmeStand.set(task.id, abnahme.stand)
      const zurueck = neu && task.attempts < MAX_ATTEMPTS
      this.update(task, { verdict: { pass: false, verletzt: abnahme.maengel, hinweise: '' }, critiques: [], ...(zurueck ? {} : { result: [abnahme.bericht, task.result ?? ''].filter(Boolean).join('\n\n') }) })
      if (zurueck) {
        this.defects.set(task.id, [...(this.defects.get(task.id) ?? []), ...abnahme.maengel])
        this.note(task, 'note', 'Kritiker', `${abnahme.kurz} Zurück ans Team (${task.attempts} von ${MAX_ATTEMPTS - 1}):\n${abnahme.maengel.map((v) => `• ${v}`).join('\n')}`)
        return true
      }
      // Keine Sackgasse: Thomas bekommt die beste Fassung mit der ehrlichen Note.
      this.unreviewed.add(task.id)
      this.unterNote.add(task.id)
      await this.approve(task, false)
      return false
    }
    if (abnahme?.bericht) this.update(task, { result: [abnahme.bericht, task.result ?? ''].filter(Boolean).join('\n\n') })
    if (((this.d.reviewOn && !this.d.reviewOn()) || nurSperren) && !gated.length) {
      const tipps = this.d.hinweise ? await this.d.hinweise(task).catch(() => [] as string[]) : []
      if (tipps.length) this.note(task, 'note', 'BaxOS', `Hinweise (sperren nicht, nur zur Info):\n${tipps.map((v) => `• ${v}`).join('\n')}`)
      this.update(task, { verdict: { pass: true, verletzt: [], hinweise: '' }, critiques: [] })
      this.unreviewed.add(task.id)
      await this.approve(task, false)
      return false
    }
    const { verdict, critiques } = gated.length ? { verdict: { pass: false, verletzt: gated, hinweise: '' }, critiques: [] as Critique[] } : await this.check(task, plan, this.mitGesagtem(task, exec.text), changes, artifacts)
    const fromCritic = defectsFrom(critiques)
    const defects = [...verdict.verletzt, ...fromCritic]
    const ok = verdict.pass && fromCritic.length === 0
    const fp = fingerprint(defects)
    const repeated = !ok && fp === task.lastFingerprint
    this.update(task, { verdict: { ...verdict, pass: ok, verletzt: defects }, lastFingerprint: fp, critiques })

    if (ok) {
      await this.approve(task, false)
      return false
    }
    // KLAR: Welche Prüfung abgelehnt hat, steht vorn auf der Karte.
    const reasonOf = gated.length ? `Gesperrt von der festen Prüfung (${pruefName(gated[0])}).` : verdict.pass ? 'Der Kritiker hat einen schweren Einwand.' : 'Der Abgleich mit dem Plan hat Lücken gefunden.'
    if (repeated) {
      this.escalate(task, `Derselbe Mangel trat zweimal auf.${reasonOf ? ` ${reasonOf}` : ''}`)
      return false
    }
    if (task.attempts >= MAX_ATTEMPTS) {
      this.escalate(task, `Zwei Nachbesserungen haben nicht gereicht.${reasonOf ? ` ${reasonOf}` : ''}`)
      return false
    }
    this.defects.set(task.id, [...(this.defects.get(task.id) ?? []), ...defects])
    this.note(task, 'note', gated.length ? 'BaxOS' : verdict.pass ? 'Kritik' : 'Haiku', `Nachbesserung nötig:\n${defects.map((v) => `• ${v}`).join('\n')}`)
    return true
  }

  /** ABNAHME: Kritiker fragen, sichtbar als „Kritik“ in der Leiste. Fällt er aus, steht das offen im Chat. */
  private async abnehmen(task: Task): Promise<Abnahme | null> {
    if (!this.d.abnahme) return null
    if (this.aborted.has(task.id)) throw new Error('Abgebrochen.')
    this.haltNow(task, 'critic')
    let a: Abnahme | null = null
    let t0 = 0
    const req = { role: 'critic' as const, angle: 'Abnahme', model: this.d.models().executorHeavy }
    try {
      a = await this.d.abnahme(task, () => {
        t0 = Date.now()
        this.begin(task, req)
      })
      if (t0) {
        this.book(task, req, { text: '', tokens: 0 }, Date.now() - t0)
        this.update(task, {})
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      if (t0) this.update(task, { agents: withAgent(task.agents, 'kritik', req.angle, () => ({ state: this.halting.has(task.id) ? 'geplant' : 'fehler', seit: undefined }), req.model) })
      if (this.aborted.has(task.id) || message === 'Abgebrochen.') {
        // Anhalten: „Fortsetzen“ prüft das vorhandene Ergebnis noch einmal.
        if (!this.aborted.has(task.id)) this.haltNow(task, 'critic')
        throw err
      }
      this.note(task, 'note', 'Kritiker', `Die Abnahme ist ausgefallen, das Ergebnis ist ungeprüft: ${message}`)
    }
    if (this.aborted.has(task.id)) throw new Error('Abgebrochen.')
    this.haltNow(task, 'critic')
    return a
  }

  // ── REMOTE: Fortsetzung nach dem Cloud-Job ──────────────────────────────────

  /**
   * Der Cloud-Job ist fertig und sein Branch liegt in der lokalen Arbeitskopie (remote.ts). Ab hier läuft alles
   * wie lokal: Projektprüfung, Prüfung, Kritik, Freigabe; bei Mängeln eine Nachbesserung als neuer Job. Der
   * Aufrufer reiht das als Auftrag des Teams ein (busy/Warteschlange), nie parallel zu einem lokalen Lauf.
   */
  async resumeRemote(taskId: string, exec: StepResult): Promise<void> {
    const task = this.tasks.get(taskId)
    if (!task || task.status !== 'cloud' || !task.plan) return
    this.current.set(laneOf(task), task.id)
    try {
      this.book(task, { role: 'executor', model: task.model ?? '' }, exec)
      this.update(task, { remote: { ...task.remote, state: 'fertig', lines: undefined, error: undefined, costUsd: (task.remote?.costUsd ?? 0) + (exec.costUsd ?? 0) } })
      if (await this.afterExecute(task, exec)) await this.loop(task)
    } catch (err) {
      this.fail(task, err)
    }
  }

  /** Der Cloud-Job ist gescheitert, abgebrochen oder lief nicht mehr: die Aufgabe endet mit Fehler (erneut versuchbar). */
  remoteFailed(taskId: string, message: string, state: 'fehler' | 'abgebrochen' = 'fehler', partial?: { costUsd: number; tokens: number }): void {
    const task = this.tasks.get(taskId)
    if (!task || task.status !== 'cloud') return
    this.stage.set(task.id, 'ausfuehrung')
    // Teilkosten des gescheiterten Jobs zählen für die Aufgabe (und ihre Budgetbremse) wie lokal.
    if (partial && (partial.costUsd > 0 || partial.tokens > 0)) {
      task.tokens += partial.tokens
      task.costUsd = (task.costUsd ?? 0) + partial.costUsd
    }
    const cost = (task.remote?.costUsd ?? 0) + (partial?.costUsd ?? 0)
    this.update(task, { agents: withAgent(task.agents, 'ausfuehrung', undefined, () => ({ state: 'fehler' }), task.model ?? ''), remote: { ...task.remote, state, endedAt: new Date().toISOString(), ...(cost ? { costUsd: cost } : {}) } })
    this.fail(task, new Error(message))
  }

  /** Stand des Cloud-Jobs an der Aufgabe merken (letzte Zeilen, Abgleichsfehler, Aufräumen). */
  setRemote(taskId: string, patch: Partial<RemoteTaskState>): void {
    const task = this.tasks.get(taskId)
    if (!task?.remote) return
    const next = { ...task.remote, ...patch }
    if (JSON.stringify(next) === JSON.stringify(task.remote)) return
    this.update(task, { remote: next })
  }

  /**
   * Prüfung und Kritik. Stufe S: ein gemeinsamer Aufruf. M und L: Prüfung, nach bestandener
   * Prüfung ein bis drei Kritiker. Unlesbare Kritik hält nichts auf, sie steht als Vermerk im Chat.
   */
  private async check(task: Task, plan: Plan, result: string, changes: string, artifacts: string): Promise<{ verdict: Verdict; critiques: Critique[] }> {
    const m = this.d.models()
    const { combined, angles } = criticsFor(plan, task.team)
    const critiques: Critique[] = []
    const unreadable: string[] = []
    let verdict: Verdict
    // VORGABEN: Prüfung und Kritik messen an Thomas' Text, nicht nur an der Kurzfassung im Plan.
    const vorgaben = this.vorgaben(task)
    if (combined) {
      const r = await this.step(task, { role: 'analyzer', model: m.analyzer, system: CHECK_AND_CRITIC_SYSTEM, prompt: checkAndCriticPrompt({ plan, result, changes, artifacts, vorgaben, blickwinkel: angles[0] }), tools: false, stream: false, angle: angles[0] })
      const both = parseCheckAndCritique(r.text, angles[0], parseVerdict)
      verdict = both.verdict
      if (both.critique) critiques.push(both.critique)
      else unreadable.push(angles[0])
    } else {
      const r = await this.step(task, { role: 'analyzer', model: m.analyzer, system: ANALYZER_SYSTEM, prompt: analyzerPrompt(plan, result, changes, artifacts, vorgaben), tools: false, stream: false })
      verdict = parseVerdict(r.text)
      if (verdict.pass) {
        // TEMPO: alle Blickwinkel in einem Aufruf statt einer nach dem anderen.
        const c = await this.step(task, { role: 'critic', model: m.critic ?? m.executorDefault, system: CRITIC_SYSTEM, prompt: criticPrompt({ plan, result, changes, artifacts, vorgaben, blickwinkel: angles }), tools: false, stream: false, angle: critAngle(angles) })
        const parsed = parseCritiques(c.text, angles)
        critiques.push(...parsed.critiques)
        unreadable.push(...parsed.unreadable)
      }
    }
    const several = angles.length > 1
    for (const c of critiques) if (c.punkte.length) this.note(task, 'note', 'Kritik', critiqueNote(c, several))
    if (unreadable.length && (verdict.pass || !combined)) this.note(task, 'note', 'Kritik', `Die Antwort des Kritikers${several ? ` (${unreadable.join(', ')})` : ''} war nicht lesbar. Die Aufgabe läuft ohne diese Kritik weiter.`)
    return { verdict, critiques }
  }

  /** Budget der Aufgabe: Stufe mal Einstellung, plus was der Plan schon gekostet hat (der Plan zählt nicht mit). */
  private sized(task: Task, k: 'S' | 'M' | 'L'): number {
    return BUDGET_USD[k] * (this.d.budgetFactor?.() ?? 1) + (task.costUsd ?? 0)
  }

  private budgetPause(task: Task, open: string[], empty = false): void {
    this.update(task, { status: 'wartet' })
    // VORGABEN: Eine offene Änderung bleibt gemerkt und geht mit, sobald Thomas weitermacht.
    if (this.aendernd.has(task.id)) this.note(task, 'note', 'Master', 'Deine Änderung ist gemerkt. Sie geht mit, sobald du hier weitermachst.')
    const usd = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'USD' })
    // Wohin der Verbrauch ging, je Rolle: so sieht man, ob der Plan oder die Ausführung teuer war.
    const ROLE: Record<string, string> = { plan: 'Plan', ausfuehrung: 'Ausführung', pruefung: 'Prüfung', kritik: 'Kritik', gedaechtnis: 'Gedächtnis' }
    const spent = (task.agents ?? [])
      .filter((a) => a.costUsd > 0)
      .map((a) => `${ROLE[a.role] ?? a.role} ${usd.format(a.costUsd)}`)
      .join(', ')
    this.ask(task, {
      team: task.team,
      taskId: task.id,
      kind: 'budget',
      title: 'Budget fast aufgebraucht',
      detail: `„${task.text.slice(0, 120)}“ hat etwa ${usd.format(task.costUsd ?? 0)} von ${usd.format(this.budgetUsd(task))} verbraucht und die Prüfung noch nicht bestanden.\nOffen: ${open.join(' ')}${spent ? `\nVerbrauch: ${spent}` : ''}`,
      // Ohne Ergebnis gibt es nichts zu übernehmen.
      actions: [{ id: 'continue', label: 'Budget verdoppeln und weiter', primary: true }, ...(empty ? [] : [{ id: 'approve', label: 'Ergebnis so übernehmen' }]), { id: 'discard', label: 'Verwerfen' }]
    })
  }

  private consolidateNeeded(task: Task): boolean {
    // MERKSÄTZE: Änderungen von Thomas während der Arbeit oder ein „merk dir“ lohnen den Gedächtnis-Pfleger auch bei kleinen Aufgaben.
    return task.attempts > 1 || (task.plan?.komplexitaet ?? 'M') !== 'S' || !!task.workspace || (task.critiques ?? []).some((c) => c.punkte.length > 0) || !!task.aenderungen?.length || MERK_WUNSCH.test(task.text) || (!!task.chatId && WENDE.test(task.text))
  }

  private async approve(task: Task, manual: boolean): Promise<void> {
    // VORGABEN: Kam eine Änderung zwischen dem letzten Schritt und der Freigabe an, gilt das Ergebnis nicht: weiter mit ihr.
    if (!manual && this.aendernd.has(task.id) && !this.aborted.has(task.id)) return this.halted(task)
    // Kommt ein Anhalten erst jetzt an, ist die Aufgabe schon fertig: es entfällt. Übernimmt Thomas das Ergebnis von
    // Hand, entfällt auch eine offene Änderung.
    this.halting.delete(task.id)
    this.nurAnhalten.delete(task.id)
    this.aendernd.delete(task.id)
    this.update(task, { status: 'freigegeben', approval: manual ? 'nutzer' : 'pruefung', failedStep: undefined, unchecked: manual && !task.verdict?.pass ? true : undefined })
    // UMSETZUNG: Mit Einwilligung übernimmt der Ablauf Push und Zusammenführen (er startet erst nach diesen Zeilen).
    // Ohne Änderung im Projekt (Frage, Prüfung, Recherche) gibt es nichts zu pushen: keine Freigabe, kein Pull Request.
    const changed = task.workspace && this.d.hasChanges ? await this.d.hasChanges(task).catch(() => true) : true
    const handed = !manual && !!task.workspace && changed && !!this.d.handOff?.(task)
    // ABLAGE/ENTWURF: Arbeit von Content (und anderen Teams ohne Produktcode) geht nie nach GitHub, also kein „Ergebnis prüfen“ mit Push.
    const pruefen = !!task.workspace && !!changed && !handed && (this.d.ausliefern?.(task) ?? true)
    if (task.result?.trim()) {
      // Steht dieser Stand schon im Verlauf (nach einer Eskalation), wird er nicht doppelt gezeigt.
      if (task.shown !== task.result) this.note(task, 'assistant', '', task.result)
    } else this.note(task, 'note', 'Master', 'Die Ausführung hat keinen Ergebnistext geliefert.')
    this.note(task, 'note', manual || this.unreviewed.has(task.id) ? 'Master' : 'Haiku', manual ? (task.verdict?.pass ? 'Von dir freigegeben.' : 'Von dir ohne bestandene Prüfung übernommen.') : this.unreviewed.delete(task.id) ? `${this.unterNote.has(task.id) ? 'Fertig, aber unter der Mindestnote.' : 'Fertig.'}${pruefen ? ' Die Freigabe liegt bei dir: im Master unter „Ergebnis prüfen“.' : ''}` : `Prüfung bestanden${task.attempts > 1 ? ` nach ${task.attempts - 1} Nachbesserung(en)` : ''}.${pruefen ? ' Die Freigabe liegt bei dir: im Master unter „Ergebnis prüfen“.' : ''}`)
    if (task.workspace && !changed) this.note(task, 'note', 'Master', 'Im Projekt hat sich nichts geändert. Es gibt nichts zu pushen.')
    if (task.team === 'baxos' && task.workspace) this.note(task, 'note', 'Master', BAXOS_DONE_NOTE)
    this.lastContext.set(this.contextKey(task), `Thomas: ${task.text.slice(0, 400)}\nErgebnis (gekürzt): ${(task.result ?? '').slice(0, 600)}`)
    let consolidated: Record<string, unknown> | null = null
    let sessionNote: string | null = null
    if (this.consolidateNeeded(task)) {
      try {
        const r = await this.step(task, {
          role: 'consolidator',
          model: this.d.models().analyzer,
          system: CONSOLIDATOR_SYSTEM,
          prompt: consolidatorPrompt(textMitAenderungen(task.text, task.aenderungen), task.result ?? '', this.d.noteIds(), { ...this.d.learnContext(task.team), defects: this.defects.get(task.id) ?? [], critique: critiqueForLearning(task.critiques ?? []), chat: this.safe(() => this.d.consolidatorContext?.(task)) }),
          tools: false,
          stream: false
        })
        const j = extractJson<Record<string, unknown>>(r.text)
        consolidated = j
        if (j && typeof j.titel === 'string' && typeof j.zusammenfassung === 'string') {
          const noteId = this.d.saveSessionNote(task.team, task, { titel: j.titel, zusammenfassung: j.zusammenfassung, fakten: strings(j.fakten).slice(0, 5), links: strings(j.links) })
          sessionNote = noteId
          this.d.learn(task.team, task, j, noteId)
        }
      } catch {
        // Die Gedächtnis-Pflege ist ein Zusatz. Ein Fehler hier ändert nichts an der freigegebenen Aufgabe.
      }
    }
    this.chatDone(task, consolidated, sessionNote)
    // LIEFERN (A1): „Ergebnis prüfen“ erst nach dem Gedächtnis-Pfleger. Vorher hielt ein Klick auf „Freigeben“ in
    // dieser Zeit mit „Das Team arbeitet noch“ an, weil der Pfleger noch auf derselben Spur lief.
    if (pruefen && task.workspace) {
      this.ask(task, {
        team: task.team,
        taskId: task.id,
        kind: 'ergebnis',
        title: manual ? 'Änderungen übernehmen' : 'Ergebnis prüfen',
        detail: `„${task.text.slice(0, 120)}“\n${manual ? 'Von dir freigegeben' : 'Die Prüfung ist bestanden'}. Projekt ${task.workspace.project}, Branch ${task.workspace.branch}. ${manual ? 'Push und Pull Request löst du hier aus.' : 'Sieh dir die Änderungen an und gib sie frei.'}`,
        actions: ergebnisAktionen(task.team)
      })
    }
    // ABNAHME: Unter der Mindestnote zählt in der Skill-Statistik nicht als bestanden.
    this.finish(task, !manual && !this.unterNote.delete(task.id))
    this.d.onTask({ ...task })
  }

  /** Meldet den Ausgang genau einmal je Aufgabe. */
  private finish(task: Task, passed: boolean): void {
    this.gesagt.delete(task.id)
    if (this.outcomes.has(task.id)) return
    this.outcomes.add(task.id)
    const named = this.d.skillsOf ? namedSkills([task.text, task.plan?.auftrag ?? ''], this.d.skillsOf(task.team)) : []
    // Dazu die Skills des eigenen Teams, die der Agent wirklich gelesen hat.
    const read = (task.skillsUsed ?? []).filter((x) => x.startsWith(`${task.team}/`)).map((x) => x.slice(task.team.length + 1))
    const skills = union(named, read)
    this.d.outcome?.({ team: task.team, taskId: task.id, skills, workflowId: task.workflowId, passed, attempts: task.attempts, webContent: this.web.has(task.id) })
  }

  /** Text aus einem Zusatz; ein Fehler dort ergibt leeren Text. */
  private safe(fn: () => string | undefined): string {
    try {
      return fn() ?? ''
    } catch {
      return ''
    }
  }

  private escalate(task: Task, reason: string): void {
    // VORGABEN: Kam inzwischen eine Änderung, entscheidet nicht Thomas über den alten Stand: es geht mit ihr weiter.
    if (this.aendernd.has(task.id) && !this.aborted.has(task.id)) return this.halted(task)
    this.update(task, { status: 'eskaliert' })
    this.chatDone(task)
    // Thomas soll nicht blind entscheiden: der letzte Stand steht im Verlauf, auch wenn die Prüfung ihn nicht durchließ.
    if (task.result?.trim() && task.shown !== task.result) {
      this.note(task, 'note', 'Master', 'Letzter Stand der Ausführung, von der Prüfung nicht durchgelassen:')
      this.note(task, 'assistant', '', task.result)
      this.update(task, { shown: task.result })
    }
    this.note(task, 'note', 'Master', `${reason} Die Aufgabe wartet auf deine Entscheidung.`)
    this.ask(task, {
      team: task.team,
      taskId: task.id,
      kind: 'eskalation',
      title: 'Prüfung nicht bestanden',
      detail: `${reason}\nWoran: ${(task.verdict?.verletzt ?? []).slice(0, 3).map((v) => v.slice(0, 220)).join(' · ') || 'nicht genannt'}\nAufgabe: „${task.text.slice(0, 120)}“`,
      actions: [
        { id: 'retry-strong', label: 'Nochmal mit Opus', primary: true },
        { id: 'approve', label: 'Ergebnis so übernehmen' },
        { id: 'discard', label: 'Verwerfen' }
      ]
    })
  }

  private fail(task: Task, err: unknown): void {
    // ANHALTEN: Der abgebrochene Schritt ist kein Fehler, die Aufgabe bleibt fortsetzbar. Abbrechen geht vor.
    if (this.halting.has(task.id) && !this.aborted.has(task.id)) return this.halted(task)
    this.halting.delete(task.id)
    this.nurAnhalten.delete(task.id)
    this.aendernd.delete(task.id)
    this.neuerVersuch.delete(task.id)
    const moved = this.aborted.has(task.id)
    const message = moved ? this.aborted.get(task.id)! : err instanceof Error ? err.message : String(err)
    const cancelled = moved || message === 'Abgebrochen.'
    this.beforePause.delete(task.id)
    this.update(task, { status: cancelled ? 'verworfen' : 'fehler', failedStep: cancelled ? undefined : (this.stage.get(task.id) ?? 'planung'), paused: undefined })
    this.note(task, cancelled ? 'note' : 'error', cancelled ? 'Master' : '', message)
    this.chatDone(task)
    if (cancelled) return this.finish(task, false)
    this.ask(task, {
      team: task.team,
      taskId: task.id,
      kind: 'fehler',
      title: 'Aufgabe mit Fehler beendet',
      detail: `„${task.text.slice(0, 120)}“\n${message}`,
      actions: [
        { id: 'retry', label: 'Erneut versuchen', primary: true },
        { id: 'discard', label: 'Verwerfen' }
      ]
    })
  }

  // ── ANHALTEN: anhalten und später fortsetzen (shared/anhalten.ts) ─────────────

  /**
   * Die Aufgabe hält an. Der Aufrufer bricht den laufenden Lauf im Agent-Prozess ab; läuft gerade keiner (etwa
   * die Projektprüfung), hält sie vor dem nächsten Schritt. false = nichts, was sich anhalten ließe.
   */
  halt(taskId: string): boolean {
    const task = this.tasks.get(taskId)
    if (!task || !anhaltbar(task) || this.aborted.has(taskId)) return false
    this.halting.add(taskId)
    this.nurAnhalten.add(taskId)
    return true
  }

  /**
   * VORGABEN: Änderung von Thomas während der Arbeit. Sie gilt ab jetzt für Plan, Ausführung, Prüfung und Kritik.
   * true = die Aufgabe hält kurz an (der Aufrufer bricht den laufenden Lauf ab) und geht über aenderungWeiter mit
   * der Änderung weiter. false = sie lässt sich gerade nicht unterbrechen (Cloud, wartet auf andere Teams, fertig).
   */
  aendern(taskId: string, text: string): boolean {
    const task = this.tasks.get(taskId)
    const t = text.trim()
    if (!task || !t || !anhaltbar(task) || this.aborted.has(taskId)) return false
    // Läuft schon ein Anhalten von Thomas (nurAnhalten), bleibt es dabei: die Änderung geht beim Fortsetzen mit.
    // Neue Vorgaben: „derselbe Mangel zweimal“ zählt ab jetzt neu, sonst eskaliert ein Mangel, den die Änderung erst behebt.
    this.update(task, { aenderungen: mitAenderung(task.aenderungen, t), lastFingerprint: undefined })
    const vorige = this.aendernd.get(taskId)
    this.aendernd.set(taskId, vorige ? `${vorige}\n${t}` : t)
    this.halting.add(taskId)
    return true
  }

  /**
   * VORGABEN: Änderung an eine Aufgabe, die auf Aufträge anderer Teams wartet. Sie wird gemerkt und geht mit dem
   * nächsten Schritt mit, sobald die Aufträge zurück sind (der Schritt hält dafür kurz an und setzt mit ihr fort).
   * Kein paralleler Lauf im selben Chat. false = die Aufgabe wartet nicht auf Aufträge.
   */
  aendernNachAuftraegen(taskId: string, text: string): boolean {
    const task = this.tasks.get(taskId)
    const t = text.trim()
    if (!task || !t || task.status !== 'wartet' || !task.auftragWarten || this.aborted.has(taskId)) return false
    this.update(task, { aenderungen: mitAenderung(task.aenderungen, t), lastFingerprint: undefined })
    const vorige = this.aendernd.get(taskId)
    this.aendernd.set(taskId, vorige ? `${vorige}\n${t}` : t)
    this.halting.add(taskId)
    return true
  }

  /** Hält die Aufgabe gerade an (Anhalten gedrückt, der Schritt läuft noch aus)? */
  isHalting(taskId: string): boolean {
    return this.halting.has(taskId)
  }

  /** Abbrechen nach Anhalten: der laufende Schritt endet als verworfen, nicht als angehalten. */
  cancelHalt(taskId: string): void {
    this.halting.delete(taskId)
    this.nurAnhalten.delete(taskId)
    this.aendernd.delete(taskId)
  }

  /** Sitzung des Ausführers, sobald das SDK sie meldet. Gespeichert, damit „Fortsetzen“ sie auch nach einem Neustart findet. */
  setSession(taskId: string, sessionId: string): void {
    const task = this.tasks.get(taskId)
    if (!task || !sessionId || task.sessionId === sessionId) return
    this.update(task, { sessionId })
  }

  /** Angehalten: Stand merken, Zeile im Chat, Eintrag im Master. Die Spur gibt der Aufrufer frei. */
  private halted(task: Task): void {
    this.halting.delete(task.id)
    this.beforePause.delete(task.id)
    const stage = this.stage.get(task.id)
    // Ohne Plan geht es beim Planen weiter, mit Plan nie davor (ein fester Plan bleibt fest).
    const step: TaskStep = !task.plan || task.plan.rueckfrage ? 'planung' : !stage || stage === 'planung' ? 'ausfuehrung' : stage
    const neu = this.neuerVersuch.delete(task.id) && step === 'ausfuehrung'
    // VORGABEN: Für eine Änderung angehalten: kein Eintrag im Master, es geht sofort mit der Änderung weiter. Hat
    // Thomas zugleich „Anhalten“ gedrückt, hält die Aufgabe wie gewohnt; die Änderung geht beim Fortsetzen mit.
    const aenderung = this.aendernd.get(task.id)
    this.aendernd.delete(task.id)
    // Immer aufräumen (nicht nur bei einer Änderung): sonst hielte eine spätere Änderung wie ein Anhalten von Hand.
    const vonHand = this.nurAnhalten.delete(task.id)
    const auto = aenderung !== undefined && !vonHand
    if (auto) {
      this.update(task, { status: 'angehalten', halt: { step, at: new Date().toISOString(), by: 'aenderung', aenderung, ...(neu ? { neu: true } : {}) }, paused: undefined, failedStep: undefined })
      this.note(task, 'note', 'Master', 'Deine Änderung ist beim Team. Es macht damit weiter, Fertiges bleibt.')
      try {
        this.d.aenderungWeiter?.(task)
      } catch {
        // Ohne Weiterleitung bleibt die Aufgabe angehalten; „Fortsetzen“ im Chat nimmt die Änderung mit.
      }
      return
    }
    this.update(task, { status: 'angehalten', halt: { step, at: new Date().toISOString(), by: 'du', ...(neu ? { neu: true } : {}), ...(aenderung !== undefined ? { aenderung } : {}) }, paused: undefined, failedStep: undefined })
    this.note(task, 'note', 'Master', `Angehalten ${HALT_ORT[step]}. ${fortsetzenText(step)} Das geht auch nach dem Ausschalten.`)
    this.ask(task, {
      team: task.team,
      taskId: task.id,
      kind: 'angehalten',
      title: 'Angehalten',
      detail: `„${task.text.slice(0, 120)}“\nAngehalten ${HALT_ORT[step]}. ${fortsetzenText(step)}`,
      actions: [
        { id: 'resume', label: 'Fortsetzen', primary: true },
        { id: 'discard', label: 'Verwerfen' }
      ]
    })
  }

  /**
   * Setzt eine angehaltene oder durch einen Neustart unterbrochene Aufgabe dort fort, wo sie stand: beim Planen
   * mit neuem Plan, in der Ausführung in der Sitzung des Ausführers, in Prüfung oder Kritik mit erneuter Prüfung
   * des vorhandenen Ergebnisses. Danach wie gewohnt. Der Aufrufer reiht das in der Spur der Aufgabe ein, nie
   * parallel zu einem anderen Lauf dieses Chats.
   */
  async resume(taskId: string): Promise<void> {
    const task = this.tasks.get(taskId)
    if (!task || !fortsetzbar(task)) return
    const { step, neu } = task.halt!
    const aenderung = task.halt!.aenderung
    this.current.set(laneOf(task), task.id)
    this.halting.delete(task.id)
    this.nurAnhalten.delete(task.id)
    // Nach einem Neustart galt der Ausgang als gemeldet; jetzt kommt er am Ende.
    this.outcomes.delete(task.id)
    // Gleich als laufend zeigen; der jeweilige Schritt setzt den genauen Status.
    const planen = !task.plan || !!task.plan.rueckfrage
    const status: Task['status'] = planen ? 'planung' : step === 'pruefung' || step === 'kritik' || step === 'freigabe' ? 'pruefung' : task.attempts > 1 || (neu && task.attempts > 0) ? 'nachbessern' : 'ausfuehrung'
    this.update(task, { status: aenderung !== undefined && !planen && task.attempts > 0 ? (task.attempts > 1 ? 'nachbessern' : 'ausfuehrung') : status, halt: undefined, interrupted: undefined, failedStep: undefined, paused: undefined })
    if (aenderung === undefined) this.note(task, 'note', 'Master', `Geht weiter ${HALT_ORT[step]}.`)
    try {
      // VORGABEN: Mit einer Änderung: vor der ersten Ausführung neu planen, danach in der Sitzung des Ausführers mit
      // der Änderung weiter (auch aus Prüfung oder Kritik: das Ergebnis muss die Änderung erst enthalten). Ein fester
      // Plan (Workflow, Umsetzung eines Entwurfs) bleibt fest: die Ausführung bekommt den Text samt Änderungen.
      if (aenderung !== undefined) {
        if (planen) await this.plan(task)
        else if (task.attempts === 0) await (task.workflowId ? this.loop(task) : this.plan(task))
        else await this.resumeExecutor(task, aenderung, !!neu)
      } else if (planen) await this.plan(task)
      else if (task.attempts === 0 || step === 'planung' || neu) await this.loop(task)
      else if (step === 'ausfuehrung') await this.resumeExecutor(task)
      else await this.recheck(task)
    } catch (err) {
      this.fail(task, err)
    }
  }

  /**
   * Ausführung fortsetzen: mit Sitzung macht der Ausführer in ihr weiter (fester Hinweis, nichts doppelt). Fehlt sie,
   * läuft er frisch mit dem Plan und demselben Hinweis, ohne neuen Plan. Zählt nicht als neuer Versuch.
   */
  private async resumeExecutor(task: Task, aenderung?: string, neu = false): Promise<void> {
    const plan = task.plan!
    const sessionId = task.sessionId
    this.update(task, { status: task.attempts > 1 ? 'nachbessern' : 'ausfuehrung' })
    await this.tokenPruefen(task)
    // VORGABEN: Mit einer Änderung ersetzt sie den festen Hinweis zum Fortsetzen.
    const weiter = aenderung !== undefined ? aenderungPrompt(aenderung) : FORTSETZEN_PROMPT
    const fresh = [executorPrompt(plan, task.verdict?.verletzt, task.workspace, plan.oberflaeche ? this.d.uiBrief?.(task) : undefined, task.attempts > 1 ? undefined : textMitAenderungen(task.text, task.aenderungen)), this.safe(() => this.d.executorContext?.(task)), weiter].filter(Boolean).join('\n\n')
    // In einer Nachbesserung gehen die Mängel mit: angehalten kurz vor dem Lauf hat die Sitzung sie noch nicht gesehen.
    // Ebenso, wenn der nächste Versuch nach einer Prüfung gerade beginnen sollte (neu).
    const maengel = (task.attempts > 1 || neu) && task.verdict?.verletzt.length ? `\n\nDiese Runde soll die Mängel aus der letzten Prüfung beheben, falls noch offen:\n${task.verdict.verletzt.map((v) => `- ${v}`).join('\n')}` : ''
    // LIEFERN: auch nach dem Anhalten nur auf dem Branch der Aufgabe weiterarbeiten.
    const hinweis = this.d.vorAusfuehrung ? await this.d.vorAusfuehrung(task) : ''
    if (hinweis) this.note(task, 'note', 'Master', hinweis)
    const ran = await this.stepContinued(task, {
      role: 'executor',
      model: task.model!,
      system: this.d.executorSystem(task.team),
      prompt: sessionId ? weiter + maengel : fresh,
      tools: true,
      resume: sessionId,
      ...(sessionId ? { fallbackPrompt: fresh } : {}),
      stream: true,
      ...(plan.art === 'frage' ? { maxTurns: 15 } : {})
    })
    const exec = await this.orders(task, ran)
    if (!exec) return
    if (await this.afterExecute(task, exec)) await this.loop(task)
  }

  /** Angehalten in Prüfung oder Kritik: das vorhandene Ergebnis wird noch einmal geprüft. */
  private async recheck(task: Task): Promise<void> {
    const exec = await this.orders(task, { text: task.result ?? '', sessionId: task.sessionId, tokens: 0 })
    if (!exec) return
    if (await this.afterExecute(task, exec)) await this.loop(task)
  }

  /** Die Aufgabe wartet auf eine Antwort von Thomas (Freigabe im Master): sichtbar pausiert. */
  /** PARALLEL: Aufgabe in eine andere (freie) Spur umsetzen, bevor sie weiterläuft. */
  setLane(taskId: string, lane: Lane): void {
    const task = this.tasks.get(taskId)
    if (!task) return
    const old = laneOf(task)
    if (this.current.get(old) === taskId) this.current.delete(old)
    // Neue Spur = neuer Arbeitsordner: die alte Sitzung wäre dort nicht auffindbar, also ohne Fortsetzen weiter.
    this.update(task, { lane: lane === task.team ? undefined : lane, sessionId: undefined })
    this.current.set(lane, taskId)
  }

  pause(team: Lane, reason: string): void {
    const task = this.task(team)
    if (!task || task.paused || !['planung', 'ausfuehrung', 'pruefung', 'nachbessern'].includes(task.status)) return
    this.beforePause.set(task.id, task.status)
    this.update(task, { status: 'wartet', paused: { reason, since: new Date().toISOString() } })
  }

  /** Antwort ist da, die Aufgabe läuft weiter. */
  unpause(team: Lane): void {
    const task = this.task(team)
    if (!task?.paused) return
    const status = this.beforePause.get(task.id) ?? 'ausfuehrung'
    this.beforePause.delete(task.id)
    this.update(task, { status, paused: undefined })
  }

  /** Warteschlange des Teams am aktuellen Eintrag zeigen. */
  setQueued(team: Lane, queued: Task['queued']): void {
    const task = this.task(team)
    const next = queued?.length ? queued : undefined
    if (!task || JSON.stringify(task.queued ?? null) === JSON.stringify(next ?? null)) return
    this.update(task, { queued: next })
  }

  /** Push- und PR-Stand einer Projekt-Aufgabe merken. Ein Push ist eine Freigabe durch Thomas. */
  ship(taskId: string, patch: Partial<NonNullable<Task['shipped']>>): void {
    const task = this.tasks.get(taskId)
    if (!task) return
    const shipped = { pushed: false, ...task.shipped, ...patch }
    this.update(task, { shipped, ...(patch.pushed ? { approval: 'nutzer' as const } : {}) })
  }

  /** UMSETZUNG: Stand der Umsetzung an der Aufgabe merken (überlebt einen Neustart über tasks.json). */
  setImplement(taskId: string, implement: Task['implement']): void {
    const task = this.tasks.get(taskId)
    if (task) this.update(task, { implement })
  }

  /** LIEFERN: Stand des Auslieferns an der Aufgabe merken (überlebt einen Neustart über tasks.json). */
  setLiefern(taskId: string, patch: Partial<NonNullable<Task['liefern']>>): void {
    const task = this.tasks.get(taskId)
    if (task) this.update(task, { liefern: { phase: 'pruefen', ...task.liefern, ...patch, at: new Date().toISOString() } })
  }

  /** Thomas gibt ein geprüftes Ergebnis selbst frei (Master „Ergebnis prüfen“). */
  confirm(taskId: string): boolean {
    const task = this.tasks.get(taskId)
    if (!task || task.status !== 'freigegeben') return false
    if (task.approval !== 'nutzer') {
      this.update(task, { approval: 'nutzer' })
      this.note(task, 'note', 'Master', 'Von dir freigegeben.')
    }
    return true
  }

  /** Verwirft eine Aufgabe ohne Modellaufruf. */
  discard(taskId: string, note = 'Aufgabe verworfen.'): void {
    const task = this.tasks.get(taskId)
    if (!task || task.status === 'verworfen') return
    const interrupted = !!task.interrupted
    this.halting.delete(task.id)
    this.nurAnhalten.delete(task.id)
    this.aendernd.delete(task.id)
    this.update(task, { status: 'verworfen', paused: undefined, halt: undefined })
    this.note(task, 'note', 'Master', note)
    this.chatDone(task)
    if (interrupted) this.outcomes.add(task.id)
    this.finish(task, false)
  }

  /** Entscheidung von Thomas aus dem Master. */
  async resolve(taskId: string, action: string): Promise<void> {
    const task = this.tasks.get(taskId)
    if (!task || task.paused) return
    const retry = task.status === 'fehler' && action === 'retry' && !task.interrupted
    const decide = (task.status === 'eskaliert' || task.status === 'wartet') && !!task.plan && !task.plan.rueckfrage && ['approve', 'continue', 'retry-strong'].includes(action)
    // Was weiterläuft, ist wieder die aktuelle Aufgabe des Teams (Arbeitsordner, Freigaben).
    if (retry || decide) this.current.set(laneOf(task), task.id)
    if (action === 'discard' && task.status !== 'verworfen' && !['planung', 'ausfuehrung', 'pruefung', 'nachbessern'].includes(task.status)) return this.discard(taskId)
    try {
      if (retry) {
        // Erneut versuchen: ohne Plan neu planen, sonst ab der Ausführung, mit frischer Mängelzählung.
        this.note(task, 'note', 'Master', 'Neuer Versuch.')
        if (!task.plan || task.plan.rueckfrage) return await this.plan(task)
        Object.assign(task, { attempts: Math.min(task.attempts, MAX_ATTEMPTS - 1), lastFingerprint: undefined })
        if ((task.costUsd ?? 0) >= this.budgetUsd(task) * PAUSE_SHARE) task.budgetUsd = this.budgetUsd(task) * 2
        return await this.loop(task)
      }
      if (!decide) return
      if (action === 'approve') await this.approve(task, true)
      else if (action === 'continue') {
        task.budgetUsd = this.budgetUsd(task) * 2
        task.budget *= 2
        this.note(task, 'note', 'Master', 'Budget verdoppelt, es geht weiter.')
        await this.loop(task)
      } else if (action === 'retry-strong') {
        // Ein zusätzlicher Versuch mit dem starken Modell und frischer Mängelzählung.
        Object.assign(task, { model: this.d.models().executorHeavy, attempts: MAX_ATTEMPTS - 1, lastFingerprint: undefined })
        if ((task.costUsd ?? 0) >= this.budgetUsd(task) * PAUSE_SHARE) task.budgetUsd = this.budgetUsd(task) * 2
        this.note(task, 'note', 'Master', `Neuer Versuch mit ${task.model}.`)
        await this.loop(task)
      }
    } catch (err) {
      this.fail(task, err)
    }
  }
}
