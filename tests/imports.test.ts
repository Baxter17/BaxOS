import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { geminiProvider } from '../src/main/images'
import { blockedAddress, checkImportUrl, fetchImage, IMPORT_MAX_BYTES, parseIPv4, sniffImage } from '../src/main/imports'
import { accountInfos, accountsFor, browserImageBlocker, connectorsFor, DEFAULT_SETTINGS, loadSettings, saveSettings, type Settings } from '../src/main/settings'

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')
const tmp = (): string => mkdtempSync(join(tmpdir(), 'baxos-imp-'))
const blocked = (u: string): boolean => 'error' in checkImportUrl(u)

describe('Bildadressen prüfen', () => {
  it('sperrt eigenes Netz, Loopback, Link-Local und Metadaten-Adressen', () => {
    for (const u of [
      'https://127.0.0.1/a.png',
      'https://[::1]/a.png',
      'https://169.254.169.254/latest/meta-data',
      'https://10.0.0.5/a.png',
      'https://192.168.1.1/a.png',
      'https://172.20.0.1/a.png',
      'https://100.64.1.1/a.png',
      'https://0.0.0.0/a.png',
      'https://2130706433/a.png',
      'https://0x7f000001/a.png',
      'https://0177.0.0.1/a.png',
      'https://127.1/a.png',
      'https://[::ffff:127.0.0.1]/a.png',
      'https://[::ffff:a9fe:a9fe]/a.png',
      'https://[fe80::1]/a.png',
      'https://[fd00::1]/a.png',
      'https://localhost/a.png',
      'https://foo.localhost/a.png',
      'https://drucker.local/a.png',
      'https://metadata.google.internal/a.png',
      'https://intranet/a.png'
    ])
      expect(blocked(u), u).toBe(true)
  })
  it('verlangt https, Port 443 und keine Zugangsdaten in der Adresse', () => {
    expect(checkImportUrl('http://example.com/a.png')).toEqual({ error: 'Nur https-Adressen sind erlaubt.' })
    expect(blocked('file:///etc/passwd')).toBe(true)
    expect(blocked('https://example.com:8443/a.png')).toBe(true)
    expect(blocked('https://user:pw@example.com/a.png')).toBe(true)
    expect(blocked('kein link')).toBe(true)
  })
  it('lässt öffentliche Adressen durch', () => {
    for (const u of ['https://example.com/bild.png', 'https://lh3.googleusercontent.com/abc', 'https://8.8.8.8/a.png', 'https://[2606:4700::1111]/a.png']) expect(blocked(u), u).toBe(false)
  })
  it('liest IPv4 in allen Schreibweisen', () => {
    expect(parseIPv4('127.0.0.1')).toBe(2130706433)
    expect(parseIPv4('2130706433')).toBe(2130706433)
    expect(parseIPv4('0x7f.0.0.1')).toBe(2130706433)
    expect(parseIPv4('0177.0.0.01')).toBe(2130706433)
    expect(parseIPv4('example.com')).toBeNull()
    expect(parseIPv4('256.1.1.1')).toBeNull()
    expect(blockedAddress('::')).toBe(true)
    expect(blockedAddress('kaputt')).toBe(true)
    expect(blockedAddress('93.184.216.34')).toBe(false)
  })
})

describe('Bild laden', () => {
  const pub = async (): Promise<string[]> => ['93.184.216.34']
  const respond = (body: BodyInit | null, init: ResponseInit) => (async () => new Response(body, init)) as never
  it('lädt ein PNG und erkennt das Format am Inhalt', async () => {
    const r = await fetchImage('https://example.com/a', respond(PNG, { status: 200, headers: { 'content-type': 'image/png' } }), pub)
    expect(r.ext).toBe('png')
    expect(r.data.equals(PNG)).toBe(true)
  })
  it('folgt keiner Weiterleitung und prüft Typ, Größe, Inhalt und Auflösung', async () => {
    await expect(fetchImage('https://example.com/a', respond(null, { status: 302, headers: { location: 'https://127.0.0.1/' } }), pub)).rejects.toThrow('Weiterleitungen')
    await expect(fetchImage('https://example.com/a', respond('<html>', { status: 200, headers: { 'content-type': 'text/html' } }), pub)).rejects.toThrow('Kein unterstütztes Bild')
    await expect(fetchImage('https://example.com/a', respond(PNG, { status: 200, headers: { 'content-type': 'image/png', 'content-length': String(IMPORT_MAX_BYTES + 1) } }), pub)).rejects.toThrow('50 MB')
    await expect(fetchImage('https://example.com/a', respond('nur text', { status: 200, headers: { 'content-type': 'image/png' } }), pub)).rejects.toThrow('kein lesbares Bild')
    await expect(fetchImage('https://example.com/a', respond(PNG, { status: 403 }), pub)).rejects.toThrow('403')
    await expect(fetchImage('https://rebind.example/a', respond(PNG, { status: 200, headers: { 'content-type': 'image/png' } }), async () => ['10.0.0.1'])).rejects.toThrow('eigene Netz')
    await expect(fetchImage('https://127.0.0.1/a', respond(PNG, { status: 200 }), pub)).rejects.toThrow('eigenen Netz')
  })
  it('zählt beim Lesen mit, auch ohne content-length', async () => {
    const big = new ReadableStream({
      start(c) {
        c.enqueue(PNG)
        for (let i = 0; i < 51; i++) c.enqueue(new Uint8Array(1024 * 1024))
        c.close()
      }
    })
    await expect(fetchImage('https://example.com/a', respond(big, { status: 200, headers: { 'content-type': 'image/png' } }), pub)).rejects.toThrow('50 MB')
  })
  it('bricht nach dem Zeitlimit ab', async () => {
    const slow = ((_u: string, init: { signal: AbortSignal }) => new Promise((_r, reject) => init.signal.addEventListener('abort', () => reject(new Error('abort'))))) as never
    await expect(fetchImage('https://example.com/a', slow, pub, 20)).rejects.toThrow('30 Sekunden')
  })
  it('erkennt Bildformate', () => {
    expect(sniffImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('jpg')
    expect(sniffImage(Buffer.from('GIF89a'))).toBe('gif')
    expect(sniffImage(Buffer.from('RIFF0000WEBPVP8 '))).toBe('webp')
    expect(sniffImage(Buffer.from('<svg'))).toBeNull()
  })
})

describe('Gemini-API', () => {
  it('schickt je Bild eine Anfrage mit Format und Referenzen und behält Teilerfolge', async () => {
    const calls: { url: string; init: RequestInit }[] = []
    let n = 0
    const fake = (async (url: string, init: RequestInit) => {
      calls.push({ url, init })
      if (n++ === 1) return new Response(JSON.stringify({ error: { message: 'quota' } }), { status: 429 })
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'hier' }, { inlineData: { mimeType: 'image/png', data: PNG.toString('base64') } }] } }] }), { status: 200 })
    }) as unknown as typeof fetch
    const dir = tmp()
    writeFileSync(join(dir, 'ref.jpg'), PNG)
    const out = await geminiProvider('g-key', 'gemini-3.1-flash-image', fake)({ prompt: 'Haus', ratio: '9:16', count: 3, refs: [join(dir, 'ref.jpg')] })
    expect(out).toHaveLength(2)
    expect(calls).toHaveLength(3)
    expect(calls[0].url).toBe('https://generativelanguage.googleapis.com/v1/models/gemini-3.1-flash-image:generateContent')
    expect((calls[0].init.headers as Record<string, string>)['x-goog-api-key']).toBe('g-key')
    const body = JSON.parse(calls[0].init.body as string)
    expect(body.generationConfig).toEqual({ responseModalities: ['IMAGE'], imageConfig: { aspectRatio: '9:16' } })
    expect(body.contents[0].parts[0]).toEqual({ text: 'Haus' })
    expect(body.contents[0].parts[1].inlineData).toEqual({ mimeType: 'image/jpeg', data: PNG.toString('base64') })
  })
  it('meldet Fehler im Klartext, wenn kein Bild kommt', async () => {
    const denied = (async () => new Response(JSON.stringify({ error: { message: 'API key not valid' } }), { status: 400 })) as unknown as typeof fetch
    await expect(geminiProvider('x', 'm', denied)({ prompt: 'a', ratio: '1:1', count: 1, refs: [] })).rejects.toThrow('400: API key not valid')
    const empty = (async () => new Response(JSON.stringify({ candidates: [{ finishReason: 'SAFETY', content: { parts: [] } }] }), { status: 200 })) as unknown as typeof fetch
    await expect(geminiProvider('x', 'm', empty)({ prompt: 'a', ratio: '1:1', count: 1, refs: [] })).rejects.toThrow('SAFETY')
  })
})

describe('Konten und Projekte in den Einstellungen', () => {
  const clone = (): Settings => JSON.parse(JSON.stringify(DEFAULT_SETTINGS)) as Settings
  it('sind ab Werk aus und überleben das Speichern', () => {
    const file = join(tmp(), 'settings.json')
    const st = loadSettings(file)
    expect(st.projects).toEqual([])
    expect(Object.values(st.accounts).every((a) => !a.enabled)).toBe(true)
    expect(st.accounts.instagram.teams).toEqual(['marketing', 'content'])
    expect(st.accounts.chatgpt.teams).toEqual(['design', 'marketing', 'content'])
    expect(st.images.geminiModel).toBe('gemini-3.1-flash-image')
    expect(st.connectors.github).toMatchObject({ enabled: false, teams: ['coding'] })
    st.accounts.tiktok = { ...st.accounts.tiktok, enabled: true, handle: '@immomvp' }
    st.projects.push({ id: 'p1', name: 'app', repo: 'baxter17/app', path: '/x/app', teams: ['coding'], defaultBranch: 'main' })
    saveSettings(file, st)
    const again = loadSettings(file)
    expect(again.accounts.tiktok).toMatchObject({ enabled: true, handle: '@immomvp', label: 'TikTok' })
    expect(again.projects).toHaveLength(1)
  })
  it('lässt Konten nur wirken, wenn Chrome für das Team an ist', () => {
    const st = clone()
    st.accounts.instagram.enabled = true
    expect(accountsFor(st, 'marketing')).toEqual([])
    expect(accountInfos(st).find((a) => a.id === 'instagram')?.chrome).toBe(false)
    st.connectors.chrome.enabled = true
    expect(accountsFor(st, 'marketing').map((a) => a.id)).toEqual(['instagram'])
    expect(accountsFor(st, 'coding')).toEqual([])
  })
  it('erklärt, was für Bilder im Browser fehlt', () => {
    const st = clone()
    expect(browserImageBlocker(st, 'chatgpt')).toContain('das Konto ChatGPT')
    expect(browserImageBlocker(st, 'chatgpt')).toContain('Chrome-Erweiterung')
    st.accounts.chatgpt.enabled = true
    st.connectors.chrome.enabled = true
    expect(browserImageBlocker(st, 'chatgpt')).toBe('')
    st.accounts.chatgpt.teams = ['marketing']
    expect(browserImageBlocker(st, 'chatgpt')).toContain('für das Design-Team')
  })
  it('trennt die Lese-Listen je Verbindung, Chrome bekommt eine eigene', () => {
    const st = clone()
    st.connectors.chrome.enabled = true
    st.connectors.lexware.enabled = true
    st.connectors.github.enabled = true
    const c = connectorsFor(st, 'coding', { LEXWARE_API_TOKEN: 'l', GITHUB_TOKEN: 'g' })
    expect(Object.keys(c.autoAllowBy).sort()).toEqual(['github', 'lexware'])
    expect(c.chromeAllow).toContain('read_page')
    expect(new RegExp(c.chromeAllow).test('navigate')).toBe(false)
    expect(c.mcpServers.github).toMatchObject({ url: 'https://api.githubcopilot.com/mcp/', headers: { Authorization: 'Bearer g' } })
    expect(connectorsFor(st, 'marketing', { GITHUB_TOKEN: 'g' }).mcpServers.github).toBeUndefined()
  })
})
