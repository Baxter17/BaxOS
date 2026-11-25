import type { ChatInfo, ChatLamp, ChatView, QueuedMessage, Task, TeamId } from './types'

/*
 * Mehrere Chats je Team: reine Hilfen für Main-Prozess und Oberfläche (Titel, Reihenfolge, Zustand).
 * Die Ablage selbst liegt in src/main/chats.ts.
 */

/** Titel eines Chats ohne erste Nachricht. */
export const DEFAULT_TITLE = 'Neuer Chat'
/** Höchstlänge eines Titels aus der ersten Nachricht. */
export const TITLE_MAX = 48
/** So viele Chats zeigt die Seitenleiste unter einem Team, danach „Alle“. */
export const SIDEBAR_CHATS = 5

/** Titel aus der ersten Nachricht: erste Zeile, ohne Markdown-Zeichen, an einer Wortgrenze gekürzt. Kein Modellaufruf. */
export function titleFrom(text: string, max = TITLE_MAX): string {
  const line =
    text
      .split('\n')
      .map((l) => l.replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/, '').replace(/[*_`~]/g, '').replace(/\s+/g, ' ').trim())
      .find(Boolean) ?? ''
  if (!line) return DEFAULT_TITLE
  if (line.length <= max) return line
  const cut = line.slice(0, max)
  const space = cut.lastIndexOf(' ')
  return `${(space >= max / 2 ? cut.slice(0, space) : cut).replace(/[\s,.;:!?„“"-]+$/, '')}…`
}

/** Gültige Kennung eines Chats (auch die der umgezogenen Team-Chats, die wie das Team heißen). */
export const isChatId = (v: unknown): v is string => typeof v === 'string' && /^[a-z0-9][a-z0-9-]{1,47}$/.test(v)

/** Zuletzt benutzter, nicht archivierter Chat eines Teams. */
export function lastUsed<T extends ChatInfo>(list: T[], team: TeamId): T | null {
  let best: T | null = null
  for (const c of list) if (c.team === team && !c.archived && (!best || c.usedAt > best.usedAt)) best = c
  return best
}

/** Chats eines Teams für die Seitenleiste: neueste Nachricht zuerst, ohne Archiv. Der offene Chat bleibt immer dabei. */
export function sidebarChats<T extends ChatInfo>(list: T[], team: TeamId, openId?: string, max = SIDEBAR_CHATS): { shown: T[]; more: number } {
  const all = list.filter((c) => c.team === team && !c.archived).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  const shown = all.slice(0, max)
  const open = openId ? list.find((c) => c.id === openId && c.team === team) : undefined
  if (open && !shown.includes(open)) shown.push(open)
  return { shown, more: Math.max(0, all.length - max) }
}

/** Status, in denen eine Aufgabe gerade arbeitet. */
const RUNNING = new Set<Task['status']>(['planung', 'ausfuehrung', 'pruefung', 'nachbessern'])

/**
 * Hat die Ausführung schon begonnen? Davor verschiebt „Anderes Team“ Chat und Aufgabe, danach bricht es ab
 * und startet im anderen Team neu. Noch nicht begonnen: keine Aufgabe, nur eingereiht, im Plan oder mit
 * einer Rückfrage des Plans.
 */
export function executionStarted(task: Task | null): boolean {
  if (!task || task.status === 'verworfen') return false
  if (task.status === 'planung') return false
  if (task.status === 'wartet' && task.plan?.rueckfrage) return false
  return true
}

export interface LampInput {
  /** Teams, die gerade arbeiten, mit den Chats ihrer laufenden Aufgaben (PARALLEL: mehrere je Team). */
  running: Map<TeamId, (string | undefined)[]>
  /** Jüngste Aufgabe je Chat. */
  taskOf: (chatId: string) => Task | null
  /** Chats mit offenem Master-Eintrag, der dich braucht. */
  needs: Set<string>
  /** Warteschlange aller Teams mit Chat. */
  queue: (QueuedMessage & { team: TeamId; chatId?: string })[]
}

/** Zustand eines Chats: arbeitet, wartet auf dich, eingereiht, neu oder ruhig, in dieser Rangfolge. */
export function chatLamp(chat: ChatInfo, d: LampInput): ChatLamp {
  const task = d.taskOf(chat.id)
  if (!chat.team) return chat.routing ? 'arbeitet' : chat.pending ? 'wartet' : 'ruhig'
  // AUFTRAG: wartet auf ein anderes Team, nicht auf Thomas: gilt als „arbeitet“ (mit Stopp-Knopf).
  if (task?.status === 'wartet' && task.auftragWarten && !task.paused) return 'arbeitet'
  if (task?.paused || d.needs.has(chat.id) || (task && (task.status === 'wartet' || task.status === 'eskaliert'))) return 'wartet'
  if (chat.team && d.running.get(chat.team)?.includes(chat.id) && task && RUNNING.has(task.status)) return 'arbeitet'
  if (d.queue.some((q) => q.chatId === chat.id)) return 'eingereiht'
  if (chat.unread) return 'neu'
  return 'ruhig'
}

/** Chats mit Zustand, Warteschlange und „wartet hinter“ für die Oberfläche. */
export function chatViews(list: ChatInfo[], d: LampInput): ChatView[] {
  const title = (id?: string): string | undefined => (id ? list.find((c) => c.id === id)?.title : undefined)
  return list.map((c) => {
    const queued = d.queue.filter((q) => q.chatId === c.id).map(({ id, text, at }) => ({ id, text, at }))
    // Läuft gerade die eigene Aufgabe, wartet die Nachricht nur hinter ihr: dann kein Titel.
    const runs = (c.team && d.running.get(c.team)) || []
    const behind = queued.length && runs.length && !runs.includes(c.id) ? title(runs.find(Boolean)) : undefined
    return { ...c, state: chatLamp(c, d), queued, ...(behind ? { behind } : {}), started: executionStarted(d.taskOf(c.id)) }
  })
}

/** Text für Vorleser und Tooltip zur Statuslampe. Ruhig: leer. */
export const LAMP_LABEL: Record<ChatLamp, string> = { arbeitet: 'arbeitet', wartet: 'wartet auf dich', eingereiht: 'eingereiht', neu: 'neu', ruhig: '' }
