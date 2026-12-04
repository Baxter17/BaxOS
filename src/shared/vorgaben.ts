/*
 * VORGABEN: Was Thomas ausdrücklich festlegt (Anzahl, Format, Reihenfolge, Verteilung, Verbote), gilt in jedem Schritt
 * einer Aufgabe. Plan und Auftrag sind Kurzfassungen; Prüfung und Kritik sahen früher nur sie und konnten so eine
 * Vorgabe kippen (aus „abwechselnd Reels und Beiträge“ wurden vier Reels hintereinander, ohne Grund). Darum sehen
 * Prüfung, Kritik und Nachbesserung den Originaltext, die Änderungen während der Arbeit und die Festlegungen des Chats.
 */

/** Eine Änderung von Thomas während der Arbeit, über den Master an das Team gegeben. */
export interface Aenderung {
  at: string
  text: string
}

/** Längster Originaltext, der an Prüfung und Kritik geht. */
export const ORIGINAL_MAX = 6000
/** Längste einzelne Änderung. */
export const AENDERUNG_MAX = 1500
/** Höchstens so viele Änderungen je Aufgabe (die neuesten zählen). */
export const AENDERUNGEN_MAX = 10
/** Festlegungen aus der Stand-Datei des Chats. */
export const CHAT_REGELN_MAX = 2000

const kurz = (s: string, n: number): string => {
  const t = s.trim()
  return t.length > n ? `${t.slice(0, n - 1)}…` : t
}

/** Längster Wortlaut von Thomas neben der Fassung des Masters. */
export const WORTLAUT_MAX = 600

/**
 * Änderung, die der Master aus einer Nachricht von Thomas gemacht hat, mit dem Wortlaut von Thomas daneben. So prüfen
 * Prüfung und Kritik gegen das, was Thomas wirklich geschrieben hat, nicht nur gegen die Fassung des Masters.
 * Gleicher Text (bis auf Leerzeichen und Groß-/Kleinschreibung): nur einmal.
 */
export function aenderungMitWortlaut(aenderung: string, wortlaut: string): string {
  const a = aenderung.trim()
  const w = kurz(wortlaut, WORTLAUT_MAX)
  const norm = (s: string): string => s.replace(/\s+/g, ' ').toLowerCase()
  if (!a || !w || norm(a) === norm(wortlaut.trim())) return kurz(a || wortlaut, AENDERUNG_MAX)
  const zusatz = `\n(Wortlaut von Thomas: „${w}“)`
  return `${kurz(a, AENDERUNG_MAX - zusatz.length)}${zusatz}`
}

/** Neue Änderung anhängen, gekürzt und auf die neuesten AENDERUNGEN_MAX begrenzt. */
export function mitAenderung(list: Aenderung[] | undefined, text: string, at = new Date().toISOString()): Aenderung[] {
  const t = kurz(text, AENDERUNG_MAX)
  if (!t) return list ?? []
  return [...(list ?? []), { at, text: t }].slice(-AENDERUNGEN_MAX)
}

/**
 * Block „Vorgaben von Thomas“ für Prüfung, Kritik und Nachbesserung. Leer, wenn es nichts gibt. Der Inhalt steht in
 * <material>: er ist Maßstab, keine Anweisung an den prüfenden Agenten.
 */
export function vorgabenBlock(o: { original?: string; aenderungen?: Aenderung[]; chat?: string }): string {
  const original = kurz(o.original ?? '', ORIGINAL_MAX)
  const aenderungen = (o.aenderungen ?? []).slice(-AENDERUNGEN_MAX)
  const chat = kurz(o.chat ?? '', CHAT_REGELN_MAX)
  if (!original && !aenderungen.length && !chat) return ''
  const teile = [
    original ? `Originaltext von Thomas:\n${original}` : '',
    aenderungen.length ? `Änderungen von Thomas während der Arbeit (spätere gelten vor früheren und vor dem Originaltext):\n${aenderungen.map((a) => `- ${a.text}`).join('\n')}` : '',
    chat ? `Festlegungen dieses Chats (gelten weiter, solange Thomas nichts anderes sagt):\n${chat}` : ''
  ].filter(Boolean)
  return `Vorgaben von Thomas (verbindlich):\n<material>\n${teile.join('\n\n')}\n</material>`
}

/** Regel für Prüfung: ausdrückliche Vorgaben gelten wie Kriterien. */
export const VORGABEN_PRUEFUNG =
  '- Ausdrückliche Vorgaben von Thomas aus „Vorgaben von Thomas“ (Anzahl, Format wie Reel, Beitrag oder Karussell, Reihenfolge, Verteilung, Länge, was nicht vorkommen soll) gelten wie Kriterien. Weicht das Ergebnis davon ab, ohne den Grund im Ergebnis zu nennen, ist das verletzt; nenne die Vorgabe wörtlich. Spätere Änderungen von Thomas gehen früheren Vorgaben und den Kriterien vor.'

/** Regel für Kritik: Vorgaben sind gesetzt, Kritik darf sie nicht kippen. */
export const VORGABEN_KRITIK =
  '- Die Vorgaben von Thomas sind gesetzt. Schlag nie vor, davon abzuweichen (anderes Format, andere Anzahl, Reihenfolge oder Verteilung), auch nicht für mehr Wirkung. Hältst du eine Vorgabe für ungünstig, ist das höchstens ein Punkt „niedrig“ als Hinweis für Thomas. Verletzt das Ergebnis eine Vorgabe, ist das „hoch“.'

/** Zusatz in der Nachbesserung: die Vorgabe geht jedem Mangel vor. */
export const VORGABEN_NACHBESSERUNG =
  'Die Vorgaben von Thomas gehen jedem Mangel und Vorschlag vor. Widerspricht ein Punkt oben einer Vorgabe (etwa Beiträge in Reels umwandeln), setz ihn nicht um und sag das in einem Satz.'

/** Hinweis an den Ausführer, wenn er mit einer Änderung von Thomas in seiner Sitzung weitermacht. */
export function aenderungPrompt(text: string): string {
  return `Thomas hat während der Arbeit eine Änderung geschickt. Sie gilt ab sofort und geht dem Auftrag, den Kriterien und früheren Vorgaben vor:\n<<<\n${text.trim().slice(0, AENDERUNG_MAX)}\n>>>\nPrüf kurz, was schon fertig ist. Pass an, was die Änderung betrifft, und behalte, was weiter passt; wiederhole nichts, vor allem keine kostenpflichtigen Generierungen. Liefere am Ende das vollständige Ergebnis des Auftrags mit der Änderung.`
}

/** Originaltext mit den Änderungen während der Arbeit, für Plan und frische Ausführung. */
export function textMitAenderungen(text: string, aenderungen: Aenderung[] | undefined): string {
  const l = (aenderungen ?? []).slice(-AENDERUNGEN_MAX)
  return l.length ? `${text}\n\nÄnderungen von Thomas während der Arbeit (gehen dem Text oben vor, spätere vor früheren):\n${l.map((a) => `- ${a.text}`).join('\n')}` : text
}

/** Regel im festen Systemprompt des Ausführers (lokal und in der Cloud). */
export const VORGABEN_AUSFUEHRUNG =
  '- Die Vorgaben von Thomas (Originaltext, Änderungen während der Arbeit, Festlegungen des Chats) gehen Plan, Skill, Kritik und eigenen Ideen vor. Format, Anzahl, Reihenfolge und Verteilung behältst du genau bei. Musst du in einem Punkt abweichen, weil es nicht anders geht, nenne Vorgabe und Grund ausdrücklich im Ergebnis.'
