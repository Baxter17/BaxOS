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

/** Karte, wie sie die Suche nach Referenz-Videos braucht. */
export interface ReferenzKarte {
  id: string
  kind: string
  title?: string
  archived?: boolean
  source?: string
  url?: string
  herkunft?: { team?: string }
}

/** Adresse ohne Protokoll, www, Parameter und Schrägstrich am Ende: derselbe Link mit anderem Anhang ist dasselbe Reel. Bei X zählt nur die Nummer des Beitrags. */
const adresse = (u: string): string => u.trim().toLowerCase().replace(/^https?:\/\/(www\.)?/, '').replace(/[?#].*$/, '').replace(/\/+$/, '').replace(/^(?:[\w-]+\.)*(?:x|twitter)\.com\/(?:i\/web|\w+)\/status(?:es)?\/(\d+).*$/, 'x.com/status/$1')

/**
 * REFERENZ: Welche Videos hat Thomas diesem Auftrag als Referenz mitgegeben? Angehängte Karten (Abschnitt
 * „Referenz-Karten im Board“) und Links im Text, deren Video im Board liegt. Eigene Videos zählen nicht.
 * fehlt: Links und Link-Karten, deren Video noch nicht geladen ist.
 */
export function referenzVideos(text: string, cards: ReferenzKarte[]): { videos: string[]; fehlt: string[] } {
  const live = cards.filter((c) => !c.archived)
  const fremd = live.filter((c) => c.kind === 'video' && !c.herkunft?.team && c.source !== 'generiert')
  const mitUrl = (u: string): string | undefined => fremd.find((c) => c.url && adresse(c.url) === adresse(u))?.id
  const videos = new Set<string>()
  const fehlt = new Set<string>()
  const link = (u: string, name: string): void => {
    const v = mitUrl(u)
    if (v) videos.add(v)
    else fehlt.add(name)
  }
  for (const zeile of text.split('\n')) {
    if (!zeile.startsWith('Referenz-Karten im Board: ')) continue
    for (const m of zeile.slice('Referenz-Karten im Board: '.length).matchAll(/(?:^|, )([a-z0-9]{1,40}) \(/gi)) {
      const c = live.find((x) => x.id === m[1])
      if (!c) continue
      if (fremd.includes(c)) videos.add(c.id)
      else if (c.kind === 'url' && c.url && VIDEO_LINK.test(c.url)) link(c.url, c.title || c.url)
    }
  }
  for (const m of text.matchAll(/https?:\/\/[^\s<>"')\]]+/gi)) if (VIDEO_LINK.test(m[0])) link(m[0], m[0].slice(0, 120))
  return { videos: [...videos], fehlt: [...fehlt] }
}

/** Links, hinter denen ein Video liegt (dieselben Dienste, die BaxOS laden kann). */
const VIDEO_LINK = /^https?:\/\/([\w-]+\.)*(instagram\.com\/([\w.]+\/)?(reels?|p|tv)\/|tiktok\.com\/|youtube\.com\/(watch|shorts)|youtu\.be\/|(x|twitter)\.com\/(i\/web|\w+)\/status(es)?\/\d)/i
