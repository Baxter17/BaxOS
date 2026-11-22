/*
 * Lesbarer Unterschied zwischen zwei Fassungen eines Canvas-Elements, so wie ein Team ihn bekommt:
 * Größe, geänderter Text, geänderte CSS-Zeilen und HTML-Zeilen mit „-“ und „+“.
 */
import type { CanvasVersion } from './canvasTypes'
import { plainText } from './designCheck'
import { lineDiff } from './diff'

/** HTML in Zeilen: ein Tag je Zeile, Text dazwischen eigene Zeile. */
export function htmlLines(html: string): string {
  return html
    .replace(/>\s*</g, '>\n<')
    .replace(/(<[^/][^>]*>)([^<\n]+)/g, '$1\n$2')
    .replace(/([^>\n])(<\/)/g, '$1\n$2')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .join('\n')
}

/** CSS in Zeilen: Selektor, je Deklaration eine Zeile, schließende Klammer. */
export function cssLines(css: string): string {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\s*\{\s*/g, ' {\n')
    .replace(/;\s*/g, ';\n')
    .replace(/\s*\}\s*/g, '\n}\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .join('\n')
}

function changed(before: string, after: string, max: number): string[] {
  return lineDiff(before, after)
    .filter((d) => d.op !== '=')
    .slice(0, max)
    .map((d) => `${d.op} ${d.text.slice(0, 200)}`)
}

/**
 * Unterschied von „vorher“ zu „nachher“ in Alltagssprache. Ohne vorher (das Team kennt das Element
 * noch nicht) steht nur, dass es neu ist. Leer, wenn sich nichts geändert hat.
 */
export function readableDiff(before: CanvasVersion | undefined, after: CanvasVersion, max = 60): string {
  if (!before) return `Neu für dich: Fassung ${after.n}, ${after.w} × ${after.h} px.`
  const out: string[] = []
  if (before.w !== after.w || before.h !== after.h) out.push(`Größe: ${before.w} × ${before.h} → ${after.w} × ${after.h} px`)
  const ta = plainText(before.html)
  const tb = plainText(after.html)
  if (ta !== tb) {
    const t = changed(ta, tb, 12)
    if (t.length) out.push(`Text:\n${t.join('\n')}`)
  }
  const c = changed(cssLines(before.css), cssLines(after.css), max)
  if (c.length) out.push(`CSS:\n${c.join('\n')}`)
  const h = changed(htmlLines(before.html), htmlLines(after.html), max)
  if (h.length) out.push(`HTML:\n${h.join('\n')}`)
  return out.join('\n\n')
}
