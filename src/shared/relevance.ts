/*
 * Relevanz ohne Modellaufruf: Begriffe aus einem Text gegen Felder eines Eintrags (Titel, Kurztext, Tags,
 * Skill-Name, Team-Schwerpunkt). Deutsche Stoppwörter fallen weg, Groß- und Kleinschreibung und Umlaute
 * sind egal, einfache Wortstämme genügen. Genutzt für die Gedächtnis-Übersicht beim Planen und für die
 * Frage, ob ein Skill auch zu einem anderen Team passt.
 */

const STOP = new Set(
  (
    'aber alle allem allen aller alles als also am an ans auch auf aus bei beim bin bis bitte bist da dabei damit dann das dass dem den denn der des dessen die dies diese diesem diesen dieser dieses doch dort du durch ein eine einem einen einer eines einmal er es etwa etwas euch euer fuer gegen gibt hab habe haben hat hatte hier hin ich ihm ihn ihr im in ins ist ja jede jedem jeden jeder jedes jetzt kann kein keine keinen koennen kannst man mehr mein meine meinen mich mir mit muss nach neu neue neuen neuer nicht noch nun nur ob oder ohne sehr sein seine sich sie sind so soll sollen sollte ueber um und uns unser unter vom von vor war waren was weil wenn wer werden wie wieder wir wird wo zu zum zur zwei drei vier ' +
    // Allgemeine Arbeitswörter, die in fast jedem Auftrag stehen und nichts über das Thema sagen.
    'mach mache machen erstell erstelle erstellen schreib schreibe schreiben gib zeig zeige bau baue bauen hilf hilfe kurz kurze kurzen gut gute guten besser bestes thomas baxos team teams aufgabe aufgaben schritt schritte bitte danke heute morgen woche'
  ).split(' ')
)

/** Kleinbuchstaben, Umlaute ausgeschrieben, Akzente weg. */
export function fold(s: string): string {
  return s
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
}

const SUFFIXES = ['ungen', 'heiten', 'keiten', 'ung', 'heit', 'keit', 'lich', 'isch', 'ern', 'en', 'er', 'es', 'em', 'e', 'n', 's']

/** Einfacher Wortstamm: eine Endung ab, solange mindestens vier Zeichen bleiben. */
export function stem(word: string): string {
  for (const s of SUFFIXES) if (word.endsWith(s) && word.length - s.length >= 4) return word.slice(0, -s.length)
  return word
}

/** Wortstamm je Begriff mit dem ersten Wort, wie es im Text stand (klein, für Begründungen). */
export function termWords(text: string): Map<string, string> {
  const out = new Map<string, string>()
  for (const raw of text.split(/[^\p{L}\p{N}]+/u)) {
    const w = fold(raw).replace(/[^a-z0-9]/g, '')
    if (w.length < 3 || STOP.has(w) || /^\d+$/.test(w)) continue
    const s = stem(w)
    if (!out.has(s)) out.set(s, raw.toLowerCase())
  }
  return out
}

/** Begriffe eines Textes als Wortstämme, ohne Stoppwörter und Kurzwörter, jeder einmal. */
export function terms(text: string): string[] {
  return [...termWords(text).keys()]
}

/** Zwei Stämme passen: gleich, oder bei Zusammensetzungen steht der kürzere (ab fünf Zeichen) vorn oder hinten im längeren. */
export function sameTerm(a: string, b: string): boolean {
  if (a === b) return true
  const [s, l] = a.length <= b.length ? [a, b] : [b, a]
  return s.length >= 5 && (l.startsWith(s) || l.endsWith(s))
}

export interface Field {
  text: string
  /** Gewicht eines Treffers in diesem Feld, z. B. Titel 3, Tags 2, Kurztext 1. */
  weight: number
}

export interface Fit {
  /** Summe der Gewichte: je Begriff der Anfrage zählt das stärkste Feld, in dem er vorkommt. */
  score: number
  /** Die treffenden Begriffe der Anfrage (Wortstämme), in ihrer Reihenfolge. */
  hits: string[]
  /** Dieselben Treffer als Wörter, wie sie in der Anfrage standen (nur bei einer Anfrage als Text). */
  words: string[]
}

/** Wie gut passen die Felder zur Anfrage? query sind Begriffe (terms) oder ein Text. */
export function fit(query: string[] | string, fields: Field[]): Fit {
  const map = typeof query === 'string' ? termWords(query) : null
  const q = map ? [...map.keys()] : (query as string[])
  if (!q.length) return { score: 0, hits: [], words: [] }
  const prepared = fields.filter((f) => f.text && f.weight > 0).map((f) => ({ terms: terms(f.text), weight: f.weight }))
  let score = 0
  const hits: string[] = []
  for (const t of q) {
    let best = 0
    for (const f of prepared) if (f.weight > best && f.terms.some((x) => sameTerm(t, x))) best = f.weight
    if (best > 0) {
      score += best
      hits.push(t)
    }
  }
  return { score, hits, words: hits.map((h) => map?.get(h) ?? h) }
}

/** Halbsatz mit den treffenden Begriffen, für die Begründung einer Frage: „passt zu hooks, anzeigen“. */
export function hitsText(words: string[], max = 4): string {
  return `passt zu ${words.slice(0, max).join(', ')}`
}
