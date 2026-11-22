import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { addEdge, Background, Controls, Handle, Position, ReactFlow, useEdgesState, useNodesState, type Connection, type Edge, type Node, type NodeProps } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { Layers, Pencil, Play, Plus, Save } from 'lucide-react'
import { BLOCK_KINDS, TEAMS, type Block, type Card, type ConnectorInfo, type MotionBoard, type MotionNode, type TeamId } from '../../shared/types'
import { BLOCK_LABEL } from '../../shared/boardShared'
import { AutoTextarea, IconButton, MenuButton, PageHeader, Select, teamName } from './ui'
import { Thumb } from './boardMedia'
import './board.css'

type Data = MotionNode['data'] & { kind: MotionNode['type']; cards: Card[]; blocks: Block[]; set: (patch: MotionNode['data']) => void }
const LABEL: Record<MotionNode['type'], string> = { referenz: 'Referenz', prompt: 'Prompt', generierung: 'Generierung', ergebnis: 'Ergebnis', baustein: 'Baustein der Marke' }
const newId = (): string => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

function Box({ data }: NodeProps<Node<Data>>): React.JSX.Element {
  const k = data.kind
  return (
    <div className={`mnode mnode-${k}`}>
      {k !== 'referenz' && k !== 'prompt' && k !== 'baustein' && <Handle type="target" position={Position.Left} />}
      {k === 'prompt' && <Handle type="target" position={Position.Left} />}
      <span className={k === 'baustein' ? 'chip bo-chip-block' : 'chip'}>
        {k === 'baustein' && <Layers size={12} strokeWidth={1.5} aria-hidden="true" />}
        {LABEL[k]}
      </span>
      {k === 'baustein' && <BlockNode data={data} />}
      {k === 'referenz' && (
        <Select compact className="nodrag full" label="Karte aus dem Board" value={data.cardId ?? ''} onChange={(v) => data.set({ cardId: v })} options={[{ value: '', label: 'Karte wählen' }, ...data.cards.map((c) => ({ value: c.id, label: c.title }))]} />
      )}
      {k === 'prompt' && <AutoTextarea className="nodrag" aria-label="Prompt" rows={3} placeholder="Langsame Fahrt auf die Fassade zu" value={data.text ?? ''} onChange={(e) => data.set({ text: e.target.value })} />}
      {k === 'generierung' && (
        <>
          <Select compact className="nodrag full" label="Art" value={data.art ?? 'bild'} onChange={(v) => data.set({ art: v as 'bild' | 'video' })} options={[{ value: 'bild', label: 'Bild' }, { value: 'video', label: 'Video' }]} />
          <input className="nodrag" aria-label="Format" placeholder="9:16" value={data.format ?? ''} onChange={(e) => data.set({ format: e.target.value })} />
          {data.art === 'video' && <input className="nodrag" aria-label="Dauer in Sekunden" type="number" min={1} max={60} placeholder="Sekunden" value={data.dauer ?? ''} onChange={(e) => data.set({ dauer: Number(e.target.value) || undefined })} />}
        </>
      )}
      {k === 'ergebnis' && <span className="muted">Karte im Board</span>}
      {k !== 'ergebnis' && <Handle type="source" position={Position.Right} />}
    </div>
  )
}
/** Eingang „Baustein der Marke“: Figur, Bewegung oder Stil mit Vorschau. */
function BlockNode({ data }: { data: Data }): React.JSX.Element {
  const b = data.blocks.find((x) => x.id === data.blockId)
  const shown = (b?.cards ?? []).map((id) => data.cards.find((c) => c.id === id)).filter((c): c is Card => !!c).slice(0, 3)
  const usable = data.blocks.filter((x) => !x.draft)
  return (
    <>
      <Select
        compact
        className="nodrag full"
        label="Baustein wählen"
        value={data.blockId ?? ''}
        onChange={(v) => data.set({ blockId: v || undefined })}
        options={[{ value: '', label: usable.length ? 'Baustein wählen' : 'Noch keine Bausteine' }, ...BLOCK_KINDS.flatMap((k) => usable.filter((x) => x.kind === k).map((x, i) => ({ value: x.id, label: x.name, group: i === 0 ? BLOCK_LABEL[k] : undefined })))]}
      />
      {b && (
        <>
          {shown.length > 0 && (
            <span className="mnode-thumbs">
              {shown.map((c) => (
                <Thumb key={c.id} card={c} />
              ))}
            </span>
          )}
          <span className="muted mnode-sub">
            {BLOCK_LABEL[b.kind]}
            {b.usage ? ` · ${b.usage}` : ''}
          </span>
        </>
      )}
      {data.blockId && !b && <span className="error-text">Nicht mehr im Board</span>}
    </>
  )
}
const nodeTypes = { box: Box }

const starter = (): MotionBoard => ({
  id: newId(),
  name: 'Neues Motion-Board',
  nodes: [
    { id: 'r', type: 'referenz', x: 0, y: 0, data: {} },
    { id: 'p', type: 'prompt', x: 260, y: 0, data: {} },
    { id: 'g', type: 'generierung', x: 560, y: 0, data: { art: 'bild' } },
    { id: 'e', type: 'ergebnis', x: 840, y: 20, data: {} }
  ],
  edges: [
    { id: 'r-p', source: 'r', target: 'p' },
    { id: 'p-g', source: 'p', target: 'g' },
    { id: 'g-e', source: 'g', target: 'e' }
  ]
})

export function Motion({ onOpenTeam, onOpenConnections }: { onOpenTeam: (team: TeamId) => void; onOpenConnections: () => void }): React.JSX.Element {
  const [service, setService] = useState<ConnectorInfo | null | undefined>(undefined)
  const [renaming, setRenaming] = useState(false)
  const [boards, setBoards] = useState<MotionBoard[]>([])
  const [id, setId] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [cards, setCards] = useState<Card[]>([])
  const [team, setTeam] = useState<TeamId>('marketing')
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null)
  const [running, setRunning] = useState(false)
  const [nodes, setNodes, onNodesChange] = useNodesState<Node<Data>>([])
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([])

  const patch = useCallback((nodeId: string, p: MotionNode['data']) => setNodes((ns) => ns.map((n) => (n.id === nodeId ? { ...n, data: { ...n.data, ...p } } : n))), [setNodes])
  const blocksRef = useRef<Block[]>([])
  const toFlow = useCallback((n: MotionNode, cs: Card[]): Node<Data> => ({ id: n.id, type: 'box', position: { x: n.x, y: n.y }, data: { ...n.data, kind: n.type, cards: cs, blocks: blocksRef.current, set: (p) => patch(n.id, p) } }), [patch])

  const show = useCallback(
    (b: MotionBoard, cs: Card[]) => {
      setId(b.id)
      setName(b.name)
      setNodes(b.nodes.map((n) => toFlow(n, cs)))
      setEdges(b.edges.map((e) => ({ ...e })))
      setMsg(null)
    },
    [setNodes, setEdges, toFlow]
  )

  useEffect(() => void window.bax.connectors().then((c) => setService(c.find((x) => x.id === 'motion') ?? null)), [])
  // Der Dienst muss an, eingerichtet und für das gewählte Team freigegeben sein.
  const serviceReady = !!service && service.enabled && service.ready && (service.teams === 'alle' || service.teams.includes(team))
  const serviceText = !service
    ? ''
    : !service.enabled || !service.ready
      ? 'Für Motion fehlt noch ein Dienst für Bild und Video.'
      : `Der Dienst ist für das ${teamName(team)}-Team nicht freigegeben.`

  useEffect(() => {
    void Promise.all([window.bax.motion(), window.bax.cards('', ''), window.bax.blocks()]).then(([bs, cs, bl]) => {
      blocksRef.current = bl
      setCards(cs)
      const list = bs.length ? bs : [starter()]
      setBoards(list)
      show(list[0], cs)
    })
  }, [show])

  const current = useMemo((): MotionBoard | null => {
    if (!id) return null
    return {
      id,
      name: name.trim() || 'Motion-Board',
      nodes: nodes.map((n) => {
        const { kind, cards: _c, blocks: _b, set: _s, ...data } = n.data
        return { id: n.id, type: kind, x: Math.round(n.position.x), y: Math.round(n.position.y), data }
      }),
      edges: edges.map((e) => ({ id: e.id, source: e.source, target: e.target }))
    }
  }, [id, name, nodes, edges])

  const save = async (): Promise<MotionBoard | null> => {
    if (!current) return null
    await window.bax.saveMotion(current)
    setBoards((bs) => (bs.some((b) => b.id === current.id) ? bs.map((b) => (b.id === current.id ? current : b)) : [...bs, current]))
    return current
  }
  const add = (type: MotionNode['type']): void => {
    const n: MotionNode = { id: newId(), type, x: 80 + nodes.length * 30, y: 220 + (nodes.length % 4) * 30, data: type === 'generierung' ? { art: 'bild' } : {} }
    setNodes((ns) => [...ns, toFlow(n, cards)])
  }
  const onConnect = useCallback((c: Connection) => setEdges((es) => addEdge({ ...c, id: newId() }, es)), [setEdges])

  return (
    <>
      <PageHeader crumb="Werkzeuge / Motion" title="Motion" />
      <div className="motion-bar view-bar">
        <div className="group">
          {renaming ? (
            <input
              className="motion-name"
              aria-label="Name des Boards"
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              onBlur={() => setRenaming(false)}
              onKeyDown={(e) => (e.key === 'Enter' || e.key === 'Escape') && setRenaming(false)}
            />
          ) : (
            <Select className="motion-name" label="Board wählen" value={id ?? ''} onChange={(v) => void save().then(() => show(boards.find((b) => b.id === v)!, cards))} options={boards.map((b) => ({ value: b.id, label: b.id === id ? name || b.name : b.name }))} />
          )}
          <IconButton icon={Pencil} label="Board umbenennen" aria-pressed={renaming} onMouseDown={(e) => renaming && e.preventDefault()} onClick={() => setRenaming((r) => !r)} />
          <button
            className="btn ghost"
            onClick={() =>
              void save().then(() => {
                const b = starter()
                setBoards((bs) => [...bs, b])
                show(b, cards)
              })
            }
          >
            <Plus size={16} strokeWidth={1.5} aria-hidden="true" />
            Neues Board
          </button>
        </div>
        <div className="group">
          <MenuButton text="Element" label="Element hinzufügen" icon={Plus} items={(['baustein', 'referenz', 'prompt', 'generierung', 'ergebnis'] as const).map((t) => ({ id: t, label: LABEL[t] }))} onSelect={(t) => add(t as MotionNode['type'])} />
        </div>
        <span className="grow" />
        <div className="group">
          <button className="btn" onClick={() => void save().then(() => setMsg({ text: 'Gespeichert' }))}>
            <Save size={16} strokeWidth={1.5} aria-hidden="true" />
            Speichern
          </button>
          <Select label="Team für die Ausführung" value={team} onChange={(v) => setTeam(v as TeamId)} options={TEAMS.filter((t) => t.id !== 'coding').map((t) => ({ value: t.id, label: t.name, lead: <span className="dot" aria-hidden="true" style={{ background: `var(${t.colorVar})` }} /> }))} />
          <button
            className="btn primary"
            disabled={running || !serviceReady}
            onClick={() => {
              setRunning(true)
              void save()
                .then((b) => b && window.bax.runMotion(b.id, team).then((err) => (err ? setMsg({ text: err, error: true }) : onOpenTeam(team))))
                .finally(() => setRunning(false))
            }}
          >
            <Play size={16} strokeWidth={1.5} aria-hidden="true" />
            {running ? 'Startet' : 'Ausführen'}
          </button>
        </div>
      </div>
      {service !== undefined && !serviceReady && (
        <div className="statusline warn motion-note" role="note">
          <span className="dot" aria-hidden="true" />
          <span className="statusline-text">{serviceText}</span>
          <button className="btn compact" onClick={onOpenConnections}>
            Zu Verbindungen
          </button>
        </div>
      )}
      {msg && (
        <div className={msg.error ? 'error-text' : 'muted'} role={msg.error ? 'alert' : 'status'}>
          {msg.text}
        </div>
      )}
      <div className="panel motion-canvas">
        <ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} onNodesChange={onNodesChange} onEdgesChange={onEdgesChange} onConnect={onConnect} className="dark" fitView fitViewOptions={{ padding: 0.12, minZoom: 0.8, maxZoom: 1 }} minZoom={0.4} proOptions={{ hideAttribution: true }} deleteKeyCode={['Backspace', 'Delete']}>
          <Background gap={24} />
          <Controls showInteractive={false} />
        </ReactFlow>
      </div>
    </>
  )
}
