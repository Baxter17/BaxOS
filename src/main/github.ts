import type { ChecksState } from '../shared/implementTypes'
import { scrub, validRepo } from './projects'

/*
 * GitHub-Schnittstelle für das Zusammenführen nach einer Umsetzung. Endpunkte laut docs.github.com
 * (REST, Version 2022-11-28):
 * - GET  /repos/{owner}/{repo}/pulls/{pull_number}: mergeable (null = wird noch berechnet), mergeable_state, merged, state, head.sha
 * - GET  /repos/{owner}/{repo}/commits/{ref}/check-runs: total_count, check_runs[].status, conclusion, name (Recht „Checks“ lesen)
 * - GET  /repos/{owner}/{repo}/commits/{ref}/status: state (ohne Status „pending“), total_count, statuses[] (Recht „Commit statuses“ lesen)
 * - PUT  /repos/{owner}/{repo}/pulls/{pull_number}/merge mit sha und merge_method: 200 zusammengeführt,
 *        405 geht nicht, 409 sha passt nicht zum Kopf (Recht „Contents“ schreiben)
 * Das Token steht nur in der Kopfzeile Authorization, nie in einer Adresse; Fehlertexte laufen durch scrub.
 */

export type FetchFn = (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>

const API = 'https://api.github.com'

function headers(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'Content-Type': 'application/json', 'User-Agent': 'BaxOS' }
}

/** Fehler einer GitHub-Anfrage mit Status, Text ohne Token. */
export class GitHubError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message)
  }
}

async function call(fetchFn: FetchFn, token: string, method: string, path: string, body?: unknown): Promise<{ status: number; ok: boolean; json: Record<string, unknown> | null }> {
  let res: Awaited<ReturnType<FetchFn>>
  try {
    res = await fetchFn(`${API}${path}`, { method, headers: headers(token), ...(body !== undefined ? { body: JSON.stringify(body) } : {}) })
  } catch (e) {
    throw new GitHubError(0, `GitHub ist nicht erreichbar (${scrub(e instanceof Error ? e.message : String(e), token).slice(0, 160)}).`)
  }
  const json = (await res.json().catch(() => null)) as Record<string, unknown> | null
  return { status: res.status, ok: res.ok, json }
}

const message = (j: Record<string, unknown> | null, token: string): string => scrub(typeof j?.message === 'string' ? j.message : 'keine Angabe', token).slice(0, 200)

/** Nummer des Pull Requests aus seiner Adresse. */
export function prNumber(url: string | undefined): number | null {
  const m = /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/pull\/(\d+)(?:[/?#].*)?$/.exec(url ?? '')
  return m ? Number(m[1]) : null
}

export interface PullInfo {
  number: number
  state: 'open' | 'closed'
  merged: boolean
  /** null = GitHub berechnet es noch. */
  mergeable: boolean | null
  mergeableState: string
  headSha: string
  /** Zielzweig des Pull Requests. */
  baseRef?: string
  url: string
}

export async function getPull(repo: string, token: string, number: number, fetchFn: FetchFn): Promise<PullInfo> {
  if (!validRepo(repo)) throw new GitHubError(0, 'Ungültiges Repo.')
  const r = await call(fetchFn, token, 'GET', `/repos/${repo}/pulls/${number}`)
  if (!r.ok || !r.json) throw new GitHubError(r.status, r.status === 404 ? 'GitHub findet den Pull Request nicht. Prüfe, ob dein Token das Repo lesen darf.' : `GitHub meldet Fehler ${r.status}: ${message(r.json, token)}`)
  const j = r.json
  const head = j.head as { sha?: unknown } | undefined
  const base = j.base as { ref?: unknown } | undefined
  return {
    number,
    state: j.state === 'closed' ? 'closed' : 'open',
    merged: j.merged === true,
    mergeable: typeof j.mergeable === 'boolean' ? j.mergeable : null,
    mergeableState: typeof j.mergeable_state === 'string' ? j.mergeable_state : 'unknown',
    headSha: typeof head?.sha === 'string' ? head.sha : '',
    ...(typeof base?.ref === 'string' ? { baseRef: base.ref } : {}),
    url: typeof j.html_url === 'string' ? j.html_url : ''
  }
}

export interface ChecksView {
  state: ChecksState
  total: number
  failed: string[]
  pending: string[]
}

interface RunLike {
  name?: unknown
  status?: unknown
  conclusion?: unknown
}
interface StatusLike {
  context?: unknown
  state?: unknown
}

/** Abschlüsse, die als bestanden gelten. Alles andere (failure, cancelled, timed_out, action_required, stale …) ist rot. */
const GOOD = new Set(['success', 'neutral', 'skipped'])

/**
 * Bewertet Check-Läufe und Commit-Status eines Stands. Rot schlägt laufend, laufend schlägt grün.
 * Ohne einen einzigen Lauf oder Status: „keine“ (der kombinierte Status heißt dann pending, zählt aber nicht).
 */
export function judgeChecks(runs: RunLike[], statuses: StatusLike[]): ChecksView {
  const failed: string[] = []
  const pending: string[] = []
  for (const r of runs) {
    const name = typeof r.name === 'string' ? r.name : 'Prüfung'
    if (r.status !== 'completed') pending.push(name)
    else if (!GOOD.has(String(r.conclusion))) failed.push(name)
  }
  // Nur der jüngste Status je Kontext zählt; GitHub liefert sie neueste zuerst.
  const seen = new Set<string>()
  for (const s of statuses) {
    const ctx = typeof s.context === 'string' ? s.context : 'Status'
    if (seen.has(ctx)) continue
    seen.add(ctx)
    if (s.state === 'pending') pending.push(ctx)
    else if (s.state !== 'success') failed.push(ctx)
  }
  const total = runs.length + seen.size
  return { state: failed.length ? 'rot' : pending.length ? 'laeuft' : total ? 'gruen' : 'keine', total, failed, pending }
}

/** Prüfungen von GitHub für einen Commit: Check-Läufe und Commit-Status. */
export async function commitChecks(repo: string, token: string, sha: string, fetchFn: FetchFn): Promise<ChecksView> {
  if (!validRepo(repo) || !/^[0-9a-f]{7,64}$/i.test(sha)) throw new GitHubError(0, 'Ungültiger Stand.')
  const runs = await call(fetchFn, token, 'GET', `/repos/${repo}/commits/${sha}/check-runs?per_page=100`)
  const status = await call(fetchFn, token, 'GET', `/repos/${repo}/commits/${sha}/status?per_page=100`)
  for (const r of [runs, status])
    if (!r.ok) throw new GitHubError(r.status, r.status === 403 || r.status === 404 ? 'Dein GitHub-Token darf die Prüfungen nicht lesen. Gib ihm die Rechte „Checks“ und „Commit statuses“ (lesen).' : `GitHub meldet Fehler ${r.status}: ${message(r.json, token)}`)
  const list = Array.isArray(runs.json?.check_runs) ? (runs.json!.check_runs as RunLike[]) : []
  const st = Array.isArray(status.json?.statuses) ? (status.json!.statuses as StatusLike[]) : []
  return judgeChecks(list, st)
}

/**
 * Pull Request nach der Freigabe zusammenführen: nur genau den Stand, den BaxOS gepusht hat (sha), nur in den
 * erwarteten Zielzweig, nur wenn GitHub „sauber“ meldet. Laufende oder rote Prüfungen, Konflikte, Schutzregeln und
 * ein Zielzweig, der weiter ist, halten an; BaxOS umgeht nichts. Meldet GitHub nach den Versuchen noch nichts
 * Eindeutiges, wird nicht zusammengeführt.
 */
export async function zusammenfuehren(
  d: { pull: () => Promise<PullInfo>; merge: () => Promise<MergeResult>; warten?: (ms: number) => Promise<void> },
  o: { nr: number; sha: string; url?: string; ziel: string; versuche?: number; abstandMs?: number }
): Promise<{ ok: true } | { fehler: string }> {
  const warten = d.warten ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  const versuche = o.versuche ?? 10
  const wo = o.url ? `: ${o.url}` : '.'
  let bereit = false
  let zuletzt = ''
  for (let i = 0; i < versuche && !bereit; i++) {
    if (i) await warten(o.abstandMs ?? 3000)
    const pull = await d.pull()
    if (pull.merged) return { ok: true }
    if (pull.state === 'closed') return { fehler: `Der Pull Request #${o.nr} ist geschlossen.` }
    if (pull.baseRef && pull.baseRef !== o.ziel) return { fehler: `Der Pull Request #${o.nr} zielt auf ${pull.baseRef}, nicht auf ${o.ziel}. BaxOS führt ihn nicht zusammen.` }
    if (pull.headSha && pull.headSha !== o.sha) return { fehler: 'Auf dem Branch liegt auf GitHub ein anderer Stand als hier. BaxOS führt nur zusammen, was es selbst gepusht hat.' }
    if (pull.mergeable === false || pull.mergeableState === 'dirty') return { fehler: `Der Pull Request #${o.nr} hat einen Konflikt mit ${o.ziel}. Löse ihn auf GitHub und führe ihn dort zusammen${wo}` }
    if (pull.mergeableState === 'blocked') return { fehler: `Das Repo verlangt vor dem Zusammenführen noch etwas, etwa eine Durchsicht oder grüne Pflicht-Prüfungen. BaxOS umgeht Schutzregeln nicht${wo}` }
    if (pull.mergeableState === 'behind') return { fehler: `${o.ziel} ist inzwischen weiter, und das Repo verlangt einen aktuellen Stand. Bring den Branch auf GitHub auf den neuen Stand${wo}` }
    if (pull.mergeableState === 'draft') return { fehler: `Der Pull Request #${o.nr} ist ein Entwurf.` }
    // unstable = Prüfungen laufen noch oder sind rot; unknown/null = GitHub rechnet noch.
    if (pull.mergeableState === 'unstable') zuletzt = `Prüfungen auf GitHub laufen noch oder sind nicht grün. Versuch es in ein paar Minuten noch einmal${wo}`
    else if (pull.mergeable === true && pull.headSha && (pull.mergeableState === 'clean' || pull.mergeableState === 'has_hooks')) bereit = true
    else zuletzt = `GitHub hat noch nicht gemeldet, ob sich der Pull Request #${o.nr} zusammenführen lässt. Versuch es gleich noch einmal.`
  }
  if (!bereit) return { fehler: zuletzt || 'GitHub hat noch nicht gemeldet, ob sich der Pull Request zusammenführen lässt.' }
  const r = await d.merge()
  if (r.merged) return { ok: true }
  // Inzwischen von Hand zusammengeführt: auch gut.
  const danach = await d.pull().catch(() => null)
  return danach?.merged ? { ok: true } : { fehler: r.reason }
}

/** Erlaubte Art des Zusammenführens im Repo: merge, sonst squash, sonst rebase (Repo-Einstellung auf GitHub). */
export async function mergeArt(repo: string, token: string, fetchFn: FetchFn): Promise<'merge' | 'squash' | 'rebase'> {
  if (!validRepo(repo)) throw new GitHubError(0, 'Ungültiges Repo.')
  const r = await call(fetchFn, token, 'GET', `/repos/${repo}`)
  const j = r.ok ? r.json : null
  if (!j) return 'merge'
  if (j.allow_merge_commit !== false) return 'merge'
  if (j.allow_squash_merge === true) return 'squash'
  if (j.allow_rebase_merge === true) return 'rebase'
  return 'merge'
}

export type MergeResult = { merged: true; sha: string } | { merged: false; reason: string; status: number }

/** Führt genau diesen Stand zusammen (sha), nie erzwungen. GitHub prüft dabei selbst Schutzregeln. */
export async function mergePull(repo: string, token: string, number: number, sha: string, title: string, fetchFn: FetchFn, method: 'merge' | 'squash' | 'rebase' = 'merge'): Promise<MergeResult> {
  if (!validRepo(repo)) throw new GitHubError(0, 'Ungültiges Repo.')
  const r = await call(fetchFn, token, 'PUT', `/repos/${repo}/pulls/${number}/merge`, { sha, merge_method: method, ...(method === 'rebase' ? {} : { commit_title: title.slice(0, 200) }) })
  if (r.ok && r.json?.merged === true) return { merged: true, sha: typeof r.json.sha === 'string' ? r.json.sha : '' }
  const why = message(r.json, token)
  if (r.status === 405) return { merged: false, status: 405, reason: `GitHub lässt das Zusammenführen nicht zu: ${why}` }
  if (r.status === 409) return { merged: false, status: 409, reason: 'Auf dem Branch liegt inzwischen ein neuerer Stand. BaxOS führt nur zusammen, was es selbst geprüft hat.' }
  if (r.status === 403 || r.status === 404) return { merged: false, status: r.status, reason: 'Dein GitHub-Token darf nicht zusammenführen. Gib ihm das Recht „Contents“ (schreiben).' }
  return { merged: false, status: r.status, reason: `GitHub meldet Fehler ${r.status}: ${why}` }
}

export type Decision = { next: 'warten'; note?: string } | { next: 'zusammenfuehren' } | { next: 'fertig' } | { next: 'offen'; reason: string }

/**
 * Was nach einer Abfrage passiert, ohne Netz entschieden. Zusammengeführt wird nur bei grünen Prüfungen
 * (oder wenn es nach der Schonfrist keine gibt) und wenn GitHub den Pull Request als sauber meldet.
 * mergeable_state laut GitHub: clean, has_hooks (zusammenführbar), unstable (Prüfungen nicht grün),
 * blocked (Schutzregel, etwa Durchsicht verlangt), behind (Zielzweig weiter), dirty (Konflikt), draft, unknown.
 */
export function decide(pull: PullInfo, checks: ChecksView, sha: string, waitedMs: number, limits: { graceMs: number; timeoutMs: number }): Decision {
  if (pull.merged) return { next: 'fertig' }
  if (pull.state === 'closed') return { next: 'offen', reason: 'Der Pull Request wurde geschlossen.' }
  if (pull.headSha && pull.headSha !== sha) return { next: 'offen', reason: 'Auf dem Branch liegt inzwischen ein neuerer Stand. BaxOS führt nur zusammen, was es selbst geprüft hat.' }
  if (checks.state === 'rot') return { next: 'offen', reason: `Prüfungen von GitHub sind rot: ${checks.failed.slice(0, 5).join(', ')}.` }
  const late = waitedMs >= limits.timeoutMs
  const minutes = Math.round(limits.timeoutMs / 60_000)
  if (checks.state === 'laeuft') return late ? { next: 'offen', reason: `Prüfungen von GitHub laufen nach ${minutes} Minuten noch: ${checks.pending.slice(0, 5).join(', ')}.` } : { next: 'warten' }
  // Keine Prüfungen: kurz abwarten, ob noch welche starten (GitHub legt sie erst nach dem Push an).
  if (checks.state === 'keine' && waitedMs < limits.graceMs) return { next: 'warten' }
  if (pull.mergeable === null || pull.mergeableState === 'unknown') return late ? { next: 'offen', reason: `GitHub hat nach ${minutes} Minuten noch nicht gemeldet, ob sich der Pull Request zusammenführen lässt.` } : { next: 'warten' }
  if (pull.mergeableState === 'dirty' || pull.mergeable === false) return { next: 'offen', reason: 'Der Pull Request hat einen Konflikt mit dem Zielzweig. BaxOS löst Konflikte nicht selbst.' }
  if (pull.mergeableState === 'blocked') return { next: 'offen', reason: 'Das Repo verlangt vor dem Zusammenführen noch etwas, etwa eine Durchsicht. BaxOS umgeht Schutzregeln nicht.' }
  if (pull.mergeableState === 'behind') return { next: 'offen', reason: 'Der Zielzweig ist inzwischen weiter, das Repo verlangt einen aktuellen Stand.' }
  if (pull.mergeableState === 'unstable') return { next: 'offen', reason: 'GitHub meldet Prüfungen, die nicht grün sind.' }
  if (pull.mergeableState === 'draft') return { next: 'offen', reason: 'Der Pull Request ist ein Entwurf.' }
  if (pull.mergeableState === 'clean' || pull.mergeableState === 'has_hooks') return { next: 'zusammenfuehren' }
  return { next: 'offen', reason: `GitHub meldet einen unbekannten Zustand (${pull.mergeableState.slice(0, 40)}).` }
}
