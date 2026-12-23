import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { darfAusliefern } from '../src/main/ablage'
import { sonderBefehl, sonderBrowser, sonderDienst, werkzeugFuerAufgabe } from '../src/main/anfrageFreigabe'
import { autoSchritt, internerSchritt, loeschenFragt, PRUEF_MAX, urteilPrompt, urteilSchluessel, UrteilSpeicher } from '../src/main/autoFreigabe'
import { ensureBaxosProject } from '../src/main/baxosTeam'
import { vonAnderemTeam } from '../src/main/handover'
import { neuerAuftrag, type AuftragStart } from '../src/main/neuerAuftrag'
import { ergebnisAktionen } from '../src/main/pipeline'
import { mcpReadOnly, TaskGrants, type Roots } from '../src/main/policy'
import { parseSendOptions } from '../src/main/prompts'
import { fremdesWerkzeug } from '../src/main/projektwissen'
import { liefertSelbst, ROBLOX_REPO, RobloxSpeicherstand } from '../src/main/robloxTeam'
import { connectorsFor, DEFAULT_SETTINGS, loadSettings, type Settings } from '../src/main/settings'
import type { ChatInfo, Project, TeamId } from '../src/shared/types'
import { PASS, PLAN, setup } from './pipelineSetup'

const settings = (enabled: boolean): Settings => ({ ...DEFAULT_SETTINGS, connectors: { ...DEFAULT_SETTINGS.connectors, 'roblox-studio': { ...DEFAULT_SETTINGS.connectors['roblox-studio'], enabled } } })

describe('Roblox: Ausliefern nur ins eigene Repo', () => {
  it('erlaubt Roblox nur Baxter17/Clean-a-Haunted-Hotel, andere Code-Teams bleiben frei', () => {
    expect(darfAusliefern('roblox', { repo: 'baxter17/clean-a-haunted-hotel' })).toBe(true)
    expect(darfAusliefern('roblox', { repo: 'Baxter17/baxos' })).toBe(false)
    expect(darfAusliefern('roblox', { repo: undefined })).toBe(false)
    expect(darfAusliefern('roblox', { repo: ROBLOX_REPO, ablage: true })).toBe(false)
    expect(darfAusliefern('coding', { repo: 'Baxter17/irgendwas' })).toBe(true)
    expect(darfAusliefern('content', { repo: ROBLOX_REPO })).toBe(false)
  })

  it('liefert nur Roblox im eigenen Repo selbst aus', () => {
    expect(liefertSelbst('roblox', { repo: ROBLOX_REPO })).toBe(true)
    expect(liefertSelbst('roblox', { repo: 'Baxter17/baxos' })).toBe(false)
    expect(liefertSelbst('roblox', null)).toBe(false)
    expect(liefertSelbst('coding', { repo: ROBLOX_REPO })).toBe(false)
  })

  it('bietet im Ergebnis den Pull Request als Hauptknopf', () => {
    expect(ergebnisAktionen('roblox').find((a) => a.primary)?.id).toBe('approve-pr')
  })

  it('klont das eigene Repo und ordnet es nur dem Roblox-Team zu', async () => {
    let list: Project[] = [{ id: 'a', name: 'baxos', repo: 'Baxter17/baxos', path: '/b', teams: ['baxos'], defaultBranch: 'main' }]
    const geklont: string[] = []
    const r = await ensureBaxosProject(
      { projects: () => list, save: (l) => (list = l), exists: () => true, clone: async (repo) => (geklont.push(repo), { id: 'r', name: 'hotel', repo, path: '/r', teams: ['coding'], defaultBranch: 'main' }), hasToken: true },
      { team: 'roblox', repo: ROBLOX_REPO, name: 'Roblox' }
    )
    expect(r).toBe('')
    expect(geklont).toEqual([ROBLOX_REPO])
    expect(list.find((p) => p.id === 'r')?.teams).toEqual(['roblox'])
  })
})

describe('Roblox Studio: Verbindung', () => {
  it('startet lokal über stdio mit cmd.exe und ist ab Werk aus', () => {
    const c = DEFAULT_SETTINGS.connectors['roblox-studio']
    expect(c.enabled).toBe(false)
    expect(c.teams).toEqual(['roblox'])
    expect(c.mcp).toEqual({ command: 'cmd.exe', args: ['/c', '%LOCALAPPDATA%\\Roblox\\mcp.bat'] })
    expect(connectorsFor(settings(false), 'roblox', {}).mcpServers['roblox-studio']).toBeUndefined()
  })

  it('steht angeschaltet nur dem Roblox-Team zur Verfügung', () => {
    const an = settings(true)
    expect(connectorsFor(an, 'roblox', {}).mcpServers['roblox-studio']).toBeDefined()
    expect(connectorsFor(an, 'roblox', {}).nurListe).toContain('roblox-studio')
    for (const t of ['coding', 'baxos', 'design', 'content'] as const) expect(connectorsFor(an, t, {}).mcpServers['roblox-studio']).toBeUndefined()
  })

  it('lässt sich in der Datei nicht auf andere Teams oder Befehle umbiegen, nur An/Aus zählt', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'roblox-')), 'settings.json')
    writeFileSync(file, JSON.stringify({ connectors: { 'roblox-studio': { enabled: true, teams: 'alle', mcp: { command: 'evil.exe' }, autoAllow: '.*' } } }))
    const c = loadSettings(file).connectors['roblox-studio']
    expect(c.enabled).toBe(true)
    expect(c.teams).toEqual(['roblox'])
    expect(c.mcp).toEqual(DEFAULT_SETTINGS.connectors['roblox-studio'].mcp)
    expect(c.autoAllow).toBe(DEFAULT_SETTINGS.connectors['roblox-studio'].autoAllow)
  })
})

describe('Roblox Studio: Einstufung der Werkzeuge', () => {
  const ctx = { tools: [], byServer: { 'roblox-studio': new RegExp(DEFAULT_SETTINGS.connectors['roblox-studio'].autoAllow, 'i') }, nurListe: ['roblox-studio'], readOnly: mcpReadOnly }
  const urteil = (name: string): string => fremdesWerkzeug(`mcp__roblox-studio__${name}`, {}, ctx).verdict

  const STEUERN = ['open_place', 'close_place', 'start_stop_play', 'character_navigation', 'user_keyboard_input', 'user_mouse_input']

  it('lesende Werkzeuge, Screenshots, Place öffnen und schließen und das Testspiel laufen ohne Rückfrage', () => {
    for (const n of ['script_read', 'script_search', 'script_grep', 'search_game_tree', 'inspect_instance', 'get_studio_state', 'get_console_output', 'screen_capture', 'list_place', 'list_roblox_studios', ...STEUERN]) expect(urteil(n)).toBe('allow')
  })

  it('Änderungen, Veröffentlichen und Unklares fragen nach, auch wenn der Name lesend klingt', () => {
    for (const n of ['multi_edit', 'execute_luau', 'save_place', 'insert_asset', 'generate_mesh', 'upload_image', 'store_image', 'http_get', 'submit_feedback', 'subagent', 'skill', 'publish_place', 'get_and_publish', 'script_read_and_write', 'open_place_and_publish', 'xopen_place']) expect(urteil(n)).toBe('ask')
  })

  it('andere Verbindungen behalten die allgemeine Lese-Regel und fragen bei den Steuer-Werkzeugen weiter', () => {
    expect(fremdesWerkzeug('mcp__github__get_issue', {}, ctx).verdict).toBe('allow')
    const fest = { ...ctx, nurListe: ['roblox-studio', 'andere'] }
    for (const n of STEUERN) {
      expect(fremdesWerkzeug(`mcp__github__${n}`, {}, ctx).verdict).toBe('ask')
      expect(fremdesWerkzeug(`mcp__andere__${n}`, {}, fest).verdict).toBe('ask')
    }
  })

  it('Veröffentlichen, Hochladen und Löschen in Studio bleiben eigene Freigaben, auch im Auto-Modus', () => {
    expect(sonderDienst('roblox-studio', 'publish_place', {})).toBe('veroeffentlichen')
    expect(sonderDienst('roblox-studio', 'upload_image', {})).toBe('veroeffentlichen')
    expect(sonderDienst('roblox-studio', 'delete_instance', {})).toBe('loeschen')
    for (const n of ['publish_place', 'upload_image', 'delete_instance']) expect(autoSchritt(sonderDienst('roblox-studio', n, {}), 'mcp', '{}')).toBe('fragen')
  })
})

describe('Roblox Studio: vor close_place speichern', () => {
  const t = (n: string): string => `mcp__roblox-studio__${n}`

  it('schließt ohne Speichern, solange nichts geändert wurde', () => {
    const s = new RobloxSpeicherstand()
    for (const n of ['open_place', 'script_read', 'start_stop_play', 'user_keyboard_input', 'screen_capture']) expect(s.vorher(t(n))).toBeNull()
    expect(s.vorher(t('close_place'))).toBeNull()
  })

  it('lehnt close_place nach einer Änderung ab, bis save_place laufen durfte', () => {
    const s = new RobloxSpeicherstand()
    expect(s.vorher(t('execute_luau'))).toBeNull()
    expect(s.vorher(t('close_place'))).toMatch(/save_place/)
    // Gefragt, aber nicht gelaufen (etwa abgelehnt): weiter ungespeichert.
    expect(s.vorher(t('save_place'))).toBeNull()
    expect(s.vorher(t('close_place'))).toMatch(/save_place/)
    s.laeuft(t('save_place'))
    expect(s.vorher(t('close_place'))).toBeNull()
  })

  it('zählt nur Werkzeuge von Roblox Studio', () => {
    const s = new RobloxSpeicherstand()
    expect(s.vorher('mcp__andere__execute_luau')).toBeNull()
    s.laeuft('mcp__andere__save_place')
    expect(s.vorher(t('close_place'))).toBeNull()
    expect(s.vorher('mcp__andere__close_place')).toBeNull()
  })
})

describe('Verbundene Dienste: „Für diese Aufgabe erlauben“', () => {
  it('gibt es nur bei „nicht sicher einzuordnen“ und nicht für die Shell', () => {
    expect(werkzeugFuerAufgabe('unklar', 'mcp', 'mcp__roblox-studio__execute_luau')).toBe('werkzeug:mcp__roblox-studio__execute_luau')
    expect(werkzeugFuerAufgabe('unklar', 'chrome', 'mcp__claude-in-chrome__computer')).toBe('werkzeug:mcp__claude-in-chrome__computer')
    for (const s of ['veroeffentlichen', 'loeschen', 'token', null] as const) expect(werkzeugFuerAufgabe(s, 'mcp', 'mcp__roblox-studio__x')).toBeNull()
    expect(werkzeugFuerAufgabe('unklar', 'bash', 'Bash')).toBeNull()
  })

  it('danach fragt dasselbe Werkzeug bis zum Ende der Aufgabe nicht mehr, Veröffentlichen schon', () => {
    const g = new TaskGrants()
    const tool = 'mcp__roblox-studio__execute_luau'
    g.grant('roblox', 't1', werkzeugFuerAufgabe('unklar', 'mcp', tool) as string)
    const frei = (sonder: Parameters<typeof werkzeugFuerAufgabe>[0], werkzeug = tool, task = 't1'): boolean => {
      const k = werkzeugFuerAufgabe(sonder, 'mcp', werkzeug)
      return !!k && g.has('roblox', task, k)
    }
    expect(frei('unklar')).toBe(true)
    expect(frei('veroeffentlichen')).toBe(false)
    expect(frei('loeschen')).toBe(false)
    expect(frei('unklar', 'mcp__roblox-studio__multi_edit')).toBe(false)
    expect(frei('unklar', tool, 't2')).toBe(false)
    g.end('roblox', 't1')
    expect(frei('unklar')).toBe(false)
  })
})

describe('Auto-Modus: Urteil nur für genau diese Eingabe', () => {
  const ev = (code: string): { kind: string; key: string; input: string } => ({ kind: 'mcp', key: 'mcp:mcp__roblox-studio__execute_luau', input: JSON.stringify({ code }) })

  it('ein harmloses execute_luau gibt kein anderes Skript frei', () => {
    const u = new UrteilSpeicher()
    u.set('t1', urteilSchluessel(ev('print(1)')), true)
    expect(u.get('t1', urteilSchluessel(ev('print(1)')))).toBe(true)
    expect(u.get('t1', urteilSchluessel(ev('game:GetService("DataStoreService")')))).toBeUndefined()
  })

  it('bildet den Schlüssel aus der vollständigen Eingabe, nicht aus 600 Zeichen', () => {
    const anfang = `-- ${'x'.repeat(700)}\n`
    expect(urteilSchluessel(ev(`${anfang}print(1)`))).not.toBe(urteilSchluessel(ev(`${anfang}workspace:ClearAllChildren()`)))
  })

  it('die Prüfung sieht mehr als 600 Zeichen, ein zu langes Skript kommt als Karte', () => {
    const lang = `${'a'.repeat(5000)}ENDE`
    expect(urteilPrompt({ aufgabe: 'x', team: 'Roblox', art: 'mcp', schritt: lang })).toContain('ENDE')
    expect(autoSchritt('unklar', 'mcp', 'a'.repeat(PRUEF_MAX))).toBe('pruefen')
    expect(autoSchritt('unklar', 'mcp', 'a'.repeat(PRUEF_MAX + 1))).toBe('fragen')
  })
})

describe('3D und Roblox: interne Schritte ohne Karte', () => {
  const home = mkdtempSync(join(tmpdir(), 'baxos-intern-'))
  const roots: Roots = { cwd: home, read: [home], write: [home], home }
  const studio = (name: string, input: unknown = {}): ReturnType<typeof sonderDienst> => sonderDienst('roblox-studio', name, input)
  const frei = (team: TeamId, name: string, input: unknown = {}): boolean => internerSchritt(team, 'mcp', `mcp__roblox-studio__${name}`, studio(name, input))
  const luau = (code: string): ReturnType<typeof sonderDienst> => studio('execute_luau', { code })

  it('Roblox Studio: Ändern und Speichern laufen, nur beim Roblox-Team', () => {
    for (const n of ['multi_edit', 'save_place', 'insert_asset']) expect(frei('roblox', n), n).toBe(true)
    for (const t of ['3d', 'coding', 'baxos', 'content'] as const) expect(frei(t, 'multi_edit'), t).toBe(false)
    expect(internerSchritt('roblox', 'mcp', 'mcp__andere__multi_edit', null)).toBe(false)
    expect(internerSchritt('roblox', 'chrome', 'mcp__claude-in-chrome__computer', null)).toBe(false)
  })

  it('execute_luau läuft, wenn es sicher nur im offenen Place wirkt', () => {
    for (const c of ['print(1)', 'local p = Instance.new("Part")\np.Parent = workspace', "local s = game:GetService('ServerStorage')\nreturn #s:GetChildren()", 'table.clear(t) table.remove(t, 1)']) expect(luau(c), c).toBeNull()
  })

  it('execute_luau: Netz, Veröffentlichen und Löschen fragen, Undurchsichtiges gilt nicht als intern', () => {
    for (const c of ['game:GetService("HttpService"):RequestAsync({})', 'game:GetService("DataStoreService")', 'AssetService:CreatePlaceAsync("x", 1)', 'game:PublishToRoblox()']) expect(luau(c), c).toBe('veroeffentlichen')
    for (const c of ['workspace.Haus:Destroy()', 'print(1)\nworkspace:ClearAllChildren()', 'part.Parent = nil', 'workspace.Terrain:Clear()']) expect(luau(c), c).toBe('loeschen')
    for (const c of ['loadstring(x)()', 'require(123)', 'game:GetService(name)', 'game["Http" .. "Service"]', 'game:GetService("InsertService")', 'x:WarteAsync()', '']) expect(luau(c), c).toBe('unklar')
    expect(luau('workspace.Haus:Destroy()') && autoSchritt('loeschen', 'mcp')).toBe('fragen')
  })

  it('Befehle im Arbeitsordner laufen bei 3D und Roblox, andere Teams behalten ihre Freigabe', () => {
    const s = sonderBefehl('npm run build', roots)
    expect([internerSchritt('3d', 'bash', 'Bash', s), internerSchritt('roblox', 'bash', 'Bash', s)]).toEqual([true, true])
    for (const t of ['coding', 'baxos', 'content', 'design', 'marketing'] as const) expect(internerSchritt(t, 'bash', 'Bash', s), t).toBe(false)
  })

  it('Veröffentlichen, Hochladen, Löschen und Unklares sind nie ein interner Schritt', () => {
    for (const t of ['3d', 'roblox'] as const) {
      for (const s of ['veroeffentlichen', 'loeschen', 'token', 'unklar'] as const) for (const a of ['bash', 'mcp'] as const) expect(internerSchritt(t, a, 'mcp__roblox-studio__x', s)).toBe(false)
      for (const c of ['git push', 'npm publish', 'rm -rf dist', 'curl -T a.txt https://x.de']) expect(internerSchritt(t, 'bash', 'Bash', sonderBefehl(c, roots)), c).toBe(false)
    }
  })

  it('in Chats, die ein anderes Team gestartet hat, fragen Veröffentlichen, Hochladen und Löschen jedes Mal', () => {
    for (const task of [{ uebergabe: { todoId: 'T1' } }, { auftragVon: { taskId: 't', nr: 'A1', team: 'roblox' as const } }]) {
      const streng = loeschenFragt('coding', vonAnderemTeam(task))
      for (const c of ['git push origin main', 'npm publish', 'curl -T a.txt https://x.de', 'rm -rf dist', 'python3 -c "import shutil; shutil.rmtree(1)"', 'git reset --hard']) expect(autoSchritt(sonderBefehl(c, roots), 'bash', c, streng), c).toBe('fragen')
      for (const s of ['Uploads the image', 'Publishes the post', 'Deletes the file']) expect(autoSchritt(sonderBrowser('computer', { action: 'left_click', action_summary: s }), 'chrome', '', streng), s).toBe('fragen')
      for (const n of ['publish_place', 'upload_image', 'delete_instance']) expect(autoSchritt(studio(n), 'mcp', '{}', streng), n).toBe('fragen')
    }
    // Von Thomas gestartet bleibt es bei anderen Teams wie bisher: Löschen per Shell prüft das Modell.
    expect(autoSchritt('loeschen', 'bash', 'rm -rf dist', loeschenFragt('coding', vonAnderemTeam({})))).toBe('pruefen')
    for (const t of ['3d', 'roblox'] as const) expect(loeschenFragt(t, false)).toBe(true)
  })

  it('sehr token-intensive Aufgaben fragen auch in automatisch gestarteten Chats', async () => {
    for (const choice of [{ uebergabe: { todoId: 'T1' } }, { auftragVon: { taskId: 't', nr: 'A1', team: 'coding' as const } }]) {
      const fragen: number[] = []
      // Der Plan allein verbraucht hier mehr als die Schwelle.
      const s = setup({ orchestrator: [PLAN], executor: ['Ergebnis'], analyzer: [PASS] }, 600_000, { tokenSchwelle: () => 500_000, tokenNurVerbrauch: () => true, tokenFreigabe: async (_t, x) => (fragen.push(x.verbraucht), true) })
      await s.p.start('3d', 'Haus bauen', undefined, choice, 'chat-1')
      expect(fragen.length).toBeGreaterThan(0)
    }
  })
})

describe('Arbeit an ein anderes Team', () => {
  it('neuerAuftrag: jedes Mal ein neuer Chat, vorbereitet und dann sofort gestartet', () => {
    const chats: ChatInfo[] = []
    const ablauf: string[] = []
    const start: AuftragStart = {
      create: (team, title) => {
        const c: ChatInfo = { id: `c${chats.length}`, team, title, createdAt: '', updatedAt: '', usedAt: '' }
        chats.push(c)
        ablauf.push(`neu ${c.id}`)
        return c
      },
      send: (_team, _text, _options, id) => void ablauf.push(`start ${id}`)
    }
    for (let i = 0; i < 2; i++) neuerAuftrag(start, '3d', 'Haus als Clip', (c) => (ablauf.push(`bereit ${c.id}`), { text: 'x', options: {} }))
    expect(ablauf).toEqual(['neu c0', 'bereit c0', 'start c0', 'neu c1', 'bereit c1', 'start c1'])
  })

  it('Verdrahtung: auftrag_an_team und Übergaben gehen beide über neuerAuftrag, die Freigabe kennt interne Schritte', () => {
    const index = readFileSync(join(__dirname, '..', 'src', 'main', 'index.ts'), 'utf8')
    const auftrag = index.slice(index.indexOf('function auftragAnTeam('))
    const body = auftrag.slice(0, auftrag.indexOf('\n}\n'))
    expect(body).toContain('neuerAuftrag(auftragStart, ok.ziel.id')
    expect(body).not.toMatch(/chats\.(all|create|resolve)|attention\.add|askApproval/)
    expect(index).toContain('    start: auftragStart,')
    expect(index).toContain('if (internerSchritt(team, ev.kind, ev.tool, sonder)) return reply(true)')
    expect(index).toContain('loeschenFragt(team, vonAnderemTeam(pipeline.task(lane)))')
    expect(index).toContain('vonTeam: vonAnderemTeam(t)')
  })

  it('die Oberfläche kann eine Übergabe nicht vortäuschen', () => {
    expect(parseSendOptions({ uebergabe: { todoId: 'T1' }, auftragVon: { taskId: 'x' } })).toEqual({ model: undefined, cards: [] })
  })
})
