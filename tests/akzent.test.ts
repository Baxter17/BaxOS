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

  it('gefüllte Marken: dunkle Schrift auf Bedeutungsfarben, helle Schrift auf Edelgrün, je mindestens 4,5:1', () => {
    for (const fill of ['warn', 'ok', 'error']) expect(ratio(parse(token('on-light')), parse(token(fill)))).toBeGreaterThanOrEqual(4.5)
    for (const fill of ['accent-fill', 'accent-fill-hover', 'accent-top', 'accent-bottom']) expect(ratio(parse(token('on-accent')), parse(token(fill)))).toBeGreaterThanOrEqual(4.5)
  })

  // 0.62 Grau mit Edelgrün: das dunkle Grün braucht mehr Deckkraft als das Weinrot, um auf Grau als Schimmer
  // sichtbar zu sein (28 % ergeben nur eine leichte Grüntönung). Bedeutungsfarben bleiben bei 16 % und 40 %.
  it('der Schimmer bleibt zurückhaltend: Akzent höchstens 30 % Deckkraft und Haarlinie 60 %, Bedeutungsfarben 16 % und 40 %', () => {
    expect(parse(token('accent-soft'))[3]).toBeLessThanOrEqual(0.3)
    expect(parse(token('accent-line'))[3]).toBeLessThanOrEqual(0.6)
    for (const n of ['warn-soft', 'ok-soft', 'error-soft']) expect(parse(token(n))[3]).toBeLessThanOrEqual(0.16)
    for (const n of ['warn-line', 'ok-line', 'error-line']) expect(parse(token(n))[3]).toBeLessThanOrEqual(0.4)
  })
})

describe('Referenz-Board (0.29): Tokens und Kontraste', () => {
  const c = (n: string): RGBA => parse(token(n))
  const bg = c('bo-bg')
  const card = over(c('bo-card'), bg)
  const cardHover = over(c('bo-card-hover'), bg)
  const field = over(c('bo-field'), bg)
  const raised = over(c('bo-raised'), field)
  const white: RGBA = [255, 255, 255, 1]

  it('sind alle angelegt, die bestehenden bleiben', () => {
    for (const n of ['bo-bg', 'bo-glow', 'bo-card', 'bo-line', 'bo-line-hover', 'bo-meta', 'accent-grad-from', 'accent-grad-to', 'accent-grad-glow', 'radius-tile', 'radius-stage', 'cat-ui-design', 'cat-motion', 'cat-content', 'cat-marketing', 'cat-coding', 'cat-sonstiges', 'font-board', 'font-display']) expect(() => token(n)).not.toThrow()
    for (const n of ['bg', 'surface', 'accent', 'accent-fill', 'radius-l', 'font']) expect(() => token(n)).not.toThrow()
  })

  it('Text auf Grund, Karte, Feld und gewähltem Segment hält 4,5:1, auch die gedämpfte Metazeile', () => {
    for (const base of [bg, card, cardHover, field, raised, c('bo-preview'), c('bo-stage'), c('bo-preview-alt')])
      for (const fg of ['text', 'text-soft', 'text-muted', 'bo-meta']) expect(ratio(c(fg), base), `${fg}`).toBeGreaterThanOrEqual(4.5)
  })

  it('Edelgrün: Schrift auf Schimmer (Zähler, Schnellwahl, Pille) und Hauptknopf halten 4,5:1', () => {
    for (const base of [bg, card, field]) {
      expect(ratio(c('accent-text'), over(c('accent-soft'), base))).toBeGreaterThanOrEqual(4.5)
      expect(ratio(c('accent-text'), base)).toBeGreaterThanOrEqual(4.5)
      const pill = over(c('bo-pill-on'), base)
      for (const fg of ['text', 'text-soft']) expect(ratio(c(fg), pill)).toBeGreaterThanOrEqual(4.5)
    }
    for (const fill of ['accent-grad-from', 'accent-grad-to']) expect(ratio(c('on-accent'), c(fill))).toBeGreaterThanOrEqual(4.5)
  })

  it('Abzeichen auf Vorschaubildern halten 4,5:1, auch über einem weißen Bild', () => {
    for (const under of [white, bg]) {
      const base = over(c('bo-badge-base'), under)
      expect(ratio(c('text'), base)).toBeGreaterThanOrEqual(4.5)
      for (const [tint, fg] of [['bo-badge-ok', 'bo-badge-ok-text'], ['bo-badge-violet', 'bo-badge-violet-text'], ['bo-badge-blue', 'bo-badge-blue-text']]) expect(ratio(c(fg), over(c(tint), base)), fg).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('Kategoriepunkte sind als Marke auf der Karte sichtbar (3:1)', () => {
    for (const n of ['cat-ui-design', 'cat-motion', 'cat-content', 'cat-marketing', 'cat-coding', 'cat-sonstiges']) expect(ratio(c(n), card), n).toBeGreaterThanOrEqual(3)
  })
})

describe('App-weit (0.30): Board-Optik in allen Bereichen', () => {
  const c = (n: string): RGBA => parse(token(n))
  const bg = c('bg')
  const nav = c('bg-nav')
  const navActive = over(c('nav-active'), nav)
  const navHover = over(c('nav-hover'), nav)
  const field = over(c('bo-field'), bg)
  const raisedField = over(c('bo-raised'), field)

  it('Grund und Karte entsprechen dem Board, die Schrift ist Inter', () => {
    expect(token('bg')).toBe(token('bo-bg'))
    // --surface liegt so nah an der gläsernen Board-Karte, dass beide gleich wirken (Leuchtdichte ±25 %).
    const glass = lum(over(c('bo-card'), bg))
    expect(Math.abs(lum(c('surface')) - glass) / glass).toBeLessThan(0.25)
    expect(token('font')).toMatch(/^'Inter Variable'/)
  })

  it('Seitenleiste: Text, Abschnittstitel und gewählte Zeile halten 4,5:1', () => {
    for (const base of [nav, navActive, navHover]) for (const fg of ['text', 'text-soft', 'text-muted', 'bo-meta']) expect(ratio(c(fg), base), fg).toBeGreaterThanOrEqual(4.5)
    // Zähler in der Leiste: Akzentschrift auf ihrem Schimmer
    for (const base of [nav, navActive]) expect(ratio(c('accent-text'), over(c('accent-soft'), base))).toBeGreaterThanOrEqual(4.5)
  })

  it('Knöpfe: Schrift auf Feld und Feld beim Überfahren hält 4,5:1, Hauptknopf hell auf Edelgrün', () => {
    for (const base of [field, raisedField, over(c('bo-field'), c('surface')), over(c('bo-raised'), over(c('bo-field'), c('surface')))])
      for (const fg of ['text', 'text-soft', 'text-muted']) expect(ratio(c(fg), base), fg).toBeGreaterThanOrEqual(4.5)
    for (const fill of ['accent-grad-from', 'accent-grad-to']) expect(ratio(c('on-accent'), c(fill))).toBeGreaterThanOrEqual(4.5)
  })

  it('Master-Abzeichen: „N warten“ in Akzentschrift auf dem edelgrünen Schimmer, ruhig in weicher Schrift', () => {
    const calm = over(c('bo-card'), bg)
    const waiting = over(c('bo-pill-on'), bg)
    expect(ratio(c('text-soft'), calm)).toBeGreaterThanOrEqual(4.5)
    expect(ratio(c('accent-text'), waiting)).toBeGreaterThanOrEqual(4.5)
    expect(ratio(c('text'), waiting)).toBeGreaterThanOrEqual(4.5)
    // Figur auf dem Abzeichen: Symbol, 3:1 genügt
    for (const fill of ['accent-grad-from', 'accent-grad-to']) expect(ratio(c('on-accent'), c(fill))).toBeGreaterThanOrEqual(3)
  })

  it('Hervorgehobene Karten (Wartet auf dich, Vorschläge): Text auf Schimmer über der Karte hält 4,5:1', () => {
    const lit = over(c('accent-soft'), c('surface'))
    for (const fg of ['text', 'text-soft', 'text-muted', 'accent-text']) expect(ratio(c(fg), lit), fg).toBeGreaterThanOrEqual(4.5)
    const litBtn = over(c('btn-on-shimmer'), lit)
    for (const fg of ['text', 'text-soft']) expect(ratio(c(fg), litBtn), fg).toBeGreaterThanOrEqual(4.5)
  })

  it('Eigene Nachricht im Chat und schlanke Leiste: Text hält 4,5:1', () => {
    const mine = over(c('bo-raised'), bg)
    for (const fg of ['text', 'text-soft', 'text-muted']) expect(ratio(c(fg), mine), fg).toBeGreaterThanOrEqual(4.5)
    expect(ratio(c('accent-text'), over(c('accent-soft'), c('surface')))).toBeGreaterThanOrEqual(4.5)
  })

  it('Übergänge bleiben kurz (150 bis 220 ms) und gleiten nur leicht', () => {
    for (const n of ['view-in', 'open-in']) {
      const ms = Number(token(n).replace('ms', ''))
      expect(ms).toBeGreaterThanOrEqual(150)
      expect(ms).toBeLessThanOrEqual(220)
    }
    expect(Number(token('view-shift').replace('px', ''))).toBeLessThanOrEqual(8)
  })
})

describe('Übergänge respektieren „weniger Bewegung“', () => {
  const ui2 = readFileSync(join(__dirname, '..', 'src', 'renderer', 'src', 'ui2.css'), 'utf8')
  it('ui2.css schaltet Animationen und Übergänge bei prefers-reduced-motion ab', () => {
    const block = ui2.slice(ui2.indexOf('@media (prefers-reduced-motion: reduce)'))
    expect(block).toMatch(/animation-duration:\s*0\.01ms !important/)
    expect(block).toMatch(/transition-duration:\s*0\.01ms !important/)
  })
  it('ui2.css nutzt für Farben nur Tokens', () => {
    const body = ui2.replace(/\/\*[\s\S]*?\*\//g, '')
    expect(body).not.toMatch(/#[0-9a-f]{3,8}\b/i)
    expect(body).not.toMatch(/rgba?\(/i)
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
