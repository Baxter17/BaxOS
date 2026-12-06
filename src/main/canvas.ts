import { existsSync, mkdirSync, readdirSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { isObject, readJson, writeJson } from './store'
import { TEAMS, type TeamId } from '../shared/types'
import { ELEMENT_STATES, STATE_LABEL, type PlayRef, type AssetSource, type Author, type CanvasElement, type CanvasPage, type CanvasPin, type CanvasState, type CanvasVersion, type ElementOrigin, type ElementPatch, type ElementState, type ElementSummary } from '../shared/canvasTypes'
import { assetRefs, sanitizeCss, sanitizeHtml, splitStyles } from '../shared/sanitize'
import { readableDiff } from '../shared/canvasDiff'

/*
 * Canvas im Referenz-Board: Seiten und Elemente (echtes HTML und CSS). Je Element eine Datei unter
 * canvas/elements/<id>.json, damit große Flächen schnell bleiben; Seiten in canvas/pages.json.
 * Jede inhaltliche Änderung ist eine neue Fassung mit Urheber („du“ oder ein Team). Ein Team kann eine
 * Handänderung von Thomas nie still überschreiben: hat er seit dem letzten Lesen des Teams geändert,
 * wird der Schreibversuch mit dem aktuellen Stand zurückgewiesen.
 */

export const MAX_VERSIONS = 60
export const MIN_SIZE = 40
export const MAX_SIZE = 4000
export const ELEMENT_ID = /^el-[a-z0-9]{4,24}$/
const PAGE_ID = /^pg-[a-z0-9]{4,24}$/

const isTeam = (v: unknown): v is TeamId => TEAMS.some((t) => t.id === v)
const clampSize = (n: unknown, d: number): number => (typeof n === 'number' && Number.isFinite(n) ? Math.round(Math.max(MIN_SIZE, Math.min(MAX_SIZE, n))) : d)
const clampPos = (n: unknown, d: number): number => (typeof n === 'number' && Number.isFinite(n) ? Math.round(Math.max(-20000, Math.min(20000, n))) : d)
const line = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '')
const PLAY_KINDS = ['html', 'react', 'design', 'laufzeit']
/** Nur gültige Paket-Verweise kommen in eine Fassung. */
export function validPlay(p: unknown): PlayRef | null {
  const x = p as Partial<PlayRef> | null | undefined
  if (!x || typeof x !== 'object' || typeof x.id !== 'string' || !/^[a-f0-9]{64}$/.test(x.id) || !PLAY_KINDS.includes(x.kind as string)) return null
  const screens = Array.isArray(x.screens) ? x.screens.filter((s): s is string => typeof s === 'string').slice(0, 30).map((s) => s.slice(0, 80)) : []
  return { id: x.id, bytes: typeof x.bytes === 'number' && Number.isFinite(x.bytes) ? Math.max(0, Math.round(x.bytes)) : 0, kind: x.kind as PlayRef['kind'], ...(screens.length ? { screens } : {}) }
}
const who = (a: Author): string => (a === 'du' ? 'Thomas' : (TEAMS.find((t) => t.id === a)?.name ?? a))

/** Was ein Team über eine Aufgabe mitgibt: wo die Änderung entstand. */
export interface WriteCtx {
  task?: { id: string; team: TeamId; chatId?: string }
  origin?: Partial<ElementOrigin>
  /** Angaben des Schreibenden zur Quelle neuer Assets. */
  sources?: { ref: string; cardId?: string; blockId?: string }[]
}

/** Quelle einer Datei im Asset-Ordner nach den Daten des Boards (Karte, Baustein, erzeugt). */
export type AssetResolver = (ref: string, hint?: { cardId?: string; blockId?: string }) => Omit<AssetSource, 'ref' | 'by' | 'at' | 'taskId'> | null

export interface ToolResult {
  text: string
  /** Elemente, die gelesen oder geschrieben wurden (für „Benutzt“ an der Aufgabe). */
  used?: { id: string; name: string }[]
  changed?: boolean
}

export class Canvas {
  private readonly dir: string
  private readonly elDir: string
  private readonly pagesFile: string
  private pageList: CanvasPage[] = []
  private els = new Map<string, CanvasElement>()
  private seq = 0

  constructor(
    root: string,
    private readonly resolve: AssetResolver = () => null,
    private readonly now: () => string = () => new Date().toISOString()
  ) {
    this.dir = join(root, 'canvas')
    this.elDir = join(this.dir, 'elements')
    this.pagesFile = join(this.dir, 'pages.json')
    mkdirSync(this.elDir, { recursive: true })
    this.pageList = readJson<CanvasPage[]>(this.pagesFile, [], { valid: (v): v is CanvasPage[] => Array.isArray(v) }).filter((p) => isObject(p) && typeof p.id === 'string' && typeof p.name === 'string')
    for (const f of readdirSync(this.elDir)) {
      if (!/^el-[a-z0-9]+\.json$/.test(f)) continue
      const e = readJson<CanvasElement | null>(join(this.elDir, f), null, { valid: (v): v is CanvasElement => isObject(v) && typeof v.id === 'string' && Array.isArray(v.versions) && v.versions.length > 0 })
      if (e) this.els.set(e.id, { ...e, pins: e.pins ?? [], seen: e.seen ?? {}, assets: e.assets ?? [], origin: e.origin ?? { kind: 'neu', by: 'du' } })
    }
  }

  private id(prefix: string): string {
    return `${prefix}-${Date.now().toString(36)}${(this.seq++).toString(36)}${Math.random().toString(36).slice(2, 6)}`
  }

  private savePages(): void {
    writeJson(this.pagesFile, this.pageList)
  }

  private saveEl(e: CanvasElement): void {
    writeJson(join(this.elDir, `${e.id}.json`), e)
  }

  // ── Seiten ────────────────────────────────────────────────────────────────

  pages(): CanvasPage[] {
    return [...this.pageList]
  }

  page(id: string): CanvasPage | null {
    return this.pageList.find((p) => p.id === id) ?? null
  }

  addPage(name: string, systemId?: string): CanvasPage | string {
    const n = line(name, 80)
    if (!n) return 'Die Seite braucht einen Namen.'
    const p: CanvasPage = { id: this.id('pg'), name: n, createdAt: this.now(), ...(systemId ? { systemId } : {}) }
    this.pageList.push(p)
    this.savePages()
    return p
  }

  updatePage(id: string, patch: { name?: string; systemId?: string | null }): CanvasPage | null {
    const p = this.page(id)
    if (!p) return null
    const n = line(patch.name, 80)
    if (n) p.name = n
    if (patch.systemId === null) delete p.systemId
    else if (typeof patch.systemId === 'string') p.systemId = patch.systemId
    this.savePages()
    return p
  }

  /** Löscht die Seite. Mit force gehen die Elemente darauf mit. Gibt einen Fehlersatz oder '' zurück. */
  removePage(id: string, force = false): string {
    if (!this.page(id)) return 'Seite nicht gefunden.'
    if (this.list(id).length) {
      if (!force) return 'Auf der Seite liegen noch Elemente. Lösche oder verschiebe sie zuerst.'
      for (const e of this.list(id)) this.remove(e.id)
    }
    this.pageList = this.pageList.filter((p) => p.id !== id)
    this.savePages()
    return ''
  }

  /** Seite für Entwürfe eines Teams ohne Angabe: die erste, sonst eine neue „Entwürfe“. */
  defaultPage(): CanvasPage {
    return this.pageList[0] ?? (this.addPage('Entwürfe') as CanvasPage)
  }

  // ── Elemente ──────────────────────────────────────────────────────────────

  list(pageId?: string): CanvasElement[] {
    return [...this.els.values()].filter((e) => !pageId || e.pageId === pageId).sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  }

  get(id: string): CanvasElement | null {
    return this.els.get(id) ?? null
  }

  latest(e: CanvasElement): CanvasVersion {
    return e.versions[e.versions.length - 1]
  }

  summary(e: CanvasElement): ElementSummary {
    const { versions, ...rest } = e
    const v = versions[versions.length - 1]
    return { ...rest, version: v, count: v.n, lastBy: v.by, lastAt: v.at }
  }

  state(): CanvasState {
    return { pages: this.pages(), elements: this.list().map((e) => this.summary(e)) }
  }

  /** Neue Asset-Verweise einer Fassung mit Quelle festhalten. Bekannte bleiben, wie sie sind. */
  private trackAssets(e: CanvasElement, v: CanvasVersion, by: Author, ctx: WriteCtx): void {
    const known = new Set(e.assets.map((a) => a.ref))
    for (const ref of assetRefs(v.html, v.css)) {
      if (known.has(ref)) continue
      const hint = ctx.sources?.find((s) => s.ref === ref || ref.startsWith(`${s.ref}`))
      const base: Omit<AssetSource, 'ref' | 'by' | 'at' | 'taskId'> = ref.startsWith('data:') ? { kind: by === 'du' ? 'hand' : 'eingebettet' } : (this.resolve(ref, hint) ?? { kind: by === 'du' && hint ? 'hand' : 'unbekannt' })
      e.assets.push({ ref, ...base, by, at: v.at, ...(ctx.task ? { taskId: ctx.task.id } : {}) })
    }
  }

  add(pageId: string, input: { name: string; html: string; css?: string; w?: number; h?: number; x?: number; y?: number; systemId?: string; state?: ElementState; component?: boolean; note?: string; play?: PlayRef }, by: Author, ctx: WriteCtx = {}): CanvasElement | string {
    const page = this.page(pageId)
    if (!page) return 'Seite nicht gefunden.'
    const name = line(input.name, 80)
    if (!name) return 'Das Element braucht einen Namen.'
    const parts = splitStyles(input.html ?? '', input.css ?? '')
    const html = sanitizeHtml(parts.html)
    if (!html.trim()) return 'Das HTML ist leer oder bestand nur aus Entferntem (Skripte, fremde Inhalte).'
    const at = this.now()
    // Ohne Lage: rechts neben das letzte Element der Seite.
    const onPage = this.list(pageId)
    const right = onPage.reduce((m, x) => Math.max(m, x.x + x.w), 0)
    const play = validPlay(input.play)
    const v: CanvasVersion = { n: 1, html, css: sanitizeCss(parts.css), w: clampSize(input.w, 360), h: clampSize(input.h, 240), by, at, label: 'Angelegt', ...(play ? { play } : {}) }
    const e: CanvasElement = {
      id: this.id('el'),
      pageId,
      name,
      x: clampPos(input.x, onPage.length ? right + 48 : 0),
      y: clampPos(input.y, 0),
      w: v.w,
      h: v.h,
      // Teams legen immer Entwürfe an.
      state: by === 'du' && input.state && ELEMENT_STATES.includes(input.state) ? input.state : 'entwurf',
      ...(input.systemId || page.systemId ? { systemId: input.systemId || page.systemId } : {}),
      ...(input.component ? { component: true } : {}),
      note: (input.note ?? '').slice(0, 2000),
      pins: [],
      versions: [v],
      seen: by === 'du' ? {} : { [by]: 1 },
      origin: { kind: ctx.origin?.kind ?? 'neu', by, ...(ctx.origin?.fromCard ? { fromCard: ctx.origin.fromCard, fromCardTitle: ctx.origin.fromCardTitle } : {}), ...(ctx.origin?.variantOf ? { variantOf: ctx.origin.variantOf, variantOfName: ctx.origin.variantOfName } : {}) },
      assets: [],
      ...(ctx.task ? { task: ctx.task } : {}),
      createdAt: at,
      updatedAt: at
    }
    this.trackAssets(e, v, by, ctx)
    this.els.set(e.id, e)
    this.saveEl(e)
    return e
  }

  /**
   * Ändert ein Element. Inhalt und Größe ergeben eine neue Fassung (nur wenn sich etwas ändert),
   * Lage, Name, Zustand und Notiz nicht. Ein Team setzt den Zustand immer auf Entwurf zurück.
   */
  update(id: string, patch: ElementPatch, by: Author, ctx: WriteCtx = {}): CanvasElement | string {
    const e = this.get(id)
    if (!e) return 'Element nicht gefunden.'
    const cur = this.latest(e)
    const parts = patch.html !== undefined ? splitStyles(patch.html, patch.css ?? cur.css) : null
    const html = parts ? sanitizeHtml(parts.html) : cur.html
    if (parts && !html.trim()) return 'Das HTML ist leer oder bestand nur aus Entferntem (Skripte, fremde Inhalte).'
    const css = parts ? sanitizeCss(parts.css) : patch.css !== undefined ? sanitizeCss(patch.css) : cur.css
    const w = patch.w !== undefined ? clampSize(patch.w, cur.w) : cur.w
    const h = patch.h !== undefined ? clampSize(patch.h, cur.h) : cur.h
    const at = this.now()
    // Spielbares Paket: ausdrücklich gesetzt oder entfernt; sonst bleibt es, solange der Inhalt gleich bleibt (Größe, Rückgängig).
    // Wer den Inhalt ändert (Team per canvas_set), macht daraus ein Standbild.
    const play = patch.play !== undefined ? (validPlay(patch.play) ?? undefined) : html !== cur.html || css !== cur.css ? undefined : cur.play
    if (html !== cur.html || css !== cur.css || w !== cur.w || h !== cur.h || play?.id !== cur.play?.id) {
      const v: CanvasVersion = { n: cur.n + 1, html, css, w, h, by, at, ...(patch.label ? { label: line(patch.label, 60) } : {}), ...(play ? { play } : {}) }
      e.versions.push(v)
      if (e.versions.length > MAX_VERSIONS) e.versions = e.versions.slice(-MAX_VERSIONS)
      e.w = w
      e.h = h
      if (by !== 'du') {
        e.seen[by] = v.n
        e.state = 'entwurf'
      }
      const hand = by === 'du' ? { sources: (patch.assets ?? []).map((a) => ({ ref: a.ref, cardId: a.cardId })) } : {}
      this.trackAssets(e, v, by, { ...ctx, ...hand, sources: [...(ctx.sources ?? []), ...(hand.sources ?? [])] })
    }
    const name = line(patch.name, 80)
    if (name) e.name = name
    if (patch.x !== undefined) e.x = clampPos(patch.x, e.x)
    if (patch.y !== undefined) e.y = clampPos(patch.y, e.y)
    if (by === 'du' && patch.state && ELEMENT_STATES.includes(patch.state)) e.state = patch.state
    if (patch.systemId === null) delete e.systemId
    else if (typeof patch.systemId === 'string') e.systemId = patch.systemId
    if (typeof patch.component === 'boolean') {
      if (patch.component) e.component = true
      else delete e.component
    }
    if (typeof patch.note === 'string') e.note = patch.note.slice(0, 2000)
    if (ctx.task) e.task = ctx.task
    e.updatedAt = at
    this.saveEl(e)
    return e
  }

  /** Dupliziert als Variante rechts daneben. */
  duplicate(id: string, by: Author, ctx: WriteCtx = {}): CanvasElement | string {
    const e = this.get(id)
    if (!e) return 'Element nicht gefunden.'
    const v = this.latest(e)
    const siblings = this.list(e.pageId).filter((x) => x.origin.variantOf === e.id).length
    const copy = this.add(e.pageId, { name: `${e.name.replace(/ · Variante \d+$/, '')} · Variante ${siblings + 2}`.slice(0, 80), html: v.html, css: v.css, w: v.w, h: v.h, play: v.play, x: e.x + e.w + 48 + siblings * (e.w + 48), y: e.y, systemId: e.systemId }, by, { ...ctx, origin: { kind: 'variante', variantOf: e.id, variantOfName: e.name } })
    if (typeof copy === 'string') return copy
    // Herkunft der Assets geht mit.
    copy.assets = e.assets.map((a) => ({ ...a }))
    this.saveEl(copy)
    return copy
  }

  remove(id: string): void {
    const e = this.get(id)
    if (!e) return
    this.els.delete(id)
    const f = join(this.elDir, `${id}.json`)
    // Gelöschte Elemente bleiben als Datei erhalten, nur ohne Anzeige.
    if (existsSync(f)) renameSync(f, `${f}.geloescht`)
  }

  pin(id: string, p: { x: number; y: number; text: string }, by: Author): CanvasElement | string {
    const e = this.get(id)
    if (!e) return 'Element nicht gefunden.'
    const text = line(p.text, 400)
    if (!text) return 'Die Notiz ist leer.'
    const clamp01 = (n: unknown): number => (typeof n === 'number' && Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0.5)
    const pin: CanvasPin = { id: this.id('pn'), x: clamp01(p.x), y: clamp01(p.y), text, by, at: this.now() }
    e.pins.push(pin)
    e.pins = e.pins.slice(-40)
    this.saveEl(e)
    return e
  }

  pinDone(id: string, pinId: string, done: boolean): void {
    const e = this.get(id)
    const p = e?.pins.find((x) => x.id === pinId)
    if (!e || !p) return
    if (done) p.done = true
    else delete p.done
    this.saveEl(e)
  }

  setState(ids: string[], state: ElementState): CanvasElement[] {
    const out: CanvasElement[] = []
    for (const id of ids) {
      const e = this.get(id)
      if (!e || e.state === state) continue
      e.state = state
      e.updatedAt = this.now()
      this.saveEl(e)
      out.push(e)
    }
    return out
  }

  markImplementing(ids: string[], team: TeamId): void {
    for (const id of ids) {
      const e = this.get(id)
      if (!e) continue
      e.implementing = { team, at: this.now() }
      this.saveEl(e)
    }
  }

  /** Nach einer freigegebenen Umsetzungs-Aufgabe: diese Elemente gelten als „umgesetzt“. */
  finishImplementing(ids: string[]): CanvasElement[] {
    const out: CanvasElement[] = []
    for (const id of ids) {
      const e = this.get(id)
      if (!e) continue
      e.state = 'umgesetzt'
      delete e.implementing
      e.updatedAt = this.now()
      this.saveEl(e)
      out.push(e)
    }
    return out
  }

  // ── Was ein Team sieht ────────────────────────────────────────────────────

  /** Letzte Handänderung von Thomas nach der Fassung, die das Team zuletzt kannte. 0 = keine. */
  handChangeSince(e: CanvasElement, team: TeamId): number {
    const seen = e.seen[team] ?? 0
    const hand = [...e.versions].reverse().find((v) => v.by === 'du')
    if (!hand) return 0
    // Ein Team, das das Element nie gelesen hat, kennt auch die Handänderung nicht.
    return hand.n > seen ? hand.n : 0
  }

  /** Elemente mit Handänderungen, die das Team noch nicht gesehen hat (nur solche, die es kennt). */
  unseenHandChanges(team: TeamId): CanvasElement[] {
    return this.list().filter((e) => e.seen[team] !== undefined && this.handChangeSince(e, team) > 0)
  }

  /** Unterschied zur letzten Fassung, die das Team kennt, lesbar. */
  teamDiff(e: CanvasElement, team: TeamId): string {
    const seen = e.seen[team]
    const base = seen !== undefined ? e.versions.find((v) => v.n === seen) : undefined
    const cur = this.latest(e)
    if (seen !== undefined && seen >= cur.n) return ''
    if (seen !== undefined && !base) return `Deine Fassung ${seen} ist nicht mehr gespeichert. Lies den aktuellen Stand vollständig.`
    return readableDiff(base, cur)
  }

  private header(e: CanvasElement, team: TeamId): string {
    const v = this.latest(e)
    const page = this.page(e.pageId)
    const hand = this.handChangeSince(e, team)
    return `${e.id} | ${e.name} | ${STATE_LABEL[e.state]} | ${v.w} × ${v.h} px | Fassung ${v.n} von ${who(v.by)}${page ? ` | Seite ${page.name}` : ''}${hand ? ` | von Thomas geändert seit deiner letzten Fassung` : ''}`
  }

  /** Antworten für die Agent-Werkzeuge, immer als kurzer Text. */
  tool(method: string, p: Record<string, unknown>, team: TeamId, ctx: WriteCtx = {}): ToolResult {
    const str = (k: string): string => (typeof p[k] === 'string' ? (p[k] as string) : '')
    const num = (k: string): number | undefined => (typeof p[k] === 'number' ? (p[k] as number) : undefined)
    if (method === 'canvas_list') {
      const pageId = str('seite')
      const pages = this.pages().filter((x) => !pageId || x.id === pageId)
      if (!pages.length) return { text: pageId ? 'Seite nicht gefunden.' : 'Der Canvas ist leer. Lege mit canvas_add ein Element an.' }
      const rows = pages.map((pg) => {
        const els = this.list(pg.id)
        return [`Seite ${pg.id}: ${pg.name}${pg.systemId ? ` (Design-System ${pg.systemId})` : ''}`, ...(els.length ? els.map((e) => `- ${this.header(e, team)}`) : ['- (leer)'])].join('\n')
      })
      return { text: rows.join('\n\n') }
    }
    if (method === 'canvas_get') {
      const e = this.get(str('id'))
      if (!e) return { text: 'Element nicht gefunden.' }
      const v = this.latest(e)
      const diff = this.teamDiff(e, team)
      const hand = this.handChangeSince(e, team)
      const pins = e.pins.filter((x) => !x.done)
      const parts = [
        this.header(e, team),
        e.note ? `Notiz: ${e.note}` : '',
        pins.length ? `Angeheftete Hinweise (Stelle in Prozent von links/oben):\n${pins.map((x) => `- ${Math.round(x.x * 100)} %/${Math.round(x.y * 100)} %, ${who(x.by)}: ${x.text}`).join('\n')}` : '',
        diff ? `${hand ? 'Thomas hat von Hand geändert. Das gilt und wird im Code nachgezogen. ' : ''}Unterschied zu deiner letzten Fassung:\n${diff}` : '',
        e.origin.kind !== 'neu' ? `Herkunft: ${e.origin.kind === 'variante' ? `Variante von ${e.origin.variantOf}` : `nachgebaut aus Karte ${e.origin.fromCard}`}` : '',
        v.play
          ? `Spielbarer Prototyp aus Claude (${v.play.kind}): Thomas kann ihn im Canvas durchklicken. HTML und CSS unten sind die Momentaufnahme beim Import${v.play.screens?.length ? `. Erkannte Bildschirme: ${v.play.screens.join('; ')}` : ''}. Schreibst du HTML mit canvas_set, wird daraus ein Standbild.`
          : '',
        `HTML:\n${v.html.slice(0, 12000)}`,
        `CSS:\n${v.css.slice(0, 12000) || '(leer)'}`
      ]
      e.seen[team] = v.n
      this.saveEl(e)
      return { text: parts.filter(Boolean).join('\n\n'), used: [{ id: e.id, name: e.name }] }
    }
    if (method === 'canvas_add') {
      const pageId = str('seite') || this.defaultPage().id
      if (!PAGE_ID.test(pageId) || !this.page(pageId)) return { text: 'Seite nicht gefunden. canvas_list zeigt die Seiten.' }
      const variantOf = str('variante_von')
      const base = variantOf ? this.get(variantOf) : null
      if (variantOf && !base) return { text: 'Das Element für variante_von gibt es nicht.' }
      const origin: Partial<ElementOrigin> = base ? { kind: 'variante', variantOf: base.id, variantOfName: base.name } : ctx.origin?.fromCard ? ctx.origin : { kind: 'neu' }
      // Varianten stehen nebeneinander, rechts vom Ausgangselement.
      const sib = base ? this.list(base.pageId).filter((x) => x.origin.variantOf === base.id).length : 0
      const e = this.add(base?.pageId ?? pageId, { name: str('name'), html: str('html'), css: str('css'), w: num('breite'), h: num('hoehe'), x: num('x') ?? (base ? base.x + (base.w + 48) * (sib + 1) : undefined), y: num('y') ?? base?.y, systemId: str('system') || base?.systemId }, team, { ...ctx, origin })
      if (typeof e === 'string') return { text: `Nicht angelegt: ${e}` }
      return { text: `Als Entwurf angelegt: ${e.id} (${e.name}), Fassung 1.`, used: [{ id: e.id, name: e.name }], changed: true }
    }
    if (method === 'canvas_set') {
      const e = this.get(str('id'))
      if (!e) return { text: 'Element nicht gefunden.' }
      const neverRead = e.seen[team] === undefined && e.versions.some((v) => v.by !== team)
      const hand = this.handChangeSince(e, team)
      if (hand || neverRead) {
        const diff = this.teamDiff(e, team)
        const v = this.latest(e)
        e.seen[team] = v.n
        this.saveEl(e)
        return {
          text: [
            neverRead ? 'Nicht gespeichert: Du hast das Element noch nicht gelesen. Hier ist der aktuelle Stand.' : `Nicht gespeichert: Thomas hat das Element seit deinem letzten Lesen von Hand geändert (Fassung ${hand}). Seine Änderung gilt.`,
            diff ? `Unterschied zu deiner letzten Fassung:\n${diff}` : '',
            `Aktueller Stand (Fassung ${v.n}):\nHTML:\n${v.html.slice(0, 12000)}\n\nCSS:\n${v.css.slice(0, 12000) || '(leer)'}`,
            'Übernimm diesen Stand in deine Fassung und schreib dann erneut mit canvas_set.'
          ]
            .filter(Boolean)
            .join('\n\n'),
          used: [{ id: e.id, name: e.name }]
        }
      }
      const patch: ElementPatch = {}
      if (typeof p.html === 'string') patch.html = p.html
      if (typeof p.css === 'string') patch.css = p.css
      if (num('breite') !== undefined) patch.w = num('breite')
      if (num('hoehe') !== undefined) patch.h = num('hoehe')
      if (typeof p.name === 'string') patch.name = p.name
      if (typeof p.notiz === 'string') patch.label = p.notiz
      const before = this.latest(e).n
      const r = this.update(e.id, patch, team, ctx)
      if (typeof r === 'string') return { text: `Nicht gespeichert: ${r}` }
      const after = this.latest(r).n
      return { text: after === before ? `Unverändert, Fassung ${after} bleibt.` : `Gespeichert als Fassung ${after} (Entwurf).`, used: [{ id: r.id, name: r.name }], changed: after !== before }
    }
    if (method === 'canvas_note') {
      const e = this.get(str('id'))
      if (!e) return { text: 'Element nicht gefunden.' }
      const r = this.pin(e.id, { x: num('x') ?? 0.5, y: num('y') ?? 0.5, text: str('text') }, team)
      return typeof r === 'string' ? { text: `Nicht angeheftet: ${r}` } : { text: 'Notiz angeheftet.', used: [{ id: e.id, name: e.name }], changed: true }
    }
    return { text: 'Unbekanntes Werkzeug.' }
  }
}

export { isTeam as isCanvasTeam }
