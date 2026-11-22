import { useEffect, useRef, useState } from 'react'
import { parseFrameMessage, type PickInfo } from '../../../shared/frameMessages'

/*
 * Abgeschotteter Rahmen für ein Canvas-Element: bax-canvas://frame/ mit sandbox="allow-scripts" ohne
 * allow-same-origin. Der Inhalt (schon gesäubert) geht per Nachricht hinein; angenommen werden nur
 * Nachrichten des eigenen Rahmens in bekannter Form.
 */

export type FrameMode = 'view' | 'edit' | 'pin'

export interface FrameProps {
  title: string
  html: string
  css: string
  /** CSS-Variablen der Tokens des Design-Systems. */
  vars: string
  mode: FrameMode
  sel: number[] | null
  w: number
  h: number
  onPick?: (path: number[] | null, info?: PickInfo, silent?: boolean) => void
  onPoint?: (x: number, y: number) => void
  onEscape?: () => void
  onUndo?: (again: boolean) => void
  onBlocked?: (count: number, directive: string) => void
}

const BASE = 'body{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;font-size:15px;color:#111827}'

export function ElementFrame(p: FrameProps): React.JSX.Element {
  const ref = useRef<HTMLIFrameElement>(null)
  const [ready, setReady] = useState(false)
  const cb = useRef(p)
  cb.current = p
  useEffect(() => {
    const onMsg = (e: MessageEvent): void => {
      const win = ref.current?.contentWindow
      if (!win || e.source !== win) return
      const m = parseFrameMessage(e.data)
      if (!m) return
      if (m.type === 'bx-ready') setReady(true)
      else if (m.type === 'bx-pick') cb.current.onPick?.(m.path, m.info, m.silent)
      else if (m.type === 'bx-point') cb.current.onPoint?.(m.x, m.y)
      else if (m.type === 'bx-escape') cb.current.onEscape?.()
      else if (m.type === 'bx-undo') cb.current.onUndo?.(m.redo)
      else if (m.type === 'bx-csp') cb.current.onBlocked?.(m.count, m.directive)
    }
    window.addEventListener('message', onMsg)
    return () => window.removeEventListener('message', onMsg)
  }, [])
  const selKey = p.sel ? p.sel.join('/') : ''
  useEffect(() => {
    if (!ready) return
    ref.current?.contentWindow?.postMessage({ type: 'bx-render', html: p.html, css: `${BASE}\n${p.css}`, vars: p.vars, mode: p.mode, sel: selKey ? selKey.split('/').map(Number) : null }, '*')
  }, [ready, p.html, p.css, p.vars, p.mode, selKey])
  return (
    <iframe
      ref={ref}
      className="cv-frame"
      title={p.title}
      src="bax-canvas://frame/"
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      tabIndex={-1}
      style={{ width: p.w, height: p.h }}
    />
  )
}
