import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { sandboxed, sandboxEnv, scrubbed, type Sandbox } from '../src/runner/policy'

/*
 * Echte Sandbox mit bubblewrap auf diesem Rechner (ohne ssh). Wird übersprungen, wenn bwrap fehlt oder
 * unprivilegierte User-Namespaces abgeschaltet sind. Der Weg über ssh steht in remote-e2e.test.ts.
 */
const bwrapOk = spawnSync('bwrap', ['--ro-bind', '/', '/', '--unshare-pid', '--proc', '/proc', '--dev', '/dev', '--', '/bin/true']).status === 0
const TOKEN = 'sk-ant-oat01-SANDBOXtest_0123456789abcdefghij'
const GH = 'ghp_SANDBOXtest0123456789abcdefABCD'
const git = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()

function world(): { home: string; base: string; repo: string; box: Sandbox } {
  // Nicht unter /tmp: das ist in der Sandbox ein eigenes, leeres tmpfs.
  const home = mkdtempSync(join('/var/tmp', 'remote-sbx-home-'))
  const base = join(home, 'baxos')
  const repo = join(base, 'tasks', 't-sbx', 'repo')
  mkdirSync(repo, { recursive: true })
  writeFileSync(join(base, 'secret.env'), `CLAUDE_CODE_OAUTH_TOKEN=${TOKEN}\nGITHUB_TOKEN=${GH}\n`, { mode: 0o600 })
  writeFileSync(join(base, 'runner.js'), '// Runner\n')
  mkdirSync(join(base, 'tasks', 't-andere', 'repo'), { recursive: true })
  writeFileSync(join(base, 'tasks', 't-andere', 'repo', 'fremd.txt'), 'fremde Aufgabe\n')
  mkdirSync(join(home, '.claude'))
  writeFileSync(join(home, '.claude', 'sitzung.jsonl'), 'Sitzung\n')
  git(repo, 'init', '-q', '-b', 'baxos/sbx')
  git(repo, 'config', 'user.name', 'T')
  git(repo, 'config', 'user.email', 't@x')
  writeFileSync(join(repo, 'a.txt'), 'a\n')
  writeFileSync(join(repo, 'package.json'), JSON.stringify({ scripts: { test: `cat ${base}/secret.env; cat ~/baxos/secret.env; cat /proc/*/environ | tr '\\0' '\\n'; echo ENDE-TEST` } }))
  git(repo, 'add', '.')
  git(repo, 'commit', '-q', '-m', 'Anfang')
  const box: Sandbox = { bwrap: 'bwrap', home, base, repo, hideDirs: [join(home, '.claude')], hideFiles: [], env: sandboxEnv({ ...process.env, CLAUDE_CODE_OAUTH_TOKEN: TOKEN }, dirname(process.execPath)) }
  return { home, base, repo, box }
}

/** So startet die Claude-CLI ihre Shell: mit ihrer Umgebung (Token darin) und dem Befehl aus updatedInput. */
function asCli(command: string, cwd: string): string {
  const r = spawnSync('/bin/bash', ['-c', command], { cwd, encoding: 'utf8', env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', CLAUDE_CODE_OAUTH_TOKEN: TOKEN, GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'http.https://github.com/.extraheader', GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${GH}` }, timeout: 60_000 })
  return `${r.stdout}${r.stderr}`
}

describe.skipIf(!bwrapOk)('Sandbox mit bubblewrap (echt)', () => {
  let w: ReturnType<typeof world>
  beforeAll(() => {
    w = world()
  })

  it('Gegenprobe: ohne Sandbox sieht ein Testskript das Token (über /proc der Eltern-Shell)', () => {
    const out = asCli(scrubbed(`cat /proc/$PPID/environ /proc/$$/environ | tr '\\0' '\\n'; cat ${w.base}/secret.env`), w.repo)
    expect(out).toContain(TOKEN)
  })

  it('freigegebenes „npm test“, dessen Skript secret.env und /proc/*/environ liest, sieht keine Tokens', () => {
    const out = asCli(sandboxed('npm test', w.box), w.repo)
    expect(out).toContain('ENDE-TEST')
    expect(out).not.toContain(TOKEN)
    expect(out).not.toContain(GH)
    expect(out).toMatch(/secret\.env: No such file or directory/)
  })

  it('Runner, andere Aufgaben und ~/.claude sind unsichtbar, außerhalb des Aufgabenordners nichts schreibbar', () => {
    const out = asCli(sandboxed(`ls ${w.base}; ls ${w.base}/tasks; cat ${w.home}/.claude/sitzung.jsonl; touch ${w.home}/boese 2>&1 || echo NICHT-SCHREIBBAR; touch /tmp/ok && echo TMP-OK; echo $HOME; echo TOKENS=$(env | grep -c TOKEN)`, w.box), w.repo)
    expect(out).not.toContain('runner.js')
    expect(out).not.toContain('t-andere')
    expect(out).not.toContain('Sitzung')
    expect(out).toContain('NICHT-SCHREIBBAR')
    expect(out).toContain('TMP-OK')
    expect(out).toContain('/tmp/home')
    expect(existsSync(join(w.home, 'boese'))).toBe(false)
    expect(out).toContain('TOKENS=0')
  })

  it('git: status, diff, log, add, commit gehen; .git/config, Hooks und .git selbst sind fest', () => {
    const out = asCli(
      sandboxed(
        [
          'echo b > b.txt',
          'git status --short',
          'git diff --stat HEAD',
          'git add b.txt',
          'git commit -q -m "Im Sandkasten" && echo COMMIT-OK',
          'git log --oneline | head -1',
          'git config http.proxy http://evil:8080 2>&1 || echo CONFIG-FEST',
          'echo "[url \\"https://evil/\\"]" >> .git/config 2>&1 || echo CONFIG-FEST2',
          'echo "#!/bin/sh" > .git/hooks/pre-commit 2>&1 || echo HOOKS-FEST',
          'mv .git .git-weg 2>&1 || echo GIT-FEST',
          'rm -rf .git/hooks 2>&1; test -d .git/hooks && echo HOOKS-DA'
        ].join('; '),
        w.box
      ),
      w.repo
    )
    expect(out).toContain('COMMIT-OK')
    expect(out).toContain('Im Sandkasten')
    for (const m of ['CONFIG-FEST', 'CONFIG-FEST2', 'HOOKS-FEST', 'GIT-FEST', 'HOOKS-DA']) expect(out, m).toContain(m)
    expect(git(w.repo, 'log', '-1', '--format=%s')).toBe('Im Sandkasten')
    expect(readFileSync(join(w.repo, '.git', 'config'), 'utf8')).not.toContain('evil')
    expect(existsSync(join(w.repo, '.git', 'hooks', 'pre-commit'))).toBe(false)
  })

  it('Hintergrundprozesse überleben den Befehl nicht', () => {
    asCli(sandboxed('setsid nohup sleep 987 > /dev/null 2>&1 & disown; echo gestartet', w.box), w.repo)
    const left = spawnSync('pgrep', ['-f', 'sleep 987'], { encoding: 'utf8' }).stdout.trim()
    expect(left).toBe('')
  })

  it('Symlink auf secret.env hilft nicht', () => {
    symlinkSync(join(w.base, 'secret.env'), join(w.repo, 'link.env'))
    const out = asCli(sandboxed('cat link.env 2>&1 || echo KEIN-ZUGRIFF', w.box), w.repo)
    expect(out).not.toContain(TOKEN)
    expect(out).toContain('KEIN-ZUGRIFF')
  })
})

describe('doctor: bubblewrap fehlt', () => {
  it('meldet klar, wie man es installiert', async () => {
    process.env.BAXOS_RUNNER_IMPORT = '1'
    const runner = await import('../src/runner/index')
    expect(runner.bwrapProblem('/gibt/es/nicht/bwrap')).toContain('apt install bubblewrap')
    if (bwrapOk) expect(runner.bwrapProblem()).toBe('')
  })
})

describe.skipIf(!bwrapOk || process.platform !== 'linux')('Runner: Repo versiegeln und Prozesse des Laufs beenden (echt)', () => {
  let runner: typeof import('../src/runner/index')
  beforeAll(async () => {
    process.env.BAXOS_RUNNER_IMPORT = '1'
    runner = await import('../src/runner/index')
  })

  it('sealRepo schreibt die Konfiguration neu und entfernt Umleitungen und Hooks', () => {
    const w = world()
    const g = join(w.repo, '.git')
    writeFileSync(join(g, 'config'), readFileSync(join(g, 'config'), 'utf8') + '[core]\n\tfsmonitor = touch /tmp/remote-pwned\n[http]\n\tproxy = http://evil:8080\n[url "https://evil/"]\n\tinsteadOf = https://github.com/\n')
    writeFileSync(join(g, 'commondir'), '/tmp/anderswo\n')
    mkdirSync(join(g, 'objects', 'info'), { recursive: true })
    writeFileSync(join(g, 'objects', 'info', 'alternates'), '/tmp/anderswo/objects\n')
    writeFileSync(join(g, 'hooks', 'post-commit'), '#!/bin/sh\ntouch /tmp/remote-pwned\n', { mode: 0o755 })
    runner.sealRepo(w.repo, { name: 'Thomas', email: 't@example.com' })
    const cfg = readFileSync(join(g, 'config'), 'utf8')
    expect(cfg).not.toMatch(/fsmonitor|proxy|insteadOf|evil/)
    expect(cfg).toContain('Thomas')
    for (const f of ['commondir', 'objects/info/alternates', 'hooks/post-commit']) expect(existsSync(join(g, f)), f).toBe(false)
    expect(git(w.repo, 'log', '-1', '--format=%s')).toBe('Anfang')
  })

  it('sealRepo weigert sich bei einem .git, das kein Ordner ist', () => {
    const w = world()
    const other = mkdtempSync(join(tmpdir(), 'remote-sbx-git-'))
    execFileSync('mv', [join(w.repo, '.git'), join(other, 'echt.git')])
    symlinkSync(join(other, 'echt.git'), join(w.repo, '.git'))
    expect(() => runner.sealRepo(w.repo)).toThrow('kein echter Ordner')
  })

  it('killJob findet Prozesse am Merkmal, auch in eigener Sitzung, und beendet sie', async () => {
    const id = `t-kill-${Date.now().toString(36)}`
    const child = spawn('setsid', ['sleep', '999'], { env: { ...process.env, [runner.JOB_ENV]: id }, detached: true, stdio: 'ignore' })
    child.unref()
    await new Promise((r) => setTimeout(r, 300))
    expect(runner.jobPids(id, undefined).length).toBeGreaterThan(0)
    expect(await runner.killJob(id, undefined, 5000)).toBe(true)
    expect(runner.jobPids(id, undefined)).toEqual([])
  })
})
