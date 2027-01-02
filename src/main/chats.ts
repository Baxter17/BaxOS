import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { DEFAULT_TITLE, executionStarted, isChatId, lastUsed, titleFrom } from '../shared/chats'
import type { ChatInfo, ChatMessage, SendOptions, Task, TeamId } from '../shared/types'
import { ownText, parseAttachmentSection } from '../shared/attachments'
import type { QueueEntry } from './tasks'
import { isObject, readJson, writeJson } from './store'
import { abschliessen, einsetzen } from '../shared/schritte'

/*
 * Mehrere Chats je Team. Die Liste liegt in chats.json, der Verlauf je Chat in chats/<id>.json.
 * Geschrieben wird über store.ts (atomar, eine kaputte Datei wird gesichert und gemeldet).
 *
 * Umzug: Bis 0.12 hatte jedes Team genau einen Chat in chats/<team>.json. Dieser wird der erste Chat
 * des Teams und behält seine Datei: seine Kennung ist die des Teams. Neue Chats heißen chat-…, so
 * kommt nichts durcheinander. Läuft der Umzug ein zweites Mal, findet er die Chats schon und tut nichts.
 */

interface ChatFile {
  /** Ältere Dateien haben hier noch Sitzungsangaben, sie bleiben unberührt erhalten. */
  [key: string]: unknown
  messages: ChatMessage[]
}

const valid = (v: unknown): v is ChatFile => isObject(v) && Array.isArray(v.messages)
const isInfo = (v: unknown): v is ChatInfo => isObject(v) && isChatId(v.id) && typeof v.title === 'string' && typeof v.createdAt === 'string'
const now = (): string => new Date().toISOString()

export class ChatStore {
  private list: ChatInfo[]
  private files = new Map<string, ChatFile>()
  /** EINE ZEILE: Chats, deren laufende Arbeitszeile noch nicht auf der Platte ist. */
  private offen = new Map<string, NodeJS.Timeout>()
  /** Der Chat, den du gerade siehst: neue Antworten dort sind gleich gelesen. */
  private viewing: string | null = null

  constructor(
    private readonly dir: string,
    private readonly indexFile: string,
    private readonly onChange: () => void = () => {},
    /** Ein Chat ist neu, umbenannt, verschoben oder anders geändert (Stand-Datei anlegen und nachführen). */
    private readonly onUpdate: (c: ChatInfo) => void = () => {}
  ) {
    const raw = readJson<{ chats?: unknown[] }>(indexFile, {})
    this.list = (Array.isArray(raw.chats) ? raw.chats : []).filter(isInfo).map((c) => ({ ...c, updatedAt: c.updatedAt || c.createdAt, usedAt: c.usedAt || c.updatedAt || c.createdAt }))
  }

  private file(id: string): string {
    return join(this.dir, `${id}.json`)
  }

  private save(): void {
    writeJson(this.indexFile, { chats: this.list })
    this.onChange()
  }

  all(): ChatInfo[] {
    return this.list.map((c) => ({ ...c }))
  }

  get(id: unknown): ChatInfo | null {
    if (!isChatId(id)) return null
    const c = this.list.find((x) => x.id === id)
    return c ? { ...c } : null
  }

  /** Neuer Chat. Ohne Team wartet er beim Master auf die Wahl. */
  create(team: TeamId | undefined, patch: Partial<Pick<ChatInfo, 'title' | 'routed' | 'pending' | 'routing'>> = {}): ChatInfo {
    const at = now()
    const id = `chat-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
    const { title, ...rest } = patch
    const c: ChatInfo = { id, ...(team ? { team } : {}), title: title?.trim() ? titleFrom(title) : DEFAULT_TITLE, createdAt: at, updatedAt: at, usedAt: at, ...rest }
    this.list.push(c)
    this.files.set(id, { messages: [] })
    writeJson(this.file(id), this.files.get(id))
    this.save()
    this.onUpdate({ ...c })
    return { ...c }
  }

  private data(id: string): ChatFile {
    let f = this.files.get(id)
    if (!f) {
      f = { messages: [] }
      if (existsSync(this.file(id))) {
        try {
          f = readJson<ChatFile>(this.file(id), f, { valid })
          if (f.messages.some((m) => m.arbeit && !m.arbeit.fertig)) f.messages = f.messages.map(abschliessen)
        } catch {
          // nicht lesbar: leer weiter, die Datei ist gesichert
        }
      }
      this.files.set(id, f)
    }
    return f
  }

  messages(id: string): ChatMessage[] {
    return this.get(id) ? [...this.data(id).messages] : []
  }

  /** Nachricht anhängen. Die erste eigene Nachricht gibt dem Chat seinen Titel, solange du ihn nicht selbst benannt hast. */
  push(id: string, message: ChatMessage): void {
    const c = this.list.find((x) => x.id === id)
    if (!c) return
    const f = this.data(id)
    f.messages = einsetzen(f.messages, message)
    this.write(id, f)
    c.updatedAt = message.at
    if (message.role === 'user') c.usedAt = message.at
    const titled = message.role === 'user' && !c.named && c.title === DEFAULT_TITLE
    if (titled) c.title = titleFrom(message.text)
    // Zwischenmeldungen machen den Chat nicht ungelesen, erst Ergebnis, Rückfrage oder Fehler.
    if (!message.zwischen && (message.role === 'assistant' || message.role === 'error') && this.viewing !== id) c.unread = true
    this.save()
    if (titled) this.onUpdate({ ...c })
  }

  /** EINE ZEILE: laufende Arbeitszeile einsetzen oder nachführen. Geschrieben wird gebündelt, fertig sofort. */
  arbeit(id: string, message: ChatMessage): void {
    if (!this.get(id)) return
    const f = this.data(id)
    f.messages = einsetzen(f.messages, message)
    if (message.arbeit?.fertig) return this.write(id, f)
    if (!this.offen.has(id)) this.offen.set(id, setTimeout(() => this.write(id, f), 2000))
  }

  private write(id: string, f: ChatFile): void {
    clearTimeout(this.offen.get(id))
    this.offen.delete(id)
    writeJson(this.file(id), f)
  }

  update(id: string, patch: Partial<Omit<ChatInfo, 'id' | 'createdAt'>>): ChatInfo | null {
    const c = this.list.find((x) => x.id === id)
    if (!c) return null
    Object.assign(c, patch)
    for (const [k, v] of Object.entries(patch)) if (v === undefined) delete c[k as keyof ChatInfo]
    this.save()
    if ('title' in patch || 'team' in patch) this.onUpdate({ ...c })
    return { ...c }
  }

  rename(id: string, title: string): void {
    const t = title.replace(/\s+/g, ' ').trim().slice(0, 80)
    if (t) this.update(id, { title: t, named: true })
  }

  archive(id: string, archived: boolean): void {
    this.update(id, { archived: archived || undefined })
  }

  /** Der sichtbare Chat. Er ist gelesen und gilt als zuletzt benutzt. */
  view(id: string | null): void {
    this.viewing = id && this.get(id) ? id : null
    if (!this.viewing) return
    const c = this.list.find((x) => x.id === this.viewing)!
    delete c.unread
    c.usedAt = now()
    this.save()
  }

  lastUsed(team: TeamId): ChatInfo | null {
    const c = lastUsed(this.list, team)
    return c ? { ...c } : null
  }

  /** Der gemeinte Chat: der angegebene, wenn er zum Team gehört, sonst der zuletzt benutzte, sonst ein neuer. */
  resolve(team: TeamId, chatId?: unknown): ChatInfo {
    const c = this.get(chatId)
    if (c && c.team === team) return c
    return this.lastUsed(team) ?? this.create(team)
  }

  /**
   * Umzug der Team-Chats aus 0.12: Für jedes Team mit alter Datei (oder mit alten Aufgaben) entsteht ein
   * Chat mit der Kennung des Teams. Gibt die neu aufgenommenen Kennungen zurück.
   */
  migrate(teams: TeamId[], withTasks: Set<TeamId> = new Set()): string[] {
    const added: string[] = []
    for (const team of teams) {
      if (this.list.some((c) => c.id === team)) continue
      const has = existsSync(this.file(team))
      if (!has && !withTasks.has(team)) continue
      const messages = has ? this.data(team).messages : []
      const first = messages[0]?.at ?? now()
      const last = messages[messages.length - 1]?.at ?? first
      const user = messages.find((m) => m.role === 'user')
      this.list.push({ id: team, team, title: user ? titleFrom(user.text) : DEFAULT_TITLE, createdAt: first, updatedAt: last, usedAt: last })
      added.push(team)
    }
    if (added.length) this.save()
    return added
  }
}

/** Alte Aufgaben ohne Chat gehören zum ersten Chat ihres Teams (dessen Kennung die des Teams ist). */
export function migrateTasks(tasks: Task[], chatIds: Set<string>): Task[] {
  const changed: Task[] = []
  for (const t of tasks) {
    if (t.chatId || !chatIds.has(t.team)) continue
    changed.push({ ...t, chatId: t.team })
  }
  return changed
}

/** Was „Anderes Team“ tut. */
export interface MovePlan {
  /** false = verschoben (Ausführung lief noch nicht), true = abgebrochen und im anderen Team neu gestartet. */
  started: boolean
  /** Laufende Aufgabe abbrechen (Agent-Prozess und Pipeline). */
  abort?: string
  /** Aufgabe ohne laufenden Schritt verwerfen. */
  discard?: string
  /** Eingereihte Nachrichten dieses Chats, die aus der Schlange des alten Teams genommen werden. */
  unqueue: string[]
  /** Aufträge, die im neuen Team in dieser Reihenfolge starten. */
  texts: { text: string; options: SendOptions }[]
}

export { ownText }

/**
 * „Anderes Team“ für einen Chat: task ist die jüngste Aufgabe des Chats, waiting das Eingereihte des Chats,
 * running = die Aufgabe läuft gerade im Agent-Prozess des alten Teams.
 */
export function planMove(task: Task | null, waiting: QueueEntry[], running: boolean): MovePlan {
  const started = executionStarted(task)
  const live = !!task && task.status !== 'verworfen'
  const plan: MovePlan = { started, unqueue: waiting.map((q) => q.id), texts: [] }
  if (live && task.status !== 'freigegeben') {
    if (running) plan.abort = task.id
    else plan.discard = task.id
  }
  // Datei-Anhänge gehen mit: sie liegen beim Chat, nicht beim Team.
  const files = live ? parseAttachmentSection(task.text) : []
  if (live) plan.texts.push({ text: ownText(task.text), options: files.length ? { files } : {} })
  for (const q of waiting) plan.texts.push({ text: q.text, options: q.options ?? {} })
  return plan
}
