import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Library } from '../src/main/library'
import { entferneSkill, mitgelieferteSkills } from '../src/main/skillEntfernen'
import { Skills } from '../src/main/skills'

function welt() {
  const dir = mkdtempSync(join(tmpdir(), 'baxos-skill-weg-'))
  const skills = new Skills(dir)
  for (const team of ['content', 'marketing'] as const) skills.create(team, 'Content Motion Design', 'Regeln', 'Schritt 1')
  const weg: string[] = []
  const papierkorb = async (p: string): Promise<void> => {
    weg.push(p)
    rmSync(p, { recursive: true })
  }
  return { skills, weg, papierkorb }
}
const slug = 'content-motion-design'

describe('Skill aus einem Team entfernen', () => {
  it('entfernt nur im genannten Team, der gleichnamige bleibt', async () => {
    const w = welt()
    expect(await entferneSkill({ skills: w.skills, mitgeliefert: new Set(), papierkorb: w.papierkorb }, 'content', slug)).toBe('')
    expect(w.weg).toHaveLength(1)
    expect(w.skills.list('content').some((s) => s.slug === slug)).toBe(false)
    expect(w.skills.list('marketing').some((s) => s.slug === slug)).toBe(true)
    expect(existsSync(w.skills.folder('marketing', slug))).toBe(true)
  })
  it('lehnt Mitgeliefertes, Unbekanntes und Pfad-Tricks ab', async () => {
    const w = welt()
    const d = { skills: w.skills, mitgeliefert: new Set([`content/${slug}`]), papierkorb: w.papierkorb }
    expect(await entferneSkill(d, 'content', slug)).toContain('liefert BaxOS mit')
    expect(await entferneSkill(d, 'marketing', 'gibt-es-nicht')).toContain('nicht mehr')
    for (const s of ['../content', '..', '', 'a/b']) expect(await entferneSkill(d, 'marketing', s), s).toContain('nicht mehr')
    expect(w.weg).toEqual([])
  })
  it('meldet einen Fehler des Papierkorbs und lässt den Skill stehen', async () => {
    const w = welt()
    const fehler = await entferneSkill({ skills: w.skills, mitgeliefert: new Set(), papierkorb: () => Promise.reject(new Error('gesperrt')) }, 'content', slug)
    expect(fehler).toContain('Papierkorb')
    expect(w.skills.list('content').some((s) => s.slug === slug)).toBe(true)
  })
  it('kennt die mitgelieferten Skills, content-motion-design gehört nicht dazu', () => {
    const set = mitgelieferteSkills(join(__dirname, '..'))
    expect(set.size).toBeGreaterThan(3)
    expect([...set].some((x) => x.startsWith('baxos/'))).toBe(true)
    expect(set.has(`content/${slug}`)).toBe(false)
  })
  it('zieht offene Vorschläge zum Skill zurück, ohne Ablehnung und ohne andere Teams', () => {
    const lib = new Library(join(mkdtempSync(join(tmpdir(), 'baxos-lib-')), 'l.json'))
    for (const team of ['content', 'marketing'] as const) lib.proposeSkill({ kind: 'skill-update', team, title: 't', why: 'w', payload: { name: 'n', slug, body: 'b' } as never })
    lib.zurueckziehen('content', slug)
    expect(lib.suggestions().map((s) => s.toTeam)).toEqual(['marketing'])
    expect(lib.muted({ kind: 'skill-update', fromTeam: 'content', toTeam: 'content' })).toBe(false)
  })
  it('Oberfläche: Knopf nur bei entfernbaren Skills, erst nach Bestätigung', () => {
    const ui = readFileSync(join(__dirname, '..', 'src', 'renderer', 'src', 'Skills.tsx'), 'utf8')
    expect(ui).toContain('skill.removable && !confirm')
    expect(ui).toContain('onClick={() => setConfirm(true)}')
    expect(ui).toContain('.skillRemove(skill.team, skill.slug)')
  })
})
