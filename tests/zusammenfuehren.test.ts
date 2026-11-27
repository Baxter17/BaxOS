import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Attention } from '../src/main/attention'
import { zusammenfuehren, type MergeResult, type PullInfo } from '../src/main/github'
import { ergebnisAktionen } from '../src/main/pipeline'

const pull = (o: Partial<PullInfo> = {}): PullInfo => ({ number: 7, state: 'open', merged: false, mergeable: true, mergeableState: 'clean', headSha: 'abc', baseRef: 'main', url: 'https://github.com/a/b/pull/7', ...o })

describe('0.49.1: Pull Request nach der Freigabe zusammenführen', () => {
  const lauf = async (antworten: PullInfo[], merge: MergeResult = { merged: true, sha: 'm1' }) => {
    let i = 0
    let gemerged = 0
    const gewartet: number[] = []
    const r = await zusammenfuehren(
      { pull: async () => antworten[Math.min(i++, antworten.length - 1)], merge: async () => ((gemerged++), merge), warten: async (ms) => void gewartet.push(ms) },
      { nr: 7, sha: 'abc', url: 'https://github.com/a/b/pull/7', ziel: 'main' }
    )
    return { r, gemerged, gewartet }
  }
  it('wartet, bis GitHub die Prüfung fertig hat, und führt dann genau den gepushten Stand zusammen', async () => {
    const x = await lauf([pull({ mergeable: null, mergeableState: 'unknown' }), pull({ mergeable: null, mergeableState: 'unknown' }), pull()])
    expect(x.r).toEqual({ ok: true })
    expect(x.gemerged).toBe(1)
    expect(x.gewartet).toEqual([3000, 3000])
  })
  it('führt nie zusammen, solange GitHub nichts Eindeutiges meldet oder Prüfungen laufen oder rot sind', async () => {
    const offen = await lauf([pull({ mergeable: null, mergeableState: 'unknown' })])
    expect(offen.r).toEqual({ fehler: expect.stringMatching(/noch nicht gemeldet/) })
    expect(offen.gemerged).toBe(0)
    expect(offen.gewartet).toHaveLength(9)
    const rot = await lauf([pull({ mergeableState: 'unstable' })])
    expect(rot.r).toEqual({ fehler: expect.stringMatching(/Prüfungen auf GitHub laufen noch oder sind nicht grün/) })
    expect(rot.gemerged).toBe(0)
    // Erst grün nach einer Weile: dann ja.
    expect((await lauf([pull({ mergeableState: 'unstable' }), pull()])).r).toEqual({ ok: true })
    // Ohne bekannten Stand auf GitHub auch nicht.
    expect((await lauf([pull({ headSha: '' })])).gemerged).toBe(0)
  })
  it('hält an bei Schutzregeln, veraltetem Branch, Entwurf und falschem Zielzweig', async () => {
    for (const [o, text] of [[{ mergeableState: 'blocked' }, /Schutzregeln/], [{ mergeableState: 'behind' }, /inzwischen weiter/], [{ mergeableState: 'draft' }, /Entwurf/], [{ baseRef: 'release' }, /zielt auf release, nicht auf main/]] as const) {
      const x = await lauf([pull(o)])
      expect(x.r, JSON.stringify(o)).toEqual({ fehler: expect.stringMatching(text) })
      expect(x.gemerged).toBe(0)
    }
  })
  it('führt nichts zusammen bei Konflikt, fremdem Stand oder geschlossenem Pull Request', async () => {
    expect((await lauf([pull({ mergeable: false })])).r).toEqual({ fehler: expect.stringMatching(/Konflikt mit main.*führe ihn dort zusammen.*pull\/7/) })
    const fremd = await lauf([pull({ headSha: 'anders' })])
    expect(fremd.r).toEqual({ fehler: expect.stringMatching(/anderer Stand/) })
    expect(fremd.gemerged).toBe(0)
    expect((await lauf([pull({ state: 'closed' })])).r).toEqual({ fehler: expect.stringMatching(/geschlossen/) })
  })
  it('schon zusammengeführt (etwa von Hand) zählt als Erfolg, ein abgelehnter Merge nennt den Grund', async () => {
    const schon = await lauf([pull({ merged: true })])
    expect(schon).toMatchObject({ r: { ok: true }, gemerged: 0 })
    const verboten = await lauf([pull(), pull()], { merged: false, status: 403, reason: 'Dein GitHub-Token darf nicht zusammenführen.' })
    expect(verboten.r).toEqual({ fehler: 'Dein GitHub-Token darf nicht zusammenführen.' })
    const inzwischen = await lauf([pull(), pull({ merged: true })], { merged: false, status: 405, reason: 'x' })
    expect(inzwischen.r).toEqual({ ok: true })
  })
})

describe('0.49.1: Knöpfe bei „Ergebnis prüfen“', () => {
  it('vorn steht „Freigeben und zusammenführen“, beim BaxOS-Team bleibt der Pull Request vorn', () => {
    const video = ergebnisAktionen('content')
    expect(video.map((a) => a.id)).toEqual(['open', 'approve-merge', 'approve-pr', 'approve-push', 'discard'])
    expect(video.find((a) => a.primary)?.id).toBe('approve-merge')
    expect(ergebnisAktionen('baxos').find((a) => a.primary)?.id).toBe('approve-pr')
  })
  it('offene Einträge aus der alten Version bekommen den neuen Knopf, erledigte nicht', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'att-')), 'attention.json')
    const a = new Attention(file, () => {})
    const alt = [{ id: 'open', label: 'Änderungen ansehen' }, { id: 'approve-pr', label: 'Freigeben und Pull Request erstellen', primary: true }, { id: 'approve-push', label: 'Freigeben und pushen' }, { id: 'discard', label: 'Verwerfen' }]
    const offen = a.add({ team: '3d', taskId: 't1', kind: 'ergebnis', title: 'Ergebnis prüfen', detail: 'x', actions: alt })
    const erledigt = a.add({ team: '3d', taskId: 't2', kind: 'ergebnis', title: 'Ergebnis prüfen', detail: 'y', actions: alt })
    a.resolve(erledigt.id, 'approve-push')
    const passt = (i: { kind: string; actions: { id: string }[] }) => i.kind === 'ergebnis' && i.actions.some((x) => x.id === 'approve-pr') && !i.actions.some((x) => x.id === 'approve-merge')
    new Attention(file, () => {}).aktionenErneuern(passt, (i) => ergebnisAktionen(i.team))
    const b = new Attention(file, () => {})
    expect(b.get(offen.id)?.actions.map((x) => x.id)).toContain('approve-merge')
    expect(b.get(erledigt.id)?.actions.map((x) => x.id)).not.toContain('approve-merge')
    // Ein zweiter Lauf ändert nichts mehr.
    let gespeichert = 0
    new Attention(file, () => void gespeichert++).aktionenErneuern(passt, (i) => ergebnisAktionen(i.team))
    expect(gespeichert).toBe(0)
  })
})

describe('0.49.1: erlaubte Art des Zusammenführens', () => {
  const repo = (j: Record<string, unknown> | null, status = 200) => (async () => new Response(j ? JSON.stringify(j) : '', { status, headers: { 'content-type': 'application/json' } })) as never
  it('nimmt merge, sonst squash, sonst rebase, im Zweifel merge', async () => {
    const { mergeArt } = await import('../src/main/github')
    expect(await mergeArt('a/b', 't', repo({ allow_merge_commit: true, allow_squash_merge: true }))).toBe('merge')
    expect(await mergeArt('a/b', 't', repo({ allow_merge_commit: false, allow_squash_merge: true }))).toBe('squash')
    expect(await mergeArt('a/b', 't', repo({ allow_merge_commit: false, allow_squash_merge: false, allow_rebase_merge: true }))).toBe('rebase')
    expect(await mergeArt('a/b', 't', repo(null, 404))).toBe('merge')
  })
})
