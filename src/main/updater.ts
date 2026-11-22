import { createHash } from 'node:crypto'
import { accessSync, constants, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { gunzipSync } from 'node:zlib'
// Start-Tausch ohne Abhängigkeiten, auch von boot.mjs benutzt.
import { confirmStart, readState, UPDATE_DIRS, writeState } from '../../updater/swap.mjs'

/**
 * Kleine Updates ohne Installer: Das Paket enthält nur den Programmcode (out/, resources/), rund ein Megabyte.
 * Es kommt aus den Releases des eigenen Repos, wird geprüft, neben den laufenden Code entpackt und beim
 * nächsten Start getauscht (boot.mjs). Startet die neue Fassung nicht, holt boot.mjs die alte zurück.
 * Ändern sich Abhängigkeiten oder Electron, reicht das Paket nicht: dann braucht es den Installer.
 */
export const UPDATE_REPO = 'Baxter17/baxos'
const API = `https://api.github.com/repos/${UPDATE_REPO}`

export interface UpdateManifest {
  version: string
  sha256: string
  size: number
  deps: string
  electron: string
  files: number
}

export interface UpdateInfo {
  current: string
  latest?: string
  /** bereit = heruntergeladen, wartet auf den Neustart */
  state: 'aktuell' | 'verfuegbar' | 'bereit' | 'installer' | 'fehler'
  message?: string
  /** Seite mit dem Installer, wenn das kleine Update nicht reicht */
  url?: string
  /** Ein Update wurde beim letzten Start zurückgenommen, weil die neue Fassung nicht startete. */
  rolledBack?: string
}

export interface UpdaterDeps {
  /** Ordner der App (app.getAppPath()) */
  root: string
  version: () => string
  electron: string
  token: () => string | undefined
  fetch: (url: string, init?: RequestInit) => Promise<Response>
}

/** Vergleicht Versionen wie 0.16.3. Größer null: a ist neuer. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map((x) => parseInt(x, 10) || 0)
  const pb = b.split('.').map((x) => parseInt(x, 10) || 0)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (d !== 0) return d
  }
  return 0
}

/** Schlüssel der Abhängigkeiten, gleich berechnet wie in scripts/pack-update.mjs. */
export function depsKey(dependencies: Record<string, string> | undefined): string {
  return createHash('sha256')
    .update(JSON.stringify(Object.entries(dependencies ?? {}).sort()))
    .digest('hex')
}

const major = (v: string): string => v.split('.')[0] ?? ''

/** Erlaubt sind nur Dateien unter out/ und resources/, ohne Sprünge aus dem Ordner. */
export function safePath(p: unknown): p is string {
  if (typeof p !== 'string' || p.length > 300) return false
  if (!/^(out|resources)\/[A-Za-z0-9._@\-/ ]+$/.test(p)) return false
  return !p.split('/').some((seg) => seg === '..' || seg === '.' || seg === '')
}

/** Entpackt das Paket nach <root>/out.next und <root>/resources.next. Wirft bei allem, was nicht passt. */
export function unpack(bundle: Buffer, root: string, expect: { version: string; sha256: string; files: number }): void {
  if (createHash('sha256').update(bundle).digest('hex') !== expect.sha256) throw new Error('Das Update-Paket ist beschädigt (Prüfsumme stimmt nicht).')
  const data = JSON.parse(gunzipSync(bundle).toString('utf8')) as { version?: unknown; files?: unknown }
  if (data.version !== expect.version || !Array.isArray(data.files) || data.files.length !== expect.files) throw new Error('Das Update-Paket passt nicht zur Beschreibung.')
  const files = data.files as { path?: unknown; data?: unknown }[]
  if (!files.every((f) => safePath(f.path) && typeof f.data === 'string')) throw new Error('Das Update-Paket enthält unerlaubte Dateien.')
  if (!files.some((f) => f.path === 'out/main/index.js')) throw new Error('Das Update-Paket ist unvollständig.')
  for (const dir of UPDATE_DIRS) rmSync(join(root, `${dir}.next`), { recursive: true, force: true })
  for (const f of files) {
    const path = f.path as string
    const [dir, ...rest] = path.split('/')
    const target = join(root, `${dir}.next`, ...rest)
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, Buffer.from(f.data as string, 'base64'))
  }
}

export class Updater {
  private manifest: (UpdateManifest & { bundleUrl: string; page: string }) | null = null

  constructor(private d: UpdaterDeps) {}

  private headers(accept: string): Record<string, string> {
    const token = this.d.token()
    return { Accept: accept, 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'BaxOS', ...(token ? { Authorization: `Bearer ${token}` } : {}) }
  }

  private base(): UpdateInfo {
    const state = readState(this.d.root) as { pending?: { version: string }; rolledBack?: string }
    const info: UpdateInfo = { current: this.d.version(), state: 'aktuell', ...(state.rolledBack ? { rolledBack: state.rolledBack } : {}) }
    if (state.pending && existsSync(join(this.d.root, 'out.next'))) return { ...info, state: 'bereit', latest: state.pending.version }
    return info
  }

  /** Das Fenster ist geladen: ein gerade eingesetztes Update gilt ab jetzt. */
  confirm(): void {
    try {
      confirmStart(this.d.root)
    } catch {
      // Dann nimmt der nächste Start das Update zurück. Das ist die sichere Seite.
    }
  }

  /** Sieht nach, ob es eine neuere Fassung gibt. Lädt nichts herunter. */
  async check(): Promise<UpdateInfo> {
    const info = this.base()
    if (info.state === 'bereit') return info
    try {
      const res = await this.d.fetch(`${API}/releases/latest`, { headers: this.headers('application/vnd.github+json') })
      if (res.status === 401 || res.status === 403 || res.status === 404) {
        return { ...info, state: 'fehler', message: this.d.token() ? 'GitHub hat die Abfrage abgelehnt. Prüf, ob dein Token das BaxOS-Repo lesen darf.' : 'Für Updates braucht BaxOS dein GitHub-Token. Trag es unter Verbindungen bei GitHub ein.' }
      }
      if (!res.ok) return { ...info, state: 'fehler', message: `GitHub antwortet nicht wie erwartet (${res.status}).` }
      const rel = (await res.json()) as { html_url?: string; assets?: { name?: string; url?: string }[] }
      const asset = (name: string): string | undefined => rel.assets?.find((a) => a.name === name)?.url
      const manifestUrl = asset('update.json')
      const bundleUrl = asset('baxos-code.json.gz')
      if (!manifestUrl || !bundleUrl) return info
      const mres = await this.d.fetch(manifestUrl, { headers: this.headers('application/octet-stream') })
      if (!mres.ok) return { ...info, state: 'fehler', message: `Die Beschreibung des Updates ließ sich nicht laden (${mres.status}).` }
      const m = (await mres.json()) as UpdateManifest
      if (typeof m.version !== 'string' || typeof m.sha256 !== 'string') return { ...info, state: 'fehler', message: 'Die Beschreibung des Updates ist unlesbar.' }
      if (compareVersions(m.version, info.current) <= 0) return info
      const page = rel.html_url ?? `https://github.com/${UPDATE_REPO}/releases/latest`
      this.manifest = { ...m, bundleUrl, page }
      const pkg = JSON.parse(readFileSync(join(this.d.root, 'package.json'), 'utf8')) as { dependencies?: Record<string, string> }
      // Neue Abhängigkeiten oder ein neues Electron stecken nicht im kleinen Paket.
      if (m.deps !== depsKey(pkg.dependencies) || major(m.electron) !== major(this.d.electron)) return { ...info, state: 'installer', latest: m.version, url: page, message: 'Diese Fassung bringt neue Bausteine mit und braucht einmal den Installer.' }
      try {
        accessSync(this.d.root, constants.W_OK)
      } catch {
        return { ...info, state: 'installer', latest: m.version, url: page, message: 'BaxOS darf seinen Programmordner nicht ändern. Nimm einmal den Installer.' }
      }
      return { ...info, state: 'verfuegbar', latest: m.version }
    } catch (err) {
      return { ...info, state: 'fehler', message: `Keine Verbindung zu GitHub: ${err instanceof Error ? err.message : String(err)}` }
    }
  }

  /** Lädt das Paket, prüft es und legt es für den nächsten Start bereit. */
  async download(): Promise<UpdateInfo> {
    const first = this.manifest ? null : await this.check()
    const m = this.manifest
    if (!m) return first ?? this.base()
    try {
      const res = await this.d.fetch(m.bundleUrl, { headers: this.headers('application/octet-stream') })
      if (!res.ok) return { ...this.base(), state: 'fehler', message: `Das Update ließ sich nicht laden (${res.status}).` }
      const bundle = Buffer.from(await res.arrayBuffer())
      unpack(bundle, this.d.root, m)
      writeState(this.d.root, { pending: { version: m.version } })
      return { ...this.base(), state: 'bereit', latest: m.version }
    } catch (err) {
      for (const dir of UPDATE_DIRS) rmSync(join(this.d.root, `${dir}.next`), { recursive: true, force: true })
      return { ...this.base(), state: 'fehler', message: err instanceof Error ? err.message : String(err) }
    }
  }
}
