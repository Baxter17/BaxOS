import { useCallback, useEffect, useState } from 'react'
import type { ImplementSettingsPatch, ImplementSettingsView } from '../../shared/implementTypes'
import { AutoTextarea, InfoTip } from './ui'
import './implement.css'
import { IconPencil } from './icons'

/*
 * Block „Umsetzung“ beim Projekt unter Verbindungen: was am Ende passiert, Zielzweig, Prüfbefehle.
 * Wird in Connections.tsx in ProjectRow eingehängt.
 */

export function ImplementSettings({ projectId, name }: { projectId: string; name: string }): React.JSX.Element | null {
  const [v, setV] = useState<ImplementSettingsView | null>(null)
  const [target, setTarget] = useState('')
  const [editing, setEditing] = useState(false)
  const [lines, setLines] = useState('')
  const [error, setError] = useState('')
  const load = useCallback(() => {
    void window.bax.implementSettings(projectId).then((x) => {
      setV(x)
      if (x) setTarget(x.target)
    })
  }, [projectId])
  useEffect(load, [load])
  if (!v) return null

  const save = (patch: ImplementSettingsPatch, after?: () => void): void => {
    void window.bax.setImplementSettings(projectId, patch).then((err) => {
      setError(err)
      if (!err) {
        after?.()
        load()
      }
    })
  }
  const saveTarget = (): void => {
    if (target.trim() !== v.target) save({ target: target.trim() })
  }
  const mergeLabel = v.merge === null ? 'Noch nicht gefragt' : v.merge ? 'Zusammenführen' : 'Selbst'

  return (
    <div className="im-settings" aria-label={`Umsetzung in ${name}`} role="group">
      <div className="secret">
        <span className="field-label with-tip">
          Am Ende
          <InfoTip label="Hinweis zum Zusammenführen" text="Nach einer Umsetzung aus dem Canvas: BaxOS pusht und führt zusammen, wenn Projektprüfung, Prüfung, Kritik und die Prüfungen von GitHub grün sind. Nie erzwungen, nie bei Konflikt." />
        </span>
        <div className="segment" role="group" aria-label={`Am Ende einer Umsetzung in ${name}`}>
          <button type="button" aria-pressed={v.merge === true} disabled={!!v.mergeBlocked && v.merge !== true} onClick={() => save({ merge: true })}>
            Zusammenführen
          </button>
          <button type="button" aria-pressed={v.merge === false} onClick={() => save({ merge: false })}>
            Selbst
          </button>
          <button type="button" aria-pressed={v.merge === null} onClick={() => save({ merge: null })}>
            Fragen
          </button>
        </div>
        <span className="sr-only">Gewählt: {mergeLabel}</span>
      </div>
      {v.mergeBlocked && <p className="muted im-hint">{v.mergeBlocked}</p>}
      <div className="secret">
        <label htmlFor={`im-target-${projectId}`}>Zielzweig</label>
        <input
          id={`im-target-${projectId}`}
          className="code im-target"
          value={target}
          placeholder={v.defaultBranch}
          spellCheck={false}
          onChange={(e) => (setTarget(e.target.value), setError(''))}
          onBlur={saveTarget}
          onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), saveTarget())}
        />
      </div>
      <div className="secret top">
        <span className="field-label with-tip">
          Prüfbefehle
          <InfoTip label="Hinweis zu Prüfbefehlen" text="BaxOS startet sie nach jeder Umsetzung selbst in der Arbeitskopie. Eine Zeile je Befehl, mit Ordner davor: backend: dart test" />
        </span>
        {editing ? (
          <div className="im-edit">
            <AutoTextarea className="code" aria-label={`Prüfbefehle für ${name}`} rows={3} value={lines} onChange={(e) => (setLines(e.target.value), setError(''))} spellCheck={false} />
            <div className="change-actions">
              <button type="button" className="btn compact" onClick={() => save({ checks: lines }, () => setEditing(false))}>
                Speichern
              </button>
              {v.custom && (
                <button type="button" className="btn ghost compact" onClick={() => save({ checks: null }, () => setEditing(false))}>
                  Erkannte nehmen
                </button>
              )}
              <button type="button" className="btn ghost compact" onClick={() => (setEditing(false), setError(''))}>
                Abbrechen
              </button>
            </div>
          </div>
        ) : (
          <div className="im-checks">
            {v.checks.length ? (
              <ul className="allowed-list" aria-label={`Prüfbefehle für ${name}`}>
                {v.checks.map((c) => (
                  <li key={c}>
                    <code>{c}</code>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="im-none">Keine erkannt. Ohne Prüfbefehle führt BaxOS nicht selbst zusammen.</p>
            )}
            <span className="chip im-source">{v.custom ? 'von dir' : 'im Projekt erkannt'}</span>
            <button type="button" className="btn ghost compact" onClick={() => (setLines(v.checks.join('\n')), setEditing(true))}>
              <IconPencil size={16} strokeWidth={1.5} aria-hidden="true" />
              Ändern
            </button>
          </div>
        )}
      </div>
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}
