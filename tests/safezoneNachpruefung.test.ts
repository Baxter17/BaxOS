import { describe, expect, it } from 'vitest'
import { bewertungKurz, bewertungText, MAX_RUNDEN, parseBewertung, rundenGrenze, rundenName, SAFE_ZONE_NACHPRUEFUNGEN, safeZoneGrenze, type Bewertung } from '../src/shared/videoBewertung'
import { NOTE, PLAN, setup, team } from './pipelineSetup'

const verstoss = { safeZone: { ok: false, verstoesse: [{ zeit: '0:03', was: 'Titel zu weit oben' }] } }
const sauber = { safeZone: { ok: true, verstoesse: [] } }

/** Wie video_bewerten in index.ts zählt: neue Runde nur unter der Grenze der letzten Bewertung. */
function darfBewerten(runde: number, letzte?: Pick<Bewertung, 'safeZone'>): boolean {
  return runde < rundenGrenze(letzte)
}

describe('Safe-Zone: Nachprüfung statt Sackgasse', () => {
  it('ohne Verstoß bleibt es bei zwei Runden', () => {
    expect(rundenGrenze(undefined)).toBe(MAX_RUNDEN)
    expect(rundenGrenze(sauber)).toBe(MAX_RUNDEN)
    expect(darfBewerten(2, sauber)).toBe(false)
  })

  it('nach Runde 2 mit Verstoß darf noch nachgeprüft werden, aber begrenzt', () => {
    expect(darfBewerten(2, verstoss)).toBe(true)
    expect(darfBewerten(3, verstoss)).toBe(true)
    expect(darfBewerten(MAX_RUNDEN + SAFE_ZONE_NACHPRUEFUNGEN, verstoss)).toBe(false)
    // Nachprüfung sauber: danach ist Schluss, keine Extrarunden für andere Punkte.
    expect(darfBewerten(3, sauber)).toBe(false)
  })

  it('die Sperre bleibt hart: nur eine saubere Bewertung gibt frei', () => {
    expect(safeZoneGrenze(verstoss)).toHaveLength(1)
    expect(safeZoneGrenze(sauber)).toEqual([])
  })

  it('Texte nennen die Nachprüfung und sagen bei Verstoß in Runde 2, dass noch einmal geprüft wird', () => {
    expect(rundenName(1)).toBe('Runde 1 von 2')
    expect(rundenName(3)).toBe('Safe-Zone-Nachprüfung 1 von 2')
    const b = parseBewertung(JSON.stringify({ gesamt: 6, kriterien: [{ name: 'Hook', note: 6, vergleich: 'offen', beleg: '' }], aenderungen: [], urteil: 'nachbessern', bibliothek: { suchbegriffe: [], konten: [] }, gut: '', safeZone: verstoss.safeZone }))!
    expect(bewertungText(b, 2)).toContain('Safe-Zone-Nachprüfung')
    expect(bewertungText(b, 2)).toContain('ruf video_bewerten noch einmal')
    expect(bewertungText(b, 4)).toContain('nicht fertig')
    expect(bewertungText(b, 4)).not.toContain('ruf video_bewerten noch einmal')
    expect(bewertungKurz(b, 3)).toContain('Safe-Zone-Nachprüfung 1 von 2')
  })

  it('Ablauf: alte Bewertung sperrt endlos (vorher), frische Nachprüfung gibt frei (nachher)', async () => {
    // Vorher: video_bewerten lehnt nach Runde 2 ab, das Gate sieht immer die alte Bewertung -> Abbruch.
    const alt = setup({ orchestrator: [PLAN], executor: ['v1', 'v2', 'v3'], consolidator: [NOTE] }, 1000, { nurSperren: () => true, gate: async () => safeZoneGrenze(verstoss) })
    await alt.p.start(team, 'Reel')
    expect(alt.p.task(team)).toMatchObject({ status: 'eskaliert', attempts: 2 })
    expect(alt.items.find((i) => i.kind === 'eskalation')!.detail).toContain('Derselbe Mangel trat zweimal auf')
    // Nachher: das Team kann nachprüfen lassen, die nächste Bewertung ist sauber -> freigegeben.
    let letzte: Pick<Bewertung, 'safeZone'> = verstoss
    const neu = setup({ orchestrator: [PLAN], executor: ['v1', 'v2'], consolidator: [NOTE] }, 1000, {
      nurSperren: () => true,
      gate: async () => {
        const g = safeZoneGrenze(letzte)
        if (darfBewerten(2, letzte)) letzte = sauber
        return g
      }
    })
    await neu.p.start(team, 'Reel')
    expect(neu.p.task(team)).toMatchObject({ status: 'freigegeben', attempts: 2 })
  })
})
