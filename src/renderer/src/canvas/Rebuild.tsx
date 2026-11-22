import { useState } from 'react'
import type { Card } from '../../../shared/types'

/** „Auf dem Canvas nachbauen“: Aufgabe ans Design-Team, das Ergebnis landet als Entwurf auf dem Canvas. */
export function RebuildButton({ card }: { card: Card }): React.JSX.Element {
  const [msg, setMsg] = useState('')
  const go = async (): Promise<void> => {
    const st = await window.bax.canvasState()
    const page = st.pages[0]
    const text = `Baue die Oberfläche aus dem Bildschirmfoto „${card.title}“ (Karte ${card.id}) als HTML und CSS nach. Sieh dir die Karte mit board_get an, lies das Design-System mit design_get und benutze nur seine Tokens. Lege das Ergebnis mit canvas_add als Entwurf an${page ? ` (seite ${page.id})` : ''}, mit nachbau_karte ${card.id}. Nenne in der Antwort die Element-ID.`
    await window.bax.send('design', text, { cards: [card.id] })
    setMsg('An das Design-Team übergeben. Der Entwurf erscheint auf dem Canvas.')
  }
  return (
    <>
      <button className="btn" onClick={() => void go()}>
        Auf dem Canvas nachbauen
      </button>
      {msg && (
        <p className="muted" role="status">
          {msg}
        </p>
      )}
    </>
  )
}
