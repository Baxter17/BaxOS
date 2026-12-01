import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, realpathSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { Project, TeamId } from '../shared/types'
import { isSensitive } from './policy'
import { Serial } from './serial'

/*
 * Projekte: GitHub-Repos, in denen das Coding-Team arbeitet. Git läuft immer über execFile ohne
 * Shell. Das GitHub-Token geht nur an Git-Kindprozesse dieses Moduls, über GIT_CONFIG_* in deren
 * Umgebung. Dadurch steht es nie in .git/config, nie in einer URL und nie in einem Protokoll.
 */

export interface RunResult {
  stdout: string
  stderr: string
  code: number
}
export type Runner = (args: string[], opts: { cwd?: string; env?: NodeJS.ProcessEnv; timeoutMs?: number }) => Promise<RunResult>

/** Echter Git-Aufruf. Nie mit Shell, damit nichts aus Repo-Namen oder Pfaden ausgewertet wird. */
export function gitRunner(bin = 'git'): Runner {
  return (args, opts) =>
    new Promise((done) => {
      execFile(bin, args, { cwd: opts.cwd, env: opts.env ?? process.env, timeout: opts.timeoutMs ?? 120_000, maxBuffer: 32 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
        const raw = (err as { code?: unknown } | null)?.code
        const code = !err ? 0 : typeof raw === 'number' ? raw : raw === 'ENOENT' ? 127 : 1
        done({ stdout: String(stdout), stderr: String(stderr || (err && !stderr ? err.message : '')), code })
      })
    })
}

export const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/
export const WORK_BRANCH = /^baxos\/[A-Za-z0-9._-]+$/
/** Zielzweig einer Umsetzung: einfacher Branch-Name, kein Arbeits-Branch von BaxOS. */
export const TARGET_BRANCH = /^(?!baxos\/)(?!-)(?!.*\.\.)(?!.*\/\/)[A-Za-z0-9._/-]{1,100}(?<![./])$/

/** owner/name streng geprüft, ohne „.“ oder „..“ als Teil und ohne .git am Ende. */
export function validRepo(repo: string): boolean {
  if (!REPO.test(repo) || repo.length > 140) return false
  return repo.split('/').every((p) => p !== '.' && p !== '..' && !p.startsWith('.') && !p.startsWith('-'))
}

/** Liest owner/name aus einer GitHub-Adresse (https oder ssh). Andere Hosts ergeben null. */
export function repoFromUrl(url: string): string | null {
  const m = /^(?:https:\/\/(?:[^@/]+@)?github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git)?\/?$/.exec(url.trim())
  return m && validRepo(m[1]) ? m[1] : null
}

/** Basic-Auth-Kopfzeile für GitHub, wie sie Git selbst schicken würde. */
export function authHeader(token: string): string {
  return `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`
}

/**
 * Umgebung für einen Git-Prozess mit Token. Die Kopfzeile gilt nur für https://github.com/.
 * Vorhandene GIT_CONFIG_*-Werte werden ersetzt, damit nichts Fremdes mitläuft.
 */
export function authEnv(token: string | undefined, base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [k, v] of Object.entries(base)) if (!/^GIT_CONFIG_/.test(k)) env[k] = v
  env.GIT_TERMINAL_PROMPT = '0'
  env.GCM_INTERACTIVE = 'never'
  if (token) {
    env.GIT_CONFIG_COUNT = '1'
    env.GIT_CONFIG_KEY_0 = 'http.https://github.com/.extraheader'
    env.GIT_CONFIG_VALUE_0 = authHeader(token)
  }
  return env
}

/** Entfernt ein Token aus Texten, die angezeigt werden (Fehlermeldungen von Git oder GitHub). */
export function scrub(text: string, token?: string): string {
  let t = text
  if (token) t = t.split(token).join('***').split(Buffer.from(`x-access-token:${token}`).toString('base64')).join('***')
  return t.replace(/https:\/\/[^@\s/]+@/g, 'https://***@').trim()
}

export interface Status {
  branch: string
  clean: boolean
  /** Anzahl geänderter oder neuer Dateien. */
  dirty: number
}

export interface FileChange {
  path: string
  added: number
  removed: number
  /** true = Binärdatei, ohne Zeilenzahlen. */
  binary?: boolean
  /** true = noch nicht von Git erfasst. */
  untracked?: boolean
  /** true = Schlüssel- oder Zugangsdatei. Ihr Inhalt erscheint nie im Diff. */
  sensitive?: boolean
}

export interface Changes {
  base: string
  branch: string
  files: FileChange[]
  diff: string
  truncated: boolean
  uncommitted: number
}

export const DIFF_LIMIT = 200_000

const id = (): string => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
const folder = (path: string): string => (process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path))

export class Projects {
  constructor(
    private readonly d: {
      run: Runner
      /** Ordner für neue Klone, z. B. ~/BaxOS/projects. */
      root: string
      /** Klon-Adresse eines Repos. Nur Tests biegen sie um. */
      cloneUrl?: (repo: string) => string
    }
  ) {}

  /** PARALLEL: Schritte, die das gemeinsame .git eines Projekts anfassen, laufen je Projekt nacheinander. */
  private readonly serial = new Serial()
  /** Arbeitskopie → Projektordner, damit beide dieselbe Schlange benutzen. */
  private readonly mainOf = new Map<string, string>()

  private exclusive<T>(path: string, job: () => Promise<T>): Promise<T> {
    const key = folder(path)
    return this.serial.run(this.mainOf.get(key) ?? key, job)
  }

  private async git(args: string[], cwd?: string, token?: string, timeoutMs?: number): Promise<RunResult> {
    return this.d.run(args, { cwd, env: authEnv(token), timeoutMs })
  }

  private async must(args: string[], cwd?: string, token?: string): Promise<string> {
    const r = await this.git(args, cwd, token)
    if (r.code !== 0) throw new Error(`git ${args[0]} meldet: ${scrub(r.stderr || r.stdout, token).slice(0, 400) || `Code ${r.code}`}`)
    return r.stdout
  }

  async defaultBranch(path: string): Promise<string> {
    const head = await this.git(['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'], path)
    if (head.code === 0 && head.stdout.trim()) return head.stdout.trim().replace(/^origin\//, '')
    for (const b of ['main', 'master']) if ((await this.git(['rev-parse', '--verify', '--quiet', `refs/heads/${b}`], path)).code === 0) return b
    return (await this.status(path)).branch || 'main'
  }

  /** Klont owner/name nach root/name. Ein vorhandener Klon desselben Repos wird wiederverwendet. */
  async connectRepo(repo: string, token: string | undefined): Promise<Project> {
    const r = repo.trim().replace(/^https:\/\/github\.com\//, '').replace(/\.git$/, '').replace(/\/$/, '')
    if (!validRepo(r)) throw new Error('Gib das Repo als owner/name an, zum Beispiel baxter17/immomvp.')
    const name = r.split('/')[1]
    const path = join(this.d.root, name)
    mkdirSync(this.d.root, { recursive: true })
    if (existsSync(path)) {
      const origin = await this.git(['config', '--get', 'remote.origin.url'], path)
      const known = origin.code === 0 ? repoFromUrl(origin.stdout) : null
      if (known?.toLowerCase() !== r.toLowerCase()) throw new Error(`Der Ordner ${path} existiert schon und ist kein Klon von ${r}. Benenne ihn um oder verbinde ihn als lokalen Ordner.`)
    } else {
      const url = this.d.cloneUrl ? this.d.cloneUrl(r) : `https://github.com/${r}.git`
      const res = await this.git(['clone', '--', url, path], this.d.root, token, 15 * 60_000)
      if (res.code !== 0) {
        const msg = scrub(res.stderr, token)
        if (/could not resolve host|failed to connect|timed out|connection refused|network is unreachable/i.test(msg)) throw new Error('GitHub ist nicht erreichbar. Prüfe die Internetverbindung und versuch es noch einmal.')
        if (/not found|could not read|authentication|403|401/i.test(msg)) throw new Error(`GitHub verweigert den Zugriff auf ${r}. Prüfe den Repo-Namen und ob dein Token dieses Repo lesen darf.`)
        throw new Error(`Klonen fehlgeschlagen: ${msg.slice(0, 300)}`)
      }
    }
    return { id: id(), name, repo: r, path, teams: ['coding'], defaultBranch: await this.defaultBranch(path) }
  }

  /** Verbindet einen vorhandenen lokalen Klon. Das Repo wird aus origin gelesen, wenn es auf GitHub liegt. */
  async connectFolder(folder: string): Promise<Project> {
    const top = await this.git(['rev-parse', '--show-toplevel'], resolve(folder))
    if (top.code !== 0) throw new Error('Dieser Ordner ist kein Git-Arbeitsverzeichnis.')
    const path = resolve(top.stdout.trim())
    const origin = await this.git(['config', '--get', 'remote.origin.url'], path)
    const repo = origin.code === 0 ? (repoFromUrl(origin.stdout) ?? undefined) : undefined
    const name = path.split(/[\\/]/).filter(Boolean).pop() ?? 'projekt'
    return { id: id(), name, repo, path, teams: ['coding'], defaultBranch: await this.defaultBranch(path) }
  }

  /**
   * Hat die Arbeit Spuren im Projekt hinterlassen: ungespeicherte Änderungen oder Commits gegenüber dem Standard-Branch?
   * Im Zweifel (kein Vergleichs-Branch, Git-Fehler) true, damit nie eine echte Änderung übersehen wird.
   */
  async hasChanges(path: string, defaultBranch?: string): Promise<boolean> {
    try {
      const st = await this.status(path)
      if (!st.clean) return true
      if (!defaultBranch) return true
      const ref = await this.baseRef(path, defaultBranch)
      const base = await this.git(['rev-parse', '--verify', '--quiet', ref], path)
      if (base.code !== 0) return true
      const n = await this.must(['rev-list', '--count', `${ref}..HEAD`], path)
      return Number(n.trim()) > 0
    } catch {
      return true
    }
  }

  /**
   * Vergleichsstand für den Standard-Branch: origin/<ziel>, wenn es ihn gibt und der lokale Branch darin enthalten
   * ist (die Arbeitskopie startet dann vom frischen GitHub-Stand, siehe freshBase), sonst der lokale Branch.
   */
  async baseRef(path: string, defaultBranch: string): Promise<string> {
    if (!TARGET_BRANCH.test(defaultBranch)) return defaultBranch
    const remote = `refs/remotes/origin/${defaultBranch}`
    const has = await this.git(['rev-parse', '--verify', '--quiet', remote], path)
    if (has.code !== 0) return defaultBranch
    const local = await this.git(['rev-parse', '--verify', '--quiet', `refs/heads/${defaultBranch}`], path)
    if (local.code !== 0) return remote
    return (await this.git(['merge-base', '--is-ancestor', `refs/heads/${defaultBranch}`, remote], path)).code === 0 ? remote : defaultBranch
  }

  async status(path: string): Promise<Status> {
    const out = await this.must(['status', '--porcelain=v1', '--branch', '--untracked-files=normal'], path)
    const lines = out.split('\n').filter(Boolean)
    const head = lines[0]?.startsWith('## ') ? lines.shift()!.slice(3) : ''
    const branch = head.replace(/^No commits yet on /, '').replace(/^Initial commit on /, '').split('...')[0].trim()
    return { branch: branch === 'HEAD (no branch)' ? 'HEAD' : branch, clean: lines.length === 0, dirty: lines.length }
  }

  /** GitHub-Repo (owner/name) aus origin, oder undefined. So erkennt BaxOS ein Repo, das nach dem Verbinden dazukam. */
  async originRepo(path: string): Promise<string | undefined> {
    const origin = await this.git(['config', '--get', 'remote.origin.url'], path)
    return origin.code === 0 ? (repoFromUrl(origin.stdout) ?? undefined) : undefined
  }

  /** Letzter Commit eines Arbeits-Branchs von BaxOS (baxos/…), unabhängig davon, was gerade ausgecheckt ist. */
  async headSha(path: string, branch: string): Promise<string> {
    if (!WORK_BRANCH.test(branch)) throw new Error(`${branch} ist kein Arbeits-Branch von BaxOS.`)
    return (await this.must(['rev-parse', '--verify', `refs/heads/${branch}^{commit}`], path)).trim()
  }

  /**
   * Zieht den lokalen Standard-Branch auf den Stand von GitHub nach, nur vorwärts (fast-forward), nie erzwungen, und
   * ohne ignorierte lokale Dateien zu überschreiben. Ist er ausgecheckt, nur bei sauberem Ordner; sonst wird nur der
   * Branch-Zeiger vorgerückt (fehlt er lokal, wird er angelegt). Mit wechseln geht der Ordner danach auf den
   * Standard-Branch, aber nur, wenn er gerade auf nurVon steht (dem zusammengeführten Arbeits-Branch).
   * Liefert einen Satz für den Chat, wenn etwas nicht ging, sonst ''.
   */
  syncDefault(path: string, defaultBranch: string, token: string | undefined, o: { wechseln?: boolean; nurVon?: string; zeitMs?: number } = {}): Promise<string> {
    return this.exclusive(path, () => this.syncDefaultNow(path, defaultBranch, token, o))
  }

  private async syncDefaultNow(path: string, defaultBranch: string, token: string | undefined, o: { wechseln?: boolean; nurVon?: string; zeitMs?: number }): Promise<string> {
    if (!TARGET_BRANCH.test(defaultBranch)) return ''
    const remote = `refs/remotes/origin/${defaultBranch}`
    const f = await this.git(['fetch', '--quiet', 'origin', `+refs/heads/${defaultBranch}:${remote}`], path, token, o.zeitMs ?? 60_000)
    if (f.code !== 0) return `Den Stand von ${defaultBranch} auf GitHub konnte BaxOS nicht holen (${scrub(f.stderr, token).split('\n')[0].slice(0, 160)}).`
    const st = await this.status(path)
    if (st.branch !== defaultBranch) {
      const lokal = (await this.git(['rev-parse', '--verify', '--quiet', `refs/heads/${defaultBranch}`], path)).code === 0
      if (!lokal) {
        const t = await this.git(['branch', '--track', defaultBranch, remote], path)
        if (t.code !== 0) return `${defaultBranch} ließ sich lokal nicht anlegen (${t.stderr.split('\n')[0].slice(0, 160)}).`
      } else {
        // Nicht ausgecheckt: nur vorrücken, wenn der lokale Stand im GitHub-Stand enthalten ist.
        const ff = await this.git(['merge-base', '--is-ancestor', `refs/heads/${defaultBranch}`, remote], path)
        if (ff.code !== 0) return `Dein lokales ${defaultBranch} hat Commits, die nicht auf GitHub sind. BaxOS lässt es, wie es ist.`
        const b = await this.git(['branch', '-f', defaultBranch, remote], path)
        if (b.code !== 0) return `${defaultBranch} ließ sich nicht nachziehen (${b.stderr.split('\n')[0].slice(0, 160)}).`
      }
      if (!o.wechseln || (o.nurVon && st.branch !== o.nurVon)) return ''
      if (!st.clean) return `Im Projektordner gibt es ungespeicherte Änderungen. Er bleibt auf ${st.branch || 'dem aktuellen Stand'}, ${defaultBranch} ist aber nachgezogen.`
      const sw = await this.git(['switch', '--no-overwrite-ignore', defaultBranch], path)
      return sw.code === 0 ? '' : `Der Wechsel auf ${defaultBranch} ging nicht (${sw.stderr.split('\n')[0].slice(0, 160)}).`
    }
    if (!st.clean) return `Im Projektordner gibt es ungespeicherte Änderungen. ${defaultBranch} wurde nicht nachgezogen.`
    const m = await this.git(['merge', '--ff-only', '--no-overwrite-ignore', remote], path)
    return m.code === 0 ? '' : `${defaultBranch} lässt sich nicht ohne Zusammenführen nachziehen. BaxOS lässt es, wie es ist.`
  }

  /**
   * Arbeits-Branch für eine Aufgabe. Nur bei sauberem Arbeitsverzeichnis wird gewechselt,
   * sonst bleibt alles, wie es ist, und das wird gemeldet. Steht das Projekt noch auf dem
   * Branch einer früheren Aufgabe, startet der neue vom Standard-Branch.
   */
  startBranch(path: string, taskId: string, defaultBranch?: string): Promise<{ branch: string; created: boolean; note: string }> {
    return this.exclusive(path, () => this.startBranchNow(path, taskId, defaultBranch))
  }

  private async startBranchNow(path: string, taskId: string, defaultBranch?: string): Promise<{ branch: string; created: boolean; note: string }> {
    const st = await this.status(path)
    const branch = `baxos/${taskId.replace(/[^A-Za-z0-9]/g, '').slice(-8) || id()}`
    if (st.branch === branch) return { branch, created: false, note: '' }
    if (!st.clean) return { branch: st.branch, created: false, note: `Im Projekt gibt es ${st.dirty} nicht gespeicherte Änderung${st.dirty === 1 ? '' : 'en'}. Der Branch ${st.branch} bleibt, es wird kein Arbeits-Branch angelegt.` }
    const exists = (await this.git(['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], path)).code === 0
    if (exists) {
      await this.must(['switch', branch], path)
      return { branch, created: false, note: '' }
    }
    const base = st.branch.startsWith('baxos/') && defaultBranch && (await this.git(['rev-parse', '--verify', '--quiet', `refs/heads/${defaultBranch}`], path)).code === 0 ? defaultBranch : undefined
    await this.must(['switch', '-c', branch, ...(base ? [base] : [])], path)
    return { branch, created: true, note: '' }
  }

  /**
   * Getrennte Arbeitskopie für eine Aufgabe (git worktree). Der Ordner des Nutzers bleibt, wie er
   * ist: kein Branch-Wechsel, keine Datei angefasst. Die Kopie startet von base (z. B. dem frisch geholten
   * origin/main, siehe freshBase), sonst vom letzten Commit des Hauptordners. Eine vorhandene Kopie
   * derselben Aufgabe wird wiederverwendet.
   */
  ensureWorktree(projectPath: string, taskId: string, root: string, base?: string): Promise<{ path: string; branch: string; created: boolean; note: string }> {
    return this.exclusive(projectPath, () => this.ensureWorktreeNow(projectPath, taskId, root, base)).then((w) => {
      this.mainOf.set(folder(w.path), folder(projectPath))
      return w
    })
  }

  private async ensureWorktreeNow(projectPath: string, taskId: string, root: string, base?: string): Promise<{ path: string; branch: string; created: boolean; note: string }> {
    const short = taskId.replace(/[^A-Za-z0-9]/g, '').slice(-8) || id()
    const branch = `baxos/${short}`
    const name = projectPath.split(/[\\/]/).filter(Boolean).pop() ?? 'projekt'
    const path = join(root, name, short)
    const known = (await this.listWorktrees(projectPath)).find((w) => samePath(w.path, path))
    if (known) return { path, branch: known.branch || branch, created: false, note: '' }
    if (existsSync(path)) throw new Error(`Der Ordner ${path} existiert schon, ist aber keine Arbeitskopie dieses Projekts. Entferne ihn oder benenne ihn um.`)
    mkdirSync(join(root, name), { recursive: true })
    const st = await this.status(projectPath)
    const exists = (await this.git(['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], projectPath)).code === 0
    const start = base && (await this.git(['rev-parse', '--verify', '--quiet', `${base}^{commit}`], projectPath)).code === 0 ? base : 'HEAD'
    await this.must(exists ? ['worktree', 'add', path, branch] : ['worktree', 'add', '-b', branch, path, start], projectPath)
    const note = st.clean ? '' : st.dirty === 1 ? 'Deine nicht committete Änderung im Projektordner ist in der Arbeitskopie nicht enthalten.' : `Deine ${st.dirty} nicht committeten Änderungen im Projektordner sind in der Arbeitskopie nicht enthalten.`
    return { path, branch, created: true, note }
  }

  async listWorktrees(projectPath: string): Promise<{ path: string; branch: string; head: string }[]> {
    const r = await this.git(['worktree', 'list', '--porcelain'], projectPath)
    if (r.code !== 0) return []
    return r.stdout
      .split('\n\n')
      .map((block) => {
        const get = (k: string): string => block.split('\n').find((l) => l.startsWith(`${k} `))?.slice(k.length + 1) ?? ''
        return { path: get('worktree'), branch: get('branch').replace(/^refs\/heads\//, ''), head: get('HEAD') }
      })
      .filter((w) => w.path)
  }

  /**
   * Startpunkt für eine neue Arbeitskopie: holt den Standard-Branch von GitHub und nimmt origin/<ziel>, wenn der
   * Hauptordner nichts Eigenes hat (sein HEAD ist in origin/<ziel> enthalten). So baut das Team nie auf einem
   * alten Stand. Hat der Hauptordner eigene, nicht gepushte Commits, bleibt es bei HEAD (mit Hinweis).
   */
  async freshBase(projectPath: string, target: string, token: string | undefined): Promise<{ base?: string; note: string }> {
    if (!TARGET_BRANCH.test(target)) return { note: '' }
    try {
      await this.fetchTarget(projectPath, target, token)
    } catch (err) {
      return { note: `GitHub war nicht erreichbar (${err instanceof Error ? err.message : String(err)}). Die Arbeitskopie startet vom Stand auf diesem Rechner.` }
    }
    const remote = `refs/remotes/origin/${target}`
    const contained = await this.git(['merge-base', '--is-ancestor', 'HEAD', remote], projectPath)
    if (contained.code === 0) {
      const behind = await this.git(['rev-list', '--count', `HEAD..${remote}`], projectPath)
      const n = Number(behind.stdout.trim()) || 0
      return { base: remote, note: n ? `Die Arbeitskopie startet vom aktuellen Stand auf GitHub (${target}, ${n} Commit${n === 1 ? '' : 's'} neuer als der Projektordner).` : '' }
    }
    return { note: `Der Projektordner hat eigene Commits, die nicht auf GitHub liegen. Die Arbeitskopie startet von deinem lokalen Stand.` }
  }

  /** Commits der Arbeitskopie, die noch auf keinem Server liegen. */
  async unpushed(path: string, defaultBranch: string): Promise<number> {
    const up = await this.git(['rev-list', '--count', '@{upstream}..HEAD'], path)
    if (up.code === 0) return Number(up.stdout.trim()) || 0
    const base = await this.git(['rev-list', '--count', `${await this.baseRef(path, defaultBranch)}..HEAD`], path)
    return base.code === 0 ? Number(base.stdout.trim()) || 0 : 0
  }

  /**
   * Entfernt eine Arbeitskopie. Nicht gepushte Commits oder offene Änderungen verhindern das,
   * außer es ist ausdrücklich bestätigt. Der Branch bleibt im Repo, es geht kein Commit verloren.
   */
  removeWorktree(projectPath: string, path: string, defaultBranch: string, confirmed = false): Promise<void> {
    return this.exclusive(projectPath, () => this.removeWorktreeNow(projectPath, path, defaultBranch, confirmed))
  }

  private async removeWorktreeNow(projectPath: string, path: string, defaultBranch: string, confirmed: boolean): Promise<void> {
    const known = (await this.listWorktrees(projectPath)).find((w) => samePath(w.path, path))
    if (!known || samePath(known.path, projectPath)) throw new Error('Das ist keine Arbeitskopie dieses Projekts.')
    if (!confirmed && existsSync(path)) {
      const n = await this.unpushed(path, defaultBranch)
      const st = await this.status(path)
      if (n > 0 || !st.clean) throw new Error(`In der Arbeitskopie gibt es ${n ? `${n} nicht gepushte Commit${n === 1 ? '' : 's'}` : ''}${n && !st.clean ? ' und ' : ''}${st.clean ? '' : 'nicht committete Änderungen'}. Bestätige das Entfernen ausdrücklich.`)
    }
    await this.must(['worktree', 'remove', ...(confirmed ? ['--force'] : []), path], projectPath)
    await this.git(['worktree', 'prune'], projectPath)
  }

  /** Geänderte Dateien und Diff gegenüber dem Abzweig vom Standard-Branch. Schlüsseldateien bleiben draußen. */
  async changes(path: string, base: string, limit = DIFF_LIMIT): Promise<Changes> {
    const st = await this.status(path)
    const ref = await this.baseRef(path, base)
    const mb = await this.git(['merge-base', ref, 'HEAD'], path)
    const from = mb.code === 0 ? mb.stdout.trim() : ref
    const files: FileChange[] = []
    const num = await this.git(['diff', '--numstat', '--no-renames', from, '--'], path)
    for (const line of num.stdout.split('\n').filter(Boolean)) {
      const [a, r, ...p] = line.split('\t')
      const file = p.join('\t')
      // Geschützte Dateien werden genannt, damit niemand sie unbemerkt pusht, ihr Inhalt bleibt draußen.
      if (isSensitive(file)) {
        files.push({ path: file, added: 0, removed: 0, sensitive: true })
        continue
      }
      files.push(a === '-' ? { path: file, added: 0, removed: 0, binary: true } : { path: file, added: Number(a), removed: Number(r) })
    }
    const untracked = await this.git(['ls-files', '--others', '--exclude-standard'], path)
    for (const f of untracked.stdout.split('\n').filter(Boolean)) if (!isSensitive(f)) files.push({ path: f, added: 0, removed: 0, untracked: true })
    const tracked = files.filter((f) => !f.untracked && !f.sensitive).slice(0, 400).map((f) => f.path)
    let diff = ''
    if (tracked.length) {
      const r = await this.git(['diff', '--no-color', '--no-ext-diff', '--no-renames', from, '--', ...tracked], path)
      diff = r.stdout
    }
    const truncated = diff.length > limit
    return { base, branch: st.branch, files, diff: truncated ? diff.slice(0, limit) : diff, truncated, uncommitted: st.dirty }
  }

  /** Commit, auf dem die Arbeitskopie steht. */
  async head(path: string): Promise<string> {
    return (await this.must(['rev-parse', 'HEAD'], path)).trim()
  }

  /** Commits des Branchs, die nicht im Zielzweig (lokal oder origin) liegen. */
  async ahead(path: string, target: string): Promise<number> {
    for (const ref of [`refs/remotes/origin/${target}`, `refs/heads/${target}`]) {
      const r = await this.git(['rev-list', '--count', `${ref}..HEAD`], path)
      if (r.code === 0) return Number(r.stdout.trim()) || 0
    }
    return 0
  }

  /** Holt den Zielzweig von GitHub (nur den Verweis origin/<ziel>, nichts am Arbeitsstand). */
  async fetchTarget(path: string, target: string, token: string | undefined): Promise<void> {
    if (!TARGET_BRANCH.test(target)) throw new Error('Ungültiger Zielzweig.')
    const r = await this.exclusive(path, () => this.git(['fetch', '--no-tags', 'origin', `+refs/heads/${target}:refs/remotes/origin/${target}`], path, token, 5 * 60_000))
    if (r.code !== 0) {
      const msg = scrub(r.stderr, token)
      if (/couldn't find remote ref|no such ref/i.test(msg)) throw new Error(`Den Zielzweig ${target} gibt es auf GitHub nicht.`)
      if (/could not resolve host|failed to connect|timed out|network is unreachable/i.test(msg)) throw new Error('GitHub ist nicht erreichbar. Prüfe die Internetverbindung.')
      throw new Error(`Der Zielzweig ließ sich nicht holen: ${msg.slice(0, 200)}`)
    }
  }

  /**
   * Lässt sich HEAD ohne Konflikt in origin/<ziel> zusammenführen? Rechnet nur (git merge-tree), ändert
   * weder Arbeitsstand noch Branch. Gibt die Dateien mit Konflikt zurück, leer = sauber.
   */
  async conflicts(path: string, target: string): Promise<string[]> {
    if (!TARGET_BRANCH.test(target)) throw new Error('Ungültiger Zielzweig.')
    const r = await this.git(['merge-tree', '--write-tree', '--name-only', '--no-messages', `refs/remotes/origin/${target}`, 'HEAD'], path)
    if (r.code === 0) return []
    if (r.code === 1) return r.stdout.split('\n').slice(1).map((l) => l.trim()).filter(Boolean).slice(0, 20)
    throw new Error(`Die Konfliktprüfung ging nicht (git ${r.code}). Git ab Version 2.38 wird gebraucht.`)
  }

  /** Pusht nur den aktuellen baxos/…-Branch, nie den Standard-Branch und nie erzwungen. */
  async push(path: string, token: string | undefined, defaultBranch: string): Promise<string> {
    const st = await this.status(path)
    if (!WORK_BRANCH.test(st.branch)) throw new Error(`Gepusht wird nur ein Arbeits-Branch von BaxOS (baxos/…). Aktuell ist ${st.branch || 'kein Branch'} ausgecheckt.`)
    if (st.branch === defaultBranch) throw new Error('Der Standard-Branch wird nie gepusht.')
    // Kein Push, wenn die Commits des Branchs eine Schlüssel- oder Zugangsdatei enthalten.
    const ref = await this.baseRef(path, defaultBranch)
    const mb = await this.git(['merge-base', ref, 'HEAD'], path)
    const names = await this.git(['diff', '--name-only', '--no-renames', '--diff-filter=d', mb.code === 0 ? mb.stdout.trim() : ref, 'HEAD', '--'], path)
    const bad = names.stdout.split('\n').filter((f) => f && isSensitive(f))
    if (bad.length) throw new Error(`Der Branch enthält geschützte Dateien (${bad.slice(0, 3).join(', ')}). BaxOS pusht ihn nicht. Nimm sie aus den Commits, zum Beispiel mit git rm --cached und einem neuen Commit.`)
    const res = await this.git(['push', '--set-upstream', 'origin', `refs/heads/${st.branch}:refs/heads/${st.branch}`], path, token, 5 * 60_000)
    if (res.code !== 0) throw new Error(pushError(scrub(res.stderr, token)))
    return st.branch
  }
}

/**
 * Verständliche Meldung zu einem abgelehnten Push. Unterscheidet „Branch dort neuer“ ([rejected],
 * non-fast-forward) von einer Ablehnung durch GitHub selbst ([remote rejected] mit Grund in Klammern) und nennt
 * dann den echten Grund, statt ihn zu raten.
 */
export function pushError(stderr: string): string {
  const msg = stderr.trim()
  const remote = /\[remote rejected\][^\n]*?\(([^)\n]+)\)/i.exec(msg)?.[1]?.trim()
  const lines = msg
    .split('\n')
    .map((l) => l.replace(/^remote:\s*/i, '').trim())
    .filter((l) => l && !/^(to |error: failed to push|hint:|!\s*\[)/i.test(l))
  const detail = lines.slice(0, 3).join(' ').slice(0, 300)
  if (remote) {
    if (/workflow/i.test(remote)) return `GitHub lehnt den Push ab: Der Branch ändert Dateien unter .github/workflows, dafür braucht das GitHub-Token das Recht „Workflows“. (${remote.slice(0, 200)})`
    if (/GH013|secret|push protection/i.test(msg)) return `GitHub lehnt den Push ab: Im Branch steckt etwas, das wie ein Schlüssel aussieht (Push-Schutz von GitHub). ${detail}`
    if (/shallow/i.test(remote)) return 'GitHub lehnt den Push ab: Die Kopie des Projekts ist unvollständig (shallow). Hol die ganze Historie mit git fetch --unshallow.'
    return `GitHub lehnt den Push ab: ${remote.slice(0, 200)}${detail && !detail.includes(remote) ? ` (${detail})` : ''}`
  }
  if (/non-fast-forward|fetch first|\[rejected\]/i.test(msg)) return 'GitHub hat den Push abgelehnt, weil der Branch dort neuere Commits hat. BaxOS pusht nie erzwungen.'
  if (/403|401|denied|authentication/i.test(msg)) return 'GitHub verweigert den Push. Prüfe, ob dein Token Schreibrechte (Contents) für dieses Repo hat.'
  return `Push fehlgeschlagen: ${detail || msg.slice(0, 300)}`
}

function samePath(a: string, b: string): boolean {
  const real = (p: string): string => {
    try {
      return realpathSync.native(p)
    } catch {
      return resolve(p)
    }
  }
  return real(a) === real(b)
}

type FetchFn = (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>

/** Pull Request über die GitHub-REST-API. Gibt die Adresse zurück. Gibt es schon einen, kommt dessen Adresse. */
export async function pullRequest(repo: string, token: string, head: string, base: string, title: string, body: string, fetchFn: FetchFn): Promise<string> {
  if (!validRepo(repo)) throw new Error('Ungültiges Repo.')
  if (!WORK_BRANCH.test(head)) throw new Error('Pull Requests gibt es nur für Arbeits-Branches von BaxOS.')
  const headers = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'Content-Type': 'application/json', 'User-Agent': 'BaxOS' }
  const call: FetchFn = (url, init) => fetchFn(url, init).catch((e: unknown) => Promise.reject(new Error(`GitHub ist nicht erreichbar (${e instanceof Error ? e.message : String(e)}). Prüfe die Internetverbindung und versuch es noch einmal.`)))
  const res = await call(`https://api.github.com/repos/${repo}/pulls`, { method: 'POST', headers, body: JSON.stringify({ title: title.slice(0, 200), body: body.slice(0, 60_000), head, base }) })
  const j = (await res.json().catch(() => null)) as { html_url?: string; message?: string; errors?: { message?: string }[] } | null
  if (res.ok && j?.html_url) return j.html_url
  const detail = [j?.message, ...(j?.errors ?? []).map((e) => e.message)].filter(Boolean).join(' ')
  if (res.status === 422 && /already exists/i.test(detail)) {
    const owner = repo.split('/')[0]
    const list = await call(`https://api.github.com/repos/${repo}/pulls?head=${encodeURIComponent(`${owner}:${head}`)}&state=open`, { method: 'GET', headers })
    const arr = (await list.json().catch(() => null)) as { html_url?: string }[] | null
    if (list.ok && arr?.[0]?.html_url) return arr[0].html_url
  }
  if (res.status === 401 || res.status === 403) throw new Error('GitHub verweigert den Pull Request. Prüfe, ob dein Token Pull Requests anlegen darf.')
  throw new Error(`GitHub meldet Fehler ${res.status}: ${scrub(detail || 'keine Angabe', token).slice(0, 300)}`)
}

/** Das erste Projekt, das dem Team zugeordnet ist. Weitere bleiben für dieses Team inaktiv. */
export function projectFor(projects: Project[], team: TeamId): Project | null {
  return projects.find((p) => p.teams.includes(team)) ?? null
}
