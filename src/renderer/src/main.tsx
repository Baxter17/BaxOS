import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './tokens.css'
import './fonts.css'
import './app.css'
import { Absturzschutz } from './Absturzschutz'
import { App } from './App'
import './system.css'
import './akzent.css'
import './licht.css'
// Optik 0.30 (Board-Sprache app-weit, Übergänge): als letzte Datei, damit sie die älteren Schichten ablöst.
import './ui2.css'
// PRO (0.65): App-Rahmen, Seitenleiste, Zentrale und Bibliothek. Nach ui2.css, nutzt nur Tokens aus tokens.css.
import './pro.css'
import './bewegung.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Absturzschutz wo="app">
      <App />
    </Absturzschutz>
  </StrictMode>
)
