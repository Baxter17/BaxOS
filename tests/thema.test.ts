import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/* Farbschemata zum Ausprobieren (thema.css): beide grünen auf #0B2114, alle Kontraste nach WCAG. */
const css = readFileSync(join(__dirname, '..', 'src', 'renderer', 'src', 'thema.css'), 'utf8')
const block = (thema: string): string => {
  const kopf = `:root[data-thema='${thema}'] {`
  const i = css.indexOf(kopf)
  if (i < 0) throw new Error(`Schema ${thema} fehlt`)
  return css.slice(i, css.indexOf('}', i))
}
const standard = readFileSync(join(__dirname, '..', 'src', 'renderer', 'src', 'tokens.css'), 'utf8')
/** Wert im Schema, sonst der Standard aus tokens.css (das Schema erbt ihn). */
const tok = (thema: string, name: string): string => {
  const re = new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})\\s*;`)
  const m = re.exec(block(thema)) ?? re.exec(standard)
  if (!m) throw new Error(`Token --${name} fehlt in ${thema} oder ist keine Hex-Farbe`)
  return m[1].toLowerCase()
}
const lin = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
const lum = (hex: string): number => {
  const [r, g, b] = [1, 3, 5].map((i) => lin(parseInt(hex.slice(i, i + 2), 16) / 255))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const kontrast = (a: string, b: string): number => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p)
  return (x + 0.05) / (y + 0.05)
}
const FLAECHEN = ['bg', 'bg-nav', 'surface', 'surface-raised', 'surface-active']

describe.each(['edelgruen', 'grau-gruen'])('Farbschema %s', (thema) => {
  it('baut auf #0B2114', () => {
    expect(tok(thema, 'thema-basis')).toBe('#0b2114')
  })
  it('Text, gedämpfter Text, Akzentschrift, Fehler, Erledigt und Fokus ab 4,5:1 auf Grund und allen Flächen', () => {
    for (const f of FLAECHEN) for (const t of ['text', 'text-soft', 'text-muted', 'accent-text', 'error', 'ok', 'focus']) expect(kontrast(tok(thema, t), tok(thema, f)), `${t} auf ${f}`).toBeGreaterThanOrEqual(4.5)
  })
  it('Lampen, Linien und Balken ab 3:1 auf allen Flächen', () => {
    for (const f of FLAECHEN) expect(kontrast(tok(thema, 'accent'), tok(thema, f)), f).toBeGreaterThanOrEqual(3)
  })
  it('Schrift auf jeder Knopf- und Schalterfläche ab 4,5:1', () => {
    for (const f of ['accent-fill', 'accent-fill-hover', 'accent-top', 'accent-bottom', 'accent-grad-from', 'accent-grad-to']) expect(kontrast(tok(thema, 'on-accent'), tok(thema, f)), f).toBeGreaterThanOrEqual(4.5)
  })
})

describe('Edelgrün', () => {
  it('Grund ist #0B2114', () => {
    expect(tok('edelgruen', 'bg')).toBe('#0b2114')
  })
  it('die helle aktive Pille trägt dunkelgrüne Schrift ab 4,5:1', () => {
    expect(kontrast(tok('edelgruen', 'on-light'), tok('edelgruen', 'text'))).toBeGreaterThanOrEqual(4.5)
  })
})

describe('Grau mit Edelgrün', () => {
  it('#0B2114 ersetzt das Weinrot als Fläche', () => {
    expect(tok('grau-gruen', 'accent-fill')).toBe('#0b2114')
  })
  it('#0B2114 allein wäre auf dem grauen Grund kaum zu sehen, darum die Jade-Kante ab 3:1 auf Grund und Flächen', () => {
    expect(kontrast(tok('grau-gruen', 'accent-fill'), tok('grau-gruen', 'bg'))).toBeLessThan(1.5)
    for (const f of FLAECHEN) expect(kontrast(tok('grau-gruen', 'thema-linie'), tok('grau-gruen', f)), f).toBeGreaterThanOrEqual(3)
    expect(css).toMatch(/\[data-thema='grau-gruen'\] \.nav-item\[aria-current='page'\][\s\S]*?box-shadow: inset 0 0 0 1px var\(--thema-linie\)/)
  })
  it('der graue Grund ist heller als der Standard (#0b0b0e)', () => {
    expect(lum(tok('grau-gruen', 'bg'))).toBeGreaterThan(lum('#0b0b0e'))
  })
})

describe('Standard und Verworfenes', () => {
  it('Weinrot bleibt Standard: tokens.css unverändert', () => {
    expect(standard).toContain('--bg: #0b0b0e;')
    expect(standard).toContain('--accent-fill: #9a2140;')
  })
  it('Nachtblau ist entfernt', () => {
    expect(css).not.toContain('nachtblau')
  })
})
