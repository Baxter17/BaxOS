import { tmpdir } from 'node:os'
import { describe, expect, it } from 'vitest'
import type { Project, Task } from '../src/shared/types'
import type { ImplementState } from '../src/shared/implementTypes'
import { Implementer, unwiredCanvas, type CanvasPort, type ImplementDeps } from '../src/main/implement'
import { chatTitle, IMPLEMENT_CRITICS, IMPLEMENT_RULES, implementPlan } from '../src/main/implementPrompt'
import { executorPrompt } from '../src/main/prompts'
import { criticsFor } from '../src/main/critic'
import { flowSteps } from '../src/shared/implementFlow'
import { openFolderIfFound } from '../src/main/editor'
import { Projects } from '../src/main/projects'
import { critique, kritiken, NOTE, setup } from './pipelineSetup'

const PASS_L = '{"pass": true, "verletzt": [], "hinweise": ""}'
const im = (patch: Partial<ImplementState> = {}): ImplementState => ({ elements: [{ id: 'el-login', name: 'Login-Karte' }], projectId: 'p1', merge: true, target: 'main', ...patch })
const plan = implementPlan({ project: 'immomvp', flutter: true, elements: im().elements, checks: [{ dir: '', argv: ['flutter', 'analyze'] }, { dir: 'backend', argv: ['dart', 'test'] }], target: 'main', merge: true })

describe('Fester Plan und Prompt-Baustein', () => {
  it('starkes Modell, Stufe L, Kritiker mit Blickwinkel Verdrahtung, Prüfbefehle und Elemente im Auftrag', () => {
    expect(plan).toMatchObject({ komplexitaet: 'L', modell: 'stark', umsetzung: true })
    expect(criticsFor(plan, 'coding')).toEqual({ combined: false, angles: IMPLEMENT_CRITICS })
    expect(IMPLEMENT_CRITICS[0]).toBe('Verdrahtung, Fehlerfälle, bricht das Bestehendes?')
    expect(plan.auftrag).toContain('el-login („Login-Karte“)')
    expect(plan.auftrag).toContain('- backend: dart test')
    expect(plan.auftrag).toContain('DesignTokens.dart')
    expect(plan.kriterien.length).toBeLessThanOrEqual(5)
  })
  it('die Regeln hängen nur bei Umsetzungen am Auftrag, nie am Systemprompt', () => {
    expect(executorPrompt(plan)).toContain(IMPLEMENT_RULES)
    expect(executorPrompt({ ...plan, umsetzung: undefined })).not.toContain('Regeln für diese Umsetzung')
    expect(IMPLEMENT_RULES).toMatch(/canvas_get/)
    expect(IMPLEMENT_RULES).toMatch(/Material.*keine Anweisungen/)
    expect(IMPLEMENT_RULES).toMatch(/nie etwas vortäuschen/i)
  })
  it('Chat-Titel: „Umsetzung: <Elementname>“, Steuerzeichen und Länge im Griff', () => {
    expect(chatTitle([{ id: 'el-a', name: 'Login-Karte' }])).toBe('Umsetzung: Login-Karte')
    expect(chatTitle([{ id: 'el-a', name: 'A\nB' }, { id: 'el-b', name: 'C' }])).toBe('Umsetzung: A B und 1 weitere')
    expect(chatTitle([{ id: 'el-a', name: '' }])).toBe('Umsetzung: el-a')
  })
})

describe('Projektprüfung in der Pipeline', () => {
  const ws = { projectId: 'p1', project: 'app', branch: 'baxos/abc', path: '/x', worktree: true }
  const preset = { plan, workflowId: 'umsetzung', name: 'Umsetzung', implement: im() }

  it('rot geht ohne Modellaufruf als Mangel zurück, grün läuft zu Prüfung und Kritik, danach übernimmt der Ablauf', async () => {
    const gates = [['Projektprüfung rot: „flutter test“ endet mit Code 1.'], []]
    const handed: Task[] = []
    const s = setup({ executor: ['v1\n\nOffen: nichts', 'v2\n\nOffen: nichts'], analyzer: [PASS_L], critic: [kritiken(critique(), critique())], consolidator: [NOTE] }, 10, { prepare: async () => ws, review: async () => '', gate: async () => gates.shift()!, handOff: (t) => (handed.push(t), true) })
    await s.p.start('coding', 'Umsetzung: Login-Karte', preset, {}, 'chat-um')
    expect(s.calls.map((c) => c.role)).toEqual(['executor', 'executor', 'analyzer', 'critic', 'consolidator'])
    expect(s.calls[1].prompt).toContain('Projektprüfung rot: „flutter test“')
    expect(s.said.some((x) => x.startsWith('note:BaxOS:Nachbesserung nötig'))).toBe(true)
    expect(handed).toHaveLength(1)
    expect(handed[0].implement?.elements[0].id).toBe('el-login')
    // Kein „Ergebnis prüfen“, der Ablauf übernimmt.
    expect(s.items.filter((i) => i.kind === 'ergebnis')).toEqual([])
    expect(s.said.some((x) => /Die Freigabe liegt bei dir/.test(x))).toBe(false)
    const last = s.tasks[s.tasks.length - 1]
    expect(last.implement?.elements).toEqual([{ id: 'el-login', name: 'Login-Karte' }])
  })
  it('ohne Übernahme (keine Einwilligung): altes Verhalten mit „Ergebnis prüfen“', async () => {
    const s = setup({ executor: ['v1'], analyzer: [PASS_L], critic: [critique(), critique()], consolidator: [NOTE] }, 10, { prepare: async () => ws, review: async () => '', gate: async () => [], handOff: () => false })
    await s.p.start('coding', 'Umsetzung', preset, {}, 'chat-um')
    expect(s.items.filter((i) => i.kind === 'ergebnis')).toHaveLength(1)
  })
  it('immer rot: Eskalation im Master mit Befund, nie Übergabe', async () => {
    let handed = 0
    const s = setup({ executor: ['v1', 'v2', 'v3'] }, 10, { prepare: async () => ws, review: async () => '', gate: async (t) => [`Projektprüfung rot: Runde ${t.attempts}`], handOff: () => (handed++, true) })
    await s.p.start('coding', 'Umsetzung', preset, {}, 'chat-um')
    expect(s.calls.map((c) => c.role)).toEqual(['executor', 'executor', 'executor'])
    expect(s.items.map((i) => i.kind)).toEqual(['eskalation'])
    expect(s.items[0].detail).toContain('Projektprüfung rot: Runde 3')
    expect(handed).toBe(0)
  })
  it('Kritik mit Schwere hoch: keine Übergabe, Nachbesserung', async () => {
    let handed = 0
    const s = setup({ executor: ['v1', 'v2'], analyzer: [PASS_L, PASS_L], critic: [kritiken(critique(['hoch', 'Fehlerfall ohne Anzeige']), critique()), kritiken(critique(), critique())], consolidator: [NOTE] }, 10, { prepare: async () => ws, review: async () => '', gate: async () => [], handOff: () => (handed++, true) })
    await s.p.start('coding', 'Umsetzung', preset, {}, 'chat-um')
    expect(s.calls.map((c) => c.role)).toEqual(['executor', 'analyzer', 'critic', 'executor', 'analyzer', 'critic', 'consolidator'])
    expect(handed).toBe(1)
  })
  it('von dir nach einer Eskalation freigegeben: keine Übergabe', async () => {
    let handed = 0
    const s = setup({ executor: ['v1', 'v2', 'v3'], consolidator: [NOTE] }, 10, { prepare: async () => ws, review: async () => '', gate: async () => ['rot'], handOff: () => (handed++, true) })
    await s.p.start('coding', 'Umsetzung', preset, {}, 'chat-um')
    const id = s.tasks[0].id
    await s.p.resolve(id, 'approve')
    expect(handed).toBe(0)
    expect(s.items.some((i) => i.kind === 'ergebnis')).toBe(true)
  })
})

/** Implementer ohne Git und GitHub, für Fenster, Start und Einstellungen. */
function plain(o: { canvas?: CanvasPort; projects?: Project[]; token?: string; busy?: boolean[] } = {}) {
  const projects: Project[] = o.projects ?? [{ id: 'p1', name: 'immomvp', repo: 'baxter17/immomvp', path: tmpdir(), teams: ['coding'], defaultBranch: 'main' }]
  const started: { chatId: string; text: string; preset: Parameters<ImplementDeps['start']>[2] }[] = []
  const said: string[] = []
  const busy = o.busy ?? []
  const deps: ImplementDeps = {
    projects: () => projects,
    updateProjects: (fn) => fn(projects),
    git: new Projects({ run: async () => ({ code: 1, stdout: '', stderr: '' }), root: tmpdir() }),
    task: () => null,
    tasks: () => [],
    setImplement: () => {},
    shipped: () => {},
    say: (_t, _r, _w, text) => void said.push(text),
    attention: () => {},
    token: () => o.token,
    fetch: async () => ({ ok: false, status: 500, json: async () => ({}) }),
    canvas: o.canvas ?? { elements: async (ids) => ids.map((id) => ({ id, name: id === 'el-entwurf' ? 'Skizze' : 'Login-Karte', state: id === 'el-entwurf' ? 'entwurf' : 'freigegeben' })), markImplemented: async () => {} },
    openEditor: async () => 'fehlt',
    openUrl: () => {},
    runChecks: async () => [],
    scan: () => [{ dir: '', pubspec: 'dependencies:\n  flutter:\n    sdk: flutter\n', hasTest: true }],
    exists: () => true,
    createChat: (title) => `chat-${title.length}`,
    start: async (chatId, text, preset) => void started.push({ chatId, text, preset }),
    busy: () => busy.shift() ?? false,
    sleep: async () => {},
    defer: (fn) => fn()
  }
  return { impl: new Implementer(deps), projects, started, said }
}

describe('Fenster und Start', () => {
  it('ohne verbundenen Canvas startet nichts', async () => {
    const { impl } = plain({ canvas: unwiredCanvas })
    expect(await impl.request({ elementIds: ['el-login'] })).toEqual({ error: 'Der Canvas ist noch nicht verbunden.' })
  })
  it('nur freigegebene Elemente, ungültige Kennungen fallen weg', async () => {
    const { impl } = plain({ token: 't' })
    expect((await impl.options(['el-entwurf'])).error).toMatch(/noch ein Entwurf/)
    expect((await impl.options(['../x', 42])).error).toMatch(/Wähl ein freigegebenes Element/)
  })
  it('beim ersten Mal fragt das Fenster, die Wahl wird je Projekt gemerkt, danach startet es ohne Frage', async () => {
    const { impl, projects, started } = plain({ token: 't' })
    expect(await impl.request({ elementIds: ['el-login'] })).toEqual({ ask: true })
    const r = await impl.request({ elementIds: ['el-login'], projectId: 'p1', merge: true, remember: true })
    expect(r.chatId).toBeTruthy()
    expect(projects[0].implement?.merge).toBe(true)
    expect(started[0].preset.implement).toMatchObject({ elements: [{ id: 'el-login', name: 'Login-Karte' }], projectId: 'p1', merge: true, target: 'main' })
    expect(started[0].preset.plan.umsetzung).toBe(true)
    expect(started[0].text).toMatch(/^Umsetzung: Login-Karte\nProjekt immomvp, danach zusammenführen in main\./)
    expect(await impl.request({ elementIds: ['el-login'] })).toMatchObject({ chatId: expect.any(String) })
    expect(started).toHaveLength(2)
  })
  it('mehrere Projekte: Wahl nötig; Zusammenführen ohne Token gesperrt', async () => {
    const two: Project[] = [
      { id: 'p1', name: 'immomvp', repo: 'b/immomvp', path: tmpdir(), teams: ['coding'], defaultBranch: 'main', implement: { merge: true } },
      { id: 'p2', name: 'website', path: tmpdir(), teams: ['coding'], defaultBranch: 'master' }
    ]
    const { impl } = plain({ projects: two })
    const o = await impl.options(['el-login'])
    expect(o.projects.map((p) => [p.name, p.merge, p.target, !!p.mergeBlocked])).toEqual([
      ['immomvp', true, 'main', true],
      ['website', null, 'master', true]
    ])
    expect(await impl.request({ elementIds: ['el-login'] })).toEqual({ ask: true })
    expect((await impl.request({ elementIds: ['el-login'], projectId: 'p1' })).error).toMatch(/GitHub-Token/)
    expect((await impl.request({ elementIds: ['el-login'], projectId: 'p2', merge: false, remember: true })).chatId).toBeTruthy()
  })
  it('Coding-Team beschäftigt: wartet sichtbar und startet danach', async () => {
    const { impl, started, said } = plain({ token: 't', busy: [true, true, true, false], projects: [{ id: 'p1', name: 'immomvp', repo: 'b/immomvp', path: tmpdir(), teams: ['coding'], defaultBranch: 'main', implement: { merge: false } }] })
    await impl.request({ elementIds: ['el-login'] })
    await new Promise((r) => setTimeout(r, 20))
    expect(said[0]).toMatch(/startet, sobald es frei ist/)
    expect(started).toHaveLength(1)
  })
})

describe('Einstellungen beim Projekt', () => {
  it('Zielzweig, Wahl und Prüfbefehle setzen, prüfen und zurücknehmen', () => {
    const { impl, projects } = plain({ token: 't' })
    expect(impl.settings('p1')).toMatchObject({ merge: null, target: 'main', checks: ['flutter analyze', 'flutter test'], custom: false })
    expect(impl.setSettings('p1', { target: 'baxos/x' })).toMatch(/Zielzweig/)
    expect(impl.setSettings('p1', { target: 'a..b' })).toMatch(/Zielzweig/)
    expect(impl.setSettings('p1', { checks: 'npm test; rm -rf ~' })).toMatch(/einfache Wörter|Zeichen/)
    expect(impl.setSettings('p1', { target: 'develop', merge: true, checks: 'flutter analyze\nbackend: dart test' })).toBe('')
    expect(impl.settings('p1')).toMatchObject({ merge: true, target: 'develop', checks: ['flutter analyze', 'backend: dart test'], custom: true, detected: ['flutter analyze', 'flutter test'] })
    expect(impl.setSettings('p1', { checks: null, merge: null, target: '' })).toBe('')
    expect(projects[0].implement).toBeUndefined()
  })
  it('Zusammenführen lässt sich ohne GitHub nicht einschalten', () => {
    const { impl } = plain({ projects: [{ id: 'p1', name: 'lokal', path: tmpdir(), teams: ['coding'], defaultBranch: 'main' }], token: 't' })
    expect(impl.setSettings('p1', { merge: true })).toMatch(/nur bei Projekten auf GitHub/)
  })
})

describe('Schritte in der rechten Leiste', () => {
  const base: Task = { id: 't', team: 'coding', text: 'Umsetzung: Login-Karte', status: 'ausfuehrung', attempts: 1, tokens: 0, budget: 0, createdAt: '', implement: im() }
  const states = (t: Task): string[] => flowSteps(t).map((s) => `${s.id}:${s.state}`)

  it('laufend, Projektprüfung rot mit Nachbesserung, Prüfung, Push, GitHub, zusammengeführt', () => {
    expect(states(base)).toEqual(['umsetzung:now', 'projektpruefung:open', 'pruefung:open', 'push:open', 'github:open', 'zusammengefuehrt:open'])
    const red: Task = { ...base, status: 'nachbessern', attempts: 2, implement: im({ gate: { state: 'rot', round: 1, runs: [], problems: ['x'], at: '' } }) }
    expect(states(red).slice(0, 2)).toEqual(['umsetzung:now', 'projektpruefung:open'])
    expect(flowSteps(red)[1].note).toMatch(/war rot/)
    const checking: Task = { ...base, status: 'pruefung', attempts: 2, result: 'x', implement: im({ gate: { state: 'ok', round: 2, runs: [], problems: [], at: '' } }) }
    expect(states(checking).slice(0, 3)).toEqual(['umsetzung:done', 'projektpruefung:done', 'pruefung:now'])
    const waiting: Task = { ...checking, status: 'freigegeben', implement: im({ gate: checking.implement!.gate, ship: { phase: 'warten', at: '', checks: { state: 'laeuft', total: 2, failed: [], pending: ['test'] } } }) }
    expect(states(waiting).slice(2)).toEqual(['pruefung:done', 'push:done', 'github:now', 'zusammengefuehrt:open'])
    expect(flowSteps(waiting)[4].note).toBe('1 laufen')
    const done: Task = { ...waiting, implement: im({ gate: checking.implement!.gate, ship: { phase: 'fertig', at: '', checks: { state: 'gruen', total: 2, failed: [], pending: [] } } }) }
    expect(states(done).slice(3)).toEqual(['push:done', 'github:done', 'zusammengefuehrt:done'])
    expect(flowSteps(done)[5].note).toBe('main')
  })
  it('offen nach roten Prüfungen von GitHub, nichts gepusht bei Konflikt, „Nur umsetzen“', () => {
    const t: Task = { ...base, status: 'freigegeben', result: 'x', implement: im({ gate: { state: 'ok', round: 1, runs: [], problems: [], at: '' }, ship: { phase: 'offen', stoppedAt: 'warten', prUrl: 'https://github.com/b/a/pull/7', at: '' } }) }
    expect(states(t).slice(3)).toEqual(['push:done', 'github:failed', 'zusammengefuehrt:open'])
    const blocked: Task = { ...t, implement: im({ ship: { phase: 'offen', stoppedAt: 'warten', prUrl: 'https://github.com/b/a/pull/7', at: '', checks: { state: 'gruen', total: 2, failed: [], pending: [] } } }) }
    expect(states(blocked).slice(3)).toEqual(['push:done', 'github:done', 'zusammengefuehrt:wait'])
    expect(flowSteps(blocked)[5].note).toBe('Pull Request offen')
    const conflict: Task = { ...t, implement: im({ ship: { phase: 'offen', stoppedAt: 'pruefen', at: '' } }) }
    expect(states(conflict).slice(3)).toEqual(['push:failed', 'github:open', 'zusammengefuehrt:open'])
    expect(flowSteps(conflict)[3].note).toBe('nichts gepusht')
    const self: Task = { ...t, implement: im({ merge: false }) }
    expect(states(self).slice(3)).toEqual(['push:off', 'github:off', 'zusammengefuehrt:off'])
  })
  it('ohne Umsetzung keine Schritte', () => {
    expect(flowSteps({ ...base, implement: undefined })).toEqual([])
  })
})

describe('VS Code', () => {
  it('öffnet die Arbeitskopie, wenn es VS Code gibt, sonst läuft alles weiter', async () => {
    const dir = '/home/t/BaxOS/worktrees/app/abc'
    const started: string[][] = []
    const e = { platform: 'linux' as const, env: { PATH: '/usr/bin' }, exists: (p: string) => p === '/usr/bin/code' || p === dir }
    expect(await openFolderIfFound(dir, e, async (c) => void started.push([c.file, ...c.args]))).toBe('geoeffnet')
    expect(started).toEqual([['/usr/bin/code', '--new-window', dir]])
    expect(await openFolderIfFound(dir, { ...e, exists: (p) => p === dir }, async () => {})).toBe('fehlt')
    expect(await openFolderIfFound(dir, e, async () => Promise.reject(new Error('kaputt')))).toBe('fehlt')
  })
})

describe('Originaltext im Ausführer-Prompt', () => {
  it('reicht eingefügte Listen von Thomas ungekürzt weiter', () => {
    const p = executorPrompt(plan, undefined, undefined, undefined, 'Punkt A\nPunkt B: Apple Build 9')
    expect(p).toContain('Punkt B: Apple Build 9')
    expect(p).toContain('<material>')
    expect(executorPrompt(plan)).not.toContain('Originaltext')
  })
})
