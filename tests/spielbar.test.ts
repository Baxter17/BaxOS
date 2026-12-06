import { mkdtempSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { capturePlayable, fetchAllowed, parseCapture, PLAY_MAX_BYTES, playCsp, playNavigationAllowed, playOverview, playResponse, playShim, PlayStore, recorderPreload, resolveSpecifier, rewriteModule, type Fetcher, type FrameLike } from '../src/main/playable'
import { frameCsp } from '../src/main/canvasFrame'
import { Canvas, validPlay } from '../src/main/canvas'
import { Board } from '../src/main/board'
import { parsePlayMessage, playSrc } from '../src/shared/playMessages'

const tmp = (): string => mkdtempSync(join(tmpdir(), 'bax-spiel-'))
const ID = 'a'.repeat(64)

/** Ein Rahmen, der eine vorbereitete Erfassung liefert (ohne Browser). */
function fakeFrame(cap: Record<string, unknown>, children: FrameLike[] = []): FrameLike {
  return { url: String(cap.url ?? 'https://x.claudeusercontent.com/'), run: async () => JSON.stringify({ v: 1, T: 'bxqabc', url: 'https://x.claudeusercontent.com/', title: 'T', res: [], data: {}, frames: [], importmap: null, msgs: [], react: false, scripts: 1, modules: 0, screens: [], w: 400, h: 300, ...cap }), children: () => children }
}
const files = (m: Record<string, string>): Fetcher => async (u) => (u in m ? { type: u.endsWith('.css') ? 'text/css' : u.endsWith('.js') ? 'text/javascript' : '', body: Buffer.from(m[u]) } : null)

describe('Spielbarer Import: Inhaltsrichtlinie und Auslieferung', () => {
  it('CSP: Skripte aus dem Inhalt ja, Netzwerk, Formulare, base nein', () => {
    const c = playCsp()
    expect(c).toContain("default-src 'none'")
    expect(c).toContain("script-src 'unsafe-inline' 'unsafe-eval' data: blob:")
    expect(c).toContain("style-src 'unsafe-inline' data:")
    expect(c).toContain('img-src data: blob: bax-asset:')
    expect(c).toContain('font-src data: blob: bax-asset:')
    expect(c).toContain("connect-src 'none'")
    expect(c).toContain("form-action 'none'")
    expect(c).toContain('frame-src blob: data:')
    expect(c).toContain("base-uri 'none'")
    expect(c).not.toMatch(/https?:|'self'|\*/)
  })
  it('lässt die Richtlinie normaler Canvas-Elemente unverändert (nur Nonce-Skript)', () => {
    expect(frameCsp('n1')).toContain("script-src 'nonce-n1'")
    expect(frameCsp('n1')).not.toContain('unsafe-inline\' \'unsafe-eval')
  })
  it('liefert nur gültige Pakete unter bax-canvas://play/<id> mit CSP-Kopf', async () => {
    const store = new PlayStore(tmp())
    const id = store.put('<!doctype html><p>hallo</p>')
    expect(id).toMatch(/^[a-f0-9]{64}$/)
    expect(store.put('<!doctype html><p>hallo</p>')).toBe(id)
    const r = playResponse(`bax-canvas://play/${id}`, store)
    expect(r.status).toBe(200)
    expect(r.headers.get('content-security-policy')).toBe(playCsp())
    expect(r.headers.get('x-content-type-options')).toBe('nosniff')
    expect(await r.text()).toContain('hallo')
    for (const bad of [`bax-canvas://play/${'z'.repeat(64)}`, 'bax-canvas://play/../../etc/passwd', `bax-canvas://frame/${id}`, `bax-canvas://play/${ID}`, 'kaputt']) expect(playResponse(bad, store).status).toBe(404)
    expect(store.read('../x')).toBeNull()
  })
  it('spielbare Rahmen navigieren nicht weg (kein Netz, keine Datei), andere Rahmen bleiben frei', () => {
    const play = `bax-canvas://play/${ID}`
    expect(playNavigationAllowed([play, 'http://localhost:5173/'], 'https://boese.example/')).toBe(false)
    expect(playNavigationAllowed(['about:srcdoc', play, 'file:///app/index.html'], 'file:///etc/passwd')).toBe(false)
    expect(playNavigationAllowed([play], play)).toBe(true)
    expect(playNavigationAllowed(['about:blank', play], 'about:srcdoc')).toBe(true)
    expect(playNavigationAllowed(['about:blank', 'file:///app/index.html'], play)).toBe(true)
    expect(playNavigationAllowed(['https://claude.ai/'], 'https://claude.ai/chat/1')).toBe(true)
  })
  it('holt beim Import nur öffentliches https, nie das eigene Netz', () => {
    for (const ok of ['https://cdn.jsdelivr.net/npm/react.js', 'https://www.claudeusercontent.com/a.js', 'https://8.8.8.8/x']) expect(fetchAllowed(ok)).toBe(true)
    for (const bad of ['http://cdn.example.com/x.js', 'https://localhost/x', 'https://127.0.0.1/x', 'https://10.0.0.5/x', 'https://192.168.1.1/x', 'https://172.20.0.1/x', 'https://169.254.169.254/latest', 'https://[::1]/x', 'https://drucker.local/x', 'https://router/x', 'https://user:pw@cdn.example.com/x', 'file:///etc/passwd', 'blob:https://x/1', 'kaputt']) expect(fetchAllowed(bad)).toBe(false)
  })
  it('nimmt aus dem Rahmen nur feste Nachrichten an', () => {
    expect(parsePlayMessage({ type: 'bx-play', ev: 'error', n: 3 })).toEqual({ type: 'bx-play', ev: 'error', n: 3 })
    expect(parsePlayMessage({ type: 'bx-play', ev: 'ready', w: 1e9, h: 10 })).toEqual({ type: 'bx-play', ev: 'ready', w: 20000, h: 10 })
    for (const bad of [null, 'x', { type: 'bx-render', html: '<p>' }, { type: 'bx-play', ev: 'navigate', url: 'x' }, { type: 'bx-play', ev: 'error', n: 'viele' }]) expect(parsePlayMessage(bad)).toBeNull()
    expect(playSrc(ID)).toBe(`bax-canvas://play/${ID}`)
    expect(playSrc('../x')).toBeNull()
  })
})

describe('Spielbarer Import: Erfassung und Einbettung', () => {
  it('prüft die Antwort aus dem Rahmen', () => {
    expect(parseCapture('kein json')).toBeNull()
    expect(parseCapture(JSON.stringify({ v: 1, T: 'böse"', html: '<p>' }))).toBeNull()
    expect(parseCapture(JSON.stringify({ v: 1, T: 'bxqabc', html: '  ' }))).toBeNull()
    const c = parseCapture(JSON.stringify({ v: 1, T: 'bxqabc', html: '<html></html>', res: [{ u: 'https://a/x.js', as: 'script' }, { u: 'x', as: 'böse' }], w: 1e9, screens: ['A', 3] }))
    expect(c?.res).toEqual([{ u: 'https://a/x.js', as: 'script' }, { u: '', as: 'asset' }])
    expect(c?.w).toBe(4000)
    expect(c?.screens).toEqual(['A'])
  })
  it('löst Modul-Verweise auf (relativ, absolut, Import-Map, Bereiche)', () => {
    const map = { imports: { react: 'https://cdn/react.js', 'lib/': 'https://cdn/lib/' }, scopes: { 'https://cdn/alt/': { react: 'https://cdn/react-alt.js' } } }
    const doc = 'https://a.claudeusercontent.com/index.html'
    expect(resolveSpecifier('./x.js', 'https://cdn/m/y.js', doc, map)).toBe('https://cdn/m/x.js')
    expect(resolveSpecifier('../x.js', 'https://cdn/m/y.js', doc, map)).toBe('https://cdn/x.js')
    expect(resolveSpecifier('react', doc, doc, map)).toBe('https://cdn/react.js')
    expect(resolveSpecifier('react', 'https://cdn/alt/z.js', doc, map)).toBe('https://cdn/react-alt.js')
    expect(resolveSpecifier('lib/a.js', doc, doc, map)).toBe('https://cdn/lib/a.js')
    expect(resolveSpecifier('unbekannt', doc, doc, map)).toBeNull()
  })
  it('schreibt import/export/dynamisches import auf feste Adressen um', () => {
    const r = rewriteModule(`import a from "./a.js";import{b}from'../b.js';export * from "./c.js";import "./d.css.js";const e = () => import('./e.js');import x from 'fehlt'`, 'https://h/m/main.js', 'https://h/', null)
    expect(r.code).toContain('"https://h/m/a.js"')
    expect(r.code).toContain("'https://h/b.js'")
    expect(r.code).toContain('"https://h/m/c.js"')
    expect(r.code).toContain('import "https://h/m/d.css.js"')
    expect(r.code).toContain("import('https://h/m/e.js')")
    expect(r.deps.sort()).toEqual(['https://h/b.js', 'https://h/m/a.js', 'https://h/m/c.js', 'https://h/m/d.css.js', 'https://h/m/e.js'])
    expect(r.missing).toEqual(['fehlt'])
  })
  it('bettet Skripte, Module (mit Kreis), Stylesheets samt @import und Schriften ein, ohne Netzadressen', async () => {
    const T = 'bxqabc'
    const html = `<!DOCTYPE html>\n<html><head><link rel="stylesheet" href="${T}r0_"><script type="module">${T}r1_</script></head><body><script src="${T}r2_"></script><img src="${T}r3_"></body></html>`
    const res = [
      { u: 'https://cdn/s.css', as: 'style' },
      { u: 'https://x.claudeusercontent.com/', as: 'inline-module', code: 'import { a } from "./m/a.js"; a()' },
      { u: 'https://cdn/classic.js', as: 'script' },
      { u: 'blob:https://x/123', as: 'asset' }
    ]
    const r = await capturePlayable(
      fakeFrame({ html, res, data: { 3: { type: 'image/png', b64: Buffer.from('PNG').toString('base64') } }, modules: 1 }),
      files({
        'https://cdn/s.css': '@import "t.css"; body{background:url(bg.svg)}',
        'https://cdn/t.css': '@font-face{font-family:X;src:url("f.woff2")}',
        'https://cdn/bg.svg': '<svg/>',
        'https://cdn/f.woff2': 'FONT',
        'https://cdn/classic.js': 'window.k=1',
        'https://x.claudeusercontent.com/m/a.js': 'import { b } from "./b.js"; export const a = () => b()',
        'https://x.claudeusercontent.com/m/b.js': 'import { a } from "./a.js"; export const b = () => a'
      })
    )
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.missing).toEqual([])
    expect(r.html).toContain('<meta http-equiv="Content-Security-Policy"')
    expect(r.html).toContain('<script type="importmap">')
    const map = JSON.parse(/<script type="importmap">(.*?)<\/script>/s.exec(r.html)![1]) as { imports: Record<string, string> }
    expect(Object.keys(map.imports).sort()).toEqual(['https://x.claudeusercontent.com/m/a.js', 'https://x.claudeusercontent.com/m/b.js'])
    expect(r.html).toContain('import { a } from "https://x.claudeusercontent.com/m/a.js"')
    const css = Buffer.from(/href="data:text\/css;base64,([^"]+)"/.exec(r.html)![1], 'base64').toString()
    expect(css).toMatch(/@import url\(data:text\/css;base64,/)
    expect(css).toContain('url(data:image/svg+xml;base64,')
    const inner = Buffer.from(/@import url\(data:text\/css;base64,([^)]+)\)/.exec(css)![1], 'base64').toString()
    expect(inner).toContain('url(data:font/woff2;base64,')
    expect(r.html).toContain(`src="data:text/javascript;base64,${Buffer.from('window.k=1').toString('base64')}"`)
    expect(r.html).toContain(`src="data:image/png;base64,${Buffer.from('PNG').toString('base64')}"`)
    // Im Ergebnis steht keine einzige Netzadresse in src/href.
    expect(r.html).not.toMatch(/(src|href)="https?:/)
  })
  it('meldet fehlende Dateien, bricht aber nicht ab', async () => {
    const T = 'bxqabc'
    const r = await capturePlayable(fakeFrame({ html: `<html><head></head><body><script src="${T}r0_"></script></body></html>`, res: [{ u: 'https://weg/x.js', as: 'script' }] }), files({}))
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.missing).toEqual(['https://weg/x.js'])
  })
  it('Größenlimit: zu große Artifacts fallen auf das Standbild zurück, mit Grund', async () => {
    const T = 'bxqabc'
    const big = 'x'.repeat(3000)
    const r = await capturePlayable(fakeFrame({ html: `<html><head></head><body><script src="${T}r0_"></script></body></html>`, res: [{ u: 'https://cdn/big.js', as: 'script' }] }), files({ 'https://cdn/big.js': big }), { max: 2000 })
    expect(r).toEqual({ ok: false, reason: 'das Artifact größer als 0 MB ist' })
    expect(PLAY_MAX_BYTES).toBe(15 * 1024 * 1024)
    const fertig = await capturePlayable(fakeFrame({ html: `<html><head></head><body>${'y'.repeat(5000)}<script>1</script></body></html>` }), files({}), { max: 4000 })
    expect(fertig.ok).toBe(false)
  })
  it('Rückfall: ohne Skripte oder unlesbarer Rahmen gibt es kein spielbares Paket', async () => {
    expect(await capturePlayable(fakeFrame({ html: '<html><head></head><body><p>nur Text</p></body></html>', scripts: 0 }), files({}))).toEqual({ ok: false, reason: 'das Artifact keine Skripte enthält und es nichts zum Durchklicken gibt' })
    const kaputt: FrameLike = { url: 'x', run: async () => { throw new Error('Rahmen weg') }, children: () => [] }
    expect(await capturePlayable(kaputt, files({}))).toEqual({ ok: false, reason: 'sich der Rahmen des Artifacts nicht lesen ließ' })
  })
  it('nimmt Unterrahmen live auf (Claude Design) und fällt sonst auf ihr srcdoc zurück', async () => {
    const T = 'bxqabc'
    const child = fakeFrame({ url: 'about:srcdoc', html: '<html><head></head><body><button>Kind</button><script>1</script></body></html>' })
    child.url = 'about:srcdoc'
    const r = await capturePlayable(
      fakeFrame({ html: `<html><head></head><body><iframe srcdoc="${T}f0_"></iframe><iframe srcdoc="${T}f1_"></iframe></body></html>`, frames: [{ i: 0, src: null, srcdoc: '<p>alt</p>' }, { i: 1, src: 'https://weg/', srcdoc: '<p>&quot;zwei&quot;</p>' }], scripts: 0 }, [child]),
      files({})
    )
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.html).toContain('<body><button>Kind</button><script>1</script></body></html>"></iframe>')
    expect(r.html).toContain('srcdoc="<p>&amp;quot;zwei&amp;quot;</p>"')
  })
  it('spielt Nachrichten der Laufzeit nach, ohne aus dem Skript auszubrechen', () => {
    const s = playShim([{ origin: 'https://claude.ai', json: JSON.stringify({ code: '</script><script>alert(1)</script><!--' }) }])
    expect(s).not.toMatch(/<\/script/i)
    expect(s).not.toContain('<!--')
    expect(s).toContain("new MessageEvent('message'")
  })
  it('die Aufnahme läuft nur in Artifact-Rahmen und fasst nichts an außer Nachrichten und Blobs', () => {
    const p = recorderPreload()
    expect(p).toContain('claudeusercontent')
    expect(p).toContain('webFrame.executeJavaScript')
    expect(p).not.toMatch(/ipcRenderer|contextBridge\.expose|require\('(fs|child_process)'\)/)
  })
  it('Übersicht mehrerer Artboards: jedes in eigenem Rahmen, CSP davor', () => {
    const o = playOverview('<b>Design</b>', [{ html: '<p>"a"</p>', w: 300, h: 200 }])
    expect(o).toContain(`content="${playCsp()}"`)
    expect(o).toContain('srcdoc="<p>&quot;a&quot;</p>"')
    expect(o).toContain('<title>bDesign/b</title>')
  })
})

describe('Spielbarer Import: Canvas und Board', () => {
  it('Canvas-Element trägt das Paket; Größe und Rückgängig behalten es, Inhalt vom Team macht ein Standbild', () => {
    const cv = new Canvas(tmp())
    const page = cv.defaultPage()
    const play = { id: ID, bytes: 10, kind: 'react' as const, screens: ['Start (sichtbar)', 'Details'] }
    const e = cv.add(page.id, { name: 'Proto', html: '<p>Start</p>', play }, 'du')
    if (typeof e === 'string') throw new Error(e)
    expect(cv.latest(e).play).toEqual(play)
    const r1 = cv.update(e.id, { w: 500 }, 'du')
    if (typeof r1 === 'string') throw new Error(r1)
    expect(cv.latest(r1).play?.id).toBe(ID)
    const r2 = cv.update(e.id, { html: '<p>Start</p>', css: '', w: 360 }, 'du')
    if (typeof r2 === 'string') throw new Error(r2)
    expect(cv.latest(r2).play?.id).toBe(ID)
    // Agent liest, sieht den Hinweis, schreibt neues HTML: Standbild.
    expect(cv.tool('canvas_get', { id: e.id }, 'design').text).toContain('Spielbarer Prototyp aus Claude (react)')
    cv.tool('canvas_set', { id: e.id, html: '<p>Neu</p>' }, 'design')
    expect(cv.latest(cv.get(e.id)!).play).toBeUndefined()
    // Die alte Fassung bleibt im Verlauf spielbar.
    expect(cv.get(e.id)!.versions.some((v) => v.play?.id === ID)).toBe(true)
    // Neu laden setzt ein neues Paket, null entfernt es.
    const B = 'b'.repeat(64)
    const r3 = cv.update(e.id, { html: '<p>Neu</p>', play: { id: B, bytes: 1, kind: 'html' } }, 'du')
    if (typeof r3 === 'string') throw new Error(r3)
    expect(cv.latest(r3).play?.id).toBe(B)
    const r4 = cv.update(e.id, { play: null }, 'du')
    if (typeof r4 === 'string') throw new Error(r4)
    expect(cv.latest(r4).play).toBeUndefined()
  })
  it('nimmt nur gültige Paket-Verweise an', () => {
    expect(validPlay({ id: '../x', bytes: 1, kind: 'html' })).toBeNull()
    expect(validPlay({ id: ID, bytes: 1, kind: 'flash' })).toBeNull()
    expect(validPlay({ id: ID, bytes: -5, kind: 'design', screens: ['a', 2] })).toEqual({ id: ID, bytes: 0, kind: 'design', screens: ['a'] })
  })
  it('Board-Karte: Version mit Paket, gleiches Paket ergibt keine neue Version', () => {
    const dir = tmp()
    const board = new Board(dir)
    const { artifact } = board.saveArtifact('Proto', 'html', '<p>x</p>', { source: 'claude', play: ID })
    expect(board.artifact(artifact.id)?.play).toBe(ID)
    board.addVersion(artifact.id, '<p>x</p>', ID)
    expect(board.artifact(artifact.id)?.version).toBe(1)
    board.addVersion(artifact.id, '<p>x</p>', 'c'.repeat(64))
    expect(board.artifact(artifact.id)?.version).toBe(2)
    board.addVersion(artifact.id, '<p>x</p>')
    expect(board.artifact(artifact.id)?.play).toBeUndefined()
    expect(board.artifact(artifact.id, 2)?.play).toBe('c'.repeat(64))
    expect(readdirSync(dir).length).toBeGreaterThan(0)
  })
})
