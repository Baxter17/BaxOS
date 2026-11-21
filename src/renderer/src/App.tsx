import { useCallback, useEffect, useState } from 'react'
import { Bell, CalendarDays, Gauge, GraduationCap, Image as ImageIcon, LayoutGrid, MessageSquare, Network, Plug, Search, Workflow, type LucideIcon } from 'lucide-react'
import { TEAMS, type TeamId, type UsageSummary } from '../../shared/types'
import { Board } from './Board'
import { Chat } from './Chat'
import { ClaudeTab } from './ClaudeTab'
import { Connections } from './Connections'
import { Master } from './Master'
import { Images } from './Images'
import { Memory } from './Memory'
import { Motion } from './Motion'
import { Overview } from './Overview'
import { Palette, type PaletteTarget } from './Palette'
import { SkillsScreen } from './Skills'
import { Termine } from './Termine'
import { AREA_LABEL, fmt, type Area } from './ui'

type Screen = { kind: 'chat'; team: TeamId } | { kind: Area }

const isArea = (s: string): s is Area => s in AREA_LABEL
const mod = window.bax.platform === 'darwin' ? '⌘' : 'Strg+'

export function App(): React.JSX.Element {
  const [screen, setScreen] = useState<Screen>({ kind: 'overview' })
  const [palette, setPalette] = useState(false)
  const [boardFocus, setBoardFocus] = useState<{ id: string; at: number } | undefined>(undefined)
  const [busy, setBusy] = useState<Record<string, boolean>>({})
  const [usage, setUsage] = useState<UsageSummary | null>(null)
  const [open, setOpen] = useState(0)
  const [claudeUsed, setClaudeUsed] = useState(false)
  const [newArtifact, setNewArtifact] = useState(false)
  const [proposals, setProposals] = useState(0)
  const [navHidden, setNavHidden] = useState(false)

  // Befehle aus der Menüleiste: jeder Bereich ist per Tastenkürzel erreichbar.
  useEffect(
    () =>
      window.bax.onMenu((cmd) => {
        if (cmd === 'sidebar') setNavHidden((h) => !h)
        else if (cmd === 'palette') setPalette(true)
        else if (TEAMS.some((t) => t.id === cmd)) setScreen({ kind: 'chat', team: cmd as TeamId })
        else if (isArea(cmd)) setScreen({ kind: cmd })
      }),
    []
  )

  // Strg/Cmd+K öffnet die Befehlspalette auch dann, wenn das Menü den Tastendruck nicht abfängt.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setPalette(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const openCard = useCallback((id: string) => {
    setBoardFocus({ id, at: Date.now() })
    setScreen({ kind: 'board' })
  }, [])
  const openTeam = useCallback((team: TeamId) => setScreen({ kind: 'chat', team }), [])
  const paletteGo = useCallback(
    (t: PaletteTarget) => {
      setPalette(false)
      if (t.kind === 'area') setScreen({ kind: t.area })
      else if (t.kind === 'team') setScreen({ kind: 'chat', team: t.team })
      else if (t.kind === 'card') openCard(t.id)
      else if (t.kind === 'note') setScreen({ kind: 'memory' })
      else setNavHidden((h) => !h)
    },
    [openCard]
  )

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
    const loadProposals = (): void => void window.bax.suggestions().then((x) => setProposals(x.filter((i) => i.status === 'offen').length))
    loadProposals()
    const offLibrary = window.bax.onLibraryChanged(loadProposals)
    const offBoard = window.bax.onBoardChanged((opened) => opened && setNewArtifact(true))
    return () => {
      offAgent()
      offAttention()
      offBoard()
      offLibrary()
    }
  }, [refreshUsage, refreshOpen])

  useEffect(() => {
    if (screen.kind === 'claude') setClaudeUsed(true)
    if (screen.kind === 'board') setNewArtifact(false)
  }, [screen])

  const markBusy = useCallback((team: TeamId) => setBusy((b) => ({ ...b, [team]: true })), [])
  const item = (kind: Area, label: string, Icon: LucideIcon, count?: number): React.JSX.Element => (
    <button className="nav-item" aria-current={screen.kind === kind ? 'page' : undefined} onClick={() => setScreen({ kind })}>
      <span className="nav-icon" aria-hidden="true">
        <Icon size={16} strokeWidth={1.5} />
      </span>
      <span className="grow">{label}</span>
      {!!count && <span className="count" aria-label={`${count} offen`}>{count}</span>}
    </button>
  )

  return (
    <div className="app">
      <nav className={window.bax.platform === 'darwin' ? 'nav mac' : 'nav'} aria-label="Hauptnavigation" hidden={navHidden}>
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">B</span>
          <span className="grow">BaxOS</span>
          <button className="nav-search" onClick={() => setPalette(true)} aria-label="Befehlspalette öffnen" title={`Befehlspalette (${mod}K)`}>
            <Search size={16} strokeWidth={1.5} aria-hidden="true" />
            <kbd>{mod}K</kbd>
          </button>
        </div>
        <div className="nav-group">
          {item('overview', 'Übersicht', Gauge)}
          {item('master', 'Master', Bell, open)}
          {item('claude', 'Claude-App', MessageSquare)}
          {item('termine', 'Termine', CalendarDays)}
        </div>
        <div className="nav-group">
          <div className="nav-label">Teams</div>
          {TEAMS.map((t) => (
            <button key={t.id} className="nav-item" aria-current={screen.kind === 'chat' && screen.team === t.id ? 'page' : undefined} onClick={() => setScreen({ kind: 'chat', team: t.id })}>
              <span className="nav-icon" aria-hidden="true">
                <span className="dot" style={{ background: `var(${t.colorVar})` }} />
              </span>
              <span className="grow">{t.name}</span>
              {busy[t.id] && (
                <span className="nav-status" role="status">
                  <span className="dot live" aria-hidden="true" />
                  arbeitet
                </span>
              )}
            </button>
          ))}
        </div>
        <div className="nav-group">
          <div className="nav-label">Werkzeuge</div>
          {item('board', 'Referenz-Board', LayoutGrid, newArtifact && screen.kind !== 'board' ? 1 : 0)}
          {item('images', 'Bilder', ImageIcon)}
          {item('motion', 'Motion', Workflow)}
          {item('memory', 'Gedächtnis', Network)}
          {item('skills', 'Skills und Lernen', GraduationCap, proposals)}
          {item('connections', 'Verbindungen', Plug)}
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
        {screen.kind === 'overview' && <Overview busy={busy} usage={usage} onOpenTeam={openTeam} onOpenCard={openCard} onOpenMaster={() => setScreen({ kind: 'master' })} onOpenBoard={() => setScreen({ kind: 'board' })} onOpenTermine={() => setScreen({ kind: 'termine' })} onSent={markBusy} />}
        {screen.kind === 'termine' && <Termine onOpenConnections={() => setScreen({ kind: 'connections' })} />}
        {screen.kind === 'memory' && <Memory />}
        {screen.kind === 'master' && <Master onOpenTeam={openTeam} />}
        {screen.kind === 'connections' && <Connections />}
        {screen.kind === 'board' && <Board focus={boardFocus} />}
        {screen.kind === 'images' && <Images onOpenConnections={() => setScreen({ kind: 'connections' })} />}
        {screen.kind === 'skills' && <SkillsScreen onOpenTeam={openTeam} />}
        {screen.kind === 'motion' && <Motion onOpenTeam={openTeam} />}
        {(claudeUsed || screen.kind === 'claude') && <ClaudeTab hidden={screen.kind !== 'claude'} />}
      </main>
      {palette && <Palette busy={busy} onClose={() => setPalette(false)} onGo={paletteGo} onSent={markBusy} />}
    </div>
  )
}
