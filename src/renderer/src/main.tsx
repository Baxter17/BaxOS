import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './tokens.css'
import './fonts.css'
import './app.css'
import { App } from './App'
import './system.css'
import './akzent.css'
import './licht.css'
// Optik 0.30 (Board-Sprache app-weit, Übergänge): als letzte Datei, damit sie die älteren Schichten ablöst.
import './ui2.css'
// Farbschema zum Ausprobieren (Edelgrün, Grau mit Edelgrün), vor dem ersten Zeichnen gesetzt.
import './thema.css'
import { ladeThema, setzeThema } from './thema'

setzeThema(ladeThema())

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
)
