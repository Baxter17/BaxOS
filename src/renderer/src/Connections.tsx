import { useEffect, useState } from 'react'
import type { ConnectorInfo } from '../../shared/types'

export function Connections(): React.JSX.Element {
  const [list, setList] = useState<ConnectorInfo[]>([])
  useEffect(() => {
    const load = (): void => void window.bax.connectors().then(setList)
    load()
    window.addEventListener('focus', load)
    return () => window.removeEventListener('focus', load)
  }, [])

  return (
    <>
      <header className="header">
        <div className="grow">
          <div className="crumb">Wissen / Verbindungen</div>
          <h1 className="title">Verbindungen</h1>
        </div>
        <button className="btn" onClick={() => void window.bax.openSettings()}>
          Einstellungen öffnen
        </button>
      </header>
      <div className="scroll">
        {list.map((c) => (
          <article key={c.id} className="panel card">
            <div className="card-head">
              <h2 className="grow">{c.label}</h2>
              <span className={c.enabled ? 'chip state-freigegeben' : 'chip'}>{c.enabled ? 'aktiv' : 'nicht aktiv'}</span>
            </div>
            <p className="card-text">{c.hint}</p>
            <div className="muted">Nutzbar für: {c.teams}. Lesende Aktionen laufen direkt, alles andere fragt im Master nach.</div>
          </article>
        ))}
      </div>
    </>
  )
}
