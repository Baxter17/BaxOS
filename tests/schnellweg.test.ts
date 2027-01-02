import { describe, expect, it } from 'vitest'
import { ANTWORT_WORTE, istAblegbar, istSchnellFrage, KURZ_RULE } from '../src/shared/facts'
import { executorPrompt, executorSystem } from '../src/main/prompts'
import { TEAMS } from '../src/shared/types'
import { NOTE, PASS, PLAN, setup, team } from './pipelineSetup'

describe('Schnellweg für kurze Fragen', () => {
  it('erkennt Auskunftsfragen', () => {
    for (const t of ['Was ist der letzte PR?', 'Wie lang darf ein Reel sein', 'Welche Stimme hatten wir gestern?', 'Gibt es schon ein Skript für den 14.12.?']) expect(istSchnellFrage(t), t).toBe(true)
  })
  it('Arbeitsaufträge und lange Texte gehen den normalen Weg', () => {
    for (const t of ['Mach ein Reel für den 14.12.', 'Kannst du ein Skript schreiben?', 'Erstell drei Hooks', 'Was meinst du, sollen wir das ändern?', `Was ist ${'x '.repeat(200)}?`]) expect(istSchnellFrage(t), t).toBe(false)
  })
  it('Wunsch mit angehängter Frage ist Arbeit', () => {
    expect(istSchnellFrage('Die Achievements-Sounds sind echt schlecht generisch gewählt, müsste man ein bisschen dezenter machen und nicht so ins Gesicht springen.\n\nZudem wie bekomme ich das menü für alle ansichten usw?')).toBe(false)
    expect(istSchnellFrage('Der Ton ist zu laut. Wie öffne ich das Menü?')).toBe(false)
    expect(istSchnellFrage('Was ist der letzte PR? Danke dir')).toBe(true)
  })
  it('Frage ohne Planer, ohne Prüfung, eine Antwort', async () => {
    const s = setup({ orchestrator: [PLAN], executor: ['Der letzte PR ist #46.'], analyzer: [PASS], consolidator: [NOTE] })
    await s.p.start(team, 'Was ist der letzte PR?')
    expect(s.calls.map((c) => c.role)).toEqual(['executor'])
    expect(s.p.task(team)).toMatchObject({ status: 'freigegeben', result: 'Der letzte PR ist #46.', plan: { art: 'frage', komplexitaet: 'S' } })
    expect(s.said.some((x) => x.includes('Plan steht'))).toBe(false)
  })
  it('Arbeitsauftrag plant weiter', async () => {
    const s = setup({ orchestrator: [PLAN], executor: ['Hooks'], analyzer: [PASS], consolidator: [NOTE] })
    await s.p.start(team, 'Erstell drei Hooks')
    expect(s.calls[0].role).toBe('orchestrator')
  })
})

describe('Kurze Antworten', () => {
  it('Regel im Ausführer, Frage mit Wortgrenze', () => {
    expect(ANTWORT_WORTE).toBe(120)
    expect(executorSystem(TEAMS.find((t) => t.id === 'content')!, '/v', [])).toContain(KURZ_RULE)
    expect(executorPrompt({ art: 'frage', komplexitaet: 'S', modell: 'standard', kriterien: [], auftrag: 'Was?' })).toContain('höchstens etwa 120 Wörter')
  })
})

describe('„Zum Board“ nur bei echten Ergebnissen', () => {
  it('kurze Antwort: kein Knopf', () => {
    expect(istAblegbar('Der letzte PR ist #46.\n\nErledigt:\n- nachgesehen\n\nOffen: nichts')).toBe(false)
  })
  it('Skript oder Caption: Knopf', () => {
    expect(istAblegbar('Hier ist es.\n\n## Skript\nKennst du das? …')).toBe(true)
    expect(istAblegbar('**Caption**\nFrist verpasst? So nicht.')).toBe(true)
  })
  it('langer Text: Knopf', () => {
    expect(istAblegbar('Wort '.repeat(300))).toBe(true)
  })
})
