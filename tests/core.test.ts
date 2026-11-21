import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Ledger } from '../src/main/ledger'
import { ensureVault, parseNote, Vault } from '../src/main/vault'
import { DEFAULTS as GRAPH_DEFAULTS, groups as graphGroups, regionCenters, visible } from '../src/renderer/src/graph/model'

describe('parseNote', () => {
  it('liest Frontmatter, Titel, Team und Links', () => {
    const n = parseNote('---\ntype: decision\ntags: [a, b]\n---\n# Mahnwesen\n\nNutzt [[tokens]] und [[baxos|BaxOS]].', 'teams/coding/mahnwesen.md')
    expect(n).toMatchObject({ id: 'mahnwesen', title: 'Mahnwesen', type: 'decision', team: 'coding', tags: ['a', 'b'], links: ['tokens', 'baxos'] })
    expect(n.excerpt).toBe('Nutzt tokens und baxos.')
  })
  it('kommt ohne Frontmatter aus', () => {
    const n = parseNote('Nur Text', 'shared/x.md')
    expect(n).toMatchObject({ id: 'x', title: 'x', type: 'fact', team: 'shared', links: [] })
  })
})

describe('Vault', () => {
  const dir = mkdtempSync(join(tmpdir(), 'baxos-vault-'))
  ensureVault(dir, ['coding', 'design'])
  mkdirSync(join(dir, 'teams/coding'), { recursive: true })
  writeFileSync(join(dir, 'teams/coding/review.md'), '# Flutter-Review\n\nPrüfliste, siehe [[arbeitsweise]].')
  writeFileSync(join(dir, 'teams/design/farben.md'), '# Farben\n\nNur Tokens.')
  const v = new Vault(dir)
  v.reload()

  it('listet Startnotizen und eigene Notizen', () => {
    expect(v.list().map((n) => n.id).sort()).toEqual(['arbeitsweise', 'baxos', 'farben', 'review'])
  })
  it('sucht mit Gewichtung auf dem Titel', () => {
    expect(v.search('review')[0].id).toBe('review')
    expect(v.search('gibtesnicht')).toEqual([])
  })
  it('liefert Rückverweise', () => {
    expect(v.read('arbeitsweise')?.backlinks.sort()).toEqual(['baxos', 'review'])
  })
  it('baut einen Team-Index ohne fremde Team-Notizen', () => {
    const idx = v.indexText('coding')
    expect(idx).toContain('review')
    expect(idx).toContain('baxos')
    expect(idx).not.toContain('farben')
    expect(v.indexText('coding', 10)).toBe('')
  })
})

describe('Ledger', () => {
  it('summiert Einträge ab einem Zeitpunkt', () => {
    const l = new Ledger(join(mkdtempSync(join(tmpdir(), 'baxos-ledger-')), 'usage.jsonl'))
    const base = { model: 'sonnet', cacheWriteTokens: 0, costUsd: 0.01 }
    l.add({ ...base, at: '2026-11-20T10:00:00.000Z', team: 'coding', inputTokens: 100, outputTokens: 50, cacheReadTokens: 10 })
    l.add({ ...base, at: '2026-11-21T10:00:00.000Z', team: 'coding', inputTokens: 200, outputTokens: 20, cacheReadTokens: 5 })
    l.add({ ...base, at: '2026-11-21T11:00:00.000Z', team: 'design', inputTokens: 1, outputTokens: 2, cacheReadTokens: 0 })
    const s = l.summary(new Date('2026-11-21T00:00:00.000Z'))
    expect(s).toMatchObject({ inputTokens: 201, outputTokens: 22, cacheReadTokens: 5, runs: 2 })
    expect(s.byTeam).toEqual({ coding: { tokens: 220, runs: 1 }, design: { tokens: 3, runs: 1 } })
  })
})

describe('Vault: Netz und Schreiben', () => {
  const dir = mkdtempSync(join(tmpdir(), 'baxos-graph-'))
  ensureVault(dir, ['coding'])
  const v = new Vault(dir)
  v.reload()

  it('liefert jede Verbindung einmal und nur zu vorhandenen Notizen', () => {
    writeFileSync(join(dir, 'shared/x.md'), '# X\n\n[[baxos]] [[baxos]] [[fehlt]] [[x]]')
    v.reload()
    const g = v.graph()
    expect(g.edges.map((e) => [...e].sort().join('-')).sort()).toEqual(['arbeitsweise-baxos', 'baxos-x'])
    expect(g.nodes.find((n) => n.id === 'baxos')?.degree).toBe(2)
  })
  it('schreibt Notizen mit sauberer ID und überschreibt nie', () => {
    const a = v.write('teams/coding', 'Sitzung 2026-11-21 Mahnstufen & Größe', '# A\n\n[[baxos]]')
    const b = v.write('teams/coding', 'Sitzung 2026-11-21 Mahnstufen & Größe', '# B')
    expect(a).toBe('sitzung-2026-11-21-mahnstufen-gro-e')
    expect(b).toBe(`${a}-2`)
    expect(v.read(a)?.title).toBe('A')
    expect(v.read('baxos')?.backlinks).toContain(a)
  })
})

describe('Gedächtnis-Netz: Filter, Gruppen und Regionen', () => {
  const data = {
    nodes: [
      { id: 'a', title: 'A', team: 'coding', type: 'fact', degree: 2 },
      { id: 'b', title: 'B', team: 'coding', type: 'session', degree: 1 },
      { id: 'c', title: 'C', team: 'design', type: 'skill', degree: 1 },
      { id: 'd', title: 'D', team: 'shared', type: 'fact', degree: 0 }
    ],
    edges: [
      ['a', 'b'],
      ['a', 'c']
    ] as [string, string][]
  }
  it('filtert Sitzungen, Skills, unverbundene Notizen und ausgeblendete Gruppen', () => {
    expect(visible(data, { ...GRAPH_DEFAULTS, showSessions: false }).edges).toEqual([['a', 'c']])
    expect(visible(data, { ...GRAPH_DEFAULTS, showSkills: false, showOrphans: false }).nodes.map((n) => n.id)).toEqual(['a', 'b'])
    expect(visible(data, { ...GRAPH_DEFAULTS, hiddenTeams: ['coding'] }).nodes.map((n) => n.id)).toEqual(['c', 'd'])
  })
  it('zählt Gruppen in fester Reihenfolge mit Unterzeile', () => {
    const g = graphGroups(data.nodes, 'team')
    expect(g.map((x) => [x.key, x.count])).toEqual([['coding', 2], ['design', 1], ['shared', 1]])
    expect(g[0].name).toBe('Coding')
    expect(g[0].sub).toBe('Fakten · Sitzungen')
  })
  it('legt Wolken so, dass sie sich nicht überlappen', () => {
    const c = regionCenters([{ key: 'x', count: 400 }, { key: 'y', count: 40 }, { key: 'z', count: 4 }], 10)
    const [x, y, z] = ['x', 'y', 'z'].map((k) => c.get(k)!)
    const apart = (p: typeof x, q: typeof x): boolean => Math.hypot(p.x - q.x, p.y - q.y) >= p.r + q.r
    expect(apart(x, y) && apart(y, z) && apart(x, z)).toBe(true)
    expect(regionCenters([{ key: 'x', count: 3 }], 10).get('x')).toMatchObject({ x: 0, y: 0 })
  })
})
