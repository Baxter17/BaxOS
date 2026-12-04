import { useCallback, useEffect, useState } from 'react'
import type { AttentionItem, AttentionKind, TeamId } from '../../shared/types'
import { explainLines } from './labels'
import { kindTone } from './accent'
import { Disclosure, PageHeader, StatePill, TeamTile, teamName, type PillTone } from './ui'

export const KIND: Record<AttentionKind, string> = { rueckfrage: 'Rückfrage', eskalation: 'Entscheidung', budget: 'Budget', freigabe: 'Freigabe', fehler: 'Fehler', ergebnis: 'Ergebnis', neustart: 'Neustart', angehalten: 'Angehalten' }
const time = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
const clock = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' })

/** Gruppen im Master, in dieser Reihenfolge. Fehler stehen für sich und nicht unter „Braucht dich“. */
export const GROUPS: { id: string; title: string; kinds: AttentionKind[] }[] = [
  { id: 'entscheiden', title: 'Braucht deine Entscheidung', kinds: ['freigabe', 'rueckfrage', 'eskalation', 'budget', 'angehalten'] },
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
export function AttentionCard({ item, onOpenTeam, compact, lead = false, inChat = false }: { item: AttentionItem; onOpenTeam: (team: TeamId, chatId?: string) => void; compact?: boolean; lead?: boolean; inChat?: boolean }): React.JSX.Element {
  const [pending, setPending] = useState<string | null>(null)
  const [error, setError] = useState('')
  // „Ändern“ bei einem Entwurf: kurze Anweisung an das Team.
  const [change, setChange] = useState<string | null>(null)
  const today = new Date(item.at).toDateString() === new Date().toDateString()
  const act = (id: string): void => {
    if (LOCAL.has(id)) return onOpenTeam(item.team, item.chatId)
    if (id.startsWith('draft-open:')) return void window.bax.canvasReveal(id.slice('draft-open:'.length))
    if (id === 'draft-change') return setChange((c) => (c === null ? '' : c))
    // ENTWURF: freigegebener Entwurf von Design, für die Umsetzung fehlt eine Wahl: das Fenster der Umsetzung öffnen.
    // Der Eintrag bleibt offen, bis die Umsetzung wirklich startet (bricht Thomas das Fenster ab, steht er weiter da).
    if (id.startsWith('umsetzen:')) return void window.dispatchEvent(new CustomEvent('bax-umsetzen', { detail: id.slice('umsetzen:'.length).split(',').filter(Boolean) }))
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
  // Art des Eintrags als getönte Pille mit Symbol und Wort: Entscheidungen in der Warnfarbe, Ergebnisse pink, Fehler rot.
  const tone = kindTone(item.kind)
  const pill: PillTone = tone === 'warn' ? 'wait' : tone
  // „Welches Team?“ gehört noch keinem Team: dann trägt der Eintrag die Kachel des Masters.
  const unassigned = item.actions.some((a) => a.id.startsWith('team:'))
  const when = today ? clock.format(new Date(item.at)) : time.format(new Date(item.at))
  // Der oberste offene Eintrag im Master ist die hervorgehobene Karte (Schimmer); in der Übersicht trägt der Block den Schimmer.
  return (
    <article className={`${compact ? 'attention compact' : lead ? 'panel card attention lead' : 'panel card attention'}${item.kind === 'freigabe' && item.title.startsWith('Eigene Freigabe') ? ' eigen' : ''}`} aria-label={`${KIND[item.kind]}: ${item.title}`}>
      <div className="card-head">
        <TeamTile team={unassigned ? 'master' : item.team} />
        <div className="att-title">
          <h2>{item.title}</h2>
          <span className="att-meta">
            {unassigned ? 'Master' : teamName(item.team)} · <span className="num">{when}</span>
          </span>
        </div>
        {(item.count ?? 1) > 1 && (
          <span className="muted num" aria-label={`${item.count} Mal aufgetreten`}>
            {item.count} Mal
          </span>
        )}
        <StatePill tone={pill}>{KIND[item.kind]}</StatePill>
      </div>
      {/* Freigaben zeigen den vollen Text: freigegeben wird nur, was du gesehen hast. */}
      {(() => {
        // Technische Kennungen (error_max_turns und Ähnliches) als Klartext, die Kennung unter Details.
        const d = item.kind === 'freigabe' ? { main: item.detail, details: '' } : explainLines(item.detail)
        return (
          <>
            {item.kind === 'freigabe' ? <FullDetail text={d.main} /> : <p className="card-text clamp">{d.main}</p>}
            {d.details && (
              <Disclosure small className="tech" summary="Details">
                <div className="tech-body"><span className="code">{d.details}</span></div>
              </Disclosure>
            )}
          </>
        )
      })()}
      <div className="card-foot">
        <div className="card-actions">
          {item.actions.map((a) => (
            <button key={a.id} className={lead && a.primary && a.id !== 'ok' ? 'btn primary' : 'btn'} disabled={!!pending} onClick={() => act(a.id)}>
              {a.label}
            </button>
          ))}
        </div>
        {!inChat && (
          <div className="card-meta">
            <button className="btn ghost compact" onClick={() => onOpenTeam(item.team, item.chatId)}>
              {unassigned ? 'Zum Chat' : `Zum ${teamName(item.team)}-Chat`}
            </button>
          </div>
        )}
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
      <PageHeader crumb="Master" title="Braucht deine Aufmerksamkeit" lead={<MasterAvatar size="l" />} />
      <div className="scroll">
        {!items && (
          <p className="muted" role="status">
            Lädt
          </p>
        )}
        {items && open.length === 0 && (
          <p className="master-calm" role="status">
            <MasterAvatar size="m" />
            <span>
              <strong>Gerade braucht dich niemand.</strong> Freigaben, Rückfragen und Ergebnisse der Teams erscheinen hier.
            </span>
          </p>
        )}
        {GROUPS.map((g) => {
          const list = open.filter((i) => g.kinds.includes(i.kind))
          // Die pinke Hauptaktion trägt nur der oberste offene Eintrag der Seite.
          const top = GROUPS.flatMap((x) => open.filter((i) => x.kinds.includes(i.kind)))[0]?.id
          if (!list.length) return null
          return (
            <section key={g.id} aria-labelledby={`master-${g.id}`} className="master-group">
              <h2 id={`master-${g.id}`} className="group-title">
                {g.title}
                <span className="count lit">{list.length}</span>
              </h2>
              {list.map((i) => (
                <AttentionCard key={i.id} item={i} onOpenTeam={onOpenTeam} lead={i.id === top} />
              ))}
            </section>
          )
        })}
        {done.length > 0 && (
          <Disclosure className="master-done" summary={<>Zuletzt erledigt <span className="count quiet">{done.length}</span></>}>
            <ul className="rows master-done-list">
              {done.map((i) => (
                <li key={i.id} className="done-row">
                  <TeamTile team={i.team} size="s" />
                  <span className="grow ellipsis" title={i.title}>
                    {teamName(i.team)} · {i.title}
                  </span>
                  <StatePill tone="ok" small>
                    {i.actions.find((a) => a.id === i.resolved)?.label ?? ENDED[i.resolved ?? ''] ?? 'erledigt'}
                  </StatePill>
                </li>
              ))}
            </ul>
          </Disclosure>
        )}
      </div>
    </>
  )
}

/** Kennungen von Canvas-Elementen (el-…) und Dateinamen im Text einer Freigabe. */
const ELEMENT_ID = /\bel-[a-z0-9]{6,}\b/g
const FILE_NAME = /\b[\w.-]+\.(?:dart|tsx?|jsx?|css|html|json|md|py|swift|kt)\b/g

/** Ein Satz mit Dateinamen als Code. */
function withCode(line: string): React.ReactNode {
  const parts = line.split(FILE_NAME)
  const names = line.match(FILE_NAME) ?? []
  return parts.flatMap((p, i) => (i < names.length ? [p, <code key={i}>{names[i]}</code>] : [p]))
}

/**
 * Text einer Freigabe in voller Länge. Eine Zeile, die auf „:“ endet, kündigt einen Befehl an: die Zeile danach
 * steht als Code. Getippte Punkte („• …“) werden eine echte Liste, Kennungen von Elementen stehen unter „Details“.
 */
function FullDetail({ text }: { text: string }): React.JSX.Element {
  const ids = [...new Set(text.match(ELEMENT_ID) ?? [])]
  const clean = ids.length ? text.replace(/:?\s*(?:\bel-[a-z0-9]{6,}\b(?:,\s*|\s+und\s+)?)+(?=[.\s]|$)/g, '').replace(/\(\s*\)/g, '') : text
  const lines = clean.split('\n')
  const out: React.ReactNode[] = []
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]
    if (/^\s*[•·-]\s+/.test(l)) {
      const items: string[] = []
      while (i < lines.length && /^\s*[•·-]\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*[•·-]\s+/, ''))
      i--
      out.push(
        <ul key={`l${i}`} className="detail-list">
          {items.map((x, k) => (
            <li key={k}>{withCode(x)}</li>
          ))}
        </ul>
      )
    } else if (i > 0 && lines[i - 1].trimEnd().endsWith(':') && l.trim() && !/^\s*[•·-]\s+/.test(lines[i - 1])) {
      out.push(
        <pre key={i} className="cmd-block">
          <code>{l.trim()}</code>
        </pre>
      )
    } else if (!l.trim() && i > 1 && lines[i - 2].trimEnd().endsWith(':') && lines[i - 1].trim()) {
      // Die Leerzeile direkt nach einem Befehl trägt der Block selbst.
    } else {
      out.push(
        <span key={i} className="line">
          {l ? withCode(l) : '\u00a0'}
        </span>
      )
    }
  }
  return (
    <>
      <div className="card-text full-detail">{out}</div>
      {ids.length > 0 && (
        <Disclosure small className="tech" summary="Details">
          <div className="tech-body">
            <span className="code">{ids.join(', ')}</span>
          </div>
        </Disclosure>
      )}
    </>
  )
}

/**
 * Offene Entscheidungen dieses Chats, direkt über dem Eingabefeld. Dieselben Karten und Aktionen wie im Master.
 * Angehaltene Aufgaben zeigt der Chat als eigene Zeile im Verlauf (HaltLine), nicht hier.
 */
export function ChatApprovals({ team, chatId }: { team: TeamId; chatId?: string }): React.JSX.Element | null {
  const { items } = useAttention()
  const mine = (items ?? []).filter(
    (i) => !i.resolved && i.kind !== 'fehler' && i.kind !== 'neustart' && i.kind !== 'angehalten' && !i.actions.some((a) => a.id.startsWith('team:')) && (i.chatId ? i.chatId === chatId : i.team === team)
  )
  if (!mine.length) return null
  return (
    <div className="chat-approvals" role="region" aria-label="Wartet auf deine Entscheidung">
      {mine.map((i, k) => (
        <AttentionCard key={i.id} item={i} onOpenTeam={() => undefined} compact inChat lead={k === 0} />
      ))}
    </div>
  )
}

/**
 * Figur des Masters: kleines rundes Abzeichen im Weinrot-Verlauf mit stilisierter Figur (Kopf, Schultern, Krone aus
 * drei Punkten). Rein dekorativ; die Bedeutung trägt immer der Text daneben.
 */
export function MasterAvatar({ size = 's', active = false }: { size?: 's' | 'm' | 'l'; active?: boolean }): React.JSX.Element {
  const px = size === 's' ? 22 : size === 'm' ? 28 : 32
  return (
    <span className={`master-avatar ${size}${active ? ' active' : ''}`} aria-hidden="true">
      <svg width={px} height={px} viewBox="0 0 32 32" fill="none">
        <circle cx="16" cy="13" r="4.6" fill="currentColor" />
        <path d="M7.5 26.5c.9-4.6 4.4-7.6 8.5-7.6s7.6 3 8.5 7.6" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
        <circle cx="11.5" cy="5.6" r="1.25" fill="currentColor" opacity="0.75" />
        <circle cx="16" cy="4.4" r="1.45" fill="currentColor" />
        <circle cx="20.5" cy="5.6" r="1.25" fill="currentColor" opacity="0.75" />
      </svg>
    </span>
  )
}
