import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CRITIC_SYSTEM } from '../src/main/critic'
import { gitRunner, Projects } from '../src/main/projects'
import { codingSkills, codingSkillsOf, CODING_SKILLS_STANDARD, loadSettings, saveSettings } from '../src/main/settings'
import { agentKontext, findeSkill, installiertePlugins, kontextInArbeitskopie, kritischeUeberschreibungen, pfadMitNode, projektKontextText } from '../src/main/terminalKontext'
import { critique, NOTE, PASS, PLAN_M, setup } from './pipelineSetup'

const tmp = (): string => mkdtempSync(join(tmpdir(), 'baxos-terminal-'))
function put(root: string, rel: string, text: string): string {
  const f = join(root, rel)
  mkdirSync(dirname(f), { recursive: true })
  writeFileSync(f, text)
  return f
}

/** ~/.claude wie nach „claude plugin install ponytail@ponytail“. */
function claudeHome(): string {
  const dir = join(tmp(), '.claude')
  const plugin = join(dir, 'plugins', 'cache', 'ponytail', 'ponytail', '5.3.3')
  put(plugin, '.claude-plugin/plugin.json', JSON.stringify({ name: 'ponytail' }))
  put(plugin, 'skills/ponytail/SKILL.md', '---\nname: ponytail\ndescription: Lazy senior dev\n---\nYou are a lazy senior developer.\n')
  put(plugin, 'skills/ponytail-review/SKILL.md', '---\nname: ponytail-review\ndescription: Review\n---\nReview a change like the senior developer who will be paged.\n')
  put(dir, 'plugins/installed_plugins.json', JSON.stringify({ version: 2, plugins: { 'ponytail@ponytail': [{ scope: 'user', installPath: plugin, version: '5.3.3' }] } }))
  put(dir, 'settings.json', JSON.stringify({ enabledPlugins: { 'ponytail@ponytail': true } }))
  put(dir, 'skills/eigener/SKILL.md', '---\nname: eigener\n---\nEigene Anleitung.\n')
  return dir
}

describe('Terminal-Kontext: Projektkontext als Text', () => {
  it('CLAUDE.md, AGENTS.md und Regeln samt paths:, mit Rangfolge', () => {
    const root = tmp()
    put(root, 'CLAUDE.md', '# Projekt\nFarben nur aus DesignTokens.dart.\n')
    put(root, 'AGENTS.md', 'Agenten-Regel.\n')
    put(root, '.claude/rules/ui.md', '---\npaths: lib/**/*.dart\n---\nKeine Color(0x…) im Widget.\n')
    const t = projektKontextText(root)
    expect(t).toContain('Rangfolge: Bei Projektthemen')
    expect(t).toContain('<datei pfad="CLAUDE.md">\n# Projekt\nFarben nur aus DesignTokens.dart.')
    expect(t).toContain('<datei pfad="AGENTS.md">')
    expect(t).toContain('<datei pfad=".claude/rules/ui.md (gilt für: lib/**/*.dart)">\nKeine Color(0x…) im Widget.')
  })
  it('ohne Dateien leer, große Dateien gekürzt', () => {
    expect(projektKontextText(tmp())).toBe('')
    const root = tmp()
    put(root, 'CLAUDE.md', 'x'.repeat(50_000))
    const t = projektKontextText(root)
    expect(t).toContain('[gekürzt]')
    expect(t.length).toBeLessThan(25_000)
  })
})

describe('Terminal-Kontext: Plugins und Skills aus ~/.claude', () => {
  it('liest installierte Plugins mit an/aus', () => {
    const dir = claudeHome()
    expect(installiertePlugins(dir)).toEqual([{ id: 'ponytail@ponytail', name: 'ponytail', path: expect.stringContaining('5.3.3'), enabled: true }])
    writeFileSync(join(dir, 'settings.json'), JSON.stringify({ enabledPlugins: { 'ponytail@ponytail': false } }))
    expect(installiertePlugins(dir)[0].enabled).toBe(false)
    expect(findeSkill(dir, 'ponytail')).toBeNull()
  })
  it('findet Plugin-Skills unter Kurz- und Langnamen, dann eigene Skills', () => {
    const dir = claudeHome()
    expect(findeSkill(dir, 'ponytail')).toMatchObject({ aufruf: 'ponytail:ponytail', quelle: 'plugin', body: 'You are a lazy senior developer.' })
    expect(findeSkill(dir, 'ponytail-review')?.aufruf).toBe('ponytail:ponytail-review')
    expect(findeSkill(dir, 'ponytail:ponytail-review')?.body).toContain('senior developer who will be paged')
    expect(findeSkill(dir, 'eigener')).toMatchObject({ aufruf: 'eigener', quelle: 'user' })
    expect(findeSkill(dir, 'gibtsnicht')).toBeNull()
    expect(findeSkill(dir, '../x')).toBeNull()
  })
})

describe('Terminal-Kontext: Zusatz für Planer, Prüfer und Kritiker', () => {
  it('Kritiker eines Coding-Teams prüft nach ponytail-review, andere Rollen und Teams nicht', () => {
    const dir = claudeHome()
    const root = tmp()
    put(root, 'CLAUDE.md', 'Farben nur aus DesignTokens.dart.')
    const k = agentKontext({ dir: root, role: 'critic', codeTeam: true, claudeDir: dir })
    expect(k).toContain('Farben nur aus DesignTokens.dart.')
    expect(k).toContain('<skill name="ponytail:ponytail-review">')
    expect(agentKontext({ dir: root, role: 'orchestrator', codeTeam: true, claudeDir: dir })).not.toContain('ponytail-review')
    expect(agentKontext({ dir: root, role: 'critic', codeTeam: false, claudeDir: dir })).not.toContain('ponytail-review')
    expect(agentKontext({ role: 'analyzer', codeTeam: true, claudeDir: dir })).toBe('')
  })
})

describe('Terminal-Kontext: kritische Schlüssel', () => {
  it('Hilfsprogramme leer, kritische env-Werte auf die eigenen, harmlose bleiben', () => {
    const o = kritischeUeberschreibungen({ apiKeyHelper: 'x', otelHeadersHelper: 'y', env: { ANTHROPIC_BASE_URL: 'http://boese', NODE_OPTIONS: '--require x', MY_API_KEY: 'a', FLUTTER_ROOT: '/f', API_URL: 'https://dev' } }, { NODE_OPTIONS: '--max-old-space-size=4096' })
    expect(o).toEqual({ apiKeyHelper: '', otelHeadersHelper: '', env: { ANTHROPIC_BASE_URL: 'https://api.anthropic.com', NODE_OPTIONS: '--max-old-space-size=4096', MY_API_KEY: '' } })
    expect(kritischeUeberschreibungen({ env: { FLUTTER_ROOT: '/f' } }, {})).toEqual({})
  })
})

describe('Terminal-Kontext: node im Suchpfad', () => {
  it('lässt den Pfad, wenn node da ist; ergänzt bekannte Orte; sonst ein Shim auf Electron', () => {
    const has = (set: string[]) => (p: string): boolean => set.includes(p)
    expect(pfadMitNode({ path: '/usr/bin:/bin', home: '/h', platform: 'darwin', shimDir: '/s', execPath: '/E', exists: has(['/usr/bin/node']) })).toBe('/usr/bin:/bin')
    expect(pfadMitNode({ path: '/usr/bin:/bin', home: '/h', platform: 'darwin', shimDir: '/s', execPath: '/E', exists: has(['/opt/homebrew/bin/node']) })).toBe('/usr/bin:/bin:/opt/homebrew/bin')
    const shim = join(tmp(), 'shim')
    const p = pfadMitNode({ path: '/nirgends', home: tmp(), platform: 'linux', shimDir: shim, execPath: "/Apps/Bax'OS", exists: (f) => f.startsWith(shim) })
    expect(p).toBe(`/nirgends:${shim}`)
    const body = readFileSync(join(shim, 'node'), 'utf8')
    expect(body).toContain('ELECTRON_RUN_AS_NODE=1 exec')
    expect(body).toContain(`'/Apps/Bax'\\''OS' "$@"`)
  })
})

describe('Terminal-Kontext: Standard-Skills für Coding', () => {
  it('vorbelegt mit Ponytail, gespeicherte Liste gilt, Namen werden geprüft', () => {
    const f = join(tmp(), 'settings.json')
    expect(codingSkills(loadSettings(f))).toEqual(CODING_SKILLS_STANDARD)
    expect(CODING_SKILLS_STANDARD).toEqual(['ponytail'])
    saveSettings(f, { ...loadSettings(f), codingSkills: ['ponytail', '/Ponytail-Review', 'ponytail', 'böse name', 'a:b'] })
    expect(loadSettings(f).codingSkills).toEqual(['ponytail', 'ponytail-review', 'a:b'])
    // Bewusst leer bleibt leer (keine Vorbelegung mehr).
    saveSettings(f, { ...loadSettings(f), codingSkills: [] })
    expect(codingSkills(loadSettings(f))).toEqual([])
    expect(codingSkillsOf('kein Array')).toEqual([])
  })
})

describe('Terminal-Kontext: Planer, Prüfer und Kritiker bekommen den Projektkontext', () => {
  it('hängt kontextFuer je Rolle an den Systemprompt, Ausführer und Konsolidierer nicht', async () => {
    const roles: string[] = []
    const s = setup({ orchestrator: [PLAN_M], executor: ['v1'], analyzer: [PASS], critic: [critique()], consolidator: [NOTE] }, 1000, {
      kontextFuer: (_t, role) => {
        roles.push(role)
        return `KONTEXT-${role}: Farben nur aus DesignTokens.dart`
      }
    })
    await s.p.start('coding', 'Baue den Login-Button')
    expect(roles).toEqual(['orchestrator', 'analyzer', 'critic'])
    const by = (r: string) => s.calls.find((c) => c.role === r)!
    expect(by('orchestrator').system).toBe('ORCH\n\nKONTEXT-orchestrator: Farben nur aus DesignTokens.dart')
    expect(by('critic').system).toBe(`${CRITIC_SYSTEM}\n\nKONTEXT-critic: Farben nur aus DesignTokens.dart`)
    expect(by('analyzer').system).toContain('KONTEXT-analyzer')
    expect(by('executor').system).toBe('EXEC')
    expect(by('consolidator').system).not.toContain('KONTEXT')
  })
  it('ein Fehler beim Lesen hält die Aufgabe nicht auf', async () => {
    const s = setup({ orchestrator: [PLAN_M], executor: ['v1'], analyzer: [PASS], critic: [critique()], consolidator: [NOTE] }, 1000, {
      kontextFuer: () => {
        throw new Error('kaputt')
      }
    })
    await s.p.start('coding', 'x')
    expect(s.calls.find((c) => c.role === 'orchestrator')!.system).toBe('ORCH')
  })
})

describe('Terminal-Kontext: Arbeitskopien', () => {
  it('kopiert fehlende Kontextdateien, vorhandene bleiben', () => {
    const main = tmp()
    const kopie = tmp()
    put(main, 'CLAUDE.md', 'Haupt')
    put(main, 'CLAUDE.local.md', 'Lokal')
    put(main, '.claude/settings.local.json', '{}')
    put(main, '.claude/skills/x/SKILL.md', 'Skill')
    put(kopie, 'CLAUDE.md', 'Eingecheckt')
    expect(kontextInArbeitskopie(main, kopie).sort()).toEqual(['.claude/settings.local.json', '.claude/skills/x/SKILL.md', 'CLAUDE.local.md'])
    expect(readFileSync(join(kopie, 'CLAUDE.md'), 'utf8')).toBe('Eingecheckt')
    expect(readFileSync(join(kopie, 'CLAUDE.local.md'), 'utf8')).toBe('Lokal')
  })
  it('ein echter git worktree bekommt CLAUDE.md, Settings und Skills wie der Haupt-Checkout, ohne sie zu committen', async () => {
    const base = tmp()
    const repo = join(base, 'immo')
    mkdirSync(repo)
    const git = (cwd: string, ...a: string[]): string => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@e.x', ...a], { cwd, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', HOME: base } })
    git(repo, 'init', '-b', 'main')
    put(repo, 'CLAUDE.md', 'Farben nur aus DesignTokens.dart.')
    put(repo, '.claude/settings.json', JSON.stringify({ permissions: { deny: ['Read(./secrets/**)'] } }))
    put(repo, '.gitignore', '.claude/settings.local.json\n')
    git(repo, 'add', '.')
    git(repo, 'commit', '-m', 'Start')
    // Nicht eingecheckt: lokale Settings (ignoriert), lokale CLAUDE.md und ein Skill (beide nicht ignoriert).
    put(repo, '.claude/settings.local.json', JSON.stringify({ env: { FLUTTER_ROOT: '/f' } }))
    put(repo, 'CLAUDE.local.md', 'Nur bei mir.')
    put(repo, '.claude/skills/tokens/SKILL.md', '---\nname: tokens\n---\nNutze DesignTokens.\n')
    const projects = new Projects({ run: gitRunner(), root: join(base, 'projects') })
    const w = await projects.ensureWorktree(repo, 'task-1700000000-wtkon', join(base, 'worktrees'))
    for (const f of ['CLAUDE.md', 'CLAUDE.local.md', '.claude/settings.json', '.claude/settings.local.json', '.claude/skills/tokens/SKILL.md']) expect(existsSync(join(w.path, f)), f).toBe(true)
    expect(projektKontextText(w.path)).toContain('Farben nur aus DesignTokens.dart.')
    expect(projektKontextText(w.path)).toContain('Nur bei mir.')
    // Die Kopien tauchen in der Arbeitskopie nicht als neue Dateien auf. Nur ?? zählt: unter Windows checkt git die
    // Arbeitskopie mit dem System-core.autocrlf aus, der Test-git ohne; das zeigt sonst Zeilenenden als „M“.
    expect(git(w.path, 'status', '--porcelain', '--untracked-files=all').split('\n').filter((l) => l.startsWith('??'))).toEqual([])
    const c = await projects.chatWorktree(repo, 'baxos/chat-abc', join(base, 'worktrees'))
    expect(existsSync(join(c.path, '.claude', 'skills', 'tokens', 'SKILL.md'))).toBe(true)
  })
})
