import { describe, expect, it } from 'vitest'
import { safeZoneGrenze, type Bewertung } from '../src/shared/videoBewertung'
import { NOTE, PLAN, setup, team } from './pipelineSetup'

const verstoss = { safeZone: { ok: false, verstoesse: [{ zeit: '0:03', was: 'Titel zu weit oben' }] } }
const sauber = { safeZone: { ok: true, verstoesse: [] } }

describe('Safe-Zone: Nachprüfung statt Sackgasse', () => {
  it('die Sperre bleibt hart: nur eine saubere Bewertung gibt frei', () => {
    expect(safeZoneGrenze(verstoss)).toHaveLength(1)
    expect(safeZoneGrenze(sauber)).toEqual([])
  })

  it('Ablauf: alte Bewertung sperrt endlos (vorher), frische Nachprüfung gibt frei (nachher)', async () => {
    // Vorher: Ohne neue Bewertung sieht das Gate immer die alte Bewertung -> Abbruch.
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
        letzte = sauber
        return g
      }
    })
    await neu.p.start(team, 'Reel')
    expect(neu.p.task(team)).toMatchObject({ status: 'freigegeben', attempts: 2 })
  })
})
