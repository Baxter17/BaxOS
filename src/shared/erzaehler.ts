/*
 * ERZÄHLER: Ein guter Erzähler erzählt, er liest nicht vor. Er spricht wie zu einem Freund, ergänzt das Bild statt es
 * vorzulesen, zählt nicht auf („Punkt 1“, „erstens“) und zitiert nichts. Diese Regeln gelten für Marketing (Brief),
 * Content (Drehbuch, Remotion) und den Kritiker. erzaehlerMaengel prüft einen Sprechtext ohne Modell.
 */

export const ERZAEHLER_REGEL = [
  'Erzähler: Er erzählt, er liest nicht vor. Wie bei einer guten Präsentation, bei der niemand die Folien vorliest.',
  '- Schreib den Sprechtext zuerst am Stück, als würdest du einem Freund in 15 Sekunden davon erzählen, und verteil ihn erst dann auf die Szenen. Nie Szene für Szene beschreiben, was zu sehen ist.',
  '- Alltagssprache in Du-Form, kurze Sätze, wie gesprochen. Keine Fachwörter, keine Werbefloskeln, kein Amtsdeutsch.',
  '- Der Erzähler ergänzt das Bild: Er sagt, was das Bild nicht zeigt (Gefühl, Grund, Folge). Titel und Texte im Bild liest er nicht vor; höchstens ein Schlagwort darf in beidem vorkommen.',
  '- Keine Aufzählung ansagen: kein „Punkt 1“, „erstens“, „Schritt 2“, „Satz 3“, „Tipp Nummer …“. Übergänge wie im Gespräch („Und dann?“, „Das Gute:“).',
  '- Nichts zitieren und sich nicht selbst kommentieren: keine Anführungszeichen, kein „wie du hier siehst“, „in diesem Video“, „auf dem Bild“, „hier steht“.',
  '- Die Länge misst du am Bild (Platz in Sekunden); den Inhalt nimmst du aus der Geschichte, nicht aus dem, was im Bild steht.'
].join('\n')

/** Aufzählungen, die man im Gespräch nie ansagt. */
const AUFZAEHLUNG = /\b(punkt|schritt|satz|tipp|teil|nummer|nr\.?|regel|fehler|grund)\s*(nummer\s*)?(\d+|eins|zwei|drei|vier|fünf)\b|\b(erstens|zweitens|drittens|viertens|fünftens|als erstes|als zweites|als nächstes|zum ersten|zum zweiten)\b|^\s*\d+[.)]\s/i
/** Kommentar über das Video statt Erzählung. */
const SELBSTBEZUG = /\b(wie (du|ihr|man) (hier |oben |unten )?(sehen kannst|siehst|seht|sieht)|in diesem (video|reel|clip)|auf (dem|diesem) bild|hier steht|da steht|im bild (steht|siehst)|wie (oben|unten) (zu sehen|gezeigt)|dieses (video|reel) zeigt|folie)\b/i
/** Zitate im Sprechtext („…“, "…", ‚…‘, »…«). */
const ZITAT = /[„“"»«‚‘]/

const worte = (s: string): string[] =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9äöüß\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3)

/** Anteil der Wörter des Sprechtexts, die wortgleich im Bild stehen (0 bis 1). */
export function vorleseAnteil(sprecher: string, bild: string): number {
  const s = worte(sprecher)
  if (s.length < 3) return 0
  const b = new Set(worte(bild))
  if (!b.size) return 0
  return s.filter((w) => b.has(w)).length / s.length
}

/** Ab diesem Anteil liest der Erzähler das Bild vor. */
export const VORLESE_GRENZE = 0.6

/**
 * Mängel eines Sprechtexts. bild: Texte, die zur selben Zeit im Bild stehen (Titel, Zeile 2, Liste). wo: Präfix für
 * die Meldung, etwa „Szene 3“. Leer, wenn der Text erzählt.
 */
export function erzaehlerMaengel(sprecher: string, bild = '', wo = 'Sprechtext'): string[] {
  const t = sprecher.trim()
  if (!t) return []
  const out: string[] = []
  const a = AUFZAEHLUNG.exec(t)
  if (a) out.push(`${wo}: „${a[0].trim()}“ sagt eine Aufzählung an. Erzähl den Übergang wie im Gespräch.`)
  const z = SELBSTBEZUG.exec(t)
  if (z) out.push(`${wo}: „${z[0].trim()}“ kommentiert das Video. Erzähl die Sache selbst.`)
  if (ZITAT.test(t)) out.push(`${wo}: Anführungszeichen. Der Erzähler zitiert nicht, auch nicht sich selbst oder den Bildtext.`)
  if (bild.trim() && vorleseAnteil(t, bild) >= VORLESE_GRENZE) out.push(`${wo}: Der Erzähler liest den Bildtext vor („${bild.replace(/\s+/g, ' ').trim().slice(0, 60)}“). Sag, was das Bild nicht zeigt: Grund, Gefühl oder Folge.`)
  return out
}

/** Mängel über den ganzen Erzähltext: gleicher Satzanfang in fast jeder Zeile klingt wie eine Liste. */
export function erzaehlerFluss(zeilen: string[]): string[] {
  const anfang = zeilen.map((z) => z.toLowerCase().replace(/[^a-z0-9äöüß\s]/g, ' ').trim().split(/\s+/)[0]).filter(Boolean)
  if (anfang.length < 4) return []
  const zahl = new Map<string, number>()
  for (const w of anfang) zahl.set(w, (zahl.get(w) ?? 0) + 1)
  const [w, n] = [...zahl.entries()].sort((a, b) => b[1] - a[1])[0]
  return n >= Math.ceil(anfang.length * 0.6) ? [`Erzähler: ${n} von ${anfang.length} Sätzen beginnen mit „${w}“. Das klingt wie eine Liste, nicht wie eine Geschichte.`] : []
}
