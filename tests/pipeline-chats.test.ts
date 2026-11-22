import { describe, expect, it } from 'vitest'
import { Pipeline, type StepRequest } from '../src/main/pipeline'
import { PASS, PLAN, setup, team } from './pipelineSetup'

describe('Aufgaben je Chat', () => {
  it('Meldungen und Master-Einträge gehen in den Chat der Aufgabe', async () => {
    const chats: (string | undefined)[] = []
    const s = setup({ orchestrator: [JSON.stringify({ rueckfrage: 'Für welche Stadt?' })] }, 1000, { say: (_t, _r, _w, _x, chatId) => chats.push(chatId) })
    await s.p.start(team, 'Mietspiegel', undefined, {}, 'chat-a')
    expect(s.p.task(team)?.chatId).toBe('chat-a')
    expect(s.p.byChat('chat-a')?.status).toBe('wartet')
    expect(chats.length).toBeGreaterThan(0)
    expect(chats.every((c) => c === 'chat-a')).toBe(true)
    expect(s.items[0]).toMatchObject({ kind: 'rueckfrage', chatId: 'chat-a' })
  })

  it('der vorherige Stand für den Plan gilt je Chat, nicht je Team', async () => {
    const s = setup({ orchestrator: [JSON.stringify({ rueckfrage: 'Welche Stadt?' }), PLAN, PLAN], executor: ['a', 'b'], analyzer: [PASS, PASS] })
    await s.p.start(team, 'Mietspiegel', undefined, {}, 'chat-a')
    await s.p.start(team, 'Hooks', undefined, {}, 'chat-b')
    await s.p.start(team, 'Offenburg', undefined, {}, 'chat-a')
    const plans = s.calls.filter((c: StepRequest) => c.role === 'orchestrator').map((c) => c.prompt)
    expect(plans[1]).not.toContain('Welche Stadt?')
    expect(plans[2]).toContain('Welche Stadt?')
    // jüngste Aufgabe je Chat
    expect(s.p.byChat('chat-a')?.text).toBe('Offenburg')
    expect(s.p.byChat('chat-b')?.text).toBe('Hooks')
    expect(s.p.byChat('chat-c')).toBeNull()
  })

  it('abbrechen während des Plans: keine Ausführung mehr, die Aufgabe ist verworfen', async () => {
    let release: () => void = () => {}
    let p!: Pipeline
    const s = setup({ executor: ['nie'] }, 1000, {
      run: async (_t, req) => {
        if (req.role === 'orchestrator') {
          await new Promise<void>((r) => (release = r))
          return { text: PLAN, tokens: 1, costUsd: 0 }
        }
        throw new Error(`unerwartet: ${req.role}`)
      }
    })
    p = s.p
    const run = p.start(team, 'Hooks', undefined, {}, 'chat-a')
    await Promise.resolve()
    p.abort(p.byChat('chat-a')!.id)
    release()
    await run
    expect(p.byChat('chat-a')?.status).toBe('verworfen')
    expect(s.items).toEqual([])
  })
})
