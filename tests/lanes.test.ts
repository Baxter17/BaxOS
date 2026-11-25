import { describe, expect, it } from 'vitest'
import { lanesFor, pickLane } from '../src/main/lanes'
import { laneOf, laneTeam, type Lane } from '../src/shared/types'
import { PASS, PLAN, setup, team } from './pipelineSetup'

describe('PARALLEL: Spuren eines Teams', () => {
  it('Namen und Team der Spuren', () => {
    expect(lanesFor('design', 3)).toEqual(['design', 'design~2', 'design~3'])
    expect(laneTeam('design~2')).toBe('design')
    expect(laneOf({ team: 'design' })).toBe('design')
    expect(laneOf({ team: 'design', lane: 'design~3' })).toBe('design~3')
  })

  it('meidet Spuren mit einer wartenden Aufgabe, solange eine andere frei ist', () => {
    const busy = new Set<Lane>()
    const pick = () => pickLane({ team: 'design', chatId: 'x', max: 3, all: 3, busy: (l) => busy.has(l), chatOf: () => undefined, avoid: (l) => l === 'design' })
    expect(pick()).toEqual({ lane: 'design~2' })
    busy.add('design~2').add('design~3')
    expect(pick()).toEqual({ lane: 'design' })
  })

  it('wählt die erste freie Spur; derselbe Chat wartet; voll wartet', () => {
    const busy = new Map<Lane, string>()
    const pick = (chatId: string, max = 3) => pickLane({ team: 'design', chatId, max, all: 3, busy: (l) => busy.has(l), chatOf: (l) => busy.get(l) })
    expect(pick('a')).toEqual({ lane: 'design' })
    busy.set('design', 'a')
    expect(pick('b')).toEqual({ lane: 'design~2' })
    busy.set('design~2', 'b')
    expect(pick('a')).toEqual({ wait: 'chat' })
    expect(pick('c')).toEqual({ lane: 'design~3' })
    busy.set('design~3', 'c')
    expect(pick('d')).toEqual({ wait: 'voll' })
    // Team mit Projekt: nur eine Spur.
    busy.clear()
    busy.set('design', 'a')
    expect(pick('b', 1)).toEqual({ wait: 'voll' })
    // Frei gewordene erste Spur wird wieder genutzt.
    busy.clear()
    busy.set('design~2', 'b')
    expect(pick('x')).toEqual({ lane: 'design' })
  })

  it('zwei Aufgaben desselben Teams laufen gleichzeitig in eigenen Spuren', async () => {
    let release: () => void = () => {}
    const gate = new Promise<void>((r) => (release = r))
    const lanesSeen: string[] = []
    const answers: Record<string, string> = { orchestrator: PLAN, analyzer: PASS }
    const s = setup({}, 1000, {
      run: async (lane, req) => {
        lanesSeen.push(`${lane}/${req.role}`)
        // Erste Aufgabe hängt in der Ausführung, bis die zweite fertig ist.
        if (lane === team && req.role === 'executor') await gate
        const text = req.role === 'executor' ? (lane === team ? 'eins' : 'zwei') : (answers[req.role] ?? '{}')
        return { text, sessionId: `s-${lane}`, tokens: 10, costUsd: 0.001 }
      }
    })
    const first = s.p.start(team, 'Erste Aufgabe', undefined, {}, 'chat-a', team)
    await new Promise((r) => setTimeout(r, 5))
    expect(s.p.task(team)?.status).toBe('ausfuehrung')
    const second = `${team}~2` as Lane
    await s.p.start(team, 'Zweite Aufgabe', undefined, {}, 'chat-b', second)
    expect(s.p.task(second)).toMatchObject({ status: 'freigegeben', lane: second, chatId: 'chat-b' })
    // Die erste läuft unberührt weiter.
    expect(s.p.task(team)).toMatchObject({ status: 'ausfuehrung', chatId: 'chat-a' })
    release()
    await first
    expect(s.p.task(team)).toMatchObject({ status: 'freigegeben' })
    expect(lanesSeen).toContain(`${second}/executor`)
    expect(lanesSeen).toContain(`${team}/executor`)
  })

  it('setLane setzt eine Aufgabe in eine andere Spur um', async () => {
    const s = setup({ orchestrator: [PLAN], executor: ['x'], analyzer: [PASS] })
    await s.p.start(team, 'x', undefined, {}, 'chat-a')
    const t = s.p.task(team)!
    s.p.setLane(t.id, `${team}~2` as Lane)
    expect(s.p.task(team)).toBeNull()
    expect(s.p.byId(t.id)?.lane).toBe(`${team}~2`)
    expect(s.p.task(`${team}~2` as Lane)?.id).toBe(t.id)
    expect(s.p.byId(t.id)?.sessionId).toBeUndefined()
  })
})
