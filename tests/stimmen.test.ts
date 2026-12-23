import { describe, expect, it } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { StimmenVerlauf, stimmenLaden, stimmenLesen, stimmenText } from '../src/main/stimmen'
import { parseDrehbuch } from '../src/shared/video'
import { sonderBrowser } from '../src/main/anfrageFreigabe'
import { autoSchritt, urteilSchluessel, UrteilSpeicher } from '../src/main/autoFreigabe'
import { skillAusVideo } from '../src/main/watch'
import { STIMMEN_RULE } from '../src/main/prompts'

const A = 'AAAAAAAAAAAAAAAAAAAA'
const B = 'BBBBBBBBBBBBBBBBBBBB'
const C = 'CCCCCCCCCCCCCCCCCCCC'
const D = 'DDDDDDDDDDDDDDDDDDDD'

describe('Stimmen (ElevenLabs über BaxOS)', () => {
  it('liest die Stimmen des Kontos, ungültige fallen weg', () => {
    const s = stimmenLesen({ voices: [{ voice_id: A, name: 'Sarah', labels: { gender: 'female', accent: 'german' } }, { voice_id: 'x;rm', name: 'kaputt' }, { voice_id: A, name: 'doppelt' }, null] })
    expect(s).toEqual([{ id: A, name: 'Sarah', merkmale: ['female', 'german'] }])
    expect(stimmenLesen('quatsch')).toEqual([])
  })

  it('schickt den Schlüssel nur im Kopf an api.elevenlabs.io', async () => {
    const calls: { url: string; headers: Record<string, string> }[] = []
    const r = await stimmenLaden('geheim', async (url, init) => {
      calls.push({ url, headers: init.headers })
      return { ok: true, status: 200, json: async () => ({ voices: [{ voice_id: B, name: 'Max' }] }), text: async () => '' }
    })
    expect(r.map((x) => x.id)).toEqual([B])
    expect(calls[0].url).toBe('https://api.elevenlabs.io/v1/voices')
    expect(calls[0].headers['xi-api-key']).toBe('geheim')
  })

  it('erklärt fehlende Rechte verständlich', async () => {
    await expect(stimmenLaden('k', async () => ({ ok: false, status: 401, json: async () => ({}), text: async () => '' }))).rejects.toThrow(/Voices: Read/)
  })

  it('merkt sich die zuletzt benutzten Stimmen, neueste zuerst und ohne Doppel', () => {
    const v = new StimmenVerlauf(join(mkdtempSync(join(tmpdir(), 'stimmen-')), 'video', 'verlauf.json'))
    expect(v.zuletzt()).toEqual([])
    v.merken(A, 'Reel 1', '2026-12-01T00:00:00Z')
    v.merken(A, 'Reel 2', '2026-12-02T00:00:00Z')
    v.merken(B, 'Reel 3', '2026-12-03T00:00:00Z')
    v.merken(C, 'Reel 4', '2026-12-04T00:00:00Z')
    v.merken('ungültig!', 'x')
    expect(v.zuletzt()).toEqual([C, B, A])
    expect(v.zuletzt(2)).toEqual([C, B])
    expect(v.alle()).toHaveLength(4)
  })

  it('markiert Standard und zuletzt benutzte Stimmen in der Liste', () => {
    const t = stimmenText(
      [
        { id: A, name: 'Max', merkmale: ['male'] },
        { id: D, name: 'Sarah', merkmale: ['female'] }
      ],
      { standard: A, zuletzt: [A], verlauf: [{ voice: A, titel: 'Advent 10.12.', at: '2026-12-10T08:00:00Z' }] }
    )
    expect(t).toContain(`${A} | Max | male | Standard in den Einstellungen, zuletzt benutzt`)
    expect(t).toContain(`${D} | Sarah | female`)
    expect(t).not.toContain(`${D} | Sarah | female |`)
    expect(t).toContain('Max (2026-12-10, Advent 10.12.)')
  })
})

describe('Drehbuch mit eigener Stimme', () => {
  const basis = { titel: 'Advent 11.12.', szenen: [{ typ: 'aussage', text: 'Hallo', sprecher: 'Hallo' }] }
  it('nimmt eine gültige Stimmen-ID an', () => {
    const r = parseDrehbuch({ ...basis, stimme: D })
    expect(r.ok && r.drehbuch.stimme).toBe(D)
  })
  it('ohne stimme bleibt das Feld weg (Standard aus den Einstellungen)', () => {
    const r = parseDrehbuch(basis)
    expect(r.ok && 'stimme' in r.drehbuch).toBe(false)
  })
  it('lehnt eine ungültige ID ab', () => {
    const r = parseDrehbuch({ ...basis, stimme: '../../etc' })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.fehler.join(' ')).toMatch(/stimmen_liste/)
  })
})

describe('Regel für die Teams', () => {
  it('verbietet eigene Aufrufe an ElevenLabs und verlangt Abwechslung', () => {
    expect(STIMMEN_RULE).toContain('stimmen_liste')
    expect(STIMMEN_RULE).toContain('Ruf ElevenLabs nie selbst auf')
    expect(STIMMEN_RULE).toContain('Du wartest nicht, bis Thomas sie umstellt')
  })
})

describe('Chrome im Auto-Modus', () => {
  const klick = (s: string): ReturnType<typeof sonderBrowser> => sonderBrowser('computer', { action: 'left_click', coordinate: [1, 2], action_summary: s })
  it('Cookie-Banner und Auswahl bestätigen laufen ohne Karte', () => {
    for (const s of ['Accepts the cookie banner', 'Akzeptiert alle Cookies', 'Confirms the voice selection', 'Bestätigt die Auswahl der Stimme', 'Erlaubt notwendige Cookies']) expect([s, autoSchritt(klick(s), 'chrome')]).toEqual([s, 'frei'])
  })
  it('Senden, Posten, Kaufen, Löschen und Hochladen fragen weiter', () => {
    for (const s of ['Accepts cookies and posts the reel', 'Confirms the voice purchase', 'Bestätigt die Auswahl und sendet sie', 'Confirms deletion of the voice', 'Uploads the reference image', 'Accepts the terms', 'Confirms the order']) expect([s, autoSchritt(klick(s), 'chrome')]).toEqual([s, 'fragen'])
  })
  it('merkt ein Urteil nur für genau diese Chrome-Aktion', () => {
    const u = new UrteilSpeicher()
    const a = { kind: 'chrome', key: 'chrome:claude-in-chrome', input: '{"action":"left_click","coordinate":[1,2]}' }
    const b = { kind: 'chrome', key: 'chrome:claude-in-chrome', input: '{"action":"left_click","coordinate":[5,9]}' }
    u.set('t1', urteilSchluessel(a), false)
    expect(u.get('t1', urteilSchluessel(a))).toBe(false)
    expect(u.get('t1', urteilSchluessel(b))).toBeUndefined()
    expect(urteilSchluessel({ kind: 'bash', key: 'bash:npm test', input: 'npm test' })).toBe('bash:npm test')
  })
})

describe('Skill-Vorschläge aus Videos', () => {
  const schritte = ['Hook', 'Punkt 1', 'Punkt 2', 'Logo']
  it('keine aus eigenen, gerenderten Reels', () => {
    expect(skillAusVideo({ source: 'generiert', tags: [] }, schritte)).toBe(false)
    expect(skillAusVideo({ source: 'drop', tags: ['remotion', 'generiert'] }, schritte)).toBe(false)
  })
  it('weiter aus fremden Videos mit mindestens 3 Schritten', () => {
    expect(skillAusVideo({ source: 'url', tags: [] }, schritte)).toBe(true)
    expect(skillAusVideo({ source: 'url', tags: [] }, schritte.slice(0, 2))).toBe(false)
  })
})
