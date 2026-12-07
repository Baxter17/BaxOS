import { useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import type { GraphData } from '../../shared/types'
import { GraphEngine } from './graph/engine'
import { colorVar, DEFAULTS, groupOf, groups as makeGroups, label, num, visible, type GraphSettings } from './graph/model'
import { Panel } from './graph/Panel'
import { Tip } from './ui'
import './graph.css'
import { IconChevronDown, IconExpand, IconFolderOpen, IconSliders, IconZoomIn, IconZoomOut } from './icons'

export interface GraphHandle {
  focus: (id: string) => void
}

interface Props {
  data: GraphData
  loaded: boolean
  settings: GraphSettings
  onSettings: (s: GraphSettings) => void
  selected: string | null
  onSelect: (id: string | null) => void
  ref?: React.Ref<GraphHandle>
  /** true = Suche oder Filter von außen schränken die Notizen ein. */
  filtered?: boolean
}

/** Ab dieser Zahl an Notizen gilt das Netz nicht mehr als „fast leer“. */
const FEW = 6

export function Graph({ data, loaded, settings, onSettings, selected, onSelect, ref, filtered = false }: Props): React.JSX.Element {
  const stageRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const engineRef = useRef<GraphEngine | null>(null)
  const [busy, setBusy] = useState(false)
  const [hover, setHover] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const pending = useRef<string | null>(null)

  const onSelectRef = useRef(onSelect)
  onSelectRef.current = onSelect

  useEffect(() => {
    const engine = new GraphEngine(canvasRef.current!, {
      onSelect: (id) => onSelectRef.current(id),
      onHover: setHover,
      onBusy: setBusy
    })
    engineRef.current = engine
    return () => {
      engine.destroy()
      engineRef.current = null
    }
  }, [])

  // Legende links, Werkzeugleiste oben und Panel rechts verdecken Teile der Fläche: beim Einpassen aussparen.
  useEffect(() => {
    engineRef.current?.setInsets({ top: 52, right: settings.panelOpen ? 300 : 12, bottom: 12, left: 256 })
  }, [settings.panelOpen])

  const shown = useMemo(() => visible(data, settings), [data, settings.groupBy, settings.showSessions, settings.showSkills, settings.showOrphans, settings.hiddenTeams, settings.hiddenTypes]) // eslint-disable-line react-hooks/exhaustive-deps
  const allGroups = useMemo(() => {
    // Gruppen aus allen Notizen nach den Typ-Filtern, damit ausgeblendete Gruppen in der Legende bleiben.
    const base = visible(data, { ...settings, hiddenTeams: [], hiddenTypes: [], showOrphans: true })
    return makeGroups(base.nodes, settings.groupBy)
  }, [data, settings.groupBy, settings.showSessions, settings.showSkills]) // eslint-disable-line react-hooks/exhaustive-deps
  const hidden = useMemo(() => new Set(settings.groupBy === 'team' ? settings.hiddenTeams : settings.hiddenTypes), [settings.groupBy, settings.hiddenTeams, settings.hiddenTypes])

  useEffect(() => {
    const engine = engineRef.current
    const stage = stageRef.current
    if (!engine || !stage) return
    const cs = getComputedStyle(stage)
    const by = settings.groupBy
    engine.update({
      data: shown,
      settings,
      groupOf: (n) => groupOf(n, by),
      colorOf: (g) => cs.getPropertyValue(colorVar(by, g)).trim() || '#9a9aa3',
      nameOf: (g) => label(by, g)
    })
    if (pending.current) {
      engine.focus(pending.current)
      pending.current = null
    }
  }, [shown, settings])

  useEffect(() => engineRef.current?.setSelected(selected), [selected])

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return null
    return shown.nodes.filter((n) => n.title.toLowerCase().includes(q) || n.id.toLowerCase().includes(q))
  }, [query, shown])
  useEffect(() => engineRef.current?.setMatches(matches ? new Set(matches.map((n) => n.id)) : null), [matches])

  useImperativeHandle(ref, () => ({
    focus: (id) => {
      const engine = engineRef.current
      if (!engine) return
      if (!shown.nodes.some((n) => n.id === id)) {
        // Notiz ist ausgefiltert: Filter lockern, dann springen.
        pending.current = id
        const n = data.nodes.find((x) => x.id === id)
        if (n) onSettings({ ...settings, showSessions: settings.showSessions || n.type === 'session', showSkills: settings.showSkills || n.type === 'skill', showOrphans: true, hiddenTeams: settings.hiddenTeams.filter((t) => t !== n.team), hiddenTypes: settings.hiddenTypes.filter((t) => t !== n.type) })
        return
      }
      engine.focus(id)
    }
  }))

  const set = (patch: Partial<GraphSettings>): void => onSettings({ ...settings, ...patch })
  const toggleGroup = (key: string): void => {
    const field = settings.groupBy === 'team' ? 'hiddenTeams' : 'hiddenTypes'
    const list = settings[field]
    set({ [field]: list.includes(key) ? list.filter((k) => k !== key) : [...list, key] })
  }

  const onKey = (e: React.KeyboardEvent): void => {
    const engine = engineRef.current
    if (!engine || e.target !== e.currentTarget) return
    const step = e.shiftKey ? 160 : 48
    const keys: Record<string, () => void> = {
      ArrowLeft: () => engine.panBy(step, 0),
      ArrowRight: () => engine.panBy(-step, 0),
      ArrowUp: () => engine.panBy(0, step),
      ArrowDown: () => engine.panBy(0, -step),
      '+': () => engine.zoomBy(1.25),
      '=': () => engine.zoomBy(1.25),
      '-': () => engine.zoomBy(0.8),
      '0': () => engine.fit(),
      Escape: () => onSelect(null)
    }
    const fn = keys[e.key]
    if (fn) {
      e.preventDefault()
      fn()
    }
  }

  const total = shown.nodes.length
  const none = loaded && data.nodes.length === 0
  const empty = none && !filtered
  const few = loaded && !filtered && data.nodes.length > 0 && data.nodes.length < FEW
  const filteredAway = loaded && data.nodes.length > 0 && total === 0
  const top = useMemo(
    () =>
      [...shown.nodes]
        .sort((a, b) => b.degree - a.degree)
        .slice(0, 3)
        .map((n) => n.title),
    [shown]
  )
  const groupCount = allGroups.filter((g) => !hidden.has(g.key)).length
  const aria = empty
    ? 'Wissensnetz, noch leer'
    : `Wissensnetz im Layout ${settings.layout === 'netz' ? 'Netz' : 'Regionen'}: ${num(total)} Notizen, ${num(shown.edges.length)} Verbindungen in ${groupCount} Gruppen.${top.length ? ` Am stärksten verbunden: ${top.join(', ')}.` : ''}${hover ? ` Unter dem Zeiger: ${shown.nodes.find((n) => n.id === hover)?.title ?? ''}.` : ''} Die Liste bietet alle Notizen per Tastatur.`

  return (
    <div className="gx" ref={stageRef}>
      <div className="gx-stage" tabIndex={0} role="group" aria-label="Netz. Pfeiltasten verschieben, Plus und Minus zoomen, Null passt ein" onKeyDown={onKey}>
        <canvas ref={canvasRef} className="gx-canvas" role="img" aria-label={aria} />
      </div>

      {!empty && (
        <div className="gx-legend" role="group" aria-label={settings.groupBy === 'team' ? 'Teams' : 'Typen'}>
          <button className="gx-legend-head" aria-expanded={settings.legendOpen} onClick={() => set({ legendOpen: !settings.legendOpen })}>
            <span className="grow">{settings.groupBy === 'team' ? 'Teams' : 'Arten'}</span>
            <span className="gx-num">{num(total)}</span>
            <IconChevronDown size={16} strokeWidth={1.5} aria-hidden="true" className="gx-chevron" />
          </button>
          {settings.legendOpen && allGroups.map((g) => {
            const off = hidden.has(g.key)
            return (
              <button key={g.key} className="gx-legend-row" aria-pressed={!off} onClick={() => toggleGroup(g.key)}>
                <span className={off ? 'gx-dot off' : 'gx-dot'} style={{ '--c': `var(${g.colorVar})` } as React.CSSProperties} aria-hidden="true" />
                <span className="gx-legend-text">
                  <span className="gx-legend-name">{g.name}</span>
                  {g.sub && <span className="gx-legend-sub">{g.sub}</span>}
                </span>
                <span className="gx-num">{num(g.count)}</span>
              </button>
            )
          })}
          {settings.legendOpen && (
            <div className="gx-legend-foot gx-num">
              {num(shown.edges.length)} {shown.edges.length === 1 ? 'Verbindung' : 'Verbindungen'}
            </div>
          )}
        </div>
      )}

      {!empty && (
        <div className="gx-toolbar">
          <div className="segment gx-seg" role="group" aria-label="Layout">
            <button aria-pressed={settings.layout === 'netz'} onClick={() => set({ layout: 'netz' })}>
              Netz
            </button>
            <button aria-pressed={settings.layout === 'regionen'} onClick={() => set({ layout: 'regionen' })}>
              Regionen
            </button>
          </div>
          <div className="gx-tools" role="group" aria-label="Ansicht">
            <Tip text="Verkleinern">
              <button className="gx-icon" onClick={() => engineRef.current?.zoomBy(0.8)} aria-label="Verkleinern">
                <IconZoomOut size={16} strokeWidth={1.5} aria-hidden="true" />
              </button>
            </Tip>
            <Tip text="Vergrößern">
              <button className="gx-icon" onClick={() => engineRef.current?.zoomBy(1.25)} aria-label="Vergrößern">
                <IconZoomIn size={16} strokeWidth={1.5} aria-hidden="true" />
              </button>
            </Tip>
            <Tip text="Einpassen">
              <button className="gx-icon" onClick={() => engineRef.current?.fit()} aria-label="Einpassen">
                <IconExpand size={16} strokeWidth={1.5} aria-hidden="true" />
              </button>
            </Tip>
          </div>
          {!settings.panelOpen && (
            <Tip text="Einstellungen öffnen">
              <button className="gx-icon gx-boxed" onClick={() => set({ panelOpen: true })} aria-label="Einstellungen öffnen" aria-expanded={false}>
                <IconSliders size={16} strokeWidth={1.5} aria-hidden="true" />
              </button>
            </Tip>
          )}
        </div>
      )}

      {!empty && settings.panelOpen && (
        <Panel
          settings={settings}
          onChange={set}
          onReset={() => {
            setQuery('')
            onSettings({ ...DEFAULTS, panelOpen: true })
          }}
          onClose={() => set({ panelOpen: false })}
          query={query}
          onQuery={setQuery}
          onSubmitQuery={() => {
            const first = matches?.slice().sort((a, b) => b.degree - a.degree)[0]
            if (first) {
              onSelect(first.id)
              engineRef.current?.focus(first.id)
            }
          }}
          matchCount={matches ? matches.length : null}
          groups={allGroups}
          hidden={hidden}
          onToggleGroup={toggleGroup}
        />
      )}

      {busy && (
        <div className="gx-busy" role="status">
          Layout wird berechnet
        </div>
      )}

      {empty && (
        <div className="gx-empty">
          <svg className="gx-empty-mark" viewBox="0 0 120 72" aria-hidden="true">
            <line x1="24" y1="44" x2="60" y2="20" />
            <line x1="60" y1="20" x2="96" y2="40" />
            <line x1="24" y1="44" x2="96" y2="40" className="faint" />
            <circle cx="24" cy="44" r="5" style={{ fill: 'var(--graph-team-coding)' }} />
            <circle cx="60" cy="20" r="7" style={{ fill: 'var(--graph-team-content)' }} />
            <circle cx="96" cy="40" r="4" style={{ fill: 'var(--graph-team-design)' }} />
            <circle cx="70" cy="58" r="2.5" className="faint-dot" />
          </svg>
          <h2>Das Gedächtnis ist noch leer</h2>
          <Tip text="Notizen entstehen, wenn Teams aus ihren Sitzungen lernen oder du Notizen mit Verweisen in diesen Ordner legst.">
            <button className="btn" onClick={() => void window.bax.openVault()}>
              <IconFolderOpen size={16} strokeWidth={1.5} aria-hidden="true" />
              Gedächtnis-Ordner öffnen
            </button>
          </Tip>
        </div>
      )}

      {few && (
        <div className="gx-note">
          Erst {num(data.nodes.length)} {data.nodes.length === 1 ? 'Notiz' : 'Notizen'}
        </div>
      )}

      {filteredAway && <div className="gx-note">Alle Notizen sind ausgefiltert. Blende Gruppen in der Legende wieder ein</div>}
      {none && filtered && <div className="gx-note">Keine Notiz passt zu Suche und Filter</div>}
    </div>
  )
}
