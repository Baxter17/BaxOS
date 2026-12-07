import { useEffect, useRef, useState } from 'react'
import { type LucideIcon } from 'lucide-react'
import type { ImplementOptions } from '../../shared/implementTypes'
import { Dialog, InfoTip } from './ui'
import './implement.css'
import { IconMerge, IconPullDraft } from './icons'

/*
 * Fenster hinter dem Knopf „In VS Code umsetzen“ im Canvas. Fragt nur, was noch nicht feststeht: das Projekt
 * (wenn mehrere dem Coding-Team gehören) und beim ersten Mal je Projekt, was am Ende passieren soll. Ist
 * beides klar, startet die Umsetzung sofort und das Fenster schließt sich von selbst.
 */

interface Props {
  elementIds: string[]
  onClose: () => void
  /** Der neue Chat der Umsetzung. */
  onStarted: (chatId: string) => void
}

function Choice({ on, icon: Icon, title, sub, disabled, onPick }: { on: boolean; icon: LucideIcon; title: string; sub: string; disabled?: boolean; onPick: () => void }): React.JSX.Element {
  return (
    <button type="button" role="radio" aria-checked={on} disabled={disabled} className={on ? 'im-choice on' : 'im-choice'} onClick={onPick}>
      <Icon size={16} strokeWidth={1.5} aria-hidden="true" />
      <span className="im-choice-text">
        <span>{title}</span>
        <small>{sub}</small>
      </span>
    </button>
  )
}

export function ImplementDialog({ elementIds, onClose, onStarted }: Props): React.JSX.Element | null {
  const [opts, setOpts] = useState<ImplementOptions | null>(null)
  const [projectId, setProjectId] = useState('')
  const [merge, setMerge] = useState<boolean | null>(null)
  const [error, setError] = useState('')
  const [sending, setSending] = useState(false)
  const [visible, setVisible] = useState(false)
  const first = useRef<HTMLButtonElement>(null)
  const ids = elementIds.join(',')

  const start = (pid: string, m: boolean, remember: boolean): void => {
    setSending(true)
    void window.bax
      .implement({ elementIds, projectId: pid, merge: m, remember })
      .then((r) => {
        if (r.chatId) {
          onStarted(r.chatId)
          onClose()
        } else if (r.error) {
          setError(r.error)
          setVisible(true)
        } else setVisible(true)
      })
      .catch(() => (setError('Die Umsetzung ließ sich nicht starten.'), setVisible(true)))
      .finally(() => setSending(false))
  }

  useEffect(() => {
    let live = true
    void window.bax.implementOptions(elementIds).then(
      (o) => {
        if (!live) return
        setOpts(o)
        const only = o.projects.length === 1 ? o.projects[0] : null
        if (only) {
          setProjectId(only.id)
          setMerge(only.merge ?? (only.mergeBlocked ? false : null))
        }
        // Alles klar: ohne Fenster starten.
        if (!o.error && only && only.merge !== null && !(only.merge && only.mergeBlocked)) start(only.id, only.merge, false)
        else setVisible(true)
      },
      () => live && (setError('Die Angaben zur Umsetzung ließen sich nicht laden.'), setVisible(true))
    )
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids])
  useEffect(() => {
    if (visible) (first.current ?? document.querySelector<HTMLElement>('.im-dialog [role=radio]:not(:disabled)'))?.focus()
  }, [visible])

  if (!visible) return null
  const project = opts?.projects.find((p) => p.id === projectId) ?? null
  const decided = project?.merge !== null && project?.merge !== undefined
  const pickProject = (id: string): void => {
    setProjectId(id)
    const p = opts?.projects.find((x) => x.id === id)
    setMerge(p?.merge ?? (p?.mergeBlocked ? false : null))
    setError('')
  }
  const ready = !!project && merge !== null && !sending && !(merge && project.mergeBlocked)
  const names = opts?.elements.map((e) => e.name) ?? []

  return (
    <Dialog
      size="s"
      className="im-dialog"
      title="Umsetzen"
      onClose={onClose}
      initialFocus={first}
      onSubmit={(e) => {
        e.preventDefault()
        if (!ready || !project || merge === null) return
        start(project.id, merge, !decided || merge !== project.merge)
      }}
      foot={
        <>
          {(error || opts?.error) && (
            <p className="error-text" role="alert">
              {error || opts?.error}
            </p>
          )}
          <button className="btn ghost" type="button" onClick={onClose}>
            {opts?.error ? 'Schließen' : 'Abbrechen'}
          </button>
          {!opts?.error && (
            <button className="btn primary" type="submit" disabled={!ready}>
              {sending ? 'Startet' : 'Umsetzung starten'}
            </button>
          )}
        </>
      }
    >
      <div className="form-grid">
        {names.length > 0 && (
          <>
            <span className="form-label">{names.length === 1 ? 'Element' : 'Elemente'}</span>
            <span className="form-value im-value">{names.join(', ')}</span>
          </>
        )}

        {opts && opts.projects.length > 1 && (
          <>
            <span className="form-label">Projekt</span>
            <div className="form-value">
              <div className="segment wrap" role="group" aria-label="Projekt">
                {opts.projects.map((p, i) => (
                  <button key={p.id} ref={i === 0 ? first : undefined} type="button" aria-pressed={p.id === projectId} onClick={() => pickProject(p.id)}>
                    {p.name}
                  </button>
                ))}
              </div>
            </div>
          </>
        )}
        {opts && opts.projects.length === 1 && project && (
          <>
            <span className="form-label">Projekt</span>
            <span className="form-value im-value">{project.name}</span>
          </>
        )}

        {project && (
          <>
            <span className="form-label top">
              Am Ende
              <InfoTip label="Hinweis zum Zusammenführen" text="Nie bei roten oder laufenden Prüfungen, bei Konflikt oder wenn das Repo eine Durchsicht verlangt. Änderbar unter Verbindungen beim Projekt." />
            </span>
            <div className="form-value im-choices" role="radiogroup" aria-label="Was am Ende passiert">
              <Choice on={merge === true} icon={IconMerge} title="Umsetzen und zusammenführen" sub={`in ${project.target}`} disabled={!!project.mergeBlocked} onPick={() => (setMerge(true), setError(''))} />
              <Choice on={merge === false} icon={IconPullDraft} title="Nur umsetzen" sub="Ich führe selbst zusammen" onPick={() => (setMerge(false), setError(''))} />
            </div>
          </>
        )}
      </div>
      {project?.mergeBlocked && <p className="muted im-hint">{project.mergeBlocked}</p>}
      {merge === true && project && !project.mergeBlocked && (
        // Ein Hinweis mit Lampe; ob die Wahl ab jetzt gilt, steht im selben Satz.
        <div className="statusline warn im-warn" role="note">
          <span className="dot" aria-hidden="true" />
          <span className="statusline-text">
            Nach bestandener Prüfung pusht BaxOS und führt selbst in {project.target} zusammen.{(!decided || merge !== project.merge) && ` Gilt ab jetzt für ${project.name}.`}
          </span>
        </div>
      )}
      {project && (!decided || merge !== project.merge) && merge === false && <p className="muted im-hint">Gilt ab jetzt für {project.name}.</p>}
    </Dialog>
  )
}
