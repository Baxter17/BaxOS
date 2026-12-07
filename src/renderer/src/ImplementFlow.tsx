import { type LucideIcon } from 'lucide-react'
import type { Task } from '../../shared/types'
import type { FlowStepState } from '../../shared/implementTypes'
import { flowSteps } from '../../shared/implementFlow'
import './implement.css'
import { IconArrowUpRight, IconCircleCross, IconHourglass, IconMinus, IconTick } from './icons'

/*
 * Ablauf einer Umsetzung für die rechte Leiste: Umsetzung, Projektprüfung, Prüfung und Kritik, Push,
 * Prüfungen von GitHub, Zusammengeführt. Wird in Facts.tsx eingehängt (Abschnitt Fortschritt) und zeigt
 * nichts bei Aufgaben ohne Umsetzung. Der laufende Schritt hat eine Lampe statt gefülltem Pink, damit
 * neben dem Fortschritt der Aufgabe nichts gleich stark leuchtet.
 */

const ICON: Partial<Record<FlowStepState, LucideIcon>> = { failed: IconCircleCross, wait: IconHourglass, off: IconMinus }
const STATE_TEXT: Record<FlowStepState, string> = { done: 'erledigt', now: 'läuft', open: 'offen', failed: 'nicht bestanden', wait: 'wartet', off: 'entfällt' }

export function ImplementFlow({ task }: { task: Task }): React.JSX.Element | null {
  const steps = flowSteps(task)
  if (!steps.length) return null
  const ship = task.implement?.ship
  return (
    <div className="im-flow">
      <ol className="steps" aria-label="Ablauf der Umsetzung">
        {steps.map((s, i) => {
          const Icon = s.state === 'done' || s.state === 'open' ? undefined : ICON[s.state]
          return (
            <li key={s.id} className={s.state} aria-current={s.state === 'now' || s.state === 'failed' || s.state === 'wait' ? 'step' : undefined}>
              {Icon ? (
                <Icon size={16} strokeWidth={1.5} aria-hidden="true" className="step-icon" />
              ) : s.state === 'now' ? (
                <span className="step-mark lamp" aria-hidden="true" />
              ) : (
                <span className="step-mark" aria-hidden="true">
                  {s.state === 'done' ? <IconTick size={12} strokeWidth={2} /> : i + 1}
                </span>
              )}
              <span className="step-body">
                {s.label}
                {s.note && <small className="step-note">{s.note}</small>}
              </span>
              <span className="step-state">{STATE_TEXT[s.state]}</span>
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
        <a className="btn ghost compact im-pr" href={ship.prUrl} target="_blank" rel="noreferrer">
          Pull Request {ship.prNumber ? <span className="num">#{ship.prNumber}</span> : null}
          <IconArrowUpRight size={16} strokeWidth={1.5} aria-hidden="true" />
        </a>
      )}
    </div>
  )
}
