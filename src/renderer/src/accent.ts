/*
 * Akzente in drei Stärken (docs/DESIGN.md): reine Entscheidungen, was gerade hervorgehoben wird.
 * Keine Oberfläche, kein Zustand; getestet in tests/akzent.test.ts.
 */
import type { AttentionKind, Task } from '../../shared/types'

const RUNNING = new Set<Task['status']>(['planung', 'ausfuehrung', 'pruefung', 'nachbessern'])

/** Läuft die Aufgabe gerade (nicht pausiert, nicht durch Neustart beendet)? */
export const isRunning = (task: Pick<Task, 'status' | 'paused' | 'interrupted'>): boolean => RUNNING.has(task.status) && !task.paused && !task.interrupted

/**
 * Was in der rechten Leiste leuchtet. Läuft die Aufgabe, der arbeitende Agent. Hat sie die Prüfung bestanden und
 * gibt es ein Ergebnis, das Ergebnis. Nie beides, sonst nichts.
 */
export function factsFocus(task: Pick<Task, 'status' | 'paused' | 'interrupted'>, hasResult: boolean): 'agent' | 'result' | null {
  if (isRunning(task)) return 'agent'
  if (task.status === 'freigegeben' && !task.interrupted && hasResult) return 'result'
  return null
}

export type Tone = 'accent' | 'warn' | 'error'

/** Farbe der Marke eines Master-Eintrags: Entscheidungen offen (warn), Ergebnisse pink, Fehler rot. */
export const kindTone = (kind: AttentionKind): Tone => (kind === 'fehler' || kind === 'neustart' ? 'error' : kind === 'ergebnis' ? 'accent' : 'warn')

export type RateLevel = 'gut' | 'mittel' | 'schwach'

/** Erfolgsquote als Schlüsselwert: Stufe und gerundeter Anteil in Prozent. Ohne geprüfte Aufgabe keine Quote. */
export function rateLevel(o: { runs: number; passed: number } | undefined): { level: RateLevel; share: number } | null {
  if (!o || o.runs <= 0) return null
  const r = Math.max(0, Math.min(1, o.passed / o.runs))
  return { level: r >= 0.8 ? 'gut' : r >= 0.5 ? 'mittel' : 'schwach', share: Math.round(r * 100) }
}
