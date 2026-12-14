import { describe, expect, it } from 'vitest'
import { ERZAEHLER_REGEL, erzaehlerFluss, erzaehlerMaengel, vorleseAnteil } from '../src/shared/erzaehler'
import { erzaehlerHinweise, parseDrehbuch } from '../src/shared/video'
import { bewertungPrompt, erzaehlerGrenze, KRITERIEN, parseBewertung } from '../src/shared/videoBewertung'
import { voraussetzungenPruefen } from '../src/main/voraussetzungen'
import { RUECKSCHAU_ERSETZT, RUECKSCHAU_MERKSAETZE } from '../src/main/merksaetze'
import { executorSystem } from '../src/main/prompts'
import { TEAMS } from '../src/shared/types'

describe('Erzähler erzählt, er liest nicht vor', () => {
  it('Aufzählungen werden erkannt', () => {
    for (const t of ['Punkt 1: Miete prüfen.', 'Erstens prüfst du die Frist.', 'Schritt zwei ist die Abrechnung.', 'Satz 3 sagt alles.', 'Tipp Nummer 2: früh anfangen.', '1. Belege sammeln'])
      expect(erzaehlerMaengel(t), t).toHaveLength(1)
  })

  it('Selbstbezug und Zitate werden erkannt', () => {
    expect(erzaehlerMaengel('Wie du hier siehst, ist alles grün.')[0]).toContain('kommentiert das Video')
    expect(erzaehlerMaengel('In diesem Video zeige ich dir drei Fehler.')[0]).toContain('kommentiert das Video')
    expect(erzaehlerMaengel('Der Mieter sagt: „Zu spät.“')[0]).toContain('Anführungszeichen')
  })

  it('Vorlesen des Bildtexts wird erkannt, Ergänzen nicht', () => {
    expect(vorleseAnteil('Belege abtippen? Das war einmal.', 'Belege abtippen? Das war einmal.')).toBe(1)
    expect(erzaehlerMaengel('Belege abtippen? Das war einmal.', 'Belege abtippen? Das war einmal.', 'Szene 1')[0]).toMatch(/^Szene 1: Der Erzähler liest den Bildtext vor/)
    expect(erzaehlerMaengel('Jeden Monat sitzt du da und tippst Zettel ab. Muss nicht sein.', 'Belege abtippen? Das war einmal.')).toEqual([])
  })

  it('natürliche Sätze bestehen', () => {
    for (const t of ['Kennst du das? Die Frist ist um, und die Abrechnung liegt noch im Schrank.', 'Und dann? Ein Foto, fertig.', 'Das Gute: Du musst nichts mehr abtippen.'])
      expect(erzaehlerMaengel(t), t).toEqual([])
  })

  it('gleicher Satzanfang in fast jeder Zeile klingt wie eine Liste', () => {
    expect(erzaehlerFluss(['Du prüfst die Miete.', 'Du siehst die Frist.', 'Du sparst Zeit.', 'Du bist fertig.'])).toHaveLength(1)
    expect(erzaehlerFluss(['Kennst du das?', 'Die Frist ist um.', 'Und dann?', 'Ein Foto, fertig.'])).toEqual([])
  })
})

const db = (sprecher: string, extra: Record<string, unknown> = {}): unknown => ({ titel: 'T', format: '9:16', szenen: [{ typ: 'aussage', text: 'Ein Foto statt Zettelwirtschaft.', sprecher }], ...extra })

describe('video_rendern: Erzähler-Mängel sind ein Hinweis, keine Sperre', () => {
  it('vorgelesen: angenommen, aber mit Hinweis je Szene', () => {
    const r = parseDrehbuch(db('Ein Foto statt Zettelwirtschaft.'))
    expect(r.ok).toBe(true)
    if (r.ok) expect(erzaehlerHinweise(r.drehbuch)[0]).toMatch(/^Szene 1, sprecher: Der Erzähler liest den Bildtext vor/)
  })
  it('erzählt: kein Hinweis', () => {
    const r = parseDrehbuch(db('Und der Schuhkarton mit den Belegen kann in Rente.'))
    expect(r.ok && erzaehlerHinweise(r.drehbuch)).toEqual([])
  })
  it('ohne Erzähler zählen die Sätze nur als Länge', () => {
    const r = parseDrehbuch(db('Ein Foto statt Zettelwirtschaft.', { erzaehler: false }))
    expect(r.ok && erzaehlerHinweise(r.drehbuch)).toEqual([])
  })
})

const antwort = (erzaehler: unknown): string => JSON.stringify({ gesamt: 8, kriterien: KRITERIEN.map((k) => ({ name: k.name, note: 8, vergleich: 'gleich', beleg: 'ok' })), aenderungen: [], urteil: 'fertig', bibliothek: { suchbegriffe: [], konten: [] }, gut: 'ok', erzaehler })

describe('Kritiker prüft den Erzähler', () => {
  it('bekommt den Sprechtext und die Regeln', () => {
    const p = bewertungPrompt({ blaetter: [], dauer: 15, hochformat: true, vergleich: [], runde: 1, erzaehler: 'Punkt 1: Miete.' })
    expect(p).toContain('Punkt 1: Miete.')
    expect(p).toContain(ERZAEHLER_REGEL.split('\n')[0])
    expect(bewertungPrompt({ blaetter: [], dauer: 15, hochformat: true, vergleich: [], runde: 1 })).not.toContain(ERZAEHLER_REGEL.split('\n')[0])
  })
  it('vorgelesen heißt nachbessern, mit Änderung vorn', () => {
    const b = parseBewertung(antwort({ natuerlich: false, maengel: ['Liest „Satz 1“ vor.'] }))!
    expect(b.urteil).toBe('nachbessern')
    expect(b.aenderungen[0].was).toContain('Erzähler neu schreiben: Liest „Satz 1“ vor.')
    expect(erzaehlerGrenze(b)[0]).toContain('erklärt das Thema nicht')
  })
  it('natürlich: fertig, keine Sperre', () => {
    const b = parseBewertung(antwort({ natuerlich: true, maengel: [] }))!
    expect(b.urteil).toBe('fertig')
    expect(erzaehlerGrenze(b)).toEqual([])
    expect(erzaehlerGrenze(b, ['Kennst du das?', 'Ein Foto, fertig.'])).toEqual([])
  })
  it('eingesprochene Zeilen mit Aufzählung sperren auch ohne Kritiker', () => {
    expect(erzaehlerGrenze(undefined, ['Erstens: die Frist.'])[0]).toContain('Sprechzeile 1')
  })
})

describe('Brief, Regeln, Merksatz', () => {
  it('Marketing und Content bekommen die Erzähler-Regel, andere nicht', () => {
    const team = (id: string) => TEAMS.find((t) => t.id === id)!
    expect(executorSystem(team('marketing'), '/v', [])).toContain(ERZAEHLER_REGEL)
    expect(executorSystem(team('content'), '/v', [])).toContain(ERZAEHLER_REGEL)
    expect(executorSystem(team('coding'), '/v', [])).not.toContain(ERZAEHLER_REGEL)
  })
  it('Voraussetzungs-Check prüft auch die Erzählweise', async () => {
    const p = await voraussetzungenPruefen({ sprechtext: 'Punkt 1: Die Frist. Punkt 2: Die Belege.' }, { key: null, standardStimme: 'JBFqnCBsd6RMkjVDRZzb', ffmpeg: true, fetch: async () => ({ ok: false, status: 404, json: async () => ({}), text: async () => '' }) })
    expect(p.punkte.find((x) => x.punkt === 'Erzählweise')).toMatchObject({ ok: false })
  })
  it('der missverständliche Merksatz ist ersetzt', () => {
    expect(RUECKSCHAU_MERKSAETZE.some((m) => /aus dem gerenderten Video ableiten/.test(m.regel))).toBe(false)
    expect(Object.values(RUECKSCHAU_ERSETZT)[0]).toContain('nie die Animation beschreiben')
    expect(RUECKSCHAU_MERKSAETZE.some((m) => m.regel === Object.values(RUECKSCHAU_ERSETZT)[0])).toBe(true)
  })
})
