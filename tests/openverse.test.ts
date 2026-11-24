import { describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { credit, fetchTrack, listText, searchAudio, toTrack } from '../src/main/openverse'
import { parseDrehbuch } from '../src/shared/video'
import { mixArgs } from '../src/main/video'

const ID = '4bc43a04-ef46-4544-a0c1-63c63f56e276'
const raw = { id: ID, title: 'Calm Morning', creator: 'Jane', url: 'https://cdn.freesound.org/x/calm.mp3', license: 'by', license_version: '4.0', license_url: 'https://creativecommons.org/licenses/by/4.0/', foreign_landing_url: 'https://freesound.org/s/1', source: 'freesound', duration: 61234, tags: [{ name: 'calm' }, { name: 'piano' }] }
const res = (body: unknown, status = 200, bytes?: Buffer) => ({ ok: status < 400, status, json: async () => body, arrayBuffer: async () => new Uint8Array(bytes ?? Buffer.alloc(0)).buffer as ArrayBuffer, headers: { get: () => null } })

describe('Openverse', () => {
  it('liest Treffer sicher ein und verwirft solche ohne https-Datei', () => {
    expect(toTrack(raw)).toMatchObject({ id: ID, title: 'Calm Morning', dauer: 61.2, license: 'CC BY 4.0', tags: ['calm', 'piano'] })
    expect(toTrack({ ...raw, url: 'http://x/y.mp3' })).toBeNull()
    expect(toTrack({ ...raw, id: '../x' })).toBeNull()
    expect(toTrack({ ...raw, license: 'cc0', license_version: '1.0' })?.license).toBe('CC0')
  })

  it('sucht nur gewerblich nutzbare Lizenzen, Musik oder Geräusche getrennt', async () => {
    const urls: string[] = []
    const f = async (u: string) => (urls.push(u), res({ results: [raw, { id: 'kaputt' }] }))
    const r = await searchAudio(f, 'calm corporate', 'musik')
    expect(Array.isArray(r) && r.length).toBe(1)
    const q = new URL(urls[0]).searchParams
    expect(q.get('license_type')).toBe('commercial,modification')
    expect(q.get('category')).toBe('music')
    await searchAudio(f, 'whoosh', 'geraeusch')
    expect(new URL(urls[1]).searchParams.get('category')).toBe('sound_effect')
    expect(await searchAudio(async () => res({}, 429), 'x')).toMatch(/bremst/)
    expect(listText([])).toMatch(/Nichts gefunden/)
    expect(listText([toTrack(raw)!])).toContain(`openverse:<id>`)
  })

  it('lädt ein Stück einmal und nimmt es danach aus dem Zwischenspeicher', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ov-'))
    let calls = 0
    const f = async (u: string) => {
      calls++
      return u.includes('api.openverse.org') ? res(raw) : res({}, 200, Buffer.alloc(5000, 1))
    }
    const a = await fetchTrack(f, ID, dir)
    expect(existsSync(a.file)).toBe(true)
    expect(a.file.endsWith('.mp3')).toBe(true)
    await fetchTrack(f, ID, dir)
    expect(calls).toBe(2)
    expect(credit(a.track)).toContain('Jane')
    await expect(fetchTrack(f, 'nope', dir)).rejects.toThrow(/Ungültige/)
  })

  it('Drehbuch nimmt Openverse-Musik und Geräusche je Szene an', () => {
    const r = parseDrehbuch({ titel: 'X', musik: `openverse:${ID}`, szenen: [{ typ: 'aussage', text: 'Hallo', sprecher: 'Hallo.', geraeusch: `openverse:${ID}` }] })
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.drehbuch.musik).toBe(`openverse:${ID}`)
      expect(r.drehbuch.szenen[0].geraeusch).toBe(`openverse:${ID}`)
    }
    const bad = parseDrehbuch({ titel: 'X', musik: 'openverse:123', szenen: [{ typ: 'aussage', text: 'Hallo', sprecher: 'x', geraeusch: 'whoosh' }] })
    expect(bad.ok).toBe(false)
    if (!bad.ok) expect(bad.fehler.join()).toMatch(/musik: Openverse.*geraeusch als/s)
  })

  it('mischt fremde Musik in Schleife mit Ausblenden und Geräusche zum Szenenbeginn', () => {
    const a = mixArgs({ music: 'm.mp3', musicLoop: true, sfx: [{ file: 'w.mp3', at: 2.5 }], dauer: 10, voOffset: 0.35, out: 'o.wav' })
    const j = a.join(' ')
    expect(j).toContain('-stream_loop -1 -i m.mp3')
    expect(j).toContain('afade=t=out:st=8.800:d=1.2')
    expect(j).toContain('adelay=2500|2500[g0]')
    expect(j).toContain('amix=inputs=2')
  })
})
