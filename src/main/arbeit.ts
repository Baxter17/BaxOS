import type { ChatMessage, Task, TaskStatus } from '../shared/types'
import { SCHRITTE_MAX, zaehlt, type NeuerSchritt } from '../shared/schritte'

/*
 * EINE ZEILE: sammelt die Schritte einer laufenden Aufgabe in einer einzigen Nachricht ihres Chats (ChatMessage.arbeit).
 * Die Zeile entsteht mit dem ersten Schritt und schließt, sobald die Aufgabe fertig ist, wartet oder anhält. Geht es
 * danach weiter, beginnt eine neue. Gespeichert wird sie mit dem Chat.
 */

const LAEUFT: TaskStatus[] = ['planung', 'ausfuehrung', 'nachbessern', 'pruefung', 'cloud']
// Wartet die Aufgabe nur auf eine Freigabe (paused), gehört das zur selben Arbeit.
const laeuft = (t: Task): boolean => LAEUFT.includes(t.status) || !!t.paused

interface Lauf {
  von: string
  /** Start der letzten Prüfung, damit jede nur einmal als Schritt zählt. */
  pruefung?: string
  m?: ChatMessage
}

export class ArbeitsZeilen {
  private laeufe = new Map<string, Lauf>()

  constructor(
    private readonly zeige: (chatId: string, m: ChatMessage) => void,
    private readonly jetzt: () => string = () => new Date().toISOString()
  ) {}

  /** Neuer Stand der Aufgabe: Arbeit beginnt, Prüfung läuft oder Arbeit ist vorbei. */
  stand(task: Task): void {
    if (!laeuft(task)) return this.schliessen(task)
    const l = this.lauf(task)
    const p = task.agents?.find((a) => (a.role === 'pruefung' || a.role === 'kritik') && a.state === 'arbeitet')
    if (p?.seit && p.seit !== l.pruefung) {
      l.pruefung = p.seit
      this.schritt(task, { art: 'pruefen', was: 'Ergebnis geprüft', jetzt: 'Prüft das Ergebnis' })
    }
  }

  /** Schritt anhängen. false = die Aufgabe läuft nicht (mehr) oder hat keinen Chat. */
  schritt(task: Task, s: NeuerSchritt): boolean {
    if (!laeuft(task) || !task.chatId) return false
    if (!s.was) return true
    const l = this.lauf(task)
    const { jetzt, ...rein } = s
    const alt = l.m?.arbeit
    const at = this.jetzt()
    const schritte = [...(alt?.schritte ?? []), { ...rein, at }].slice(-SCHRITTE_MAX)
    const titel = jetzt || alt?.jetzt
    l.m = {
      id: l.m?.id ?? `arbeit-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      role: 'note',
      text: '',
      at: l.von,
      arbeit: { von: l.von, schritte, anzahl: (alt?.anzahl ?? 0) + (zaehlt(s) ? 1 : 0), ...(titel ? { jetzt: titel } : {}) }
    }
    this.zeige(task.chatId, l.m)
    return true
  }

  /** Das Werkzeug schlug fehl oder wurde abgelehnt: Die Liste darf es nicht als erledigt zeigen. */
  fehler(task: Task, id: string): void {
    const m = this.laeufe.get(task.id)?.m
    if (!m?.arbeit || !task.chatId || !m.arbeit.schritte.some((s) => s.id === id)) return
    this.laeufe.get(task.id)!.m = { ...m, arbeit: { ...m.arbeit, schritte: m.arbeit.schritte.map((s) => (s.id === id ? { ...s, fehler: true } : s)) } }
    this.zeige(task.chatId, this.laeufe.get(task.id)!.m!)
  }

  private lauf(task: Task): Lauf {
    let l = this.laeufe.get(task.id)
    if (!l) this.laeufe.set(task.id, (l = { von: this.jetzt() }))
    return l
  }

  private schliessen(task: Task): void {
    const l = this.laeufe.get(task.id)
    if (!l) return
    this.laeufe.delete(task.id)
    if (!l.m?.arbeit || !task.chatId) return
    const { jetzt: _jetzt, ...arbeit } = l.m.arbeit
    this.zeige(task.chatId, { ...l.m, arbeit: { ...arbeit, bis: this.jetzt(), fertig: true } })
  }
}
