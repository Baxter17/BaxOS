import { describe, expect, it } from 'vitest'
import { TEAMS } from '../src/shared/types'
import { executorSystem, orchestratorSystem, REMOTION_EXECUTOR_RULE, REMOTION_NO_PROJECT_RULE, REMOTION_PLAN_RULE } from '../src/main/prompts'

const team = (id: string) => TEAMS.find((t) => t.id === id)!
const project = { name: 'immo-videos', repo: 'Baxter17/immo-videos', path: '/home/thomas/BaxOS/projects/immo-videos' }

describe('Video-Regel mit Ausnahme Remotion', () => {
  it('Plan: eigener Renderer bleibt Standard, Remotion nur auf ausdrücklichen Wunsch', () => {
    for (const id of ['coding', 'content', 'marketing']) {
      const s = orchestratorSystem(team(id))
      expect(s).toContain('entstehen mit dem Skill „Video erstellen“ und dem Werkzeug video_rendern')
      expect(s).toContain(REMOTION_PLAN_RULE)
    }
    expect(REMOTION_PLAN_RULE).toMatch(/ausdrücklich Remotion/)
  })

  it('Ausführung mit Projekt: Remotion im Arbeitsordner, aber nicht in einer fremden App', () => {
    const s = executorSystem(team('coding'), '/vault', [], '- remotion-best-practices: Router for all Remotion skills (/vault/skills/coding/remotion-best-practices/SKILL.md)', { project })
    expect(s).toContain('baust du mit dem Skill „Video erstellen“ und video_rendern')
    expect(s).not.toContain('baust du immer mit dem Skill „Video erstellen“')
    expect(s).toContain(REMOTION_EXECUTOR_RULE)
    expect(s).not.toContain(REMOTION_NO_PROJECT_RULE)
    expect(REMOTION_EXECUTOR_RULE).toMatch(/npx remotion render/)
    expect(REMOTION_EXECUTOR_RULE).toMatch(/installierst du Remotion dort nicht/)
  })

  it('Ausführung ohne Projekt: kein Ersatzvideo, sondern ein klarer Hinweis', () => {
    const s = executorSystem(team('content'), '/vault', [])
    expect(s).toContain(REMOTION_NO_PROJECT_RULE)
    expect(s).not.toContain(REMOTION_EXECUTOR_RULE)
    expect(REMOTION_NO_PROJECT_RULE).toMatch(/kein Ersatzvideo/)
  })
})
