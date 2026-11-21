import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { archivedText, COMPACT_KEEP, COMPACT_THRESHOLD, compactDue, compactTeam, parseFacts, selectForCompaction, sessionNotes } from '../src/main/compact'
import { indexOrder, Vault } from '../src/main/vault'

const tmp = (): string => mkdtempSync(join(tmpdir(), 'baxos-compact-'))
const day = (i: number): string => `2026-10-${String(i).padStart(2, '0')}`

function session(dir: string, team: string, i: number, extra = ''): string {
  const id = `sitzung-${day(i)}-nr-${i}`
  mkdirSync(join(dir, 'teams', team), { recursive: true })
  writeFileSync(join(dir, 'teams', team, `${id}.md`), `---\ntype: session\nteam: ${team}\ntags: [sitzung]\nupdated: ${day(i)}\n---\n# Sitzung ${i}\n\nErgebnis ${i}. ${extra}\n`)
  return id
}

describe('Auswahl für die Verdichtung', () => {
  it('erst ab mehr als der Schwelle, die neuesten bleiben, höchstens ein Stapel', () => {
    const list = Array.from({ length: COMPACT_THRESHOLD }, (_, i) => i)
    expect(selectForCompaction(list)).toEqual([])
    expect(selectForCompaction([...list, 20])).toEqual(list.slice(0, COMPACT_THRESHOLD + 1 - COMPACT_KEEP))
    expect(selectForCompaction(Array.from({ length: 60 }, (_, i) => i), 20, 10, 15)).toHaveLength(15)
  })

  it('nimmt nur aktive Sitzungsnotizen des Teams, die ältesten zuerst', () => {
    const dir = tmp()
    for (const i of [3, 1, 2]) session(dir, 'coding', i)
    session(dir, 'design', 4)
    mkdirSync(join(dir, 'teams/coding/archiv'), { recursive: true })
    writeFileSync(join(dir, 'teams/coding/archiv/alt.md'), '---\ntype: session\nteam: coding\n---\n# Alt\n')
    const v = new Vault(dir)
    v.reload()
    expect(sessionNotes(v.entries(), 'coding').map((e) => e.id)).toEqual(['sitzung-2026-10-01-nr-1', 'sitzung-2026-10-02-nr-2', 'sitzung-2026-10-03-nr-3'])
  })

  it('läuft höchstens einmal je Team und Tag', () => {
    expect(compactDue({}, 'coding', '2026-11-21')).toBe(true)
    expect(compactDue({ coding: '2026-11-21' }, 'coding', '2026-11-21')).toBe(false)
    expect(compactDue({ coding: '2026-11-20' }, 'coding', '2026-11-21')).toBe(true)
  })
})

describe('Antwort des Modells', () => {
  it('nimmt nur brauchbare Einträge und bekannte Quellen', () => {
    const t = 'Hier: {"fakten": [{"titel": "Mieterliste", "punkte": ["Join statt Einzelabfragen", ""], "quellen": ["a", "fremd"]}, {"titel": "", "punkte": ["x"]}, {"titel": "Leer", "punkte": []}]}'
    expect(parseFacts(t, ['a', 'b'])).toEqual([{ titel: 'Mieterliste', punkte: ['Join statt Einzelabfragen'], quellen: ['a'] }])
    expect(parseFacts('kein json', ['a'])).toBeNull()
    expect(parseFacts('{"fakten": []}', ['a'])).toBeNull()
  })

  it('setzt Archiv-Felder im Frontmatter, ohne andere zu verlieren', () => {
    const t = archivedText('---\ntype: session\narchived: false\n---\n# X\n', '2026-11-21', ['f1'])
    expect(t).toBe('---\ntype: session\narchived: true\narchived_on: 2026-11-21\nsummarized_in: [f1]\n---\n# X\n')
    expect(archivedText('# Ohne\n', '2026-11-21', [])).toMatch(/^---\narchived: true\narchived_on: 2026-11-21\n---\n# Ohne/)
  })
})

describe('Verdichtung eines Teams', () => {
  const facts = (ids: string[]): string => JSON.stringify({ fakten: [{ titel: 'Abfragen der Mieterliste', punkte: ['Join über units und balances'], quellen: ids.slice(0, 3) }, { titel: 'Mahnwesen', punkte: ['Saldo einmal laden'], quellen: [] }] })

  it('fasst die ältesten zusammen, verschiebt sie ins Archiv und lässt Verweise gültig', async () => {
    const dir = tmp()
    const ids = Array.from({ length: 22 }, (_, i) => session(dir, 'coding', i + 1))
    mkdirSync(join(dir, 'shared'), { recursive: true })
    writeFileSync(join(dir, 'shared/verweis.md'), `---\ntype: fact\n---\n# Verweis\n\nSiehe [[${ids[0]}]].\n`)
    const v = new Vault(dir)
    let prompt = ''
    const r = await compactTeam({ vault: v, team: 'coding', today: '2026-11-21', isBusy: () => false, summarize: async (_s, p) => ((prompt = p), facts(ids)) })
    expect(r.status).toBe('ok')
    if (r.status !== 'ok') return
    expect(r.archived).toEqual(ids.slice(0, 22 - COMPACT_KEEP))
    expect(r.facts).toHaveLength(2)
    expect(prompt).toContain(ids[0])
    expect(prompt).not.toContain(ids[21])
    // Nichts gelöscht: Original liegt im Archiv mit gleicher ID und Feld im Frontmatter.
    expect(existsSync(join(dir, 'teams/coding', `${ids[0]}.md`))).toBe(false)
    const moved = readFileSync(join(dir, 'teams/coding/archiv', `${ids[0]}.md`), 'utf8')
    expect(moved).toContain('archived: true')
    expect(moved).toContain('Ergebnis 1.')
    const n = v.read(ids[0])!
    expect(n.archived).toBe(true)
    expect(v.read('verweis')!.links).toEqual([ids[0]])
    expect(v.graph().edges).toContainEqual(['verweis', ids[0]])
    expect(v.graph().nodes.find((x) => x.id === ids[0])!.archived).toBe(true)
    // Faktennotiz verweist auf ihre Quellen, ohne Quellenangabe auf alle.
    const f1 = v.read(r.facts[0])!
    expect(f1.type).toBe('fact')
    expect(f1.links).toEqual(ids.slice(0, 3))
    expect(v.read(r.facts[1])!.links).toHaveLength(12)
    // Neueste bleiben, das Archiv fehlt im Index.
    expect(sessionNotes(v.entries(), 'coding')).toHaveLength(COMPACT_KEEP)
    expect(v.indexText('coding', 100_000)).not.toContain(`- ${ids[0]} (`)
    expect(v.indexText('coding', 100_000)).toContain(ids[21])
  })

  it('verändert nichts, wenn das Modell scheitert, Unbrauchbares liefert oder das Team arbeitet', async () => {
    const dir = tmp()
    const ids = Array.from({ length: 21 }, (_, i) => session(dir, 'coding', i + 1))
    const v = new Vault(dir)
    expect((await compactTeam({ vault: v, team: 'coding', today: 'x', isBusy: () => false, summarize: async () => { throw new Error('kein Netz') } })).status).toBe('fehler')
    expect((await compactTeam({ vault: v, team: 'coding', today: 'x', isBusy: () => false, summarize: async () => 'Entschuldigung' })).status).toBe('fehler')
    expect((await compactTeam({ vault: v, team: 'coding', today: 'x', isBusy: () => true, summarize: async () => facts(ids) })).status).toBe('beschaeftigt')
    let busy = false
    expect((await compactTeam({ vault: v, team: 'coding', today: 'x', isBusy: () => busy, summarize: async () => ((busy = true), facts(ids)) })).status).toBe('beschaeftigt')
    v.reload()
    expect(sessionNotes(v.entries(), 'coding')).toHaveLength(21)
    expect(v.entries().filter((e) => e.type === 'fact')).toHaveLength(0)
    expect((await compactTeam({ vault: v, team: 'design', today: 'x', isBusy: () => false, summarize: async () => '' })).status).toBe('nichts')
  })

  it('nach einem Abbruch zwischen Faktennotiz und Verschieben wird nur noch verschoben', async () => {
    const dir = tmp()
    const ids = Array.from({ length: 21 }, (_, i) => session(dir, 'coding', i + 1))
    writeFileSync(join(dir, 'teams/coding/fakten-alt.md'), `---\ntype: fact\nteam: coding\ntags: [verdichtet]\n---\n# Alt\n\nZusammengefasst aus: ${ids.slice(0, 11).map((i) => `[[${i}]]`).join(' ')}\n`)
    const v = new Vault(dir)
    let called = false
    const r = await compactTeam({ vault: v, team: 'coding', today: 'x', isBusy: () => false, summarize: async () => ((called = true), '') })
    expect(called).toBe(false)
    expect(r).toMatchObject({ status: 'ok', facts: [] })
    expect(v.read(ids[0])!.archived).toBe(true)
    expect(readFileSync(join(dir, 'teams/coding/archiv', `${ids[0]}.md`), 'utf8')).toContain('summarized_in: [fakten-alt]')
  })
})

describe('Index nach Nutzen', () => {
  it('eigene Notizen zuerst, Fakten vor Sitzungen, Neueres vor Älterem, kein Archiv, fremde Teams fehlen', () => {
    const n = (title: string, team: string, type: string, updated: string, archived = false) => ({ title, team, type, updated, archived })
    const out = indexOrder(
      [
        n('Sitzung alt', 'coding', 'session', '2026-01-01'),
        n('Sitzung neu', 'coding', 'session', '2026-11-01'),
        n('Gemeinsamer Fakt', 'shared', 'fact', '2026-11-20'),
        n('Eigener Fakt alt', 'coding', 'fact', '2026-01-01'),
        n('Eigener Fakt neu', 'coding', 'decision', '2026-11-01'),
        n('Eigenes Lernen', 'coding', 'learning', '2026-11-21'),
        n('Archiv', 'coding', 'session', '2026-11-21', true),
        n('Design', 'design', 'fact', '2026-11-21'),
        n('Kern', 'core', 'entity', '2025-01-01')
      ],
      'coding'
    ).map((x) => x.title)
    expect(out).toEqual(['Eigener Fakt neu', 'Eigener Fakt alt', 'Eigenes Lernen', 'Gemeinsamer Fakt', 'Kern', 'Sitzung neu', 'Sitzung alt'])
  })

  it('schneidet am unwichtigen Ende ab', () => {
    const dir = tmp()
    for (let i = 1; i <= 30; i++) session(dir, 'coding', i, 'x'.repeat(100))
    mkdirSync(join(dir, 'teams/coding'), { recursive: true })
    writeFileSync(join(dir, 'teams/coding/regel.md'), '---\ntype: decision\nteam: coding\nupdated: 2020-01-01\n---\n# Regel\n\nImmer mit Tests.\n')
    const v = new Vault(dir)
    v.reload()
    const text = v.indexText('coding', 400)
    expect(text.split('\n')[0]).toContain('regel (decision)')
    expect(text).toContain('nr-30')
    expect(text).not.toContain('nr-1 ')
    expect(text.length).toBeLessThanOrEqual(400)
  })
})
