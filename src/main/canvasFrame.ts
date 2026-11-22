import { randomBytes } from 'node:crypto'

/*
 * Der abgeschottete Rahmen für Canvas-Elemente, ausgeliefert über bax-canvas://frame/.
 * - Das Fenster bettet ihn mit sandbox="allow-scripts" ohne allow-same-origin ein: eigene, leere
 *   Herkunft, kein Zugriff auf window.bax, auf Speicher oder das Fenster der App.
 * - Die Inhaltsrichtlinie lässt nichts laden außer eingebetteten Daten und bax-asset:, kein Netzwerk,
 *   keine Formulare, keine Navigation. Skripte laufen nur mit dem Einmal-Schlüssel (nonce) dieser
 *   Auslieferung: das ist allein das kleine Skript unten, nie etwas aus dem Inhalt.
 * - Der Inhalt (bereits gesäubert) kommt per Nachricht vom Fenster. Das Skript nimmt nur Nachrichten
 *   vom eigenen Elternfenster mit bekannter Form an und antwortet nur mit festen Formen.
 */

export const FRAME_SCHEME = 'bax-canvas'

export function frameCsp(nonce: string): string {
  return [
    "default-src 'none'",
    `script-src 'nonce-${nonce}'`,
    "style-src 'unsafe-inline'",
    'img-src data: bax-asset:',
    'font-src data:',
    "connect-src 'none'",
    "media-src 'none'",
    "object-src 'none'",
    "frame-src 'none'",
    "child-src 'none'",
    "worker-src 'none'",
    "manifest-src 'none'",
    "base-uri 'none'",
    "form-action 'none'"
  ].join('; ')
}

/** Das Skript im Rahmen. Bewusst klein; spricht nur über geprüfte Nachrichten. */
const FRAME_SCRIPT = `(() => {
  'use strict'
  const parentWin = window.parent
  const root = document.getElementById('bx-root')
  const sheet = document.getElementById('bx-style')
  let mode = 'view'
  let violations = 0
  const send = (m) => parentWin.postMessage(m, '*')
  const pathOf = (el) => {
    const path = []
    while (el && el !== root) {
      const p = el.parentElement
      if (!p) return null
      path.unshift(Array.prototype.indexOf.call(p.children, el))
      el = p
    }
    return el === root ? path : null
  }
  const byPath = (path) => {
    let el = root
    for (const i of path) { el = el && el.children[i]; if (!el) return null }
    return el
  }
  const info = (el) => {
    const s = getComputedStyle(el)
    const own = el.childElementCount === 0
    return { tag: el.tagName.toLowerCase(), text: own ? (el.textContent || '').slice(0, 400) : '', hasChildren: !own,
      styles: { color: s.color, 'background-color': s.backgroundColor, 'border-radius': s.borderTopLeftRadius, padding: s.paddingTop + ' ' + s.paddingRight + ' ' + s.paddingBottom + ' ' + s.paddingLeft, 'font-size': s.fontSize, 'font-weight': s.fontWeight, 'font-family': s.fontFamily } }
  }
  document.addEventListener('securitypolicyviolation', (e) => { violations++; send({ type: 'bx-csp', count: violations, directive: String(e.effectiveDirective || '').slice(0, 40) }) })
  window.addEventListener('message', (e) => {
    if (e.source !== parentWin) return
    const m = e.data
    if (!m || typeof m !== 'object' || m.type !== 'bx-render') return
    if (typeof m.html !== 'string' || typeof m.css !== 'string' || typeof m.vars !== 'string') return
    mode = m.mode === 'edit' || m.mode === 'pin' ? m.mode : 'view'
    sheet.textContent = m.vars + '\\n' + m.css
    root.innerHTML = m.html
    document.documentElement.dataset.mode = mode
    if (Array.isArray(m.sel)) { const el = byPath(m.sel); if (el) { el.setAttribute('data-bx-sel', ''); send({ type: 'bx-pick', path: m.sel, info: info(el), silent: true }) } }
    send({ type: 'bx-rendered', w: root.scrollWidth, h: root.scrollHeight })
  })
  let hover = null
  document.addEventListener('mouseover', (e) => {
    if (mode !== 'edit') return
    if (hover) hover.removeAttribute('data-bx-hover')
    hover = e.target instanceof Element && e.target !== root && root.contains(e.target) ? e.target : null
    if (hover) hover.setAttribute('data-bx-hover', '')
  })
  document.addEventListener('click', (e) => {
    e.preventDefault()
    if (mode === 'pin') {
      send({ type: 'bx-point', x: e.clientX / Math.max(1, window.innerWidth), y: e.clientY / Math.max(1, window.innerHeight) })
      return
    }
    if (mode !== 'edit') return
    const el = e.target instanceof Element && root.contains(e.target) && e.target !== root ? e.target : null
    for (const x of document.querySelectorAll('[data-bx-sel]')) x.removeAttribute('data-bx-sel')
    if (!el) return send({ type: 'bx-pick', path: null })
    el.setAttribute('data-bx-sel', '')
    send({ type: 'bx-pick', path: pathOf(el), info: info(el) })
  }, true)
  document.addEventListener('submit', (e) => e.preventDefault(), true)
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') send({ type: 'bx-escape' })
    const k = e.key.toLowerCase()
    if ((e.ctrlKey || e.metaKey) && (k === 'z' || k === 'y')) { e.preventDefault(); send({ type: 'bx-undo', redo: k === 'y' || e.shiftKey }) }
  })
  send({ type: 'bx-ready' })
})()`

/** Die Hülle des Rahmens mit frischem Einmal-Schlüssel. */
export function frameDocument(nonce = randomBytes(18).toString('base64')): { html: string; csp: string; nonce: string } {
  const html = `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${frameCsp(nonce)}"><style>html,body{margin:0;padding:0;background:transparent;overflow:hidden;width:100%;height:100%}#bx-root{width:100%;height:100%}
html[data-mode=edit] [data-bx-hover]{outline:1px dashed rgba(224,95,122,.8);outline-offset:1px;cursor:pointer}
[data-bx-sel]{outline:2px solid #e05f7a!important;outline-offset:1px}
html[data-mode=pin]{cursor:crosshair}</style><style id="bx-style"></style></head><body><div id="bx-root"></div><script nonce="${nonce}">${FRAME_SCRIPT}</script></body></html>`
  return { html, csp: frameCsp(nonce), nonce }
}

/** Antwort des Protokolls bax-canvas:. Nur der Pfad /frame liefert etwas. */
export function frameResponse(url: string): Response {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return new Response('Nicht gefunden', { status: 404 })
  }
  if (u.hostname !== 'frame') return new Response('Nicht gefunden', { status: 404 })
  const doc = frameDocument()
  return new Response(doc.html, {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': doc.csp, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'Cross-Origin-Resource-Policy': 'same-site' }
  })
}

