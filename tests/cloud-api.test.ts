import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { board, CATEGORIES, cleanBoard, file, fileKind, inbox, LIMITS, MULTIPART_FROM, ORPHAN_MS, PART_SIZE, safeName, sameKey, setStore, STAMP_FILE, thumb, upload, uploadName } from '../cloud/api/_lib.js'
import { MEDIA_LIMIT_TEXT, MEDIA_MAX } from '../src/main/media'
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
  it('Bilder bis 50 MB, Videos bis 2 GB, anderes gar nicht, gleich wie im Board', async () => {
    expect(LIMITS.image).toBe(MEDIA_MAX.image)
    expect(LIMITS.video).toBe(MEDIA_MAX.video)
    expect(MEDIA_LIMIT_TEXT).toContain('Bilder bis 50 MB')
    expect(MEDIA_LIMIT_TEXT).toContain('bis 2 GB')
    expect(await ask('a.png', LIMITS.image)).toBe(200)
    expect(await ask('a.png', LIMITS.image + 1)).toBe(413)
    expect(await ask('a.mp4', 2048 * 1024 * 1024)).toBe(200)
    expect(await ask('a.mov', 2048 * 1024 * 1024 + 1)).toBe(413)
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
    // Übrig bleibt nur der Änderungsmarker.
    expect([...store.blobs.keys()]).toEqual([STAMP_FILE])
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
    expect(store.blobs.size).toBe(3)
  })
  it('zu großer Eintrag (JSON) wird abgelehnt', async () => {
    expect((await inbox(post('/api/inbox', { link: 'https://a.de', note: 'x'.repeat(LIMITS.entry) }), env)).status).toBe(413)
  })
})

describe('Änderungsmarker', () => {
  const stamp = async (): Promise<string> => ((await (await inbox(req('/api/inbox?stamp=1'), env)).json()) as { stamp: string }).stamp

  it('jeder neue Eintrag schreibt den Marker neu, die Abfrage liest nur ihn (kein list)', async () => {
    let lists = 0
    const list = store.list.bind(store)
    store.list = async (prefix: string) => {
      lists++
      return list(prefix)
    }
    const first = await stamp()
    // Fehlt er, wird er einmal angelegt.
    expect(store.blobs.has(STAMP_FILE)).toBe(true)
    await send('a.png', PNG)
    const second = await stamp()
    expect(second).not.toBe(first)
    expect(second).toMatch(/^[a-z0-9]+-[a-f0-9]{8}$/)
    await inbox(post('/api/inbox', { link: 'https://example.com/x' }), env)
    expect(await stamp()).not.toBe(second)
    expect(await stamp()).toBe(await stamp())
    expect(lists).toBe(0)
  })

  it('ohne Schlüssel: 401, auch für den Marker', async () => {
    expect((await inbox(req('/api/inbox?stamp=1', { key: null }), env)).status).toBe(401)
  })

  it('scheitert das Schreiben des Markers, ist der Eintrag trotzdem gespeichert', async () => {
    const put = store.put.bind(store)
    store.put = async (p: string, d: Buffer, t: string, o: boolean) => {
      if (p === STAMP_FILE) throw new Error('kaputt')
      return put(p, d, t, o)
    }
    expect((await inbox(post('/api/inbox', { link: 'https://example.com/y' }), env)).status).toBe(201)
    expect(((await (await inbox(req('/api/inbox'), env)).json()) as { entries: unknown[] }).entries).toHaveLength(1)
  })
})

describe('Viele Dateien auf einmal', () => {
  /** Wie die Seite: Upload-Adresse holen und hochladen. Eingetragen wird gesammelt. */
  async function uploadOnly(name: string, data: Buffer): Promise<{ pathname: string; name: string }> {
    const slot = (await (await upload(post('/api/upload', { name, size: data.length, type: '' }), env)).json()) as { pathname: string; url: string }
    expect(store.acceptPut(new URL(slot.url).searchParams.get('token')!, data).status).toBe(200)
    return { pathname: slot.pathname, name }
  }
  const png = (i: number): Buffer => Buffer.concat([PNG, Buffer.from(String(i))])
  const listAll = async (after = ''): Promise<{ entries: { id: string; files?: { name: string; title?: string; size: number }[] }[]; more?: boolean; next?: string }> =>
    (await (await inbox(req(`/api/inbox${after ? `?after=${after}` : ''}`), env)).json()) as never

  it('120 Dateien in Gruppen zu 25: fünf Einträge, je ein Speichervorgang plus Marker, alles abrufbar und löschbar', async () => {
    const files = []
    for (let i = 0; i < 120; i++) files.push(await uploadOnly(`IMG_${String(i).padStart(4, '0')}.png`, png(i)))
    let puts = 0
    const put = store.put.bind(store)
    store.put = async (p: string, d: Buffer, t: string, o: boolean) => {
      puts++
      return put(p, d, t, o)
    }
    for (let at = 0; at < files.length; at += 25) {
      const group = files.slice(at, at + 25).map((f, i) => ({ ...f, ...(at === 0 && i === 0 ? { title: 'Erstes' } : {}) }))
      const r = await inbox(post('/api/inbox', { category: 'Motion', note: 'Dreh', files: group }), env)
      expect(r.status).toBe(201)
    }
    // Ein Eintrag je Gruppe statt je Datei: 5 Einträge + 5 Marker statt 120 + 120 (Kontingent bei Vercel).
    expect(puts).toBe(10)
    const { entries, more } = await listAll()
    expect(more).toBeUndefined()
    expect(entries).toHaveLength(5)
    expect(entries.flatMap((e) => e.files!).map((f) => f.name)).toEqual(files.map((f) => f.name))
    expect(entries[0].files![0].title).toBe('Erstes')
    expect(entries[0].files![1].title).toBeUndefined()
    expect(JSON.stringify(entries)).not.toContain('inbox/files/')
    // Jede Datei über ihre Nummer im Eintrag.
    const last = entries[4]
    const f = await file(req(`/api/file?id=${last.id}&n=${last.files!.length - 1}`), env)
    expect(Buffer.from(await f.arrayBuffer()).equals(png(119))).toBe(true)
    expect((await file(req(`/api/file?id=${last.id}&n=99`), env)).status).toBe(404)
    expect((await file(req(`/api/file?id=${last.id}&n=-1`), env)).status).toBe(404)
    // Gelöscht wird der Eintrag samt aller seiner Dateien.
    for (const e of entries) expect((await inbox(req(`/api/inbox?id=${e.id}`, { method: 'DELETE' }), env)).status).toBe(200)
    expect([...store.blobs.keys()]).toEqual([STAMP_FILE])
  })

  it('Grenzen je Eintrag: höchstens LIMITS.files Dateien, nur eigene Pfade, JSON bis LIMITS.entry', async () => {
    const one = await uploadOnly('a.png', png(1))
    const many = Array.from({ length: LIMITS.files + 1 }, () => one)
    expect((await inbox(post('/api/inbox', { files: many }), env)).status).toBe(413)
    expect((await inbox(post('/api/inbox', { files: [one, { pathname: 'board/board.json', name: 'x' }] }), env)).status).toBe(400)
    expect((await inbox(post('/api/inbox', { files: [one, { pathname: `inbox/files/${'a'.repeat(32)}/../x.png` }] }), env)).status).toBe(400)
    expect((await inbox(post('/api/inbox', { files: [one], note: 'x'.repeat(LIMITS.entry) }), env)).status).toBe(413)
    // Eine volle Gruppe mit langen Namen und Notiz passt.
    const full = Array.from({ length: LIMITS.files }, (_, i) => ({ ...one, name: `${'n'.repeat(110)}${i}.png`, title: `${'t'.repeat(110)} ${i}` }))
    expect((await inbox(post('/api/inbox', { files: full, note: 'ü'.repeat(2000) }), env)).status).toBe(201)
    // Leere Liste ohne Link ist kein Eintrag.
    expect((await inbox(post('/api/inbox', { files: [] }), env)).status).toBe(400)
  })

  it('fehlt eine Datei der Gruppe, wird nichts eingetragen und die Antwort nennt genau diese', async () => {
    const a = await uploadOnly('a.png', png(1))
    const b = await uploadOnly('b.png', png(2))
    const lost = { pathname: `inbox/files/${'c'.repeat(32)}/c.png`, name: 'c.png' }
    const stamp = store.blobs.get(STAMP_FILE)
    const r = await inbox(post('/api/inbox', { files: [a, lost, b] }), env)
    expect(r.status).toBe(400)
    expect(await r.json()).toEqual({ error: '1 von 3 Dateien sind nicht angekommen.', missing: [lost.pathname] })
    expect((await listAll()).entries).toEqual([])
    expect(store.blobs.get(STAMP_FILE)).toBe(stamp)
    expect((await inbox(post('/api/inbox', { files: [a, b] }), env)).status).toBe(201)
  })

  it('wiederholtes Eintragen mit derselben ID (Antwort ging verloren) ergibt keinen zweiten Eintrag', async () => {
    const a = await uploadOnly('a.png', png(1))
    const id = `${Date.now().toString(36)}-0123456789abcdef`
    const first = await inbox(post('/api/inbox', { id, files: [a] }), env)
    expect(await first.json()).toEqual({ id })
    const again = await inbox(post('/api/inbox', { id, files: [a] }), env)
    expect(again.status).toBe(201)
    expect(await again.json()).toEqual({ id, again: true })
    expect((await listAll()).entries.map((e) => e.id)).toEqual([id])
    // Eine ID mit fremder Zeit (falsch gehende Uhr, Unsinn) ersetzt der Server durch eine eigene.
    const old = await inbox(post('/api/inbox', { id: `${(Date.now() - 3 * 86400_000).toString(36)}-0123456789abcdef`, link: 'https://a.de' }), env)
    expect(((await old.json()) as { id: string }).id).not.toContain('0123456789abcdef')
    const bad = await inbox(post('/api/inbox', { id: '../x', link: 'https://b.de' }), env)
    expect(bad.status).toBe(201)
  })

  it('Liste seitenweise: 650 wartende Einträge kommen in drei Seiten, älteste zuerst, Lesen parallel', async () => {
    let t = Date.now() - 650_000
    const ids: string[] = []
    for (let i = 0; i < 650; i++) {
      const id = `${(t += 1000).toString(36)}-${i.toString(16).padStart(16, '0')}`
      ids.push(id)
      await store.put(`inbox/entries/${id}.json`, Buffer.from(JSON.stringify({ id, createdAt: '', title: `E${i}`, link: `https://a.de/${i}` })), 'application/json', false)
    }
    let open = 0
    let peak = 0
    const get = store.get.bind(store)
    store.get = async (p: string) => {
      open++
      peak = Math.max(peak, open)
      await new Promise((r) => setTimeout(r, 1))
      open--
      return get(p)
    }
    const p1 = await listAll()
    expect(p1.entries).toHaveLength(LIMITS.entries)
    expect(p1).toMatchObject({ more: true, next: ids[LIMITS.entries - 1] })
    const p2 = await listAll(p1.next)
    expect(p2.entries[0].id).toBe(ids[LIMITS.entries])
    const p3 = await listAll(p2.next)
    expect(p3.entries).toHaveLength(650 - 2 * LIMITS.entries)
    expect(p3.more).toBeUndefined()
    expect([...p1.entries, ...p2.entries, ...p3.entries].map((e) => e.id)).toEqual(ids)
    expect(peak).toBeGreaterThan(1)
    expect(peak).toBeLessThanOrEqual(8)
    expect((await inbox(req('/api/inbox?after=../x'), env)).status).toBe(400)
  })

  it('aufräumen: Dateien gesammelter Einträge gelten als benutzt, nicht als verwaist', async () => {
    const a = await uploadOnly('a.png', png(1))
    const b = await uploadOnly('b.png', png(2))
    await inbox(post('/api/inbox', { files: [a, b] }), env)
    for (const [p, x] of store.blobs) if (p.startsWith('inbox/files/')) x.uploadedAt = new Date(Date.now() - ORPHAN_MS - 60_000)
    const r = (await (await board(req('/api/board?prune=1', { method: 'PUT', body: JSON.stringify({ cards: [] }) }), env)).json()) as { orphaned: number }
    expect(r.orphaned).toBe(0)
  })
})

describe('Große Dateien', () => {
  it('ab 100 MB: Multipart mit 16-MB-Teilen über dieselbe Signatur, Teile einzeln wiederholbar', async () => {
    const small = (await (await upload(post('/api/upload', { name: 'a.mp4', size: MULTIPART_FROM - 1 }), env)).json()) as { multipart?: unknown }
    expect(small.multipart).toBeUndefined()
    const size = MULTIPART_FROM + 5 * 1024 * 1024
    const slot = (await (await upload(post('/api/upload', { name: 'clip.mp4', size }), env)).json()) as { pathname: string; multipart: { url: string; partSize: number } }
    expect(slot.multipart.partSize).toBe(PART_SIZE)
    const token = new URL(slot.multipart.url).searchParams.get('token')!
    const created = store.acceptMpu(token, { 'x-mpu-action': 'create' }, Buffer.alloc(0))
    const { key, uploadId } = created.body as { key: string; uploadId: string }
    const ids = { 'x-mpu-upload-id': uploadId, 'x-mpu-key': encodeURIComponent(key) }
    const head = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypmp42'), Buffer.alloc(12)])
    const parts: { etag: string; partNumber: number }[] = []
    let n = 1
    for (let at = 0; at < size; at += PART_SIZE, n++) {
      const len = Math.min(PART_SIZE, size - at)
      const part = at === 0 ? Buffer.concat([head, Buffer.alloc(len - head.length, n)]) : Buffer.alloc(len, n)
      // Teil 2 kommt doppelt (Wiederholung nach Abbruch): zählt einmal.
      if (n === 2) store.acceptMpu(token, { ...ids, 'x-mpu-action': 'upload', 'x-mpu-part-number': '2' }, part)
      const r = store.acceptMpu(token, { ...ids, 'x-mpu-action': 'upload', 'x-mpu-part-number': String(n) }, part)
      expect(r.status).toBe(200)
      parts.push({ etag: (r.body as { etag: string }).etag, partNumber: n })
    }
    expect(parts).toHaveLength(Math.ceil(size / PART_SIZE))
    expect(store.acceptMpu(token, { ...ids, 'x-mpu-action': 'complete' }, Buffer.from(JSON.stringify(parts))).status).toBe(200)
    expect((await store.head(slot.pathname))?.size).toBe(size)
    const res = await inbox(post('/api/inbox', { file: { pathname: slot.pathname, name: 'clip.mp4' } }), env)
    expect(res.status).toBe(201)
    const id = ((await res.json()) as { id: string }).id
    // Große Dateien holt BaxOS über eine signierte Lese-Adresse direkt vom Store.
    const direct = (await (await file(req(`/api/file?id=${id}&direct=1`), env)).json()) as { url: string; size: number }
    expect(direct.size).toBe(size)
    const got = store.acceptGet(new URL(direct.url).searchParams.get('token')!)
    expect(got?.size).toBe(size)
    expect(store.acceptGet('falsch')).toBeNull()
  })

  it('Multipart: fremde Upload-ID, falsche Teile oder zu viel werden abgelehnt', async () => {
    const slot = (await (await upload(post('/api/upload', { name: 'a.png', size: 10 }), env)).json()) as { url: string }
    const token = new URL(slot.url).searchParams.get('token')!
    const { key, uploadId } = store.acceptMpu(token, { 'x-mpu-action': 'create' }, Buffer.alloc(0)).body as { key: string; uploadId: string }
    expect(store.acceptMpu(token, { 'x-mpu-action': 'upload', 'x-mpu-upload-id': 'x', 'x-mpu-key': key, 'x-mpu-part-number': '1' }, PNG).status).toBe(400)
    const ids = { 'x-mpu-upload-id': uploadId, 'x-mpu-key': encodeURIComponent(key) }
    expect(store.acceptMpu(token, { ...ids, 'x-mpu-action': 'complete' }, Buffer.from(JSON.stringify([{ partNumber: 1, etag: '"1-5"' }]))).status).toBe(400)
    expect(store.acceptMpu(token, { ...ids, 'x-mpu-action': 'upload', 'x-mpu-part-number': '1' }, Buffer.alloc(LIMITS.image + 1)).status).toBe(400)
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
    // Mehrere Dateien auf einmal: alle Einträge des Felds, einzeln abgelegt.
    expect(readFileSync(join(pub, 'sw.js'), 'utf8')).toContain("form.getAll('file')")
  })
  it('Mehrfachauswahl ohne Obergrenze, Kamera einzeln, gleiche Grenzen wie die Cloud', () => {
    const html = readFileSync(join(pub, 'index.html'), 'utf8')
    expect(html).toMatch(/id="file-input"[^>]*multiple/)
    expect(html).toMatch(/id="camera-input"[^>]*capture/)
    expect(html).not.toMatch(/id="camera-input"[^>]*multiple/)
    const app = readFileSync(join(pub, 'app.js'), 'utf8')
    expect(app).toContain('const MAX = { image: 50 * MB, video: 2048 * MB }')
    expect(app).toContain('blob.slice(')
    // Keine Anzahl-Grenze mehr (früher „Höchstens 30 Dateien auf einmal“), weder auf der Seite noch beim Teilen.
    expect(app).not.toMatch(/MAX_FILES|Höchstens \d+ Dateien/)
    expect(readFileSync(join(pub, 'sw.js'), 'utf8')).not.toMatch(/MAX_FILES|\.slice\(0, \d+\)/)
  })
  it('Warteschlange: drei gleichzeitig, neue Versuche mit wachsendem Abstand, gesammelt eintragen, Bildschirm wach', () => {
    const app = readFileSync(join(pub, 'app.js'), 'utf8')
    expect(app).toContain('const PARALLEL = 3')
    const retry = /const RETRY_MS = \[([\d, ]+)\]/.exec(app)![1].split(',').map(Number)
    expect(retry.length).toBeGreaterThanOrEqual(3)
    expect(retry).toEqual([...retry].sort((a, b) => a - b))
    // Eine Gruppe beim Eintragen passt in einen Eintrag der Cloud.
    expect(Number(/const COMMIT_MAX = (\d+)/.exec(app)![1])).toBeLessThanOrEqual(LIMITS.files)
    expect(app).toContain("navigator.wakeLock.request('screen')")
    expect(app).toContain("addEventListener('beforeunload'")
    expect(app).toContain('keepalive: true')
    // Dateitypen wie auf dem Server: was hier durchgeht, nimmt /api/upload auch an.
    const types = JSON.parse(/const TYPES = (\{[^}]+\})/.exec(app)![1].replace(/'/g, '"').replace(/(\w+):/g, '"$1":')) as Record<string, string>
    for (const [ext, type] of Object.entries(types)) expect(fileKind(`x.${ext}`)?.contentType, ext).toBe(type)
    expect(fileKind('x.heic')).toBeNull()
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
