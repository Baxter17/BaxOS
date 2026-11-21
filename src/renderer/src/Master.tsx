import { useCallback, useEffect, useState } from 'react'
import { TEAMS, type AttentionItem, type AttentionKind, type TeamId } from '../../shared/types'

const KIND: Record<AttentionKind, string> = { rueckfrage: 'Rückfrage', eskalation: 'Entscheidung', budget: 'Budget', freigabe: 'Freigabe', fehler: 'Fehler' }
const time = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })

export function Master({ onOpenTeam }: { onOpenTeam: (team: TeamId) => void }): React.JSX.Element {
  const [items, setItems] = useState<AttentionItem[]>([])
  const load = useCallback(() => void window.bax.attention().then(setItems), [])

  useEffect(() => {
    load()
    return window.bax.onAttention(load)
  }, [load])

  const open = items.filter((i) => !i.resolved)
  const done = items.filter((i) => i.resolved).slice(0, 10)
  const team = (id: TeamId) => TEAMS.find((t) => t.id === id)!

  return (
    <>
      <header className="header">
        <div className="grow">
          <div className="crumb">Master</div>
          <h1 className="title">Braucht deine Aufmerksamkeit</h1>
        </div>
      </header>
      <div className="scroll">
        {open.length === 0 && <p className="panel empty-card">Nichts offen. Der Master meldet sich, sobald ein Team eine Entscheidung, Freigabe oder Antwort von dir braucht.</p>}
        {open.map((i) => (
          <article key={i.id} className="panel card">
            <div className="card-head">
              <span className="badge" aria-hidden="true" style={{ background: `var(${team(i.team).colorVar})` }}>
                {team(i.team).name[0]}
              </span>
              <h2 className="grow">{i.title}</h2>
              <span className="chip">{KIND[i.kind]}</span>
            </div>
            <p className="card-text">{i.detail}</p>
            <div className="card-actions">
              {i.actions.map((a) => (
                <button key={a.id} className={a.primary ? 'btn primary' : 'btn'} onClick={() => void window.bax.resolveAttention(i.id, a.id)}>
                  {a.label}
                </button>
              ))}
              <button className="btn" onClick={() => onOpenTeam(i.team)}>
                Zum {team(i.team).name}-Chat
              </button>
            </div>
            <div className="muted">{time.format(new Date(i.at))}</div>
          </article>
        ))}
        {done.length > 0 && (
          <section className="panel card">
            <h2>Zuletzt erledigt</h2>
            {done.map((i) => (
              <div key={i.id} className="done-row">
                <span className="grow">
                  {team(i.team).name} · {i.title}
                </span>
                <span className="muted">{i.actions.find((a) => a.id === i.resolved)?.label ?? i.resolved}</span>
              </div>
            ))}
          </section>
        )}
      </div>
    </>
  )
}
