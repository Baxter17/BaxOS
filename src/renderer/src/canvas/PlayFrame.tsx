import { useEffect, useRef } from 'react'
import { parsePlayMessage, playSrc } from '../../../shared/playMessages'

/*
 * Spielbarer Rahmen für ein importiertes Claude-Artifact: bax-canvas://play/<id> mit sandbox="allow-scripts"
 * ohne allow-same-origin, allow-popups oder allow-top-navigation. Eigene leere Herkunft, kein Netz (CSP),
 * kein Zugriff auf window.bax. Aus dem Rahmen zählen nur geprüfte Nachrichten (Fehlerzahl).
 * „Neu starten“ = anderer key, der Rahmen wird neu geladen und beginnt im Anfangszustand.
 */

export function PlayFrame(p: { id: string; title: string; w: number | string; h: number | string; run: number; className?: string; onErrors?: (n: number) => void }): React.JSX.Element | null {
  const ref = useRef<HTMLIFrameElement>(null)
  const cb = useRef(p.onErrors)
  cb.current = p.onErrors
  useEffect(() => {
    const onMsg = (e: MessageEvent): void => {
      if (!ref.current?.contentWindow || e.source !== ref.current.contentWindow) return
      const m = parsePlayMessage(e.data)
      if (m?.ev === 'error') cb.current?.(m.n)
    }
    window.addEventListener('message', onMsg)
    return () => window.removeEventListener('message', onMsg)
  }, [])
  const src = playSrc(p.id)
  if (!src) return null
  return <iframe key={p.run} ref={ref} className={p.className ?? 'cv-frame'} title={p.title} src={src} sandbox="allow-scripts" referrerPolicy="no-referrer" style={{ width: p.w, height: p.h }} />
}
