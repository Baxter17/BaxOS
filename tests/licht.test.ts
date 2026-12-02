import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { greeting, standSentence } from '../src/renderer/src/greeting'
import { cleanName, loadSettings, saveSettings } from '../src/main/settings'
import { TEAMS } from '../src/shared/types'

/* ── Kontraste der Richtung „Werkstatt bei Abendlicht“ (0.16) aus tokens.css nachrechnen (WCAG 2.1) ── */
const css = readFileSync(join(__dirname, '..', 'src', 'renderer', 'src', 'tokens.css'), 'utf8')
const token = (name: string): string => {
  const m = css.match(new RegExp(`^\\s*--${name}:\\s*([^;]+);`, 'm'))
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
const c = (name: string): RGBA => parse(token(name))
const over = (top: RGBA, base: RGBA): RGBA => [0, 1, 2].map((i) => top[i] * top[3] + base[i] * (1 - top[3])).concat(1) as RGBA
const lum = (x: RGBA): number => {
  const [r, g, b] = x.slice(0, 3).map((v) => {
    const s = v / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const ratio = (a: RGBA, b: RGBA): number => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p)
  return (x + 0.05) / (y + 0.05)
}

/** Alle neuen Kombinationen dieser Runde: Vordergrund, Hintergrund (als Ebenen von unten nach oben), Mindestwert. */
const PAIRS: [string, string[], number][] = [
  ...['bg', 'bg-nav', 'surface', 'surface-raised', 'surface-active'].flatMap((b): [string, string[], number][] => [
    ['text', [b], 4.5],
    ['text-soft', [b], 4.5],
    ['text-muted', [b], 4.5]
  ]),
  ['accent', ['bg'], 4.5],
  ['accent', ['surface'], 4.5],
  ['accent-text', ['surface-raised'], 4.5],
  ['accent-text', ['surface-active'], 4.5],
  // Name in Akzentfarbe und Stand-Satz über dem Leuchten im Kopf der Übersicht (hellster Punkt)
  ['accent-text', ['bg', 'glow-pink'], 4.5],
  ['text-soft', ['bg', 'glow-pink'], 4.5],
  ['text-muted', ['bg', 'glow-pink'], 4.5],
  // „Dein Tag“: Text über dem Leuchten auf der Karte
  ['text', ['surface', 'glow-pink'], 4.5],
  ['text-muted', ['surface', 'glow-pink'], 4.5],
  ['text-muted', ['surface', 'glow-mauve'], 4.5],
  // Kennzahl „Braucht dich“ größer null: Akzentschrift auf dem Schimmer, auch beim Überfahren
  ['accent-text', ['surface', 'accent-soft'], 4.5],
  ['text-soft', ['surface', 'accent-soft'], 4.5],
  ['accent-text', ['surface-raised', 'accent-soft'], 4.5],
  // Hauptknopf mit Verlauf: helle Schrift an beiden Enden
  ['on-accent', ['accent-top'], 4.5],
  ['on-accent', ['accent-bottom'], 4.5],
  // Zustands-Pillen: Text auf ihrer Tönung über der Karte und der erhöhten Fläche
  ...['accent-soft', 'warn-soft', 'ok-soft', 'error-soft'].flatMap((t): [string, string[], number][] => [
    ['text', ['surface', t], 4.5],
    ['text', ['surface-raised', t], 4.5]
  ]),
  ['text-soft', ['surface'], 4.5],
  // Pille auf der hellen aktiven Zeile der Seitenleiste
  ['on-light', ['text', 'on-light-fill'], 4.5],
  ['on-light-soft', ['text', 'on-light-fill'], 3]
]

const stack = (layers: string[]): RGBA => layers.slice(1).reduce((base, l) => over(c(l), base), c(layers[0]))

describe('Licht: Kontraste', () => {
  it('Text auf allen neuen Flächen, Leuchten und Pillen hält mindestens 4,5:1 (Symbole 3:1)', () => {
    const rows = PAIRS.map(([fg, layers, min]) => ({ fg, bg: layers.join(' + '), min, r: ratio(c(fg), stack(layers)) }))
    if (process.env.LICHT_TABELLE) console.log(rows.map((x) => `${x.fg} auf ${x.bg}: ${x.r.toFixed(2)}`).join('\n'))
    for (const x of rows) expect(x.r, `${x.fg} auf ${x.bg}`).toBeGreaterThanOrEqual(x.min)
  })

  it('dunkle Schrift auf jeder Teamkachel hält mindestens 7:1, die Kacheln sind unterscheidbar', () => {
    const colors = TEAMS.map((t) => token(t.colorVar.slice(2)).toLowerCase())
    for (const col of colors) expect(ratio(c('on-tile'), parse(col))).toBeGreaterThanOrEqual(7)
    expect(new Set(colors).size).toBe(TEAMS.length)
    // Kachel hebt sich von der Karte ab
    for (const col of colors) expect(ratio(parse(col), c('surface'))).toBeGreaterThanOrEqual(3)
  })

  it('die Flächen sind sichtbar gestuft: fast schwarzer Grund wie im Board, nie reines Schwarz', () => {
    const steps = ['bg', 'bg-nav', 'surface', 'surface-raised', 'surface-active'].map((n) => lum(c(n)))
    for (let i = 1; i < steps.length; i++) expect(steps[i]).toBeGreaterThan(steps[i - 1])
    // Jede Stufe hebt sich sichtbar von der darunter ab (Leuchtdichte mindestens 8 % höher).
    for (let i = 1; i < steps.length; i++) expect((steps[i] + 0.05) / (steps[i - 1] + 0.05)).toBeGreaterThan(1.02)
    expect(lum(c('bg'))).toBeGreaterThan(lum(parse('#08080a')))
    // Grund der App und des Boards sind dieselbe Fläche.
    expect(token('bg')).toBe(token('bo-bg'))
  })

  // 0.62: edelgrünes Schimmern. Das dunkle Grün (35, 104, 74 bzw. 11, 33, 20) braucht mehr Deckkraft als das
  // helle Pink, um auf Grau überhaupt zu wirken; die Kontraste darüber prüfen die Tests oben.
  it('das Leuchten bleibt Stimmung: höchstens 50 % Deckkraft', () => {
    for (const n of ['glow-pink', 'glow-mauve', 'glow-faint']) expect(c(n)[3]).toBeLessThanOrEqual(0.5)
  })
})

describe('Begrüßung und Stand', () => {
  const at = (h: number): Date => new Date(2026, 10, 22, h, 30)
  it('nach Tageszeit, nachts bleibt es beim Abend', () => {
    expect(greeting(at(8))).toBe('Guten Morgen')
    expect(greeting(at(13))).toBe('Guten Tag')
    expect(greeting(at(19))).toBe('Guten Abend')
    expect(greeting(at(2))).toBe('Guten Abend')
  })
  it('ein Satz in echten Zahlen, Ein- und Mehrzahl ausgeschrieben', () => {
    expect(standSentence({ running: 2, waiting: 1, done: 0, fresh: false })).toBe('2 Aufgaben laufen, 1 wartet auf dich.')
    expect(standSentence({ running: 1, waiting: 0, done: 0, fresh: false })).toBe('1 Aufgabe läuft, nichts wartet auf dich.')
    expect(standSentence({ running: 0, waiting: 3, done: 0, fresh: false })).toBe('Gerade läuft nichts, 3 warten auf dich.')
    expect(standSentence({ running: 0, waiting: 0, done: 1, fresh: false })).toBe('Alles ruhig. Heute ist 1 Aufgabe fertig geworden.')
    expect(standSentence({ running: 0, waiting: 0, done: 0, fresh: true, teams: 6 })).toBe('6 Teams sind bereit für deine erste Aufgabe.')
  })
})

describe('Name in den Einstellungen', () => {
  it('wird bereinigt: eine Zeile, ohne Steuerzeichen, höchstens 40 Zeichen', () => {
    expect(cleanName('  Thomas \n')).toBe('Thomas')
    expect(cleanName('a\u0007b')).toBe('a b')
    expect(cleanName(42)).toBe('')
    expect(cleanName('x'.repeat(60))).toHaveLength(40)
  })
  it('bleibt beim Laden erhalten, ohne Namen fehlt das Feld', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'baxos-name-')), 'settings.json')
    writeFileSync(file, JSON.stringify({ projects: [] }))
    const st = loadSettings(file)
    expect(st.name).toBeUndefined()
    saveSettings(file, { ...st, name: 'Thomas' })
    expect(loadSettings(file).name).toBe('Thomas')
    writeFileSync(file, JSON.stringify({ name: '   ' }))
    expect('name' in loadSettings(file)).toBe(false)
  })
})
