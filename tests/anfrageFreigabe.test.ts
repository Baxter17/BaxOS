import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { AnfrageFreigaben, sonderBefehl, sonderBrowser, sonderDienst, TOKEN_SCHWELLE_STANDARD, tokenBis, tokenFragt, tokenSchwelle, type TokenStand } from '../src/main/anfrageFreigabe'
import { BUDGET } from '../src/main/pipeline'
import type { Roots } from '../src/main/policy'
import { loadSettings, saveSettings } from '../src/main/settings'
import { PLAN, PLAN_L, PLAN_M, PASS, setup, team } from './pipelineSetup'

const home = mkdtempSync(join(tmpdir(), 'baxos-anfrage-'))
const project = join(home, 'BaxOS', 'projects', 'app')
for (const d of [project, join(project, 'src'), join(home, 'other')]) mkdirSync(d, { recursive: true })
writeFileSync(join(project, 'a.txt'), 'x')
const roots: Roots = { cwd: project, read: [project], write: [project], home }
const b = (c: string): string | null => sonderBefehl(c, roots)

describe('Freigabe pro Anfrage', () => {
  it('gilt für die Aufgabe und ihre Aufträge, nicht für andere, und endet mit ihr', () => {
    const f = new AnfrageFreigaben((id) => (id === 'kind' ? 'eltern' : undefined))
    expect(f.gilt('eltern')).toBe(false)
    f.erteilen('eltern')
    expect([f.gilt('eltern'), f.gilt('kind'), f.gilt('andere'), f.gilt(undefined)]).toEqual([true, true, false, false])
    // Ein fertiger Auftrag nimmt der Anfrage nichts weg.
    f.beenden('kind')
    expect(f.gilt('eltern')).toBe(true)
    f.beenden('eltern')
    expect([f.gilt('eltern'), f.gilt('kind')]).toEqual([false, false])
  })
  it('im Auftrag erteilt gilt sie für die ganze Anfrage', () => {
    const f = new AnfrageFreigaben((id) => (id === 'kind' ? 'eltern' : undefined))
    f.erteilen('kind')
    f.erteilen(undefined)
    expect(f.gilt('eltern')).toBe(true)
  })
})

describe('Befehle', () => {
  it('Arbeitsschritte sind durch die Anfrage gedeckt', () => {
    for (const c of ['npm run build', 'npm test', 'npx vitest run', 'npx tsc --noEmit', 'cp a.txt b.txt', 'mv a.txt src/b.txt', 'git merge main', 'cd src && npx vitest run', 'npm test > out.txt']) expect(b(c), c).toBeNull()
  })
  it('Veröffentlichen verlangt eine eigene Freigabe', () => {
    for (const c of ['git push', 'git push origin main', 'gh pr create', 'gh release create v1', 'npm publish', 'firebase deploy --only hosting', 'gcloud run deploy x', 'curl -X POST https://example.com', 'npm run deploy', 'npm run release', 'npm test && git push', 'scp a.txt host:']) expect(b(c), c).toBe('veroeffentlichen')
  })
  it('Löschen verlangt eine eigene Freigabe', () => {
    for (const c of ['rm a.txt', 'rm -rf src', 'git reset --hard', 'git clean -fd', 'git branch -D x', 'npm run clean', 'npm test && rm a.txt']) expect(b(c), c).toBe('loeschen')
  })
  it('Unklares ist nie gedeckt', () => {
    for (const c of ['bash -c "ls"', 'node -e "x()"', 'echo $(whoami)', 'npx --yes unbekannt', 'cp a.txt ../../../other/b.txt', 'npm install left-pad', 'npx tsx -e "x"', '', 'npm test > ../../../other/x.txt']) expect(b(c), c).not.toBeNull()
  })
  it('ohne Projekt oder ohne Schreibrecht ist nichts gedeckt', () => {
    expect(sonderBefehl('npm test', null)).not.toBeNull()
    expect(sonderBefehl('npm test', { ...roots, write: [] })).not.toBeNull()
  })
})

describe('Browser', () => {
  const klick = (s?: string): string | null => sonderBrowser('computer', { action: 'left_click', coordinate: [1, 2], ...(s === undefined ? {} : { action_summary: s }) })
  it('Ansehen, Navigieren und beschriebene Klicks sind gedeckt', () => {
    expect(sonderBrowser('navigate', { url: 'https://example.com' })).toBeNull()
    expect(sonderBrowser('computer', { action: 'screenshot' })).toBeNull()
    expect(klick('Öffnet das Filter-Menü')).toBeNull()
    expect(sonderBrowser('browser_batch', { actions: [{ name: 'mcp__claude-in-chrome__navigate', input: { url: 'example.com' } }, { name: 'computer', input: { action: 'screenshot' } }] })).toBeNull()
  })
  it('Veröffentlichen, Löschen und Unklares nicht', () => {
    expect(klick('Veröffentlicht das Reel')).toBe('veroeffentlichen')
    expect(klick('Sends the reply')).toBe('veroeffentlichen')
    expect(klick('Löscht den Beitrag')).toBe('loeschen')
    expect(klick()).toBe('unklar')
    for (const n of ['javascript_tool', 'file_upload', 'upload_image', 'unbekannt']) expect(sonderBrowser(n, {}), n).toBe('unklar')
    expect(sonderBrowser('navigate', { url: 'javascript:alert(1)' })).toBe('unklar')
    expect(sonderBrowser('computer', { action: 'key', text: 'ctrl+Enter', action_summary: 'Bestätigt Eingabe' })).toBe('veroeffentlichen')
    expect(sonderBrowser('browser_batch', { actions: [{ name: 'computer', input: { action: 'screenshot' } }, { name: 'javascript_tool', input: {} }] })).toBe('unklar')
    expect(sonderBrowser('browser_batch', { actions: [] })).toBe('unklar')
  })
})

describe('Verbundene Dienste', () => {
  it('Anlegen und Ändern ist gedeckt, der Rest nicht', () => {
    expect(sonderDienst('lexware', 'create_contact', { name: 'A' })).toBeNull()
    expect(sonderDienst('x', 'updateDocument', { title: 'A' })).toBeNull()
    expect(sonderDienst('x', 'delete_contact', {})).toBe('loeschen')
    expect(sonderDienst('slack', 'send_message', {})).toBe('veroeffentlichen')
    expect(sonderDienst('github', 'create_thing', {})).toBe('veroeffentlichen')
    expect(sonderDienst('motion', 'generate_video', {})).toBe('token')
    expect(sonderDienst('x', 'frobnicate', {})).toBe('unklar')
    expect(sonderDienst('x', 'create_secret', {})).toBe('unklar')
    expect(sonderDienst('x', 'update_page', { status: 'published' })).toBe('veroeffentlichen')
    expect(sonderDienst('x', 'update_page', { data: { archived: true } })).toBe('loeschen')
  })
})

describe('Sehr token-intensive Aufgaben', () => {
  const stand = (verbraucht: number, schaetzung = 0): TokenStand => ({ schwelle: TOKEN_SCHWELLE_STANDARD, schaetzung, verbraucht })
  it('Schwelle: Standard 500.000, nur die angebotenen Werte', () => {
    expect(TOKEN_SCHWELLE_STANDARD).toBe(500_000)
    expect(tokenSchwelle(1_000_000)).toBe(1_000_000)
    for (const v of [undefined, 0, -1, 1e9, '200000', null]) expect(tokenSchwelle(v)).toBe(500_000)
  })
  it('fragt ab der Schwelle, danach erst eine Schwelle später', () => {
    expect(tokenFragt(stand(499_999))).toBe(false)
    expect(tokenFragt(stand(500_000))).toBe(true)
    expect(tokenFragt(stand(0, BUDGET.L))).toBe(true)
    expect(tokenFragt(stand(0, BUDGET.M))).toBe(false)
    const bis = tokenBis(stand(500_000))
    expect([tokenFragt(stand(999_999), bis), tokenFragt(stand(1_000_000), bis)]).toEqual([false, true])
  })
  it('Einstellung bleibt gespeichert, Unsinn fällt auf den Standard', () => {
    const f = join(mkdtempSync(join(tmpdir(), 'baxos-set-')), 's.json')
    saveSettings(f, { ...loadSettings(f), tokenSchwelle: 200_000 })
    expect(loadSettings(f).tokenSchwelle).toBe(200_000)
    saveSettings(f, { ...loadSettings(f), tokenSchwelle: 7 })
    expect(loadSettings(f).tokenSchwelle).toBeUndefined()
  })
  const lauf = async (plan: string, antwort: boolean, tokens = 1000, executor = ['Ergebnis']) => {
    const fragen: TokenStand[] = []
    const s = setup({ orchestrator: [plan], executor: [...executor], analyzer: [PASS], critic: ['{"urteil":"Gut.","punkte":[]}'], consolidator: ['{}'] }, tokens, {
      reviewOn: () => false,
      tokenSchwelle: () => TOKEN_SCHWELLE_STANDARD,
      tokenFreigabe: async (_t, x) => {
        fragen.push(x)
        return antwort
      }
    })
    await s.p.start(team, 'Aufgabe')
    return { ...s, fragen }
  }
  it('große Aufgabe fragt vor dem Start, Ja arbeitet weiter', async () => {
    const r = await lauf(PLAN_L(), true)
    expect(r.fragen).toHaveLength(1)
    expect(r.calls.some((c) => c.role === 'executor')).toBe(true)
    expect(r.states).toContain('freigegeben')
  })
  it('Nein verwirft, ohne den Ausführer zu starten', async () => {
    const r = await lauf(PLAN_L(), false)
    expect(r.calls.some((c) => c.role === 'executor')).toBe(false)
    expect(r.states[r.states.length - 1]).toBe('verworfen')
  })
  it('kleine und mittlere Aufgaben fragen nicht', async () => {
    expect((await lauf(PLAN, true)).fragen).toEqual([])
    expect((await lauf(PLAN_M, true)).fragen).toEqual([])
  })
  it('fragt beim echten Verbrauch, auch wenn der Plan klein war', async () => {
    const r = await lauf(PLAN, true, 600_000)
    expect(r.fragen).toEqual([{ schwelle: 500_000, schaetzung: BUDGET.S, verbraucht: 600_000 }])
  })
})

describe('Verdrahtung', () => {
  const src = (f: string): string => readFileSync(join(__dirname, '..', 'src', 'main', f), 'utf8')
  const index = src('index.ts')
  it('Main lässt nur Gedecktes mit freigegebener Anfrage durch, fehlende Einordnung gilt als unklar', () => {
    expect(index).toContain('if (!sonder && anfragen.gilt(taskId))')
    expect(index).toContain("ev.sonder === undefined ? 'unklar' : ev.sonder")
    expect(index).toContain('anfragen.beenden(task.id)')
  })
  it('Termine löschen und ask_approval fragen immer einzeln', () => {
    expect(index).toContain("const einzeln = method === 'calendar_delete'")
    const ask = index.slice(index.indexOf('function askApproval('))
    expect(ask.slice(0, ask.indexOf('\n}\n'))).not.toContain('anfragen')
  })
  it('Stopp trifft die Spuren des Chats und schließt dort eine offene Token-Freigabe', () => {
    const ab = index.slice(index.indexOf("ipcMain.handle('chat:cancel'"))
    const stopp = ab.slice(0, ab.indexOf('\n  })\n'))
    expect(stopp).toContain('busy.of(team).filter((l) => chatOfLane(l) === chatId) : busy.of(team)')
    const schleife = stopp.slice(stopp.indexOf('for (const lane of targets) {'))
    expect(schleife.slice(0, schleife.indexOf('\n    }\n'))).toMatch(/laufAbbrechen\(lane\)[\s\S]*tokenFrageSchliessen\(lane\)/)
  })
  it('der Agent-Prozess ordnet Browser und Dienste mit vollständiger Eingabe ein', () => {
    const worker = src('agentWorker.ts')
    expect(worker).toContain('sonder: sonderBrowser(name, input)')
    expect(worker).toContain('sonder: sonderDienst(server, name, input)')
  })
})
