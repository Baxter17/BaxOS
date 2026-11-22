/*
 * Leser für Tokens aus Projektdateien. Reine Funktionen: Text rein, Tokens raus.
 * - Flutter: DesignTokens.dart mit Farbkonstanten (Color(0xAARRGGBB), Color.fromARGB, Color.fromRGBO)
 *   und Zahlenkonstanten für Abstände, Rundungen, Schriftgrößen und -gewichte.
 * - CSS: Variablen wie in tokens.css von BaxOS.
 * Der Code bleibt die Quelle der Wahrheit. BaxOS liest die Datei nur.
 */
import type { DesignToken, TokenType } from '../shared/canvasTypes'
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

/** Liest CSS-Variablen (erste Definition gilt), z. B. aus tokens.css. */
export function parseCssTokens(src: string): DesignToken[] {
  const text = src.replace(/\/\*[\s\S]*?\*\//g, '')
  const out: DesignToken[] = []
  const seen = new Set<string>()
  for (const m of text.matchAll(/--([\w-]+)\s*:\s*([^;}]+)[;}]/g)) {
    const name = m[1]
    const value = m[2].trim()
    if (seen.has(name) || !value || /var\(/.test(value)) continue
    seen.add(name)
    out.push({ name, type: cssKind(name, value), value, source: `--${name}` })
  }
  return out
}

/** Liest eine Token-Datei nach ihrer Endung. */
export function parseTokenFile(file: string, src: string): { kind: 'dart' | 'css'; tokens: DesignToken[] } | null {
  if (/\.dart$/i.test(file)) return { kind: 'dart', tokens: parseDartTokens(src) }
  if (/\.(css|scss)$/i.test(file)) return { kind: 'css', tokens: parseCssTokens(src) }
  return null
}
