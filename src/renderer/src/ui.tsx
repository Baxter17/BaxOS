import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from 'react'
import type { LucideIcon } from 'lucide-react'
import { TEAMS, type Card, type TaskStatus, type TeamId } from '../../shared/types'

/** Einheitliche Kopfzeile: Pfad, Titel, rechts die Aktionen des Bereichs. */
export function PageHeader({ crumb, title, children }: { crumb: string; title: string; children?: ReactNode }): React.JSX.Element {
  return (
    <header className="header">
      <div className="grow">
        <div className="crumb">{crumb}</div>
        <h1 className="title">{title}</h1>
      </div>
      {children && <div className="header-actions">{children}</div>}
    </header>
  )
}

/** Schaltfläche nur mit Symbol: Beschriftung für Vorleser und Tooltip kommen aus demselben Text. */
export function IconButton({ icon: Icon, label, className, ...rest }: { icon: LucideIcon; label: string } & ButtonHTMLAttributes<HTMLButtonElement>): React.JSX.Element {
  return (
    <button type="button" className={className ?? 'icon-btn'} aria-label={label} title={label} {...rest}>
      <Icon size={16} strokeWidth={1.5} aria-hidden="true" />
    </button>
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

export const STEPS = ['Plan mit Kriterien', 'Ausführung', 'Prüfung durch Analyzer', 'Freigabe']
export const STEP_OF: Record<TaskStatus, number> = { planung: 0, ausfuehrung: 1, nachbessern: 1, pruefung: 2, freigegeben: 4, wartet: 2, eskaliert: 2, verworfen: -1, fehler: -1 }
export const STATUS_LABEL: Record<TaskStatus, string> = {
  planung: 'Fable plant',
  ausfuehrung: 'in Arbeit',
  nachbessern: 'Nachbesserung',
  pruefung: 'Haiku prüft',
  freigegeben: 'freigegeben',
  wartet: 'wartet auf dich',
  eskaliert: 'wartet auf dich',
  verworfen: 'verworfen',
  fehler: 'Fehler'
}

export const CARD_KIND: Record<Card['kind'], string> = { image: 'Bild', url: 'Link', text: 'Text', artifact: 'Artifact' }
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
