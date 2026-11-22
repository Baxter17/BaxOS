import { useEffect, useRef, useState } from 'react'
import { Dialog, InfoTip } from './ui'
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
    <Dialog
      size="s"
      className="flow-form"
      title={`Workflow „${flow.name}“ starten`}
      titleExtra={<InfoTip label="Hinweis zu leeren Feldern" text="Leere Felder füllt das Team selbst sinnvoll." />}
      onClose={onClose}
      initialFocus={first}
      onSubmit={(e) => {
        e.preventDefault()
        if (sending) return
        setSending(true)
        void onSubmit(values)
          .then(setError, () => setError('Der Workflow konnte nicht gestartet werden.'))
          .finally(() => setSending(false))
      }}
      foot={
        <>
          {error && (
            <p className="error-text" role="alert">
              {error}
            </p>
          )}
          <button className="btn ghost" type="button" onClick={onClose}>
            Abbrechen
          </button>
          <button className="btn primary" type="submit" disabled={sending}>
            {sending ? 'Startet' : 'Starten'}
          </button>
        </>
      }
    >
      {fields.map((f, i) => (
        <label key={f} className="field">
          {placeholderLabel(f)}
          <input ref={i === 0 ? first : undefined} data-empty={!values[f]} value={values[f] ?? ''} onChange={(e) => setValues({ ...values, [f]: e.target.value })} />
        </label>
      ))}
    </Dialog>
  )
}
