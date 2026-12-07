import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { basename, dirname, join, relative } from 'node:path'
import { isObject, readJson, writeJson } from './store'
import { TOKEN_LABEL, type CanvasElement, type DesignSystem, type DesignSystemView, type DesignToken, type TokenFileKind, type TokenType } from '../shared/canvasTypes'
import { parseTokenFile } from './designTokens'
import { ImportError, zipFiles } from './skillImport'

/*
 * Design-Systeme: Name, Tokens, Regeln, Komponenten (freigegebene Canvas-Elemente mit Markierung).
 * Je System eine Datei unter canvas/systems/<id>.json. Aus einem Projekt übernommene Tokens merken sich
 * Pfad und Prüfsumme der Quelle; ändert sich die Datei, zeigt BaxOS das an. BaxOS schreibt die Quelle nie.
 */

const TOKEN_TYPES = Object.keys(TOKEN_LABEL) as TokenType[]
const SYSTEM_ID = /^ds-[a-z0-9]{4,24}$/
export const sha = (s: string | Buffer): string => createHash('sha256').update(s).digest('hex').slice(0, 16)

/** Dateinamen, die als Token-Datei gelten, in dieser Reihenfolge. */
export const TOKEN_FILES = [
  /^design_?tokens\.dart$/i,
  /^tokens\.dart$/i,
  /^app_?colou?rs\.dart$/i,
  /^(app_?)?theme\.dart$/i,
  /^colou?rs\.dart$/i,
  /^tokens\.css$/i,
  /^design-?tokens\.css$/i,
  /^(design[-_]?)?tokens\.json$/i,
  /tokens\.json$/i,
  /^_?variables\.(s?css)$/i
]
const SKIP = new Set(['node_modules', '.git', 'build', '.dart_tool', 'dist', 'out', '.idea', '.vscode', 'ios', 'android', 'macos', 'windows', 'linux', 'web', 'Pods'])

/** Sucht begrenzt nach Token-Dateien im Projekt, sortiert nach der Reihenfolge in TOKEN_FILES. */
export function findTokenFiles(dir: string, limit = 6000): string[] {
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
  hits.sort((a, b) => a.rank - b.rank || a.file.length - b.file.length || a.file.localeCompare(b.file))
  return hits.slice(0, 20).map((h) => h.file)
}

/** Die beste Token-Datei im Projekt oder null. */
export function findTokenFile(dir: string, limit = 6000): string | null {
  return findTokenFiles(dir, limit)[0] ?? null
}

/** Größe, ab der eine Datei keine Token-Datei mehr ist. */
const MAX_TOKEN_BYTES = 2 * 1024 * 1024
const MAX_BUNDLE_BYTES = 60 * 1024 * 1024

/** Ein Claude-Design-System als Dateien: tokens.json, README.md, Titel aus design-system.json. */
interface Bundle {
  tokens: string
  readme?: string
  title?: string
  /** Datei, deren Prüfsumme die Übernahme merkt. */
  path: string
  hash: string
}

/** Aus einer Dateiliste (Ordner oder ZIP) das Design-System lesen: tokens.json mit kürzestem Pfad, README daneben. */
export function bundleFrom(files: { path: string; size: number; read(): Buffer }[]): Omit<Bundle, 'path' | 'hash'> & { tokensPath: string } | string {
  const tok = files.filter((f) => /(^|\/)tokens\.json$/i.test(f.path) && !/(^|\/)(archived|node_modules)\//i.test(f.path)).sort((a, b) => a.path.split('/').length - b.path.split('/').length)[0]
  if (!tok) return 'Darin liegt keine tokens.json. Ein Claude-Design-System hat sie unter project/tokens.json.'
  if (tok.size > MAX_TOKEN_BYTES) return 'Die tokens.json ist zu groß.'
  const base = tok.path.includes('/') ? tok.path.slice(0, tok.path.lastIndexOf('/') + 1) : ''
  const near = (name: string): { size: number; read(): Buffer } | undefined => files.find((f) => f.path.toLowerCase() === `${base}${name}`.toLowerCase())
  const readme = near('README.md')
  const index = near('design-system.json')
  let title: string | undefined
  if (index && index.size < MAX_TOKEN_BYTES) {
    try {
      const j = JSON.parse(index.read().toString('utf8')) as { title?: unknown }
      if (typeof j.title === 'string' && j.title.trim()) title = j.title.trim().slice(0, 60)
    } catch {
      /* kein gültiger Index: Titel aus tokens.json */
    }
  }
  return {
    tokens: tok.read().toString('utf8'),
    tokensPath: tok.path,
    ...(readme && readme.size < MAX_TOKEN_BYTES ? { readme: readme.read().toString('utf8') } : {}),
    ...(title ? { title } : {})
  }
}

/** Dateien eines Ordners, begrenzt (Tiefe 4, 400 Dateien), ohne versteckte Ordner. */
function folderFiles(dir: string): { path: string; size: number; read(): Buffer }[] {
  const out: { path: string; size: number; read(): Buffer }[] = []
  const walk = (d: string, rel: string, depth: number): void => {
    if (depth > 4 || out.length > 400) return
    let entries: import('node:fs').Dirent[]
    try {
      entries = readdirSync(d, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      if (e.name.startsWith('.') || SKIP.has(e.name)) continue
      const full = join(d, e.name)
      const r = rel ? `${rel}/${e.name}` : e.name
      if (e.isDirectory()) walk(full, r, depth + 1)
      else if (e.isFile()) out.push({ path: r, size: statSync(full).size, read: () => readFileSync(full) })
    }
  }
  walk(dir, '', 0)
  return out
}

/** Ist das der Index eines Claude-Design-Systems (design-system.json)? Dann gilt sein Ordner. */
function isSystemIndex(file: string, src: string): boolean {
  if (!/design-system\.json$/i.test(file)) return false
  try {
    const j = JSON.parse(src) as Record<string, unknown>
    return 'createdOnFiles' in j || 'convertedFrom' in j || j.layout === 'files' || 'assetGroups' in j
  } catch {
    return false
  }
}

/** README eines Design-Systems als Regeln: höchstens etwa 5.500 Zeichen, an einer Zeile getrennt. */
export function readmeRules(readme: string, kind: TokenFileKind, file: string): string {
  const head = defaultRules(kind, file)
  const room = 6000 - head.length - 120
  let body = readme.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').trim()
  if (!body) return head
  if (body.length > room) body = `${body.slice(0, body.lastIndexOf('\n', room) > room / 2 ? body.lastIndexOf('\n', room) : room).trimEnd()}\n\n(gekürzt, der Rest steht in der README des Design-Systems)`
  return `${head}\n\nAus der README des Design-Systems:\n\n${body}`
}

const cleanToken = (t: unknown): DesignToken | null => {
  if (!isObject(t)) return null
  const name = typeof t.name === 'string' ? t.name.trim().replace(/^--/, '').toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 60) : ''
  const value = typeof t.value === 'string' ? t.value.trim().slice(0, 200) : ''
  if (!name || !value || /[;{}<>]/.test(value)) return null
  const type = TOKEN_TYPES.includes(t.type as TokenType) ? (t.type as TokenType) : 'sonstiges'
  const usage = typeof t.usage === 'string' ? t.usage.replace(/\s+/g, ' ').trim().slice(0, 300) : ''
  return { name, type, value, ...(typeof t.source === 'string' ? { source: t.source.slice(0, 120) } : {}), ...(usage ? { usage } : {}) }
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
   * Übernimmt Tokens aus einer Datei: DesignTokens.dart, tokens.css, tokens.json (W3C oder Claude-Design-System),
   * ein Claude-Design-System als Ordner oder ZIP oder dessen design-system.json. Mit systemId werden die Tokens
   * dieses Systems ersetzt, sonst entsteht ein neues. Regeln und Komponenten bleiben.
   */
  importFile(file: string, opts: { systemId?: string; name?: string; projectId?: string; base?: string } = {}): DesignSystem | string {
    let st: import('node:fs').Stats
    try {
      st = statSync(file)
    } catch {
      return 'Die Datei ließ sich nicht lesen.'
    }
    let bundle: (Omit<Bundle, 'tokens'> & { tokens: string; tokensFile: string }) | null = null
    try {
      if (st.isDirectory()) {
        const b = bundleFrom(folderFiles(file))
        if (typeof b === 'string') return `Im Ordner: ${b}`
        const tokensFile = join(file, ...b.tokensPath.split('/'))
        bundle = { ...b, tokensFile, path: tokensFile, hash: sha(b.tokens) }
      } else if (/\.zip$/i.test(file)) {
        if (st.size > MAX_BUNDLE_BYTES) return 'Das ZIP-Archiv ist zu groß (über 60 MB). Lade nur die tokens.json herunter.'
        const buf = readFileSync(file)
        const b = bundleFrom(zipFiles(buf).files)
        if (typeof b === 'string') return `Im ZIP-Archiv: ${b}`
        bundle = { ...b, tokensFile: `${basename(file)}/${b.tokensPath}`, path: file, hash: sha(buf) }
      }
    } catch (e) {
      return e instanceof ImportError ? e.message : 'Die Datei ließ sich nicht lesen.'
    }
    let src: string
    let parseName = file
    if (bundle) {
      src = bundle.tokens
      parseName = 'tokens.json'
    } else {
      try {
        if (st.size > MAX_TOKEN_BYTES) return 'Die Datei ist zu groß für eine Token-Datei.'
        src = readFileSync(file, 'utf8')
      } catch {
        return 'Die Datei ließ sich nicht lesen.'
      }
      if (isSystemIndex(file, src)) return this.importFile(dirname(file), opts)
      if (/readme\.md$/i.test(file) && existsSync(join(dirname(file), 'tokens.json'))) return this.importFile(dirname(file), opts)
    }
    const parsed = parseTokenFile(parseName, src)
    if (!parsed) return /\.json$/i.test(parseName) ? 'Die JSON-Datei ist kein gültiges JSON.' : 'Unbekannte Dateiart. Möglich sind .dart, .css, .json, ein ZIP oder der Ordner eines Claude-Design-Systems.'
    if (!parsed.tokens.length) return 'In der Datei stehen keine Tokens, die BaxOS lesen kann.'
    const kind: TokenFileKind = bundle ? 'claude' : parsed.kind
    const path = bundle?.path ?? file
    const shown = bundle ? bundle.tokensFile : opts.base ? relative(opts.base, file) : file
    const source = { kind, path, hash: bundle?.hash ?? sha(src), at: this.now(), ...(opts.projectId ? { projectId: opts.projectId } : {}) }
    const existing = this.get(opts.systemId)
    const fallbackName = parsed.kind === 'dart' ? 'ImmoMVP' : parsed.kind === 'css' ? 'BaxOS' : 'Design-System'
    const rules = bundle?.readme ? readmeRules(bundle.readme, kind, shown) : defaultRules(kind, shown)
    return this.save({
      ...(existing ? { id: existing.id } : {}),
      name: opts.name || existing?.name || bundle?.title || parsed.title || this.freeName(fallbackName),
      tokens: parsed.tokens,
      source,
      ...(opts.projectId ? { projectId: opts.projectId } : {}),
      ...(!existing ? { standard: !!opts.projectId && !this.all().some((s) => s.projectId === opts.projectId && s.standard), rules } : {})
    })
  }

  /** Name, den noch kein System trägt: „Design-System“, sonst „Design-System 2“ … */
  private freeName(base: string): string {
    const taken = new Set(this.all().map((s) => s.name.toLowerCase()))
    if (!taken.has(base.toLowerCase())) return base
    for (let i = 2; i < 100; i++) if (!taken.has(`${base} ${i}`.toLowerCase())) return `${base} ${i}`
    return `${base} ${Date.now().toString(36)}`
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

export function defaultRules(kind: TokenFileKind, file: string): string {
  if (kind === 'dart') return `- Farben im Code kommen ausschließlich aus \`${file.split(/[\\/]/).pop()}\`.\n- Abstände und Rundungen nur aus den Tokens.\n- Nie neue Farbwerte im Code.`
  if (kind === 'claude') return '- Farben, Abstände, Radien und Schriften nur über die Tokens dieses Design-Systems (Quelle: Claude-Design-System).\n- Nie feste Farbwerte im Code.\n- Jeder Token hat einen Zweck (Hinweis bei design_get): nur dafür benutzen.'
  return '- Farben, Abstände und Radien nur über die CSS-Variablen.\n- Nie feste Farbwerte im Code.'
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
    return list.length ? `${TOKEN_LABEL[t]}:\n${list.map((x) => `- --${x.name}: ${x.value}${x.source ? ` (${x.source})` : ''}${x.usage ? ` – ${x.usage.slice(0, 200)}` : ''}`).join('\n')}` : ''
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
