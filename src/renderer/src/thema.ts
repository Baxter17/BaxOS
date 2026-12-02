/*
 * Farbschema zum Ausprobieren. Weinrot ist der Standard (tokens.css). Nachtblau und Orange nach der 60-30-10-Regel:
 * 60 % Nachtblau #030f28 (Grund und Flächen), 30 % Kobaltblau #0047ab (Auswahl, aktive Zeile, Licht, Kanten),
 * 10 % Orange #cc5500 (Hauptaktion, Schalter, Lampen). Die Werte stehen in thema.css, die Kontraste prüft
 * tests/thema.test.ts. Gespeichert nur auf diesem Rechner (localStorage), gesetzt vor dem ersten Zeichnen (main.tsx).
 */
export type Thema = 'weinrot' | 'nachtblau'

export const THEMEN: { id: Thema; label: string; farben: [string, string, string] }[] = [
  { id: 'weinrot', label: 'Weinrot', farben: ['#0b0b0e', '#26262c', '#9a2140'] },
  { id: 'nachtblau', label: 'Nachtblau und Orange', farben: ['#030f28', '#0047ab', '#cc5500'] }
]

const KEY = 'baxos.thema'

export function ladeThema(): Thema {
  try {
    return localStorage.getItem(KEY) === 'nachtblau' ? 'nachtblau' : 'weinrot'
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
