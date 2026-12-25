import { useEffect, useState } from 'react'
import type { AnsichtZustand } from '../../shared/robloxAnsicht'
import { IconCross, IconExternal } from './icons'
import { IconButton, Tip } from './ui'

/* ROBLOX-ANSICHT: aktuellen Stand von main mit einem Klick in Roblox Studio ansehen (Roblox-Chats). */

/** Zustand aus dem Main-Prozess: er bleibt, auch wenn du währenddessen den Chat wechselst. */
export function useRobloxAnsicht(an: boolean): AnsichtZustand {
  const [z, setZ] = useState<AnsichtZustand>({})
  useEffect(() => {
    if (!an) return
    void window.bax.robloxAnsicht().then(setZ)
    return window.bax.onRobloxAnsicht(setZ)
  }, [an])
  return z
}

export function StudioKnopf({ z }: { z: AnsichtZustand }): React.JSX.Element {
  return (
    <Tip text="Holt den aktuellen Stand von main, baut den Place und öffnet ihn in Roblox Studio. Das Team arbeitet dabei ungestört weiter.">
      <button type="button" className="btn with-icon" disabled={!!z.schritt} onClick={() => void window.bax.robloxAnsichtOeffnen()}>
        <IconExternal size={16} strokeWidth={1.5} aria-hidden="true" />
        In Studio öffnen
      </button>
    </Tip>
  )
}

const zeit = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })

/** Zeile unter dem Titel: Schritt, geöffneter Stand oder Fehler. Ohne Lauf bleibt sie weg. */
export function StudioStand({ z }: { z: AnsichtZustand }): React.JSX.Element | null {
  if (z.schritt)
    return (
      <span className="muted" role="status">
        {z.schritt}
      </span>
    )
  if (!z.offen && !z.fehler) return null
  return (
    <>
      {z.fehler ? (
        <span className="error-text" role="alert">
          {z.fehler}
        </span>
      ) : (
        <span className="muted" role="status">
          In Studio geöffnet: {z.offen!.branch} vom {zeit.format(new Date(z.offen!.at))}, {z.offen!.titel} <code>{z.offen!.sha.slice(0, 7)}</code>
          {z.offen!.hinweis && ` · ${z.offen!.hinweis}`}
        </span>
      )}
      <IconButton icon={IconCross} label="Hinweis schließen" onClick={() => void window.bax.robloxAnsichtSchliessen()} />
    </>
  )
}

export const standSichtbar = (z: AnsichtZustand): boolean => !!(z.schritt || z.offen || z.fehler)
