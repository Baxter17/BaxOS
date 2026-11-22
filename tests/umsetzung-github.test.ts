import { describe, expect, it } from 'vitest'
import { commitChecks, decide, getPull, judgeChecks, mergePull, prNumber, type FetchFn, type PullInfo } from '../src/main/github'

const TOKEN = 'ghp_GEHEIMESTOKEN0123456789'
const SHA = 'a'.repeat(40)
const LIM = { graceMs: 60_000, timeoutMs: 30 * 60_000 }
const pull = (patch: Partial<PullInfo> = {}): PullInfo => ({ number: 7, state: 'open', merged: false, mergeable: true, mergeableState: 'clean', headSha: SHA, url: 'https://github.com/baxter17/app/pull/7', ...patch })
const green = { state: 'gruen' as const, total: 2, failed: [], pending: [] }

describe('Prüfungen von GitHub bewerten', () => {
  it('rot schlägt laufend, laufend schlägt grün, ohne alles: keine', () => {
    expect(judgeChecks([{ name: 'test', status: 'completed', conclusion: 'success' }], [])).toMatchObject({ state: 'gruen', total: 1 })
    expect(judgeChecks([{ name: 'test', status: 'in_progress', conclusion: null }, { name: 'lint', status: 'completed', conclusion: 'success' }], [])).toMatchObject({ state: 'laeuft', pending: ['test'] })
    expect(judgeChecks([{ name: 'test', status: 'queued' }, { name: 'build', status: 'completed', conclusion: 'failure' }], [])).toMatchObject({ state: 'rot', failed: ['build'] })
    for (const c of ['cancelled', 'timed_out', 'action_required', 'stale']) expect(judgeChecks([{ name: 'x', status: 'completed', conclusion: c }], []).state, c).toBe('rot')
    for (const c of ['neutral', 'skipped']) expect(judgeChecks([{ name: 'x', status: 'completed', conclusion: c }], []).state, c).toBe('gruen')
    expect(judgeChecks([], [])).toMatchObject({ state: 'keine', total: 0 })
  })
  it('zählt je Kontext nur den jüngsten Commit-Status', () => {
    expect(judgeChecks([], [{ context: 'ci', state: 'success' }, { context: 'ci', state: 'failure' }])).toMatchObject({ state: 'gruen', total: 1 })
    expect(judgeChecks([], [{ context: 'ci', state: 'pending' }])).toMatchObject({ state: 'laeuft' })
    expect(judgeChecks([], [{ context: 'ci', state: 'error' }])).toMatchObject({ state: 'rot', failed: ['ci'] })
  })
})

describe('Entscheidung nach einer Abfrage', () => {
  it('führt nur bei grünen Prüfungen und sauberem Pull Request zusammen', () => {
    expect(decide(pull(), green, SHA, 0, LIM)).toEqual({ next: 'zusammenfuehren' })
    expect(decide(pull({ mergeableState: 'has_hooks' }), green, SHA, 0, LIM)).toEqual({ next: 'zusammenfuehren' })
  })
  it('rote Prüfungen: nie zusammenführen', () => {
    expect(decide(pull(), { state: 'rot', total: 2, failed: ['test'], pending: [] }, SHA, 0, LIM)).toMatchObject({ next: 'offen' })
    expect(decide(pull({ mergeableState: 'unstable' }), green, SHA, 0, LIM)).toMatchObject({ next: 'offen' })
  })
  it('laufende Prüfungen: warten, nach der Frist offen lassen', () => {
    const running = { state: 'laeuft' as const, total: 1, failed: [], pending: ['test'] }
    expect(decide(pull({ mergeableState: 'blocked' }), running, SHA, 0, LIM)).toEqual({ next: 'warten' })
    expect(decide(pull(), running, SHA, LIM.timeoutMs, LIM)).toMatchObject({ next: 'offen', reason: expect.stringMatching(/30 Minuten/) })
  })
  it('ohne Prüfungen erst nach der Schonfrist, dann gilt die eigene Projektprüfung', () => {
    const none = { state: 'keine' as const, total: 0, failed: [], pending: [] }
    expect(decide(pull(), none, SHA, 10_000, LIM)).toEqual({ next: 'warten' })
    expect(decide(pull(), none, SHA, LIM.graceMs, LIM)).toEqual({ next: 'zusammenfuehren' })
  })
  it('Schutzregel, Konflikt, Zielzweig weiter, Entwurf, neuer Stand, geschlossen: offen lassen', () => {
    expect(decide(pull({ mergeableState: 'blocked' }), green, SHA, 0, LIM)).toMatchObject({ next: 'offen', reason: expect.stringMatching(/Durchsicht/) })
    expect(decide(pull({ mergeableState: 'dirty', mergeable: false }), green, SHA, 0, LIM)).toMatchObject({ next: 'offen', reason: expect.stringMatching(/Konflikt/) })
    expect(decide(pull({ mergeableState: 'behind' }), green, SHA, 0, LIM)).toMatchObject({ next: 'offen' })
    expect(decide(pull({ mergeableState: 'draft' }), green, SHA, 0, LIM)).toMatchObject({ next: 'offen' })
    expect(decide(pull({ headSha: 'b'.repeat(40) }), green, SHA, 0, LIM)).toMatchObject({ next: 'offen', reason: expect.stringMatching(/neuerer Stand/) })
    expect(decide(pull({ state: 'closed' }), green, SHA, 0, LIM)).toMatchObject({ next: 'offen' })
  })
  it('noch nicht berechnet: warten; schon zusammengeführt: fertig', () => {
    expect(decide(pull({ mergeable: null, mergeableState: 'unknown' }), green, SHA, 0, LIM)).toEqual({ next: 'warten' })
    expect(decide(pull({ merged: true, state: 'closed' }), green, SHA, 0, LIM)).toEqual({ next: 'fertig' })
  })
})

describe('GitHub-Aufrufe', () => {
  const calls: { url: string; method: string; headers: Record<string, string>; body?: string }[] = []
  const fetchFn =
    (answers: Record<string, { status: number; json: unknown }>): FetchFn =>
    async (url, init) => {
      calls.push({ url, ...init })
      const key = `${init.method} ${url.replace('https://api.github.com', '')}`
      const a = answers[key] ?? { status: 404, json: { message: 'Not Found' } }
      return { ok: a.status < 300, status: a.status, json: async () => a.json }
    }

  it('liest Pull Request, Check-Läufe und Status mit Token nur in der Kopfzeile', async () => {
    const f = fetchFn({
      'GET /repos/baxter17/app/pulls/7': { status: 200, json: { state: 'open', merged: false, mergeable: true, mergeable_state: 'clean', head: { sha: SHA }, html_url: 'https://github.com/baxter17/app/pull/7' } },
      [`GET /repos/baxter17/app/commits/${SHA}/check-runs?per_page=100`]: { status: 200, json: { total_count: 1, check_runs: [{ name: 'test', status: 'completed', conclusion: 'success' }] } },
      [`GET /repos/baxter17/app/commits/${SHA}/status?per_page=100`]: { status: 200, json: { state: 'pending', total_count: 0, statuses: [] } }
    })
    expect(await getPull('baxter17/app', TOKEN, 7, f)).toMatchObject({ mergeable: true, mergeableState: 'clean', headSha: SHA })
    expect(await commitChecks('baxter17/app', TOKEN, SHA, f)).toMatchObject({ state: 'gruen', total: 1 })
    for (const c of calls) {
      expect(c.headers.Authorization).toBe(`Bearer ${TOKEN}`)
      expect(c.url).not.toContain(TOKEN)
    }
  })
  it('meldet fehlende Rechte für Prüfungen verständlich', async () => {
    const f = fetchFn({ [`GET /repos/baxter17/app/commits/${SHA}/check-runs?per_page=100`]: { status: 403, json: { message: `Resource not accessible ${TOKEN}` } }, [`GET /repos/baxter17/app/commits/${SHA}/status?per_page=100`]: { status: 200, json: { statuses: [] } } })
    await expect(commitChecks('baxter17/app', TOKEN, SHA, f)).rejects.toThrow(/Checks/)
  })
  it('führt genau den geprüften Stand zusammen und übersetzt Absagen', async () => {
    calls.length = 0
    const ok = fetchFn({ 'PUT /repos/baxter17/app/pulls/7/merge': { status: 200, json: { merged: true, sha: 'c'.repeat(40), message: 'Pull Request successfully merged' } } })
    expect(await mergePull('baxter17/app', TOKEN, 7, SHA, 'Umsetzung', ok)).toEqual({ merged: true, sha: 'c'.repeat(40) })
    expect(JSON.parse(calls[0].body!)).toEqual({ sha: SHA, merge_method: 'merge', commit_title: 'Umsetzung' })
    const no = (status: number): FetchFn => fetchFn({ 'PUT /repos/baxter17/app/pulls/7/merge': { status, json: { message: `Nope ${TOKEN}` } } })
    const r405 = await mergePull('baxter17/app', TOKEN, 7, SHA, 'x', no(405))
    expect(r405).toMatchObject({ merged: false, status: 405 })
    expect(JSON.stringify(r405)).not.toContain(TOKEN)
    expect(await mergePull('baxter17/app', TOKEN, 7, SHA, 'x', no(409))).toMatchObject({ merged: false, reason: expect.stringMatching(/neuerer Stand/) })
    expect(await mergePull('baxter17/app', TOKEN, 7, SHA, 'x', no(403))).toMatchObject({ merged: false, reason: expect.stringMatching(/Contents/) })
  })
  it('liest die Nummer aus der Adresse', () => {
    expect(prNumber('https://github.com/baxter17/app/pull/42')).toBe(42)
    expect(prNumber('https://github.com/baxter17/app/pull/42/files')).toBe(42)
    expect(prNumber('https://evil.example/baxter17/app/pull/42')).toBeNull()
  })
})
