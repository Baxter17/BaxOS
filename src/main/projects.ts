import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, realpathSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { Project, TeamId } from '../shared/types'
import { isSensitive } from './policy'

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
      const base = await this.git(['rev-parse', '--verify', '--quiet', `refs/heads/${defaultBranch}`], path)
      if (base.code !== 0) return true
      const n = await this.must(['rev-list', '--count', `${defaultBranch}..HEAD`], path)
      return Number(n.trim()) > 0
    } catch {
      return true
    }
  }

  async status(path: string): Promise<Status> {
    const out = await this.must(['status', '--porcelain=v1', '--branch', '--untracked-files=normal'], path)
    const lines = out.split('\n').filter(Boolean)
    const head = lines[0]?.startsWith('## ') ? lines.shift()!.slice(3) : ''
    const branch = head.replace(/^No commits yet on /, '').replace(/^Initial commit on /, '').split('...')[0].trim()
    return { branch: branch === 'HEAD (no branch)' ? 'HEAD' : branch, clean: lines.length === 0, dirty: lines.length }
  }

  /**
   * Arbeits-Branch für eine Aufgabe. Nur bei sauberem Arbeitsverzeichnis wird gewechselt,
   * sonst bleibt alles, wie es ist, und das wird gemeldet. Steht das Projekt noch auf dem
   * Branch einer früheren Aufgabe, startet der neue vom Standard-Branch.
   */
  async startBranch(path: string, taskId: string, defaultBranch?: string): Promise<{ branch: string; created: boolean; note: string }> {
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
   * ist: kein Branch-Wechsel, keine Datei angefasst. Die Kopie startet vom letzten Commit des
   * Hauptordners. Eine vorhandene Kopie derselben Aufgabe wird wiederverwendet.
   */
  async ensureWorktree(projectPath: string, taskId: string, root: string): Promise<{ path: string; branch: string; created: boolean; note: string }> {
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
    await this.must(exists ? ['worktree', 'add', path, branch] : ['worktree', 'add', '-b', branch, path, 'HEAD'], projectPath)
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

  /** Commits der Arbeitskopie, die noch auf keinem Server liegen. */
  async unpushed(path: string, defaultBranch: string): Promise<number> {
    const up = await this.git(['rev-list', '--count', '@{upstream}..HEAD'], path)
    if (up.code === 0) return Number(up.stdout.trim()) || 0
    const base = await this.git(['rev-list', '--count', `${defaultBranch}..HEAD`], path)
    return base.code === 0 ? Number(base.stdout.trim()) || 0 : 0
  }

  /**
   * Entfernt eine Arbeitskopie. Nicht gepushte Commits oder offene Änderungen verhindern das,
   * außer es ist ausdrücklich bestätigt. Der Branch bleibt im Repo, es geht kein Commit verloren.
   */
  async removeWorktree(projectPath: string, path: string, defaultBranch: string, confirmed = false): Promise<void> {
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
    const mb = await this.git(['merge-base', base, 'HEAD'], path)
    const from = mb.code === 0 ? mb.stdout.trim() : base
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
    const r = await this.git(['fetch', '--no-tags', 'origin', `+refs/heads/${target}:refs/remotes/origin/${target}`], path, token, 5 * 60_000)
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
    const mb = await this.git(['merge-base', defaultBranch, 'HEAD'], path)
    const names = await this.git(['diff', '--name-only', '--no-renames', '--diff-filter=d', mb.code === 0 ? mb.stdout.trim() : defaultBranch, 'HEAD', '--'], path)
    const bad = names.stdout.split('\n').filter((f) => f && isSensitive(f))
    if (bad.length) throw new Error(`Der Branch enthält geschützte Dateien (${bad.slice(0, 3).join(', ')}). BaxOS pusht ihn nicht. Nimm sie aus den Commits, zum Beispiel mit git rm --cached und einem neuen Commit.`)
    const res = await this.git(['push', '--set-upstream', 'origin', `refs/heads/${st.branch}:refs/heads/${st.branch}`], path, token, 5 * 60_000)
    if (res.code !== 0) {
      const msg = scrub(res.stderr, token)
      if (/rejected|non-fast-forward|fetch first/i.test(msg)) throw new Error('GitHub hat den Push abgelehnt, weil der Branch dort neuere Commits hat. BaxOS pusht nie erzwungen.')
      if (/403|401|denied|authentication/i.test(msg)) throw new Error('GitHub verweigert den Push. Prüfe, ob dein Token Schreibrechte (Contents) für dieses Repo hat.')
      throw new Error(`Push fehlgeschlagen: ${msg.slice(0, 300)}`)
    }
    return st.branch
  }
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
