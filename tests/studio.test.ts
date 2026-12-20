import { mkdirSync, mkdtempSync, rmSync, writeFileSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  abschliessen,
  aenderungenText,
  aufSchlag,
  ereignisAnhaengen,
  ergebnisAnwenden,
  HOCHLADEN,
  hochladenText,
  istTutorialAuftrag,
  youtubeLesen,
  CAPTION_SYSTEM,
  captionAusAntwort,
  captionPrompt,
  videosGruppieren,
  fassungErben,
  musikAusTakt,
  stimmeAusDateien,
  tonAusMeldung,
  MAX_EREIGNISSE,
  neueProduktion,
  renderAnteil,
  renderZeile,
  spurenAusMeldung,
  spurenAusZeitplan,
  startetProduktion,
  stimmeAusZeiten,
  szeneTitel,
  werkzeugAnwenden,
  werkzeugName,
  werkzeugSchritt,
  zeitText,
  type StudioProduktion
} from '../src/shared/studio'
import { StudioHub } from '../src/main/studio'
import type { Task } from '../src/shared/types'

const AT = '2026-12-19T15:00:00.000Z'
const schritt = (p: StudioProduktion, id: string) => p.schritte.find((s) => s.id === id)!

describe('Studio: Werkzeuge und Schritte', () => {
  it('ordnet Werkzeuge den Schritten zu, auch mit MCP-Vorsatz', () => {
    expect(werkzeugName('mcp__baxos__sprache_erzeugen')).toBe('sprache_erzeugen')
    expect(werkzeugSchritt('mcp__baxos__sprache_erzeugen', 'content')).toBe('stimme')
    expect(werkzeugSchritt('klang_erzeugen', 'content')).toBe('musik')
    expect(werkzeugSchritt('blender_render', '3d')).toBe('dreiD')
    expect(werkzeugSchritt('auftrag_an_team', 'marketing')).toBe('brief')
    expect(werkzeugSchritt('auftrag_an_team', 'content')).toBe('dreiD')
    expect(werkzeugSchritt('Edit', 'content')).toBe('komposition')
    expect(werkzeugSchritt('Edit', 'coding')).toBeNull()
    expect(werkzeugSchritt('remotion_rendern', 'content')).toBe('render')
    expect(werkzeugSchritt('video_bewerten', 'content')).toBe('kritik')
    expect(werkzeugSchritt('Read', 'content')).toBeNull()
  })

  it('startet eine Produktion nur mit Video-Werkzeugen, nicht mit Blender allein', () => {
    expect(startetProduktion('mcp__baxos__sprache_erzeugen')).toBe(true)
    expect(startetProduktion('remotion_rendern')).toBe(true)
    expect(startetProduktion('blender_szene')).toBe(false)
    expect(startetProduktion('Read')).toBe(false)
  })

  it('setzt den Schritt auf läuft und schließt frühere laufende Schritte desselben Teams', () => {
    const p = neueProduktion('t1', '# Reel: Kaltmiete\nmehr', 'marketing', AT)
    expect(p.titel).toBe('Reel: Kaltmiete')
    werkzeugAnwenden(p, { team: 'content', name: 'sprache_erzeugen', hint: 'erzaehler', at: AT })
    expect(schritt(p, 'stimme').status).toBe('laeuft')
    werkzeugAnwenden(p, { team: 'content', name: 'klang_erzeugen', at: AT })
    expect(schritt(p, 'stimme').status).toBe('fertig')
    expect(schritt(p, 'musik').status).toBe('laeuft')
    expect(schritt(p, 'musik').team).toBe('content')
    expect(p.ereignisse.map((e) => e.text)).toEqual(['Erzähler einsprechen: erzaehler', 'Musik oder Geräusch erzeugen'])
  })

  it('fasst gleiche Werkzeuge hintereinander zusammen und begrenzt den Verlauf', () => {
    const p = neueProduktion('t1', 'x', 'content', AT)
    werkzeugAnwenden(p, { team: 'content', name: 'Read', hint: 'a.tsx', at: AT })
    werkzeugAnwenden(p, { team: 'content', name: 'Read', hint: 'b.tsx', at: AT })
    expect(p.ereignisse).toHaveLength(1)
    expect(p.ereignisse[0].anzahl).toBe(2)
    for (let i = 0; i < MAX_EREIGNISSE + 50; i++) ereignisAnhaengen(p, { at: AT, team: 'content', text: `e${i}`, art: 'ergebnis' })
    expect(p.ereignisse).toHaveLength(MAX_EREIGNISSE)
  })

  it('wertet Ergebnisse aus: fertig, Fehler, Timing und Brief', () => {
    const p = neueProduktion('t1', 'x', 'marketing', AT)
    ergebnisAnwenden(p, { team: 'content', name: 'sprache_erzeugen', text: 'Sprache abgelegt: public/e.mp3\nZeitliste public/e.zeiten.json', at: AT })
    expect(schritt(p, 'stimme').status).toBe('fertig')
    expect(schritt(p, 'timing').status).toBe('fertig')
    ergebnisAnwenden(p, { team: 'content', name: 'remotion_rendern', text: 'Render fehlgeschlagen (Code 1)', at: AT })
    expect(schritt(p, 'render').status).toBe('fehler')
    ergebnisAnwenden(p, { team: 'marketing', name: 'auftrag_an_team', text: 'Auftrag A1 läuft beim Content-Team.', at: AT })
    expect(schritt(p, 'brief').status).toBe('fertig')
    ergebnisAnwenden(p, { team: 'content', name: 'video_bewerten', text: 'Gesamt 6 von 10, nachbessern', at: AT })
    expect(schritt(p, 'kritik').status).toBe('laeuft')
  })

  it('schließt beim Ende laufende Schritte', () => {
    const p = neueProduktion('t1', 'x', 'content', AT)
    werkzeugAnwenden(p, { team: 'content', name: 'remotion_rendern', at: AT })
    abschliessen(p, true, AT)
    expect(schritt(p, 'render').status).toBe('fertig')
    expect(p.status).toBe('fertig')
  })
})

describe('Studio: Spuren', () => {
  it('liest die Satzzeiten als Stimmspur', () => {
    expect(stimmeAusZeiten({ saetze: [{ satz: 'Hallo.', von: 0.2, bis: 1, pauseDanach: 0.3 }, { satz: '', von: 1, bis: 2 }, { satz: 'kaputt', von: 3, bis: 1 }] }, 0.5)).toEqual([{ von: 0.7, bis: 1.5, text: 'Hallo.' }])
    expect(stimmeAusZeiten(null)).toEqual([])
  })

  it('übernimmt gemeldete Szenen, sortiert und verschiebt die Stimme um ihren Einsatz', () => {
    const vorher = { dauer: 2, szenen: [], stimme: [{ von: 0, bis: 1, text: 'A' }], untertitel: [], musik: [], schlaege: [0.5], geraeusche: [], quelle: 'ton' as const }
    const s = spurenAusMeldung({ szenen: [{ von: 2, bis: 4, titel: 'Zwei', clip: 'c1' }, { von: 0, bis: 2, titel: 'Eins' }], stimmeAb: 0.4 }, vorher)
    if (typeof s === 'string') throw new Error(s)
    expect(s.szenen.map((x) => [x.nr, x.titel])).toEqual([
      [1, 'Eins'],
      [2, 'Zwei']
    ])
    expect(s.szenen[1].clip).toBe('c1')
    expect(s.stimme[0]).toEqual({ von: 0.4, bis: 1.4, text: 'A' })
    expect(s.quelle).toBe('gemeldet')
    expect(s.dauer).toBe(4)
    expect(s.schlaege).toEqual([0.5])
  })

  it('lehnt kaputte Meldungen mit einem Satz ab', () => {
    expect(spurenAusMeldung({})).toMatch(/szenen fehlt/)
    expect(spurenAusMeldung({ szenen: [{ von: 3, bis: 1, titel: 'x' }] })).toMatch(/Szene 1/)
  })

  it('baut Spuren aus dem Zeitplan des eigenen Renderers', () => {
    const s = spurenAusZeitplan({ dauer: 6, szenen: [{ i: 0, a: 0, b: 2 }, { i: 1, a: 2, b: 6 }], subs: [[0.2, 1.8, 'Hallo']] }, [{ typ: 'hook', titel: 'Hook' }, { typ: 'clip', karte: 'k9' }])
    expect(s.szenen[1]).toMatchObject({ nr: 2, von: 2, bis: 6, typ: 'clip', clip: 'k9' })
    expect(s.untertitel).toEqual([{ von: 0.2, bis: 1.8, text: 'Hallo' }])
    expect(s.quelle).toBe('drehbuch')
  })

  it('findet Szenentitel im Drehbuch', () => {
    expect(szeneTitel({ typ: 'zahl', wert: '850 €', label: 'Kaltmiete' })).toBe('Kaltmiete')
    expect(szeneTitel({ typ: 'outro', claim: 'Einfach vermieten' })).toBe('Einfach vermieten')
    expect(szeneTitel({ typ: 'frei' })).toBe('frei')
  })
})

describe('Studio: Render und Steuern', () => {
  it('liest den Fortschritt von Remotion und vom eigenen Renderer', () => {
    expect(renderZeile('Rendern: Bild 480 von 959, noch etwa 3 Min.')).toEqual({ phase: 'render', bild: 480, bilder: 959, restSek: 180 })
    expect(renderZeile('Zusammensetzen: Bild 10 von 20')).toEqual({ phase: 'zusammensetzen', bild: 10, bilder: 20 })
    expect(renderZeile('Rendern 45 %')).toEqual({ phase: 'render', bild: 45, bilder: 100 })
    expect(renderZeile('Bilder werden gerendert')).toBeNull()
    expect(renderAnteil({ weg: 'remotion', phase: 'render', bild: 50, bilder: 100, seit: AT })).toBeCloseTo(0.45)
    expect(renderAnteil({ weg: 'remotion', phase: 'zusammensetzen', bild: 50, bilder: 100, seit: AT })).toBeCloseTo(0.95)
  })

  it('macht aus Änderungen in der Timeline eine Wunschliste', () => {
    const t = aenderungenText([
      { art: 'laenge', szene: 2, titel: 'Haus', von: 1.6, bis: 4.6, neuBis: 5.1 },
      { art: 'sprechtext', von: 4.8, alt: 'Das ist die Kaltmiete.', neu: 'Genau das ist die Kaltmiete.' },
      { art: 'notiz', zeit: 12.25, text: 'Logo größer' },
      { art: 'clip', karte: 'c9', titel: 'Haus', text: 'näher ran' }
    ]).split('\n')
    expect(t[0]).toBe('Szene 2 „Haus“ (0:01,6–0:04,6): 0,5 s länger, endet bei 0:05,1.')
    expect(t[1]).toContain('statt „Das ist die Kaltmiete.“')
    expect(t[2]).toBe('Bei 0:12,3: Logo größer')
    expect(t[3]).toBe('3D-Clip „Haus“ (Karte c9): näher ran')
  })

  it('rastet Szenengrenzen auf den nächsten Schlag ein', () => {
    expect(aufSchlag(2.1, [1.5, 2.0, 2.5])).toBe(2)
    expect(aufSchlag(3.4, [1.5, 2.0, 2.5])).toBe(3.4)
    expect(zeitText(65.25)).toBe('1:05,3')
  })
})

describe('StudioHub (Main-Prozess)', () => {
  let dir = ''
  const tasks = new Map<string, Task>()
  const aufgabe = (id: string, team: Task['team'], status: Task['status'] = 'ausfuehrung', von?: string): Task => {
    const t = { id, team, text: `Reel ${id}`, status, attempts: 1, tokens: 0, budget: 0, createdAt: AT, chatId: `c-${id}`, ...(von ? { auftragVon: { taskId: von, nr: 'A1', team: 'marketing' as const } } : {}) } as Task
    tasks.set(id, t)
    return t
  }
  const hub = (changed = vi.fn()) =>
    new StudioHub({
      dir,
      wurzel: (id) => tasks.get(id)?.auftragVon?.taskId ?? id,
      task: (id) => tasks.get(id),
      karte: (id) => (id === 'c91a' ? { title: 'Haus', kind: 'video', asset: 'haus.webm', poster: 'haus.jpg' } : null),
      changed,
      now: () => new Date(AT)
    })
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'studio-'))
    tasks.clear()
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
    rmSync(dir, { recursive: true, force: true })
  })

  it('bündelt die Kette unter der obersten Aufgabe und speichert sie', () => {
    const changed = vi.fn()
    const h = hub(changed)
    const m = aufgabe('m1', 'marketing')
    const c = aufgabe('k1', 'content', 'ausfuehrung', 'm1')
    h.werkzeug(m, 'Read', 'brief')
    expect(h.liste()).toHaveLength(0)
    h.werkzeug(c, 'mcp__baxos__sprache_erzeugen', 'erzaehler')
    expect(h.liste()).toHaveLength(1)
    const p = h.liste()[0]
    expect(p.id).toBe('m1')
    expect(p.titel).toBe('Reel m1')
    expect(p.aufgaben.map((a) => [a.id, a.team, a.aktiv])).toEqual([['k1', 'content', true]])
    vi.advanceTimersByTime(500)
    expect(changed).toHaveBeenCalled()
    expect(existsSync(join(dir, 'm1.json'))).toBe(true)
    // Neu geladen: die Aufgaben laufen nach einem Neustart nicht mehr.
    const h2 = hub()
    expect(h2.liste()[0].aufgaben[0].aktiv).toBe(false)
  })

  it('merkt 3D-Clips aus dem Blender-Ergebnis und nimmt Länge und Alpha von clip_holen', () => {
    const h = hub()
    const c = aufgabe('k1', 'content')
    h.werkzeug(c, 'remotion_rendern')
    h.ergebnis(aufgabe('d1', '3d', 'ausfuehrung', 'k1'), 'blender_render', 'Clip gerendert: Karte c91a (3,0 s, 1080×1920, 30 fps).')
    expect(h.liste()[0].clips).toMatchObject([{ karte: 'c91a', titel: 'Haus', alpha: true, freigabe: 'frei' }])
    h.clipInfo(c, 'c91a', { dauer: 3, alpha: false })
    expect(h.liste()[0].clips[0]).toMatchObject({ dauer: 3, alpha: false })
  })

  it('wartet mit eingeschalteter Freigabe auf dich und gibt eine Ablehnung mit Grund zurück', async () => {
    const h = hub()
    h.setEinstellungen({ clipFreigabe: true })
    const c = aufgabe('k1', 'content')
    h.werkzeug(c, 'clip_holen')
    const warten = h.clipFreigabeAbwarten(c, 'c91a')
    const p = h.liste()[0]
    expect(p.status).toBe('wartet')
    expect(p.wartetAuf?.karte).toBe('c91a')
    expect(h.clipFreigabe('k1', 'c91a', false, '')).toMatch(/Sag kurz/)
    expect(h.clipFreigabe('k1', 'c91a', false, 'Haus größer, näher ran')).toBe('Abgelehnt.')
    await expect(warten).resolves.toEqual({ ok: false, grund: 'Haus größer, näher ran' })
    expect(h.liste()[0].wartetAuf).toBeUndefined()
    // Schon abgelehnt: ohne Warten zurück.
    await expect(h.clipFreigabeAbwarten(c, 'c91a')).resolves.toEqual({ ok: false, grund: 'Haus größer, näher ran' })
  })

  it('geht nach 30 Minuten ohne Freigabe mit einem Hinweis weiter, und ohne Schalter gar nicht erst warten', async () => {
    const h = hub()
    const c = aufgabe('k1', 'content')
    await expect(h.clipFreigabeAbwarten(c, 'c91a')).resolves.toEqual({ ok: true })
    h.setEinstellungen({ clipFreigabe: true })
    const warten = h.clipFreigabeAbwarten(c, 'xyz1')
    vi.advanceTimersByTime(30 * 60_000)
    const r = await warten
    expect(r.ok).toBe(true)
    expect(r.hinweis).toMatch(/30 Minuten/)
  })

  it('Schalter aus lässt wartende Clips sofort weiter', async () => {
    const h = hub()
    h.setEinstellungen({ clipFreigabe: true })
    const c = aufgabe('k1', 'content')
    const warten = h.clipFreigabeAbwarten(c, 'c91a')
    h.setEinstellungen({ clipFreigabe: false })
    await expect(warten).resolves.toEqual({ ok: true })
    expect(JSON.parse(readFileSync(join(dir, 'einstellungen.json'), 'utf8'))).toEqual({ clipFreigabe: false })
  })

  it('Render, Bewertung mit Kontaktbögen und Ende der obersten Aufgabe', () => {
    const h = hub()
    const c = aufgabe('k1', 'content')
    h.renderStart(c, 'remotion')
    h.renderFortschritt(c, 'Rendern: Bild 480 von 959, noch etwa 3 Min.')
    expect(h.liste()[0].render).toMatchObject({ phase: 'render', bild: 480, bilder: 959 })
    h.renderEnde(c, true, 'c91a')
    expect(h.liste()[0].video).toEqual({ karte: 'c91a', asset: 'haus.webm' })
    const bogen = join(dir, 'hook.jpg')
    writeFileSync(bogen, 'jpg')
    h.bewertung(c, { runde: 1, gesamt: 7.5, urteil: 'nachbessern', kriterien: [{ name: 'Hook', note: 8 }], aenderungen: [{ zeit: '0:02', was: 'näher ran' }] }, [bogen, join(dir, 'fehlt.jpg')])
    const p = h.liste()[0]
    expect(p.boegen).toEqual(['r1-hook.jpg'])
    expect(h.datei('/studio/k1/r1-hook.jpg')).toBe(join(dir, 'k1', 'r1-hook.jpg'))
    expect(h.datei('/studio/k1/../k1.json')).toBeNull()
    expect(h.datei('/studio/k1/r1-blatt-01.jpg')).toBeNull()
    expect(p.bewertung).toMatchObject({ gesamt: 7.5, urteil: 'nachbessern' })
    h.aufgabe({ ...c, status: 'freigegeben' })
    expect(h.liste()[0].status).toBe('fertig')
    h.entfernen('k1')
    expect(h.liste()).toHaveLength(0)
    expect(existsSync(join(dir, 'k1'))).toBe(false)
  })

  it('studio_szenen liefert einen Satz für den Agenten', () => {
    const h = hub()
    const c = aufgabe('k1', 'content')
    expect(h.szenen(c, { szenen: [{ von: 0, bis: 2.5, titel: 'Hook' }] })).toBe('Szenen gemeldet: 1 Szene, 2,5 s. Thomas sieht sie im Studio als Timeline.')
    expect(h.szenen(c, {})).toMatch(/^Nicht übernommen/)
  })
})

describe('Studio 0.90: Fassungen, Ton aus dem Projekt, Wünsche', () => {
  it('eine neue Fassung erbt Spuren, Clips, Caption und kennt die Fassungen davor', () => {
    const alt = neueProduktion('a1', 'Reel', 'marketing', AT)
    alt.spuren = { dauer: 10, szenen: [{ nr: 1, von: 0, bis: 10, titel: 'S1' }], stimme: [{ von: 0, bis: 2, text: 'Hallo' }], untertitel: [], musik: [{ von: 0, bis: 10, titel: 'Beat' }], schlaege: [0.5], geraeusche: [], quelle: 'gemeldet' }
    alt.caption = 'Caption'
    alt.video = { karte: 'v8', asset: 'v8.mp4' }
    alt.fassung = 8
    alt.bewertung = { runde: 2, gesamt: 6.5, urteil: 'nachbessern', kriterien: [], aenderungen: [] }
    const neu = neueProduktion('b1', 'Verbessern: Reel', 'content', AT)
    fassungErben(neu, alt)
    expect(neu).toMatchObject({ kette: 'a1', fassung: 9, vorgaenger: 'a1', titel: 'Reel', caption: 'Caption' })
    expect(neu.spuren?.stimme).toHaveLength(1)
    expect(neu.fassungen).toEqual([{ karte: 'v8', asset: 'v8.mp4', at: AT, gesamt: 6.5 }])
    neu.spuren!.stimme.push({ von: 3, bis: 4, text: 'neu' })
    expect(alt.spuren.stimme).toHaveLength(1)
  })

  it('liest stimme und musik aus der Meldung und lehnt Pfade nach außen ab', () => {
    const t = tonAusMeldung({ stimme: [{ datei: 'erzaehler.mp3', ab: 0.4 }, { datei: '../geheim.mp3', ab: 0 }], musik: [{ datei: 'musik.mp3', bis: 30, titel: 'Beat' }] })
    expect(t.stimme).toEqual([{ datei: 'erzaehler.mp3', ab: 0.4 }])
    expect(t.musik).toEqual([{ datei: 'musik.mp3', ab: 0, bis: 30, titel: 'Beat' }])
    const m = musikAusTakt({ schlaege: [0, 0.5, 1] }, 'Beat', 2)
    expect(m.klang).toEqual({ von: 2, bis: 3.5, titel: 'Beat' })
    expect(m.schlaege).toEqual([2, 2.5, 3])
    expect(stimmeAusDateien([{ ab: 5, zeiten: { saetze: [{ satz: 'B', von: 0, bis: 1 }] } }, { ab: 0, zeiten: { saetze: [{ satz: 'A', von: 0, bis: 1 }] } }]).map((z) => z.text)).toEqual(['A', 'B'])
  })

  it('macht aus Wünschen zu Elementen und zum ganzen Video Zeilen', () => {
    expect(aenderungenText([{ art: 'element', spur: 'musik', von: 0, bis: 34.2, titel: 'ganze Spur Musik', text: 'treibender Beat' }, { art: 'element', spur: 'szene', von: 7.3, bis: 10.1, titel: 'Nebenkosten', text: 'mehr Action' }, { art: 'gesamt', text: 'eine zweite Figur' }])).toBe(
      'Musik im ganzen Video: treibender Beat\nSzene „Nebenkosten“ (0:07,3–0:10,1): mehr Action\nGanzes Video: eine zweite Figur'
    )
  })
})

describe('StudioHub 0.90', () => {
  let dir = ''
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'studio2-'))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))
  const t = (id: string, team: Task['team'] = 'content'): Task => ({ id, team, text: `Reel ${id}`, status: 'ausfuehrung', attempts: 1, tokens: 0, budget: 0, createdAt: AT, chatId: `c-${id}` }) as Task

  it('verknüpft eine Verbessern-Fassung mit der Produktion des alten Videos', () => {
    const vor: Record<string, string> = { neu1: 'v8' }
    const h = new StudioHub({ dir: join(dir, 'studio'), wurzel: (id) => id, task: () => null, karte: () => null, changed: () => {}, vorgaenger: (id) => vor[id] })
    h.werkzeug(t('alt1'), 'remotion_rendern')
    h.renderStart(t('alt1'), 'remotion')
    h.renderEnde(t('alt1'), true, 'v8')
    h.musik(t('alt1'), { titel: 'Beat', dauer: 20, schlaege: [0.5, 1] })
    h.werkzeug(t('neu1'), 'remotion_rendern')
    const neu = h.get('neu1')!
    expect(neu.vorgaenger).toBe('alt1')
    expect(neu.fassung).toBe(2)
    expect(neu.spuren?.musik[0].titel).toBe('Beat')
    expect(neu.fassungen?.[0].karte).toBe('v8')
  })

  it('liest Stimme und Musik aus dem public-Ordner des Remotion-Projekts', () => {
    const projekt = join(dir, 'reel')
    const pub = join(projekt, 'public')
    mkdirSync(pub, { recursive: true })
    writeFileSync(join(pub, 'erzaehler.zeiten.json'), JSON.stringify({ saetze: [{ satz: 'Hallo.', von: 0, bis: 1.2 }] }))
    writeFileSync(join(pub, 'musik.takt.json'), JSON.stringify({ schlaege: [0, 0.5, 1, 1.5] }))
    const h = new StudioHub({ dir: join(dir, 'studio'), wurzel: (id) => id, task: () => null, karte: () => null, changed: () => {} })
    const c = t('k1')
    h.werkzeug(c, 'remotion_rendern')
    // Ohne Meldung: genau eine Zeitliste und eine Taktdatei werden gefunden.
    h.projektTon(c, projekt)
    let s = h.get('k1')!.spuren!
    expect(s.stimme).toEqual([{ von: 0, bis: 1.2, text: 'Hallo.' }])
    expect(s.musik).toEqual([{ von: 0, bis: 2, titel: 'musik' }])
    // Mit Meldung: Einsatz der Stimme aus stimme[].ab.
    h.szenen(c, { szenen: [{ von: 0, bis: 3, titel: 'A' }], stimme: [{ datei: 'erzaehler.mp3', ab: 0.5 }], musik: [{ datei: 'musik.mp3', bis: 3, titel: 'Beat' }] }, projekt)
    s = h.get('k1')!.spuren!
    expect(s.stimme[0]).toEqual({ von: 0.5, bis: 1.7, text: 'Hallo.' })
    expect(s.musik[0]).toEqual({ von: 0, bis: 3, titel: 'Beat' })
    expect(s.szenen).toHaveLength(1)
  })

  it('Caption vom Team und aus dem Studio', () => {
    const h = new StudioHub({ dir: join(dir, 'studio'), wurzel: (id) => id, task: () => null, karte: () => null, changed: () => {} })
    expect(h.caption(t('k1'), 'x'.repeat(2201))).toMatch(/Zu lang/)
    expect(h.caption(t('k1'), 'Hook! #reel')).toMatch(/gespeichert/)
    expect(h.get('k1')?.caption).toBe('Hook! #reel')
    h.captionSetzen('k1', 'Neu')
    expect(h.get('k1')?.caption).toBe('Neu')
  })
})

describe('Studio 0.91: Videos mit Fassungen und Caption', () => {
  const prod = (id: string, geaendert: string, extra: Partial<StudioProduktion> = {}): StudioProduktion => ({ ...neueProduktion(id, `Reel ${id}`, 'marketing', AT), geaendert, status: 'fertig', ...extra })

  it('bündelt alle Fassungen einer Kette in eine Zeile, die neueste ist aktuell', () => {
    const liste = [
      prod('a', '2026-12-19T19:00:00Z'),
      prod('a2', '2026-12-19T20:16:00Z', { kette: 'a', fassung: 2, status: 'laeuft' }),
      prod('b', '2026-12-19T20:30:00Z'),
      prod('a3', '2026-12-19T20:10:00Z', { kette: 'a', fassung: 3 })
    ]
    const v = videosGruppieren(liste)
    expect(v.map((x) => x.id)).toEqual(['a', 'b'])
    expect(v[0].fassungen.map((f) => f.id)).toEqual(['a', 'a2', 'a3'])
    expect(v[0].aktuell.id).toBe('a3')
    expect(v[0].status).toBe('laeuft')
    expect(v[0].geaendert).toBe('2026-12-19T20:16:00Z')
    expect(v[1].fassungen).toHaveLength(1)
  })

  it('räumt die Antwort des Modells zur Caption auf', () => {
    const viele = Array.from({ length: 35 }, (_, i) => `#tag${i}`).join(' ')
    const c = captionAusAntwort(`Caption: „850 € Miete – wofür eigentlich?\n\nSpeichern!\n${viele}“`)
    expect(c.startsWith('850 € Miete')).toBe(true)
    expect(c.match(/#tag\d+/g)).toHaveLength(30)
    expect(captionAusAntwort('```\nHallo #a\n```')).toBe('Hallo #a')
    expect(captionAusAntwort('x'.repeat(3000))).toHaveLength(2200)
  })

  it('baut das Material für die Caption aus Auftrag, Spuren und Leitplanken', () => {
    const p = prod('a', AT, { caption: 'Alt', spuren: { dauer: 5, szenen: [{ nr: 1, von: 0, bis: 5, titel: 'Hook' }], stimme: [{ von: 0, bis: 1, text: '850 Euro.' }], untertitel: [{ von: 0, bis: 1, text: '850 €' }], musik: [], schlaege: [], geraeusche: [], quelle: 'gemeldet' } })
    const t = captionPrompt(p, 'Reel über Kaltmiete', 'Regel: kurz')
    for (const teil of ['Auftrag:\nReel über Kaltmiete', 'Sprechtext:\n850 Euro.', 'Untertitel:\n850 €', 'Szenen: Hook', 'Leitplanken des Kanals:\nRegel: kurz', 'Bisherige Caption']) expect(t).toContain(teil)
    expect(CAPTION_SYSTEM).toMatch(/2200 Zeichen/)
  })
})

describe('StudioHub 0.92: gepostet', () => {
  it('markiert von Hand mit Link, nimmt zurück und merkt Instagram-Posts', () => {
    const dir = mkdtempSync(join(tmpdir(), 'studio3-'))
    const h = new StudioHub({ dir, wurzel: (id) => id, task: () => null, karte: () => null, changed: () => {} })
    const t = { id: 'k1', team: 'content', text: 'Reel', status: 'ausfuehrung', attempts: 1, tokens: 0, budget: 0, createdAt: AT } as Task
    h.werkzeug(t, 'remotion_rendern')
    expect(h.gepostetSetzen('k1', true, 'https://www.instagram.com/reel/abc/')).toBe('Gespeichert.')
    expect(h.get('k1')?.gepostet).toMatchObject({ wie: 'manuell', link: 'https://www.instagram.com/reel/abc/' })
    h.gepostetSetzen('k1', true, 'javascript:alert(1)')
    expect(h.get('k1')?.gepostet?.link).toBeUndefined()
    h.gepostetSetzen('k1', false)
    expect(h.get('k1')?.gepostet).toBeUndefined()
    h.gepostetSetzen('k1', true, 'https://www.instagram.com/reel/xyz/', 'instagram')
    expect(h.get('k1')?.gepostet?.wie).toBe('instagram')
    expect(h.gepostetSetzen('nix', true)).toBe('Ungültig.')
    rmSync(dir, { recursive: true, force: true })
  })
})

describe('Studio 0.93: Tutorial und YouTube', () => {
  it('erkennt Tutorials am Auftrag', () => {
    expect(istTutorialAuftrag('Mach ein Tutorial: Nebenkostenabrechnung in ImmoMVP')).toBe(true)
    expect(istTutorialAuftrag('Erklärvideo für YouTube')).toBe(true)
    expect(istTutorialAuftrag('Reel: Was ist die Kaltmiete?')).toBe(false)
  })
  it('prüft YouTube-Angaben', () => {
    expect(youtubeLesen({ titel: 'x'.repeat(101) })).toMatch(/Titel zu lang/)
    expect(youtubeLesen({ titel: 'A <b>' })).toMatch(/spitzen Klammern/)
    const y = youtubeLesen({ titel: '  Nebenkosten   abrechnen ', beschreibung: '00:00 Start', tags: '#immobilien, vermieter, vermieter' })
    expect(y).toEqual({ titel: 'Nebenkosten abrechnen', beschreibung: '00:00 Start', tags: ['immobilien', 'vermieter'] })
    // Ohne Angabe bleibt der alte Wert.
    expect(youtubeLesen({ tags: Array.from({ length: 20 }, (_, i) => `t${i}`) }, { titel: 'Alt', beschreibung: 'B', tags: [] })).toMatchObject({ titel: 'Alt', beschreibung: 'B', tags: expect.arrayContaining(['t0']) })
    expect((youtubeLesen({ tags: Array.from({ length: 20 }, (_, i) => `t${i}`) }) as { tags: string[] }).tags).toHaveLength(15)
  })
})

describe('Studio 0.95: selbst hochladen', () => {
  it('kopiert Caption bzw. YouTube-Titel, Beschreibung und Tags', () => {
    expect(hochladenText({ caption: ' Hook #reel ' }, 'tiktok')).toBe('Hook #reel')
    expect(hochladenText({ caption: 'C', youtube: { titel: 'T', beschreibung: '00:00 Start', tags: ['Neben kosten', 'vermieter'] } }, 'youtube')).toBe('T\n\n00:00 Start\n\n#Nebenkosten #vermieter')
    expect(hochladenText({ youtube: { titel: 'T', beschreibung: 'B', tags: [] } }, 'meta')).toBe('B')
    expect(HOCHLADEN.tiktok.url).toBe('https://www.tiktok.com/tiktokstudio/upload')
  })
})
