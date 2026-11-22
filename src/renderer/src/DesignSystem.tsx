import { useEffect, useMemo, useState } from 'react'
import { AlertCircle, FileUp, Plus } from 'lucide-react'
import type { ProjectInfo } from '../../shared/types'
import { STATE_LABEL, TOKEN_LABEL, type DesignSystemView, type DesignToken, type ElementSummary, type TokenType } from '../../shared/canvasTypes'
import { toPx } from '../../shared/designCheck'
import { InfoTip } from './ui'

const ORDER: TokenType[] = ['farbe', 'abstand', 'radius', 'schriftgroesse', 'schriftgewicht', 'schrift', 'schatten', 'sonstiges']
const when = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })

function Swatches({ type, tokens }: { type: TokenType; tokens: DesignToken[] }): React.JSX.Element {
  if (type === 'farbe')
    return (
      <div className="ds-colors">
        {tokens.map((t) => (
          <div key={t.name} className="ds-color">
            <span className="ds-chip" style={{ background: t.value }} aria-hidden="true" />
            <span className="ds-name">{t.name}</span>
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
            <span className="ds-name">{t.name}</span>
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
            <span className="ds-name">{t.name}</span>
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
            <span className="ds-name">{t.name}</span>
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
          <span className="ds-name">{t.name}</span>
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
  const importFrom = async (file?: string): Promise<void> => {
    setMsg({ text: 'Wird übernommen' })
    // Aus demselben Projekt schon übernommen: dieses System neu einlesen statt ein zweites anzulegen.
    const existing = file ? undefined : systems.find((x) => x.source?.projectId === project)
    result(await window.bax.designImport({ projectId: file ? undefined : project, file, systemId: existing?.id }), 'Tokens übernommen')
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
                <span className="mono muted">{x.tokens.length}</span>
              </button>
            </li>
          ))}
        </ul>
        {!systems.length && <p className="muted">Noch keins. Übernimm die Tokens aus deinem Projekt.</p>}
        <div className="ds-new">
          <label className="muted" htmlFor="ds-project">
            Aus Projekt übernehmen
          </label>
          <select id="ds-project" value={project} onChange={(e) => setProject(e.target.value)} disabled={!projects.length}>
            {!projects.length && <option value="">Kein Projekt verbunden</option>}
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <div className="cv-row">
            <button className={systems.length ? 'btn' : 'btn primary'} disabled={!project} onClick={() => void importFrom()}>
              <FileUp size={16} strokeWidth={1.5} aria-hidden="true" /> Übernehmen
            </button>
            <button className="btn ghost" onClick={async () => {
              const f = await window.bax.designPickFile()
              if (f) await importFrom(f)
            }}>
              Datei wählen
            </button>
            <InfoTip label="Was übernommen wird" text="BaxOS liest DesignTokens.dart oder tokens.css und schreibt die Datei nie. Ändert sie sich, steht hier ein Hinweis." />
          </div>
          <form
            className="cv-row"
            onSubmit={(e) => {
              e.preventDefault()
              void window.bax.designSave({ name }).then((r) => {
                result(r, 'Angelegt')
                setName('')
              })
            }}
          >
            <input aria-label="Name des neuen Systems" placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} />
            <button className="btn" type="submit" disabled={!name.trim()} aria-label="System anlegen">
              <Plus size={16} strokeWidth={1.5} aria-hidden="true" />
            </button>
          </form>
        </div>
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
                aus <span className="mono">{s.source.path.split(/[\\/]/).slice(-2).join('/')}</span> · {when.format(new Date(s.source.at))}
              </span>
            )}
            <span className="grow" />
            <label className="cv-check">
              <input type="checkbox" checked={!!s.standard} disabled={!s.projectId} onChange={(e) => void window.bax.designSave({ id: s.id, name: s.name, standard: e.target.checked })} />
              Standard fürs Projekt
            </label>
          </div>
          {s.stale && (
            <div className="ds-stale" role="status">
              <AlertCircle size={16} strokeWidth={1.5} aria-hidden="true" />
              <span className="grow">{s.stale === 'geaendert' ? 'Die Datei im Projekt hat sich seit der Übernahme geändert.' : 'Die Datei im Projekt fehlt.'}</span>
              {s.stale === 'geaendert' && (
                <button className="btn" onClick={() => void window.bax.designImport({ file: s.source!.path, systemId: s.id }).then((r) => result(r, 'Neu eingelesen'))}>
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
                    {TOKEN_LABEL[g.type]} <span className="mono muted">{g.list.length}</span>
                  </h3>
                  <Swatches type={g.type} tokens={g.list} />
                </section>
              ))}
            </div>
            <div className="ds-aside">
              <section className="ds-group">
                <h3>Regeln</h3>
                <textarea aria-label="Regeln" rows={6} value={rules} onChange={(e) => setRules(e.target.value)} onBlur={() => rules !== s.rules && void window.bax.designSave({ id: s.id, name: s.name, rules })} />
              </section>
              <section className="ds-group">
                <h3>
                  Komponenten <span className="mono muted">{s.components.length}</span>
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
