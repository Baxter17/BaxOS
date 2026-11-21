import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { fit, sameTerm, stem, terms } from '../src/shared/relevance'
import { indexOrder, noteRelevance, Vault } from '../src/main/vault'
import { Library, MUTE_AFTER } from '../src/main/library'
import { Skills } from '../src/main/skills'
import { askAfterSkillChange, askForTask, MODEL_HINT_POINTS, passes, SKILL_TEAM_MIN, TASK_SKILL_MIN, taskFit, teamFit, type CrossDeps } from '../src/main/crossSkills'
import type { TeamId } from '../src/shared/types'

const tmp = (): string => mkdtempSync(join(tmpdir(), 'baxos-relevanz-'))

describe('Begriffe und Bewertung ohne Modell', () => {
  it('lässt Stoppwörter weg, ignoriert Groß und Klein und Umlaute und bildet einfache Stämme', () => {
    expect(terms('Bitte erstelle für die Mieter eine neue Übergabe-Checkliste')).toEqual(['miet', 'uebergab', 'checklist'])
    expect(terms('MIETERN Übergaben')).toEqual(['miet', 'uebergab'])
    expect(stem('anzeigen')).toBe(stem('anzeige'))
    expect(stem('rechnungen')).toBe(stem('rechnung'))
    expect(terms('ab 12 in zu')).toEqual([])
  })

  it('erkennt zusammengesetzte Wörter ab fünf Zeichen Stamm', () => {
    expect(sameTerm('werbeanzeig', 'anzeig')).toBe(true)
    expect(sameTerm('hook', 'hookline')).toBe(false)
    expect(fit('Werbeanzeigen für Meta', [{ text: 'Anzeigen texten', weight: 3 }])).toMatchObject({ score: 3, words: ['werbeanzeigen'] })
  })

  it('zählt je Begriff nur das stärkste Feld', () => {
    const f = fit('Hooks für Reels', [
      { text: 'Hooks', weight: 3 },
      { text: 'Hooks und Reels', weight: 1 }
    ])
    expect(f).toEqual({ score: 4, hits: ['hook', 'reel'], words: ['hooks', 'reels'] })
  })
})

const note = (over: Partial<{ id: string; title: string; team: string; type: string; updated: string; tags: string[]; excerpt: string; archived: boolean }>) => ({
  id: over.id ?? over.title ?? 'n',
  title: 'Notiz',
  team: 'coding',
  type: 'fact',
  updated: '2026-11-01',
  tags: [] as string[],
  excerpt: '',
  ...over
})

describe('A1: Gedächtnis-Übersicht nach Relevanz zur Aufgabe', () => {
  it('stellt eine fremde Notiz mit Treffer vor eigene ohne Treffer', () => {
    const notes = [note({ title: 'Release-Ablauf', team: 'coding' }), note({ title: 'Mieter-Onboarding', team: 'marketing', excerpt: 'Wie neue Mieter begrüßt werden' })]
    expect(indexOrder(notes, 'coding', 'Baue den Onboarding-Dialog für Mieter').map((n) => n.title)).toEqual(['Mieter-Onboarding', 'Release-Ablauf'])
    // Ohne Aufgabe bleiben fremde Notizen draußen.
    expect(indexOrder(notes, 'coding').map((n) => n.title)).toEqual(['Release-Ablauf'])
  })

  it('behält ohne Treffer die bisherige Reihenfolge und lässt fremde ohne Treffer draußen', () => {
    const notes = [
      note({ title: 'Sitzung alt', type: 'session', updated: '2026-11-20' }),
      note({ title: 'Geteilt', team: 'shared', type: 'fact' }),
      note({ title: 'Eigene Lernnotiz', type: 'learning', updated: '2026-11-02' }),
      note({ title: 'Eigene Entscheidung', type: 'decision', updated: '2026-10-01' }),
      note({ title: 'Fremd', team: 'design' })
    ]
    const before = indexOrder(notes, 'coding').map((n) => n.title)
    expect(before).toEqual(['Eigene Entscheidung', 'Eigene Lernnotiz', 'Geteilt', 'Sitzung alt'])
    expect(indexOrder(notes, 'coding', 'Quartalsbericht formatieren').map((n) => n.title)).toEqual(before)
  })

  it('nutzt die alten Vorteile als Gleichstand-Regel und lässt Archiviertes draußen', () => {
    const notes = [
      note({ title: 'Mieter Sitzung', type: 'session', updated: '2026-11-20' }),
      note({ title: 'Mieter Fakt alt', type: 'fact', updated: '2026-01-01' }),
      note({ title: 'Mieter Fakt neu', type: 'fact', updated: '2026-11-01' }),
      note({ title: 'Mieter geteilt', team: 'shared', type: 'fact', updated: '2026-11-21' }),
      note({ title: 'Mieter Archiv', type: 'fact', archived: true })
    ]
    expect(indexOrder(notes, 'coding', 'mieter').map((n) => n.title)).toEqual(['Mieter Fakt neu', 'Mieter Fakt alt', 'Mieter geteilt', 'Mieter Sitzung'])
  })

  it('wiegt Titel vor Tags vor Kurztext', () => {
    const q = terms('Mahnwesen')
    expect(noteRelevance({ title: 'Mahnwesen', tags: [], excerpt: '' }, q)).toBeGreaterThan(noteRelevance({ title: 'x', tags: ['mahnwesen'], excerpt: '' }, q))
    expect(noteRelevance({ title: 'x', tags: ['mahnwesen'], excerpt: '' }, q)).toBeGreaterThan(noteRelevance({ title: 'x', tags: [], excerpt: 'Mahnwesen' }, q))
  })

  it('bei vollem Gedächtnis fällt das Unpassende hinten heraus, die passende fremde Notiz bleibt', () => {
    const dir = tmp()
    mkdirSync(join(dir, 'teams/coding'), { recursive: true })
    mkdirSync(join(dir, 'teams/marketing'), { recursive: true })
    for (let i = 0; i < 80; i++) writeFileSync(join(dir, `teams/coding/notiz-${i}.md`), `---\ntype: fact\nupdated: 2026-11-${String((i % 28) + 1).padStart(2, '0')}\n---\n# Technische Notiz ${i}\n\nDatenbank, Server, Deployment und Tests ${i}.\n`)
    writeFileSync(join(dir, 'teams/marketing/mahnung.md'), '---\ntype: fact\ntags: [mahnwesen]\nupdated: 2025-01-01\n---\n# Mahnstufen\n\nErste Mahnung nach 14 Tagen, zweite nach 28.\n')
    const v = new Vault(dir)
    v.reload()
    const plain = v.indexText('coding', 1000)
    expect(plain).not.toContain('mahnung')
    const relevant = v.indexText('coding', 1000, 'Baue die Mahnstufen ins Mahnwesen ein')
    expect(relevant.split('\n')[0]).toBe('- mahnung (fact, Team marketing): Erste Mahnung nach 14 Tagen, zweite nach 28.')
    expect(relevant.length).toBeLessThanOrEqual(1000)
    expect(relevant.split('\n').length).toBe(plain.split('\n').length)
  })
})

describe('A2: Skills anderer Teams, wenn sie passen', () => {
  const setup = (recent: Partial<Record<TeamId, string[]>> = {}, now = () => new Date('2026-11-22T10:00:00Z')) => {
    const dir = tmp()
    const skills = new Skills(dir)
    const library = new Library(join(dir, 'library.json'), now)
    const d: CrossDeps = { skills, library, recentTasks: (t) => recent[t] ?? [] }
    return { skills, library, d }
  }

  it('Schwelle: braucht genug Punkte und zwei verschiedene Begriffe', () => {
    expect(passes({ score: 9, hits: ['a'], words: ['a'] }, 5)).toBe(false)
    expect(passes({ score: 4, hits: ['a', 'b'], words: [] }, SKILL_TEAM_MIN)).toBe(false)
    expect(passes({ score: 4, hits: ['a', 'b'], words: [] }, SKILL_TEAM_MIN, MODEL_HINT_POINTS)).toBe(true)
    const content = teamFit('Reel-Hooks: Kurze Hooks für Instagram-Reels und Social-Media-Texte', { focus: 'Artikel, Social-Media-Texte, Redaktionsplan', skills: [], tasks: ['Schreib drei Hooks für unsere Reels'] })
    expect(passes(content, SKILL_TEAM_MIN)).toBe(true)
    const coding = teamFit('Reel-Hooks: Kurze Hooks für Instagram-Reels und Social-Media-Texte', { focus: 'Softwareentwicklung, Code-Review, Architektur', skills: [], tasks: ['Fehler im Login beheben'] })
    expect(passes(coding, SKILL_TEAM_MIN)).toBe(false)
  })

  it('beim Entstehen: fragt nur das passende Team, nennt die Begriffe und nie zweimal dieselbe Frage', () => {
    const { skills, library, d } = setup({ content: ['Schreib drei Hooks für unsere Reels'] })
    const s = skills.create('marketing', 'Reel-Hooks', 'Kurze Hooks für Instagram-Reels', '1. Problem nennen\n2. Social-Media-Texte kurz halten')!
    const asked = askAfterSkillChange(d, s)
    expect(asked.map((x) => x.toTeam)).toEqual(['content'])
    expect(asked[0]).toMatchObject({ kind: 'skill', fromTeam: 'marketing', ref: 'marketing/reel-hooks', version: '1.0.0', title: 'Marketing hat den Skill „Reel-Hooks“, der hier passen könnte. Für dieses Team übernehmen?' })
    expect(asked[0].why).toMatch(/^passt zu .*hooks/)
    expect(askAfterSkillChange(d, s)).toEqual([])
    expect(library.suggestions()).toHaveLength(1)
  })

  it('eine neue Version ersetzt die offene Frage, nach einer Ablehnung kommt sie für die neue Version wieder', () => {
    const { skills, library, d } = setup({ content: ['Hooks für Reels'] })
    const v1 = skills.create('marketing', 'Reel-Hooks', 'Kurze Hooks für Instagram-Reels', 'Social-Media-Texte')!
    const [q1] = askAfterSkillChange(d, v1)
    const v2 = skills.improve('marketing', 'reel-hooks', 'Social-Media-Texte, besser', 'x')!
    const [q2] = askAfterSkillChange(d, v2)
    expect(q2.id).toBe(q1.id)
    expect(library.suggestions()).toHaveLength(1)
    expect(library.suggestions()[0].version).toBe('1.1.0')
    library.decide(q2.id, false)
    expect(askAfterSkillChange(d, v2)).toEqual([])
    const v3 = skills.improve('marketing', 'reel-hooks', 'Social-Media-Texte, noch besser', 'x')!
    expect(askAfterSkillChange(d, v3)).toHaveLength(1)
  })

  it('schweigt nach drei Ablehnungen für das Team-Paar', () => {
    const { skills, library, d } = setup({ content: ['Hooks für Reels'] })
    for (let i = 0; i < MUTE_AFTER; i++) {
      const s = skills.create('marketing', `Reel-Hooks ${i}`, 'Kurze Hooks für Instagram-Reels', 'Social-Media-Texte')!
      const [q] = askAfterSkillChange(d, s)
      library.decide(q.id, false)
    }
    const s = skills.create('marketing', 'Reel-Hooks neu', 'Kurze Hooks für Instagram-Reels', 'Social-Media-Texte')!
    expect(askAfterSkillChange(d, s)).toEqual([])
  })

  it('übernommene Kopie bekommt eine Verbesserung des Ursprungs als Vorschlag, nicht automatisch', () => {
    const { skills, library, d } = setup()
    skills.create('marketing', 'Reel-Hooks', 'Kurze Hooks', 'Version eins')
    skills.copyTo('marketing', 'reel-hooks', 'content')
    const v2 = skills.improve('marketing', 'reel-hooks', 'Version zwei', 'besser')!
    const asked = askAfterSkillChange(d, v2)
    expect(asked).toHaveLength(1)
    expect(asked[0]).toMatchObject({ kind: 'skill-update', fromTeam: 'marketing', toTeam: 'content', version: '1.1.0', payload: { slug: 'reel-hooks', body: 'Version zwei', base: '1.0.0' } })
    expect(skills.body('content', 'reel-hooks')).toBe('Version eins')
    expect(library.suggestions()).toHaveLength(1)
  })

  it('beim Start einer Aufgabe: fragt nach einem deutlich passenden Skill eines anderen Teams', () => {
    const { skills, library, d } = setup()
    skills.create('marketing', 'Reel-Hooks', 'Kurze Hooks für Instagram-Reels', 'x')
    skills.create('coding', 'Release', 'Version taggen und veröffentlichen', 'x')
    expect(taskFit('Schreib Hooks für drei Instagram-Reels', { name: 'Reel-Hooks', description: 'Kurze Hooks für Instagram-Reels' }).score).toBeGreaterThanOrEqual(TASK_SKILL_MIN)
    const asked = askForTask(d, 'content', 'Schreib Hooks für drei Instagram-Reels')
    expect(asked).toHaveLength(1)
    expect(asked[0]).toMatchObject({ kind: 'skill', fromTeam: 'marketing', toTeam: 'content', ref: 'marketing/reel-hooks' })
    // Gleiche Aufgabe nochmal: keine zweite Frage.
    expect(askForTask(d, 'content', 'Schreib Hooks für drei Instagram-Reels')).toEqual([])
    // Ein einzelnes Wort reicht nicht.
    expect(askForTask(d, 'design', 'Ein Hook für das Logo')).toEqual([])
    // Eigene Skills des Teams fragen nicht.
    expect(askForTask(d, 'marketing', 'Schreib Hooks für drei Instagram-Reels')).toEqual([])
    expect(library.suggestions()).toHaveLength(1)
  })

  it('beim Start: kein Angebot, wenn das Team den Skill schon hat oder kopiert hat', () => {
    const { skills, d } = setup()
    skills.create('marketing', 'Reel-Hooks', 'Kurze Hooks für Instagram-Reels', 'x')
    skills.copyTo('marketing', 'reel-hooks', 'content')
    expect(askForTask(d, 'content', 'Schreib Hooks für Instagram-Reels')).toEqual([])
  })
})
