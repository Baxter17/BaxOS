import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { MotionBoard } from '../src/shared/types'
import { Library, motionBrief, MUTE_AFTER } from '../src/main/library'
import { Skills } from '../src/main/skills'
import { Vault } from '../src/main/vault'

const tmp = (): string => mkdtempSync(join(tmpdir(), 'baxos-learn-'))

describe('Skills', () => {
  it('legt an, verbessert mit neuer Version und holt alte Versionen zurück, ohne etwas zu überschreiben', () => {
    const dir = tmp()
    const s = new Skills(dir)
    const a = s.create('marketing', 'Ad-Hook', 'Kurze Hooks für Video-Ads', '1. Problem nennen\n2. Zahl nennen', { today: '2026-11-21' })!
    expect(a).toMatchObject({ slug: 'ad-hook', version: '1.0.0', versions: ['1.0.0'] })
    expect(s.improve('marketing', 'ad-hook', '1. Problem nennen\n2. Zahl nennen', 'nichts')!.version).toBe('1.0.0')
    const b = s.improve('marketing', 'ad-hook', '1. Problem nennen\n2. Zahl belegen', 'Zahl muss belegt sein', '2026-11-22')!
    expect(b).toMatchObject({ version: '1.1.0', versions: ['1.0.0', '1.1.0'], updated: '2026-11-22' })
    expect(s.body('marketing', 'ad-hook', '1.0.0')).toContain('Zahl nennen')
    const c = s.rollback('marketing', 'ad-hook', '1.0.0')!
    expect(c.version).toBe('1.2.0')
    expect(s.body('marketing', 'ad-hook')).toContain('Zahl nennen')
    expect(s.body('marketing', 'ad-hook', '1.1.0')).toContain('Zahl belegen')
    expect(s.rollback('marketing', 'ad-hook', '9.9.9')).toBeNull()
    expect(readFileSync(join(dir, 'skills/marketing/ad-hook/CHANGELOG.md'), 'utf8').trim().split('\n')).toHaveLength(3)
    expect(s.create('marketing', 'Ad Hook', 'x', 'neuer Text')!.version).toBe('1.3.0')
    expect(s.create('marketing', ' ', 'x', 'y')).toBeNull()
  })

  it('kopiert einen Skill in ein anderes Team und merkt sich die Herkunft', () => {
    const s = new Skills(tmp())
    s.create('marketing', 'Ad-Hook', 'Hooks', 'Schritte')
    const c = s.copyTo('marketing', 'ad-hook', 'content')!
    expect(c).toMatchObject({ team: 'content', version: '1.0.0', derivedFrom: 'marketing/ad-hook' })
    expect(s.copyTo('marketing', 'ad-hook', 'marketing')).toBeNull()
    expect(s.list().map((x) => x.team)).toEqual(['content', 'marketing'])
    expect(s.indexText('content')).toContain('Ad-Hook: Hooks')
    expect(s.indexText('coding')).toBe('')
  })

  it('erscheint im Gedächtnis-Netz mit eindeutiger ID, Versionen und Changelog nicht', () => {
    const dir = tmp()
    const s = new Skills(dir)
    s.create('marketing', 'Ad-Hook', 'Hooks', 'Siehe [[baxos]]')
    s.create('content', 'Ad-Hook', 'Hooks', 'Text')
    s.improve('content', 'ad-hook', 'Text 2', 'x')
    const v = new Vault(dir)
    v.reload()
    expect(v.ids().sort()).toEqual(['skill-content-ad-hook', 'skill-marketing-ad-hook'])
    expect(v.read('skill-marketing-ad-hook')).toMatchObject({ type: 'skill', team: 'marketing', title: 'Skill: Ad-Hook', links: ['baxos'] })
  })
})

describe('Workflows und Vorschläge', () => {
  it('speichert einen Plan als Workflow und baut daraus einen Lauf für ein anderes Team', () => {
    const file = join(tmp(), 'library.json')
    const l = new Library(file)
    const w = l.saveWorkflow('marketing', 'Drei Hooks', { komplexitaet: 'S', modell: 'standard', kriterien: ['Drei Hooks'], auftrag: 'Schreibe drei Hooks.' })
    const p = l.planFor(w.id, 'Thema Nebenkosten')!
    expect(p.plan.auftrag).toContain('Schreibe drei Hooks.')
    expect(p.plan.auftrag).toContain('Thema Nebenkosten')
    expect(p.plan.kriterien).toEqual(['Drei Hooks'])
    expect(new Library(file).workflows()[0].runs).toBe(1)
    expect(l.planFor('fehlt', '')).toBeNull()
  })

  it('schlägt nichts doppelt vor, hält das Tageslimit und schweigt nach drei Ablehnungen', () => {
    let day = '2026-11-21'
    const l = new Library(join(tmp(), 'library.json'), () => new Date(`${day}T10:00:00Z`))
    const base = { kind: 'skill' as const, title: 't', fromTeam: 'marketing' as const, toTeam: 'content' as const, why: 'w' }
    expect(l.suggest({ ...base, ref: 'marketing/a' })).not.toBeNull()
    expect(l.suggest({ ...base, ref: 'marketing/a' })).toBeNull()
    expect(l.suggest({ ...base, toTeam: 'marketing', ref: 'marketing/z' })).toBeNull()
    for (const r of ['b', 'c', 'd', 'e']) expect(l.suggest({ ...base, ref: `marketing/${r}` })).not.toBeNull()
    expect(l.suggest({ ...base, ref: 'marketing/f' })).toBeNull()
    day = '2026-11-22'
    const open = l.suggestions().filter((s) => s.status === 'offen')
    for (const s of open.slice(0, MUTE_AFTER)) expect(l.decide(s.id, false)!.status).toBe('abgelehnt')
    expect(l.decide(open[0].id, true)).toBeNull()
    expect(l.suggest({ ...base, ref: 'marketing/g' })).toBeNull()
    expect(l.suggest({ ...base, toTeam: 'design', ref: 'marketing/g' })).not.toBeNull()
    expect(l.decide(open[3].id, true)!.status).toBe('angenommen')
  })
})

describe('Motion-Board', () => {
  const board: MotionBoard = {
    id: 'm1',
    name: 'Ad Mahnwesen',
    nodes: [
      { id: 'r', type: 'referenz', x: 0, y: 0, data: { cardId: 'c1' } },
      { id: 'p', type: 'prompt', x: 0, y: 0, data: { text: 'Dunkles Dashboard, ruhige Kamerafahrt' } },
      { id: 'g', type: 'generierung', x: 0, y: 0, data: { art: 'video', dauer: 8, format: '9:16' } },
      { id: 'e', type: 'ergebnis', x: 0, y: 0, data: {} }
    ],
    edges: [
      { id: '1', source: 'r', target: 'p' },
      { id: '2', source: 'p', target: 'g' },
      { id: '3', source: 'g', target: 'e' }
    ]
  }
  it('baut aus dem Netz einen Auftrag mit Prompt, Referenz und Kostenhinweis', () => {
    const r = motionBrief(board, (id) => (id === 'c1' ? 'Dashboard dunkel' : null))
    expect('text' in r && r.text).toContain('Video, 8 Sekunden, Format 9:16')
    expect('text' in r && r.text).toContain('Dunkles Dashboard, ruhige Kamerafahrt')
    expect('text' in r && r.text).toContain('c1 (Dashboard dunkel)')
    expect('text' in r && r.text).toContain('Kosten')
  })
  it('meldet fehlende Teile, statt etwas zu starten', () => {
    expect(motionBrief({ ...board, nodes: board.nodes.filter((n) => n.type !== 'generierung') }, () => null)).toEqual({ error: 'Das Board hat keinen Generierungs-Knoten.' })
    expect(motionBrief({ ...board, edges: board.edges.filter((e) => e.id !== '2') }, () => null)).toEqual({ error: 'Generierung 1 hat keinen verbundenen Prompt mit Text.' })
    const loop = { ...board, edges: [...board.edges, { id: '4', source: 'g', target: 'r' }] }
    expect('text' in motionBrief(loop, () => null)).toBe(true)
  })
})
