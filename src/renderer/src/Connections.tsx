import { useCallback, useEffect, useState } from 'react'
import { TEAMS, type ConnectorInfo, type ImageStatus, type TeamId } from '../../shared/types'
import { PageHeader } from './ui'

export function Connections(): React.JSX.Element {
  const [list, setList] = useState<ConnectorInfo[] | null>(null)
  const [img, setImg] = useState<ImageStatus | null>(null)
  const load = useCallback(() => {
    void window.bax.connectors().then(setList)
    void window.bax.imageStatus().then(setImg)
  }, [])
  useEffect(() => {
    load()
    return window.bax.onImagesChanged(load)
  }, [load])

  return (
    <>
      <PageHeader crumb="Werkzeuge / Verbindungen" title="Verbindungen" />
      <div className="scroll">
        {!list && (
          <p className="muted" role="status">
            Lädt
          </p>
        )}
        {img && !img.secureStorage && (
          <p className="panel empty-card notice" role="alert">
            <span className="dot" aria-hidden="true" style={{ background: 'var(--warn)' }} />
            Auf diesem Rechner ist keine sichere Ablage verfügbar. Zugangsdaten lassen sich deshalb nicht speichern.
          </p>
        )}
        {img && <ImageSettings img={img} onChange={load} />}
        {list?.map((c) => (
          <Connector key={c.id} c={c} onChange={load} />
        ))}
        <p className="muted">Zugangsdaten werden verschlüsselt im Schlüsselbund deines Systems abgelegt und nie wieder angezeigt. Lesende Aktionen laufen direkt, alles andere fragt im Master nach.</p>
      </div>
    </>
  )
}

function Secret({ name, label, set, onChange }: { name: string; label: string; set: boolean; onChange: () => void }): React.JSX.Element {
  const [value, setValue] = useState('')
  const [msg, setMsg] = useState('')
  const [failed, setFailed] = useState(false)
  const store = (v: string): void =>
    void window.bax.setSecret(name, v).then((err) => {
      setMsg(err || (v ? 'Gespeichert' : 'Entfernt'))
      setFailed(!!err)
      if (!err) setValue('')
      onChange()
    })
  const id = `secret-${name}`
  return (
    <form
      className="secret"
      onSubmit={(e) => {
        e.preventDefault()
        if (value.trim()) store(value)
      }}
    >
      <label htmlFor={id}>{label}</label>
      <input id={id} type={/URL/.test(name) ? 'text' : 'password'} autoComplete="off" spellCheck={false} placeholder={set ? 'gespeichert, neuer Wert ersetzt ihn' : 'noch nicht gesetzt'} value={value} onChange={(e) => setValue(e.target.value)} />
      <button className="btn" type="submit" disabled={!value.trim()}>
        Speichern
      </button>
      {set && (
        <button className="btn" type="button" onClick={() => store('')}>
          Entfernen
        </button>
      )}
      <span className={set ? 'chip ok' : 'chip'}>{set ? 'gesetzt' : 'fehlt'}</span>
      {msg && (
        <span className={failed ? 'error-text full' : 'muted'} role={failed ? 'alert' : 'status'}>
          {msg}
        </span>
      )}
    </form>
  )
}

function Connector({ c, onChange }: { c: ConnectorInfo; onChange: () => void }): React.JSX.Element {
  const update = (patch: Parameters<typeof window.bax.updateConnector>[1]): void => void window.bax.updateConnector(c.id, patch).then(onChange)
  const teams = c.teams === 'alle' ? TEAMS.map((t) => t.id) : c.teams
  const toggleTeam = (id: TeamId): void => {
    const next = teams.includes(id) ? teams.filter((t) => t !== id) : [...teams, id]
    update({ teams: next.length === TEAMS.length ? 'alle' : next })
  }
  const state = !c.enabled ? 'aus' : c.ready ? 'aktiv' : 'Zugangsdaten fehlen'
  return (
    <article className="panel card">
      <div className="conn-head">
        <h2 className="grow">{c.label}</h2>
        <span className={c.enabled && c.ready ? 'chip ok' : c.enabled ? 'chip state-wartet' : 'chip'}>{state}</span>
        <button className="switch" role="switch" aria-checked={c.enabled} aria-label={c.label} title={c.enabled ? 'Ausschalten' : 'Einschalten'} onClick={() => update({ enabled: !c.enabled })} />
      </div>
      <p className="card-text">{c.hint}</p>
      {c.secrets.map((s) => (
        <Secret key={s.name} {...s} onChange={onChange} />
      ))}
      <div className="team-checks" role="group" aria-label={`Teams für ${c.label}`}>
        <span className="field-label">Teams</span>
        {TEAMS.map((t) => (
          <button key={t.id} className="pill" aria-pressed={teams.includes(t.id)} onClick={() => toggleTeam(t.id)}>
            {t.name}
          </button>
        ))}
      </div>
    </article>
  )
}

function ImageSettings({ img, onChange }: { img: ImageStatus; onChange: () => void }): React.JSX.Element {
  const [limit, setLimit] = useState(String(img.dailyLimit))
  const set = (patch: Parameters<typeof window.bax.setImageSettings>[0]): void => void window.bax.setImageSettings(patch).then(onChange)
  return (
    <article className="panel card">
      <div className="conn-head">
        <h2 className="grow">Bildgenerierung</h2>
        <span className="muted">
          heute <span className="mono">{img.usedToday}</span> von <span className="mono">{img.dailyLimit}</span>
        </span>
      </div>
      <div className="segment self-start" role="group" aria-label="Anbieter">
        <button aria-pressed={img.provider === 'chatgpt'} onClick={() => set({ provider: 'chatgpt' })}>
          ChatGPT-Abo
        </button>
        <button aria-pressed={img.provider === 'openai'} onClick={() => set({ provider: 'openai' })}>
          OpenAI-API
        </button>
      </div>
      {img.provider === 'chatgpt' ? (
        <>
          <p className="card-text">Nutzt dein ChatGPT-Abo über die Codex-CLI von OpenAI, ohne Kosten pro Bild, aber mit dem Bildkontingent des Abos. Führe einmalig im Terminal „codex login“ mit deinem ChatGPT-Konto aus.</p>
          <div className="secret">
            <span className="field-label">Codex-CLI</span>
            <span className={img.codexInstalled ? 'chip ok' : 'chip state-wartet'}>{img.codexInstalled ? 'gefunden' : 'nicht gefunden'}</span>
          </div>
        </>
      ) : (
        <>
          <p className="card-text">Nutzt die Bild-API von OpenAI (Modell {img.openaiModel}) mit eigenem Schlüssel. Abrechnung pro Bild über dein OpenAI-Konto.</p>
          <Secret name="OPENAI_API_KEY" label="API-Schlüssel" set={img.openaiKey} onChange={onChange} />
        </>
      )}
      <div className="secret">
        <label htmlFor="img-limit">Tageslimit</label>
        <input id="img-limit" className="num" type="number" min={1} max={500} value={limit} onChange={(e) => setLimit(e.target.value)} onBlur={() => Number(limit) > 0 && set({ dailyLimit: Number(limit) })} />
        <span className="muted">Bilder pro Tag</span>
      </div>
      <div className="secret">
        <span className="field-label" id="img-agents">
          Teams
        </span>
        <button className="switch" role="switch" aria-checked={img.agentsMayGenerate} aria-labelledby="img-agents img-agents-text" onClick={() => set({ agentsMayGenerate: !img.agentsMayGenerate })} />
        <span className="muted" id="img-agents-text">
          dürfen selbst Bilder erzeugen
        </span>
      </div>
    </article>
  )
}
