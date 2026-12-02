import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/* 0.62: Grau mit edelgrünen Akzenten. #0B2114 ist fast Schwarz und auf Grau allein kaum zu sehen, darum trägt
 * jede Auswahl eine Jade-Kante. Hier: Farben, Kante und dass die Regeln sie wirklich benutzen. */
const lies = (...p: string[]): string => readFileSync(join(__dirname, '..', 'src', 'renderer', 'src', ...p), 'utf8')
const tokens = lies('tokens.css')
const tok = (n: string): string => {
  const m = new RegExp(`\\n  --${n}:\\s*(#[0-9a-fA-F]{6})\\s*;`).exec(tokens)
  if (!m) throw new Error(`--${n} fehlt`)
  return m[1].toLowerCase()
}
const lin = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
const lum = (h: string): number => [1, 3, 5].map((i) => lin(parseInt(h.slice(i, i + 2), 16) / 255)).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0)
const kontrast = (a: string, b: string): number => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p)
  return (x + 0.05) / (y + 0.05)
}
const FLAECHEN = ['bg', 'bg-nav', 'surface', 'surface-raised', 'surface-active']

describe('Grau mit Edelgrün (Standard ab 0.62)', () => {
  it('Edelgrün #0B2114 ist Hauptknopf und Auswahl, der Grund ist Grau statt fast Schwarz', () => {
    expect(tok('accent-fill')).toBe('#0b2114')
    expect(tok('select-fill')).toBe('#0b2114')
    expect(tok('bg')).toBe('#1c1d20')
    expect(lum(tok('bg'))).toBeGreaterThan(lum('#0b0b0e'))
  })
  it('#0B2114 allein wäre auf Grau unsichtbar, die Jade-Kante hält auf allen Flächen ab 3:1', () => {
    for (const f of FLAECHEN) expect(kontrast(tok('select-fill'), tok(f)), f).toBeLessThan(1.6)
    for (const f of FLAECHEN) expect(kontrast(tok('select-line'), tok(f)), f).toBeGreaterThanOrEqual(3)
  })
  it('Schrift auf der Auswahl ab 4,5:1', () => {
    for (const t of ['text', 'text-soft', 'text-muted', 'accent-text']) expect(kontrast(tok(t), tok('select-fill')), t).toBeGreaterThanOrEqual(4.5)
  })
  it('aktive Zeilen, Segmente, Pillen und Schalter nutzen Fläche und Kante', () => {
    const ui2 = lies('ui2.css')
    for (const sel of ['.nav-item', '.nav-chat', '.set-nav-item']) expect(ui2).toMatch(new RegExp(`\\${sel}\\[aria-current='page'\\] \\{ background: var\\(--select-fill\\);[^}]*inset 0 0 0 1px var\\(--select-line\\)`))
    const system = lies('system.css')
    expect(system).toMatch(/\.segment button\[aria-pressed='true'\][^{]*\{ background: var\(--select-fill\);[^}]*var\(--select-line\)/)
    expect(system).toContain(".switch[aria-checked='true'] { background: var(--accent-fill); border-color: var(--select-line); }")
    expect(lies('app.css')).toContain(".pill[aria-pressed='true'] { background: var(--select-fill); border-color: var(--select-line);")
  })
  it('kein Weinrot mehr: weder in den Tokens noch als Rückfallwert oder feste Farbe', () => {
    const alle = ['tokens.css', 'akzent.css', 'topbar.css', 'board.css', 'handover.css', 'facts.css', 'motion.css', 'app.css', 'ui2.css', 'licht.css', 'system.css'].map((f) => lies(f)).join('\n')
    expect(alle).not.toMatch(/#9a2140|#c23659|#e05f7a|#ec8a9d|205, 60, 95|217, 80, 110|194, 54, 89/i)
    expect(readFileSync(join(__dirname, '..', 'src', 'main', 'canvasFrame.ts'), 'utf8')).not.toContain('#e05f7a')
  })
})
