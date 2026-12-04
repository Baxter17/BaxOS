import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { canvasRule, ENTWURF_CRITERION, ENTWURF_STEPS, nurEntwurf, UI_CRITERION, UI_STEPS, uiPlanRule, uiSteps } from '../src/main/draftGate'
import { createCanvasHub, type HubDeps } from '../src/main/canvasHub'
import { parsePlan } from '../src/main/pipeline'
import { executorSystem, orchestratorSystem } from '../src/main/prompts'
import { reconcile, restartActions } from '../src/main/tasks'
import { darfAusliefern } from '../src/main/ablage'
import type { AttentionItem, Task } from '../src/shared/types'
import { TEAMS } from '../src/shared/types'

/*
 * ENTWURF: Design entwirft nur und schreibt nie Code. Nach der Freigabe durch Thomas startet BaxOS die Umsetzung im
 * Coding (eigener Chat, Prüfung, Ausliefern nach Einwilligung). Vorher setzte Design selbst Code um und brach am Ende
 * ab, weil es nicht pushen darf.
 */

const design = TEAMS.find((t) => t.id === 'design')!
const coding = TEAMS.find((t) => t.id === 'coding')!

describe('Design entwirft nur', () => {
  it('nur Design ist ein reines Entwurfs-Team', () => {
    expect(nurEntwurf('design')).toBe(true)
    for (const t of ['coding', 'baxos', 'content', 'marketing', undefined] as const) expect(nurEntwurf(t)).toBe(false)
    // Design liefert nie nach GitHub aus, auch mit verbundenem Projekt.
    expect(darfAusliefern('design', { ablage: undefined })).toBe(false)
  })

  it('Plan, Ausführer und Schritte: kein Code, keine Commits, kein Push; Coding setzt um', () => {
    expect(orchestratorSystem(design)).toContain('Dieses Team entwirft nur. Plane nie Code im Projekt, Commits, Push oder Pull Requests')
    expect(orchestratorSystem(coding)).not.toContain('entwirft nur')
    expect(executorSystem(design, '/v', [])).toContain(canvasRule('design'))
    expect(canvasRule('design')).toMatch(/Code im Projekt schreibst du nie, du committest und pushst nichts/)
    expect(canvasRule('design')).toMatch(/setzt das Coding-Team den Entwurf um/)
    expect(canvasRule('coding')).not.toMatch(/entwirfst nur/)
    expect(uiSteps('design')).toBe(ENTWURF_STEPS)
    expect(uiSteps('coding')).toBe(UI_STEPS)
    expect(ENTWURF_STEPS).toMatch(/4\. Nach „Freigegeben“ bist du fertig/)
    expect(ENTWURF_STEPS).not.toMatch(/im Code um/)
    expect(uiPlanRule('design')).toMatch(/den Code schreibt danach das Coding-Team/)
  })

  it('Prüfpunkt: bei Design der freigegebene Entwurf, bei Coding die Umsetzung', () => {
    const d = parsePlan('{"auftrag":"x","kriterien":["a"],"oberflaeche":true}', 'Neuer Bildschirm', 'design')
    expect(d.kriterien).toEqual(['a', ENTWURF_CRITERION])
    const c = parsePlan('{"auftrag":"x","kriterien":["a"],"oberflaeche":true}', 'Neuer Bildschirm', 'coding')
    expect(c.kriterien).toEqual(['a', UI_CRITERION])
  })

  it('nach einem Neustart: „Bisherige Änderungen pushen“ nur bei Code-Teams', () => {
    const base: Task = { id: 't1', team: 'content', text: 'x', status: 'fehler', interrupted: true, attempts: 1, tokens: 0, budget: 1, createdAt: '', workspace: { projectId: 'p', project: 'Ablage', branch: 'main', path: '/x' } }
    expect(restartActions(base).map((a) => a.id)).not.toContain('push')
    expect(restartActions({ ...base, team: 'design' }).map((a) => a.id)).not.toContain('push')
    expect(restartActions({ ...base, team: 'coding' }).map((a) => a.id)).toContain('push')
    // Dieselbe Regel wie beim Ausliefern: Coding in einem Ablage-Projekt pusht auch nach dem Neustart nicht.
    const ablage = (t: Task): boolean => darfAusliefern(t.team, { ablage: true })
    expect(restartActions({ ...base, team: 'coding' }, ablage).map((a) => a.id)).not.toContain('push')
    const r = reconcile([{ ...base, team: 'coding', status: 'ausfuehrung', interrupted: undefined }], [], '2026-12-04T10:00:00.000Z', ablage)
    expect(r.add[0].actions.map((a) => a.id)).not.toContain('push')
  })
})

/** Canvas-Hub mit Fakes: nur, was Freigabe und Übergabe brauchen. */
function hub(team: 'design' | 'coding') {
  const items: AttentionItem[] = []
  const said: string[] = []
  const umgesetzt: { ids: string[]; from: { team: string; chatId?: string } }[] = []
  const task: Task = { id: 'task-1', team, chatId: 'chat-1', text: 'Neue Karte', status: 'ausfuehrung', attempts: 1, tokens: 0, budget: 1, createdAt: '' }
  let n = 0
  const deps: HubDeps = {
    root: mkdtempSync(join(tmpdir(), 'baxos-uebergabe-')),
    board: { cards: () => [], card: () => null, blocks: () => [] } as unknown as HubDeps['board'],
    attention: {
      add: (i) => {
        const item = { ...i, id: `a${++n}`, at: '' } as AttentionItem
        items.push(item)
        return item
      },
      resolve: (id) => items.find((i) => i.id === id) ?? null,
      close: () => {},
      list: () => items
    },
    task: () => task,
    taskById: () => task,
    pause: () => {},
    unpauseIfIdle: () => {},
    say: (_t, role, who, text) => void said.push(`${role}:${who}:${text}`),
    emit: () => {},
    projectFor: () => null,
    projects: () => [],
    pickFile: async () => null,
    copy: () => {},
    copyImage: async () => '',
    umsetzen: (ids, from) => void umgesetzt.push({ ids, from })
  }
  const h = createCanvasHub(deps)
  const page = h.canvas.addPage('Entwürfe')
  if (typeof page === 'string') throw new Error(page)
  const el = h.canvas.add(page.id, { name: 'Mieterkarte', html: '<div>Karte</div>' }, team)
  if (typeof el === 'string') throw new Error(el)
  return { h, el, items, said, umgesetzt }
}

describe('Freigabe des Entwurfs', () => {
  it('Design: fertig nach der Freigabe, die Umsetzung startet im Coding', () => {
    const { h, el, items, said, umgesetzt } = hub('design')
    const replies: string[] = []
    expect(h.askDraft('design', { aktion: 'Entwurf freigeben', inhalt: `Neue Mieterkarte ${el.id}` }, (t) => replies.push(t))).toBe(true)
    expect(items[0].detail).toContain('Nach deiner Freigabe setzt das Coding-Team ihn um')
    expect(h.answer({ itemId: items[0].id, action: 'approve' })).toBe('')
    expect(replies[0]).toMatch(/^Freigegeben\. Du bist fertig: schreib keinen Code/)
    expect(replies[0]).not.toMatch(/Oberflächen-Dateien sind ab jetzt freigegeben/)
    expect(umgesetzt).toEqual([{ ids: [el.id], from: { team: 'design', chatId: 'chat-1' } }])
    expect(said).toContain('note:Master:Entwurf freigegeben. Das Coding-Team setzt ihn um.')
    expect(h.canvas.get(el.id)?.state).toBe('freigegeben')
    // Danach sieht Design den Entwurf als erledigt, nicht als Auftrag zum Umsetzen.
    expect(h.uiBrief({ id: 'task-2', team: 'design', text: `Weiter mit ${el.id}`, status: 'ausfuehrung', attempts: 1, tokens: 0, budget: 1, createdAt: '' })).toMatch(/das Coding-Team setzt ihn um\. Ändere diese Elemente nicht/)
  })

  it('Ändern: keine Umsetzung', () => {
    const { h, el, items, umgesetzt } = hub('design')
    h.askDraft('design', { aktion: 'Entwurf', inhalt: el.id }, () => {})
    h.answer({ itemId: items[0].id, action: 'change', text: 'Größere Schrift' })
    expect(umgesetzt).toEqual([])
  })

  it('Coding: setzt wie bisher selbst um, keine zweite Umsetzung', () => {
    const { h, el, items, umgesetzt } = hub('coding')
    const replies: string[] = []
    h.askDraft('coding', { aktion: 'Entwurf', inhalt: el.id }, (t) => replies.push(t))
    expect(items[0].detail).toContain('Es setzt erst nach deiner Freigabe um')
    h.answer({ itemId: items[0].id, action: 'approve' })
    expect(replies[0]).toMatch(/Setze jetzt die Fassung um/)
    expect(umgesetzt).toEqual([])
  })
})
