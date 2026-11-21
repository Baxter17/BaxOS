import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { MAIN_PLACEHOLDER, placeholderLabel, placeholdersOf } from '../../shared/placeholders'
import type { Workflow } from '../../shared/types'

/** Platzhalter eines Workflows, {{eingabe}} zuerst. Ohne Platzhalter gibt es ein Feld „Eingabe“. */
export const flowFields = (w: Workflow): string[] => {
  const f = w.platzhalter?.length ? w.platzhalter : placeholdersOf(w)
  return f.length ? f : [MAIN_PLACEHOLDER]
}

/** Abfrage der Werte je Platzhalter vor dem Start eines Workflows. */
export function FlowForm({ flow, initial, onSubmit, onClose }: { flow: Workflow; initial: Record<string, string>; onSubmit: (values: Record<string, string>) => Promise<string>; onClose: () => void }): React.JSX.Element {
  const fields = flowFields(flow)
  const [values, setValues] = useState<Record<string, string>>(initial)
  const [error, setError] = useState('')
  const [sending, setSending] = useState(false)
  const first = useRef<HTMLInputElement>(null)
  useEffect(() => {
    // Der Cursor steht im ersten leeren Feld.
    const empty = document.querySelector<HTMLInputElement>('.flow-form input[data-empty="true"]')
    ;(empty ?? first.current)?.focus()
  }, [])
  return (
    <div className="diff-backdrop" onClick={onClose}>
      <form
        className="panel debug-form flow-form"
        role="dialog"
        aria-modal="true"
        aria-labelledby="flow-title"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === 'Escape' && onClose()}
        onSubmit={(e) => {
          e.preventDefault()
          if (sending) return
          setSending(true)
          void onSubmit(values)
            .then(setError, () => setError('Der Workflow konnte nicht gestartet werden.'))
            .finally(() => setSending(false))
        }}
      >
        <div className="diff-head flush">
          <h2 id="flow-title">Workflow „{flow.name}“ starten</h2>
          <button type="button" className="icon-btn" aria-label="Schließen" title="Schließen (Esc)" onClick={onClose}>
            <X size={16} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </div>
        <p className="muted">Der Workflow braucht diese Angaben. Leere Felder füllt das Team selbst sinnvoll.</p>
        {fields.map((f, i) => (
          <label key={f}>
            {placeholderLabel(f)}
            <input ref={i === 0 ? first : undefined} data-empty={!values[f]} value={values[f] ?? ''} onChange={(e) => setValues({ ...values, [f]: e.target.value })} />
          </label>
        ))}
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
        <div className="change-actions">
          <button className="btn primary" type="submit" disabled={sending}>
            {sending ? 'Startet' : 'Starten'}
          </button>
          <button className="btn ghost" type="button" onClick={onClose}>
            Abbrechen
          </button>
        </div>
      </form>
    </div>
  )
}
