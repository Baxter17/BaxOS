import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Attention } from '../src/main/attention'
import { BUDGET_USD, extractJson, parsePlan, parseVerdict } from '../src/main/pipeline'
import { fail, NOTE, PASS, PLAN, setup, team } from './pipelineSetup'
import { VORGABEN_NACHBESSERUNG, VORGABEN_PRUEFUNG } from '../src/shared/vorgaben'
import { connectorsFor, DEFAULT_SETTINGS, type Settings } from '../src/main/settings'


describe('Antworten lesen', () => {
  it('holt JSON aus Text und Codeblock', () => {
    expect(extractJson('Hier:\n```json\n{"a": 1}\n```')).toEqual({ a: 1 })
    expect(extractJson('kein json')).toBeNull()
  })
  it('fällt bei unlesbarem Plan auf die Aufgabe zurück', () => {
    expect(parsePlan('???', 'Mach X')).toMatchObject({ auftrag: 'Mach X', komplexitaet: 'M', modell: 'standard' })
    expect(parsePlan('???', 'Mach X').kriterien).toHaveLength(1)
  })
  it('wertet eine Prüfung mit Mängeln nie als bestanden', () => {
    expect(parseVerdict('{"pass": true, "verletzt": ["fehlt"], "hinweise": ""}').pass).toBe(false)
    expect(parseVerdict('unsinn').pass).toBe(false)
  })
})

describe('Pipeline', () => {
  it('Plan → Ausführung → Prüfung mit Kritik → Freigabe, kleine Aufgabe ohne Konsolidierer', async () => {
    const s = setup({ orchestrator: [PLAN], executor: ['Hook 1, 2, 3'], analyzer: [PASS], consolidator: [NOTE] })
    await s.p.start(team, 'Drei Hooks bitte')
    expect(s.calls.map((c) => `${c.role}/${c.model}`)).toEqual(['orchestrator/fable', 'executor/sonnet', 'analyzer/haiku'])
    expect(s.p.task(team)).toMatchObject({ status: 'freigegeben', approval: 'pruefung', attempts: 1, tokens: 3000, budgetUsd: BUDGET_USD.S + 0.001, result: 'Hook 1, 2, 3', sessionId: 'sess-1' })
    expect(s.said).toContain('assistant::Hook 1, 2, 3')
    expect(s.notes).toEqual([])
    expect(s.items).toEqual([])
  })

  it('schreibt die Sitzungsnotiz, wenn nachgebessert wurde', async () => {
    const s = setup({ orchestrator: [PLAN], executor: ['v1', 'v2'], analyzer: [fail('Hook 2 zu lang'), PASS], consolidator: [NOTE] })
    await s.p.start(team, 'Drei Hooks bitte')
    expect(s.calls.map((c) => c.role)).toEqual(['orchestrator', 'executor', 'analyzer', 'executor', 'analyzer', 'consolidator'])
    expect(s.notes).toEqual([{ titel: 'Drei Hooks', zusammenfassung: 'Hooks erstellt.', fakten: ['Hooks sind kurz'], links: ['baxos'] }])
  })

  it('gibt dem Analyzer Kriterien, Vorgaben von Thomas und Ergebnis, dem Ausführer bei Nachbesserung die Mängel mit Vorrang der Vorgaben', async () => {
    const s = setup({ orchestrator: [PLAN], executor: ['v1', 'v2'], analyzer: [fail('Hook 2 zu lang'), PASS], consolidator: [NOTE] })
    await s.p.start(team, 'Drei Hooks bitte, mit viel Vorgeschichte')
    const analyzer = s.calls.find((c) => c.role === 'analyzer')!
    expect(analyzer.prompt).toContain('Nennt drei Hooks')
    expect(analyzer.prompt).toContain('v1')
    // VORGABEN: der Originaltext steht als Maßstab im Prompt, nicht nur die Kurzfassung des Plans.
    expect(analyzer.prompt).toContain('Vorgaben von Thomas (verbindlich):\n<material>\nOriginaltext von Thomas:\nDrei Hooks bitte, mit viel Vorgeschichte')
    expect(analyzer.system).toContain(VORGABEN_PRUEFUNG)
    expect(analyzer.tools).toBe(false)
    const [first, second] = s.calls.filter((c) => c.role === 'executor')
    expect(first.resume).toBeUndefined()
    expect(second.prompt).toContain('Hook 2 zu lang')
    expect(second.prompt).toContain(VORGABEN_NACHBESSERUNG)
    expect(second.resume).toBe('sess-1')
    expect(s.p.task(team)).toMatchObject({ status: 'freigegeben', attempts: 2, result: 'v2' })
  })

  it('eskaliert nach zwei Nachbesserungen an den Master', async () => {
    const s = setup({ orchestrator: [PLAN], executor: ['v1', 'v2', 'v3'], analyzer: [fail('a'), fail('b'), fail('c')] })
    await s.p.start(team, 'x')
    expect(s.p.task(team)).toMatchObject({ status: 'eskaliert', attempts: 3 })
    expect(s.items).toHaveLength(1)
    expect(s.items[0]).toMatchObject({ kind: 'eskalation', team })
    expect(s.items[0].actions.map((a) => a.id)).toEqual(['retry-strong', 'approve', 'discard'])
    // Der letzte Stand steht im Verlauf, damit Thomas nicht blind entscheidet, und erscheint bei der Übernahme nicht doppelt.
    expect(s.said.filter((m) => m.startsWith('assistant::') && !m.includes('Verstanden, ich fange an.'))).toEqual(['assistant::v3'])
    await s.p.resolve(s.p.task(team)!.id, 'approve')
    expect(s.said.filter((m) => m.startsWith('assistant::') && !m.includes('Verstanden, ich fange an.'))).toEqual(['assistant::v3'])
  })

  it('eskaliert sofort, wenn derselbe Mangel zweimal auftritt', async () => {
    const s = setup({ orchestrator: [PLAN], executor: ['v1', 'v2'], analyzer: [fail('Hook 2 zu lang'), fail('hook 2 zu lang ')] })
    await s.p.start(team, 'x')
    expect(s.p.task(team)).toMatchObject({ status: 'eskaliert', attempts: 2 })
  })

  it('Frage: direkte Antwort ohne Kriterien, Prüfung und Kritik, mit wenigen Zügen', async () => {
    const FRAGE = '{"rueckfrage": null, "art": "frage", "komplexitaet": "S", "modell": "standard", "kriterien": ["x"], "auftrag": "Was ist der letzte PR?"}'
    const s = setup({ orchestrator: [FRAGE], executor: ['PR #1044, gemergt am 22.11.'], analyzer: [], consolidator: [NOTE] })
    await s.p.start(team, 'Was ist der letzte PR?')
    const task = s.p.task(team)!
    expect(task).toMatchObject({ status: 'freigegeben', attempts: 1, result: 'PR #1044, gemergt am 22.11.' })
    expect(task.plan).toMatchObject({ art: 'frage', kriterien: [] })
    expect(s.calls.some((c) => c.role === 'analyzer' || c.role === 'critic')).toBe(false)
    expect(s.calls.find((c) => c.role === 'executor')).toMatchObject({ maxTurns: 15 })
  })

  it('Frage mit Oberfläche gilt als Aufgabe', () => {
    expect(parsePlan('{"art": "frage", "oberflaeche": true, "kriterien": ["a"], "auftrag": "Bau den Screen"}', 'Bau den Screen', 'coding').art).toBeUndefined()
  })

  it('ohne „Ergebnisse prüfen lassen“: ein Lauf, keine Prüfung, keine Kritik, Ergebnis direkt freigegeben', async () => {
    const s = setup({ orchestrator: [PLAN], executor: ['Ergebnis'], analyzer: [fail('würde nachbessern')], consolidator: [NOTE] }, 1000, { reviewOn: () => false })
    await s.p.start(team, 'x')
    expect(s.p.task(team)).toMatchObject({ status: 'freigegeben', attempts: 1, result: 'Ergebnis' })
    expect(s.calls.filter((c) => c.role === 'executor')).toHaveLength(1)
    expect(s.calls.some((c) => c.role === 'analyzer' || c.role === 'critic')).toBe(false)
  })

  it('ohne Prüfung gehen rote Projekttests trotzdem zur Nachbesserung zurück', async () => {
    let n = 0
    const s = setup({ orchestrator: [PLAN], executor: ['v1', 'v2'], consolidator: [NOTE] }, 1000, { reviewOn: () => false, gate: async () => (n++ === 0 ? ['Test rot'] : []) })
    await s.p.start(team, 'x')
    expect(s.p.task(team)).toMatchObject({ status: 'freigegeben', attempts: 2, result: 'v2' })
  })

  it('keine Budgetbremse: teure Nachbesserung läuft ohne Pause durch, ohne Kostengrenze für den Ausführer', async () => {
    const s = setup({ orchestrator: [PLAN], executor: ['v1', 'v2'], analyzer: [fail('a'), PASS], consolidator: [NOTE] }, 10, {}, 0.6)
    await s.p.start(team, 'x')
    const task = s.p.task(team)!
    expect(task).toMatchObject({ status: 'freigegeben', attempts: 2 })
    expect(s.items.some((i) => i.kind === 'budget')).toBe(false)
    expect(s.calls.filter((c) => c.role === 'executor').every((c) => c.maxBudgetUsd === undefined)).toBe(true)
  })

  it('Master: nochmal mit Opus, übernehmen, verwerfen', async () => {
    const script = () => ({ orchestrator: [PLAN], executor: ['v1', 'v2', 'v3', 'v4'], analyzer: [fail('a'), fail('b'), fail('c'), PASS], consolidator: [NOTE] })
    const a = setup(script())
    await a.p.start(team, 'x')
    await a.p.resolve(a.p.task(team)!.id, 'retry-strong')
    expect(a.calls.filter((c) => c.role === 'executor').map((c) => c.model)).toEqual(['sonnet', 'sonnet', 'sonnet', 'opus'])
    expect(a.p.task(team)).toMatchObject({ status: 'freigegeben', result: 'v4' })

    const b = setup(script())
    await b.p.start(team, 'x')
    await b.p.resolve(b.p.task(team)!.id, 'approve')
    expect(b.p.task(team)!.status).toBe('freigegeben')
    expect(b.said).toContain('assistant::v3')
    expect(b.said).toContain('note:Master:Von dir ohne bestandene Prüfung übernommen.')
    expect(b.p.task(team)?.unchecked).toBe(true)

    const c = setup(script())
    await c.p.start(team, 'x')
    await c.p.resolve(c.p.task(team)!.id, 'discard')
    expect(c.p.task(team)!.status).toBe('verworfen')
    await c.p.resolve(c.p.task(team)!.id, 'approve')
    expect(c.p.task(team)!.status).toBe('verworfen')
  })

  it('stellt eine Rückfrage, ohne auszuführen, und gibt sie beim nächsten Plan mit', async () => {
    const s = setup({ orchestrator: ['{"rueckfrage": "Für welche Zielgruppe?", "kriterien": [], "auftrag": ""}', PLAN], executor: ['v1'], analyzer: [PASS], consolidator: [NOTE] })
    await s.p.start(team, 'Mach eine Kampagne')
    expect(s.calls).toHaveLength(1)
    expect(s.items[0]).toMatchObject({ kind: 'rueckfrage', detail: 'Für welche Zielgruppe?' })
    expect(s.said).toContain('assistant:Planer:Für welche Zielgruppe?')
    await s.p.start(team, 'Private Vermieter')
    expect(s.calls[1].prompt).toContain('Für welche Zielgruppe?')
    expect(s.p.task(team)!.status).toBe('freigegeben')
  })

  it('meldet Fehler an den Master, Abbruch nicht', async () => {
    const a = setup({ orchestrator: [new Error('Authentication error')] })
    await a.p.start(team, 'x')
    expect(a.p.task(team)!.status).toBe('fehler')
    expect(a.items[0].kind).toBe('fehler')
    const b = setup({ orchestrator: [PLAN], executor: [new Error('Abgebrochen.')] })
    await b.p.start(team, 'x')
    expect(b.p.task(team)!.status).toBe('verworfen')
    expect(b.items).toEqual([])
  })

  it('bleibt freigegeben, wenn die Gedächtnis-Pflege scheitert', async () => {
    const s = setup({ orchestrator: [PLAN], executor: ['v1'], analyzer: [PASS], consolidator: [new Error('kaputt')] })
    await s.p.start(team, 'x')
    expect(s.p.task(team)!.status).toBe('freigegeben')
    expect(s.notes).toEqual([])
    expect(s.items).toEqual([])
  })
})

describe('Lernen und Workflows', () => {
  it('gibt der Pflege Skills, andere Teams und die nachgebesserten Mängel mit', async () => {
    const s = setup({ orchestrator: [PLAN], executor: ['v1', 'v2'], analyzer: [fail('Hook 2 zu lang'), PASS], consolidator: [NOTE] })
    await s.p.start(team, 'x')
    const c = s.calls.find((x) => x.role === 'consolidator')!
    expect(c.prompt).toContain('Hook 2 zu lang')
    expect(c.prompt).toContain('Ad-Hook: kurze Hooks')
    expect(c.prompt).toContain('content: Artikel')
    expect(s.learned).toHaveLength(1)
    expect(s.learned[0].noteId).toBe('sitzung-1')
  })
  it('startet einen Workflow ohne Planungsschritt', async () => {
    const s = setup({ executor: ['v1'], analyzer: [PASS], consolidator: [NOTE] })
    await s.p.start('content', 'Thema Nebenkosten', { workflowId: 'w1', name: 'Hooks', plan: { komplexitaet: 'S', modell: 'stark', kriterien: ['Drei Hooks'], auftrag: 'Vorlage\n\nEingabe: Thema Nebenkosten' } })
    expect(s.calls.map((c) => `${c.role}/${c.model}`)).toEqual(['executor/opus', 'analyzer/haiku'])
    expect(s.p.task('content')).toMatchObject({ status: 'freigegeben', workflowId: 'w1', budgetUsd: BUDGET_USD.S })
  })
})

describe('Verbindungen', () => {
  const on = (ids: string[]): Settings => ({ ...DEFAULT_SETTINGS, connectors: Object.fromEntries(Object.entries(DEFAULT_SETTINGS.connectors).map(([id, c]) => [id, { ...c, enabled: ids.includes(id) }])) })

  it('sind ab Werk alle aus', () => {
    expect(connectorsFor(DEFAULT_SETTINGS, 'marketing', {})).toMatchObject({ labels: [], mcpServers: {}, extraArgs: {} })
  })
  it('gibt Meta Ads nur dem Marketing-Team und setzt das Token aus der Umgebung ein', () => {
    const s = on(['meta-ads', 'lexware', 'chrome'])
    const env = { META_ADS_TOKEN: 'abc', LEXWARE_API_TOKEN: 'xyz' }
    const m = connectorsFor(s, 'marketing', env)
    expect(m.labels).toEqual(['Meta Ads', 'Lexware Office', 'Chrome-Erweiterung'])
    expect(m.mcpServers['meta-ads']).toMatchObject({ headers: { Authorization: 'Bearer abc' } })
    expect(m.mcpServers.lexware).toMatchObject({ env: { LEXWARE_API_TOKEN: 'xyz' } })
    expect(m.extraArgs).toEqual({ chrome: null })
    expect(Object.keys(connectorsFor(s, 'coding', env).mcpServers)).toEqual(['lexware'])
  })
  it('überspringt eine Verbindung ohne Token', () => {
    const c = connectorsFor(on(['meta-ads']), 'marketing', {})
    expect(c.mcpServers).toEqual({})
    expect(c.skipped[0]).toContain('META_ADS_TOKEN')
  })
  it('lässt lesende Werkzeuge durch, schreibende nicht', () => {
    const re = new RegExp(connectorsFor(on(['lexware']), 'coding', { LEXWARE_API_TOKEN: 'x' }).autoAllow, 'i')
    for (const t of ['list_invoices', 'get_contact', 'ads_get_insights', 'search_vouchers']) expect(re.test(t), t).toBe(true)
    for (const t of ['create_invoice', 'update_campaign_budget', 'delete_contact', 'ads_create_campaign', 'finalize_invoice']) expect(re.test(t), t).toBe(false)
  })
})

describe('Master', () => {
  it('zählt offene Einträge, erledigt sie einmal und behält sie über einen Neustart', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'baxos-att-')), 'attention.json')
    const counts: number[] = []
    const a = new Attention(file, (n) => counts.push(n))
    const item = a.add({ team: 'coding', kind: 'eskalation', title: 't', detail: 'd', actions: [{ id: 'approve', label: 'Ja' }] })
    a.add({ team: 'coding', kind: 'rueckfrage', title: 'f', detail: 'd', actions: [{ id: 'ok', label: 'Gelesen' }] })
    expect(a.resolve(item.id, 'gibt-es-nicht')).toBeNull()
    expect(a.resolve(item.id, 'approve')?.resolved).toBe('approve')
    expect(a.resolve(item.id, 'approve')).toBeNull()
    a.resolveWhere((i) => i.kind === 'rueckfrage', 'ok')
    expect(counts).toEqual([1, 2, 1, 0])
    expect(new Attention(file, () => {}).list()).toHaveLength(2)
  })
})

describe('Aufgaben in einem Projekt', () => {
  it('legt vor der ersten Ausführung den Arbeits-Branch an und nennt ihn im Auftrag', async () => {
    const prepared: string[] = []
    const s = setup({ orchestrator: [PLAN], executor: ['erste', 'zweite'], analyzer: [fail('Zu lang'), PASS], consolidator: [NOTE] }, 1000, {
      prepare: async (task) => {
        prepared.push(task.id)
        return { projectId: 'p1', project: 'app', branch: 'baxos/abc12' }
      },
      review: async () => 'Geänderte Dateien im Projekt app:\nlib/login.dart +12 -3\n\nDiff (gekürzt):\n+class Login {}'
    })
    await s.p.start(team, 'Login-Maske bauen')
    expect(prepared).toHaveLength(1)
    const execs = s.calls.filter((c) => c.role === 'executor')
    expect(execs).toHaveLength(2)
    for (const e of execs) expect(e.prompt).toContain('Arbeits-Branch: baxos/abc12')
    const checks = s.calls.filter((c) => c.role === 'analyzer')
    expect(checks[0].prompt).toContain('lib/login.dart +12 -3')
    expect(checks[0].prompt).toContain('+class Login {}')
    expect(checks[0].prompt.startsWith('Akzeptanzkriterien:')).toBe(true)
    expect(s.p.task(team)?.workspace).toEqual({ projectId: 'p1', project: 'app', branch: 'baxos/abc12' })
    expect(s.said.some((x) => x.includes('baxos/abc12'))).toBe(true)
  })
  it('lässt ohne Projekt alles wie bisher', async () => {
    const s = setup({ orchestrator: [PLAN], executor: ['ok'], analyzer: [PASS], consolidator: [NOTE] }, 1000, { prepare: async () => undefined, review: async () => 'darf nicht erscheinen' })
    await s.p.start(team, 'Hooks')
    expect(s.calls.find((c) => c.role === 'analyzer')!.prompt).not.toContain('darf nicht erscheinen')
    expect(s.calls.find((c) => c.role === 'executor')!.prompt).not.toContain('Arbeits-Branch')
    expect(s.p.task(team)?.workspace).toBeUndefined()
  })
  it('bricht mit klarer Meldung ab, wenn das Projekt fehlt', async () => {
    const s = setup({ orchestrator: [PLAN] }, 1000, { prepare: async () => Promise.reject(new Error('Der Projektordner /x fehlt.')) })
    await s.p.start(team, 'Hooks')
    expect(s.p.task(team)?.status).toBe('fehler')
    expect(s.items[0].detail).toContain('Projektordner /x fehlt')
  })
  it('fragt nicht nach Push und Pull Request, wenn nichts geändert wurde', async () => {
    const s = setup({ orchestrator: [PLAN], executor: ['nur gelesen'], analyzer: [PASS], consolidator: [NOTE] }, 1000, {
      prepare: async () => ({ projectId: 'p1', project: 'app', branch: 'baxos/x' }),
      hasChanges: async () => false
    })
    await s.p.start(team, 'Offene Punkte prüfen')
    expect(s.p.task(team)?.status).toBe('freigegeben')
    expect(s.items.some((i) => i.kind === 'ergebnis')).toBe(false)
    expect(s.said.some((x) => x.includes('nichts geändert'))).toBe(true)
  })
  it('fragt nach Push und Pull Request, wenn etwas geändert wurde', async () => {
    const s = setup({ orchestrator: [PLAN], executor: ['gebaut'], analyzer: [PASS], consolidator: [NOTE] }, 1000, {
      prepare: async () => ({ projectId: 'p1', project: 'app', branch: 'baxos/x' }),
      hasChanges: async () => true
    })
    await s.p.start(team, 'Login bauen')
    expect(s.items.some((i) => i.kind === 'ergebnis')).toBe(true)
  })
  it('lässt den Analyzer prüfen, auch wenn die Änderungen nicht lesbar sind', async () => {
    const s = setup({ orchestrator: [PLAN], executor: ['ok'], analyzer: [PASS], consolidator: [NOTE] }, 1000, {
      prepare: async () => ({ projectId: 'p1', project: 'app', branch: 'baxos/x' }),
      review: async () => Promise.reject(new Error('git kaputt'))
    })
    await s.p.start(team, 'Hooks')
    expect(s.calls.find((c) => c.role === 'analyzer')!.prompt).toContain('Änderungen konnten nicht gelesen werden: git kaputt')
    expect(s.p.task(team)?.status).toBe('freigegeben')
  })
})

describe('Ausführer-Prompt', () => {
  it('nennt Projekt, Regeln und aktive Konten, ohne Projekt bleibt es beim Lesen', async () => {
    const { executorSystem } = await import('../src/main/prompts')
    const { TEAMS } = await import('../src/shared/types')
    const coding = TEAMS[0]
    const withProject = executorSystem(coding, '/v', [], '', { project: { name: 'app', repo: 'baxter17/app', path: '/p/app', flutter: true } })
    expect(withProject).toContain('Projekt app (GitHub baxter17/app) unter /p/app')
    expect(withProject).toContain('Pushe nie')
    expect(withProject).toContain('CLAUDE.md und AGENTS.md')
    expect(withProject).not.toContain('Du darfst keine Dateien schreiben')
    const plain = executorSystem(coding, '/v', [])
    expect(plain).toContain('Du darfst keine Dateien schreiben')
    expect(plain).not.toContain('ask_approval')
    const marketing = executorSystem(TEAMS[2], '/v', [], '', { accounts: [{ id: 'instagram', label: 'Instagram', handle: '@immomvp', enabled: true, teams: ['marketing'] }] })
    expect(marketing).toContain('Instagram (@immomvp)')
    expect(marketing).toContain('ask_approval')
    expect(marketing).toContain('image_import')
    expect(marketing).toContain('nie Passwörter')
  })
})

describe('Assistenz-Team', () => {
  it('kennt heutiges Datum, Zeitzone und die Kalender-Regeln', async () => {
    const { executorSystem, orchestratorPrompt } = await import('../src/main/prompts')
    const { TEAMS } = await import('../src/shared/types')
    const a = TEAMS.find((t) => t.id === 'assistenz')!
    expect(a.focus).toContain('Termine')
    const sys = executorSystem(a, '/v', [], '', { today: 'Samstag, 21. November 2026, Zeitzone Europe/Berlin', calendar: { read: true, write: true } })
    expect(sys).toContain('Heute ist Samstag, 21. November 2026')
    expect(sys).toContain('calendar_create')
    expect(sys).toContain('im Master zur Freigabe')
    expect(executorSystem(a, '/v', [], '', { calendar: { read: true, write: false } })).toContain('Schreiben ist nicht verbunden')
    expect(executorSystem(a, '/v', [], '', { calendar: { read: false, write: false } })).toContain('Kein Kalender verbunden')
    expect(orchestratorPrompt('Verschieb den Zahnarzt', '', '', 'Samstag')).toContain('Heute: Samstag')
  })
})

describe('Sende-Optionen aus dem Eingabefeld', () => {
  it('die Modellwahl im Chat überschreibt die Entscheidung des Plans', async () => {
    const s = setup({ orchestrator: [PLAN], executor: ['ok'], analyzer: [PASS], consolidator: [NOTE] })
    await s.p.start(team, 'Drei Hooks bitte', undefined, { modell: 'stark' })
    expect(s.calls.find((c) => c.role === 'executor')?.model).toBe('opus')
    expect(s.p.task(team)).toMatchObject({ model: 'opus', plan: { modell: 'stark' } })
    expect(s.said.some((x) => x.includes('Modell opus, von dir gewählt'))).toBe(true)
  })
  it('ohne Wahl entscheidet der Plan, auch bei Workflows greift die Wahl', async () => {
    const s = setup({ orchestrator: [JSON.stringify({ komplexitaet: 'L', modell: 'stark', kriterien: ['a'], auftrag: 'x' })], executor: ['ok'], analyzer: [PASS], consolidator: [NOTE] })
    await s.p.start(team, 'Umbau')
    expect(s.calls.find((c) => c.role === 'executor')?.model).toBe('opus')
    const w = setup({ executor: ['ok'], analyzer: [PASS], consolidator: [NOTE] })
    await w.p.start('content', 'x', { workflowId: 'w1', name: 'Hooks', plan: { komplexitaet: 'S', modell: 'stark', kriterien: ['a'], auftrag: 'y' } }, { modell: 'standard' })
    expect(w.calls.find((c) => c.role === 'executor')?.model).toBe('sonnet')
  })
  it('eine Rückfrage bleibt eine Rückfrage, auch mit Modellwahl', async () => {
    const s = setup({ orchestrator: [JSON.stringify({ rueckfrage: 'Für welche Plattform?' })] })
    await s.p.start(team, 'Mach Werbung', undefined, { modell: 'stark' })
    expect(s.p.task(team)).toMatchObject({ status: 'wartet' })
    expect(s.calls.map((c) => c.role)).toEqual(['orchestrator'])
  })
  it('prüft Optionen aus dem Renderer', async () => {
    const { parseSendOptions } = await import('../src/main/prompts')
    expect(parseSendOptions(null)).toEqual({})
    expect(parseSendOptions({ model: 'riesig', cards: 'a' })).toEqual({ model: undefined, cards: [] })
    expect(parseSendOptions({ model: 'stark', cards: ['a', 'a', 3, 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k'] })).toEqual({ model: 'stark', cards: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'] })
  })
  it('hängt Karten und mit /name gewählte Skills an den Aufgabentext', async () => {
    const { taskText, slashNames } = await import('../src/main/prompts')
    const skills = [{ slug: 'fehler-untersuchen', name: 'Fehler untersuchen' }, { slug: 'ad-hook', name: 'Ad-Hook' }]
    expect(slashNames('Bitte /ad-hook nutzen, nicht a/b und /Fehler-untersuchen')).toEqual(['ad-hook', 'fehler-untersuchen'])
    const t = taskText('Drei Hooks /ad-hook /gibtsnicht', [{ id: 'c1', title: 'Moodboard' }, { id: 'c2', title: '' }], skills)
    expect(t).toContain('Referenz-Karten im Board: c1 (Moodboard), c2 (ohne Titel). Lies sie mit board_get.')
    expect(t).toContain('Verbindliche Skills für diese Aufgabe: Ad-Hook (/ad-hook).')
    expect(t).not.toContain('gibtsnicht)')
    expect(taskText('Nur Text', [], skills)).toBe('Nur Text')
  })
  it('der Plan-Prompt macht /name-Skills verbindlich', async () => {
    const { orchestratorSystem } = await import('../src/main/prompts')
    expect(orchestratorSystem({ id: 'coding', name: 'Coding', colorVar: '', focus: '' })).toContain('mit /name')
  })
})

describe('Viele Arbeitsschritte', () => {
  /** Ausführer meldet zweimal „Höchstzahl erreicht“, dann ein Ergebnis. */
  function turns(stopsBeforeDone: number) {
    const answers: Record<string, string[]> = { orchestrator: [PLAN], analyzer: [PASS], consolidator: [NOTE] }
    let execRuns = 0
    const calls: { role: string; resume?: string; prompt: string }[] = []
    const s = setup({}, 1000, {
      run: async (_t, req) => {
        calls.push({ role: req.role, resume: req.resume, prompt: req.prompt })
        if (req.role === 'executor') {
          execRuns++
          if (execRuns <= stopsBeforeDone) return { text: `Teil ${execRuns}`, sessionId: 'sess-a', tokens: 10, costUsd: 0.001, stopped: 'turns' as const }
          return { text: 'Fertig.', sessionId: 'sess-a', tokens: 10, costUsd: 0.001 }
        }
        const next = answers[req.role]?.shift()
        if (next === undefined) throw new Error(`Keine Antwort für ${req.role}`)
        return { text: next, sessionId: 'x', tokens: 10, costUsd: 0.001 }
      }
    })
    return { ...s, runs: calls }
  }
  it('macht nach der Höchstzahl automatisch in derselben Sitzung weiter', async () => {
    const s = turns(2)
    await s.p.start(team, 'Großer Umbau')
    const ex = s.runs.filter((c) => c.role === 'executor')
    expect(ex).toHaveLength(3)
    expect(ex[0].resume).toBeUndefined()
    expect(ex[1].resume).toBe('sess-a')
    expect(ex[2].resume).toBe('sess-a')
    expect(ex[1].prompt).toContain('Mach genau dort weiter')
    expect(s.p.task(team)).toMatchObject({ status: 'freigegeben', result: 'Fertig.', attempts: 1 })
    expect(s.said.filter((x) => x.includes('macht automatisch weiter'))).toHaveLength(2)
  })
  it('endet nach zu vielen Fortsetzungen mit einem verständlichen Fehler', async () => {
    const s = turns(99)
    await s.p.start(team, 'Endlos')
    expect(s.runs.filter((c) => c.role === 'executor')).toHaveLength(5)
    expect(s.p.task(team)).toMatchObject({ status: 'fehler' })
    expect(s.said.some((x) => x.includes('Fortsetzungen noch mehr Schritte'))).toBe(true)
  })
})
