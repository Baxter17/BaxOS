import { isObject, readJson, writeJson } from './store'
import { chatIdFromUrl, chatUrl, isMarkColor, type ChatMark } from '../shared/chatmarks'
import type { MotionBoard, Plan, Suggestion, TeamId, Workflow } from '../shared/types'
import { REFERENCE_RULE } from '../shared/referenz'
import { fillPlaceholders, placeholdersOf, type Generalized } from '../shared/placeholders'

interface Store {
  workflows: Workflow[]
  suggestions: Suggestion[]
  /** Ablehnungen je Art und Team-Paar. Ab drei kommt diese Art Vorschlag für das Paar nicht mehr. */
  rejections: Record<string, number>
  motion: MotionBoard[]
  chatMarks: ChatMark[]
}

export const MAX_SUGGESTIONS_PER_DAY = 5

/** Auftrag an Haiku beim Speichern eines Workflows: einmalige Angaben durch Platzhalter ersetzen. */
export const GENERALIZE_SYSTEM = [
  'Du machst aus dem Auftrag einer erledigten Aufgabe eine wiederverwendbare Vorlage für BaxOS.',
  'Ersetze die einmaligen Angaben (Thema, Name, Datei, Datum, Zahl, Link, Produkt) durch Platzhalter in doppelten geschweiften Klammern.',
  'Die wichtigste wechselnde Angabe heißt immer {{eingabe}}. Nur wenn nötig, höchstens drei weitere mit kurzen deutschen Namen in Kleinbuchstaben, zum Beispiel {{zielgruppe}} oder {{frist}}.',
  'Alles andere bleibt Wort für Wort gleich. Erfinde nichts dazu und lass nichts weg.',
  'Antworte ausschließlich mit einem JSON-Objekt, ohne Text davor oder danach:',
  '{"auftrag": string, "kriterien": string[]}',
  'kriterien: dieselben Kriterien in derselben Reihenfolge, nur mit denselben Platzhaltern.'
].join('\n')
export const MUTE_AFTER = 3

/** Workflows, Vorschläge zwischen Teams und Motion-Boards in einer Datei. */
export class Library {
  private s: Store = { workflows: [], suggestions: [], rejections: {}, motion: [], chatMarks: [] }

  constructor(
    private readonly file: string,
    private readonly now: () => Date = () => new Date()
  ) {
    // Beschädigte Datei: wird gesichert, leer starten.
    this.s = { ...this.s, ...readJson<Partial<Store>>(file, {}, { valid: (v): v is Partial<Store> => isObject(v) }) }
  }

  private save(): void {
    writeJson(this.file, this.s)
  }
  private id(): string {
    return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`
  }

  workflows(): Workflow[] {
    return [...this.s.workflows].reverse().map((w) => ({ ...w, platzhalter: placeholdersOf(w) }))
  }

  /** Ersetzt Auftrag und Kriterien durch die verallgemeinerte Fassung. false, wenn der Workflow fehlt. */
  generalizeWorkflow(id: string, g: Generalized): boolean {
    const w = this.s.workflows.find((x) => x.id === id)
    if (!w) return false
    w.auftrag = g.auftrag
    w.kriterien = g.kriterien
    this.save()
    return true
  }

  /** Erfasst, ob eine Aufgabe aus diesem Workflow die Prüfung bestanden hat. */
  recordWorkflowOutcome(id: string, passed: boolean): void {
    const w = this.s.workflows.find((x) => x.id === id)
    if (!w) return
    const o = w.outcome ?? { runs: 0, passed: 0 }
    w.outcome = { runs: o.runs + 1, passed: o.passed + (passed ? 1 : 0) }
    this.save()
  }

  /** Speichert den Plan einer Aufgabe als team-neutralen Workflow. */
  saveWorkflow(team: TeamId, name: string, plan: Plan): Workflow {
    const w: Workflow = { id: this.id(), name: name.trim().slice(0, 80) || 'Workflow', team, auftrag: plan.auftrag, kriterien: plan.kriterien, komplexitaet: plan.komplexitaet, modell: plan.modell, runs: 0, createdAt: this.now().toISOString() }
    this.s.workflows.push(w)
    this.save()
    return w
  }

  /**
   * Fertiger Plan für einen Lauf: Vorlage plus neue Eingabe. Spart den Planungsschritt.
   * input ist der Text für {{eingabe}} oder ein Wert je Platzhalter. Hat die Vorlage keine Platzhalter, wird die Eingabe angehängt.
   */
  planFor(id: string, input: string | Record<string, string>): { workflow: Workflow; plan: Plan } | null {
    const w = this.s.workflows.find((x) => x.id === id)
    if (!w) return null
    w.runs += 1
    this.save()
    const values = typeof input === 'string' ? { eingabe: input } : input
    const filled = fillPlaceholders(w, values)
    const rest = filled.unused.length ? `\n\nEingabe für diesen Lauf:\n${filled.unused.join('\n')}` : ''
    return { workflow: w, plan: { komplexitaet: w.komplexitaet, modell: w.modell, kriterien: filled.kriterien, auftrag: `Wende dieses bewährte Vorgehen an:\n${filled.auftrag}${rest}` } }
  }

  removeWorkflow(id: string): void {
    this.s.workflows = this.s.workflows.filter((w) => w.id !== id)
    this.save()
  }

  suggestions(): Suggestion[] {
    return [...this.s.suggestions].reverse()
  }

  private key(s: Pick<Suggestion, 'kind' | 'fromTeam' | 'toTeam'>): string {
    return `${s.kind}:${s.fromTeam}>${s.toTeam}`
  }

  /**
   * Skill-Vorschlag für das eigene Team (neuer Skill oder Änderung), entstanden aus einer Aufgabe.
   * Ohne Tageslimit und ohne Stummschalten. Gibt es zum selben Skill schon einen offenen Vorschlag, wird er durch den neuen ersetzt.
   */
  proposeSkill(item: { kind: 'skill-neu' | 'skill-update'; team: TeamId; title: string; why: string; payload: NonNullable<Suggestion['payload']> & { slug: string } }): Suggestion {
    const ref = `${item.team}/${item.payload.slug}`
    const at = this.now().toISOString()
    const open = this.s.suggestions.find((x) => x.status === 'offen' && x.toTeam === item.team && x.fromTeam === item.team && x.ref === ref && (x.kind === 'skill-neu' || x.kind === 'skill-update'))
    if (open) {
      Object.assign(open, { kind: item.kind, title: item.title, why: item.why, payload: item.payload, at })
      this.save()
      return open
    }
    const full: Suggestion = { id: this.id(), kind: item.kind, title: item.title, fromTeam: item.team, toTeam: item.team, why: item.why, ref, payload: item.payload, status: 'offen', at }
    this.s.suggestions.push(full)
    this.save()
    return full
  }

  /** true, wenn die Art Vorschlag für dieses Team-Paar nach drei Ablehnungen schweigt. */
  muted(item: Pick<Suggestion, 'kind' | 'fromTeam' | 'toTeam'>): boolean {
    return (this.s.rejections[this.key(item)] ?? 0) >= MUTE_AFTER
  }

  /**
   * Legt einen Vorschlag an. null, wenn stummgeschaltet, schon vorhanden oder das Tageslimit erreicht ist.
   * Mit Version (Skill-Fragen zwischen Teams) gilt als schon vorhanden: gleiche Art, gleicher Skill, gleiche
   * Version, gleiches Zielteam, egal wie entschieden. Eine offene Frage zu einer älteren Version wird ersetzt.
   */
  suggest(item: Omit<Suggestion, 'id' | 'status' | 'at'>): Suggestion | null {
    if (item.fromTeam === item.toTeam) return null
    if (this.muted(item)) return null
    const same = this.s.suggestions.filter((x) => x.kind === item.kind && x.ref === item.ref && x.toTeam === item.toTeam)
    if (item.version === undefined ? same.length > 0 : same.some((x) => x.version === item.version || x.version === undefined)) return null
    const older = same.find((x) => x.status === 'offen')
    if (older) {
      Object.assign(older, { ...item, at: this.now().toISOString() })
      this.save()
      return older
    }
    const day = this.now().toISOString().slice(0, 10)
    // Das Tageslimit gilt für Vorschläge zwischen Teams, eigene Skill-Vorschläge zählen nicht mit. Merksätze auch nicht:
    // sie stammen aus Korrekturen von Thomas und fielen sonst ab dem sechsten am Tag still weg.
    if (item.kind !== 'merksatz' && this.s.suggestions.filter((x) => x.at.slice(0, 10) === day && x.fromTeam !== x.toTeam && x.kind !== 'merksatz').length >= MAX_SUGGESTIONS_PER_DAY) return null
    const full: Suggestion = { ...item, id: this.id(), status: 'offen', at: this.now().toISOString() }
    this.s.suggestions.push(full)
    this.save()
    return full
  }

  /** Offene Vorschläge zu einem entfernten Skill fallen weg, ohne als Ablehnung zu zählen. */
  zurueckziehen(team: TeamId, slug: string): void {
    const ref = `${team}/${slug}`
    const weg = (x: Suggestion): boolean => x.status === 'offen' && x.ref === ref && x.kind !== 'skill-neu'
    if (!this.s.suggestions.some(weg)) return
    this.s.suggestions = this.s.suggestions.filter((x) => !weg(x))
    this.save()
  }

  decide(id: string, accept: boolean): Suggestion | null {
    const x = this.s.suggestions.find((y) => y.id === id)
    if (!x || x.status !== 'offen') return null
    x.status = accept ? 'angenommen' : 'abgelehnt'
    if (!accept) this.s.rejections[this.key(x)] = (this.s.rejections[this.key(x)] ?? 0) + 1
    this.save()
    return x
  }

  chatMarks(): ChatMark[] {
    return [...this.s.chatMarks].sort((a, b) => b.at.localeCompare(a.at))
  }

  /** Markiert einen Claude-Chat farbig. Eine neue Farbe ersetzt die alte, der Titel wird aktualisiert. */
  markChat(url: string, title: string, color: unknown): ChatMark | null {
    const id = chatIdFromUrl(url)
    if (!id || !isMarkColor(color)) return null
    const clean = title.replace(/\s+/g, ' ').replace(/\s*[-–|]\s*Claude\s*$/i, '').trim().slice(0, 120) || 'Chat ohne Titel'
    const mark: ChatMark = { id, url: chatUrl(id), title: clean, color, at: this.now().toISOString() }
    this.s.chatMarks = [...this.s.chatMarks.filter((m) => m.id !== id), mark]
    this.save()
    return mark
  }

  unmarkChat(id: string): void {
    this.s.chatMarks = this.s.chatMarks.filter((m) => m.id !== id)
    this.save()
  }

  motion(): MotionBoard[] {
    return this.s.motion
  }
  saveMotion(board: MotionBoard): void {
    const i = this.s.motion.findIndex((b) => b.id === board.id)
    if (i >= 0) this.s.motion[i] = board
    else this.s.motion.push(board)
    this.save()
  }
  removeMotion(id: string): void {
    this.s.motion = this.s.motion.filter((b) => b.id !== id)
    this.save()
  }
}

/**
 * Übersetzt ein Motion-Board in Aufträge: je Generierungs-Knoten die verbundenen Prompts und Referenzen.
 * Gibt eine Fehlermeldung zurück, wenn dem Board etwas fehlt.
 */
export function motionBrief(board: MotionBoard, cardTitle: (id: string) => string | null, block: (id: string) => { id: string; name: string; kind: string; usage: string } | null = () => null): { text: string } | { error: string } {
  const byId = new Map(board.nodes.map((n) => [n.id, n]))
  const inputs = (id: string, seen = new Set<string>()): string[] => {
    const out: string[] = []
    for (const e of board.edges) {
      if (e.target !== id || seen.has(e.source)) continue
      seen.add(e.source)
      out.push(e.source, ...inputs(e.source, seen))
    }
    return out
  }
  const gens = board.nodes.filter((n) => n.type === 'generierung')
  if (!gens.length) return { error: 'Das Board hat keinen Generierungs-Knoten.' }
  const jobs: string[] = []
  for (const [i, g] of gens.entries()) {
    const up = inputs(g.id).map((id) => byId.get(id)!).filter(Boolean)
    const prompts = up.filter((n) => n.type === 'prompt' && n.data.text?.trim()).map((n) => n.data.text!.trim())
    if (!prompts.length) return { error: `Generierung ${i + 1} hat keinen verbundenen Prompt mit Text.` }
    const refs = up.filter((n) => n.type === 'referenz' && n.data.cardId).map((n) => `${n.data.cardId} (${cardTitle(n.data.cardId!) ?? 'nicht mehr im Board'})`)
    const blocks = up.filter((n) => n.type === 'baustein' && n.data.blockId).map((n) => {
      const b = block(n.data.blockId!)
      return b ? `${b.id} (${b.name}, ${b.kind}${b.usage ? `: ${b.usage}` : ''})` : `${n.data.blockId} (nicht mehr im Board)`
    })
    const art = g.data.art === 'video' ? `Video${g.data.dauer ? `, ${g.data.dauer} Sekunden` : ''}` : 'Bild'
    jobs.push([`Generierung ${i + 1}: ${art}${g.data.format ? `, Format ${g.data.format}` : ''}`, `Prompt: ${prompts.join(' ')}`, refs.length ? `Referenz-Karten im Board: ${refs.join(', ')}` : '', blocks.length ? `Bausteine der Marke: ${blocks.join(', ')}` : ''].filter(Boolean).join('\n'))
  }
  return {
    text: [
      `Motion-Board „${board.name}“ ausführen.`,
      ...jobs,
      ...(jobs.some((j) => j.includes('Referenz-Karten im Board:')) ? [REFERENCE_RULE] : []),
      'Vorgehen: Lies die Referenz-Karten mit board_get und die Bausteine mit baustein_get, Figur, Bewegung und Stil der Bausteine gelten für das Ergebnis. Nenne vor jeder Generierung die erwarteten Kosten des Dienstes. Erzeuge dann jedes Ergebnis mit dem verbundenen Generierungsdienst und lege den Link zu jedem Ergebnis mit board_add in der Kategorie Motion ab.'
    ].join('\n\n')
  }
}
