import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { isObject, readJson, writeJson } from './store'
import { TOKEN_LABEL, type CanvasElement, type DesignSystem, type DesignSystemView, type DesignToken, type TokenType } from '../shared/canvasTypes'
import { parseTokenFile } from './designTokens'

/*
 * Design-Systeme: Name, Tokens, Regeln, Komponenten (freigegebene Canvas-Elemente mit Markierung).
 * Je System eine Datei unter canvas/systems/<id>.json. Aus einem Projekt übernommene Tokens merken sich
 * Pfad und Prüfsumme der Quelle; ändert sich die Datei, zeigt BaxOS das an. BaxOS schreibt die Quelle nie.
 */

const TOKEN_TYPES = Object.keys(TOKEN_LABEL) as TokenType[]
const SYSTEM_ID = /^ds-[a-z0-9]{4,24}$/
export const sha = (s: string | Buffer): string => createHash('sha256').update(s).digest('hex').slice(0, 16)

/** Dateinamen, die als Token-Datei gelten, in dieser Reihenfolge. */
export const TOKEN_FILES = [/^design_?tokens\.dart$/i, /^tokens\.dart$/i, /^app_?colors\.dart$/i, /^tokens\.css$/i, /^design-?tokens\.css$/i]
const SKIP = new Set(['node_modules', '.git', 'build', '.dart_tool', 'dist', 'out', '.idea', '.vscode', 'ios', 'android', 'macos', 'windows', 'linux', 'web', 'Pods'])

/** Sucht begrenzt nach einer Token-Datei im Projekt. Bevorzugt nach der Reihenfolge in TOKEN_FILES. */
export function findTokenFile(dir: string, limit = 6000): string | null {
  const hits: { file: string; rank: number }[] = []
  const stack = [dir]
  let seen = 0
  while (stack.length && seen < limit) {
    const d = stack.pop()!
    let entries: import('node:fs').Dirent[]
    try {
      entries = readdirSync(d, { withFileTypes: true })
    } catch {
      continue
    }
    for (const e of entries) {
      if (++seen > limit) break
      if (e.isDirectory()) {
        if (!SKIP.has(e.name) && !e.name.startsWith('.')) stack.push(join(d, e.name))
        continue
      }
      const rank = TOKEN_FILES.findIndex((re) => re.test(e.name))
      if (rank >= 0) hits.push({ file: join(d, e.name), rank })
    }
  }
  hits.sort((a, b) => a.rank - b.rank || a.file.length - b.file.length)
  return hits[0]?.file ?? null
}

const cleanToken = (t: unknown): DesignToken | null => {
  if (!isObject(t)) return null
  const name = typeof t.name === 'string' ? t.name.trim().replace(/^--/, '').toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 60) : ''
  const value = typeof t.value === 'string' ? t.value.trim().slice(0, 200) : ''
  if (!name || !value || /[;{}<>]/.test(value)) return null
  const type = TOKEN_TYPES.includes(t.type as TokenType) ? (t.type as TokenType) : 'sonstiges'
  return { name, type, value, ...(typeof t.source === 'string' ? { source: t.source.slice(0, 120) } : {}) }
}

export class DesignSystems {
  private readonly dir: string
  private items = new Map<string, DesignSystem>()

  constructor(
    root: string,
    private readonly now: () => string = () => new Date().toISOString()
  ) {
    this.dir = join(root, 'canvas', 'systems')
    mkdirSync(this.dir, { recursive: true })
    for (const f of readdirSync(this.dir)) {
      if (!/^ds-[a-z0-9]+\.json$/.test(f)) continue
      const s = readJson<DesignSystem | null>(join(this.dir, f), null, { valid: (v): v is DesignSystem => isObject(v) && typeof v.id === 'string' && Array.isArray(v.tokens) })
      if (s) this.items.set(s.id, s)
    }
  }

  private persist(s: DesignSystem): void {
    writeJson(join(this.dir, `${s.id}.json`), s)
  }

  all(): DesignSystem[] {
    return [...this.items.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  }

  get(id: string | undefined): DesignSystem | null {
    return (id && this.items.get(id)) || null
  }

  /** Per Name oder ID, ohne Groß- und Kleinschreibung. */
  find(key: string): DesignSystem | null {
    const k = key.trim().toLowerCase()
    return this.get(key.trim()) ?? this.all().find((s) => s.name.toLowerCase() === k) ?? null
  }

  /** Standard eines Projekts, sonst das einzige System. */
  forProject(projectId?: string): DesignSystem | null {
    const list = this.all()
    return (projectId && list.find((s) => s.projectId === projectId && s.standard)) || (projectId && list.find((s) => s.projectId === projectId)) || (list.length === 1 ? list[0] : null)
  }

  /** Legt an (ohne id) oder ändert. Ein Standard je Projekt: die anderen verlieren ihn. */
  save(input: Partial<DesignSystem> & { name?: string }): DesignSystem | string {
    const existing = typeof input.id === 'string' ? this.items.get(input.id) : undefined
    if (typeof input.id === 'string' && !existing) return 'Design-System nicht gefunden.'
    const name = (typeof input.name === 'string' ? input.name.replace(/\s+/g, ' ').trim().slice(0, 60) : '') || existing?.name || ''
    if (!name) return 'Das Design-System braucht einen Namen.'
    if (this.all().some((s) => s.id !== existing?.id && s.name.toLowerCase() === name.toLowerCase())) return `Es gibt schon ein Design-System „${name}“.`
    const at = this.now()
    const tokens = Array.isArray(input.tokens) ? dedupe(input.tokens.map(cleanToken).filter((t): t is DesignToken => !!t)) : (existing?.tokens ?? [])
    const s: DesignSystem = {
      id: existing?.id ?? `ds-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
      name,
      tokens,
      rules: typeof input.rules === 'string' ? input.rules.slice(0, 6000) : (existing?.rules ?? ''),
      ...((input.source ?? existing?.source) ? { source: input.source ?? existing?.source } : {}),
      ...((input.projectId !== undefined ? input.projectId : existing?.projectId) ? { projectId: (input.projectId !== undefined ? input.projectId : existing?.projectId) as string } : {}),
      ...((typeof input.standard === 'boolean' ? input.standard : existing?.standard) ? { standard: true } : {}),
      createdAt: existing?.createdAt ?? at,
      updatedAt: at
    }
    if (!SYSTEM_ID.test(s.id)) return 'Ungültige Kennung.'
    if (s.standard && s.projectId) {
      for (const o of this.all()) {
        if (o.id !== s.id && o.projectId === s.projectId && o.standard) {
          delete o.standard
          this.persist(o)
        }
      }
    }
    this.items.set(s.id, s)
    this.persist(s)
    return s
  }

  remove(id: string): void {
    if (!this.items.delete(id)) return
    rmSync(join(this.dir, `${id}.json`), { force: true })
  }

  /**
   * Übernimmt Tokens aus einer Datei (DesignTokens.dart oder tokens.css). Mit systemId werden die Tokens
   * dieses Systems ersetzt, sonst entsteht ein neues. Regeln und Komponenten bleiben.
   */
  importFile(file: string, opts: { systemId?: string; name?: string; projectId?: string; base?: string } = {}): DesignSystem | string {
    let src: string
    try {
      if (statSync(file).size > 2 * 1024 * 1024) return 'Die Datei ist zu groß für eine Token-Datei.'
      src = readFileSync(file, 'utf8')
    } catch {
      return 'Die Datei ließ sich nicht lesen.'
    }
    const parsed = parseTokenFile(file, src)
    if (!parsed) return 'Unbekannte Dateiart. Möglich sind .dart und .css.'
    if (!parsed.tokens.length) return 'In der Datei stehen keine Tokens, die BaxOS lesen kann.'
    const shown = opts.base ? relative(opts.base, file) : file
    const source = { kind: parsed.kind, path: file, hash: sha(src), at: this.now(), ...(opts.projectId ? { projectId: opts.projectId } : {}) }
    const existing = this.get(opts.systemId)
    return this.save({
      ...(existing ? { id: existing.id } : {}),
      name: opts.name || existing?.name || (parsed.kind === 'dart' ? 'ImmoMVP' : 'BaxOS'),
      tokens: parsed.tokens,
      source,
      ...(opts.projectId ? { projectId: opts.projectId } : {}),
      ...(!existing ? { standard: !!opts.projectId, rules: defaultRules(parsed.kind, shown) } : {})
    })
  }

  /** Hat sich die Quelle seit der Übernahme geändert? */
  staleness(s: DesignSystem): DesignSystemView['stale'] {
    if (!s.source) return undefined
    if (!existsSync(s.source.path)) return 'fehlt'
    try {
      return sha(readFileSync(s.source.path)) === s.source.hash ? undefined : 'geaendert'
    } catch {
      return 'fehlt'
    }
  }

  view(s: DesignSystem, elements: CanvasElement[]): DesignSystemView {
    const stale = this.staleness(s)
    return { ...s, ...(stale ? { stale } : {}), components: components(s, elements).map((e) => ({ id: e.id, name: e.name, pageId: e.pageId })) }
  }

  views(elements: CanvasElement[]): DesignSystemView[] {
    return this.all().map((s) => this.view(s, elements))
  }
}

function dedupe(tokens: DesignToken[]): DesignToken[] {
  const seen = new Set<string>()
  return tokens.filter((t) => (seen.has(t.name) ? false : (seen.add(t.name), true)))
}

/** Komponenten eines Systems: als Teil markiert, freigegeben oder umgesetzt. */
export function components(s: DesignSystem, elements: CanvasElement[]): CanvasElement[] {
  return elements.filter((e) => e.systemId === s.id && e.component && e.state !== 'entwurf')
}

export function defaultRules(kind: 'dart' | 'css', file: string): string {
  return kind === 'dart'
    ? `- Farben im Code kommen ausschließlich aus \`${file.split(/[\\/]/).pop()}\`.\n- Abstände und Rundungen nur aus den Tokens.\n- Nie neue Farbwerte im Code.`
    : '- Farben, Abstände und Radien nur über die CSS-Variablen.\n- Nie feste Farbwerte im Code.'
}

/** Kurze Zusammenfassung für Oberflächen-Aufgaben: Name, Regeln, Zahl der Tokens und Komponenten. */
export function systemBrief(s: DesignSystem, elements: CanvasElement[], flutter = false): string {
  const count = (t: TokenType): number => s.tokens.filter((x) => x.type === t).length
  const kinds = TOKEN_TYPES.filter((t) => count(t)).map((t) => `${count(t)} ${TOKEN_LABEL[t]}`)
  const comps = components(s, elements)
  const rules = s.rules.trim().split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 8)
  return [
    `Design-System „${s.name}“ (${s.id}) ist verbindlich: ${kinds.join(', ') || 'keine Tokens'}; ${comps.length} Komponente(n). Einzelheiten mit design_get.`,
    rules.length ? `Regeln:\n${rules.join('\n')}` : '',
    flutter || s.source?.kind === 'dart' ? 'Farben im Code kommen ausschließlich aus DesignTokens.dart.' : ''
  ]
    .filter(Boolean)
    .join('\n')
}

/** Antwort für design_get: Tokens je Art mit Wert, Regeln und Komponenten. */
export function systemDetail(s: DesignSystem, elements: CanvasElement[], stale?: DesignSystemView['stale']): string {
  const groups = TOKEN_TYPES.map((t) => {
    const list = s.tokens.filter((x) => x.type === t)
    return list.length ? `${TOKEN_LABEL[t]}:\n${list.map((x) => `- --${x.name}: ${x.value}${x.source ? ` (${x.source})` : ''}`).join('\n')}` : ''
  }).filter(Boolean)
  const comps = components(s, elements)
  return [
    `Design-System „${s.name}“ (${s.id})${s.source ? `, übernommen aus ${s.source.path}` : ''}${stale === 'geaendert' ? '. Die Quelldatei hat sich seit der Übernahme geändert: im Zweifel gilt die Datei.' : ''}`,
    'Im Canvas stehen alle Tokens als CSS-Variablen bereit, z. B. var(--name).',
    s.rules.trim() ? `Regeln:\n${s.rules.trim()}` : '',
    ...groups,
    comps.length ? `Komponenten (mit canvas_get lesen):\n${comps.map((e) => `- ${e.id} | ${e.name}`).join('\n')}` : 'Komponenten: noch keine'
  ]
    .filter(Boolean)
    .join('\n\n')
}
