import { useCallback, useEffect, useState } from 'react'
import { TEAMS, type TeamId, type UsageSummary } from '../../shared/types'
import { Chat } from './Chat'
import { Connections } from './Connections'
import { Master } from './Master'
import { Memory } from './Memory'

type Screen = { kind: 'chat'; team: TeamId } | { kind: 'memory' } | { kind: 'master' } | { kind: 'connections' }

const fmt = new Intl.NumberFormat('de-DE')

export function App(): React.JSX.Element {
  const [screen, setScreen] = useState<Screen>({ kind: 'chat', team: 'coding' })
  const [busy, setBusy] = useState<Record<string, boolean>>({})
  const [usage, setUsage] = useState<UsageSummary | null>(null)
  const [open, setOpen] = useState(0)

  const refreshUsage = useCallback(() => void window.bax.usageToday().then(setUsage), [])
  const refreshOpen = useCallback(() => void window.bax.attention().then((items) => setOpen(items.filter((i) => !i.resolved).length)), [])

  useEffect(() => {
    refreshUsage()
    refreshOpen()
    void window.bax.busy().then((teams) => setBusy(Object.fromEntries(teams.map((t) => [t, true]))))
    const offAgent = window.bax.onAgentEvent((e) => {
      if (e.type === 'idle') {
        setBusy((b) => ({ ...b, [e.team]: false }))
        refreshUsage()
      } else if (e.type === 'task') {
        setBusy((b) => (b[e.team] ? b : { ...b, [e.team]: true }))
        refreshUsage()
      }
    })
    const offAttention = window.bax.onAttention(refreshOpen)
    return () => {
      offAgent()
      offAttention()
    }
  }, [refreshUsage, refreshOpen])

  const markBusy = useCallback((team: TeamId) => setBusy((b) => ({ ...b, [team]: true })), [])
  const item = (kind: 'master' | 'memory' | 'connections', label: string, count?: number): React.JSX.Element => (
    <button className="nav-item" aria-current={screen.kind === kind ? 'page' : undefined} onClick={() => setScreen({ kind })}>
      <span className="grow">{label}</span>
      {!!count && <span className="count" aria-label={`${count} offen`}>{count}</span>}
    </button>
  )

  return (
    <div className="app">
      <nav className={window.bax.platform === 'darwin' ? 'nav mac' : 'nav'} aria-label="Hauptnavigation">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">B</span>
          BaxOS
        </div>
        <div className="nav-group">{item('master', 'Master', open)}</div>
        <div className="nav-group">
          <div className="nav-label">Teams</div>
          {TEAMS.map((t) => (
            <button key={t.id} className="nav-item" aria-current={screen.kind === 'chat' && screen.team === t.id ? 'page' : undefined} onClick={() => setScreen({ kind: 'chat', team: t.id })}>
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
          {item('memory', 'Gedächtnis')}
          {item('connections', 'Verbindungen')}
        </div>
        <div className="usage">
          <span>Token heute</span>
          <strong>{usage ? fmt.format(usage.inputTokens + usage.outputTokens) : '–'}</strong>
          <span>{usage ? `${usage.runs} Modell-Läufe · ${fmt.format(usage.cacheReadTokens)} aus Cache` : 'noch keine Läufe'}</span>
        </div>
      </nav>
      <main className="main">
        {TEAMS.map((t) => (
          <Chat key={t.id} team={t} hidden={!(screen.kind === 'chat' && screen.team === t.id)} busy={!!busy[t.id]} onSend={markBusy} />
        ))}
        {screen.kind === 'memory' && <Memory />}
        {screen.kind === 'master' && <Master onOpenTeam={(team) => setScreen({ kind: 'chat', team })} />}
        {screen.kind === 'connections' && <Connections />}
      </main>
    </div>
  )
}
