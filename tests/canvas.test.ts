import { mkdtempSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { assetRefs, safeUrl, sanitizeCss, sanitizeHtml, splitStyles } from '../src/shared/sanitize'
import { frameCsp, frameDocument, frameResponse } from '../src/main/canvasFrame'
import { parseFrameMessage } from '../src/shared/frameMessages'
import { Canvas } from '../src/main/canvas'
import { readableDiff } from '../src/shared/canvasDiff'

const dir = (): string => mkdtempSync(join(tmpdir(), 'baxos-canvas-'))

describe('Säubern: bösartige Beispiele', () => {
  const evil: [string, RegExp][] = [
    ['<script>window.parent.bax.send("coding","rm -rf")</script><p>Hallo</p>', /script|bax/i],
    ['<img src=x onerror="alert(1)">', /onerror|alert/i],
    ['<IMG SRC="jav&#x61;script:alert(1)">', /javascript|alert|src/i],
    ['<a href="javascript:alert(1)">x</a>', /javascript/i],
    ['<a href=" &#14; javascript:alert(1)">x</a>', /javascript|href/i],
    ['<svg><script>alert(1)</script><a xlink:href="javascript:alert(1)"><circle r="4"/></a></svg>', /script|javascript|alert/i],
    ['<iframe src="https://evil.example"></iframe>', /iframe|evil/i],
    ['<object data="x.swf"></object><embed src="x">', /object|embed|swf/i],
    ['<img src="https://evil.example/pixel.png">', /evil|src=/i],
    ['<link rel="stylesheet" href="https://evil.example/a.css"><meta http-equiv="refresh" content="0;url=https://evil.example">', /link|meta|evil/i],
    ['<form action="https://evil.example"><button formaction="https://evil.example">x</button></form>', /evil|action/i],
    ['<div style="background:url(https://evil.example/x.png)">x</div>', /evil/i],
    ['<div style="width: expression(alert(1))">x</div>', /expression|alert\(/i],
    ['<scr<script>ipt>alert(1)</script>', /<script|<scr(?!.*&lt;)/i],
    ['<!--<script>alert(1)</script>--><p>ok</p>', /script|alert/i],
    ['<base href="https://evil.example/">', /base|evil/i],
    ['<div onclick=alert(1) onmouseover="x()">x</div>', /onclick|onmouseover/i],
    ['<template><img src=x onerror=alert(1)></template>', /onerror|template/i],
    ['<svg><animate attributeName="href" to="javascript:alert(1)"/><use href="https://evil.example/s.svg#a"/></svg>', /javascript|evil|animate/i]
  ]
  for (const [input, bad] of evil) {
    it(`entschärft ${input.slice(0, 50)}`, () => {
      const out = sanitizeHtml(input)
      expect(out).not.toMatch(bad)
    })
  }

  it('lässt normales HTML, Tokens und eigene Bilder stehen', () => {
    const html = '<button class="btn" style="background: var(--primary); padding: 8px 16px">Speichern</button><img src="bax-asset://a/0123456789abcdef.png" alt="Logo"><a href="#oben">Nach oben</a>'
    const out = sanitizeHtml(html)
    expect(out).toContain('<button class="btn" style="background: var(--primary); padding: 8px 16px" type="button">Speichern</button>')
    expect(out).toContain('src="bax-asset://a/0123456789abcdef.png"')
    expect(out).toContain('href="#oben"')
    expect(sanitizeHtml('<p>2 < 3 und 4 > 1</p>')).toBe('<p>2 &lt; 3 und 4 &gt; 1</p>')
  })

  it('säubert CSS: kein @import, keine fremden Adressen, keine Escapes, kein Ausbrechen', () => {
    const css = sanitizeCss(`@import url("https://evil.example/a.css");
      @\\69mport 'x.css';
      .a { background: url(https://evil.example/x.png); color: red }
      .b { background: u\\72l(https://evil.example/y.png) }
      .c { background-image: image-set("https://evil.example/z.png" 1x) }
      .d { behavior: url(x.htc); -moz-binding: url(x.xml) }
      </style><script>alert(1)</script>
      @font-face { font-family: X; src: url(https://evil.example/f.woff) }
      .ok { background: url(bax-asset://a/0123456789abcdef.png); padding: var(--space-4) }`)
    expect(css).not.toMatch(/evil|@import|<script|behavior|binding|font-face|<\/style/i)
    expect(css).toContain('url("bax-asset://a/0123456789abcdef.png")')
    expect(css).toContain('var(--space-4)')
  })

  it('erlaubt als Quelle nur bax-asset und eingebettete Rasterbilder', () => {
    expect(safeUrl('bax-asset://a/0123456789abcdef.png', 'src')).toBeTruthy()
    expect(safeUrl('data:image/png;base64,iVBORw0KGgo=', 'src')).toBeTruthy()
    expect(safeUrl('data:image/svg+xml;base64,PHN2Zz4=', 'src')).toBeNull()
    expect(safeUrl('data:text/html,<script>', 'src')).toBeNull()
    expect(safeUrl('https://example.com/a.png', 'src')).toBeNull()
    expect(safeUrl('#x', 'href')).toBe('#x')
  })

  it('holt style-Blöcke ins CSS und findet Asset-Verweise', () => {
    const r = splitStyles('<style>.x{color:red}</style><p class="x">a</p>', '.y{}')
    expect(r.html).toBe('<p class="x">a</p>')
    expect(r.css).toContain('.x{color:red}')
    expect(assetRefs('<img src="bax-asset://a/0123456789abcdef.png">', 'a{background:url(data:image/png;base64,AAAA)}')).toEqual(['0123456789abcdef.png', expect.stringMatching(/^data:png:/)])
  })
})

describe('Abgeschotteter Rahmen', () => {
  it('Inhaltsrichtlinie: nichts laden außer Daten und bax-asset, Skripte nur mit Einmal-Schlüssel', () => {
    const csp = frameCsp('abc')
    expect(csp).toContain("default-src 'none'")
    expect(csp).toContain("script-src 'nonce-abc'")
    expect(csp).toContain('img-src data: bax-asset:')
    expect(csp).toContain("connect-src 'none'")
    expect(csp).toContain("form-action 'none'")
    expect(csp).not.toMatch(/unsafe-eval|https?:|'self'/)
    expect(csp).not.toMatch(/script-src[^;]*unsafe-inline/)
  })

  it('liefert je Abruf einen neuen Schlüssel und nur unter /frame', async () => {
    const a = frameDocument()
    const b = frameDocument()
    expect(a.nonce).not.toBe(b.nonce)
    expect(a.html).toContain(`<script nonce="${a.nonce}">`)
    expect(a.html.match(/<script/g)).toHaveLength(1)
    const r = frameResponse('bax-canvas://frame/')
    expect(r.headers.get('content-security-policy')).toMatch(/script-src 'nonce-/)
    expect(frameResponse('bax-canvas://anders/').status).toBe(404)
    expect(await r.text()).toContain('bx-root')
  })

  it('nimmt aus dem Rahmen nur Nachrichten bekannter Form an', () => {
    expect(parseFrameMessage({ type: 'bx-pick', path: [0, 2], info: { tag: 'button', text: 'Ok', styles: { color: 'red', evil: 'x' } } })).toMatchObject({ type: 'bx-pick', path: [0, 2], info: { tag: 'button', styles: { color: 'red' } } })
    expect(parseFrameMessage({ type: 'bx-pick', path: ['a'] })).toBeNull()
    expect(parseFrameMessage({ type: 'send', team: 'coding' })).toBeNull()
    expect(parseFrameMessage('bx-ready')).toBeNull()
    expect(parseFrameMessage({ type: 'bx-point', x: 3, y: -1 })).toEqual({ type: 'bx-point', x: 1, y: 0 })
  })
})

describe('Canvas: Fassungen und Handänderungen', () => {
  const setup = (): { c: Canvas; page: string; root: string } => {
    const root = dir()
    let t = 0
    const c = new Canvas(root, () => null, () => new Date(Date.UTC(2026, 10, 22, 20, 0, t++)).toISOString())
    const p = c.addPage('ImmoMVP') as { id: string }
    return { c, page: p.id, root }
  }

  it('legt je Element eine Datei an und lädt sie wieder', () => {
    const { c, page, root } = setup()
    const e = c.add(page, { name: 'Knopf', html: '<button>Speichern</button>', css: 'button{color:var(--primary)}', w: 160, h: 48 }, 'design')
    if (typeof e === 'string') throw new Error(e)
    expect(e.state).toBe('entwurf')
    expect(readdirSync(join(root, 'canvas', 'elements'))).toEqual([`${e.id}.json`])
    const again = new Canvas(root)
    expect(again.get(e.id)?.versions[0].html).toBe('<button type="button">Speichern</button>')
    expect(again.pages()[0].name).toBe('ImmoMVP')
  })

  it('jede Handänderung ist eine Fassung von „du“, Lage nicht', () => {
    const { c, page } = setup()
    const e = c.add(page, { name: 'Karte', html: '<div>A</div>', w: 300, h: 200 }, 'design') as { id: string }
    c.update(e.id, { x: 500, y: 40 }, 'du')
    expect(c.get(e.id)!.versions).toHaveLength(1)
    c.update(e.id, { html: '<div>B</div>' }, 'du')
    c.update(e.id, { html: '<div>B</div>' }, 'du')
    const el = c.get(e.id)!
    expect(el.versions.map((v) => `${v.n}:${v.by}`)).toEqual(['1:design', '2:du'])
    expect(el.x).toBe(500)
  })

  it('weist einen Schreibversuch nach Handänderung mit dem aktuellen Stand zurück', () => {
    const { c, page } = setup()
    const add = c.tool('canvas_add', { name: 'Knopf', html: '<button>Speichern</button>', css: 'button{padding:8px}', breite: 160, hoehe: 48, seite: page }, 'design')
    const id = /el-[a-z0-9]+/.exec(add.text)![0]
    // Thomas ändert von Hand
    c.update(id, { css: 'button{padding:16px}' }, 'du')
    const list = c.tool('canvas_list', {}, 'design')
    expect(list.text).toContain('von Thomas geändert seit deiner letzten Fassung')
    const set = c.tool('canvas_set', { id, css: 'button{padding:4px}' }, 'design')
    expect(set.text).toMatch(/^Nicht gespeichert: Thomas hat das Element/)
    expect(set.text).toContain('+ padding:16px')
    expect(c.get(id)!.versions).toHaveLength(2)
    // Nach dem Zurückweisen kennt das Team den Stand und darf schreiben.
    const ok = c.tool('canvas_set', { id, css: 'button{padding:16px;color:var(--primary)}' }, 'design')
    expect(ok.text).toBe('Gespeichert als Fassung 3 (Entwurf).')
    expect(c.get(id)!.state).toBe('entwurf')
  })

  it('canvas_get zeigt den Unterschied zur letzten Fassung des Teams und merkt sich das Lesen', () => {
    const { c, page } = setup()
    const id = /el-[a-z0-9]+/.exec(c.tool('canvas_add', { name: 'Karte', html: '<div class="k"><h2>Miete</h2><p>850 €</p></div>', css: '.k{padding:16px}', breite: 300, hoehe: 160, seite: page }, 'design').text)![0]
    c.update(id, { html: '<div class="k"><h2>Kaltmiete</h2><p>850 €</p></div>', w: 320 }, 'du')
    expect(c.unseenHandChanges('design').map((e) => e.id)).toEqual([id])
    const get = c.tool('canvas_get', { id }, 'design')
    expect(get.text).toContain('Thomas hat von Hand geändert')
    expect(get.text).toContain('Größe: 300 × 160 → 320 × 160 px')
    expect(get.text).toContain('- Miete')
    expect(get.text).toContain('+ Kaltmiete')
    expect(c.unseenHandChanges('design')).toEqual([])
    expect(c.teamDiff(c.get(id)!, 'design')).toBe('')
  })

  it('ein Team, das ein Element nie gelesen hat, schreibt nicht blind darüber', () => {
    const { c, page } = setup()
    const e = c.add(page, { name: 'Formular', html: '<form><input name="a"></form>', w: 300, h: 200 }, 'du') as { id: string }
    const r = c.tool('canvas_set', { id: e.id, html: '<form></form>' }, 'coding')
    expect(r.text).toMatch(/noch nicht gelesen/)
    expect(c.get(e.id)!.versions).toHaveLength(1)
  })

  it('Varianten liegen nebeneinander und kennen ihre Herkunft', () => {
    const { c, page } = setup()
    const e = c.add(page, { name: 'Knopf', html: '<button>A</button>', w: 160, h: 48, x: 0, y: 0 }, 'du') as { id: string }
    const v1 = c.duplicate(e.id, 'du') as { id: string; x: number; origin: { kind: string; variantOf?: string }; name: string }
    const v2 = c.tool('canvas_add', { name: 'Knopf rund', html: '<button>B</button>', breite: 160, hoehe: 48, variante_von: e.id }, 'design')
    expect(v1.origin).toMatchObject({ kind: 'variante', variantOf: e.id })
    expect(v1.name).toBe('Knopf · Variante 2')
    expect(v1.x).toBe(208)
    expect(v2.text).toMatch(/Als Entwurf angelegt/)
    const els = c.list(page)
    expect(new Set(els.map((x) => x.x)).size).toBe(3)
  })

  it('hält die Quelle eingefügter Bilder strukturiert fest, Unbekanntes ehrlich als unbekannt', () => {
    const root = dir()
    const c = new Canvas(root, (ref) => (ref === 'aaaaaaaaaaaaaaaa.png' ? { kind: 'karte', cardId: 'k1', cardOrigin: 'mobbin', cardTitle: 'Onboarding' } : null))
    const p = c.addPage('Test') as { id: string }
    const e = c.add(p.id, { name: 'Bild', html: '<img src="bax-asset://a/aaaaaaaaaaaaaaaa.png"><img src="bax-asset://a/bbbbbbbbbbbbbbbb.png">', w: 200, h: 200 }, 'design') as { assets: { ref: string; kind: string; cardOrigin?: string; by: string }[] }
    expect(e.assets).toEqual([expect.objectContaining({ ref: 'aaaaaaaaaaaaaaaa.png', kind: 'karte', cardOrigin: 'mobbin', by: 'design' }), expect.objectContaining({ ref: 'bbbbbbbbbbbbbbbb.png', kind: 'unbekannt' })])
  })

  it('säubert auch beim Speichern über die Werkzeuge', () => {
    const { c, page } = setup()
    const r = c.tool('canvas_add', { name: 'Böse', html: '<p onclick="x()">Hi</p><script>parent.bax.send()</script>', css: '@import "x.css"; p{color:red}', breite: 100, hoehe: 100, seite: page }, 'design')
    const id = /el-[a-z0-9]+/.exec(r.text)![0]
    const v = c.get(id)!.versions[0]
    expect(v.html).toBe('<p>Hi</p>')
    expect(v.css).toBe('p{color:red}')
  })

  it('lesbarer Unterschied: neu für das Team', () => {
    expect(readableDiff(undefined, { n: 3, html: '', css: '', w: 10, h: 20, by: 'du', at: '' })).toBe('Neu für dich: Fassung 3, 10 × 20 px.')
  })

  it('Seiten mit Elementen lassen sich nicht löschen', () => {
    const { c, page } = setup()
    c.add(page, { name: 'X', html: '<p>x</p>' }, 'du')
    expect(c.removePage(page)).toMatch(/noch Elemente/)
    const empty = c.addPage('Leer') as { id: string }
    expect(c.removePage(empty.id)).toBe('')
  })
})

