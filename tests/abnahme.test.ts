import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Card } from '../src/shared/types'
import { abnahmeBilder, abnahmeUrteil, abnahmeVideo, besteFassung, BILD_ABNAHME_SYSTEM, bildAbnahmePrompt, parseBildAbnahme, referenzKartenIds, type Abnahme, type Fassung } from '../src/shared/abnahme'
import { referenceSection } from '../src/shared/referenz'
import { NOTE, PASS, PLAN, setup, team } from './pipelineSetup'

const karte = (id: string, o: Partial<Card> = {}): Card => ({ id, kind: 'image', title: id, note: '', category: 'Content', tags: [], source: 'generiert', team: 'content', asset: `${id}.png`, review: false, createdAt: '', ...o })
const f = (gesamt: number, k: string, ...fehlt: string[]): Fassung => ({ gesamt, karten: [k], fehlt })
const urteil = (fassungen: Fassung[], art: 'video' | 'bild' = 'video', aenderungen = ['0:03: Titel größer']): Abnahme => abnahmeUrteil({ art, fassungen, ziel: 8, aenderungen, titel: (k) => `Titel ${k}` })

describe('ABNAHME: was wird abgenommen', () => {
  it('das fertige Video des eigenen Teams, nicht das Vergleichsvideo, der 3D-Clip oder das Video eines anderen Teams', () => {
    const eigenes = karte('reel', { kind: 'video', herkunft: { team: 'content', projekt: 'p' } })
    const karten = [eigenes, karte('vorbild', { kind: 'video', tags: ['benchmark'] }), karte('clip', { kind: 'video', tags: ['blender'] }), karte('fremd', { kind: 'video', team: '3d' }), karte('broll', { kind: 'video' })]
    expect(abnahmeVideo(karten, 'content')?.id).toBe('reel')
    expect(abnahmeVideo([karte('broll', { kind: 'video' })], 'content')?.id).toBe('broll')
    expect(abnahmeVideo(karten, 'marketing')).toBeUndefined()
  })
  it('erzeugte Bilder, aber kein Material für ein Video, keine Fundstücke und keine Canvas-Screens', () => {
    const karten = [karte('a'), karte('figma', { source: 'agent' }), karte('screen', { origin: 'canvas' }), karte('weg', { archived: true })]
    expect(abnahmeBilder(karten).map((c) => c.id)).toEqual(['a'])
    expect(abnahmeBilder([...karten, karte('v', { kind: 'video' })])).toEqual([])
  })
  it('findet die Referenz-Karten in der Nachricht von Thomas', () => {
    expect(referenzKartenIds(`Mach ein Poster\n\n${referenceSection([{ id: 'abc1', title: 'Look (neu)' }, { id: 'def2', title: '' }])}`)).toEqual(['abc1', 'def2'])
    expect(referenzKartenIds('Mach ein Poster')).toEqual([])
  })
})

describe('ABNAHME: Urteil', () => {
  it('unter der Mindestnote: Mängel mit Änderungen, ehrlicher Bericht mit der besten Fassung', () => {
    const a = urteil([f(7.5, 'k1', 'Gesamt 7,5 statt mindestens 8'), f(6, 'k2', 'Gesamt 6 statt mindestens 8')])
    expect(a.ok).toBe(false)
    expect(a.maengel.join('\n')).toContain('0:03: Titel größer')
    expect(a.maengel.join('\n')).toContain('Die beste Fassung bisher ist „Titel k1“ (Karte k1) mit 7,5')
    expect(a.bericht).toBe('**Abnahme: 7,5 von 10, Ziel 8 nicht erreicht.** Beste von 2 Fassungen: „Titel k1“ (Karte k1). Es fehlt: Gesamt 7,5 statt mindestens 8.')
  })
  it('eine frühere Fassung reicht, auch wenn die letzte schlechter wurde', () => {
    const a = urteil([f(8.2, 'k1'), f(7, 'k2', 'Gesamt')])
    expect(a.ok).toBe(true)
    expect(a.bericht).toContain('Nimm „Titel k1“ (Karte k1), nicht die letzte Fassung (7)')
  })
  it('eine höhere Gesamtnote mit offenem Mangel schlägt keine Fassung, die alles erreicht', () => {
    expect(besteFassung([f(8, 'k1'), f(9, 'k2', 'Safe-Zone verletzt')]).karten).toEqual(['k1'])
  })
  it('bestanden: beim Video still (die Note steht schon im Chat), beim Bild die Note', () => {
    expect(urteil([f(8, 'k')]).bericht).toBe('')
    expect(urteil([f(8.5, 'k')], 'bild').bericht).toBe('**Abnahme: 8,5 von 10.**')
  })
})

describe('ABNAHME: Bilder', () => {
  it('der Kritiker bekommt Auftrag, Bilder und Referenzen und die Änderungen von letztem Mal', () => {
    const p = bildAbnahmePrompt({ auftrag: 'Poster für den 1. Mai', bilder: [{ datei: '/a/bild-1.png', titel: 'Poster' }], referenzen: [{ datei: '/a/referenz-1.png', titel: 'Look' }], vorher: ['Schrift größer'] })
    for (const x of ['Poster für den 1. Mai', '/a/bild-1.png', 'Referenzen von Thomas:\n1. /a/referenz-1.png', '- Schrift größer']) expect(p).toContain(x)
    expect(bildAbnahmePrompt({ auftrag: 'x', bilder: [], referenzen: [] })).toContain('keine Referenz')
    expect(BILD_ABNAHME_SYSTEM).toContain('Sieh dir jedes genannte Bild mit Read an')
  })
  it('liest die Antwort, Unlesbares ist kein schlechtes Urteil', () => {
    expect(parseBildAbnahme('Hier:\n{"gesamt": 6.54, "zwischenstand": false, "fehlt": "Licht und Tiefe.", "aenderungen": ["Hauptlicht von links", 3]}')).toEqual({ gesamt: 6.5, zwischenstand: false, fehlt: 'Licht und Tiefe', aenderungen: ['Hauptlicht von links'] })
    for (const t of ['kaputt', '{"gesamt": "gut"}', '{"gesamt": 80}', '{kaputt}']) expect(parseBildAbnahme(t)).toBeNull()
  })
})

describe('ABNAHME: in der Pipeline', () => {
  const schlecht = (n: number): Abnahme => ({ ok: false, stand: `s${n}`, maengel: [`Mangel ${n}`], kurz: `Abnahme: 6 von 10, Ziel 8.`, bericht: `**Abnahme: 6 von 10, Ziel 8 nicht erreicht.**` })
  const gut: Abnahme = { ok: true, stand: 'g', maengel: [], kurz: '', bericht: '**Abnahme: 8,5 von 10.**' }
  const lauf = (antworten: (Abnahme | null | Error)[], nurSperren = true) => {
    const s = setup({ orchestrator: [PLAN], executor: ['v1', 'v2', 'v3', 'v4'], analyzer: [PASS], consolidator: [NOTE] }, 1000, {
      nurSperren: () => nurSperren,
      abnahme: async (_t, los) => {
        const a = antworten.shift()!
        if (a) los()
        if (a instanceof Error) throw a
        return a
      }
    })
    return s
  }
  const ausf = (s: ReturnType<typeof setup>) => s.calls.filter((c) => c.role === 'executor')

  it('unter der Note geht es mit den Mängeln zurück, danach kommt die gute Fassung', async () => {
    const s = lauf([schlecht(1), gut])
    await s.p.start(team, 'Poster')
    expect(ausf(s)).toHaveLength(2)
    expect(ausf(s)[1].prompt).toContain('- Mangel 1')
    expect(s.p.task(team)).toMatchObject({ status: 'freigegeben', attempts: 2, result: '**Abnahme: 8,5 von 10.**\n\nv2', verdict: { pass: true } })
    expect(s.said.join('\n')).toContain('note:Kritiker:Abnahme: 6 von 10, Ziel 8. Zurück ans Team (1 von 2):\n• Mangel 1')
    expect(s.outcomes[0].passed).toBe(true)
    expect(s.p.task(team)?.agents?.find((a) => a.angle === 'Abnahme')).toMatchObject({ role: 'kritik', state: 'fertig', runs: 2 })
  })
  it('höchstens zweimal zurück, dann die beste Fassung mit ehrlicher Note, keine Rückfrage', async () => {
    const s = lauf([schlecht(1), schlecht(2), schlecht(3), schlecht(4)])
    await s.p.start(team, 'Poster')
    expect(ausf(s)).toHaveLength(3)
    expect(s.p.task(team)).toMatchObject({ status: 'freigegeben', result: '**Abnahme: 6 von 10, Ziel 8 nicht erreicht.**\n\nv3', verdict: { pass: false } })
    expect(s.items).toEqual([])
    expect(s.said.join('\n')).toContain('Fertig, aber unter der Mindestnote.')
    expect(s.outcomes[0].passed).toBe(false)
  })
  it('liefert das Team nach der Rückgabe nichts Neues, geht es nicht noch einmal zurück', async () => {
    const s = lauf([schlecht(1), schlecht(1), schlecht(1)])
    await s.p.start(team, 'Poster')
    expect(ausf(s)).toHaveLength(2)
    expect(s.p.task(team)?.status).toBe('freigegeben')
  })
  it('fällt der Kritiker aus, steht „ungeprüft“ im Chat und die Aufgabe wird fertig', async () => {
    const s = lauf([new Error('Zeitgrenze erreicht')])
    await s.p.start(team, 'Poster')
    expect(s.p.task(team)).toMatchObject({ status: 'freigegeben', attempts: 1, result: 'v1' })
    expect(s.said.join('\n')).toContain('das Ergebnis ist ungeprüft: Zeitgrenze erreicht')
  })
  it('ohne Bild oder Video ändert sich nichts, andere Teams prüfen danach wie gewohnt', async () => {
    const s = lauf([null], false)
    await s.p.start(team, 'Drei Hooks')
    expect(s.p.task(team)).toMatchObject({ status: 'freigegeben', result: 'v1' })
    expect(s.calls.some((c) => c.role === 'analyzer')).toBe(true)
    expect(s.p.task(team)?.agents?.some((a) => a.angle === 'Abnahme')).toBe(false)
  })
  it('Stopp während der Abnahme beendet die Aufgabe, Anhalten lässt sie fortsetzen', async () => {
    const s = lauf([new Error('Abgebrochen.')])
    await s.p.start(team, 'Poster')
    expect(s.p.task(team)?.status).toBe('verworfen')

    const antworten: (() => Abnahme)[] = []
    const h = setup({ orchestrator: [PLAN], executor: ['v1'], consolidator: [NOTE] }, 1000, { nurSperren: () => true, abnahme: async (_t, los) => (los(), antworten.shift()!()) })
    antworten.push(() => {
      h.p.halt(h.p.task(team)!.id)
      throw new Error('Abgebrochen.')
    }, () => gut)
    await h.p.start(team, 'Poster')
    expect(h.p.task(team)).toMatchObject({ status: 'angehalten', halt: { step: 'kritik' } })
    await h.p.resume(h.p.task(team)!.id)
    expect(h.p.task(team)).toMatchObject({ status: 'freigegeben', attempts: 1, result: '**Abnahme: 8,5 von 10.**\n\nv1' })
  })
})

describe('ABNAHME: Verdrahtung', () => {
  const index = readFileSync(join(import.meta.dirname, '../src/main/index.ts'), 'utf8')
  it('Stopp und Anhalten lösen die Abnahme, jeder Kritiker hat seinen eigenen Platz', () => {
    expect(index).toMatch(/function laufAbbrechen\(lane: Lane\): void \{[\s\S]{0,200}abnahmeStopps\.get\(lane\)\?\.\(\)/)
    expect(index).toContain('for (let n = 2; runs.has(key); n++) key = `artdirektor~${n}`')
  })
})
