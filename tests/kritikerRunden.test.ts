import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { MAX_TURN_CONTINUES } from '../src/main/pipeline'
import { VIDEO_BRIEF_EXECUTOR_RULE } from '../src/main/prompts'
import { latteCheck, LATTE_STANDARD } from '../src/shared/leitplanken'
import { BEWERTUNG_SYSTEM, bewertungAusText, bewertungText, KRITERIEN, nachLatte, parseBewertung, stillstandHinweis, URTEIL_FERTIG, URTEIL_NACHBESSERN, URTEIL_NUR_QUELLEN, type Bewertung } from '../src/shared/videoBewertung'
import { NOTE, PLAN, setup, team } from './pipelineSetup'

const b = (gesamt: number, o: Record<string, unknown> = {}): Bewertung =>
  parseBewertung(JSON.stringify({ gesamt, kriterien: KRITERIEN.map((k) => ({ name: k.name, note: Math.max(7, gesamt), vergleich: 'gleich', beleg: 'ok' })), aenderungen: [], urteil: 'fertig', safeZone: { ok: true, verstoesse: [] }, ...o }))!
const lauf = (x: Bewertung, runde = 1, grenzen: string[] = [], quellen?: boolean, wunschOffen = false) => nachLatte(bewertungText(x, runde), x, latteCheck(x, LATTE_STANDARD, quellen).fehlt, grenzen, wunschOffen)

describe('RUNDEN: nachbessern bis Note 8, ohne Grenze', () => {
  it('unter 8 geht es in jeder Runde weiter, auch in Runde 20 und wenn der Kritiker „fertig“ sagt', () => {
    for (const runde of [1, 2, 5, 20]) {
      const r = lauf(b(7.5), runde)
      expect(r.urteil).toBe('nachbessern')
      expect(r.text).toContain(`Runde ${runde}: Gesamtnote 7,5`)
      expect(r.text).toContain(URTEIL_NACHBESSERN)
      expect(r.text).not.toContain(URTEIL_FERTIG)
      expect(r.text).toMatch(/Mindestlatte nicht erreicht.*\n- Gesamt 7,5 statt mindestens 8$/)
    }
  })
  it('ab 8 ist Schluss, auch wenn der Kritiker noch Ideen hat', () => {
    const r = lauf(b(8, { urteil: 'nachbessern' }))
    expect(r.urteil).toBe('fertig')
    expect(r.text).toContain(URTEIL_FERTIG)
    expect(r.text).not.toContain(URTEIL_NACHBESSERN)
  })
  it('Safe-Zone, fehlender Ton, Erzähler und offene Wünsche gehen vor die Note', () => {
    expect(lauf(b(9, { safeZone: { ok: false, verstoesse: [{ zeit: '3 s', was: 'Titel' }] } })).urteil).toBe('nachbessern')
    expect(lauf(b(9, { erzaehler: { natuerlich: false, maengel: ['liest vor'] } })).urteil).toBe('nachbessern')
    expect(lauf(b(9), 1, ['Das Video hat keine Tonspur.']).text).toContain(URTEIL_NACHBESSERN)
    expect(lauf(b(9), 1, [], undefined, true).urteil).toBe('nachbessern')
  })
  it('fehlen nur Quellen, wird nicht in Schleife neu gerendert', () => {
    const r = lauf(b(9), 1, ['Fakt F1 ohne bestätigte Quelle'], false)
    expect(r.urteil).toBe('nachbessern')
    expect(r.text).toContain(URTEIL_NUR_QUELLEN)
    expect(r.text).not.toContain(URTEIL_NACHBESSERN)
    expect(lauf(b(7), 1, ['Fakt F1 ohne bestätigte Quelle'], false).text).toContain(URTEIL_NACHBESSERN)
  })
  it('zwei Runden ohne bessere Note: neue Bildidee von der besten Fassung aus, kein Abbruch', () => {
    const n = (...x: number[]) => x.map((gesamt, i) => ({ gesamt, karte: `k${i + 1}` }))
    expect(stillstandHinweis(n(6, 7))).toBe('')
    expect(stillstandHinweis(n(6, 7, 7.5))).toBe('')
    expect(stillstandHinweis(n(6, 7, 6.5, 7))).toContain('Beste Fassung: Karte k2 mit 7.')
  })
  it('liest alte und neue Bewertungskarten', () => {
    expect(bewertungAusText('Kritiker, Runde 2 von 2: Gesamtnote 6,5 von 10.')).toMatchObject({ gesamt: 6.5, runde: 2 })
    expect(bewertungAusText('Kritiker, Runde 7: Gesamtnote 7 von 10.')).toMatchObject({ gesamt: 7, runde: 7 })
  })
})

describe('RUNDEN: die Schrittbremse würgt Fortschritt nicht ab', () => {
  /** Der Ausführer erreicht n-mal die Höchstzahl an Schritten und wird dann fertig. */
  const start = async (n: number, runden: () => number) => {
    let offen = n
    const s = setup({}, 1000, {
      nurSperren: () => true,
      runden,
      run: async (_t, req) => {
        const basis = { sessionId: 's1', tokens: 10, costUsd: 0.001 }
        if (req.role === 'orchestrator') return { ...basis, text: PLAN }
        if (req.role === 'consolidator') return { ...basis, text: NOTE }
        return offen-- > 0 ? { ...basis, text: '', stopped: 'turns' as const } : { ...basis, text: 'fertig' }
      }
    })
    await s.p.start(team, 'Reel')
    return s.p.task(team)?.status
  }
  it('mit neuen Kritikerrunden läuft es über die Grenze hinaus, ohne endet es wie bisher', async () => {
    let runde = 0
    expect(await start(MAX_TURN_CONTINUES + 4, () => ++runde)).toBe('freigegeben')
    expect(await start(MAX_TURN_CONTINUES + 4, () => 1)).toBe('fehler')
    expect(await start(MAX_TURN_CONTINUES, () => 1)).toBe('freigegeben')
  })
})

describe('APP: nie Pflicht, auf Wunsch eine eigene Szene', () => {
  it('steht so bei Marketing, im Skill und beim Kritiker', () => {
    expect(VIDEO_BRIEF_EXECUTOR_RULE).toContain('Sie ist in keinem Reel Pflicht. Verlangt Thomas sie')
    expect(BEWERTUNG_SYSTEM).toContain('sein Fehlen kein Mangel')
    expect(readFileSync(join(__dirname, '../resources/marketing/video-brief/SKILL.md'), 'utf8')).toContain('Verlangt Thomas die App, bekommt sie eine eigene Szene')
  })
})
