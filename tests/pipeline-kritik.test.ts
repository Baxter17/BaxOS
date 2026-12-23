import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { BREAKS_EXISTING, CHECK_AND_CRITIC_SYSTEM, CRITIC_SYSTEM, artifactDigest, cleanAngles, criticsFor, parseCheckAndCritique, parseCritique } from '../src/main/critic'
import { BUDGET_USD, namedSkills, parsePlan, parseVerdict } from '../src/main/pipeline'
import { loadSettings } from '../src/main/settings'
import { critique, fail, kritiken, NOTE, PASS, passWith, PLAN, PLAN_L, PLAN_M, setup, team } from './pipelineSetup'

const plan = (k: 'S' | 'M' | 'L', kritiker?: { blickwinkel: string }[]) => ({ komplexitaet: k, modell: 'standard' as const, kriterien: ['a'], auftrag: 'x', ...(kritiker ? { kritiker } : {}) })

describe('Kritiker: Staffelung', () => {
  it('S im Prüfaufruf, M ein Kritiker, L zwei bis drei mit Blickwinkeln aus dem Plan', () => {
    expect(criticsFor(plan('S'), 'marketing')).toEqual({ combined: true, angles: ['Wirkung auf die Zielgruppe'] })
    expect(criticsFor(plan('M'), 'marketing')).toEqual({ combined: false, angles: ['Wirkung auf die Zielgruppe'] })
    expect(criticsFor(plan('L'), 'coding').angles).toEqual(['Korrektheit und Randfälle', 'Sicherheit und Datenschutz'])
    expect(criticsFor(plan('L', [{ blickwinkel: 'A' }, { blickwinkel: 'B' }, { blickwinkel: 'C' }]), 'coding').angles).toEqual(['A', 'B', 'C'])
    expect(criticsFor(plan('L', [{ blickwinkel: 'Nur einer' }]), 'coding').angles).toEqual(['Nur einer', 'Korrektheit und Randfälle'])
  })
  it('beim BaxOS-Team ist ab M immer „Bricht das etwas Bestehendes?“ dabei, höchstens drei', () => {
    expect(criticsFor(plan('M'), 'baxos').angles).toEqual([BREAKS_EXISTING])
    expect(criticsFor(plan('M', [{ blickwinkel: 'Tempo' }]), 'baxos').angles).toEqual([BREAKS_EXISTING, 'Tempo'])
    expect(criticsFor(plan('L', [{ blickwinkel: 'A' }, { blickwinkel: 'B' }, { blickwinkel: 'C' }]), 'baxos').angles).toEqual([BREAKS_EXISTING, 'A', 'B'])
  })
  it('parsePlan begrenzt und säubert das Feld kritiker', () => {
    const p = parsePlan(JSON.stringify({ komplexitaet: 'L', kriterien: ['a'], auftrag: 'x', kritiker: [{ blickwinkel: '  Sicherheit ' }, 'Tempo', { blickwinkel: 'sicherheit' }, { blickwinkel: '' }, 3, { blickwinkel: 'D' }, { blickwinkel: 'E' }] }), 'x')
    expect(p.kritiker).toEqual([{ blickwinkel: 'Sicherheit' }, { blickwinkel: 'Tempo' }, { blickwinkel: 'D' }])
    expect(parsePlan(JSON.stringify({ kriterien: ['a'], auftrag: 'x', kritiker: 'kein Array' }), 'x').kritiker).toBeUndefined()
    expect(cleanAngles([{ blickwinkel: 'x'.repeat(500) }])![0].blickwinkel).toHaveLength(120)
  })
})

describe('Kritiker: Antworten lesen', () => {
  it('liest Punkte robust, unbekannte Schwere wird mittel, unlesbar ist null', () => {
    const c = parseCritique('Hier: {"urteil": "Geht so.", "punkte": [{"schwere": "HOCH", "befund": "Falsche Zahl", "vorschlag": "Korrigieren"}, {"schwere": "egal", "befund": "Ton"}, {"befund": ""}]}', 'Zahlen')!
    expect(c).toEqual({ blickwinkel: 'Zahlen', urteil: 'Geht so.', punkte: [{ schwere: 'hoch', befund: 'Falsche Zahl', vorschlag: 'Korrigieren' }, { schwere: 'mittel', befund: 'Ton', vorschlag: '' }] })
    expect(parseCritique('kein json', 'x')).toBeNull()
    expect(parseCritique('{"foo": 1}', 'x')).toBeNull()
    expect(parseCritique('{"urteil": "ok", "punkte": "nein"}', 'x')).toBeNull()
  })
  it('gemeinsamer Aufruf: Prüfurteil und Kritik aus einem JSON', () => {
    const both = parseCheckAndCritique(passWith(['niedrig', 'Komma']), 'Ton', parseVerdict)
    expect(both.verdict.pass).toBe(true)
    expect(both.critique?.punkte).toEqual([{ schwere: 'niedrig', befund: 'Komma', vorschlag: 'Besser machen.' }])
    const noCrit = parseCheckAndCritique('{"pass": true, "verletzt": []}', 'Ton', parseVerdict)
    expect(noCrit.verdict.pass).toBe(true)
    expect(noCrit.critique).toBeNull()
  })
})

describe('Kritiker in der Pipeline', () => {
  it('S: kein zusätzlicher Aufruf, Prüfung und Kritik in einer Antwort mit festem Systemprompt', async () => {
    const s = setup({ orchestrator: [PLAN], executor: ['v1'], analyzer: [passWith(['niedrig', 'Hook 3 schwächer'])], consolidator: [NOTE] })
    await s.p.start(team, 'x')
    expect(s.calls.map((c) => c.role)).toEqual(['orchestrator', 'executor', 'analyzer', 'consolidator'])
    const check = s.calls.find((c) => c.role === 'analyzer')!
    expect(check.system).toBe(CHECK_AND_CRITIC_SYSTEM)
    expect(check.prompt).toContain('Blickwinkel der Kritik: Wirkung auf die Zielgruppe')
    expect(s.said).toContain('note:Kritik:Einwände.\n• klein: Hook 3 schwächer Vorschlag: Besser machen.')
    expect(s.p.task(team)?.status).toBe('freigegeben')
  })
  it('M: ein eigener Kritiker nach bestandener Prüfung, ohne Werkzeuge, mit eigenem Modell', async () => {
    const s = setup({ orchestrator: [PLAN_M], executor: ['v1'], analyzer: [PASS], critic: [critique()], consolidator: [NOTE] })
    await s.p.start(team, 'x')
    expect(s.calls.map((c) => `${c.role}/${c.model}`)).toEqual(['orchestrator/fable', 'executor/sonnet', 'analyzer/haiku', 'critic/sonnet', 'consolidator/haiku'])
    const c = s.calls.find((x) => x.role === 'critic')!
    expect(c.system).toBe(CRITIC_SYSTEM)
    expect(c.tools).toBe(false)
    expect(c.prompt).toContain('Blickwinkel: Wirkung auf die Zielgruppe')
    expect(c.prompt).toContain('Mach es gut.')
    expect(c.prompt).toContain('v1')
  })
  it('M: keine Kritik, wenn die Prüfung scheitert (erst nachbessern)', async () => {
    const s = setup({ orchestrator: [PLAN_M], executor: ['v1', 'v2'], analyzer: [fail('fehlt'), PASS], critic: [critique()], consolidator: [NOTE] })
    await s.p.start(team, 'x')
    expect(s.calls.map((c) => c.role)).toEqual(['orchestrator', 'executor', 'analyzer', 'executor', 'analyzer', 'critic', 'consolidator'])
  })
  it('L: Blickwinkel aus dem Plan in einem gemeinsamen Aufruf, bei mehreren mit Blickwinkel in der Notiz', async () => {
    const s = setup({ orchestrator: [PLAN_L([{ blickwinkel: 'Sicherheit' }, { blickwinkel: 'Nutzen' }])], executor: ['v1'], analyzer: [PASS], critic: [kritiken(critique(['mittel', 'Rate-Limit fehlt']), critique())], consolidator: [NOTE] })
    await s.p.start(team, 'x')
    // TEMPO: ein Kritik-Lauf für beide Blickwinkel statt zwei nacheinander.
    const crit = s.calls.filter((c) => c.role === 'critic')
    expect(crit).toHaveLength(1)
    expect(crit[0].prompt.split('\n').slice(0, 3)).toEqual(['Blickwinkel (je einer ein Eintrag):', '1. Sicherheit', '2. Nutzen'])
    expect(s.p.task(team)?.agents?.filter((a) => a.role === 'kritik').map((a) => a.angle)).toEqual(['Sicherheit · Nutzen'])
    expect(s.said.some((x) => x.startsWith('note:Kritik:Blickwinkel „Sicherheit“') && x.includes('mittel: Rate-Limit fehlt'))).toBe(true)
    expect(s.said.some((x) => x.startsWith('note:Kritik:Blickwinkel „Nutzen“'))).toBe(false)
    expect(s.said.some((x) => x.startsWith('note:Planer:') && x.includes('Kritik: „Sicherheit“, „Nutzen“.'))).toBe(true)
    expect(s.p.task(team)?.critiques).toHaveLength(2)
  })
  it('hohe Kritik löst eine Nachbesserung aus und landet im Auftrag', async () => {
    const s = setup({ orchestrator: [PLAN_M], executor: ['v1', 'v2'], analyzer: [PASS, PASS], critic: [critique(['hoch', 'Zahl ist falsch']), critique()], consolidator: [NOTE] })
    await s.p.start(team, 'x')
    const execs = s.calls.filter((c) => c.role === 'executor')
    expect(execs).toHaveLength(2)
    expect(execs[1].prompt).toContain('Kritik (Wirkung auf die Zielgruppe): Zahl ist falsch')
    expect(s.said.some((x) => x.startsWith('note:Kritik:Nachbesserung nötig'))).toBe(true)
    expect(s.p.task(team)).toMatchObject({ status: 'freigegeben', attempts: 2 })
  })
  it('gleiche hohe Kritik zweimal → Eskalation zum Master', async () => {
    const s = setup({ orchestrator: [PLAN_M], executor: ['v1', 'v2'], analyzer: [PASS, PASS], critic: [critique(['hoch', 'Zahl ist falsch']), critique(['hoch', 'Zahl ist falsch'])] })
    await s.p.start(team, 'x')
    expect(s.p.task(team)).toMatchObject({ status: 'eskaliert', attempts: 2 })
    expect(s.items[0]).toMatchObject({ kind: 'eskalation' })
    expect(s.items[0].detail).toContain('schweren Einwand')
  })
  it('hohe Kritik zählt in dieselbe Grenze wie die Prüfung', async () => {
    const s = setup({ orchestrator: [PLAN_M], executor: ['v1', 'v2', 'v3'], analyzer: [fail('a'), PASS, PASS], critic: [critique(['hoch', 'b']), critique(['hoch', 'c'])] })
    await s.p.start(team, 'x')
    expect(s.p.task(team)).toMatchObject({ status: 'eskaliert', attempts: 3 })
  })
  it('unlesbare Kritik hält die Aufgabe nicht auf und steht als Vermerk im Chat', async () => {
    const s = setup({ orchestrator: [PLAN_M], executor: ['v1'], analyzer: [PASS], critic: ['Ich finde das gut!'], consolidator: [NOTE] })
    await s.p.start(team, 'x')
    expect(s.p.task(team)?.status).toBe('freigegeben')
    expect(s.said.some((x) => x.startsWith('note:Kritik:') && x.includes('nicht lesbar'))).toBe(true)
    const t = setup({ orchestrator: [PLAN], executor: ['v1'], analyzer: ['{"pass": true, "verletzt": []}'] })
    await t.p.start(team, 'x')
    expect(t.p.task(team)?.status).toBe('freigegeben')
    expect(t.said.some((x) => x.includes('nicht lesbar'))).toBe(true)
  })
  it('Kritikpunkte gehen an den Konsolidierer, auch bei einer kleinen Aufgabe', async () => {
    const s = setup({ orchestrator: [PLAN], executor: ['v1'], analyzer: [passWith(['mittel', 'CTA fehlt'])], consolidator: [NOTE] })
    await s.p.start(team, 'x')
    const c = s.calls.find((x) => x.role === 'consolidator')!
    expect(c.prompt).toContain('Punkte der Kritiker')
    expect(c.prompt).toContain('[mittel] CTA fehlt')
    expect(s.learned).toHaveLength(1)
  })
  it('Kosten des Kritikers zählen ins Budget der Aufgabe', async () => {
    const s = setup({ orchestrator: [PLAN_M], executor: ['v1'], analyzer: [PASS], critic: [critique()], consolidator: [NOTE] }, 100, {}, 0.1)
    await s.p.start(team, 'x')
    // Plan, Ausführung, Prüfung, Kritik, Konsolidierer
    expect(s.p.task(team)?.costUsd).toBeCloseTo(0.5)
    expect(s.p.task(team)?.tokens).toBe(500)
  })
})

describe('Prüfung sieht das Ergebnis', () => {
  it('Inhalte der Artifacts dieses Laufs gehen gekürzt an Prüfung und Kritik, Bilder nur mit Titel', async () => {
    const digest = artifactDigest([{ title: 'Landingpage', kind: 'Artifact html', content: '<h1>Hallo</h1>' + 'x'.repeat(9000) }, { title: 'Hero', kind: 'Bild' }])
    expect(digest).toContain('### Landingpage (Artifact html)\n<h1>Hallo</h1>')
    expect(digest).toContain('[gekürzt]')
    expect(digest).toContain('- Hero (Bild, nur Titel)')
    expect(digest.length).toBeLessThan(6600)
    const s = setup({ orchestrator: [PLAN_M], executor: ['Gespeichert als Artifact.'], analyzer: [PASS], critic: [critique()], consolidator: [NOTE] }, 1, { artifacts: () => digest })
    await s.p.start(team, 'x')
    expect(s.calls.find((c) => c.role === 'analyzer')!.prompt).toContain('<h1>Hallo</h1>')
    expect(s.calls.find((c) => c.role === 'critic')!.prompt).toContain('<h1>Hallo</h1>')
  })
  it('begrenzt mehrere große Artifacts gemeinsam', () => {
    const d = artifactDigest([1, 2, 3, 4].map((i) => ({ title: `A${i}`, kind: 'Artifact', content: 'y'.repeat(6000) })))
    expect(d.length).toBeLessThan(16_500)
  })
})

describe('Sitzungen und Budget', () => {
  it('neue Sitzung je Aufgabe, fortgesetzt nur in den Nachbesserungen', async () => {
    const s = setup({ orchestrator: [PLAN, PLAN], executor: ['v1', 'v2', 'w1'], analyzer: [fail('a'), PASS, PASS], consolidator: [NOTE] })
    await s.p.start(team, 'erste')
    await s.p.start(team, 'zweite')
    expect(s.calls.filter((c) => c.role === 'executor').map((c) => c.resume)).toEqual([undefined, 'sess-1', undefined])
  })
  // Budgetbremse ist entfernt (Thomas, 23.11.2026). Die SDK-Grenze greift nur noch, falls ein Schritt sie selbst setzt.
  it.skip('gibt dem Ausführer die restliche Kostengrenze mit und pausiert, wenn das SDK den Lauf anhält', async () => {
    const calls: { role: string; max?: number }[] = []
    const s = setup({}, 1, {
      run: async (_t, req) => {
        calls.push({ role: req.role, max: req.maxBudgetUsd })
        if (req.role === 'orchestrator') return { text: PLAN_M, tokens: 1, costUsd: 0.5 }
        return { text: 'halb fertig', tokens: 1, costUsd: 1.4, stopped: 'budget' as const }
      }
    })
    await s.p.start(team, 'x')
    // Der Plan (0,50) zählt nicht ins Budget: der Ausführung bleibt die volle Stufe.
    expect(calls[1]).toEqual({ role: 'executor', max: BUDGET_USD.M })
    expect(s.p.task(team)?.status).toBe('wartet')
    expect(s.items[0].kind).toBe('budget')
    expect(calls).toHaveLength(2)
  })
})

describe('Kostengrenze ohne Ergebnis', () => {
  it.skip('bietet kein „Ergebnis so übernehmen“ an, nennt den Verbrauch je Rolle und lässt der Ausführung Raum', async () => {
    const calls: { role: string; max?: number }[] = []
    const s = setup({}, 1, {
      budgetFactor: () => 1,
      run: async (_t, req) => {
        calls.push({ role: req.role, max: req.maxBudgetUsd })
        // Ein teurer Plan darf die Ausführung nicht aushungern.
        if (req.role === 'orchestrator') return { text: PLAN, tokens: 1, costUsd: 3 }
        return { text: '', tokens: 1, costUsd: 1.5, stopped: 'budget' as const }
      }
    })
    await s.p.start(team, 'x')
    expect(calls[1].max).toBeCloseTo(BUDGET_USD.S)
    const item = s.items[0]
    expect(item.kind).toBe('budget')
    expect(item.actions.map((a) => a.id)).toEqual(['continue', 'discard'])
    expect(item.detail).toContain('bevor ein Ergebnis da war')
    expect(item.detail).toMatch(/Verbrauch: Plan .*Ausführung/)
  })

  it('rechnet die Einstellung „großzügig“ ins Budget', async () => {
    const s = setup({ orchestrator: [PLAN], executor: ['v1'], analyzer: [PASS] }, 1, { budgetFactor: () => 3 })
    await s.p.start(team, 'x')
    expect(s.p.task(team)?.budgetUsd).toBeCloseTo(BUDGET_USD.S * 3 + 0.001)
  })
})

describe('Ausgang und Konsolidierer', () => {
  it('meldet den Ausgang genau einmal mit genannten Skills und Webinhalt', async () => {
    const s = setup({}, 1, {
      skillsOf: () => [{ slug: 'ad-hook', name: 'Ad-Hook' }, { slug: 'sonstwas', name: 'Sonstwas' }],
      run: async (_t, req) => {
        if (req.role === 'orchestrator') return { text: PLAN, tokens: 1 }
        if (req.role === 'executor') return { text: 'v1', tokens: 1, webContent: true }
        return { text: PASS, tokens: 1 }
      }
    })
    await s.p.start(team, 'Hooks mit /ad-hook')
    expect(s.outcomes).toEqual([{ team, taskId: s.p.task(team)!.id, skills: ['ad-hook'], workflowId: undefined, passed: true, attempts: 1, webContent: true }])
    s.p.discard(s.p.task(team)!.id)
    expect(s.outcomes).toHaveLength(1)
  })
  it('verworfen und abgebrochen melden passed false, einmal', async () => {
    const a = setup({ orchestrator: [PLAN], executor: ['v1', 'v2', 'v3'], analyzer: [fail('a'), fail('b'), fail('c')] })
    await a.p.start(team, 'x')
    expect(a.outcomes).toEqual([])
    await a.p.resolve(a.p.task(team)!.id, 'discard')
    await a.p.resolve(a.p.task(team)!.id, 'discard')
    expect(a.outcomes.map((o) => o.passed)).toEqual([false])
    const b = setup({ orchestrator: [PLAN], executor: [new Error('Abgebrochen.')] })
    await b.p.start(team, 'x')
    expect(b.outcomes.map((o) => o.passed)).toEqual([false])
  })
  it('erkennt Skills an /slug und Namen', () => {
    expect(namedSkills(['Bitte /ad-hook', 'Nutze den Skill Fehler untersuchen'], [{ slug: 'ad-hook', name: 'Ad-Hook' }, { slug: 'fehler-untersuchen', name: 'Fehler untersuchen' }, { slug: 'x', name: 'X' }])).toEqual(['ad-hook', 'fehler-untersuchen'])
  })
  it('Konsolidierer nur bei Nachbesserung, Stufe M/L, Projekt oder Kritikpunkten', async () => {
    const small = setup({ orchestrator: [PLAN], executor: ['v1'], analyzer: [PASS], consolidator: [NOTE] })
    await small.p.start(team, 'x')
    expect(small.calls.some((c) => c.role === 'consolidator')).toBe(false)
    const project = setup({ orchestrator: [PLAN], executor: ['v1'], analyzer: [PASS], consolidator: [NOTE] }, 1, { prepare: async () => ({ projectId: 'p', project: 'app', branch: 'baxos/1' }), review: async () => '' })
    await project.p.start(team, 'x')
    expect(project.calls.some((c) => c.role === 'consolidator')).toBe(true)
  })
})

describe('Hänger und Sackgassen', () => {
  it('nach einem Fehler: Erneut versuchen und Verwerfen, gescheiterter Schritt gemerkt', async () => {
    const s = setup({ orchestrator: [PLAN], executor: [new Error('Lauf abgebrochen (error_max_turns).'), 'v2'], analyzer: [PASS] })
    await s.p.start(team, 'x')
    const task = s.p.task(team)!
    expect(task).toMatchObject({ status: 'fehler', failedStep: 'ausfuehrung' })
    expect(s.items[0].actions.map((a) => a.id)).toEqual(['retry', 'discard'])
    await s.p.resolve(task.id, 'retry')
    expect(s.p.task(team)).toMatchObject({ status: 'freigegeben', result: 'v2' })
    expect(s.p.task(team)?.failedStep).toBeUndefined()
    expect(s.calls.filter((c) => c.role === 'orchestrator')).toHaveLength(1)
  })
  it('Fehler beim Planen: Erneut versuchen plant neu', async () => {
    const s = setup({ orchestrator: [new Error('Netz weg'), PLAN], executor: ['v1'], analyzer: [PASS] })
    await s.p.start(team, 'x')
    expect(s.p.task(team)).toMatchObject({ status: 'fehler', failedStep: 'planung' })
    await s.p.resolve(s.p.task(team)!.id, 'retry')
    expect(s.p.task(team)?.status).toBe('freigegeben')
  })
  it('Fehler in der Prüfung wird als Prüfschritt gemerkt', async () => {
    const s = setup({ orchestrator: [PLAN], executor: ['v1'], analyzer: [new Error('kaputt')] })
    await s.p.start(team, 'x')
    expect(s.p.task(team)?.failedStep).toBe('pruefung')
  })
  it('wartet die Aufgabe auf eine Freigabe, ist sie sichtbar pausiert und läuft danach weiter', async () => {
    let release: () => void = () => {}
    const s = setup({}, 1, {
      run: async (_t, req) => {
        if (req.role === 'orchestrator') return { text: PLAN, tokens: 1 }
        if (req.role === 'executor') {
          s.p.pause(team, 'Wartet auf deine Freigabe im Master.')
          await new Promise<void>((r) => (release = r))
          return { text: 'v1', tokens: 1 }
        }
        return { text: PASS, tokens: 1 }
      }
    })
    const done = s.p.start(team, 'x')
    await new Promise((r) => setTimeout(r, 0))
    expect(s.p.task(team)).toMatchObject({ status: 'wartet', paused: { reason: 'Wartet auf deine Freigabe im Master.' } })
    // Eine Master-Entscheidung zur pausierten Aufgabe startet nichts doppelt.
    await s.p.resolve(s.p.task(team)!.id, 'approve')
    s.p.unpause(team)
    expect(s.p.task(team)).toMatchObject({ status: 'ausfuehrung' })
    expect(s.p.task(team)?.paused).toBeUndefined()
    release()
    await done
    expect(s.p.task(team)?.status).toBe('freigegeben')
  })
})

describe('Fertige Projekt-Arbeit im Master', () => {
  const project = { prepare: async () => ({ projectId: 'p', project: 'app', branch: 'baxos/1' }), review: async () => 'Diff' }
  it('legt „Ergebnis prüfen“ an, freigegeben steht erst nach dem Klick', async () => {
    const s = setup({ orchestrator: [PLAN], executor: ['v1'], analyzer: [PASS], consolidator: [NOTE] }, 1, project)
    await s.p.start(team, 'Login bauen')
    const task = s.p.task(team)!
    expect(task).toMatchObject({ status: 'freigegeben', approval: 'pruefung' })
    const item = s.items.find((i) => i.kind === 'ergebnis')!
    expect(item.title).toBe('Ergebnis prüfen')
    // 0.49.1: „Freigeben und zusammenführen“ steht vorn (Push, Pull Request und Merge in einem Schritt).
    expect(item.actions.map((a) => a.id)).toEqual(['open', 'approve-merge', 'approve-pr', 'approve-push', 'discard'])
    expect(item.actions.find((a) => a.primary)?.id).toBe('approve-merge')
    expect(s.said.some((x) => x.includes('Die Freigabe liegt bei dir'))).toBe(true)
    expect(s.p.confirm(task.id)).toBe(true)
    expect(s.p.task(team)?.approval).toBe('nutzer')
    expect(s.said.filter((x) => x === 'note:Master:Von dir freigegeben.')).toHaveLength(1)
  })
  it('ein Push gilt als Freigabe durch Thomas', async () => {
    const s = setup({ orchestrator: [PLAN], executor: ['v1'], analyzer: [PASS], consolidator: [NOTE] }, 1, project)
    await s.p.start(team, 'x')
    s.p.ship(s.p.task(team)!.id, { pushed: true })
    expect(s.p.task(team)).toMatchObject({ approval: 'nutzer', shipped: { pushed: true } })
  })
  it('ohne Projekt kein Eintrag „Ergebnis prüfen“', async () => {
    const s = setup({ orchestrator: [PLAN], executor: ['v1'], analyzer: [PASS] })
    await s.p.start(team, 'x')
    expect(s.items).toEqual([])
  })
  it('BaxOS-Team: am Ende steht, dass erst der Pull Request fertig ist', async () => {
    const s = setup({ orchestrator: [PLAN], executor: ['v1'], analyzer: [PASS], consolidator: [NOTE] }, 1, project)
    await s.p.start('baxos', 'x')
    expect(s.said.some((x) => x.includes('als Pull Request auf GitHub') && x.includes('GitHub Actions'))).toBe(true)
  })
})

describe('Einstellungen', () => {
  it('alte Einstellungen ohne Kritiker-Modell laden, gespeicherte Modelle bleiben', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'baxos-st-')), 'settings.json')
    writeFileSync(file, JSON.stringify({ models: { orchestrator: 'claude-fable-5-2', executorDefault: 'sonnet', executorHeavy: 'opus', analyzer: 'haiku' } }))
    const st = loadSettings(file)
    expect(st.models).toMatchObject({ orchestrator: 'claude-fable-5-2', critic: 'sonnet' })
    expect(JSON.parse(readFileSync(file, 'utf8')).models.orchestrator).toBe('claude-fable-5-2')
    const fresh = loadSettings(join(mkdtempSync(join(tmpdir(), 'baxos-st-')), 'settings.json'))
    expect(fresh.models.orchestrator).toBe('opus')
  })
  it('eigene Einstellung fable für den Plan bleibt beim Laden fable', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'baxos-st-')), 'settings.json')
    writeFileSync(file, JSON.stringify({ models: { orchestrator: 'fable', executorDefault: 'sonnet', executorHeavy: 'opus', analyzer: 'haiku', critic: 'sonnet' } }))
    expect(loadSettings(file).models.orchestrator).toBe('fable')
    expect(JSON.parse(readFileSync(file, 'utf8')).models.orchestrator).toBe('fable')
  })
})
