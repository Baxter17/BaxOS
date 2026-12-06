import { createElement as h, useState } from 'react'
import { createRoot } from 'react-dom/client'

const SCREENS = ['Start', 'Details', 'Abschluss']

function App() {
  const [i, setI] = useState(0)
  const [Extra, setExtra] = useState(null)
  const next = () => {
    if (i === 1 && !Extra) import('./extra.js').then((m) => setExtra(() => m.Extra))
    setI((i + 1) % SCREENS.length)
  }
  return h('main', { className: 'app' },
    h('h1', { id: 'titel' }, SCREENS[i]),
    i === 2 && Extra ? h(Extra) : null,
    h('button', { id: 'weiter', onClick: next }, i === 2 ? 'Zurück zum Start' : 'Weiter'))
}

createRoot(document.getElementById('root')).render(h(App))
