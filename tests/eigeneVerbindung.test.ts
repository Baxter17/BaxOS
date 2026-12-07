import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { agentEnv } from '../src/main/policy'
import { addCustomConnector, allowedSecrets, connectorInfos, connectorsFor, customUrl, loadSettings, removeCustomConnector, saveSettings } from '../src/main/settings'

const fresh = (): { file: string; st: ReturnType<typeof loadSettings> } => {
  const file = join(mkdtempSync(join(tmpdir(), 'bax-eigen-')), 'settings.json')
  return { file, st: loadSettings(file) }
}

describe('Eigene Verbindung (MCP-Server über eine Adresse)', () => {
  it('legt Uizze mit Token an: Schlüssel nur als Verweis, Bearer in Authorization', () => {
    const { st } = fresh()
    const r = addCustomConnector(st, { label: 'Uizze', url: 'https://uizze.com/mcp', token: true })
    expect(r).toEqual({ id: 'eigen-uizze', secret: 'EIGEN_UIZZE_TOKEN' })
    const c = st.connectors['eigen-uizze']
    expect(c).toMatchObject({ label: 'Uizze', enabled: true, teams: 'alle', kind: 'mcp', custom: true })
    expect(c.mcp).toEqual({ type: 'http', url: 'https://uizze.com/mcp', headers: { Authorization: 'Bearer $EIGEN_UIZZE_TOKEN' } })
    expect(JSON.stringify(c)).not.toContain('geheim')
  })

  it('wird für jedes Team als MCP-Server übergeben, sobald der Token gesetzt ist', () => {
    const { st } = fresh()
    addCustomConnector(st, { label: 'Uizze', url: 'https://uizze.com/mcp', token: true })
    const ohne = connectorsFor(st, 'design', {})
    expect(ohne.mcpServers['eigen-uizze']).toBeUndefined()
    expect(ohne.skipped.join()).toContain('EIGEN_UIZZE_TOKEN')
    const mit = connectorsFor(st, 'design', { EIGEN_UIZZE_TOKEN: 'abc123' })
    expect(mit.mcpServers['eigen-uizze']).toEqual({ type: 'http', url: 'https://uizze.com/mcp', headers: { Authorization: 'Bearer abc123' } })
    expect(mit.labels).toContain('Uizze')
    // Lese-Werkzeuge (find_…, get_…) laufen ohne Rückfrage, Schreibendes nicht
    const read = new RegExp(mit.autoAllowBy['eigen-uizze'])
    expect(read.test('find_ui_references')).toBe(true)
    expect(read.test('get_ui_flow')).toBe(true)
    expect(read.test('create_project')).toBe(false)
  })

  it('der Token darf über die Oberfläche gesetzt werden, Agenten sehen ihn nie', () => {
    const { st } = fresh()
    addCustomConnector(st, { label: 'Uizze', url: 'https://uizze.com/mcp', token: true })
    expect(allowedSecrets(st).has('EIGEN_UIZZE_TOKEN')).toBe(true)
    expect(agentEnv({ EIGEN_UIZZE_TOKEN: 'abc', PATH: '/bin' })).not.toHaveProperty('EIGEN_UIZZE_TOKEN')
  })

  it('ohne Token und mit eigener Kopfzeile', () => {
    const { st } = fresh()
    addCustomConnector(st, { label: 'Offen', url: 'https://example.org/mcp', token: false })
    expect(st.connectors['eigen-offen'].mcp).toEqual({ type: 'http', url: 'https://example.org/mcp' })
    addCustomConnector(st, { label: 'Schlüssel', url: 'https://example.org/k', header: 'X-API-Key', token: true })
    expect(st.connectors['eigen-schlussel'].mcp?.headers).toEqual({ 'X-API-Key': '$EIGEN_SCHLUSSEL_TOKEN' })
  })

  it('weist unsichere Adressen, Kopfzeilen und doppelte Namen ab', () => {
    expect(customUrl('http://example.org/mcp')).toBeNull()
    expect(customUrl('http://localhost:3000/mcp')).toBe('http://localhost:3000/mcp')
    expect(customUrl('https://user:pw@example.org/mcp')).toBeNull()
    // $NAME in der Adresse würde andere Zugangsdaten einsetzen
    expect(customUrl('https://example.org/$OPENAI_API_KEY')).toBeNull()
    expect(customUrl('file:///etc/passwd')).toBeNull()
    const { st } = fresh()
    expect(addCustomConnector(st, { label: '', url: 'https://a.de' })).toHaveProperty('error')
    expect(addCustomConnector(st, { label: 'X', url: 'https://a.de', header: 'Cookie' })).toHaveProperty('error')
    expect(addCustomConnector(st, { label: 'Meta Ads', url: 'https://a.de' })).toHaveProperty('error')
  })

  it('„chrome“ im Namen wird nicht zum Browser', () => {
    const { st } = fresh()
    const r = addCustomConnector(st, { label: 'Chrome Tools', url: 'https://a.de/mcp', token: false })
    expect(r).toMatchObject({ id: 'eigen-dienst' })
    expect(addCustomConnector(st, { label: 'Noch einer', url: 'https://a.de/mcp', token: false })).toMatchObject({ id: 'eigen-noch-einer' })
  })

  it('bleibt nach dem Speichern erhalten, zeigt Adresse und lässt sich entfernen', () => {
    const { file, st } = fresh()
    addCustomConnector(st, { label: 'Uizze', url: 'https://uizze.com/mcp', token: true })
    saveSettings(file, st)
    const again = loadSettings(file)
    const info = connectorInfos(again, () => false).find((c) => c.id === 'eigen-uizze')
    expect(info).toMatchObject({ custom: true, url: 'https://uizze.com/mcp', ready: false, secrets: [{ name: 'EIGEN_UIZZE_TOKEN', label: 'Token', set: false }] })
    // Eingebaute Verbindungen lassen sich nicht entfernen
    expect(removeCustomConnector(again, 'meta-ads')).toBeNull()
    expect(removeCustomConnector(again, 'eigen-uizze')).toEqual(['EIGEN_UIZZE_TOKEN'])
    expect(again.connectors['eigen-uizze']).toBeUndefined()
  })
})
