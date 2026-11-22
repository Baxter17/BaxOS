import { join } from 'node:path'
import { readJson, writeJson } from './store'

/** Läuft im Rahmen des Artifacts auf claude.ai und liefert eine ruhende Momentaufnahme der fertig gezeichneten Seite. */
export const SNAPSHOT_JS = `(() => {
  const css = []
  for (const s of Array.from(document.styleSheets)) { try { for (const r of Array.from(s.cssRules)) css.push(r.cssText) } catch (e) {} }
  const clone = document.body ? document.body.cloneNode(true) : null
  if (!clone) return JSON.stringify({ title: document.title || '', html: '', css: '', w: 0, h: 0 })
  clone.querySelectorAll('script,iframe,object,embed,link,meta,noscript').forEach((n) => n.remove())
  const root = document.documentElement
  return JSON.stringify({ title: document.title || '', html: clone.innerHTML.slice(0, 190000), css: css.join('\\n').slice(0, 55000), w: Math.ceil(root.scrollWidth), h: Math.ceil(root.scrollHeight) })
})()`

/** Rahmen von Artifacts: eigene Adresse unter claudeusercontent.com. */
export const isArtifactFrameUrl = (url: string): boolean => {
  try {
    const h = new URL(url).hostname.toLowerCase()
    return h === 'claudeusercontent.com' || h.endsWith('.claudeusercontent.com')
  } catch {
    return false
  }
}

export interface Snapshot {
  title: string
  html: string
  css: string
  w: number
  h: number
}

/** Prüft die Antwort aus dem Rahmen. Alles Fremde bleibt draußen: nur Text und Zahlen in festen Grenzen. */
export function parseSnapshot(raw: unknown): Snapshot | null {
  if (typeof raw !== 'string' || raw.length > 400000) return null
  try {
    const v = JSON.parse(raw) as Record<string, unknown>
    const num = (x: unknown, max: number): number => (typeof x === 'number' && Number.isFinite(x) ? Math.min(max, Math.max(0, Math.round(x))) : 0)
    const html = typeof v.html === 'string' ? v.html : ''
    if (!html.trim()) return null
    return { title: (typeof v.title === 'string' ? v.title : '').trim().slice(0, 80), html, css: typeof v.css === 'string' ? v.css : '', w: num(v.w, 4000), h: num(v.h, 6000) }
  } catch {
    return null
  }
}

/** Schlüssel eines Artifacts: der Chat und sein Titel. Gleicher Schlüssel heißt: neue Fassung statt neuer Karte. */
export const artifactKey = (chatId: string, title: string): string => `${chatId}:${title.trim().toLowerCase().slice(0, 80) || 'artifact'}`

/**
 * Bereich, zu dem Artifacts gehören: der Chat, sonst jede andere Seite von claude.ai (zum Beispiel ein Design) über ihren Pfad.
 * Die Startseite und die Anmeldung gehören zu keinem Bereich.
 */
export function scopeOf(url: string, chatId: string | null): string | null {
  if (chatId) return chatId
  try {
    const u = new URL(url)
    if (u.hostname !== 'claude.ai') return null
    const path = u.pathname.replace(/\/+$/, '')
    if (!path || /^\/(login|logout|magic-link|onboarding)/.test(path)) return null
    return `seite${path.replace(/[^A-Za-z0-9]+/g, '-').slice(0, 80)}`
  } catch {
    return null
  }
}

/** Schlüssel je Rahmen: gleiche Titel auf einer Seite (viele Bildschirme eines Designs) bekommen eine Nummer. */
export function frameKeys(scope: string, titles: string[]): string[] {
  const seen = new Map<string, number>()
  return titles.map((t) => {
    const base = artifactKey(scope, t)
    const n = seen.get(base) ?? 0
    seen.set(base, n + 1)
    return n ? `${base}#${n}` : base
  })
}

/** Eigenständige Seite für das Board, damit das Artifact dort allein lesbar ist. */
export const standalonePage = (s: Snapshot): string =>
  `<!doctype html>\n<html><head><meta charset="utf-8"><title>${s.title.replace(/[<>&]/g, '')}</title><style>${s.css.replace(/<\/style/gi, '')}</style></head><body>${s.html}</body></html>`

export interface Link {
  artifactId: string
  elementId?: string
  elementIds?: string[]
  /** Artboard-Identität (Text) → Canvas-Element, damit „Neu laden“ nichts doppelt anlegt. */
  boardKeys?: Record<string, string>
  chatUrl: string
  at: string
}

/** Merkt, welches Claude-Artifact zu welcher Board-Karte und welchem Canvas-Element gehört. */
export class ArtifactLinks {
  private map: Record<string, Link>
  private readonly file: string
  constructor(root: string) {
    this.file = join(root, 'claude-artifacts.json')
    this.map = readJson<Record<string, Link>>(this.file, {}, { valid: (v): v is Record<string, Link> => !!v && typeof v === 'object' && !Array.isArray(v) })
  }
  get(key: string): Link | undefined {
    return this.map[key]
  }
  set(key: string, link: Link): void {
    this.map[key] = link
    writeJson(this.file, this.map)
  }
}
