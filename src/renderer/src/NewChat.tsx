import { useEffect, useRef, useState } from 'react'
import { TEAMS, type ChatTarget, type TeamId } from '../../shared/types'
import { useMic } from './Mic'
import { AutoTextarea, teamColor, teamName, Tip, useOutside } from './ui'
import { IconArrowUp, IconSpark } from './icons'
import { useExitOf } from './bewegung'

/** Auswahl „Master entscheidet“ oder ein Team, als Chips mit Pfeiltasten. */
export function TargetChips({ value, onChange, label, busy }: { value: ChatTarget; onChange: (t: ChatTarget) => void; label: string; busy?: Record<string, boolean> }): React.JSX.Element {
  const all: ChatTarget[] = ['master', ...TEAMS.map((t) => t.id)]
  const box = useRef<HTMLDivElement>(null)
  const move = (e: React.KeyboardEvent): void => {
    const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
    if (!d) return
    e.preventDefault()
    const next = all[(all.indexOf(value) + d + all.length) % all.length]
    onChange(next)
    requestAnimationFrame(() => box.current?.querySelector<HTMLButtonElement>(`[data-target="${next}"]`)?.focus())
  }
  return (
    <div ref={box} className="target-chips" role="radiogroup" aria-label={label} onKeyDown={move}>
      {all.map((t) => (
        <button key={t} type="button" role="radio" data-target={t} aria-checked={value === t} tabIndex={value === t ? 0 : -1} className={value === t ? 'target-chip on' : 'target-chip'} onClick={() => onChange(t)}>
          {t === 'master' ? <IconSpark size={16} strokeWidth={1.5} aria-hidden="true" /> : <span className="dot" aria-hidden="true" style={{ background: teamColor(t) }} />}
          {t === 'master' ? 'Master entscheidet' : teamName(t)}
          {t !== 'master' && busy?.[t] && <span className="sr-only">, arbeitet gerade</span>}
        </button>
      ))}
    </div>
  )
}

/**
 * Kleines Fenster an der Kopfleiste: Auftrag (mit Diktat) und Wahl „Master entscheidet“ oder Team.
 * Enter legt den Chat an, startet die Aufgabe und öffnet den Chat. Ohne Text mit Team: ein leerer Chat.
 */
export function NewChatDialog({ initial, onClose, onOpen, onOpenConnections }: { initial?: TeamId; onClose: (restore: boolean) => void; onOpen: (chatId: string) => void; onOpenConnections: () => void }): React.JSX.Element {
  const [text, setText] = useState('')
  const [target, setTarget] = useState<ChatTarget>(initial ?? 'master')
  const [error, setError] = useState('')
  const [sending, setSending] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useExitOf(box)
  const area = useRef<HTMLTextAreaElement>(null)
  const mic = useMic({ target: area, value: text, setValue: (v) => (setText(v), setError('')), onOpenConnections })
  useOutside(box, () => onClose(false))
  useEffect(() => area.current?.focus(), [])

  const empty = !text.trim()
  const blocked = (empty && target === 'master') || mic.recording || sending
  const submit = (): void => {
    if (blocked) {
      if (empty && target === 'master') setError('Schreib, was zu tun ist, oder wähl ein Team für einen leeren Chat.')
      return
    }
    setSending(true)
    void window.bax
      .newChat(text.trim(), target)
      .then((r) => {
        if (r.error || !r.chatId) return setError(r.error || 'Der Chat ließ sich nicht anlegen.')
        onOpen(r.chatId)
        onClose(false)
      })
      .catch(() => setError('Der Chat ließ sich nicht anlegen.'))
      .finally(() => setSending(false))
  }

  return (
    <div
      ref={box}
      className="newchat"
      role="dialog"
      aria-label="Neuer Chat"
      data-mic-scope=""
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !e.defaultPrevented && !mic.recording) {
          e.preventDefault()
          e.stopPropagation()
          onClose(true)
        }
      }}
    >
      <form
        className="composer newchat-card"
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <AutoTextarea
          ref={area}
          className="composer-plain"
          aria-label="Was soll passieren"
          placeholder="Reel-Hooks zu Nebenkosten"
          rows={2}
          value={text}
          onChange={(e) => {
            setText(e.target.value)
            setError('')
          }}
          onEnter={submit}
        />
        {mic.status}
        <TargetChips value={target} onChange={(t) => (setTarget(t), setError(''))} label="Wer übernimmt" />
        <div className="composer-bar">
          <span className={error ? 'error-text grow' : 'muted grow newchat-hint'} role={error ? 'alert' : 'status'}>
            {error || (target === 'master' ? (empty ? 'Schreib, was zu tun ist' : 'Der Master wählt das Team') : empty ? `Leerer Chat bei ${teamName(target)}` : '')}
          </span>
          {mic.button}
          <Tip text={empty && target !== 'master' ? 'Leeren Chat anlegen (Enter)' : 'Chat anlegen und starten (Enter)'}>
            <button className="send" type="submit" aria-label={empty && target !== 'master' ? 'Leeren Chat anlegen' : 'Chat anlegen und starten'} disabled={blocked}>
              <IconArrowUp size={16} strokeWidth={2} aria-hidden="true" />
            </button>
          </Tip>
        </div>
      </form>
    </div>
  )
}
