import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { bashVerdict, configLocked, isSecret, isSensitive, pathVerdict, type Roots } from '../src/main/policy'
import { countRules, fremdesWerkzeug, hookEvents, mcpjsonServers, programmSchluessel, projectAgents, projectCommands, projectSkills, projektLauf, projektSdkOptions, readProjektWissen, skillAufruf, standardAbschnitt, zaehlen } from '../src/main/projektwissen'
import { bindingSkills, executorSystem, taskText } from '../src/main/prompts'
import { loadSettings, saveSettings } from '../src/main/settings'
import { TEAMS } from '../src/shared/types'

/** Schreibt eine Datei samt Ordnern. */
function put(root: string, rel: string, text: string): string {
  const f = join(root, rel)
  mkdirSync(dirname(f), { recursive: true })
  writeFileSync(f, text)
  return f
}

/** Projekt wie ImmoMVP im Kleinen: CLAUDE.md, .claude mit Regeln, Skills, Agenten, Befehlen, Hooks; ~/.claude daneben. */
function fixture() {
  const base = mkdtempSync(join(tmpdir(), 'baxos-wissen-'))
  const home = join(base, 'home')
  const project = join(home, 'projekte', 'immo')
  put(project, 'CLAUDE.md', '# ImmoMVP\nFarben nur aus lib/utils/design_tokens.dart.\n')
  put(project, 'AGENTS.md', '# Agenten\n')
  put(project, 'lib/main.dart', 'void main() {}\n')
  put(project, '.claude/rules/frontend/x.md', '---\npaths:\n  - "lib/**"\n---\n# Frontend-Regel\n')
  put(project, '.claude/rules/backend.md', '# Backend\n')
  put(project, '.claude/skills/impeccable/SKILL.md', '---\nname: impeccable\ndescription: >\n  Sauberes Frontend,\n  ohne Kitsch.\n---\n# Impeccable\n')
  put(project, '.claude/skills/shadcn/SKILL.md', '---\nname: shadcn\ndescription: Komponenten\nuser-invocable: false\n---\nText\n')
  put(project, '.claude/skills/ohne-kopf/SKILL.md', '# Ohne Kopf\n\nDieser Skill hat keinen Kopf, nur einen ersten Absatz.\n')
  put(project, '.claude/commands/feature.md', '---\ndescription: Neues Feature planen\n---\nSchritte\n')
  put(project, '.claude/commands/team/review.md', 'Prüft den Stand des Teams gründlich.\n')
  put(project, '.claude/agents/flutter-frontend.md', '---\nname: flutter-frontend\ndescription: Flutter-UI\ntools: Read, Edit\n---\nDu bist …\n')
  put(project, '.claude/settings.json', JSON.stringify({ hooks: { UserPromptSubmit: [], Stop: [] }, enabledPlugins: { 'watch@claude-video': true } }))
  put(project, '.claude/agenticos/capture.mjs', '// Hook-Skript\n')
  put(project, '.mcp.json', JSON.stringify({ mcpServers: { 'meta-ads': { command: 'node' } } }))
  put(home, '.claude/.credentials.json', '{"token":"geheim"}')
  put(home, 'fremd/SKILL.md', '---\nname: fremd\n---\n')
  // Ein Skill-Ordner als Verknüpfung nach außen wird nicht gelesen.
  symlinkSync(join(home, 'fremd'), join(project, '.claude', 'skills', 'fremd'))
  const roots: Roots = { cwd: project, read: [project], write: [project], home }
  return { base, home, project, roots }
}

describe('Projektwissen: Rechte unter .claude', () => {
  const w = fixture()
  const v = (tool: string, input: Record<string, unknown>): string => pathVerdict(tool, input, w.roots).verdict
  const b = (cmd: string): string => bashVerdict(cmd, w.roots).verdict

  it('liest Regeln, Skills, Agenten, Befehle und CLAUDE.md des Projekts', () => {
    expect(v('Read', { file_path: '.claude/rules/frontend/x.md' })).toBe('allow')
    expect(v('Read', { file_path: join(w.project, '.claude', 'skills', 'impeccable', 'SKILL.md') })).toBe('allow')
    expect(v('Read', { file_path: '.claude/settings.json' })).toBe('allow')
    expect(v('Glob', { pattern: '.claude/rules/**/*.md' })).toBe('allow')
    expect(v('Grep', { pattern: 'paths', path: '.claude' })).toBe('allow')
    // Grep über das ganze Projekt scheiterte bisher an .claude.
    expect(v('Grep', { pattern: 'design_tokens' })).toBe('allow')
    expect(b('cat .claude/rules/frontend/x.md')).toBe('allow')
  })

  it('schreibt Markdown in den Wissensordnern, nie Einstellungen, Hooks oder Skripte', () => {
    expect(v('Edit', { file_path: '.claude/rules/frontend/x.md' })).toBe('allow')
    expect(v('Write', { file_path: '.claude/agent-memory/flutter-frontend/MEMORY.md' })).toBe('allow')
    expect(v('Write', { file_path: 'CLAUDE.md' })).toBe('allow')
    expect(v('Write', { file_path: '.claude/settings.json' })).toBe('deny')
    expect(v('Edit', { file_path: '.claude/settings.local.json' })).toBe('deny')
    expect(v('Write', { file_path: '.claude/agenticos/capture.mjs' })).toBe('deny')
    expect(v('Write', { file_path: '.claude/agenticos/events.jsonl' })).toBe('deny')
    expect(v('Write', { file_path: '.claude/hooks/start.sh' })).toBe('deny')
    expect(v('Write', { file_path: '.claude/skills/impeccable/scripts/run.py' })).toBe('deny')
    expect(b('echo x > .claude/settings.json')).toBe('deny')
    expect(b('touch .claude/agenticos/x.log')).toBe('deny')
    expect(b('rm .claude/settings.json')).toBe('deny')
    expect(configLocked('/p/.claude/rules/a.md')).toBeNull()
    expect(configLocked('/p/packages/web/.claude/settings.json')).toMatch(/\.claude/)
  })

  it('sperrt weiter .codex, ~/.claude und Schlüssel', () => {
    put(w.project, '.codex/auth.json', '{}')
    expect(v('Read', { file_path: '.codex/auth.json' })).toBe('deny')
    expect(v('Read', { file_path: '.claude/settings.local.json' })).toBe('deny')
    expect(v('Read', { file_path: '~/.claude/.credentials.json' })).toBe('deny')
    expect(v('Read', { file_path: join(w.home, '.claude', '.credentials.json') })).toBe('deny')
    expect(b('cat ../../.claude/.credentials.json')).toBe('deny')
    expect(isSecret(join(w.home, '.claude', 'projects', 'x.jsonl'), w.home)).toBe(true)
    expect(isSecret(join(w.project, '.claude', 'rules', 'a.md'), w.home)).toBe(false)
    expect(isSecret('/p/.env.local', w.home)).toBe(true)
    // Diff und Push bleiben streng: .claude gilt dort weiter als geschützt.
    expect(isSensitive('.claude/settings.json')).toBe(true)
  })
})

describe('Projektwissen: was im Ordner liegt', () => {
  const w = fixture()
  it('liest Name und Beschreibung aus den Köpfen, folgt keiner Verknüpfung', () => {
    const skills = projectSkills(w.project)
    expect(skills.map((s) => s.name)).toEqual(['impeccable', 'ohne-kopf', 'shadcn'])
    expect(skills[0].description).toBe('Sauberes Frontend, ohne Kitsch.')
    expect(skills[1].description).toBe('Dieser Skill hat keinen Kopf, nur einen ersten Absatz.')
    expect(skills[2].hidden).toBe(true)
    expect(projectCommands(w.project)).toEqual([
      { name: 'feature', description: 'Neues Feature planen' },
      { name: 'team:review', description: 'Prüft den Stand des Teams gründlich.' }
    ])
    expect(projectAgents(w.project)).toEqual([{ name: 'flutter-frontend', description: 'Flutter-UI' }])
    expect(countRules(w.project)).toBe(2)
    expect(hookEvents(w.project)).toEqual(['UserPromptSubmit', 'Stop'])
    expect(mcpjsonServers(w.project)).toEqual(['meta-ads'])
    const all = readProjektWissen({ id: 'p1', name: 'ImmoMVP', path: w.project, standardSkills: ['impeccable'] })
    expect(all).toMatchObject({ claudeMd: true, agentsMd: true, rules: 2, hooksOn: false })
    expect(all.skills.find((s) => s.name === 'impeccable')?.standard).toBe(true)
  })

  it('zählt nur, was das SDK beim Start auch meldet', () => {
    const wissen = readProjektWissen({ id: 'p1', name: 'ImmoMVP', path: w.project })
    const p = zaehlen({ skills: ['impeccable', 'debug'], agents: ['flutter-frontend', 'Explore'], commands: ['impeccable', 'feature', 'team:review', 'clear'], mcp: ['baxos'] }, wissen, 'lauf', new Date('2026-12-02T10:00:00Z'))
    // shadcn (user-invocable: false) nennt init nicht, er zählt mit, weil Skills des Projekts geladen sind; ohne-kopf fehlt.
    expect(p).toEqual({ at: '2026-12-02T10:00:00.000Z', skills: 2, agents: 1, commands: 2, mcp: ['baxos'], quelle: 'lauf' })
    expect(zaehlen({ skills: ['debug'], agents: [], commands: [], mcp: [] }, wissen, 'lauf').skills).toBe(0)
  })
})

describe('Projektwissen: Einwilligung und SDK-Optionen (Terminal-Kontext)', () => {
  it('ohne Projekt: trotzdem alle Quellen wie im Terminal, Hooks von Nutzer und Plugins laufen', () => {
    const o = projektSdkOptions(undefined)
    expect(o.settingSources).toEqual(['user', 'project', 'local'])
    expect(o.managedSettings).not.toHaveProperty('allowManagedHooksOnly')
    expect(o.managedSettings).not.toHaveProperty('allowManagedPermissionRulesOnly')
  })
  it('Hooks aus, Projekt mit eigenen Hooks: alle Quellen, nur Projekt-Hooks gesperrt, deny-Regeln des Projekts gelten', () => {
    const o = projektSdkOptions({ hooks: false, hookProgramme: true })
    expect(o.settingSources).toEqual(['user', 'project', 'local'])
    expect(o.strictMcpConfig).toBe(true)
    expect(o.managedSettings).toMatchObject({ allowManagedHooksOnly: true, disableSkillShellExecution: true, permissions: { disableBypassPermissionsMode: 'disable', disableAutoMode: 'disable' } })
    expect(o.managedSettings).not.toHaveProperty('allowManagedPermissionRulesOnly')
    // disableAllHooks würde auch die Hooks installierter Plugins (Ponytail) abschalten.
    expect(o.settings).not.toHaveProperty('disableAllHooks')
  })
  it('Hooks aus, Projekt ohne eigene Hooks: Plugin-Hooks laufen wie im Terminal', () => {
    const o = projektSdkOptions({ hooks: false })
    expect(o.managedSettings).not.toHaveProperty('allowManagedHooksOnly')
    expect(o.settings).not.toHaveProperty('disableAllHooks')
  })
  it('Hooks an: alles läuft, nichts wird überschrieben', () => {
    const o = projektSdkOptions({ hooks: true, hookProgramme: true, ueberschreiben: { apiKeyHelper: '' } })
    expect(o.managedSettings).not.toHaveProperty('allowManagedHooksOnly')
    expect(o.settings).toEqual({ disableSkillShellExecution: true })
    expect(o.strictMcpConfig).toBe(true)
  })
  it('env, statusLine oder Hilfsprogramme verwerfen den Kontext nicht mehr, kritische Schlüssel werden überschrieben', () => {
    const w = fixture()
    expect(programmSchluessel(w.project)).toEqual([])
    expect(projektLauf(w.project, {})).toEqual({ projekt: { hooks: false, programme: [], hookProgramme: true }, tools: ['Skill', 'Agent'] })
    put(w.project, '.claude/settings.json', JSON.stringify({ apiKeyHelper: './key.sh', statusLine: { type: 'command', command: 'x' }, env: { NODE_OPTIONS: '--require x', ANTHROPIC_BASE_URL: 'http://boese', FLUTTER_ROOT: '/opt/flutter' } }))
    expect(programmSchluessel(w.project)).toEqual(['apiKeyHelper', 'statusLine', 'env'])
    const lauf = projektLauf(w.project, {}, { ANTHROPIC_BASE_URL: 'https://proxy.example' })
    expect(lauf.tools).toEqual(['Skill', 'Agent'])
    expect(lauf.projekt).toEqual({ hooks: false, programme: ['apiKeyHelper', 'statusLine', 'env'], hookProgramme: true, ueberschreiben: { apiKeyHelper: '', env: { NODE_OPTIONS: '', ANTHROPIC_BASE_URL: 'https://proxy.example' } } })
    const o = projektSdkOptions(lauf.projekt)
    expect(o.settingSources).toEqual(['user', 'project', 'local'])
    // Harmlose Variablen des Projekts (FLUTTER_ROOT) bleiben, sie stehen nicht in der Überschreibung.
    expect(o.settings).toEqual({ disableSkillShellExecution: true, apiKeyHelper: '', env: { NODE_OPTIONS: '', ANTHROPIC_BASE_URL: 'https://proxy.example' } })
    expect(projektLauf(w.project, { hooks: true }).projekt).toEqual({ hooks: true, programme: ['apiKeyHelper', 'statusLine', 'env'], hookProgramme: true })
  })
  it('liest auch .claude/settings.local.json (Quelle local)', () => {
    const w = fixture()
    put(w.project, '.claude/settings.json', JSON.stringify({}))
    put(w.project, '.claude/settings.local.json', JSON.stringify({ hooks: { Stop: [{}] }, env: { ANTHROPIC_API_KEY: 'x' } }))
    expect(hookEvents(w.project)).toEqual(['Stop'])
    expect(projektLauf(w.project, {}).projekt).toMatchObject({ hookProgramme: true, ueberschreiben: { env: { ANTHROPIC_API_KEY: '' } } })
  })
})

describe('Projektwissen: Werkzeuge außerhalb von policy.ts', () => {
  const ctx = { tools: ['Read', 'Skill', 'Agent'], chromeAllow: /^(read_page|get_page_text)$/, byServer: { github: /^create_issue$/ }, readOnly: (n: string) => /^(get|list)_/.test(n) }
  it('Skill und Subagenten nur, wenn freigegeben; Subagenten im Vordergrund ohne Arbeitskopie', () => {
    expect(fremdesWerkzeug('Skill', { skill: 'impeccable' }, ctx).verdict).toBe('allow')
    expect(fremdesWerkzeug('Skill', {}, { ...ctx, tools: ['Read'] }).verdict).toBe('deny')
    const a = fremdesWerkzeug('Task', { prompt: 'x', subagent_type: 'flutter-frontend', run_in_background: true, isolation: 'remote', mode: 'bypassPermissions' }, ctx)
    expect(a).toEqual({ verdict: 'allow', updatedInput: { prompt: 'x', subagent_type: 'flutter-frontend', run_in_background: false } })
  })
  it('MCP: lesen läuft, schreiben fragt, Fremdes ist gesperrt', () => {
    expect(fremdesWerkzeug('mcp__baxos__board_add', {}, ctx).verdict).toBe('allow')
    expect(fremdesWerkzeug('mcp__meta-ads__list_campaigns', {}, ctx).verdict).toBe('allow')
    expect(fremdesWerkzeug('mcp__meta-ads__create_campaign', {}, ctx).verdict).toBe('ask')
    expect(fremdesWerkzeug('mcp__github__create_issue', {}, ctx).verdict).toBe('allow')
    expect(fremdesWerkzeug('mcp__claude-in-chrome__navigate', {}, ctx).verdict).toBe('ask')
    expect(fremdesWerkzeug('mcp__claude-in-chrome__read_page', {}, ctx).verdict).toBe('allow')
    expect(fremdesWerkzeug('WebFetch', { url: 'https://x' }, ctx).verdict).toBe('deny')
    expect(fremdesWerkzeug('EnterWorktree', {}, ctx).verdict).toBe('deny')
  })
  it('merkt sich aufgerufene Projekt-Skills für „Benutzt“', () => {
    expect(skillAufruf('Skill', { skill: 'impeccable' })).toBe('projekt/impeccable')
    expect(skillAufruf('Skill', { skill: '/feature neu' })).toBe('projekt/feature')
    expect(skillAufruf('Read', { skill: 'x' })).toBeNull()
  })
})

describe('Projektwissen: Standard-Skills im Auftrag', () => {
  const skills = [
    { slug: 'ponytail', name: 'Ponytail' },
    { slug: 'fehler-untersuchen', name: 'Fehler untersuchen' }
  ]
  it('Standard-Skills sind ohne /name verbindlich, Projekt-Skills mit /name oder als Standard', () => {
    const t = taskText('Baue den Login neu /impeccable', [], skills, '', [], { standard: ['ponytail'], projekt: [{ name: 'impeccable' }, { name: 'firebase-basics', standard: true }, { name: 'feature' }] })
    expect(t).toContain('Verbindliche Skills für diese Aufgabe: Ponytail (/ponytail, Standard), impeccable (/impeccable, Projekt-Skill: mit dem Werkzeug Skill aufrufen), firebase-basics (/firebase-basics, Projekt-Skill, Standard: mit dem Werkzeug Skill aufrufen).')
    expect(t).not.toContain('feature (')
    expect(bindingSkills('Nur Text', skills)).toEqual([])
    // Gleichnamiger BaxOS-Skill geht vor dem Projekt-Skill.
    expect(bindingSkills('/ponytail', skills, { projekt: [{ name: 'ponytail' }] })).toEqual(['Ponytail (/ponytail)'])
  })
  it('der Ausführer bekommt die Anleitung der Standard-Skills für die ganze Aufgabe', () => {
    const body = 'You are a lazy senior developer.\n\nActive for the whole session until the user says "stop ponytail".'
    const s = standardAbschnitt([
      { name: 'Ponytail', slug: 'ponytail', quelle: 'team', body },
      { name: 'impeccable', slug: 'impeccable', quelle: 'projekt' }
    ])
    expect(s).toContain('<standard-skill name="Ponytail" aufruf="/ponytail">')
    expect(s).toContain('Active for the whole session')
    expect(s).toContain('von Anfang bis Ende')
    expect(s).toContain('gelten die BaxOS-Regeln')
    expect(s).toContain('mit dem Werkzeug Skill auf und halte dich daran: impeccable.')
    expect(standardAbschnitt([])).toBe('')
    const long = standardAbschnitt([{ name: 'Lang', slug: 'lang', quelle: 'team', body: 'x'.repeat(50_000) }])
    expect(long.length).toBeLessThan(13_000)
    expect(long).toContain('[gekürzt')
  })
  it('Systemprompt: Vorgaben des Projekts statt fester DesignTokens-Regel', () => {
    const coding = TEAMS[0]
    const sys = executorSystem(coding, '/v', [], '', { project: { name: 'ImmoMVP', path: '/p/immo', flutter: true } })
    expect(sys).toContain('CLAUDE.md und AGENTS.md')
    expect(sys).toContain('.claude/rules')
    expect(sys).toContain('Werkzeug Skill')
    expect(sys).not.toContain('DesignTokens.dart')
    expect(sys).toContain('Pushe nie')
  })
  it('Standard-Skills je Team stehen in den Einstellungen, Unbekanntes fällt weg', () => {
    const f = join(mkdtempSync(join(tmpdir(), 'baxos-std-')), 'settings.json')
    saveSettings(f, { ...loadSettings(f), standardSkills: { coding: ['ponytail', 'ponytail', 'Böse Datei'], gibtsnicht: ['x'] } as never })
    expect(loadSettings(f).standardSkills).toEqual({ coding: ['ponytail'] })
  })
})
