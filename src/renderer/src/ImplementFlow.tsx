import { ArrowUpRight, Check, Circle, CircleX, Hourglass, Minus, type LucideIcon } from 'lucide-react'
import type { Task } from '../../shared/types'
import type { FlowStepState } from '../../shared/implementTypes'
import { flowSteps } from '../../shared/implementFlow'
import './implement.css'

/*
 * Ablauf einer Umsetzung für die rechte Leiste: Umsetzung, Projektprüfung, Prüfung und Kritik, Push,
 * Prüfungen von GitHub, Zusammengeführt. Wird in Facts.tsx eingehängt (Abschnitt Fortschritt) und zeigt
 * nichts bei Aufgaben ohne Umsetzung. Der laufende Schritt hat eine Lampe statt gefülltem Pink, damit
 * neben dem Fortschritt der Aufgabe nichts gleich stark leuchtet.
 */

const ICON: Partial<Record<FlowStepState, LucideIcon>> = { done: Check, failed: CircleX, wait: Hourglass, off: Minus, open: Circle }
const STATE_TEXT: Record<FlowStepState, string> = { done: 'erledigt', now: 'läuft', open: 'offen', failed: 'nicht bestanden', wait: 'wartet', off: 'entfällt' }

export function ImplementFlow({ task }: { task: Task }): React.JSX.Element | null {
  const steps = flowSteps(task)
  if (!steps.length) return null
  const ship = task.implement?.ship
  return (
    <div className="im-flow">
      <ol className="im-steps" aria-label="Ablauf der Umsetzung">
        {steps.map((s) => {
          const Icon = ICON[s.state]
          return (
            <li key={s.id} className={`im-step ${s.state}`} aria-current={s.state === 'now' || s.state === 'failed' || s.state === 'wait' ? 'step' : undefined}>
              {Icon ? <Icon size={16} strokeWidth={1.5} aria-hidden="true" className="im-icon" /> : <span className="im-lamp" aria-hidden="true" />}
              <span className="im-body">
                <span className="im-label">{s.label}</span>
                {s.note && <small className="im-note">{s.note}</small>}
              </span>
              <span className="im-state">{STATE_TEXT[s.state]}</span>
            </li>
          )
        })}
      </ol>
      {ship?.phase === 'offen' && ship.reason && (
        <p className="im-reason" role="status">
          {ship.reason}
        </p>
      )}
      {ship?.prUrl && (
        <a className="im-pr" href={ship.prUrl} target="_blank" rel="noreferrer">
          Pull Request {ship.prNumber ? <span className="mono">#{ship.prNumber}</span> : null}
          <ArrowUpRight size={16} strokeWidth={1.5} aria-hidden="true" />
        </a>
      )}
    </div>
  )
}
