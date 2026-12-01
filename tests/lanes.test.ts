import { describe, expect, it } from 'vitest'
import { FolderHolder, freeLane, laneAt, LaneBook, LaneJobs, pickLane } from '../src/main/lanes'
import { COMMIT_PROMPT } from '../src/main/pipeline'
import { Serial } from '../src/main/serial'
import { laneOf, laneTeam, type Lane, type Task } from '../src/shared/types'
import { PASS, PLAN, setup, team } from './pipelineSetup'

describe('PARALLEL: Spuren eines Teams', () => {
  it('Namen und Team der Spuren', () => {
    expect([1, 2, 12].map((n) => laneAt('design', n))).toEqual(['design', 'design~2', 'design~12'])
    expect(laneTeam('design~2')).toBe('design')
    expect(laneOf({ team: 'design' })).toBe('design')
    expect(laneOf({ team: 'design', lane: 'design~3' })).toBe('design~3')
  })

  it('meidet Spuren mit einer wartenden Aufgabe immer', () => {
    const busy = new LaneBook()
    const pick = () => pickLane({ team: 'design', chatId: 'x', busy, chatOf: () => undefined, avoid: new Set<Lane>(['design']) })
    expect(pick()).toEqual({ lane: 'design~2' })
    busy.add('design~2')
    busy.add('design~3')
    expect(pick()).toEqual({ lane: 'design~4' })
  })

  it('ohne Begrenzung: jeder neue Chat bekommt sofort eine Spur, nur derselbe Chat wartet', () => {
    const busy = new LaneBook()
    const pick = (chatId: string) => pickLane({ team: 'baxos', chatId, busy, chatOf: (l) => busy.chat(l) })
    for (let n = 1; n <= 12; n++) {
      expect(pick(`c${n}`)).toEqual({ lane: laneAt('baxos', n) })
      busy.add(laneAt('baxos', n), `c${n}`)
    }
    expect(pick('c7')).toEqual({ wait: 'chat' })
    // Andere Teams zählen nicht mit, frei Gewordenes wird wieder genutzt.
    expect(pickLane({ team: 'design', chatId: 'c7', busy, chatOf: (l) => busy.chat(l) })).toEqual({ lane: 'design' })
    busy.delete('baxos~3')
    expect(pick('neu')).toEqual({ lane: 'baxos~3' })
    expect(freeLane('baxos', (l) => busy.has(l))).toBe('baxos~3')
    expect(busy.of('baxos')).toHaveLength(11)
  })

  it('kennt den Chat einer Spur schon, bevor die Aufgabe darin angelegt ist', () => {
    const busy = new LaneBook()
    busy.add('baxos', 'a')
    // In der Spur steht noch die alte Aufgabe eines anderen Chats.
    const chatOf = (l: Lane): string | undefined => busy.chat(l) ?? 'alt'
    expect(pickLane({ team: 'baxos', chatId: 'a', busy, chatOf })).toEqual({ wait: 'chat' })
    expect(pickLane({ team: 'baxos', chatId: 'alt', busy, chatOf })).toEqual({ lane: 'baxos~2' })
  })

  it('Modus „Im Projektordner“: nur eine laufende Aufgabe hält den Ordner', () => {
    const h = new FolderHolder()
    const running = new Set(['t1'])
    const aktiv = (id: string): boolean => running.has(id)
    expect(h.claim('/p', 't1', aktiv)).toBe(true)
    expect(h.claim('/p', 't2', aktiv)).toBe(false)
    expect(h.claim('/anderes', 't2', aktiv)).toBe(true)
    expect(h.claim('/p', 't1', aktiv)).toBe(true)
    running.clear()
    expect(h.claim('/p', 't2', aktiv)).toBe(true)
  })

  it('Fortsetzungen warten nur auf ihre Spur und ihren Chat', () => {
    const jobs = new LaneJobs()
    const run = async (): Promise<void> => {}
    jobs.add('coding', run, 'a')
    jobs.add('coding~2', run, 'b')
    const busy = new Set<Lane>(['coding'])
    const chats = new Set<string>()
    const take = () => jobs.take('coding', (l) => busy.has(l), (c) => chats.has(c))?.lane ?? null
    expect(jobs.take('design', () => false, () => false)).toBeNull()
    chats.add('b')
    expect(take()).toBeNull()
    chats.clear()
    expect(take()).toBe('coding~2')
    expect(take()).toBeNull()
    busy.clear()
    expect(take()).toBe('coding')
    expect(take()).toBeNull()
  })

  it('Serial: je Schlüssel nacheinander, verschiedene gleichzeitig, ein Fehler hält nichts auf', async () => {
    const s = new Serial()
    const log: string[] = []
    const gate: Record<string, () => void> = {}
    const job = (name: string, fail = false) => async (): Promise<string> => {
      log.push(`an ${name}`)
      await new Promise<void>((r) => (gate[name] = r))
      log.push(`aus ${name}`)
      if (fail) throw new Error(name)
      return name
    }
    const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0))
    const a = s.run('p', job('a', true))
    const b = s.run('p', job('b'))
    const c = s.run('q', job('c'))
    await tick()
    expect(log).toEqual(['an a', 'an c'])
    gate.a()
    await expect(a).rejects.toThrow('a')
    await tick()
    expect(log).toEqual(['an a', 'an c', 'aus a', 'an b'])
    gate.b()
    gate.c()
    expect(await b).toBe('b')
    expect(await c).toBe('c')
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

describe('Erinnerung ans Committen vor der Prüfung', () => {
  const ws: Task['workspace'] = { projectId: 'p', project: 'app', branch: 'baxos/x', path: '/w', worktree: true }
  const go = async (dirty: number[], extra: Partial<Task['workspace']> = {}) => {
    const left = [...dirty]
    const s = setup({ orchestrator: [PLAN], executor: ['Ergebnis', 'Gesichert.'], analyzer: [PASS] }, 1000, {
      prepare: async () => ({ ...ws!, ...extra }),
      uncommitted: async () => left.shift() ?? 0
    })
    await s.p.start(team, 'Aufgabe', undefined, {}, 'chat-a')
    return { s, exec: s.calls.filter((c) => c.role === 'executor') }
  }

  it('erinnert genau einmal in derselben Sitzung, das Ergebnis bleibt', async () => {
    const { s, exec } = await go([3, 0])
    expect(exec).toHaveLength(2)
    expect(exec[1]).toMatchObject({ prompt: COMMIT_PROMPT, resume: 'sess-1' })
    expect(s.p.task(team)?.result).toBe('Ergebnis')
    expect(s.said).toContain('note:Master:In der Arbeitskopie sind noch 3 Änderungen nicht committet. Das Team sichert sie jetzt.')
    expect(s.said.join('\n')).not.toContain('committet geblieben')
    // Keine Nachbesserung, die Prüfung lief danach und der Ausgang ist derselbe wie ohne Erinnerung.
    expect(s.p.task(team)?.attempts).toBe(1)
    expect(s.calls.map((c) => c.role).slice(0, 4)).toEqual(['orchestrator', 'executor', 'executor', 'analyzer'])
    expect(s.p.task(team)?.status).toBe((await go([0])).s.p.task(team)?.status)
  })

  it('bleibt etwas übrig, steht es vor der Freigabe im Chat', async () => {
    const { s, exec } = await go([2, 1])
    expect(exec).toHaveLength(2)
    expect(s.said).toContain('note:Master:1 Änderung ist nicht committet geblieben. Zusammenführen geht erst, wenn sie committet oder verworfen ist.')
  })

  it('sauber oder direkt im Projektordner: kein zusätzlicher Lauf', async () => {
    expect((await go([0])).exec).toHaveLength(1)
    expect((await go([4], { worktree: undefined })).exec).toHaveLength(1)
  })
})
