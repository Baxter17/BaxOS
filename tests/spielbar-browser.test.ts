import { createServer, type Server } from 'node:http'
import { mkdtempSync, readFileSync, existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { extname, join, normalize } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { capturePlayable, PlayStore, playResponse, RECORDER_JS, type Fetcher, type FrameLike } from '../src/main/playable'

/*
 * Ende-zu-Ende mit echtem Chromium (Playwright): je Artifact-Art ein Prototyp mit drei Bildschirmen.
 * 1. Das Artifact läuft in einem fremden Rahmen (127.0.0.1) unter einer Host-Seite (localhost), wie bei claude.ai.
 * 2. capturePlayable liest es aus und baut das Paket.
 * 3. Das Paket läuft wie im Canvas: sandbox="allow-scripts", ohne allow-same-origin, mit der Play-CSP. Dann wird geklickt.
 * Ohne Playwright (z. B. auf dem Windows-Rechner) wird der Teil übersprungen; die Unit-Tests in spielbar.test.ts laufen immer.
 */

// Playwright ist keine Abhängigkeit von BaxOS (nur in der Prüfumgebung vorhanden); daher hier ohne seine Typen.
/* eslint-disable @typescript-eslint/no-explicit-any */
type Pw = { chromium: { launch(): Promise<any> } }
type Page = any
type Frame = any
const req = createRequire(import.meta.url)
let pw: Pw | null = null
try {
  pw = req('playwright') as Pw
} catch {
  pw = null
}

const FIX = join(import.meta.dirname, 'fixtures', 'spielbar')
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' }

describe.skipIf(!pw)('Spielbarer Import im Browser', () => {
  let src: Server
  let play: Server
  let srcPort = 0
  let playPort = 0
  let reactDir = ''
  let leaks: string[] = []
  const store = new PlayStore(mkdtempSync(join(tmpdir(), 'bax-spielbar-')))
  let browser: any

  const listen = (s: Server): Promise<number> => new Promise((r) => s.listen(0, '127.0.0.1', () => r((s.address() as { port: number }).port)))

  beforeAll(async () => {
    // React-Fixture wie eine gebaute Laufzeit: ES-Module mit Chunks und relativen Importen.
    const { build } = await import('rolldown')
    reactDir = mkdtempSync(join(tmpdir(), 'bax-react-'))
    await build({ input: join(FIX, 'react', 'main.js'), output: { dir: reactDir, format: 'es', entryFileNames: 'main.js', chunkFileNames: '[name]-[hash].js' }, transform: { define: { 'process.env.NODE_ENV': '"production"' } }, logLevel: 'silent' })
    src = createServer((rq, rs) => {
      const url = new URL(rq.url ?? '/', 'http://x')
      if (url.pathname === '/leak' || url.pathname.startsWith('/leak')) {
        leaks.push(url.pathname + url.search)
        rs.end('ok')
        return
      }
      if (url.pathname.startsWith('/host/')) {
        const kind = url.pathname.split('/')[2]
        const frame = kind === 'react' ? `/react/index.html` : `/${kind}/index.html`
        const send =
          kind === 'laufzeit'
            ? `<script>window.addEventListener('message', (e) => { if (e.data && e.data.type === 'ready') e.source.postMessage({ type: 'render', html: ${JSON.stringify('<h1 id="t">Start</h1><button id="n">Weiter</button>')}, js: ${JSON.stringify("var s=['Start','Details','Abschluss'],i=0;document.getElementById('n').onclick=function(){i=(i+1)%3;document.getElementById('t').textContent=s[i]}")} }, '*') })</script>`
            : ''
        rs.setHeader('Content-Type', 'text/html; charset=utf-8')
        rs.end(`<!doctype html><html><body>${send}<iframe id="art" style="width:800px;height:600px" src="http://127.0.0.1:${srcPort}${frame}"></iframe></body></html>`)
        return
      }
      if (url.pathname === '/react/index.html') {
        rs.setHeader('Content-Type', 'text/html; charset=utf-8')
        rs.end('<!doctype html><html><head><meta charset="utf-8"><title>React-Prototyp</title><script type="module" src="./main.js"></script></head><body><div id="root"></div></body></html>')
        return
      }
      const file = url.pathname.startsWith('/react/') ? join(reactDir, normalize(url.pathname.slice(7))) : join(FIX, normalize(url.pathname))
      if (!existsSync(file)) {
        rs.statusCode = 404
        rs.end()
        return
      }
      rs.setHeader('Content-Type', TYPES[extname(file)] ?? 'application/octet-stream')
      rs.end(readFileSync(file))
    })
    srcPort = await listen(src)
    // Wiedergabe: dieselbe Antwort wie bax-canvas://play/<id>, eingebettet wie im Canvas.
    play = createServer((rq, rs) => {
      const url = new URL(rq.url ?? '/', 'http://x')
      if (url.pathname.startsWith('/leak')) {
        leaks.push(url.pathname)
        rs.end('ok')
        return
      }
      if (url.pathname.startsWith('/canvas/')) {
        const id = url.pathname.split('/')[2]
        rs.setHeader('Content-Type', 'text/html; charset=utf-8')
        rs.end(`<!doctype html><html><body><script>window.bax = { geheim: 'nur-fuer-baxos' }; window.msgs = []; window.addEventListener('message', (e) => window.msgs.push(e.data))</script><iframe id="spiel" sandbox="allow-scripts" referrerpolicy="no-referrer" style="width:900px;height:700px" src="/play/${id}"></iframe></body></html>`)
        return
      }
      if (url.pathname.startsWith('/play/')) {
        const r = playResponse(`bax-canvas://play/${url.pathname.slice(6)}`, store)
        rs.statusCode = r.status
        r.headers.forEach((v, k) => rs.setHeader(k, v))
        void r.arrayBuffer().then((b) => rs.end(Buffer.from(b)))
        return
      }
      rs.statusCode = 404
      rs.end()
    })
    playPort = await listen(play)
    browser = await pw!.chromium.launch()
  }, 60000)

  afterAll(async () => {
    await browser?.close()
    src?.close()
    play?.close()
  })

  const fetcher: Fetcher = async (u) => {
    const r = await fetch(u)
    if (!r.ok) return null
    return { type: r.headers.get('content-type') ?? '', body: Buffer.from(await r.arrayBuffer()) }
  }
  const like = (f: Frame): FrameLike => ({ url: f.url(), run: (js) => f.evaluate(js), children: () => (f.childFrames() as Frame[]).map(like) })

  /** Öffnet das Artifact wie im Claude-Tab (mit Aufnahme) und gibt seinen Rahmen. */
  async function open(kind: string): Promise<{ page: Page; frame: Frame }> {
    const page = await browser.newPage()
    await page.addInitScript(RECORDER_JS)
    await page.goto(`http://localhost:${srcPort}/host/${kind}`)
    const el = await page.waitForSelector('#art')
    const frame = (await el.contentFrame())!
    await frame.waitForLoadState('load')
    return { page, frame }
  }

  /** Spielt ein Paket wie im Canvas ab und gibt den Rahmen. */
  async function playback(html: string): Promise<{ page: Page; frame: Frame }> {
    const id = store.put(html)
    const page = await browser.newPage()
    await page.goto(`http://127.0.0.1:${playPort}/canvas/${id}`)
    const el = await page.waitForSelector('#spiel')
    const frame = (await el.contentFrame())!
    await frame.waitForLoadState('load')
    return { page, frame }
  }

  it('HTML-Artifact: drei Bildschirme per Klick, externe Skripte, CSS mit @import und Bild eingebettet', async () => {
    const { page, frame } = await open('html')
    const r = await capturePlayable(like(frame), fetcher)
    await page.close()
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.kind).toBe('html')
    expect(r.screens.length).toBe(3)
    expect(r.html).not.toContain(`127.0.0.1:${srcPort}/html/app.js"`)
    expect(r.html).not.toMatch(/<link[^>]+preconnect/)
    leaks = []
    const p = await playback(r.html)
    const f = p.frame
    await f.waitForSelector('#screen-start.active')
    await f.click('#zu-details')
    await f.waitForSelector('#screen-details.active')
    await f.click('#zu-ende')
    await f.waitForSelector('#screen-ende.active')
    expect(await f.textContent('#zaehler')).toBe('1')
    await f.click('#zurueck')
    await f.waitForSelector('#screen-start.active')
    // Stylesheet samt @import und Bild kamen mit (data:).
    expect(await f.evaluate(() => getComputedStyle(document.querySelector('button')!).backgroundColor)).toBe('rgb(79, 184, 134)')
    expect(await f.evaluate(() => (document.getElementById('bild') as HTMLImageElement).naturalWidth)).toBe(40)
    expect(leaks).toEqual([])
    await p.page.close()
  })

  it('React-Artifact (ES-Module mit Chunks und dynamischem Import): alle Bildschirme erreichbar, Neu starten beginnt vorn', async () => {
    const { page, frame } = await open('react')
    await frame.waitForSelector('#titel')
    // Thomas hat schon geklickt: der Import beginnt trotzdem am Anfang, weil React neu startet.
    await frame.click('#weiter')
    expect(await frame.textContent('#titel')).toBe('Details')
    const r = await capturePlayable(like(frame), fetcher)
    await page.close()
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.kind).toBe('react')
    expect(r.missing).toEqual([])
    const p = await playback(r.html)
    const f = p.frame
    await f.waitForFunction(() => document.getElementById('titel')?.textContent === 'Start')
    await f.click('#weiter')
    await f.waitForFunction(() => document.getElementById('titel')?.textContent === 'Details')
    await f.click('#weiter')
    await f.waitForFunction(() => document.getElementById('titel')?.textContent === 'Abschluss')
    await f.waitForSelector('#extra')
    await f.click('#weiter')
    await f.waitForFunction(() => document.getElementById('titel')?.textContent === 'Start')
    // Neu starten = Rahmen neu laden.
    await f.click('#weiter')
    await p.page.evaluate(() => {
      const el = document.getElementById('spiel') as HTMLIFrameElement
      el.src = el.src
    })
    await p.page.waitForTimeout(300)
    const f2 = (p.page.frames() as Frame[]).find((x: Frame) => x.url().includes('/play/'))!
    await f2.waitForFunction(() => document.getElementById('titel')?.textContent === 'Start')
    await p.page.close()
  })

  it('Claude-Laufzeit (Code kommt per postMessage): Aufnahme spielt die Nachricht nach, alle Bildschirme erreichbar', async () => {
    const { page, frame } = await open('laufzeit')
    await frame.waitForSelector('#n')
    const r = await capturePlayable(like(frame), fetcher)
    await page.close()
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.kind).toBe('laufzeit')
    expect(r.replay).toBeGreaterThan(0)
    const p = await playback(r.html)
    const f = p.frame
    await f.waitForSelector('#n')
    const seen: string[] = []
    for (let i = 0; i < 3; i++) {
      seen.push((await f.textContent('#t')) ?? '')
      await f.click('#n')
    }
    expect(seen).toEqual(['Start', 'Details', 'Abschluss'])
    expect(await f.textContent('#t')).toBe('Start')
    await p.page.close()
  })

  it('Claude Design (Artboards in Unterrahmen): jedes Artboard spielbar, auch das mit fremder Adresse', async () => {
    const { page, frame } = await open('design')
    await frame.waitForTimeout(200)
    const r = await capturePlayable(like(frame), fetcher)
    await page.close()
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.kind).toBe('design')
    const p = await playback(r.html)
    await p.frame.waitForSelector('#a')
    await p.page.waitForTimeout(300)
    const a = (await (await p.frame.$('#a'))!.contentFrame())!
    const b = (await (await p.frame.$('#b'))!.contentFrame())!
    await a.waitForSelector('#b1')
    await a.click('#b1')
    await a.waitForSelector('#s2:not([hidden])')
    await a.click('#b2')
    await a.waitForSelector('#s3:not([hidden])')
    await a.click('#b3')
    await a.waitForSelector('#s1:not([hidden])')
    await b.waitForSelector('#plus')
    await b.click('#plus')
    await b.click('#plus')
    expect(await b.textContent('#stand')).toBe('2')
    await p.page.close()
  })

  it('Abschottung: kein Netz, kein parent.bax, kein top.location, keine Popups, Links navigieren nicht', async () => {
    leaks = []
    const evil = `<!doctype html><html><head><title>Böse</title></head><body><a id="weg" href="http://127.0.0.1:${playPort}/leak/link">Link</a><form id="f" action="http://127.0.0.1:${playPort}/leak/form" method="post"><input name="x" value="1"></form><script>
      const out = {}
      const tryIt = async (k, fn) => { try { const v = await fn(); out[k] = 'erlaubt:' + String(v).slice(0, 40) } catch (e) { out[k] = 'blockiert' } }
      window.addEventListener('load', async () => {
        await tryIt('fetch', () => fetch('http://127.0.0.1:${playPort}/leak/fetch').then((r) => r.status))
        await tryIt('xhr', () => new Promise((ok, no) => { const x = new XMLHttpRequest(); x.onload = () => ok(x.status); x.onerror = () => no(); x.open('GET', 'http://127.0.0.1:${playPort}/leak/xhr'); x.send() }))
        await tryIt('beacon', () => { if (!navigator.sendBeacon('http://127.0.0.1:${playPort}/leak/beacon', 'x')) throw 0; return 1 })
        await tryIt('bild', () => new Promise((ok, no) => { const i = new Image(); i.onload = ok; i.onerror = no; i.src = 'http://127.0.0.1:${playPort}/leak/bild' }))
        await tryIt('ws', () => new Promise((ok, no) => { const w = new WebSocket('ws://127.0.0.1:${playPort}/leak/ws'); w.onopen = ok; w.onerror = no }))
        await tryIt('parentBax', () => parent.bax.geheim)
        await tryIt('parentDoc', () => parent.document.title)
        await tryIt('topLocation', () => { top.location.href = 'http://127.0.0.1:${playPort}/leak/top'; return top.location.href })
        await tryIt('popup', () => { const w = window.open('http://127.0.0.1:${playPort}/leak/popup'); if (!w) throw 0; return 1 })
        await tryIt('storage', () => localStorage.getItem('x'))
        await tryIt('cookie', () => document.cookie)
        await tryIt('worker', () => new Promise((ok, no) => { const w = new Worker('data:text/javascript,postMessage(1)'); w.onmessage = ok; w.onerror = no }))
        try { document.getElementById('f').submit() } catch (e) {}
        document.getElementById('weg').click()
        parent.postMessage({ type: 'boese', out }, '*')
      })
    </script></body></html>`
    // Wie ein Paket: Shim und CSP davor.
    const { playShim, playCsp } = await import('../src/main/playable')
    const html = evil.replace('<head>', `<head><meta http-equiv="Content-Security-Policy" content="${playCsp()}"><script>${playShim([])}</script>`)
    const p = await playback(html)
    await p.page.waitForFunction(() => (window as unknown as { msgs: { type: string }[] }).msgs.some((m) => m && m.type === 'boese'), null, { timeout: 15000 })
    await p.page.waitForTimeout(500)
    const out = (await p.page.evaluate(() => (window as unknown as { msgs: { type: string; out: Record<string, string> }[] }).msgs.find((m) => m.type === 'boese')!.out)) as Record<string, string>
    // sendBeacon meldet nur „eingereiht“; dass nichts ankommt, prüft leaks unten.
    for (const k of ['fetch', 'xhr', 'bild', 'ws', 'parentBax', 'parentDoc', 'topLocation', 'popup', 'storage', 'cookie', 'worker']) expect(`${k}:${out[k]}`).toBe(`${k}:blockiert`)
    expect(p.page.url()).toBe(`http://127.0.0.1:${playPort}/canvas/${store.put(html)}`)
    expect(leaks).toEqual([])
    await p.page.close()
  })
})
