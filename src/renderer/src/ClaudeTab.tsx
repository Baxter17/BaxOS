import { useRef, useState } from 'react'
import type { WebviewTag } from 'electron'

/** Die Claude-App als eingebetteter Tab mit eigener, dauerhafter Anmeldung. */
export function ClaudeTab({ hidden }: { hidden: boolean }): React.JSX.Element {
  const view = useRef<WebviewTag>(null)
  const [hint, setHint] = useState('')

  const capture = async (): Promise<void> => {
    try {
      const image = await view.current!.capturePage()
      const png = image.toPNG()
      const data = png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength) as ArrayBuffer
      const card = await window.bax.addImage(`claude-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.png`, data, 'claude')
      setHint(card ? 'Bildschirmfoto liegt im Referenz-Board unter „Zu prüfen“.' : 'Das Bildschirmfoto konnte nicht abgelegt werden.')
    } catch {
      setHint('Das Bildschirmfoto konnte nicht erstellt werden.')
    }
  }

  return (
    <div className="claude" hidden={hidden}>
      <header className="header">
        <div className="grow">
          <div className="crumb">Claude</div>
          <h1 className="title">Claude-App</h1>
        </div>
        {hint && <span className="muted" role="status">{hint}</span>}
        <button className="btn" onClick={() => void capture()}>
          Ansicht zum Board
        </button>
      </header>
      <webview ref={view} className="panel claude-view" src="https://claude.ai/" partition="persist:claude" />
    </div>
  )
}
