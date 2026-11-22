import { cloneElement, forwardRef, useCallback, useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type FocusEvent as ReactFocusEvent, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactElement, type ReactNode, type RefObject, type TextareaHTMLAttributes } from 'react'
import { createPortal } from 'react-dom'
import { Check, Info, type LucideIcon } from 'lucide-react'
import { TEAMS, type Card, type TaskStatus, type TeamId } from '../../shared/types'
import { placeTip, TIP_DELAY, type Placement, type Side } from './tooltip'

/** Einheitliche Kopfzeile: Pfad, Titel, rechts die Aktionen des Bereichs. */
export function PageHeader({ crumb, title, info, children }: { crumb: string; title: string; info?: ReactNode; children?: ReactNode }): React.JSX.Element {
  return (
    <header className="header">
      <div className="grow">
        <div className="crumb">{crumb}</div>
        {info ? (
          <div className="title-row">
            <h1 className="title">{title}</h1>
            <InfoTip text={info} label={`Hinweis zu ${title}`} side="bottom" />
          </div>
        ) : (
          <h1 className="title">{title}</h1>
        )}
      </div>
      {children && <div className="header-actions">{children}</div>}
    </header>
  )
}

/** Schaltfläche nur mit Symbol: Beschriftung für Vorleser und Tooltip kommen aus demselben Text, tip ergänzt ihn. */
export function IconButton({ icon: Icon, label, tip, className, ...rest }: { icon: LucideIcon; label: string; tip?: string } & ButtonHTMLAttributes<HTMLButtonElement>): React.JSX.Element {
  return (
    <Tip text={tip ?? label}>
      <button type="button" className={className ?? 'icon-btn'} aria-label={label} {...rest}>
        <Icon size={16} strokeWidth={1.5} aria-hidden="true" />
      </button>
    </Tip>
  )
}

type TipChild = ReactElement<{
  'aria-describedby'?: string
  'aria-label'?: string
  onMouseEnter?: (e: ReactMouseEvent<HTMLElement>) => void
  onMouseLeave?: (e: ReactMouseEvent<HTMLElement>) => void
  onFocus?: (e: ReactFocusEvent<HTMLElement>) => void
  onBlur?: (e: ReactFocusEvent<HTMLElement>) => void
  onClick?: (e: ReactMouseEvent<HTMLElement>) => void
  onKeyDown?: (e: ReactKeyboardEvent<HTMLElement>) => void
}>

/**
 * Tooltip an einem vorhandenen, per Tastatur erreichbaren Element (Knopf, Chip, Schalter).
 * Erscheint beim Überfahren nach kurzer Verzögerung und beim Tastaturfokus sofort, verschwindet mit Esc,
 * beim Verlassen und beim Klick. Der Text hängt über aria-describedby am Auslöser; gleicht er dessen
 * aria-label, bleibt es bei der Benennung, damit Vorleser nichts doppelt sagen.
 * toggle: ein Klick öffnet und schließt (für das Info-Zeichen).
 * describe={false}: nur sehend, wenn der Text nichts zur Benennung hinzufügt (etwa ein Kürzel aus aria-keyshortcuts).
 */
export function Tip({ text, children, side = 'top', toggle = false, describe = true }: { text: ReactNode; children: TipChild; side?: Side; toggle?: boolean; describe?: boolean }): React.JSX.Element {
  const id = useId()
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<Placement | null>(null)
  const anchor = useRef<HTMLElement | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const clear = (): void => clearTimeout(timer.current)
  const show = useCallback((el: HTMLElement, delay: number) => {
    anchor.current = el
    clearTimeout(timer.current)
    if (delay) timer.current = setTimeout(() => setOpen(true), delay)
    else setOpen(true)
  }, [])
  const hide = useCallback((delay = 0) => {
    clearTimeout(timer.current)
    if (delay) timer.current = setTimeout(() => setOpen(false), delay)
    else setOpen(false)
  }, [])
  useEffect(() => () => clearTimeout(timer.current), [])

  // Platz messen, sobald der Tooltip offen ist, und beim Scrollen mitziehen. Ist der Auslöser weg, schließt er.
  const place = useCallback(() => {
    const el = anchor.current
    const a = el?.getBoundingClientRect()
    const t = box.current?.getBoundingClientRect()
    if (!el?.isConnected || !a || !t || a.bottom < 0 || a.top > window.innerHeight) return setOpen(false)
    setPos(placeTip(a, t, { width: window.innerWidth, height: window.innerHeight }, side))
  }, [side])
  useLayoutEffect(() => {
    if (!open) return setPos(null)
    place()
  }, [open, place, text])
  useEffect(() => {
    if (!open) return
    const esc = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', esc, true)
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    return () => {
      window.removeEventListener('keydown', esc, true)
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
    }
  }, [open, place])

  const p = children.props
  const same = !describe || (typeof text === 'string' && text === p['aria-label'])
  const trigger = cloneElement(children, {
    'aria-describedby': same ? p['aria-describedby'] : [p['aria-describedby'], id].filter(Boolean).join(' '),
    onMouseEnter: (e) => {
      p.onMouseEnter?.(e)
      show(e.currentTarget, TIP_DELAY)
    },
    onMouseLeave: (e) => {
      p.onMouseLeave?.(e)
      hide(120)
    },
    onFocus: (e) => {
      p.onFocus?.(e)
      if (e.currentTarget.matches(':focus-visible')) show(e.currentTarget, 0)
    },
    onBlur: (e) => {
      p.onBlur?.(e)
      hide()
    },
    onClick: (e) => {
      p.onClick?.(e)
      if (toggle && !open) show(e.currentTarget, 0)
      else hide()
    }
  })
  return (
    <>
      {trigger}
      {createPortal(
        <div
          ref={box}
          id={id}
          role="tooltip"
          className="tooltip"
          data-open={open && !!pos}
          data-side={pos?.side}
          style={pos ? { left: pos.left, top: pos.top } : undefined}
          onMouseEnter={clear}
          onMouseLeave={() => hide(120)}
        >
          {text}
        </div>,
        document.body
      )}
    </>
  )
}

/** Kleines Info-Zeichen neben einer Bezeichnung, wenn es kein passendes Element für den Tooltip gibt. */
export function InfoTip({ text, label, side }: { text: ReactNode; label: string; side?: Side }): React.JSX.Element {
  return (
    <Tip text={text} side={side} toggle>
      <button type="button" className="tip-info" aria-label={label}>
        <Info size={16} strokeWidth={1.5} aria-hidden="true" />
      </button>
    </Tip>
  )
}

type AreaProps = TextareaHTMLAttributes<HTMLTextAreaElement> & {
  /** Enter ruft onEnter, Umschalt+Enter macht eine neue Zeile. */
  onEnter?: () => void
}

/** Eingabefeld, das mit dem Text wächst (bis zur max-height aus dem CSS). */
export const AutoTextarea = forwardRef<HTMLTextAreaElement, AreaProps>(function AutoTextarea({ onEnter, onKeyDown, value, ...rest }, outer) {
  const ref = useRef<HTMLTextAreaElement>(null)
  useImperativeHandle(outer, () => ref.current!)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    const border = el.offsetHeight - el.clientHeight
    el.style.height = `${el.scrollHeight + border}px`
  }, [value])
  return (
    <textarea
      ref={ref}
      value={value}
      onKeyDown={(e) => {
        onKeyDown?.(e)
        if (e.defaultPrevented || !onEnter) return
        if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
          e.preventDefault()
          onEnter()
        }
      }}
      {...rest}
    />
  )
})

export const team = (id: string): (typeof TEAMS)[number] | undefined => TEAMS.find((t) => t.id === id)
export const teamName = (id: string | undefined): string => (id ? (team(id)?.name ?? id) : '')
export const teamColor = (id: TeamId): string => `var(${team(id)!.colorVar})`

export const fmt = new Intl.NumberFormat('de-DE')

export const STEPS = ['Plan', 'Ausführung', 'Prüfung', 'Freigabe']
export const STEP_OF: Record<TaskStatus, number> = { planung: 0, ausfuehrung: 1, nachbessern: 1, pruefung: 2, freigegeben: 4, wartet: 2, eskaliert: 2, verworfen: -1, fehler: -1 }
export const STATUS_LABEL: Record<TaskStatus, string> = {
  planung: 'wird geplant',
  ausfuehrung: 'in Arbeit',
  nachbessern: 'Nachbesserung',
  pruefung: 'wird geprüft',
  freigegeben: 'freigegeben',
  wartet: 'wartet auf dich',
  eskaliert: 'wartet auf dich',
  verworfen: 'verworfen',
  fehler: 'Fehler'
}

export const CARD_KIND: Record<Card['kind'], string> = { image: 'Bild', url: 'Link', text: 'Text', artifact: 'Artifact', video: 'Video', model: '3D-Modell' }
export const CARD_SOURCE: Record<Card['source'], string> = { drop: 'hineingezogen', paste: 'eingefügt', url: 'Link', chat: 'aus dem Chat', agent: 'von einem Team', claude: 'aus der Claude-App', generiert: 'erzeugt' }

/** Bereiche der App, in der Reihenfolge der Navigation. */
export type Area = 'overview' | 'master' | 'claude' | 'termine' | 'board' | 'images' | 'motion' | 'memory' | 'skills' | 'connections'
export const AREA_LABEL: Record<Area, string> = {
  overview: 'Übersicht',
  master: 'Master',
  claude: 'Claude-App',
  termine: 'Termine',
  board: 'Referenz-Board',
  images: 'Bilder',
  motion: 'Motion',
  memory: 'Gedächtnis',
  skills: 'Skills und Lernen',
  connections: 'Verbindungen'
}

/** Kurzer Klartext aus Markdown für Vorschauen in Kacheln. */
export const plain = (md: string): string =>
  md
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, '')
    .replace(/^\s*\|?[-:| ]+\|?\s*$/gm, '')
    .replace(/\|/g, ' ')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_`~]/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

/** true, solange die Media-Query zutrifft. */
export function useMedia(query: string): boolean {
  const [match, setMatch] = useState(() => window.matchMedia(query).matches)
  useEffect(() => {
    const m = window.matchMedia(query)
    const on = (): void => setMatch(m.matches)
    m.addEventListener('change', on)
    on()
    return () => m.removeEventListener('change', on)
  }, [query])
  return match
}

/** Schließt bei Klick außerhalb von ref. */
export function useOutside(ref: RefObject<HTMLElement | null>, onOutside: () => void, active = true): void {
  const cb = useRef(onOutside)
  cb.current = onOutside
  useEffect(() => {
    if (!active) return
    const on = (e: MouseEvent): void => {
      if (ref.current && !ref.current.contains(e.target as Node)) cb.current()
    }
    document.addEventListener('mousedown', on)
    return () => document.removeEventListener('mousedown', on)
  }, [ref, active])
}

export interface MenuEntry {
  id: string
  label: string
  icon?: LucideIcon
  /** Ruhiger Text rechts, z. B. ein Kürzel oder eine Erklärung. */
  hint?: string
  /** Bei Auswahl-Menüs: der gewählte Eintrag. */
  checked?: boolean
  /** Überschrift über diesem Eintrag. */
  group?: string
  lead?: ReactNode
}

/**
 * Kleines Aufklappmenü. Pfeiltasten wandern, Enter wählt, Esc und Tab schließen.
 * Der Fokus springt beim Öffnen auf den gewählten oder ersten Eintrag und beim Schließen zurück zum Auslöser.
 */
export function Menu({ label, items, onSelect, onClose, className, empty }: { label: string; items: MenuEntry[]; onSelect: (id: string) => void; onClose: (restore: boolean) => void; className?: string; empty?: string }): React.JSX.Element {
  const box = useRef<HTMLDivElement>(null)
  const radio = items.some((i) => i.checked !== undefined)
  useOutside(box, () => onClose(false))
  useEffect(() => {
    const all = box.current?.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]')
    const start = [...(all ?? [])].find((b) => b.getAttribute('aria-checked') === 'true') ?? all?.[0]
    start?.focus()
  }, [])
  const move = (e: React.KeyboardEvent): void => {
    const all = [...(box.current?.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]') ?? [])]
    const at = all.indexOf(document.activeElement as HTMLButtonElement)
    const to = (i: number): void => {
      e.preventDefault()
      all[(i + all.length) % all.length]?.focus()
    }
    if (e.key === 'ArrowDown') to(at + 1)
    else if (e.key === 'ArrowUp') to(at - 1)
    else if (e.key === 'Home') to(0)
    else if (e.key === 'End') to(all.length - 1)
    else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      onClose(true)
    } else if (e.key === 'Tab') onClose(false)
  }
  return (
    <div ref={box} className={`menu ${className ?? ''}`} role="menu" aria-label={label} onKeyDown={move}>
      {items.length === 0 && empty && <div className="menu-empty">{empty}</div>}
      {items.map((i) => (
        <div key={i.id} role="none" className="menu-row">
          {i.group && (
            <div className="menu-group" role="presentation">
              {i.group}
            </div>
          )}
          <button type="button" role={radio ? 'menuitemradio' : 'menuitem'} aria-checked={radio ? !!i.checked : undefined} className="menu-item" tabIndex={-1} onClick={() => onSelect(i.id)}>
            {i.lead ?? (i.icon ? <i.icon size={16} strokeWidth={1.5} aria-hidden="true" /> : null)}
            <span className="grow ellipsis">{i.label}</span>
            {i.hint && <span className="menu-hint">{i.hint}</span>}
            {radio && <Check size={16} strokeWidth={1.5} aria-hidden="true" className={i.checked ? 'menu-check' : 'menu-check off'} />}
          </button>
        </div>
      ))}
    </div>
  )
}
