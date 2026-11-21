import { useEffect, useRef, useState } from 'react'
import type { ChatMessage, TeamDef, TeamId } from '../../shared/types'

interface Props {
  team: TeamDef
  hidden: boolean
  busy: boolean
  onSend: (team: TeamId) => void
}

export function Chat({ team, hidden, busy, onSend }: Props): React.JSX.Element | null {
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [draft, setDraft] = useState('')
  const [live, setLive] = useState('')
  const end = useRef<HTMLDivElement>(null)

  useEffect(() => {
    void window.bax.history(team.id).then(setMessages)
    return window.bax.onAgentEvent((e) => {
      if (e.team !== team.id) return
      if (e.type === 'delta') setLive((l) => l + e.text)
      else {
        setLive('')
        setMessages((m) => [...m, e.message])
      }
    })
  }, [team.id])

  useEffect(() => {
    if (!hidden) end.current?.scrollIntoView({ block: 'end' })
  }, [messages, live, hidden])

  if (hidden) return null

  const submit = (): void => {
    const text = draft.trim()
    if (!text || busy) return
    setMessages((m) => [...m, { id: `local-${Date.now()}`, role: 'user', text, at: new Date().toISOString() }])
    setDraft('')
    onSend(team.id)
    void window.bax.send(team.id, text)
  }

  const color = `var(${team.colorVar})`
  return (
    <>
      <header className="header">
        <div className="grow">
          <div className="crumb">Teams / {team.name}</div>
          <h1 className="title">{team.name}</h1>
        </div>
        {busy && (
          <button className="btn" onClick={() => void window.bax.cancel(team.id)}>
            Abbrechen
          </button>
        )}
      </header>
      <section className="panel chat" aria-label={`Chat ${team.name}`}>
        <div className="thread">
          {messages.length === 0 && !live && <p className="empty">Gib dem {team.name}-Team eine Aufgabe. Schwerpunkt: {team.focus}.</p>}
          {messages.map((m) => (
            <Message key={m.id} who={m.role === 'user' ? 'Du' : m.role === 'error' ? 'Fehler' : `${team.name}-Team`} text={m.text} color={m.role === 'user' ? 'var(--text)' : color} error={m.role === 'error'} />
          ))}
          {(live || busy) && <Message who={`${team.name}-Team`} text={live || 'arbeitet …'} color={color} />}
          <div ref={end} />
        </div>
        <form
          className="composer"
          onSubmit={(e) => {
            e.preventDefault()
            submit()
          }}
        >
          <textarea
            aria-label={`Aufgabe an das ${team.name}-Team`}
            placeholder="Aufgabe an das Team …"
            rows={1}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                submit()
              }
            }}
          />
          <button className="btn primary" type="submit" disabled={busy || !draft.trim()}>
            Senden
          </button>
        </form>
      </section>
    </>
  )
}

function Message({ who, text, color, error }: { who: string; text: string; color: string; error?: boolean }): React.JSX.Element {
  return (
    <div className={error ? 'msg error' : 'msg'}>
      <span className="badge" aria-hidden="true" style={{ background: error ? 'var(--error)' : color, flex: 'none' }}>
        {who[0]}
      </span>
      <div className="msg-body">
        <span className="msg-who">{who}</span>
        <div className="msg-text">{text}</div>
      </div>
    </div>
  )
}
