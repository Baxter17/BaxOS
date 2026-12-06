import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/*
 * „Spielbarer Import“: ein Claude-Artifact als vollständiges, eigenständiges Dokument mit allen Skripten.
 *
 * Ablauf
 * 1. CAPTURE_JS läuft im Rahmen des Artifacts (claudeusercontent.com) und liest das laufende Dokument:
 *    DOM samt Skripten, Stylesheets, Bilder, Schriften, Unterrahmen. Jede fremde Adresse wird durch ein
 *    Zeichen ersetzt; Blob-Inhalte und Dateien der eigenen Herkunft liest das Skript gleich mit.
 * 2. capturePlayable() holt den Rest (über den Abruf der Claude-Sitzung), schreibt Modul-Verweise auf
 *    feste Adressen um, baut eine Import-Map auf data:-Adressen und setzt alles als data: ein.
 *    Ergebnis: eine HTML-Datei ohne einen einzigen Netzwerkzugriff.
 * 3. Gespeichert wird das Paket inhaltsadressiert (SHA-256) unter <ROOT>/spielbar/<id>.html und über
 *    bax-canvas://play/<id> ausgeliefert: sandbox="allow-scripts" ohne allow-same-origin, strenge CSP.
 *
 * Fremder Code läuft nur dort. Das Hauptfenster nimmt aus dem Rahmen nur die Formen aus playMessages.ts an.
 */

/** Obergrenze eines spielbaren Pakets. Darüber: Rückfall auf das Standbild. */
export const PLAY_MAX_BYTES = 15 * 1024 * 1024
/** Obergrenze einer einzelnen Datei im Paket. */
export const PLAY_MAX_FILE = 8 * 1024 * 1024
export const PLAY_ID = /^[a-f0-9]{64}$/

/** Inhaltsrichtlinie des spielbaren Rahmens: Skripte aus dem Inhalt ja, Netzwerk nein. */
export function playCsp(): string {
  return [
    "default-src 'none'",
    "script-src 'unsafe-inline' 'unsafe-eval' data: blob:",
    "style-src 'unsafe-inline' data:",
    'img-src data: blob: bax-asset:',
    'font-src data: blob: bax-asset:',
    'media-src data: blob:',
    "connect-src 'none'",
    "form-action 'none'",
    'frame-src blob: data:',
    'child-src blob: data:',
    "worker-src 'none'",
    "object-src 'none'",
    "manifest-src 'none'",
    "base-uri 'none'"
  ].join('; ')
}

/**
 * Aufnahme im Artifact-Rahmen, so früh wie möglich (Preload des Claude-Tabs): merkt Nachrichten vom
 * Elternfenster (damit lädt die Claude-Laufzeit den Code) und erzeugte Blobs (Module, Bilder).
 * Sie ändert nichts am Verhalten der Seite und gibt nichts nach außen.
 */
export const RECORDER_JS = `(() => {
  const K = Symbol.for('bax.aufnahme')
  if (window[K]) return
  const rec = { msgs: [], blobs: new Map() }
  try { Object.defineProperty(window, K, { value: rec }) } catch (e) { return }
  window.addEventListener('message', (e) => {
    if (e.source !== window.parent || rec.msgs.length >= 300) return
    rec.msgs.push({ origin: String(e.origin || ''), data: e.data })
  }, true)
  const make = URL.createObjectURL
  URL.createObjectURL = function (o) {
    const u = make.apply(URL, arguments)
    try { if (o instanceof Blob && rec.blobs.size < 800) rec.blobs.set(u, o) } catch (e) {}
    return u
  }
})()`

/** Preload für den Claude-Tab: setzt die Aufnahme nur in Artifact-Rahmen ein, nie in claude.ai selbst. */
export const recorderPreload = (): string => `'use strict'
try {
  const isArt = (h) => h === 'claudeusercontent.com' || /\\.claudeusercontent\\.com$/.test(h)
  const anc = (location.ancestorOrigins && Array.from(location.ancestorOrigins)) || []
  const own = isArt(location.hostname)
  const inner = !location.hostname && anc.some((o) => { try { return isArt(new URL(o).hostname) } catch (e) { return false } })
  if (own || inner) require('electron').webFrame.executeJavaScript(${JSON.stringify(RECORDER_JS)})
} catch (e) {}
`

/**
 * Erfassung im Rahmen. Liefert JSON (Text). Adressen im DOM werden zu Zeichen <T>r<n>_ (Ressource) und
 * <T>f<n>_ (Unterrahmen); die Liste res sagt, was dahinter steckt.
 */
export const CAPTURE_JS = `(async () => {
  const T = 'bxq' + Math.random().toString(36).slice(2, 8)
  const rec = window[Symbol.for('bax.aufnahme')] || null
  const res = []
  const base = document.baseURI
  const abs = (u, b) => { try { return new URL(u, b || base).href } catch (e) { return null } }
  const skip = (u) => !u || /^(data:|about:|javascript:|#)/i.test(u.trim()) || u.indexOf(T) === 0
  const tok = (u, as, b) => {
    if (skip(u)) return u
    const a = abs(u.trim(), b)
    if (!a) return u
    let i = res.findIndex((r) => r.u === a && r.as === as)
    if (i < 0) { i = res.length; res.push({ u: a, as }) }
    return T + 'r' + i + '_'
  }
  const css = (text, b) => String(text)
    .replace(/@import\\s+(?:url\\(\\s*)?(['"]?)([^'")\\s;]+)\\1\\s*\\)?/gi, (m, q, u) => skip(u) ? m : '@import url(' + tok(u, 'style', b) + ')')
    .replace(/url\\(\\s*(['"]?)([^'")]+)\\1\\s*\\)/gi, (m, q, u) => skip(u) ? m : 'url(' + tok(u, 'asset', b) + ')')
  const srcset = (v) => String(v).split(',').map((p) => { const s = p.trim().split(/\\s+/); if (s[0]) s[0] = tok(s[0], 'asset'); return s.join(' ') }).join(', ')
  const orig = document.documentElement
  const doc = orig.cloneNode(true)
  // Styles, die nur im CSSOM stehen (CSS-in-JS, insertRule), als Text übernehmen.
  const os = orig.querySelectorAll('style')
  const cs = doc.querySelectorAll('style')
  os.forEach((s, i) => {
    if (!cs[i] || (s.textContent || '').trim()) return
    try { const r = s.sheet ? Array.from(s.sheet.cssRules).map((x) => x.cssText).join('\\n') : ''; if (r) cs[i].textContent = r } catch (e) {}
  })
  try {
    const adopted = (document.adoptedStyleSheets || []).map((sh) => Array.from(sh.cssRules).map((x) => x.cssText).join('\\n')).join('\\n')
    if (adopted.trim()) { const st = document.createElement('style'); st.textContent = adopted; (doc.querySelector('head') || doc).appendChild(st) }
  } catch (e) {}
  doc.querySelectorAll('meta[http-equiv]').forEach((m) => { if (/content-security-policy|refresh/i.test(m.getAttribute('http-equiv') || '')) m.remove() })
  doc.querySelectorAll('base,object,embed,applet,portal').forEach((n) => n.remove())
  doc.querySelectorAll('link').forEach((l) => {
    const rel = (l.getAttribute('rel') || '').toLowerCase()
    if (/(^|\\s)stylesheet(\\s|$)/.test(rel) && l.getAttribute('href')) { l.setAttribute('href', tok(l.getAttribute('href'), 'style')); l.removeAttribute('integrity'); l.removeAttribute('crossorigin'); return }
    l.remove()
  })
  let importmap = null
  let scripts = 0
  let modules = 0
  doc.querySelectorAll('script').forEach((s) => {
    const type = (s.getAttribute('type') || '').trim().toLowerCase()
    s.removeAttribute('integrity'); s.removeAttribute('nonce'); s.removeAttribute('crossorigin')
    if (type === 'importmap') {
      try { const m = JSON.parse(s.textContent || '{}'); importmap = importmap || { imports: {}, scopes: {} }; Object.assign(importmap.imports, m.imports || {}); Object.assign(importmap.scopes, m.scopes || {}) } catch (e) {}
      s.remove(); return
    }
    const mod = type === 'module'
    const src = s.getAttribute('src')
    if (src) { s.setAttribute('src', tok(src, mod ? 'module' : 'script')); mod ? modules++ : scripts++; return }
    if (mod) { const i = res.length; res.push({ u: base, as: 'inline-module', code: s.textContent || '' }); s.textContent = T + 'r' + i + '_'; modules++; return }
    if (!type || /javascript|ecmascript|babel|jsx/.test(type)) scripts++
  })
  doc.querySelectorAll('style').forEach((s) => { s.textContent = css(s.textContent || '') })
  doc.querySelectorAll('[style]').forEach((el) => { const v = el.getAttribute('style') || ''; if (/url\\(/i.test(v)) el.setAttribute('style', css(v)) })
  doc.querySelectorAll('img,source,video,audio,track,input').forEach((el) => {
    for (const a of ['src', 'poster']) { const v = el.getAttribute(a); if (v) el.setAttribute(a, tok(v, 'asset')) }
    const ss = el.getAttribute('srcset'); if (ss) el.setAttribute('srcset', srcset(ss))
    el.removeAttribute('loading')
  })
  doc.querySelectorAll('image,use,feImage').forEach((el) => {
    for (const a of ['href', 'xlink:href']) { const v = el.getAttribute(a); if (v && !v.startsWith('#')) el.setAttribute(a, tok(v, 'asset')) }
  })
  const frames = []
  doc.querySelectorAll('iframe,frame').forEach((f, i) => {
    const src = f.getAttribute('src')
    const sd = f.getAttribute('srcdoc')
    frames.push({ i, src: src ? abs(src) : null, srcdoc: sd })
    f.removeAttribute('src')
    f.setAttribute('srcdoc', T + 'f' + i + '_')
  })
  // Was im Rahmen selbst lesbar ist: Blobs (aus der Aufnahme oder per fetch) und Dateien der eigenen Herkunft.
  const b64 = (buf) => { const u8 = new Uint8Array(buf); let s = ''; for (let i = 0; i < u8.length; i += 32768) s += String.fromCharCode.apply(null, u8.subarray(i, i + 32768)); return btoa(s) }
  let budget = ${PLAY_MAX_BYTES}
  const data = {}
  for (let i = 0; i < res.length; i++) {
    const r = res[i]
    if (r.as === 'inline-module') continue
    let same = false
    try { same = new URL(r.u).origin === location.origin } catch (e) {}
    if (!r.u.startsWith('blob:') && !same) continue
    try {
      let blob = rec && rec.blobs.get(r.u)
      if (!blob) { const resp = await fetch(r.u); if (!resp.ok) continue; blob = await resp.blob() }
      if (blob.size > budget || blob.size > ${PLAY_MAX_FILE}) continue
      budget -= blob.size
      data[i] = { type: blob.type || '', b64: b64(await blob.arrayBuffer()) }
    } catch (e) {}
  }
  // Nachrichten vom Elternfenster, mit denen die Laufzeit das Artifact geladen hat (ohne Zugangsdaten).
  const msgs = []
  let mb = 0
  for (const m of (rec ? rec.msgs : [])) {
    let j = ''
    try { j = JSON.stringify(m.data) } catch (e) { continue }
    if (!j || j.length > 4000000 || mb + j.length > 6000000) continue
    if (/"(access_?token|refresh_?token|authorization|cookie|session_?key|api_?key|secret|password)"\\s*:/i.test(j)) continue
    mb += j.length
    msgs.push({ origin: m.origin.slice(0, 200), json: j })
  }
  let react = false
  const all = document.querySelectorAll('body, body *')
  for (let i = 0; i < all.length && i < 4000 && !react; i++) { for (const k in all[i]) { if (k.indexOf('__reactContainer$') === 0 || k === '_reactRootContainer') { react = true; break } } }
  // Bildschirme erkennen: Geschwister mit screen/page/view/step im Namen.
  const groups = new Map()
  document.querySelectorAll('body [id], body [class]').forEach((el) => {
    const name = (el.id || '') + ' ' + (el.getAttribute('class') || '')
    if (!/(^|[-_\\s])(screen|page|view|step|slide|artboard)s?([-_\\s\\d]|$)/i.test(name) || !el.parentElement) return
    const g = groups.get(el.parentElement) || []
    g.push(el); groups.set(el.parentElement, g)
  })
  let best = []
  groups.forEach((g) => { if (g.length > best.length) best = g })
  const screens = best.length >= 2 ? best.slice(0, 30).map((el) => {
    const h = el.querySelector('h1,h2,h3,[aria-label]')
    const label = (el.getAttribute('aria-label') || (h && (h.textContent || h.getAttribute('aria-label'))) || el.id || '').replace(/\\s+/g, ' ').trim().slice(0, 60)
    const st = getComputedStyle(el)
    return (label || 'Bildschirm') + (st.display === 'none' || st.visibility === 'hidden' ? '' : ' (sichtbar)')
  }) : []
  return JSON.stringify({ v: 1, T, url: location.href, title: document.title || '', html: '<!DOCTYPE html>\\n' + doc.outerHTML, res, data, frames, importmap, msgs, react, scripts, modules, screens,
    w: Math.ceil(orig.scrollWidth), h: Math.ceil(orig.scrollHeight) })
})()`

export interface CapRes {
  u: string
  as: 'script' | 'module' | 'inline-module' | 'style' | 'asset'
  code?: string
}
export interface Capture {
  T: string
  url: string
  title: string
  html: string
  res: CapRes[]
  data: Record<number, { type: string; b64: string }>
  frames: { i: number; src: string | null; srcdoc: string | null }[]
  importmap: { imports: Record<string, string>; scopes: Record<string, Record<string, string>> } | null
  msgs: { origin: string; json: string }[]
  react: boolean
  scripts: number
  modules: number
  screens: string[]
  w: number
  h: number
}

const AS = new Set(['script', 'module', 'inline-module', 'style', 'asset'])

/** Prüft die Antwort aus dem Rahmen. Alles Fremde bleibt in festen Formen und Grenzen. */
export function parseCapture(raw: unknown): Capture | null {
  if (typeof raw !== 'string' || raw.length > PLAY_MAX_BYTES * 2) return null
  try {
    const v = JSON.parse(raw) as Record<string, unknown>
    if (v.v !== 1 || typeof v.T !== 'string' || !/^bxq[a-z0-9]{1,8}$/.test(v.T) || typeof v.html !== 'string' || !v.html.trim()) return null
    const num = (x: unknown, max: number): number => (typeof x === 'number' && Number.isFinite(x) ? Math.min(max, Math.max(0, Math.round(x))) : 0)
    const res: CapRes[] = (Array.isArray(v.res) ? v.res : [])
      .slice(0, 5000)
      .map((r) => r as Record<string, unknown>)
      .map((r) => (r && typeof r.u === 'string' && AS.has(r.as as string) ? { u: r.u.slice(0, 4000), as: r.as as CapRes['as'], ...(typeof r.code === 'string' ? { code: r.code } : {}) } : { u: '', as: 'asset' as const }))
    const data: Capture['data'] = {}
    if (v.data && typeof v.data === 'object') {
      for (const [k, d] of Object.entries(v.data as Record<string, unknown>)) {
        const x = d as Record<string, unknown>
        if (/^\d+$/.test(k) && x && typeof x.b64 === 'string') data[Number(k)] = { type: typeof x.type === 'string' ? x.type.slice(0, 100) : '', b64: x.b64 }
      }
    }
    const frames = (Array.isArray(v.frames) ? v.frames : []).slice(0, 200).map((f, i) => {
      const x = (f ?? {}) as Record<string, unknown>
      return { i: typeof x.i === 'number' ? x.i : i, src: typeof x.src === 'string' ? x.src : null, srcdoc: typeof x.srcdoc === 'string' ? x.srcdoc : null }
    })
    const im = v.importmap as Record<string, unknown> | null
    const strMap = (o: unknown): Record<string, string> => Object.fromEntries(Object.entries(o && typeof o === 'object' ? (o as Record<string, unknown>) : {}).filter((e): e is [string, string] => typeof e[1] === 'string'))
    const importmap = im && typeof im === 'object' ? { imports: strMap(im.imports), scopes: Object.fromEntries(Object.entries(im.scopes && typeof im.scopes === 'object' ? (im.scopes as Record<string, unknown>) : {}).map(([k, m]) => [k, strMap(m)])) } : null
    const msgs = (Array.isArray(v.msgs) ? v.msgs : []).slice(0, 300).flatMap((m) => {
      const x = (m ?? {}) as Record<string, unknown>
      return typeof x.json === 'string' ? [{ origin: typeof x.origin === 'string' ? x.origin.slice(0, 200) : '', json: x.json }] : []
    })
    return {
      T: v.T,
      url: typeof v.url === 'string' ? v.url : '',
      title: (typeof v.title === 'string' ? v.title : '').trim().slice(0, 80),
      html: v.html,
      res,
      data,
      frames,
      importmap,
      msgs,
      react: v.react === true,
      scripts: num(v.scripts, 100000),
      modules: num(v.modules, 100000),
      screens: (Array.isArray(v.screens) ? v.screens : []).filter((s): s is string => typeof s === 'string').slice(0, 30).map((s) => s.slice(0, 80)),
      w: num(v.w, 4000),
      h: num(v.h, 6000)
    }
  } catch {
    return null
  }
}

/** Ein Rahmen, den die Erfassung lesen kann (Electron: WebFrameMain; Tests: Playwright-Frame). */
export interface FrameLike {
  url: string
  run(js: string): Promise<unknown>
  children(): FrameLike[]
}
/** Holt eine Datei außerhalb des Rahmens (in BaxOS: über die Sitzung des Claude-Tabs). */
export type Fetcher = (url: string) => Promise<{ type: string; body: Buffer } | null>

export type PlayKind = 'html' | 'react' | 'design' | 'laufzeit'
export type PlayResult =
  | { ok: true; html: string; bytes: number; kind: PlayKind; title: string; screens: string[]; missing: string[]; scripts: number; replay: number; w: number; h: number }
  | { ok: false; reason: string }

class TooBig extends Error {}

const MIME: Record<string, string> = {
  js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', svg: 'image/svg+xml', ico: 'image/x-icon',
  woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf', mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', wav: 'audio/wav', json: 'application/json'
}
const mimeOf = (url: string, type: string, fallback: string): string => {
  const t = type.split(';')[0].trim().toLowerCase()
  if (t && t !== 'application/octet-stream' && /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(t)) return t
  const ext = (url.split(/[?#]/)[0].match(/\.([a-z0-9]+)$/i)?.[1] ?? '').toLowerCase()
  return MIME[ext] ?? fallback
}
const dataUrl = (mime: string, body: Buffer): string => `data:${mime};base64,${body.toString('base64')}`

/** Modul-Verweise: import … from "x", import "x", import("x"), export … from "x". */
const SPEC = /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s*)(["'])([^"'\n\r]{1,800})\2/g

/** Löst einen Modul-Verweis auf eine feste Adresse auf (Import-Map des Artifacts beachtet). Bare ohne Eintrag: null. */
export function resolveSpecifier(spec: string, baseUrl: string, docUrl: string, map: Capture['importmap']): string | null {
  const s = spec.trim()
  if (/^(\.{0,2}\/)/.test(s) || /^[a-z][a-z0-9+.-]*:/i.test(s)) {
    try {
      return new URL(s, baseUrl).href
    } catch {
      return null
    }
  }
  if (!map) return null
  const pick = (m: Record<string, string>): string | null => {
    if (m[s]) return m[s]
    const pre = Object.keys(m)
      .filter((k) => k.endsWith('/') && s.startsWith(k))
      .sort((a, b) => b.length - a.length)[0]
    return pre ? m[pre] + s.slice(pre.length) : null
  }
  for (const [scope, m] of Object.entries(map.scopes)) {
    try {
      if (baseUrl.startsWith(new URL(scope, docUrl).href)) {
        const hit = pick(m)
        if (hit) return new URL(hit, docUrl).href
      }
    } catch {
      /* kaputter Bereich */
    }
  }
  const hit = pick(map.imports)
  try {
    return hit ? new URL(hit, docUrl).href : null
  } catch {
    return null
  }
}

/** Schreibt alle Modul-Verweise auf feste Adressen um und meldet die Abhängigkeiten. */
export function rewriteModule(code: string, baseUrl: string, docUrl: string, map: Capture['importmap']): { code: string; deps: string[]; missing: string[] } {
  const deps = new Set<string>()
  const missing = new Set<string>()
  const out = code.replace(SPEC, (m, pre: string, q: string, spec: string) => {
    const a = resolveSpecifier(spec, baseUrl, docUrl, map)
    if (!a) {
      if (!/^[.\/]/.test(spec)) missing.add(spec)
      return m
    }
    if (/^(https?|blob):/i.test(a)) deps.add(a)
    return `${pre}${q}${a.replace(/[\\"']/g, (c) => `\\${c}`)}${q}`
  })
  return { code: out, deps: [...deps], missing: [...missing] }
}

/** Text sicher in ein <script> setzen. */
const scriptSafe = (s: string): string => s.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--')
const attr = (s: string): string => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;')

/** Kleines Skript am Anfang jedes Pakets: Navigation ins Netz abfangen, Fehler und Größe melden, Nachrichten der Laufzeit nachspielen. */
export function playShim(msgs: { origin: string; json: string }[]): string {
  const list = msgs.length ? `[${msgs.map((m) => `{origin:${JSON.stringify(m.origin)},data:${m.json}}`).join(',')}]` : '[]'
  return `(() => {
  'use strict'
  const P = window.parent
  const send = (m) => { try { if (P !== window) P.postMessage(m, '*') } catch (e) {} }
  let errors = 0
  window.addEventListener('error', () => { errors++; send({ type: 'bx-play', ev: 'error', n: errors }) }, true)
  window.addEventListener('click', (e) => {
    const a = e.target && e.target.closest ? e.target.closest('a[href]') : null
    if (!a) return
    const h = (a.getAttribute('href') || '').trim()
    if (h.startsWith('#') || /^javascript:/i.test(h)) return
    e.preventDefault()
  })
  const M = ${scriptSafe(list)}
  window.addEventListener('load', () => {
    if (M.length) setTimeout(() => { for (const m of M) { try { window.dispatchEvent(new MessageEvent('message', { data: m.data, origin: m.origin, source: P })) } catch (e) {} } }, 30)
    const r = document.documentElement
    send({ type: 'bx-play', ev: 'ready', w: r.scrollWidth, h: r.scrollHeight })
  })
})()`
}

interface Ctx {
  fetcher: Fetcher
  cache: Map<string, Promise<{ type: string; body: Buffer } | null>>
  used: number
  max: number
  missing: Set<string>
  frames: number
  scripts: number
  replay: number
  react: boolean
}

/** Liest eine Datei: erst was der Rahmen mitgab, dann über den Abruf. Zählt gegen die Obergrenze. */
async function getRes(ctx: Ctx, url: string, inFrame?: { type: string; b64: string }): Promise<{ type: string; body: Buffer } | null> {
  let got: { type: string; body: Buffer } | null = null
  if (inFrame) got = { type: inFrame.type, body: Buffer.from(inFrame.b64, 'base64') }
  else if (/^https?:/i.test(url)) {
    let p = ctx.cache.get(url)
    if (!p) {
      p = ctx.fetcher(url).catch(() => null)
      ctx.cache.set(url, p)
    }
    got = await p
  }
  if (!got) {
    ctx.missing.add(url.slice(0, 200))
    return null
  }
  if (got.body.length > PLAY_MAX_FILE) {
    ctx.missing.add(url.slice(0, 200))
    return null
  }
  ctx.used += got.body.length
  if (ctx.used > ctx.max) throw new TooBig()
  return got
}

/** Ein Dokument (Rahmen) zum eigenständigen Paket bauen. */
async function buildDoc(frame: FrameLike, ctx: Ctx, depth: number): Promise<{ html: string; cap: Capture } | null> {
  let cap: Capture | null = null
  try {
    cap = parseCapture(await frame.run(CAPTURE_JS))
  } catch {
    cap = null
  }
  if (!cap) return null
  ctx.scripts += cap.scripts + cap.modules
  ctx.replay += cap.msgs.length
  if (cap.react) ctx.react = true
  const C = cap
  const docUrl = C.url
  const out: string[] = new Array(C.res.length).fill('')
  // Module: feste Adresse → data:, über eine Import-Map. Kreise sind kein Problem, weil der Code nur feste Adressen nennt.
  const mods = new Map<string, Promise<string | null>>()
  const capData = new Map<string, { type: string; b64: string }>()
  C.res.forEach((r, i) => {
    if (C.data[i] && r.as !== 'inline-module') capData.set(r.u, C.data[i])
  })
  const fromCapture = (u: string): { type: string; b64: string } | undefined => capData.get(u)
  const loadModule = (u: string, inFrame?: { type: string; b64: string }): Promise<string | null> => {
    let p = mods.get(u)
    if (p) return p
    p = (async () => {
      const got = await getRes(ctx, u, inFrame ?? fromCapture(u))
      if (!got) return null
      const r = rewriteModule(got.body.toString('utf8'), u, docUrl, C.importmap)
      r.missing.forEach((m) => ctx.missing.add(m))
      // Abhängigkeiten nur anstoßen, nicht abwarten: Module importieren sich oft gegenseitig.
      r.deps.forEach((d) => void loadModule(d))
      return dataUrl('text/javascript', Buffer.from(r.code, 'utf8'))
    })()
    // Fehler (z. B. zu groß) kommen beim Sammeln unten an; hier nur als behandelt markieren.
    p.catch(() => undefined)
    mods.set(u, p)
    return p
  }
  const loadCss = async (u: string, inFrame: { type: string; b64: string } | undefined, level: number): Promise<string | null> => {
    const got = await getRes(ctx, u, inFrame)
    if (!got) return null
    const text = await cssInline(got.body.toString('utf8'), u, level)
    return dataUrl('text/css', Buffer.from(text, 'utf8'))
  }
  const cssInline = async (text: string, baseUrl: string, level: number): Promise<string> => {
    const jobs = new Map<string, Promise<string | null>>()
    const want = (u: string, kind: 'style' | 'asset'): void => {
      const a = (() => {
        try {
          return new URL(u, baseUrl).href
        } catch {
          return ''
        }
      })()
      if (!a || jobs.has(`${kind}|${a}`)) return
      jobs.set(
        `${kind}|${a}`,
        kind === 'style'
          ? level < 4
            ? loadCss(a, undefined, level + 1)
            : Promise.resolve(null)
          : getRes(ctx, a).then((g) => (g ? dataUrl(mimeOf(a, g.type, 'application/octet-stream'), g.body) : null))
      )
    }
    const IMPORT = /@import\s+(?:url\(\s*)?(['"]?)([^'")\s;]+)\1\s*\)?/gi
    const URLS = /url\(\s*(['"]?)([^'")]+)\1\s*\)/gi
    const skip = (u: string): boolean => /^(data:|#|about:)/i.test(u.trim())
    for (const m of text.matchAll(IMPORT)) if (!skip(m[2])) want(m[2], 'style')
    const noImports = text.replace(IMPORT, '')
    for (const m of noImports.matchAll(URLS)) if (!skip(m[2])) want(m[2], 'asset')
    const done = new Map<string, string | null>()
    for (const [k, p] of jobs) done.set(k, await p)
    const look = (u: string, kind: string): string | null => {
      try {
        return done.get(`${kind}|${new URL(u, baseUrl).href}`) ?? null
      } catch {
        return null
      }
    }
    return text
      .replace(IMPORT, (m, q, u: string) => (skip(u) ? m : `@import url(${look(u, 'style') ?? 'data:text/css,'})`))
      .replace(URLS, (m, q, u: string) => (skip(u) || u.startsWith('data:text/css') ? m : `url(${look(u, 'asset') ?? 'data:,'})`))
  }
  // Ressourcen der Reihe nach (parallel), Ergebnis an der Stelle des Zeichens.
  await Promise.all(
    C.res.map(async (r, i) => {
      if (!r.u && r.as !== 'inline-module') return
      if (r.as === 'inline-module') {
        const m = rewriteModule(r.code ?? '', docUrl, docUrl, C.importmap)
        m.missing.forEach((x) => ctx.missing.add(x))
        m.deps.forEach((d) => void loadModule(d))
        out[i] = scriptSafe(m.code)
        return
      }
      if (r.as === 'module') {
        out[i] = (await loadModule(r.u, C.data[i])) ?? 'data:text/javascript,'
        return
      }
      if (r.as === 'style') {
        out[i] = (await loadCss(r.u, C.data[i], 0)) ?? 'data:text/css,'
        return
      }
      const got = await getRes(ctx, r.u, C.data[i])
      if (r.as === 'script') out[i] = got ? dataUrl('text/javascript', got.body) : 'data:text/javascript,'
      else out[i] = got ? dataUrl(mimeOf(r.u, got.type, 'application/octet-stream'), got.body) : 'data:,'
    })
  )
  // Unterrahmen: live erfassen (Claude-Design-Artboards, verschachtelte Artifacts), sonst ihr ursprüngliches srcdoc.
  const kids = depth < 3 ? frame.children() : []
  const usedKids = new Set<number>()
  const childHtml: string[] = []
  for (const f of C.frames) {
    let k = f.src ? kids.findIndex((c, j) => !usedKids.has(j) && c.url === f.src) : -1
    if (k < 0) k = kids.findIndex((c, j) => !usedKids.has(j) && (f.srcdoc !== null ? c.url === 'about:srcdoc' : true))
    let html = ''
    if (k >= 0 && ctx.frames < 60) {
      usedKids.add(k)
      ctx.frames++
      const built = await buildDoc(kids[k], ctx, depth + 1)
      if (built) html = built.html
    }
    if (!html && f.srcdoc) html = f.srcdoc
    childHtml[f.i] = html
  }
  // Import-Map: jede feste Adresse eines Moduls → data:. Warten, bis keine neuen Module mehr dazukommen.
  const imports: Record<string, string> = {}
  for (let seen = -1; seen !== mods.size; ) {
    seen = mods.size
    await Promise.all(mods.values())
  }
  for (const [u, p] of mods) {
    const d = await p
    if (d) imports[u] = d
  }
  const T = C.T
  let html = C.html.replace(new RegExp(`${T}([rf])(\\d+)_`, 'g'), (m, k: string, n: string) => {
    const i = Number(n)
    if (k === 'f') return attr(childHtml[i] ?? '')
    return out[i] ?? ''
  })
  const head = [`<meta http-equiv="Content-Security-Policy" content="${playCsp()}">`, `<script>${playShim(C.msgs)}</script>`, Object.keys(imports).length ? `<script type="importmap">${scriptSafe(JSON.stringify({ imports }))}</script>` : ''].join('')
  if (/<head(\s[^>]*)?>/i.test(html)) html = html.replace(/<head(\s[^>]*)?>/i, (m) => m + head)
  else html = html.replace(/<html(\s[^>]*)?>/i, (m) => `${m}<head>${head}</head>`)
  return { html, cap: C }
}

/**
 * Erfasst ein Artifact spielbar. Rückfall-Gründe sind kurze Sätze für Thomas.
 * Ohne Skripte gibt es nichts zu spielen: dann ist das Standbild die ehrliche Wahl.
 */
export async function capturePlayable(frame: FrameLike, fetcher: Fetcher, opts: { max?: number; cache?: Ctx['cache'] } = {}): Promise<PlayResult> {
  const ctx: Ctx = { fetcher, cache: opts.cache ?? new Map(), used: 0, max: opts.max ?? PLAY_MAX_BYTES, missing: new Set(), frames: 0, scripts: 0, replay: 0, react: false }
  let built: Awaited<ReturnType<typeof buildDoc>>
  try {
    built = await buildDoc(frame, ctx, 0)
  } catch (e) {
    if (e instanceof TooBig) return { ok: false, reason: `das Artifact größer als ${Math.round(ctx.max / 1024 / 1024)} MB ist` }
    return { ok: false, reason: 'sich das Artifact nicht vollständig lesen ließ' }
  }
  if (!built) return { ok: false, reason: 'sich der Rahmen des Artifacts nicht lesen ließ' }
  if (!ctx.scripts) return { ok: false, reason: 'das Artifact keine Skripte enthält und es nichts zum Durchklicken gibt' }
  const bytes = Buffer.byteLength(built.html, 'utf8')
  if (bytes > ctx.max) return { ok: false, reason: `das Artifact größer als ${Math.round(ctx.max / 1024 / 1024)} MB ist` }
  const kind: PlayKind = ctx.frames >= 2 ? 'design' : ctx.replay > 0 ? 'laufzeit' : ctx.react ? 'react' : 'html'
  return { ok: true, html: built.html, bytes, kind, title: built.cap.title, screens: built.cap.screens, missing: [...ctx.missing].slice(0, 20), scripts: ctx.scripts, replay: ctx.replay, w: built.cap.w, h: built.cap.h }
}

/** Übersicht mehrerer spielbarer Artboards (für die Board-Karte eines Claude-Designs). */
export function playOverview(title: string, docs: { html: string; w: number; h: number }[]): string {
  const frames = docs.map((d) => `<iframe sandbox="allow-scripts" style="width:${Math.max(240, Math.min(d.w || 800, 1920))}px;height:${Math.max(160, Math.min(d.h || 600, 2400))}px" srcdoc="${attr(d.html)}"></iframe>`).join('')
  return `<!doctype html>\n<html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${playCsp()}"><script>${playShim([])}</script><title>${title.replace(/[<>&]/g, '')}</title><style>body{margin:0;padding:24px;background:#18181b;display:flex;flex-wrap:wrap;gap:24px;align-items:flex-start}iframe{border:0;background:#fff}</style></head><body>${frames}</body></html>`
}

/** Ablage der Pakete: inhaltsadressiert, einmal geschrieben, nie geändert. Alte Fassungen bleiben so lesbar. */
export class PlayStore {
  readonly dir: string
  constructor(root: string) {
    this.dir = join(root, 'spielbar')
    mkdirSync(this.dir, { recursive: true })
  }
  put(html: string): string {
    const id = createHash('sha256').update(html, 'utf8').digest('hex')
    const f = join(this.dir, `${id}.html`)
    if (!existsSync(f)) writeFileSync(f, html, 'utf8')
    return id
  }
  has(id: string): boolean {
    return PLAY_ID.test(id) && existsSync(join(this.dir, `${id}.html`))
  }
  read(id: string): Buffer | null {
    if (!PLAY_ID.test(id)) return null
    const f = join(this.dir, `${id}.html`)
    return existsSync(f) ? readFileSync(f) : null
  }
}

/** Antwort für bax-canvas://play/<id>. Alles andere: 404. */
export function playResponse(url: string, store: Pick<PlayStore, 'read'>): Response {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return new Response('Nicht gefunden', { status: 404 })
  }
  const id = u.pathname.replace(/^\/+|\/+$/g, '')
  const body = u.hostname === 'play' && PLAY_ID.test(id) ? store.read(id) : null
  if (!body) return new Response('Nicht gefunden', { status: 404 })
  return new Response(new Uint8Array(body), {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': playCsp(), 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'Cross-Origin-Resource-Policy': 'same-site' }
  })
}

/**
 * Darf der Import diese Datei über die Sitzung des Claude-Tabs holen? Nur öffentliches https, nie das eigene
 * Netz (localhost, private Adressen, .local), damit ein Artifact keine Anfragen an Geräte zu Hause auslöst.
 */
export function fetchAllowed(url: string): boolean {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return false
  }
  if (u.protocol !== 'https:' || u.username || u.password) return false
  const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (!h || h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal') || !h.includes('.') && !h.includes(':')) return false
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h)
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])]
    if (a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224) return false
  }
  if (h.includes(':') && (h === '::1' || h === '::' || /^f[cd]/.test(h) || /^fe[89ab]/.test(h) || h.startsWith('::ffff:'))) return false
  return true
}

/** Darf ein Rahmen im Hauptfenster dorthin navigieren? Spielbare Rahmen bleiben bei sich: kein Netz, keine Datei. */
export function playNavigationAllowed(chain: string[], target: string): boolean {
  if (!chain.some((u) => u.startsWith('bax-canvas://play/'))) return true
  return /^(about:(srcdoc|blank)|blob:|data:)/i.test(target) || chain.includes(target)
}
