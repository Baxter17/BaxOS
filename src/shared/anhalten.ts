import type { Task, TaskStep } from './types'

/*
 * ANHALTEN: Eine laufende Aufgabe anhalten (etwa vor dem Ausschalten) und später dort fortsetzen, wo sie stand.
 * Der Ausführer setzt dabei seine bisherige Sitzung fort und prüft zuerst, was schon fertig ist, damit nichts
 * doppelt entsteht, vor allem keine kostenpflichtigen Generierungen. Gleiches gilt nach einem Neustart mitten
 * im Lauf. Reine Hilfen für Main-Prozess und Oberfläche.
 */

/** Fester Hinweis an den Ausführer beim Fortsetzen. */
export const FORTSETZEN_PROMPT =
  'Die Arbeit wurde angehalten. Mach dort weiter, wo du aufgehört hast. Prüf zuerst kurz, was schon fertig ist (Dateien, Renders, Board-Karten), und wiederhole nichts, was schon erledigt ist, vor allem keine kostenpflichtigen Generierungen. Liefere am Ende das vollständige Ergebnis des Auftrags.'

/** Status, in denen eine Aufgabe in ihrer Spur arbeitet. Nur dort gibt es „Anhalten“. */
const LAEUFT = new Set<Task['status']>(['planung', 'ausfuehrung', 'pruefung', 'nachbessern'])

/**
 * Lässt sich die Aufgabe anhalten? Sie arbeitet in ihrer Spur, auch wenn sie gerade auf eine Freigabe wartet.
 * Nicht in der Cloud (der Job läuft dort ohne diesen PC weiter) und nicht, solange sie ohne Spur auf andere Teams wartet.
 */
export function anhaltbar(task: Pick<Task, 'status' | 'paused' | 'interrupted' | 'auftragWarten'> | null | undefined): boolean {
  if (!task || task.interrupted || task.auftragWarten) return false
  return LAEUFT.has(task.status) || (task.status === 'wartet' && !!task.paused)
}

/** Lässt sich die Aufgabe fortsetzen? Angehalten oder durch einen Neustart mitten im Lauf beendet. */
export function fortsetzbar(task: Pick<Task, 'status' | 'interrupted' | 'halt'> | null | undefined): boolean {
  if (!task?.halt) return false
  return task.status === 'angehalten' || (task.status === 'fehler' && !!task.interrupted)
}

/** Wo die Aufgabe stand, in Worten: „bei der Ausführung“. */
export const HALT_ORT: Record<TaskStep, string> = { planung: 'beim Planen', ausfuehrung: 'bei der Ausführung', pruefung: 'bei der Prüfung', kritik: 'bei der Kritik', freigabe: 'bei der Freigabe' }

/** Was „Fortsetzen“ an dieser Stelle tut, ein Satz für Chat und Master. */
export function fortsetzenText(step: TaskStep): string {
  if (step === 'planung') return '„Fortsetzen“ plant die Aufgabe neu.'
  if (step === 'ausfuehrung') return '„Fortsetzen“ macht mit dem bisherigen Stand des Agenten weiter.'
  return '„Fortsetzen“ prüft das vorhandene Ergebnis noch einmal.'
}
