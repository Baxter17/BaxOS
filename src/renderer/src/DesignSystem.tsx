import { useEffect, useMemo, useState } from 'react'
import type { ProjectInfo } from '../../shared/types'
import { STATE_LABEL, TOKEN_LABEL, type DesignSystemView, type DesignToken, type ElementSummary, type TokenType } from '../../shared/canvasTypes'
import { toPx } from '../../shared/designCheck'
import { AutoTextarea, InfoTip, niceDate, Select, Switch } from './ui'
import { IconDocUp, IconDocZip, IconFolderOpen, IconPlus } from './icons'

const ORDER: TokenType[] = ['farbe', 'abstand', 'radius', 'schriftgroesse', 'schriftgewicht', 'schrift', 'schatten', 'sonstiges']

function Swatches({ type, tokens }: { type: TokenType; tokens: DesignToken[] }): React.JSX.Element {
  if (type === 'farbe')
    return (
      <div className="ds-colors">
        {tokens.map((t) => (
          <div key={t.name} className="ds-color">
            <span className="ds-chip" style={{ background: t.value }} aria-hidden="true" />
            <span className="ds-name" title={t.usage ? `${t.name}: ${t.usage}` : t.name}>{t.name}</span>
            <span className="ds-val mono">{t.value}</span>
          </div>
        ))}
      </div>
    )
  if (type === 'abstand')
    return (
      <div className="ds-rows">
        {tokens.map((t) => (
          <div key={t.name} className="ds-row">
            <span className="ds-name" title={t.usage ? `${t.name}: ${t.usage}` : t.name}>{t.name}</span>
            <span className="ds-bar" style={{ width: Math.min(240, Math.max(2, toPx(t.value) ?? 0)) }} aria-hidden="true" />
            <span className="ds-val mono">{t.value}</span>
          </div>
        ))}
      </div>
    )
  if (type === 'radius')
    return (
      <div className="ds-colors">
        {tokens.map((t) => (
          <div key={t.name} className="ds-color">
            <span className="ds-radius" style={{ borderRadius: t.value }} aria-hidden="true" />
            <span className="ds-name" title={t.usage ? `${t.name}: ${t.usage}` : t.name}>{t.name}</span>
            <span className="ds-val mono">{t.value}</span>
          </div>
        ))}
      </div>
    )
  if (type === 'schriftgroesse' || type === 'schriftgewicht' || type === 'schrift')
    return (
      <div className="ds-rows">
        {tokens.map((t) => (
          <div key={t.name} className="ds-row">
            <span className="ds-name" title={t.usage ? `${t.name}: ${t.usage}` : t.name}>{t.name}</span>
            <span className="ds-sample" style={type === 'schriftgroesse' ? { fontSize: Math.min(40, toPx(t.value) ?? 13) } : type === 'schriftgewicht' ? { fontWeight: Number(t.value) || 400 } : { fontFamily: t.value }}>
              Miete eingegangen
            </span>
            <span className="ds-val mono">{t.value}</span>
          </div>
        ))}
      </div>
    )
  return (
    <div className="ds-rows">
      {tokens.map((t) => (
        <div key={t.name} className="ds-row">
          <span className="ds-name" title={t.usage ? `${t.name}: ${t.usage}` : t.name}>{t.name}</span>
          <span className="ds-val mono grow">{t.value}</span>
        </div>
      ))}
    </div>
  )
}

export function DesignSystemPage({ systems, elements, onOpenElement }: { systems: DesignSystemView[]; elements: ElementSummary[]; onOpenElement: (id: string) => void }): React.JSX.Element {
  const [id, setId] = useState('')
  const [projects, setProjects] = useState<ProjectInfo[]>([])
  const [project, setProject] = useState('')
  const [candidates, setCandidates] = useState<{ file: string; rel: string }[] | null>(null)
  const [rel, setRel] = useState('')
  const [over, setOver] = useState(false)
  const [name, setName] = useState('')
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null)
  const [rules, setRules] = useState('')
  useEffect(() => {
    void window.bax.projects().then((p) => {
      setProjects(p)
      if (p[0]) setProject(p[0].id)
    })
  }, [])
  useEffect(() => {
    if (!project) return
    let live = true
    setCandidates(null)
    void window.bax.designCandidates(project).then((c) => {
      if (!live) return
      setCandidates(c)
      setRel(c[0]?.rel ?? '')
    })
    return () => {
      live = false
    }
  }, [project])
  useEffect(() => {
    if (!systems.some((s) => s.id === id) && systems[0]) setId(systems[0].id)
  }, [systems, id])
  const s = systems.find((x) => x.id === id) ?? null
  useEffect(() => setRules(s?.rules ?? ''), [s?.id, s?.rules])
  const groups = useMemo(() => ORDER.map((t) => ({ type: t, list: (s?.tokens ?? []).filter((x) => x.type === t) })).filter((g) => g.list.length), [s])

  const result = (r: unknown, ok: string): void => {
    if (typeof r === 'string') setMsg({ text: r, error: true })
    else {
      setMsg({ text: ok })
      if (r && typeof r === 'object' && 'id' in r) setId(String((r as { id: string }).id))
    }
  }
  /** Schon aus derselben Datei übernommen: dieses System neu einlesen statt ein zweites anzulegen. */
  const sameSource = (file?: string): string | undefined => (file ? systems.find((x) => x.source?.path === file)?.id : undefined)
  const importFromProject = async (): Promise<void> => {
    setMsg({ text: 'Wird übernommen' })
    const file = candidates?.find((c) => c.rel === rel)?.file
    result(await window.bax.designImport({ projectId: project, rel, systemId: sameSource(file) }), 'Tokens übernommen')
  }
  const importFrom = async (file: string): Promise<void> => {
    setMsg({ text: 'Wird übernommen' })
    result(await window.bax.designImport({ file, systemId: sameSource(file) }), 'Tokens übernommen')
  }
  const importDropped = async (f: File): Promise<void> => {
    setMsg({ text: 'Wird übernommen' })
    result(await window.bax.designImportDropped(f), 'Tokens übernommen')
  }

  return (
    <div className="ds">
      <aside className="ds-side panel" aria-label="Design-Systeme">
        <h2>Design-Systeme</h2>
        <ul className="ds-list">
          {systems.map((x) => (
            <li key={x.id}>
              <button className="ds-item" aria-current={x.id === id} onClick={() => setId(x.id)}>
                <span className="grow">{x.name}</span>
                {x.standard && <span className="muted">Standard</span>}
                <span className="count quiet">{x.tokens.length}</span>
              </button>
            </li>
          ))}
        </ul>
        {!systems.length && <p className="muted">Noch keins. Übernimm die Tokens aus deinem Projekt oder einem Claude-Design-System.</p>}
        <div className="ds-new" role="group" aria-labelledby="ds-from">
          <h3 id="ds-from" className="ds-sub">
            Aus Projekt
            <InfoTip label="Was übernommen wird" text="BaxOS sucht im Projekt nach Token-Dateien (DesignTokens.dart, theme.dart, tokens.css, tokens.json …) und schreibt sie nie. Ändert sich die Datei, steht hier ein Hinweis." />
          </h3>
          <Select id="ds-project" label="Projekt" compact className="full" value={project} onChange={setProject} disabled={!projects.length} placeholder="Kein Projekt verbunden" options={projects.map((p) => ({ value: p.id, label: p.name }))} />
          {candidates && candidates.length > 1 && <Select id="ds-file" label="Datei" compact className="full" value={rel} onChange={setRel} options={candidates.map((c) => ({ value: c.rel, label: c.rel }))} />}
          {candidates && candidates.length === 0 && project && <p className="muted ds-hint">Keine Token-Datei im Projekt gefunden.</p>}
          <button className={systems.length ? 'btn compact block' : 'btn primary compact block'} disabled={!project || !candidates?.length} onClick={() => void importFromProject()}>
            <IconDocUp size={16} strokeWidth={1.5} aria-hidden="true" />
            Tokens übernehmen
          </button>
        </div>
        <div
          className={`ds-new ds-drop${over ? ' over' : ''}`}
          role="group"
          aria-labelledby="ds-claude"
          onDragOver={(e) => {
            if (!e.dataTransfer.types.includes('Files')) return
            e.preventDefault()
            e.dataTransfer.dropEffect = 'copy'
            setOver(true)
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false)
          }}
          onDrop={(e) => {
            e.preventDefault()
            setOver(false)
            const f = e.dataTransfer.files[0]
            if (f) void importDropped(f)
          }}
        >
          <h3 id="ds-claude" className="ds-sub">
            Claude-Design-System oder Datei
            <InfoTip
              label="Claude-Design-System übernehmen"
              text="Lade das Design-System auf claude.ai herunter, als ZIP, als Ordner oder nur seine tokens.json, und zieh es hierher. Übernommen werden Farben (erstes Thema), Abstände, Rundungen, Schriften und Schatten, die Hinweise zu jedem Token und die README als Regeln. Auch DesignTokens.dart, tokens.css und tokens.json im W3C-Format gehen."
            />
          </h3>
          <p className="ds-drop-hint">
            <IconDocZip size={16} strokeWidth={1.5} aria-hidden="true" />
            ZIP, Ordner oder Datei hierher ziehen
          </p>
          <button
            className="btn compact block"
            onClick={async () => {
              const f = await window.bax.designPickFile()
              if (f) await importFrom(f)
            }}
          >
            <IconFolderOpen size={16} strokeWidth={1.5} aria-hidden="true" />
            Datei wählen
          </button>
        </div>
        <form
          className="ds-new"
          aria-labelledby="ds-neu"
          onSubmit={(e) => {
            e.preventDefault()
            if (!name.trim()) return
            void window.bax.designSave({ name }).then((r) => {
              result(r, 'Angelegt')
              setName('')
            })
          }}
        >
          <h3 id="ds-neu" className="ds-sub">
            Neu
          </h3>
          <input className="ds-name-input" aria-label="Name des neuen Systems" placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} />
          <button className="btn compact block" type="submit" disabled={!name.trim()}>
            <IconPlus size={16} strokeWidth={1.5} aria-hidden="true" />
            System anlegen
          </button>
        </form>
        {msg && (
          <p className={msg.error ? 'error-text' : 'muted'} role={msg.error ? 'alert' : 'status'}>
            {msg.text}
          </p>
        )}
      </aside>
      {s ? (
        <section className="ds-main" aria-label={s.name}>
          <div className="ds-head">
            <h2>{s.name}</h2>
            {s.source && (
              <span className="muted">
                {s.source.kind === 'claude' ? 'Claude-Design-System, ' : ''}aus <span className="code">{s.source.path.split(/[\\/]/).slice(-2).join('/')}</span> · {niceDate(s.source.at, true)}
              </span>
            )}
            <span className="grow" />
            <Switch checked={!!s.standard} disabled={!s.projectId} onChange={(on) => void window.bax.designSave({ id: s.id, name: s.name, standard: on })}>
              Standard fürs Projekt
            </Switch>
          </div>
          {s.stale && (
            <div className="statusline warn ds-stale" role="status">
              <span className="dot" aria-hidden="true" />
              <span className="statusline-text">{s.stale === 'geaendert' ? 'Die Quelldatei hat sich seit der Übernahme geändert.' : 'Die Quelldatei fehlt.'}</span>
              {s.stale === 'geaendert' && (
                <button className="btn compact" onClick={() => void window.bax.designImport({ file: s.source!.path, systemId: s.id }).then((r) => result(r, 'Neu eingelesen'))}>
                  Neu einlesen
                </button>
              )}
            </div>
          )}
          <div className="ds-cols">
            <div className="ds-tokens">
              {groups.length === 0 && <p className="panel empty-card">Noch keine Tokens.</p>}
              {groups.map((g) => (
                <section key={g.type} className="ds-group">
                  <h3>
                    {TOKEN_LABEL[g.type]} <span className="count quiet">{g.list.length}</span>
                  </h3>
                  <Swatches type={g.type} tokens={g.list} />
                </section>
              ))}
            </div>
            <div className="ds-aside">
              <section className="ds-group">
                <h3>Regeln</h3>
                <AutoTextarea aria-label="Regeln" rows={4} value={rules} onChange={(e) => setRules(e.target.value)} onBlur={() => rules !== s.rules && void window.bax.designSave({ id: s.id, name: s.name, rules })} />
              </section>
              <section className="ds-group">
                <h3>
                  Komponenten <span className="count quiet">{s.components.length}</span>
                </h3>
                {s.components.length === 0 ? (
                  <p className="muted">Freigegebene Elemente werden Komponenten, wenn du sie im Seitenfeld als Teil des Systems markierst.</p>
                ) : (
                  <ul className="cv-list">
                    {s.components.map((c) => {
                      const e = elements.find((x) => x.id === c.id)
                      return (
                        <li key={c.id}>
                          <button className="cv-link" onClick={() => onOpenElement(c.id)}>
                            {c.name}
                          </button>
                          {e && <span className={`cv-state cv-state-${e.state}`}>{STATE_LABEL[e.state]}</span>}
                        </li>
                      )
                    })}
                  </ul>
                )}
              </section>
            </div>
          </div>
        </section>
      ) : (
        <section className="ds-main">
          <p className="panel empty-card">Leg ein Design-System an oder übernimm es aus deinem Projekt.</p>
        </section>
      )}
    </div>
  )
}
