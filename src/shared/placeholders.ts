/**
 * Platzhalter in Workflows: {{eingabe}} und wenige benannte weitere, z. B. {{zielgruppe}}.
 * Rein und ohne Abhängigkeiten, damit Main-Prozess und Oberfläche dieselben Regeln nutzen.
 */

const PLACEHOLDER = /\{\{\s*([a-zäöüß][a-z0-9äöüß_-]{0,29})\s*\}\}/gi
/** Höchstens so viele verschiedene Platzhalter je Workflow. */
export const MAX_PLACEHOLDERS = 4
export const MAIN_PLACEHOLDER = 'eingabe'

interface Template {
  auftrag: string
  kriterien: string[]
}

const names = (text: string): string[] => [...text.matchAll(PLACEHOLDER)].map((m) => m[1].toLowerCase())

/** Alle Platzhalter eines Workflows, ohne Doppelte, {{eingabe}} zuerst, sonst in der Reihenfolge des Auftretens. */
export function placeholdersOf(w: Template): string[] {
  const all = [...new Set([...names(w.auftrag), ...w.kriterien.flatMap(names)])]
  return all.includes(MAIN_PLACEHOLDER) ? [MAIN_PLACEHOLDER, ...all.filter((n) => n !== MAIN_PLACEHOLDER)] : all
}

/** Beschriftung für die Eingabemaske: {{eingabe}} heißt „Eingabe“, {{ziel_gruppe}} heißt „Ziel gruppe“. */
export function placeholderLabel(name: string): string {
  const t = name.replace(/[_-]+/g, ' ').trim()
  return t.charAt(0).toUpperCase() + t.slice(1)
}

export interface Filled extends Template {
  /** Platzhalter ohne Wert. Sie werden durch einen Hinweis ersetzt, damit der Lauf trotzdem gelingt. */
  missing: string[]
  /** Werte, zu denen es keinen Platzhalter gibt (z. B. bei älteren Workflows). Sie werden an den Auftrag angehängt. */
  unused: string[]
}

/**
 * Setzt Werte ein. Einmal und nicht rekursiv: steht in einem Wert selbst {{…}}, bleibt das Text.
 * Fehlt ein Wert, steht an der Stelle ein Hinweis für das Team.
 */
export function fillPlaceholders(w: Template, values: Record<string, string>): Filled {
  const v = Object.fromEntries(Object.entries(values).map(([k, x]) => [k.toLowerCase(), typeof x === 'string' ? x.trim() : '']))
  const used = new Set<string>()
  const missing = new Set<string>()
  const fill = (text: string): string =>
    text.replace(PLACEHOLDER, (_m, raw: string) => {
      const n = raw.toLowerCase()
      used.add(n)
      if (v[n]) return v[n]
      missing.add(n)
      return `(${placeholderLabel(n)}: nicht angegeben, wähle selbst sinnvoll)`
    })
  const auftrag = fill(w.auftrag)
  const kriterien = w.kriterien.map(fill)
  const unused = Object.entries(v)
    .filter(([k, x]) => x && !used.has(k))
    .map(([k, x]) => (k === MAIN_PLACEHOLDER ? x : `${placeholderLabel(k)}: ${x}`))
  return { auftrag, kriterien, missing: [...missing], unused }
}

export type Generalized = Template

/**
 * Prüft die verallgemeinerte Fassung des Modells. null heißt: unbrauchbar, der Auftrag bleibt unverändert.
 * Verlangt mindestens {{eingabe}}, höchstens MAX_PLACEHOLDERS Platzhalter, gleich viele Kriterien und keine maßlose Länge.
 */
export function parseGeneralized(text: string, original: Template): Generalized | null {
  const a = text.indexOf('{')
  const b = text.lastIndexOf('}')
  if (a < 0 || b <= a) return null
  let j: unknown
  try {
    j = JSON.parse(text.slice(a, b + 1))
  } catch {
    return null
  }
  if (!j || typeof j !== 'object') return null
  const o = j as Record<string, unknown>
  const auftrag = typeof o.auftrag === 'string' ? o.auftrag.trim() : ''
  if (!auftrag || auftrag.length > Math.max(original.auftrag.length * 2, original.auftrag.length + 600)) return null
  const kriterien = Array.isArray(o.kriterien) && o.kriterien.length === original.kriterien.length && o.kriterien.every((k) => typeof k === 'string' && k.trim()) ? (o.kriterien as string[]).map((k) => k.trim()) : original.kriterien
  const g = { auftrag, kriterien }
  const ph = placeholdersOf(g)
  if (!ph.includes(MAIN_PLACEHOLDER) || ph.length > MAX_PLACEHOLDERS) return null
  return g
}
