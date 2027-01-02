import { useEffect, useState, useSyncExternalStore, type RefObject } from 'react'
import { TEAMS, type Card } from '../../shared/types'
import { clock, cutsText, isVideoLink, isYoutube, YOUTUBE_HINT, type WatchSource, type WatchTarget } from '../../shared/watch'
import { addBoardFile } from './boardMedia'
import { Dialog, InfoTip, Select, Switch, teamName } from './ui'
import { startWatchRunner, WATCH_PROGRESS } from './watchSplit'
import { IconCircle, IconDownload, IconEye, IconStop } from './icons'

/*
 * ZUSCHAUEN: „Teams zeigen“ und „Gesehen“ im Video-Detail, „Bildschirm aufnehmen“ im Board (Aufnahme selbst App-weit),
 * „Video laden“ bei Links von YouTube, Instagram, TikTok und X.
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
          <IconEye size={16} strokeWidth={1.5} aria-hidden="true" />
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
          {w.schnitte && <p className="wa-cuts num">{cutsText(w.schnitte, w.schnitte.dauer)}</p>}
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

/** „Video laden“ für Links von YouTube, Instagram, TikTok und X, mit einmaligem Hinweis zu den Nutzungsbedingungen. */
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
      setMsg({ text: `Video-Karte im Eingang angelegt.${card.url && isYoutube(card.url) ? ` Hinweis: ${YOUTUBE_HINT}` : ''}`, error: false })
      onDone?.(r.card)
    }
  }
  return (
    <>
      <button className="btn with-icon" disabled={state === 'loading'} onClick={() => void load(false)}>
        <IconDownload size={16} strokeWidth={1.5} aria-hidden="true" />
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

/*
 * Bildschirmaufnahme auf App-Ebene: Der Recorder lebt hier im Modul, nicht im Board. Wechselt Thomas während
 * der Aufnahme den Bereich, läuft sie weiter; Stopp und Meldungen zeigt die RecorderBar in der Tab-Leiste.
 */
interface RecState {
  /** Beginn der laufenden Aufnahme, null = keine. */
  since: number | null
  message: { text: string; error: boolean; id: number } | null
}
const subs = new Set<() => void>()
let recState: RecState = { since: null, message: null }
let stopRecording: (() => void) | null = null
let msgSeq = 0
const setRec = (p: Partial<RecState>): void => {
  recState = { ...recState, ...p }
  for (const f of subs) f()
}

export const recorder = {
  get state(): RecState {
    return recState
  },
  subscribe(f: () => void): () => void {
    subs.add(f)
    return () => void subs.delete(f)
  },
  say(text: string, error = false): void {
    setRec({ message: text ? { text, error, id: ++msgSeq } : null })
  },
  stop(): void {
    stopRecording?.()
  },
  /** Startet die Aufnahme der gewählten Quelle. Das Ergebnis wird eine Video-Karte im Eingang, unabhängig vom Board. */
  async start(id: string, mic: boolean): Promise<void> {
    if (recState.since !== null) return
    const say = recorder.say
    const err = await window.bax.watchPickSource(id, mic)
    if (err) return say(err, true)
    let screen: MediaStream
    try {
      screen = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false })
    } catch {
      return say('Die Aufnahme wurde nicht erlaubt.', true)
    }
    let voice: MediaStream | null = null
    if (mic) {
      const access = await window.bax.micAccess()
      if (access.ok) voice = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }).catch(() => null)
      if (!voice) say(access.hint || 'Ohne Mikrofon: der Zugriff wurde nicht erlaubt.', true)
    }
    const stream = new MediaStream([...screen.getVideoTracks(), ...(voice?.getAudioTracks() ?? [])])
    const r = new MediaRecorder(stream, { mimeType: mime(), videoBitsPerSecond: 2_500_000 })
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
        say('Die Aufnahme hat 190 MB erreicht und wurde beendet.')
        stop()
      }
    }
    r.onstop = () => {
      stopRecording = null
      setRec({ since: null })
      const d = new Date()
      const two = (n: number): string => String(n).padStart(2, '0')
      const stamp = `${two(d.getDate())}.${two(d.getMonth() + 1)}. ${two(d.getHours())}.${two(d.getMinutes())}`
      const file = new File(chunks, `Bildschirmaufnahme ${stamp}.webm`, { type: 'video/webm' })
      chunks.length = 0
      if (!file.size) return say('Die Aufnahme ist leer.', true)
      say('Aufnahme wird abgelegt')
      void addBoardFile(file, 'drop').then((e) => say(e || 'Aufnahme im Eingang des Boards. Öffne sie und wähle „Teams zeigen“.', !!e))
    }
    screen.getVideoTracks()[0]?.addEventListener('ended', stop)
    r.start(1000)
    stopRecording = stop
    setRec({ since: Date.now(), message: null })
  }
}

export const useRecorder = (): RecState => useSyncExternalStore(recorder.subscribe, () => recState)

/** Laufzeit der Aufnahme, jede Sekunde neu. */
function useClock(since: number | null): string {
  const [, tick] = useState(0)
  useEffect(() => {
    if (since === null) return
    const t = setInterval(() => tick((n) => n + 1), 1000)
    return () => clearInterval(t)
  }, [since])
  return since === null ? '' : clock(Math.floor((Date.now() - since) / 1000))
}

/** Kleine Leiste in der Tab-Leiste: läuft eine Aufnahme, steht hier in jedem Bereich der Stopp-Knopf, danach die Meldung. */
export function RecorderBar(): React.JSX.Element | null {
  const { since, message } = useRecorder()
  const time = useClock(since)
  useEffect(() => {
    // Meldungen verschwinden nach 10 s, „wird abgelegt“ bleibt bis zum Ergebnis.
    if (!message || message.text === 'Aufnahme wird abgelegt') return
    const id = message.id
    const t = setTimeout(() => recState.message?.id === id && recorder.say(''), 10_000)
    return () => clearTimeout(t)
  }, [message])
  if (since === null && !message) return null
  return (
    <div className="rec-bar">
      {since !== null && (
        <button className="rec-stop" type="button" onClick={() => recorder.stop()} aria-label={`Bildschirmaufnahme beenden, läuft seit ${time}`}>
          <span className="rec-dot" aria-hidden="true" />
          <IconStop size={14} strokeWidth={1.5} aria-hidden="true" />
          Stopp <span className="num">{time}</span>
        </button>
      )}
      {message && (
        <span className={message.error ? 'rec-msg error-text' : 'rec-msg'} role={message.error ? 'alert' : 'status'}>
          {message.text}
        </span>
      )}
    </div>
  )
}

/** „Bildschirm aufnehmen“ im Board: Quelle wählen, Mikrofon optional. Aufnahme und Stopp laufen über den App-weiten recorder. */
export function ScreenRecordButton({ onMessage }: { onMessage: (text: string, error?: boolean) => void }): React.JSX.Element {
  const [sources, setSources] = useState<WatchSource[] | null>(null)
  const [pick, setPick] = useState('')
  const [mic, setMic] = useState(true)
  const { since } = useRecorder()
  const time = useClock(since)

  const open = async (): Promise<void> => {
    const list = await window.bax.watchSources().catch(() => [])
    if (!list.length) return onMessage('Keine Bildschirme oder Fenster gefunden. Unter macOS braucht BaxOS die Freigabe für Bildschirmaufnahme in den Systemeinstellungen.', true)
    setPick(list[0].id)
    setSources(list)
  }

  if (since !== null)
    return (
      <button className="btn danger with-icon" type="button" onClick={() => recorder.stop()}>
        <IconStop size={16} strokeWidth={1.5} aria-hidden="true" />
        Stopp <span className="num">{time}</span>
      </button>
    )
  return (
    <>
      <button className="btn with-icon" type="button" onClick={() => void open()}>
        <IconCircle size={16} strokeWidth={1.5} aria-hidden="true" />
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
              <button
                className="btn primary"
                disabled={!pick}
                onClick={() => {
                  setSources(null)
                  void recorder.start(pick, mic)
                }}
              >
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
          <p className="muted">Die Aufnahme läuft weiter, wenn du den Bereich wechselst. Stopp steht oben in der Tab-Leiste.</p>
        </Dialog>
      )}
    </>
  )
}
