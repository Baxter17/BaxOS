import { useCallback, useEffect, useState } from 'react'
import type { AttentionItem, AttentionKind, TeamId } from '../../shared/types'
import { PageHeader, teamColor, teamName } from './ui'

export const KIND: Record<AttentionKind, string> = { rueckfrage: 'Rückfrage', eskalation: 'Entscheidung', budget: 'Budget', freigabe: 'Freigabe', fehler: 'Fehler' }
const time = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
const clock = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' })

/** Offene Master-Einträge, live aus dem Main-Prozess. */
export function useAttention(): { items: AttentionItem[] | null; reload: () => void } {
  const [items, setItems] = useState<AttentionItem[] | null>(null)
  const reload = useCallback(() => void window.bax.attention().then(setItems), [])
  useEffect(() => {
    reload()
    return window.bax.onAttention(reload)
  }, [reload])
  return { items, reload }
}

/** Ein offener Punkt mit seinen Aktionen. Der Akzent markiert ihn als offen. */
export function AttentionCard({ item, onOpenTeam, compact }: { item: AttentionItem; onOpenTeam: (team: TeamId) => void; compact?: boolean }): React.JSX.Element {
  const [pending, setPending] = useState<string | null>(null)
  const [error, setError] = useState('')
  const today = new Date(item.at).toDateString() === new Date().toDateString()
  const act = (id: string): void => {
    setPending(id)
    setError('')
    window.bax.resolveAttention(item.id, id).then(
      () => setPending(null),
      () => {
        setPending(null)
        setError('Die Aktion ist fehlgeschlagen. Versuch es noch einmal oder öffne den Chat.')
      }
    )
  }
  return (
    <article className={compact ? 'attention compact' : 'panel card attention'} aria-label={`${KIND[item.kind]}: ${item.title}`}>
      <div className="card-head">
        <span className="dot live" aria-hidden="true" />
        <h2 className="grow">{item.title}</h2>
        <span className={item.kind === 'fehler' ? 'chip state-fehler' : 'chip'}>{KIND[item.kind]}</span>
      </div>
      {/* Freigaben zeigen den vollen Text: freigegeben wird nur, was du gesehen hast. */}
      <p className={item.kind === 'freigabe' ? 'card-text full-detail' : 'card-text clamp'}>{item.detail}</p>
      <div className="card-actions">
        {item.actions.map((a) => (
          <button key={a.id} className={a.primary && a.id !== 'ok' ? 'btn primary' : 'btn'} disabled={!!pending} onClick={() => act(a.id)}>
            {a.label}
          </button>
        ))}
        <button className="btn ghost" onClick={() => onOpenTeam(item.team)}>
          <span className="dot" aria-hidden="true" style={{ background: teamColor(item.team) }} />
          Zum {teamName(item.team)}-Chat
        </button>
        <span className="grow" />
        <span className="muted mono">{today ? clock.format(new Date(item.at)) : time.format(new Date(item.at))}</span>
      </div>
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
    </article>
  )
}

export function Master({ onOpenTeam }: { onOpenTeam: (team: TeamId) => void }): React.JSX.Element {
  const { items } = useAttention()
  const open = items?.filter((i) => !i.resolved) ?? []
  const done = items?.filter((i) => i.resolved).slice(0, 10) ?? []

  return (
    <>
      <PageHeader crumb="Master" title="Braucht deine Aufmerksamkeit" />
      <div className="scroll">
        {!items && (
          <p className="muted" role="status">
            Lädt
          </p>
        )}
        {items && open.length === 0 && <p className="panel empty-card">Nichts offen. Der Master meldet sich, sobald ein Team eine Entscheidung, Freigabe oder Antwort von dir braucht.</p>}
        {open.map((i) => (
          <AttentionCard key={i.id} item={i} onOpenTeam={onOpenTeam} />
        ))}
        {done.length > 0 && (
          <section className="panel card">
            <h2>Zuletzt erledigt</h2>
            <div className="rows">
              {done.map((i) => (
                <div key={i.id} className="done-row">
                  <span className="dot" aria-hidden="true" style={{ background: teamColor(i.team) }} />
                  <span className="grow">
                    {teamName(i.team)} · {i.title}
                  </span>
                  <span className="muted">{i.actions.find((a) => a.id === i.resolved)?.label ?? i.resolved}</span>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </>
  )
}
