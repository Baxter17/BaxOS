/*
 * Farbschemata zum Ausprobieren. Weinrot ist der Standard (tokens.css). Edelgrün und Grau mit Edelgrün bauen auf
 * #0B2114 (Werte in thema.css, Kontraste in tests/thema.test.ts). Gespeichert nur auf diesem Rechner (localStorage),
 * gesetzt vor dem ersten Zeichnen (main.tsx). Unbekannte Werte (etwa das verworfene Nachtblau) fallen auf Weinrot.
 */
export type Thema = 'weinrot' | 'edelgruen' | 'grau-gruen'

export const THEMEN: { id: Thema; label: string; farben: [string, string, string] }[] = [
  { id: 'weinrot', label: 'Weinrot', farben: ['#0b0b0e', '#26262c', '#9a2140'] },
  { id: 'edelgruen', label: 'Edelgrün', farben: ['#0b2114', '#1b3125', '#4fb886'] },
  { id: 'grau-gruen', label: 'Grau mit Edelgrün', farben: ['#2e3034', '#0b2114', '#4fb886'] }
]

const KEY = 'baxos.thema'

export function ladeThema(): Thema {
  try {
    const t = localStorage.getItem(KEY)
    return THEMEN.some((x) => x.id === t) ? (t as Thema) : 'weinrot'
  } catch {
    return 'weinrot'
  }
}

/** Setzt das Schema auf der Wurzel; mit speichern auch für den nächsten Start. */
export function setzeThema(t: Thema, speichern = false): void {
  if (t === 'weinrot') delete document.documentElement.dataset.thema
  else document.documentElement.dataset.thema = t
  if (speichern) {
    try {
      localStorage.setItem(KEY, t)
    } catch {
      // Ohne Speicher gilt das Schema nur bis zum Neustart.
    }
  }
}
