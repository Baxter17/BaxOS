import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Attention } from '../src/main/attention'
import { ergebnisAktionen } from '../src/main/pipeline'


// LIEFERN: Das Zusammenführen nach „Freigeben“ läuft jetzt über liefern.ts (Tests in liefern.test.ts).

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
