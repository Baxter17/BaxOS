/**
 * Feste Regel zu Referenz-Karten (Entscheidung von Thomas): Das Board sammelt Ideen, es ist keine Vorlage zum
 * Nachbauen. Sie steht im Aufgabentext, sobald Karten angehängt sind, und fest in den Prompts von Plan und Ausführung.
 */
export const REFERENCE_RULE = [
  'Feste Regel zu Referenz-Karten: Sie sind unverbindliche Inspiration.',
  'Übernimm nur den Stil (Bildsprache, Tempo, Schnitt, Bewegung, Stimmung), bei mehreren Referenzen das Gemeinsame.',
  'Das primäre Design kommt immer aus dem Design-System und den Bausteinen der Marke (ImmoMVP, außer der Auftrag nennt eine andere Marke): Farben, Schrift, Logo, Figuren, Oberfläche. Bei einem Video-Brief sind es die Bausteine, die der Brief nennt.',
  'Widersprechen sich Referenz und Marke, gilt die Marke.',
  'Kopiere keine Inhalte, Texte, Logos, Figuren, Bilder oder Designs aus Referenzen.',
  'Verlangt Thomas ausdrücklich den Nachbau eines bestimmten Bildschirmfotos, übernimmst du nur den Aufbau und baust ihn in unserem Design.',
  'Kein Fremdmaterial und darum ausgenommen sind eigene Karten: Artifacts, Video-Briefs, selbst erzeugte Bilder und Videos, eigene Screens und Bausteine.'
].join(' ')

/** Abschnitt zu angehängten Karten: IDs, Lesehinweis und die feste Regel. Leer ohne Karten. */
export function referenceSection(cards: { id: string; title: string }[]): string {
  if (!cards.length) return ''
  return `Referenz-Karten im Board: ${cards.map((c) => `${c.id} (${c.title || 'ohne Titel'})`).join(', ')}. Lies sie mit board_get.\n${REFERENCE_RULE}`
}
