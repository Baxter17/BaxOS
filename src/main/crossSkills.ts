import { TEAMS, type SkillInfo, type Suggestion, type TeamId } from '../shared/types'
import { fit, hitsText, type Fit } from '../shared/relevance'
import type { Library } from './library'
import type { Skills } from './skills'

/*
 * Skills gehören einem Team. Passt ein Skill auch zu einem anderen Team, fragt BaxOS Thomas, ob das andere
 * Team ihn übernehmen soll. Die Bewertung läuft ohne Modell (Begriffe gegeneinander), die Frage über die
 * Vorschlags-Ablage (Tageslimit, Stummschalten nach drei Ablehnungen, nie zweimal dieselbe Frage).
 */

/** Ab dieser Punktzahl passt ein neuer oder verbesserter Skill zu einem anderen Team. */
export const SKILL_TEAM_MIN = 5
/** Nennt die Gedächtnis-Pflege (Haiku) das Team selbst, zählt das so viele Punkte dazu. */
export const MODEL_HINT_POINTS = 2
/** Ab dieser Punktzahl passt ein Skill eines anderen Teams deutlich zu einer neuen Aufgabe. */
export const TASK_SKILL_MIN = 5
/** Mindestens so viele verschiedene treffende Begriffe, damit eine Frage kommt. */
export const MIN_HITS = 2
/** Höchstens so viele Fragen beim Start einer Aufgabe. */
export const MAX_TASK_QUESTIONS = 2

/** Gewichte: Treffer im Schwerpunkt oder in den Skills des Teams wiegen mehr als in seinen Aufgaben. */
const TEAM_WEIGHTS = { focus: 3, skills: 2, tasks: 1 } as const
/** Gewichte für Aufgabe gegen Skill: Name vor Beschreibung. */
const SKILL_WEIGHTS = { name: 3, description: 2 } as const

export interface CrossDeps {
  skills: Pick<Skills, 'list' | 'body'>
  library: Pick<Library, 'suggest'>
  /** Jüngste Aufgaben eines Teams (Text), neueste zuerst. */
  recentTasks(team: TeamId): string[]
}

const teamLabel = (id: TeamId): string => TEAMS.find((t) => t.id === id)?.name ?? id

/** Text eines Skills für die Bewertung: Name, Beschreibung und der Anfang der Anleitung. */
export function skillText(skill: Pick<SkillInfo, 'name' | 'description'>, body = ''): string {
  return `${skill.name} ${skill.description} ${body.slice(0, 600)}`
}

/** Wie gut passt ein Skill zu einem anderen Team: Schwerpunkt, vorhandene Skills und jüngste Aufgaben des Teams. */
export function teamFit(skillTextOrTerms: string | string[], team: { focus: string; skills: Pick<SkillInfo, 'name' | 'description'>[]; tasks: string[] }): Fit {
  return fit(skillTextOrTerms, [
    { text: team.focus, weight: TEAM_WEIGHTS.focus },
    { text: team.skills.map((s) => `${s.name} ${s.description}`).join(' '), weight: TEAM_WEIGHTS.skills },
    { text: team.tasks.slice(0, 10).join(' '), weight: TEAM_WEIGHTS.tasks }
  ])
}

/** Wie gut passt ein Skill zu einer Aufgabe: Aufgabentext gegen Name und Beschreibung des Skills. */
export function taskFit(text: string, skill: Pick<SkillInfo, 'name' | 'description'>): Fit {
  return fit(text, [
    { text: skill.name, weight: SKILL_WEIGHTS.name },
    { text: skill.description, weight: SKILL_WEIGHTS.description }
  ])
}

/** Schwelle: genug Punkte und genug verschiedene Begriffe. */
export const passes = (f: Fit, min: number, bonus = 0): boolean => f.hits.length >= MIN_HITS && f.score + bonus >= min

/** Die Frage an Thomas, in einem Satz. */
export const questionTitle = (from: TeamId, name: string): string => `${teamLabel(from)} hat den Skill „${name}“, der hier passen könnte. Für dieses Team übernehmen?`

function ask(d: CrossDeps, skill: SkillInfo, to: TeamId, f: Fit): Suggestion | null {
  const words = f.words.length ? f.words : f.hits
  return d.library.suggest({
    kind: 'skill',
    title: questionTitle(skill.team, skill.name),
    fromTeam: skill.team,
    toTeam: to,
    why: hitsText(words),
    ref: `${skill.team}/${skill.slug}`,
    version: skill.version,
    hits: words.slice(0, 6)
  })
}

/**
 * Nach dem Entstehen oder Verbessern eines Skills: für jedes andere Team.
 * - Hat das Team eine Kopie davon (Herkunft vermerkt), bekommt es die neue Fassung als Vorschlag, nie automatisch.
 * - Hat es einen gleichnamigen eigenen Skill, wird nicht gefragt.
 * - Sonst wird gefragt, wenn der Skill zum Team passt. modelHint: Teams, die die Gedächtnis-Pflege genannt hat.
 */
export function askAfterSkillChange(d: CrossDeps, skill: SkillInfo, modelHint: TeamId[] = []): Suggestion[] {
  const out: Suggestion[] = []
  const body = d.skills.body(skill.team, skill.slug)
  const st = skillText(skill, body)
  const ref = `${skill.team}/${skill.slug}`
  for (const t of TEAMS) {
    if (t.id === skill.team) continue
    const own = d.skills.list(t.id)
    const copy = own.find((s) => s.derivedFrom === ref)
    if (copy) {
      if (d.skills.body(t.id, copy.slug).trim() === body.trim()) continue
      const s = d.library.suggest({
        kind: 'skill-update',
        title: `Neue Fassung von „${skill.name}“ übernehmen?`,
        fromTeam: skill.team,
        toTeam: t.id,
        why: `${teamLabel(skill.team)} hat den Skill verbessert`,
        ref,
        version: skill.version,
        payload: { name: copy.name, slug: copy.slug, description: skill.description, body, base: copy.version }
      })
      if (s) out.push(s)
      continue
    }
    if (own.some((s) => s.slug === skill.slug)) continue
    const f = teamFit(st, { focus: t.focus, skills: own, tasks: d.recentTasks(t.id) })
    if (!passes(f, SKILL_TEAM_MIN, modelHint.includes(t.id) ? MODEL_HINT_POINTS : 0)) continue
    const s = ask(d, skill, t.id, f)
    if (s) out.push(s)
  }
  return out
}

/**
 * Beim Start einer Aufgabe: Skills anderer Teams, die deutlich zur Aufgabe passen. Die Aufgabe wartet nicht
 * darauf; übernimmt Thomas, gilt der Skill ab der nächsten Aufgabe. Skills, die das Team schon hat
 * (gleicher Name oder Kopie), kommen nicht in Frage.
 */
export function askForTask(d: CrossDeps, team: TeamId, text: string): Suggestion[] {
  const own = d.skills.list(team)
  const have = new Set([...own.map((s) => s.slug), ...own.map((s) => s.derivedFrom ?? '')])
  const best = new Map<string, { skill: SkillInfo; f: Fit }>()
  for (const s of d.skills.list()) {
    if (s.team === team || have.has(s.slug) || have.has(`${s.team}/${s.slug}`)) continue
    const f = taskFit(text, s)
    if (!passes(f, TASK_SKILL_MIN)) continue
    const prev = best.get(s.slug)
    if (!prev || f.score > prev.f.score) best.set(s.slug, { skill: s, f })
  }
  const out: Suggestion[] = []
  for (const { skill, f } of [...best.values()].sort((a, b) => b.f.score - a.f.score).slice(0, MAX_TASK_QUESTIONS)) {
    const s = ask(d, skill, team, f)
    if (s) out.push(s)
  }
  return out
}
