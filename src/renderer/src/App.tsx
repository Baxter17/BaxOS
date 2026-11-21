import { useCallback, useEffect, useState } from 'react'
import { TEAMS, type TeamId, type UsageSummary } from '../../shared/types'
import { Chat } from './Chat'
import { Memory } from './Memory'

type Screen = { kind: 'chat'; team: TeamId } | { kind: 'memory' }

const fmt = new Intl.NumberFormat('de-DE')

export function App(): React.JSX.Element {
  const [screen, setScreen] = useState<Screen>({ kind: 'chat', team: 'coding' })
  const [busy, setBusy] = useState<Record<string, boolean>>({})
  const [usage, setUsage] = useState<UsageSummary | null>(null)

  const refreshUsage = useCallback(() => {
    void window.bax.usageToday().then(setUsage)
  }, [])

  useEffect(() => {
    refreshUsage()
    return window.bax.onAgentEvent((e) => {
      if (e.type !== 'delta') {
        setBusy((b) => ({ ...b, [e.team]: false }))
        refreshUsage()
      }
    })
  }, [refreshUsage])

  const markBusy = useCallback((team: TeamId) => setBusy((b) => ({ ...b, [team]: true })), [])

  return (
    <div className="app">
      <nav className={window.bax.platform === 'darwin' ? 'nav mac' : 'nav'} aria-label="Hauptnavigation">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">B</span>
          BaxOS
        </div>
        <div className="nav-group">
          <div className="nav-label">Teams</div>
          {TEAMS.map((t) => (
            <button
              key={t.id}
              className="nav-item"
              aria-current={screen.kind === 'chat' && screen.team === t.id ? 'page' : undefined}
              onClick={() => setScreen({ kind: 'chat', team: t.id })}
            >
              <span className="badge" aria-hidden="true" style={{ background: `var(${t.colorVar})` }}>
                {t.name[0]}
              </span>
              <span className="grow">{t.name}</span>
              {busy[t.id] && <span className="dot" role="status" aria-label="arbeitet" />}
            </button>
          ))}
        </div>
        <div className="nav-group">
          <div className="nav-label">Wissen</div>
          <button className="nav-item" aria-current={screen.kind === 'memory' ? 'page' : undefined} onClick={() => setScreen({ kind: 'memory' })}>
            <span className="grow">Gedächtnis</span>
          </button>
        </div>
        <div className="usage">
          <span>Token heute</span>
          <strong>{usage ? fmt.format(usage.inputTokens + usage.outputTokens) : '–'}</strong>
          <span>
            {usage ? `${usage.runs} Läufe · ${fmt.format(usage.cacheReadTokens)} aus Cache` : 'noch keine Läufe'}
          </span>
        </div>
      </nav>
      <main className="main">
        {TEAMS.map((t) => (
          <Chat key={t.id} team={t} hidden={!(screen.kind === 'chat' && screen.team === t.id)} busy={!!busy[t.id]} onSend={markBusy} />
        ))}
        {screen.kind === 'memory' && <Memory />}
      </main>
    </div>
  )
}
