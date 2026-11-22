import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, win32 } from 'node:path'
import { describe, expect, it } from 'vitest'
import { detectChecks, formatCheck, parseCheckLines, resolveProgram, runChecks, scanProject, validChecks, type Exec, type ScanDir } from '../src/main/projectChecks'
import { agentEnv } from '../src/main/policy'

const FLUTTER = 'name: app\ndependencies:\n  flutter:\n    sdk: flutter\n'
const DART = 'name: backend\ndependencies:\n  shelf: ^1.4.0\n'
const lines = (scan: ScanDir[]): string[] => detectChecks(scan).map(formatCheck)

describe('Prüfbefehle erkennen', () => {
  it('Flutter: analyze immer, test nur mit test-Ordner', () => {
    expect(lines([{ dir: '', pubspec: FLUTTER, hasTest: true }])).toEqual(['flutter analyze', 'flutter test'])
    expect(lines([{ dir: '', pubspec: FLUTTER, hasTest: false }])).toEqual(['flutter analyze'])
  })
  it('Dart-Backend im Unterordner bekommt dart analyze und dart test mit Ordner', () => {
    expect(lines([{ dir: 'backend', pubspec: DART, hasTest: true }, { dir: '', pubspec: FLUTTER, hasTest: true }])).toEqual(['flutter analyze', 'flutter test', 'backend: dart analyze', 'backend: dart test'])
  })
  it('Node: Typprüfung, Lint und Test mit dem Paketmanager der Sperrdatei, Platzhalter-Test fällt weg', () => {
    const pkg = (scripts: Record<string, string>): string => JSON.stringify({ scripts })
    expect(lines([{ dir: '', packageJson: pkg({ typecheck: 'tsc', lint: 'eslint .', test: 'vitest run', dev: 'vite' }), hasTest: false, lock: 'pnpm' }])).toEqual(['pnpm run typecheck', 'pnpm run lint', 'pnpm run test'])
    expect(lines([{ dir: '', packageJson: pkg({ 'type-check': 'tsc', test: 'jest' }), hasTest: false, lock: 'yarn' }])).toEqual(['yarn type-check', 'yarn test'])
    expect(lines([{ dir: '', packageJson: pkg({ test: 'echo "Error: no test specified" && exit 1' }), hasTest: false, lock: 'npm' }])).toEqual([])
    expect(lines([{ dir: '', packageJson: '{kaputt', hasTest: false }])).toEqual([])
  })
  it('nichts Erkennbares ergibt eine leere Liste', () => {
    expect(detectChecks([])).toEqual([])
  })
  it('liest Wurzel und direkte Unterordner, Plattform- und Abhängigkeitsordner nicht', () => {
    const root = mkdtempSync(join(tmpdir(), 'baxos-scan-'))
    writeFileSync(join(root, 'pubspec.yaml'), FLUTTER)
    mkdirSync(join(root, 'test'))
    mkdirSync(join(root, 'backend', 'test'), { recursive: true })
    writeFileSync(join(root, 'backend', 'pubspec.yaml'), DART)
    mkdirSync(join(root, 'node_modules', 'x'), { recursive: true })
    writeFileSync(join(root, 'node_modules', 'x', 'package.json'), '{"scripts":{"test":"x"}}')
    mkdirSync(join(root, 'ios'))
    writeFileSync(join(root, 'ios', 'package.json'), '{"scripts":{"test":"x"}}')
    expect(lines(scanProject(root))).toEqual(['flutter analyze', 'flutter test', 'backend: dart analyze', 'backend: dart test'])
  })
})

describe('Prüfbefehle als Zeilen', () => {
  it('liest einfache Befehle mit und ohne Ordner', () => {
    const r = parseCheckLines('flutter analyze\n\nbackend: dart test --reporter=expanded\n')
    expect(r.error).toBe('')
    expect(r.commands).toEqual([
      { dir: '', argv: ['flutter', 'analyze'] },
      { dir: 'backend', argv: ['dart', 'test', '--reporter=expanded'] }
    ])
  })
  it('lehnt Shell-Zeichen, Pfade als Programm und Ordner außerhalb ab', () => {
    for (const bad of ['npm test; rm -rf ~', 'npm test | tee x', 'echo $HOME', './gradlew test', '/usr/bin/make', '../x: npm test', 'a/../b: npm test', 'npm "test"', 'npm test && echo'])
      expect(parseCheckLines(bad).error, bad).not.toBe('')
  })
  it('prüft gespeicherte Befehle aus der Einstellungsdatei streng', () => {
    expect(validChecks([{ dir: '', argv: ['flutter', 'analyze'] }])).toEqual([{ dir: '', argv: ['flutter', 'analyze'] }])
    expect(validChecks([{ dir: '', argv: ['sh', '-c', 'rm -rf ~'] }])).toBeUndefined()
    expect(validChecks('flutter analyze')).toBeUndefined()
  })
})

describe('Programme finden', () => {
  it('findet unter macOS und Linux im Suchpfad, ohne Shell', () => {
    const r = resolveProgram(['flutter', 'test'], 'linux', { PATH: '/opt/flutter/bin:/usr/bin' }, (p) => p === '/opt/flutter/bin/flutter')
    expect(r).toEqual({ file: '/opt/flutter/bin/flutter', args: ['test'], shell: false })
    expect(resolveProgram(['flutter'], 'darwin', { PATH: '/usr/bin' }, () => false)).toBeNull()
  })
  it('startet unter Windows .exe direkt und .cmd nur gequotet mit geprüften Argumenten', () => {
    const dir = 'C:\\Programme\\nodejs'
    const env = { Path: `${dir};C:\\flutter\\bin`, PATHEXT: '.COM;.EXE;.BAT;.CMD' }
    const cmd = resolveProgram(['npm', 'run', 'test'], 'win32', env, (p) => p === win32.join(dir, 'npm.cmd'))
    expect(cmd).toEqual({ file: `"${win32.join(dir, 'npm.cmd')}" "run" "test"`, args: [], shell: true })
    const exe = resolveProgram(['dart', 'test'], 'win32', env, (p) => p === win32.join('C:\\flutter\\bin', 'dart.exe'))
    expect(exe).toEqual({ file: win32.join('C:\\flutter\\bin', 'dart.exe'), args: ['test'], shell: false })
    expect(resolveProgram(['npm', 'run', 'a%PATH%'], 'win32', env, (p) => p.endsWith('npm.cmd'))).toBeNull()
  })
})

describe('Prüfbefehle starten', () => {
  it('startet in der Arbeitskopie ohne Geheimnisse, mit CI und Frist, und meldet fehlende Programme', async () => {
    const seen: { file: string; cwd: string; env: Record<string, string>; timeoutMs: number }[] = []
    const exec: Exec = async (r, o) => {
      seen.push({ file: r.file, cwd: o.cwd, env: o.env, timeoutMs: o.timeoutMs })
      return r.args[0] === 'test' ? { code: 1, out: 'ok 1\nnot ok 2 Login zeigt Fehler\n', timedOut: false } : { code: 0, out: 'No issues found!', timedOut: false }
    }
    const env = agentEnv({ PATH: '/bin', HOME: '/home/t', GITHUB_TOKEN: 'ghp_GEHEIM123', ANTHROPIC_API_KEY: 'sk-ant-geheim' })
    const root = join(tmpdir(), 'wt')
    const runs = await runChecks(root, [{ dir: '', argv: ['flutter', 'analyze'] }, { dir: 'backend', argv: ['flutter', 'test'] }, { dir: '', argv: ['gibtsnicht'] }], { exec, env, platform: 'linux', exists: (p) => p !== '/bin/gibtsnicht', timeoutMs: 1000 })
    expect(runs.map((r) => [r.label, r.ok, r.code])).toEqual([
      ['flutter analyze', true, 0],
      ['backend: flutter test', false, 1],
      ['gibtsnicht', false, 127]
    ])
    expect(runs[1].tail).toContain('not ok 2 Login zeigt Fehler')
    expect(seen.map((s) => s.cwd)).toEqual([root, join(root, 'backend')])
    for (const s of seen) {
      expect(s.env.CI).toBe('true')
      expect(s.timeoutMs).toBe(1000)
      expect(JSON.stringify(s.env)).not.toMatch(/ghp_GEHEIM123|sk-ant-geheim/)
    }
  })
  it('meldet einen Abbruch nach der Frist als rot', async () => {
    const exec: Exec = async () => ({ code: 143, out: 'läuft und läuft', timedOut: true })
    const [r] = await runChecks('/x', [{ dir: '', argv: ['flutter', 'test'] }], { exec, env: { PATH: '/bin' }, platform: 'linux', exists: () => true, timeoutMs: 60_000 })
    expect(r.ok).toBe(false)
    expect(r.timedOut).toBe(true)
    expect(r.tail).toMatch(/abgebrochen/)
  })
})
