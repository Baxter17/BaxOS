import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Markdown } from './Markdown'
import { X } from 'lucide-react'
import type { GraphData, Note, NoteMeta } from '../../shared/types'
import { Graph, type GraphHandle } from './Graph'
import { colorVar, filterNotes, isArchived, label, loadSettings, noteDate, saveSettings, TEAM_LABEL, TYPE_LABEL, type GraphSettings } from './graph/model'
import { Tip } from './ui'
import './graph.css'

export function Memory(): React.JSX.Element {
  const [query, setQuery] = useState('')
  const [notes, setNotes] = useState<NoteMeta[]>([])
  const [id, setId] = useState<string | null>(null)
  const [note, setNote] = useState<Note | null>(null)
  const [view, setView] = useState<'netz' | 'liste'>('netz')
  const [data, setData] = useState<GraphData>({ nodes: [], edges: [] })
  const [loaded, setLoaded] = useState(false)
  const [version, setVersion] = useState(0)
  const [settings, setSettingsState] = useState<GraphSettings>(loadSettings)
  const graph = useRef<GraphHandle>(null)
  const [teamFilter, setTeamFilter] = useState('')
  const [typeFilter, setTypeFilter] = useState('')
  const [archive, setArchive] = useState(false)

  const setSettings = useCallback((s: GraphSettings) => {
    setSettingsState(s)
    saveSettings(s)
  }, [])

  const load = useCallback(() => {
    void window.bax.notes(query).then(setNotes)
  }, [query])

  useEffect(() => {
    load()
    return window.bax.onVaultChanged(() => {
      load()
      setVersion((v) => v + 1)
    })
  }, [load])

  useEffect(() => {
    let alive = true
    void window.bax.graph().then((g) => {
      if (!alive) return
      setData(g)
      setLoaded(true)
    })
    return () => {
      alive = false
    }
  }, [version])

  useEffect(() => {
    if (!id) return setNote(null)
    let alive = true
    void window.bax.note(id).then((n) => alive && setNote(n))
    return () => {
      alive = false
    }
  }, [id, version])

  const titles = useMemo(() => new Map(data.nodes.map((n) => [n.id, n.title])), [data])
  // Gleiche Titel bekommen den Dateinamen dazu, damit sie unterscheidbar sind.
  const dupes = useMemo(() => {
    const seen = new Map<string, number>()
    for (const n of data.nodes) seen.set(n.title, (seen.get(n.title) ?? 0) + 1)
    return new Set([...seen].filter(([, c]) => c > 1).map(([t]) => t))
  }, [data])
  const filter = { team: teamFilter, type: typeFilter, archive }
  const archivedCount = useMemo(() => data.nodes.filter(isArchived).length, [data])
  // Die Suche wirkt auch im Netz: es zeigt nur Treffer (Titel, Tags und Text).
  const hits = useMemo(() => (query.trim() ? new Set(notes.map((n) => n.id)) : null), [query, notes])
  const shownData = useMemo((): GraphData => {
    const nodes = filterNotes(data.nodes, filter).filter((n) => !hits || hits.has(n.id))
    const ids = new Set(nodes.map((n) => n.id))
    return { nodes, edges: data.edges.filter(([a, b]) => ids.has(a) && ids.has(b)) }
  }, [data, teamFilter, typeFilter, archive, hits]) // eslint-disable-line react-hooks/exhaustive-deps
  const listNotes = useMemo(() => filterNotes(notes, filter), [notes, teamFilter, typeFilter, archive]) // eslint-disable-line react-hooks/exhaustive-deps
  const teamKeys = useMemo(() => [...new Set(data.nodes.map((n) => n.team))].sort((a, b) => label('team', a).localeCompare(label('team', b), 'de')), [data])
  const typeKeys = useMemo(() => [...new Set(data.nodes.map((n) => n.type))].sort((a, b) => label('type', a).localeCompare(label('type', b), 'de')), [data])
  const filtered = !!(query.trim() || teamFilter || typeFilter)

  /** Aus dem Detailbereich: auswählen und im Netz dorthin springen. */
  const jump = (target: string): void => {
    setId(target)
    if (view === 'netz') graph.current?.focus(target)
  }

  return (
    <>
      <header className="header">
        <div className="grow">
          <div className="crumb">Werkzeuge / Gedächtnis</div>
          <h1 className="title">Gedächtnis</h1>
        </div>
        <div className="segment" role="group" aria-label="Ansicht">
          <button aria-pressed={view === 'netz'} onClick={() => setView('netz')}>
            Karte
          </button>
          <button aria-pressed={view === 'liste'} onClick={() => setView('liste')}>
            Liste
          </button>
        </div>
        <button className="btn" onClick={() => void window.bax.openVault()}>
          Gedächtnis-Ordner öffnen
        </button>
      </header>
      <div className="mem-filter" role="search" aria-label="Notizen filtern">
        <input type="search" className="mem-search" aria-label="Notizen durchsuchen, auch im Netz" placeholder="Suchen" value={query} onChange={(e) => setQuery(e.target.value)} />
        <select aria-label="Team" value={teamFilter} onChange={(e) => setTeamFilter(e.target.value)}>
          <option value="">Alle Teams</option>
          {teamKeys.map((t) => (
            <option key={t} value={t}>
              {TEAM_LABEL[t] ?? label('team', t)}
            </option>
          ))}
        </select>
        <select aria-label="Art" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
          <option value="">Alle Arten</option>
          {typeKeys.map((t) => (
            <option key={t} value={t}>
              {TYPE_LABEL[t] ?? label('type', t)}
            </option>
          ))}
        </select>
        <Tip text="Archivierte Notizen sind zusammengefasst und sonst ausgeblendet.">
          <button className="pill" aria-pressed={archive} onClick={() => setArchive((a) => !a)}>
            Archiv zeigen{archivedCount ? ` (${archivedCount})` : ''}
          </button>
        </Tip>
        {filtered && (
          <>
            <span className="muted mono">
              {view === 'netz' ? shownData.nodes.length : listNotes.length} Treffer
            </span>
            <button
              className="btn ghost"
              onClick={() => {
                setQuery('')
                setTeamFilter('')
                setTypeFilter('')
              }}
            >
              Filter zurücksetzen
            </button>
          </>
        )}
      </div>
      <div className="mem">
        {view === 'netz' && (
          <section className="mem-graph" aria-label="Netz">
            <Graph ref={graph} data={shownData} loaded={loaded} settings={settings} onSettings={setSettings} selected={id} onSelect={setId} filtered={filtered && data.nodes.length > 0} />
          </section>
        )}
        {view === 'liste' && (
          <section className="mem-list" aria-label="Notizen">
            <div className="mem-items">
              {listNotes.map((n) => (
                <button key={n.id} className="mem-item" aria-current={n.id === id} onClick={() => setId(n.id)}>
                  <span className="mem-item-title">
                    <span className="gx-dot" style={{ background: `var(${colorVar('team', n.team)})` }} aria-hidden="true" />
                    {n.title}
                  </span>
                  <small>
                    {label('team', n.team)} · {label('type', n.type)}
                    {noteDate(n) ? ` · ${noteDate(n)}` : ''}
                    {isArchived(n) ? ' · archiviert' : ''}
                  </small>
                  {(dupes.has(n.title) || !noteDate(n)) && <small className="mem-item-path mono">{n.id}</small>}
                </button>
              ))}
              {listNotes.length === 0 && <p className="mem-list-empty">{filtered ? 'Keine Notizen zu Suche und Filter' : 'Noch keine Notizen'}</p>}
            </div>
          </section>
        )}
        {(view === 'liste' || id) && (
          <section className={view === 'netz' ? 'mem-detail side' : 'mem-detail'} aria-label="Notiz" aria-live="polite">
            {!note && <p className="mem-detail-empty">{id ? 'Notiz wird geladen' : 'Wähle eine Notiz'}</p>}
            {note && (
              <>
                <div className="mem-detail-head">
                  <span className="mem-meta">
                    <span className="gx-dot" style={{ background: `var(${colorVar('team', note.team)})` }} aria-hidden="true" />
                    {label('team', note.team)} · {label('type', note.type)}
                    {noteDate(note) ? ` · ${noteDate(note)}` : ''}
                  </span>
                  <Tip text="Schließen">
                    <button className="gx-icon" onClick={() => setId(null)} aria-label="Notiz schließen">
                      <X size={16} strokeWidth={1.5} aria-hidden="true" />
                    </button>
                  </Tip>
                </div>
                <h2 className="mem-detail-title">{note.title}</h2>
                <div className="mem-item-path mono">{note.id}</div>
                <div className="note-md">
                  <Markdown text={note.body.replace(/^#\s+.*\n+/, '').replace(/\[\[([^\]|]+)(?:\|([^\]]*))?\]\]/g, (_m, target: string, label?: string) => label || target).trim()} />
                </div>
                <LinkRow label="Verweist auf" ids={note.links} titles={titles} onPick={jump} />
                <LinkRow label="Verlinkt von" ids={note.backlinks} titles={titles} onPick={jump} />
              </>
            )}
          </section>
        )}
      </div>
    </>
  )
}

function LinkRow({ label: heading, ids, titles, onPick }: { label: string; ids: string[]; titles: Map<string, string>; onPick: (id: string) => void }): React.JSX.Element | null {
  if (!ids.length) return null
  return (
    <div className="mem-links">
      <div className="mem-links-head">
        {heading}
        <span className="gx-num">{ids.length}</span>
      </div>
      <ul>
        {ids.map((l) => {
          const known = titles.has(l)
          return (
            <li key={l}>
              <button className="mem-link" onClick={() => onPick(l)} disabled={!known}>
                {titles.get(l) ?? l}
                {!known && <span className="muted"> · fehlt noch</span>}
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
