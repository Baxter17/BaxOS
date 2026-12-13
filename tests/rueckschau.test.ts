import { describe, expect, it } from 'vitest'
import { mkdtempSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { MEHRSTIMMIG, stimmenMixMangel, ZeilenStimmen } from '../src/main/stimmen'
import { auftragFreiFuerErzaehler, ERZAEHLER, guthabenLesen, PRUEFUNG_GILT_MS, pruefungText, sprechdauer, voraussetzungenPruefen, type VoraussetzungsDeps } from '../src/main/voraussetzungen'
import { applyTask, emptyStand, items, ohneUeberholte, section, WENDE, type StandMeta, type StandUpdate } from '../src/shared/chatStand'
import { Merksaetze, merksaetzeLesen, RUECKSCHAU_MERKSAETZE, RUECKSCHAU_QUELLE } from '../src/main/merksaetze'
import { HANDOVER_CONSOLIDATOR_RULES } from '../src/main/handoverPrompts'
import { STIMMEN_RULE } from '../src/main/prompts'

const GEORGE = 'JBFqnCBsd6RMkjVDRZzb'
const SARAH = 'I592VybgtSQDGgm2P1db'
const tmp = (): string => mkdtempSync(join(tmpdir(), 'rueckschau-'))

describe('Stimme je Sprechzeile statt Mittelwert', () => {
  it('erkennt eine Zeile mit anderer Stimme im selben Ordner', () => {
    const dir = tmp()
    const z = new ZeilenStimmen(join(dir, 'zeilen.json'))
    const ordner = join(dir, 'public')
    const datei = (n: string): string => join(ordner, `${n}.mp3`)
    const gibt = new ZeilenStimmen(join(dir, 'zeilen.json'), () => true)
    gibt.merken(datei('s1'), GEORGE)
    gibt.merken(datei('s2'), GEORGE)
    gibt.merken(datei('s4b'), SARAH)
    expect(gibt.stimmeIn(ordner)).toBe(GEORGE)
    const g = gibt.gruppen(ordner)
    expect(g.map((x) => x.voice)).toEqual([GEORGE, SARAH])
    const m = stimmenMixMangel([{ gruppen: g, name: (d) => d.slice(ordner.length + 1) }], 'Mach das Advents-Reel mit Erzähler')
    expect(m).toHaveLength(1)
    expect(m[0]).toContain('s4b.mp3 (I592VybgtSQDGgm2P1db)')
    expect(m[0]).toContain(`stimme ${GEORGE}`)
    // Neu eingesprochen: dieselbe Datei gilt mit der neuen Stimme, der Mix ist weg.
    gibt.merken(datei('s4b'), GEORGE)
    expect(gibt.gruppen(ordner)).toHaveLength(1)
    expect(stimmenMixMangel([{ gruppen: gibt.gruppen(ordner), name: (d) => d }], '')).toEqual([])
    // Ohne Datei auf der Platte zählt eine Zeile nicht (gelöscht).
    z.merken(datei('weg'), SARAH)
    expect(z.gruppen(ordner)).toEqual([])
  })

  it('ein gewünschter Dialog mit zwei Stimmen ist kein Fehler', () => {
    expect(MEHRSTIMMIG.test('Ein Dialog zwischen Mieter und Vermieter')).toBe(true)
    expect(MEHRSTIMMIG.test('Reel mit Erzähler')).toBe(false)
    const g = [{ voice: GEORGE, dateien: ['a'] }, { voice: SARAH, dateien: ['b'] }]
    expect(stimmenMixMangel([{ gruppen: g, name: (d) => d }], 'Gespräch mit zwei Stimmen')).toEqual([])
  })

  it('Regel für Marketing und Content: je Zeile prüfen, gemessen ist nicht gehört', () => {
    expect(STIMMEN_RULE).toContain('Prüf Ton je Zeile, nie nur im Schnitt')
    expect(STIMMEN_RULE).toContain('„gemessen, nicht gehört“')
    expect(STIMMEN_RULE).toContain('voraussetzungen_pruefen')
  })
})

type Antwort = { ok: boolean; status: number; body: unknown }
const fetchVon = (r: Record<string, Antwort>): VoraussetzungsDeps['fetch'] => async (url) => {
  const a = Object.entries(r).find(([k]) => url.endsWith(k))?.[1] ?? { ok: false, status: 404, body: {} }
  return { ok: a.ok, status: a.status, json: async () => a.body, text: async () => JSON.stringify(a.body) }
}
const STIMMEN = { ok: true, status: 200, body: { voices: [{ voice_id: GEORGE, name: 'George', labels: { gender: 'male' } }] } }
const ABO = (count: number, limit = 100000): Antwort => ({ ok: true, status: 200, body: { character_count: count, character_limit: limit } })

describe('Voraussetzungs-Check vor dem Brief', () => {
  it('alles da: Schlüssel, Stimme, Guthaben, ffmpeg, Text passt', async () => {
    const p = await voraussetzungenPruefen({ stimme: GEORGE, sprechtext: 'Wer zu spät kommt, zahlt drauf. Das passiert jedes Jahr wieder.', dauer: 10 }, { key: 'k', standardStimme: SARAH, ffmpeg: true, fetch: fetchVon({ '/v1/voices': STIMMEN, '/v1/user/subscription': ABO(1000) }) })
    expect(p.ok).toBe(true)
    expect(p.punkte.map((x) => x.punkt)).toEqual(['Schlüssel', 'Stimme', 'Guthaben', 'Render-Weg', 'Sprechlänge', 'Erzählweise'])
    const t = pruefungText(p)
    expect(t).toMatch(/^VORAUSSETZUNGEN \(von BaxOS geprüft, .*\): alles da\./)
    expect(t).toContain('✓ Stimme: George')
    expect(t).toContain('Geschätzt, nicht gemessen.')
  })

  it('ohne Schlüssel fehlt alles mit Stimme', async () => {
    const p = await voraussetzungenPruefen({}, { key: null, standardStimme: SARAH, ffmpeg: true, fetch: fetchVon({}) })
    expect(p.ok).toBe(false)
    expect(p.punkte[0]).toMatchObject({ punkt: 'Schlüssel', ok: false })
    expect(p.punkte[1]).toMatchObject({ punkt: 'Stimme', ok: false })
  })

  it('Stimme nicht im Konto, Guthaben leer, Text zu lang', async () => {
    const text = Array.from({ length: 100 }, () => 'Wort').join(' ')
    const p = await voraussetzungenPruefen({ stimme: SARAH, sprechtext: text, dauer: 29 }, { key: 'k', standardStimme: GEORGE, ffmpeg: true, fetch: fetchVon({ '/v1/voices': STIMMEN, '/v1/user/subscription': ABO(99900) }) })
    expect(p.ok).toBe(false)
    const by = Object.fromEntries(p.punkte.map((x) => [x.punkt, x]))
    expect(by.Stimme).toMatchObject({ ok: false })
    expect(by.Guthaben).toMatchObject({ ok: false })
    expect(by['Sprechlänge'].ok).toBe(false)
    expect(by['Sprechlänge'].text).toContain('40 s Sprache für 29 s Platz')
  })

  it('Guthaben nicht lesbar ist ein Hinweis, kein Hindernis', async () => {
    const p = await voraussetzungenPruefen({ stimme: GEORGE, weg: 'remotion' }, { key: 'k', standardStimme: GEORGE, ffmpeg: false, fetch: fetchVon({ '/v1/voices': STIMMEN, '/v1/user/subscription': { ok: false, status: 401, body: {} } }) })
    expect(p.ok).toBe(true)
    expect(p.punkte.find((x) => x.punkt === 'Guthaben')).toMatchObject({ ok: null })
    expect(pruefungText(p)).toContain('? Guthaben')
  })

  it('Hilfen: Sprechdauer, Guthaben, Erzähler-Erkennung', () => {
    expect(sprechdauer('eins zwei drei vier fünf')).toBe(2)
    expect(guthabenLesen({ character_count: 10, character_limit: 100 })).toEqual({ rest: 90, limit: 100 })
    expect(guthabenLesen({})).toBeNull()
    expect(ERZAEHLER.test('Reel mit Erzählerstimme')).toBe(true)
    expect(ERZAEHLER.test('Sprechtext für Szene 3')).toBe(true)
    expect(ERZAEHLER.test('Wir bestimmen die Farben')).toBe(false)
  })

  it('Auftrag an Content mit Erzähler geht erst nach der Prüfung raus', async () => {
    const jetzt = Date.parse('2026-12-11T20:00:00Z')
    const gut = { ok: true, at: '2026-12-11T19:00:00Z', punkte: [] }
    const schlecht = { ok: false, at: '2026-12-11T19:00:00Z', punkte: [{ punkt: 'Stimme', ok: false, text: 'fehlt' }] }
    expect(auftragFreiFuerErzaehler({ ziel: 'design', text: 'Erzähler', jetzt })).toBeNull()
    expect(auftragFreiFuerErzaehler({ ziel: 'content', text: 'Schneide das Reel kürzer', jetzt })).toBeNull()
    expect(auftragFreiFuerErzaehler({ ziel: 'content', text: 'Reel mit Erzähler', jetzt })).toContain('voraussetzungen_pruefen')
    expect(auftragFreiFuerErzaehler({ ziel: 'content', text: 'Reel mit Erzähler', pruefung: gut, jetzt })).toBeNull()
    expect(auftragFreiFuerErzaehler({ ziel: 'content', text: 'Reel mit Erzähler', pruefung: gut, jetzt: jetzt + PRUEFUNG_GILT_MS })).toContain('voraussetzungen_pruefen')
    expect(auftragFreiFuerErzaehler({ ziel: 'content', text: 'Reel mit Erzähler, keine Ersatz-Idee', pruefung: schlecht, jetzt })).toContain('Plan B')
    expect(auftragFreiFuerErzaehler({ ziel: 'content', text: 'Reel mit Erzähler. Plan B: George', pruefung: schlecht, jetzt })).toBeNull()
  })
})

const META: StandMeta = { team: 'marketing', chatId: 'chat-abc-1234', title: 'Advents-Reel', date: '2026-12-11', todoLink: 'chats/advent-1234/TODO' }
const upd = (p: Partial<StandUpdate> = {}): StandUpdate => ({ date: '2026-12-11', task: 'Nimm doch George', status: 'freigegeben', done: [], open: [], outputs: [], skills: [], handoffs: [], ...p })

describe('Stand-Datei bleibt aktuell', () => {
  it('überholte Entscheidungen fallen weg und liegen im Verlauf', () => {
    let doc = applyTask(emptyStand(META), upd({ entscheidungen: ['Erzähler weiblich, Stimme I592VybgtSQDGgm2P1db, keine Ersatzstimme'] }), new Set()).doc
    const r = applyTask(doc, upd({ entscheidungen: ['Erzähler George (JBFqnCBsd6RMkjVDRZzb, männlich)'], ueberholt: ['Erzähler weiblich, Stimme I592VybgtSQDGgm2P1db, keine Ersatzstimme'] }), new Set())
    doc = r.doc
    const dec = items(section(doc, 'entscheidungen'))
    expect(dec).toHaveLength(1)
    expect(dec[0]).toContain('George')
    expect(r.moved).toContainEqual({ key: 'entscheidungen', items: ['2026-12-11: Erzähler weiblich, Stimme I592VybgtSQDGgm2P1db, keine Ersatzstimme'] })
  })

  it('von Thomas geänderte Abschnitte bleiben unangetastet', () => {
    const doc = applyTask(emptyStand(META), upd({ entscheidungen: ['Erzähler weiblich, Stimme I592'] }), new Set()).doc
    const r = applyTask(doc, upd({ ueberholt: ['Erzähler weiblich, Stimme I592'] }), new Set(['entscheidungen']))
    expect(items(section(r.doc, 'entscheidungen'))).toHaveLength(1)
  })

  it('nur passende Punkte, zu kurze Angaben treffen nichts', () => {
    expect(ohneUeberholte(['2026-12-10: Stimme weiblich', 'Swing-Musik'], ['Stimme weiblich'])).toEqual({ bleibt: ['Swing-Musik'], weg: ['2026-12-10: Stimme weiblich'] })
    expect(ohneUeberholte(['Stimme weiblich'], ['weib'])).toEqual({ bleibt: ['Stimme weiblich'], weg: [] })
  })

  it('eine Wende lässt den Gedächtnis-Pfleger laufen, der Prompt kennt chat.ueberholt', () => {
    expect(WENDE.test('Nimm doch einen Erzähler')).toBe(true)
    expect(WENDE.test('Stell die Stimme auf eine andere um')).toBe(true)
    expect(WENDE.test('Mach das Reel fertig')).toBe(false)
    expect(HANDOVER_CONSOLIDATOR_RULES).toContain('"ueberholt": string[]')
  })
})

describe('Marketings Rückschau als erste Merksätze', () => {
  it('alle Lehren sind gültige Merksätze für Marketing oder Content', () => {
    expect(RUECKSCHAU_MERKSAETZE.length).toBeGreaterThanOrEqual(8)
    for (const r of RUECKSCHAU_MERKSAETZE) {
      expect(merksaetzeLesen([{ stichwort: r.stichwort, regel: r.regel }])).toHaveLength(1)
      for (const t of r.teams) expect(['marketing', 'content']).toContain(t)
    }
  })

  it('angelegt mit Quelle, ein zweites Mal nicht doppelt', () => {
    const m = new Merksaetze(join(tmp(), 'm.json'))
    const anlegen = (): number => {
      let n = 0
      for (const r of RUECKSCHAU_MERKSAETZE) for (const t of r.teams) if (m.merken(t, { stichwort: r.stichwort, regel: r.regel }, RUECKSCHAU_QUELLE)) n++
      return n
    }
    const n = anlegen()
    expect(n).toBe(RUECKSCHAU_MERKSAETZE.reduce((a, r) => a + r.teams.length, 0))
    expect(anlegen()).toBe(0)
    expect(m.fuer('content').some((x) => /Safe-Zone/.test(x.regel))).toBe(true)
    expect(m.fuer('marketing').some((x) => /voraussetzungen_pruefen/.test(x.regel))).toBe(true)
  })
})
