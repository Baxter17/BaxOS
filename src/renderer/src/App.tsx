import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { type LucideIcon } from 'lucide-react'
import { IconBubble, IconCalendar, IconChevrons, IconDashboard, IconDocSettings, IconDownloadLine, IconFilm, IconFolderOpen, IconGallery, IconGraph, IconMortarboard, IconMotion, IconPanelLeftClose, IconPerson, IconPicture, IconPin, IconSearch, IconSliders, IconTray } from './icons'
import { viewTransition } from './bewegung'
import { TEAMS, type AttentionItem, type ChatView, type TeamDef, type TeamId } from '../../shared/types'
import { lastUsed, sidebarChats } from '../../shared/chats'
import { istMedium } from '../../shared/boardShared'
// Zeichen ohne Kachel und ohne Rand: in der Seitenleiste so groß wie möglich (das App-Symbol ist die Kachel).
import logoUrl from '../../../resources/logo/baxos-zeichen.svg'
import { Absturzschutz } from './Absturzschutz'
import { Board } from './Board'
import { Chat } from './Chat'
import { ChatLampDot, ChatsScreen, useChats } from './Chats'
import { TodoMark } from './Handover'
import { TopBar } from './TopBar'
import { ClaudeTab } from './ClaudeTab'
import { Connections } from './Connections'
import { Master, needsYou } from './Master'
import { Images } from './Images'
import { VideoEditor } from './VideoEditor'
import { Memory } from './Memory'
import { Motion } from './Motion'
import { Overview } from './Overview'
import { Palette, type PaletteTarget } from './Palette'
import { SkillsScreen } from './Skills'
import { Termine } from './Termine'
import { ImplementDialog } from './ImplementDialog'
import { checkNow, UpdateButton } from './UpdateButton'
import { TabBar, type TabInfo } from './TabBar'
import { AREA_LABEL, Dialog, Menu, saveUserName, TeamTile, Tip, usePopPlace, useUserName, type Area } from './ui'
import './ui-v11.css'
import './ui-v12.css'
import { CloudArrivals, CloudThumbs } from './Cloud' // Cloud-Eingang
import { RecorderBar } from './Watch' // Bildschirmaufnahme App-weit

/** Chat: mit chatId genau dieser, sonst der zuletzt benutzte Chat des Teams (oder ein leerer Anfang). chats: „Alle“ eines Teams. */
type Screen = { kind: 'chat'; team?: TeamId; chatId?: string } | { kind: 'chats'; team: TeamId } | { kind: Area }

/** Symbolleiste aufgeklappt (Namen neben den Symbolen), gemerkt über Neustarts. */
const RAIL_OPEN = 'baxos.rail.open'

let tabCounter = 0
const newTabId = (): string => `tab-${Date.now().toString(36)}-${tabCounter++}`

const isArea = (s: string): s is Area => s in AREA_LABEL
/** Listenansichten: Kopf und Inhalt teilen sich eine Spalte mit der globalen Leiste (system.css, „Gerüst“). */
const PAGES = new Set<Screen['kind']>(['overview', 'master', 'termine', 'chats', 'skills', 'connections'])
const mod = window.bax.platform === 'darwin' ? '⌘' : 'Strg+'

export function App(): React.JSX.Element {
  // Tabs: jede Ansicht ist ein Tab. setScreen wechselt die Ansicht im aktiven Tab, wie ein Link im Browser.
  const [tabState, setTabStateNow] = useState<{ tabs: { id: string; screen: Screen }[]; active: string }>(() => {
    const id = newTabId()
    return { tabs: [{ id, screen: { kind: 'overview' } }], active: id }
  })
  // Jeder Wechsel von Ansicht oder Tab läuft als Ansichtswechsel (bewegung.ts): alt blendet aus, neu ein, die Teamkachel wandert.
  const setTabState = useCallback((u: (st: typeof tabState) => typeof tabState): void => viewTransition(() => setTabStateNow(u)), [])
  const screen: Screen = (tabState.tabs.find((t) => t.id === tabState.active) ?? tabState.tabs[0]).screen
  const setScreen = useCallback(
    (s: Screen): void => setTabState((st) => ({ ...st, tabs: st.tabs.map((t) => (t.id === st.active ? { ...t, screen: s } : t)) })),
    []
  )
  const addTab = useCallback((s: Screen = { kind: 'overview' }): void => {
    const id = newTabId()
    setTabState((st) => ({ tabs: [...st.tabs, { id, screen: s }], active: id }))
  }, [])
  const closeTab = useCallback((id: string): void => {
    setTabState((st) => {
      if (st.tabs.length < 2) return st
      const i = st.tabs.findIndex((t) => t.id === id)
      const tabs = st.tabs.filter((t) => t.id !== id)
      return { tabs, active: st.active === id ? tabs[Math.min(i, tabs.length - 1)].id : st.active }
    })
  }, [])
  const selectTab = useCallback((id: string): void => setTabState((st) => ({ ...st, active: id })), [])
  const [palette, setPalette] = useState(false)
  /** Canvas-Elemente, deren Umsetzung gerade beauftragt wird (Fenster für Projekt und Einwilligung). */
  const [implIds, setImplIds] = useState<string[] | null>(null)
  useEffect(() => {
    const on = (e: Event): void => setImplIds((e as CustomEvent<string[]>).detail)
    window.addEventListener('bax-umsetzen', on)
    return () => window.removeEventListener('bax-umsetzen', on)
  }, [])
  const [boardFocus, setBoardFocus] = useState<{ id: string; at: number } | undefined>(undefined)
  const [boardInbox, setBoardInbox] = useState<number | undefined>(undefined)
  const [busy, setBusy] = useState<Record<string, boolean>>({})
  const [open, setOpen] = useState(0)
  const [claudeUsed, setClaudeUsed] = useState(false)
  const [newArtifact, setNewArtifact] = useState(false)
  const [proposals, setProposals] = useState(0)
  const [navHidden, setNavHidden] = useState(false)
  const [railOpen, setRailOpen] = useState(() => localStorage.getItem(RAIL_OPEN) === '1')
  const toggleRail = (): void =>
    setRailOpen((o) => {
      localStorage.setItem(RAIL_OPEN, o ? '0' : '1')
      return !o
    })
  const [connFocus, setConnFocus] = useState<{ id: string; at: number } | undefined>(undefined)
  const [newChat, setNewChat] = useState(false)
  const chats = useChats()
  const chatsRef = useRef<ChatView[] | null>(null)
  // MEDIEN: die Marke an „Medien“ nur für neue Ergebnisse der Teams und nur, wenn „Medien“ nicht schon offen ist.
  const screenKind = useRef<string>('overview')
  chatsRef.current = chats
  const itemsRef = useRef<AttentionItem[]>([])
  /** Teams, bei denen etwas auf Thomas wartet (Rückfrage, Freigabe, Ergebnis). */
  const [waiting, setWaiting] = useState<Set<string>>(new Set())
  const openConnections = useCallback((focus?: string) => {
    setConnFocus(focus ? { id: focus, at: Date.now() } : undefined)
    setScreen({ kind: 'connections' })
  }, [])
  const openConnRef = useRef(openConnections)
  openConnRef.current = openConnections

  // Befehle aus der Menüleiste: jeder Bereich ist per Tastenkürzel erreichbar.
  useEffect(
    () =>
      window.bax.onMenu((cmd) => {
        if (cmd === 'sidebar') setNavHidden((h) => !h)
        else if (cmd === 'palette') setPalette(true)
        else if (cmd === 'new-chat') setNewChat(true)
        else if (TEAMS.some((t) => t.id === cmd)) setScreen({ kind: 'chat', team: cmd as TeamId, chatId: lastUsed(chatsRef.current ?? [], cmd as TeamId)?.id })
        else if (isArea(cmd)) setScreen({ kind: cmd })
        else if (cmd.startsWith('chat:')) setScreen({ kind: 'chat', chatId: cmd.slice(5) })
        // Einstellungen an einer bestimmten Stelle: Bereich (z. B. verbindungen) oder Zeile (z. B. github).
        else if (cmd.startsWith('connections:')) openConnRef.current(cmd.slice(12))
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

  // MEDIEN: Karten der Teams öffnen in „Medien“, gesammelte Referenzen im Referenz-Board.
  const openCard = useCallback((id: string) => {
    setBoardFocus({ id, at: Date.now() })
    void window.bax.cards('', '').then(
      (all) => {
        const c = all.find((x) => x.id === id)
        setScreen({ kind: c && istMedium(c) ? 'medien' : 'board' })
      },
      () => setScreen({ kind: 'board' })
    )
  }, [])
  const openChat = useCallback((chatId: string) => setScreen({ kind: 'chat', chatId }), [])
  /** Team öffnen: der angegebene Chat, sonst der zuletzt benutzte. */
  const openTeam = useCallback((team: TeamId, chatId?: string) => setScreen({ kind: 'chat', team, chatId: chatId ?? lastUsed(chatsRef.current ?? [], team)?.id }), [])
  /**
   * Aus Master und Übersicht: in den Chat des jüngsten offenen Eintrags dieses Teams, sonst wie openTeam.
   * Master.tsx übergibt (noch) nur das Team; mit chatId gilt genau dieser Chat.
   */
  const openFromMaster = useCallback(
    (team: TeamId, chatId?: string) => {
      const item = itemsRef.current.filter((i) => !i.resolved && i.team === team && i.chatId).sort((a, b) => b.at.localeCompare(a.at))[0]
      openTeam(team, chatId ?? item?.chatId)
    },
    [openTeam]
  )
  const paletteGo = useCallback(
    (t: PaletteTarget) => {
      setPalette(false)
      if (t.kind === 'area') setScreen({ kind: t.area })
      else if (t.kind === 'team') openTeam(t.team)
      else if (t.kind === 'chat') openChat(t.id)
      else if (t.kind === 'new-chat') setNewChat(true)
      else if (t.kind === 'card') openCard(t.id)
      else if (t.kind === 'note') setScreen({ kind: 'memory' })
      else setNavHidden((h) => !h)
    },
    [openCard, openTeam, openChat]
  )

  const refreshOpen = useCallback(
    () =>
      void window.bax.attention().then((items) => {
        itemsRef.current = items
        setOpen(items.filter((i) => !i.resolved).length)
        // Die Frage „Welches Team?“ gehört noch keinem Team, sie steht nur beim Master.
        setWaiting(new Set(needsYou(items).filter((i) => !i.actions.some((a) => a.id.startsWith('team:'))).map((i) => i.team)))
      }),
    []
  )

  useEffect(() => {
    refreshOpen()
    void window.bax.busy().then((teams) => setBusy(Object.fromEntries(teams.map((t) => [t, true]))))
    const offAgent = window.bax.onAgentEvent((e) => {
      if (e.type === 'idle') setBusy((b) => ({ ...b, [e.team]: false }))
      else if (e.type === 'task') setBusy((b) => (b[e.team] ? b : { ...b, [e.team]: true }))
    })
    const offAttention = window.bax.onAttention(refreshOpen)
    const loadProposals = (): void => void window.bax.suggestions().then((x) => setProposals(x.filter((i) => i.status === 'offen').length))
    loadProposals()
    const offLibrary = window.bax.onLibraryChanged(loadProposals)
    const offBoard = window.bax.onBoardChanged((opened) => {
      if (!opened) return
      void window.bax.cards('', '').then((all) => {
        const c = all.find((x) => x.id === opened)
        if (c && istMedium(c) && screenKind.current !== 'medien') setNewArtifact(true)
      })
    })
    return () => {
      offAgent()
      offAttention()
      offBoard()
      offLibrary()
    }
  }, [refreshOpen])

  // Der aktive Eintrag der Seitenleiste ist immer ganz sichtbar, auch wenn die Liste scrollt (sechs Teams, kleines Fenster).
  useEffect(() => {
    const t = setTimeout(() => document.querySelector('.nav-scroll [aria-current="page"]')?.scrollIntoView({ block: 'nearest' }), 0)
    return () => clearTimeout(t)
  }, [screen, navHidden, chats])

  useEffect(() => {
    screenKind.current = screen.kind
    if (screen.kind === 'claude') setClaudeUsed(true)
    if (screen.kind === 'medien') setNewArtifact(false)
  }, [screen])

  const markBusy = useCallback((team: TeamId) => setBusy((b) => ({ ...b, [team]: true })), [])

  // Der sichtbare Chat: angegeben oder der zuletzt benutzte des Teams.
  const shown: ChatView | null = screen.kind === 'chat' ? ((screen.chatId ? chats?.find((c) => c.id === screen.chatId) : screen.team ? lastUsed(chats ?? [], screen.team) : null) ?? null) : null
  const shownTeam: TeamDef | null = screen.kind === 'chat' ? (TEAMS.find((t) => t.id === (shown ? shown.team : screen.team)) ?? null) : null
  const activeTeam = screen.kind === 'chats' ? screen.team : shownTeam?.id
  const shownId = shown?.id ?? null
  const tabInfos: TabInfo[] = tabState.tabs.map((t) => {
    const s = t.screen
    if (s.kind === 'chat') {
      const c = s.chatId ? chats?.find((x) => x.id === s.chatId) : s.team ? lastUsed(chats ?? [], s.team) : null
      const team = c?.team ?? s.team
      return { id: t.id, label: c?.title || (team ? TEAMS.find((x) => x.id === team)?.name : '') || 'Neuer Chat', ...(team ? { team } : {}) }
    }
    if (s.kind === 'chats') return { id: t.id, label: `${TEAMS.find((x) => x.id === s.team)?.name ?? ''} Chats`, team: s.team }
    return { id: t.id, label: AREA_LABEL[s.kind] }
  })
  // Tastatur wie im Browser: Strg+T neuer Tab, Strg+W schließen, Strg+Tab und Strg+Umschalt+Tab wechseln.
  useEffect(() => {
    const key = (e: KeyboardEvent): void => {
      if (!(e.ctrlKey || e.metaKey)) return
      const k = e.key.toLowerCase()
      if (k === 't' && !e.shiftKey) {
        e.preventDefault()
        addTab()
      } else if (k === 'w' && !e.shiftKey) {
        e.preventDefault()
        closeTab(tabState.active)
      } else if (e.key === 'Tab') {
        e.preventDefault()
        const i = tabState.tabs.findIndex((t) => t.id === tabState.active)
        const n = tabState.tabs.length
        selectTab(tabState.tabs[(i + (e.shiftKey ? n - 1 : 1)) % n].id)
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [tabState, addTab, closeTab, selectTab])
  // Was du siehst, ist gelesen. Beim Verlassen gilt kein Chat mehr als offen.
  useEffect(() => {
    void window.bax.viewChat(shownId)
  }, [shownId])
  const chatRow = (c: ChatView): React.JSX.Element => (
    <li key={c.id}>
      <button type="button" className="nav-chat" aria-current={shownId === c.id ? 'page' : undefined} title={c.title} onClick={(e) => (e.ctrlKey || e.metaKey ? addTab({ kind: 'chat', chatId: c.id }) : openChat(c.id))} onAuxClick={(e) => e.button === 1 && addTab({ kind: 'chat', chatId: c.id })}>
        <ChatLampDot state={c.state} />
        <span className="grow ellipsis">{c.title}</span>
        <TodoMark n={c.todos} />
      </button>
    </li>
  )
  const masterChats = (chats ?? []).filter((c) => !c.team && !c.archived)
  /**
   * Ein Bereich in der Symbolleiste. Eingeklappt nur das Symbol mit Name als Tooltip, aufgeklappt steht der Name
   * daneben. Das Symbol bleibt in beiden Zuständen an derselben Stelle, die Zahl gleitet an den rechten Rand.
   */
  const item = (kind: Area, label: string, Icon: LucideIcon, count?: number): React.JSX.Element => (
    <Tip text={label} side="right" off={railOpen}>
      <button className="rail-btn" aria-label={count ? `${label}, ${count} offen` : label} aria-current={screen.kind === kind ? 'page' : undefined} onClick={(e) => (e.ctrlKey || e.metaKey ? addTab({ kind }) : setScreen({ kind }))} onAuxClick={(e) => e.button === 1 && addTab({ kind })}>
        <span className="rail-ico" aria-hidden="true">
          <Icon size={18} strokeWidth={1.5} />
        </span>
        <span className="rail-label" aria-hidden="true">
          {label}
        </span>
        {!!count && (
          <span className="rail-badge num" aria-hidden="true">
            {count}
          </span>
        )}
      </button>
    </Tip>
  )
  /** Zustand eines Teams in einem Wort, für Tooltip, Vorleser und Chatspalte. */
  const teamState = (id: TeamId): { word: string; tone: 'wait' | 'live' | 'idle' } => (waiting.has(id) ? { word: 'wartet auf dich', tone: 'wait' } : busy[id] ? { word: 'läuft', tone: 'live' } : { word: 'bereit', tone: 'idle' })
  // Chatspalte neben der Symbolleiste: die Chats des offenen Teams (wie die Inbox-Spalte bei admin-OS), beim Master dessen Chats.
  const ctxTeam = activeTeam ? TEAMS.find((t) => t.id === activeTeam) : undefined
  const ctxMaster = !ctxTeam && (screen.kind === 'master' || (screen.kind === 'chat' && !!shown && !shown.team)) && masterChats.length > 0

  return (
    <div className="shell">
    <TabBar tabs={tabInfos} active={tabState.active} onSelect={selectTab} onClose={closeTab} onAdd={() => addTab()} extra={<RecorderBar />} />
    <div className="app">
      <nav id="hauptnavigation" className={`nav rail${railOpen ? ' open' : ''}${window.bax.platform === 'darwin' ? ' mac' : ''}`} aria-label="Hauptnavigation" hidden={navHidden}>
        <Identity onConnections={() => setScreen({ kind: 'connections' })} onHide={() => setNavHidden(true)} />
        <div className="rail-scroll">
          <div className="rail-group">
            <Tip text={`Suchen (${mod}K)`} side="right" off={railOpen}>
              <button className="rail-btn" aria-label="Suchen" onClick={() => setPalette(true)} aria-keyshortcuts={window.bax.platform === 'darwin' ? 'Meta+K' : 'Control+K'}>
                <span className="rail-ico" aria-hidden="true">
                  <IconSearch size={18} />
                </span>
                <span className="rail-label" aria-hidden="true">
                  Suchen
                </span>
                <span className="rail-key" aria-hidden="true">
                  {mod}K
                </span>
              </button>
            </Tip>
            {item('overview', 'Übersicht', IconDashboard)}
            {item('master', 'Master', IconTray, open)}
            {item('termine', 'Termine', IconCalendar)}
            {item('claude', 'Claude-App', IconBubble)}
          </div>
          <hr className="rail-rule" />
          <div className="rail-group" role="group" aria-label="Teams">
            {TEAMS.map((t) => {
              const st = teamState(t.id)
              return (
                <Tip key={t.id} text={`${t.name}: ${st.word}`} side="right" off={railOpen}>
                  <button className="rail-btn rail-team" aria-label={`${t.name}, ${st.word}`} aria-current={activeTeam === t.id ? 'page' : undefined} onClick={(e) => (e.ctrlKey || e.metaKey ? addTab({ kind: 'chat', team: t.id }) : openTeam(t.id))}>
                    <span className="rail-ico" aria-hidden="true">
                      <TeamTile team={t.id} />
                      {st.tone !== 'idle' && <span className={`rail-lamp ${st.tone}`} />}
                    </span>
                    <span className="rail-label" aria-hidden="true">
                      {t.name}
                    </span>
                    {st.tone !== 'idle' && (
                      <span className={`rail-state ${st.tone}`} aria-hidden="true">
                        {st.tone === 'wait' ? 'wartet' : 'läuft'}
                      </span>
                    )}
                  </button>
                </Tip>
              )
            })}
          </div>
          <hr className="rail-rule" />
          <div className="rail-group" role="group" aria-label="Werkzeuge">
            {item('board', 'Referenz-Board', IconPin)}
            {item('medien', 'Medien', IconGallery, newArtifact && screen.kind !== 'medien' ? 1 : 0)}
            {item('images', 'Bilder', IconPicture)}
            {item('video', 'Video', IconFilm)}
            {item('motion', 'Motion', IconMotion)}
            {item('memory', 'Gedächtnis', IconGraph)}
            {item('skills', 'Skills und Lernen', IconMortarboard, proposals)}
          </div>
        </div>
        <div className="rail-foot">
          <UpdateButton />
          {item('connections', 'Einstellungen', IconSliders)}
          <Tip text="Leiste aufklappen" side="right" off={railOpen}>
            <button type="button" className="rail-btn rail-toggle" aria-label={railOpen ? 'Leiste einklappen' : 'Leiste aufklappen'} aria-expanded={railOpen} aria-controls="hauptnavigation" onClick={toggleRail}>
              <span className="rail-ico" aria-hidden="true">
                <IconChevrons size={18} />
              </span>
              <span className="rail-label" aria-hidden="true">
                Einklappen
              </span>
            </button>
          </Tip>
        </div>
      </nav>
      {!navHidden && ctxTeam && (
        <aside className="nav-ctx" aria-label={`Chats von ${ctxTeam.name}`}>
          <div className="ctx-head">
            <TeamTile team={ctxTeam.id} />
            <div className="ctx-id">
              <h2 className="ctx-title">{ctxTeam.name}</h2>
              <span className={`ctx-state ${teamState(ctxTeam.id).tone}`}>
                <span className={`chat-lamp ${teamState(ctxTeam.id).tone === 'wait' ? 'lamp-wartet' : teamState(ctxTeam.id).tone === 'live' ? 'lamp-arbeitet' : 'lamp-ruhig'}`} aria-hidden="true" />
                {teamState(ctxTeam.id).word}
              </span>
            </div>
          </div>
          {(() => {
            const { shown: list, more } = sidebarChats(chats ?? [], ctxTeam.id, shownId ?? undefined)
            const archived = (chats ?? []).some((c) => c.team === ctxTeam.id && c.archived)
            return (
              <div className="ctx-scroll">
                <div className="ctx-label">Chats</div>
                {list.length === 0 && <p className="ctx-empty">Noch kein Chat. Fang mit „Neuer Chat“ an.</p>}
                <ul className="nav-chats" aria-label={`Chats von ${ctxTeam.name}`}>
                  {list.map(chatRow)}
                  {(more > 0 || archived) && (
                    <li>
                      <button type="button" className="nav-chat more" aria-current={screen.kind === 'chats' && screen.team === ctxTeam.id ? 'page' : undefined} onClick={() => setScreen({ kind: 'chats', team: ctxTeam.id })}>
                        <span className="grow">{more > 0 ? `Alle (${more + list.length})` : 'Alle und Archiv'}</span>
                      </button>
                    </li>
                  )}
                </ul>
              </div>
            )
          })()}
        </aside>
      )}
      {!navHidden && ctxMaster && (
        <aside className="nav-ctx" aria-label="Chats beim Master">
          <div className="ctx-head">
            <TeamTile team="master" />
            <div className="ctx-id">
              <h2 className="ctx-title">Master</h2>
              <span className="ctx-state idle">{open > 0 ? `${open} offen` : 'nichts offen'}</span>
            </div>
          </div>
          <div className="ctx-scroll">
            <div className="ctx-label">Chats</div>
            <ul className="nav-chats" aria-label="Chats beim Master">
              {masterChats.map(chatRow)}
            </ul>
          </div>
        </aside>
      )}
      <main className={`${PAGES.has(screen.kind) ? 'main page' : 'main'}${screen.kind === 'overview' ? ' lit-main' : ''}${screen.kind === 'board' || screen.kind === 'medien' ? ' bo-main' : ''}`}>
        <TopBar calm={screen.kind === 'overview'} team={activeTeam} newChat={newChat} onNewChat={setNewChat} onOpenMaster={() => setScreen({ kind: 'master' })} onOpenSkills={() => setScreen({ kind: 'skills' })} onOpenChat={openChat} onOpenConnections={() => openConnections('diktat')} />
        <Absturzschutz wo={`${screen.kind} ${shownId ?? ''}`.trim()} onWeg={() => setScreen({ kind: 'overview' })}>
          {screen.kind === 'chat' && (shownTeam || shown) && <Chat key={shown?.id ?? `neu-${shownTeam?.id}`} team={shownTeam} chat={shown} onSend={markBusy} onOpenConnections={openConnections} />}
          {screen.kind === 'chats' && <ChatsScreen team={TEAMS.find((t) => t.id === screen.team)!} chats={chats} onOpen={openChat} onNew={() => setNewChat(true)} />}
          {screen.kind === 'overview' && <Overview busy={busy} chats={chats} onNewChat={() => setNewChat(true)} onOpenTeam={openFromMaster} onOpenChat={openChat} onOpenCard={openCard} onOpenMaster={() => setScreen({ kind: 'master' })} onOpenBoard={() => setScreen({ kind: 'board' })} onOpenTermine={() => setScreen({ kind: 'termine' })} onOpenConnections={openConnections} onSent={markBusy} />}
          {screen.kind === 'termine' && <Termine onOpenConnections={() => openConnections('kalender')} />}
          {screen.kind === 'memory' && <Memory />}
          {screen.kind === 'master' && <Master onOpenTeam={openFromMaster} />}
          {screen.kind === 'connections' && <Connections focus={connFocus} />}
          {screen.kind === 'board' && <Board key="board" focus={boardFocus} inboxAt={boardInbox} onOpenTeam={openTeam} />}
          {screen.kind === 'medien' && <Board key="medien" medien focus={boardFocus} onOpenTeam={openTeam} />}
          {screen.kind === 'images' && <Images onOpenConnections={() => openConnections('bilder')} onOpenCard={openCard} onOpenTeam={openTeam} onSent={markBusy} />}
          {screen.kind === 'skills' && <SkillsScreen onOpenTeam={openTeam} />}
          {screen.kind === 'video' && <VideoEditor onOpenCard={openCard} />}
          {screen.kind === 'motion' && <Motion onOpenTeam={openTeam} onOpenConnections={() => openConnections('motion')} />}
        </Absturzschutz>
        {(claudeUsed || screen.kind === 'claude') && <ClaudeTab hidden={screen.kind !== 'claude'} />}
      </main>
      {implIds && <ImplementDialog elementIds={implIds} onClose={() => setImplIds(null)} onStarted={openChat} />}
      {palette && <Palette busy={busy} chats={chats ?? []} onClose={() => setPalette(false)} onGo={paletteGo} onSent={markBusy} />}
      <CloudThumbs /> {/* Cloud-Eingang: Vorschaubilder für den Board-Auszug */}
      <CloudArrivals
        onOpen={() => {
          setBoardInbox(Date.now())
          setScreen({ kind: 'board' })
        }}
      />
    </div>
    </div>
  )
}

/** Identitätszeile mit Menü: Verbindungen, Vault, Einstellungen, Seitenleiste. */
function Identity({ onConnections, onHide }: { onConnections: () => void; onHide: () => void }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [naming, setNaming] = useState(false)
  /** Ergebnis von „Nach Updates suchen“, steht als Hinweis im Menü. */
  const [updateNote, setUpdateNote] = useState('')
  const name = useUserName()
  const trigger = useRef<HTMLButtonElement>(null)
  /*
   * Das Menü steht fest im Fenster (Portal), nicht in der Leiste: die Leiste schneidet für das Aufklappen alles ab, was
   * über ihre Breite ragt, eingeklappt wie aufgeklappt.
   */
  const pop = useRef<HTMLDivElement>(null)
  const popStyle = usePopPlace(trigger, pop, open)
  const close = (restore: boolean): void => {
    setOpen(false)
    if (restore) trigger.current?.focus()
  }
  return (
    <div className="identity">
      {/* In der Symbolleiste steht nur das Zeichen; der Name bleibt für Vorleser im Knopf. */}
      <button ref={trigger} className="identity-btn" aria-label="BaxOS-Menü" title="BaxOS" aria-haspopup="menu" aria-expanded={open} onMouseDown={(e) => open && e.stopPropagation()} onClick={() => setOpen((o) => !o)} onKeyDown={(e) => e.key === 'ArrowDown' && (e.preventDefault(), setOpen(true))}>
        <img className="brand-logo" src={logoUrl} alt="" aria-hidden="true" />
        <span className="rail-label identity-name" aria-hidden="true">
          BaxOS
        </span>
      </button>
      {open &&
        createPortal(
          <div ref={pop} className="pop identity-pop" style={popStyle}>
            <Menu
              label="BaxOS"
              className="identity-menu"
              items={[
                { id: 'name', label: 'Wie soll ich dich nennen?', icon: IconPerson, hint: name || undefined },
                { id: 'connections', label: 'Einstellungen', icon: IconSliders },
                { id: 'update', label: 'Nach Updates suchen', icon: IconDownloadLine, hint: updateNote || undefined },
                { id: 'vault', label: 'Gedächtnis-Ordner öffnen', icon: IconFolderOpen },
                { id: 'settings', label: 'Einstellungsdatei öffnen', icon: IconDocSettings },
                { id: 'hide', label: 'Seitenleiste ausblenden', icon: IconPanelLeftClose, hint: `${mod}B` }
              ]}
              onClose={close}
              onSelect={(id) => {
                if (id === 'update') {
                  setUpdateNote('sucht')
                  void checkNow().then(setUpdateNote)
                  return
                }
                close(id !== 'hide' && id !== 'connections' && id !== 'name')
                if (id === 'name') setNaming(true)
                else if (id === 'connections') onConnections()
                else if (id === 'vault') void window.bax.openVault()
                else if (id === 'settings') void window.bax.openSettings()
                else onHide()
              }}
            />
          </div>,
          document.body
        )}
      {naming && (
        <NameDialog
          initial={name ?? ''}
          onClose={() => {
            setNaming(false)
            trigger.current?.focus()
          }}
        />
      )}
    </div>
  )
}

/** „Wie soll ich dich nennen?“: ein Feld, gespeichert in den Einstellungen. Leer heißt nur „Guten Abend“. */
function NameDialog({ initial, onClose }: { initial: string; onClose: () => void }): React.JSX.Element {
  const [value, setValue] = useState(initial)
  const [error, setError] = useState('')
  return (
    <Dialog
      size="s"
      title="Wie soll ich dich nennen?"
      onClose={onClose}
      onSubmit={(e) => {
        e.preventDefault()
        void saveUserName(value).then(onClose, () => setError('Speichern ging nicht. Versuch es noch einmal.'))
      }}
      foot={
        <>
          {error && (
            <p className="error-text" role="alert">
              {error}
            </p>
          )}
          <span className="grow" />
          <button type="button" className="btn ghost" onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="btn primary">
            Speichern
          </button>
        </>
      }
    >
      <label className="field">
        Name in der Begrüßung
        <input value={value} maxLength={40} placeholder="Thomas" onChange={(e) => setValue(e.target.value)} />
      </label>
    </Dialog>
  )
}
