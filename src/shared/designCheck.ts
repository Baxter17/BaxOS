/*
 * Prüfung ohne Modell: Benutzt ein Canvas-Element Farben oder Maße, die nicht aus seinem
 * Design-System stammen? Dazu: welche Tokens und Schriften es benutzt, der nächste passende Token
 * und das Ersetzen eines Werts durch den Token.
 */
import type { DesignToken, OffSystemValue, TokenType } from './canvasTypes'

export interface Rgba {
  r: number
  g: number
  b: number
  a: number
}

const NAMED: Record<string, string> = { white: '#ffffff', black: '#000000', red: '#ff0000', green: '#008000', blue: '#0000ff', gray: '#808080', grey: '#808080', yellow: '#ffff00', orange: '#ffa500', purple: '#800080', pink: '#ffc0cb' }

function hsl2rgb(h: number, s: number, l: number): [number, number, number] {
  const k = (n: number): number => (n + h / 30) % 12
  const a = s * Math.min(l, 1 - l)
  const f = (n: number): number => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))
  return [Math.round(f(0) * 255), Math.round(f(8) * 255), Math.round(f(4) * 255)]
}

/** Liest eine CSS-Farbe (#rgb, #rrggbb, #rrggbbaa, rgb(), rgba(), hsl(), hsla(), wenige Namen). */
export function parseColor(v: string): Rgba | null {
  const s = v.trim().toLowerCase()
  if (NAMED[s]) return parseColor(NAMED[s])
  let m = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(s)
  if (m) {
    let h = m[1]
    if (h.length <= 4) h = [...h].map((c) => c + c).join('')
    return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16), a: h.length === 8 ? Math.round((parseInt(h.slice(6, 8), 16) / 255) * 100) / 100 : 1 }
  }
  m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(s)
  if (m) {
    const a = m[4] === undefined ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4])
    return { r: Math.round(+m[1]), g: Math.round(+m[2]), b: Math.round(+m[3]), a: Math.round(a * 100) / 100 }
  }
  m = /^hsla?\(\s*([\d.]+)(?:deg)?[\s,]+([\d.]+)%[\s,]+([\d.]+)%(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(s)
  if (m) {
    const [r, g, b] = hsl2rgb(+m[1], +m[2] / 100, +m[3] / 100)
    const a = m[4] === undefined ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4])
    return { r, g, b, a: Math.round(a * 100) / 100 }
  }
  return null
}

const hex2 = (n: number): string => Math.max(0, Math.min(255, n)).toString(16).padStart(2, '0')
/** Einheitliche Schreibweise: #rrggbb oder #rrggbbaa. */
export function colorKey(c: Rgba): string {
  return `#${hex2(c.r)}${hex2(c.g)}${hex2(c.b)}${c.a < 1 ? hex2(Math.round(c.a * 255)) : ''}`
}

/** Pixelwert einer Länge (px, rem mit 16, reine Zahl). Sonst null. */
export function toPx(v: string): number | null {
  const m = /^(-?[\d.]+)(px|rem|em)?$/.exec(v.trim().toLowerCase())
  if (!m) return null
  const n = parseFloat(m[1])
  if (!Number.isFinite(n)) return null
  return m[2] === 'rem' || m[2] === 'em' ? n * 16 : n
}

/** CSS-Variablen der Tokens für den Rahmen eines Elements. */
export function tokenCss(tokens: DesignToken[]): string {
  const safe = tokens.filter((t) => /^[a-z0-9-]+$/i.test(t.name) && !/[;{}<>]/.test(t.value))
  return safe.length ? `:root{${safe.map((t) => `--${t.name}:${t.value}`).join(';')}}` : ''
}

/** Deklarationen „Eigenschaft: Wert“ aus CSS und den style-Attributen des HTML. */
export function declarations(html: string, css: string): { prop: string; value: string; where: 'css' | 'html' }[] {
  const out: { prop: string; value: string; where: 'css' | 'html' }[] = []
  const scan = (text: string, where: 'css' | 'html'): void => {
    for (const m of text.matchAll(/([a-z-]+)\s*:\s*([^;{}]+)/gi)) {
      const prop = m[1].toLowerCase()
      // Selektoren wie a:hover tauchen ohne Leerzeichen und vor „{“ auf; ein Wert endet nie mit „{“.
      if (where === 'css' && /^\s*[^;{}]*\{/.test(text.slice(m.index! + m[0].length, m.index! + m[0].length + 1))) continue
      out.push({ prop, value: m[2].trim(), where })
    }
  }
  scan(css.replace(/\/\*[\s\S]*?\*\//g, ''), 'css')
  for (const m of html.matchAll(/\sstyle="([^"]*)"/gi)) scan(m[1].replace(/&quot;/g, '"'), 'html')
  return out
}

const COLOR_PROPS = /^(color|background|background-color|border|border-(top|right|bottom|left)|border-color|border-(top|right|bottom|left)-color|outline|outline-color|fill|stroke|box-shadow|text-shadow|caret-color|accent-color|text-decoration-color)$/
const SPACE_PROPS = /^(padding|margin|gap|row-gap|column-gap)(-(top|right|bottom|left|inline|block)(-(start|end))?)?$/
const RADIUS_PROPS = /^border(-(top|bottom)-(left|right))?-radius$/
const COLOR_RE = /#[0-9a-f]{3,8}\b|rgba?\([^)]*\)|hsla?\([^)]*\)/gi
const LEN_RE = /(?<![\w-])-?\d*\.?\d+(px|rem|em)(?![\w-])/gi

/** Art des Tokens, die eine Eigenschaft für Maße erwartet. */
export function lengthKind(prop: string): TokenType | null {
  if (RADIUS_PROPS.test(prop)) return 'radius'
  if (prop === 'font-size') return 'schriftgroesse'
  if (SPACE_PROPS.test(prop)) return 'abstand'
  return null
}

const stripVars = (v: string): string => v.replace(/var\(\s*--[\w-]+\s*(,[^)]*)?\)/g, ' ')

function nearestColor(c: Rgba, tokens: DesignToken[]): DesignToken | undefined {
  let best: DesignToken | undefined
  let dist = Infinity
  for (const t of tokens) {
    if (t.type !== 'farbe') continue
    const p = parseColor(t.value)
    if (!p) continue
    const d = (p.r - c.r) ** 2 + (p.g - c.g) ** 2 + (p.b - c.b) ** 2 + ((p.a - c.a) * 255) ** 2
    if (d < dist) {
      dist = d
      best = t
    }
  }
  return best
}

function nearestLength(px: number, kind: TokenType, tokens: DesignToken[]): DesignToken | undefined {
  const pool = tokens.filter((t) => t.type === kind && toPx(t.value) !== null)
  let best: DesignToken | undefined
  let dist = Infinity
  for (const t of pool) {
    const d = Math.abs(toPx(t.value)! - px)
    if (d < dist) {
      dist = d
      best = t
    }
  }
  return best
}

/**
 * Werte außerhalb des Systems: Farben, die keinem Farb-Token gleichen, und Abstände, Rundungen und
 * Schriftgrößen, die keinem Token ihrer Art gleichen. 0 und 1px (Haarlinie) gelten immer. Ohne Tokens
 * einer Art wird diese Art nicht geprüft. Jeder Wert erscheint einmal je Eigenschaft.
 */
export function offSystem(html: string, css: string, tokens: DesignToken[]): OffSystemValue[] {
  if (!tokens.length) return []
  const colors = new Set(tokens.filter((t) => t.type === 'farbe').map((t) => parseColor(t.value)).filter((c): c is Rgba => !!c).map(colorKey))
  const hasKind = (k: TokenType): boolean => tokens.some((t) => t.type === k)
  const out: OffSystemValue[] = []
  const seen = new Set<string>()
  const push = (v: OffSystemValue): void => {
    const key = `${v.prop}|${v.value}`
    if (seen.has(key)) return
    seen.add(key)
    out.push(v)
  }
  for (const d of declarations(html, css)) {
    const value = stripVars(d.value)
    if (COLOR_PROPS.test(d.prop) && colors.size) {
      for (const m of value.matchAll(COLOR_RE)) {
        const c = parseColor(m[0])
        if (!c || colors.has(colorKey(c))) continue
        const t = nearestColor(c, tokens)
        push({ prop: d.prop, value: m[0], where: d.where, ...(t ? { nearest: { name: t.name, value: t.value } } : {}) })
      }
    }
    const kind = lengthKind(d.prop)
    if (kind && hasKind(kind)) {
      const ok = new Set(tokens.filter((t) => t.type === kind).map((t) => toPx(t.value)).filter((n): n is number => n !== null))
      for (const m of value.matchAll(LEN_RE)) {
        const px = toPx(m[0])
        if (px === null || px === 0 || Math.abs(px) === 1 || ok.has(Math.abs(px))) continue
        const t = nearestLength(Math.abs(px), kind, tokens)
        push({ prop: d.prop, value: m[0], where: d.where, ...(t ? { nearest: { name: t.name, value: t.value } } : {}) })
      }
    }
  }
  return out
}

/** Ersetzt einen Wert außerhalb des Systems in allen Deklarationen derselben Eigenschaft durch var(--token). */
export function applyToken(html: string, css: string, v: { prop: string; value: string }, token: string): { html: string; css: string } {
  const esc = v.value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const valRe = new RegExp(`(?<![\\w#-])${esc}(?![\\w-])`, 'gi')
  const propRe = new RegExp(`((?:^|[;{\\s"])${v.prop.replace(/-/g, '\\-')}\\s*:\\s*)([^;{}"]+)`, 'gi')
  const fix = (text: string): string => text.replace(propRe, (_m, head: string, val: string) => head + val.replace(valRe, `var(--${token})`))
  return { html: html.replace(/(\sstyle=")([^"]*)(")/gi, (_m, a: string, s: string, b: string) => a + fix(s) + b), css: fix(css) }
}

/** Tokens, die das Element über var(--name) benutzt, in der Reihenfolge des Systems. */
export function usedTokens(html: string, css: string, tokens: DesignToken[]): DesignToken[] {
  const names = new Set([...`${html}\n${css}`.matchAll(/var\(\s*--([\w-]+)/g)].map((m) => m[1]))
  return tokens.filter((t) => names.has(t.name))
}

/** Benutzte Schriften aus font-family und font. */
export function usedFonts(html: string, css: string, tokens: DesignToken[] = []): string[] {
  const fonts = new Set<string>()
  for (const d of declarations(html, css)) {
    if (d.prop !== 'font-family' && d.prop !== 'font') continue
    let v = d.value
    const ref = /var\(\s*--([\w-]+)/.exec(v)
    if (ref) v = tokens.find((t) => t.name === ref[1])?.value ?? `--${ref[1]}`
    if (d.prop === 'font') v = v.replace(/^.*?\b[\d.]+(px|rem|em|%)(\/[\d.]+\w*)?\s+/, '')
    const first = v.split(',')[0]?.trim().replace(/^['"]|['"]$/g, '')
    if (first) fonts.add(first)
  }
  return [...fonts]
}

/** Reiner Text eines HTML-Schnipsels, ohne DOM. */
export function plainText(html: string): string {
  return html
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr)\b[^>]*>/gi, '\n')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim()
}
