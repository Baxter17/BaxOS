import type { BlockKind } from './types'

/** Gemeinsam für Main und Oberfläche: Namen der Herkünfte und Bausteinarten, Links in eingefügtem Text. */

export const ORIGIN_LABEL: Record<string, string> = { x: 'X', reddit: 'Reddit', pinterest: 'Pinterest', mobbin: 'Mobbin', figma: 'Figma' }
/** Feste Quellen, die als Filter immer angeboten werden. */
export const MAIN_ORIGINS = ['x', 'reddit', 'pinterest', 'mobbin', 'figma'] as const
export const originLabel = (o: string | undefined): string => (o ? (ORIGIN_LABEL[o] ?? o) : '')

export const BLOCK_LABEL: Record<BlockKind, string> = { figur: 'Figur', bewegung: 'Bewegung', stil: 'Stil', vorlage: 'Vorlage' }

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
