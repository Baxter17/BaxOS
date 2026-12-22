import { readFileSync } from 'fs'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import { leerLeitplanken, leitplankenLesen, leitplankenPrompt, regelAendern, regelHinzu, type Leitplanken } from '../src/shared/leitplanken'
import { folgeAuftrag, serieFelder, vorschlagAuftrag, type Folge, type Serie } from '../src/shared/redaktion'
import { benchmarkAuswahl, BEWERTUNG_SYSTEM, bewertungKurz, bewertungPrompt, erzaehlerGrenze, KRITERIEN, messGrenzen, parseBewertung, type BewertungsEingabe, type Messwerte } from '../src/shared/videoBewertung'
import { passtZumTyp, typenAusTags, VIDEOTYP_IDS, VIDEOTYP_PLAN_RULE, VIDEOTYP_REGEL, VIDEOTYPEN, videotypBestimmen, videotypenLesen, videotypWunsch, videotypZeile } from '../src/shared/videotypen'
import { voraussetzungenPruefen, voraussetzungsEingabe } from '../src/main/voraussetzungen'

const brief = readFileSync(join(__dirname, '..', 'resources', 'marketing', 'video-brief', 'vorlage.md'), 'utf8')
const anleitung = readFileSync(join(__dirname, '..', 'resources', 'marketing', 'video-brief', 'videotypen.md'), 'utf8')

describe('Videotyp erkennen', () => {
  it('liest die Zeile im Brief, auch mit Markdown und Zusatz', () => {
    expect(videotypZeile('VIDEO-BRIEF · Miete\nVIDEOTYP: Story\nGRUND: Dialog wäre zu lang')).toBe('story')
    expect(videotypZeile('**VIDEOTYP:** Produkt-Animation (fließend)')).toBe('produkt')
    expect(videotypZeile('- Videotyp: Dialog, weil Humor eine Story schlägt')).toBe('dialog')
    expect(videotypZeile('Videotyp: „Wissen“')).toBe('wissen')
    expect(videotypZeile('Kein Typ genannt')).toBeUndefined()
  })
  it('die unausgefüllte Vorlage zählt nicht, die ausgefüllte schon', () => {
    expect(videotypZeile(brief)).toBeUndefined()
    expect(videotypZeile(brief.replace('<Produkt-Animation | Story | Dialog | Wissen>', 'Dialog'))).toBe('dialog')
  })
  it('erkennt klare Wünsche, aber keine Formate, Verneinungen oder Mischungen', () => {
    expect(videotypWunsch('Mach eine Mieterstory über Schimmel')).toBe('story')
    expect(videotypWunsch('Zwei Personen, die miteinander reden')).toBe('dialog')
    expect(videotypWunsch('Bitte ein Wissensvideo zur Kaution')).toBe('wissen')
    expect(videotypWunsch('Bau ein Story-Reel mit 15 s zum Launch')).toBeUndefined()
    expect(videotypWunsch('Poste das als Instagram Story')).toBeUndefined()
    expect(videotypWunsch('Reel zur Miete, aber keinen Dialog')).toBeUndefined()
    expect(videotypWunsch('Vermieterstory mit Dialog')).toBeUndefined()
  })
  it('Thomas geht vor dem Brief, der Brief vor dem erkannten Wunsch, Tutorials haben keinen Typ', () => {
    expect(videotypBestimmen({ auftrag: 'Videotyp: Dialog', brief: 'VIDEOTYP: Story' })).toBe('dialog')
    expect(videotypBestimmen({ auftrag: 'eine Vermieterstory', brief: 'VIDEOTYP: Wissen' })).toBe('wissen')
    expect(videotypBestimmen({ auftrag: 'eine Vermieterstory', brief: 'ohne Typ' })).toBe('story')
    expect(videotypBestimmen({ auftrag: 'eine Vermieterstory', brief: 'TUTORIAL (YOUTUBE)' })).toBeUndefined()
    expect(videotypBestimmen({ auftrag: 'Reel zum Launch' })).toBeUndefined()
  })
})

describe('Vergleichsvideos je Typ', () => {
  const k = (id: string, tags: string[], o: { kind?: string; url?: string } = {}): Parameters<typeof benchmarkAuswahl>[0][number] => ({ id, kind: 'video', tags, ...o })
  const karten = [k('alt', ['benchmark']), k('p', ['benchmark', 'produkt']), k('s', ['Benchmark', ' Story ']), k('d', ['benchmark', 'dialog']), k('ohne', ['story']), k('sd', ['benchmark', 'story', 'dialog'])]
  it('nimmt nur passende; Karten ohne Typ zählen zur Produkt-Animation', () => {
    expect(benchmarkAuswahl(karten, 'story').videos.sort()).toEqual(['s', 'sd'])
    expect(benchmarkAuswahl(karten, 'dialog').videos.sort()).toEqual(['d', 'sd'])
    expect(benchmarkAuswahl(karten, 'produkt').videos.sort()).toEqual(['alt', 'p'])
    expect(benchmarkAuswahl(karten, 'wissen').videos).toEqual([])
    expect(benchmarkAuswahl(karten).videos.sort()).toEqual(['alt', 'd', 'p', 's', 'sd'])
  })
  it('das Schlagwort darf an der Link-Karte hängen', () => {
    const l = [k('link', ['benchmark', 'story'], { kind: 'url', url: 'https://x/1' }), k('video', [], { url: 'https://x/1' })]
    expect(benchmarkAuswahl(l, 'story')).toEqual({ videos: ['video'], links: [] })
    expect(benchmarkAuswahl(l, 'produkt')).toEqual({ videos: [], links: [] })
  })
  it('Schlagwörter', () => {
    expect(typenAusTags(['STORY', 'x'])).toEqual(['story'])
    expect(passtZumTyp([], 'story')).toBe(false)
    expect(passtZumTyp([], undefined)).toBe(true)
  })
})

describe('Kritiker je Typ', () => {
  const e = (x: Partial<BewertungsEingabe> = {}): BewertungsEingabe => ({ blaetter: [{ datei: 'b1.jpg', von: 0, bis: 4, abstand: 0.5 }], dauer: 25, hochformat: true, vergleich: [], runde: 1, ...x })
  const ruhig: Messwerte = { schnitte: 1, abstand: 12, stillstand: 3, laengsterStillstand: 2.8, ton: -18, einstellungen: 8, streuung: 0.1, bewegung: Array(20).fill(0.03), kontrast: 0.05 }

  it('bekommt den Maßstab des Typs, ohne Typ bleibt der Auftrag wie bisher', () => {
    for (const t of VIDEOTYP_IDS) {
      const p = bewertungPrompt(e({ typ: t }))
      expect(p).toContain(`Videotyp: ${VIDEOTYPEN[t].name}.`)
      for (const [n, frage] of Object.entries(VIDEOTYPEN[t].massstab)) {
        expect(KRITERIEN.map((x) => x.name)).toContain(n)
        expect(p).toContain(frage)
      }
    }
    expect(bewertungPrompt(e())).not.toContain('Videotyp')
    expect(BEWERTUNG_SYSTEM).toContain('VIDEOTYP: Steht im Auftrag')
  })
  it('Dialog: zwei Stimmen reden, die Erzähler-Regeln gelten nicht', () => {
    const p = bewertungPrompt(e({ typ: 'dialog', erzaehler: 'Wie bitte?' }))
    expect(p).toContain('Gesprochener Text der Figuren')
    expect(p).toContain('Jede Antwort reagiert auf den Satz davor')
    expect(p).not.toContain('Nichts zitieren und sich nicht selbst kommentieren')
    expect(bewertungPrompt(e({ typ: 'story', erzaehler: 'Es klingelt.' }))).toContain('Gesprochener Text des Erzählers')
    const zeilen = ['Er sagte: „Erstens zahle ich nicht.“']
    expect(erzaehlerGrenze(undefined, zeilen)).toHaveLength(1)
    expect(erzaehlerGrenze(undefined, zeilen, 'dialog')).toEqual([])
    expect(erzaehlerGrenze({ erzaehler: { natuerlich: false, maengel: ['Zu steif.'] } }, zeilen, 'dialog')[0]).toContain('Dialog: Er klingt nicht wie ein echtes Gespräch (Zu steif.)')
  })
  it('Messgrenzen: ein ruhiger Dialog fällt nicht durch, dasselbe Video ohne Typ schon', () => {
    expect(messGrenzen(ruhig, 1, false, null)).toHaveLength(4)
    expect(messGrenzen(ruhig, 1, false, null, 'dialog')).toEqual([])
    expect(messGrenzen(ruhig, 1, false, null, 'wissen')).toEqual([])
    // Story misst sich am Schnitt anderer Storys, Produkt-Animation am Fluss.
    expect(messGrenzen(ruhig, 1, false, null, 'story')).toHaveLength(1)
    expect(messGrenzen(ruhig, 7, false, null, 'story')).toEqual([])
    expect(messGrenzen(ruhig, 1, false, null, 'produkt').map((x) => x.slice(0, 9))).toEqual(['Bis zu 2,', 'Jede Seku'])
    for (const t of VIDEOTYP_IDS) expect(messGrenzen({ ...ruhig, ton: null }, null, false, null, t)[0]).toContain('keine Tonspur')
    expect(messGrenzen({ ...ruhig, laengsterStillstand: 7 }, null, false, null, 'dialog')[0]).toContain('Bei Dialog sind höchstens 6 s erlaubt')
  })
  it('nennt Thomas den Typ und schickt einen steifen Dialog zurück', () => {
    const antwort = JSON.stringify({ gesamt: 8.5, kriterien: KRITERIEN.map((k) => ({ name: k.name, note: 8.5, vergleich: 'offen', beleg: 'x' })), aenderungen: [], urteil: 'fertig', bibliothek: {}, gut: '', erzaehler: { natuerlich: false, maengel: ['Satz 2 erklärt zu viel.'] } })
    const b = parseBewertung(antwort, 'dialog')!
    expect(b.urteil).toBe('nachbessern')
    expect(b.aenderungen[0].was).toBe('Dialog neu schreiben: Satz 2 erklärt zu viel.')
    expect(parseBewertung(antwort)!.aenderungen[0].was).toContain('Erzähler neu schreiben')
    expect(bewertungKurz(b, 1, [], { typ: 'dialog' })).toContain('Gemessen als Dialog.')
  })
})

describe('Leitplanken je Typ', () => {
  const l = (): Leitplanken => {
    let x = regelHinzu(leerLeitplanken(), 'Höchstens 2 harte Schnitte', 'r1', '2026-12-22') as Leitplanken
    x = regelHinzu(x, 'Kein Logo am Anfang', 'r2', '2026-12-22') as Leitplanken
    return regelAendern(x, 'r1', { typen: ['produkt'] }) as Leitplanken
  }
  it('eine Regel der Produkt-Animation erreicht den Kritiker einer Story nicht', () => {
    expect(leitplankenPrompt(l(), 'kritiker', 'story')).not.toContain('harte Schnitte')
    expect(leitplankenPrompt(l(), 'kritiker', 'story')).toContain('- Kein Logo am Anfang')
    expect(leitplankenPrompt(l(), 'kritiker', 'produkt')).toContain('- Höchstens 2 harte Schnitte')
  })
  it('Marketing sieht, für welchen Typ eine Regel gilt', () => {
    expect(leitplankenPrompt(l(), 'marketing')).toContain('- Nur bei Videotyp Produkt-Animation: Höchstens 2 harte Schnitte')
  })
  it('bleibt beim Speichern und Umschalten erhalten; leer, alle vier oder Unsinn heißt alle', () => {
    const x = regelAendern(l(), 'r1', { aktiv: false }) as Leitplanken
    expect(leitplankenLesen(JSON.parse(JSON.stringify(x))).regeln.find((r) => r.id === 'r1')).toMatchObject({ aktiv: false, typen: ['produkt'] })
    expect((regelAendern(l(), 'r1', { typen: [] }) as Leitplanken).regeln.find((r) => r.id === 'r1')).not.toHaveProperty('typen')
    expect(videotypenLesen([...VIDEOTYP_IDS])).toEqual([])
    expect(videotypenLesen(['quatsch', 'wissen', 'story'])).toEqual(['story', 'wissen'])
    // Regeln von vor den Videotypen gelten weiter für alle.
    expect(leitplankenPrompt(leitplankenLesen({ regeln: [{ id: 'a', text: 'Alt', aktiv: true, at: '' }] }), 'kritiker', 'dialog')).toContain('- Alt')
  })
})

describe('Redaktionsplan je Typ', () => {
  const basis = { name: 'Mieter und Vermieter', tage: [1], zeit: '18:00', start: '2027-01-04' }
  const serie = (typ?: unknown): Serie => ({ ...(serieFelder({ ...basis, videotyp: typ }) as Omit<Serie, 'id' | 'folgen' | 'at'>), id: 's1', folgen: [], at: '' })
  const folge = { id: 'f', nr: 1, thema: 'Nebenkosten', von: 'du', status: 'freigegeben' } as Folge
  it('der Typ der Serie steht so im Auftrag, dass Kritiker und Team ihn lesen', () => {
    const a = folgeAuftrag(serie('dialog'), folge)
    expect(videotypZeile(a)).toBe('dialog')
    expect(vorschlagAuftrag(serie('dialog'), 5)).toContain('Videotyp Dialog')
    expect(folgeAuftrag(serie(), folge)).not.toContain('Videotyp')
  })
  it('bleibt bei anderen Änderungen, lässt sich entfernen und fehlt bei Tutorials', () => {
    const s = serie('story')
    expect(serieFelder({ name: 'Neu' }, s)).toMatchObject({ videotyp: 'story' })
    expect((serieFelder({ videotyp: '' }, s) as Serie).videotyp).toBeUndefined()
    expect((serieFelder({ format: 'tutorial', kanaele: ['youtube'] }, s) as Serie).videotyp).toBeUndefined()
  })
})

describe('Voraussetzungen im Dialog', () => {
  const A = 'AAAAAAAAAAAAAAAAAAAA'
  const B = 'BBBBBBBBBBBBBBBBBBBB'
  const fetch = async (url: string): Promise<{ ok: boolean; status: number; json(): Promise<unknown>; text(): Promise<string> }> => ({ ok: true, status: 200, json: async () => (url.includes('voices') ? { voices: [{ voice_id: A, name: 'Anna' }, { voice_id: B, name: 'Ben' }] } : { character_count: 0, character_limit: 100000 }), text: async () => '' })
  const d = { key: 'k', standardStimme: A, ffmpeg: true, fetch }
  const text = 'Erstens zahle ich nicht. „Wie bitte?“'
  it('prüft jede Stimme und wendet die Erzähler-Regeln nicht an', async () => {
    const p = { stimme: A, sprechtext: text, weg: 'remotion', videotyp: 'dialog' }
    const r = await voraussetzungenPruefen(voraussetzungsEingabe({ ...p, weitere_stimmen: [B, A] }), d)
    expect(r.ok).toBe(true)
    expect(r.punkte.find((x) => x.punkt === 'Weitere Stimmen')).toMatchObject({ ok: true, text: `Ben (${B}) ist im Konto.` })
    expect(r.punkte.some((x) => x.punkt === 'Erzählweise')).toBe(false)
    const fehlt = await voraussetzungenPruefen(voraussetzungsEingabe({ ...p, weitere_stimmen: ['CCCCCCCCCCCCCCCCCCCC'] }), d)
    expect(fehlt.ok).toBe(false)
    const eine = await voraussetzungenPruefen(voraussetzungsEingabe(p), d)
    expect(eine.punkte.find((x) => x.punkt === 'Weitere Stimmen')).toMatchObject({ ok: null })
    const story = await voraussetzungenPruefen(voraussetzungsEingabe({ ...p, videotyp: 'story' }), d)
    expect(story.punkte.find((x) => x.punkt === 'Erzählweise')).toMatchObject({ ok: false })
  })
})

describe('Anleitung und Regeln nennen dieselben Typen', () => {
  it('Name, Länge und Schlagwort stimmen in der Datei fürs Marketing', () => {
    for (const t of VIDEOTYP_IDS) {
      const v = VIDEOTYPEN[t]
      expect(anleitung).toContain(`## ${v.name}\n`)
      expect(anleitung).toContain(`| ${v.name} | ${v.laenge[0]} bis ${v.laenge[1]} s |`)
      expect(anleitung).toContain(`\`${v.schlagworte[0]}\``)
      expect(VIDEOTYP_REGEL).toContain(v.name)
      expect(VIDEOTYP_PLAN_RULE).toContain(v.name)
    }
    for (const w of ['VIDEOTYP: <', 'GRUND: <', '\nDIALOG\n']) expect(brief).toContain(w)
  })
})
