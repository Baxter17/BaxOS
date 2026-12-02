import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Project } from '../src/shared/types'
import { TEAMS } from '../src/shared/types'
import { ablageEinrichten, ablagePfad, chatModusFuer, darfAusliefern, findeImOrdner, gitText, istRemotion, waehle } from '../src/main/ablage'
import { executorSystem } from '../src/main/prompts'
import { NOTE, PASS, PLAN, setup } from './pipelineSetup'

const git = (cwd: string, ...args: string[]): string => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@x', ...args], { cwd, encoding: 'utf8' }).trim()
const REMOTION = JSON.stringify({ name: 'film', dependencies: { remotion: '4.0.0', '@remotion/cli': '4.0.0', react: '18' } })
const schreib = (p: string, text: string | Buffer): void => {
  mkdirSync(join(p, '..'), { recursive: true })
  writeFileSync(p, text)
}

/** Alter Klon des Produkt-Repos wie bei Thomas: Flutter-App, ein Remotion-Projekt lose im Ordner, eines nur auf einem lokalen Branch. */
function welt() {
  const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'baxos-ablage-')))
  const klon = join(base, 'BaxOS', 'projects', 'immomvp')
  mkdirSync(klon, { recursive: true })
  git(klon, 'init', '-q', '-b', 'main')
  schreib(join(klon, 'pubspec.yaml'), 'name: immomvp\n')
  schreib(join(klon, 'lib', 'main.dart'), 'void main() {}\n')
  // Eine Web-App mit package.json, aber ohne Remotion: bleibt.
  schreib(join(klon, 'tools', 'web', 'package.json'), JSON.stringify({ dependencies: { vite: '5' } }))
  git(klon, 'add', '.')
  git(klon, 'commit', '-q', '-m', 'App')
  // Remotion-Projekt nur auf einem lokalen Branch (nie zusammengeführt), mit Musik als Binärdatei.
  git(klon, 'checkout', '-q', '-b', 'baxos/953f3deb')
  schreib(join(klon, 'reels', 'package.json'), REMOTION)
  schreib(join(klon, 'reels', 'src', 'Reel0512.tsx'), 'export const Reel = () => null\n')
  schreib(join(klon, 'reels', 'public', 'musik.mp3'), Buffer.from([0x49, 0x44, 0x33, 0x04, 0x00, 0xff, 0xfe]))
  git(klon, 'add', '.')
  git(klon, 'commit', '-q', '-m', 'Reels')
  git(klon, 'checkout', '-q', 'main')
  // Ein zweites Remotion-Projekt lose im Arbeitsordner (nicht committet), mit node_modules und Renders.
  schreib(join(klon, 'marketing', 'advent', 'package.json'), REMOTION)
  schreib(join(klon, 'marketing', 'advent', 'src', 'Tag7.tsx'), 'export const Tag7 = () => null\n')
  schreib(join(klon, 'marketing', 'advent', 'node_modules', 'remotion', 'index.js'), 'x')
  schreib(join(klon, 'marketing', 'advent', 'out', 'tag7.mp4'), 'mp4')
  const alt: Project = { id: 'p1', name: 'immomvp', repo: 'immomvp/immomvp', path: klon, teams: ['coding', 'content'], defaultBranch: 'main', mode: 'chat' }
  return { base, klon, alt, root: join(base, 'BaxOS') }
}

describe('ABLAGE: wer nach GitHub ausliefert', () => {
  it('nur Coding und BaxOS, nie aus einer Ablage', () => {
    expect(darfAusliefern('coding', { ablage: undefined })).toBe(true)
    expect(darfAusliefern('baxos', null)).toBe(true)
    for (const t of TEAMS.map((x) => x.id).filter((x) => x !== 'coding' && x !== 'baxos')) expect(darfAusliefern(t, null), t).toBe(false)
    expect(darfAusliefern('coding', { ablage: true })).toBe(false)
  })
  it('Branch je Chat im Projektordner nur für Code-Teams', () => {
    expect(chatModusFuer('coding')).toBe(true)
    expect(chatModusFuer('content')).toBe(false)
    expect(chatModusFuer('design')).toBe(false)
  })
})

describe('ABLAGE: Remotion-Projekte finden', () => {
  it('erkennt Remotion an den Abhängigkeiten', () => {
    expect(istRemotion(REMOTION)).toBe(true)
    expect(istRemotion(JSON.stringify({ devDependencies: { '@remotion/cli': '4' } }))).toBe(true)
    expect(istRemotion(JSON.stringify({ dependencies: { vite: '5' } }))).toBe(false)
    expect(istRemotion('kaputt')).toBe(false)
  })
  it('findet lose Projekte im Arbeitsordner, nicht in node_modules, Flutter-Ordnern oder Web-Apps', () => {
    const w = welt()
    expect(findeImOrdner(w.klon).map((f) => f.rel)).toEqual(['marketing/advent'])
  })
  it('Arbeitsordner geht vor Branch, sonst der jüngste Branch, Verschachteltes fällt weg', () => {
    const r = waehle([
      { rel: 'reels', quelle: 'branch', branch: 'baxos/a', zeit: 1 },
      { rel: 'reels', quelle: 'branch', branch: 'baxos/b', zeit: 5 },
      { rel: 'film', quelle: 'branch', branch: 'baxos/a', zeit: 9 },
      { rel: 'film', quelle: 'ordner' },
      { rel: 'film/teil', quelle: 'ordner' }
    ])
    expect(r).toEqual([
      { rel: 'film', quelle: 'ordner' },
      { rel: 'reels', quelle: 'branch', branch: 'baxos/b', zeit: 5 }
    ])
  })
})

describe('ABLAGE: einrichten und umziehen', () => {
  it('legt ein lokales Git auf main an und übernimmt beide Remotion-Projekte, ohne node_modules und Renders, alter Klon bleibt', async () => {
    const w = welt()
    const vorher = git(w.klon, 'status', '--porcelain')
    const r = await ablageEinrichten({ root: w.root, team: 'content', alt: w.alt, id: 'ablage-content' })
    const dir = ablagePfad(w.root, 'content')
    expect(r.projekt).toEqual({ id: 'ablage-content', name: 'Content-Ablage', path: dir, teams: ['content'], defaultBranch: 'main', ablage: true })
    expect(git(dir, 'branch', '--show-current')).toBe('main')
    expect(git(dir, 'remote')).toBe('')
    expect(readFileSync(join(dir, 'reels', 'src', 'Reel0512.tsx'), 'utf8')).toContain('Reel')
    expect([...readFileSync(join(dir, 'reels', 'public', 'musik.mp3'))]).toEqual([0x49, 0x44, 0x33, 0x04, 0x00, 0xff, 0xfe])
    expect(existsSync(join(dir, 'marketing', 'advent', 'src', 'Tag7.tsx'))).toBe(true)
    expect(existsSync(join(dir, 'marketing', 'advent', 'node_modules'))).toBe(false)
    expect(existsSync(join(dir, 'marketing', 'advent', 'out'))).toBe(false)
    expect(existsSync(join(dir, 'lib'))).toBe(false)
    expect(r.uebernommen).toEqual(['marketing/advent (aus dem Arbeitsordner von immomvp)', 'reels (aus immomvp, Branch baxos/953f3deb)'])
    // Alles committet, nichts offen.
    expect(git(dir, 'status', '--porcelain')).toBe('')
    expect(git(dir, 'log', '--format=%s')).toMatch(/Übernommen aus immomvp: marketing\/advent, reels\nAblage angelegt/)
    // Am alten Ort ändert sich nichts.
    expect(git(w.klon, 'status', '--porcelain')).toBe(vorher)
    expect(git(w.klon, 'branch', '--show-current')).toBe('main')
  })
  it('zweiter Aufruf überschreibt nichts und legt nichts doppelt an', async () => {
    const w = welt()
    await ablageEinrichten({ root: w.root, team: 'content', alt: w.alt, id: 'ablage-content' })
    const dir = ablagePfad(w.root, 'content')
    writeFileSync(join(dir, 'reels', 'src', 'Reel0512.tsx'), 'geändert in der Ablage\n')
    const r2 = await ablageEinrichten({ root: w.root, team: 'content', alt: w.alt, id: 'ablage-content' })
    expect(readFileSync(join(dir, 'reels', 'src', 'Reel0512.tsx'), 'utf8')).toBe('geändert in der Ablage\n')
    expect(r2.uebernommen).toEqual(['marketing/advent war schon in der Ablage', 'reels war schon in der Ablage'])
    expect(git(dir, 'log', '--format=%s').split('\n').filter((s) => s === 'Ablage angelegt')).toHaveLength(1)
  })
  it('ohne bisheriges Projekt: leere Ablage mit README und .gitignore', async () => {
    const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'baxos-ablage-leer-')))
    const r = await ablageEinrichten({ root: base, team: 'content', alt: null, id: 'ablage-content' })
    expect(r.uebernommen).toEqual([])
    expect(readFileSync(join(r.projekt.path, '.gitignore'), 'utf8')).toMatch(/node_modules\/\nout\//)
    expect((await gitText(['log', '--format=%s'], r.projekt.path)).stdout.trim()).toBe('Ablage angelegt')
  })
})

describe('ABLAGE: kein „Ergebnis prüfen“ mit GitHub für Content (ImmoMVP PR #1071)', () => {
  it('Content-Aufgabe mit Änderungen: freigegeben, aber kein Push, kein Pull Request, kein Zusammenführen', async () => {
    const s = setup({ orchestrator: [PLAN], executor: ['Reel gebaut'], analyzer: [PASS], consolidator: [NOTE] }, 1000, {
      prepare: async () => ({ projectId: 'ablage-content', project: 'Content-Ablage', branch: 'main' }),
      hasChanges: async () => true,
      ausliefern: () => false
    })
    await s.p.start('content', 'Reel für den 7.12.')
    expect(s.p.task('content')?.status).toBe('freigegeben')
    expect(s.items.some((i) => i.kind === 'ergebnis')).toBe(false)
  })
  it('Coding-Aufgabe mit Änderungen fragt weiter nach dem Ausliefern', async () => {
    const s = setup({ orchestrator: [PLAN], executor: ['gebaut'], analyzer: [PASS], consolidator: [NOTE] }, 1000, {
      prepare: async () => ({ projectId: 'p1', project: 'immomvp', branch: 'baxos/x' }),
      hasChanges: async () => true,
      ausliefern: () => true
    })
    await s.p.start('coding', 'Login bauen')
    expect(s.items.find((i) => i.kind === 'ergebnis')?.actions.map((a) => a.id)).toContain('approve-merge')
  })
})

describe('ABLAGE: Anweisungen an den Agenten', () => {
  const content = TEAMS.find((t) => t.id === 'content')!
  const coding = TEAMS.find((t) => t.id === 'coding')!
  it('Ablage: direkt auf main, nichts nach GitHub, kein Deploy', () => {
    const s = executorSystem(content, '/vault', [], '', { project: { name: 'Content-Ablage', path: '/home/t/BaxOS/ablage/content', ablage: true } })
    expect(s).toContain('Ablage des Content-Teams unter /home/t/BaxOS/ablage/content')
    expect(s).toContain('direkt auf main, ohne eigenen Branch')
    expect(s).toContain('Nichts geht nach GitHub')
    expect(s).not.toMatch(/Pull Request|firebase deploy|Arbeits-Branch dieses Chats/)
  })
  it('Content in einem Produkt-Repo: pushen gibt es nicht, kein Deploy', () => {
    const s = executorSystem(content, '/vault', [], '', { project: { name: 'immomvp', repo: 'immomvp/immomvp', path: '/x' } })
    expect(s).toContain('die Arbeit dieses Teams geht nicht nach GitHub')
    expect(s).not.toMatch(/legt den Pull Request an|firebase deploy/)
  })
  it('Coding bleibt wie bisher: BaxOS liefert nach der Freigabe aus', () => {
    const s = executorSystem(coding, '/vault', [], '', { project: { name: 'immomvp', repo: 'immomvp/immomvp', path: '/x' } })
    expect(s).toContain('pusht und legt den Pull Request an')
    expect(s).toContain('firebase deploy')
  })
})
