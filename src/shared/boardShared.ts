import type { BlockKind, Card } from './types'

/**
 * MEDIEN: Was Agenten erzeugen oder für eine Aufgabe holen (Bilder, Videos, 3D, Canvas-Screens, Texte, Artifacts),
 * liegt in „Medien“, nicht im Referenz-Board. Ins Board kommt nur, was Thomas sammelt (Ziehen, Einfügen, Link,
 * Handy, Claude) oder ausdrücklich „Als Referenz merken“ lässt. Abgeleitet aus der Quelle: alte Karten sortieren
 * sich ohne Umzug ein.
 */
export const MEDIEN_QUELLEN: readonly Card['source'][] = ['agent', 'generiert']
export const istMedium = (c: Pick<Card, 'source' | 'referenz'>): boolean => MEDIEN_QUELLEN.includes(c.source) && !c.referenz

/** Gemeinsam für Main und Oberfläche: Namen der Herkünfte und Bausteinarten, Links in eingefügtem Text. */

export const ORIGIN_LABEL: Record<string, string> = { x: 'X', reddit: 'Reddit', pinterest: 'Pinterest', mobbin: 'Mobbin', figma: 'Figma' }
/** Feste Quellen, die als Filter immer angeboten werden. */
export const MAIN_ORIGINS = ['x', 'reddit', 'pinterest', 'mobbin', 'figma'] as const
export const originLabel = (o: string | undefined): string => (o ? (ORIGIN_LABEL[o] ?? o) : '')

export const BLOCK_LABEL: Record<BlockKind, string> = { figur: 'Figur', bewegung: 'Bewegung', stil: 'Stil', vorlage: 'Vorlage', klang: 'Klang' }

/** Alle http(s)-Adressen in einem eingefügten Text, ohne Doppelte, höchstens 50. */
export function linksIn(text: string): string[] {
  const out: string[] = []
  for (const m of text.matchAll(/https?:\/\/[^\s<>"'`]+/gi)) {
    const u = m[0].replace(/[),.;:!?\]]+$/, '')
    try {
      const href = new URL(u).href
      if (!out.includes(href)) out.push(href)
    } catch {
      // ungültig, übergehen
    }
    if (out.length >= 50) break
  }
  return out
}
