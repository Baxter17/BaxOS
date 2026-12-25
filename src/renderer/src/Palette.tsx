import { useEffect, useMemo, useRef, useState } from 'react'
import { type LucideIcon } from 'lucide-react'
import { IconArrowLeft, IconBubble, IconCalendar, IconDashboard, IconDocument, IconEnter, IconFilm, IconGallery, IconGamepad, IconGraph, IconGrid, IconMic, IconMortarboard, IconMotion, IconPanelLeft, IconPicture, IconPin, IconPlay, IconPlus, IconSearch, IconSend, IconSliders, IconTray } from './icons'
import { useExit } from './bewegung'
import { TEAMS, type Card, type ChatView, type NoteMeta, type TeamId, type Workflow } from '../../shared/types'
import { LAMP_LABEL } from '../../shared/chats'
import { AREA_LABEL, AutoTextarea, CARD_KIND, IconButton, teamColor, teamName, type Area } from './ui'
import { DICTATE_EVENT, MIC_KEY_LABEL } from './Mic'
import { flowFields } from './FlowForm'
import { placeholderLabel } from '../../shared/placeholders'

export type PaletteTarget = { kind: 'area'; area: Area } | { kind: 'team'; team: TeamId } | { kind: 'chat'; id: string } | { kind: 'new-chat' } | { kind: 'card'; id: string } | { kind: 'note'; id: string } | { kind: 'sidebar' }

interface Props {
  busy: Record<string, boolean>
  /** Chats zum Suchen und Öffnen. */
  chats: ChatView[]
  onClose: () => void
  onGo: (target: PaletteTarget) => void
  onSent: (team: TeamId) => void
}

interface Item {
  id: string
  group: string
  label: string
  hint?: string
  icon?: LucideIcon
  team?: TeamId
  keywords?: string
  run: () => void
}

type Mode = { kind: 'root' } | { kind: 'task'; team: TeamId } | { kind: 'flow'; flow: Workflow }

const AREA_ICON: Record<Area, LucideIcon> = { overview: IconDashboard, master: IconTray, claude: IconBubble, termine: IconCalendar, board: IconPin, medien: IconGallery, images: IconPicture, video: IconFilm, motion: IconMotion, memory: IconGraph, skills: IconMortarboard, connections: IconSliders }
const norm = (s: string): string => s.toLocaleLowerCase('de-DE').normalize('NFD').replace(/[̀-ͯ]/g, '')

/** Chats zur Suche: ohne Suchtext die fünf jüngsten, sonst alle mit passendem Titel oder Team (Archiv zuletzt). */
function chatHits(chats: ChatView[], q: string): ChatView[] {
  const sorted = [...chats].sort((a, b) => Number(!!a.archived) - Number(!!b.archived) || b.updatedAt.localeCompare(a.updatedAt))
  if (!q) return sorted.filter((c) => !c.archived).slice(0, 5)
  return sorted.filter((c) => q.split(/\s+/).every((w) => norm(`${c.title} ${c.team ? teamName(c.team) : 'master'}`).includes(w))).slice(0, 8)
}

/** Befehlspalette (Strg/Cmd+K): Bereiche ansteuern, Aufgaben schicken, Workflows starten, Notizen und Karten finden. */
export function Palette({ busy, chats, onClose, onGo, onSent }: Props): React.JSX.Element {
  const backdrop = useExit<HTMLDivElement>()
  const [mode, setMode] = useState<Mode>({ kind: 'root' })
  const [query, setQuery] = useState('')
  const [text, setText] = useState('')
  const [values, setValues] = useState<Record<string, string>>({})
  const [index, setIndex] = useState(0)
  const [flows, setFlows] = useState<Workflow[]>([])
  const [notes, setNotes] = useState<NoteMeta[]>([])
  const [cards, setCards] = useState<Card[]>([])
  const [error, setError] = useState('')
  const [sending, setSending] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const area = useRef<HTMLTextAreaElement>(null)
  const list = useRef<HTMLDivElement>(null)

  useEffect(() => void window.bax.workflows().then(setFlows), [])

  // Beim Schließen bekommt das Element den Fokus zurück, das ihn vorher hatte.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    return () => {
      if (before?.isConnected) before.focus()
    }
  }, [])

  // Notizen und Karten erst ab zwei Zeichen suchen, die letzte Anfrage gewinnt.
  useEffect(() => {
    const q = query.trim()
    if (q.length < 2) {
      setNotes([])
      setCards([])
      return
    }
    let alive = true
    const t = setTimeout(() => {
      void window.bax.notes(q).then((n) => alive && setNotes(n.slice(0, 6)))
      void window.bax.cards(q, '').then((c) => alive && setCards(c.slice(0, 6)))
    }, 120)
    return () => {
      alive = false
      clearTimeout(t)
    }
  }, [query])

  useEffect(() => {
    setError('')
    if (mode.kind === 'root') input.current?.focus()
    else area.current?.focus()
  }, [mode])

  const items = useMemo((): Item[] => {
    const go = (target: PaletteTarget) => () => onGo(target)
    const all: Item[] = [
      ...(Object.keys(AREA_LABEL) as Area[]).map((a) => ({ id: `area-${a}`, group: 'Gehe zu', label: AREA_LABEL[a], icon: AREA_ICON[a], ...(a === 'connections' ? { keywords: 'verbindungen konten modelle cloud diktat updates' } : {}), run: go({ kind: 'area', area: a }) })),
      ...TEAMS.map((t) => ({ id: `team-${t.id}`, group: 'Gehe zu', label: `${t.name}-Chat`, team: t.id, hint: busy[t.id] ? 'arbeitet' : undefined, keywords: `team ${t.focus}`, run: go({ kind: 'team', team: t.id }) })),
      // In der Gruppe „Aufgabe“, direkt vor „Aufgabe an …“: Gruppen müssen zusammenhängen, ihr Name ist der Schlüssel.
      { id: 'new-chat', group: 'Aufgabe', label: 'Neuer Chat', icon: IconPlus, hint: window.bax.platform === 'darwin' ? '⌘N' : 'Strg+N', keywords: 'chat anlegen master team', run: go({ kind: 'new-chat' }) },
      ...TEAMS.map((t) => ({ id: `task-${t.id}`, group: 'Aufgabe', label: `Aufgabe an ${t.name}`, icon: IconSend, team: t.id, hint: busy[t.id] ? 'arbeitet gerade' : undefined, keywords: 'senden auftrag', run: () => setMode({ kind: 'task', team: t.id }) })),
      ...flows.map((f) => ({ id: `flow-${f.id}`, group: 'Workflow starten', label: f.name, icon: IconPlay, team: f.team, hint: teamName(f.team), keywords: `workflow ${f.auftrag}`, run: () => setMode({ kind: 'flow', flow: f }) })),
      // ROBLOX-ANSICHT: öffnet auch den Chat des Teams, dort steht der Fortschritt.
      { id: 'roblox-ansicht', group: 'Roblox', label: 'Aktuelle Version in Roblox Studio öffnen', icon: IconGamepad, keywords: 'roblox spiel ansehen testen main place', run: () => (void window.bax.robloxAnsichtOeffnen(), onGo({ kind: 'team', team: 'roblox' })) },
      { id: 'sidebar', group: 'Darstellung', label: 'Seitenleiste ein- oder ausblenden', icon: IconPanelLeft, keywords: 'navigation', run: go({ kind: 'sidebar' }) },
      // Diktat im sichtbaren Eingabefeld (Chat oder Schnellfeld der Übersicht).
      { id: 'dictate', group: 'Diktat', label: 'Diktat starten oder beenden', icon: IconMic, hint: MIC_KEY_LABEL, keywords: 'mikrofon sprechen sprache aufnahme', run: () => (onClose(), setTimeout(() => window.dispatchEvent(new Event(DICTATE_EVENT)), 60)) }
    ]
    const q = norm(query.trim())
    const found = q
      ? all
          .map((i) => ({ i, hay: norm(`${i.label} ${i.keywords ?? ''}`), lab: norm(i.label) }))
          .filter((x) => q.split(/\s+/).every((w) => x.hay.includes(w)))
          .sort((a, b) => Number(b.lab.startsWith(q)) - Number(a.lab.startsWith(q)))
          .map((x) => x.i)
      : all.filter((i) => i.group !== 'Darstellung')
    return [
      ...found,
      ...cards.map((c) => ({ id: `card-${c.id}`, group: 'Board-Karten', label: c.title, icon: IconGrid, hint: `${CARD_KIND[c.kind]} · ${c.category}`, run: go({ kind: 'card', id: c.id }) })),
      ...chatHits(chats, q).map((c) => ({ id: `chat-${c.id}`, group: 'Chats', label: c.title, icon: IconBubble, team: c.team, hint: [c.team ? teamName(c.team) : 'beim Master', LAMP_LABEL[c.state], c.archived ? 'archiviert' : ''].filter(Boolean).join(' · '), run: go({ kind: 'chat', id: c.id }) })),
      ...notes.map((n) => ({ id: `note-${n.id}`, group: 'Notizen', label: n.title, icon: IconDocument, hint: n.team, run: go({ kind: 'note', id: n.id }) }))
    ]
  }, [query, flows, cards, notes, busy, chats, onGo])

  useEffect(() => setIndex(0), [query])
  const active = items[Math.min(index, items.length - 1)]

  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [index, items])

  const fields = mode.kind === 'flow' ? flowFields(mode.flow) : []
  const multi = fields.length > 1
  const send = (): void => {
    const t = text.trim()
    if ((!t && !multi) || sending) return
    if (mode.kind === 'task') {
      onSent(mode.team)
      void window.bax.send(mode.team, t)
      onGo({ kind: 'team', team: mode.team })
    } else if (mode.kind === 'flow') {
      setSending(true)
      void window.bax
        .runWorkflow(mode.flow.id, mode.flow.team, multi ? values : { [fields[0]]: t })
        .then((err) => (err ? setError(err) : onGo({ kind: 'team', team: mode.flow.team })))
        .catch(() => setError('Der Workflow konnte nicht gestartet werden.'))
        .finally(() => setSending(false))
    }
  }

  const back = (): void => {
    setMode({ kind: 'root' })
    setText('')
    setValues({})
  }

  const onKey = (e: React.KeyboardEvent): void => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      if (mode.kind === 'root') onClose()
      else back()
    } else if (e.key === 'Tab') {
      // Fokus bleibt in der Palette: es gibt genau ein Eingabefeld.
      e.preventDefault()
    } else if (mode.kind === 'root') {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        if (!items.length) return
        const d = e.key === 'ArrowDown' ? 1 : -1
        setIndex((i) => (Math.min(i, items.length - 1) + d + items.length) % items.length)
      } else if (e.key === 'Home' && e.ctrlKey) setIndex(0)
      else if (e.key === 'Enter') {
        e.preventDefault()
        active?.run()
      }
    } else if (e.key === 'Backspace' && !text) {
      e.preventDefault()
      back()
    }
  }

  const groups: { name: string; items: Item[] }[] = []
  for (const i of items) {
    const g = groups.at(-1)
    if (g && g.name === i.group) g.items.push(i)
    else groups.push({ name: i.group, items: [i] })
  }

  const subTitle = mode.kind === 'task' ? `Aufgabe an ${teamName(mode.team)}` : mode.kind === 'flow' ? `Workflow „${mode.flow.name}“` : ''
  const subTeam = mode.kind === 'task' ? mode.team : mode.kind === 'flow' ? mode.flow.team : null

  return (
    <div
      ref={backdrop}
      className="palette-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="palette panel" role="dialog" aria-modal="true" aria-label="Befehlspalette" onKeyDown={onKey}>
        {mode.kind === 'root' ? (
          <>
            <div className="palette-input">
              <IconSearch size={16} strokeWidth={1.5} aria-hidden="true" />
              <input
                ref={input}
                role="combobox"
                aria-expanded="true"
                aria-controls="palette-list"
                aria-activedescendant={active ? `pal-${active.id}` : undefined}
                aria-autocomplete="list"
                aria-label="Befehl, Bereich, Notiz oder Karte suchen"
                placeholder="Suchen oder Befehl"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                spellCheck={false}
              />
            </div>
            <div className="palette-list" id="palette-list" role="listbox" aria-label="Treffer" ref={list}>
              {items.length === 0 && <p className="palette-empty">{query.trim().length < 2 ? 'Nichts gefunden, Notizen und Karten ab zwei Zeichen' : 'Nichts gefunden'}</p>}
              {groups.map((g) => (
                <div key={g.name} role="group" aria-labelledby={`palg-${g.name}`}>
                  <div className="palette-group" id={`palg-${g.name}`} role="presentation">
                    {g.name}
                  </div>
                  {g.items.map((i) => {
                    const Icon = i.icon
                    const selected = i === active
                    return (
                      <div
                        key={i.id}
                        id={`pal-${i.id}`}
                        role="option"
                        aria-selected={selected}
                        className="palette-item"
                        onMouseMove={() => !selected && setIndex(items.indexOf(i))}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => i.run()}
                      >
                        <span className="nav-icon" aria-hidden="true">
                          {Icon ? <Icon size={16} strokeWidth={1.5} /> : <span className="dot" style={{ background: teamColor(i.team!) }} />}
                        </span>
                        <span className="grow ellipsis">{i.label}</span>
                        {i.hint && <span className="muted">{i.hint}</span>}
                        {selected && <IconEnter size={16} strokeWidth={1.5} className="palette-enter" aria-hidden="true" />}
                      </div>
                    )
                  })}
                </div>
              ))}
            </div>
          </>
        ) : (
          <div className="palette-sub">
            <div className="palette-sub-head">
              <IconButton icon={IconArrowLeft} label="Zurück" tip="Zurück (Esc)" tabIndex={-1} onClick={back} />
              {subTeam && <span className="dot" aria-hidden="true" style={{ background: teamColor(subTeam) }} />}
              <span className="grow">{subTitle}</span>
              {subTeam && busy[subTeam] && <span className="muted">arbeitet gerade</span>}
            </div>
            {multi ? (
              <form
                className="palette-fields"
                onSubmit={(e) => {
                  e.preventDefault()
                  send()
                }}
              >
                {fields.map((f, i) => (
                  <label key={f}>
                    {placeholderLabel(f)}
                    <input autoFocus={i === 0} value={values[f] ?? ''} onChange={(e) => setValues({ ...values, [f]: e.target.value })} />
                  </label>
                ))}
                <button type="submit" hidden />
              </form>
            ) : (
            <AutoTextarea
              ref={area}
              aria-label={mode.kind === 'task' ? `${subTitle}, Enter sendet` : 'Eingabe für diesen Lauf, Enter startet'}
              placeholder={mode.kind === 'task' ? 'Was soll das Team tun' : 'Thema'}
              rows={2}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onEnter={send}
            />
            )}
            {error && (
              <p className="error-text" role="alert">
                {error}
              </p>
            )}
            <div className="palette-foot">
              <span>
                <kbd>Enter</kbd> {mode.kind === 'task' ? 'sendet' : 'startet'}
              </span>
              <span>
                <kbd>Umschalt</kbd>+<kbd>Enter</kbd> neue Zeile
              </span>
              <span>
                <kbd>Esc</kbd> zurück
              </span>
            </div>
          </div>
        )}
        {mode.kind === 'root' && (
          <div className="palette-foot">
            <span>
              <kbd>↑</kbd>
              <kbd>↓</kbd> auswählen
            </span>
            <span>
              <kbd>Enter</kbd> ausführen
            </span>
            <span>
              <kbd>Esc</kbd> schließen
            </span>
          </div>
        )}
      </div>
    </div>
  )
}
