import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { darfAusliefern } from '../src/main/ablage'
import { sonderDienst, werkzeugFuerAufgabe } from '../src/main/anfrageFreigabe'
import { autoSchritt, PRUEF_MAX, urteilPrompt, urteilSchluessel, UrteilSpeicher } from '../src/main/autoFreigabe'
import { ensureBaxosProject } from '../src/main/baxosTeam'
import { ergebnisAktionen } from '../src/main/pipeline'
import { mcpReadOnly, TaskGrants } from '../src/main/policy'
import { fremdesWerkzeug } from '../src/main/projektwissen'
import { liefertSelbst, ROBLOX_REPO, RobloxSpeicherstand } from '../src/main/robloxTeam'
import { connectorsFor, DEFAULT_SETTINGS, loadSettings, type Settings } from '../src/main/settings'
import type { Project } from '../src/shared/types'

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
