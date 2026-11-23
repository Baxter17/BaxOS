import { useEffect, useRef, useState, type RefObject } from 'react'
import { Circle, Download, Eye, Square } from 'lucide-react'
import { TEAMS, type Card } from '../../shared/types'
import { clock, isVideoLink, type WatchSource, type WatchTarget } from '../../shared/watch'
import { addBoardFile } from './boardMedia'
import { Dialog, InfoTip, Select, Switch, teamName } from './ui'
import { startWatchRunner, WATCH_PROGRESS } from './watchSplit'

/*
 * ZUSCHAUEN: „Teams zeigen“ und „Gesehen“ im Video-Detail, „Bildschirm aufnehmen“ im Board,
 * „Video laden“ bei Links von YouTube, Instagram und TikTok.
 */

// Das Main bittet über watch:split ums Zerlegen, auch wenn ein Team video_ansehen aufruft.
startWatchRunner()

const watchAsset = (cardId: string, file: string): string => `bax-asset://a/watch/${cardId}/${file}`
const TARGETS: { value: WatchTarget; label: string }[] = [{ value: 'shared', label: 'Alle Teams' }, ...TEAMS.map((t) => ({ value: t.id as WatchTarget, label: t.name }))]

/** Video-Detail: Team wählen, auswerten lassen, danach der Abschnitt „Gesehen“. Klick auf eine Szene springt im Video. */
export function WatchPanel({ card, video }: { card: Card; video: RefObject<HTMLVideoElement | null> }): React.JSX.Element {
  const w = card.watch
  const [team, setTeam] = useState<WatchTarget>(w?.team ?? (card.team as WatchTarget | undefined) ?? 'shared')
  const [msg, setMsg] = useState('')
  const [live, setLive] = useState('')
  const running = w?.state === 'zerlegen' || w?.state === 'auswerten'
  useEffect(() => {
    const on = (e: Event): void => {
      const d = (e as CustomEvent<{ cardId: string; text: string }>).detail
      if (d.cardId === card.id) setLive(d.text)
    }
    window.addEventListener(WATCH_PROGRESS, on)
    return () => window.removeEventListener(WATCH_PROGRESS, on)
  }, [card.id])
  const jump = (t: number): void => {
    const v = video.current
    if (!v) return
    v.currentTime = t
    v.focus()
  }
  return (
    <section className="wa-panel" aria-label="Teams zeigen">
      <label className="wa-label">
        Teams zeigen
        <Select className="full" value={team} onChange={setTeam} options={TARGETS} disabled={running} />
      </label>
      <div className="wa-row">
        <button
          className="btn primary with-icon"
          disabled={running}
          onClick={() => {
            setMsg('')
            void window.bax.watchStart(card.id, team).then(setMsg)
          }}
        >
          <Eye size={16} strokeWidth={1.5} aria-hidden="true" />
          Teams zeigen
        </button>
        <InfoTip label="So sehen Teams Videos" text="BaxOS löst Schlüsselbilder, Bewegungsstreifen und den gesprochenen Text heraus. Claude wertet sie aus und legt eine Seh-Notiz im Gedächtnis des Teams ab. Ab drei Bewegungsregeln entsteht ein Baustein-Entwurf." />
      </div>
      {(running || msg || w?.state === 'fehler') && (
        <p className={msg || w?.state === 'fehler' ? 'error-text' : 'muted'} role={msg || w?.state === 'fehler' ? 'alert' : 'status'}>
          {msg || (running ? `${w?.state === 'zerlegen' ? 'Zerlegen' : 'Auswerten'}: ${live || w?.message || 'läuft'}` : w?.message)}
        </p>
      )}
      {w?.state === 'fertig' && (
        <div className="wa-seen">
          <h3 className="wa-title">
            Gesehen <span className="muted">· {w.team === 'shared' ? 'alle Teams' : teamName(w.team)}</span>
          </h3>
          {w.summary && <p>{w.summary}</p>}
          {!!w.scenes?.length && (
            <ol className="wa-scenes">
              {w.scenes.map((s, i) => (
                <li key={i}>
                  <button className="wa-scene" onClick={() => jump(s.von)} aria-label={`Zu ${clock(s.von)} springen: ${s.was}`}>
                    {s.bild && <img src={watchAsset(card.id, s.bild)} alt="" loading="lazy" />}
                    <span className="wa-scene-text">
                      <span className="num muted">
                        {clock(s.von)}–{clock(s.bis)}
                      </span>
                      <span>{s.was}</span>
                      {s.bewegung && <span className="muted">{s.bewegung}</span>}
                    </span>
                  </button>
                </li>
              ))}
            </ol>
          )}
          {!!w.rules?.length && (
            <>
              <h4 className="wa-sub">Regeln</h4>
              <ul className="wa-list">
                {w.rules.map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </ul>
            </>
          )}
          {!!w.steps?.length && (
            <>
              <h4 className="wa-sub">Schritte</h4>
              <ol className="wa-list">
                {w.steps.map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </ol>
            </>
          )}
          <p className="muted">
            Seh-Notiz im Gedächtnis{w.blockId ? ', Baustein-Entwurf unter Bausteine' : ''}
            {w.steps && w.steps.length >= 3 ? ', Skill-Vorschlag unter Skills' : ''}.
          </p>
        </div>
      )}
    </section>
  )
}

/** „Video laden“ für Links von YouTube, Instagram und TikTok, mit einmaligem Hinweis zu den Nutzungsbedingungen. */
export function LinkVideoButton({ card, onDone }: { card: Card; onDone?: (c: Card) => void }): React.JSX.Element | null {
  const [state, setState] = useState<'idle' | 'consent' | 'loading'>('idle')
  const [consent, setConsent] = useState('')
  const [msg, setMsg] = useState<{ text: string; error: boolean } | null>(null)
  if (card.kind !== 'url' || !isVideoLink(card.url)) return null
  const load = async (accept: boolean): Promise<void> => {
    setState('loading')
    setMsg(null)
    const r = await window.bax.watchLoadLink(card.id, accept)
    if (r.consent) {
      setConsent(r.consent)
      setState('consent')
      return
    }
    setState('idle')
    if (r.error) setMsg({ text: r.error, error: true })
    else if (r.card) {
      setMsg({ text: 'Video-Karte im Eingang angelegt.', error: false })
      onDone?.(r.card)
    }
  }
  return (
    <>
      <button className="btn with-icon" disabled={state === 'loading'} onClick={() => void load(false)}>
        <Download size={16} strokeWidth={1.5} aria-hidden="true" />
        {state === 'loading' ? 'Lädt Video' : 'Video laden'}
      </button>
      {state === 'consent' && (
        <Dialog
          title="Video aus dem Netz laden"
          size="s"
          onClose={() => setState('idle')}
          foot={
            <>
              <button className="btn" onClick={() => setState('idle')}>
                Abbrechen
              </button>
              <button className="btn primary" onClick={() => void load(true)}>
                Verstanden, laden
              </button>
            </>
          }
        >
          <p>{consent}</p>
        </Dialog>
      )}
      {msg && (
        <span className={msg.error ? 'error-text' : 'muted'} role={msg.error ? 'alert' : 'status'}>
          {msg.text}
        </span>
      )}
    </>
  )
}

const MAX_RECORD_BYTES = 190 * 1024 * 1024
const mime = (): string => ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find((m) => MediaRecorder.isTypeSupported(m)) ?? 'video/webm'

/** „Bildschirm aufnehmen“: Quelle wählen, Mikrofon optional, Stopp. Die Aufnahme wird eine Video-Karte. */
export function ScreenRecordButton({ onMessage }: { onMessage: (text: string, error?: boolean) => void }): React.JSX.Element {
  const [sources, setSources] = useState<WatchSource[] | null>(null)
  const [pick, setPick] = useState('')
  const [mic, setMic] = useState(true)
  const [since, setSince] = useState<number | null>(null)
  const [, tick] = useState(0)
  const rec = useRef<{ stop: () => void } | null>(null)
  useEffect(() => {
    if (since === null) return
    const t = setInterval(() => tick((n) => n + 1), 1000)
    return () => clearInterval(t)
  }, [since])
  useEffect(() => () => rec.current?.stop(), [])

  const open = async (): Promise<void> => {
    const list = await window.bax.watchSources().catch(() => [])
    if (!list.length) return onMessage('Keine Bildschirme oder Fenster gefunden. Unter macOS braucht BaxOS die Freigabe für Bildschirmaufnahme in den Systemeinstellungen.', true)
    setPick(list[0].id)
    setSources(list)
  }

  const start = async (): Promise<void> => {
    const id = pick
    setSources(null)
    const err = await window.bax.watchPickSource(id, mic)
    if (err) return onMessage(err, true)
    let screen: MediaStream
    try {
      screen = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false })
    } catch {
      return onMessage('Die Aufnahme wurde nicht erlaubt.', true)
    }
    let voice: MediaStream | null = null
    if (mic) {
      const access = await window.bax.micAccess()
      if (access.ok) voice = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }).catch(() => null)
      if (!voice) onMessage(access.hint || 'Ohne Mikrofon: der Zugriff wurde nicht erlaubt.', true)
    }
    const stream = new MediaStream([...screen.getVideoTracks(), ...(voice?.getAudioTracks() ?? [])])
    const type = mime()
    const r = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 2_500_000 })
    const chunks: Blob[] = []
    let bytes = 0
    let stopped = false
    const stop = (): void => {
      if (stopped) return
      stopped = true
      if (r.state !== 'inactive') r.stop()
      for (const t of [...screen.getTracks(), ...(voice?.getTracks() ?? [])]) t.stop()
    }
    r.ondataavailable = (e) => {
      if (!e.data.size) return
      chunks.push(e.data)
      bytes += e.data.size
      if (bytes > MAX_RECORD_BYTES) {
        onMessage('Die Aufnahme hat 190 MB erreicht und wurde beendet.')
        stop()
      }
    }
    r.onstop = () => {
      rec.current = null
      setSince(null)
      const d = new Date()
      const two = (n: number): string => String(n).padStart(2, '0')
      const stamp = `${two(d.getDate())}.${two(d.getMonth() + 1)}. ${two(d.getHours())}.${two(d.getMinutes())}`
      const file = new File(chunks, `Bildschirmaufnahme ${stamp}.webm`, { type: 'video/webm' })
      if (!file.size) return onMessage('Die Aufnahme ist leer.', true)
      onMessage('Aufnahme wird abgelegt')
      void addBoardFile(file, 'drop').then((e) => onMessage(e || 'Aufnahme im Eingang. Öffne sie und wähle „Teams zeigen“.', !!e))
    }
    screen.getVideoTracks()[0]?.addEventListener('ended', stop)
    r.start(1000)
    rec.current = { stop }
    setSince(Date.now())
  }

  if (since !== null)
    return (
      <button className="btn danger with-icon" type="button" onClick={() => rec.current?.stop()}>
        <Square size={16} strokeWidth={1.5} aria-hidden="true" />
        Stopp <span className="num">{clock(Math.floor((Date.now() - since) / 1000))}</span>
      </button>
    )
  return (
    <>
      <button className="btn with-icon" type="button" onClick={() => void open()}>
        <Circle size={16} strokeWidth={1.5} aria-hidden="true" />
        Bildschirm aufnehmen
      </button>
      {sources && (
        <Dialog
          title="Bildschirm aufnehmen"
          size="m"
          onClose={() => setSources(null)}
          foot={
            <>
              <button className="btn" onClick={() => setSources(null)}>
                Abbrechen
              </button>
              <button className="btn primary" disabled={!pick} onClick={() => void start()}>
                Aufnahme starten
              </button>
            </>
          }
        >
          <div className="wa-sources" role="radiogroup" aria-label="Was aufnehmen">
            {sources.map((s) => (
              <button key={s.id} type="button" role="radio" aria-checked={pick === s.id} className="wa-source" onClick={() => setPick(s.id)}>
                {s.thumb ? <img src={s.thumb} alt="" /> : <span className="wa-source-empty" />}
                <span className="wa-source-name">{s.name}</span>
              </button>
            ))}
          </div>
          <Switch checked={mic} onChange={setMic}>
            Mikrofon mit aufnehmen (für deine Erklärung)
          </Switch>
        </Dialog>
      )}
    </>
  )
}
