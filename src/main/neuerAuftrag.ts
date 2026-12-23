import type { ChatInfo, SendOptions, TeamId } from '../shared/types'

export interface AuftragStart {
  create(team: TeamId, title: string): ChatInfo
  send(team: TeamId, text: string, options: SendOptions, chatId: string): void
}

/**
 * Der einzige Weg für Arbeit an ein anderes Team (Übergaben aus dem Plan, todo_add, auftrag_an_team): immer ein neuer
 * Chat, der sofort startet (Entscheidung von Thomas, 2026-12-23). bereit läuft vor dem Start und kennt den neuen Chat.
 */
export function neuerAuftrag(d: AuftragStart, team: TeamId, title: string, bereit: (chat: ChatInfo) => { text: string; options: SendOptions }): ChatInfo {
  const chat = d.create(team, title)
  const { text, options } = bereit(chat)
  d.send(team, text, options, chat.id)
  return chat
}
