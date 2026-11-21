import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Markdown } from './Markdown'
import { X } from 'lucide-react'
import type { GraphData, Note, NoteMeta } from '../../shared/types'
import { Graph, type GraphHandle } from './Graph'
import { colorVar, label, loadSettings, saveSettings, type GraphSettings } from './graph/model'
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
          Vault-Ordner öffnen
        </button>
      </header>
      <div className="mem">
        {view === 'netz' && (
          <section className="mem-graph" aria-label="Netz">
            <Graph ref={graph} data={data} loaded={loaded} settings={settings} onSettings={setSettings} selected={id} onSelect={setId} />
          </section>
        )}
        {view === 'liste' && (
          <section className="mem-list" aria-label="Notizen">
            <input aria-label="Notizen durchsuchen" placeholder="Suchen" value={query} onChange={(e) => setQuery(e.target.value)} />
            <div className="mem-items">
              {notes.map((n) => (
                <button key={n.id} className="mem-item" aria-current={n.id === id} onClick={() => setId(n.id)}>
                  <span className="mem-item-title">
                    <span className="gx-dot" style={{ background: `var(${colorVar('team', n.team)})` }} aria-hidden="true" />
                    {n.title}
                  </span>
                  <small>
                    {label('team', n.team)} · {label('type', n.type)}
                  </small>
                </button>
              ))}
              {notes.length === 0 && <p className="mem-list-empty">{query ? 'Keine Notizen gefunden' : 'Noch keine Notizen'}</p>}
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
                  </span>
                  <button className="gx-icon" onClick={() => setId(null)} aria-label="Notiz schließen" title="Schließen">
                    <X size={16} strokeWidth={1.5} />
                  </button>
                </div>
                <h2 className="mem-detail-title">{note.title}</h2>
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
              <button className="mem-link" onClick={() => onPick(l)} disabled={!known} title={known ? undefined : 'Diese Notiz gibt es noch nicht'}>
                {titles.get(l) ?? l}
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
