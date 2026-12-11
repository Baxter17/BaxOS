import { describe, expect, it } from 'vitest'
import { BEWERTUNG_SYSTEM, bewertungPrompt, istReelFormat, KRITERIEN, parseBewertung, SAFE_ZONE, safeZoneFilter, safeZoneGrenze } from '../src/shared/videoBewertung'
import { IMMER, regelnAusChats } from '../src/main/merksaetze'
import { CONSOLIDATOR_SYSTEM, executorSystem } from '../src/main/prompts'
import { TEAMS } from '../src/shared/types'

const antwort = (extra: Record<string, unknown>): string =>
  JSON.stringify({ gesamt: 8, kriterien: KRITERIEN.map((k) => ({ name: k.name, note: 8, vergleich: 'gleich', beleg: 'ok' })), aenderungen: [], urteil: 'fertig', bibliothek: { suchbegriffe: [], konten: [] }, gut: 'Tempo', ...extra })

describe('Safe-Zone im Kritiker', () => {
  it('Werte wie im Skill ig-reel und im Markenbuch', () => {
    expect(SAFE_ZONE).toMatchObject({ breite: 1080, hoehe: 1920, oben: 260, unten: 480, rechts: 230 })
  })

  it('die rote Linie ist maßstabsgerecht für jede Bildgröße', () => {
    expect(safeZoneFilter()).toBe('drawbox=x=iw*60/1080:y=ih*260/1920:w=iw*790/1080:h=ih*1180/1920:color=red@0.85:t=2')
  })

  it('gilt nur für Reels im Hochformat 9:16', () => {
    expect(istReelFormat(1080, 1920)).toBe(true)
    expect(istReelFormat(720, 1280)).toBe(true)
    expect(istReelFormat(1080, 1350)).toBe(false)
    expect(istReelFormat(1920, 1080)).toBe(false)
  })

  it('ein Verstoß heißt nachbessern, auch wenn der Kritiker „fertig“ schreibt', () => {
    const b = parseBewertung(antwort({ safeZone: { ok: true, verstoesse: [{ zeit: '3 s', was: 'Titel „Typ 2“ ragt oben in die Kontoleiste' }] } }))!
    expect(b.urteil).toBe('nachbessern')
    expect(b.safeZone?.ok).toBe(false)
    expect(b.aenderungen[0].was).toContain('In die Safe-Zone verschieben: Titel „Typ 2“')
  })

  it('ohne Verstoß bleibt „fertig“', () => {
    const b = parseBewertung(antwort({ safeZone: { ok: true, verstoesse: [] } }))!
    expect(b.urteil).toBe('fertig')
    expect(safeZoneGrenze(b)).toEqual([])
  })

  it('sperrt das Video als fertig, solange die letzte Bewertung einen Verstoß hat', () => {
    const b = parseBewertung(antwort({ safeZone: { ok: false, verstoesse: [{ zeit: '5 s', was: 'Unterzeile im Caption-Bereich' }] } }))!
    const g = safeZoneGrenze(b)
    expect(g).toHaveLength(1)
    expect(g[0]).toContain('5 s: Unterzeile im Caption-Bereich')
    expect(g[0]).toContain('nicht fertig')
    expect(safeZoneGrenze(undefined)).toEqual([])
  })

  it('der Kritiker bekommt den Auftrag nur bei Reels', () => {
    const basis = { blaetter: [{ datei: 'blatt-01.jpg', von: 0, bis: 4, abstand: 0.5 }], dauer: 15, hochformat: true, vergleich: [], runde: 1 }
    expect(bewertungPrompt({ ...basis, safeZone: true })).toContain('Die rote Linie in jedem Bild ist die Safe-Zone')
    expect(bewertungPrompt(basis)).not.toContain('rote Linie')
    expect(BEWERTUNG_SYSTEM).toContain('safeZone.verstoesse')
  })
})

describe('Alte Chat-Regeln werden Merksätze des Teams', () => {
  it('je Team jede Regel einmal, leere fallen weg', () => {
    const r = regelnAusChats([
      { team: 'content', titel: 'Reels Dezember', regeln: ['Immer in der Safe-Zone von Instagram bleiben.', 'ok', ''] },
      { team: 'content', titel: 'Advent', regeln: ['immer in der Safe-Zone von Instagram bleiben'] },
      { team: 'marketing', titel: 'Briefs', regeln: ['Immer in der Safe-Zone von Instagram bleiben.'] }
    ])
    expect(r).toEqual([
      { team: 'content', titel: 'Reels Dezember', regel: 'Immer in der Safe-Zone von Instagram bleiben.' },
      { team: 'marketing', titel: 'Briefs', regel: 'Immer in der Safe-Zone von Instagram bleiben.' }
    ])
    expect(IMMER).toBe('Immer (alle Aufgaben)')
  })

  it('der Gedächtnis-Pfleger macht aus „immer“ einen Merksatz für das ganze Team', () => {
    expect(CONSOLIDATOR_SYSTEM).toContain('gilt dann im ganzen Team, nicht nur in diesem Chat')
  })
})

describe('Content kennt die Safe-Zone vor dem Rendern', () => {
  it('steht in der Regel für Remotion-Projekte', () => {
    const s = executorSystem(TEAMS.find((t) => t.id === 'content')!, '/vault', [], '', { project: { name: 'reels', repo: 'x/reels', path: '/tmp/reels' } })
    expect(s).toContain('Safe-Zone für Reels (9:16, 1080 × 1920)')
  })
})
