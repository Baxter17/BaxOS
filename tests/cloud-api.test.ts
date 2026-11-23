import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { board, CATEGORIES, cleanBoard, file, fileKind, inbox, LIMITS, ORPHAN_MS, safeName, sameKey, setStore, thumb, upload, uploadName } from '../cloud/api/_lib.js'
import { memoryStore } from '../cloud/dev/memoryStore.js'
import { CATEGORIES as BOARD_CATEGORIES } from '../src/shared/types'

/*
 * Cloud-Funktionen (cloud/api) gegen die Blob-Attrappe: Schlüssel, Grenzen, Eintrag anlegen, Liste, Abruf, Löschen.
 */

const KEY = 'k'.repeat(43)
const env = { BAXOS_KEY: KEY }
const BASE = 'https://baxos-cloud.vercel.app'
let store: ReturnType<typeof memoryStore>

const req = (path: string, init: RequestInit & { key?: string | null } = {}): Request => {
  const { key = KEY, ...rest } = init
  const headers = new Headers(rest.headers)
  if (key) headers.set('authorization', `Bearer ${key}`)
  return new Request(`${BASE}${path}`, { ...rest, headers })
}
const post = (path: string, body: unknown, key?: string | null): Request => req(path, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' }, key })

/** Ablauf wie im Browser: Upload-Adresse holen, Datei hochladen, Eintrag anlegen. */
async function send(name: string, data: Buffer, extra: Record<string, unknown> = {}): Promise<string> {
  const slot = (await (await upload(post('/api/upload', { name, size: data.length, type: '' }), env)).json()) as { pathname: string; url: string }
  const token = new URL(slot.url).searchParams.get('token')!
  expect(store.acceptPut(token, data).status).toBe(200)
  const res = await inbox(post('/api/inbox', { title: 'T', category: 'Motion', note: 'N', file: { pathname: slot.pathname, name }, ...extra }), env)
  expect(res.status).toBe(201)
  return ((await res.json()) as { id: string }).id
}

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40)])
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(100, 7)])
const hashOf = (b: Buffer): string => createHash('sha256').update(b).digest('hex').slice(0, 32)

beforeEach(() => {
  store = memoryStore('http://blob.test')
  setStore(store)
})

describe('Schlüssel', () => {
  it('ohne, mit falschem oder zu kurzem Schlüssel: 401', async () => {
    for (const key of [null, 'falsch', `${KEY}x`, KEY.slice(1)]) {
      for (const r of [inbox(req('/api/inbox', { key }), env), board(req('/api/board', { key }), env), upload(post('/api/upload', { name: 'a.png', size: 1 }, key), env), thumb(req(`/api/thumb?h=${'a'.repeat(32)}`, { key }), env), file(req('/api/file?id=x', { key }), env)]) {
        expect((await r).status).toBe(401)
      }
    }
  })
  it('ohne BAXOS_KEY in der Umgebung ist die Cloud zu (503), auch mit leerem Schlüssel', async () => {
    expect((await inbox(req('/api/inbox', { key: null }), {})).status).toBe(503)
    expect((await inbox(req('/api/inbox', { key: 'kurz' }), { BAXOS_KEY: 'kurz' })).status).toBe(503)
  })
  it('vergleicht in konstanter Zeit über Hashes', () => {
    expect(sameKey(KEY, KEY)).toBe(true)
    expect(sameKey(KEY, `${KEY}a`)).toBe(false)
    expect(sameKey('', KEY)).toBe(false)
    expect(sameKey(undefined, KEY)).toBe(false)
  })
  it('richtiger Schlüssel: leere Liste', async () => {
    const r = await inbox(req('/api/inbox'), env)
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({ entries: [] })
  })
})

describe('Upload-Grenzen', () => {
  const ask = async (name: string, size: number, type = ''): Promise<number> => (await upload(post('/api/upload', { name, size, type }), env)).status
  it('Bilder bis 25 MB, Videos bis 200 MB, anderes gar nicht', async () => {
    expect(await ask('a.png', LIMITS.image)).toBe(200)
    expect(await ask('a.png', LIMITS.image + 1)).toBe(413)
    expect(await ask('a.mp4', 200 * 1024 * 1024)).toBe(200)
    expect(await ask('a.mov', 200 * 1024 * 1024 + 1)).toBe(413)
    expect(await ask('a.exe', 10)).toBe(415)
    expect(await ask('a.html', 10)).toBe(415)
    expect(await ask('a.png', 0)).toBe(400)
    // Kamera ohne Endung: Typ entscheidet
    expect(await ask('blob', 10, 'image/jpeg')).toBe(200)
  })
  it('Pfad mit 128 Bit Zufall und harmlosem Namen', async () => {
    const r = (await (await upload(post('/api/upload', { name: '../../böse name.PNG', size: 10 }), env)).json()) as { pathname: string; contentType: string }
    expect(r.pathname).toMatch(/^inbox\/files\/[a-f0-9]{32}\/[\w.-]+$/)
    expect(r.pathname).not.toContain('..')
    expect(r.contentType).toBe('image/png')
  })
  it('die signierte Adresse nimmt nicht mehr als erlaubt', async () => {
    const r = (await (await upload(post('/api/upload', { name: 'a.png', size: 10 }), env)).json()) as { url: string }
    const token = new URL(r.url).searchParams.get('token')!
    expect(store.acceptPut(token, Buffer.alloc(LIMITS.image + 1)).status).toBe(400)
  })
  it('Dateiart und Name', () => {
    expect(fileKind('x.JPG')?.kind).toBe('image')
    expect(fileKind('x.webm')?.kind).toBe('video')
    expect(fileKind('x.glb')).toBeNull()
    expect(safeName('a/b\\c d.png')).toBe('a-b-c-d.png')
  })
})

describe('Eingang', () => {
  it('Eintrag mit Datei: Liste, Abruf, Löschen samt Datei', async () => {
    const id = await send('foto.png', PNG)
    const list = (await (await inbox(req('/api/inbox'), env)).json()) as { entries: { id: string; title: string; category: string; note: string; file: { size: number; contentType: string } }[] }
    expect(list.entries).toHaveLength(1)
    expect(list.entries[0]).toMatchObject({ id, title: 'T', category: 'Motion', note: 'N', file: { size: PNG.length, contentType: 'image/png' } })
    // Der Pfad im Store bleibt intern.
    expect(JSON.stringify(list)).not.toContain('inbox/files/')
    const f = await file(req(`/api/file?id=${id}`), env)
    expect(f.status).toBe(200)
    expect(Buffer.from(await f.arrayBuffer()).equals(PNG)).toBe(true)
    expect(f.headers.get('cache-control')).toContain('no-store')
    const del = await inbox(req(`/api/inbox?id=${id}`, { method: 'DELETE' }), env)
    expect(del.status).toBe(200)
    expect([...store.blobs.keys()]).toEqual([])
    expect(((await (await inbox(req('/api/inbox'), env)).json()) as { entries: unknown[] }).entries).toEqual([])
  })
  it('Link ohne Datei, unbekannte Kategorie wird leer', async () => {
    const r = await inbox(post('/api/inbox', { link: 'https://x.com/a/status/1', category: 'Quatsch', title: 'x'.repeat(500) }), env)
    expect(r.status).toBe(201)
    const e = ((await (await inbox(req('/api/inbox'), env)).json()) as { entries: { link: string; category: string; title: string }[] }).entries[0]
    expect(e.link).toBe('https://x.com/a/status/1')
    expect(e.category).toBe('')
    expect(e.title).toHaveLength(120)
  })
  it('lehnt leere Einträge, fremde Links und fremde Pfade ab', async () => {
    expect((await inbox(post('/api/inbox', { title: 'nur Titel' }), env)).status).toBe(400)
    expect((await inbox(post('/api/inbox', { link: 'javascript:alert(1)' }), env)).status).toBe(400)
    expect((await inbox(post('/api/inbox', { file: { pathname: 'board/board.json' } }), env)).status).toBe(400)
    expect((await inbox(post('/api/inbox', { file: { pathname: `inbox/files/${'a'.repeat(32)}/fehlt.png` } }), env)).status).toBe(400)
  })
  it('Löschen mit ungültiger ID ändert nichts', async () => {
    await send('foto.png', PNG)
    expect((await inbox(req('/api/inbox?id=../../board', { method: 'DELETE' }), env)).status).toBe(400)
    expect(store.blobs.size).toBe(2)
  })
  it('zu großer Eintrag (JSON) wird abgelehnt', async () => {
    expect((await inbox(post('/api/inbox', { link: 'https://a.de', note: 'x'.repeat(LIMITS.entry) }), env)).status).toBe(413)
  })
})

describe('Board und Vorschaubilder', () => {
  it('Auszug speichern und lesen, nur bekannte Felder', async () => {
    const put = await board(req('/api/board', { method: 'PUT', body: JSON.stringify({ cards: [{ id: 'c1', kind: 'image', title: 'A', category: 'Motion', tags: ['x'], note: 'n'.repeat(900), thumb: 'a'.repeat(32), asset: 'geheim.png', text: 'voller Text' }] }) }), env)
    expect(put.status).toBe(200)
    const got = (await (await board(req('/api/board'), env)).json()) as { cards: Record<string, unknown>[] }
    expect(got.cards[0]).toMatchObject({ id: 'c1', kind: 'image', title: 'A', category: 'Motion', thumb: 'a'.repeat(32) })
    expect((got.cards[0].note as string).length).toBe(300)
    expect(got.cards[0].asset).toBeUndefined()
    expect(got.cards[0].text).toBeUndefined()
  })
  it('leeres Board vor dem ersten Abgleich', async () => {
    expect(await (await board(req('/api/board'), env)).json()).toEqual({ updatedAt: '', cards: [] })
  })
  it('Vorschaubild: nur JPEG, Name = Inhalt, Größe begrenzt, Abruf mit langer privater Zwischenspeicherung', async () => {
    const h = hashOf(JPEG)
    expect((await thumb(req(`/api/thumb?h=${h}`, { method: 'PUT', body: PNG }), env)).status).toBe(415)
    expect((await thumb(req(`/api/thumb?h=${'b'.repeat(32)}`, { method: 'PUT', body: JPEG }), env)).status).toBe(400)
    const big = Buffer.concat([JPEG, Buffer.alloc(LIMITS.thumb)])
    expect((await thumb(req(`/api/thumb?h=${hashOf(big)}`, { method: 'PUT', body: big }), env)).status).toBe(413)
    expect((await thumb(req(`/api/thumb?h=${h}`, { method: 'PUT', body: JPEG }), env)).status).toBe(201)
    const g = await thumb(req(`/api/thumb?h=${h}`), env)
    expect(g.status).toBe(200)
    expect(g.headers.get('cache-control')).toContain('private')
    expect(Buffer.from(await g.arrayBuffer()).equals(JPEG)).toBe(true)
    expect((await thumb(req('/api/thumb?h=../x'), env)).status).toBe(400)
  })
  it('prune=1 löscht nicht mehr benutzte Vorschaubilder', async () => {
    const other = Buffer.concat([JPEG, Buffer.from('2')])
    await thumb(req(`/api/thumb?h=${hashOf(JPEG)}`, { method: 'PUT', body: JPEG }), env)
    await thumb(req(`/api/thumb?h=${hashOf(other)}`, { method: 'PUT', body: other }), env)
    const r = (await (await board(req('/api/board?prune=1', { method: 'PUT', body: JSON.stringify({ cards: [{ id: 'c', kind: 'image', title: '', category: 'Coding', tags: [], thumb: hashOf(JPEG) }] }) }), env)).json()) as { pruned: number }
    expect(r.pruned).toBe(1)
    expect(store.blobs.has(`thumbs/${hashOf(JPEG)}.jpg`)).toBe(true)
    expect(store.blobs.has(`thumbs/${hashOf(other)}.jpg`)).toBe(false)
  })
  it('prune=1 löscht verwaiste Uploads ohne Eintrag erst nach 24 h, Dateien mit Eintrag nie', async () => {
    await send('mit.png', PNG)
    const slot = (await (await upload(post('/api/upload', { name: 'ohne.png', size: PNG.length, type: '' }), env)).json()) as { pathname: string; url: string }
    store.acceptPut(new URL(slot.url).searchParams.get('token')!, PNG)
    const fresh = (await (await upload(post('/api/upload', { name: 'neu.png', size: PNG.length, type: '' }), env)).json()) as { pathname: string; url: string }
    store.acceptPut(new URL(fresh.url).searchParams.get('token')!, PNG)
    const old = new Date(Date.now() - ORPHAN_MS - 60_000)
    for (const [p, b] of store.blobs) if (p.startsWith('inbox/files/') && p !== fresh.pathname) b.uploadedAt = old
    const r = (await (await board(req('/api/board?prune=1', { method: 'PUT', body: JSON.stringify({ cards: [] }) }), env)).json()) as { orphaned: number }
    expect(r.orphaned).toBe(1)
    const files = [...store.blobs.keys()].filter((k) => k.startsWith('inbox/files/'))
    expect(files).toHaveLength(2)
    expect(files).not.toContain(slot.pathname)
    expect(files).toContain(fresh.pathname)
    // Ohne prune bleibt alles.
    expect(((await (await board(req('/api/board', { method: 'PUT', body: JSON.stringify({ cards: [] }) }), env)).json()) as { orphaned: number }).orphaned).toBe(0)
  })
  it('Endung beim Upload immer aus dem Inhaltstyp, das Eintragen klappt danach', async () => {
    expect(uploadName('foto.heic', 'image/jpeg')).toBe('foto.jpg')
    expect(uploadName('kamera', 'image/jpeg')).toBe('kamera.jpg')
    expect(uploadName('a.JPEG', 'image/jpeg')).toBe('a.JPEG')
    expect(uploadName('clip.mov', 'video/quicktime')).toBe('clip.mov')
    expect(uploadName('x'.repeat(200) + '.bin', 'video/mp4')).toMatch(/^x{74}\.mp4$/)
    const slot = (await (await upload(post('/api/upload', { name: 'foto.heic', size: JPEG.length, type: 'image/jpeg' }), env)).json()) as { pathname: string; url: string; contentType: string }
    expect(slot.pathname).toMatch(/\/foto\.jpg$/)
    expect(slot.contentType).toBe('image/jpeg')
    store.acceptPut(new URL(slot.url).searchParams.get('token')!, JPEG)
    expect((await inbox(post('/api/inbox', { file: { pathname: slot.pathname, name: 'foto.heic' } }), env)).status).toBe(201)
  })
  it('cleanBoard begrenzt die Kartenzahl und verwirft Unbekanntes', () => {
    const cards = Array.from({ length: LIMITS.cards + 5 }, (_, i) => ({ id: `c${i}`, kind: 'url', title: 't', category: 'Coding', tags: [], url: 'javascript:x' }))
    const b = cleanBoard({ cards: [...cards, { id: 'x', kind: 'böse' }] })!
    expect(b.cards).toHaveLength(LIMITS.cards)
    expect(b.cards[0].url).toBeUndefined()
    expect(cleanBoard({})).toBeNull()
  })
})

describe('Seite', () => {
  const pub = join(__dirname, '..', 'cloud', 'public')
  it('kennt dieselben Kategorien wie das Board', () => {
    expect(CATEGORIES).toEqual([...BOARD_CATEGORIES])
    const app = readFileSync(join(pub, 'app.js'), 'utf8')
    expect(app).toContain(`const CATEGORIES = ${JSON.stringify([...BOARD_CATEGORIES]).replace(/"/g, "'").replace(/,/g, ', ')}`)
  })
  it('nimmt Farben nur aus tokens.css', () => {
    const tokens = readFileSync(join(__dirname, '..', 'src', 'renderer', 'src', 'tokens.css'), 'utf8')
    const css = readFileSync(join(pub, 'style.css'), 'utf8')
    const colors = css.match(/#[0-9a-f]{3,8}\b|rgba?\([^)]*\)/gi) ?? []
    expect(colors.length).toBeGreaterThan(10)
    for (const c of colors) expect(tokens, c).toContain(c)
  })
  it('ist als Teilen-Ziel eingetragen und der Service Worker nimmt es an', () => {
    const m = JSON.parse(readFileSync(join(pub, 'manifest.webmanifest'), 'utf8')) as { share_target: { action: string; method: string } }
    expect(m.share_target).toMatchObject({ action: '/share', method: 'POST' })
    expect(readFileSync(join(pub, 'sw.js'), 'utf8')).toContain("url.pathname === '/share' && e.request.method === 'POST'")
  })
})

describe('Vercel-Einstiege', () => {
  // Node-Laufzeit von Vercel: nur benannte HTTP-Methoden laufen im Web-Format. Ein default-Export mit einem
  // Argument gilt als (req, res) und antwortet nie (504 bei Thomas am 23.11.2026).
  it('jede Route exportiert GET/POST/PUT/DELETE und keinen default', async () => {
    for (const n of ['board', 'file', 'inbox', 'thumb', 'upload']) {
      const m = await import(`../cloud/api/${n}.js`)
      expect(m.default, n).toBeUndefined()
      for (const verb of ['GET', 'POST', 'PUT', 'DELETE']) expect(typeof m[verb], `${n} ${verb}`).toBe('function')
    }
  })
})
