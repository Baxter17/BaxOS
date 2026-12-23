import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { darfAusliefern } from '../src/main/ablage'
import { ensureBaxosProject } from '../src/main/baxosTeam'
import { ergebnisAktionen } from '../src/main/pipeline'
import { mcpReadOnly } from '../src/main/policy'
import { fremdesWerkzeug } from '../src/main/projektwissen'
import { liefertSelbst, ROBLOX_REPO } from '../src/main/robloxTeam'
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

  it('lesende Werkzeuge und Screenshots laufen ohne Rückfrage', () => {
    for (const n of ['script_read', 'script_search', 'script_grep', 'search_game_tree', 'inspect_instance', 'get_studio_state', 'get_console_output', 'screen_capture', 'list_place', 'list_roblox_studios']) expect(urteil(n)).toBe('allow')
  })

  it('Änderungen, Veröffentlichen und Unklares fragen nach, auch wenn der Name lesend klingt', () => {
    for (const n of ['multi_edit', 'execute_luau', 'save_place', 'open_place', 'close_place', 'insert_asset', 'generate_mesh', 'upload_image', 'store_image', 'start_stop_play', 'user_mouse_input', 'http_get', 'submit_feedback', 'subagent', 'skill', 'publish_place', 'get_and_publish', 'script_read_and_write']) expect(urteil(n)).toBe('ask')
  })

  it('andere Verbindungen behalten die allgemeine Lese-Regel', () => {
    expect(fremdesWerkzeug('mcp__github__get_issue', {}, ctx).verdict).toBe('allow')
  })
})
