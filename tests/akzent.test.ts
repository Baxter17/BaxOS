import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { factsFocus, isRunning, kindTone, rateLevel } from '../src/renderer/src/accent'

/* ── Kontraste aus tokens.css nachrechnen (WCAG 2.1) ─────────────────── */
const css = readFileSync(join(__dirname, '..', 'src', 'renderer', 'src', 'tokens.css'), 'utf8')
const token = (name: string): string => {
  const m = css.match(new RegExp(`^\\s*--${name}:\\s*([^;]+);`, "m"))
  if (!m) throw new Error(`Token --${name} fehlt`)
  return m[1].trim()
}
type RGBA = [number, number, number, number]
const parse = (v: string): RGBA => {
  const hex = v.match(/^#([0-9a-f]{6})$/i)
  if (hex) return [0, 2, 4].map((i) => parseInt(hex[1].slice(i, i + 2), 16)).concat(1) as RGBA
  const rgba = v.match(/^rgba\(\s*([\d.]+),\s*([\d.]+),\s*([\d.]+),\s*([\d.]+)\s*\)$/)
  if (rgba) return rgba.slice(1).map(Number) as RGBA
  throw new Error(`Farbe nicht lesbar: ${v}`)
}
const over = (top: RGBA, base: RGBA): RGBA => [0, 1, 2].map((i) => top[i] * top[3] + base[i] * (1 - top[3])).concat(1) as RGBA
const lum = (c: RGBA): number => {
  const [r, g, b] = c.slice(0, 3).map((x) => {
    const s = x / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const ratio = (a: RGBA, b: RGBA): number => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p)
  return (x + 0.05) / (y + 0.05)
}
const BASES = ['bg', 'surface', 'surface-raised'] as const
const SOFTS = [
  ['accent-soft', ['text', 'text-soft', 'text-muted', 'accent-text']],
  ['warn-soft', ['text', 'text-soft', 'text-muted', 'warn']],
  ['ok-soft', ['text', 'text-soft', 'text-muted', 'ok']],
  ['error-soft', ['text', 'text-soft', 'text-muted', 'error']]
] as const

/** Kontrasttabelle für den Bericht: Text auf Schimmer über jeder Grundfläche. */
function contrastTable(): { soft: string; fg: string; base: string; ratio: number }[] {
  const out: { soft: string; fg: string; base: string; ratio: number }[] = []
  for (const [soft, fgs] of SOFTS)
    for (const base of BASES) {
      const bg = over(parse(token(soft)), parse(token(base)))
      for (const fg of fgs) out.push({ soft, fg, base, ratio: ratio(parse(token(fg)), bg) })
    }
  return out
}

describe('Akzent-Tokens', () => {
  it('sind alle angelegt', () => {
    for (const n of ['accent-soft', 'accent-line', 'accent-text', 'warn-soft', 'warn-line', 'ok-soft', 'ok-line', 'error-soft', 'error-line', 'pulse']) expect(() => token(n)).not.toThrow()
  })

  it('Text auf jedem Schimmer über jeder Grundfläche erreicht mindestens 4,5:1', () => {
    const rows = contrastTable()
    if (process.env.AKZENT_TABELLE) console.log(rows.map((r) => `${r.soft} über ${r.base}: ${r.fg} ${r.ratio.toFixed(2)}`).join('\n'))
    for (const r of rows) expect(r.ratio, `${r.fg} auf ${r.soft} über ${r.base}`).toBeGreaterThanOrEqual(4.5)
  })

  it('Marken (Lampe, Zähler, Symbol) erreichen auf ihrem Schimmer und auf jeder Grundfläche mindestens 3:1', () => {
    for (const [soft, fgs] of SOFTS) {
      const mark = parse(token(fgs[3]))
      for (const base of BASES) {
        expect(ratio(mark, parse(token(base)))).toBeGreaterThanOrEqual(3)
        expect(ratio(mark, over(parse(token(soft)), parse(token(base))))).toBeGreaterThanOrEqual(3)
      }
    }
  })

  it('pinke Schrift ohne Schimmer hält auf --bg und --surface 4,5:1, --accent-text auf jeder Grundfläche', () => {
    for (const base of ['bg', 'surface']) expect(ratio(parse(token('accent')), parse(token(base)))).toBeGreaterThanOrEqual(4.5)
    for (const base of BASES) expect(ratio(parse(token('accent-text')), parse(token(base)))).toBeGreaterThanOrEqual(4.5)
  })

  it('gefüllte Marken: dunkle Schrift auf Bedeutungsfarben, helle Schrift auf Weinrot, je mindestens 4,5:1', () => {
    for (const fill of ['warn', 'ok', 'error']) expect(ratio(parse(token('on-light')), parse(token(fill)))).toBeGreaterThanOrEqual(4.5)
    for (const fill of ['accent-fill', 'accent-fill-hover', 'accent-top', 'accent-bottom']) expect(ratio(parse(token('on-accent')), parse(token(fill)))).toBeGreaterThanOrEqual(4.5)
  })

  it('der Schimmer bleibt zurückhaltend: Fläche höchstens 16 % Deckkraft, Haarlinie höchstens 40 %', () => {
    for (const n of ['accent-soft', 'warn-soft', 'ok-soft', 'error-soft']) expect(parse(token(n))[3]).toBeLessThanOrEqual(0.16)
    for (const n of ['accent-line', 'warn-line', 'ok-line', 'error-line']) expect(parse(token(n))[3]).toBeLessThanOrEqual(0.4)
  })
})

describe('Was leuchtet', () => {
  const t = (status: Parameters<typeof isRunning>[0]['status'], extra: object = {}) => ({ status, ...extra })

  it('während die Aufgabe läuft, der Agent, auch wenn schon etwas entstanden ist', () => {
    for (const s of ['planung', 'ausfuehrung', 'pruefung', 'nachbessern'] as const) expect(factsFocus(t(s), true)).toBe('agent')
  })

  it('nach bestandener Prüfung das Ergebnis, nur wenn es eines gibt', () => {
    expect(factsFocus(t('freigegeben'), true)).toBe('result')
    expect(factsFocus(t('freigegeben'), false)).toBeNull()
  })

  it('pausiert, durch Neustart beendet, wartend oder gescheitert leuchtet nichts', () => {
    expect(factsFocus(t('ausfuehrung', { paused: { reason: 'Freigabe' } }), true)).toBeNull()
    expect(factsFocus(t('ausfuehrung', { interrupted: true }), true)).toBeNull()
    expect(factsFocus(t('freigegeben', { interrupted: true }), true)).toBeNull()
    for (const s of ['wartet', 'eskaliert', 'fehler', 'verworfen'] as const) expect(factsFocus(t(s), true)).toBeNull()
  })
})

describe('Marken', () => {
  it('Master: Entscheidungen offen, Ergebnisse pink, Fehler rot', () => {
    expect(kindTone('freigabe')).toBe('warn')
    expect(kindTone('rueckfrage')).toBe('warn')
    expect(kindTone('eskalation')).toBe('warn')
    expect(kindTone('budget')).toBe('warn')
    expect(kindTone('ergebnis')).toBe('accent')
    expect(kindTone('fehler')).toBe('error')
    expect(kindTone('neustart')).toBe('error')
  })

  it('Erfolgsquote: gut ab 80 %, mittel ab 50 %, sonst schwach, ohne Lauf keine Quote', () => {
    expect(rateLevel(undefined)).toBeNull()
    expect(rateLevel({ runs: 0, passed: 0 })).toBeNull()
    expect(rateLevel({ runs: 5, passed: 4 })).toEqual({ level: 'gut', share: 80 })
    expect(rateLevel({ runs: 3, passed: 2 })).toEqual({ level: 'mittel', share: 67 })
    expect(rateLevel({ runs: 2, passed: 1 })).toEqual({ level: 'mittel', share: 50 })
    expect(rateLevel({ runs: 4, passed: 1 })).toEqual({ level: 'schwach', share: 25 })
    expect(rateLevel({ runs: 2, passed: 5 })).toEqual({ level: 'gut', share: 100 })
  })
})
