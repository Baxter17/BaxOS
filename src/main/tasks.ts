import { readJson, writeJson } from './store'
import type { AttentionItem, QueuedMessage, SendOptions, Task, TaskStep, TeamId } from '../shared/types'
import { fortsetzbar, HALT_ORT } from '../shared/anhalten'
import { CODE_TEAMS } from './ablage'

/*
 * Aufgaben über einen Neustart hinweg: tasks.json mit den letzten Aufgaben und der Warteschlange.
 * Gelesen und geschrieben wird über store.ts (atomar, kaputte Datei wird gesichert und gemeldet).
 */

/** Status, in denen eine Aufgabe gerade arbeitet. Nach einem Neustart läuft davon nichts mehr. */
export const RUNNING = new Set<Task['status']>(['planung', 'ausfuehrung', 'pruefung', 'nachbessern'])

/** Der Schritt, in dem eine laufende Aufgabe gerade ist. */
export function stepOf(task: Task): TaskStep {
  // Der Agent, der zuletzt arbeitete, ist genauer als der Status (Prüfung und Kritik teilen einen Status).
  const working = task.agents?.find((a) => a.state === 'arbeitet')?.role
  if (working === 'kritik' && task.status === 'pruefung') return 'kritik'
  if (task.status === 'planung') return 'planung'
  if (task.status === 'pruefung') return 'pruefung'
  if (task.status === 'freigegeben') return 'freigabe'
  return 'ausfuehrung'
}

export interface QueueEntry extends QueuedMessage {
  team: TeamId
  options?: SendOptions
  /** Chat, aus dem die Nachricht kam. Ältere Einträge ohne Angabe gehören zum ersten Chat des Teams. */
  chatId?: string
}

interface Stored {
  tasks: Task[]
  queue: QueueEntry[]
}

/** Höchstzahl gespeicherter Aufgaben. Ältere fertige fallen heraus, offene bleiben. */
export const KEEP_TASKS = 60

export class TaskStore {
  private data: Stored

  constructor(private readonly file: string) {
    const raw = readJson<Partial<Stored>>(file, {})
    this.data = {
      tasks: Array.isArray(raw.tasks) ? raw.tasks.filter((t) => t && typeof t.id === 'string' && typeof t.team === 'string') : [],
      queue: Array.isArray(raw.queue) ? raw.queue.filter((q) => q && typeof q.id === 'string' && typeof q.text === 'string') : []
    }
  }

  tasks(): Task[] {
    return this.data.tasks.map((t) => ({ ...t }))
  }

  queue(): QueueEntry[] {
    return this.data.queue.map((q) => ({ ...q }))
  }

  /** Aufgabe speichern oder ersetzen. */
  put(task: Task): void {
    const i = this.data.tasks.findIndex((t) => t.id === task.id)
    const copy = { ...task, queued: undefined }
    if (i >= 0) this.data.tasks[i] = copy
    else this.data.tasks.push(copy)
    this.trim()
    this.save()
  }

  setQueue(queue: QueueEntry[]): void {
    this.data.queue = queue.map((q) => ({ ...q }))
    this.save()
  }

  private trim(): void {
    if (this.data.tasks.length <= KEEP_TASKS) return
    // Jüngste zuerst behalten. Offene Aufgaben (wartet, eskaliert, Fehler, ungepusht) haben Vorrang.
    const open = (t: Task): boolean => t.status === 'wartet' || t.status === 'eskaliert' || t.status === 'fehler' || t.status === 'angehalten' || (!!t.workspace && !t.shipped?.pushed && t.status !== 'verworfen')
    const sorted = [...this.data.tasks].sort((a, b) => Number(open(b)) - Number(open(a)) || b.createdAt.localeCompare(a.createdAt))
    const keep = new Set(sorted.slice(0, KEEP_TASKS).map((t) => t.id))
    this.data.tasks = this.data.tasks.filter((t) => keep.has(t.id))
  }

  private save(): void {
    writeJson(this.file, this.data)
  }
}

export interface Reconciled {
  /** Aufgaben nach dem Abgleich (laufende sind als „durch Neustart beendet“ markiert). */
  tasks: Task[]
  /** Neu anzulegende Master-Einträge. */
  add: Omit<AttentionItem, 'id' | 'at'>[]
  /** Offene Master-Einträge, die nicht mehr bedienbar sind. */
  close: string[]
}

/**
 * Aktionen für eine Aufgabe, die durch einen Neustart beendet wurde. ANHALTEN: „Fortsetzen“ vorn, wenn es geht.
 * ausliefern: dieselbe Regel wie beim Ausliefern (Code-Team und kein Ablage-Projekt). Ohne Projektwissen nur das Team.
 */
export function restartActions(task: Task, ausliefern: (t: Task) => boolean = (t) => CODE_TEAMS.includes(t.team)): AttentionItem['actions'] {
  const resume = fortsetzbar(task)
  return [
    ...(resume ? [{ id: 'resume', label: 'Fortsetzen', primary: true }] : []),
    { id: 'restart', label: 'Neu starten', ...(resume ? {} : { primary: true }) },
    // ABLAGE/ENTWURF: Pushen nur bei Code-Teams (Content und Design gehen nie nach GitHub).
    ...(task.workspace && ausliefern(task) && !task.shipped?.pushed && !task.shipped?.removed ? [{ id: 'push', label: 'Bisherige Änderungen pushen' }] : []),
    { id: 'discard', label: 'Verwerfen' }
  ]
}

/**
 * Abgleich nach dem Start. Laufende oder pausierte Aufgaben sind durch den Neustart beendet und
 * bekommen einen klaren Master-Eintrag. ANHALTEN: Sie bleiben fortsetzbar (halt), außer Aufträge eines
 * anderen Teams: dort macht der Auftraggeber ohne sie weiter. Angehaltene Aufgaben bleiben, wie sie sind.
 * Offene Einträge, deren Gegenüber im Speicher lag (Werkzeug-Freigaben, ask_approval, Kalender), sind nicht
 * mehr bedienbar und werden geschlossen. Einträge zu Aufgaben, die nicht mehr gespeichert sind, ebenso.
 */
export function reconcile(tasks: Task[], items: AttentionItem[], now = new Date().toISOString(), ausliefern?: (t: Task) => boolean): Reconciled {
  const byId = new Map(tasks.map((t) => [t.id, t]))
  const out: Reconciled = { tasks: [], add: [], close: [] }
  const ended = new Set<string>()
  for (const t of tasks) {
    if (!RUNNING.has(t.status) && !t.paused) {
      out.tasks.push(t)
      continue
    }
    const step = stepOf(t)
    const next: Task = { ...t, status: 'fehler', failedStep: step, interrupted: true, paused: undefined, ...(t.auftragVon ? {} : { halt: { step, at: now, by: 'neustart' as const } }) }
    out.tasks.push(next)
    ended.add(t.id)
    const ws = t.workspace ? `\nDie Arbeitskopie mit dem Branch ${t.workspace.branch} bleibt erhalten.` : ''
    const weiter = fortsetzbar(next) ? `\n„Fortsetzen“ macht dort weiter, mit dem bisherigen Stand des Agenten. „Neu starten“ beginnt mit einem neuen Plan.` : ''
    out.add.push({ team: t.team, taskId: t.id, ...(t.chatId ? { chatId: t.chatId } : {}), kind: 'neustart', title: 'Durch Neustart beendet', detail: `„${t.text.slice(0, 120)}“\nBaxOS wurde ${HALT_ORT[step]} beendet. Dabei ging nichts an Dateien verloren.${ws}${weiter}`, actions: restartActions(next, ausliefern) })
  }
  for (const i of items) {
    if (i.resolved) continue
    // Die Antwort ging an einen Agent-Prozess, den es nicht mehr gibt.
    if (i.kind === 'freigabe') out.close.push(i.id)
    else if (i.taskId && (i.kind === 'eskalation' || i.kind === 'budget' || i.kind === 'fehler' || i.kind === 'ergebnis' || i.kind === 'neustart' || i.kind === 'angehalten') && !byId.has(i.taskId)) out.close.push(i.id)
    else if (i.taskId && ended.has(i.taskId) && i.kind !== 'rueckfrage') out.close.push(i.id)
  }
  return out
}

/** Warteschlange je Team: Nachrichten an ein beschäftigtes Team starten danach in Reihenfolge. */
export class TaskQueue {
  private items: QueueEntry[]

  constructor(
    initial: QueueEntry[] = [],
    private readonly onChange: (items: QueueEntry[]) => void = () => {}
  ) {
    this.items = [...initial]
  }

  add(team: TeamId, text: string, options?: SendOptions, chatId?: string): QueueEntry {
    const e: QueueEntry = { id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, team, text, options, at: new Date().toISOString(), ...(chatId ? { chatId } : {}) }
    this.items.push(e)
    this.onChange(this.all())
    return e
  }

  /** Nächste Nachricht eines Teams, aus der Schlange genommen. */
  next(team: TeamId, ok: (e: QueueEntry) => boolean = () => true): QueueEntry | null {
    const i = this.items.findIndex((x) => x.team === team && ok(x))
    if (i < 0) return null
    const [e] = this.items.splice(i, 1)
    this.onChange(this.all())
    return e
  }

  /** Eintrag aus der Schlange nehmen und zurückgeben (zum Verschieben in ein anderes Team). */
  take(id: string): QueueEntry | null {
    const i = this.items.findIndex((x) => x.id === id)
    if (i < 0) return null
    const [e] = this.items.splice(i, 1)
    this.onChange(this.all())
    return e
  }

  /** Alte Einträge ohne Chat dem ersten Chat ihres Teams zuordnen. */
  assignChats(chatIds: Set<string>): boolean {
    let changed = false
    for (const e of this.items)
      if (!e.chatId && chatIds.has(e.team)) {
        e.chatId = e.team
        changed = true
      }
    if (changed) this.onChange(this.all())
    return changed
  }

  remove(team: TeamId, id: string): boolean {
    const before = this.items.length
    this.items = this.items.filter((x) => !(x.team === team && x.id === id))
    if (this.items.length === before) return false
    this.onChange(this.all())
    return true
  }

  of(team: TeamId): QueuedMessage[] {
    return this.items.filter((x) => x.team === team).map(({ id, text, at }) => ({ id, text, at }))
  }

  teams(): TeamId[] {
    return [...new Set(this.items.map((x) => x.team))]
  }

  all(): QueueEntry[] {
    return this.items.map((x) => ({ ...x }))
  }
}

export { readJson, writeJson }
