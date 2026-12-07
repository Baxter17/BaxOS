/*
 * Leser für Tokens aus Projektdateien. Reine Funktionen: Text rein, Tokens raus.
 * - Flutter: DesignTokens.dart mit Farbkonstanten (Color(0xAARRGGBB), Color.fromARGB, Color.fromRGBO)
 *   und Zahlenkonstanten für Abstände, Rundungen, Schriftgrößen und -gewichte.
 * - CSS: Variablen wie in tokens.css von BaxOS.
 * Der Code bleibt die Quelle der Wahrheit. BaxOS liest die Datei nur.
 */
import type { DesignToken, TokenFileKind, TokenType } from '../shared/canvasTypes'
import { parseColor } from '../shared/designCheck'

/** camelCase und snake_case in kebab-case: „spacingM“ → „spacing-m“. */
export function kebab(name: string): string {
  return name
    .replace(/^_+/, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1-$2')
    .replace(/[_\s]+/g, '-')
    .replace(/[^a-zA-Z0-9-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase()
}

const hex2 = (n: number): string => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0').toUpperCase()

/** Flutter-Farbe als CSS: 0xAARRGGBB → #RRGGBB oder #RRGGBBAA. */
export function argbToCss(argb: number): string {
  const a = (argb >>> 24) & 0xff
  const rgb = `#${hex2((argb >>> 16) & 0xff)}${hex2((argb >>> 8) & 0xff)}${hex2(argb & 0xff)}`
  return a === 0xff ? rgb : `${rgb}${hex2(a)}`
}

/** Art eines Zahl-Tokens nach seinem Namen. null = nicht übernehmen. */
export function numberKind(name: string): TokenType | null {
  const n = name.toLowerCase()
  if (/radius|radii|corner|rounded/.test(n)) return 'radius'
  if (/font.?size|text.?size|fontsize|^size(xs|s|m|l|xl)|headline|title.?size|body.?size/.test(n)) return 'schriftgroesse'
  if (/weight/.test(n)) return 'schriftgewicht'
  if (/space|spacing|gap|padding|margin|inset|gutter/.test(n)) return 'abstand'
  return null
}

const FONT_WEIGHT: Record<string, string> = { normal: '400', bold: '700' }

/**
 * Liest Konstanten aus einer Dart-Datei. Erkannt werden `static const` und `const` auf oberster Ebene
 * oder in Klassen, mit oder ohne Typangabe. Gibt es denselben Namen in zwei Klassen, bekommt er den
 * Klassennamen davor.
 */
export function parseDartTokens(src: string): DesignToken[] {
  const text = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '')
  const raw: { cls: string; name: string; type: TokenType; value: string }[] = []
  // Klassengrenzen grob verfolgen, damit der Klassenname als Herkunft dabeisteht.
  const classAt: { at: number; name: string }[] = [...text.matchAll(/\b(?:abstract\s+)?class\s+(\w+)/g)].map((m) => ({ at: m.index!, name: m[1] }))
  const clsOf = (at: number): string => classAt.filter((c) => c.at < at).pop()?.name ?? ''
  const decl = /\b(?:static\s+)?(?:const|final)\s+(?:([A-Za-z_][\w<>?]*)\s+)?([A-Za-z_]\w*)\s*=\s*([^;]+);/g
  for (const m of text.matchAll(decl)) {
    const type = m[1] ?? ''
    const name = m[2]
    const expr = m[3].trim()
    const cls = clsOf(m.index!)
    let c = /^(?:const\s+)?Color\(\s*0x([0-9a-fA-F]{8}|[0-9a-fA-F]{6})\s*\)$/.exec(expr)
    if (c) {
      const hex = c[1].length === 6 ? `FF${c[1]}` : c[1]
      raw.push({ cls, name, type: 'farbe', value: argbToCss(parseInt(hex, 16)) })
      continue
    }
    c = /^(?:const\s+)?Color\.fromARGB\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/.exec(expr)
    if (c) {
      const [a, r, g, b] = c.slice(1).map(Number)
      raw.push({ cls, name, type: 'farbe', value: argbToCss(((a << 24) | (r << 16) | (g << 8) | b) >>> 0) })
      continue
    }
    c = /^(?:const\s+)?Color\.fromRGBO\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([\d.]+)\s*\)$/.exec(expr)
    if (c) {
      const [r, g, b] = c.slice(1, 4).map(Number)
      const a = Math.round(Math.max(0, Math.min(1, Number(c[4]))) * 255)
      raw.push({ cls, name, type: 'farbe', value: argbToCss(((a << 24) | (r << 16) | (g << 8) | b) >>> 0) })
      continue
    }
    c = /^FontWeight\.(w[1-9]00|normal|bold)$/.exec(expr)
    if (c) {
      raw.push({ cls, name, type: 'schriftgewicht', value: FONT_WEIGHT[c[1]] ?? c[1].slice(1) })
      continue
    }
    c = /^(?:const\s+)?(?:BorderRadius\.circular|Radius\.circular)\(\s*([\d.]+)\s*\)$/.exec(expr)
    if (c) {
      raw.push({ cls, name, type: 'radius', value: `${Number(c[1])}px` })
      continue
    }
    c = /^(?:const\s+)?EdgeInsets\.all\(\s*([\d.]+)\s*\)$/.exec(expr)
    if (c) {
      raw.push({ cls, name, type: 'abstand', value: `${Number(c[1])}px` })
      continue
    }
    c = /^([\d.]+)$/.exec(expr)
    if (c && (type === '' || type === 'double' || type === 'int' || type === 'num')) {
      const kind = numberKind(`${cls} ${name}`) ?? numberKind(name)
      if (!kind) continue
      const n = Number(c[1])
      if (!Number.isFinite(n)) continue
      raw.push({ cls, name, type: kind, value: kind === 'schriftgewicht' ? String(n) : `${n}px` })
    }
  }
  const count = new Map<string, number>()
  for (const r of raw) count.set(kebab(r.name), (count.get(kebab(r.name)) ?? 0) + 1)
  const seen = new Set<string>()
  const out: DesignToken[] = []
  for (const r of raw) {
    let n = kebab(r.name)
    if ((count.get(n) ?? 0) > 1 && r.cls) n = `${kebab(r.cls)}-${n}`
    if (!n || seen.has(n)) continue
    seen.add(n)
    out.push({ name: n, type: r.type, value: r.value, source: r.cls ? `${r.cls}.${r.name}` : r.name })
  }
  return out
}

/** Art einer CSS-Variablen nach Name und Wert. */
export function cssKind(name: string, value: string): TokenType {
  const n = name.toLowerCase()
  const v = value.trim()
  if (/shadow/.test(n)) return 'schatten'
  if (/^(font|family)$|font-?family|^--?font$|^mono$/.test(n) || (/,/.test(v) && /(sans|serif|mono|system-ui|['"])/i.test(v))) return 'schrift'
  if (parseColor(v)) return 'farbe'
  if (/weight/.test(n) && /^\d{3}$/.test(v)) return 'schriftgewicht'
  if (/^-?[\d.]+(px|rem|em)$/.test(v)) {
    if (/radius|rounded|corner/.test(n)) return 'radius'
    if (/font|text-size|size-text|fs-/.test(n)) return 'schriftgroesse'
    if (/space|gap|pad|margin|gutter|inset/.test(n)) return 'abstand'
  }
  return 'sonstiges'
}

const VAR_REF = /var\(\s*--([\w-]+)\s*(?:,\s*([^()]*))?\)/g

/**
 * Liest CSS-Variablen (erste Definition gilt), z. B. aus tokens.css. Verweise wie `var(--accent)` bekommen
 * den Wert, auf den sie zeigen (auch über mehrere Stufen). Was sich nicht auflösen lässt, fällt weg.
 */
export function parseCssTokens(src: string): DesignToken[] {
  const text = src.replace(/\/\*[\s\S]*?\*\//g, '')
  const raw = new Map<string, string>()
  for (const m of text.matchAll(/--([\w-]+)\s*:\s*([^;}]+)[;}]/g)) {
    const value = m[2].trim()
    if (!raw.has(m[1]) && value) raw.set(m[1], value)
  }
  const resolved = new Map<string, string | null>()
  const resolve = (name: string, depth: number): string | null => {
    if (resolved.has(name)) return resolved.get(name)!
    const v = raw.get(name)
    if (v === undefined || depth > 16) return null
    resolved.set(name, null) // Schutz gegen Kreise
    let ok = true
    const out = v.replace(VAR_REF, (_m, ref: string, fallback?: string) => {
      const r = resolve(ref, depth + 1) ?? (fallback?.trim() || null)
      if (r === null) ok = false
      return r ?? ''
    })
    const final = ok && !/var\(/.test(out) ? out.trim() : null
    resolved.set(name, final)
    return final
  }
  const out: DesignToken[] = []
  for (const name of raw.keys()) {
    const value = resolve(name, 0)
    if (!value) continue
    out.push({ name, type: cssKind(name, value), value, source: `--${name}` })
  }
  return out
}

// ── Token-JSON: Claude-Design-System und W3C-Format ─────────────────────────

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const text = (v: unknown, max = 300): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '')
/** Token-Name wie im Canvas: klein, nur Buchstaben, Ziffern und Bindestriche. */
const tokenName = (s: string): string =>
  s
    .replace(/^--/, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60)
/** Länge: Zahl wird px, Text bleibt, wenn er eine Länge ist. */
const length = (v: unknown, unitless = false): string | null => {
  if (typeof v === 'number' && Number.isFinite(v)) return unitless && v < 10 ? String(v) : v === 0 ? '0' : `${v}px`
  const t = text(v, 40)
  if (/^-?[\d.]+(px|rem|em|%)?$/.test(t)) return /^-?[\d.]+$/.test(t) && !unitless ? `${t}px` : t
  return null
}
const WEIGHTS: Record<string, string> = { thin: '100', hairline: '100', extralight: '200', 'extra-light': '200', ultralight: '200', light: '300', normal: '400', regular: '400', book: '400', medium: '500', semibold: '600', 'semi-bold': '600', demibold: '600', bold: '700', extrabold: '800', 'extra-bold': '800', ultrabold: '800', black: '900', heavy: '900' }
const weight = (v: unknown): string | null => {
  if (typeof v === 'number' && v >= 1 && v <= 1000) return String(v)
  const t = text(v, 20).toLowerCase()
  if (/^\d{1,4}( \d{1,4})?$/.test(t)) return t
  return WEIGHTS[t] ?? null
}
/** Wert sicher für eine CSS-Variable? Keine Blöcke, keine Adressen. */
const safeCss = (v: string): boolean => !!v && v.length <= 400 && !/[;{}<>\\]|url\(|expression\(/i.test(v)

/** Ist das ein Claude-Design-System (tokens.json mit Listen statt verschachtelter Namen)? */
export function isClaudeTokens(j: unknown): boolean {
  if (!isObj(j)) return false
  const listFamily = Object.values(j).some((f) => isObj(f) && Array.isArray(f.tokens))
  return listFamily || (isObj(j.type) && (Array.isArray(j.type.groups) || isObj(j.type.families)))
}

/**
 * Liest die tokens.json eines Claude-Design-Systems. Farben und Schatten mit mehreren Themen: das erste Thema
 * gilt (so macht es auch die Seite des Design-Systems). Verweise wie „{accent}“ bekommen ihren Wert.
 */
export function parseClaudeTokens(j: Obj): { tokens: DesignToken[]; theme?: string; themes: string[] } {
  const color = isObj(j.color) ? j.color : {}
  const themes = (Array.isArray(color.themes) ? color.themes : []).map((t) => (isObj(t) ? text(t.id, 40) : '')).filter(Boolean)
  const first = themes[0]
  const pick = (v: unknown): string => {
    if (typeof v === 'string' || typeof v === 'number') return String(v).trim()
    if (!isObj(v)) return ''
    const own = first ? v[first] : undefined
    if (typeof own === 'string' && own.trim()) return own.trim()
    for (const t of [...themes, ...Object.keys(v)]) if (typeof v[t] === 'string' && (v[t] as string).trim()) return (v[t] as string).trim()
    return ''
  }
  // Rohwerte aller Familien außer type, für Verweise „{name}“.
  const raw = new Map<string, string>()
  for (const [fam, f] of Object.entries(j)) {
    if (fam === 'type' || !isObj(f) || !Array.isArray(f.tokens)) continue
    for (const t of f.tokens) if (isObj(t) && typeof t.name === 'string' && !raw.has(t.name.replace(/^--|^\./, ''))) raw.set(t.name.replace(/^--|^\./, ''), pick(t.value))
  }
  const resolve = (v: string, depth = 0): string | null => {
    const m = /^\{([^{}]+)\}$/.exec(v.trim())
    if (!m) return /\{[^{}]*\}/.test(v) ? null : v
    if (depth > 16) return null
    const next = raw.get(m[1].trim())
    return next === undefined || next === v ? null : resolve(next, depth + 1)
  }
  const out: DesignToken[] = []
  const add = (name: string, type: TokenType, value: string | null, source: string, usage?: unknown): void => {
    const n = tokenName(name)
    if (!n || !value || !safeCss(value)) return
    const u = text(usage, 300)
    out.push({ name: n, type, value, source, ...(u ? { usage: u } : {}) })
  }
  for (const [fam, f] of Object.entries(j)) {
    if (fam === 'type' || !isObj(f) || !Array.isArray(f.tokens)) continue
    for (const t of f.tokens) {
      if (!isObj(t) || typeof t.name !== 'string') continue
      const name = t.name.replace(/^--|^\./, '')
      const v = resolve(pick(t.value))
      const src = `${fam}.${name}`
      if (fam === 'color') add(name, 'farbe', v && parseColor(v) ? v : null, src, t.usage)
      else if (fam === 'spacing') add(name, 'abstand', length(v ?? t.value), src, t.usage)
      else if (fam === 'radius') add(name, 'radius', length(v ?? t.value), src, t.usage)
      else if (fam === 'shadow') add(name, 'schatten', v, src, t.usage)
      else if (v) add(name, cssKind(name, v), v, src, t.usage)
    }
  }
  const type = isObj(j.type) ? j.type : {}
  if (isObj(type.families)) for (const [k, v] of Object.entries(type.families)) add(`font-${k}`, 'schrift', text(v, 200) || null, `type.families.${k}`)
  for (const g of Array.isArray(type.groups) ? type.groups : []) {
    if (!isObj(g)) continue
    for (const st of Array.isArray(g.styles) ? g.styles : []) {
      if (!isObj(st) || typeof st.name !== 'string') continue
      const src = `type.${st.name}`
      add(`${st.name}-font-size`, 'schriftgroesse', length(st.fontSize), src, st.usage)
      add(`${st.name}-font-weight`, 'schriftgewicht', weight(st.fontWeight), src)
      add(`${st.name}-line-height`, 'sonstiges', length(st.lineHeight, true), src)
      if (st.letterSpacing !== undefined) add(`${st.name}-letter-spacing`, 'sonstiges', length(st.letterSpacing), src)
    }
  }
  return { tokens: dedupeNames(out), ...(first ? { theme: first } : {}), themes }
}

/** Schatten im W3C-Format (Objekt oder Liste) als CSS. */
function dtcgShadow(v: unknown, ref: (s: string) => string | null): string | null {
  const one = (s: unknown): string | null => {
    if (!isObj(s)) return null
    const c = typeof s.color === 'string' ? ref(s.color) : dtcgColor(s.color)
    const parts = [s.offsetX, s.offsetY, s.blur, s.spread].map((x) => (typeof x === 'string' ? ref(x) : length(dimension(x))) ?? '0')
    return c ? `${s.inset ? 'inset ' : ''}${parts.join(' ')} ${c}` : null
  }
  const list = Array.isArray(v) ? v.map(one) : [one(v)]
  return list.every(Boolean) && list.length ? list.join(', ') : null
}
/** Länge im W3C-Format: „16px“ oder { value: 16, unit: "px" }. */
const dimension = (v: unknown): unknown => (isObj(v) && typeof v.value === 'number' ? `${v.value}${text(v.unit, 4) || 'px'}` : v)
/** Farbe im W3C-Format: Text oder { colorSpace, components, alpha, hex }. */
function dtcgColor(v: unknown): string | null {
  if (typeof v === 'string') return parseColor(v) ? v.trim() : null
  if (!isObj(v)) return null
  if (typeof v.hex === 'string' && parseColor(v.hex)) {
    const a = typeof v.alpha === 'number' && v.alpha < 1 ? Math.round(v.alpha * 255).toString(16).padStart(2, '0') : ''
    return `${v.hex}${a}`
  }
  const c = Array.isArray(v.components) ? v.components : []
  if (v.colorSpace === 'srgb' && c.length === 3 && c.every((x) => typeof x === 'number')) {
    const a = typeof v.alpha === 'number' ? v.alpha : 1
    return `rgb(${c.map((x) => Math.round((x as number) * 255)).join(' ')}${a < 1 ? ` / ${a}` : ''})`
  }
  return null
}

/**
 * Liest Token-JSON im W3C-Format ($value, $type) oder im älteren Style-Dictionary-Format (value, type).
 * Name = Pfad mit Bindestrichen, Verweise wie „{color.brand}“ bekommen ihren Wert.
 */
export function parseDtcgTokens(j: Obj): DesignToken[] {
  const leaves: { path: string[]; value: unknown; type: string; usage: string }[] = []
  const walk = (node: Obj, path: string[], inherited: string, depth: number): void => {
    if (depth > 12 || leaves.length > 4000) return
    const type = text(node.$type ?? (path.length ? undefined : node.type), 30) || inherited
    for (const [k, v] of Object.entries(node)) {
      if (k.startsWith('$') || !isObj(v)) continue
      if ('$value' in v || ('value' in v && !Object.values(v).some((x) => isObj(x) && ('value' in x || '$value' in x)))) {
        leaves.push({ path: [...path, k], value: '$value' in v ? v.$value : v.value, type: text(v.$type ?? v.type, 30) || type, usage: text(v.$description ?? v.description ?? v.comment, 300) })
      } else walk(v, [...path, k], text(v.$type, 30) || type, depth + 1)
    }
  }
  walk(j, [], '', 0)
  const byPath = new Map(leaves.map((l) => [l.path.join('.'), l]))
  const ref = (s: string, depth = 0): string | null => {
    const m = /^\{([^{}]+)\}$/.exec(s.trim())
    if (!m) return /\{[^{}]*\}/.test(s) ? null : s.trim()
    const l = byPath.get(m[1])
    if (!l || depth > 16) return null
    return typeof l.value === 'string' ? ref(l.value, depth + 1) : typeof l.value === 'number' ? String(l.value) : valueOf(l, depth + 1)
  }
  const valueOf = (l: (typeof leaves)[number], depth = 0): string | null => {
    const v = typeof l.value === 'string' ? ref(l.value, depth) : l.value
    if (v === null || v === undefined) return null
    switch (l.type.toLowerCase()) {
      case 'color':
        return dtcgColor(v)
      case 'dimension':
      case 'spacing':
      case 'sizing':
      case 'borderradius':
      case 'fontsize':
        return length(dimension(v))
      case 'fontweight':
        return weight(v)
      case 'fontfamily':
        return (Array.isArray(v) ? v : [v]).map((x) => text(x, 60)).filter(Boolean).map((x) => (/[\s]/.test(x) && !/^["']/.test(x) ? `"${x}"` : x)).join(', ') || null
      case 'shadow':
      case 'boxshadow':
        return typeof v === 'string' ? v : dtcgShadow(v, (s) => ref(s))
      case 'number':
        return typeof v === 'number' ? String(v) : text(v, 40) || null
      case 'duration':
      case 'cubicbezier':
      case 'typography':
      case 'border':
      case 'transition':
      case 'gradient':
      case 'strokestyle':
        return null
      default:
        return typeof v === 'string' || typeof v === 'number' ? String(v) : null
    }
  }
  const out: DesignToken[] = []
  for (const l of leaves) {
    const v = valueOf(l)
    const name = tokenName(l.path.join('-'))
    if (!v || !name || !safeCss(v)) continue
    const t = l.type.toLowerCase()
    const pathText = l.path.join(' ')
    const type: TokenType =
      t === 'color' ? 'farbe' : t === 'fontfamily' ? 'schrift' : t === 'fontweight' ? 'schriftgewicht' : t === 'shadow' || t === 'boxshadow' ? 'schatten' : t === 'fontsize' ? 'schriftgroesse' : t === 'borderradius' ? 'radius' : t === 'spacing' ? 'abstand' : /^-?[\d.]+(px|rem|em)$/.test(v) ? (numberKind(pathText) ?? cssKind(name, v)) : cssKind(name, v)
    if (type === 'farbe' && !parseColor(v)) continue
    out.push({ name, type, value: v, source: l.path.join('.'), ...(l.usage ? { usage: l.usage } : {}) })
  }
  return dedupeNames(out)
}

function dedupeNames(list: DesignToken[]): DesignToken[] {
  const seen = new Set<string>()
  return list.filter((t) => (seen.has(t.name) ? false : (seen.add(t.name), true)))
}

/** Liest Token-JSON: Claude-Design-System oder W3C/Style Dictionary. null = kein gültiges JSON. */
export function parseJsonTokens(src: string): { kind: 'json' | 'claude'; tokens: DesignToken[]; theme?: string; themes?: string[]; title?: string } | null {
  let j: unknown
  try {
    j = JSON.parse(src.replace(/^﻿/, ''))
  } catch {
    return null
  }
  if (!isObj(j)) return null
  if (isClaudeTokens(j)) {
    const r = parseClaudeTokens(j)
    const title = text(j.name, 60)
    return { kind: 'claude', tokens: r.tokens, ...(r.theme ? { theme: r.theme } : {}), themes: r.themes, ...(title ? { title } : {}) }
  }
  return { kind: 'json', tokens: parseDtcgTokens(j) }
}

/** Liest eine Token-Datei nach ihrer Endung. */
export function parseTokenFile(file: string, src: string): { kind: TokenFileKind; tokens: DesignToken[]; theme?: string; themes?: string[]; title?: string } | null {
  if (/\.dart$/i.test(file)) return { kind: 'dart', tokens: parseDartTokens(src) }
  if (/\.(css|scss)$/i.test(file)) return { kind: 'css', tokens: parseCssTokens(src) }
  if (/\.json$/i.test(file)) return parseJsonTokens(src)
  return null
}
