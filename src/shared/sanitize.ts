/*
 * Säubern von HTML und CSS für Canvas-Elemente. Läuft ohne DOM (Main-Prozess und Fenster gleich).
 * Erlaubt ist nur eine feste Liste von Tags und Attributen. Heraus fallen Skripte, Ereignis-Attribute,
 * fremde Adressen, @import und alles, was Code ausführen oder etwas nachladen kann. Das ist die erste
 * Schicht; die zweite ist der abgeschottete Rahmen mit strenger Inhaltsrichtlinie (canvasFrame.ts).
 */

/** Tags, die samt Inhalt verschwinden. */
const DROP_WITH_CONTENT = new Set(['script', 'style', 'iframe', 'object', 'embed', 'noscript', 'template', 'title', 'xmp', 'plaintext', 'noembed', 'noframes', 'frameset', 'frame', 'applet', 'math', 'foreignobject', 'head', 'audio', 'video', 'canvas', 'portal', 'slot'])
/** Leere Tags ohne Endtag. */
const VOID = new Set(['br', 'hr', 'img', 'input', 'wbr', 'col', 'source'])
const SVG_TAGS = ['svg', 'g', 'path', 'circle', 'ellipse', 'rect', 'line', 'polyline', 'polygon', 'defs', 'lineargradient', 'radialgradient', 'stop', 'clippath', 'mask', 'symbol', 'use', 'title', 'desc', 'text', 'tspan']
const ALLOWED = new Set([
  'div', 'span', 'p', 'a', 'b', 'strong', 'i', 'em', 'u', 's', 'small', 'sub', 'sup', 'mark', 'code', 'pre', 'kbd', 'blockquote', 'q', 'abbr', 'time',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'header', 'footer', 'main', 'nav', 'section', 'article', 'aside', 'figure', 'figcaption',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption', 'colgroup', 'col',
  'form', 'fieldset', 'legend', 'label', 'input', 'textarea', 'select', 'option', 'optgroup', 'button', 'progress', 'meter', 'output', 'details', 'summary',
  'img', 'picture', 'br', 'hr', 'wbr', 'dialog',
  ...SVG_TAGS
])
// title steht in DROP_WITH_CONTENT für HTML; in SVG wäre es harmlos, wird aber einfachheitshalber auch entfernt.

const GLOBAL_ATTRS = new Set(['class', 'id', 'style', 'title', 'role', 'lang', 'dir', 'hidden', 'tabindex', 'width', 'height', 'alt'])
const FORM_ATTRS = new Set(['type', 'name', 'value', 'placeholder', 'for', 'disabled', 'checked', 'selected', 'readonly', 'required', 'min', 'max', 'step', 'rows', 'cols', 'colspan', 'rowspan', 'open', 'multiple', 'maxlength', 'minlength', 'size', 'label', 'datetime', 'start', 'reversed', 'scope', 'span', 'low', 'high', 'optimum'])
const SVG_ATTRS = new Set([
  'viewbox', 'd', 'fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-dasharray', 'stroke-dashoffset', 'stroke-opacity', 'fill-opacity', 'fill-rule', 'clip-rule',
  'cx', 'cy', 'r', 'rx', 'ry', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'points', 'transform', 'xmlns', 'opacity', 'offset', 'stop-color', 'stop-opacity', 'gradientunits', 'gradienttransform',
  'preserveaspectratio', 'clip-path', 'mask', 'text-anchor', 'dominant-baseline', 'font-size', 'font-weight', 'font-family', 'dx', 'dy', 'vector-effect', 'shape-rendering'
])

/** Erlaubte Bildquellen: Dateien von BaxOS und eingebettete Rasterbilder. */
const SAFE_SRC = /^(bax-asset:\/\/a\/[a-f0-9]{16}\.[a-z0-9]{2,5}|data:image\/(png|jpeg|jpg|gif|webp);base64,[a-z0-9+/=\s]+)$/i

const ENTITY: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", colon: ':', tab: '\t', newline: '\n', lpar: '(', rpar: ')', sol: '/', bsol: '\\', nbsp: ' ' }

/** Löst Zeichenreferenzen auf, damit „jav&#x61;script:“ als das erkannt wird, was es ist. */
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);?/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : ''
    }
    return ENTITY[e.toLowerCase()] ?? m
  })
}

const escAttr = (s: string): string => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** Prüft eine Adresse für src/href. Gibt den erlaubten Wert zurück oder null. */
export function safeUrl(raw: string, attr: 'src' | 'href'): string | null {
  // Steuerzeichen und Leerraum entfernen, wie es der Browser beim Auswerten tut.
  // eslint-disable-next-line no-control-regex
  const v = decodeEntities(raw).replace(/[\u0000- \u007f-\u009f]/g, '')
  if (attr === 'href') return /^#[\w-]*$/.test(v) ? v : null
  return SAFE_SRC.test(v) ? v : null
}

const RISKY_FN = /\b(expression|url|image-set|-webkit-image-set|src|image|cross-fade|element|paint)\s*\(/gi

/** Entfernt riskante CSS-Funktionen samt Inhalt (mit Klammertiefe), außer url("bax-asset:…") und url("data:image/…"). */
function dropFunctions(css: string): string {
  let out = ''
  let i = 0
  RISKY_FN.lastIndex = 0
  for (let m = RISKY_FN.exec(css); m; m = RISKY_FN.exec(css)) {
    const start = m.index
    let j = start + m[0].length
    let depth = 1
    while (j < css.length && depth > 0) {
      if (css[j] === '(') depth++
      else if (css[j] === ')') depth--
      j++
    }
    const whole = css.slice(start, j)
    out += css.slice(i, start) + (/^url\("(bax-asset:\/\/a\/[a-f0-9]{16}\.[a-z0-9]{2,5}|data:image\/(png|jpeg|jpg|gif|webp);base64,[a-z0-9+/=]+)"\)$/i.test(whole) ? whole : 'none')
    i = j
    RISKY_FN.lastIndex = j
  }
  return out + css.slice(i)
}

/** Säubert CSS: kein @import, keine fremden Adressen, kein Ausführen, kein Ausbrechen aus dem style-Element. */
export function sanitizeCss(input: string, max = 60_000): string {
  let css = String(input ?? '').slice(0, max)
  // CSS-Escapes auflösen, damit „u\72l(“ und „\40import“ nicht vorbeikommen.
  css = css.replace(/\\([0-9a-f]{1,6})\s?/gi, (_m, h: string) => {
    const c = parseInt(h, 16)
    return c > 0 && c < 0x110000 ? String.fromCodePoint(c) : ''
  })
  css = css.replace(/\\(.)/g, '$1')
  css = css.replace(/\/\*[\s\S]*?(\*\/|$)/g, '')
  css = css.replace(/<\/?\s*[a-z][^>]*>?/gi, '').replace(/<!--|-->/g, '')
  css = css.replace(/@(import|charset|namespace)[^;{}]*;?/gi, '')
  css = css.replace(/@font-face\s*\{[^}]*\}/gi, '')
  css = css.replace(/\burl\s*\(\s*(['"]?)([^)'"]*)\1\s*\)/gi, (_m, _q: string, u: string) => (safeUrl(u.trim(), 'src') ? `url("${u.trim()}")` : 'none'))
  // url( ohne passendes Ende, image-set, src(), Ausdrücke und Bindungen: die ganze Funktion fällt weg.
  css = dropFunctions(css)
  css = css.replace(/expression\s*\(|javascript\s*:|vbscript\s*:|-moz-binding|behavior\s*:/gi, '')
  return css.trim()
}

/** Säubert die Deklarationen eines style-Attributs. */
export function sanitizeStyleAttr(input: string): string {
  return sanitizeCss(decodeEntities(input), 4000).replace(/[{}]/g, '')
}

interface Attr {
  name: string
  value: string | null
}

const ATTR_RE = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g

function parseAttrs(src: string): Attr[] {
  const out: Attr[] = []
  for (const m of src.matchAll(ATTR_RE)) out.push({ name: m[1].toLowerCase(), value: m[2] ?? m[3] ?? m[4] ?? null })
  return out
}

function cleanAttrs(tag: string, attrs: Attr[]): string {
  const seen = new Set<string>()
  const out: string[] = []
  const svg = SVG_TAGS.includes(tag)
  for (const a of attrs) {
    const n = a.name
    if (seen.has(n)) continue
    seen.add(n)
    if (n.startsWith('on') || n.includes(':') && n !== 'xlink:href') continue
    let v = a.value
    if (n === 'src' || n === 'href' || n === 'xlink:href') {
      if (v === null) continue
      const ok = safeUrl(v, n === 'src' ? 'src' : 'href')
      if (!ok) continue
      out.push(`${n === 'xlink:href' ? 'href' : n}="${escAttr(ok)}"`)
      continue
    }
    if (n === 'style') {
      const s = v === null ? '' : sanitizeStyleAttr(v)
      if (s) out.push(`style="${escAttr(s)}"`)
      continue
    }
    const allowed = GLOBAL_ATTRS.has(n) || FORM_ATTRS.has(n) || n.startsWith('aria-') || (n.startsWith('data-') && /^data-[a-z0-9-]+$/.test(n)) || (svg && SVG_ATTRS.has(n))
    if (!allowed) continue
    if (v !== null) {
      v = decodeEntities(v)
      // Auch in harmlosen Attributen keine Skript-Adressen, falls ein Browser sie doch auswertet.
      if (/^\s*(javascript|vbscript|data)\s*:/i.test(v)) continue
      if ((n === 'fill' || n === 'stroke' || n === 'clip-path' || n === 'mask') && /url\s*\(/i.test(v) && !/^url\(\s*#[\w-]+\s*\)$/i.test(v.trim())) continue
      out.push(`${n}="${escAttr(v)}"`)
    } else out.push(n)
  }
  // Knöpfe senden nie ein Formular ab.
  if (tag === 'button' && !seen.has('type')) out.push('type="button"')
  return out.length ? ` ${out.join(' ')}` : ''
}

/**
 * Säubert HTML nach einer festen Liste. Unbekannte Tags verschwinden, ihr Text bleibt.
 * Kommentare, Doctype und Verarbeitungsanweisungen fallen weg. Das Ergebnis ist wohlgeformt genug
 * für den Rahmen; offene Tags schließt der Browser selbst.
 */
export function sanitizeHtml(input: string, max = 200_000): string {
  const s = String(input ?? '').slice(0, max)
  let out = ''
  let i = 0
  while (i < s.length) {
    const lt = s.indexOf('<', i)
    if (lt < 0) {
      out += s.slice(i).replace(/>/g, '&gt;')
      break
    }
    out += s.slice(i, lt).replace(/>/g, '&gt;')
    const rest = s.slice(lt)
    if (rest.startsWith('<!--')) {
      const end = s.indexOf('-->', lt + 4)
      i = end < 0 ? s.length : end + 3
      continue
    }
    if (/^<[!?]/.test(rest)) {
      const end = s.indexOf('>', lt)
      i = end < 0 ? s.length : end + 1
      continue
    }
    const close = /^<\/\s*([a-zA-Z][a-zA-Z0-9-]*)[^>]*>/.exec(rest)
    if (close) {
      const tag = close[1].toLowerCase()
      if (ALLOWED.has(tag) && !VOID.has(tag) && !DROP_WITH_CONTENT.has(tag)) out += `</${tag}>`
      i = lt + close[0].length
      continue
    }
    const open = /^<([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>/.exec(rest)
    if (!open) {
      // Kein gültiges Tag: das „<“ ist Text.
      out += '&lt;'
      i = lt + 1
      continue
    }
    const tag = open[1].toLowerCase()
    i = lt + open[0].length
    if (DROP_WITH_CONTENT.has(tag)) {
      // Bis zum passenden Endtag überspringen (ohne Verschachtelung, wie der Browser bei Rohtext).
      const re = new RegExp(`</\\s*${tag}\\s*>`, 'i')
      const m = re.exec(s.slice(i))
      i = m ? i + m.index + m[0].length : s.length
      continue
    }
    if (!ALLOWED.has(tag)) continue
    out += `<${tag}${cleanAttrs(tag, parseAttrs(open[2]))}${open[3] && SVG_TAGS.includes(tag) ? ' /' : ''}>`
  }
  return out
}

/** Alle Asset-Verweise (bax-asset-Dateinamen und eingebettete Bilder als Kurzkennung) in HTML und CSS. */
export function assetRefs(html: string, css: string): string[] {
  const text = `${html}\n${css}`
  const files = [...text.matchAll(/bax-asset:\/\/a\/([a-f0-9]{16}\.[a-z0-9]{2,5})/gi)].map((m) => m[1].toLowerCase())
  const inline = [...text.matchAll(/data:image\/(png|jpeg|jpg|gif|webp);base64,([a-z0-9+/=]{0,4000})/gi)].map((m) => `data:${m[1]}:${shortHash(m[2])}`)
  return [...new Set([...files, ...inline])]
}

/** Kurze, stabile Kennung eines Textes (FNV-1a), für eingebettete Bilder. */
export function shortHash(s: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(16).padStart(8, '0')
}

/** Holt style-Blöcke aus HTML in das CSS-Feld, damit ein Team auch ein ganzes Dokument schicken kann. */
export function splitStyles(html: string, css = ''): { html: string; css: string } {
  const parts: string[] = []
  const rest = String(html ?? '').replace(/<style\b[^>]*>([\s\S]*?)(<\/style\s*>|$)/gi, (_m, body: string) => {
    parts.push(body)
    return ''
  })
  return { html: rest, css: [css, ...parts].filter((x) => x.trim()).join('\n') }
}
