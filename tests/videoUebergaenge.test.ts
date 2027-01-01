import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createContext, runInNewContext } from 'node:vm'
import { parseDrehbuch, UEBERGAENGE } from '../src/shared/video'
import { videoSkill, videoSkillGanz } from './videoSkill'

const res = join(process.cwd(), 'resources', 'video')
const NEU = ['durchflug', 'blitz', 'lichtleck', 'fokus', 'abblende', 'whip-hoch', 'whip-runter', 'whip-rechts'] as const

// Kleines DOM für core.js: Stil-Objekte und SVG-Filter (Unschärfe in Laufrichtung).
const knoten = (): Record<string, any> => ({ style: {} as Record<string, string>, attrs: {} as Record<string, string>, kinder: [] as unknown[], setAttribute(k: string, v: string) { this.attrs[k] = v }, appendChild(c: unknown) { this.kinder.push(c); return c } })
const ladeCore = () => {
  const ids: Record<string, unknown> = {}
  const document = { body: knoten(), getElementById: (id: string) => ids[id] ?? null, createElementNS: () => { const n = knoten(); Object.defineProperty(n, 'id', { set(v: string) { ids[v] = n }, get() { return '' } }); return n } }
  const ctx = createContext({ window: {} as Record<string, any>, document, console })
  runInNewContext(readFileSync(join(res, 'core.js'), 'utf8'), ctx, { filename: 'core.js' })
  const K = ctx.window.K as Record<string, any>
  // stdDeviation des Filters mit dieser ID (Filter liegen im SVG unter document.body).
  K.__std = (id: string) => {
    for (const svg of document.body.kinder as Record<string, any>[]) for (const f of svg.kinder as Record<string, any>[]) if (f.attrs.id === id) return f.kinder[0].attrs.stdDeviation as string
    return ''
  }
  return K
}
const zustand = (K: Record<string, any>, t: number, a: number, b: number, rein: string, raus: string) => {
  const el = knoten()
  const sichtbar = K.shot(el, t, a, b, rein, raus, 1920)
  const s = /scale\(([\d.]+)\)/.exec(el.style.transform ?? '')
  return { sichtbar, scale: s ? Number(s[1]) : 1, opacity: Number(el.style.opacity ?? 1), filter: el.style.filter as string }
}

describe('Übergänge im Drehbuch', () => {
  it('nimmt die neuen Übergänge an und lehnt unbekannte ab', () => {
    for (const u of NEU) {
      expect(UEBERGAENGE).toContain(u)
      const r = parseDrehbuch({ titel: 'X', erzaehler: false, szenen: [{ typ: 'frei', dauer: 2, kamera: 'aus', html: '<div></div>', js: 'return () => {};' }, { typ: 'frei', dauer: 2, kamera: 'aus', html: '<div></div>', js: 'return () => {};', uebergang: u }] })
      expect(r.ok, u).toBe(true)
      if (r.ok) expect(r.drehbuch.szenen[1].uebergang).toBe(u)
    }
  })
})

describe('Übergänge im Renderer (core.js)', () => {
  const K = ladeCore()
  it('harte Übergänge: neue Szene erst ab dem Schnitt, alte nur bis zum Schnitt', () => {
    for (const u of ['durchflug', 'blitz', 'lichtleck', 'fokus', 'abblende']) {
      // neue Szene beginnt bei 5
      expect(zustand(K, 4.99, 5, 8, u, 'schnitt').sichtbar, u).toBe(false)
      expect(zustand(K, 5, 5, 8, u, 'schnitt').sichtbar, u).toBe(true)
      // alte Szene endet bei 5
      expect(zustand(K, 4.99, 2, 5, 'schnitt', u).sichtbar, u).toBe(true)
      expect(zustand(K, 5, 2, 5, 'schnitt', u).sichtbar, u).toBe(false)
    }
  })
  it('die neue Szene ist bei harten Übergängen nie kleiner als das Bild (kein sichtbarer Rand)', () => {
    for (const u of ['durchflug', 'blitz', 'lichtleck', 'fokus']) {
      for (let t = 5; t < 5.5; t += 0.02) expect(zustand(K, t, 5, 8, u, 'schnitt').scale, `${u} ${t}`).toBeGreaterThanOrEqual(1)
    }
  })
  it('durchflug: alte Szene wächst stark und verschwimmt, neue wird scharf', () => {
    const raus = zustand(K, 4.98, 2, 5, 'schnitt', 'durchflug')
    expect(raus.scale).toBeGreaterThan(2)
    expect(raus.filter).toMatch(/blur\(1[0-9]/)
    const rein = zustand(K, 5.3, 5, 8, 'durchflug', 'schnitt')
    expect(rein.scale).toBeLessThan(1.05)
  })
  it('Licht über dem Schnitt: blitz voll genau am Schnitt, 0 außerhalb; lichtleck steigt und fällt', () => {
    expect(K.licht('blitz', 5, 5)).toBeCloseTo(1)
    expect(K.licht('blitz', 4.6, 5)).toBe(0)
    expect(K.licht('blitz', 5.4, 5)).toBe(0)
    expect(K.licht('lichtleck', 5, 5)).toBeCloseTo(1)
    expect(K.licht('lichtleck', 4.8, 5)).toBeGreaterThan(0)
    expect(K.licht('lichtleck', 4.8, 5)).toBeLessThan(1)
    expect(K.licht('schnitt', 5, 5)).toBe(0)
  })
  it('whip: Unschärfe in Laufrichtung über einen eigenen SVG-Filter je Szene', () => {
    const a = knoten(), b = knoten()
    const id = (el: Record<string, any>) => /url\(#(ue-r\d+)\)/.exec(el.style.filter)?.[1] ?? ''
    K.shot(a, 5, 5, 8, 'whip-hoch', 'schnitt', 1920)
    K.shot(b, 5, 5, 8, 'whip-rechts', 'schnitt', 1920)
    expect(id(a)).not.toBe('')
    expect(id(b)).not.toBe('')
    expect(id(a)).not.toBe(id(b))
    // hoch: nur senkrecht verwischt, rechts: nur waagerecht.
    expect(K.__std(id(a))).toMatch(/^0\.0 [1-9]/)
    expect(K.__std(id(b))).toMatch(/^[1-9][\d.]* 0\.0$/)
    // Nächstes Bild derselben Szene: derselbe Filter, weniger Unschärfe.
    const vorher = id(a), st1 = Number(K.__std(vorher).split(' ')[1])
    K.shot(a, 5.05, 5, 8, 'whip-hoch', 'schnitt', 1920)
    expect(id(a)).toBe(vorher)
    expect(Number(K.__std(vorher).split(' ')[1])).toBeLessThan(st1)
    expect(zustand(K, 5.2, 5, 8, 'whip-hoch', 'schnitt').filter).toBe('none')
  })
  it('Szenenfolge: an jedem Bild ist mindestens eine Szene sichtbar, bei harten Schnitten genau eine', () => {
    const folge = ['schnitt', 'durchflug', 'zoom', 'blitz', 'wisch', 'fokus', 'whip-hoch', 'abblende', 'lichtleck', 'kreis']
    const grenzen = folge.map((_, i) => i * 1.5)
    for (let f = 0; f < 60 * 1.5 * folge.length - 1; f++) {
      const t = f / 60
      let n = 0
      for (let i = 0; i < folge.length; i++) {
        const raus = i === folge.length - 1 ? 'schnitt' : folge[i + 1]
        if (K.shot(knoten(), t, grenzen[i], grenzen[i] + 1.5, folge[i], raus, 1920)) n++
      }
      expect(n, `Bild ${f}`).toBeGreaterThanOrEqual(1)
      const naechster = folge[Math.min(folge.length - 1, Math.round(t / 1.5))]
      if (['durchflug', 'blitz', 'fokus', 'abblende', 'lichtleck'].includes(naechster) && Math.abs(t - Math.round(t / 1.5) * 1.5) < 0.2) expect(n, `Bild ${f}`).toBe(1)
    }
  })
  it('harte Übergänge dunkeln nicht ab (Deckkraft 1), abblende genau die letzten 3 Bilder', () => {
    for (const u of ['durchflug', 'fokus', 'blitz', 'lichtleck']) {
      for (let t = 4.6; t < 5.4; t += 1 / 60) {
        const z = t < 5 ? zustand(K, t, 2, 5, 'schnitt', u) : zustand(K, t, 5, 8, u, 'schnitt')
        if (z.sichtbar) expect(z.opacity, `${u} ${t}`).toBe(1)
      }
    }
    const dunkel = [0, 1, 2, 3, 4].map((k) => /brightness\(0\.6/.test(zustand(K, 5 - (k + 1) / 60, 2, 5, 'schnitt', 'abblende').filter))
    expect(dunkel).toEqual([true, true, true, false, false])
  })
  it('eigene Länge je Übergang (uebergangDauer): kürzer und länger als fest, Schnitte bleiben fest', () => {
    // whip-hoch fest 0,3 s: mit 0,12 s ist die Szene schon nach 0,06 s scharf, mit 0,8 s noch bei 0,3 s unscharf.
    const kurz = knoten(), lang = knoten()
    K.shot(kurz, 5.07, 5, 8, 'whip-hoch', 'schnitt', 1920, 0.12)
    K.shot(lang, 5.3, 5, 8, 'whip-hoch', 'schnitt', 1920, 0.8)
    expect(kurz.style.filter).toBe('none')
    expect(lang.style.filter).toMatch(/url\(#ue-r/)
    // Die alte Szene ist mit 0,12 s erst 0,06 s vor dem Schnitt in Bewegung, mit fester Länge schon 0,15 s davor.
    expect(zustand(K, 4.9, 2, 5, 'schnitt', 'whip-hoch').filter).toMatch(/url\(#ue-r/)
    const alt = knoten()
    K.shot(alt, 4.9, 2, 5, 'schnitt', 'whip-hoch', 1920, undefined, 0.12)
    expect(alt.style.filter).toBe('none')
    // lichtleck mit 1,4 s: Licht schon 0,6 s vor dem Schnitt (fest 0,9 s: dort noch dunkel).
    expect(K.licht('lichtleck', 4.4, 5)).toBe(0)
    expect(K.licht('lichtleck', 4.4, 5, 1.4)).toBeGreaterThan(0)
    expect(K.dauer('lichtleck', 1.4)).toBe(1.4)
    // schnitt und abblende behalten ihre feste Länge.
    expect(K.dauer('schnitt', 0.5)).toBe(0)
    expect(K.dauer('abblende', 0.5)).toBe(0.1)
  })
  it('alte Übergänge rechnen wie bisher (zoom genau am Schnitt halb da)', () => {
    const z = zustand(K, 5, 5, 8, 'zoom', 'schnitt')
    expect(z.scale).toBeCloseTo(1.06, 3)
    expect(z.opacity).toBeCloseTo(0.5, 3)
    expect(zustand(K, 4.76, 5, 8, 'zoom', 'schnitt').sichtbar).toBe(true)
  })
})

describe('Vorlagen (api.vorlage)', () => {
  const lade = () => {
    const ctx = createContext({ window: {} as Record<string, any>, console, setTimeout, clearTimeout })
    for (const f of ['zufall.js', 'gsap.min.js', 'vorlagen.js']) runInNewContext(readFileSync(join(res, f), 'utf8'), ctx, { filename: f })
    const w = ctx.window
    const api = { zeitleiste: () => w.gsap.timeline({ paused: true }), massstab: () => 1, W: 1080, H: 1920, esc: (s: string) => s, finger: '' }
    return { w, v: w.BAX_VORLAGEN({ querySelector: () => null, querySelectorAll: () => [] }, api) }
  }
  it('zaehler: zählt mit deutscher Schreibweise und landet genau', () => {
    const { v } = lade()
    const el = { textContent: '', style: {} as Record<string, string> }
    const z = v.zaehler(el, { bis: 8470, format: 'eur', start: 0.2, dauer: 1 })
    z(0)
    expect(el.textContent).toBe('0 €')
    z(0.7)
    expect(el.textContent).toMatch(/^\d\.\d{3} €$/)
    z(1.2)
    expect(el.textContent).toBe('8.470 €')
    z(1.3)
    expect(Number(el.style.scale)).toBeGreaterThan(1)
    z(3)
    expect(el.style.scale).toBe('')
    const p = { textContent: '', style: {} }
    v.zaehler(p, { bis: 99.5, format: 'prozent', dezimal: 1, start: 0, dauer: 1 })(2)
    expect(p.textContent).toBe('99,5 %')
  })
  it('tiefe: vordere Ebenen bewegen sich mehr als hintere (Parallaxe)', () => {
    const { v } = lade()
    const ebene = () => ({ style: {} as Record<string, string> })
    const vorn = ebene(), hinten = ebene()
    const f = v.tiefe({ ebenen: [{ el: vorn, z: 0 }, { el: hinten, z: 3 }], fahrt: [{ zeit: 0, x: 0, y: 0, zoom: 1 }, { zeit: 1, x: 100, y: 0, zoom: 1.2 }] })
    f(1)
    const x = (e: { style: Record<string, string> }) => Number(/translate\((-?[\d.]+)px/.exec(e.style.transform)![1])
    expect(x(vorn)).toBeCloseTo(-100, 1)
    expect(x(hinten)).toBeCloseTo(-25, 1)
  })
  it('tiefe: fehlende Werte gelten vom zuletzt gesetzten Punkt weiter', () => {
    const { v } = lade()
    const el = { style: {} as Record<string, string> }
    const f = v.tiefe({ ebenen: [{ el, z: 0 }], fahrt: [{ zeit: 0, x: 100 }, { zeit: 1, zoom: 1.2 }, { zeit: 2, zoom: 1 }] })
    f(1.5)
    expect(Number(/translate\((-?[\d.]+)px/.exec(el.style.transform)![1])).toBeCloseTo(-100, 1)
  })
  it('durchflug: am Ende liegt die Mitte des Elements in der Bildmitte und füllt das Bild', () => {
    const ctx = createContext({ window: {} as Record<string, any>, console, setTimeout, clearTimeout })
    for (const f of ['zufall.js', 'gsap.min.js', 'gsap/EasePack.min.js', 'vorlagen.js']) runInNewContext(readFileSync(join(res, f), 'utf8'), ctx, { filename: f })
    const w = ctx.window
    const root: Record<string, any> = { style: {}, getBoundingClientRect: () => ({ left: 0, top: 0, width: 1080, height: 1920 }), querySelectorAll: () => [knopf] }
    const knopf = { getBoundingClientRect: () => ({ left: 390, top: 1000, width: 300, height: 110 }) }
    const api = { zeitleiste: () => w.gsap.timeline({ paused: true }), massstab: () => 1, W: 1080, H: 1920, esc: (x: string) => x, finger: '' }
    const v = w.BAX_VORLAGEN(root, api)
    const tl = api.zeitleiste()
    const s = v.durchflug(tl, '.knopf', 0, { dauer: 0.5 })
    tl.seek(0.5)
    // Ursprung oben links: die Mitte des Knopfs (540, 1055) landet in der Bildmitte.
    expect(root.style.transformOrigin).toBe('0px 0px')
    expect(root.x + 540 * root.scale).toBeCloseTo(540, 3)
    expect(root.y + 1055 * root.scale).toBeCloseTo(960, 3)
    expect(root.scale).toBeCloseTo(s, 3)
    expect(110 * s).toBeGreaterThanOrEqual(1920)
  })
  const kameraTest = () => {
    const ctx = createContext({ window: {} as Record<string, any>, console, setTimeout, clearTimeout })
    for (const f of ['zufall.js', 'gsap.min.js', 'gsap/EasePack.min.js', 'vorlagen.js']) runInNewContext(readFileSync(join(res, f), 'utf8'), ctx, { filename: f })
    const w = ctx.window
    // Fake-Elemente: die Lage folgt der Kamera wie im Browser (Rechteck der Szene skaliert mit).
    // Wie ein DOM-Element ohne Transformation (GSAP setzt beim Zurückspulen den Ausgangswert zurück).
    const root: Record<string, any> = { style: {}, scale: 1, x: 0, y: 0 }
    const kam = () => ({ z: Number(root.scale ?? 1), x: Number(root.x ?? 0), y: Number(root.y ?? 0) })
    root.getBoundingClientRect = () => { const k = kam(); return { left: k.x, top: k.y, width: 1080 * k.z, height: 1920 * k.z } }
    const element = (x: number, y: number, b: number, h: number) => ({ getBoundingClientRect: () => { const k = kam(); return { left: k.x + x * k.z, top: k.y + y * k.z, width: b * k.z, height: h * k.z } } })
    const api = { zeitleiste: () => w.gsap.timeline({ paused: true }), massstab: () => kam().z, W: 1080, H: 1920, esc: (x: string) => x, finger: '' }
    root.querySelectorAll = () => []
    return { w, root, element, v: w.BAX_VORLAGEN(root, api), api }
  }
  it('nah: Element in die Bildmitte, Zoom gekappt, Bild bleibt voll, Folgefahrt beginnt am Stand der letzten', () => {
    const { root, element, v, api } = kameraTest()
    const betrag = element(400, 900, 200, 80), zeile = element(100, 900, 700, 120)
    const tl = api.zeitleiste()
    expect(v.nah(tl, betrag, 0.2, { zoom: 2.5, dauer: 0.8 })).toBeCloseTo(2.5, 3)
    expect(v.nah(tl, zeile, 1.5, { zoom: 3, dauer: 0.6 })).toBeCloseTo((0.94 * 1080) / 700, 3)
    v.nah(tl, null, 2.5, { dauer: 0.5 })
    tl.seek(0.1)
    expect(root.scale).toBeCloseTo(1, 3)
    tl.seek(1.2)
    expect(root.style.transformOrigin).toBe('0px 0px')
    expect(root.x + 500 * root.scale).toBeCloseTo(540, 2)
    expect(root.y + 940 * root.scale).toBeCloseTo(960, 2)
    // Zweite Fahrt: beginnt genau dort, wo die erste stand (kein Sprung).
    tl.seek(1.5001)
    expect(root.scale).toBeCloseTo(2.5, 2)
    tl.seek(2.2)
    expect(root.x + 450 * root.scale).toBeCloseTo(540, 2)
    expect(root.y + 960 * root.scale).toBeCloseTo(960, 2)
    expect(root.x).toBeLessThanOrEqual(0)
    expect(root.x + 1080 * root.scale).toBeGreaterThanOrEqual(1080 - 1e-6)
    tl.seek(3.5)
    expect(root.scale).toBeCloseTo(1, 3)
    expect(root.x).toBeCloseTo(0, 3)
    // Zurückspulen: wieder der Stand der ersten Fahrt.
    tl.seek(1.2)
    expect(root.scale).toBeCloseTo(2.5, 3)
  })
  it('nah: am Rand bleibt das Bild voll statt die Mitte zu erzwingen', () => {
    const { root, element, v, api } = kameraTest()
    const ecke = element(20, 30, 100, 60)
    const tl = api.zeitleiste()
    v.nah(tl, ecke, 0, { zoom: 2, dauer: 0.5, unschaerfe: 0 })
    tl.seek(0.5)
    expect(root.x).toBeCloseTo(0, 3)
    expect(root.y).toBeCloseTo(0, 3)
  })
  it('nah: eigene Kamera-Ebene bewegt sich, die Szene (Titel) bleibt stehen', () => {
    const { root, v, api } = kameraTest()
    const welt: Record<string, any> = { style: {}, offsetWidth: 1080, offsetHeight: 1920, scale: 1, x: 0, y: 0 }
    welt.getBoundingClientRect = () => ({ left: Number(welt.x ?? 0), top: Number(welt.y ?? 0), width: 1080 * Number(welt.scale ?? 1), height: 1920 * Number(welt.scale ?? 1) })
    const knopf = { getBoundingClientRect: () => ({ left: Number(welt.x ?? 0) + 600 * Number(welt.scale ?? 1), top: Number(welt.y ?? 0) + 1000 * Number(welt.scale ?? 1), width: 120 * Number(welt.scale ?? 1), height: 60 * Number(welt.scale ?? 1) }) }
    const tl2 = api.zeitleiste()
    v.nah(tl2, knopf, 0, { zoom: 2, dauer: 0.5, kamera: welt })
    tl2.seek(0.5)
    expect(welt.style.transformOrigin).toBe('0px 0px')
    expect(welt.x + 660 * welt.scale).toBeCloseTo(540, 2)
    expect(welt.y + 1030 * welt.scale).toBeCloseTo(960, 2)
    expect(root.scale).toBe(1)
  })
  it('nah: überlappende Fahrten derselben Ebene und unsichtbare Elemente geben einen klaren Fehler', () => {
    const { element, v, api } = kameraTest()
    const tl = api.zeitleiste()
    v.nah(tl, element(400, 900, 200, 80), 2.2, { dauer: 0.9 })
    expect(() => v.durchflug(tl, element(400, 900, 200, 80), 2.8)).toThrow(/bevor die letzte Kamerafahrt/)
    expect(() => v.nah(tl, null, 1.0)).toThrow(/zeitlicher Reihenfolge/)
    const neu = kameraTest()
    expect(() => neu.v.nah(neu.api.zeitleiste(), neu.element(0, 0, 0, 0), 0)).toThrow(/keine Größe/)
  })
  it('klare Fehler bei heraus und auffaechern außerhalb von api.immoHandy', () => {
    const { v } = kameraTest()
    const fremd = { closest: () => null, style: {} }
    expect(() => v.heraus(fremd)).toThrow(/api.immoHandy/)
    expect(() => v.auffaechern([fremd])).toThrow(/api.immoHandy/)
    expect(() => v.auffaechern([])).toThrow(/keine Elemente/)
  })
  it('klare Fehler: Zeitleiste fehlt, Element fehlt, unbekannte Titel-Art', () => {
    const { v, w } = lade()
    expect(() => v.titel(null, {}, 0)).toThrow(/Zeitleiste/)
    expect(() => v.glanz(w.gsap.timeline({ paused: true }), '.gibtsnicht', 0)).toThrow(/Element fehlt/)
    expect(() => v.titel(w.gsap.timeline({ paused: true }), {}, 0, { art: 'wackeln' })).toThrow(/maske, scharf/)
    expect(() => v.rolle({ style: {} }, ['nur eins'])).toThrow(/zwei Wörter/)
    // Eine leere Liste ist kein Element.
    expect(() => v.zaehler([], { bis: 1 })).toThrow(/Element fehlt/)
  })
})

describe('Skill: die App lebt', () => {
  it('nennt die harten Regeln für App-Szenen', () => {
    const s = videoSkill()
    for (const w of ['## Die App lebt', 'Kein Screen steht länger als 1 s', 'Handlung mit Folge', 'Nah ran', 'Die App zeigt, was der Satz sagt', 'Zahlen stimmen', 'schwarzes oder leeres Display']) expect(s, w).toContain(w)
    const b = readFileSync(join(process.cwd(), 'resources', 'blender', 'SKILL.md'), 'utf8')
    for (const w of ['Display nie schwarz', 'baxos.aufleuchten(teile']) expect(b, w).toContain(w)
  })
})

describe('Skill erklärt Übergänge und Vorlagen', () => {
  it('nennt jeden neuen Übergang und jeden Baustein', () => {
    const s = videoSkillGanz()
    for (const u of NEU) expect(s, u).toContain(`\`${u}\``)
    for (const b of ['titel(tl, el, at', 'rolle(el', 'zaehler(el', 'klick(tl', 'glanz(tl', 'fokus(tl', 'tiefe({', 'durchflug(tl', 'raster(tl', 'strich(tl', 'nah(tl, el, at', 'tippen(tl, ziel, at', 'heraus(karte', 'auffaechern(els', 'h.bezahlt(tl, i, at', 'h.mitteilung(tl, at', 'jedesBild(f)', 'Szenen-Vorlagen']) expect(s, b).toContain(b)
    const html = readFileSync(join(res, 'index.html'), 'utf8')
    for (const id of ['ue-blitz', 'ue-leck', 'vorlagen.js']) expect(html).toContain(id)
  })
})
