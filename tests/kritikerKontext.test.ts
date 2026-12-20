import { describe, expect, it } from 'vitest'
import { kritikerKontext, stilSkills, AUFTRAG_MAX, type KritikerKontextDeps } from '../src/main/kritikerKontext'
import { bewertungText, parseBewertung, KRITERIEN, type Bewertung } from '../src/shared/videoBewertung'
import type { SkillInfo, TeamId } from '../src/shared/types'

const skill = (team: TeamId, slug: string, name: string, description = ''): SkillInfo => ({ team, slug, name, description, version: '1.0.0', updated: '', versions: [] })
const ALLE = [
  skill('content', 'pixel-rpg', 'Pixel RPG', 'Reels im Look eines 16-Bit-Rollenspiels'),
  skill('content', 'remotion-best-practices', 'Remotion Best Practices', 'Regeln für Remotion'),
  skill('marketing', 'video-brief', 'Video-Brief', 'Drehbuch für ein Motion-Design-Reel (Stil aus der Vergleichs-Bibliothek)'),
  skill('content', 'mvp-quest', 'MVP Quest', 'Eigene Serie'),
  skill('content', 'quest-stil', 'Quest-Stil', 'Unser Look')
]
const BODY: Record<string, string> = {
  'pixel-rpg': 'Pixel-Art mit 4-px-Raster, Palette mit 16 Farben.',
  'remotion-best-practices': 'Nutze Sequence und spring.',
  'video-brief': 'Schreib ein Drehbuch.',
  'mvp-quest': 'Alles als Voxel-Welt, Figuren aus Würfeln.',
  'quest-stil': 'Weiche Kanten.'
}
const body = (s: SkillInfo): string => BODY[s.slug] ?? ''

const bewertung = (gesamt: number, noten: number[]): Bewertung => ({ ...parseBewertung(JSON.stringify({ gesamt, kriterien: KRITERIEN.map((k, i) => ({ name: k.name, note: noten[i] ?? 7 })), aenderungen: [{ zeit: '3 s', was: 'Sprite ganzzahlig skalieren' }], urteil: 'nachbessern' }))! })

const deps = (o: Partial<KritikerKontextDeps> = {}): KritikerKontextDeps => {
  const tasks: Record<string, { id: string; team: TeamId; text: string; original?: string; skillsUsed?: string[]; auftragVon?: { taskId: string; team: TeamId } }> = {
    wurzel: { id: 'wurzel', team: 'marketing', text: 'lang mit Zusätzen', original: 'Mach ein Reel zum Adventskalender mit /pixel-rpg' },
    kind: { id: 'kind', team: 'content', text: 'Baue das Reel', auftragVon: { taskId: 'wurzel', team: 'marketing' }, skillsUsed: ['content/remotion-best-practices'] },
    alt: { id: 'alt', team: 'content', text: 'Reel bauen', original: 'Altes Reel im Quest-Stil', skillsUsed: ['content/quest-stil'] },
    verbessern: { id: 'verbessern', team: 'content', text: 'Verbessern: Video „X“ (Karte v1).' }
  }
  return {
    task: tasks.kind as never,
    byId: (id) => (tasks[id] as never) ?? null,
    produktionen: () => [],
    bewertungText: () => undefined,
    skills: { list: () => ALLE, body: (_t, slug) => BODY[slug] ?? '' },
    ...o
  }
}

describe('KRITIKER-KONTEXT: Ziel, Stil und Vorfassung für video_bewerten', () => {
  it('Ziel ist der Wortlaut der obersten Aufgabe, gekürzt', () => {
    const k = kritikerKontext(deps())
    expect(k.auftrag).toBe('Mach ein Reel zum Adventskalender mit /pixel-rpg')
    const lang = kritikerKontext(deps({ task: { id: 'x', team: 'content', text: 'a'.repeat(5000) }, byId: () => null }))
    expect(lang.auftrag).toHaveLength(AUFTRAG_MAX)
    expect(kritikerKontext(deps({ task: null })).auftrag).toBeUndefined()
  })

  it('Stil aus dem genannten Skill, Allzweck-Skills nicht', () => {
    const k = kritikerKontext(deps())
    expect(k.stil).toBe('Skill „Pixel RPG“ (/pixel-rpg):\nPixel-Art mit 4-px-Raster, Palette mit 16 Farben.')
    expect(k.stil).not.toContain('Sequence')
    // Kein Skill genannt und keiner mit Look benutzt: kein Stil.
    expect(kritikerKontext(deps({ task: { id: 'x', team: 'content', text: 'Reel bauen /remotion-best-practices /video-brief', skillsUsed: ['marketing/video-brief'] }, byId: () => null })).stil).toBeUndefined()
  })

  it('stilSkills: Name im Text, Look im Skill-Text, benutzte Skills nur mit Look im Namen oder in der Beschreibung', () => {
    expect(stilSkills(['Im Stil von Pixel RPG bitte'], [], ALLE, body).map((s) => s.slug)).toEqual(['pixel-rpg'])
    // Genannt ohne Look-Wort im Kopf, aber der Skill-Text nennt Voxel.
    expect(stilSkills(['mit /mvp-quest'], [], ALLE, body).map((s) => s.slug)).toEqual(['mvp-quest'])
    expect(stilSkills([''], ['content/quest-stil', 'content/remotion-best-practices', 'marketing/video-brief'], ALLE, body).map((s) => s.slug)).toEqual(['quest-stil'])
    // Höchstens zwei, genannte zuerst.
    expect(stilSkills(['/pixel-rpg /mvp-quest'], ['content/quest-stil'], ALLE, body).map((s) => s.slug)).toEqual(['pixel-rpg', 'mvp-quest'])
    // Gleicher Kurzname in zwei Teams: das bauende Team gewinnt.
    const zwei = [skill('marketing', 'pixel-rpg', 'Pixel RPG', 'Marketing-Fassung'), ...ALLE]
    expect(stilSkills(['/pixel-rpg'], [], zwei, body, 'content')[0].team).toBe('content')
  })

  it('zweite Runde im selben Auftrag: Noten der letzten Bewertung mit Länge', () => {
    const k = kritikerKontext(deps({ letzte: { bewertung: bewertung(6.8, [7, 7, 7, 7, 7, 5, 8]), runde: 1, dauer: 15 } }))
    expect(k.vorFassung).toMatchObject({ gesamt: 6.8, runde: 1, dauer: 15, aenderungen: [{ zeit: '3 s', was: 'Sprite ganzzahlig skalieren' }] })
    expect(k.vorFassung!.kriterien.find((x) => x.name === 'Bildqualität')?.note).toBe(5)
    expect(kritikerKontext(deps()).vorFassung).toBeUndefined()
  })

  it('Verbessern: Ziel und Stil aus der Produktion der alten Fassung, Vorfassung aus dem Studio, sonst aus der Bewertungskarte', () => {
    const studio = { aufgaben: [{ id: 'alt' }], video: { karte: 'v1' }, bewertung: { runde: 1, gesamt: 6.8, urteil: 'nachbessern' as const, kriterien: [{ name: 'Bildqualität', note: 5 }], aenderungen: [{ zeit: '2 s', was: 'crf 18' }], karte: 'v1' } }
    const k = kritikerKontext(deps({ task: { id: 'verbessern', team: 'content', text: 'Verbessern' }, verbessern: { alt: 'v1', modus: 'nachher' }, produktionen: () => [studio] }))
    expect(k.auftrag).toBe('Altes Reel im Quest-Stil')
    expect(k.stil).toContain('Skill „Quest-Stil“')
    expect(k.vorFassung).toEqual({ gesamt: 6.8, runde: 1, kriterien: [{ name: 'Bildqualität', note: 5 }], aenderungen: [{ zeit: '2 s', was: 'crf 18' }] })
    // Ohne Länge: eine neue Fassung darf kürzer sein.
    expect(k.vorFassung).not.toHaveProperty('dauer')
    // Wünsche prüfen: dieselbe Fassung.
    expect(kritikerKontext(deps({ verbessern: { alt: 'v1', modus: 'vorher' }, produktionen: () => [studio] })).vorFassung?.dieselbe).toBe(true)
    // Nach „Wünsche prüfen“ in derselben Aufgabe gilt dessen Bewertung (frischer als das Studio).
    expect(kritikerKontext(deps({ verbessern: { alt: 'v1', modus: 'nachher' }, produktionen: () => [studio], letzte: { bewertung: bewertung(6.2, []), runde: 0, dauer: 15 } })).vorFassung).toMatchObject({ gesamt: 6.2 })
    // Ohne Studio: aus dem Text der Bewertungskarte.
    const text = bewertungText(bewertung(6.8, [7, 7, 7, 7, 7, 5, 8]), 1)
    const ausKarte = kritikerKontext(deps({ verbessern: { alt: 'v1', modus: 'nachher' }, bewertungText: (id) => (id === 'v1' ? text : undefined) }))
    expect(ausKarte.vorFassung).toMatchObject({ gesamt: 6.8, runde: 1 })
    expect(ausKarte.vorFassung!.kriterien).toHaveLength(KRITERIEN.length)
    // Nichts gefunden: keine Vorfassung, kein Fehler.
    expect(kritikerKontext(deps({ verbessern: { alt: 'v1', modus: 'nachher' }, produktionen: () => { throw new Error('kaputt') } })).vorFassung).toBeUndefined()
  })
})
