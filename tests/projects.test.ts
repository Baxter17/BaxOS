import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { authEnv, authHeader, gitRunner, projectFor, Projects, pullRequest, pushError, repoFromUrl, scrub, validRepo, type Runner } from '../src/main/projects'

const TOKEN = 'ghp_TESTTOKEN1234567890abcdef'
const tmp = (): string => mkdtempSync(join(tmpdir(), 'baxos-proj-'))
const git = (cwd: string, ...args: string[]): string => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=t@example.com', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', HOME: cwd } })

/** Bare-Repo als „origin“ mit einem ersten Commit auf main. */
function origin(): { bare: string; base: string } {
  const base = tmp()
  const bare = join(base, 'origin.git')
  git(base, 'init', '--bare', '-b', 'main', bare)
  const seed = join(base, 'seed')
  git(base, 'clone', bare, seed)
  writeFileSync(join(seed, 'README.md'), '# App\n')
  writeFileSync(join(seed, '.env'), 'SECRET=1\n')
  git(seed, 'add', '.')
  git(seed, 'commit', '-m', 'Start')
  git(seed, 'push', 'origin', 'main')
  return { bare, base }
}

/**
 * Echter Git-Aufruf, aber https://github.com/ zeigt per insteadOf auf das lokale Bare-Repo.
 * Die Token-Umgebung aus projects.ts bleibt unverändert und wird nur ergänzt.
 */
function redirected(bare: string, seen: { args: string[]; env: NodeJS.ProcessEnv }[] = []): Runner {
  const real = gitRunner()
  return (args, opts) => {
    const env: NodeJS.ProcessEnv = { ...opts.env, HOME: tmpdir(), GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 't@example.com' }
    const n = Number(env.GIT_CONFIG_COUNT ?? '0')
    env.GIT_CONFIG_COUNT = String(n + 1)
    env[`GIT_CONFIG_KEY_${n}`] = `url.${bare}.insteadOf`
    env[`GIT_CONFIG_VALUE_${n}`] = 'https://github.com/baxter17/app.git'
    seen.push({ args, env: opts.env ?? {} })
    return real(args, { ...opts, env })
  }
}

function allFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n)
    return statSync(p).isDirectory() ? allFiles(p) : [p]
  })
}

describe('Repo-Namen und Adressen', () => {
  it('prüft owner/name streng', () => {
    for (const r of ['baxter17/app', 'a-b/c.d_e']) expect(validRepo(r), r).toBe(true)
    for (const r of ['app', '../x', 'a/b/c', 'a/..', 'a/.git', '-x/y', 'a b/c', 'a/b;rm', 'https://github.com/a/b']) expect(validRepo(r), r).toBe(false)
  })
  it('liest das Repo aus GitHub-Adressen, andere Hosts nicht', () => {
    expect(repoFromUrl('https://github.com/baxter17/app.git')).toBe('baxter17/app')
    expect(repoFromUrl('git@github.com:baxter17/app.git')).toBe('baxter17/app')
    expect(repoFromUrl('https://x-access-token:abc@github.com/baxter17/app')).toBe('baxter17/app')
    expect(repoFromUrl('https://gitlab.com/a/b.git')).toBeNull()
  })
  it('setzt das Token nur als Kopfzeile in die Git-Umgebung und entfernt es aus Meldungen', () => {
    const env = authEnv(TOKEN, { PATH: '/bin', GIT_CONFIG_COUNT: '5', GIT_CONFIG_KEY_4: 'core.sshCommand' })
    expect(env).toMatchObject({ GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'http.https://github.com/.extraheader', GIT_TERMINAL_PROMPT: '0' })
    expect(env.GIT_CONFIG_VALUE_0).toBe(`AUTHORIZATION: basic ${Buffer.from(`x-access-token:${TOKEN}`).toString('base64')}`)
    expect(env.GIT_CONFIG_KEY_4).toBeUndefined()
    expect(authEnv(undefined, {}).GIT_CONFIG_COUNT).toBeUndefined()
    expect(scrub(`fatal: ${TOKEN} und ${authHeader(TOKEN)} https://u:p@github.com/x`, TOKEN)).not.toMatch(new RegExp(`${TOKEN}|x-access-token|u:p@`))
  })
})

describe('Projekte mit echtem Git', () => {
  it('klont, ohne das Token irgendwo abzulegen, und verwendet einen vorhandenen Klon wieder', async () => {
    const { bare, base } = origin()
    const seen: { args: string[]; env: NodeJS.ProcessEnv }[] = []
    const projects = new Projects({ run: redirected(bare, seen), root: join(base, 'projects') })
    const p = await projects.connectRepo('baxter17/app', TOKEN)
    expect(p).toMatchObject({ name: 'app', repo: 'baxter17/app', path: join(base, 'projects', 'app'), teams: ['coding'], defaultBranch: 'main' })
    expect(existsSync(join(p.path, 'README.md'))).toBe(true)
    // Kein Token in Argumenten, nur in der Umgebung des Klon-Aufrufs.
    expect(JSON.stringify(seen.map((s) => s.args))).not.toContain(TOKEN)
    expect(seen.find((s) => s.args[0] === 'clone')!.env.GIT_CONFIG_VALUE_0).toContain(Buffer.from(`x-access-token:${TOKEN}`).toString('base64'))
    // Keine Datei im Klon enthält das Token, auch nicht in Base64.
    const b64 = Buffer.from(`x-access-token:${TOKEN}`).toString('base64')
    for (const f of allFiles(p.path)) {
      const text = readFileSync(f).toString('latin1')
      expect(text.includes(TOKEN) || text.includes(b64), f).toBe(false)
    }
    expect(readFileSync(join(p.path, '.git', 'config'), 'utf8')).toContain('url = https://github.com/baxter17/app.git')
    const again = await projects.connectRepo('baxter17/app', TOKEN)
    expect(again.path).toBe(p.path)
    await expect(projects.connectRepo('fremd/app', TOKEN)).rejects.toThrow('kein Klon von fremd/app')
    await expect(projects.connectRepo('../../etc', TOKEN)).rejects.toThrow('owner/name')
  })

  it('verbindet einen lokalen Ordner und lehnt Nicht-Repos ab', async () => {
    const { bare, base } = origin()
    const projects = new Projects({ run: redirected(bare), root: join(base, 'projects') })
    const local = join(base, 'lokal')
    git(base, 'clone', bare, local)
    git(local, 'remote', 'set-url', 'origin', 'git@github.com:baxter17/app.git')
    mkdirSync(join(local, 'sub'))
    const p = await projects.connectFolder(join(local, 'sub'))
    expect(p).toMatchObject({ repo: 'baxter17/app', name: 'lokal', defaultBranch: 'main' })
    // Git meldet den echten Pfad: unter macOS /private/var statt /var, unter Windows ohne Kurznamen.
    expect(realpathSync.native(p.path)).toBe(realpathSync.native(local))
    const plain = tmp()
    await expect(projects.connectFolder(plain)).rejects.toThrow('kein Git-Arbeitsverzeichnis')
  })

  it('legt einen Arbeits-Branch an, liest Änderungen, pusht nur ihn und nie den Standard-Branch', async () => {
    const { bare, base } = origin()
    const projects = new Projects({ run: redirected(bare), root: join(base, 'projects') })
    const p = await projects.connectRepo('baxter17/app', TOKEN)
    await expect(projects.push(p.path, TOKEN, 'main')).rejects.toThrow('nur ein Arbeits-Branch')

    // Unsauber: Branch bleibt und das wird gemeldet.
    writeFileSync(join(p.path, 'README.md'), '# App\nlokal\n')
    const dirty = await projects.startBranch(p.path, 'task-1700000000-abcde', 'main')
    expect(dirty).toMatchObject({ branch: 'main', created: false })
    expect(dirty.note).toContain('nicht gespeicherte')
    git(p.path, 'checkout', '--', 'README.md')

    const b = await projects.startBranch(p.path, 'task-1700000000-abcde', 'main')
    expect(b.created).toBe(true)
    expect(b.branch).toMatch(/^baxos\/[A-Za-z0-9]{1,8}$/)
    expect((await projects.status(p.path)).branch).toBe(b.branch)
    expect((await projects.startBranch(p.path, 'task-1700000000-abcde', 'main')).created).toBe(false)

    writeFileSync(join(p.path, 'README.md'), '# App\nNeue Zeile\n')
    mkdirSync(join(p.path, 'lib'))
    writeFileSync(join(p.path, 'lib', 'login.dart'), 'class Login {}\n')
    writeFileSync(join(p.path, '.env'), 'SECRET=2\n')
    git(p.path, 'add', 'README.md', 'lib/login.dart', '.env')
    git(p.path, 'commit', '-m', 'Login ergänzt')
    writeFileSync(join(p.path, 'neu.txt'), 'x\n')

    const c = await projects.changes(p.path, 'main')
    expect(c.branch).toBe(b.branch)
    expect(c.files).toContainEqual({ path: 'README.md', added: 1, removed: 0 })
    expect(c.files).toContainEqual({ path: 'lib/login.dart', added: 1, removed: 0 })
    expect(c.files).toContainEqual({ path: 'neu.txt', added: 0, removed: 0, untracked: true })
    expect(c.files).toContainEqual({ path: '.env', added: 0, removed: 0, sensitive: true })
    expect(c.diff).toContain('+Neue Zeile')
    expect(c.diff).not.toContain('SECRET')
    // Mit .env im Commit wird nicht gepusht.
    await expect(projects.push(p.path, TOKEN, 'main')).rejects.toThrow('geschützte Dateien (.env)')
    git(p.path, 'rm', '--cached', '-q', '.env')
    git(p.path, 'commit', '-m', '.env raus')
    expect(c.uncommitted).toBe(1)
    const short = await projects.changes(p.path, 'main', 40)
    expect(short.truncated).toBe(true)
    expect(short.diff.length).toBe(40)

    expect(await projects.push(p.path, TOKEN, 'main')).toBe(b.branch)
    expect(git(base, '--git-dir', bare, 'branch', '--list')).toContain(b.branch)
    expect(readFileSync(join(p.path, '.git', 'config'), 'utf8')).not.toContain(TOKEN)

    // Nicht erzwungen: hat der Server neuere Commits, lehnt BaxOS ab.
    const other = join(base, 'anderer')
    git(base, 'clone', '-b', b.branch, bare, other)
    writeFileSync(join(other, 'x.txt'), 'x')
    git(other, 'add', '.')
    git(other, 'commit', '-m', 'fremd')
    git(other, 'push', 'origin', b.branch)
    writeFileSync(join(p.path, 'y.txt'), 'y')
    git(p.path, 'add', 'y.txt')
    git(p.path, 'commit', '-m', 'lokal')
    await expect(projects.push(p.path, TOKEN, 'main')).rejects.toThrow('nie erzwungen')

    rmSync(join(p.path, '.env'))
    git(p.path, 'switch', 'main')
    await expect(projects.push(p.path, TOKEN, 'main')).rejects.toThrow('nur ein Arbeits-Branch')
  })

  it('wählt je Team das erste passende Projekt', () => {
    const a = { id: 'a', name: 'a', path: '/a', teams: ['coding' as const], defaultBranch: 'main' }
    const b = { id: 'b', name: 'b', path: '/b', teams: ['coding' as const, 'design' as const], defaultBranch: 'main' }
    expect(projectFor([a, b], 'coding')?.id).toBe('a')
    expect(projectFor([a, b], 'design')?.id).toBe('b')
    expect(projectFor([a, b], 'content')).toBeNull()
  })
})

describe('Arbeitskopien', () => {
  it('arbeitet in einer eigenen Arbeitskopie, Branch und Dateien des Hauptordners bleiben unverändert', async () => {
    const { bare, base } = origin()
    const projects = new Projects({ run: redirected(bare), root: join(base, 'projects') })
    const p = await projects.connectRepo('baxter17/app', TOKEN)
    // Der Nutzer arbeitet im Hauptordner auf einem eigenen Branch mit offener Änderung.
    git(p.path, 'switch', '-c', 'mein-feature')
    writeFileSync(join(p.path, 'README.md'), '# App\nmeine Arbeit\n')
    const before = { branch: (await projects.status(p.path)).branch, readme: readFileSync(join(p.path, 'README.md'), 'utf8'), head: git(p.path, 'rev-parse', 'HEAD') }
    const wtRoot = join(base, 'worktrees')
    const w = await projects.ensureWorktree(p.path, 'task-1700000000-abcde', wtRoot)
    expect(w).toMatchObject({ path: join(wtRoot, 'app', '000abcde'), branch: 'baxos/000abcde', created: true })
    expect(w.note).toContain('nicht committete Änderung')
    expect(readFileSync(join(w.path, 'README.md'), 'utf8')).toBe('# App\n')
    writeFileSync(join(w.path, 'login.dart'), 'class Login {}\n')
    git(w.path, 'add', 'login.dart')
    git(w.path, 'commit', '-m', 'Login')
    // Hauptordner: gleicher Branch, gleiche Datei, gleicher Commit.
    expect((await projects.status(p.path)).branch).toBe(before.branch)
    expect(readFileSync(join(p.path, 'README.md'), 'utf8')).toBe(before.readme)
    expect(git(p.path, 'rev-parse', 'HEAD')).toBe(before.head)
    expect(existsSync(join(p.path, 'login.dart'))).toBe(false)
    // Änderungen und Push beziehen sich auf die Arbeitskopie.
    const c = await projects.changes(w.path, 'main')
    expect(c.branch).toBe('baxos/000abcde')
    expect(c.files).toEqual([{ path: 'login.dart', added: 1, removed: 0 }])
    expect((await projects.listWorktrees(p.path)).map((x) => x.branch)).toContain('baxos/000abcde')
    const again = await projects.ensureWorktree(p.path, 'task-1700000000-abcde', wtRoot)
    expect(again.created).toBe(false)
    // Nicht gepusht: Entfernen nur mit Bestätigung.
    expect(await projects.unpushed(w.path, 'main')).toBe(1)
    await expect(projects.removeWorktree(p.path, w.path, 'main')).rejects.toThrow('1 nicht gepushte Commit')
    expect(await projects.push(w.path, TOKEN, 'main')).toBe('baxos/000abcde')
    expect(await projects.unpushed(w.path, 'main')).toBe(0)
    await projects.removeWorktree(p.path, w.path, 'main')
    expect(existsSync(w.path)).toBe(false)
    expect(git(p.path, 'branch', '--list', 'baxos/*')).toContain('baxos/000abcde')
    await expect(projects.removeWorktree(p.path, p.path, 'main', true)).rejects.toThrow('keine Arbeitskopie')
  })
  it('PARALLEL: mehrere Aufgaben zugleich bekommen getrennte Arbeitskopien vom selben Stand, Git-Schritte nacheinander', async () => {
    const { bare, base } = origin()
    const real = redirected(bare)
    let open = 0
    let most = 0
    const run: Runner = async (args, opts) => {
      const shared = args[0] === 'fetch' || (args[0] === 'worktree' && args[1] === 'add')
      if (shared) most = Math.max(most, ++open)
      try {
        return await real(args, opts)
      } finally {
        if (shared) open--
      }
    }
    const projects = new Projects({ run, root: join(base, 'projects') })
    const p = await projects.connectRepo('baxter17/app', TOKEN)
    const ids = ['aaaaaaa1', 'aaaaaaa2', 'aaaaaaa3', 'aaaaaaa4']
    const copies = await Promise.all(
      ids.map(async (t) => {
        const fresh = await projects.freshBase(p.path, 'main', TOKEN)
        expect(fresh.base).toBe('refs/remotes/origin/main')
        return projects.ensureWorktree(p.path, t, join(base, 'wt'), fresh.base)
      })
    )
    expect(most).toBe(1)
    expect(new Set(copies.map((c) => c.path)).size).toBe(4)
    expect(copies.map((c) => c.branch)).toEqual(ids.map((t) => `baxos/${t}`))
    // Was eine Aufgabe schreibt, sieht keine andere und auch nicht der Projektordner.
    writeFileSync(join(copies[0].path, 'nur-hier.txt'), 'x')
    expect((await projects.status(copies[0].path)).dirty).toBe(1)
    for (const dir of [copies[1].path, copies[2].path, copies[3].path, p.path]) expect((await projects.status(dir)).clean).toBe(true)
  })
  it('entfernt eine Arbeitskopie mit offenen Änderungen nur ausdrücklich bestätigt', async () => {
    const { bare, base } = origin()
    const projects = new Projects({ run: redirected(bare), root: join(base, 'projects') })
    const p = await projects.connectRepo('baxter17/app', TOKEN)
    const w = await projects.ensureWorktree(p.path, 't-zz', join(base, 'wt'))
    writeFileSync(join(w.path, 'offen.txt'), 'x')
    await expect(projects.removeWorktree(p.path, w.path, 'main')).rejects.toThrow('nicht committete Änderungen')
    await projects.removeWorktree(p.path, w.path, 'main', true)
    expect(existsSync(w.path)).toBe(false)
  })
})

describe('Arbeitskopie vom aktuellen GitHub-Stand', () => {
  it('startet vom frisch geholten origin/main, wenn der Projektordner alt ist, und vergleicht dagegen', async () => {
    const { bare, base } = origin()
    const projects = new Projects({ run: redirected(bare), root: join(base, 'projects') })
    const p = await projects.connectRepo('baxter17/app', TOKEN)
    // Auf GitHub kommt danach ein neuer Commit dazu, der Projektordner holt ihn nie.
    const other = join(base, 'anderer')
    git(base, 'clone', bare, other)
    writeFileSync(join(other, 'neu.txt'), 'neu\n')
    git(other, 'add', 'neu.txt')
    git(other, 'commit', '-m', 'Neuer Stand')
    git(other, 'push', 'origin', 'main')
    const fresh = await projects.freshBase(p.path, 'main', TOKEN)
    expect(fresh.base).toBe('refs/remotes/origin/main')
    expect(fresh.note).toContain('1 Commit neuer')
    const w = await projects.ensureWorktree(p.path, 'task-1700000000-fresh', join(base, 'wt'), fresh.base)
    expect(existsSync(join(w.path, 'neu.txt'))).toBe(true)
    // Nichts geändert: der neue GitHub-Stand zählt nicht als Änderung der Aufgabe.
    expect(await projects.hasChanges(w.path, 'main')).toBe(false)
    writeFileSync(join(w.path, 'feature.ts'), 'x\n')
    git(w.path, 'add', 'feature.ts')
    git(w.path, 'commit', '-m', 'Feature')
    expect(await projects.hasChanges(w.path, 'main')).toBe(true)
    expect((await projects.changes(w.path, 'main')).files.map((f) => f.path)).toEqual(['feature.ts'])
    expect(await projects.unpushed(w.path, 'main')).toBe(1)
  })
  it('bleibt beim lokalen Stand, wenn der Projektordner eigene Commits hat', async () => {
    const { bare, base } = origin()
    const projects = new Projects({ run: redirected(bare), root: join(base, 'projects') })
    const p = await projects.connectRepo('baxter17/app', TOKEN)
    writeFileSync(join(p.path, 'lokal.txt'), 'x\n')
    git(p.path, 'add', 'lokal.txt')
    git(p.path, 'commit', '-m', 'Lokal')
    const fresh = await projects.freshBase(p.path, 'main', TOKEN)
    expect(fresh.base).toBeUndefined()
    expect(fresh.note).toContain('eigene Commits')
  })
})

describe('Abgelehnter Push', () => {
  it('nennt den echten Grund statt zu raten', () => {
    expect(pushError(' ! [rejected]        baxos/x -> baxos/x (fetch first)\nerror: failed to push some refs')).toContain('neuere Commits')
    expect(pushError(' ! [rejected] baxos/x -> baxos/x (non-fast-forward)')).toContain('neuere Commits')
    expect(pushError(' ! [remote rejected] baxos/x -> baxos/x (refusing to allow a Personal Access Token to create or update workflow `.github/workflows/release.yml` without `workflow` scope)\nerror: failed to push some refs')).toContain('Workflows')
    expect(pushError('remote: error: GH013: Repository rule violations found for refs/heads/baxos/x.\nremote: - GITHUB PUSH PROTECTION\n ! [remote rejected] baxos/x -> baxos/x (push declined due to repository rule violations)')).toContain('Push-Schutz')
    const other = pushError(' ! [remote rejected] baxos/x -> baxos/x (pre-receive hook declined)')
    expect(other).toContain('pre-receive hook declined')
    expect(other).not.toContain('neuere Commits')
    expect(pushError('remote: Permission to baxter17/app.git denied to x.\nfatal: unable to access: The requested URL returned error: 403')).toContain('Schreibrechte')
  })
})

describe('Pull Request', () => {
  it('schickt Kopf, Basis und Titel an die GitHub-API und gibt die Adresse zurück', async () => {
    const calls: { url: string; init: { method: string; headers: Record<string, string>; body?: string } }[] = []
    const url = await pullRequest('baxter17/app', TOKEN, 'baxos/abc', 'main', 'Login', 'Text', async (u, init) => {
      calls.push({ url: u, init })
      return { ok: true, status: 201, json: async () => ({ html_url: 'https://github.com/baxter17/app/pull/7' }) }
    })
    expect(url).toBe('https://github.com/baxter17/app/pull/7')
    expect(calls[0].url).toBe('https://api.github.com/repos/baxter17/app/pulls')
    expect(calls[0].init.headers.Authorization).toBe(`Bearer ${TOKEN}`)
    expect(JSON.parse(calls[0].init.body!)).toEqual({ title: 'Login', body: 'Text', head: 'baxos/abc', base: 'main' })
  })
  it('findet einen schon vorhandenen Pull Request und meldet Fehler ohne Token', async () => {
    let n = 0
    const url = await pullRequest('baxter17/app', TOKEN, 'baxos/abc', 'main', 'x', '', async () =>
      n++ === 0 ? { ok: false, status: 422, json: async () => ({ message: 'Validation Failed', errors: [{ message: 'A pull request already exists for baxter17:baxos/abc.' }] }) } : { ok: true, status: 200, json: async () => [{ html_url: 'https://github.com/baxter17/app/pull/3' }] }
    )
    expect(url).toBe('https://github.com/baxter17/app/pull/3')
    await expect(pullRequest('baxter17/app', TOKEN, 'baxos/abc', 'main', 'x', '', async () => ({ ok: false, status: 500, json: async () => ({ message: `kaputt ${TOKEN}` }) }))).rejects.toThrow(/500: kaputt \*\*\*/)
    await expect(pullRequest('baxter17/app', TOKEN, 'baxos/abc', 'main', 'x', '', async () => Promise.reject(new Error('net::ERR_INTERNET_DISCONNECTED')))).rejects.toThrow('GitHub ist nicht erreichbar')
    await expect(pullRequest('baxter17/app', TOKEN, 'main', 'main', 'x', '', async () => ({ ok: true, status: 201, json: async () => ({}) }))).rejects.toThrow('Arbeits-Branches')
  })
})

describe('0.49.1: Repo nachtragen und Standard-Branch nachziehen', () => {
  /** Klon des Bare-Repos als Projektordner, dazu ein zweiter Klon, der auf GitHub (origin) weiterarbeitet. */
  function zwei(): { bare: string; dir: string; anderer: string; projects: Projects } {
    const { bare, base } = origin()
    const dir = join(base, 'projekt')
    git(base, 'clone', bare, dir)
    const anderer = join(base, 'anderer')
    git(base, 'clone', bare, anderer)
    return { bare, dir, anderer, projects: new Projects({ run: redirected(bare), root: join(base, 'projects') }) }
  }
  const neuAufGitHub = (anderer: string, datei: string): void => {
    writeFileSync(join(anderer, datei), 'neu\n')
    git(anderer, 'add', '.')
    git(anderer, 'commit', '-m', `neu ${datei}`)
    git(anderer, 'push', 'origin', 'main')
  }

  it('liest das Repo aus origin, auch mit Kontoname in der Adresse', async () => {
    const { dir, projects } = zwei()
    git(dir, 'remote', 'set-url', 'origin', 'https://Baxter17@github.com/Baxter17/videos.git')
    expect(await projects.originRepo(dir)).toBe('Baxter17/videos')
    git(dir, 'remote', 'remove', 'origin')
    expect(await projects.originRepo(dir)).toBeUndefined()
  })

  it('liefert den Stand eines Arbeits-Branchs, egal was ausgecheckt ist, und nur für baxos/…', async () => {
    const { dir, projects } = zwei()
    git(dir, 'switch', '-c', 'baxos/abc12345')
    writeFileSync(join(dir, 'a.txt'), 'a\n')
    git(dir, 'add', '.')
    git(dir, 'commit', '-m', 'Arbeit')
    const sha = git(dir, 'rev-parse', 'HEAD').trim()
    git(dir, 'switch', 'main')
    expect(await projects.headSha(dir, 'baxos/abc12345')).toBe(sha)
    await expect(projects.headSha(dir, 'main')).rejects.toThrow(/kein Arbeits-Branch/)
    await expect(projects.headSha(dir, '--output=x')).rejects.toThrow(/kein Arbeits-Branch/)
  })

  it('zieht main vor, wenn es nicht ausgecheckt ist, und wechselt nach dem Zusammenführen darauf', async () => {
    const { dir, anderer, projects } = zwei()
    git(dir, 'switch', '-c', 'baxos/abc12345')
    neuAufGitHub(anderer, 'zusammengefuehrt.txt')
    expect(await projects.syncDefault(dir, 'main', undefined)).toBe('')
    expect(git(dir, 'branch', '--show-current').trim()).toBe('baxos/abc12345')
    expect(git(dir, 'log', '--oneline', '-1', 'main')).toContain('neu zusammengefuehrt.txt')
    expect(await projects.syncDefault(dir, 'main', undefined, { wechseln: true })).toBe('')
    expect(git(dir, 'branch', '--show-current').trim()).toBe('main')
    expect(existsSync(join(dir, 'zusammengefuehrt.txt'))).toBe(true)
  })

  it('zieht ein ausgechecktes main nur bei sauberem Ordner nach, nie über eigene lokale Commits', async () => {
    const { dir, anderer, projects } = zwei()
    neuAufGitHub(anderer, 'eins.txt')
    writeFileSync(join(dir, 'offen.txt'), 'nicht gespeichert\n')
    expect(await projects.syncDefault(dir, 'main', undefined)).toMatch(/ungespeicherte Änderungen/)
    expect(existsSync(join(dir, 'eins.txt'))).toBe(false)
    rmSync(join(dir, 'offen.txt'))
    expect(await projects.syncDefault(dir, 'main', undefined)).toBe('')
    expect(existsSync(join(dir, 'eins.txt'))).toBe(true)
    // Eigener lokaler Commit auf main und neuer Stand auf GitHub: kein Zusammenführen, nichts erzwungen.
    writeFileSync(join(dir, 'lokal.txt'), 'lokal\n')
    git(dir, 'add', '.')
    git(dir, 'commit', '-m', 'lokal')
    const vorher = git(dir, 'rev-parse', 'HEAD').trim()
    neuAufGitHub(anderer, 'zwei.txt')
    expect(await projects.syncDefault(dir, 'main', undefined)).toMatch(/nicht ohne Zusammenführen/)
    expect(git(dir, 'rev-parse', 'HEAD').trim()).toBe(vorher)
    git(dir, 'switch', '-c', 'baxos/x1')
    expect(await projects.syncDefault(dir, 'main', undefined)).toMatch(/Commits, die nicht auf GitHub sind/)
    expect(git(dir, 'rev-parse', 'main').trim()).toBe(vorher)
  })

  it('wechselt nach dem Zusammenführen nur vom genannten Arbeits-Branch aus', async () => {
    const { dir, anderer, projects } = zwei()
    git(dir, 'switch', '-c', 'baxos/eigener')
    neuAufGitHub(anderer, 'x.txt')
    expect(await projects.syncDefault(dir, 'main', undefined, { wechseln: true, nurVon: 'baxos/anderer' })).toBe('')
    expect(git(dir, 'branch', '--show-current').trim()).toBe('baxos/eigener')
    expect(git(dir, 'log', '--oneline', '-1', 'main')).toContain('neu x.txt')
  })

  it('legt ein lokal fehlendes main an statt eine falsche Meldung zu geben', async () => {
    const { dir, projects } = zwei()
    git(dir, 'switch', '-c', 'baxos/nur')
    git(dir, 'branch', '-D', 'main')
    expect(await projects.syncDefault(dir, 'main', undefined)).toBe('')
    expect(git(dir, 'rev-parse', 'main').trim()).toBe(git(dir, 'rev-parse', 'origin/main').trim())
  })

  it('überschreibt keine ignorierte lokale Datei, die auf GitHub dazukam', async () => {
    const { dir, anderer, projects } = zwei()
    git(dir, 'switch', '-c', 'baxos/ign')
    writeFileSync(join(dir, '.git', 'info', 'exclude'), 'lokal.cfg\n')
    writeFileSync(join(dir, 'lokal.cfg'), 'MEIN GEHEIMNIS\n')
    neuAufGitHub(anderer, 'lokal.cfg')
    const h = await projects.syncDefault(dir, 'main', undefined, { wechseln: true, nurVon: 'baxos/ign' })
    expect(h).toMatch(/Wechsel auf main ging nicht/)
    expect(readFileSync(join(dir, 'lokal.cfg'), 'utf8')).toBe('MEIN GEHEIMNIS\n')
    expect(git(dir, 'branch', '--show-current').trim()).toBe('baxos/ign')
  })

  it('ohne erreichbares GitHub gibt es einen Satz statt eines Absturzes', async () => {
    const { dir, projects } = zwei()
    git(dir, 'remote', 'set-url', 'origin', join(tmp(), 'gibt-es-nicht.git'))
    expect(await projects.syncDefault(dir, 'main', undefined)).toMatch(/konnte BaxOS nicht holen/)
    expect(await projects.syncDefault(dir, '--upload-pack=x', undefined)).toBe('')
  })
})
