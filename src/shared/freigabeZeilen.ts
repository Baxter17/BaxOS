import type { ChatMessage } from './types'

/*
 * FREIGABE-ZEILEN (2026-12-05): Jeder Schritt, den eine Freigabe deckt, steht als Zeile im Chat (nachvollziehbar).
 * Bei Arbeit im Browser sind das Dutzende hintereinander, der Verlauf sah aus wie lauter Freigaben. Die Daten bleiben
 * vollständig; die Oberfläche fasst aufeinanderfolgende gedeckte Schritte zu einer Zeile zusammen.
 */

/** Anfang der Zeile für einen Schritt, den die Freigabe der Anfrage deckt. */
export const FREIGABE_ANFRAGE = 'Mit der Anfrage freigegeben: '
/** Anfang der Zeile für einen Klick, den eine Freigabe mit Inhalt (ask_approval) deckt. Wird nicht gebündelt. */
export const FREIGABE_AUSSEN = 'Mit deiner Freigabe '
/** Weitere Zeilen ohne Rückfrage: interne Schritte und der Automatik-Modus. */
export const INTERN_OHNE_FREIGABE = 'Intern, ohne Freigabe: '
export const AUTOMATISCH_FREIGEGEBEN = 'Automatisch freigegeben: '

const GEBUENDELT = [FREIGABE_ANFRAGE, INTERN_OHNE_FREIGABE, AUTOMATISCH_FREIGEGEBEN]

/** Schritt ohne Rückfrage, der mit seinen Nachbarn zu einer Zeile zusammengefasst wird. */
export function gedeckterSchritt(m: Pick<ChatMessage, 'role' | 'who' | 'text'>): boolean {
  return m.role === 'note' && m.who === 'Master' && GEBUENDELT.some((p) => m.text.startsWith(p))
}

/** Text eines gedeckten Schritts ohne den festen Anfang. */
export function schrittText(text: string): string {
  const p = GEBUENDELT.find((x) => text.startsWith(x))
  return p ? text.slice(p.length) : text
}

export type ChatZeile = { art: 'nachricht'; m: ChatMessage } | { art: 'schritte'; id: string; schritte: ChatMessage[] }

/** Fasst ab `ab` aufeinanderfolgenden gedeckten Schritten zu einer Zeile zusammen. Reihenfolge bleibt. */
export function zeilenBuendeln(messages: ChatMessage[], ab = 2): ChatZeile[] {
  const out: ChatZeile[] = []
  let lauf: ChatMessage[] = []
  const abschliessen = (): void => {
    if (lauf.length >= ab) out.push({ art: 'schritte', id: `schritte-${lauf[0].id}`, schritte: lauf })
    else for (const m of lauf) out.push({ art: 'nachricht', m })
    lauf = []
  }
  for (const m of messages) {
    if (gedeckterSchritt(m)) {
      lauf.push(m)
      continue
    }
    abschliessen()
    out.push({ art: 'nachricht', m })
  }
  abschliessen()
  return out
}
