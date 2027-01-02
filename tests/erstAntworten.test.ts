import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ChatStore } from '../src/main/chats'
import { ANTWORT_PLAN_RULE, executorPrompt, executorSystem, GESPRAECH_REGEL, orchestratorSystem } from '../src/main/prompts'
import { letzteAntworten } from '../src/shared/verlauf'
import { TEAMS, type ChatMessage } from '../src/shared/types'
import { absender } from '../src/renderer/src/labels'
import { NOTE, PASS, setup, team } from './pipelineSetup'

const plan = (extra: object): string => JSON.stringify({ komplexitaet: 'S', modell: 'standard', kriterien: ['Ton ist leise'], auftrag: 'Ton ändern.', ...extra })
const roblox = TEAMS.find((t) => t.id === 'roblox')!

describe('Erst antworten, dann arbeiten', () => {
  it('die Antwort des Teams steht im Chat, bevor die Ausführung beginnt', async () => {
    const said: { text: string; zwischen?: boolean; laeufe: number }[] = []
    const s = setup({ orchestrator: [plan({ antwort: 'Ich mache den Ton leiser.' })], executor: ['Fertig.'], analyzer: [PASS], consolidator: [NOTE] }, 1000, {
      say: (_t, role, _w, text, _c, extra) => void (role === 'assistant' && said.push({ text, zwischen: extra?.zwischen, laeufe: s.calls.filter((c) => c.role === 'executor').length }))
    })
    await s.p.start(team, 'Mach den Ton leiser')
    expect(said).toEqual([{ text: 'Ich mache den Ton leiser.', zwischen: true, laeufe: 0 }, { text: 'Fertig.', zwischen: undefined, laeufe: 1 }])
    expect(s.calls[0]).toMatchObject({ role: 'orchestrator', stream: true })
    expect(s.calls[1].prompt).toContain('Das hast du Thomas gerade schon geantwortet')
  })
  it('fehlt die Antwort, sagt das Team trotzdem, woran es sich misst', async () => {
    const s = setup({ orchestrator: [plan({})], executor: ['Fertig.'], analyzer: [PASS], consolidator: [NOTE] })
    await s.p.start(team, 'Mach den Ton leiser')
    expect(s.said.some((x) => x.startsWith('assistant::Verstanden, ich fange an.') && x.includes('- Ton ist leise'))).toBe(true)
  })
  it('bei einer Rückfrage kommt nur die Frage', async () => {
    const s = setup({ orchestrator: [JSON.stringify({ rueckfrage: 'Welcher Ton?', antwort: 'Ich fange an.' })] })
    await s.p.start(team, 'Mach den Ton leiser')
    expect(s.said.filter((x) => x.startsWith('assistant'))).toEqual(['assistant:Planer:Welcher Ton?'])
  })
  it('Zwischenmeldungen stehen im Chat und zählen bei der Prüfung mit', async () => {
    const s = setup({ orchestrator: [plan({ antwort: 'Ich sehe nach.' })], executor: [], analyzer: [PASS], consolidator: [NOTE] }, 1000, {})
    const run = (s.p as unknown as { d: { run: (l: string, r: { role: string }) => Promise<unknown> } }).d
    const alt = run.run
    run.run = async (l, r) => {
      if (r.role !== 'executor') return alt(l, r)
      s.p.zwischenmeldung(s.p.task(team)!.id, '**Zum Menü:** Taste M.')
      return { text: 'Ton ist leiser.', sessionId: 'x', tokens: 1, costUsd: 0.001 }
    }
    await s.p.start(team, 'Ton leiser, und wie öffne ich das Menü')
    expect(s.said).toContain('assistant::**Zum Menü:** Taste M.')
    expect(s.calls.find((c) => c.role === 'analyzer')!.prompt).toContain('Taste M.')
    expect(s.p.task(team)!.result).toBe('Ton ist leiser.')
  })
  it('Regeln: Planer antwortet zuerst, Ausführer beantwortet Fragen vor dem Umbau', () => {
    const o = orchestratorSystem(roblox)
    expect(o).toContain(ANTWORT_PLAN_RULE)
    expect(o.indexOf('"antwort"')).toBeLessThan(o.indexOf('"art"'))
    expect(executorSystem(roblox, '/v', [])).toContain(GESPRAECH_REGEL)
    expect(executorPrompt({ komplexitaet: 'S', modell: 'standard', kriterien: [], auftrag: 'x' })).not.toContain('schon geantwortet')
  })
})

describe('Eine Stimme', () => {
  it('innere Rollen heißen wie das Team, andere Absender bleiben', () => {
    for (const w of [undefined, 'Planer', 'Master', 'Haiku', 'Kritik', 'Kritiker', 'BaxOS']) expect(absender('Roblox', 'assistant', w)).toBe('Roblox')
    expect(absender('Roblox', 'note', 'Blender')).toBe('Blender')
    expect(absender('Roblox', 'error')).toBe('Fehler')
  })
})

describe('Chat speichert Zwischenmeldungen und Arbeitszeile', () => {
  const at = '2026-01-02T15:00:00.000Z'
  it('bleibt nach einem Neustart lesbar, offene Arbeit ist dann geschlossen', () => {
    const dir = mkdtempSync(join(tmpdir(), 'chat-'))
    try {
      const store = (): ChatStore => new ChatStore(dir, join(dir, 'chats.json'))
      const a = store()
      const c = a.create('roblox')
      a.arbeit(c.id, { id: 'w', role: 'note', text: '', at, arbeit: { von: at, anzahl: 1, schritte: [{ at, art: 'lesen', was: 'a' }], jetzt: 'Liest a' } })
      a.push(c.id, { id: 'z', role: 'assistant', text: 'Antwort', at, zwischen: true })
      expect(a.get(c.id)!.unread).toBeUndefined()
      expect(JSON.parse(readFileSync(join(dir, `${c.id}.json`), 'utf8')).messages.map((m: ChatMessage) => m.id)).toEqual(['z', 'w'])
      expect(store().messages(c.id)[1].arbeit).toEqual({ von: at, bis: at, fertig: true, anzahl: 1, schritte: [{ at, art: 'lesen', was: 'a' }] })
      a.push(c.id, { id: 'e', role: 'assistant', text: 'Ergebnis', at })
      expect(a.get(c.id)!.unread).toBe(true)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
  it('Zwischenmeldungen verdrängen keine Ergebnisse aus dem Verlauf', () => {
    const t = letzteAntworten([{ id: '1', role: 'user', text: 'Frage', at }, { id: '2', role: 'assistant', text: 'Ich fange an', at, zwischen: true }, { id: '3', role: 'assistant', text: 'Ergebnis', at }])
    expect(t).toContain('Ergebnis')
    expect(t).toContain('Frage')
    expect(t).not.toContain('Ich fange an')
  })
})
