import { useCallback, useEffect, useState } from 'react'
import type { AttentionItem, AttentionKind, TeamId } from '../../shared/types'
import { explainLines } from './labels'
import { kindTone } from './accent'
import { PageHeader, teamColor, teamName } from './ui'

export const KIND: Record<AttentionKind, string> = { rueckfrage: 'Rückfrage', eskalation: 'Entscheidung', budget: 'Budget', freigabe: 'Freigabe', fehler: 'Fehler', ergebnis: 'Ergebnis', neustart: 'Neustart' }
const time = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
const clock = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' })

/** Gruppen im Master, in dieser Reihenfolge. Fehler stehen für sich und nicht unter „Braucht dich“. */
export const GROUPS: { id: string; title: string; kinds: AttentionKind[] }[] = [
  { id: 'entscheiden', title: 'Braucht deine Entscheidung', kinds: ['freigabe', 'rueckfrage', 'eskalation', 'budget'] },
  { id: 'ergebnisse', title: 'Ergebnisse prüfen', kinds: ['ergebnis'] },
  { id: 'fehler', title: 'Fehler und Unterbrechungen', kinds: ['fehler', 'neustart'] }
]

/** Was wirklich deine Entscheidung braucht (für „Braucht dich“ in der Übersicht): ohne Fehler. */
export const needsYou = (items: AttentionItem[]): AttentionItem[] => items.filter((i) => !i.resolved && i.kind !== 'fehler' && i.kind !== 'neustart')

/** Aktionen, die nur im Fenster wirken und den Eintrag offen lassen. */
const LOCAL = new Set(['open'])

/** Wie ein erledigter Eintrag beendet wurde, auch wenn es keine Aktion war. */
const ENDED: Record<string, string> = { neustart: 'durch Neustart beendet', abgelaufen: 'Lauf beendet, nicht mehr nötig' }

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
/**
 * lead: dieser Eintrag trägt die eine pinke Hauptaktion der Ansicht. Alle anderen bleiben neutral,
 * damit die gefüllte Stärke des Akzents selten bleibt (docs/DESIGN.md, „Akzente in drei Stärken“).
 */
export function AttentionCard({ item, onOpenTeam, compact, lead = false }: { item: AttentionItem; onOpenTeam: (team: TeamId, chatId?: string) => void; compact?: boolean; lead?: boolean }): React.JSX.Element {
  const [pending, setPending] = useState<string | null>(null)
  const [error, setError] = useState('')
  // „Ändern“ bei einem Entwurf: kurze Anweisung an das Team.
  const [change, setChange] = useState<string | null>(null)
  const today = new Date(item.at).toDateString() === new Date().toDateString()
  const act = (id: string): void => {
    if (LOCAL.has(id)) return onOpenTeam(item.team, item.chatId)
    if (id.startsWith('draft-open:')) return void window.bax.canvasReveal(id.slice('draft-open:'.length))
    if (id === 'draft-change') return setChange((c) => (c === null ? '' : c))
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
  // Art des Eintrags als Marke mit Text: Entscheidungen in der Warnfarbe, Ergebnisse pink, Fehler rot.
  const tone = kindTone(item.kind)
  // Der oberste offene Eintrag im Master ist die hervorgehobene Karte (Schimmer); in der Übersicht trägt der Block den Schimmer.
  return (
    <article className={compact ? 'attention compact' : lead ? 'panel card attention lead' : 'panel card attention'} aria-label={`${KIND[item.kind]}: ${item.title}`}>
      <div className="card-head">
        <span className={`dot tone-${tone}`} aria-hidden="true" />
        <h2 className="grow">{item.title}</h2>
        {(item.count ?? 1) > 1 && (
          <span className="muted mono" aria-label={`${item.count} Mal aufgetreten`}>
            {item.count} Mal
          </span>
        )}
        <span className={`chip kind tone-${tone}`}>{KIND[item.kind]}</span>
      </div>
      {/* Freigaben zeigen den vollen Text: freigegeben wird nur, was du gesehen hast. */}
      {(() => {
        // Technische Kennungen (error_max_turns und Ähnliches) als Klartext, die Kennung unter Details.
        const d = item.kind === 'freigabe' ? { main: item.detail, details: '' } : explainLines(item.detail)
        return (
          <>
            <p className={item.kind === 'freigabe' ? 'card-text full-detail' : 'card-text clamp'}>{d.main}</p>
            {d.details && (
              <details className="tech">
                <summary>Details</summary>
                <span className="mono">{d.details}</span>
              </details>
            )}
          </>
        )
      })()}
      <div className="card-actions">
        {item.actions.map((a) => (
          <button key={a.id} className={lead && a.primary && a.id !== 'ok' ? 'btn primary' : 'btn'} disabled={!!pending} onClick={() => act(a.id)}>
            {a.label}
          </button>
        ))}
        <button className="btn ghost" onClick={() => onOpenTeam(item.team, item.chatId)}>
          {item.actions.some((a) => a.id.startsWith('team:')) ? (
            'Zum Chat'
          ) : (
            <>
              <span className="dot" aria-hidden="true" style={{ background: teamColor(item.team) }} />
              Zum {teamName(item.team)}-Chat
            </>
          )}
        </button>
        <span className="grow" />
        <span className="muted mono">{today ? clock.format(new Date(item.at)) : time.format(new Date(item.at))}</span>
      </div>
      {change !== null && (
        <form
          className="card-actions"
          onSubmit={(e) => {
            e.preventDefault()
            setPending('draft-change')
            void window.bax.draftAnswer({ itemId: item.id, action: 'change', text: change }).then((r) => {
              setPending(null)
              if (r) setError(r)
              else setChange(null)
            })
          }}
        >
          <input className="grow" aria-label="Was soll das Team ändern" placeholder="Knopf größer, mehr Abstand oben" value={change} onChange={(e) => setChange(e.target.value)} autoFocus />
          <button className="btn" type="submit" disabled={!!pending}>
            Senden
          </button>
          <button className="btn ghost" type="button" onClick={() => setChange(null)}>
            Abbrechen
          </button>
        </form>
      )}
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
    </article>
  )
}

export function Master({ onOpenTeam }: { onOpenTeam: (team: TeamId, chatId?: string) => void }): React.JSX.Element {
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
        {items && open.length === 0 && <p className="panel empty-card">Nichts offen.</p>}
        {GROUPS.map((g) => {
          const list = open.filter((i) => g.kinds.includes(i.kind))
          // Die pinke Hauptaktion trägt nur der oberste offene Eintrag der Seite.
          const top = GROUPS.flatMap((x) => open.filter((i) => x.kinds.includes(i.kind)))[0]?.id
          if (!list.length) return null
          return (
            <section key={g.id} aria-labelledby={`master-${g.id}`} style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
              <div className="ov-head">
                <h2 id={`master-${g.id}`} className="grow" style={{ fontSize: 14 }}>
                  {g.title}
                </h2>
                <span className="count">{list.length}</span>
              </div>
              {list.map((i) => (
                <AttentionCard key={i.id} item={i} onOpenTeam={onOpenTeam} lead={i.id === top} />
              ))}
            </section>
          )
        })}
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
                  <span className="muted">{i.actions.find((a) => a.id === i.resolved)?.label ?? ENDED[i.resolved ?? ''] ?? i.resolved}</span>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </>
  )
}
