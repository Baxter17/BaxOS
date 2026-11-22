import type { StandKey } from './chatStand'
import type { TeamId } from './types'

/*
 * Typen für Stand-Datei, Todos und Übergaben zwischen Chats, wie Oberfläche und Brücke sie brauchen.
 * Eigene Datei, damit types.ts nur wenige Zeilen dafür braucht.
 */

/** Eine Übergabe aus dem Plan: an Team oder Chat, Aufgabe, kurzer Zusammenhang. */
export interface Handoff {
  /** Team (Name oder Kennung) oder Titel eines Chats. Leer: BaxOS bestimmt das Ziel ohne Modell. */
  an?: string
  aufgabe: string
  zusammenhang: string
}

export interface TodoView {
  id: string
  text: string
  state: 'offen' | 'in Arbeit' | 'erledigt'
  /** Bei eingegangenen die Herkunft, bei abgegebenen das Ziel. Ohne chatId: von Hand („du“). */
  other: { chatId?: string; title: string; team?: TeamId }
  date: string
  result?: string
}

export interface HandoverView {
  chatId: string
  title: string
  /** Pfad der Stand-Datei im Gedächtnis-Ordner, mit / getrennt. */
  path: string
  /** Kennung der Notiz im Gedächtnis. */
  noteId: string
  /** Kurzform für die Leiste. */
  stand: string[]
  offen: string[]
  more: number
  /** Alle Abschnitte für die Ansicht mit Bearbeiten. edited: von Thomas geändert. */
  sections: { key: StandKey; title: string; body: string; edited: boolean }[]
  incoming: TodoView[]
  outgoing: TodoView[]
}

export interface HandoverApi {
  /** Stand und Todos eines Chats. null, wenn es den Chat nicht gibt. */
  handover(chatId: string): Promise<HandoverView | null>
  /** Abschnitt der Stand-Datei von Hand ändern. Gibt '' oder einen Fehlertext zurück. */
  saveStandSection(chatId: string, key: StandKey, body: string): Promise<string>
  /** Stand-Datei im System öffnen (Obsidian oder Editor). */
  openStandFile(chatId: string): Promise<void>
  /** In einen anderen Chat springen. */
  openChatById(chatId: string): Promise<void>
  /** Titel der Chats, die eine Aufgabe benutzt hat. */
  chatTitles(ids: string[]): Promise<{ id: string; title: string; team?: TeamId }[]>
  onHandoverChanged(cb: () => void): () => void
}

/** Text des Knopfs und der Marke: „1 neues Todo“, „3 neue Todos“. */
export const todoCount = (n: number): string => (n === 1 ? '1 neues Todo' : `${n} neue Todos`)
