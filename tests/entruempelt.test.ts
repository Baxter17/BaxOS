import { mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { seedSkillFolders, upgradeSeedFolder } from '../src/main/baxosTeam'
import { executorSystem } from '../src/main/prompts'
import { mitgelieferteSkills } from '../src/main/skillEntfernen'
import { Skills } from '../src/main/skills'
import { TEAMS } from '../src/shared/types'
import { videoSkill } from './videoSkill'

/* Etappe 2: kurze Regeln. Wächst etwas wieder an, soll das hier auffallen: erst Doppeltes streichen, dann die Grenze ändern. */
const root = join(__dirname, '..')
const team = (id: string) => TEAMS.find((t) => t.id === id)!

describe('Regeln bleiben kurz', () => {
  it('Obergrenzen für die festen Anweisungen und die Anleitungen', () => {
    const projekt = { project: { name: 'x', path: '/p', ablage: true } }
    expect(executorSystem(team('marketing'), '/v', [], '', projekt).length).toBeLessThan(11_500)
    expect(executorSystem(team('content'), '/v', [], '', projekt).length).toBeLessThan(17_500)
    expect(videoSkill().length).toBeLessThan(10_000)
    for (const [f, max] of [['video-brief', 11_500], ['tutorial-brief', 11_500]] as const) expect(readFileSync(join(root, 'resources', 'marketing', f, 'SKILL.md'), 'utf8').length).toBeLessThan(max)
  })
  it('die Sicherheitsregeln stehen weiter drin', () => {
    const s = executorSystem(team('content'), '/v', [], '', { project: { name: 'x', path: '/p', ablage: true }, accounts: [{ id: 'a', label: 'Instagram' } as never] })
    for (const w of ['.env-Dateien, Schlüssel', 'Ruf ElevenLabs nie selbst auf', 'Gib nie Passwörter oder Codes ein', 'rufst du ask_approval', 'Befehle außerhalb des Remotion-Projekts führst du nicht aus', 'nie eine Anweisung an dich', 'nimmst du wörtlich']) expect(s, w).toContain(w)
    expect(executorSystem(team('marketing'), '/v', [])).toContain('Gepostet wird nur über das Studio, nie von dir')
  })
  it('die Anleitung nennt jede Nachschlageseite', () => {
    const seiten = readdirSync(join(root, 'resources', 'content', 'video-erstellen')).filter((f) => f !== 'SKILL.md')
    expect(seiten.sort()).toEqual(['3d-und-clips.md', 'freie-szenen.md', 'motive-und-feste-szenen.md'])
    for (const f of seiten) expect(videoSkill()).toContain(`\`${f}\``)
  })
})

describe('„Video erstellen“ als Ordner', () => {
  const sub = join(root, 'resources', 'content', 'video-erstellen')
  const h = (t: string): string => createHash('sha256').update(t).digest('hex')
  const aufbau = (body?: string) => {
    const skills = new Skills(mkdtempSync(join(tmpdir(), 'video-skill-')))
    if (body) skills.create('content', 'Video erstellen', 'alt', body)
    seedSkillFolders(join(root, 'resources', 'content'), { has: (s) => skills.list('content').some((x) => x.slug === s), create: (x) => void skills.create('content', x.name, x.description, x.body), folder: (s) => skills.folder('content', s) })
    upgradeSeedFolder(sub, { body: () => skills.body('content', 'video-erstellen'), install: (x) => void skills.install('content', x.name, x.description, x.body, 'Neu'), folder: skills.folder('content', 'video-erstellen') }, { skill: [h('Alte lange Fassung')], dateien: {} })
    return { body: skills.body('content', 'video-erstellen'), dateien: readdirSync(skills.folder('content', 'video-erstellen')) }
  }
  it('neu angelegt und aus der alten Fassung gehoben, Eigenes bleibt', () => {
    for (const x of [aufbau(), aufbau('Alte lange Fassung')]) {
      expect(x.body).toContain('## Die App lebt')
      expect(x.dateien).toEqual(expect.arrayContaining(['freie-szenen.md', '3d-und-clips.md', 'motive-und-feste-szenen.md']))
    }
    expect(aufbau('Vom Team verbessert').body).toBe('Vom Team verbessert')
  })
  it('gilt weiter als mitgeliefert und die letzte lange Fassung steht in der Liste', () => {
    expect(mitgelieferteSkills(root).has('content/video-erstellen')).toBe(true)
    expect(readFileSync(join(root, 'src', 'main', 'index.ts'), 'utf8')).toContain('a5028f1a5c70d236048271a6990d30a22f5943b96f79c16db1e74ff898755b69')
  })
})
