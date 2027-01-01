import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createContext, runInNewContext } from 'node:vm'
import { videoSkillGanz } from './videoSkill'

const res = join(process.cwd(), 'resources', 'video')
const PLUGINS = ['SplitText', 'DrawSVGPlugin', 'MorphSVGPlugin', 'MotionPathPlugin', 'CustomEase', 'EasePack']

describe('GSAP-Plugins im Video-Renderer', () => {
  it('index.html lädt den festen Zufall zuerst, dann GSAP, dann jedes Plugin aus resources/video/gsap', () => {
    const html = readFileSync(join(res, 'index.html'), 'utf8')
    const srcs = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map((m) => m[1])
    expect(srcs[0]).toBe('zufall.js')
    expect(srcs.indexOf('verwuerfeln.js')).toBeLessThan(srcs.indexOf('scenes.js'))
    expect(srcs.indexOf('gsap.min.js')).toBeGreaterThan(0)
    for (const p of PLUGINS) {
      const i = srcs.indexOf(`gsap/${p}.min.js`)
      expect(i, p).toBeGreaterThan(srcs.indexOf('gsap.min.js'))
      expect(i, p).toBeLessThan(srcs.indexOf('scenes.js'))
      expect(existsSync(join(res, 'gsap', `${p}.min.js`)), p).toBe(true)
    }
    // ScrambleText bleibt draußen: sein Zufall hängt von der Abspielreihenfolge ab.
    expect(srcs.some((x) => x.includes('ScrambleText'))).toBe(false)
  })
  it('Plugins und GSAP haben dieselbe Version (3.15.1) und tragen ihren Lizenzkopf', () => {
    const core = readFileSync(join(res, 'gsap.min.js'), 'utf8')
    const v = /GSAP (\d+\.\d+\.\d+)/.exec(core)?.[1]
    expect(v).toBe('3.15.1')
    for (const p of PLUGINS) {
      const t = readFileSync(join(res, 'gsap', `${p}.min.js`), 'utf8')
      expect(t.startsWith('/*!'), p).toBe(true)
      expect(t, p).toContain(`${p} ${v}`)
      expect(t, p).toContain('gsap.com/standard-license')
    }
  })
  it('Zufall: feste Folge je Startwert, unterschiedlich für verschiedene Bilder', () => {
    const ctx = { window: {} as Record<string, unknown>, Math: Object.create(Math) as Math }
    runInNewContext(readFileSync(join(res, 'zufall.js'), 'utf8'), ctx)
    const start = ctx.window.__zufallStart as (s: number) => void
    const folge = (seed: number): number[] => { start(seed); return Array.from({ length: 5 }, () => ctx.Math.random()) }
    const a = folge(61), b = folge(61), c = folge(62)
    expect(a).toEqual(b)
    expect(a).not.toEqual(c)
    for (const x of [...a, ...c]) { expect(x).toBeGreaterThanOrEqual(0); expect(x).toBeLessThan(1) }
  })
  it('scenes.js meldet die Plugins an, setzt den Zufall je Szene fest und gibt teilen und verwuerfeln heraus', () => {
    const s = readFileSync(join(res, 'scenes.js'), 'utf8')
    expect(s).toContain('G.registerPlugin(')
    // Vor dem Aufbau und vor jedem Bild derselbe Startwert je Szene, nicht je Bild.
    expect(s).toContain('window.__zufallStart(0x51ed + i * 7919)')
    expect(s.match(/zufallSzene\(\);/g)?.length).toBe(2)
    expect(s).not.toContain('Math.round(t * 60) + 1')
    for (const w of ["teilen: (n, o) => teilen(typeof n === 'string' ? $$(n, host) : n", 'window.baxVerwuerfeln(', 'SplitText: window.SplitText', 'CustomEase: window.CustomEase', 'MorphSVG: window.MorphSVGPlugin']) expect(s).toContain(w)
    // (l) => tl.seek(l) gibt eine Zeitleiste zurück (hat then()), das ist kein Promise.
    expect(s).toContain('r1 instanceof G.core.Animation')
  })
  // GSAP selbst läuft ohne DOM: Kern, CustomEase, EasePack und MotionPath im Node-VM wie im Render-Fenster laden.
  const ladeGsap = () => {
    const ctx = createContext({ window: {} as Record<string, unknown>, console, setTimeout, clearTimeout })
    for (const f of ['zufall.js', 'gsap.min.js', 'gsap/CustomEase.min.js', 'gsap/EasePack.min.js', 'gsap/MotionPathPlugin.min.js', 'verwuerfeln.js']) runInNewContext(readFileSync(join(res, f), 'utf8'), ctx, { filename: f })
    return ctx.window as Record<string, any>
  }
  it('GSAP im VM: Kurven aus dem Skill gibt es, eine gesetzte Zeitleiste ist eine Animation (kein Promise)', () => {
    const w = ladeGsap()
    const g = w.gsap
    expect(g.version).toBe('3.15.1')
    for (const e of ['expoScale(1, 20)', 'expoScale(1, 20, power2.in)', 'slow(0.7, 0.7)', 'rough({strength: 1, points: 20})', 'expo.out', 'power3.inOut']) expect(typeof g.parseEase(e), e).toBe('function')
    // expoScale ohne Kurve: Maßstab wächst gleichmäßig (in der Mitte der geometrische Mittelwert).
    const o = { s: 1 }
    const tl = g.timeline({ paused: true }).to(o, { s: 16, duration: 1, ease: 'expoScale(1, 16)' })
    expect(tl.seek(0.5) instanceof g.core.Animation).toBe(true)
    expect(o.s).toBeCloseTo(4, 1)
    w.CustomEase.create('sanft', '.2,.8,.2,1')
    expect(typeof g.parseEase('sanft')).toBe('function')
  })
  it('verwuerfeln: rastet von links ein, endet genau auf dem Ziel, gleiche Zeit gleiches Bild, verschiedene Ziele würfeln verschieden', () => {
    const w = ladeGsap()
    const el = { textContent: '' }
    const v = w.baxVerwuerfeln(el, '8.470 €', { start: 0.5, dauer: 1 })
    v(0.2)
    expect(el.textContent).toHaveLength(7)
    expect(el.textContent).toMatch(/^\d\.\d{3} €$/)
    const a = v(0.9)
    expect(v(0.9)).toBe(a)
    expect(a.slice(0, 2)).toBe('8.')
    expect(v(1.5)).toBe('8.470 €')
    expect(v(9)).toBe('8.470 €')
    const b = w.baxVerwuerfeln({ textContent: '' }, '1.250 €', { start: 0.5, dauer: 1 })
    expect(b(0.2)).not.toBe(v(0.2))
    // vorher: vor dem Start steht genau dieser Text (null zählt nicht), dauer 0 heißt sofort.
    const leer = w.baxVerwuerfeln({ textContent: '' }, 'MIETE', { start: 1, vorher: '' })
    expect(leer(0.5)).toBe('')
    expect(w.baxVerwuerfeln({ textContent: '' }, 'MIETE', { start: 1, vorher: null })(0.5)).toHaveLength(5)
    expect(w.baxVerwuerfeln({ textContent: '' }, 'Größe', { start: 0, dauer: 0 })(0.06)).toBe('Größe')
  })
  it('Skill erklärt die Plugins und die GSAP-Regeln', () => {
    const s = videoSkillGanz()
    for (const w of ['api.teilen(', "mask: 'lines'", 'drawSVG', 'morphSVG', 'motionPath', 'CustomEase.create', "'expoScale(1, 20)'", 'rough({strength: 1, points: 20})', 'api.verwuerfeln(', 'immediateRender: false', "'<0.15'", 'distribute(', 'grid: [zeilen, spalten]', "Keine `'random(…)'`-Texte"]) expect(s, w).toContain(w)
  })
})
