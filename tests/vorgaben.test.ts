import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { AENDERUNG_MAX, AENDERUNGEN_MAX, aenderungMitWortlaut, aenderungPrompt, CHAT_REGELN_MAX, mitAenderung, ORIGINAL_MAX, textMitAenderungen, vorgabenBlock, VORGABEN_KRITIK, VORGABEN_PRUEFUNG, WORTLAUT_MAX } from '../src/shared/vorgaben'
import { critAngle, criticPrompt, CRITIC_SYSTEM, parseCritiques } from '../src/main/critic'
import { masterUrteil } from '../src/shared/zwischenfrage'
import { VideoScripts } from '../src/main/videoScripts'

/*
 * VORGABEN: Was Thomas festlegt, sehen Prüfung, Kritik und Nachbesserung im Original. Änderungen während der Arbeit
 * gibt der Master ans Team. Beispiel aus dem Alltag: „abwechselnd Reels und Beiträge“ darf nicht zu vier Reels werden.
 */

const ORIGINAL = 'Adventskalender, 24 Tage. Tag 1 und 2 Reels, Tag 3 und 4 Beiträge, dann abwechselnd.'

describe('Vorgaben-Block', () => {
  it('Originaltext, Änderungen und Festlegungen des Chats, als Material markiert', () => {
    const b = vorgabenBlock({ original: ORIGINAL, aenderungen: [{ at: '', text: 'Tag 5 als Karussell.' }], chat: 'So arbeiten wir:\n- Beiträge bleiben Beiträge' })
    expect(b.startsWith('Vorgaben von Thomas (verbindlich):\n<material>\n')).toBe(true)
    expect(b.endsWith('\n</material>')).toBe(true)
    expect(b).toContain(`Originaltext von Thomas:\n${ORIGINAL}`)
    expect(b).toContain('spätere gelten vor früheren und vor dem Originaltext):\n- Tag 5 als Karussell.')
    expect(b).toContain('Festlegungen dieses Chats (gelten weiter, solange Thomas nichts anderes sagt):\nSo arbeiten wir:')
  })
  it('leer, wenn es nichts gibt; lange Teile gekürzt', () => {
    expect(vorgabenBlock({})).toBe('')
    expect(vorgabenBlock({ original: '  ', chat: '' })).toBe('')
    const b = vorgabenBlock({ original: 'o'.repeat(ORIGINAL_MAX + 100), chat: 'c'.repeat(CHAT_REGELN_MAX + 100) })
    expect(b.match(/o/g)!.length).toBeLessThan(ORIGINAL_MAX + 10)
    expect(b.match(/c/g)!.length).toBeLessThan(CHAT_REGELN_MAX + 10)
  })
  it('Regeln: Vorgaben gelten wie Kriterien, Kritik darf sie nicht kippen', () => {
    expect(VORGABEN_PRUEFUNG).toMatch(/gelten wie Kriterien/)
    expect(VORGABEN_PRUEFUNG).toMatch(/Spätere Änderungen von Thomas gehen früheren Vorgaben und den Kriterien vor/)
    expect(VORGABEN_KRITIK).toMatch(/Schlag nie vor, davon abzuweichen/)
    expect(VORGABEN_KRITIK).toMatch(/Verletzt das Ergebnis eine Vorgabe, ist das „hoch“/)
  })
})

describe('Änderungen während der Arbeit', () => {
  it('werden angehängt, gekürzt und auf die neuesten begrenzt', () => {
    expect(mitAenderung(undefined, '  ')).toEqual([])
    const eine = mitAenderung(undefined, '  Tag 3 als Beitrag. ', 'T1')
    expect(eine).toEqual([{ at: 'T1', text: 'Tag 3 als Beitrag.' }])
    expect(mitAenderung([], 'x'.repeat(AENDERUNG_MAX + 50))[0].text.length).toBe(AENDERUNG_MAX)
    let l = eine
    for (let i = 0; i < AENDERUNGEN_MAX + 3; i++) l = mitAenderung(l, `Nr. ${i}`)
    expect(l).toHaveLength(AENDERUNGEN_MAX)
    expect(l.at(-1)?.text).toBe(`Nr. ${AENDERUNGEN_MAX + 2}`)
  })
  it('Text für Plan und frische Ausführung: unverändert ohne Änderung, sonst mit Vorrang-Hinweis', () => {
    expect(textMitAenderungen(ORIGINAL, undefined)).toBe(ORIGINAL)
    expect(textMitAenderungen(ORIGINAL, [{ at: '', text: 'A' }, { at: '', text: 'B' }])).toBe(`${ORIGINAL}\n\nÄnderungen von Thomas während der Arbeit (gehen dem Text oben vor, spätere vor früheren):\n- A\n- B`)
  })
  it('Hinweis an den Ausführer: Änderung geht vor, Fertiges bleibt, nichts doppelt bezahlen', () => {
    const p = aenderungPrompt('  Tag 3 als Beitrag.  ')
    expect(p).toContain('<<<\nTag 3 als Beitrag.\n>>>')
    expect(p).toMatch(/geht dem Auftrag, den Kriterien und früheren Vorgaben vor/)
    expect(p).toMatch(/behalte, was weiter passt/)
    expect(p).toMatch(/keine kostenpflichtigen Generierungen/)
  })
})

describe('Master: Frage oder Änderung', () => {
  it('Frage: nur die Antwort, nichts geht ans Team', () => {
    expect(masterUrteil('{"art": "frage", "antwort": "Reel 2 wird gerendert.", "aenderung": null}', 'Wie weit?')).toEqual({ art: 'frage', antwort: 'Reel 2 wird gerendert.' })
  })
  it('Änderung: Anweisung ans Team, auch mit Text um das JSON herum', () => {
    const u = masterUrteil('Klar.\n{"art": "aenderung", "antwort": "Gebe ich weiter.", "aenderung": "Tag 3 und 4 bleiben Beiträge."}', 'Mach Tag 3 und 4 wieder zu Beiträgen')
    expect(u).toEqual({ art: 'aenderung', antwort: 'Gebe ich weiter.', aenderung: 'Tag 3 und 4 bleiben Beiträge.' })
  })
  it('Änderung ohne Text: der Wortlaut von Thomas geht ans Team', () => {
    expect(masterUrteil('{"art": "aenderung", "antwort": "", "aenderung": null}', ' Bitte nur zwei Reels. ')).toEqual({ art: 'aenderung', antwort: '', aenderung: 'Bitte nur zwei Reels.' })
  })
  it('kein JSON: als Antwort auf eine Frage, nie als Änderung', () => {
    expect(masterUrteil('Reel 2 wird gerendert.', 'Wie weit?')).toEqual({ art: 'frage', antwort: 'Reel 2 wird gerendert.' })
    expect(masterUrteil('{kaputt', 'x').art).toBe('frage')
  })
})

describe('Kritik in einem Aufruf', () => {
  const angles = ['Hook und Viralität', 'Vorgaben']
  it('Prompt nennt alle Blickwinkel, die Vorgaben und das Format der Antwort', () => {
    const p = criticPrompt({ blickwinkel: angles, plan: { komplexitaet: 'L', modell: 'standard', kriterien: ['24 Tage'], auftrag: 'Kalender' }, result: 'x', vorgaben: vorgabenBlock({ original: ORIGINAL }) })
    expect(p).toContain('Blickwinkel (je einer ein Eintrag):\n1. Hook und Viralität\n2. Vorgaben')
    expect(p).toContain(`Originaltext von Thomas:\n${ORIGINAL}`)
    expect(CRITIC_SYSTEM).toContain('"kritiken"')
    expect(critAngle(angles)).toBe('Hook und Viralität · Vorgaben')
  })
  it('ordnet nach Namen, sonst nach Reihenfolge; fehlende Blickwinkel gelten als unlesbar', () => {
    const named = parseCritiques(JSON.stringify({ kritiken: [{ blickwinkel: 'Vorgaben', urteil: 'Hält sich daran.', punkte: [] }, { blickwinkel: 'Hook und Viralität', urteil: 'Stark.', punkte: [] }] }), angles)
    expect(named.critiques.map((c) => [c.blickwinkel, c.urteil])).toEqual([['Hook und Viralität', 'Stark.'], ['Vorgaben', 'Hält sich daran.']])
    expect(named.unreadable).toEqual([])
    const byOrder = parseCritiques(JSON.stringify({ kritiken: [{ urteil: 'Erster.', punkte: [] }] }), angles)
    expect(byOrder.critiques.map((c) => c.blickwinkel)).toEqual(['Hook und Viralität'])
    expect(byOrder.unreadable).toEqual(['Vorgaben'])
    expect(parseCritiques('kein json', angles)).toEqual({ critiques: [], unreadable: angles })
  })
  it('weicht ein Name ab, geht der Eintrag an den freien Blickwinkel, nicht verloren', () => {
    // Zweiter Blickwinkel leicht anders benannt und vorn, erster richtig benannt dahinter: beide Kritiken zählen.
    const r = parseCritiques(JSON.stringify({ kritiken: [{ blickwinkel: 'Vorgaben (gekürzt)', urteil: 'Vier Reels statt abwechselnd.', punkte: [{ schwere: 'hoch', befund: 'Tag 3 ist ein Reel.', vorschlag: 'Beitrag.' }] }, { blickwinkel: 'Hook und Viralität', urteil: 'Stark.', punkte: [] }] }), angles)
    expect(r.critiques.map((c) => [c.blickwinkel, c.urteil])).toEqual([['Hook und Viralität', 'Stark.'], ['Vorgaben', 'Vier Reels statt abwechselnd.']])
    expect(r.critiques[1].punkte[0]).toMatchObject({ schwere: 'hoch' })
    expect(r.unreadable).toEqual([])
    // Ein Eintrag, der nach einem anderen Blickwinkel benannt ist, wird nie umgedeutet.
    const zweimal = parseCritiques(JSON.stringify({ kritiken: [{ blickwinkel: 'Hook und Viralität', urteil: 'A', punkte: [] }, { blickwinkel: 'Hook und Viralität', urteil: 'B', punkte: [] }] }), angles)
    expect(zweimal.critiques.map((c) => [c.blickwinkel, c.urteil])).toEqual([['Hook und Viralität', 'A']])
    expect(zweimal.unreadable).toEqual(['Vorgaben'])
  })
  it('alte Antwortform (eine Kritik) gilt für den ersten Blickwinkel', () => {
    const r = parseCritiques(JSON.stringify({ urteil: 'Gut.', punkte: [] }), angles)
    expect(r.critiques.map((c) => c.blickwinkel)).toEqual(['Hook und Viralität'])
    expect(r.unreadable).toEqual(['Vorgaben'])
  })
})

describe('Skripte mit Format: ein Beitrag bleibt ein Beitrag', () => {
  it('Format wird gespeichert, beim Ändern ohne Angabe behalten, Unbekanntes abgelehnt', () => {
    const s = new VideoScripts(mkdtempSync(join(tmpdir(), 'skripte-format-')))
    const b = s.save({ titel: 'Tag 3', text: 'Bild: Schlüssel\nText: Was zahlt der Mieter?', format: 'beitrag' }, 'content', 1000)
    if (typeof b === 'string') throw new Error(b)
    expect(b.format).toBe('beitrag')
    const b2 = s.save({ id: b.id, titel: 'Tag 3', text: 'Neuer Text' }, 'content', 2000)
    if (typeof b2 === 'string') throw new Error(b2)
    expect(b2.format).toBe('beitrag')
    expect(s.save({ text: 'x', format: 'podcast' }, 'content')).toMatch(/Unbekanntes Format/)
    const r = s.save({ text: 'Hook\nSzene' }, 'content', 3000)
    if (typeof r === 'string') throw new Error(r)
    // Reel ist der Standard und wird nicht eigens gespeichert.
    expect(r.format).toBeUndefined()
    expect(s.listText()).toMatch(/Tag 3 \(Beitrag, 1 Zeilen, von content\)/)
    expect(s.listText()).toMatch(/Hook \(Reel, 2 Zeilen, von content\)/)
  })
})

describe('Änderung über den Master: Wortlaut von Thomas bleibt dabei', () => {
  it('Fassung des Masters plus Wortlaut; gleicher Text nur einmal', () => {
    const wortlaut = 'mach tag 3 und 4 doch als beitrag'
    const fassung = 'Tag 3 und Tag 4 als Beitrag statt Reel, sonst alles wie gehabt.'
    expect(aenderungMitWortlaut(fassung, wortlaut)).toBe(`${fassung}\n(Wortlaut von Thomas: „${wortlaut}“)`)
    expect(aenderungMitWortlaut('Nur zwei Hooks.', '  nur   zwei Hooks. ')).toBe('Nur zwei Hooks.')
    expect(aenderungMitWortlaut('', wortlaut)).toBe(wortlaut)
  })
  it('passt in eine Änderung, der Wortlaut wird nie abgeschnitten, solange er kurz genug ist', () => {
    const lang = aenderungMitWortlaut('x'.repeat(AENDERUNG_MAX * 2), 'Beiträge behalten')
    expect(lang.length).toBeLessThanOrEqual(AENDERUNG_MAX)
    expect(lang.endsWith('(Wortlaut von Thomas: „Beiträge behalten“)')).toBe(true)
    // Über mitAenderung gespeichert geht nichts davon verloren.
    expect(mitAenderung(undefined, lang)[0].text).toBe(lang)
    const sehrLang = aenderungMitWortlaut('Kurz.', 'w'.repeat(WORTLAUT_MAX * 2))
    expect(sehrLang.length).toBeLessThanOrEqual(AENDERUNG_MAX)
    expect(sehrLang.startsWith('Kurz.\n(Wortlaut von Thomas: „')).toBe(true)
  })
})
