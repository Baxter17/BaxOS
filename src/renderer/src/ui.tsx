import { cloneElement, forwardRef, useCallback, useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type FocusEvent as ReactFocusEvent, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactElement, type ReactNode, type RefObject, type SyntheticEvent, type TextareaHTMLAttributes } from 'react'
import { createPortal } from 'react-dom'
import { type LucideIcon } from 'lucide-react'
import { IconAlert, IconCheck, IconChevronDown, IconChevronRight, IconCircleDashed, IconCode, IconCross, IconCube, IconDocument, IconGamepad, IconInfo, IconMegaphone, IconNib, IconSpark, IconTick, IconWarning, IconWindow } from './icons'
import { useExit, useExitOf } from './bewegung'
import { TEAMS, type Card, type TaskStatus, type TeamId } from '../../shared/types'
import { placePop, placeTip, TIP_DELAY, type Placement, type Side } from './tooltip'

/**
 * Einheitliche Kopfzeile: Pfad und Titel links. children stehen klein direkt hinter dem Titel (Aktionen am
 * Gegenstand selbst, etwa „Chat-Aktionen“), bar ist die Werkzeugzeile der Ansicht darunter. Rechts steht nur die
 * globale Leiste (Master, Vorschläge, Neuer Chat), nie eine Aktion der Ansicht.
 */
export function PageHeader({ crumb, title, info, children, bar, lead }: { crumb: string; title: string; info?: ReactNode; children?: ReactNode; bar?: ReactNode; lead?: ReactNode }): React.JSX.Element {
  return (
    <>
      <header className="header">
        <div className="grow">
          <div className="crumb">{crumb}</div>
          <div className="title-row">
            {lead}
            <h1 className="title" title={title.length > 48 ? title : undefined}>
              {title}
            </h1>
            {info && <InfoTip text={info} label={`Hinweis zu ${title}`} side="bottom" />}
            {children && <div className="title-actions">{children}</div>}
          </div>
        </div>
      </header>
      {bar && <div className="view-bar">{bar}</div>}
    </>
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
 * off: zeigt nichts (etwa in der aufgeklappten Leiste, wo der Name schon dasteht). Der Auslöser bleibt dasselbe
 * Element, damit Übergänge beim Umschalten weich bleiben.
 */
export function Tip({ text, children, side = 'top', toggle = false, describe = true, off = false }: { text: ReactNode; children: TipChild; side?: Side; toggle?: boolean; describe?: boolean; off?: boolean }): React.JSX.Element {
  const id = useId()
  const [open, setOpen] = useState(false)
  const offRef = useRef(off)
  offRef.current = off
  useEffect(() => {
    if (off) setOpen(false)
  }, [off])
  const [pos, setPos] = useState<Placement | null>(null)
  const anchor = useRef<HTMLElement | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const clear = (): void => clearTimeout(timer.current)
  const show = useCallback((el: HTMLElement, delay: number) => {
    if (offRef.current) return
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
        <IconInfo size={16} strokeWidth={1.5} aria-hidden="true" />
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

/* ── Bausteine der Richtung „Werkstatt bei Abendlicht“ (0.16, docs/DESIGN.md) ───────────────────────── */

/** Symbol je Team auf seiner Kachel. Coding und Content teilen den Anfangsbuchstaben, deshalb Symbole. */
export const TEAM_ICON: Record<TeamId, LucideIcon> = { coding: IconCode, design: IconNib, marketing: IconMegaphone, content: IconDocument, assistenz: IconCheck, baxos: IconWindow, '3d': IconCube, roblox: IconGamepad }

/**
 * Teamkachel: abgerundetes Quadrat in der pastellenen Teamfarbe mit dunklem Symbol (wie die Buchstaben-Kacheln bei
 * Vetted). s 20 (Seitenleiste, Menüs), m 28 (Listen, Kopf), l 40 (leerer Chat). „master“ ist die neutrale Kachel
 * des Masters. Rein schmückend: Name und Zustand stehen immer als Text daneben.
 */
export function TeamTile({ team: id, size = 'm', className, travel }: { team: TeamId | 'master'; size?: 's' | 'm' | 'l'; className?: string; travel?: boolean }): React.JSX.Element {
  const t = id === 'master' ? null : team(id)
  const Icon = t ? TEAM_ICON[t.id] : IconSpark
  const px = size === 's' ? 12 : size === 'm' ? 16 : 20
  return (
    <span className={`team-tile ${size}${t ? '' : ' master'}${className ? ` ${className}` : ''}`} aria-hidden="true" style={t ? { background: `var(${t.colorVar})`, ...(travel ? { viewTransitionName: `team-${t.id}`, viewTransitionClass: 'team' } : {}) } : undefined}>
      <Icon size={px} strokeWidth={2} />
    </span>
  )
}

export type PillTone = 'live' | 'wait' | 'ok' | 'error' | 'idle' | 'accent'
const PILL_ICON: Record<Exclude<PillTone, 'live'>, LucideIcon> = { wait: IconAlert, ok: IconCheck, error: IconWarning, idle: IconCircleDashed, accent: IconSpark }

/**
 * Zustands-Pille: getönte Fläche mit Symbol und Wort, nie nur Farbe. live: lebendige Lampe (arbeitet),
 * wait: wartet auf dich, ok: Prüfung bestanden oder erledigt, error: Fehler, idle: frei, accent: Ergebnis.
 */
export function StatePill({ tone, children, small, title }: { tone: PillTone; children: ReactNode; small?: boolean; title?: string }): React.JSX.Element {
  const Icon = tone === 'live' ? null : PILL_ICON[tone]
  return (
    <span className={`state-pill tone-${tone}${small ? ' small' : ''}`} title={title}>
      {Icon ? <Icon size={small ? 12 : 14} strokeWidth={2} aria-hidden="true" /> : <span className="pill-lamp" aria-hidden="true" />}
      <span className="pill-text">{children}</span>
    </span>
  )
}

/**
 * Fortschritt als farbiger Balken mit Wert rechts. value 0 bis 1. tone färbt den Balken: Teamfarbe (als CSS-Wert),
 * oder eine Bedeutung. label ist der Text für Vorleser, text der sichtbare Wert („2 von 4“, „64 %“).
 */
export function ProgressBar({ value, color, label, text }: { value: number; color?: string; label: string; text?: string }): React.JSX.Element {
  const v = Math.max(0, Math.min(1, value))
  return (
    <span className="bar" role="img" aria-label={label}>
      <span className="bar-track">
        <span className="bar-fill" style={{ width: `${Math.round(v * 100)}%`, background: color }} />
      </span>
      {text && <span className="bar-text num">{text}</span>}
    </span>
  )
}

/**
 * Kennzahl-Kachel: Beschriftung, große Zahl (28/600), kleine Zusatzzeile. lit: der Wert zählt gerade (Akzent).
 * onClick macht die ganze Kachel zum Knopf.
 */
export function Kpi({ label, value, sub, icon: Icon, lit, onClick }: { label: string; value: ReactNode; sub?: ReactNode; icon: LucideIcon; lit?: boolean; onClick?: () => void }): React.JSX.Element {
  const body = (
    <>
      <span className="kpi-head">
        <span className="kpi-label">{label}</span>
        <span className="kpi-icon" aria-hidden="true">
          <Icon size={16} strokeWidth={1.75} />
        </span>
      </span>
      <span className="kpi-value num">{value}</span>
      {sub && <span className="kpi-sub">{sub}</span>}
    </>
  )
  const cls = `panel kpi${lit ? ' lit' : ''}`
  return onClick ? (
    <button type="button" className={cls} onClick={onClick}>
      {body}
    </button>
  ) : (
    <div className={cls}>{body}</div>
  )
}

export const STEPS = ['Plan', 'Ausführung', 'Prüfung', 'Freigabe']
export const STEP_OF: Record<TaskStatus, number> = { planung: 0, ausfuehrung: 1, nachbessern: 1, pruefung: 2, freigegeben: 4, wartet: 2, eskaliert: 2, verworfen: -1, fehler: -1, cloud: 1, angehalten: -1 }
export const STATUS_LABEL: Record<TaskStatus, string> = {
  planung: 'wird geplant',
  ausfuehrung: 'in Arbeit',
  nachbessern: 'Nachbesserung',
  pruefung: 'wird geprüft',
  freigegeben: 'freigegeben',
  wartet: 'wartet auf dich',
  eskaliert: 'wartet auf dich',
  verworfen: 'verworfen',
  fehler: 'Fehler',
  cloud: 'in der Cloud',
  angehalten: 'angehalten'
}

export const CARD_KIND: Record<Card['kind'], string> = { image: 'Bild', url: 'Link', text: 'Text', artifact: 'Artifact', video: 'Video', model: '3D-Modell' }
export const CARD_SOURCE: Record<Card['source'], string> = { drop: 'hineingezogen', paste: 'eingefügt', url: 'Link', chat: 'aus dem Chat', agent: 'von einem Team', claude: 'aus der Claude-App', generiert: 'erzeugt', cloud: 'vom Handy' }

/** Bereiche der App, in der Reihenfolge der Navigation. */
export type Area = 'overview' | 'master' | 'claude' | 'termine' | 'board' | 'medien' | 'images' | 'video' | 'motion' | 'memory' | 'skills' | 'connections'
export const AREA_LABEL: Record<Area, string> = {
  overview: 'Übersicht',
  master: 'Master',
  claude: 'Claude-App',
  termine: 'Termine',
  board: 'Referenz-Board',
  medien: 'Medien',
  images: 'Bilder',
  video: 'Video',
  motion: 'Motion',
  memory: 'Gedächtnis',
  skills: 'Skills und Lernen',
  connections: 'Einstellungen'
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
  useExitOf(box)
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
            {radio && <IconTick size={16} strokeWidth={1.5} aria-hidden="true" className={i.checked ? 'menu-check' : 'menu-check off'} />}
          </button>
        </div>
      ))}
    </div>
  )
}


/* ── Aufklappfelder: Auswahlfeld und Menüknopf ─────────────────────────── */

/** Stellt ein Aufklappfeld fest unter (oder über) den Auslöser und hält es im Fenster, auch beim Rollen. */
export function usePopPlace(anchor: RefObject<HTMLElement | null>, pop: RefObject<HTMLElement | null>, open: boolean): CSSProperties {
  const [style, setStyle] = useState<CSSProperties>({ visibility: 'hidden' })
  const place = useCallback(() => {
    const a = anchor.current?.getBoundingClientRect()
    const el = pop.current
    if (!a || !el) return
    el.style.maxHeight = ''
    const p = placePop(a, { width: el.offsetWidth, height: el.scrollHeight }, { width: window.innerWidth, height: window.innerHeight })
    setStyle({ left: p.left, top: p.top, minWidth: Math.round(a.width), maxHeight: p.maxHeight })
  }, [anchor, pop])
  useLayoutEffect(() => {
    if (!open) return setStyle({ visibility: 'hidden' })
    place()
  }, [open, place])
  useEffect(() => {
    if (!open) return
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [open, place])
  return style
}

/** Schließt bei Klick außerhalb von Auslöser und Aufklappfeld. */
function useOutsideBoth(a: RefObject<HTMLElement | null>, b: RefObject<HTMLElement | null>, onOutside: () => void, active: boolean): void {
  const cb = useRef(onOutside)
  cb.current = onOutside
  useEffect(() => {
    if (!active) return
    const on = (e: MouseEvent): void => {
      const t = e.target as Node
      if (a.current?.contains(t) || b.current?.contains(t)) return
      cb.current()
    }
    document.addEventListener('mousedown', on)
    return () => document.removeEventListener('mousedown', on)
  }, [a, b, active])
}

export interface SelectOption<T extends string = string> {
  value: T
  label: string
  /** Ruhiger Zweittext rechts, wie im Modellmenü. */
  hint?: string
  /** Überschrift über diesem Eintrag. */
  group?: string
  /** Kleines Zeichen vor dem Text, etwa eine Lampe oder ein Farbfeld. */
  lead?: ReactNode
  disabled?: boolean
}

/**
 * Auswahlfeld anstelle des nativen select: Knopf mit ChevronDown und ein Aufklappfeld im Stil des Modellmenüs.
 * Muster „select-only combobox“: der Fokus bleibt am Knopf, Pfeiltasten wandern, Enter oder Leertaste wählen,
 * Esc schließt ohne Wahl, Tab übernimmt den markierten Eintrag, Tippen springt zum passenden Eintrag.
 * Beschriftung über label (aria-label) oder ein <label htmlFor={id}>.
 */
export function Select<T extends string>({ value, options, onChange, label, id, disabled, className, compact, placeholder, title }: { value: T; options: SelectOption<T>[]; onChange: (v: T) => void; label?: string; id?: string; disabled?: boolean; className?: string; compact?: boolean; placeholder?: string; title?: string }): React.JSX.Element {
  const listId = useId()
  const ownId = useId()
  const btnId = id ?? ownId
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const btn = useRef<HTMLButtonElement>(null)
  const pop = useRef<HTMLDivElement>(null)
  const typed = useRef({ text: '', at: 0 })
  useExitOf(pop, open)
  const style = usePopPlace(btn, pop, open)
  const current = options.find((o) => o.value === value)
  const usable = (i: number): boolean => !!options[i] && !options[i].disabled
  useOutsideBoth(btn, pop, () => setOpen(false), open)

  const show = (at?: number): void => {
    const i = at ?? options.findIndex((o) => o.value === value)
    setActive(usable(i) ? i : options.findIndex((o) => !o.disabled))
    setOpen(true)
  }
  const pick = (i: number): void => {
    if (!usable(i)) return
    setOpen(false)
    if (options[i].value !== value) onChange(options[i].value)
  }
  const step = (from: number, dir: 1 | -1, n = 1): number => {
    let i = from
    let left = n
    for (let k = 0; k < options.length && left > 0; k++) {
      const next = i + dir
      if (next < 0 || next >= options.length) break
      i = next
      if (usable(i)) left--
    }
    return usable(i) ? i : from
  }
  // Tippen springt zum nächsten Eintrag, der so beginnt; schnelles Tippen bildet ein Wort.
  const seek = (ch: string): number => {
    const now = Date.now()
    typed.current = { text: now - typed.current.at < 700 ? typed.current.text + ch.toLowerCase() : ch.toLowerCase(), at: now }
    const q = typed.current.text
    const from = open ? active : options.findIndex((o) => o.value === value)
    const order = [...options.keys()].map((k) => (from + (q.length === 1 ? 1 : 0) + k) % options.length)
    return order.find((i) => usable(i) && options[i].label.toLowerCase().startsWith(q)) ?? -1
  }
  useEffect(() => {
    if (open && active >= 0) document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: 'nearest' })
  }, [open, active, listId])

  const onKey = (e: ReactKeyboardEvent<HTMLButtonElement>): void => {
    const k = e.key
    if (!open) {
      if (k === 'ArrowDown' || k === 'ArrowUp' || k === 'Enter' || k === ' ') {
        e.preventDefault()
        show()
      } else if (k === 'Home' || k === 'End') {
        e.preventDefault()
        show(k === 'Home' ? step(-1, 1) : step(options.length, -1))
      } else if (k.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const i = seek(k)
        if (i >= 0) show(i)
      }
      return
    }
    if (k === 'ArrowDown' || k === 'ArrowUp') {
      e.preventDefault()
      if (e.altKey && k === 'ArrowUp') return pick(active)
      setActive((a) => step(a, k === 'ArrowDown' ? 1 : -1))
    } else if (k === 'PageDown' || k === 'PageUp') {
      e.preventDefault()
      setActive((a) => step(a, k === 'PageDown' ? 1 : -1, 10))
    } else if (k === 'Home' || k === 'End') {
      e.preventDefault()
      setActive(k === 'Home' ? step(-1, 1) : step(options.length, -1))
    } else if (k === 'Enter' || (k === ' ' && !typed.current.text)) {
      e.preventDefault()
      pick(active)
    } else if (k === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      setOpen(false)
    } else if (k === 'Tab') {
      pick(active)
    } else if (k.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (k === ' ') e.preventDefault()
      const i = seek(k)
      if (i >= 0) setActive(i)
    }
  }
  useEffect(() => {
    if (!open) typed.current = { text: '', at: 0 }
  }, [open])

  return (
    <>
      <button
        ref={btn}
        type="button"
        id={btnId}
        role="combobox"
        className={['select', compact ? 'compact' : '', className ?? ''].filter(Boolean).join(' ')}
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
        disabled={disabled}
        title={title ?? (current && current.label.length > 24 ? current.label : undefined)}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={onKey}
        onBlur={() => setOpen(false)}
      >
        {current?.lead}
        <span className={current ? 'select-value' : 'select-value placeholder'}>{current?.label ?? placeholder ?? ''}</span>
        <IconChevronDown size={16} strokeWidth={1.5} aria-hidden="true" className="select-chev" />
      </button>
      {open &&
        createPortal(
          <div ref={pop} id={listId} role="listbox" aria-labelledby={btnId} className="menu pop select-pop" style={style} onMouseDown={(e) => e.preventDefault()}>
            {options.map((o, i) => (
              <div key={o.value} role="none" className="menu-row">
                {o.group && (
                  <div className="menu-group" role="presentation">
                    {o.group}
                  </div>
                )}
                <div
                  id={`${listId}-${i}`}
                  role="option"
                  aria-selected={i === active}
                  aria-disabled={o.disabled || undefined}
                  className={i === active ? 'menu-item active' : 'menu-item'}
                  onMouseEnter={() => usable(i) && setActive(i)}
                  onClick={() => pick(i)}
                >
                  {o.lead}
                  <span className="grow ellipsis">{o.label}</span>
                  {o.hint && <span className="menu-hint">{o.hint}</span>}
                  <IconTick size={16} strokeWidth={1.5} aria-hidden="true" className={o.value === value ? 'menu-check' : 'menu-check off'} />
                </div>
              </div>
            ))}
          </div>,
          document.body
        )}
    </>
  )
}

/**
 * Menüknopf: ein Knopf, der ein Menü mit Aktionen öffnet (etwa „Neues Element“). Für Wahlen gibt es Select.
 * Das Menü steht im Fenster fest unter dem Knopf, Fokus und Tastatur wie bei Menu.
 */
export function MenuButton({ text, label, icon: Icon, items, onSelect, disabled, className, empty, tip }: { text?: string; label: string; icon?: LucideIcon; items: MenuEntry[]; onSelect: (id: string) => void; disabled?: boolean; className?: string; empty?: string; tip?: string }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const btn = useRef<HTMLButtonElement>(null)
  const pop = useRef<HTMLDivElement>(null)
  const style = usePopPlace(btn, pop, open)
  const close = (restore: boolean): void => {
    setOpen(false)
    if (restore) btn.current?.focus()
  }
  const trigger = (
    <button
      ref={btn}
      type="button"
      className={className ?? 'btn'}
      aria-label={label}
      aria-haspopup="menu"
      aria-expanded={open}
      disabled={disabled}
      onMouseDown={(e) => open && e.stopPropagation()}
      onClick={() => setOpen((o) => !o)}
      onKeyDown={(e) => {
        if (e.key === 'ArrowDown' && !open) {
          e.preventDefault()
          setOpen(true)
        }
      }}
    >
      {Icon && <Icon size={16} strokeWidth={1.5} aria-hidden="true" />}
      {text && <span className="btn-text">{text}</span>}
    </button>
  )
  return (
    <>
      {tip && !disabled ? <Tip text={tip}>{trigger}</Tip> : trigger}
      {open &&
        createPortal(
          <div ref={pop} className="pop" style={style}>
            <Menu label={label} items={items} empty={empty} onClose={close} onSelect={(id) => {
              close(true)
              onSelect(id)
            }} />
          </div>,
          document.body
        )}
    </>
  )
}

/* ── Schalter und Aufklappzeile ──────────────────────────────────────── */

/**
 * Der eine Schalter für jede Wahr/falsch-Wahl, 36 × 20. Mit children steht die Beschriftung rechts daneben
 * und ist mit anklickbar; ohne children braucht er label.
 */
export function Switch({ checked, onChange, label, disabled, children, id }: { checked: boolean; onChange: (v: boolean) => void; label?: string; disabled?: boolean; children?: ReactNode; id?: string }): React.JSX.Element {
  const sw = <button type="button" role="switch" id={id} className="switch" aria-checked={checked} aria-label={children ? undefined : label} disabled={disabled} onClick={() => onChange(!checked)} />
  if (!children) return sw
  return (
    <label className={disabled ? 'switch-field off' : 'switch-field'}>
      {sw}
      <span>{children}</span>
    </label>
  )
}

/**
 * Aufklappzeile: das native details bleibt (Tastatur, Suche im Text), das Dreieck des Browsers nicht.
 * Ein ChevronRight dreht sich beim Öffnen, wie in Verbindungen. small: ruhige Zeile „Details“ für Technik.
 */
export function Disclosure({ summary, children, className, open, onToggle, small, aside }: { summary: ReactNode; children?: ReactNode; className?: string; open?: boolean; onToggle?: (e: SyntheticEvent<HTMLDetailsElement>) => void; small?: boolean; aside?: ReactNode }): React.JSX.Element {
  return (
    <details className={['disclosure', small ? 'small' : '', className ?? ''].filter(Boolean).join(' ')} open={open} onToggle={onToggle}>
      <summary>
        <IconChevronRight size={16} strokeWidth={1.5} aria-hidden="true" className="disclosure-chev" />
        <span className="disclosure-label">{summary}</span>
        {aside}
      </summary>
      {children}
    </details>
  )
}

/* ── Fenster ─────────────────────────────────────────────────────────── */

/**
 * Esc schließt ein Fenster auch, wenn der Fokus nicht mehr darin liegt (etwa weil der geklickte Knopf verschwand).
 * Liegt er im Fenster oder in einem aufgeklappten Menü, regeln die das selbst. Nur das oberste Fenster reagiert.
 */
export function useEscAussen(box: RefObject<HTMLElement | null>, close: () => void): void {
  const fn = useRef(close)
  fn.current = close
  useEffect(() => {
    const on = (e: KeyboardEvent): void => {
      const el = box.current
      const ziel = e.target as Node
      if (e.key !== 'Escape' || !el || el.contains(ziel)) return
      if (ziel !== document.body && !document.getElementById('root')?.contains(ziel)) return
      const offen = [...document.querySelectorAll('[aria-modal="true"]')].filter((d) => !d.closest('.leaving'))
      if (offen.at(-1) !== el) return
      e.preventDefault()
      e.stopPropagation()
      fn.current()
    }
    window.addEventListener('keydown', on, true)
    return () => window.removeEventListener('keydown', on, true)
  }, [box])
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])'

/**
 * Der eine Fensterrahmen: Kopf 56 (Titel 15/500, Schließen rechts), Inhalt mit 20 Polsterung, Fuß mit Haarlinie,
 * Knöpfe rechts, Hauptaktion ganz rechts, Löschen links (footStart). Drei Breiten: s 560, m 760, l 1100.
 * Der Fokus bleibt im Fenster, Esc schließt, beim Schließen kehrt der Fokus zum Auslöser zurück.
 * Mit onSubmit ist das Fenster ein Formular (Enter in einem Feld schickt ab).
 */
export function Dialog({ title, titleExtra, head, size = 'm', onClose, onEscape, children, foot, footStart, onSubmit, className, bodyClassName, label, flush, initialFocus, closeLabel = 'Schließen', backdropClose = true }: {
  title?: ReactNode
  titleExtra?: ReactNode
  /** Zusätzliches im Kopf, links vom Schließen-Knopf. */
  head?: ReactNode
  size?: 's' | 'm' | 'l'
  onClose: () => void
  /** Esc, wenn es zuerst etwas anderes schließen soll (etwa eine Bearbeitung); sonst onClose. */
  onEscape?: () => void
  children: ReactNode
  foot?: ReactNode
  footStart?: ReactNode
  onSubmit?: (e: FormEvent<HTMLFormElement>) => void
  className?: string
  bodyClassName?: string
  /** Name für Vorleser, wenn der Titel kein reiner Text ist. */
  label?: string
  /** Inhalt ohne Polsterung (Bilder, Diff, geteilte Flächen). */
  flush?: boolean
  initialFocus?: RefObject<HTMLElement | null>
  closeLabel?: string
  backdropClose?: boolean
}): React.JSX.Element {
  const titleId = useId()
  const box = useRef<HTMLElement | null>(null)
  const backdrop = useExit<HTMLDivElement>()
  const closeRef = useRef(onClose)
  closeRef.current = onEscape ?? onClose
  useEscAussen(box, () => closeRef.current())
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    const t = setTimeout(() => {
      if (box.current?.contains(document.activeElement)) return
      // Formulare beginnen im ersten Feld, Ansichten beim Fenster selbst (Esc und Tab gehen von dort).
      const body = box.current?.querySelector('.dialog-body')
      const first = initialFocus?.current ?? (onSubmit ? body?.querySelector<HTMLElement>(FOCUSABLE) : null) ?? box.current
      first?.focus()
    }, 0)
    return () => {
      clearTimeout(t)
      if (before?.isConnected) before.focus()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const onKeyDown = (e: ReactKeyboardEvent<HTMLElement>): void => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      closeRef.current()
      return
    }
    if (e.key !== 'Tab' || !box.current) return
    const all = [...box.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null || el === document.activeElement)
    if (!all.length) return
    const first = all[0]
    const last = all[all.length - 1]
    if (e.shiftKey && (document.activeElement === first || document.activeElement === box.current)) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault()
      first.focus()
    }
  }
  const cls = ['dialog', 'panel', `size-${size}`, className ?? ''].filter(Boolean).join(' ')
  const inner = (
    <>
      {(title || head) && (
        <div className="dialog-head">
          {title && (
            <h2 id={titleId} className="dialog-title">
              {title}
            </h2>
          )}
          {titleExtra}
          <span className="grow" />
          {head}
          <IconButton icon={IconCross} label={closeLabel} tip={`${closeLabel} (Esc)`} onClick={onClose} />
        </div>
      )}
      <div className={['dialog-body', flush ? 'flush' : '', bodyClassName ?? ''].filter(Boolean).join(' ')}>{children}</div>
      {(foot || footStart) && (
        <div className="dialog-foot">
          {footStart}
          <span className="grow" />
          {foot}
        </div>
      )}
    </>
  )
  const common = {
    className: cls,
    role: 'dialog' as const,
    'aria-modal': true,
    'aria-labelledby': title && !label ? titleId : undefined,
    'aria-label': label,
    tabIndex: -1,
    onClick: (e: ReactMouseEvent) => e.stopPropagation(),
    onKeyDown
  }
  return createPortal(
    <div ref={backdrop} className="dialog-backdrop" onClick={backdropClose ? onClose : undefined}>
      {onSubmit ? (
        <form ref={(el) => void (box.current = el)} {...common} onSubmit={onSubmit}>
          {inner}
        </form>
      ) : (
        <div ref={(el) => void (box.current = el)} {...common}>
          {inner}
        </div>
      )}
    </div>,
    document.body
  )
}

/* ── Zähler und Daten ────────────────────────────────────────────────── */

/**
 * Der eine Zähler: steht 8 hinter seinem Titel. tone quiet (gedämpft), lit (Akzent, für das, was zählt),
 * open (kleine gelbe Marke, nur für Offenes). label ist der Text für Vorleser.
 */
export function Count({ n, tone = 'quiet', label }: { n: number; tone?: 'quiet' | 'lit' | 'open'; label?: string }): React.JSX.Element {
  return (
    <span className={`count ${tone}`} aria-label={label}>
      {n}
    </span>
  )
}

const MONTH = new Intl.DateTimeFormat('de-DE', { day: 'numeric', month: 'short' })
const CLOCK = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' })
const sameDay = (a: Date, b: Date): boolean => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()

/**
 * Datum für sichtbaren Text: „22. Nov.“, mit Uhrzeit „22. Nov., 14:47“, heute mit Uhrzeit nur „14:47“.
 * Nie ISO. Andere Jahre bekommen das Jahr dazu.
 */
export function niceDate(input: string | number | Date, withTime = false, now = new Date()): string {
  const d = input instanceof Date ? input : new Date(typeof input === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input) ? `${input}T12:00:00` : input)
  if (Number.isNaN(d.getTime())) return String(input)
  if (sameDay(d, now) && withTime) return CLOCK.format(d)
  const day = MONTH.format(d) + (d.getFullYear() !== now.getFullYear() ? ` ${d.getFullYear()}` : '')
  return withTime ? `${day}, ${CLOCK.format(d)}` : day
}

/** Zeitpunkt in Listen: heute nur die Uhrzeit („14:47“), sonst der Tag („21. Nov.“). */
export const listDate = (input: string | number | Date, now = new Date()): string => {
  const d = input instanceof Date ? input : new Date(input)
  if (Number.isNaN(d.getTime())) return String(input)
  return sameDay(d, now) ? CLOCK.format(d) : niceDate(d, false, now)
}

const NAME_EVENT = 'bax-name'

/** Wie BaxOS dich nennt (Einstellung „name“), live, wenn du ihn im Menü der Identitätszeile änderst. null: lädt. */
export function useUserName(): string | null {
  const [name, setName] = useState<string | null>(null)
  useEffect(() => {
    let alive = true
    void window.bax.userName().then(
      (n) => alive && setName(n),
      () => alive && setName('')
    )
    const on = (e: Event): void => setName((e as CustomEvent<string>).detail)
    window.addEventListener(NAME_EVENT, on)
    return () => {
      alive = false
      window.removeEventListener(NAME_EVENT, on)
    }
  }, [])
  return name
}

/** Speichert den Namen und sagt allen Ansichten Bescheid. */
export async function saveUserName(name: string): Promise<string> {
  const clean = await window.bax.setUserName(name)
  window.dispatchEvent(new CustomEvent(NAME_EVENT, { detail: clean }))
  return clean
}
