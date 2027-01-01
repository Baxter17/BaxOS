import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { toolVerdict } from '../src/main/policy'
import { executorPrompt, executorSystem, WEB_REGEL } from '../src/main/prompts'
import { loadSettings, MODELL_STAND } from '../src/main/settings'
import { TEAMS, type Plan, type Task } from '../src/shared/types'
import { NOTE, PASS, PLAN, setup, team } from './pipelineSetup'

/* Etappe 1: BaxOS nimmt den Modellen nichts weg, was sie in der Claude App haben. */

describe('WEB: suchen und lesen ohne Rückfrage, nichts Geheimes nach außen', () => {
  const roots = { cwd: '/p', read: ['/p'], write: [] }
  const v = (tool: string, input: Record<string, unknown>) => toolVerdict(tool, input, roots).verdict
  it('normale Suche und öffentliche Seiten laufen', () => {
    expect(v('WebSearch', { query: 'Kaution Frist Rückzahlung BGH 2026' })).toBe('allow')
    expect(v('WebFetch', { url: 'https://www.gesetze-im-internet.de/bgb/__551.html', prompt: 'Was steht da?' })).toBe('allow')
    expect(v('WebFetch', { url: 'http://example.com/a' })).toBe('allow')
  })
  it('eigenes Netz, Zugangsdaten, Dateien und leere Angaben sind gesperrt', () => {
    for (const url of ['http://localhost:3000', 'https://192.168.1.1/', 'https://169.254.169.254/latest', 'https://a:b@example.com', 'file:///etc/passwd', '']) expect(v('WebFetch', { url })).toBe('deny')
    expect(v('WebSearch', {})).toBe('deny')
  })
  it('Schlüssel und lange Texte gehen nicht hinaus', () => {
    expect(v('WebSearch', { query: `was ist ghp_${'a'.repeat(36)}` })).toBe('deny')
    expect(v('WebFetch', { url: `https://example.com/?k=sk-ant-${'x'.repeat(30)}` })).toBe('deny')
    expect(v('WebFetch', { url: `https://example.com/?d=${'x'.repeat(600)}` })).toBe('deny')
    expect(v('WebSearch', { query: 'wort '.repeat(100) })).toBe('deny')
  })
  it('jedes Team kennt die Regel', () => {
    for (const t of TEAMS) expect(executorSystem(t, '/v', [])).toContain(WEB_REGEL)
  })
})

describe('ORIGINAL: der Text von Thomas steht vorn', () => {
  const plan: Plan = { komplexitaet: 'M', modell: 'standard', kriterien: ['Vollständig'], auftrag: 'Kurzfassung' }
  it('vor dem Plan, der nur Hilfe ist', () => {
    const p = executorPrompt(plan, undefined, undefined, undefined, 'Mein ganzer Text')
    expect(p.indexOf('Mein ganzer Text')).toBeLessThan(p.indexOf('Plan dazu, als Hilfe:\nKurzfassung'))
  })
  it('gleicher Text steht nur einmal', () => {
    const p = executorPrompt({ ...plan, art: 'frage', auftrag: 'Was ist neu?' }, undefined, undefined, undefined, 'Was ist neu?')
    expect(p.split('Was ist neu?')).toHaveLength(2)
  })
})

describe('GESPRÄCH: ein Chat ist eine Sitzung', () => {
  const ctx = { executorContext: (_t: Task, fortgesetzt?: boolean) => (fortgesetzt ? 'OHNE VERLAUF' : 'MIT VERLAUF') }
  const drei = () => setup({ orchestrator: [PLAN, PLAN, PLAN], executor: ['a', 'b', 'c'], analyzer: [PASS, PASS, PASS], consolidator: [NOTE, NOTE, NOTE] }, 1000, ctx)
  const exec = (s: ReturnType<typeof setup>) => s.calls.filter((c) => c.role === 'executor')

  it('die zweite Nachricht setzt die Sitzung fort, mit Ersatz, falls sie weg ist', async () => {
    const s = drei()
    await s.p.start(team, 'Drei Hooks', undefined, {}, 'chat-a')
    await s.p.start(team, 'Den zweiten kürzer', undefined, {}, 'chat-a')
    const [a, b] = exec(s)
    expect(a).toMatchObject({ resume: undefined })
    expect(a.prompt).toContain('MIT VERLAUF')
    expect(b).toMatchObject({ resume: 'sess-1', gespraech: true })
    expect(b.prompt).toContain('OHNE VERLAUF')
    expect(b.prompt).toContain('Den zweiten kürzer')
    expect(b.fallbackPrompt).toContain('MIT VERLAUF')
    expect(b.fallbackPrompt).not.toContain('Du kennst das bisherige Gespräch')
  })
  it('anderer Chat oder anderes Team beginnt neu', async () => {
    const s = drei()
    await s.p.start(team, 'Drei Hooks', undefined, {}, 'chat-a')
    await s.p.start(team, 'Etwas anderes', undefined, {}, 'chat-b')
    await s.p.start('design', 'Ein Logo', undefined, {}, 'chat-a')
    expect(exec(s).map((c) => c.resume)).toEqual([undefined, undefined, undefined])
  })
  it('nach einem Fehler, aus der Cloud oder solange die Sitzung belegt ist: neue Sitzung', async () => {
    const alt = (p: Partial<Task>): Task => ({ id: 'alt', team, chatId: 'chat-a', text: 'x', status: 'freigegeben', attempts: 1, tokens: 0, budget: 0, createdAt: '2026-12-01T00:00:00.000Z', sessionId: 's-alt', plan: JSON.parse(PLAN), ...p })
    const resume = async (...list: Task[]) => {
      const s = drei()
      s.p.restore(list)
      await s.p.start(team, 'Weiter', undefined, {}, 'chat-a')
      return exec(s)[0].resume
    }
    expect(await resume(alt({}))).toBe('s-alt')
    expect(await resume(alt({ status: 'fehler' }))).toBeUndefined()
    expect(await resume(alt({ remote: { state: 'fertig' } as Task['remote'] }))).toBeUndefined()
    expect(await resume(alt({ id: 'offen', status: 'wartet', createdAt: '2026-11-30T00:00:00.000Z' }), alt({}))).toBeUndefined()
  })
  it('verworfenes Ergebnis: das Gespräch geht weiter, mit Hinweis; Webinhalte bleiben vermerkt', async () => {
    const s = drei()
    s.p.restore([{ id: 'alt', team, chatId: 'chat-a', text: 'x', status: 'verworfen', attempts: 1, tokens: 0, budget: 0, createdAt: '2026-12-01T00:00:00.000Z', sessionId: 's-alt', webContent: true, plan: JSON.parse(PLAN) }])
    await s.p.start(team, 'Mach es anders', undefined, {}, 'chat-a')
    expect(exec(s)[0].prompt).toContain('hat Thomas verworfen')
    expect(s.p.task(team)?.webContent).toBe(true)
  })
})

describe('MODELL: Ausführung ab Werk mit opus', () => {
  const datei = (o: unknown): string => {
    const f = join(mkdtempSync(join(tmpdir(), 'baxos-modell-')), 'settings.json')
    if (o) writeFileSync(f, JSON.stringify(o))
    return f
  }
  const alt = { orchestrator: 'opus', executorDefault: 'sonnet', executorHeavy: 'opus', analyzer: 'haiku', critic: 'sonnet' }
  it('neu und aus alten Dateien einmalig gehoben', () => {
    expect(loadSettings(datei(null)).models.executorDefault).toBe('opus')
    const f = datei({ models: alt })
    expect(loadSettings(f).models.executorDefault).toBe('opus')
    expect(JSON.parse(readFileSync(f, 'utf8')).modellStand).toBe(MODELL_STAND)
  })
  it('danach gilt, was Thomas wählt, und eigene Modelle bleiben', () => {
    expect(loadSettings(datei({ models: alt, modellStand: MODELL_STAND })).models.executorDefault).toBe('sonnet')
    expect(loadSettings(datei({ models: { ...alt, executorDefault: 'fable' } })).models.executorDefault).toBe('fable')
  })
})
