import type { AttentionItem, Task, TeamId } from '../src/shared/types'
import { Pipeline, type PipelineDeps, type SessionNote, type StepRequest, type TaskOutcome } from '../src/main/pipeline'

export const PLAN = JSON.stringify({ rueckfrage: null, komplexitaet: 'S', modell: 'standard', kriterien: ['Nennt drei Hooks', 'Jeder Hook unter 12 Wörtern'], auftrag: 'Schreibe drei Hooks.' })
export const PLAN_M = JSON.stringify({ komplexitaet: 'M', modell: 'standard', kriterien: ['Vollständig'], auftrag: 'Mach es gut.' })
export const PLAN_L = (kritiker?: unknown): string => JSON.stringify({ komplexitaet: 'L', modell: 'standard', kriterien: ['Vollständig'], auftrag: 'Großer Umbau.', ...(kritiker !== undefined ? { kritiker } : {}) })
/** Bestandene Prüfung, bei Stufe S mit leerer Kritik im selben JSON. */
export const PASS = '{"pass": true, "verletzt": [], "hinweise": "", "kritik": {"urteil": "Gut.", "punkte": []}}'
export const fail = (...v: string[]): string => JSON.stringify({ pass: false, verletzt: v, hinweise: '', kritik: { urteil: 'Mängel.', punkte: [] } })
export const NOTE = '{"titel": "Drei Hooks", "zusammenfassung": "Hooks erstellt.", "fakten": ["Hooks sind kurz"], "links": ["baxos"]}'
export const critique = (...p: [string, string][]): string => JSON.stringify({ urteil: p.length ? 'Einwände.' : 'Gut.', punkte: p.map(([schwere, befund]) => ({ schwere, befund, vorschlag: 'Besser machen.' })) })
/** TEMPO: Antwort des gemeinsamen Kritik-Aufrufs, Zuordnung über die Reihenfolge. */
export const kritiken = (...cs: string[]): string => JSON.stringify({ kritiken: cs.map((c) => ({ blickwinkel: '', ...JSON.parse(c) })) })
export const passWith = (...p: [string, string][]): string => JSON.stringify({ pass: true, verletzt: [], hinweise: '', kritik: JSON.parse(critique(...p)) })

/** Pipeline mit vorgegebenen Modellantworten je Rolle, in Reihenfolge. */
export function setup(script: Partial<Record<StepRequest['role'], (string | Error)[]>>, tokensPerStep = 1000, extra: Partial<PipelineDeps> = {}, costPerStep = 0.001) {
  const calls: StepRequest[] = []
  const said: string[] = []
  const items: Omit<AttentionItem, 'id' | 'at'>[] = []
  const notes: SessionNote[] = []
  const states: string[] = []
  const tasks: Task[] = []
  const outcomes: TaskOutcome[] = []
  const learned: { j: Record<string, unknown>; noteId: string | null; task: Task }[] = []
  const p = new Pipeline({
    run: async (_team, req) => {
      calls.push(req)
      const next = script[req.role]?.shift()
      if (next === undefined) throw new Error(`Keine Antwort für ${req.role} vorgesehen`)
      if (next instanceof Error) throw next
      return { text: next, sessionId: `sess-${calls.filter((c) => c.role === 'executor').length || 0}`, tokens: tokensPerStep, costUsd: costPerStep }
    },
    models: () => ({ orchestrator: 'fable', executorDefault: 'sonnet', executorHeavy: 'opus', analyzer: 'haiku', critic: 'sonnet' }),
    orchestratorSystem: () => 'ORCH',
    executorSystem: () => 'EXEC',
    memoryIndex: () => '- baxos (entity): BaxOS',
    noteIds: () => ['baxos'],
    say: (_t, role, who, text) => said.push(`${role}:${who}:${text}`),
    onTask: (t: Task) => {
      states.push(t.status)
      tasks.push(t)
    },
    attention: (i) => items.push(i),
    saveSessionNote: (_t, _task, n) => {
      notes.push(n)
      return 'sitzung-1'
    },
    learnContext: () => ({ skills: '- Ad-Hook: kurze Hooks', otherTeams: 'content: Artikel' }),
    learn: (_t, task, j, noteId) => learned.push({ j, noteId, task }),
    outcome: (o) => outcomes.push(o),
    ...extra
  })
  return { p, calls, said, items, notes, states, tasks, learned, outcomes }
}
export const team: TeamId = 'marketing'
