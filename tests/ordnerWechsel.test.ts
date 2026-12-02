import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Project, Task } from '../src/shared/types'
import { samePath, type ChatArbeit } from '../src/main/liefern'
import { freigeben, ordnerWechselPruefen, wechselHinweis } from '../src/main/ordnerWechsel'
import { gitRunner, Projects } from '../src/main/projects'
import { ProbeStore } from '../src/main/projektwissen'

const git = (cwd: string, ...args: string[]): string => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@x', ...args], { cwd, encoding: 'utf8' }).trim()

/** Ein Repo auf „GitHub“ (bare), der Klon von BaxOS und der eigene Projektordner von Thomas, dazu ein fremdes Repo. */
function welt() {
  const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'baxos-ordner-')))
  const bare = join(base, 'immomvp.git')
  git(base, 'init', '--bare', '-b', 'main', bare)
  const seed = join(base, 'seed')
  git(base, 'clone', '-q', bare, seed)
  writeFileSync(join(seed, 'README.md'), '# ImmoMVP\n')
  git(seed, 'add', '.')
  git(seed, 'commit', '-q', '-m', 'Start')
  git(seed, 'push', '-q', 'origin', 'main')
  const klon = join(base, 'BaxOS', 'projects', 'immomvp')
  mkdirSync(join(base, 'BaxOS', 'projects'), { recursive: true })
  git(base, 'clone', '-q', bare, klon)
  const eigen = join(base, 'Thomas', 'immomvp')
  mkdirSync(join(base, 'Thomas'))
  git(base, 'clone', '-q', bare, eigen)
  // origin wie bei GitHub, damit repoFromUrl owner/name erkennt.
  for (const d of [klon, eigen]) git(d, 'remote', 'set-url', 'origin', 'https://github.com/ImmoMVP/immomvp.git')
  const fremd = join(base, 'Thomas', 'anderes')
  git(base, 'clone', '-q', bare, fremd)
  git(fremd, 'remote', 'set-url', 'origin', 'https://github.com/ImmoMVP/ImmoMVP-3D-World.git')
  const ohne = join(base, 'Thomas', 'ohne-remote')
  git(base, 'clone', '-q', bare, ohne)
  git(ohne, 'remote', 'remove', 'origin')
  const projects = new Projects({ run: gitRunner(), root: join(base, 'BaxOS', 'projects') })
  const projekt: Project = { id: 'p1', name: 'immomvp', repo: 'immomvp/immomvp', path: klon, teams: ['coding'], defaultBranch: 'main', mode: 'chat', hooks: true, allowedCommands: ['flutter test'], standardSkills: ['ponytail'] }
  return { base, projects, projekt, klon, eigen, fremd, ohne }
}

const lage = (w: ReturnType<typeof welt>, o: { arbeit?: ChatArbeit[]; tasks?: Task[]; projekte?: Project[] } = {}) => ({ projekte: o.projekte ?? [w.projekt], arbeit: o.arbeit ?? [], tasks: o.tasks ?? [], gleich: samePath, chatTitel: (c: string) => ({ 'chat-a': 'Login-Maske' })[c] })
const task = (patch: Partial<Task>): Task => ({ id: 't1', team: 'coding', text: 'x', status: 'ausfuehrung', attempts: 1, tokens: 0, budget: 1, createdAt: '', chatId: 'chat-a', workspace: { projectId: 'p1', project: 'immomvp', branch: 'baxos/login-a1', path: '' }, ...patch })

describe('ORDNER WECHSELN: Prüfung', () => {
  it('nimmt den eigenen Klon desselben Repos an', async () => {
    const w = welt()
    const neu = await w.projects.connectFolder(w.eigen)
    expect(neu.repo).toBe('ImmoMVP/immomvp')
    expect(ordnerWechselPruefen(w.projekt, neu, lage(w))).toBe('')
  })

  it('lehnt denselben Ordner, ein anderes Repo und einen Ordner ohne GitHub-Remote ab', async () => {
    const w = welt()
    expect(ordnerWechselPruefen(w.projekt, await w.projects.connectFolder(w.klon), lage(w))).toMatch(/schon der Ordner dieses Projekts/)
    expect(ordnerWechselPruefen(w.projekt, await w.projects.connectFolder(w.fremd), lage(w))).toMatch(/Klon von ImmoMVP\/ImmoMVP-3D-World, das Projekt ist immomvp\/immomvp/)
    expect(ordnerWechselPruefen(w.projekt, await w.projects.connectFolder(w.ohne), lage(w))).toMatch(/kein GitHub-Remote/)
    await expect(w.projects.connectFolder(w.base)).rejects.toThrow(/kein Git-Arbeitsverzeichnis/)
  })

  it('lehnt einen Ordner ab, der schon als anderes Projekt verbunden ist', async () => {
    const w = welt()
    const zweites: Project = { id: 'p2', name: 'Mein Ordner', repo: 'immomvp/immomvp', path: w.eigen, teams: [], defaultBranch: 'main' }
    const r = ordnerWechselPruefen(w.projekt, await w.projects.connectFolder(w.eigen), lage(w, { projekte: [w.projekt, zweites] }))
    expect(r).toMatch(/schon als Projekt „Mein Ordner“ verbunden/)
  })

  it('wartet nur, solange eine Aufgabe im alten Klon läuft, hält, wartet oder in der Cloud ist', async () => {
    const w = welt()
    const neu = await w.projects.connectFolder(w.eigen)
    for (const status of ['ausfuehrung', 'angehalten', 'wartet', 'cloud'] as const) expect(ordnerWechselPruefen(w.projekt, neu, lage(w, { tasks: [task({ status })] })), status).toMatch(/„Login-Maske“ \(baxos\/login-a1\)/)
    // Fertige Aufgaben und Arbeit anderer Projekte halten nicht auf.
    expect(ordnerWechselPruefen(w.projekt, neu, lage(w, { tasks: [task({ status: 'freigegeben', shipped: { pushed: true, merged: true } }), task({ workspace: { projectId: 'p9', project: 'x', branch: 'baxos/x' } })] }))).toBe('')
  })

  it('ein fertiger Chat, der seinen Branch noch hält, hält den Wechsel nicht auf und gibt ihn frei', async () => {
    const w = welt()
    const neu = await w.projects.connectFolder(w.eigen)
    const halt: ChatArbeit = { chatId: 'chat-a', projectId: 'p1', branch: 'baxos/login-a1', path: w.klon, worktree: false, since: '' }
    const fremd: ChatArbeit = { ...halt, chatId: 'chat-b', projectId: 'p9' }
    expect(ordnerWechselPruefen(w.projekt, neu, lage(w, { arbeit: [halt, fremd], tasks: [task({ status: 'freigegeben' })] }))).toBe('')
    expect(freigeben(w.projekt, [halt, fremd])).toEqual([halt])
    expect(wechselHinweis(w.projekt, w.klon, [], ['„Login-Maske“ (baxos/login-a1)'])).toMatch(/Fertige Chats arbeiten ab der nächsten Nachricht im neuen Ordner; ihre Branches bleiben im alten Klon: „Login-Maske“ \(baxos\/login-a1\)\./)
  })

  it('Projekt ohne GitHub-Repo: Wechsel geht nicht, neues Projekt verbinden', async () => {
    const w = welt()
    const lokal: Project = { ...w.projekt, repo: undefined }
    expect(ordnerWechselPruefen(lokal, await w.projects.connectFolder(w.eigen), lage(w, { projekte: [lokal] }))).toMatch(/nur bei Projekten mit GitHub-Repo/)
  })
})

describe('ORDNER WECHSELN: Hinweis und Prüfstand', () => {
  it('nennt den alten Klon und nicht ausgelieferte Ergebnisse dort', () => {
    const w = welt()
    expect(wechselHinweis(w.projekt, w.klon, [])).toBe(`Umgestellt. Der alte Klon unter ${w.klon} bleibt auf der Platte, du kannst ihn löschen, wenn du ihn nicht mehr brauchst.`)
    expect(wechselHinweis(w.projekt, w.klon, [task({ status: 'freigegeben' }), task({ id: 't2', status: 'freigegeben', shipped: { pushed: true, merged: true } })])).toMatch(/1 freigegebenes, nicht ausgeliefertes Ergebnis liegt dort auf seinem Branch/)
  })

  it('ProbeStore.remove vergisst nur die Prüfung dieses Projekts', () => {
    const file = join(realpathSync.native(mkdtempSync(join(tmpdir(), 'baxos-probe-'))), 'projektwissen.json')
    const s = new ProbeStore(file)
    s.save('p1', { at: '2026-12-02T10:00:00Z' } as never)
    s.save('p2', { at: '2026-12-02T11:00:00Z' } as never)
    s.remove('p1')
    expect(s.get('p1')).toBeUndefined()
    expect(s.get('p2')?.at).toBe('2026-12-02T11:00:00Z')
    expect(Object.keys(JSON.parse(readFileSync(file, 'utf8')))).toEqual(['p2'])
  })
})
