import { describe, expect, it } from 'vitest'
import type { StepRequest } from '../src/main/pipeline'
import { reconcile, RUNNING } from '../src/main/tasks'
import type { Task } from '../src/shared/types'
import { fail, NOTE, PASS, PLAN, setup } from './pipelineSetup'

/** Pipeline mit Projekt und Cloud-Server, Remote-Starts werden mitgeschrieben. */
function cloud(script: Parameters<typeof setup>[0], over: { ready?: boolean; worktree?: boolean; runRemote?: (t: Task, r: StepRequest) => Promise<{ jobId: string; jobs?: number }> } = {}) {
  const remote: StepRequest[] = []
  let n = 0
  const s = setup(script, 1000, {
    prepare: async () => ({ projectId: 'p1', project: 'immomvp', branch: 'baxos/abc', path: '/lokal/arbeitskopie', worktree: over.worktree ?? true }),
    remoteReady: () => over.ready ?? true,
    remoteExecutor: () => ({ system: 'REMOTE-SYSTEM', dir: '/home/baxos/baxos/tasks/t-x/repo' }),
    runRemote:
      over.runRemote ??
      (async (_t, req) => {
        remote.push(req)
        return { jobId: `t-x-${++n}` }
      }),
    hasChanges: async () => true
  })
  return { ...s, remote }
}
const team = 'coding' as const

describe('Pipeline: Ausführung in der Cloud', () => {
  it('startet den Job, belegt das Team nicht und wartet auf resumeRemote', async () => {
    const s = cloud({ orchestrator: [PLAN] })
    await s.p.start(team, 'Baue den Export', undefined, { cloud: true })
    const t = s.p.task(team)!
    expect(t.status).toBe('cloud')
    expect(RUNNING.has(t.status)).toBe(false)
    expect(t.remote).toMatchObject({ state: 'laeuft', jobId: 't-x-1', jobs: 1 })
    expect(s.calls.map((c) => c.role)).toEqual(['orchestrator'])
    expect(s.remote).toHaveLength(1)
    expect(s.remote[0].system).toBe('REMOTE-SYSTEM')
    expect(s.remote[0].prompt).toContain('/home/baxos/baxos/tasks/t-x/repo')
    expect(s.remote[0].prompt).not.toContain('/lokal/arbeitskopie')
    expect(s.remote[0].resume).toBeUndefined()
    expect(t.agents?.find((a) => a.role === 'ausfuehrung')?.state).toBe('arbeitet')
    expect(s.said.some((x) => x.includes('Läuft jetzt in der Cloud'))).toBe(true)
  })

  it('setzt nach dem Job mit Prüfung fort und gibt frei, Kosten werden gebucht', async () => {
    const s = cloud({ orchestrator: [PLAN], analyzer: [PASS], consolidator: [NOTE] })
    await s.p.start(team, 'Baue den Export', undefined, { cloud: true })
    const id = s.p.task(team)!.id
    await s.p.resumeRemote(id, { text: 'Export gebaut.', sessionId: 'srv-1', tokens: 500, costUsd: 0.4 })
    const t = s.p.byId(id)!
    expect(t.status).toBe('freigegeben')
    expect(t.result).toBe('Export gebaut.')
    expect(t.sessionId).toBe('srv-1')
    expect(t.remote).toMatchObject({ state: 'fertig', costUsd: 0.4 })
    expect(t.agents?.find((a) => a.role === 'ausfuehrung')).toMatchObject({ state: 'fertig', runs: 1, costUsd: 0.4 })
    expect(s.calls.map((c) => c.role)).toEqual(['orchestrator', 'analyzer', 'consolidator'])
  })

  it('Nachbesserung: neuer Job im selben Aufgabenordner, mit Sitzung und Mängeln', async () => {
    const s = cloud({ orchestrator: [PLAN], analyzer: [fail('Test fehlt'), PASS], consolidator: [NOTE] })
    await s.p.start(team, 'Baue den Export', undefined, { cloud: true })
    const id = s.p.task(team)!.id
    await s.p.resumeRemote(id, { text: 'v1', sessionId: 'srv-1', tokens: 1, costUsd: 0.1 })
    let t = s.p.byId(id)!
    expect(t.status).toBe('cloud')
    expect(t.remote).toMatchObject({ jobId: 't-x-2', jobs: 2, state: 'laeuft' })
    expect(s.remote[1].resume).toBe('srv-1')
    expect(s.remote[1].prompt).toContain('Test fehlt')
    expect(s.remote[1].prompt).toContain('/home/baxos/baxos/tasks/t-x/repo')
    await s.p.resumeRemote(id, { text: 'v2', sessionId: 'srv-1', tokens: 1, costUsd: 0.1 })
    t = s.p.byId(id)!
    expect(t).toMatchObject({ status: 'freigegeben', attempts: 2, result: 'v2' })
    expect(t.remote?.costUsd).toBeCloseTo(0.2)
  })

  it('ein zweites resumeRemote für denselben Job wirkt nicht doppelt', async () => {
    const s = cloud({ orchestrator: [PLAN], analyzer: [PASS], consolidator: [NOTE] })
    await s.p.start(team, 'X', undefined, { cloud: true })
    const id = s.p.task(team)!.id
    await s.p.resumeRemote(id, { text: 'ok', tokens: 1 })
    await s.p.resumeRemote(id, { text: 'ok', tokens: 1 })
    expect(s.calls.filter((c) => c.role === 'analyzer')).toHaveLength(1)
  })

  it('Aufgaben mit Oberflächen-Entwurf gehen nicht in die Cloud: sie laufen gleich lokal weiter, mit Hinweis', async () => {
    const ui = JSON.stringify({ komplexitaet: 'S', modell: 'standard', kriterien: ['Seite da'], auftrag: 'Neue Seite bauen.', oberflaeche: true })
    const s = cloud({ orchestrator: [ui], executor: ['lokal gebaut'], analyzer: [PASS], consolidator: [NOTE] })
    await s.p.start(team, 'Neue Einstellungsseite', undefined, { cloud: true })
    const t = s.p.task(team)!
    expect(t.remote).toBeUndefined()
    expect(s.remote).toHaveLength(0)
    expect(s.said.some((x) => x.includes('Oberflächen-Entwurf laufen lokal'))).toBe(true)
    expect(s.calls.some((c) => c.role === 'executor')).toBe(true)
    expect(t.status).toBe('freigegeben')
  })

  it('ohne eigene Arbeitskopie (Projekt „Im Projektordner“) läuft eine Cloud-Wahl lokal, mit Hinweis', async () => {
    const s = cloud({ orchestrator: [PLAN], executor: ['lokal'], analyzer: [PASS], consolidator: [NOTE] }, { worktree: false })
    await s.p.start(team, 'X', undefined, { cloud: true })
    expect(s.remote).toHaveLength(0)
    expect(s.p.task(team)?.status).toBe('freigegeben')
    expect(s.said.some((x) => x.includes('eigener Arbeitskopie'))).toBe(true)
  })

  it('übernimmt die Job-Nummer aus remote.ts', async () => {
    const s = cloud({ orchestrator: [PLAN] }, { runRemote: async () => ({ jobId: 't-x-4', jobs: 4 }) })
    await s.p.start(team, 'X', undefined, { cloud: true })
    expect(s.p.task(team)?.remote).toMatchObject({ jobId: 't-x-4', jobs: 4 })
  })

  it('ohne eingerichteten Server läuft eine Cloud-Wahl lokal, mit Hinweis', async () => {
    const s = cloud({ orchestrator: [PLAN], executor: ['lokal'], analyzer: [PASS], consolidator: [NOTE] }, { ready: false })
    await s.p.start(team, 'X', undefined, { cloud: true })
    expect(s.p.task(team)?.status).toBe('freigegeben')
    expect(s.p.task(team)?.remote).toBeUndefined()
    expect(s.remote).toHaveLength(0)
    expect(s.said.some((x) => x.includes('Cloud-Server ist nicht eingerichtet'))).toBe(true)
  })

  it('lokale Aufgaben bleiben unverändert lokal', async () => {
    const s = cloud({ orchestrator: [PLAN], executor: ['lokal'], analyzer: [PASS], consolidator: [NOTE] })
    await s.p.start(team, 'X')
    expect(s.remote).toHaveLength(0)
    expect(s.calls.find((c) => c.role === 'executor')?.prompt).toContain('/lokal/arbeitskopie')
  })

  it('ein gescheiterter Start endet als Fehler und lässt sich erneut versuchen', async () => {
    let first = true
    const remote: StepRequest[] = []
    const s = cloud({ orchestrator: [PLAN] }, {
      runRemote: async (_t, req) => {
        remote.push(req)
        if (first) {
          first = false
          throw new Error('Start in der Cloud ging nicht: Der Server ist nicht erreichbar.')
        }
        return { jobId: 'j-2' }
      }
    })
    await s.p.start(team, 'X', undefined, { cloud: true })
    const id = s.p.task(team)!.id
    expect(s.p.byId(id)).toMatchObject({ status: 'fehler', failedStep: 'ausfuehrung' })
    expect(s.items.some((i) => i.kind === 'fehler')).toBe(true)
    await s.p.resolve(id, 'retry')
    expect(s.p.byId(id)).toMatchObject({ status: 'cloud', remote: { jobId: 'j-2' } })
  })

  it('ein gescheiterter Job wird zu „Fehler“, Abbrechen über Verwerfen', async () => {
    const s = cloud({ orchestrator: [PLAN, PLAN] })
    await s.p.start(team, 'A', undefined, { cloud: true })
    const a = s.p.task(team)!.id
    const before = s.p.byId(a)!.costUsd ?? 0
    s.p.remoteFailed(a, 'Der Cloud-Job ist gescheitert: npm fehlt', 'fehler', { costUsd: 0.7, tokens: 1000 })
    expect(s.p.byId(a)).toMatchObject({ status: 'fehler', remote: { state: 'fehler', costUsd: 0.7, endedAt: expect.any(String) } })
    // Teilkosten zählen für die Aufgabe.
    expect(s.p.byId(a)!.costUsd).toBeCloseTo(before + 0.7)
    expect(s.said.some((x) => x.includes('npm fehlt'))).toBe(true)
    await s.p.start(team, 'B', undefined, { cloud: true })
    const b = s.p.task(team)!.id
    await s.p.resolve(b, 'discard')
    expect(s.p.byId(b)?.status).toBe('verworfen')
  })
})

describe('Cloud-Aufgaben über einen Neustart', () => {
  it('Status „cloud“ bleibt beim Abgleich erhalten, ohne Neustart-Eintrag, und lässt sich fortsetzen', async () => {
    const s = cloud({ orchestrator: [PLAN] })
    await s.p.start(team, 'Baue den Export', undefined, { cloud: true })
    const saved = JSON.parse(JSON.stringify(s.p.task(team))) as Task
    const fixed = reconcile([saved], [])
    expect(fixed.tasks[0].status).toBe('cloud')
    expect(fixed.tasks[0].interrupted).toBeUndefined()
    expect(fixed.add).toEqual([])

    // Neuer Prozess: neue Pipeline aus tasks.json.
    const s2 = setup({ analyzer: [PASS], consolidator: [NOTE] }, 1000, { hasChanges: async () => true, remoteReady: () => true })
    s2.p.restore(fixed.tasks)
    await s2.p.resumeRemote(saved.id, { text: 'Fertig auf dem Server.', sessionId: 'srv', tokens: 10, costUsd: 0.2 })
    expect(s2.p.byId(saved.id)).toMatchObject({ status: 'freigegeben', result: 'Fertig auf dem Server.' })
    expect(s2.p.task(team)?.id).toBe(saved.id)
  })

  it('nach einem Neustart setzt resumeRemote nur Cloud-Aufgaben fort', async () => {
    const { p } = setup({})
    const t: Task = { id: '1-a', team, text: 'x', status: 'fehler', attempts: 1, tokens: 0, budget: 1, createdAt: '2026-11-23T10:00:00Z' }
    p.restore([t])
    await p.resumeRemote('1-a', { text: 'y', tokens: 1 })
    expect(p.byId('1-a')?.status).toBe('fehler')
  })
})
