import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { credit, fetchTrack, listText, openverseZuruecksetzen, searchAudio, toTrack, type Track } from '../src/main/openverse'
import { parseDrehbuch } from '../src/shared/video'
import { mixArgs } from '../src/main/video'

const ID = '4bc43a04-ef46-4544-a0c1-63c63f56e276'
const raw = { id: ID, title: 'Calm Morning', creator: 'Jane', url: 'https://cdn.freesound.org/x/calm.mp3', license: 'by', license_version: '4.0', license_url: 'https://creativecommons.org/licenses/by/4.0/', foreign_landing_url: 'https://freesound.org/s/1', source: 'freesound', duration: 61234, tags: [{ name: 'calm' }, { name: 'piano' }] }
const res = (body: unknown, status = 200, bytes?: Buffer, head: Record<string, string> = {}) => ({ ok: status < 400, status, json: async () => body, arrayBuffer: async () => new Uint8Array(bytes ?? Buffer.alloc(0)).buffer as ArrayBuffer, headers: { get: (n: string) => head[n.toLowerCase()] ?? null } })
const drossel = (sek: number) => ({ detail: `Request was throttled. Expected available in ${sek} seconds.` })

describe('Openverse', () => {
  beforeEach(() => openverseZuruecksetzen())
  afterEach(() => vi.useRealTimers())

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
    expect(q.get('license')).toBe('cc0,by,pdm')
    expect(q.get('license_type')).toBeNull()
    expect(q.get('category')).toBe('music')
    await searchAudio(f, 'whoosh', 'geraeusch')
    expect(new URL(urls[1]).searchParams.get('category')).toBe('sound_effect')
    expect(await searchAudio(async () => res({}, 429), 'x')).toMatch(/bremst/)
    expect(listText([])).toMatch(/Nichts gefunden.*kein Fehler/)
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

  it('alte Drehbücher mit Openverse-Musik und -Geräuschen gelten weiter', () => {
    const r = parseDrehbuch({ titel: 'X', musik: `openverse:${ID}`, szenen: [{ typ: 'aussage', text: 'Hallo', sprecher: 'Hallo.', geraeusch: `openverse:${ID}` }] })
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.drehbuch.musik).toBe(`openverse:${ID}`)
      expect(r.drehbuch.szenen[0].geraeusch).toBe(`openverse:${ID}`)
    }
    // Kaputte Verweise werden abgelehnt; freier Text als Geräusch ist jetzt eine Beschreibung (erzeugt beim Render).
    const bad = parseDrehbuch({ titel: 'X', musik: 'openverse:123', szenen: [{ typ: 'aussage', text: 'Hallo', sprecher: 'x', geraeusch: 'openverse:123' }] })
    expect(bad.ok).toBe(false)
    if (!bad.ok) expect(bad.fehler.join()).toMatch(/musik ist "ruhig".*geraeusch "openverse:123" ist kein gültiger Verweis/s)
  })

  it('mischt fremde Musik in Schleife mit Ausblenden und Geräusche zum Szenenbeginn', () => {
    const a = mixArgs({ music: 'm.mp3', musicLoop: true, sfx: [{ file: 'w.mp3', at: 2.5 }], dauer: 10, voOffset: 0.35, out: 'o.wav' })
    const j = a.join(' ')
    expect(j).toContain('-stream_loop -1 -i m.mp3')
    expect(j).toContain('afade=t=out:st=8.800:d=1.2')
    expect(j).toContain('adelay=2500|2500[g0]')
    expect(j).toContain('amix=inputs=2')
  })

  it('filtert Treffer mit nicht erlaubter Lizenz auch im Code heraus', async () => {
    const id2 = '11111111-ef46-4544-a0c1-63c63f56e276'
    const id3 = '22222222-ef46-4544-a0c1-63c63f56e276'
    const id4 = '33333333-ef46-4544-a0c1-63c63f56e276'
    const f = async () => res({ results: [raw, { ...raw, id: id2, license: 'by-sa', license_version: '3.0' }, { ...raw, id: id3, license: 'by-nc' }, { ...raw, id: id4, license: 'pdm', license_version: '1.0' }] })
    const r = await searchAudio(f, 'calm')
    expect(Array.isArray(r) && r.map((t) => t.id)).toEqual([ID, id4])
  })

  it('lehnt BY-SA beim Holen ab, frisch und aus dem Zwischenspeicher', async () => {
    const sa = { ...raw, license: 'by-sa', license_version: '3.0' }
    const dir = mkdtempSync(join(tmpdir(), 'ov-'))
    let calls = 0
    const f = async () => (calls++, res(sa))
    await expect(fetchTrack(f, ID, dir)).rejects.toThrow(/CC BY-SA 3\.0.*nur CC0, CC BY oder gemeinfreie/)
    expect(calls).toBe(1)
    const dir2 = mkdtempSync(join(tmpdir(), 'ov-'))
    const alt = { ...toTrack(sa)! }
    writeFileSync(join(dir2, `${ID}.json`), JSON.stringify(alt))
    writeFileSync(join(dir2, `${ID}.mp3`), Buffer.alloc(5000, 1))
    await expect(fetchTrack(f, ID, dir2)).rejects.toThrow(/CC BY-SA 3\.0/)
    expect(calls).toBe(1)
  })

  it('meldet Drosselung ehrlich mit Stunden oder Minuten und merkt sie', async () => {
    let calls = 0
    const f = async () => (calls++, res(drossel(62832), 429))
    const a = await searchAudio(f, 'x')
    expect(a).toMatch(/Tageslimit.*in etwa 17 Stunden wieder frei/)
    expect(a).not.toMatch(/Minute/)
    expect(await searchAudio(f, 'ganz anders', 'geraeusch')).toMatch(/17 Stunden/)
    expect(calls).toBe(1)
    const g = async () => (calls++, res({}))
    await expect(fetchTrack(g, ID, mkdtempSync(join(tmpdir(), 'ov-')))).rejects.toThrow(/17 Stunden/)
    expect(calls).toBe(1)
    openverseZuruecksetzen()
    expect(await searchAudio(async () => res(drossel(300), 429), 'x')).toMatch(/in etwa 5 Minuten wieder frei/)
  })

  it('liest Retry-After und gibt die Drosselung nach Ablauf frei', async () => {
    vi.useFakeTimers()
    let calls = 0
    const f = async () => (calls++, calls === 1 ? res({}, 429, undefined, { 'retry-after': '600' }) : res({ results: [raw] }))
    expect(await searchAudio(f, 'x')).toMatch(/in etwa 10 Minuten/)
    expect(await searchAudio(f, 'x')).toMatch(/in etwa 10 Minuten/)
    expect(calls).toBe(1)
    vi.advanceTimersByTime(601_000)
    expect(Array.isArray(await searchAudio(f, 'x'))).toBe(true)
    expect(calls).toBe(2)
  })

  it('sagt bei unbekannter Wartezeit nichts von einer Minute', async () => {
    const r = await searchAudio(async () => res('kein json', 429), 'x')
    expect(r).toMatch(/bremst/)
    expect(r).not.toMatch(/Minute/)
  })

  it('Geräusche: Rückfall ohne Kategorie, dann ohne Länge, Hinweis in der Liste', async () => {
    const urls: string[] = []
    const f = async (u: string) => (urls.push(u), res({ results: urls.length === 3 ? [raw] : [] }))
    const r = await searchAudio(f, 'whoosh', 'geraeusch')
    expect(urls).toHaveLength(3)
    const [p1, p2, p3] = urls.map((u) => new URL(u).searchParams)
    expect([p1.get('category'), p1.get('length')]).toEqual(['sound_effect', 'shortest,short'])
    expect([p2.get('category'), p2.get('length')]).toEqual([null, 'shortest,short'])
    expect([p3.get('category'), p3.get('length')]).toEqual([null, null])
    expect(Array.isArray(r) && r.length).toBe(1)
    expect(listText(r as Track[])).toMatch(/^Ohne Kategorie- und Längen-Filter gesucht/)
    // Musik fällt nie zurück
    urls.length = 0
    expect(await searchAudio(async (u) => (urls.push(u), res({ results: [] })), 'zzz', 'musik')).toEqual([])
    expect(urls).toHaveLength(1)
  })

  it('Geräusche: Stopp beim ersten Treffer, Hinweis nur bei Rückfall', async () => {
    const urls: string[] = []
    const f = async (u: string) => (urls.push(u), res({ results: urls.length === 2 ? [raw] : [] }))
    const r = await searchAudio(f, 'klick', 'geraeusch')
    expect(urls).toHaveLength(2)
    expect(listText(r as Track[])).toMatch(/^Ohne Kategorie-Filter gesucht, prüf/)
    const direkt = await searchAudio(async () => res({ results: [raw] }), 'plop', 'geraeusch')
    expect(listText(direkt as Track[])).not.toMatch(/Ohne Kategorie/)
  })

  it('merkt Suchen 6 Stunden und fragt danach neu', async () => {
    vi.useFakeTimers()
    let calls = 0
    const f = async () => (calls++, res({ results: [raw] }))
    await searchAudio(f, 'calm')
    await searchAudio(f, 'calm')
    expect(calls).toBe(1)
    await searchAudio(f, 'andere')
    expect(calls).toBe(2)
    vi.advanceTimersByTime(6 * 3600_000 + 1000)
    await searchAudio(f, 'calm')
    expect(calls).toBe(3)
  })

  it('hält den Suchspeicher bei höchstens 100 Einträgen', async () => {
    let calls = 0
    const f = async () => (calls++, res({ results: [raw] }))
    for (let i = 0; i < 101; i++) await searchAudio(f, `q${i}`)
    expect(calls).toBe(101)
    await searchAudio(f, 'q100')
    expect(calls).toBe(101)
    await searchAudio(f, 'q0')
    expect(calls).toBe(102)
  })
})
