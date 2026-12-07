import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Suggestion, TeamId } from '../../shared/types'
import { MasterAvatar, needsYou, useAttention } from './Master'
import { NewChatDialog } from './NewChat'
import { teamColor, teamName, Tip, useMedia, useOutside } from './ui'
import './topbar.css'
import { IconBulb, IconMortarboard, IconPlus } from './icons'
import { useExitOf } from './bewegung'

const mod = window.bax.platform === 'darwin' ? '⌘' : 'Strg+'

/** Offene Vorschläge, live über „library:changed“. */
function useSuggestions(): Suggestion[] {
  const [list, setList] = useState<Suggestion[]>([])
  useEffect(() => {
    const load = (): void => void window.bax.suggestions().then((x) => setList(x.filter((s) => s.status === 'offen')))
    load()
    return window.bax.onLibraryChanged(load)
  }, [])
  return list
}

/** Art eines Vorschlags in drei Wörtern. */
const kindLabel = (s: Suggestion): string => {
  const from = s.fromTeam === 'lernen' ? 'aus Lernmaterial' : `von ${teamName(s.fromTeam)}`
  if (s.kind === 'skill') return `Skill ${from}`
  if (s.kind === 'skill-update') return s.fromTeam === s.toTeam ? 'Skill-Änderung' : `Neue Fassung ${from}`
  if (s.kind === 'skill-neu') return s.fromTeam === s.toTeam ? 'Aus einer Aufgabe' : s.fromTeam === 'lernen' ? 'Aus Lernmaterial' : `Skill ${from}`
  return `Notiz ${from}`
}

/**
 * Feste Leiste oben rechts im Hauptbereich, auf jeder Ansicht gleich: Master, Vorschläge, Neuer Chat.
 * Der Master ist ein Abzeichen mit Figur (0.30): „Master ist ruhig“ oder „N warten“ mit Akzent. Die Vorschläge
 * leuchten nur, wenn beim Master nichts wartet. Die Breite steht als
 * --topbar-w am Hauptbereich, damit die Kopfzeile der Ansicht ihre Aktionen links daneben stellt.
 */
export function TopBar({ newChat, onNewChat, onOpenMaster, onOpenSkills, onOpenChat, onOpenConnections, team, calm }: { calm?: boolean; newChat: boolean; onNewChat: (open: boolean) => void; onOpenMaster: () => void; onOpenSkills: () => void; onOpenChat: (chatId: string) => void; onOpenConnections: () => void; team?: TeamId }): React.JSX.Element {
  const { items } = useAttention()
  const sugs = useSuggestions()
  const [list, setList] = useState(false)
  const narrow = useMedia('(max-width: 1099px)')
  const bar = useRef<HTMLDivElement>(null)
  const newBtn = useRef<HTMLButtonElement>(null)
  const sugBtn = useRef<HTMLButtonElement>(null)

  const open = items ? needsYou(items).length : 0
  const faults = items?.filter((i) => !i.resolved && (i.kind === 'fehler' || i.kind === 'neustart')).length ?? 0
  const proposals = sugs.length
  const masterTip = [open === 0 ? 'Nichts offen.' : open === 1 ? 'Ein Eintrag braucht dich.' : `${open} Einträge brauchen dich.`, faults ? (faults === 1 ? 'Dazu ein Fehler.' : `Dazu ${faults} Fehler.`) : ''].filter(Boolean).join(' ')

  useLayoutEffect(() => {
    const el = bar.current
    const main = el?.parentElement
    if (!el || !main) return
    const set = (): void => main.style.setProperty('--topbar-w', `${Math.ceil(el.getBoundingClientRect().width)}px`)
    set()
    const ro = new ResizeObserver(set)
    ro.observe(el)
    return () => {
      ro.disconnect()
      main.style.removeProperty('--topbar-w')
    }
  }, [])

  // Strg/⌘+N, auch wenn das Menü den Tastendruck nicht abfängt.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'n') {
        e.preventDefault()
        onNewChat(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onNewChat])

  return (
    <div ref={bar} className="topbar" role="toolbar" aria-label="Kopfleiste">
      {/* Master als kleines Status-Abzeichen mit eigener Figur: ruhig, oder wie viele Punkte auf dich warten. */}
      <Tip text={`${masterTip} Klick öffnet den Master.`}>
        <button type="button" className={open ? 'master-badge waiting' : 'master-badge'} aria-label={`Master: ${open ? `${open} ${open === 1 ? 'wartet' : 'warten'} auf dich` : 'ist ruhig'}${faults ? `, ${faults} Fehler` : ''}`} onClick={onOpenMaster}>
          <MasterAvatar active={open > 0} />
          <span className="master-badge-text">{open ? `${open} ${open === 1 ? 'wartet' : 'warten'}` : narrow ? 'ruhig' : 'Master ist ruhig'}</span>
          {faults > 0 && <span className="master-badge-fault" aria-hidden="true" />}
        </button>
      </Tip>
      <div className="top-anchor">
        <Tip text={proposals ? 'Vorschläge zum Übernehmen' : 'Keine offenen Vorschläge'}>
          <button
            ref={sugBtn}
            type="button"
            className={proposals && !open ? 'top-chip lit' : 'top-chip'}
            aria-label={`Vorschläge, ${proposals ? `${proposals} offen` : 'keine offen'}`}
            aria-haspopup="dialog"
            aria-expanded={list}
            onClick={() => setList((x) => !x)}
          >
            <IconBulb size={16} strokeWidth={1.5} aria-hidden="true" />
            {!narrow && <span>Vorschläge</span>}
            {proposals > 0 && <span className="count">{proposals}</span>}
          </button>
        </Tip>
        {list && (
          <SuggestionList
            list={sugs}
            onClose={(restore) => {
              setList(false)
              if (restore) sugBtn.current?.focus()
            }}
            onOpenSkills={() => {
              setList(false)
              onOpenSkills()
            }}
          />
        )}
      </div>
      <div className="top-anchor">
        <Tip text={`Neuer Chat (${mod}N)`} describe={narrow}>
          <button ref={newBtn} type="button" className="top-new" aria-label={narrow ? 'Neuer Chat' : undefined} aria-keyshortcuts={window.bax.platform === 'darwin' ? 'Meta+N' : 'Control+N'} aria-haspopup="dialog" aria-expanded={newChat} onClick={() => onNewChat(!newChat)}>
            <IconPlus size={16} strokeWidth={1.5} aria-hidden="true" />
            {!narrow && <span>Neuer Chat</span>}
          </button>
        </Tip>
        {newChat && (
          <NewChatDialog
            initial={team}
            onOpenConnections={onOpenConnections}
            onOpen={onOpenChat}
            onClose={(restore) => {
              onNewChat(false)
              if (restore) newBtn.current?.focus()
            }}
          />
        )}
      </div>
    </div>
  )
}

/** Kleine Liste der offenen Vorschläge direkt an der Leiste. */
function SuggestionList({ list, onClose, onOpenSkills }: { list: Suggestion[]; onClose: (restore: boolean) => void; onOpenSkills: () => void }): React.JSX.Element {
  const box = useRef<HTMLDivElement>(null)
  useExitOf(box)
  const [busy, setBusy] = useState<string | null>(null)
  useOutside(box, () => onClose(false))
  useEffect(() => box.current?.focus(), [])
  const decide = (id: string, accept: boolean): void => {
    setBusy(id)
    void window.bax.decideSuggestion(id, accept).finally(() => setBusy(null))
  }
  return (
    <div
      ref={box}
      className="top-pop"
      tabIndex={-1}
      role="dialog"
      aria-label="Offene Vorschläge"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          onClose(true)
        }
      }}
    >
      <div className="top-pop-head">
        <h2 className="grow">Vorschläge</h2>
        <button type="button" className="btn ghost" onClick={onOpenSkills}>
          <IconMortarboard size={16} strokeWidth={1.5} aria-hidden="true" />
          Skills und Lernen
        </button>
      </div>
      {list.length === 0 && <p className="muted top-pop-empty">Nichts offen.</p>}
      {list.length > 0 && (
        <ul className="top-pop-list">
          {list.map((s) => (
            <li key={s.id} className="sug">
              <div className="sug-meta">
                <span className="dot" aria-hidden="true" style={{ background: teamColor(s.toTeam) }} />
                <span className="sug-team">Für {teamName(s.toTeam)}</span>
                <span className="muted">{kindLabel(s)}</span>
              </div>
              <p className="sug-title">{s.title}</p>
              {s.why && <p className="muted sug-why">{s.why}</p>}
              <div className="sug-actions">
                <button type="button" className="btn" disabled={busy === s.id} onClick={() => decide(s.id, true)}>
                  Übernehmen
                </button>
                <button type="button" className="btn ghost" disabled={busy === s.id} onClick={() => decide(s.id, false)}>
                  {s.kind === 'skill' && s.fromTeam !== s.toTeam ? 'Nicht für dieses Team' : 'Verwerfen'}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
