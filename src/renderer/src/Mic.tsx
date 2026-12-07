import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { clock, encodeWav, insertText, level, MAX_SECONDS, resample, TARGET_RATE } from './dictation'
import { IconButton, Tip } from './ui'
import { IconCross, IconMic, IconStop } from './icons'

/*
 * Diktat im Eingabefeld: erster Klick nimmt auf, zweiter Klick beendet, der erkannte Text landet an der
 * Cursor-Stelle und wird nie von selbst gesendet. Esc verwirft. Aufgenommen wird im Fenster als WAV
 * (mono, 16 kHz), der Ton geht nur über IPC an den Main-Prozess und wird dort nach der Erkennung gelöscht.
 */

const mac = window.bax.platform === 'darwin'
export const MIC_KEY_LABEL = mac ? '⌘⇧M' : 'Strg+Umschalt+M'
const MIC_KEYS = mac ? 'Meta+Shift+M' : 'Control+Shift+M'
/** Ereignis aus der Befehlspalette: Diktat im sichtbaren Eingabefeld starten oder beenden. */
export const DICTATE_EVENT = 'bax:dictate'

type State =
  | { kind: 'idle' }
  | { kind: 'starting' }
  | { kind: 'rec'; since: number }
  | { kind: 'busy'; since: number }
  | { kind: 'error'; text: string; action?: 'connections' | 'retry' }
  | { kind: 'note'; text: string }

interface Rec {
  stream: MediaStream
  ctx: AudioContext
  chunks: Float32Array[]
  level: number
  stop: () => void
}

/** Klartext zu Fehlern von getUserMedia. */
function mediaError(err: unknown, hint: string): string {
  const name = err instanceof DOMException ? err.name : ''
  if (name === 'NotAllowedError' || name === 'SecurityError') return hint || 'BaxOS darf das Mikrofon nicht benutzen. Prüf die Mikrofon-Freigabe in den Einstellungen deines Systems.'
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'Kein Mikrofon gefunden. Schließ eins an oder wähle es in den Toneinstellungen deines Systems.'
  if (name === 'NotReadableError') return 'Das Mikrofon wird gerade von einem anderen Programm benutzt. Beende die Aufnahme dort und versuch es noch einmal.'
  return 'Die Aufnahme ließ sich nicht starten. Versuch es noch einmal.'
}

export interface MicOptions {
  target: RefObject<HTMLTextAreaElement | null>
  value: string
  setValue: (v: string) => void
  onOpenConnections?: () => void
}

/** Knopf und Statuszeile für das Diktat. Der Knopf gehört in die Leiste, die Statuszeile darüber. */
export function useMic({ target, value, setValue, onOpenConnections }: MicOptions): { button: React.JSX.Element; status: React.JSX.Element | null; recording: boolean } {
  const [state, setState] = useState<State>({ kind: 'idle' })
  const [now, setNow] = useState(Date.now())
  const [lvl, setLvl] = useState(0)
  const rec = useRef<Rec | null>(null)
  const caret = useRef<[number, number]>([0, 0])
  const lastWav = useRef<ArrayBuffer | null>(null)
  const latest = useRef({ value, setValue })
  latest.current = { value, setValue }
  const button = useRef<HTMLButtonElement>(null)

  const release = useCallback(() => {
    const r = rec.current
    rec.current = null
    if (!r) return
    r.stop()
    r.stream.getTracks().forEach((t) => t.stop())
    void r.ctx.close().catch(() => {})
  }, [])

  const recognize = useCallback(async (wav: ArrayBuffer, note = '') => {
    lastWav.current = wav
    setState({ kind: 'busy', since: Date.now() })
    let r: Awaited<ReturnType<typeof window.bax.transcribe>>
    try {
      r = await window.bax.transcribe(wav)
    } catch {
      r = { error: 'Die Erkennung ist fehlgeschlagen. Versuch es noch einmal.' }
    }
    if ('text' in r) {
      lastWav.current = null
      const { value: v, setValue: set } = latest.current
      const [a, b] = caret.current
      const next = insertText(v, a, b, r.text)
      set(next.value)
      requestAnimationFrame(() => {
        const el = target.current
        if (!el) return
        el.focus()
        el.setSelectionRange(next.caret, next.caret)
      })
      setState(note ? { kind: 'note', text: note } : { kind: 'idle' })
    } else setState({ kind: 'error', text: r.error, action: r.action === 'connections' ? 'connections' : 'retry' })
  }, [target])

  const finish = useCallback(
    (note = '') => {
      const r = rec.current
      if (!r) return
      const rate = r.ctx.sampleRate
      const samples = resample(r.chunks, rate, TARGET_RATE)
      release()
      if (samples.length < TARGET_RATE * 0.3) return setState({ kind: 'error', text: 'Die Aufnahme war zu kurz. Klick auf das Mikrofon, sprich, und klick dann noch einmal.' })
      void recognize(encodeWav(samples, TARGET_RATE), note)
    },
    [release, recognize]
  )

  // Wechselt die Ansicht während der Aufnahme, wird nicht verworfen: Die Aufnahme endet, die Erkennung läuft
  // weiter und der Text landet im Entwurf des Chats (der bleibt beim Wechsel erhalten).
  const finishRef = useRef(finish)
  finishRef.current = finish
  useEffect(
    () => () => {
      if (rec.current) finishRef.current()
    },
    []
  )

  const cancel = useCallback(() => {
    release()
    setState({ kind: 'note', text: 'Aufnahme verworfen' })
  }, [release])

  const start = useCallback(async () => {
    const el = target.current
    caret.current = el && document.activeElement === el ? [el.selectionStart, el.selectionEnd] : [latest.current.value.length, latest.current.value.length]
    lastWav.current = null
    setState({ kind: 'starting' })
    // Erst prüfen, ob ein Weg zur Erkennung da ist, damit niemand umsonst spricht.
    const st = await window.bax.voiceStatus().catch(() => null)
    if (st && !st.active) return setState({ kind: 'error', text: st.missing, action: 'connections' })
    const access = await window.bax.micAccess().catch(() => ({ ok: true, hint: '' }))
    if (!access.ok) return setState({ kind: 'error', text: access.hint })
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
      let ctx: AudioContext
      try {
        ctx = new AudioContext({ sampleRate: TARGET_RATE })
      } catch {
        ctx = new AudioContext()
      }
      const source = ctx.createMediaStreamSource(stream)
      // ScriptProcessor statt AudioWorklet: braucht keine eigene Moduldatei und reicht für Sprache.
      const proc = ctx.createScriptProcessor(4096, 1, 1)
      const r: Rec = { stream, ctx, chunks: [], level: 0, stop: () => {} }
      proc.onaudioprocess = (e) => {
        const d = e.inputBuffer.getChannelData(0)
        r.chunks.push(new Float32Array(d))
        r.level = level(d)
      }
      source.connect(proc)
      proc.connect(ctx.destination)
      r.stop = () => {
        proc.onaudioprocess = null
        source.disconnect()
        proc.disconnect()
      }
      rec.current = r
      setState({ kind: 'rec', since: Date.now() })
    } catch (err) {
      release()
      setState({ kind: 'error', text: mediaError(err, access.hint) })
    }
  }, [release, target])

  const toggle = useCallback(() => {
    if (state.kind === 'rec') finish()
    else if (state.kind !== 'busy' && state.kind !== 'starting') void start()
  }, [state.kind, finish, start])

  // Laufende Zeit und Pegel; nach der Höchstdauer endet die Aufnahme von selbst.
  useEffect(() => {
    if (state.kind !== 'rec' && state.kind !== 'busy') return
    const t = setInterval(() => {
      setNow(Date.now())
      setLvl(rec.current?.level ?? 0)
      if (state.kind === 'rec' && Date.now() - state.since >= MAX_SECONDS * 1000) finish('Nach fünf Minuten automatisch beendet. Klick noch einmal, um weiterzusprechen.')
    }, 100)
    return () => clearInterval(t)
  }, [state, finish])

  // Hinweise verschwinden nach kurzer Zeit.
  useEffect(() => {
    if (state.kind !== 'note') return
    const t = setTimeout(() => setState({ kind: 'idle' }), 6000)
    return () => clearTimeout(t)
  }, [state])

  // Tastenkürzel, Esc während der Aufnahme und der Befehl aus der Palette.
  useEffect(() => {
    // Ist ein Fenster mit eigenem Eingabefeld offen (Neuer Chat), gilt das Diktat nur dort.
    const elsewhere = (): boolean => !!document.querySelector('[data-mic-scope]') && !document.querySelector('[data-mic-scope]')?.contains(target.current)
    const onKey = (e: KeyboardEvent): void => {
      if (elsewhere()) return
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === 'm') {
        e.preventDefault()
        toggle()
      } else if (e.key === 'Escape' && rec.current) {
        e.preventDefault()
        e.stopPropagation()
        cancel()
      }
    }
    const onCmd = (): void => void (elsewhere() || toggle())
    window.addEventListener('keydown', onKey, true)
    window.addEventListener(DICTATE_EVENT, onCmd)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener(DICTATE_EVENT, onCmd)
    }
  }, [toggle, cancel, target])

  const recording = state.kind === 'rec'
  const seconds = state.kind === 'rec' || state.kind === 'busy' ? Math.max(0, (now - state.since) / 1000) : 0
  const label = recording ? 'Diktat beenden und Text einfügen' : state.kind === 'busy' ? 'Wird erkannt' : 'Diktieren'

  // Das Kürzel steht schon in aria-keyshortcuts, der Tooltip zeigt es nur sehend.
  const btn = (
    <Tip text={`${label} (${MIC_KEY_LABEL})`} describe={false}>
    <button
      ref={button}
      type="button"
      className={recording ? 'round-btn mic rec' : 'round-btn mic'}
      aria-label={label}
      aria-pressed={recording}
      aria-keyshortcuts={MIC_KEYS}
      disabled={state.kind === 'busy' || state.kind === 'starting'}
      onClick={toggle}
    >
      {recording ? <IconStop size={12} strokeWidth={1.5} fill="currentColor" aria-hidden="true" /> : <IconMic size={16} strokeWidth={1.5} aria-hidden="true" />}
    </button>
    </Tip>
  )

  let status: React.JSX.Element | null = null
  if (state.kind === 'starting') {
    status = (
      <div className="mic-status" role="status">
        <span className="dot" aria-hidden="true" />
        <span className="grow">Mikrofon wird geöffnet</span>
      </div>
    )
  } else if (recording) {
    const bars = [0.35, 0.7, 1, 0.7, 0.35]
    status = (
      <div className="mic-status" role="status" aria-label={`Aufnahme läuft, ${clock(seconds)}`}>
        <span className="dot live" aria-hidden="true" />
        <span>Aufnahme läuft</span>
        <span className="num mic-time">{clock(seconds)}</span>
        <span className="mic-bars" aria-hidden="true">
          {bars.map((f, i) => (
            <span key={i} style={{ transform: `scaleY(${Math.max(0.15, Math.min(1, lvl * f * 1.6))})` }} />
          ))}
        </span>
        <span className="grow" />
        <Tip text={`Esc verwirft. Klick aufs Mikrofon beendet und fügt ein, höchstens ${MAX_SECONDS / 60} Minuten am Stück.`}>
          <button type="button" className="btn ghost compact" onClick={cancel}>
            Verwerfen
          </button>
        </Tip>
      </div>
    )
  } else if (state.kind === 'busy') {
    status = (
      <div className="mic-status" role="status">
        <span className="dot" aria-hidden="true" />
        <span>Wird erkannt</span>
        <span className="num mic-time">{Math.floor(seconds)} s</span>
        <span className="mic-progress grow" aria-hidden="true">
          <span />
        </span>
      </div>
    )
  } else if (state.kind === 'error') {
    status = (
      <div className="mic-status error" role="alert">
        <span className="dot" aria-hidden="true" style={{ background: 'var(--error)' }} />
        <span className="grow mic-error">{state.text}</span>
        {state.action === 'connections' && onOpenConnections && (
          <button type="button" className="btn compact" onClick={onOpenConnections}>
            Zu Verbindungen
          </button>
        )}
        {state.action === 'retry' && lastWav.current && (
          <button type="button" className="btn compact" onClick={() => lastWav.current && void recognize(lastWav.current)}>
            Noch einmal erkennen
          </button>
        )}
        <IconButton
          icon={IconCross}
          className="icon-btn compact"
          label="Hinweis schließen"
          onClick={() => {
            lastWav.current = null
            setState({ kind: 'idle' })
            target.current?.focus()
          }}
        />
      </div>
    )
  } else if (state.kind === 'note') {
    status = (
      <div className="mic-status" role="status">
        <span className="muted grow">{state.text}</span>
      </div>
    )
  }
  return { button: btn, status, recording }
}
