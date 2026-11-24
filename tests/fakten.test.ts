import { describe, expect, it } from 'vitest'
import { connectionName, connectionNames, firstSentences, neededConnections, openItems, parseSummary, restingAgents, skillRead, SUMMARY_RULE, teamAgents } from '../src/shared/facts'
import type { Task } from '../src/shared/types'
import { executorSystem } from '../src/main/prompts'
import { TEAMS } from '../src/shared/types'
import { withAgent } from '../src/main/pipeline'
import { NOTE, PASS, PLAN, PLAN_M, critique, setup, team } from './pipelineSetup'

const base = (over: Partial<Task> = {}): Task => ({ id: 't1', team: 'marketing', text: 'Drei Hooks', status: 'freigegeben', attempts: 1, tokens: 0, budget: 1, createdAt: '2026-11-22T10:00:00Z', ...over })

describe('Benutzte Skills und Verbindungen', () => {
  it('erkennt gelesene Skills unter macOS, Linux und Windows', () => {
    expect(skillRead('Read', { file_path: '/Users/t/BaxOS/vault/skills/marketing/ad-hook/SKILL.md' })).toBe('marketing/ad-hook')
    expect(skillRead('Read', { file_path: 'C:\\Users\\t\\BaxOS\\vault\\skills\\coding\\fehler-untersuchen\\SKILL.md' })).toBe('coding/fehler-untersuchen')
    expect(skillRead('Read', { file_path: '/x/skills/marketing/ad-hook/versions/1.0.0.md' })).toBeNull()
    expect(skillRead('Grep', { file_path: '/x/skills/marketing/ad-hook/SKILL.md' })).toBeNull()
    expect(skillRead('Read', null)).toBeNull()
  })

  it('bildet Werkzeugnamen auf verständliche Verbindungen ab', () => {
    const known = [{ id: 'motion', label: 'Bild- und Videogenerierung' }]
    expect(connectionName('WebFetch')).toBe('Web')
    expect(connectionName('WebSearch')).toBe('Web')
    expect(connectionName('mcp__claude-in-chrome__navigate')).toBe('Browser')
    expect(connectionName('mcp__baxos__calendar_list')).toBe('Kalender')
    expect(connectionName('mcp__baxos__board_search')).toBe('Board')
    expect(connectionName('mcp__baxos__artifact_save')).toBe('Board')
    expect(connectionName('mcp__baxos__image_generate')).toBe('Bilder')
    expect(connectionName('mcp__baxos__ask_approval')).toBeNull()
    expect(connectionName('mcp__github__list_issues')).toBe('GitHub')
    expect(connectionName('mcp__meta-ads__get_campaigns')).toBe('Meta Ads')
    expect(connectionName('mcp__lexware__list_invoices')).toBe('Lexware')
    expect(connectionName('mcp__motion__generate', known)).toBe('Bild- und Videogenerierung')
    expect(connectionName('mcp__eigener-dienst__x')).toBe('eigener-dienst')
    expect(connectionName('Read')).toBeNull()
    expect(connectionName('Bash')).toBeNull()
    expect(connectionNames(['Read', 'mcp__baxos__board_get', 'WebFetch', 'mcp__baxos__board_add', 'Bash'])).toEqual(['Board', 'Web'])
  })

  it('erkennt nur ausdrücklich genannte Dienste als gebraucht', () => {
    expect(neededConnections('Trag mir den Termin morgen in den Kalender ein')).toEqual(['Kalender'])
    expect(neededConnections('Poste das Reel auf Instagram')).toEqual(['Browser'])
    expect(neededConnections('Rechnungen aus Lexware holen')).toEqual(['Lexware'])
    expect(neededConnections('Zahlen aus dem Ads Manager')).toEqual(['Meta Ads'])
    expect(neededConnections('Schreib drei Hooks')).toEqual([])
  })
})

describe('Was gemacht wurde, was offen ist', () => {
  it('steht als feste Regel im Systemprompt des Ausführers, der Prompt bleibt fest', () => {
    const sys = executorSystem(TEAMS[2], '/vault', [])
    expect(sys).toContain(SUMMARY_RULE)
    expect(executorSystem(TEAMS[2], '/vault', [])).toBe(sys)
  })

  it('liest die feste Form nachsichtig', () => {
    expect(parseSummary('Hier die Hooks.\n\nErledigt:\n- Drei Hooks geschrieben\n- Längen geprüft\n\nOffen: nichts')).toEqual({ done: ['Drei Hooks geschrieben', 'Längen geprüft'], open: [], formatted: true })
    expect(parseSummary('Text\n\n## Erledigt\n')).toMatchObject({ formatted: false })
    expect(parseSummary('## Erledigt\n- A\n\n## Offen\n- B')).toEqual({ done: ['A'], open: ['B'], formatted: true })
    expect(parseSummary('Offen bleibt die Frage, ob das reicht.').formatted).toBe(false)
    expect(parseSummary('Text\n\n**Erledigt:**\n* `a.ts` geändert\n1. Tests laufen\n\n**Offen:**\n- Push durch dich\n- Bild fehlt')).toEqual({ done: ['a.ts geändert', 'Tests laufen'], open: ['Push durch dich', 'Bild fehlt'], formatted: true })
    expect(parseSummary('### Erledigt: Artikel entworfen\n### Offen: Freigabe der Überschrift')).toEqual({ done: ['Artikel entworfen'], open: ['Freigabe der Überschrift'], formatted: true })
    const many = parseSummary(`Erledigt:\n${Array.from({ length: 8 }, (_, i) => `- Punkt ${i}`).join('\n')}`)
    expect(many.done).toHaveLength(5)
    // Fließtext nach dem Abschnitt gehört nicht dazu.
    expect(parseSummary('Erledigt:\n- A\n\nMehr Text danach.').done).toEqual(['A'])
  })

  it('nimmt ohne Form die ersten Sätze', () => {
    expect(parseSummary('# Titel\nIch habe drei Hooks geschrieben. Alle sind kurz. Der dritte ist frech.')).toEqual({ done: ['Ich habe drei Hooks geschrieben.', 'Alle sind kurz.'], open: [], formatted: false })
    expect(firstSentences('```\ncode\n```\n- Erster Punkt. Zweiter Satz.')).toEqual(['Erster Punkt.', 'Zweiter Satz.'])
    expect(parseSummary('')).toEqual({ done: [], open: [], formatted: false })
  })

  it('sammelt Offenes aus Antwort, Prüfung, Kritik, Rückfrage und fehlenden Verbindungen, jedes einmal', () => {
    const t = base({
      status: 'eskaliert',
      result: 'Ergebnis\n\nOffen:\n- Bild fehlt',
      verdict: { pass: false, verletzt: ['Hook 2 ist zu lang', 'Kein Beleg für die Zahl'], hinweise: '' },
      critiques: [{ blickwinkel: 'Nutzen', urteil: 'x', punkte: [{ schwere: 'hoch', befund: 'Kein Beleg für die Zahl', vorschlag: '' }, { schwere: 'mittel', befund: 'Ton zu werblich', vorschlag: '' }, { schwere: 'niedrig', befund: 'Komma fehlt', vorschlag: '' }] }],
      missing: ['Kalender']
    })
    expect(openItems(t)).toEqual([
      { text: 'Bild fehlt', source: 'ausfuehrung' },
      { text: 'Hook 2 ist zu lang', source: 'pruefung' },
      { text: 'Kein Beleg für die Zahl', source: 'kritik' },
      { text: 'Verbindung fehlt: Kalender', source: 'verbindung' }
    ])
    // Nach der Freigabe zählen alte Mängel aus Prüfung und Kritik nicht mehr.
    expect(openItems({ ...t, status: 'freigegeben' })).toEqual([
      { text: 'Bild fehlt', source: 'ausfuehrung' },
      { text: 'Verbindung fehlt: Kalender', source: 'verbindung' }
    ])
    expect(openItems(base({ status: 'wartet', plan: { rueckfrage: 'Für welche Zielgruppe?', komplexitaet: 'M', modell: 'standard', kriterien: [], auftrag: '' } }))).toEqual([{ text: 'Für welche Zielgruppe?', source: 'rueckfrage' }])
    expect(openItems(base({ result: 'Erledigt:\n- A\nOffen: nichts' }))).toEqual([])
    // Am Ende doch benutzt: fehlt nicht.
    expect(openItems(base({ missing: ['Browser'], connections: ['Browser'] }))).toEqual([])
  })
})

describe('Agenten des Teams', () => {
  it('zeigt arbeitend, fertig, kommt noch und nicht gebraucht', () => {
    let agents = withAgent(undefined, 'plan', undefined, () => ({ state: 'fertig', runs: 1, costUsd: 0.01 }), 'fable')
    agents = withAgent(agents, 'ausfuehrung', undefined, () => ({ state: 'arbeitet' }), 'sonnet')
    agents = withAgent(agents, 'pruefung', undefined, () => ({}), 'haiku')
    agents = withAgent(agents, 'kritik', 'Nutzen für Thomas', () => ({}), 'sonnet')
    const running = teamAgents(base({ status: 'ausfuehrung', agents, costUsd: 0.04 }))
    expect(running.map((a) => [a.label, a.angle, a.state])).toEqual([
      ['Plan', undefined, 'fertig'],
      ['Ausführung', undefined, 'arbeitet'],
      ['Prüfung', undefined, 'kommt noch'],
      ['Kritik', 'Nutzen für Thomas', 'kommt noch'],
      ['Gedächtnis', undefined, 'kommt noch']
    ])
    expect(running[0]).toMatchObject({ model: 'fable', runs: 1, share: 25 })
    expect(teamAgents(base({ status: 'ausfuehrung', agents, paused: { reason: 'Wartet auf deine Freigabe im Master.', since: '' } }))[1].state).toBe('wartet auf dich')
    const ended = teamAgents(base({ status: 'freigegeben', agents }))
    expect(ended.map((a) => a.state)).toEqual(['fertig', 'fertig', 'nicht gebraucht', 'nicht gebraucht', 'nicht gebraucht'])
  })

  it('zeigt bei Stufe S Prüfung und Kritik als einen Agenten', () => {
    const agents = withAgent(undefined, 'pruefung', 'Nutzen', () => ({ state: 'fertig', runs: 1 }), 'haiku')
    const v = teamAgents(base({ agents }))
    expect(v.map((a) => a.label)).toEqual(['Plan', 'Ausführung', 'Prüfung und Kritik', 'Gedächtnis'])
  })

  it('bricht bei älteren Aufgaben ohne Angaben nicht', () => {
    const v = teamAgents(base({ plan: { komplexitaet: 'S', modell: 'standard', kriterien: [], auftrag: '' }, result: 'x', verdict: { pass: true, verletzt: [], hinweise: '' } }))
    expect(v.map((a) => a.state)).toEqual(['fertig', 'fertig', 'fertig', 'nicht gebraucht', 'nicht gebraucht'])
    expect(openItems(base())).toEqual([])
    expect(restingAgents({ orchestrator: 'fable', executorDefault: 'sonnet', analyzer: 'haiku', critic: 'opus' }).map((a) => `${a.label}:${a.model}`)).toEqual(['Plan:fable', 'Ausführung:sonnet', 'Prüfung:haiku', 'Kritik:opus'])
  })
})

describe('Pipeline führt die Daten der Leiste an der Aufgabe', () => {
  it('Agenten live, benutzte Skills und Verbindungen, fehlende Verbindungen, Relevanz-Index mit Aufgabe', async () => {
    const indexFor: (string | undefined)[] = []
    const script: Record<string, string[]> = { orchestrator: [PLAN_M], executor: ['Hooks.\n\nErledigt:\n- Drei Hooks\n\nOffen: nichts'], analyzer: [PASS], critic: [critique()], consolidator: [NOTE] }
    const { p, tasks, outcomes } = setup({}, 1000, {
      run: async (_t, req) => {
        const text = script[req.role]?.shift()
        if (text === undefined) throw new Error(`keine Antwort für ${req.role}`)
        return req.role === 'executor' ? { text, tokens: 10, costUsd: 0.02, connections: ['Board', 'Web'], skills: ['marketing/ad-hook', 'content/stil'] } : { text, tokens: 10, costUsd: 0.01 }
      },
      memoryIndex: (_team, task) => {
        indexFor.push(task)
        return ''
      },
      missing: () => ['Kalender'],
      skillsOf: () => [{ slug: 'ad-hook', name: 'Ad-Hook' }, { slug: 'stil', name: 'Stil' }]
    })
    await p.start(team, 'Drei Hooks für den Termin')
    expect(indexFor).toEqual(['Drei Hooks für den Termin'])
    const last = tasks[tasks.length - 1]
    expect(last.missing).toEqual(['Kalender'])
    expect(last.connections).toEqual(['Board', 'Web'])
    expect(last.skillsUsed).toEqual(['marketing/ad-hook', 'content/stil'])
    expect(outcomes[0].skills).toEqual(['ad-hook'])
    // Während der Ausführung war der Ausführer als arbeitend sichtbar.
    expect(tasks.some((t) => t.status === 'ausfuehrung' && t.agents?.some((a) => a.role === 'ausfuehrung' && a.state === 'arbeitet'))).toBe(true)
    const byRole = Object.fromEntries((last.agents ?? []).map((a) => [`${a.role}${a.angle ? `:${a.angle}` : ''}`, a]))
    expect(byRole.plan).toMatchObject({ state: 'fertig', runs: 1, model: 'fable' })
    expect(byRole.ausfuehrung).toMatchObject({ state: 'fertig', runs: 1, model: 'sonnet', costUsd: 0.02 })
    expect(byRole.pruefung).toMatchObject({ state: 'fertig', model: 'haiku' })
    expect(Object.keys(byRole).some((k) => k.startsWith('kritik:'))).toBe(true)
    expect(byRole.gedaechtnis).toMatchObject({ state: 'fertig' })
    // Frühere Stände bleiben unverändert (kein gemeinsames Objekt).
    expect(tasks[0].agents).toBeUndefined()
  })

  it('Stufe S: Prüfung mit Blickwinkel, Fehler eines Laufs markiert den Agenten', async () => {
    const { p, tasks } = setup({ orchestrator: [PLAN], executor: [new Error('kaputt')] })
    await p.start(team, 'Drei Hooks')
    const last = tasks[tasks.length - 1]
    expect(last.status).toBe('fehler')
    expect(last.agents?.find((a) => a.role === 'ausfuehrung')?.state).toBe('fehler')
    expect(last.agents?.find((a) => a.role === 'pruefung')?.angle).toBeTruthy()
  })

  it('merkt entstandene Karten je Aufgabe einmal', async () => {
    const { p, tasks } = setup({ orchestrator: [PLAN], executor: ['ok'], analyzer: [PASS] })
    await p.start(team, 'Drei Hooks')
    const id = tasks[0].id
    p.addOutput(id, { cardId: 'c1', title: 'Hooks', kind: 'artifact' })
    p.addOutput(id, { cardId: 'c1', title: 'Hooks', kind: 'artifact' })
    expect(p.byId(id)?.outputs).toEqual([{ cardId: 'c1', title: 'Hooks', kind: 'artifact' }])
  })
})

describe('Schlussform im Verlauf', () => {
  it('trennt Ergebnis und Schlussform, lässt eine reine Schlussform ganz', async () => {
    const { splitSummary } = await import('../src/shared/facts')
    expect(splitSummary('Drei Hooks\n\n1. A\n\nErledigt:\n- A\n\nOffen:\n- B')).toEqual({ main: 'Drei Hooks\n\n1. A', summary: 'Erledigt:\n- A\n\nOffen:\n- B' })
    expect(splitSummary('Erledigt:\n- A')).toEqual({ main: 'Erledigt:\n- A', summary: '' })
    expect(splitSummary('Nur Text ohne Form.')).toEqual({ main: 'Nur Text ohne Form.', summary: '' })
  })
})
