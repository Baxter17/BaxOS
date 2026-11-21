import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { autoApplySkill, findRegression, REGRESSION_MIN_RUNS, Skills } from '../src/main/skills'
import { Library, MAX_SUGGESTIONS_PER_DAY } from '../src/main/library'
import { fillPlaceholders, parseGeneralized, placeholderLabel, placeholdersOf } from '../src/shared/placeholders'
import { lineDiff, outcomeText } from '../src/shared/diff'
import { Vault } from '../src/main/vault'

const tmp = (): string => mkdtempSync(join(tmpdir(), 'baxos-lern-'))

describe('Erfolgsquote je Skill-Version', () => {
  it('zählt bei der aktuellen Version, neben dem Skill und nicht im Text', () => {
    const dir = tmp()
    const s = new Skills(dir)
    s.create('marketing', 'Ad-Hook', 'Hooks', '1. Problem nennen')
    expect(s.recordSkillOutcome('marketing', ['Ad-Hook', 'ad-hook', 'fehlt'], true)).toEqual([])
    s.recordSkillOutcome('marketing', ['ad-hook'], false)
    const info = s.list('marketing')[0]
    expect(info.outcomes).toEqual({ '1.0.0': { runs: 2, passed: 1 } })
    expect(s.body('marketing', 'ad-hook')).not.toContain('runs')
    expect(JSON.parse(readFileSync(join(dir, 'skills/marketing/ad-hook/stats.json'), 'utf8')).versions['1.0.0']).toEqual({ runs: 2, passed: 1 })
    // Die Statistik erscheint nicht im Gedächtnis.
    const v = new Vault(dir)
    v.reload()
    expect(v.ids()).toEqual(['skill-marketing-ad-hook'])
  })

  it('meldet eine deutlich schlechtere neue Version einmal, erst ab genug Läufen, und zurückholen geht', () => {
    const s = new Skills(tmp())
    s.create('coding', 'Review', 'r', '1. Diff lesen')
    for (let i = 0; i < 10; i++) s.recordSkillOutcome('coding', ['review'], i < 9)
    s.improve('coding', 'review', '1. Diff überfliegen', 'kürzer')
    for (let i = 0; i < REGRESSION_MIN_RUNS - 1; i++) expect(s.recordSkillOutcome('coding', ['review'], false)).toEqual([])
    expect(s.list('coding')[0].regression).toBeUndefined()
    const warn = s.recordSkillOutcome('coding', ['review'], false)
    expect(warn).toHaveLength(1)
    expect(warn[0].regression).toEqual({ previous: '1.0.0', current: { runs: 5, passed: 0 }, before: { runs: 10, passed: 9 } })
    expect(s.recordSkillOutcome('coding', ['review'], false)).toEqual([])
    expect(s.list('coding')[0].regression?.previous).toBe('1.0.0')
    const back = s.rollback('coding', 'review', '1.0.0')!
    expect(back.version).toBe('1.2.0')
    expect(s.body('coding', 'review')).toBe('1. Diff lesen')
    expect(back.regression).toBeUndefined()
  })

  it('vergleicht nur mit genug Läufen und deutlichem Abstand', () => {
    const v = ['1.0.0', '1.1.0']
    expect(findRegression({ '1.0.0': { runs: 10, passed: 8 }, '1.1.0': { runs: 10, passed: 7 } }, v, '1.1.0')).toBeUndefined()
    expect(findRegression({ '1.0.0': { runs: 10, passed: 8 }, '1.1.0': { runs: 10, passed: 6 } }, v, '1.1.0')).toBeDefined()
    expect(findRegression({ '1.0.0': { runs: 4, passed: 4 }, '1.1.0': { runs: 10, passed: 0 } }, v, '1.1.0')).toBeUndefined()
    expect(findRegression({ '1.0.0': { runs: 10, passed: 10 } }, ['1.0.0'], '1.0.0')).toBeUndefined()
  })
})

describe('Skill-Änderungen nur kontrolliert', () => {
  it('automatisch nur aus freigegebener Aufgabe ohne Webinhalt, Unbekanntes wird ein Vorschlag', () => {
    expect(autoApplySkill({ approvedTask: true, webContent: false })).toBe(true)
    expect(autoApplySkill({ approvedTask: true, webContent: true })).toBe(false)
    expect(autoApplySkill({ approvedTask: true })).toBe(false)
    expect(autoApplySkill({ approvedTask: false, webContent: false })).toBe(false)
  })

  it('eigene Vorschläge: kein Tageslimit, ein offener je Skill, der neueste gilt', () => {
    const l = new Library(join(tmp(), 'library.json'), () => new Date('2026-11-21T10:00:00Z'))
    const p = (body: string) => l.proposeSkill({ kind: 'skill-update', team: 'coding', title: 'Skill „Review“ ändern', why: 'w', payload: { name: 'Review', slug: 'review', description: 'd', body, base: '1.0.0' } })
    const a = p('A')
    const b = p('B')
    expect(b.id).toBe(a.id)
    expect(l.suggestions()).toHaveLength(1)
    expect(l.suggestions()[0]).toMatchObject({ fromTeam: 'coding', toTeam: 'coding', ref: 'coding/review', payload: { body: 'B' } })
    for (let i = 0; i < MAX_SUGGESTIONS_PER_DAY + 2; i++) l.proposeSkill({ kind: 'skill-neu', team: 'design', title: 't', why: 'w', payload: { slug: `s${i}`, description: '', body: 'x' } })
    // Eigene Vorschläge zählen nicht gegen das Tageslimit für Vorschläge zwischen Teams.
    expect(l.suggest({ kind: 'skill', title: 't', fromTeam: 'marketing', toTeam: 'content', why: 'w', ref: 'marketing/a' })).not.toBeNull()
    expect(l.decide(a.id, true)!.status).toBe('angenommen')
    expect(p('C').id).not.toBe(a.id)
  })
})

describe('Workflows mit Platzhaltern', () => {
  const w = { auftrag: 'Schreibe drei Hooks zu {{eingabe}} für {{Zielgruppe}}. Thema {{eingabe}}.', kriterien: ['Passt zu {{zielgruppe}}', 'Drei Hooks'] }

  it('nennt die Platzhalter, eingabe zuerst, und beschriftet sie', () => {
    expect(placeholdersOf(w)).toEqual(['eingabe', 'zielgruppe'])
    expect(placeholdersOf({ auftrag: 'ohne', kriterien: [] })).toEqual([])
    expect(placeholderLabel('ziel_gruppe')).toBe('Ziel gruppe')
  })

  it('setzt Werte ein, einmal und nicht rekursiv, und weist auf Fehlendes hin', () => {
    const f = fillPlaceholders(w, { eingabe: 'Nebenkosten', zielgruppe: '{{eingabe}}' })
    expect(f.auftrag).toBe('Schreibe drei Hooks zu Nebenkosten für {{eingabe}}. Thema Nebenkosten.')
    expect(f.kriterien).toEqual(['Passt zu {{eingabe}}', 'Drei Hooks'])
    const g = fillPlaceholders(w, { eingabe: 'Mahnwesen', extra: 'bitte kurz' })
    expect(g.missing).toEqual(['zielgruppe'])
    expect(g.auftrag).toContain('Zielgruppe: nicht angegeben')
    expect(g.unused).toEqual(['Extra: bitte kurz'])
  })

  it('Lauf aus einem Workflow: mit Platzhaltern eingesetzt, ohne wie bisher angehängt', () => {
    const l = new Library(join(tmp(), 'library.json'))
    const a = l.saveWorkflow('marketing', 'Hooks', { komplexitaet: 'S', modell: 'standard', kriterien: ['Drei Hooks'], auftrag: 'Schreibe drei Hooks zum Mahnwesen.' })
    expect(l.workflows()[0].platzhalter).toEqual([])
    expect(l.planFor(a.id, 'Nebenkosten')!.plan.auftrag).toMatch(/Mahnwesen\.\n\nEingabe für diesen Lauf:\nNebenkosten$/)
    const g = parseGeneralized('{"auftrag": "Schreibe drei Hooks zu {{eingabe}}.", "kriterien": ["Drei Hooks zu {{eingabe}}"]}', a)!
    expect(l.generalizeWorkflow(a.id, g)).toBe(true)
    expect(l.workflows()[0].platzhalter).toEqual(['eingabe'])
    const p = l.planFor(a.id, { eingabe: 'Nebenkosten' })!
    expect(p.plan.auftrag).toBe('Wende dieses bewährte Vorgehen an:\nSchreibe drei Hooks zu Nebenkosten.')
    expect(p.plan.kriterien).toEqual(['Drei Hooks zu Nebenkosten'])
    expect(l.planFor(a.id, 'Kaution')!.plan.auftrag).toContain('Hooks zu Kaution.')
    expect(l.generalizeWorkflow('fehlt', g)).toBe(false)
  })

  it('verwirft unbrauchbare Verallgemeinerungen, dann bleibt der Auftrag unverändert', () => {
    const o = { auftrag: 'Schreibe drei Hooks zum Mahnwesen.', kriterien: ['Drei Hooks'] }
    expect(parseGeneralized('nicht json', o)).toBeNull()
    expect(parseGeneralized('{"auftrag": "Schreibe drei Hooks zum Mahnwesen.", "kriterien": ["Drei Hooks"]}', o)).toBeNull()
    expect(parseGeneralized('{"auftrag": "{{eingabe}} {{a}} {{b}} {{c}} {{d}}", "kriterien": ["x"]}', o)).toBeNull()
    expect(parseGeneralized(JSON.stringify({ auftrag: `{{eingabe}} ${'x'.repeat(2000)}`, kriterien: ['x'] }), o)).toBeNull()
    // Kriterien in anderer Zahl: die alten bleiben.
    expect(parseGeneralized('{"auftrag": "Hooks zu {{eingabe}}.", "kriterien": []}', o)).toEqual({ auftrag: 'Hooks zu {{eingabe}}.', kriterien: ['Drei Hooks'] })
  })

  it('erfasst bestanden je Lauf', () => {
    const file = join(tmp(), 'library.json')
    const l = new Library(file)
    const a = l.saveWorkflow('coding', 'R', { komplexitaet: 'S', modell: 'standard', kriterien: [], auftrag: 'x' })
    l.recordWorkflowOutcome(a.id, true)
    l.recordWorkflowOutcome(a.id, false)
    l.recordWorkflowOutcome('fehlt', true)
    expect(new Library(file).workflows()[0].outcome).toEqual({ runs: 2, passed: 1 })
  })
})

describe('Anzeige', () => {
  it('Unterschied zweier Fassungen zeilenweise', () => {
    expect(lineDiff('1. A\n2. B\n3. C', '1. A\n2. B neu\n3. C\n4. D')).toEqual([
      { op: '=', text: '1. A' },
      { op: '-', text: '2. B' },
      { op: '+', text: '2. B neu' },
      { op: '=', text: '3. C' },
      { op: '+', text: '4. D' }
    ])
    expect(lineDiff('', 'neu')).toEqual([{ op: '+', text: 'neu' }])
  })

  it('Quote in Alltagssprache', () => {
    expect(outcomeText({ runs: 10, passed: 8 })).toBe('8 von 10 Aufgaben bestanden')
    expect(outcomeText({ runs: 1, passed: 1 })).toBe('1 von 1 Aufgabe bestanden')
    expect(outcomeText(undefined)).toBe('Noch keine Aufgabe geprüft')
    expect(outcomeText({ runs: 4, passed: 3 }, { one: 'Lauf', many: 'Läufen', none: 'Noch kein Lauf geprüft' })).toBe('3 von 4 Läufen bestanden')
  })
})
