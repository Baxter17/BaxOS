import { describe, expect, it } from 'vitest'
import { pruefName } from '../src/main/pipeline'
import { fail, NOTE, PLAN, setup, team } from './pipelineSetup'
import { KRITIKER_WARNUNG } from '../src/main/videoTool'
import { REMOTION_EXECUTOR_RULE } from '../src/main/prompts'

describe('Content und Marketing: nur die festen Sperren zählen', () => {
  it('ohne Sperre: keine Prüfung, keine Kritik, Hinweise stehen beim Ergebnis', async () => {
    const s = setup({ orchestrator: [PLAN], executor: ['Reel fertig'], analyzer: [fail('Pausen stimmen nicht')], consolidator: [NOTE] }, 1000, { nurSperren: () => true, hinweise: async () => ['Erzähler: Szene 2 liest den Titel vor.'] })
    await s.p.start(team, 'Reel für den 13.12.')
    expect(s.p.task(team)).toMatchObject({ status: 'freigegeben', attempts: 1 })
    expect(s.calls.some((c) => c.role === 'analyzer' || c.role === 'critic')).toBe(false)
    expect(s.said.join('\n')).toContain('note:BaxOS:Hinweise (sperren nicht, nur zur Info)')
    expect(s.said.join('\n')).toContain('Szene 2 liest den Titel vor')
  })

  it('Safe-Zone sperrt weiter, die Karte nennt Prüfung und Grund vorn', async () => {
    const sz = 'Safe-Zone: Der Kritiker fand Text außerhalb der Safe-Zone (0:03: Titel zu weit oben).'
    const s = setup({ orchestrator: [PLAN], executor: ['v1', 'v2', 'v3'], consolidator: [NOTE] }, 1000, { nurSperren: () => true, gate: async () => [sz] })
    await s.p.start(team, 'Reel für den 13.12.')
    expect(s.p.task(team)?.status).toBe('eskaliert')
    const karte = s.items.find((i) => i.kind === 'eskalation')!
    expect(karte.detail.split('\n')[0]).toContain('Gesperrt von der festen Prüfung (Safe-Zone).')
    expect(karte.detail).toContain('Woran: Safe-Zone: Der Kritiker fand Text außerhalb der Safe-Zone (0:03: Titel zu weit oben).')
    expect(karte.detail.split('\n').pop()).toMatch(/^Aufgabe: „Reel für den 13\.12\.“/)
  })

  it('andere Teams prüfen wie bisher', async () => {
    const s = setup({ orchestrator: [PLAN], executor: ['v1', 'v2', 'v3'], analyzer: [fail('a'), fail('b'), fail('c')], consolidator: [NOTE] }, 1000, { nurSperren: () => false })
    await s.p.start(team, 'x')
    expect(s.calls.some((c) => c.role === 'analyzer')).toBe(true)
    expect(s.items.find((i) => i.kind === 'eskalation')?.detail.split('\n')[0]).toContain('Abgleich mit dem Plan')
  })

  it('Kurzname der Prüfung', () => {
    expect(pruefName('Safe-Zone: x')).toBe('Safe-Zone')
    expect(pruefName('Erzähler: x')).toBe('Erzähler')
    expect(pruefName('npm test rot')).toBe('Projekttests')
  })
})

describe('Kritiker parallel', () => {
  it('keine Grenze, Hinweis ab 5', () => {
    expect(KRITIKER_WARNUNG).toBe(5)
  })
  it('Content bessert selbst nach, bis die Mindestlatte erreicht ist (Thomas, 2026-12-22)', () => {
    expect(REMOTION_EXECUTOR_RULE).toContain('bis die Mindestlatte erreicht ist')
  })
})
