import { useEffect, useState } from 'react'
import type { Card } from '../../shared/types'
import { teamName } from './ui'
import { ist3dClip } from '../../shared/verbessern'

/**
 * VERBESSERN: Gefällt Thomas eine Fassung nicht, schreibt er hier, was besser werden soll. Das Video geht mit den
 * Wünschen an das Team, das es gebaut hat: Der Kritiker macht daraus Änderungen, das Team setzt sie um und rendert neu,
 * der Kritiker prüft die neue Fassung gegen die Wünsche.
 */
export function VerbessernPanel({ card }: { card: Card }): React.JSX.Element {
  const [offen, setOffen] = useState(false)
  const [text, setText] = useState('')
  const [laeuft, setLaeuft] = useState(false)
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null)
  // Andere Karte: Eingabe und Meldung gehören zur alten.
  useEffect(() => {
    setOffen(false)
    setText('')
    setMsg(null)
  }, [card.id])

  const schicken = async (): Promise<void> => {
    if (laeuft || text.trim().length < 3) return
    setLaeuft(true)
    try {
      const r = await window.bax.videoVerbessern(card.id, text)
      if ('fehler' in r) setMsg({ text: r.fehler, error: true })
      else {
        setMsg({ text: `Unterwegs: Das ${teamName(r.team)}-Team arbeitet im neuen Chat „Verbessern: ${card.title}“. Die neue Fassung kommt als eigene Video-Karte.` })
        setText('')
        setOffen(false)
      }
    } catch (err) {
      setMsg({ text: err instanceof Error ? err.message : String(err), error: true })
    } finally {
      setLaeuft(false)
    }
  }

  const vorher = card.herkunft?.vorgaenger
  const clip = ist3dClip(card)
  return (
    <div className="bo-side-group">
      <span className="bo-side-label">Verbessern</span>
      {vorher && <p className="bo-hint muted">Neue Fassung von Karte {vorher}.</p>}
      {!offen ? (
        <button type="button" className="bo-btn" onClick={() => setOffen(true)}>
          Verbessern lassen
        </button>
      ) : (
        <>
          <label className="bo-hint muted" htmlFor={`vv-${card.id}`}>
            {clip
              ? 'Was soll besser werden? Das 3D-Team setzt deine Wünsche um und zeigt dir die Änderung, bevor es neu rendert.'
              : 'Was soll besser werden? Der Kritiker prüft deine Wünsche, das Team setzt sie um und rendert neu.'}
          </label>
          <textarea
            id={`vv-${card.id}`}
            rows={5}
            maxLength={2000}
            value={text}
            placeholder={clip ? 'Zum Beispiel: Der Daumen geht zu schnell hoch, langsamer und mit kurzem Nachschwingen. Lächeln breiter.' : 'Zum Beispiel: Die Wortwolke ab Sekunde 6 ist zu lang, höchstens 2 Sekunden. Endcard kürzer.'}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void schicken()
            }}
          />
          <div className="bo-poster-row">
            <button type="button" className="btn primary" disabled={laeuft || text.trim().length < 3} onClick={() => void schicken()}>
              {laeuft ? 'Wird geschickt …' : clip ? 'An das 3D-Team schicken' : 'An Kritiker und Team schicken'}
            </button>
            <button type="button" className="bo-btn" disabled={laeuft} onClick={() => setOffen(false)}>
              Abbrechen
            </button>
          </div>
        </>
      )}
      {msg && (
        <p className={msg.error ? 'bo-hint error-text' : 'bo-hint muted'} role={msg.error ? 'alert' : 'status'}>
          {msg.text}
        </p>
      )}
    </div>
  )
}
