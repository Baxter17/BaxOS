import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Board } from '../src/main/board'
import { codexProvider, Images, openaiProvider, type Provider } from '../src/main/images'
import { Secrets, type Cipher } from '../src/main/secrets'
import { allowedSecrets, connectorInfos, connectorsFor, DEFAULT_SETTINGS, loadSettings, saveSettings } from '../src/main/settings'

const tmp = (): string => mkdtempSync(join(tmpdir(), 'baxos-int-'))
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')
// Umkehrbare Schein-Verschlüsselung für Tests. In der App übernimmt das der Schlüsselbund des Systems.
const cipher = (on = true): Cipher => ({ available: () => on, encrypt: (t) => Buffer.from([...Buffer.from(t)].reverse()), decrypt: (b) => Buffer.from([...b].reverse()).toString() })

describe('Zugangsdaten', () => {
  it('speichert nur verschlüsselt, überlebt einen Neustart und lässt sich entfernen', () => {
    const file = join(tmp(), 'secrets.json')
    const s = new Secrets(file, cipher())
    expect(s.set('META_ADS_TOKEN', '  EAAB-geheim-123  ')).toBe('')
    expect(readFileSync(file, 'utf8')).not.toContain('EAAB-geheim-123')
    const again = new Secrets(file, cipher())
    expect(again.get('META_ADS_TOKEN')).toBe('EAAB-geheim-123')
    expect(again.all()).toEqual({ META_ADS_TOKEN: 'EAAB-geheim-123' })
    expect(again.set('META_ADS_TOKEN', '')).toBe('')
    expect(again.has('META_ADS_TOKEN')).toBe(false)
    expect(readFileSync(file, 'utf8')).toBe('{}')
  })
  it('speichert nichts ohne sichere Ablage und lehnt fremde Namen ab', () => {
    const file = join(tmp(), 'secrets.json')
    const s = new Secrets(file, cipher(false))
    expect(s.set('LEXWARE_API_TOKEN', 'abc')).toContain('keine sichere Ablage')
    expect(existsSync(file)).toBe(false)
    expect(new Secrets(file, cipher()).set('pfad/../x', 'abc')).toBe('Ungültiger Name.')
  })
})

describe('Verbindungen verwalten', () => {
  it('zeigt je Verbindung, welche Zugangsdaten fehlen, ohne Werte herauszugeben', () => {
    const infos = connectorInfos(DEFAULT_SETTINGS, (n) => n === 'LEXWARE_API_TOKEN')
    const by = Object.fromEntries(infos.map((i) => [i.id, i]))
    expect(by['meta-ads']).toMatchObject({ ready: false, secrets: [{ name: 'META_ADS_TOKEN', label: 'Zugangstoken', set: false }] })
    expect(by.lexware).toMatchObject({ ready: true, secrets: [{ name: 'LEXWARE_API_TOKEN', label: 'API-Schlüssel', set: true }] })
    expect(by.motion.secrets.map((x) => x.name)).toEqual(['MOTION_MCP_URL', 'MOTION_MCP_TOKEN'])
    expect(by.chrome).toMatchObject({ ready: true, secrets: [] })
    expect(JSON.stringify(infos)).not.toContain('Bearer')
    expect([...allowedSecrets(DEFAULT_SETTINGS)].sort()).toEqual(['BLENDKIT_API_KEY', 'ELEVENLABS_API_KEY', 'FIGMA_TOKEN', 'GCAL_ICS_URL', 'GEMINI_API_KEY', 'GITHUB_TOKEN', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'LEXWARE_API_TOKEN', 'META_ADS_TOKEN', 'MOTION_MCP_TOKEN', 'MOTION_MCP_URL', 'OPENAI_API_KEY'])
  })
  it('behält Schalter und Teams über das Speichern und nutzt gespeicherte Zugangsdaten vor der Umgebung', () => {
    const file = join(tmp(), 'settings.json')
    const st = loadSettings(file)
    st.connectors['meta-ads'].enabled = true
    st.connectors['meta-ads'].teams = ['marketing', 'content']
    st.images.provider = 'openai'
    saveSettings(file, st)
    const again = loadSettings(file)
    expect(again.connectors['meta-ads']).toMatchObject({ enabled: true, teams: ['marketing', 'content'] })
    expect(again.images).toMatchObject({ provider: 'openai', dailyLimit: 40 })
    const secrets = new Secrets(join(tmp(), 's.json'), cipher())
    secrets.set('META_ADS_TOKEN', 'aus-der-app')
    const c = connectorsFor(again, 'content', { META_ADS_TOKEN: 'aus-der-umgebung', ...secrets.all() })
    expect(c.mcpServers['meta-ads']).toMatchObject({ headers: { Authorization: 'Bearer aus-der-app' } })
    expect(connectorsFor(again, 'coding', secrets.all()).labels).toEqual([])
  })
})

describe('Bildgenerierung', () => {
  const setup = (run: Provider, limit = 6, day = '2026-11-21') => {
    const dir = tmp()
    const board = new Board(dir)
    let changes = 0
    const images = new Images(join(dir, 'images.json'), board, () => ({ id: 'chatgpt', run }), () => limit, () => changes++, () => new Date(`${day}T10:00:00Z`))
    return { dir, board, images, changes: () => changes }
  }
  const n = (k: number): Provider => async (req) => Array.from({ length: Math.min(k, req.count) }, (_, i) => Buffer.concat([PNG, Buffer.from([i, Math.random() * 255])]))

  it('legt jedes Bild als Karte im Board ab und führt den Verlauf', async () => {
    const s = setup(n(4))
    const job = await s.images.generate({ prompt: 'Dunkles Dashboard, Neonlicht', ratio: '9:16', count: 3, refCards: [], category: 'Marketing', team: 'marketing' }, 'marketing')
    expect(job).toMatchObject({ status: 'fertig', count: 3, provider: 'chatgpt', source: 'marketing' })
    expect(job.cards).toHaveLength(3)
    const cards = s.board.cards('', 'Marketing')
    expect(cards).toHaveLength(3)
    expect(cards[0]).toMatchObject({ kind: 'image', source: 'generiert', team: 'marketing', review: false, note: 'Dunkles Dashboard, Neonlicht' })
    expect(cards[0].tags).toEqual(['generiert', '9:16'])
    expect(s.images.usedToday()).toBe(3)
    expect(s.images.jobs()[0].id).toBe(job.id)
  })

  it('hält das Tageslimit, begrenzt auf vier Bilder und lehnt leere Prompts ab', async () => {
    const s = setup(n(4), 6)
    expect((await s.images.generate({ prompt: 'a', ratio: '1:1', count: 9, refCards: [] }, 'du')).cards).toHaveLength(4)
    await expect(s.images.generate({ prompt: 'b', ratio: '1:1', count: 3, refCards: [] }, 'du')).rejects.toThrow('Tageslimit von 6')
    expect((await s.images.generate({ prompt: 'b', ratio: '1:1', count: 2, refCards: [] }, 'du')).status).toBe('fertig')
    await expect(s.images.generate({ prompt: '  ', ratio: '1:1', count: 1, refCards: [] }, 'du')).rejects.toThrow('leer')
    await expect(s.images.generate({ prompt: 'x', ratio: '7:3' as never, count: 1, refCards: [] }, 'du')).rejects.toThrow('Format')
  })

  it('meldet Fehler des Dienstes im Auftrag, Teilerfolge bleiben erhalten, unterbrochene Läufe gelten nach Neustart als Fehler', async () => {
    const bad = setup(async () => {
      throw new Error('Kontingent aufgebraucht')
    })
    expect(await bad.images.generate({ prompt: 'x', ratio: '1:1', count: 2, refCards: [] }, 'du')).toMatchObject({ status: 'fehler', error: 'Kontingent aufgebraucht', cards: [] })
    expect(bad.images.usedToday()).toBe(0)
    const part = setup(n(1))
    expect(await part.images.generate({ prompt: 'x', ratio: '1:1', count: 3, refCards: [] }, 'du')).toMatchObject({ status: 'fertig', error: '2 von 3 Bildern sind fehlgeschlagen.' })
    const dir = tmp()
    writeFileSync(join(dir, 'images.json'), JSON.stringify([{ id: 'j', prompt: 'p', ratio: '1:1', count: 2, provider: 'chatgpt', source: 'du', status: 'laeuft', cards: [], at: '2026-11-21T09:00:00Z' }]))
    const restarted = new Images(join(dir, 'images.json'), new Board(dir), () => 'kein Anbieter', () => 5, () => {}, () => new Date('2026-11-21T10:00:00Z'))
    expect(restarted.jobs()[0]).toMatchObject({ status: 'fehler' })
    await expect(restarted.generate({ prompt: 'x', ratio: '1:1', count: 1, refCards: [] }, 'du')).rejects.toThrow('kein Anbieter')
  })

  it('gibt Referenzbilder aus dem Board als Dateien an den Anbieter weiter', async () => {
    let seen: string[] = []
    const s = setup(async (req) => {
      seen = req.refs
      return [Buffer.concat([PNG, Buffer.from('neu')])]
    })
    const ref = s.board.addImage('vorlage.png', PNG, 'drop')!
    const text = s.board.addText('Notiz', 'kein Bild', 'paste')
    await s.images.generate({ prompt: 'x', ratio: '1:1', count: 1, refCards: [ref.id, text.id, 'fehlt'] }, 'du')
    expect(seen).toEqual([join(s.dir, 'assets', ref.asset!)])
  })

  it('OpenAI-API: schickt Modell, Format und Anzahl und liest die Bilder aus der Antwort', async () => {
    const calls: { url: string; init: RequestInit }[] = []
    const fake = (async (url: string, init: RequestInit) => {
      calls.push({ url, init })
      return new Response(JSON.stringify({ data: [{ b64_json: PNG.toString('base64') }, { b64_json: PNG.toString('base64') }] }), { status: 200 })
    }) as unknown as typeof fetch
    const out = await openaiProvider('sk-test', 'gpt-image-2', fake)({ prompt: 'Katze', ratio: '16:9', count: 2, refs: [] })
    expect(out).toHaveLength(2)
    expect(out[0].equals(PNG)).toBe(true)
    expect(calls[0].url).toBe('https://api.openai.com/v1/images/generations')
    expect(JSON.parse(calls[0].init.body as string)).toEqual({ model: 'gpt-image-2', prompt: 'Katze', n: 2, size: '1536x864' })
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe('Bearer sk-test')
    const dir = tmp()
    writeFileSync(join(dir, 'ref.png'), PNG)
    await openaiProvider('sk-test', 'gpt-image-2', fake)({ prompt: 'Katze', ratio: '1:1', count: 1, refs: [join(dir, 'ref.png')] })
    expect(calls[1].url).toBe('https://api.openai.com/v1/images/edits')
    expect((calls[1].init.body as FormData).getAll('image[]')).toHaveLength(1)
    const denied = (async () => new Response(JSON.stringify({ error: { message: 'Incorrect API key' } }), { status: 401 })) as unknown as typeof fetch
    await expect(openaiProvider('x', 'gpt-image-2', denied)({ prompt: 'a', ratio: '1:1', count: 1, refs: [] })).rejects.toThrow('401: Incorrect API key')
  })

  it.skipIf(process.platform === 'win32')('ChatGPT-Abo: ruft Codex je Bild in einem eigenen Ordner auf und hält den Prompt von der Kommandozeile fern', async () => {
    const dir = tmp()
    const log = join(dir, 'aufrufe.log')
    const bin = join(dir, 'codex')
    // Schein-Codex: protokolliert seine Argumente und legt ein Bild im Arbeitsordner ab, wie es der Auftrag verlangt.
    writeFileSync(bin, `#!/bin/sh\necho "$@" >> "${log}"\ngrep -q 'imagegen' AUFTRAG.md || exit 3\ngrep -q 'Rote Katze; rm -rf' AUFTRAG.md || exit 4\nprintf 'PNG%s' "$$" > bild.png\n`)
    chmodSync(bin, 0o755)
    writeFileSync(join(dir, 'ref.png'), PNG)
    const out = await codexProvider(bin)({ prompt: 'Rote Katze; rm -rf "$HOME"', ratio: '9:16', count: 2, refs: [join(dir, 'ref.png')] })
    expect(out).toHaveLength(2)
    const lines = readFileSync(log, 'utf8').trim().split('\n')
    expect(lines).toHaveLength(2)
    expect(lines[0]).toContain('exec -C')
    expect(lines[0]).toContain('-s workspace-write --skip-git-repo-check -i ref-1.png')
    expect(lines[0]).not.toContain('Katze')
    const failing = join(dir, 'codex-fail')
    writeFileSync(failing, '#!/bin/sh\necho "Not logged in, run codex login" >&2\nexit 1\n')
    chmodSync(failing, 0o755)
    await expect(codexProvider(failing)({ prompt: 'x', ratio: '1:1', count: 1, refs: [] })).rejects.toThrow('codex login')
    await expect(codexProvider(join(dir, 'gibt-es-nicht'))({ prompt: 'x', ratio: '1:1', count: 1, refs: [] })).rejects.toThrow('nicht installiert')
  })
})
