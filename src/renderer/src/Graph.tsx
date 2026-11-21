import { useEffect, useMemo, useState } from 'react'
import type { GraphData } from '../../shared/types'

const W = 1000
const H = 620
const TEAM_COLOR: Record<string, string> = { coding: 'var(--team-coding)', design: 'var(--team-design)', marketing: 'var(--team-marketing)', content: 'var(--team-content)' }

/** Einfaches Kräfte-Layout: Knoten stoßen sich ab, Kanten ziehen zusammen. Reicht für einige hundert Notizen. */
export function layout(data: GraphData): Map<string, { x: number; y: number }> {
  const n = data.nodes.length
  const pos = data.nodes.map((_, i) => {
    const a = (i / Math.max(1, n)) * Math.PI * 2
    const r = 120 + (i % 5) * 40
    return { x: W / 2 + Math.cos(a) * r, y: H / 2 + Math.sin(a) * r }
  })
  const index = new Map(data.nodes.map((node, i) => [node.id, i]))
  const edges = data.edges.map(([a, b]) => [index.get(a)!, index.get(b)!] as const)
  const ideal = Math.max(70, Math.min(240, 1100 / Math.sqrt(n + 1)))
  for (let step = 0; step < 220; step++) {
    const cool = 1 - step / 220
    const force = pos.map(() => ({ x: 0, y: 0 }))
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const dx = pos[i].x - pos[j].x || 0.01
        const dy = pos[i].y - pos[j].y || 0.01
        const d2 = dx * dx + dy * dy
        const f = (ideal * ideal) / d2
        force[i].x += dx * f
        force[i].y += dy * f
        force[j].x -= dx * f
        force[j].y -= dy * f
      }
    }
    for (const [a, b] of edges) {
      const dx = pos[a].x - pos[b].x
      const dy = pos[a].y - pos[b].y
      const d = Math.sqrt(dx * dx + dy * dy) || 1
      const f = d / ideal
      force[a].x -= dx * f * 0.5
      force[a].y -= dy * f * 0.5
      force[b].x += dx * f * 0.5
      force[b].y += dy * f * 0.5
    }
    for (let i = 0; i < n; i++) {
      force[i].x += (W / 2 - pos[i].x) * 0.02
      force[i].y += (H / 2 - pos[i].y) * 0.03
      const len = Math.sqrt(force[i].x ** 2 + force[i].y ** 2) || 1
      const move = Math.min(len, 30 * cool + 1)
      pos[i].x = Math.min(W - 70, Math.max(70, pos[i].x + (force[i].x / len) * move))
      pos[i].y = Math.min(H - 30, Math.max(30, pos[i].y + (force[i].y / len) * move))
    }
  }
  return new Map(data.nodes.map((node, i) => [node.id, pos[i]]))
}

export function Graph({ selected, onPick, version }: { selected: string | null; onPick: (id: string) => void; version: number }): React.JSX.Element {
  const [data, setData] = useState<GraphData>({ nodes: [], edges: [] })
  useEffect(() => {
    void window.bax.graph().then(setData)
  }, [version])
  const pos = useMemo(() => layout(data), [data])
  const near = useMemo(() => new Set(data.edges.filter((e) => e.includes(selected ?? '')).flat()), [data, selected])

  return (
    <svg className="graph" viewBox={`0 0 ${W} ${H}`} role="group" aria-label="Wissensnetz">
      {data.edges.map(([a, b]) => {
        const p = pos.get(a)!
        const q = pos.get(b)!
        const on = a === selected || b === selected
        return <line key={`${a}|${b}`} x1={p.x} y1={p.y} x2={q.x} y2={q.y} className={on ? 'edge on' : 'edge'} />
      })}
      {data.nodes.map((n) => {
        const p = pos.get(n.id)!
        const on = n.id === selected
        const r = 7 + Math.min(9, n.degree * 1.5)
        return (
          <g key={n.id} className={on ? 'node on' : selected && !near.has(n.id) ? 'node far' : 'node'} transform={`translate(${p.x} ${p.y})`} role="button" tabIndex={0} aria-label={`${n.title}, ${n.type}, ${n.degree} Verbindungen`} onClick={() => onPick(n.id)} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && onPick(n.id)}>
            <circle r={r} fill={TEAM_COLOR[n.team] ?? 'var(--text)'} />
            <text y={r + 15} textAnchor="middle">
              {n.title.length > 26 ? `${n.title.slice(0, 25)}…` : n.title}
            </text>
          </g>
        )
      })}
    </svg>
  )
}
