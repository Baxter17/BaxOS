import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { addEdge, Background, Controls, Handle, Position, ReactFlow, useEdgesState, useNodesState, type Connection, type Edge, type Node, type NodeProps } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { type LucideIcon } from 'lucide-react'
import { BLOCK_KINDS, TEAMS, type Block, type Card, type ConnectorInfo, type MotionBoard, type MotionNode, type TeamId } from '../../shared/types'
import { BLOCK_LABEL, originLabel } from '../../shared/boardShared'
import { AutoTextarea, CARD_KIND, IconButton, MenuButton, PageHeader, plain, Select, teamName } from './ui'
import { asset, CardMedia, CardPreview, hostOf, Thumb, thumbOf, useDuration } from './boardMedia'
import { placePop } from './tooltip'
import './board.css'
import './motion.css'
import { IconChevronDown, IconDisk, IconDocument, IconGrid, IconLayers, IconPencil, IconPictureAdd, IconPictureOff, IconPlay, IconPlus, IconSearch, IconTick } from './icons'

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
        {k === 'baustein' && <IconLayers size={12} strokeWidth={1.5} aria-hidden="true" />}
        {LABEL[k]}
      </span>
      {k === 'baustein' && <BlockNode data={data} />}
      {k === 'referenz' && <RefNode data={data} />}
      {k === 'prompt' && <AutoTextarea className="nodrag" aria-label="Prompt" rows={3} placeholder="Langsame Fahrt auf die Fassade zu" value={data.text ?? ''} onChange={(e) => data.set({ text: e.target.value })} />}
      {k === 'generierung' && (
        <>
          <Select compact className="nodrag full" label="Art" value={data.art ?? 'bild'} onChange={(v) => data.set({ art: v as 'bild' | 'video' })} options={[{ value: 'bild', label: 'Bild' }, { value: 'video', label: 'Video' }]} />
          <input className="nodrag" aria-label="Format" placeholder="9:16" value={data.format ?? ''} onChange={(e) => data.set({ format: e.target.value })} />
          {data.art === 'video' && <input className="nodrag" aria-label="Dauer in Sekunden" type="number" min={1} max={60} placeholder="Sekunden" value={data.dauer ?? ''} onChange={(e) => data.set({ dauer: Number(e.target.value) || undefined })} />}
        </>
      )}
      {k === 'ergebnis' && (
        <span className="mnode-media mnode-out">
          <Gap icon={IconGrid} text="Erscheint in den Medien" />
        </span>
      )}
      {k !== 'ergebnis' && <Handle type="source" position={Position.Right} />}
    </div>
  )
}
/* ── Vorschau im Knoten und visuelle Auswahl ─────────────────────────────── */

const clock = (s: number): string => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
/** Wonach die Suche in der Auswahl schaut, wie im Board: Titel, Notiz, Schlagwörter, Text, Adresse, Herkunft, dazu die Art. */
const hayOf = (c: Card): string => `${c.title} ${c.note} ${c.tags.join(' ')} ${c.text ?? ''} ${c.url ?? ''} ${c.origin ?? ''} ${CARD_KIND[c.kind]}`.toLowerCase()

/** Leere Fläche in Vorschaugröße: Symbol und ein kurzer Satz. */
function Gap({ icon: Icon, text }: { icon: LucideIcon; text: string }): React.JSX.Element {
  return (
    <span className="mnode-gap">
      <Icon size={16} strokeWidth={1.5} aria-hidden="true" />
      <span>{text}</span>
    </span>
  )
}

/** Länge eines Videos als Abzeichen unten rechts (nur im Knoten). */
function Duration({ card }: { card: Card }): React.JSX.Element | null {
  const d = useDuration(card)
  if (d === undefined) return null
  return (
    <span className="bo-badge at-br">
      <span className="num">{clock(d)}</span>
    </span>
  )
}

/** Video: Vorschaubild oder ohne Vorschaubild das erste Bild der Datei, dazu der Play-Kreis und im Knoten die Dauer. */
function VideoFace({ card, small }: { card: Card; small: boolean }): React.JSX.Element {
  const src = thumbOf(card)
  return (
    <span className="bo-pv bo-pv-video">
      {src ? (
        <img src={asset(src)} alt="" loading="lazy" decoding="async" draggable={false} />
      ) : (
        card.asset && <video className="bo-video" src={`${asset(card.asset)}#t=0.1`} muted playsInline preload="metadata" aria-hidden="true" tabIndex={-1} />
      )}
      <span className="bo-playring" aria-hidden="true">
        <IconPlay size={16} strokeWidth={1.5} fill="currentColor" />
      </span>
      {!small && <Duration card={card} />}
    </span>
  )
}

/**
 * Vorschau einer Karte in fester Größe (Knoten und Auswahl): Bild, Video mit Play, Link mit Vorschaubild und Domain,
 * Text und Artifact als kurzer Auszug. 3D und Artifact ohne Text wie im Board.
 */
function CardFace({ card, small = false }: { card: Card; small?: boolean }): React.JSX.Element {
  const src = thumbOf(card)
  if (card.kind === 'image') return <CardMedia card={card} active={false} />
  if (card.kind === 'video') return <VideoFace card={card} small={small} />
  if (card.kind === 'url') {
    const host = originLabel(card.origin) || hostOf(card.url) || 'Link'
    if (src)
      return (
        <span className="bo-pv">
          <img src={asset(src)} alt="" loading="lazy" decoding="async" draggable={false} />
          <span className="bo-badge at-bl">{host}</span>
        </span>
      )
    return (
      <span className="bo-pv bo-pv-link">
        <span className="bo-link-mark" aria-hidden="true">
          {host.charAt(0).toUpperCase()}
        </span>
        <span className="bo-link-name">{hostOf(card.url) || host}</span>
      </span>
    )
  }
  const excerpt = plain(card.text || card.note || '').trim()
  if (card.kind === 'text' || (card.kind === 'artifact' && !src && excerpt))
    return <span className="bo-pv bo-pv-text">{excerpt ? <span className="bo-text-quote">{excerpt.slice(0, 220)}</span> : <IconDocument size={16} strokeWidth={1.5} aria-hidden="true" />}</span>
  return <CardPreview card={card} mini={small} />
}

/** Baustein: bis zu vier seiner Karten als Mosaik, wie in der Übersicht der Bausteine. */
function Mosaic({ cards }: { cards: Card[] }): React.JSX.Element {
  return (
    <span className={`bo-mosaic n${Math.min(4, Math.max(1, cards.length))}`}>
      {cards.length ? (
        cards.slice(0, 4).map((c) => <Thumb key={c.id} card={c} />)
      ) : (
        <span className="bo-thumb bo-thumb-empty">
          <IconLayers size={16} strokeWidth={1.5} />
        </span>
      )}
    </span>
  )
}

interface PickItem {
  id: string
  title: string
  sub?: string
  face: ReactNode
  /** Suchtext in Kleinbuchstaben. */
  hay: string
}
interface PickText {
  dialog: string
  search: string
  empty: string
  noMatch: string
  clear: string
  /** Trefferzahl für Vorleser: „1 Karte“, „5 Karten“. */
  one: string
  many: string
}

/** Spalten im Raster der Auswahl: Pfeil hoch und runter springen um eine Zeile. */
const COLS = 3
/** Höchstens so viele Kacheln auf einmal; die Suche grenzt ein. */
const MAX_TILES = 60

/**
 * Auswahl mit Vorschaubildern und Suche. Steht fest am Auslöser im Fenster, nicht im Canvas, damit Zoom und Rand
 * sie nicht verzerren oder abschneiden. Tastatur: Tippen sucht, Enter nimmt die markierte Kachel, Pfeil runter geht
 * ins Raster, dort wandern alle Pfeile, Pos1 und Ende springen, Enter oder Leertaste wählen. Esc schließt und gibt den
 * Fokus an den Auslöser zurück, Tab am Ende ebenso. Ein Klick daneben oder Zoomen im Canvas schließt.
 */
function PickPop({ anchor, items, value, text, onPick, onClose }: { anchor: RefObject<HTMLElement | null>; items: PickItem[]; value?: string; text: PickText; onPick: (id: string | undefined) => void; onClose: (restore: boolean) => void }): React.JSX.Element {
  const id = useId()
  const [q, setQ] = useState('')
  const found = useMemo(() => {
    const terms = q.toLowerCase().split(/\s+/).filter(Boolean)
    return items.filter((i) => terms.every((t) => i.hay.includes(t)))
  }, [items, q])
  // Die gewählte Kachel bleibt auch jenseits der Grenze im Raster.
  const list = useMemo(() => {
    const head = found.slice(0, MAX_TILES)
    const chosen = found.findIndex((i) => i.id === value)
    return chosen >= MAX_TILES ? [...head.slice(0, -1), found[chosen]] : head
  }, [found, value])
  const [at, setAt] = useState(() => Math.max(0, list.findIndex((i) => i.id === value)))
  const box = useRef<HTMLDivElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const [style, setStyle] = useState<CSSProperties>({ left: 0, top: 0, opacity: 0 })
  const close = useRef(onClose)
  close.current = onClose

  const place = useCallback(
    (e?: Event) => {
      const a = anchor.current?.getBoundingClientRect()
      const el = box.current
      // Rollen im Raster der Auswahl selbst ändert ihre Lage nicht.
      if (!a || !el || (e?.target instanceof globalThis.Node && el.contains(e.target))) return
      // Natürliche Höhe messen, dann die Grenze gleich wieder setzen (React schreibt einen unveränderten Wert nicht neu).
      el.style.maxHeight = ''
      const p = placePop(a, { width: el.offsetWidth, height: el.scrollHeight }, { width: window.innerWidth, height: window.innerHeight })
      el.style.maxHeight = `${p.maxHeight}px`
      setStyle({ left: p.left, top: p.top, maxHeight: p.maxHeight })
    },
    [anchor]
  )
  useLayoutEffect(() => place(), [place, list.length])
  // Beim Öffnen: Fokus ins Suchfeld, die gewählte Kachel ins Bild.
  const opened = useRef(false)
  useLayoutEffect(() => {
    if (opened.current) return
    opened.current = true
    search.current?.focus({ preventScroll: true })
    document.getElementById(`${id}-${at}`)?.scrollIntoView({ block: 'nearest' })
  }, [id, at])
  useEffect(() => {
    const outside = (e: Event): void => {
      const t = e.target as globalThis.Node
      if (box.current?.contains(t) || anchor.current?.contains(t)) return
      close.current(false)
    }
    // Erfassungsphase: React Flow hält Mausereignisse an Knoten und Fläche an.
    window.addEventListener('mousedown', outside, true)
    window.addEventListener('wheel', outside, true)
    window.addEventListener('resize', place)
    // Rollt ein Vorfahr des Auslösers (etwa beim Fokussieren am Rand des Canvas), wandert die Auswahl mit.
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('mousedown', outside, true)
      window.removeEventListener('wheel', outside, true)
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [anchor, place])

  const focusTile = (i: number): void => {
    if (!list.length) return
    const n = Math.max(0, Math.min(list.length - 1, i))
    setAt(n)
    document.getElementById(`${id}-${n}`)?.focus()
  }
  const onSearchKey = (e: ReactKeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      focusTile(at)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      if (list[at]) onPick(list[at].id)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      onClose(true)
    }
  }
  const onTileKey = (e: ReactKeyboardEvent<HTMLDivElement>, i: number): void => {
    const k = e.key
    const go = (n: number): void => {
      e.preventDefault()
      e.stopPropagation()
      focusTile(n)
    }
    if (k === 'ArrowRight') go(i + 1)
    else if (k === 'ArrowLeft') go(i - 1)
    else if (k === 'ArrowDown') {
      const down = Math.min(i + COLS, list.length - 1)
      go(Math.floor(down / COLS) > Math.floor(i / COLS) ? down : i)
    } else if (k === 'ArrowUp') {
      if (i >= COLS) go(i - COLS)
      else {
        e.preventDefault()
        search.current?.focus()
      }
    } else if (k === 'Home') go(0)
    else if (k === 'End') go(list.length - 1)
    else if (k === 'Enter' || k === ' ') {
      e.preventDefault()
      onPick(list[i].id)
    } else if (k === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      onClose(true)
    } else if ((k.length === 1 || k === 'Backspace') && !e.ctrlKey && !e.metaKey && !e.altKey) search.current?.focus()
  }
  // Tab wandert im Feld; am Ende (mit Umschalt am Anfang) schließt es, dann hat der Auslöser den Fokus.
  const onBoxKey = (e: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (e.key !== 'Tab' || !box.current) return
    const stops = [...box.current.querySelectorAll<HTMLElement>('input, [role="option"][tabindex="0"], button')]
    const i = stops.indexOf(document.activeElement as HTMLElement)
    if ((e.shiftKey && i <= 0) || (!e.shiftKey && i === stops.length - 1)) {
      e.preventDefault()
      onClose(true)
    }
  }

  return createPortal(
    <div
      ref={box}
      className="menu pop picker mpick nokey"
      role="dialog"
      aria-label={text.dialog}
      style={style}
      onKeyDown={onBoxKey}
      // Ein Klick auf Fläche oder Kachel nimmt dem Suchfeld (oder der Kachel) den Fokus nicht weg.
      onMouseDown={(e) => !(e.target as HTMLElement).closest('input') && e.preventDefault()}
    >
      <div className="picker-search">
        <IconSearch size={16} strokeWidth={1.5} aria-hidden="true" />
        <input
          ref={search}
          aria-label={text.search}
          aria-controls={list.length ? id : undefined}
          placeholder={text.search}
          value={q}
          onChange={(e) => {
            setQ(e.target.value)
            setAt(0)
          }}
          onKeyDown={onSearchKey}
        />
      </div>
      {/* Trefferzahl für Vorleser, steht von Anfang an, damit Änderungen angesagt werden. */}
      <span className="sr-only" role="status">
        {q ? (found.length === 0 ? text.noMatch : found.length === 1 ? text.one : `${found.length} ${text.many}`) : ''}
      </span>
      {list.length === 0 && <div className="menu-empty mpick-empty">{items.length ? text.noMatch : text.empty}</div>}
      {list.length > 0 && (
        <div className="mpick-grid" id={id} role="listbox" aria-label={text.dialog}>
          {list.map((it, i) => (
            <div
              key={it.id}
              id={`${id}-${i}`}
              role="option"
              aria-selected={it.id === value}
              aria-label={it.sub ? `${it.title}, ${it.sub}` : it.title}
              tabIndex={i === at ? 0 : -1}
              className={i === at ? 'mpick-tile active' : 'mpick-tile'}
              onFocus={() => setAt(i)}
              onClick={() => onPick(it.id)}
              onKeyDown={(e) => onTileKey(e, i)}
            >
              <span className="mpick-media">
                {it.face}
                {it.id === value && (
                  <span className="mpick-check" aria-hidden="true">
                    <IconTick size={16} strokeWidth={1.5} />
                  </span>
                )}
              </span>
              <span className="mpick-title">{it.title}</span>
              {it.sub && <span className="mpick-sub">{it.sub}</span>}
            </div>
          ))}
        </div>
      )}
      {(value || found.length > list.length) && (
        <div className="picker-foot mpick-foot">
          {found.length > list.length && (
            <span className="mpick-more">
              <span className="num">{list.length}</span> von <span className="num">{found.length}</span>, die Suche grenzt ein
            </span>
          )}
          {value && (
            <button type="button" className="btn ghost compact" onClick={() => onPick(undefined)}>
              {text.clear}
            </button>
          )}
        </div>
      )}
    </div>,
    document.body
  )
}

/** Auslöser im Knoten: Vorschau in fester Größe, darunter der Titel. Klick, Enter oder Leertaste öffnen die Auswahl. */
function NodePick({ state, face, title, meta, label, items, value, text, onPick }: { state: 'filled' | 'empty' | 'missing'; face: ReactNode; title: string; meta?: string; label: string; items: PickItem[]; value?: string; text: PickText; onPick: (id: string | undefined) => void }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const btn = useRef<HTMLButtonElement>(null)
  const close = (restore: boolean): void => {
    setOpen(false)
    if (restore) btn.current?.focus({ preventScroll: true })
  }
  return (
    <>
      <button ref={btn} type="button" className={`mnode-pick nodrag nokey ${state}`} aria-haspopup="dialog" aria-expanded={open} aria-label={label} onClick={() => setOpen((o) => !o)}>
        <span className="mnode-media">{face}</span>
        <span className="mnode-cap">
          <span className="mnode-cap-text">
            <span className="mnode-title">{title}</span>
            {meta && <span className="mnode-meta">{meta}</span>}
          </span>
          <IconChevronDown size={16} strokeWidth={1.5} aria-hidden="true" />
        </span>
      </button>
      {open && (
        <PickPop
          anchor={btn}
          items={items}
          value={value}
          text={text}
          onClose={close}
          onPick={(id) => {
            close(true)
            if (id !== value) onPick(id)
          }}
        />
      )}
    </>
  )
}

const CARD_TEXT: PickText = { dialog: 'Karte aus dem Board wählen', search: 'Karten suchen', empty: 'Das Board ist noch leer', noMatch: 'Keine Karte passt', clear: 'Ohne Karte', one: '1 Karte', many: 'Karten' }
const BLOCK_TEXT: PickText = { dialog: 'Baustein der Marke wählen', search: 'Bausteine suchen', empty: 'Noch keine Bausteine im Board', noMatch: 'Kein Baustein passt', clear: 'Ohne Baustein', one: '1 Baustein', many: 'Bausteine' }

/** Eingang „Referenz“: die gewählte Karte als Vorschau, ihr Titel darunter. */
function RefNode({ data }: { data: Data }): React.JSX.Element {
  const card = data.cardId ? data.cards.find((c) => c.id === data.cardId) : undefined
  const missing = !!data.cardId && !card
  const items = useMemo(() => data.cards.map((c): PickItem => ({ id: c.id, title: c.title || CARD_KIND[c.kind], face: <CardFace card={c} small />, hay: hayOf(c) })), [data.cards])
  const name = card ? card.title || CARD_KIND[card.kind] : ''
  return (
    <NodePick
      state={card ? 'filled' : missing ? 'missing' : 'empty'}
      face={card ? <CardFace card={card} /> : missing ? <Gap icon={IconPictureOff} text="Nicht mehr im Board" /> : <Gap icon={IconPictureAdd} text="Noch keine Karte" />}
      title={card ? name : missing ? 'Andere Karte wählen' : 'Karte wählen'}
      label={card ? `Referenz: ${name}, ${CARD_KIND[card.kind]}. Andere Karte wählen` : missing ? 'Karte nicht mehr im Board. Andere Karte wählen' : 'Karte aus dem Board wählen'}
      items={items}
      value={data.cardId}
      text={CARD_TEXT}
      onPick={(id) => data.set({ cardId: id })}
    />
  )
}

/** Eingang „Baustein der Marke“: Figur, Bewegung oder Stil als Mosaik seiner Karten, Name und Art darunter. */
function BlockNode({ data }: { data: Data }): React.JSX.Element {
  const b = data.blocks.find((x) => x.id === data.blockId)
  const missing = !!data.blockId && !b
  const items = useMemo(() => {
    const cardsOf = (x: Block): Card[] => x.cards.map((cid) => data.cards.find((c) => c.id === cid)).filter((c): c is Card => !!c)
    const usable = data.blocks.filter((x) => !x.draft)
    return BLOCK_KINDS.flatMap((k) => usable.filter((x) => x.kind === k)).map((x): PickItem => ({ id: x.id, title: x.name, sub: BLOCK_LABEL[x.kind], face: <Mosaic cards={cardsOf(x)} />, hay: `${x.name} ${BLOCK_LABEL[x.kind]} ${x.purpose} ${x.usage}`.toLowerCase() }))
  }, [data.blocks, data.cards])
  const shown = (b?.cards ?? []).map((id) => data.cards.find((c) => c.id === id)).filter((c): c is Card => !!c)
  return (
    <NodePick
      state={b ? 'filled' : missing ? 'missing' : 'empty'}
      face={b ? <Mosaic cards={shown} /> : missing ? <Gap icon={IconPictureOff} text="Nicht mehr im Board" /> : <Gap icon={IconLayers} text={items.length ? 'Noch kein Baustein' : 'Noch keine Bausteine im Board'} />}
      title={b ? b.name : missing ? 'Anderen Baustein wählen' : 'Baustein wählen'}
      meta={b ? `${BLOCK_LABEL[b.kind]}${b.usage ? ` · ${b.usage}` : ''}` : undefined}
      label={b ? `Baustein: ${b.name}, ${BLOCK_LABEL[b.kind]}. Anderen Baustein wählen` : missing ? 'Baustein nicht mehr im Board. Anderen Baustein wählen' : 'Baustein wählen'}
      items={items}
      value={data.blockId}
      text={BLOCK_TEXT}
      onPick={(id) => data.set({ blockId: id })}
    />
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
          <IconButton icon={IconPencil} label="Board umbenennen" aria-pressed={renaming} onMouseDown={(e) => renaming && e.preventDefault()} onClick={() => setRenaming((r) => !r)} />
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
            <IconPlus size={16} strokeWidth={1.5} aria-hidden="true" />
            Neues Board
          </button>
        </div>
        <div className="group">
          <MenuButton text="Element" label="Element hinzufügen" icon={IconPlus} items={(['baustein', 'referenz', 'prompt', 'generierung', 'ergebnis'] as const).map((t) => ({ id: t, label: LABEL[t] }))} onSelect={(t) => add(t as MotionNode['type'])} />
        </div>
        <span className="grow" />
        <div className="group">
          <button className="btn" onClick={() => void save().then(() => setMsg({ text: 'Gespeichert' }))}>
            <IconDisk size={16} strokeWidth={1.5} aria-hidden="true" />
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
            <IconPlay size={16} strokeWidth={1.5} aria-hidden="true" />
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
