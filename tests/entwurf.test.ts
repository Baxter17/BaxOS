import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { draftLockVerdict, isUiFile, strictest, toolVerdict, uiWriteTargets, type Roots } from '../src/main/policy'
import { detectUiWork, DraftGate, UI_CRITERION, uiPlanRule, canvasRule } from '../src/main/draftGate'
import { parsePlan } from '../src/main/pipeline'
import { executorPrompt, orchestratorSystem, executorSystem } from '../src/main/prompts'
import { TEAMS } from '../src/shared/types'

const proj = mkdtempSync(join(tmpdir(), 'baxos-entwurf-'))
const roots: Roots = { cwd: proj, read: [proj], write: [proj], home: mkdtempSync(join(tmpdir(), 'baxos-home-')) }
const p = (...parts: string[]): string => join(proj, ...parts)

describe('Oberflächen-Dateien', () => {
  it('erkennt die Dateiarten, Dart nur unter Oberflächen-Ordnern', () => {
    for (const f of ['src/App.tsx', 'a/b.jsx', 'x.vue', 'y.svelte', 'styles/app.css', 'z.scss', 'index.html', 'lib/screens/home.dart', 'lib/widgets/card.dart', 'lib/presentation/x.dart', 'lib/miete_screen.dart', 'lib/theme/design_tokens.dart']) expect(isUiFile(f)).toBe(true)
    for (const f of ['lib/models/miete.dart', 'lib/services/api.dart', 'src/main/index.ts', 'README.md', 'test/widget_test_helper.txt']) expect(isUiFile(f)).toBe(false)
    expect(isUiFile('C:\\projekt\\lib\\widgets\\karte.dart')).toBe(true)
  })

  it('findet Schreibziele bei Edit, Write und Shell, nie beim Lesen', () => {
    expect(uiWriteTargets('Write', { file_path: p('src', 'App.tsx') }, roots)).toHaveLength(1)
    expect(uiWriteTargets('Edit', { file_path: p('lib', 'models', 'a.dart') }, roots)).toEqual([])
    expect(uiWriteTargets('Read', { file_path: p('src', 'App.tsx') }, roots)).toEqual([])
    expect(uiWriteTargets('Bash', { command: 'cat src/App.tsx' }, roots)).toEqual([])
    expect(uiWriteTargets('Bash', { command: "sed -i 's/a/b/' src/App.tsx" }, roots)).toEqual(['src/App.tsx'])
    expect(uiWriteTargets('Bash', { command: 'echo x > lib/widgets/k.dart' }, roots)).toEqual(['lib/widgets/k.dart'])
  })
})

describe('Entwurfs-Sperre in der Rechteprüfung', () => {
  it('weist Schreibzugriffe auf Oberfläche ab, solange kein Entwurf freigegeben ist', () => {
    const d = draftLockVerdict('Write', { file_path: p('src', 'Neu.tsx') }, roots, true)
    expect(d.verdict).toBe('deny')
    expect(d.reason).toMatch(/^Erst Entwurf, dann Code: .*freigegeben/)
    expect(d.reason).toContain('Neu.tsx')
    expect(draftLockVerdict('Edit', { file_path: p('lib', 'screens', 'home.dart') }, roots, true).verdict).toBe('deny')
    expect(draftLockVerdict('Bash', { command: 'cp a.css b.css' }, roots, true).verdict).toBe('deny')
  })

  it('lässt Logik-Dateien und Lesen durch und gibt nach der Freigabe frei', () => {
    expect(draftLockVerdict('Write', { file_path: p('src', 'logik.ts') }, roots, true).verdict).toBe('allow')
    expect(draftLockVerdict('Read', { file_path: p('src', 'App.tsx') }, roots, true).verdict).toBe('allow')
    expect(draftLockVerdict('Write', { file_path: p('src', 'Neu.tsx') }, roots, false).verdict).toBe('allow')
  })

  it('macht bestehende Regeln nur strenger, nie lockerer', () => {
    // Außerhalb des Projekts bleibt verboten, auch ohne Sperre.
    const outside = { file_path: join(roots.home!, 'x.tsx') }
    expect(strictest(toolVerdict('Write', outside, roots), draftLockVerdict('Write', outside, roots, false)).verdict).toBe('deny')
    // .env bleibt verboten.
    expect(strictest(toolVerdict('Write', { file_path: p('.env') }, roots), draftLockVerdict('Write', { file_path: p('.env') }, roots, false)).verdict).toBe('deny')
    // Erlaubtes Schreiben im Projekt wird durch die Sperre verboten.
    const inside = { file_path: p('src', 'App.tsx') }
    expect(toolVerdict('Write', inside, roots).verdict).toBe('allow')
    expect(strictest(toolVerdict('Write', inside, roots), draftLockVerdict('Write', inside, roots, true)).verdict).toBe('deny')
    // Nachgefragte Shell-Befehle auf Oberfläche werden gesperrt statt gefragt.
    const cmd = { command: 'npx prettier --write src/App.tsx' }
    expect(toolVerdict('Bash', cmd, roots).verdict).toBe('ask')
    expect(strictest(toolVerdict('Bash', cmd, roots), draftLockVerdict('Bash', cmd, roots, true)).verdict).toBe('deny')
  })
})

describe('Stand je Aufgabe und Ausnahme „Ohne Entwurf“', () => {
  const gate = (): DraftGate => new DraftGate(join(mkdtempSync(join(tmpdir(), 'baxos-gate-')), 'gates.json'))
  const ui = { id: 't1', plan: { komplexitaet: 'M' as const, modell: 'standard' as const, kriterien: [], auftrag: '', oberflaeche: true } }

  it('sperrt nur gekennzeichnete Aufgaben, bis freigegeben oder ausgenommen', () => {
    const g = gate()
    expect(g.locked({ ...ui, plan: { ...ui.plan, oberflaeche: undefined } })).toBe(false)
    expect(g.locked(null)).toBe(false)
    expect(g.locked(ui)).toBe(true)
    g.addElements('t1', 'coding', ['el-abcd'])
    expect(g.locked(ui)).toBe(true)
    g.approve('t1', 'coding', ['el-abcd'])
    expect(g.locked(ui)).toBe(false)
    expect(g.get('t1')?.elements).toEqual(['el-abcd'])
  })

  it('die Ausnahme gilt je Aufgabe und übersteht einen Neustart', () => {
    const dir = mkdtempSync(join(tmpdir(), 'baxos-gate-'))
    const g = new DraftGate(join(dir, 'gates.json'))
    g.exempt('t1', 'coding')
    expect(g.locked(ui)).toBe(false)
    expect(g.locked({ ...ui, id: 't2' })).toBe(true)
    expect(new DraftGate(join(dir, 'gates.json')).locked(ui)).toBe(false)
  })

  it('meldet den ersten abgewiesenen Zugriff je Aufgabe nur einmal', () => {
    const g = gate()
    expect(g.firstBlock('t1', 'coding')).toBe(true)
    expect(g.firstBlock('t1', 'coding')).toBe(false)
  })
})

describe('Planfeld und Erkennung ohne Modell', () => {
  it('liest das Planfeld und hängt den festen Prüfpunkt an', () => {
    const plan = parsePlan(JSON.stringify({ komplexitaet: 'M', modell: 'standard', kriterien: ['a'], auftrag: 'x', oberflaeche: true }), 'Neuer Bildschirm', 'coding')
    expect(plan.oberflaeche).toBe(true)
    expect(plan.kriterien).toEqual(['a', UI_CRITERION])
    const no = parsePlan(JSON.stringify({ kriterien: ['a'], auftrag: 'x', oberflaeche: false }), 'Baue einen neuen Bildschirm', 'coding')
    expect(no.oberflaeche).toBeUndefined()
    expect(no.kriterien).toEqual(['a'])
  })

  it('nimmt das Netz, wenn das Feld fehlt, nur bei Teams mit Oberfläche', () => {
    expect(parsePlan('{"auftrag":"x"}', 'Bau mir einen neuen Onboarding-Bildschirm für Vermieter', 'coding').oberflaeche).toBe(true)
    expect(parsePlan('{"auftrag":"x"}', 'Bau mir einen neuen Onboarding-Bildschirm für Vermieter', 'marketing').oberflaeche).toBeUndefined()
    expect(parsePlan('{"auftrag":"x"}', 'Bau mir einen neuen Onboarding-Bildschirm').oberflaeche).toBe(true)
  })

  it('Erkennung: Oberfläche ja, Technik nein', () => {
    for (const t of ['Ändere die Farbe des Speichern-Knopfs', 'Baue die Mieterliste als neue Ansicht', 'Passe lib/screens/home_screen.dart an', 'Neuer Dialog zum Löschen eines Mieters', 'Füge in Settings.tsx einen Schalter hinzu', 'Redesign the dashboard']) expect(detectUiWork(t), t).toBe(true)
    for (const t of ['Schreibe Tests für die Nebenkostenabrechnung', 'Behebe den Fehler in der API beim Login', 'Migration der Datenbank auf Version 3', 'Wie spät ist es in Tokio?', 'Fasse die Notizen zusammen']) expect(detectUiWork(t), t).toBe(false)
  })

  it('Prompt-Bausteine: Planfeld und Canvas-Regel nur bei Teams mit Oberfläche, Schritte in der Nutzernachricht', () => {
    const coding = TEAMS.find((t) => t.id === 'coding')!
    const content = TEAMS.find((t) => t.id === 'content')!
    expect(orchestratorSystem(coding)).toContain('"oberflaeche": true')
    expect(orchestratorSystem(content)).not.toContain('oberflaeche')
    expect(uiPlanRule('content')).toBe('')
    expect(executorSystem(coding, '/v', [])).toContain(canvasRule('coding'))
    expect(executorSystem(content, '/v', [])).not.toContain('Canvas')
    const plan = parsePlan('{"auftrag":"x","oberflaeche":true}', 'x', 'coding')
    expect(executorPrompt(plan, undefined, undefined, 'SCHRITTE')).toContain('SCHRITTE')
    expect(executorPrompt(plan)).not.toContain('SCHRITTE')
  })
})
