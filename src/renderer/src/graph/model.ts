import type { GraphData } from '../../../shared/types'

export type GraphNode = GraphData['nodes'][number]
export type LayoutKind = 'netz' | 'regionen'
export type GroupBy = 'team' | 'type'

/** Einstellungen der Netz-Ansicht. Werden in localStorage gemerkt. */
export interface GraphSettings {
  layout: LayoutKind
  groupBy: GroupBy
  showSessions: boolean
  showSkills: boolean
  showOrphans: boolean
  /** Ab diesem Zoom erscheinen alle Beschriftungen. */
  labelZoom: number
  nodeSize: number
  linkWidth: number
  center: number
  repel: number
  linkStrength: number
  linkDistance: number
  hiddenTeams: string[]
  hiddenTypes: string[]
  panelOpen: boolean
  /** Legende aufgeklappt. */
  legendOpen: boolean
}

export const DEFAULTS: GraphSettings = {
  layout: 'netz',
  groupBy: 'team',
  showSessions: true,
  showSkills: true,
  showOrphans: true,
  labelZoom: 1.6,
  nodeSize: 1,
  linkWidth: 1,
  center: 0.5,
  repel: 0.5,
  linkStrength: 0.5,
  linkDistance: 0.4,
  hiddenTeams: [],
  hiddenTypes: [],
  panelOpen: false,
  legendOpen: true
}

const KEY = 'bax.graph.v1'

export function loadSettings(): GraphSettings {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return { ...DEFAULTS }
    const parsed = JSON.parse(raw) as Partial<GraphSettings>
    const out = { ...DEFAULTS }
    for (const k of Object.keys(DEFAULTS) as (keyof GraphSettings)[]) {
      if (parsed[k] !== undefined && typeof parsed[k] === typeof DEFAULTS[k]) (out as Record<string, unknown>)[k] = parsed[k]
    }
    return out
  } catch {
    return { ...DEFAULTS }
  }
}

export function saveSettings(s: GraphSettings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s))
  } catch {
    // Speicher voll oder gesperrt: Einstellungen gelten dann nur für diese Sitzung.
  }
}

const TEAM_ORDER = ['coding', 'design', 'marketing', 'content', 'assistenz', '3d', 'shared', 'core']
const TYPE_ORDER = ['entity', 'fact', 'decision', 'learning', 'session', 'skill', 'workflow', 'source']

export const TEAM_LABEL: Record<string, string> = { coding: 'Coding', design: 'Design', marketing: 'Marketing', content: 'Content', assistenz: 'Assistenz', '3d': '3D', shared: 'Gemeinsam', core: 'Kern' }
export const TYPE_LABEL: Record<string, string> = {
  entity: 'Begriff',
  fact: 'Fakt',
  decision: 'Entscheidung',
  learning: 'Gelerntes',
  session: 'Sitzung',
  skill: 'Skill',
  workflow: 'Workflow',
  source: 'Quelle',
  stand: 'Stand eines Chats',
  todos: 'Todos eines Chats',
  'stand-verlauf': 'Verlauf eines Chats'
}
const TYPE_PLURAL: Record<string, string> = {
  entity: 'Begriffe',
  fact: 'Fakten',
  decision: 'Entscheidungen',
  learning: 'Gelerntes',
  session: 'Sitzungen',
  skill: 'Skills',
  workflow: 'Workflows',
  source: 'Quellen',
  stand: 'Stand der Chats',
  todos: 'Todos der Chats',
  'stand-verlauf': 'Verläufe der Chats'
}

/** Name der CSS-Variable (aus graph.css) für die Farbe einer Gruppe. */
export function colorVar(by: GroupBy, key: string): string {
  if (by === 'team') return TEAM_ORDER.includes(key) ? `--graph-team-${key}` : '--graph-other'
  return TYPE_ORDER.includes(key) ? `--graph-type-${key}` : '--graph-other'
}

export function label(by: GroupBy, key: string): string {
  const map = by === 'team' ? TEAM_LABEL : TYPE_LABEL
  return map[key] ?? key.charAt(0).toUpperCase() + key.slice(1)
}

export function groupOf(n: GraphNode, by: GroupBy): string {
  return by === 'team' ? n.team : n.type
}

export interface Group {
  key: string
  name: string
  /** Unterzeile: die häufigsten Werte der jeweils anderen Einteilung. */
  sub: string
  count: number
  colorVar: string
}

/** Gruppen in fester Reihenfolge, mit Anzahl und Unterzeile. */
export function groups(nodes: GraphNode[], by: GroupBy): Group[] {
  const count = new Map<string, number>()
  const other = new Map<string, Map<string, number>>()
  for (const n of nodes) {
    const k = groupOf(n, by)
    count.set(k, (count.get(k) ?? 0) + 1)
    const o = by === 'team' ? n.type : n.team
    const m = other.get(k) ?? new Map<string, number>()
    m.set(o, (m.get(o) ?? 0) + 1)
    other.set(k, m)
  }
  const order = by === 'team' ? TEAM_ORDER : TYPE_ORDER
  const rank = (k: string): number => (order.includes(k) ? order.indexOf(k) : order.length)
  return [...count.keys()]
    .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b, 'de'))
    .map((key) => {
      const top = [...(other.get(key) ?? new Map<string, number>()).entries()].sort((a, b) => b[1] - a[1]).slice(0, 2)
      const sub = top.map(([o]) => (by === 'team' ? (TYPE_PLURAL[o] ?? label('type', o)) : label('team', o))).join(' · ')
      return { key, name: label(by, key), sub, count: count.get(key) ?? 0, colorVar: colorVar(by, key) }
    })
}

/** Filtert das Netz nach Einstellungen. Kanten bleiben nur zwischen sichtbaren Notizen. */
export function visible(data: GraphData, s: GraphSettings): GraphData {
  const hidden = new Set(s.groupBy === 'team' ? s.hiddenTeams : s.hiddenTypes)
  let nodes = data.nodes.filter((n) => {
    if (!s.showSessions && n.type === 'session') return false
    if (!s.showSkills && n.type === 'skill') return false
    return !hidden.has(groupOf(n, s.groupBy))
  })
  let ids = new Set(nodes.map((n) => n.id))
  let edges = data.edges.filter(([a, b]) => ids.has(a) && ids.has(b))
  if (!s.showOrphans) {
    const linked = new Set(edges.flat())
    nodes = nodes.filter((n) => linked.has(n.id))
    ids = new Set(nodes.map((n) => n.id))
    edges = edges.filter(([a, b]) => ids.has(a) && ids.has(b))
  }
  return { nodes, edges }
}

/** Mittelpunkte der Wolken im Layout „Regionen“: Gruppen auf einem Ring, Abstand nach Größe. */
export function regionCenters(sizes: { key: string; count: number }[], spacing: number, gap = 60): Map<string, { x: number; y: number; r: number }> {
  const out = new Map<string, { x: number; y: number; r: number }>()
  const radii = sizes.map((g) => Math.sqrt(Math.max(1, g.count)) * spacing * 0.62 + spacing)
  if (sizes.length === 1) {
    out.set(sizes[0].key, { x: 0, y: 0, r: radii[0] })
    return out
  }
  const arc = radii.map((r) => 2 * r + gap)
  const total = arc.reduce((a, b) => a + b, 0)
  let acc = 0
  const angles = arc.map((a) => {
    const angle = ((acc + a / 2) / total) * Math.PI * 2 - Math.PI / 2
    acc += a
    return angle
  })
  // Kleinster Ring-Radius, bei dem jedes Paar von Wolken mindestens „gap“ Abstand hält.
  let R = 0
  for (let i = 0; i < sizes.length; i++) {
    for (let j = i + 1; j < sizes.length; j++) {
      const d = Math.abs(angles[i] - angles[j])
      const half = Math.min(d, Math.PI * 2 - d) / 2
      R = Math.max(R, (radii[i] + radii[j] + gap) / (2 * Math.max(0.05, Math.sin(half))))
    }
  }
  sizes.forEach((g, i) => out.set(g.key, { x: Math.cos(angles[i]) * R, y: Math.sin(angles[i]) * R, r: radii[i] }))
  return out
}

const fmt = new Intl.NumberFormat('de-DE')
export const num = (n: number): string => fmt.format(n)

/** Archivierte Notizen (Frontmatter „archiv: true“ oder Archivordner). Standardmäßig ausgeblendet. */
export function isArchived(n: { id: string; type?: string; tags?: string[] }): boolean {
  const x = n as { archiv?: unknown; archived?: unknown; path?: unknown }
  if (x.archiv === true || x.archiv === 'true' || x.archived === true) return true
  if (typeof x.path === 'string' && /(^|[\\/])archiv(e)?[\\/]/i.test(x.path)) return true
  return n.type === 'archiv' || !!n.tags?.includes('archiv')
}

/** Datum einer Notiz (Frontmatter „updated“), sonst ''. */
export function noteDate(n: object): string {
  const u = (n as { updated?: unknown }).updated
  if (typeof u !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(u)) return ''
  const [y, m, d] = u.slice(0, 10).split('-')
  return `${d}.${m}.${y}`
}

/** Filter nach Team, Art und Archiv. */
export function filterNotes<T extends { id: string; team: string; type: string; tags?: string[] }>(list: T[], f: { team: string; type: string; archive: boolean }): T[] {
  return list.filter((n) => (!f.team || n.team === f.team) && (!f.type || n.type === f.type) && (f.archive || !isArchived(n)))
}
