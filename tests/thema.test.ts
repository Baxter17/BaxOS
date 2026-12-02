import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/* Farbschema „Nachtblau und Orange“ (thema.css): die drei Farben von Thomas und alle Kontraste nach WCAG. */
const css = readFileSync(join(__dirname, '..', 'src', 'renderer', 'src', 'thema.css'), 'utf8')
const block = css.slice(css.indexOf(":root[data-thema='nachtblau'] {"), css.indexOf('}', css.indexOf(":root[data-thema='nachtblau'] {")))
const tok = (name: string): string => {
  const m = new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})\\s*;`).exec(block)
  if (!m) throw new Error(`Token --${name} fehlt oder ist keine Hex-Farbe`)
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

describe('Farbschema Nachtblau und Orange (60-30-10)', () => {
  it('nimmt genau die drei Farben von Thomas', () => {
    expect([tok('thema-60'), tok('thema-30'), tok('thema-10')]).toEqual(['#030f28', '#0047ab', '#cc5500'])
    expect(tok('bg')).toBe('#030f28')
    expect(tok('accent')).toBe('#cc5500')
  })
  it('Text, weicher und gedämpfter Text sowie Bedeutungsfarben ab 4,5:1 auf Grund und allen Flächen', () => {
    for (const f of ['bg', 'bg-nav', 'surface', 'surface-raised', 'surface-active']) {
      for (const t of ['text', 'text-soft', 'text-muted', 'accent-text', 'error', 'focus', 'role']) expect(kontrast(tok(t), tok(f)), `${t} auf ${f}`).toBeGreaterThanOrEqual(4.5)
    }
  })
  it('Lampen, Linien und Balken in #cc5500 ab 3:1 auf allen Flächen', () => {
    for (const f of ['bg', 'surface', 'surface-raised', 'surface-active']) expect(kontrast(tok('accent'), tok(f)), f).toBeGreaterThanOrEqual(3)
  })
  it('Schrift auf orangen Flächen ab 4,5:1 (darum #c25000 statt #cc5500 als Knopf)', () => {
    for (const f of ['accent-fill', 'accent-fill-hover', 'accent-top', 'accent-bottom', 'accent-grad-from', 'accent-grad-to']) expect(kontrast(tok('on-accent'), tok(f)), f).toBeGreaterThanOrEqual(4.5)
    expect(kontrast('#ffffff', '#cc5500')).toBeLessThan(4.5)
  })
  it('Schrift auf Kobalt (aktive Zeile, gewähltes Segment) ab 4,5:1', () => {
    expect(kontrast(tok('text'), tok('thema-30'))).toBeGreaterThanOrEqual(4.5)
    expect(kontrast(tok('text-soft'), tok('thema-30'))).toBeGreaterThanOrEqual(4.5)
  })
  it('Fehler ist nicht orange: deutlich anderer Farbton als der Akzent', () => {
    const ton = (hex: string): number => {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      const max = Math.max(r, g, b)
      const min = Math.min(r, g, b)
      const d = max - min
      const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
      return (h * 60 + 360) % 360
    }
    const abstand = Math.abs(ton(tok('error')) - ton(tok('accent')))
    expect(Math.min(abstand, 360 - abstand)).toBeGreaterThan(20)
  })
  it('das Weinrot-Schema bleibt der Standard: tokens.css unverändert', () => {
    const tokens = readFileSync(join(__dirname, '..', 'src', 'renderer', 'src', 'tokens.css'), 'utf8')
    expect(tokens).toContain('--bg: #0b0b0e;')
    expect(tokens).toContain('--accent-fill: #9a2140;')
  })
})
