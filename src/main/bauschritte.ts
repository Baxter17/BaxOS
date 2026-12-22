/*
 * 3D-Szenen in acht Schritten: Jede Stufe bekommt ein eigenes Prüfbild (resources/blender/stile.py, pruefansicht) und
 * eine Frage, die das Team am Bild beantwortet. BaxOS lässt keinen Schritt überspringen und rendert den Clip erst nach
 * dem letzten.
 */

export const BAUSCHRITTE = [
  { name: 'Formen', frage: 'Graues Tonmodell: Stimmen Größen, Abstände, Bildaufbau und Kamera? Erkennt man das Motiv sofort, ohne Farbe?' },
  { name: 'Grundfarbe', frage: 'Hat jede Form ihre Farbe? Hebt sich das Motiv vom Rest ab, sind es höchstens fünf Farbtöne?' },
  { name: 'Textur', frage: 'Sieht man das Material (Ziegel, Putz, Holz, Asphalt) in der richtigen Größe, mit Flecken und Schmutz, ohne sichtbare Wiederholung?' },
  { name: 'Oberfläche', frage: 'Glänzt, was glänzen soll, und bleibt der Rest matt? Spiegeln Pfützen, Glas und Metall?' },
  { name: 'Licht', frage: 'Führt das Licht den Blick zum Motiv? Gibt es eine warme und eine kühle Quelle, und bleibt der Rest dunkel genug?' },
  { name: 'Nebel', frage: 'Sieht man das Licht in der Luft (Kegel, Schein), ohne dass das Motiv grau wird?' },
  { name: 'Regen', frage: 'Ist der Regen im Licht zu sehen, mit Spritzern und Ringen, ohne das Motiv zu verdecken?' },
  { name: 'Nachbearbeitung', frage: 'Leuchten, Kontrast und Korn nur so stark, dass man sie nicht bemerkt? Ist das Motiv auf dem Handy noch gut zu erkennen?' }
] as const
export const SCHRITTE_ANZAHL = BAUSCHRITTE.length
/** Schritte, die eine Szene nicht immer braucht (Textur im Comic, Nebel, Regen). */
export const AUSLASSBAR = [3, 6, 7]
/** Kürzester Befund zum vorigen Prüfbild. */
export const BEFUND_MIN = 20

/** Nächster Schritt nach n, ohne die ausgelassenen. Über dem letzten: alles gebaut. */
export function naechsterSchritt(n: number, ausgelassen: number[] = []): number {
  let k = n + 1
  while (ausgelassen.includes(k)) k += 1
  return k
}

/**
 * Darf dieser Schritt jetzt gebaut werden? erledigt = letzter gebauter Schritt der Szene (0 = neu), null = eine
 * Szene ohne Schritte (vor dieser Regel gebaut), da ist jeder Schritt erlaubt. Fehlertext oder ''.
 */
export function schrittPruefen(schritt: number, erledigt: number | null, ausgelassen: number[], befund: string): string {
  if (ausgelassen.includes(schritt)) return `Nicht gebaut: Schritt ${schritt} (${BAUSCHRITTE[schritt - 1].name}) steht auch unter ausgelassen.`
  if (erledigt === null || schritt <= erledigt) return ''
  const dran = naechsterSchritt(erledigt, ausgelassen)
  if (schritt > dran) return `Nicht gebaut: Erst kommt Schritt ${dran} (${BAUSCHRITTE[dran - 1].name}), du wolltest Schritt ${schritt} (${BAUSCHRITTE[schritt - 1].name}). Weglassen geht nur bei ${AUSLASSBAR.map((k) => `${k} (${BAUSCHRITTE[k - 1].name})`).join(', ')} über ausgelassen.`
  if (erledigt > 0 && befund.length < BEFUND_MIN) return `Nicht gebaut: Sag unter befund, was du am Prüfbild von Schritt ${erledigt} (${BAUSCHRITTE[erledigt - 1].name}) gesehen hast und warum es stimmt. Die Frage dazu: ${BAUSCHRITTE[erledigt - 1].frage}`
  return ''
}
