import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { AttentionItem, ChatInfo, Role, Task } from '../src/shared/types'
import type { PipelineDeps, StepRequest, StepResult } from '../src/main/pipeline'
import { anhaltbar, FORTSETZEN_PROMPT, fortsetzbar } from '../src/shared/anhalten'
import { chatLamp, executionStarted } from '../src/shared/chats'
import { frageMoeglich, FRAGE_SYSTEM, statusZeile } from '../src/shared/zwischenfrage'
import { SessionTotals, type SessionUsage } from '../src/main/ledger'
import { reconcile, restartActions, TaskStore } from '../src/main/tasks'
import { kindHaelt } from '../src/main/auftraege'
import { aenderungPrompt, textMitAenderungen } from '../src/shared/vorgaben'
import { fail, PASS, PLAN, setup, team } from './pipelineSetup'

/*
 * ANHALTEN: Aufgabe anhalten (etwa vor dem Ausschalten) und später dort fortsetzen, wo sie stand.
 * Der Agent-Prozess ist ein Fake: ein Lauf kann hängen, bis der Test ihn abbricht, wie beim Anhalten.
 */

/** Antwort, bei der der Lauf hängt, bis der Test ihn abbricht. */
const WARTE = Symbol('warte')
type Antwort = string | Error | typeof WARTE

function harness(script: Partial<Record<Role, Antwort[]>>, o: { extra?: Partial<PipelineDeps>; cost?: number; sitzung?: boolean; vorher?: (req: StepRequest, taskId: string) => void } = {}) {
  const cost = o.cost ?? 0.01
  const calls: StepRequest[] = []
  let offen: { req: StepRequest; reject: (e: Error) => void } | null = null
  const s = setup(
    {},
    1000,
    {
      run: async (lane, req) => {
        calls.push(req)
        const next = script[req.role]?.shift()
        const id = s.p.task(lane)?.id
        if (id) o.vorher?.(req, id)
        if (next === undefined) throw new Error(`Keine Antwort für ${req.role} vorgesehen`)
        if (next instanceof Error) throw next
        if (next === WARTE) {
          // Wie das SDK mit seiner init-Meldung: die Sitzung ist bekannt, bevor der Lauf fertig ist.
          const t = s.p.task(lane)
          if (req.role === 'executor' && t && (o.sitzung ?? true)) s.p.setSession(t.id, req.resume ?? 'sess-live')
          return new Promise<StepResult>((_resolve, reject) => {
            offen = { req, reject }
          })
        }
        return { text: next, sessionId: req.resume ?? `sess-${calls.length}`, tokens: 1000, costUsd: cost }
      },
      ...o.extra
    },
    cost
  )
  return {
    ...s,
    calls,
    /** Wartet, bis ein Lauf dieser Rolle hängt. */
    async bis(role: Role): Promise<void> {
      for (let i = 0; i < 500 && offen?.req.role !== role; i++) await new Promise((r) => setTimeout(r, 0))
      expect(offen?.req.role).toBe(role)
    },
    /** Wie der Agent-Prozess nach „cancel“: der hängende Lauf endet mit „Abgebrochen.“. */
    abbrechen(): void {
      const x = offen
      offen = null
      x?.reject(new Error('Abgebrochen.'))
    }
  }
}

const dir = (): string => mkdtempSync(join(tmpdir(), 'baxos-anhalten-'))
const base = (p: Partial<Task>): Task => ({ id: 't1', team, text: 'Drei Hooks schreiben', status: 'ausfuehrung', attempts: 1, tokens: 0, budget: 1, createdAt: '2026-12-01T10:00:00.000Z', ...p })

describe('Anhalten', () => {
  it('in der Ausführung: Stand mit Sitzung gespeichert, Master-Eintrag, kein Fehler', async () => {
    const h = harness({ orchestrator: [PLAN], executor: [WARTE] })
    const start = h.p.start(team, 'Drei Hooks schreiben', undefined, {}, 'chat-1')
    await h.bis('executor')
    const id = h.p.task(team)!.id
    // Die Sitzung steht schon an der Aufgabe, bevor der Lauf endet.
    expect(h.p.byId(id)?.sessionId).toBe('sess-live')
    expect(h.p.halt(id)).toBe(true)
    h.abbrechen()
    await start
    const t = h.p.byId(id)!
    expect(t).toMatchObject({ status: 'angehalten', sessionId: 'sess-live', halt: { step: 'ausfuehrung', by: 'du' }, attempts: 1 })
    expect(t.failedStep).toBeUndefined()
    expect(t.agents?.find((a) => a.role === 'ausfuehrung')?.state).toBe('geplant')
    expect(fortsetzbar(t)).toBe(true)
    expect(h.items.at(-1)).toMatchObject({ kind: 'angehalten', title: 'Angehalten', taskId: id, chatId: 'chat-1' })
    expect(h.items.at(-1)?.actions).toEqual([
      { id: 'resume', label: 'Fortsetzen', primary: true },
      { id: 'discard', label: 'Verwerfen' }
    ])
    expect(h.items.some((i) => i.kind === 'fehler')).toBe(false)
    expect(h.said.some((x) => x.startsWith('note:Master:Angehalten bei der Ausführung.'))).toBe(true)
    expect(h.said.some((x) => x.startsWith('error:'))).toBe(false)
    // Kein Ausgang gemeldet: die Aufgabe ist nicht zu Ende.
    expect(h.outcomes).toHaveLength(0)
    // Was die Pipeline meldet, landet in tasks.json und überlebt einen Neustart.
    const file = join(dir(), 'tasks.json')
    new TaskStore(file).put(h.tasks.at(-1)!)
    expect(new TaskStore(file).tasks()[0]).toMatchObject({ id, status: 'angehalten', sessionId: 'sess-live', halt: { step: 'ausfuehrung', by: 'du' } })
  })

  it('Fortsetzen in der Ausführung: dieselbe Sitzung mit festem Hinweis, danach Prüfung und Freigabe', async () => {
    const h = harness({ orchestrator: [PLAN], executor: [WARTE, 'Drei Hooks: A, B, C.'], analyzer: [PASS] })
    const start = h.p.start(team, 'Drei Hooks schreiben')
    await h.bis('executor')
    const id = h.p.task(team)!.id
    h.p.halt(id)
    h.abbrechen()
    await start
    await h.p.resume(id)
    expect(h.calls.map((c) => c.role)).toEqual(['orchestrator', 'executor', 'executor', 'analyzer'])
    const weiter = h.calls[2]
    expect(weiter.resume).toBe('sess-live')
    expect(weiter.prompt).toBe(FORTSETZEN_PROMPT)
    expect(weiter.prompt).toContain('vor allem keine kostenpflichtigen Generierungen')
    // Fehlt die Sitzung im Agent-Prozess, läuft er frisch mit Plan und demselben Hinweis.
    expect(weiter.fallbackPrompt).toContain('Schreibe drei Hooks.')
    expect(weiter.fallbackPrompt).toContain(FORTSETZEN_PROMPT)
    const t = h.p.byId(id)!
    expect(t).toMatchObject({ status: 'freigegeben', result: 'Drei Hooks: A, B, C.', attempts: 1 })
    expect(t.halt).toBeUndefined()
    expect(h.outcomes).toHaveLength(1)
    expect(h.said.some((x) => x === 'note:Master:Geht weiter bei der Ausführung.')).toBe(true)
  })

  it('beim Planen: Fortsetzen plant neu', async () => {
    const h = harness({ orchestrator: [WARTE, PLAN], executor: ['Drei Hooks.'], analyzer: [PASS] })
    const start = h.p.start(team, 'Drei Hooks schreiben')
    await h.bis('orchestrator')
    const id = h.p.task(team)!.id
    h.p.halt(id)
    h.abbrechen()
    await start
    expect(h.p.byId(id)).toMatchObject({ status: 'angehalten', halt: { step: 'planung' } })
    expect(h.p.byId(id)?.plan).toBeUndefined()
    await h.p.resume(id)
    expect(h.calls.map((c) => c.role)).toEqual(['orchestrator', 'orchestrator', 'executor', 'analyzer'])
    expect(h.calls[2].resume).toBeUndefined()
    expect(h.p.byId(id)?.status).toBe('freigegeben')
  })

  it('ohne Sitzung: frischer Lauf mit Plan und Hinweis, kein neuer Plan', async () => {
    const h = harness({ orchestrator: [PLAN], executor: [WARTE, 'Drei Hooks.'], analyzer: [PASS] }, { sitzung: false })
    const start = h.p.start(team, 'Drei Hooks schreiben')
    await h.bis('executor')
    const id = h.p.task(team)!.id
    h.p.halt(id)
    h.abbrechen()
    await start
    expect(h.p.byId(id)?.sessionId).toBeUndefined()
    await h.p.resume(id)
    expect(h.calls.map((c) => c.role)).toEqual(['orchestrator', 'executor', 'executor', 'analyzer'])
    expect(h.calls[2].resume).toBeUndefined()
    expect(h.calls[2].prompt).toContain('Schreibe drei Hooks.')
    expect(h.calls[2].prompt).toContain(FORTSETZEN_PROMPT)
    expect(h.p.byId(id)?.status).toBe('freigegeben')
  })

  it('in der Nachbesserung: dieselbe Sitzung, gleicher Versuch, Mängel bleiben im Ersatz-Prompt', async () => {
    const h = harness({ orchestrator: [PLAN], executor: ['Zwei Hooks.', WARTE, 'Drei Hooks.'], analyzer: [fail('Nennt drei Hooks'), PASS] })
    const start = h.p.start(team, 'Drei Hooks schreiben')
    await h.bis('executor')
    const id = h.p.task(team)!.id
    expect(h.p.byId(id)).toMatchObject({ status: 'nachbessern', attempts: 2 })
    h.p.halt(id)
    h.abbrechen()
    await start
    expect(h.p.byId(id)).toMatchObject({ status: 'angehalten', halt: { step: 'ausfuehrung' } })
    await h.p.resume(id)
    const exec = h.calls.filter((c) => c.role === 'executor')
    // Erster Lauf, Nachbesserung (angehalten), Fortsetzen der Nachbesserung in derselben Sitzung.
    expect(exec).toHaveLength(3)
    expect(exec[1].resume).toBe('sess-2')
    const weiter = exec[2]
    expect(weiter.resume).toBe('sess-2')
    expect(weiter.prompt.startsWith(FORTSETZEN_PROMPT)).toBe(true)
    expect(weiter.prompt).toContain('- Nennt drei Hooks')
    expect(weiter.fallbackPrompt).toContain('Nennt drei Hooks')
    expect(h.p.byId(id)).toMatchObject({ status: 'freigegeben', attempts: 2 })
  })

  it('zwischen Prüfung und Nachbesserung: Fortsetzen startet die Nachbesserung mit den Mängeln', async () => {
    // „Anhalten“ kommt, während die Prüfung läuft; sie endet trotzdem normal und findet Mängel.
    const h = harness({ orchestrator: [PLAN], executor: ['Zwei Hooks.', 'Drei Hooks.'], analyzer: [fail('Nennt drei Hooks'), PASS] }, { vorher: (req, id) => req.role === 'analyzer' && h.calls.filter((c) => c.role === 'analyzer').length === 1 && h.p.halt(id) })
    await h.p.start(team, 'Drei Hooks schreiben')
    const id = h.p.task(team)!.id
    // Der neue Versuch hat nicht begonnen: er zählt nicht.
    expect(h.p.byId(id)).toMatchObject({ status: 'angehalten', attempts: 1, halt: { step: 'ausfuehrung', neu: true } })
    expect(h.calls.map((c) => c.role)).toEqual(['orchestrator', 'executor', 'analyzer'])
    await h.p.resume(id)
    const nach = h.calls[3]
    expect(nach).toMatchObject({ role: 'executor', resume: 'sess-2' })
    expect(nach.prompt).toContain('Nennt drei Hooks')
    expect(h.p.byId(id)).toMatchObject({ status: 'freigegeben', attempts: 2 })
  })

  it('in der Nachbesserung ohne gesehene Mängel: der Hinweis nennt sie mit', async () => {
    const h = harness({ executor: ['Drei Hooks.'], analyzer: [PASS] })
    h.p.restore([base({ id: 'n', status: 'angehalten', attempts: 2, plan: JSON.parse(PLAN), model: 'sonnet', sessionId: 's-n', verdict: { pass: false, verletzt: ['Nennt drei Hooks'], hinweise: '' }, halt: { step: 'ausfuehrung', at: '', by: 'du' } })])
    await h.p.resume('n')
    expect(h.calls[0].resume).toBe('s-n')
    expect(h.calls[0].prompt.startsWith(FORTSETZEN_PROMPT)).toBe(true)
    expect(h.calls[0].prompt).toContain('- Nennt drei Hooks')
  })

  it('in der Prüfung: das vorhandene Ergebnis wird neu geprüft, ohne neue Ausführung', async () => {
    const h = harness({ orchestrator: [PLAN], executor: ['Drei Hooks.'], analyzer: [WARTE, PASS] })
    const start = h.p.start(team, 'Drei Hooks schreiben')
    await h.bis('analyzer')
    const id = h.p.task(team)!.id
    h.p.halt(id)
    h.abbrechen()
    await start
    expect(h.p.byId(id)).toMatchObject({ status: 'angehalten', halt: { step: 'pruefung' }, result: 'Drei Hooks.' })
    await h.p.resume(id)
    expect(h.calls.map((c) => c.role)).toEqual(['orchestrator', 'executor', 'analyzer', 'analyzer'])
    expect(h.p.byId(id)?.status).toBe('freigegeben')
  })

  it('ohne laufenden Agenten (Projektprüfung) hält sie vor dem nächsten Schritt', async () => {
    let weiter: (() => void) | undefined
    const h = harness({ orchestrator: [PLAN], executor: ['Drei Hooks.'], analyzer: [PASS] }, { extra: { gate: () => new Promise<string[]>((r) => (weiter = () => r([]))) } })
    const start = h.p.start(team, 'Drei Hooks schreiben')
    for (let i = 0; i < 500 && !weiter; i++) await new Promise((r) => setTimeout(r, 0))
    const id = h.p.task(team)!.id
    expect(h.p.halt(id)).toBe(true)
    expect(h.p.isHalting(id)).toBe(true)
    weiter!()
    await start
    // Der nächste Schritt wäre die Prüfung gewesen: dort geht es weiter.
    expect(h.p.byId(id)).toMatchObject({ status: 'angehalten', halt: { step: 'pruefung' }, result: 'Drei Hooks.' })
    expect(h.calls.map((c) => c.role)).toEqual(['orchestrator', 'executor'])
  })

  it('während einer offenen Freigabe: angehalten, nicht mehr pausiert', async () => {
    const h = harness({ orchestrator: [PLAN], executor: [WARTE] })
    const start = h.p.start(team, 'Drei Hooks schreiben')
    await h.bis('executor')
    const id = h.p.task(team)!.id
    h.p.pause(team, 'Wartet auf deine Freigabe im Master.')
    expect(anhaltbar(h.p.byId(id))).toBe(true)
    h.p.halt(id)
    // Wie closeStalePermissions im Main-Prozess: die Freigabe endet mit dem Lauf.
    h.p.unpause(team)
    h.abbrechen()
    await start
    expect(h.p.byId(id)).toMatchObject({ status: 'angehalten', halt: { step: 'ausfuehrung' } })
    expect(h.p.byId(id)?.paused).toBeUndefined()
  })

  it('Abbrechen geht vor: nach „Anhalten“ und Stopp ist die Aufgabe verworfen', async () => {
    const h = harness({ orchestrator: [PLAN], executor: [WARTE] })
    const start = h.p.start(team, 'Drei Hooks schreiben')
    await h.bis('executor')
    const id = h.p.task(team)!.id
    h.p.halt(id)
    h.p.cancelHalt(id)
    h.abbrechen()
    await start
    expect(h.p.byId(id)?.status).toBe('verworfen')
    expect(h.items.some((i) => i.kind === 'angehalten')).toBe(false)
  })

  it('Verwerfen beendet die angehaltene Aufgabe, Fortsetzen geht danach nicht mehr', async () => {
    const h = harness({ orchestrator: [PLAN], executor: [WARTE] })
    const start = h.p.start(team, 'Drei Hooks schreiben')
    await h.bis('executor')
    const id = h.p.task(team)!.id
    h.p.halt(id)
    h.abbrechen()
    await start
    await h.p.resolve(id, 'discard')
    expect(h.p.byId(id)).toMatchObject({ status: 'verworfen' })
    expect(h.p.byId(id)?.halt).toBeUndefined()
    expect(fortsetzbar(h.p.byId(id))).toBe(false)
    await h.p.resume(id)
    expect(h.calls.map((c) => c.role)).toEqual(['orchestrator', 'executor'])
  })

  it('lässt sich nur anhalten, solange sie in ihrer Spur arbeitet', () => {
    expect(anhaltbar(base({ status: 'planung' }))).toBe(true)
    expect(anhaltbar(base({ status: 'pruefung' }))).toBe(true)
    expect(anhaltbar(base({ status: 'nachbessern' }))).toBe(true)
    expect(anhaltbar(base({ status: 'wartet', paused: { reason: 'Freigabe', since: '' } }))).toBe(true)
    // Cloud-Job läuft ohne diesen PC weiter, wartende Aufträge belegen keine Spur, Rückfrage und Eskalation warten auf dich.
    expect(anhaltbar(base({ status: 'cloud' }))).toBe(false)
    expect(anhaltbar(base({ status: 'wartet', auftragWarten: { seit: '' } }))).toBe(false)
    expect(anhaltbar(base({ status: 'wartet' }))).toBe(false)
    expect(anhaltbar(base({ status: 'eskaliert' }))).toBe(false)
    expect(anhaltbar(base({ status: 'angehalten' }))).toBe(false)
    expect(anhaltbar(base({ status: 'fehler', interrupted: true }))).toBe(false)
  })
})

describe('Neustart mitten im Lauf', () => {
  const plan = JSON.parse(PLAN)
  it('der Abgleich hält die Aufgabe fortsetzbar, „Fortsetzen“ steht vorn', () => {
    const at = '2026-12-02T08:00:00.000Z'
    const r = reconcile(
      [
        base({ id: 'r', status: 'ausfuehrung', plan, sessionId: 's-r', chatId: 'c1' }),
        base({ id: 'kind', status: 'ausfuehrung', plan, auftragVon: { taskId: 'x', nr: 'A1', team: 'content' } }),
        base({ id: 'a', status: 'angehalten', plan, halt: { step: 'ausfuehrung', at, by: 'du' } })
      ],
      [{ id: 'weg', team, kind: 'angehalten', title: 'Angehalten', detail: '', actions: [], at, taskId: 'gibts-nicht' }, { id: 'h', team, kind: 'angehalten', title: 'Angehalten', detail: '', actions: [], at, taskId: 'a' }] as AttentionItem[],
      at
    )
    const t = r.tasks.find((x) => x.id === 'r')!
    expect(t).toMatchObject({ status: 'fehler', interrupted: true, failedStep: 'ausfuehrung', sessionId: 's-r', halt: { step: 'ausfuehrung', at, by: 'neustart' } })
    expect(fortsetzbar(t)).toBe(true)
    expect(r.add[0]).toMatchObject({ kind: 'neustart', title: 'Durch Neustart beendet', taskId: 'r', chatId: 'c1' })
    expect(r.add[0].detail).toContain('„Fortsetzen“ macht dort weiter')
    expect(r.add[0].actions).toEqual([
      { id: 'resume', label: 'Fortsetzen', primary: true },
      { id: 'restart', label: 'Neu starten' },
      { id: 'discard', label: 'Verwerfen' }
    ])
    // Auftrag eines anderen Teams: der Auftraggeber macht ohne ihn weiter, wie bisher.
    const kind = r.tasks.find((x) => x.id === 'kind')!
    expect(kind.halt).toBeUndefined()
    expect(restartActions(kind)).toEqual([
      { id: 'restart', label: 'Neu starten', primary: true },
      { id: 'discard', label: 'Verwerfen' }
    ])
    // Angehaltene Aufgaben bleiben angehalten, ihr Eintrag bleibt offen.
    expect(r.tasks.find((x) => x.id === 'a')).toMatchObject({ status: 'angehalten' })
    expect(r.add).toHaveLength(2)
    expect(r.close).toEqual(['weg'])
  })

  it('nach dem Neustart setzt „Fortsetzen“ die gespeicherte Sitzung fort und meldet den Ausgang', async () => {
    const h = harness({ executor: ['Drei Hooks.'], analyzer: [PASS] })
    const [t] = reconcile([base({ id: 'r', status: 'ausfuehrung', plan, model: 'sonnet', sessionId: 's-alt', costUsd: 0.5, budgetUsd: 1.5 })], []).tasks
    h.p.restore([t])
    await h.p.resume('r')
    expect(h.calls.map((c) => c.role)).toEqual(['executor', 'analyzer'])
    expect(h.calls[0]).toMatchObject({ resume: 's-alt', prompt: FORTSETZEN_PROMPT })
    const done = h.p.byId('r')!
    expect(done).toMatchObject({ status: 'freigegeben', costUsd: 0.52 })
    expect(done.interrupted).toBeUndefined()
    expect(done.halt).toBeUndefined()
    expect(h.outcomes).toHaveLength(1)
  })

  it('ohne halt (ältere Fassung) bleibt es beim Neustarten', () => {
    const alt = base({ id: 'alt', status: 'fehler', interrupted: true })
    expect(fortsetzbar(alt)).toBe(false)
    expect(restartActions(alt).map((a) => a.id)).toEqual(['restart', 'discard'])
  })
})

describe('Kosten über Anhalten und Fortsetzen', () => {
  const u = (cost: number, input: number) => [{ model: 'sonnet', inputTokens: input, outputTokens: 10, cacheReadTokens: 100, cacheWriteTokens: 10, costUsd: cost }]

  it('nach einem Neustart zählt die fortgesetzte Sitzung nur den Zuwachs', () => {
    let saved: SessionUsage = {}
    const vorher = new SessionTotals({}, (all) => (saved = JSON.parse(JSON.stringify(all))))
    // Erster Lauf der Sitzung (etwa eine Nachbesserung, die Stand meldet).
    expect(vorher.delta('s1', false, u(1, 100))[0].costUsd).toBe(1)
    // Anhalten: der abgebrochene Lauf meldet nichts. BaxOS wird beendet und neu gestartet.
    const nachher = new SessionTotals(saved)
    // Fortgesetzt meldet das SDK die Summe seit Beginn der Sitzung, mit den fertigen Aufrufen des abgebrochenen Laufs.
    const d = nachher.delta('s1', true, u(1.7, 170))[0]
    expect(d.costUsd).toBeCloseTo(0.7)
    expect(d.inputTokens).toBe(70)
    // Ohne gespeicherten Stand wäre der erste Lauf doppelt gezählt.
    expect(new SessionTotals().delta('s1', true, u(1.7, 170))[0].costUsd).toBe(1.7)
  })

  it('merkt nur Sitzungen, die fortgesetzt werden, und lädt nur gültige Einträge', () => {
    const changes: SessionUsage[] = []
    const t = new SessionTotals({ ok: u(1, 100), kaputt: [{ model: 'x', costUsd: 'viel' }] as never, keinFeld: 'nein' as never }, (all) => changes.push(all))
    expect(t.toJSON()).toEqual({ ok: u(1, 100) })
    // Prüfung und Kritik werden nie fortgesetzt: kein Stand, kein Schreiben.
    t.delta('pruefung-1', false, u(0.2, 20), false)
    expect(changes).toHaveLength(0)
    expect(t.toJSON()['pruefung-1']).toBeUndefined()
    // Die zuletzt benutzte Sitzung bleibt, die älteste fällt heraus.
    const klein = new SessionTotals({}, () => {}, 2)
    klein.delta('a', false, u(1, 1))
    klein.delta('b', false, u(1, 1))
    klein.delta('a', true, u(2, 2))
    klein.delta('c', false, u(1, 1))
    expect(Object.keys(klein.toJSON())).toEqual(['a', 'c'])
  })

  it('das Budget der Aufgabe zählt weiter, der abgebrochene Lauf zählt nicht doppelt', async () => {
    const h = harness({ orchestrator: [PLAN], executor: [WARTE, 'Drei Hooks.'], analyzer: [PASS] }, { cost: 0.25 })
    const start = h.p.start(team, 'Drei Hooks schreiben')
    await h.bis('executor')
    const id = h.p.task(team)!.id
    h.p.halt(id)
    h.abbrechen()
    await start
    // Bis zum Anhalten: nur der Plan. Der abgebrochene Lauf meldet nichts; seine fertigen Aufrufe bucht der Main-Prozess
    // beim Fortsetzen als Zuwachs der Sitzung (SessionTotals), nicht hier.
    expect(h.p.byId(id)?.costUsd).toBeCloseTo(0.25)
    await h.p.resume(id)
    const t = h.p.byId(id)!
    expect(t.costUsd).toBeCloseTo(0.75)
    expect(t.tokens).toBe(3000)
    expect(t.agents?.find((a) => a.role === 'ausfuehrung')).toMatchObject({ state: 'fertig', runs: 1, costUsd: 0.25 })
  })
})

describe('Chat und Zwischenfragen bei angehaltener Aufgabe', () => {
  const halt = { step: 'ausfuehrung' as const, at: '2026-12-02T08:00:00.000Z', by: 'du' as const }
  const chat: ChatInfo = { id: 'c1', team, title: 'Reels', createdAt: '', updatedAt: '', usedAt: '' }

  it('Frage-Modus aus: die nächste Nachricht ist ein Auftrag', () => {
    expect(frageMoeglich(base({ status: 'angehalten', halt }))).toBe(false)
    expect(statusZeile(base({ status: 'angehalten', halt }))).toContain('angehalten')
  })

  it('der Chat wartet auf dich, die Ausführung hatte begonnen', () => {
    const t = base({ status: 'angehalten', halt, chatId: 'c1', plan: JSON.parse(PLAN) })
    expect(chatLamp(chat, { running: new Map(), taskOf: () => t, needs: new Set(), queue: [] })).toBe('wartet')
    expect(executionStarted(t)).toBe(true)
    expect(executionStarted(base({ status: 'angehalten', halt: { ...halt, step: 'planung' } }))).toBe(false)
  })

  it('der Master kennt Anhalten und Fortsetzen', () => {
    expect(FRAGE_SYSTEM).toMatch(/„Anhalten“/)
    expect(FRAGE_SYSTEM).toMatch(/„Fortsetzen“/)
    expect(FRAGE_SYSTEM).toMatch(/Stopp-Knopf/)
    expect(FRAGE_SYSTEM).toMatch(/Durch Neustart beendet/)
  })

  it('ein angehaltener Auftrag meldet sich beim auftraggebenden Team', () => {
    expect(kindHaelt(base({ status: 'angehalten', halt, auftragVon: { taskId: 'p', nr: 'A1', team: 'content' } }))).toBe('angehalten')
  })
})

describe('Änderung während der Arbeit (Master gibt sie ans Team)', () => {
  const AENDERUNG = 'Tag 3 und 4 bleiben Beiträge, abwechselnd mit Reels.'

  it('in der Ausführung: kurz angehalten, ohne Master-Eintrag, weiter in derselben Sitzung mit der Änderung', async () => {
    const weiter: string[] = []
    const h = harness({ orchestrator: [PLAN], executor: [WARTE, 'Plan mit Reels und Beiträgen.'], analyzer: [PASS] }, { extra: { aenderungWeiter: (t) => void weiter.push(t.id) } })
    const start = h.p.start(team, 'Adventskalender: abwechselnd Reels und Beiträge', undefined, {}, 'chat-1')
    await h.bis('executor')
    const id = h.p.task(team)!.id
    expect(h.p.aendern(id, AENDERUNG)).toBe(true)
    h.abbrechen()
    await start
    const t = h.p.byId(id)!
    expect(t).toMatchObject({ status: 'angehalten', halt: { step: 'ausfuehrung', by: 'aenderung', aenderung: AENDERUNG } })
    expect(t.aenderungen?.map((a) => a.text)).toEqual([AENDERUNG])
    // Kein „Angehalten“ im Master: es geht sofort weiter (im Main über aenderungWeiter → fortsetzen).
    expect(h.items.some((i) => i.kind === 'angehalten')).toBe(false)
    expect(weiter).toEqual([id])
    expect(h.said.some((x) => x.startsWith('note:Master:Deine Änderung ist beim Team.'))).toBe(true)
    await h.p.resume(id)
    expect(h.calls.map((c) => c.role)).toEqual(['orchestrator', 'executor', 'executor', 'analyzer', 'consolidator'])
    const fort = h.calls[2]
    expect(fort.resume).toBe('sess-live')
    expect(fort.prompt).toBe(aenderungPrompt(AENDERUNG))
    expect(fort.prompt).not.toContain(FORTSETZEN_PROMPT)
    // Ohne Sitzung frisch: Originaltext mit der Änderung und dem Hinweis.
    expect(fort.fallbackPrompt).toContain(textMitAenderungen('Adventskalender: abwechselnd Reels und Beiträge', t.aenderungen))
    expect(fort.fallbackPrompt).toContain(aenderungPrompt(AENDERUNG))
    // Die Prüfung misst am Originaltext und an der Änderung.
    expect(h.calls[3].prompt).toContain('Originaltext von Thomas:\nAdventskalender: abwechselnd Reels und Beiträge')
    expect(h.calls[3].prompt).toContain(`Änderungen von Thomas während der Arbeit (spätere gelten vor früheren und vor dem Originaltext):\n- ${AENDERUNG}`)
    expect(h.p.byId(id)).toMatchObject({ status: 'freigegeben', attempts: 1 })
    expect(h.p.byId(id)?.halt).toBeUndefined()
  })

  it('beim Planen: neu geplant, der Plan sieht die Änderung', async () => {
    const h = harness({ orchestrator: [WARTE, PLAN], executor: ['Fertig.'], analyzer: [PASS] })
    const start = h.p.start(team, 'Drei Hooks schreiben')
    await h.bis('orchestrator')
    const id = h.p.task(team)!.id
    expect(h.p.aendern(id, 'Nur zwei Hooks.')).toBe(true)
    h.abbrechen()
    await start
    expect(h.p.byId(id)?.halt).toMatchObject({ step: 'planung', by: 'aenderung' })
    await h.p.resume(id)
    expect(h.calls.map((c) => c.role)).toEqual(['orchestrator', 'orchestrator', 'executor', 'analyzer', 'consolidator'])
    expect(h.calls[1].prompt).toContain('Änderungen von Thomas während der Arbeit (gehen dem Text oben vor, spätere vor früheren):\n- Nur zwei Hooks.')
    expect(h.calls[2].prompt).toContain('- Nur zwei Hooks.')
    expect(h.p.byId(id)?.status).toBe('freigegeben')
  })

  it('in der Prüfung: zurück zum Ausführer, denn das Ergebnis muss die Änderung erst enthalten', async () => {
    const h = harness({ orchestrator: [PLAN], executor: ['Vier Reels.', 'Reel, Beitrag, Reel, Beitrag.'], analyzer: [WARTE, PASS] })
    const start = h.p.start(team, 'Adventskalender')
    await h.bis('analyzer')
    const id = h.p.task(team)!.id
    h.p.aendern(id, AENDERUNG)
    h.abbrechen()
    await start
    expect(h.p.byId(id)?.halt).toMatchObject({ step: 'pruefung', by: 'aenderung' })
    await h.p.resume(id)
    expect(h.calls.map((c) => c.role)).toEqual(['orchestrator', 'executor', 'analyzer', 'executor', 'analyzer', 'consolidator'])
    expect(h.calls[3].prompt).toBe(aenderungPrompt(AENDERUNG))
    expect(h.p.byId(id)).toMatchObject({ status: 'freigegeben', result: 'Reel, Beitrag, Reel, Beitrag.' })
  })

  it('kommt die Änderung, während die Prüfung schon besteht: keine Freigabe ohne die Änderung', async () => {
    let id = ''
    const h = harness({ orchestrator: [PLAN], executor: ['Vier Reels.'], analyzer: [PASS] }, { vorher: (req, taskId) => void (req.role === 'analyzer' && (id = taskId) && h.p.aendern(taskId, AENDERUNG)) })
    await h.p.start(team, 'Adventskalender')
    expect(h.p.byId(id)).toMatchObject({ status: 'angehalten', halt: { by: 'aenderung', aenderung: AENDERUNG } })
    expect(h.outcomes).toHaveLength(0)
  })

  it('mehrere Änderungen vor dem Halt gehen zusammen weiter', async () => {
    const h = harness({ orchestrator: [PLAN], executor: [WARTE] })
    const start = h.p.start(team, 'Adventskalender')
    await h.bis('executor')
    const id = h.p.task(team)!.id
    h.p.aendern(id, 'Erste Änderung.')
    h.p.aendern(id, 'Zweite Änderung.')
    h.abbrechen()
    await start
    expect(h.p.byId(id)?.halt?.aenderung).toBe('Erste Änderung.\nZweite Änderung.')
    expect(h.p.byId(id)?.aenderungen?.map((a) => a.text)).toEqual(['Erste Änderung.', 'Zweite Änderung.'])
  })

  it('hat Thomas zugleich „Anhalten“ gedrückt, bleibt sie angehalten; die Änderung geht beim Fortsetzen mit', async () => {
    const weiter: string[] = []
    const h = harness({ orchestrator: [PLAN], executor: [WARTE, 'Fertig.'], analyzer: [PASS] }, { extra: { aenderungWeiter: (t) => void weiter.push(t.id) } })
    const start = h.p.start(team, 'Adventskalender', undefined, {}, 'chat-1')
    await h.bis('executor')
    const id = h.p.task(team)!.id
    h.p.halt(id)
    expect(h.p.aendern(id, AENDERUNG)).toBe(true)
    h.abbrechen()
    await start
    expect(h.p.byId(id)).toMatchObject({ status: 'angehalten', halt: { by: 'du', aenderung: AENDERUNG } })
    expect(h.items.some((i) => i.kind === 'angehalten')).toBe(true)
    expect(weiter).toEqual([])
    await h.p.resume(id)
    expect(h.calls[2].prompt).toBe(aenderungPrompt(AENDERUNG))
  })

  it('Stopp geht vor: nach Änderung und Abbrechen ist die Aufgabe verworfen, nichts geht weiter', async () => {
    const weiter: string[] = []
    const h = harness({ orchestrator: [PLAN], executor: [WARTE] }, { extra: { aenderungWeiter: (t) => void weiter.push(t.id) } })
    const start = h.p.start(team, 'Adventskalender')
    await h.bis('executor')
    const id = h.p.task(team)!.id
    h.p.aendern(id, AENDERUNG)
    h.p.cancelHalt(id)
    h.abbrechen()
    await start
    expect(h.p.byId(id)?.status).toBe('verworfen')
    expect(weiter).toEqual([])
  })

  it('nach Anhalten und Fortsetzen hält eine spätere Änderung nicht mehr wie ein Anhalten von Hand', async () => {
    const weiter: string[] = []
    const h = harness({ orchestrator: [PLAN], executor: [WARTE, WARTE] }, { extra: { aenderungWeiter: (t) => void weiter.push(t.id) } })
    const start = h.p.start(team, 'Adventskalender', undefined, {}, 'chat-1')
    await h.bis('executor')
    const id = h.p.task(team)!.id
    h.p.halt(id)
    h.abbrechen()
    await start
    expect(h.p.byId(id)?.halt?.by).toBe('du')
    const fort = h.p.resume(id)
    await h.bis('executor')
    expect(h.p.aendern(id, AENDERUNG)).toBe(true)
    h.abbrechen()
    await fort
    expect(h.p.byId(id)).toMatchObject({ status: 'angehalten', halt: { by: 'aenderung', aenderung: AENDERUNG } })
    expect(weiter).toEqual([id])
    expect(h.items.filter((i) => i.kind === 'angehalten')).toHaveLength(1)
  })

  it('fester Plan (Workflow): eine Änderung vor der ersten Ausführung plant nicht neu', async () => {
    // Die Änderung kommt, während die Frage nach dem Token-Verbrauch vor dem ersten Lauf offen ist: noch kein Versuch.
    let gefragt = 0
    const h = harness(
      { executor: ['Fertig mit Beiträgen.'], analyzer: [PASS] },
      { extra: { tokenSchwelle: () => 1, tokenFreigabe: async (t) => (++gefragt === 1 ? (h.p.aendern(t.id, AENDERUNG), true) : true) } }
    )
    const preset = { workflowId: 'w1', name: 'Kalender', plan: { komplexitaet: 'S' as const, modell: 'standard' as const, kriterien: ['24 Tage'], auftrag: 'Vorlage Kalender' } }
    await h.p.start(team, 'Adventskalender', preset, {}, 'chat-1')
    const id = h.tasks.at(-1)!.id
    expect(h.p.byId(id)).toMatchObject({ status: 'angehalten', attempts: 0, halt: { by: 'aenderung' } })
    expect(h.calls).toHaveLength(0)
    await h.p.resume(id)
    // Kein Planer: der feste Plan bleibt, die Ausführung bekommt den Text samt Änderung.
    expect(h.calls.map((c) => c.role)).toEqual(['executor', 'analyzer', 'consolidator'])
    expect(h.calls[0].prompt).toContain(`- ${AENDERUNG}`)
    expect(h.p.byId(id)).toMatchObject({ status: 'freigegeben', workflowId: 'w1' })
  })

  it('Änderung nach einer Prüfung mit Mängeln: der nächste Versuch bekommt Änderung und Mängel', async () => {
    let id = ''
    const h = harness({ orchestrator: [PLAN], executor: ['Vier Reels.', 'Reel, Beitrag, Reel, Beitrag.'], analyzer: [fail('Tag 3 ist kein Beitrag.'), PASS] }, { vorher: (req, taskId) => void (req.role === 'analyzer' && !id && (id = taskId) && h.p.aendern(taskId, AENDERUNG)) })
    await h.p.start(team, 'Adventskalender')
    const t = h.p.byId(id)!
    expect(t).toMatchObject({ status: 'angehalten', halt: { by: 'aenderung' } })
    await h.p.resume(id)
    const ex = h.calls.filter((c) => c.role === 'executor')
    expect(ex).toHaveLength(2)
    expect(ex[1].prompt).toContain(aenderungPrompt(AENDERUNG))
    expect(ex[1].prompt).toContain('- Tag 3 ist kein Beitrag.')
    expect(h.p.byId(id)?.status).toBe('freigegeben')
  })

  it('kommt die Änderung im letzten Versuch, eskaliert die Aufgabe nicht mit dem alten Stand', async () => {
    let n = 0
    const weiter: string[] = []
    const h = harness(
      { orchestrator: [PLAN], executor: ['a', 'b', 'c'], analyzer: [fail('x1'), fail('x2'), fail('x3')] },
      { extra: { aenderungWeiter: (t) => void weiter.push(t.id) }, vorher: (req, taskId) => void (req.role === 'analyzer' && ++n === 3 && h.p.aendern(taskId, AENDERUNG)) }
    )
    await h.p.start(team, 'Adventskalender')
    const t = h.tasks.at(-1)!
    expect(h.p.byId(t.id)).toMatchObject({ status: 'angehalten', halt: { by: 'aenderung', aenderung: AENDERUNG } })
    expect(h.items.some((i) => i.kind === 'eskalation')).toBe(false)
    expect(weiter).toEqual([t.id])
  })

  it('Prüfung und Kritik messen am Wortlaut von Thomas, nicht an den Zusätzen von BaxOS', async () => {
    const h = harness({ orchestrator: [PLAN], executor: ['Fertig.'], analyzer: [PASS] })
    await h.p.start(team, 'Adventskalender: abwechselnd Reels und Beiträge\n\n[Skill: adventskalender]', undefined, { original: 'Adventskalender: abwechselnd Reels und Beiträge' })
    const pruefung = h.calls.find((c) => c.role === 'analyzer')!
    expect(pruefung.prompt).toContain('Originaltext von Thomas:\nAdventskalender: abwechselnd Reels und Beiträge\n')
    expect(pruefung.prompt).not.toContain('Originaltext von Thomas:\nAdventskalender: abwechselnd Reels und Beiträge\n\n[Skill')
    expect(h.tasks.at(-1)?.original).toBe('Adventskalender: abwechselnd Reels und Beiträge')
    // Ohne Zusätze bleibt es beim Text, original wird nicht doppelt gespeichert.
    const g = harness({ orchestrator: [PLAN], executor: ['Fertig.'], analyzer: [PASS] })
    await g.p.start(team, 'Drei Hooks', undefined, { original: 'Drei Hooks' })
    expect(g.tasks.at(-1)?.original).toBeUndefined()
  })

  it('nicht unterbrechbar (fertig, Cloud, wartet auf andere Teams): false, nichts gemerkt', async () => {
    const h = harness({ orchestrator: [PLAN], executor: ['Fertig.'], analyzer: [PASS] })
    await h.p.start(team, 'Drei Hooks schreiben')
    const id = h.tasks.at(-1)!.id
    expect(h.p.aendern(id, AENDERUNG)).toBe(false)
    expect(h.p.byId(id)?.aenderungen).toBeUndefined()
    expect(h.p.aendern('gibt-es-nicht', AENDERUNG)).toBe(false)
  })
})
