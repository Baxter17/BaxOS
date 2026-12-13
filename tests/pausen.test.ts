import { describe, expect, it } from 'vitest'
import { ERZAEHLER_REGEL, erzaehlerMaengel, ohnePausen, pausenMaengel, satzZeiten, satzZeitenText } from '../src/shared/erzaehler'
import { parseDrehbuch } from '../src/shared/video'

/** Zeichen-Ausrichtung wie von ElevenLabs: jedes Zeichen 0,05 s, Pausen-Zeichen tragen die Pausenlänge. */
const ausrichtung = (text: string, pause = 0.8): { characters: string[]; character_start_times_seconds: number[]; character_end_times_seconds: number[] } => {
  const characters = [...text]
  const a: number[] = []
  const b: number[] = []
  let t = 0
  let tag = false
  for (const c of characters) {
    if (c === '<') tag = true
    const d = tag ? pause / 'break time="0.8s" />'.length : 0.05
    a.push(t)
    t += d
    b.push(t)
    if (c === '>') tag = false
  }
  return { characters, character_start_times_seconds: a, character_end_times_seconds: b }
}

describe('Pausen im Erzähler', () => {
  it('Pausen-Zeichen sind kein Zitat und kein Mangel', () => {
    expect(erzaehlerMaengel('Kennst du das? <break time="0.8s" /> Die Frist ist um.')).toEqual([])
    expect(erzaehlerMaengel("Und dann? <break time='1.5s'/> Ein Foto, fertig.")).toEqual([])
    expect(ohnePausen('Kennst du das? <break time="0.8s" /> Die Frist ist um.')).toBe('Kennst du das? Die Frist ist um.')
  })
  it('zu lange Pause und fremde Tags werden genannt, echte Zitate weiter', () => {
    expect(pausenMaengel('A <break time="4s" /> B')[0]).toContain('zu lang')
    expect(pausenMaengel('A <break time="500ms" /> B')).toEqual([])
    expect(pausenMaengel('A <emphasis>B</emphasis>')[0]).toContain('Unbekanntes Zeichen')
    expect(erzaehlerMaengel('Er sagt: „Zu spät.“ <break time="0.5s" />')[0]).toContain('Anführungszeichen')
  })
  it('Zeitliste: Start, Ende und Pause je Satz, Tags zählen nicht als Text', () => {
    const z = satzZeiten(ausrichtung('Kennst du das? <break time="0.8s" /> Die Frist ist um.'))
    expect(z.map((x) => x.satz)).toEqual(['Kennst du das?', 'Die Frist ist um.'])
    expect(z[0].von).toBe(0)
    expect(z[0].pauseDanach).toBeGreaterThanOrEqual(0.8)
    expect(z[1].pauseDanach).toBe(0)
    expect(satzZeitenText(z)).toMatch(/^1\. 0,00–0,70 s, Pause 0,\d\d s: Kennst du das\?\n2\. /)
  })
  it('Zahlen mit Punkt beenden keinen Satz', () => {
    expect(satzZeiten(ausrichtung('Das kostet 1.200 Euro im Jahr. Ganz schön viel.')).map((x) => x.satz)).toEqual(['Das kostet 1.200 Euro im Jahr.', 'Ganz schön viel.'])
  })
  it('im Drehbuch keine Tags, Pausen über dauer', () => {
    const r = parseDrehbuch({ titel: 'T', format: '9:16', szenen: [{ typ: 'aussage', text: 'Ein Foto statt Zettelwirtschaft.', sprecher: 'Und dann? <break time="1s" /> Ruhe.' }] })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.fehler[0]).toContain('"dauer" der Szene')
  })
  it('Regel erklärt Pausen, Zeitliste und „am Stück schreiben“', () => {
    expect(ERZAEHLER_REGEL).toContain('<break time="0.8s" />')
    expect(ERZAEHLER_REGEL).toContain('.zeiten.json')
    expect(ERZAEHLER_REGEL).toContain('„Am Stück“ heißt am Stück schreiben')
  })
})
