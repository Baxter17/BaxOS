/*
 * Begrüßung und Satz zum Stand im Kopf der Übersicht (0.16). Reine Funktionen ohne Oberfläche,
 * getestet in tests/licht.test.ts. Zahlen kommen aus den echten Daten der App, nichts wird erfunden.
 */

/** Anzahl der Teams (TEAMS.length), für den Satz beim ersten Start. */
const TEAM_COUNT = 6

/** Begrüßung nach Tageszeit. Spät am Abend und nachts bleibt es bei „Guten Abend“. */
export const greeting = (d: Date): string => {
  const h = d.getHours()
  return h >= 5 && h < 11 ? 'Guten Morgen' : h >= 11 && h < 17 ? 'Guten Tag' : 'Guten Abend'
}

/** Ein Satz zum Stand in echten Zahlen: „2 Aufgaben laufen, 1 wartet auf dich.“ */
export function standSentence({ running, waiting, done, fresh, teams = TEAM_COUNT }: { running: number; waiting: number; done: number; fresh: boolean; teams?: number }): string {
  const run = running === 1 ? '1 Aufgabe läuft' : `${running} Aufgaben laufen`
  const wait = waiting === 1 ? '1 wartet auf dich' : `${waiting} warten auf dich`
  if (running && waiting) return `${run}, ${wait}.`
  if (running) return `${run}, nichts wartet auf dich.`
  if (waiting) return `Gerade läuft nichts, ${wait}.`
  if (done) return `Alles ruhig. Heute ${done === 1 ? 'ist 1 Aufgabe' : `sind ${done} Aufgaben`} fertig geworden.`
  return fresh ? `${teams} Teams sind bereit für deine erste Aufgabe.` : 'Alles ruhig. Die Teams warten auf deine nächste Aufgabe.'
}

