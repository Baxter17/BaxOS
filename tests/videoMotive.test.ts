import { describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { parseDrehbuch, cardsOf, buildZeitplan, drehbuchKompakt, FREI_MAX } from '../src/shared/video'
import { MOTIVE } from '../src/shared/videoMotive.gen'
import { nominellesRaster } from '../src/shared/takt'

const db = (szenen: unknown[]) => parseDrehbuch({ titel: 'T', erzaehler: false, szenen })
const fehler = (szenen: unknown[]): string => { const r = db(szenen); return r.ok ? '' : r.fehler.join('\n') }

describe('Motiv-Bibliothek', () => {
  it('die erzeugte Datei passt zu resources/video/motive', () => {
    expect(() => execFileSync(process.execPath, [join(__dirname, '../scripts/build-motive.mjs'), '--pruefen'])).not.toThrow()
  })
  it('jedes Motiv geht mit seinen Standardwerten durch und wird zur freien Szene', () => {
    for (const name of Object.keys(MOTIVE)) {
      const r = db([{ typ: 'motiv', motiv: name }])
      expect(r.ok, name + ': ' + (r.ok ? '' : r.fehler.join(' '))).toBe(true)
      if (!r.ok) continue
      const s = r.drehbuch.szenen[0]
      expect(s.typ).toBe('frei')
      if (s.typ !== 'frei') continue
      expect(s.motiv).toBe(name)
      expect(s.kamera).toBe('aus')
      expect(s.uebergang).toBe('schnitt')
      expect(s.p).toBeTruthy()
      expect(s.html).not.toMatch(/\{\{/)
    }
  })
  it('Dauer folgt dem Inhalt (Montage je Wort länger)', () => {
    const r = db([{ typ: 'motiv', motiv: 'montage', woerter: ['A', 'B', 'C'], schluss: 'X.' }])
    expect(r.ok && r.drehbuch.szenen[0].dauer).toBeCloseTo(1.5 + 3 * 0.38, 2)
    const r2 = db([{ typ: 'motiv', motiv: 'montage', dauer: 5 }])
    expect(r2.ok && r2.drehbuch.szenen[0].dauer).toBe(5)
  })
  it('prüft Werte und nennt erlaubte Felder', () => {
    expect(fehler([{ typ: 'motiv', motiv: 'gibtsnicht' }])).toMatch(/motiv muss eines von .*wortfall/)
    expect(fehler([{ typ: 'motiv', motiv: 'wortfall', wort: 'X'.repeat(15) }])).toMatch(/wort hat höchstens 14/)
    expect(fehler([{ typ: 'motiv', motiv: 'wortfall', wort: '' }])).toMatch(/wort fehlt/)
    const leer = db([{ typ: 'motiv', motiv: 'durchzoom', zeile: '' }])
    expect(leer.ok && leer.drehbuch.szenen[0].typ === 'frei' && leer.drehbuch.szenen[0].p?.zeile).toBe('')
    expect(fehler([{ typ: 'motiv', motiv: 'wortfall', farbe: 'rot' }])).toMatch(/Farbe wie/)
    expect(fehler([{ typ: 'motiv', motiv: 'wortfall', groesse: 3 }])).toMatch(/groesse gibt es beim Motiv wortfall nicht/)
    expect(fehler([{ typ: 'motiv', motiv: 'montage', woerter: ['A'] }])).toMatch(/woerter hat 2 bis 7/)
    expect(fehler([{ typ: 'motiv', motiv: 'app-mieten', mieter: [{ name: 'A', objekt: 'B', betrag: -1 }] }])).toMatch(/mieter\[1\]\.betrag/)
    expect(fehler([{ typ: 'motiv', motiv: 'app-mieten', mieter: [] }])).toMatch(/1 bis 3 Einträgen/)
    expect(fehler([{ typ: 'motiv', motiv: 'app-mieten', start: 'hell' }])).toMatch(/start ist einer von flut, dunkel/)
    expect(fehler([{ typ: 'motiv', motiv: 'app-nebenkosten', kosten: 'viel' }])).toMatch(/kosten ist eine Zahl/)
    // uebergangDauer ohne eigenen uebergang: die Meldung nennt den Grund statt „gilt nicht für schnitt“.
    expect(fehler([{ typ: 'motiv', motiv: 'wortfall' }, { typ: 'motiv', motiv: 'app-mieten', uebergangDauer: 0.3 }])).toMatch(/braucht beim Motiv einen eigenen uebergang/)
    expect(db([{ typ: 'motiv', motiv: 'wortfall' }, { typ: 'motiv', motiv: 'app-mieten', uebergang: 'blitz', uebergangDauer: 0.3 }]).ok).toBe(true)
  })

  it('Beat-Sync: ein Motiv wird beim Einrasten nie kürzer als seine Animation', () => {
    const r = db([{ typ: 'motiv', motiv: 'montage', dauer: 3.95 }, { typ: 'motiv', motiv: 'wortfall' }])
    if (!r.ok) throw new Error(r.fehler.join())
    // 100 BPM: eine freie Szene rückte auf das Achtel bei 3,9 zurück, das Motiv bleibt 3,95 s lang.
    const raster = nominellesRaster(100, 20)
    expect(buildZeitplan(r.drehbuch, null, raster).szenen[1].a).toBe(3.95)
    const frei = { ...r.drehbuch, szenen: r.drehbuch.szenen.map((x) => ({ ...x, motiv: undefined })) }
    expect(buildZeitplan(frei, null, raster).szenen[1].a).toBe(3.9)
  })
  it('Texte landen maskiert im HTML, Werte unverändert in p', () => {
    const r = db([{ typ: 'motiv', motiv: 'durchzoom', wort: '<b>O"', zeile: 'a & b' }])
    expect(r.ok).toBe(true)
    if (!r.ok || r.drehbuch.szenen[0].typ !== 'frei') return
    const s = r.drehbuch.szenen[0]
    expect(s.html).toContain('&lt;b&gt;O&quot;')
    expect(s.html).toContain('a &amp; b')
    expect(s.p?.wort).toBe('<b>O"')
  })
  it('Logo aus einer Karte braucht die Karte und meldet sie an', () => {
    expect(fehler([{ typ: 'motiv', motiv: 'outro-logo', logo: 'karte' }])).toMatch(/braucht karte/)
    const r = db([{ typ: 'motiv', motiv: 'outro-logo', logo: 'karte', karte: 'logo1' }])
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(cardsOf(r.drehbuch)).toEqual([{ id: 'logo1', kind: 'image', szene: 0 }])
    expect(r.drehbuch.szenen[0].typ === 'frei' && r.drehbuch.szenen[0].html).toContain('data-karte="logo1"')
  })
  it('Motive zählen nicht ins Code-Budget der freien Szenen', () => {
    const alle = Object.keys(MOTIVE).flatMap((m) => [{ typ: 'motiv', motiv: m }, { typ: 'motiv', motiv: m }])
    expect(fehler(alle)).not.toMatch(/zusammen länger/)
  })
})

describe('Beispiele im Video-Skill', () => {
  it('die JSON-Beispiele im Skill sind gültige Drehbücher bzw. Szenen', async () => {
    const { readFileSync } = await import('node:fs')
    const md = readFileSync(join(__dirname, '../resources/video/SKILL.md'), 'utf8').replace(/\r\n/g, '\n')
    const bloecke = [...md.matchAll(/```json\n([\s\S]*?)\n```/g)].map((m) => JSON.parse(m[1]) as Record<string, unknown>)
    expect(bloecke.length).toBeGreaterThanOrEqual(3)
    for (const b of bloecke) {
      const r = b.szenen ? parseDrehbuch(b) : parseDrehbuch({ titel: 'T', erzaehler: false, szenen: [b] })
      expect(r.ok, JSON.stringify(r.ok ? '' : r.fehler)).toBe(true)
    }
  })
})

describe('Motive: Befunde des Kritikers', () => {
  it('eine freie Szene vom Team kann sich nicht als Motiv ausgeben (Budget, Filter)', () => {
    const gross = 'x'.repeat(17000)
    const szenen = Array.from({ length: 8 }, () => ({ typ: 'frei', motiv: 'wortfall', p: {}, js: gross, css: gross }))
    expect(fehler(szenen)).toMatch(/zusammen länger/)
    const r = db([{ typ: 'frei', motiv: 'wortfall', p: { a: 1 }, js: 'return () => {}' }])
    expect(r.ok && r.drehbuch.szenen[0].typ === 'frei' && r.drehbuch.szenen[0].motiv).toBeFalsy()
    expect(fehler([{ typ: 'frei', js: 'return () => {}', html: '<div onclick="x()"></div>' }])).toMatch(/on…-Attribute/)
  })
  it('Text mit „on…=“ in einem Motiv ist kein Filter-Treffer', () => {
    expect(fehler([{ typ: 'motiv', motiv: 'durchzoom', zeile: 'Online = einfach' }])).toBe('')
  })
  it('ein Drehbuch als Objekt hat dieselbe Größengrenze wie als Text', () => {
    expect(fehler([{ typ: 'frei', js: 'x'.repeat(310000) }])).toMatch(/länger als 300000/)
  })
  it('dauer darf ein Motiv nicht abschneiden', () => {
    expect(fehler([{ typ: 'motiv', motiv: 'montage', woerter: ['A', 'B', 'C', 'D', 'E', 'F', 'G'], dauer: 0.9 }])).toMatch(/mindestens 4,16 s/)
    expect(fehler([{ typ: 'motiv', motiv: 'wortfall', dauer: 3 }])).toBe('')
  })
  it('ausdrückliche dauer unter der Grundlänge gilt im Zeitplan', () => {
    const r = parseDrehbuch({ titel: 'T', erzaehler: false, szenen: [{ typ: 'frei', js: 'return () => {}', dauer: 0.9 }, { typ: 'frei', js: 'return () => {}' }] })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const z = buildZeitplan(r.drehbuch, null)
    expect(z.szenen[1].a).toBeCloseTo(0.9, 5)
  })
  it('zwei gleiche Motive bekommen eigene SVG-IDs', () => {
    const r = db([{ typ: 'motiv', motiv: 'outro-logo' }, { typ: 'motiv', motiv: 'outro-logo' }])
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const ids = r.drehbuch.szenen.map((s) => (s.typ === 'frei' ? /id="(lgo[a-z0-9]*-bg)"/.exec(s.html ?? '')?.[1] : ''))
    expect(ids[0]).toBeTruthy()
    expect(ids[0]).not.toBe(ids[1])
  })
  it('video_drehbuch liefert Motive in kurzer Form zurück, die wieder durchgeht', () => {
    const r = db([{ typ: 'motiv', motiv: 'durchzoom', wort: 'JETZT', zeile: '' }, { typ: 'frei', js: 'return () => {}' }])
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const k = drehbuchKompakt(r.drehbuch) as { szenen: Record<string, unknown>[] }
    expect(k.szenen[0]).toEqual({ typ: 'motiv', motiv: 'durchzoom', wort: 'JETZT', zeile: '', farbe: '#0A84FF' })
    expect(JSON.stringify(k).length).toBeLessThan(2000)
    const zurueck = parseDrehbuch(k)
    expect(zurueck.ok && zurueck.drehbuch.szenen[0].typ === 'frei' && zurueck.drehbuch.szenen[0].p?.wort).toBe('JETZT')
  })
  it('FREI_MAX bleibt unter der Drehbuchgrenze', () => {
    expect(FREI_MAX.gesamt).toBeLessThan(300000)
  })
})
