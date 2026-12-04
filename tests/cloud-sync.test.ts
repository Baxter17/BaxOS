import { createHash } from 'node:crypto'
import { createReadStream, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '../cloud/api/_lib.js'

vi.mock('electron', () => ({ app: { on: vi.fn() }, ipcMain: { handle: vi.fn() } }))
import { memoryStore } from '../cloud/dev/memoryStore.js'
import { Board } from '../src/main/board'
import { ARRIVAL_WINDOW_MS, BOARD_DEBOUNCE_MS, BOARD_GAP_MS, CLOUD_PROJECT, cloudFiles, cloudHash, CloudSync, DIRECT_FROM, nextStampDelay, pickAlias, rejectedSummary, STAMP_EVERY_MS, STAMP_MAX_MS, VercelCloud, vercelReason, type CloudSyncDeps } from '../src/main/cloud'
import { disconnect, DISCONNECT_OPEN } from '../src/main/cloudIpc'
import { safePath } from '../src/main/updater'
import { qrMatrix } from '../src/shared/qr'

/*
 * Abgleich des Cloud-Eingangs: BaxOS (CloudSync) gegen die echten Cloud-Funktionen mit Blob-Attrappe.
 * Import in den Eingang, Löschen nach Import, Doppelungen, Board-Auszug ohne Archiv und Originale, Drosselung,
 * dazu die Einrichtung über eine nachgebaute Vercel-API.
 */

const KEY = 'S'.repeat(43)
const URL_ = 'https://baxos-cloud.vercel.app'
const PNG = (n = 0): Buffer => Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.from([n]), Buffer.alloc(30)])
const JPEG = (n = 0): Buffer => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, n]), Buffer.alloc(50, 3)])
const ROUTES: Record<string, (r: Request, env?: Record<string, string>) => Promise<Response>> = { upload: api.upload, inbox: api.inbox, file: api.file, board: api.board, thumb: api.thumb }

interface World {
  root: string
  board: Board
  store: ReturnType<typeof memoryStore>
  sync: CloudSync
  calls: string[]
  /** Stellt Fehler nach: true = Anfrage scheitert (offline) */
  breakIf: { fn: (method: string, path: string) => boolean }
  changed: number
  links: string[]
}

/** Fetch, das die Cloud-Funktionen direkt aufruft, wie Vercel es täte. */
function cloudFetch(w: Pick<World, 'calls' | 'breakIf'> & { store?: World['store'] }): CloudSyncDeps['fetch'] {
  return async (url, init = {}) => {
    const u = new URL(url)
    const method = init.method ?? 'GET'
    w.calls.push(`${method} ${u.pathname}${u.search}`)
    if (w.breakIf.fn(method, u.pathname)) throw new Error('offline')
    // Signierte Lese-Adresse des Stores (große Dateien): ohne Funktion dazwischen, gestreamt.
    if (u.pathname === '/_blob/get' && w.store) {
      const g = w.store.acceptGet(u.searchParams.get('token') ?? '')
      return g ? new Response(g.stream, { headers: { 'content-type': g.contentType, 'content-length': String(g.size) } }) : new Response('', { status: 404 })
    }
    const route = ROUTES[u.pathname.replace('/api/', '')]
    if (!route) return new Response('nicht gefunden', { status: 404 })
    return route(new Request(u, init), { BAXOS_KEY: KEY })
  }
}

function world(key: string | null = KEY): World {
  const root = mkdtempSync(join(tmpdir(), 'baxos-cloud-'))
  const store = memoryStore('http://blob.test')
  api.setStore(store)
  const board = new Board(root)
  const w = { root, board, store, calls: [] as string[], breakIf: { fn: () => false }, changed: 0, links: [] as string[] } as unknown as World
  w.sync = new CloudSync({ dir: join(root, 'cloud'), fetch: cloudFetch(w), board, key: () => key ?? undefined, onBoardChanged: () => w.changed++, onLinkAdded: (c) => w.links.push(c.url!) })
  w.sync.saveConfig({ url: URL_ })
  return w
}

/** Vom Handy: Upload-Adresse, Datei, Eintrag. */
async function phoneSends(w: World, name: string, data: Buffer | null, extra: Record<string, unknown> = {}): Promise<void> {
  const auth = { authorization: `Bearer ${KEY}`, 'content-type': 'application/json' }
  let file
  if (data) {
    const slot = (await (await api.upload(new Request(`${URL_}/api/upload`, { method: 'POST', headers: auth, body: JSON.stringify({ name, size: data.length }) }), { BAXOS_KEY: KEY })).json()) as { pathname: string; url: string }
    expect(w.store.acceptPut(new URL(slot.url).searchParams.get('token')!, data).status).toBe(200)
    file = { pathname: slot.pathname, name }
  }
  const r = await api.inbox(new Request(`${URL_}/api/inbox`, { method: 'POST', headers: auth, body: JSON.stringify({ ...extra, ...(file ? { file } : {}) }) }), { BAXOS_KEY: KEY })
  expect(r.status).toBe(201)
}

const cloudKeys = (w: World): string[] => [...w.store.blobs.keys()].filter((k) => k.startsWith('inbox/') && k !== api.STAMP_FILE)

afterEach(() => {
  vi.useRealTimers()
  api.setStore(null)
})

describe('Import in den Eingang', () => {
  it('Datei und Link landen im Eingang mit Quelle cloud, danach ist die Cloud leer', async () => {
    const w = world()
    await phoneSends(w, 'skizze.png', PNG(1), { title: 'Skizze', category: 'UI-Design', note: 'Vom Whiteboard' })
    await phoneSends(w, '', null, { link: 'https://dribbble.com/shots/1', category: 'Motion', note: 'Easing ansehen' })
    await w.sync.sync()
    const cards = w.board.cards()
    expect(cards).toHaveLength(2)
    const img = cards.find((c) => c.kind === 'image')!
    expect(img).toMatchObject({ title: 'Skizze', category: 'UI-Design', note: 'Vom Whiteboard', source: 'cloud', inbox: true, review: false })
    const link = cards.find((c) => c.kind === 'url')!
    expect(link).toMatchObject({ url: 'https://dribbble.com/shots/1', category: 'Motion', note: 'Easing ansehen', source: 'cloud', inbox: true })
    expect(w.links).toEqual(['https://dribbble.com/shots/1'])
    expect(cloudKeys(w)).toEqual([])
    expect(w.changed).toBe(1)
    const st = w.sync.status()
    expect(st.newInInbox).toBe(2)
    expect(st.lastSync).toBeTruthy()
    expect(st.lastError).toBeUndefined()
  })

  it('ohne Kategorie: Karte wartet auf Prüfung, Titel aus dem Dateinamen', async () => {
    const w = world()
    await phoneSends(w, 'mein_foto.png', PNG(2))
    await w.sync.sync()
    expect(w.board.cards()[0]).toMatchObject({ title: 'mein foto', category: 'Sonstiges', review: true, inbox: true })
  })

  it('Doppelungen: dieselbe Datei und derselbe Link ergeben je nur eine Karte', async () => {
    const w = world()
    await phoneSends(w, 'a.png', PNG(3))
    await phoneSends(w, 'b.png', PNG(3))
    await phoneSends(w, '', null, { link: 'https://x.com/a/status/9' })
    await w.sync.sync()
    await phoneSends(w, '', null, { link: 'https://x.com/a/status/9' })
    await w.sync.sync()
    expect(w.board.cards()).toHaveLength(2)
    expect(cloudKeys(w)).toEqual([])
    expect(w.links).toHaveLength(1)
  })

  it('scheitert das Löschen, wird beim nächsten Mal nur gelöscht, nicht noch einmal importiert', async () => {
    const w = world()
    await phoneSends(w, 'a.png', PNG(4))
    w.breakIf.fn = (m) => m === 'DELETE'
    await w.sync.sync()
    expect(w.board.cards()).toHaveLength(1)
    expect(cloudKeys(w)).toHaveLength(2)
    // Karte im Board archiviert: ohne Merker käme sie beim nächsten Abgleich zurück.
    w.board.remove(w.board.cards()[0].id)
    w.breakIf.fn = () => false
    w.calls.length = 0
    await w.sync.sync()
    expect(w.board.cards()).toHaveLength(0)
    expect(cloudKeys(w)).toEqual([])
    expect(w.calls.some((c) => c.startsWith('GET /api/file'))).toBe(false)
  })

  it('bricht der Download ab, bleibt der Eintrag in der Cloud für später', async () => {
    const w = world()
    await phoneSends(w, 'a.png', PNG(5))
    w.breakIf.fn = (m, p) => p === '/api/file'
    await w.sync.sync()
    expect(w.board.cards()).toHaveLength(0)
    expect(cloudKeys(w)).toHaveLength(2)
    w.breakIf.fn = () => false
    await w.sync.sync()
    expect(w.board.cards()).toHaveLength(1)
  })

  it('Unlesbares wird abgelehnt, gemeldet und in der Cloud gelöscht', async () => {
    const w = world()
    await phoneSends(w, 'kaputt.png', Buffer.from('kein bild'))
    await w.sync.sync()
    expect(w.board.cards()).toHaveLength(0)
    expect(w.sync.status().rejected[0]).toContain('kaputt.png')
    expect(cloudKeys(w)).toEqual([])
  })

  it('falscher Schlüssel: nichts importiert, verständlicher Fehler', async () => {
    const w = world('F'.repeat(43))
    await phoneSends(w, 'a.png', PNG(6))
    await w.sync.sync()
    expect(w.board.cards()).toHaveLength(0)
    expect(w.sync.status().lastError).toContain('Schlüssel passt nicht')
  })

  it('offline: Fehler im Status, kein Absturz', async () => {
    const w = world()
    w.breakIf.fn = () => true
    await w.sync.sync()
    expect(w.sync.status().lastError).toContain('nicht erreichbar')
  })

  it('wirft das Ablegen im Board, bleibt der Eintrag für später und der Fehler steht im Status', async () => {
    const w = world()
    await phoneSends(w, 'a.png', PNG(8))
    const spy = vi.spyOn(w.board, 'addFile').mockImplementation(() => {
      throw new Error('ENOSPC')
    })
    await expect(w.sync.sync()).resolves.toBeUndefined()
    expect(w.sync.status().lastError).toContain('nicht ins Board übernehmen')
    expect(cloudKeys(w)).toHaveLength(2)
    spy.mockRestore()
    await w.sync.sync()
    expect(w.board.cards()).toHaveLength(1)
    expect(w.sync.status().lastError).toBeUndefined()
  })

  it('sync() lehnt nie ab, auch wenn etwas Unerwartetes wirft', async () => {
    const w = world()
    await phoneSends(w, '', null, { link: 'https://example.com/x' })
    // Die Meldung an die Oberfläche wirft nach dem Import (außerhalb von importEntry).
    const sync = new CloudSync({ dir: join(w.root, 'cloud'), fetch: cloudFetch(w), board: w.board, key: () => KEY, onBoardChanged: () => {
      throw new Error('kaputt')
    } })
    await expect(sync.sync()).resolves.toBeUndefined()
    expect(sync.status().lastError).toContain('unerwartet')
  })

  it('ohne Einrichtung passiert nichts', async () => {
    const w = world(null)
    await w.sync.sync()
    expect(w.calls).toEqual([])
    expect(w.sync.status().configured).toBe(false)
  })

  it('läuft nie doppelt', async () => {
    const w = world()
    await phoneSends(w, 'a.png', PNG(7))
    await Promise.all([w.sync.sync(), w.sync.sync()])
    expect(w.calls.filter((c) => c === 'GET /api/inbox')).toHaveLength(1)
  })
})

describe('Automatischer Abgleich über den Änderungsmarker', () => {
  it('gleicht nur bei geändertem Marker ab, sonst nur eine kleine Abfrage', async () => {
    const w = world()
    await phoneSends(w, 'a.png', PNG(20), { category: 'Motion' })
    expect(await w.sync.checkStamp()).toBe('changed')
    expect(w.board.cards()).toHaveLength(1)
    expect(w.sync.status().arrived?.count).toBe(1)
    expect(w.sync.status().newInInbox).toBe(1)
    w.calls.length = 0
    expect(await w.sync.checkStamp()).toBe('same')
    expect(w.calls).toEqual(['GET /api/inbox?stamp=1'])
    await phoneSends(w, 'b.png', PNG(21))
    await phoneSends(w, 'c.png', PNG(22))
    expect(await w.sync.checkStamp()).toBe('changed')
    expect(w.board.cards()).toHaveLength(3)
    // Kurz nacheinander zählt als eine Lieferung (viele Dateien kommen über mehrere Abgleiche): 1 + 2.
    expect(w.sync.status().arrived?.count).toBe(3)
    expect(cloudKeys(w)).toEqual([])
  })

  it('ältere Cloud ohne Marker: einmal merken, Hinweis zum Neu-Ausrollen, danach keine Abfrage mehr', async () => {
    const w = world()
    const calls: string[] = []
    const old = new CloudSync({ dir: join(w.root, 'alt'), fetch: async (url) => (calls.push(url), new Response(JSON.stringify({ entries: [] }), { headers: { 'content-type': 'application/json' } })), board: w.board, key: () => KEY })
    old.saveConfig({ url: URL_ })
    expect(await old.checkStamp()).toBe('old')
    expect(old.status().outdated).toBe(true)
    expect(await old.checkStamp()).toBe('old')
    expect(calls).toHaveLength(1)
    old.saveConfig({ deployedAt: new Date().toISOString() })
    expect(old.status().outdated).toBeUndefined()
  })

  it('Netzfehler: Abstand verdoppelt sich bis 2 Minuten, danach wieder 20 s', async () => {
    const w = world()
    w.breakIf.fn = () => true
    expect(await w.sync.checkStamp()).toBe('error')
    let wait = STAMP_EVERY_MS
    const seen: number[] = []
    for (let i = 0; i < 5; i++) seen.push((wait = nextStampDelay(wait, 'error')))
    expect(seen).toEqual([40_000, 80_000, 120_000, STAMP_MAX_MS, STAMP_MAX_MS])
    expect(nextStampDelay(wait, 'same')).toBe(STAMP_EVERY_MS)
    expect(nextStampDelay(wait, 'changed')).toBe(STAMP_EVERY_MS)
  })

  it('falscher Schlüssel beim Marker: Fehler im Status', async () => {
    const w = world('F'.repeat(43))
    expect(await w.sync.checkStamp()).toBe('error')
    expect(w.sync.status().lastError).toContain('Schlüssel passt nicht')
  })

  it('ohne Einrichtung: kein Netz', async () => {
    const w = world(null)
    expect(await w.sync.checkStamp()).toBe('off')
    expect(w.calls).toEqual([])
  })
})

/** Wie die neue Seite: jede Datei hochladen, fertige Uploads gesammelt eintragen (bis 25 je Eintrag). */
async function phoneSendsBatch(w: World, files: [string, Buffer][], fields: Record<string, unknown> = {}, group = 25, title = ''): Promise<void> {
  const auth = { authorization: `Bearer ${KEY}`, 'content-type': 'application/json' }
  const up: { pathname: string; name: string; title?: string }[] = []
  for (const [i, [name, data]] of files.entries()) {
    const slot = (await (await api.upload(new Request(`${URL_}/api/upload`, { method: 'POST', headers: auth, body: JSON.stringify({ name, size: data.length }) }), { BAXOS_KEY: KEY })).json()) as { pathname: string; url: string }
    expect(w.store.acceptPut(new URL(slot.url).searchParams.get('token')!, data).status).toBe(200)
    up.push({ pathname: slot.pathname, name, ...(title ? { title: `${title} ${i + 1}` } : {}) })
  }
  for (let at = 0; at < up.length; at += group) {
    const r = await api.inbox(new Request(`${URL_}/api/inbox`, { method: 'POST', headers: auth, body: JSON.stringify({ ...fields, title: '', files: up.slice(at, at + group) }) }), { BAXOS_KEY: KEY })
    expect(r.status).toBe(201)
  }
}

const MP4 = (n: number): Buffer => Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypmp42'), Buffer.from([n]), Buffer.alloc(40, n)])

describe('Viele Dateien vom Handy', () => {
  it('120 Fotos und Videos in einer Auswahl: alle im Eingang, Titel aus dem Dateinamen, Cloud leer, Board füllt sich unterwegs', async () => {
    const w = world()
    const files: [string, Buffer][] = Array.from({ length: 120 }, (_, i) => (i % 12 === 11 ? [`clip_${i}.mp4`, MP4(i)] : [`IMG_${String(i).padStart(4, '0')}.png`, PNG(i)]))
    await phoneSendsBatch(w, files, { category: 'Motion', note: 'Dreh am Montag' })
    // Uhr läuft im Abgleich 300 ms je Abfrage: Zwischenmeldungen ans Board, nicht erst am Ende.
    let t = Date.now()
    const changed: number[] = []
    const sync = new CloudSync({ dir: join(w.root, 'cloud'), fetch: cloudFetch(w), board: w.board, key: () => KEY, now: () => (t += 300), onBoardChanged: () => changed.push(w.board.cards().length) })
    expect(await sync.checkStamp()).toBe('changed')
    const cards = w.board.cards()
    expect(cards).toHaveLength(120)
    expect(cards.filter((c) => c.kind === 'video')).toHaveLength(10)
    expect(cards.every((c) => c.source === 'cloud' && c.inbox && c.category === 'Motion' && c.note === 'Dreh am Montag')).toBe(true)
    expect(cards.map((c) => c.title)).toContain('IMG 0007')
    expect(cards.map((c) => c.title)).toContain('clip 11')
    expect(cloudKeys(w)).toEqual([])
    expect(sync.status()).toMatchObject({ newInInbox: 120, arrived: { count: 120 }, rejected: [] })
    expect(changed.length).toBeGreaterThan(2)
    expect(changed[0]).toBeLessThan(120)
    expect(changed.at(-1)).toBe(120)
    // Fünf Einträge, also fünf Löschungen, eine Liste.
    expect(w.calls.filter((c) => c.startsWith('DELETE'))).toHaveLength(5)
    expect(w.calls.filter((c) => c.startsWith('GET /api/inbox') && !c.includes('stamp'))).toHaveLength(1)
  })

  it('gemeinsamer Titel wird durchnummeriert', async () => {
    const w = world()
    await phoneSendsBatch(w, [1, 2, 3].map((i): [string, Buffer] => [`a${i}.png`, PNG(40 + i)]), {}, 25, 'Moodboard')
    await w.sync.sync()
    expect(w.board.cards().map((c) => c.title).sort()).toEqual(['Moodboard 1', 'Moodboard 2', 'Moodboard 3'])
  })

  it('mehr als eine Seite wartet (650 Einträge): ein Abgleich holt alle', async () => {
    const w = world()
    let t = Date.now() - 700_000
    for (let i = 0; i < 650; i++) {
      const id = `${(t += 1000).toString(36)}-${i.toString(16).padStart(16, '0')}`
      await w.store.put(`inbox/entries/${id}.json`, Buffer.from(JSON.stringify({ id, createdAt: '', title: '', category: 'Coding', note: '', link: `https://ref.example/${i}` })), 'application/json', false)
    }
    await w.sync.sync()
    expect(w.board.cards()).toHaveLength(650)
    expect(cloudKeys(w)).toEqual([])
    expect(w.calls.filter((c) => c.startsWith('GET /api/inbox?after='))).toHaveLength(2)
    expect(w.sync.status().lastError).toBeUndefined()
  }, 60_000)

  it('scheitert eine Datei eines gesammelten Eintrags, kommt nur sie beim nächsten Mal, der Eintrag bleibt bis dahin', async () => {
    const w = world()
    await phoneSendsBatch(w, [0, 1, 2, 3, 4].map((i): [string, Buffer] => [`f${i}.png`, PNG(60 + i)]))
    w.breakIf.fn = (_m, p) => p === '/api/file' && w.calls.at(-1)!.includes('n=2')
    await w.sync.sync()
    expect(w.board.cards()).toHaveLength(4)
    expect(cloudKeys(w)).toHaveLength(6)
    w.breakIf.fn = () => false
    // Karte aus der Gruppe inzwischen weggeräumt: sie kommt nicht wieder.
    w.board.remove(w.board.cards().find((c) => c.title === 'f0')!.id)
    w.calls.length = 0
    await w.sync.sync()
    expect(w.calls.filter((c) => c.startsWith('GET /api/file'))).toEqual([expect.stringContaining('n=2')])
    expect(w.board.cards().map((c) => c.title).sort()).toEqual(['f1', 'f2', 'f3', 'f4'])
    expect(cloudKeys(w)).toEqual([])
  })

  it('viele Ablehnungen: fünf Zeilen, der Rest als Zahl', async () => {
    const w = world()
    await phoneSendsBatch(w, Array.from({ length: 7 }, (_, i): [string, Buffer] => [`kaputt${i}.png`, Buffer.from(`kein bild ${i}`)]))
    await w.sync.sync()
    const r = w.sync.status().rejected
    expect(r).toHaveLength(5)
    expect(r[0]).toContain('kaputt0.png')
    expect(r[4]).toBe('Dazu 3 weitere.')
    expect(rejectedSummary(['a', 'b'])).toEqual(['a', 'b'])
    expect(cloudKeys(w)).toEqual([])
  })

  it('Lieferung über mehrere Abgleiche zählt zusammen, eine spätere neu', async () => {
    const w = world()
    let t = Date.now()
    const sync = new CloudSync({ dir: join(w.root, 'cloud'), fetch: cloudFetch(w), board: w.board, key: () => KEY, now: () => t })
    await phoneSendsBatch(w, [['a.png', PNG(80)]])
    await sync.sync()
    t += 30_000
    await phoneSendsBatch(w, [['b.png', PNG(81)], ['c.png', PNG(82)]])
    await sync.sync()
    expect(sync.status().arrived?.count).toBe(3)
    t += ARRIVAL_WINDOW_MS + 1
    await phoneSendsBatch(w, [['d.png', PNG(83)]])
    await sync.sync()
    expect(sync.status().arrived?.count).toBe(1)
  })
})

describe('Große Videos', () => {
  it('300 MB: Multipart vom Handy, BaxOS lädt direkt vom Store gestreamt auf die Platte, nie ganz im Speicher', async () => {
    const w = world()
    const size = 300 * 1024 * 1024
    const auth = { authorization: `Bearer ${KEY}`, 'content-type': 'application/json' }
    const slot = (await (await api.upload(new Request(`${URL_}/api/upload`, { method: 'POST', headers: auth, body: JSON.stringify({ name: 'gross.mp4', size }) }), { BAXOS_KEY: KEY })).json()) as { pathname: string; multipart: { url: string; partSize: number } }
    expect(slot.multipart).toBeTruthy()
    const token = new URL(slot.multipart.url).searchParams.get('token')!
    const { key, uploadId } = w.store.acceptMpu(token, { 'x-mpu-action': 'create' }, Buffer.alloc(0)).body as { key: string; uploadId: string }
    const ids = { 'x-mpu-upload-id': uploadId, 'x-mpu-key': encodeURIComponent(key) }
    const hash = createHash('sha256')
    const parts: { etag: string; partNumber: number }[] = []
    for (let at = 0, n = 1; at < size; at += slot.multipart.partSize, n++) {
      const part = Buffer.alloc(Math.min(slot.multipart.partSize, size - at), n)
      if (at === 0) Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypmp42')]).copy(part)
      hash.update(part)
      const r = w.store.acceptMpu(token, { ...ids, 'x-mpu-action': 'upload', 'x-mpu-part-number': String(n) }, part)
      parts.push({ etag: (r.body as { etag: string }).etag, partNumber: n })
    }
    expect(w.store.acceptMpu(token, { ...ids, 'x-mpu-action': 'complete' }, Buffer.from(JSON.stringify(parts))).status).toBe(200)
    const sha = hash.digest('hex')
    const r = await api.inbox(new Request(`${URL_}/api/inbox`, { method: 'POST', headers: auth, body: JSON.stringify({ title: 'Großes Video', category: 'Motion', file: { pathname: slot.pathname, name: 'gross.mp4' } }) }), { BAXOS_KEY: KEY })
    expect(r.status).toBe(201)
    expect(size).toBeGreaterThan(DIRECT_FROM)

    const whole = vi.spyOn(w.board, 'addFile')
    const before = process.memoryUsage().arrayBuffers
    let peak = before
    const probe = setInterval(() => (peak = Math.max(peak, process.memoryUsage().arrayBuffers)), 5)
    expect(await w.sync.checkStamp()).toBe('changed')
    clearInterval(probe)
    peak = Math.max(peak, process.memoryUsage().arrayBuffers)

    const card = w.board.cards()[0]
    expect(card).toMatchObject({ kind: 'video', title: 'Großes Video', category: 'Motion', source: 'cloud', inbox: true, size })
    expect(whole).not.toHaveBeenCalled()
    expect(w.calls.some((c) => c.includes('/api/file?') && c.includes('direct=1'))).toBe(true)
    expect(w.calls.some((c) => c.startsWith('GET /_blob/get'))).toBe(true)
    const asset = join(w.board.assets, card.asset!)
    expect(statSync(asset).size).toBe(size)
    expect(card.asset).toBe(`${sha.slice(0, 16)}.mp4`)
    const check = createHash('sha256')
    for await (const c of createReadStream(asset)) check.update(c as Buffer)
    expect(check.digest('hex')).toBe(sha)
    // Kein halbes Video im Temp-Ordner, kein Video ganz im Speicher (Puffer wachsen um weit weniger als 300 MB).
    expect(readdirSync(join(w.root, 'cloud', 'tmp'))).toEqual([])
    expect(peak - before).toBeLessThan(100 * 1024 * 1024)
    expect(cloudKeys(w)).toEqual([])
    rmSync(w.root, { recursive: true, force: true })
  }, 60_000)
})

describe('Trennen', () => {
  it('wipe leert den Auszug in der Cloud und räumt alle Vorschaubilder ab', async () => {
    const w = world()
    await w.store.put('board/board.json', Buffer.from(JSON.stringify({ cards: [{ id: 'a' }] })), 'application/json', true)
    await w.store.put(`thumbs/${'a'.repeat(32)}.jpg`, JPEG(1), 'image/jpeg', true)
    expect(await w.sync.wipe()).toBe(true)
    expect(w.calls).toContain('PUT /api/board?prune=1')
    expect(JSON.parse(w.store.blobs.get('board/board.json')!.data.toString()).cards).toEqual([])
    expect([...w.store.blobs.keys()].some((k) => k.startsWith('thumbs/'))).toBe(false)
    w.breakIf.fn = () => true
    expect(await w.sync.wipe()).toBe(false)
    expect(await world(null).sync.wipe()).toBe(true)
  })
})

describe('Board-Auszug', () => {
  function seeded(): World {
    const w = world()
    const img = w.board.addImage('a.png', PNG(10), 'drop', { category: 'Motion' })!
    w.board.triage([img.id], 'keep')
    w.board.update(img.id, { note: 'n'.repeat(900), tags: ['bewegung'] })
    const text = w.board.addText('Ton', 'Sehr geheimer langer Text', 'chat', { category: 'Content' })
    // MEDIEN: Ergebnisse der Teams gehen nicht aufs Handy, außer Thomas hat sie als Referenz gemerkt.
    w.board.addText('Ergebnis', 'Vom Team', 'agent', { category: 'Content' })
    const gemerkt = w.board.addText('Gemerkt', 'Vom Team, gemerkt', 'agent', { category: 'Content' })
    w.board.update(gemerkt.id, { referenz: true })
    const gone = w.board.addUrl('https://archiv.de/x', 'agent')!
    w.board.remove(gone.id)
    w.board.addUrl('https://eingang.de/x', 'url')
    void text
    return w
  }

  it('ohne Archiv, ohne Eingang, ohne Medien der Teams, ohne Originale und Volltext, Notiz gekürzt', () => {
    const w = seeded()
    const { cards, needs } = w.sync.excerpt()
    expect(cards.map((c) => c.title).sort()).toEqual(['Gemerkt', 'Ton', 'a'])
    const img = cards.find((c) => c.kind === 'image')!
    expect(img.note).toHaveLength(300)
    expect(JSON.stringify(cards)).not.toContain('Sehr geheimer')
    expect(JSON.stringify(cards)).not.toMatch(/"(asset|text|source)":/)
    expect(needs).toEqual([w.board.cards().find((c) => c.kind === 'image')!.asset])
  })

  it('Vorschaubild nach Inhalt benannt, nur JPEG bis 400 KB, Kaputtes wird gemerkt', () => {
    const w = seeded()
    const asset = w.sync.excerpt().needs[0]
    expect(w.sync.thumbSource('../board.json')).toBeNull()
    expect(w.sync.thumbSource(asset)?.length).toBe(PNG(10).length)
    w.sync.putThumb(asset, PNG(1))
    expect(w.sync.excerpt().needs).toEqual([])
    expect(w.sync.excerpt().cards.find((c) => c.kind === 'image')!.thumb).toBeUndefined()
  })

  it('lädt neue Vorschaubilder und den JSON hoch, ohne Änderung kein zweites Mal', async () => {
    const w = seeded()
    const asset = w.sync.excerpt().needs[0]
    w.sync.putThumb(asset, JPEG(1))
    const h = createHash('sha256').update(JPEG(1)).digest('hex').slice(0, 32)
    await w.sync.pushBoard()
    expect(w.store.blobs.has(`thumbs/${h}.jpg`)).toBe(true)
    const saved = JSON.parse(w.store.blobs.get('board/board.json')!.data.toString()) as { cards: { thumb?: string; title: string }[] }
    expect(saved.cards.find((c) => c.title === 'a')!.thumb).toBe(h)
    expect(w.sync.status().boardAt).toBeTruthy()
    w.calls.length = 0
    await w.sync.pushBoard()
    expect(w.calls).toEqual([])
    // Neue Karte: nur der JSON geht hoch, das Vorschaubild liegt schon dort.
    const t = w.board.addText('Neu', 'x', 'chat', { category: 'Coding' })
    void t
    await w.sync.pushBoard()
    expect(w.calls.filter((c) => c.startsWith('PUT /api/thumb'))).toEqual([])
    expect(w.calls.filter((c) => c.startsWith('PUT /api/board'))).toHaveLength(1)
    // MEDIEN: Ein neues Ergebnis eines Teams ändert den Auszug nicht, also kein Upload.
    w.calls.length = 0
    w.board.addText('Ergebnis', 'x', 'agent', { category: 'Coding' })
    await w.sync.pushBoard()
    expect(w.calls).toEqual([])
  })

  it('Drosselung: viele Änderungen ergeben einen Upload, danach frühestens nach 30 s', async () => {
    vi.useFakeTimers()
    const w = seeded()
    const pushes = (): number => w.calls.filter((c) => c.startsWith('PUT /api/board')).length
    for (let i = 0; i < 5; i++) {
      w.board.addText(`T${i}`, 'x', 'chat', { category: 'Coding' })
      w.sync.boardChanged()
    }
    await vi.advanceTimersByTimeAsync(BOARD_DEBOUNCE_MS - 1)
    expect(pushes()).toBe(0)
    await vi.advanceTimersByTimeAsync(1)
    expect(pushes()).toBe(1)
    w.board.addText('später', 'x', 'chat', { category: 'Coding' })
    w.sync.boardChanged()
    await vi.advanceTimersByTimeAsync(BOARD_GAP_MS - 1000)
    expect(pushes()).toBe(1)
    await vi.advanceTimersByTimeAsync(1000)
    expect(pushes()).toBe(2)
  })
})

describe('Einrichtung über Vercel (nachgebaute API)', () => {
  const TOKEN = 'vercel_token_1234567890abc'
  function vercel(opts: { failDeploy?: boolean; storeExists?: boolean; storeError?: string; noStores?: boolean } = {}) {
    const calls: { method: string; path: string; body?: Record<string, unknown> }[] = []
    let env = ''
    let deployed = ''
    const fetch = async (url: string, init: RequestInit = {}): Promise<Response> => {
      const u = new URL(url)
      const method = init.method ?? 'GET'
      const body = init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined
      if (u.host === 'baxos-cloud.vercel.app') {
        const ok = (init.headers as Record<string, string>).Authorization === `Bearer ${deployed}`
        return new Response(JSON.stringify({ entries: [] }), { status: ok ? 200 : 401 })
      }
      calls.push({ method, path: u.pathname, body })
      expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${TOKEN}`)
      const j = (b: unknown, status = 200): Response => new Response(JSON.stringify(b), { status })
      const key = `${method} ${u.pathname}`
      if (key === 'GET /v2/user') return j({ user: {} })
      if (key === `GET /v9/projects/${CLOUD_PROJECT}`) return j({ error: { code: 'not_found' } }, 404)
      if (key === 'POST /v11/projects') return j({ id: 'prj_1' })
      if (key === 'GET /v9/projects/prj_1') return j({ id: 'prj_1' })
      if (key === 'POST /v1/storage/stores/blob' && opts.storeError) return j({ error: { message: opts.storeError } }, 400)
      if (key === 'GET /v1/storage/stores' && opts.noStores) return j({ stores: [] })
      if (key === 'POST /v1/storage/stores/blob') return opts.storeExists ? j({ error: { message: 'exists' } }, 409) : j({ store: { id: 'store_1' } })
      if (key === 'GET /v1/storage/stores') return j({ stores: [{ id: 'store_alt', name: CLOUD_PROJECT, type: 'blob' }] })
      if (key === 'POST /v1/storage/stores/store_1/connections' || key === 'POST /v1/storage/stores/store_alt/connections') return j({})
      if (key === 'POST /v10/projects/prj_1/env') {
        env = String(body!.value)
        return j({ created: {} }, 201)
      }
      if (key === 'POST /v13/deployments') {
        if (opts.failDeploy) return j({ id: 'dpl_1', readyState: 'ERROR' })
        deployed = env
        return j({ id: 'dpl_1', readyState: 'BUILDING' })
      }
      if (key === 'GET /v13/deployments/dpl_1') return j({ id: 'dpl_1', readyState: 'READY', url: 'baxos-cloud-abc123.vercel.app', alias: ['baxos-cloud-git-x.vercel.app', 'baxos-cloud.vercel.app'] })
      return j({ error: { message: `unbekannt ${key}` } }, 400)
    }
    const root = mkdtempSync(join(tmpdir(), 'baxos-vercel-'))
    const saved: Record<string, string> = { VERCEL_TOKEN: TOKEN }
    const sync = new CloudSync({ dir: join(root, 'cloud'), fetch: fetch as CloudSyncDeps['fetch'], board: new Board(root), key: () => saved.CLOUD_INBOX_TOKEN })
    const files = [
      { file: 'api/inbox.js', data: Buffer.from('x') },
      { file: 'public/index.html', data: Buffer.from('<!doctype html>') }
    ]
    const steps: string[] = []
    const v = new VercelCloud({ fetch, sync, token: () => saved.VERCEL_TOKEN, key: () => saved.CLOUD_INBOX_TOKEN, setKey: (k) => ((saved.CLOUD_INBOX_TOKEN = k), ''), files: () => files, sleep: async () => {}, onStep: (s) => s && steps.push(s) })
    /** Dieselbe Cloud mit anderen Programmdateien, wie nach einem Update von BaxOS. */
    const updated = (next: { file: string; data: Buffer }[], token: () => string | undefined = () => saved.VERCEL_TOKEN): VercelCloud =>
      new VercelCloud({ fetch, sync, token, key: () => saved.CLOUD_INBOX_TOKEN, setKey: (k) => ((saved.CLOUD_INBOX_TOKEN = k), ''), files: () => next, sleep: async () => {} })
    return { v, sync, calls, saved, steps, env: () => env, files, updated }
  }

  it('legt Projekt, privaten Store samt Verbindung, Schlüssel und Deployment an', async () => {
    const t = vercel()
    expect(await t.v.setup()).toBe('')
    const paths = t.calls.map((c) => `${c.method} ${c.path}`)
    expect(paths).toEqual(['GET /v2/user', `GET /v9/projects/${CLOUD_PROJECT}`, 'POST /v11/projects', 'POST /v1/storage/stores/blob', 'POST /v1/storage/stores/store_1/connections', 'POST /v10/projects/prj_1/env', 'POST /v13/deployments', 'GET /v13/deployments/dpl_1'])
    expect(t.calls[3].body).toMatchObject({ access: 'private' })
    expect(t.calls[4].body).toMatchObject({ projectId: 'prj_1', type: 'integration' })
    expect(t.calls[5].body).toMatchObject({ key: 'BAXOS_KEY', type: 'sensitive' })
    const dep = t.calls[6].body as { files: { file: string; encoding: string }[]; target: string; projectSettings: { outputDirectory: string } }
    expect(dep.target).toBe('production')
    expect(dep.files.map((f) => f.file)).toEqual(['api/inbox.js', 'public/index.html'])
    expect(dep.projectSettings.outputDirectory).toBe('public')
    expect(t.saved.CLOUD_INBOX_TOKEN).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(t.env()).toBe(t.saved.CLOUD_INBOX_TOKEN)
    expect(t.sync.config()).toMatchObject({ url: 'https://baxos-cloud.vercel.app', projectId: 'prj_1', storeId: 'store_1', storeConnected: true })
    expect(t.steps).toContain('Speicher anlegen')
    expect(t.v.status()).toEqual({})
  })

  it('setzt nach einem Abbruch fort und nimmt einen vorhandenen Store gleichen Namens', async () => {
    const t = vercel({ storeExists: true })
    expect(await t.v.setup()).toBe('')
    expect(t.sync.config().storeId).toBe('store_alt')
    t.calls.length = 0
    expect(await t.v.setup()).toBe('')
    // Zweiter Lauf: kein neues Projekt, kein neuer Store, derselbe Schlüssel.
    expect(t.calls.some((c) => c.path === '/v11/projects' || c.path === '/v1/storage/stores/blob')).toBe(false)
  })

  it('Fehler beim Bauen: verständliche Meldung, das Token steht nirgends', async () => {
    const t = vercel({ failDeploy: true })
    const err = await t.v.setup()
    expect(err).toContain('nicht bauen')
    expect(err).not.toContain(TOKEN)
    expect(t.v.status().setupError).toBe(err)
  })

  it('Schlüssel erneuern: neuer Schlüssel gilt erst nach dem Ausrollen', async () => {
    const t = vercel()
    await t.v.setup()
    const old = t.saved.CLOUD_INBOX_TOKEN
    expect(await t.v.rotate()).toBe('')
    expect(t.saved.CLOUD_INBOX_TOKEN).not.toBe(old)
    expect(t.env()).toBe(t.saved.CLOUD_INBOX_TOKEN)
  })

  it('Store-Anlage scheitert ohne gleichnamigen Store: Vercels Begründung, ohne Token', async () => {
    const t = vercel({ storeError: `Blob store limit reached for vercel_token_1234567890abc.`, noStores: true })
    const err = await t.v.setup()
    expect(err).toBe('Vercel hat keinen Speicher angelegt: Blob store limit reached for ***.')
    expect(err).not.toContain(TOKEN)
    expect(vercelReason(42, [])).toBe('')
  })

  it('Trennen mit Token: Auszug geleert, BAXOS_KEY zufällig, neu ausgerollt, alter Schlüssel kommt nicht mehr hinein', async () => {
    const t = vercel()
    await t.v.setup()
    const old = t.saved.CLOUD_INBOX_TOKEN
    const order: string[] = []
    const wipe = vi.fn(async () => (order.push('wipe'), true))
    const reset = vi.fn(() => order.push('reset'))
    const forget = vi.fn(() => order.push('forget'))
    t.calls.length = 0
    const note = await disconnect({ sync: { wipe, reset }, vercel: { lockOut: () => (order.push('lock'), t.v.lockOut()) }, hasToken: () => true, forget })
    expect(note).toBe('')
    expect(order).toEqual(['wipe', 'lock', 'forget', 'reset'])
    expect(t.calls.map((c) => `${c.method} ${c.path}`)).toEqual(['POST /v10/projects/prj_1/env', 'POST /v13/deployments', 'GET /v13/deployments/dpl_1'])
    expect(t.env()).not.toBe(old)
    expect(t.env()).toMatch(/^[A-Za-z0-9_-]{43}$/)
    // Der lokale Schlüssel bleibt der alte: niemand kennt den neuen.
    expect(t.saved.CLOUD_INBOX_TOKEN).toBe(old)
  })

  it('Trennen ohne Token oder mit Fehler: klarer Hinweis, dass Geräte weiter hineinkommen', async () => {
    const sync = { wipe: vi.fn(async () => true), reset: vi.fn() }
    const forget = vi.fn()
    expect(await disconnect({ sync, vercel: { lockOut: vi.fn() }, hasToken: () => false, forget })).toBe(DISCONNECT_OPEN)
    expect(DISCONNECT_OPEN).toBe('Gekoppelte Geräte haben weiter Zugriff, bis du das Projekt bei Vercel löschst.')
    expect(forget).toHaveBeenCalled()
    expect(sync.reset).toHaveBeenCalled()
    const failed = await disconnect({ sync: { wipe: async () => false, reset: () => {} }, vercel: { lockOut: async () => 'Vercel lehnt das Token ab.' }, hasToken: () => true, forget })
    expect(failed).toContain('Board-Auszug')
    expect(failed).toContain(DISCONNECT_OPEN)
  })

  it('nach einem Update von BaxOS: veraltete Seite erkannt, einmal von selbst neu ausgerollt', async () => {
    const t = vercel()
    expect(await t.v.setup()).toBe('')
    expect(t.sync.config().deployedHash).toBe(cloudHash(t.files))
    expect(t.v.stale()).toBe(false)
    expect(t.v.autoUpdate()).toBeNull()
    // Neue Programmdateien (andere app.js): die Cloud ist veraltet.
    const next = [...t.files, { file: 'public/app.js', data: Buffer.from('neu') }]
    const v2 = t.updated(next)
    expect(v2.stale()).toBe(true)
    expect(v2.status().stale).toBe(true)
    t.calls.length = 0
    expect(await v2.autoUpdate()).toBe('')
    expect(t.calls.map((c) => `${c.method} ${c.path}`)).toEqual(['POST /v13/deployments', 'GET /v13/deployments/dpl_1'])
    expect((t.calls[0].body as { files: { file: string }[] }).files.map((f) => f.file)).toContain('public/app.js')
    expect(v2.stale()).toBe(false)
    expect(v2.status().stale).toBeUndefined()
    expect(t.sync.config().deployedHash).toBe(cloudHash(next))
    // Gleiche Fassung: kein zweites Ausrollen.
    expect(v2.autoUpdate()).toBeNull()
  })

  it('veraltete Seite ohne Token oder nach Fehlschlag: Hinweis bleibt, kein Ausrollen in Schleife', async () => {
    const opts: { failDeploy?: boolean } = {}
    const t = vercel(opts)
    await t.v.setup()
    // Einrichtung aus einer Fassung vor der Prüfsumme: zählt als veraltet.
    t.sync.saveConfig({ deployedHash: undefined })
    expect(t.v.stale()).toBe(true)
    const noToken = t.updated(t.files, () => undefined)
    expect(noToken.autoUpdate()).toBeNull()
    expect(noToken.status().stale).toBe(true)
    opts.failDeploy = true
    const v2 = t.updated(t.files)
    expect(await v2.autoUpdate()).toContain('nicht bauen')
    expect(v2.stale()).toBe(true)
    t.calls.length = 0
    expect(v2.autoUpdate()).toBeNull()
    expect(t.calls).toEqual([])
    // Von Hand geht es weiter.
    opts.failDeploy = false
    expect(await v2.redeploy()).toBe('')
    expect(v2.stale()).toBe(false)
  })

  it('Fassung hängt an Namen und Inhalt, nicht an der Reihenfolge', () => {
    const a = [{ file: 'a.js', data: Buffer.from('1') }, { file: 'b.js', data: Buffer.from('2') }]
    expect(cloudHash(a)).toBe(cloudHash([...a].reverse()))
    expect(cloudHash(a)).not.toBe(cloudHash([{ file: 'a.js', data: Buffer.from('12') }, { file: 'b.js', data: Buffer.from('') }]))
    expect(cloudHash(cloudFiles(join(__dirname, '..', 'cloud')))).toMatch(/^[a-f0-9]{16}$/)
  })

  it('wählt die kurze Produktionsadresse', () => {
    expect(pickAlias(['baxos-cloud-thomas.vercel.app', 'baxos-cloud-git-main-thomas.vercel.app'])).toBe('https://baxos-cloud-thomas.vercel.app')
    expect(pickAlias(['x.vercel.app', 'baxos-cloud.vercel.app'])).toBe('https://baxos-cloud.vercel.app')
    expect(pickAlias(['böse/../'])).toBeUndefined()
    expect(pickAlias(undefined)).toBeUndefined()
  })
})

describe('Dateien fürs Ausrollen', () => {
  it('ohne Probelauf und Typdateien, alle Pfade passen ins Code-Paket', () => {
    const dir = join(__dirname, '..', 'cloud')
    const files = cloudFiles(dir).map((f) => f.file)
    expect(files).toContain('public/index.html')
    expect(files).toContain('public/sw.js')
    expect(files).toContain('api/inbox.js')
    expect(files).toContain('package.json')
    expect(files.some((f) => f.startsWith('dev/') || f.endsWith('.d.ts'))).toBe(false)
    for (const f of files) expect(safePath(`resources/cloud/${f}`), f).toBe(true)
  })
  it('liest nur Dateien, keine Ordner wie node_modules', () => {
    const dir = mkdtempSync(join(tmpdir(), 'baxos-cloudfiles-'))
    mkdirSync(join(dir, 'node_modules', 'x'), { recursive: true })
    writeFileSync(join(dir, 'node_modules', 'x', 'a.js'), '')
    writeFileSync(join(dir, 'vercel.json'), '{}')
    expect(cloudFiles(dir).map((f) => f.file)).toEqual(['vercel.json'])
  })
})

describe('QR-Code für den Kopplungs-Link', () => {
  it('wählt die kleinste Version und setzt die Suchmuster', () => {
    const m = qrMatrix(`${URL_}/#k=${KEY}`)
    expect(m.length).toBe(37) // Version 5
    for (const [x, y] of [
      [0, 0],
      [m.length - 7, 0],
      [0, m.length - 7]
    ]) {
      expect(m[y][x] && m[y][x + 6] && m[y + 6][x] && m[y + 6][x + 6] && m[y + 3][x + 3]).toBe(true)
      expect(m[y + 1][x + 1]).toBe(false)
    }
    expect(qrMatrix('a').length).toBe(21)
    expect(() => qrMatrix('x'.repeat(300))).toThrow()
  })
})

beforeEach(() => vi.useRealTimers())
