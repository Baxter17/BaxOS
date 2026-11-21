import { forceCollide, forceLink, forceManyBody, forceRadial, forceSimulation, forceX, forceY, type Simulation, type SimulationLinkDatum, type SimulationNodeDatum } from 'd3-force'
import type { GraphData } from '../../../shared/types'
import { regionCenters, type GraphSettings } from './model'

interface SimNode extends SimulationNodeDatum {
  id: string
  title: string
  group: string
  color: number
  degree: number
  r: number
  orphan: boolean
  i: number
}

interface SimLink extends SimulationLinkDatum<SimNode> {
  source: SimNode
  target: SimNode
  cross: boolean
}

export interface GraphInput {
  data: GraphData
  settings: GraphSettings
  groupOf: (n: GraphData['nodes'][number]) => string
  /** Farbe je Gruppe, bereits aufgelöst (z. B. #9cc2ff). */
  colorOf: (group: string) => string
  /** Anzeigename je Gruppe, für die Wolken-Beschriftung. */
  nameOf: (group: string) => string
}

export interface EngineEvents {
  onSelect: (id: string | null) => void
  onHover: (id: string | null) => void
  onBusy: (busy: boolean) => void
}

export interface EngineStats {
  nodes: number
  edges: number
  tickMs: number
  drawMs: number
  fps: number
  ticks: number
  running: boolean
}

interface Theme {
  edge: string
  edgeLit: string
  label: string
  labelMuted: string
  halo: string
  ring: string
  hover: string
  font: string
}

const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v))
const MIN_K = 0.03
const MAX_K = 8
const ease = (t: number): number => 1 - Math.pow(1 - t, 3)

/**
 * Zeichnet das Netz auf Canvas 2D und rechnet das Layout mit d3-force.
 * Die Simulation läuft nur, solange sie warm ist. Danach wird nur bei Eingaben neu gezeichnet.
 */
export class GraphEngine {
  private ctx: CanvasRenderingContext2D
  private w = 0
  private h = 0
  private dpr = 1
  private k = 1
  private tx = 0
  private ty = 0

  private nodes: SimNode[] = []
  private links: SimLink[] = []
  private byId = new Map<string, SimNode>()
  private adj: Set<number>[] = []
  private order: SimNode[] = []
  private palette: string[] = []
  private centers = new Map<string, { x: number; y: number; r: number }>()
  private names = new Map<string, string>()
  private ringR = 300

  private sim: Simulation<SimNode, SimLink>
  private running = false
  private raf = 0
  private precomputeTimer = 0
  private anim: { from: [number, number, number]; to: [number, number, number]; t0: number; dur: number } | null = null
  private userMoved = false
  private fitOnSettle = false
  private lastFrame = 0

  private hover: SimNode | null = null
  private selected: string | null = null
  private matches: Set<string> | null = null
  private pointer: { id: number; x: number; y: number; node: SimNode | null; moved: boolean; mode: 'pan' | 'node' } | null = null

  private input: GraphInput | null = null
  /** Von Legende, Werkzeugleiste und Panel verdeckte Ränder in Pixeln. */
  private insets = { top: 0, right: 0, bottom: 0, left: 0 }
  private theme: Theme
  private reduced: boolean
  private ro: ResizeObserver
  private mq: MediaQueryList

  readonly stats: EngineStats = { nodes: 0, edges: 0, tickMs: 0, drawMs: 0, fps: 0, ticks: 0, running: false }

  constructor(
    private canvas: HTMLCanvasElement,
    private events: EngineEvents
  ) {
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Canvas 2D nicht verfügbar')
    this.ctx = ctx
    this.theme = this.readTheme()
    this.mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    this.reduced = this.mq.matches
    this.mq.addEventListener('change', this.onMotionPref)
    this.sim = forceSimulation<SimNode, SimLink>([]).stop().alphaDecay(0.03).velocityDecay(0.42)
    this.ro = new ResizeObserver(() => this.resize())
    this.ro.observe(canvas.parentElement ?? canvas)
    canvas.addEventListener('wheel', this.onWheel, { passive: false })
    canvas.addEventListener('pointerdown', this.onDown)
    canvas.addEventListener('pointermove', this.onMove)
    canvas.addEventListener('pointerup', this.onUp)
    canvas.addEventListener('pointercancel', this.onUp)
    canvas.addEventListener('pointerleave', this.onLeave)
    ;(window as unknown as { __baxGraph?: GraphEngine }).__baxGraph = this
    this.resize()
  }

  destroy(): void {
    cancelAnimationFrame(this.raf)
    clearTimeout(this.precomputeTimer)
    this.ro.disconnect()
    this.mq.removeEventListener('change', this.onMotionPref)
    this.canvas.removeEventListener('wheel', this.onWheel)
    this.canvas.removeEventListener('pointerdown', this.onDown)
    this.canvas.removeEventListener('pointermove', this.onMove)
    this.canvas.removeEventListener('pointerup', this.onUp)
    this.canvas.removeEventListener('pointercancel', this.onUp)
    this.canvas.removeEventListener('pointerleave', this.onLeave)
    this.sim.stop()
  }

  private onMotionPref = (e: MediaQueryListEvent): void => {
    this.reduced = e.matches
  }

  private readTheme(): Theme {
    const cs = getComputedStyle(this.canvas)
    const v = (name: string, fallback: string): string => cs.getPropertyValue(name).trim() || fallback
    return {
      edge: v('--graph-edge', '#8a8a94'),
      edgeLit: v('--graph-edge-lit', '#d0d0d5'),
      label: v('--graph-label', '#d0d0d5'),
      labelMuted: v('--graph-label-muted', '#9a9aa3'),
      halo: v('--graph-bg', '#111113'),
      ring: v('--graph-ring', '#ff4696'),
      hover: v('--graph-hover', '#f2f2f3'),
      font: cs.fontFamily || 'system-ui, sans-serif'
    }
  }

  /* ---------- Daten und Kräfte ---------- */

  /** Übernimmt Daten und Einstellungen. Vorhandene Positionen bleiben erhalten. */
  update(input: GraphInput): void {
    const prev = this.input
    this.input = input
    this.theme = this.readTheme()
    const s = input.settings
    const p = prev?.settings
    const first = !prev || this.nodes.length === 0
    const dataChanged = !prev || prev.data !== input.data || p!.groupBy !== s.groupBy
    const layoutChanged = !p || p.layout !== s.layout || (s.layout === 'regionen' && p.groupBy !== s.groupBy)
    const forcesChanged = !p || p.center !== s.center || p.repel !== s.repel || p.linkStrength !== s.linkStrength || p.linkDistance !== s.linkDistance || p.nodeSize !== s.nodeSize

    if (dataChanged) this.rebuild(input)
    else this.recolor(input)
    if (dataChanged || layoutChanged || forcesChanged) {
      this.configure()
      if (first && this.nodes.length) {
        this.userMoved = false
        this.heat(1, true)
      } else if (layoutChanged) {
        this.userMoved = false
        this.fitOnSettle = true
        this.heat(0.9)
      } else if (dataChanged) {
        const structural = prev ? this.structureDiffers(prev.data, input.data) : true
        if (structural) this.heat(0.35)
      } else this.heat(0.3)
    }
    this.invalidate()
  }

  private structureDiffers(a: GraphData, b: GraphData): boolean {
    if (a.nodes.length !== b.nodes.length || a.edges.length !== b.edges.length) return true
    const ids = new Set(a.nodes.map((n) => n.id))
    return b.nodes.some((n) => !ids.has(n.id))
  }

  private rebuild(input: GraphInput): void {
    const old = this.byId
    const { data, groupOf, colorOf, nameOf } = input
    const colorIndex = new Map<string, number>()
    this.palette = []
    this.names.clear()
    const nodes: SimNode[] = data.nodes.map((n, i) => {
      const group = groupOf(n)
      let c = colorIndex.get(group)
      if (c === undefined) {
        c = this.palette.length
        colorIndex.set(group, c)
        this.palette.push(colorOf(group))
        this.names.set(group, nameOf(group))
      }
      const o = old.get(n.id)
      return { id: n.id, title: n.title, group, color: c, degree: 0, r: 2, orphan: true, i, x: o?.x, y: o?.y, vx: o?.vx ?? 0, vy: o?.vy ?? 0 }
    })
    const byId = new Map(nodes.map((n) => [n.id, n]))
    const adj = nodes.map(() => new Set<number>())
    const links: SimLink[] = []
    for (const [a, b] of data.edges) {
      const s = byId.get(a)
      const t = byId.get(b)
      if (!s || !t || s === t) continue
      links.push({ source: s, target: t, cross: s.group !== t.group })
      adj[s.i].add(t.i)
      adj[t.i].add(s.i)
    }
    for (const n of nodes) {
      n.degree = adj[n.i].size
      n.orphan = n.degree === 0
    }
    // Neue Knoten: neben einen bekannten Nachbarn setzen, sonst in die Nähe der Mitte oder der eigenen Wolke.
    for (const n of nodes) {
      if (n.x !== undefined && n.y !== undefined) continue
      const near = [...adj[n.i]].map((j) => nodes[j]).find((m) => m.x !== undefined)
      const jitter = (): number => (Math.random() - 0.5) * 30
      if (near && near.x !== undefined && near.y !== undefined) {
        n.x = near.x + jitter()
        n.y = near.y + jitter()
      } else if (old.size) {
        const a = Math.random() * Math.PI * 2
        const r = n.orphan ? this.ringR : Math.random() * 80
        n.x = Math.cos(a) * r
        n.y = Math.sin(a) * r
      }
    }
    this.nodes = nodes
    this.links = links
    this.byId = byId
    this.adj = adj
    this.order = [...nodes].sort((a, b) => b.degree - a.degree)
    this.stats.nodes = nodes.length
    this.stats.edges = links.length
    if (this.hover && !byId.has(this.hover.id)) this.hover = null
  }

  private recolor(input: GraphInput): void {
    const colorIndex = new Map<string, number>()
    this.palette = []
    for (const n of this.nodes) {
      let c = colorIndex.get(n.group)
      if (c === undefined) {
        c = this.palette.length
        colorIndex.set(n.group, c)
        this.palette.push(input.colorOf(n.group))
      }
      n.color = c
    }
  }

  private configure(): void {
    const s = this.input!.settings
    const nodes = this.nodes
    const regions = s.layout === 'regionen'
    for (const n of nodes) n.r = regions ? s.nodeSize * (1.5 + Math.sqrt(n.degree) * 0.8) : s.nodeSize * (2.2 + Math.sqrt(n.degree) * 1.25)
    const sim = this.sim
    sim.nodes(nodes)
    for (const name of ['link', 'charge', 'x', 'y', 'radial', 'collide']) sim.force(name, null)

    if (s.layout === 'netz') {
      const dist = 12 + s.linkDistance * 90
      const connected = nodes.filter((n) => !n.orphan).length
      this.ringR = Math.max(this.ringR, Math.sqrt(connected + 1) * dist * 0.55 + 120)
      sim.force(
        'link',
        forceLink<SimNode, SimLink>(this.links)
          .distance(dist)
          .strength((l) => (s.linkStrength * 1.6) / Math.min(l.source.degree, l.target.degree))
          .iterations(1)
      )
      sim.force('charge', forceManyBody<SimNode>().strength(-(8 + s.repel * 120)).theta(0.9).distanceMax(900))
      const cs = s.center * 0.16
      sim.force('x', forceX<SimNode>(0).strength((n) => (n.orphan ? 0 : cs)))
      sim.force('y', forceY<SimNode>(0).strength((n) => (n.orphan ? 0 : cs)))
      sim.force('radial', forceRadial<SimNode>(() => this.ringR, 0, 0).strength((n) => (n.orphan ? 0.35 : 0)))
      this.centers.clear()
    } else {
      const pad = 1.5 + s.repel * 5
      const avgR = nodes.reduce((a, n) => a + n.r, 0) / Math.max(1, nodes.length)
      const spacing = 2 * (avgR + pad)
      const counts = new Map<string, number>()
      for (const n of nodes) counts.set(n.group, (counts.get(n.group) ?? 0) + 1)
      const keys = [...counts.keys()]
      this.centers = regionCenters(keys.map((key) => ({ key, count: counts.get(key)! })), spacing, 40 + spacing * 6)
      const pull = 0.04 + s.center * 0.2
      sim.force('x', forceX<SimNode>((n) => this.centers.get(n.group)?.x ?? 0).strength(pull))
      sim.force('y', forceY<SimNode>((n) => this.centers.get(n.group)?.y ?? 0).strength(pull))
      sim.force('collide', forceCollide<SimNode>((n) => n.r + pad).strength(0.9).iterations(1))
      sim.force(
        'link',
        forceLink<SimNode, SimLink>(this.links)
          .distance(spacing * 4)
          .strength((l) => (l.cross ? 0 : s.linkStrength * 0.02))
          .iterations(1)
      )
    }
  }

  /** Netz: Radius des äußeren Rings aus der Ausdehnung der verbundenen Notizen. */
  private updateRing(): void {
    const d: number[] = []
    for (const n of this.nodes) if (!n.orphan) d.push(Math.hypot(n.x ?? 0, n.y ?? 0))
    if (!d.length) {
      const orphans = this.nodes.length
      this.ringR = Math.max(80, (orphans * 9) / (2 * Math.PI))
      return
    }
    d.sort((a, b) => a - b)
    const q = d[Math.floor(d.length * 0.96)]
    const orphans = this.nodes.length - d.length
    const minForSpacing = (orphans * 10) / (2 * Math.PI)
    this.ringR = Math.max(q * 1.1 + 40, minForSpacing)
  }

  private heat(alpha: number, first = false): void {
    if (!this.nodes.length) return
    this.sim.alpha(Math.max(this.sim.alpha(), alpha))
    if (this.reduced) {
      this.precompute(first)
      return
    }
    if (first) {
      // Kurz unsichtbar vorrechnen, damit der erste Eindruck kein Knäuel ist.
      const t0 = performance.now()
      while (performance.now() - t0 < 140 && this.sim.alpha() > 0.25) this.tick()
      this.fit(false)
      this.fitOnSettle = true
    }
    this.running = true
    this.stats.running = true
    this.invalidate()
  }

  /** Ohne Animation: Layout in kleinen Häppchen fertig rechnen, dann einmal zeichnen. */
  private precompute(first: boolean): void {
    clearTimeout(this.precomputeTimer)
    this.events.onBusy(true)
    const step = (): void => {
      const t0 = performance.now()
      while (performance.now() - t0 < 14 && this.sim.alpha() > this.sim.alphaMin()) this.tick()
      if (this.sim.alpha() > this.sim.alphaMin()) {
        this.precomputeTimer = window.setTimeout(step, 0)
        return
      }
      this.events.onBusy(false)
      if (first || !this.userMoved) this.fit(false)
      this.invalidate()
    }
    step()
  }

  private tick(): void {
    const t0 = performance.now()
    this.sim.tick()
    this.stats.ticks++
    if (this.input?.settings.layout === 'netz' && this.stats.ticks % 20 === 0) this.updateRing()
    const dt = performance.now() - t0
    this.stats.tickMs = this.stats.tickMs ? this.stats.tickMs * 0.9 + dt * 0.1 : dt
  }

  /* ---------- Ansicht ---------- */

  setInsets(insets: { top: number; right: number; bottom: number; left: number }): void {
    this.insets = insets
  }

  /** Freie Fläche ohne Überlagerungen. Auf schmalen Flächen werden die Ränder ignoriert. */
  private area(): { x: number; y: number; w: number; h: number } {
    const i = this.insets
    const w = this.w - i.left - i.right
    const h = this.h - i.top - i.bottom
    if (w < this.w * 0.45 || h < this.h * 0.5) return { x: 0, y: 0, w: this.w, h: this.h }
    return { x: i.left, y: i.top, w, h }
  }

  setSelected(id: string | null): void {
    this.selected = id
    this.invalidate()
  }

  setMatches(ids: Set<string> | null): void {
    this.matches = ids
    this.invalidate()
  }

  private resize(): void {
    const box = (this.canvas.parentElement ?? this.canvas).getBoundingClientRect()
    const w = Math.max(1, Math.round(box.width))
    const h = Math.max(1, Math.round(box.height))
    const dpr = window.devicePixelRatio || 1
    if (w === this.w && h === this.h && dpr === this.dpr) return
    const firstSize = this.w <= 1
    // Mitte beibehalten, wenn sich die Größe ändert.
    this.tx += (w - this.w) / 2
    this.ty += (h - this.h) / 2
    this.w = w
    this.h = h
    this.dpr = dpr
    this.canvas.width = Math.round(w * dpr)
    this.canvas.height = Math.round(h * dpr)
    this.canvas.style.width = `${w}px`
    this.canvas.style.height = `${h}px`
    if (firstSize) {
      this.tx = w / 2
      this.ty = h / 2
      if (this.nodes.length) this.fit(false)
    }
    this.invalidate()
  }

  private bounds(): { x0: number; y0: number; x1: number; y1: number } | null {
    if (!this.nodes.length) return null
    let x0 = Infinity
    let y0 = Infinity
    let x1 = -Infinity
    let y1 = -Infinity
    for (const n of this.nodes) {
      const x = n.x ?? 0
      const y = n.y ?? 0
      if (x - n.r < x0) x0 = x - n.r
      if (y - n.r < y0) y0 = y - n.r
      if (x + n.r > x1) x1 = x + n.r
      if (y + n.r > y1) y1 = y + n.r
    }
    return { x0, y0, x1, y1 }
  }

  /** Passt das ganze Netz in die Fläche ein. */
  fit(animate = true): void {
    const b = this.bounds()
    if (!b || this.w < 2) return
    const a = this.area()
    const pad = 32
    const bw = Math.max(40, b.x1 - b.x0)
    const bh = Math.max(40, b.y1 - b.y0)
    const k = clamp(Math.min((a.w - pad * 2) / bw, (a.h - pad * 2) / bh), MIN_K, this.nodes.length < 6 ? 3 : 2.2)
    const tx = a.x + a.w / 2 - ((b.x0 + b.x1) / 2) * k
    const ty = a.y + a.h / 2 - ((b.y0 + b.y1) / 2) * k
    this.moveTo(k, tx, ty, animate)
  }

  /** Springt zu einem Knoten und zoomt so weit, dass Beschriftungen sichtbar sind. */
  focus(id: string): void {
    const n = this.byId.get(id)
    if (!n) return
    this.userMoved = true
    this.fitOnSettle = false
    const k = Math.max(this.k, Math.min(2.4, (this.input?.settings.labelZoom ?? 1.4) * 1.05))
    const a = this.area()
    this.moveTo(k, a.x + a.w / 2 - (n.x ?? 0) * k, a.y + a.h / 2 - (n.y ?? 0) * k, true)
  }

  zoomBy(factor: number): void {
    this.userMoved = true
    this.zoomAt(this.w / 2, this.h / 2, factor, true)
  }

  panBy(dx: number, dy: number): void {
    this.userMoved = true
    this.anim = null
    this.tx += dx
    this.ty += dy
    this.invalidate()
  }

  private zoomAt(sx: number, sy: number, factor: number, animate = false): void {
    const k = clamp(this.k * factor, MIN_K, MAX_K)
    const f = k / this.k
    this.moveTo(k, sx - (sx - this.tx) * f, sy - (sy - this.ty) * f, animate)
  }

  private moveTo(k: number, tx: number, ty: number, animate: boolean): void {
    if (!animate || this.reduced) {
      this.anim = null
      this.k = k
      this.tx = tx
      this.ty = ty
      this.invalidate()
      return
    }
    this.anim = { from: [this.k, this.tx, this.ty], to: [k, tx, ty], t0: performance.now(), dur: 220 }
    this.invalidate()
  }

  /* ---------- Eingaben ---------- */

  private local(e: { clientX: number; clientY: number }): [number, number] {
    const r = this.canvas.getBoundingClientRect()
    return [e.clientX - r.left, e.clientY - r.top]
  }

  private hit(sx: number, sy: number): SimNode | null {
    const x = (sx - this.tx) / this.k
    const y = (sy - this.ty) / this.k
    const slop = 6 / this.k
    let best: SimNode | null = null
    let bestD = Infinity
    for (const n of this.nodes) {
      const dx = (n.x ?? 0) - x
      const dy = (n.y ?? 0) - y
      const d = Math.sqrt(dx * dx + dy * dy)
      const reach = Math.max(n.r, 1.4 / this.k) + slop
      if (d < reach && d - n.r < bestD) {
        bestD = d - n.r
        best = n
      }
    }
    return best
  }

  private onWheel = (e: WheelEvent): void => {
    e.preventDefault()
    const [sx, sy] = this.local(e)
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? this.h : 1
    const dy = e.deltaY * unit
    const factor = Math.exp(-dy * (e.ctrlKey ? 0.01 : 0.0018))
    this.userMoved = true
    this.fitOnSettle = false
    this.anim = null
    this.zoomAt(sx, sy, factor)
  }

  private onDown = (e: PointerEvent): void => {
    if (e.button !== 0) return
    const [x, y] = this.local(e)
    const node = this.hit(x, y)
    this.canvas.setPointerCapture(e.pointerId)
    this.pointer = { id: e.pointerId, x, y, node, moved: false, mode: node ? 'node' : 'pan' }
    this.anim = null
  }

  private onMove = (e: PointerEvent): void => {
    const [x, y] = this.local(e)
    const p = this.pointer
    if (!p) {
      const h = this.hit(x, y)
      if (h !== this.hover) {
        this.hover = h
        this.canvas.style.cursor = h ? 'pointer' : 'grab'
        this.events.onHover(h?.id ?? null)
        this.invalidate()
      }
      return
    }
    const dx = x - p.x
    const dy = y - p.y
    if (!p.moved && Math.hypot(dx, dy) < 4) return
    if (!p.moved) {
      p.moved = true
      this.userMoved = true
      this.fitOnSettle = false
      this.canvas.style.cursor = 'grabbing'
    }
    if (p.mode === 'pan') {
      this.tx += dx
      this.ty += dy
      p.x = x
      p.y = y
      this.invalidate()
      return
    }
    const n = p.node!
    n.fx = (x - this.tx) / this.k
    n.fy = (y - this.ty) / this.k
    this.hover = n
    if (this.reduced) {
      n.x = n.fx
      n.y = n.fy
      this.invalidate()
    } else {
      this.sim.alphaTarget(0.2)
      if (this.sim.alpha() < 0.2) this.sim.alpha(0.2)
      this.running = true
      this.invalidate()
    }
  }

  private onUp = (e: PointerEvent): void => {
    const p = this.pointer
    if (!p || p.id !== e.pointerId) return
    this.pointer = null
    if (this.canvas.hasPointerCapture(e.pointerId)) this.canvas.releasePointerCapture(e.pointerId)
    if (p.node && p.moved) {
      p.node.fx = null
      p.node.fy = null
      this.sim.alphaTarget(0)
    }
    if (!p.moved) this.events.onSelect(p.node ? p.node.id : null)
    const [x, y] = this.local(e)
    this.hover = this.hit(x, y)
    this.canvas.style.cursor = this.hover ? 'pointer' : 'grab'
    this.invalidate()
  }

  private onLeave = (): void => {
    if (this.pointer) return
    if (this.hover) {
      this.hover = null
      this.events.onHover(null)
      this.invalidate()
    }
  }

  /* ---------- Zeichnen ---------- */

  private invalidate(): void {
    if (!this.raf) this.raf = requestAnimationFrame(this.frame)
  }

  private frame = (now: number): void => {
    this.raf = 0
    if (this.lastFrame && this.running) {
      const dt = now - this.lastFrame
      this.stats.fps = this.stats.fps ? this.stats.fps * 0.9 + (1000 / dt) * 0.1 : 1000 / dt
    }
    this.lastFrame = this.running ? now : 0
    if (this.running) {
      const t0 = performance.now()
      let n = 0
      do {
        this.tick()
        n++
      } while (n < 3 && performance.now() - t0 < 5 && this.sim.alpha() > this.sim.alphaMin())
      if (this.sim.alpha() <= this.sim.alphaMin() && !this.pointer) {
        this.running = false
        this.stats.running = false
        if (this.fitOnSettle && !this.userMoved) this.fit(true)
        this.fitOnSettle = false
      }
    }
    if (this.anim) {
      const a = this.anim
      const t = clamp((now - a.t0) / a.dur, 0, 1)
      const e = ease(t)
      this.k = a.from[0] + (a.to[0] - a.from[0]) * e
      this.tx = a.from[1] + (a.to[1] - a.from[1]) * e
      this.ty = a.from[2] + (a.to[2] - a.from[2]) * e
      if (t >= 1) this.anim = null
    }
    const d0 = performance.now()
    this.draw()
    const dd = performance.now() - d0
    this.stats.drawMs = this.stats.drawMs ? this.stats.drawMs * 0.9 + dd * 0.1 : dd
    if (this.running || this.anim) this.invalidate()
  }

  private draw(): void {
    const { ctx, dpr, k, tx, ty, theme } = this
    const s = this.input?.settings
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height)
    if (!s || !this.nodes.length) return
    ctx.setTransform(dpr * k, 0, 0, dpr * k, dpr * tx, dpr * ty)

    const regions = s.layout === 'regionen'
    const focus = this.pointer?.mode === 'node' && this.pointer.moved ? this.pointer.node : this.hover
    const sel = this.selected ? (this.byId.get(this.selected) ?? null) : null
    const center = focus ?? sel
    const matches = this.matches
    const lit = (n: SimNode): boolean => {
      if (focus && (n === focus || this.adj[focus.i].has(n.i))) return true
      if (matches) return matches.has(n.id)
      if (focus) return false
      if (sel) return n === sel || this.adj[sel.i].has(n.i)
      return true
    }
    const dimming = !!(focus || this.matches || sel)
    const dimAlpha = focus || this.matches ? 0.14 : 0.32

    // Sichtbarer Weltausschnitt, mit Rand für Knoten am Kantenrand.
    const m = 12 / k
    const wx0 = -tx / k - m
    const wy0 = -ty / k - m
    const wx1 = (this.w - tx) / k + m
    const wy1 = (this.h - ty) / k + m
    const out = (x: number, y: number): number => (x < wx0 ? 1 : x > wx1 ? 2 : 0) | (y < wy0 ? 4 : y > wy1 ? 8 : 0)

    // Kanten: eine Linie pro Zustand, in je einem Pfad.
    const screenW = s.linkWidth * clamp(Math.sqrt(k), 0.45, 1.5)
    ctx.lineWidth = screenW / k
    ctx.strokeStyle = theme.edge
    const base = new Path2D()
    const cross = new Path2D()
    const hot = new Path2D()
    let hasHot = false
    for (const l of this.links) {
      const a = l.source
      const b = l.target
      const ax = a.x ?? 0
      const ay = a.y ?? 0
      const bx = b.x ?? 0
      const by = b.y ?? 0
      if (out(ax, ay) & out(bx, by)) continue
      if (center && (a === center || b === center)) {
        hot.moveTo(ax, ay)
        hot.lineTo(bx, by)
        hasHot = true
      } else if (regions && l.cross) {
        cross.moveTo(ax, ay)
        cross.lineTo(bx, by)
      } else {
        base.moveTo(ax, ay)
        base.lineTo(bx, by)
      }
    }
    const fade = dimming ? (focus || this.matches ? 0.25 : 0.55) : 1
    ctx.globalAlpha = (regions ? 0.05 : 0.3) * fade
    ctx.stroke(base)
    if (regions) {
      ctx.globalAlpha = 0.13 * fade
      ctx.lineWidth = (screenW * 0.8) / k
      ctx.stroke(cross)
    }
    if (hasHot) {
      ctx.globalAlpha = focus ? 0.7 : 0.45
      ctx.strokeStyle = theme.edgeLit
      ctx.lineWidth = (screenW * 1.3) / k
      ctx.stroke(hot)
    }

    // Knoten: ein Pfad je Farbe und Zustand.
    const minR = 1.3 / k
    const buckets: { on: Path2D; off: Path2D; anyOn: boolean; anyOff: boolean }[] = this.palette.map(() => ({ on: new Path2D(), off: new Path2D(), anyOn: false, anyOff: false }))
    for (const n of this.nodes) {
      const x = n.x ?? 0
      const y = n.y ?? 0
      if (out(x, y)) continue
      const r = Math.max(n.r, minR)
      const b = buckets[n.color]
      const on = !dimming || lit(n)
      const p = on ? b.on : b.off
      p.moveTo(x + r, y)
      p.arc(x, y, r, 0, Math.PI * 2)
      if (on) b.anyOn = true
      else b.anyOff = true
    }
    buckets.forEach((b, i) => {
      ctx.fillStyle = this.palette[i]
      if (b.anyOff) {
        ctx.globalAlpha = dimAlpha
        ctx.fill(b.off)
      }
      if (b.anyOn) {
        ctx.globalAlpha = 1
        ctx.fill(b.on)
      }
    })
    ctx.globalAlpha = 1

    // Ringe für Auswahl und Hover, in Bildschirmpixeln.
    const ring = (n: SimNode, color: string, width: number): void => {
      const r = Math.max(n.r, minR) + 3 / k
      ctx.beginPath()
      ctx.arc(n.x ?? 0, n.y ?? 0, r, 0, Math.PI * 2)
      ctx.strokeStyle = color
      ctx.lineWidth = width / k
      ctx.stroke()
    }
    if (matches) {
      ctx.globalAlpha = 0.9
      for (const n of this.nodes) if (matches.has(n.id) && !out(n.x ?? 0, n.y ?? 0)) ring(n, theme.label, 1)
      ctx.globalAlpha = 1
    }
    if (focus && focus !== sel) ring(focus, theme.hover, 1.5)
    if (sel) ring(sel, theme.ring, 2)

    // Ab hier in Bildschirmkoordinaten.
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    if (regions) this.drawRegionLabels()
    this.drawLabels(focus, sel, lit, dimming)
  }

  private drawRegionLabels(): void {
    const { ctx, k, tx, ty, theme } = this
    ctx.font = `500 12px ${theme.font}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'bottom'
    ctx.lineJoin = 'round'
    for (const [key, c] of this.centers) {
      const name = this.names.get(key) ?? key
      let top = Infinity
      for (const n of this.nodes) if (n.group === key) top = Math.min(top, (n.y ?? 0) - n.r)
      if (!isFinite(top)) continue
      const x = c.x * k + tx
      const y = top * k + ty - 10
      ctx.lineWidth = 4
      ctx.strokeStyle = theme.halo
      ctx.strokeText(name, x, y)
      ctx.fillStyle = theme.labelMuted
      ctx.fillText(name, x, y)
    }
  }

  private drawLabels(focus: SimNode | null, sel: SimNode | null, lit: (n: SimNode) => boolean, dimming: boolean): void {
    const { ctx, k, tx, ty, theme } = this
    const s = this.input!.settings
    const threshold = s.labelZoom
    const general = clamp((k - threshold * 0.8) / (threshold * 0.2), 0, 1)
    const items: { n: SimNode; alpha: number; strong: boolean }[] = []
    const seen = new Set<SimNode>()
    const add = (n: SimNode | null | undefined, alpha: number, strong = false): void => {
      if (!n || seen.has(n)) return
      seen.add(n)
      items.push({ n, alpha, strong })
    }
    add(sel, 1, true)
    add(focus, 1, true)
    const center = focus ?? sel
    if (center) for (const j of this.adj[center.i]) add(this.nodes[j], 1)
    if (this.matches) {
      let c = 0
      for (const n of this.order) {
        if (c > 80) break
        if (this.matches.has(n.id)) {
          add(n, 1)
          c++
        }
      }
    }
    // Die größten Knoten sind immer beschriftet, sofern nicht gedimmt.
    let big = 0
    for (const n of this.order) {
      if (big >= 8 || n.degree < 2) break
      if (!dimming || lit(n)) add(n, 0.9)
      big++
    }
    if (general > 0) {
      let c = 0
      for (const n of this.order) {
        if (c > 500) break
        if (dimming && !lit(n)) continue
        add(n, general)
        c++
      }
    }

    ctx.textAlign = 'center'
    ctx.textBaseline = 'top'
    ctx.lineJoin = 'round'
    const placed: [number, number, number, number][] = []
    for (const it of items) {
      const n = it.n
      const sx = (n.x ?? 0) * k + tx
      const sy = (n.y ?? 0) * k + ty
      if (sx < -100 || sx > this.w + 100 || sy < -20 || sy > this.h + 20) continue
      const text = n.title.length > 40 ? `${n.title.slice(0, 38).trimEnd()}…` : n.title
      ctx.font = `${it.strong ? 500 : 400} 12px ${theme.font}`
      const tw = ctx.measureText(text).width
      const y = sy + Math.max(n.r * k, 1.3) + 4
      const box: [number, number, number, number] = [sx - tw / 2 - 2, y - 1, sx + tw / 2 + 2, y + 15]
      if (!it.strong && placed.some((p) => p[0] < box[2] && p[2] > box[0] && p[1] < box[3] && p[3] > box[1])) continue
      placed.push(box)
      ctx.globalAlpha = it.alpha
      ctx.lineWidth = 3
      ctx.strokeStyle = theme.halo
      ctx.strokeText(text, sx, y)
      ctx.fillStyle = it.strong ? theme.hover : theme.label
      ctx.fillText(text, sx, y)
    }
    ctx.globalAlpha = 1
  }
}
