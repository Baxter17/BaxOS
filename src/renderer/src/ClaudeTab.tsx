import { useCallback, useEffect, useRef, useState } from 'react'
import type { WebviewTag } from 'electron'
import { chatIdFromUrl, isLoginUrl, MARK_COLORS, marksCss, type ChatMark, type MarkColor } from '../../shared/chatmarks'
import { IconButton, InfoTip, PageHeader, Tip } from './ui'
import { IconCross, IconInfo, IconRotateCw } from './icons'

const COLORS = Object.keys(MARK_COLORS) as MarkColor[]

/** Die Claude-App als eingebetteter Tab mit eigener, dauerhafter Anmeldung, farbigen Chat-Markierungen und Referenzen fürs Board. */
export function ClaudeTab({ hidden }: { hidden: boolean }): React.JSX.Element {
  const view = useRef<WebviewTag>(null)
  const cssKey = useRef<string | null>(null)
  const ready = useRef(false)
  const [url, setUrl] = useState('https://claude.ai/')
  const [title, setTitle] = useState('')
  const [marks, setMarks] = useState<ChatMark[]>([])
  const [filter, setFilter] = useState<MarkColor | null>(null)
  const [hint, setHint] = useState('')
  const [panel, setPanel] = useState(true)
  const [page, setPage] = useState<'laedt' | 'bereit' | 'fehler'>('laedt')

  const chatId = chatIdFromUrl(url)
  // Artifacts im offenen Chat: erkannt, ob schon als Referenz gespeichert, und was du abgelehnt hast.
  const [found, setFound] = useState<{ key: string; title: string; saved: boolean }[]>([])
  const [skipped, setSkipped] = useState<string[]>([])
  const [saving, setSaving] = useState('')
  useEffect(() => {
    if (hidden || page !== 'bereit' || !url.startsWith('https://claude.ai/')) return void setFound([])
    let stop = false
    const look = (): void => {
      const w = view.current
      if (!w || !ready.current) return
      void window.bax.claudeArtifacts(w.getWebContentsId(), url).then((list) => !stop && setFound((old) => (JSON.stringify(old) === JSON.stringify(list) ? old : list)), () => undefined)
    }
    look()
    const t = setInterval(look, 4000)
    return () => {
      stop = true
      clearInterval(t)
    }
  }, [hidden, page, url])
  const saveAll = async (): Promise<void> => {
    const w = view.current
    if (!w) return
    const todo = found.filter((a) => !a.saved)
    setSaving('alle')
    for (const a of todo) await window.bax.claudeArtifactSave(w.getWebContentsId(), url, a.key)
    setSaving('')
    setHint(`${todo.length} Artifacts liegen im Board und im Canvas.`)
    setFound((l) => l.map((a) => ({ ...a, saved: true })))
  }
  const saveArtifact = async (key: string): Promise<void> => {
    const w = view.current
    if (!w) return
    setSaving(key)
    setHint(await window.bax.claudeArtifactSave(w.getWebContentsId(), url, key))
    setSaving('')
    setFound((l) => l.map((a) => (a.key === key ? { ...a, saved: true } : a)))
  }
  const offer = found.find((a) => !a.saved && !skipped.includes(a.key))
  const current = marks.find((m) => m.id === chatId)
  const load = useCallback(() => void window.bax.chatMarks().then(setMarks), [])
  useEffect(() => {
    if (!hidden) load()
  }, [hidden, load])

  // Markierte Chats in der Chat-Liste von claude.ai einfärben. Greift nur, solange deren Links auf /chat/<id> enden.
  const paint = useCallback(async (list: ChatMark[]) => {
    const w = view.current
    if (!w || !ready.current) return
    try {
      if (cssKey.current) await w.removeInsertedCSS(cssKey.current)
      cssKey.current = list.length ? await w.insertCSS(marksCss(list)) : null
    } catch {
      cssKey.current = null
    }
  }, [])
  useEffect(() => void paint(marks), [marks, paint])

  useEffect(() => {
    const w = view.current
    if (!w) return
    const nav = (e: { url: string; isMainFrame?: boolean }): void => {
      if (e.isMainFrame !== false) setUrl(e.url)
    }
    const named = (e: { title: string }): void => setTitle(e.title)
    const dom = (): void => {
      ready.current = true
      cssKey.current = null
      setUrl(w.getURL())
      setTitle(w.getTitle())
      void window.bax.chatMarks().then((m) => paint(m))
    }
    // Nur das erste Laden deckt die Ansicht ab. Spätere Ladevorgänge innerhalb von claude.ai (Designs, Frames, Artifacts) laufen im Hintergrund weiter.
    const start = (): void => setPage((p) => (p === 'fehler' || ready.current ? p : 'laedt'))
    const stop = (): void => setPage((p) => (p === 'fehler' ? p : 'bereit'))
    const fail = (e: { errorCode: number; isMainFrame: boolean }): void => {
      if (e.isMainFrame && e.errorCode !== -3) setPage('fehler')
    }
    const gone = (): void => setPage('fehler')
    w.addEventListener('did-start-loading', start)
    w.addEventListener('did-stop-loading', stop)
    w.addEventListener('did-fail-load', fail)
    // Der Prozess von claude.ai ist weg: ohne Hinweis bliebe ein leeres Feld stehen.
    w.addEventListener('render-process-gone', gone)
    w.addEventListener('did-navigate', nav)
    w.addEventListener('did-navigate-in-page', nav)
    w.addEventListener('page-title-updated', named)
    w.addEventListener('dom-ready', dom)
    return () => {
      w.removeEventListener('did-start-loading', start)
      w.removeEventListener('did-stop-loading', stop)
      w.removeEventListener('did-fail-load', fail)
      w.removeEventListener('render-process-gone', gone)
      w.removeEventListener('did-navigate', nav)
      w.removeEventListener('did-navigate-in-page', nav)
      w.removeEventListener('page-title-updated', named)
      w.removeEventListener('dom-ready', dom)
    }
  }, [paint])

  const mark = (color: MarkColor): void => {
    if (!chatId) return
    const done = current?.color === color ? window.bax.unmarkChat(chatId) : window.bax.markChat(url, title, color)
    void Promise.resolve(done).then(load)
  }

  const refChat = async (): Promise<void> => {
    if (!chatId) return
    const card = await window.bax.addChatRef({ url, title, color: current?.color })
    setHint(card ? 'Chat liegt als Referenz im Board.' : 'Der Chat konnte nicht abgelegt werden.')
  }
  const refSelection = async (): Promise<void> => {
    if (!chatId || !ready.current) return
    let text = ''
    try {
      text = String(await view.current!.executeJavaScript('window.getSelection ? String(window.getSelection()) : ""'))
    } catch {
      text = ''
    }
    if (!text.trim()) return setHint('Markiere zuerst Text im Chat.')
    const card = await window.bax.addChatRef({ url, title, text, color: current?.color })
    setHint(card ? 'Auswahl liegt als Referenz im Board.' : 'Die Auswahl konnte nicht abgelegt werden.')
  }
  const capture = async (): Promise<void> => {
    try {
      const png = (await view.current!.capturePage()).toPNG()
      const data = png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength) as ArrayBuffer
      const card = await window.bax.addImage(`claude-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.png`, data, 'claude')
      setHint(card ? 'Bildschirmfoto liegt im Board unter „Zu prüfen“.' : 'Das Bildschirmfoto konnte nicht abgelegt werden.')
    } catch {
      setHint('Das Bildschirmfoto konnte nicht erstellt werden.')
    }
  }
  const open = (m: ChatMark): void => {
    if (m.url.startsWith('https://claude.ai/chat/')) void view.current?.loadURL(m.url)
  }

  const shown = marks.filter((m) => !filter || m.color === filter)
  // Anmeldeseite von claude.ai oder die Google-Anmeldung, die dort nicht funktioniert
  const onLogin = isLoginUrl(url)

  return (
    <div className="claude" hidden={hidden}>
      <PageHeader crumb="Claude" title="Claude-App" />
      <div className="claude-bar" aria-disabled={page !== 'bereit'}>
        <div className="swatches" role="group" aria-label="Diesen Chat farbig markieren">
          {COLORS.map((c) => {
            const name = MARK_COLORS[c].label
            const on = current?.color === c
            // Farbe nie allein: Name als Tooltip und für Vorleser, gewählte Farbe zusätzlich mit Ring und Text daneben.
            const tip = page !== 'bereit' ? `${name}: geht, sobald claude.ai geladen ist` : !chatId ? `${name}: öffne zuerst einen Chat` : on ? `${name}: Markierung entfernen` : `Mit ${name} markieren`
            return (
              <Tip key={c} text={tip}>
                <button className="swatch" style={{ background: MARK_COLORS[c].hex }} aria-label={on ? `${name}, gewählt, Markierung entfernen` : `Mit ${name} markieren`} aria-pressed={on} disabled={!chatId || page !== 'bereit'} onClick={() => mark(c)} />
              </Tip>
            )
          })}
        </div>
        <button className="btn" disabled={!chatId || page !== 'bereit'} onClick={() => void refChat()}>
          Chat als Referenz
        </button>
        <button className="btn" disabled={!chatId || page !== 'bereit'} onClick={() => void refSelection()}>
          Auswahl als Referenz
        </button>
        <button className="btn" disabled={page !== 'bereit'} onClick={() => void capture()}>
          Ansicht zum Board
        </button>
        <span className="muted grow" role="status">
          {page !== 'bereit' ? '' : hint || (chatId ? (current ? `Markiert: ${MARK_COLORS[current.color].label}` : 'Nicht markiert') : 'Kein Chat offen')}
        </span>
        <IconButton
          icon={IconRotateCw}
          label="Neu laden"
          onClick={() => {
            setPage('laedt')
            view.current?.reload()
          }}
        />
        <button className="btn" aria-pressed={panel} onClick={() => setPanel((p) => !p)}>
          Markierte Chats <span className="count quiet">{marks.length}</span>
        </button>
      </div>
      {(offer || found.some((a) => a.saved)) && (
        <div className="statusline claude-artifact" role="status">
          {offer ? (
            <>
              <span className="statusline-text">
                Artifact „{offer.title || 'ohne Titel'}“ erkannt{found.length > 1 ? ` (${found.length} auf dieser Seite)` : ''}. Als Referenz ins Board und ins Canvas speichern?
              </span>
              <button className="btn primary" disabled={!!saving} onClick={() => void saveArtifact(offer.key)}>
                Speichern
              </button>
              {found.filter((a) => !a.saved).length > 1 && (
                <button className="btn" disabled={!!saving} onClick={() => void saveAll()}>
                  Alle {found.filter((a) => !a.saved).length} speichern
                </button>
              )}
              <button className="btn ghost" onClick={() => setSkipped((s) => [...s, offer.key])}>
                Nicht jetzt
              </button>
            </>
          ) : (
            found
              .filter((a) => a.saved)
              .map((a) => (
                <span key={a.key} className="statusline-text">
                  „{a.title || 'Artifact'}“ liegt im Board.{' '}
                  <button className="btn ghost compact" disabled={!!saving} onClick={() => void saveArtifact(a.key)}>
                    Neu laden (neue Fassung)
                  </button>
                </span>
              ))
          )}
        </div>
      )}
      {onLogin && (
        <div className="statusline claude-login" role="note">
          <IconInfo size={16} strokeWidth={1.5} aria-hidden="true" />
          <span className="statusline-text">Hier mit „Mit E-Mail fortfahren“ anmelden. Die Google-Anmeldung sperrt Google in eingebetteten Fenstern.</span>
          <InfoTip
            label="So meldest du dich an"
            text="Gib die E-Mail-Adresse deines Claude-Kontos ein, auch wenn du sonst Google benutzt. Öffne den Link aus der E-Mail in deinem Browser. Dort erscheint ein Code, den du hier eingibst. Die Teams brauchen diese Anmeldung nicht, sie laufen über „Bei Claude anmelden“ unter Verbindungen."
          />
        </div>
      )}
      <div className="claude-body">
        <div className="panel claude-view">
          <webview ref={view} src="https://claude.ai/" partition="persist:claude" />
          {page !== 'bereit' && (
            <div className="claude-state" role={page === 'fehler' ? 'alert' : 'status'}>
              {page === 'laedt' ? (
                <p className="muted">claude.ai lädt</p>
              ) : (
                <>
                  <p>claude.ai lässt sich gerade nicht laden. Prüf die Internetverbindung.</p>
                  <button
                    className="btn"
                    onClick={() => {
                      setPage('laedt')
                      view.current?.reload()
                    }}
                  >
                    Neu laden
                  </button>
                </>
              )}
            </div>
          )}
        </div>
        {panel && (
          <aside className="panel marks" aria-label="Markierte Chats">
            <div className="swatches" role="group" aria-label="Nach Farbe filtern">
              <button className="pill" aria-pressed={!filter} onClick={() => setFilter(null)}>
                Alle
              </button>
              {COLORS.map((c) => (
                <Tip key={c} text={`Nur ${MARK_COLORS[c].label} zeigen`}>
                  <button className="swatch" style={{ background: MARK_COLORS[c].hex }} aria-label={`Nur ${MARK_COLORS[c].label} zeigen`} aria-pressed={filter === c} onClick={() => setFilter(filter === c ? null : c)} />
                </Tip>
              ))}
            </div>
            {shown.length === 0 && <p className="muted">{marks.length ? 'Keine Chats in dieser Farbe.' : 'Noch keine markierten Chats.'}</p>}
            {shown.map((m) => (
              <div key={m.id} className="mark-row">
                <button className="mark-open" aria-current={m.id === chatId} onClick={() => open(m)}>
                  <span className="mark-dot" style={{ background: MARK_COLORS[m.color].hex }} aria-hidden="true" title={MARK_COLORS[m.color].label} />
                  <span className="mark-title">{m.title}</span>
                  <span className="sr-only">, {MARK_COLORS[m.color].label}</span>
                </button>
                <IconButton icon={IconCross} className="icon-btn compact" label={`Markierung von ${m.title} entfernen`} onClick={() => void window.bax.unmarkChat(m.id).then(load)} />
              </div>
            ))}
          </aside>
        )}
      </div>
    </div>
  )
}
