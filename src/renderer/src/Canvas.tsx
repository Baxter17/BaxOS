import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Background, Controls, NodeResizer, ReactFlow, type Node, type NodeChangeset, type NodeProps, type ReactFlowInstance } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { MessageSquarePlus, MousePointer2, Palette, Plus, Redo2, Undo2 } from 'lucide-react'
import type { Card, TeamId } from '../../shared/types'
import { STATE_LABEL, type CanvasElement, type CanvasState, type DesignSystemView, type ElementPatch, type ElementSummary } from '../../shared/canvasTypes'
import { offSystem, tokenCss } from '../../shared/designCheck'
import type { PickInfo } from '../../shared/frameMessages'
import { ElementFrame, type FrameMode } from './canvas/Frame'
import { TEMPLATES } from './canvas/edit'
import { CanvasPanel } from './CanvasPanel'
import { DesignSystemPage } from './DesignSystem'
import { IconButton, InfoTip, MenuButton, Select } from './ui'
import './canvas.css'

/** Höhe des Kopfs über jedem Element. */
export const HEAD = 28

interface Snap {
  html: string
  css: string
  w: number
  h: number
}
interface Step {
  id: string
  before: Snap
  after: Snap
  label: string
  /** Eingefügtes Element: Rückgängig entfernt es wieder. */
  created?: boolean
}

export interface Pick {
  id: string
  path: number[]
  info?: PickInfo
}

type NodeData = {
  el: ElementSummary
  vars: string
  off: number
  mode: FrameMode
  interactive: boolean
  sel: number[] | null
  onPick: (id: string, path: number[] | null, info?: PickInfo, silent?: boolean) => void
  onPoint: (id: string, x: number, y: number) => void
  onResize: (id: string, x: number, y: number, w: number, h: number) => void
  onOpen: (id: string) => void
  onEnter: (id: string) => void
  onLeave: () => void
  onUndo: (redo: boolean) => void
  onBlocked: (count: number) => void
}

function StateMark({ state }: { state: ElementSummary['state'] }): React.JSX.Element {
  return <span className={`cv-state cv-state-${state}`}>{STATE_LABEL[state]}</span>
}

function ElementNode({ data, selected }: NodeProps<Node<NodeData>>): React.JSX.Element {
  const e = data.el
  const v = e.version
  const live = data.interactive
  return (
    <div className={selected ? 'cv-node sel' : 'cv-node'}>
      <NodeResizer isVisible={selected} minWidth={40} minHeight={40 + HEAD} lineClassName="cv-resize-line" handleClassName="cv-resize-handle" onResizeEnd={(_ev, p) => data.onResize(e.id, p.x, p.y, p.width, p.height - HEAD)} />
      <div className="cv-head cv-drag">
        <span className="cv-name">{e.name}</span>
        {live && (
          <button type="button" className="btn cv-done" onClick={data.onLeave} title="Esc">
            Fertig
          </button>
        )}
        {data.off > 0 && (
          <span className="cv-off" aria-label={`${data.off} Werte außerhalb des Systems`}>
            {data.off} außerhalb
          </span>
        )}
        {e.pins.filter((x) => !x.done).length > 0 && <span className="cv-pins-count num">{e.pins.filter((x) => !x.done).length} Notiz</span>}
        <StateMark state={e.state} />
      </div>
      <div className="cv-body" style={{ width: v.w, height: v.h }}>
        <ElementFrame
          title={e.name}
          html={v.html}
          css={v.css}
          vars={data.vars}
          mode={live ? data.mode : 'view'}
          sel={live ? data.sel : null}
          w={v.w}
          h={v.h}
          onPick={(path, info, silent) => data.onPick(e.id, path, info, silent)}
          onPoint={(x, y) => data.onPoint(e.id, x, y)}
          onBlocked={data.onBlocked}
          onEscape={data.onLeave}
          onUndo={data.onUndo}
        />
        {!live && <div className="cv-cover cv-drag" aria-hidden="true" onDoubleClick={() => data.onEnter(e.id)} />}
        {e.pins.map((p, i) =>
          p.done ? null : (
            <span key={p.id} className="cv-pin" style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%` }} title={p.text}>
              {i + 1}
            </span>
          )
        )}
      </div>
    </div>
  )
}

const nodeTypes = { element: ElementNode }

export function CanvasView({ reveal, cards, onOpenCard, onOpenTeam }: { reveal?: { id: string; at: number }; cards: Card[]; onOpenCard: (id: string) => void; onOpenTeam?: (team: TeamId, chatId?: string) => void }): React.JSX.Element {
  const [st, setSt] = useState<CanvasState | null>(null)
  const [systems, setSystems] = useState<DesignSystemView[]>([])
  const [pageId, setPageId] = useState<string>('')
  const [nodes, setNodes] = useState<Node<NodeData>[]>([])
  const [selected, setSelected] = useState<string[]>([])
  const [full, setFull] = useState<CanvasElement | null>(null)
  const [pick, setPick] = useState<Pick | null>(null)
  // Wie bei Figma: ein Klick wählt das Element (verschieben, Größe), ein Doppelklick geht hinein, Esc oder „Fertig“ kommt wieder heraus.
  const [entered, setEntered] = useState<string | null>(null)
  const [mode, setMode] = useState<'edit' | 'pin'>('edit')
  const [point, setPoint] = useState<{ id: string; x: number; y: number } | null>(null)
  const [showSystem, setShowSystem] = useState(false)
  const [hint, setHint] = useState('')
  const [blocked, setBlocked] = useState(0)
  // Kurze Meldungen verschwinden nach ein paar Sekunden.
  useEffect(() => {
    if (!hint) return
    const t = setTimeout(() => setHint(''), 4000)
    return () => clearTimeout(t)
  }, [hint])
  const undo = useRef<Step[]>([])
  const redo = useRef<Step[]>([])
  const [, bump] = useState(0)
  const flow = useRef<ReactFlowInstance<Node<NodeData>, never> | null>(null)
  const panelRef = useRef<HTMLDivElement>(null)

  // React Flow misst Knoten mit ResizeObserver; ändert sich dabei die Breite der Fläche (Seitenfeld, Rollbalken),
  // meldet Chromium „ResizeObserver loop completed“. Das ist harmlos (die Messung folgt im nächsten Bild) und wird
  // nur hier, nur mit genau diesem Text, nicht als Fehler gemeldet.
  useEffect(() => {
    const onErr = (e: ErrorEvent): void => {
      if (typeof e.message === 'string' && e.message.startsWith('ResizeObserver loop')) {
        e.preventDefault()
        e.stopImmediatePropagation()
      }
    }
    window.addEventListener('error', onErr)
    return () => window.removeEventListener('error', onErr)
  }, [])

  const load = useCallback(() => {
    void window.bax.canvasState().then(setSt)
    void window.bax.designSystems().then(setSystems)
  }, [])
  useEffect(() => {
    load()
    return window.bax.onCanvasChanged(load)
  }, [load])
  // Erste Seite wählen; gibt es keine, eine anlegen.
  useEffect(() => {
    if (!st) return
    if (!st.pages.length) {
      void window.bax.canvasAddPage('Entwürfe').then(load)
      return
    }
    if (!st.pages.some((p) => p.id === pageId)) setPageId(st.pages[0].id)
  }, [st, pageId, load])
  // Sprung aus dem Master: Seite des Elements, Element wählen und ins Bild holen.
  useEffect(() => {
    if (!reveal || !st) return
    const e = st.elements.find((x) => x.id === reveal.id)
    if (!e) return
    setShowSystem(false)
    setPageId(e.pageId)
    setSelected([e.id])
    setTimeout(() => {
      flow.current?.fitView({ nodes: [{ id: e.id }], padding: 0.3, maxZoom: 1, duration: 0 })
    }, 120)
  }, [reveal, st])

  const page = st?.pages.find((p) => p.id === pageId)
  const systemOf = useCallback((systemId?: string) => systems.find((s) => s.id === (systemId ?? page?.systemId)) ?? null, [systems, page])
  const onPage = useMemo(() => (st?.elements ?? []).filter((e) => e.pageId === pageId), [st, pageId])

  // Ausgewähltes Element vollständig laden (mit Fassungen).
  const one = selected.length === 1 ? selected[0] : null
  const version = onPage.find((e) => e.id === one)?.version.n
  useEffect(() => {
    if (!one) {
      setFull(null)
      return
    }
    void window.bax.canvasElement(one).then(setFull)
  }, [one, version, st])
  useEffect(() => {
    if (entered && entered !== one) setEntered(null)
    if (pick && pick.id !== one) setPick(null)
    if (point && point.id !== one) setPoint(null)
  }, [one, pick, point])

  const snap = (e: ElementSummary | CanvasElement): Snap => ('version' in e ? { html: e.version.html, css: e.version.css, w: e.version.w, h: e.version.h } : { html: e.versions[e.versions.length - 1].html, css: e.versions[e.versions.length - 1].css, w: e.w, h: e.h })

  /** Handänderung mit Rückgängig. */
  const change = useCallback(
    async (id: string, patch: ElementPatch, label: string): Promise<string> => {
      const before = st?.elements.find((e) => e.id === id)
      const r = await window.bax.canvasUpdate(id, { ...patch, label })
      if (typeof r === 'string') {
        setHint(r)
        return r
      }
      if (before && (patch.html !== undefined || patch.css !== undefined || patch.w !== undefined || patch.h !== undefined)) {
        const after = snap(r)
        const b = snap(before)
        if (JSON.stringify(after) !== JSON.stringify(b)) {
          undo.current.push({ id, before: b, after, label })
          undo.current = undo.current.slice(-50)
          redo.current = []
          bump((n) => n + 1)
        }
      }
      setHint('')
      return ''
    },
    [st]
  )
  const step = async (from: React.MutableRefObject<Step[]>, to: React.MutableRefObject<Step[]>, back: boolean): Promise<void> => {
    const s = from.current.pop()
    if (!s) return
    if (s.created) {
      if (back) {
        await window.bax.canvasRemove(s.id)
        setSelected([])
        setHint(`Rückgängig: ${s.label}`)
      }
      bump((n) => n + 1)
      return
    }
    const target = back ? s.before : s.after
    await window.bax.canvasUpdate(s.id, { ...target, label: back ? 'Rückgängig' : 'Wiederholt' })
    to.current.push(s)
    bump((n) => n + 1)
    setHint(`${back ? 'Rückgängig' : 'Wiederholt'}: ${s.label}`)
  }

  // Tastenkürzel wie in Figma: Strg+Z, Strg+Y / Strg+Umschalt+Z, Strg+C, Strg+X, Strg+V, Strg+D. In Eingabefeldern bleibt es beim normalen Verhalten.
  const clip = useRef<string[]>([])
  const keys = useRef<(e: KeyboardEvent) => void>(() => undefined)
  keys.current = (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || showSystem) return
    const t = e.target as HTMLElement | null
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return
    const k = e.key.toLowerCase()
    const paste = async (ids: string[]): Promise<void> => {
      const made: string[] = []
      for (const id of ids) {
        const src = await window.bax.canvasElement(id)
        if (!src || !pageId) continue
        const v = src.versions[src.versions.length - 1]
        const r = await window.bax.canvasAdd(pageId, { name: `${src.name.replace(/ · Kopie$/, '')} · Kopie`.slice(0, 80), html: v.html, css: v.css, w: v.w, h: v.h, x: src.x + 48, y: src.y + 48 })
        if (typeof r === 'string') setHint(r)
        else {
          made.push(r.id)
          undo.current.push({ id: r.id, before: { html: '', css: '', w: 0, h: 0 }, after: { html: '', css: '', w: 0, h: 0 }, label: 'Element eingefügt', created: true })
          undo.current = undo.current.slice(-50)
          redo.current = []
        }
      }
      if (made.length) {
        setSelected(made)
        bump((n) => n + 1)
      }
    }
    if (k === 'z' && !e.shiftKey) {
      e.preventDefault()
      void step(undo, redo, true)
    } else if (k === 'y' || (k === 'z' && e.shiftKey)) {
      e.preventDefault()
      void step(redo, undo, false)
    } else if (k === 'c' && selected.length) {
      e.preventDefault()
      clip.current = [...selected]
      setHint(`${selected.length === 1 ? 'Element' : `${selected.length} Elemente`} kopiert. Strg+V fügt ein.`)
    } else if (k === 'v' && clip.current.length) {
      e.preventDefault()
      void paste(clip.current)
    } else if (k === 'd' && selected.length) {
      e.preventDefault()
      void paste(selected)
    } else if (k === 'a') {
      e.preventDefault()
      setSelected(onPage.map((x) => x.id))
    }
  }
  useEffect(() => {
    const h = (e: KeyboardEvent): void => keys.current(e)
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [])

  const onPick = useCallback((id: string, path: number[] | null, info?: PickInfo, silent?: boolean) => {
    if (!path) return silent ? undefined : setPick(null)
    setPick({ id, path, info })
    if (!silent) setTimeout(() => panelRef.current?.querySelector<HTMLElement>('#cv-part')?.scrollIntoView({ block: 'nearest' }), 30)
  }, [])
  const onPoint = useCallback((id: string, x: number, y: number) => {
    setPoint({ id, x, y })
    setTimeout(() => panelRef.current?.querySelector<HTMLInputElement>('#cv-pin-text')?.focus(), 30)
  }, [])
  const onResize = useCallback(
    (id: string, x: number, y: number, w: number, h: number) => {
      void change(id, { x, y, w, h }, 'Größe geändert')
    },
    [change]
  )
  const onOpen = useCallback((id: string) => {
    setSelected([id])
    setTimeout(() => panelRef.current?.querySelector<HTMLElement>('h2')?.focus(), 30)
  }, [])
  const onEnter = useCallback((id: string) => {
    setSelected([id])
    setEntered(id)
  }, [])
  const onLeave = useCallback(() => {
    setEntered(null)
    setPick(null)
    setPoint(null)
  }, [])
  const doUndo = useRef<(again: boolean) => void>(() => undefined)
  doUndo.current = (again) => void (again ? step(redo, undo, false) : step(undo, redo, true))
  const onUndo = useCallback((again: boolean) => doUndo.current(again), [])
  const onBlocked = useCallback((n: number) => setBlocked((b) => Math.max(b, n)), [])

  // Knoten aus dem Stand bauen; Lage und Auswahl bleiben beim Ziehen lokal.
  useEffect(() => {
    setNodes(
      onPage.map((e) => {
        const sys = systemOf(e.systemId)
        const tokens = sys?.tokens ?? []
        return {
          id: e.id,
          type: 'element',
          position: { x: e.x, y: e.y },
          dragHandle: '.cv-drag',
          selected: selected.includes(e.id),
          ariaLabel: `${e.name}, ${STATE_LABEL[e.state]}`,
          style: { width: e.version.w, height: e.version.h + HEAD },
          data: { el: e, vars: tokenCss(tokens), off: e.note.startsWith('Aus Claude:') ? 0 : offSystem(e.version.html, e.version.css, tokens).length, mode, interactive: entered === e.id, sel: pick?.id === e.id ? pick.path : null, onPick, onPoint, onResize, onOpen, onEnter, onLeave, onUndo, onBlocked }
        }
      })
    )
  }, [onPage, systemOf, selected, mode, pick, entered, onPick, onPoint, onResize, onOpen, onEnter, onLeave, onUndo, onBlocked])

  const moved = useRef(new Map<string, { x: number; y: number }>())
  const saveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const onNodesChange = (set: NodeChangeset<Node<NodeData>>): void => {
    const changes = set.toArray()
    setNodes(set.applyTo(nodes))
    let sel = false
    for (const c of changes) {
      if (c.type === 'position' && c.position && !c.dragging) moved.current.set(c.id, c.position)
      if (c.type === 'select') sel = true
    }
    if (sel) {
      setSelected((cur) => {
        const next = new Set(cur)
        for (const c of changes) if (c.type === 'select') c.selected ? next.add(c.id) : next.delete(c.id)
        return [...next]
      })
    }
    // Lage speichern (auch nach Pfeiltasten), gebündelt.
    if (moved.current.size) {
      clearTimeout(saveTimer.current)
      saveTimer.current = setTimeout(() => {
        for (const [id, p] of moved.current) {
          const e = onPage.find((x) => x.id === id)
          if (e && (Math.round(p.x) !== e.x || Math.round(p.y) !== e.y)) void window.bax.canvasUpdate(id, { x: p.x, y: p.y })
        }
        moved.current.clear()
      }, 350)
    }
  }

  const addElement = async (tpl: string): Promise<void> => {
    const t = TEMPLATES.find((x) => x.id === tpl)
    if (!t || !pageId) return
    const right = onPage.reduce((m, e) => Math.max(m, e.x + e.version.w), 0)
    const r = await window.bax.canvasAdd(pageId, { name: t.label, html: t.html, css: t.css, w: t.w, h: t.h, x: onPage.length ? right + 48 : 0, y: 0 })
    if (typeof r === 'string') return setHint(r)
    setSelected([r.id])
    setTimeout(() => flow.current?.fitView({ nodes: [{ id: r.id }], padding: 0.4, maxZoom: 1, duration: 0 }), 150)
  }
  const addPage = async (): Promise<void> => {
    const r = await window.bax.canvasAddPage(`Seite ${(st?.pages.length ?? 0) + 1}`)
    if (typeof r !== 'string') setPageId(r.id)
  }

  const selectedEls = onPage.filter((e) => selected.includes(e.id))

  return (
    <div className="cv">
      <div className="cv-bar view-bar" aria-label="Canvas">
        <div className="group">
          <Select label="Canvas-Seite" value={pageId} onChange={setPageId} disabled={showSystem} className="cv-page-select" options={(st?.pages ?? []).map((p) => ({ value: p.id, label: p.name }))} />
          <IconButton icon={Plus} label="Neue Seite" onClick={() => void addPage()} disabled={showSystem} />
        </div>
        <div className="group">
          <MenuButton text="Neues Element" label="Neues Element" icon={Plus} disabled={showSystem} items={TEMPLATES.map((t) => ({ id: t.id, label: t.label }))} onSelect={(id) => void addElement(id)} />
          {!showSystem && (
            <div className="segment" role="group" aria-label="Werkzeug">
              <button aria-pressed={mode === 'edit'} aria-label="Anpassen" onClick={() => setMode('edit')}>
                <MousePointer2 size={16} strokeWidth={1.5} aria-hidden="true" />
                <span className="cv-seg-label">Anpassen</span>
              </button>
              <button aria-pressed={mode === 'pin'} aria-label="Notiz anheften" onClick={() => setMode('pin')}>
                <MessageSquarePlus size={16} strokeWidth={1.5} aria-hidden="true" />
                <span className="cv-seg-label">Notiz anheften</span>
              </button>
            </div>
          )}
        </div>
        <div className="group">
          <IconButton icon={Undo2} label="Rückgängig" onClick={() => void step(undo, redo, true)} disabled={!undo.current.length || showSystem} />
          <IconButton icon={Redo2} label="Wiederholen" onClick={() => void step(redo, undo, false)} disabled={!redo.current.length || showSystem} />
          <InfoTip label="So geht der Canvas" text="Ein Klick wählt ein Element: Ziehen verschiebt, die Ecken ändern die Größe. Ein Doppelklick geht hinein, dann wählt ein Klick einen Teil zum Anpassen. Esc, „Fertig“ oder ein Klick daneben geht wieder heraus. Mit dem Mausrad zoomst du, der Knopf links unten zeigt alles." />
        </div>
        <span className="grow" />
        <button
          className="btn"
          aria-label="Design-System"
          aria-pressed={showSystem}
          onClick={() => {
            if (!showSystem) void window.bax.designSystems().then(setSystems)
            setShowSystem((x) => !x)
          }}
        >
          <Palette size={16} strokeWidth={1.5} aria-hidden="true" />
          <span className="btn-text">Design-System</span>
        </button>
      </div>
      {(hint || blocked > 0) && (
        <div className={blocked > 0 ? 'statusline warn cv-hint' : 'cv-hint muted'} role="status">
          {blocked > 0 && <span className="dot" aria-hidden="true" />}
          <span className="statusline-text">{[blocked > 0 ? `${blocked === 1 ? 'Ein Ladeversuch' : `${blocked} Ladeversuche`} im Element abgewiesen.` : '', hint].filter(Boolean).join(' ')}</span>
          {blocked > 0 && <InfoTip label="Hinweis zu abgewiesenen Ladeversuchen" side="bottom" text="Das Element wollte Inhalte oder Skripte von außen laden. Der Canvas lässt das nicht zu, damit nichts dein System erreicht." />}
        </div>
      )}
      {showSystem ? (
        <DesignSystemPage systems={systems} elements={st?.elements ?? []} onOpenElement={(id) => {
          const e = st?.elements.find((x) => x.id === id)
          if (!e) return
          setShowSystem(false)
          setPageId(e.pageId)
          setSelected([id])
        }} />
      ) : (
        <div className="cv-main">
          <div
            className="cv-stage"
            onKeyDown={(k) => {
              // Enter auf einem Element öffnet das Seitenfeld, Esc hebt die Auswahl auf.
              const node = (k.target as HTMLElement).closest?.('.react-flow__node') as HTMLElement | null
              if (k.key === 'Enter' && node?.dataset.id) onOpen(node.dataset.id)
              if (k.key === 'Escape') {
                if (entered) onLeave()
                else setSelected([])
              }
            }}
          >
            {st && onPage.length === 0 && (
              <div className="cv-empty panel">
                <p>Die Seite ist leer.</p>
                <button className="btn" onClick={() => void addElement('knopf')}>
                  Knopf anlegen
                </button>
              </div>
            )}
            <ReactFlow
              key={pageId}
              nodes={nodes}
              edges={[]}
              nodeTypes={nodeTypes}
              onNodesChange={onNodesChange}
              onInit={(i) => {
                flow.current = i
              }}
              onPaneClick={() => {
                setSelected([])
                onLeave()
              }}
              className="dark"
              fitView
              fitViewOptions={{ padding: 0.15, maxZoom: 1 }}
              minZoom={0.02}
              maxZoom={2}
              deleteKeyCode={null}
              selectionKeyCode="Shift"
              multiSelectionKeyCode={['Meta', 'Control']}
              proOptions={{ hideAttribution: true }}
              nodesConnectable={false}
            >
              <Background gap={24} size={1} color="rgba(242,242,243,0.08)" />
              <Controls showInteractive={false} position="bottom-left" />
            </ReactFlow>
          </div>
          <div className="cv-side" ref={panelRef}>
            <CanvasPanel
              page={page}
              pageElements={onPage}
              els={selectedEls}
              full={full}
              system={full ? systemOf(full.systemId) : null}
              systems={systems}
              pick={pick && pick.id === full?.id ? pick : null}
              point={point && point.id === full?.id ? point : null}
              cards={cards}
              onChange={change}
              onClearPick={() => setPick(null)}
              onClearPoint={() => setPoint(null)}
              onSelect={(id) => setSelected([id])}
              onOpenCard={onOpenCard}
              onOpenTeam={onOpenTeam}
              onMode={setMode}
            />
          </div>
        </div>
      )}
    </div>
  )
}
