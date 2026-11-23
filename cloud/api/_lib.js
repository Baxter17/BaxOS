// Gemeinsamer Teil der Cloud-Funktionen (Vercel, Node). Dateien mit „_“ am Anfang werden keine eigene Funktion.
// Der Speicher kommt über eine Schnittstelle: auf Vercel @vercel/blob (privater Store), in Tests eine Attrappe.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

export const CATEGORIES = ['UI-Design', 'Content', 'Marketing', 'Motion', 'Coding', 'Sonstiges']

const MB = 1024 * 1024
/** Grenzen wie im Board von BaxOS (src/main/media.ts): Bilder 50 MB, Videos 2 GB. */
export const LIMITS = { image: 50 * MB, video: 2048 * MB, thumb: 400 * 1024, board: 4 * MB, entry: 16 * 1024, cards: 3000, entries: 300 }

/**
 * Ab dieser Größe lädt das Handy in Teilen hoch (Multipart, wie von Vercel ab 100 MB empfohlen): jeder Teil einzeln
 * wiederholbar, das Handy liest immer nur einen Teil (File.slice). Jeder Teil kostet eine Advanced Operation,
 * daher 16 MB statt der 8 MB des SDK: ein Video mit 2 GB braucht 128 Teile plus Anlegen und Abschluss.
 */
export const MULTIPART_FROM = 100 * MB
export const PART_SIZE = 16 * MB

const IMAGE_EXT = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' }
const VIDEO_EXT = { mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime' }

const ENTRY_DIR = 'inbox/entries/'
const FILE_DIR = 'inbox/files/'
const THUMB_DIR = 'thumbs/'
const BOARD_FILE = 'board/board.json'
/** Änderungsmarker: wird bei jedem neuen Eintrag überschrieben, BaxOS fragt nur ihn alle 20 s ab. */
export const STAMP_FILE = 'inbox/stamp.json'
const ID = /^[a-z0-9]{6,14}-[a-f0-9]{16}$/
const HASH = /^[a-f0-9]{32}$/

let override = null
/** Nur für Tests und den lokalen Probelauf: Speicher-Attrappe statt @vercel/blob. */
export function setStore(store) {
  override = store
}
async function store() {
  if (override) return override
  const m = await import('./_blob.js')
  return m.blobStore
}

const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers } })
const fail = (status, message) => json(status, { error: message })

/** Vergleich in konstanter Zeit: beide Seiten erst hashen, dann sind die Längen gleich. */
export function sameKey(given, expected) {
  if (typeof given !== 'string' || typeof expected !== 'string' || !expected) return false
  const a = createHash('sha256').update(given).digest()
  const b = createHash('sha256').update(expected).digest()
  return timingSafeEqual(a, b) && given.length === expected.length
}

/** Prüft den Bearer-Schlüssel. Gibt eine Fehlerantwort zurück oder null. */
export function guard(request, env = process.env) {
  const expected = env.BAXOS_KEY
  if (!expected || expected.length < 32) return fail(503, 'Die Cloud ist noch nicht eingerichtet.')
  const h = request.headers.get('authorization') ?? ''
  const m = /^Bearer\s+(\S+)$/i.exec(h)
  if (!m || !sameKey(m[1], expected)) return fail(401, 'Schlüssel fehlt oder passt nicht.')
  return null
}

const clip = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '')

/** Art und Inhaltstyp aus Dateiname und angegebenem Typ. Fremdes wird abgelehnt. */
export function fileKind(name, type) {
  const ext = String(name ?? '').split('.').pop()?.toLowerCase() ?? ''
  if (IMAGE_EXT[ext]) return { kind: 'image', contentType: IMAGE_EXT[ext], max: LIMITS.image }
  if (VIDEO_EXT[ext]) return { kind: 'video', contentType: VIDEO_EXT[ext], max: LIMITS.video }
  // Kamera-Aufnahmen ohne Endung: nur über den Typ
  if (typeof type === 'string') {
    const byType = Object.entries({ ...IMAGE_EXT, ...VIDEO_EXT }).find(([, t]) => t === type)
    if (byType) return fileKind(`x.${byType[0]}`)
  }
  return null
}

/** Dateiname für den Pfad: nur harmlose Zeichen, Endung bleibt. */
export function safeName(name) {
  const base = String(name ?? 'datei')
    .normalize('NFKD')
    .replace(/[^\w.\-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+/, '')
    .slice(-80)
  return base || 'datei'
}

/**
 * Dateiname für den Upload: die Endung kommt immer aus dem Inhaltstyp. Sonst bekäme etwa „foto.heic“ mit Typ
 * image/jpeg zwar eine Upload-Adresse, beim Eintragen (fileKind nach Endung) hieße es dann „nicht angekommen“.
 */
export function uploadName(name, contentType) {
  const exts = Object.entries({ ...IMAGE_EXT, ...VIDEO_EXT }).filter(([, t]) => t === contentType).map(([e]) => e)
  if (!exts.length) return safeName(name)
  const base = safeName(name)
  const m = /^(.*)\.([a-z0-9]{1,8})$/i.exec(base)
  if (m && exts.includes(m[2].toLowerCase())) return base
  const stem = (m ? m[1] : base).slice(0, 74) || 'datei'
  return `${stem}.${exts[0]}`
}

const newId = () => `${Date.now().toString(36)}-${randomBytes(8).toString('hex')}`

async function readJson(request, max) {
  const len = Number(request.headers.get('content-length') ?? 0)
  if (len > max) return { error: fail(413, 'Zu groß.') }
  const text = await request.text()
  if (text.length > max) return { error: fail(413, 'Zu groß.') }
  try {
    return { value: JSON.parse(text) }
  } catch {
    return { error: fail(400, 'Kein gültiges JSON.') }
  }
}

async function readBytes(request, max) {
  const len = Number(request.headers.get('content-length') ?? 0)
  if (len > max) return null
  const buf = Buffer.from(await request.arrayBuffer())
  return buf.length > max ? null : buf
}

/** Eintrag aus der Liste für BaxOS: nur bekannte Felder. */
function cleanEntry(e) {
  if (!e || typeof e !== 'object' || !ID.test(e.id)) return null
  const out = { id: e.id, createdAt: clip(e.createdAt, 40), title: clip(e.title, 120), category: CATEGORIES.includes(e.category) ? e.category : '', note: clip(e.note, 2000) }
  if (typeof e.link === 'string' && e.link) out.link = e.link
  if (e.file && typeof e.file === 'object') out.file = { name: clip(e.file.name, 120), size: Number(e.file.size) || 0, contentType: clip(e.file.contentType, 60) }
  return out
}

async function readEntry(s, id) {
  if (!ID.test(id ?? '')) return null
  const r = await s.get(`${ENTRY_DIR}${id}.json`)
  if (!r) return null
  try {
    return JSON.parse(Buffer.from(await new Response(r.stream).arrayBuffer()).toString('utf8'))
  } catch {
    return null
  }
}

/**
 * Änderungsmarker schreiben. Scheitert das, ist der Eintrag trotzdem gespeichert: BaxOS holt ihn dann mit dem
 * Vollabgleich (alle 10 Minuten) ab.
 */
async function writeStamp(s, id) {
  try {
    await s.put(STAMP_FILE, Buffer.from(JSON.stringify({ stamp: `${Date.now().toString(36)}-${id.slice(-8)}`, at: new Date().toISOString() })), 'application/json', true)
  } catch (err) {
    console.error('Änderungsmarker:', err instanceof Error ? err.message : String(err))
  }
}

/** Fehlender Stempel wird höchstens alle 10 Minuten neu angelegt (falls ein „nicht gefunden“ kurz im Zwischenspeicher liegt). */
let stampCreated = 0

/**
 * Stempel lesen: ein get() über den CDN-Zwischenspeicher. Ein Treffer dort kostet keine Blob-Operation, nach dem
 * Überschreiben ist der neue Stand spätestens nach etwa 60 s da. head() wäre jedes Mal eine Simple Operation
 * (Hobby: 10.000 im Monat, bei 20 s Abstand nach gut 55 Stunden Laufzeit aufgebraucht), list() eine Advanced
 * Operation. Fehlt der Stempel noch, wird er einmal angelegt, damit nicht jede Abfrage am Speicher vorbeigeht.
 */
async function readStamp(s) {
  const r = await s.get(STAMP_FILE)
  if (!r) {
    if (Date.now() - stampCreated > 10 * 60 * 1000) {
      stampCreated = Date.now()
      await writeStamp(s, 'start000')
    }
    return ''
  }
  try {
    const v = JSON.parse(Buffer.from(await new Response(r.stream).arrayBuffer()).toString('utf8'))
    return typeof v?.stamp === 'string' ? v.stamp.slice(0, 40) : ''
  } catch {
    return ''
  }
}

function validLink(raw) {
  const v = clip(raw, 2000)
  if (!v) return ''
  try {
    const u = new URL(v)
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null
  } catch {
    return null
  }
}

// ── Routen ──────────────────────────────────────────────────────────────────

/** POST /api/upload { name, size, type } → vorab signierte Upload-Adresse für den Browser. */
export async function upload(request, env = process.env) {
  const denied = guard(request, env)
  if (denied) return denied
  if (request.method !== 'POST') return fail(405, 'Nur POST.')
  const body = await readJson(request, 4096)
  if (body.error) return body.error
  const { name, size, type } = body.value ?? {}
  const k = fileKind(name, type)
  if (!k) return fail(415, 'Nur Bilder (PNG, JPG, WebP, GIF) und Videos (MP4, WebM, MOV).')
  const n = Number(size)
  if (!Number.isFinite(n) || n <= 0) return fail(400, 'Die Datei ist leer.')
  if (n > k.max) return fail(413, k.kind === 'image' ? 'Bilder höchstens 50 MB.' : 'Videos höchstens 2 GB.')
  const file = uploadName(name, k.contentType)
  const pathname = `${FILE_DIR}${randomBytes(16).toString('hex')}/${file}`
  const s = await store()
  // Gültigkeit nach Größe: 15 Minuten plus eine Minute je 10 MB (langsames Handynetz), höchstens 3 Stunden.
  const validMs = Math.min(3 * 60, 15 + Math.ceil(n / (10 * MB))) * 60 * 1000
  const put = await s.presignPut(pathname, { maxBytes: k.max, contentType: k.contentType, validMs })
  const multipart = n >= MULTIPART_FROM ? { url: put.mpuUrl, partSize: PART_SIZE } : undefined
  return json(200, { pathname, url: put.url, headers: put.headers, contentType: k.contentType, ...(multipart ? { multipart } : {}) })
}

/** GET (Liste), POST (neuer Eintrag), DELETE ?id= (nach dem Import) auf /api/inbox. */
export async function inbox(request, env = process.env) {
  const denied = guard(request, env)
  if (denied) return denied
  const s = await store()
  const url = new URL(request.url)
  if (request.method === 'GET' && url.searchParams.get('stamp') === '1') return json(200, { stamp: await readStamp(s) })
  if (request.method === 'GET') {
    const blobs = (await s.list(ENTRY_DIR)).sort((a, b) => a.pathname.localeCompare(b.pathname)).slice(0, LIMITS.entries)
    const entries = []
    for (const b of blobs) {
      const e = cleanEntry(await readEntry(s, b.pathname.slice(ENTRY_DIR.length, -5)))
      if (e) entries.push(e)
    }
    return json(200, { entries })
  }
  if (request.method === 'POST') {
    const body = await readJson(request, LIMITS.entry)
    if (body.error) return body.error
    const v = body.value ?? {}
    const link = validLink(v.link)
    if (link === null) return fail(400, 'Der Link muss mit http:// oder https:// beginnen.')
    let file
    if (v.file) {
      const pathname = typeof v.file.pathname === 'string' ? v.file.pathname : ''
      if (!pathname.startsWith(FILE_DIR) || pathname.includes('..') || !/^inbox\/files\/[a-f0-9]{32}\/[\w.\-]+$/.test(pathname)) return fail(400, 'Unbekannte Datei.')
      const k = fileKind(pathname)
      const meta = await s.head(pathname)
      if (!k || !meta) return fail(400, 'Die Datei ist nicht angekommen.')
      if (meta.size > k.max) {
        await s.del([pathname])
        return fail(413, 'Die Datei ist zu groß.')
      }
      file = { pathname, name: clip(v.file.name, 120) || pathname.split('/').pop(), size: meta.size, contentType: k.contentType }
    }
    if (!file && !link) return fail(400, 'Datei oder Link fehlt.')
    const entry = { id: newId(), createdAt: new Date().toISOString(), title: clip(v.title, 120), category: CATEGORIES.includes(v.category) ? v.category : '', note: clip(v.note, 2000), ...(link ? { link } : {}), ...(file ? { file } : {}) }
    await s.put(`${ENTRY_DIR}${entry.id}.json`, Buffer.from(JSON.stringify(entry)), 'application/json', false)
    await writeStamp(s, entry.id)
    return json(201, { id: entry.id })
  }
  if (request.method === 'DELETE') {
    const id = url.searchParams.get('id') ?? ''
    if (!ID.test(id)) return fail(400, 'Ungültige ID.')
    const e = await readEntry(s, id)
    const paths = [`${ENTRY_DIR}${id}.json`]
    if (e?.file?.pathname && e.file.pathname.startsWith(FILE_DIR)) paths.push(e.file.pathname)
    await s.del(paths)
    return json(200, { ok: true })
  }
  return fail(405, 'Methode nicht erlaubt.')
}

/**
 * GET /api/file?id= → die Datei eines Eintrags, gestreamt aus dem privaten Store.
 * Mit &direct=1 (große Videos): nur eine vorab signierte Lese-Adresse für eine Stunde, BaxOS lädt direkt vom Store.
 * Eine Funktion darf auf Vercel Hobby höchstens 300 s laufen, gestreamte Antworten eingeschlossen: 2 GB gingen da
 * bei langsamer Leitung nicht durch.
 */
export async function file(request, env = process.env) {
  const denied = guard(request, env)
  if (denied) return denied
  if (request.method !== 'GET') return fail(405, 'Nur GET.')
  const s = await store()
  const params = new URL(request.url).searchParams
  const e = await readEntry(s, params.get('id'))
  if (!e?.file?.pathname) return fail(404, 'Nicht gefunden.')
  if (params.get('direct') === '1' && s.presignGet) {
    const meta = await s.head(e.file.pathname)
    if (!meta) return fail(404, 'Nicht gefunden.')
    const url = await s.presignGet(e.file.pathname, { validMs: 60 * 60 * 1000 })
    return json(200, { url, size: meta.size, contentType: e.file.contentType || meta.contentType || '' })
  }
  const r = await s.get(e.file.pathname)
  if (!r) return fail(404, 'Nicht gefunden.')
  return new Response(r.stream, { headers: { 'Content-Type': e.file.contentType || r.contentType || 'application/octet-stream', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store', ...(r.size ? { 'Content-Length': String(r.size) } : {}) } })
}

const KINDS = new Set(['image', 'url', 'text', 'artifact', 'video', 'model'])

/** Board-Auszug von BaxOS: nur bekannte Felder, gekürzt. */
export function cleanBoard(v) {
  if (!v || typeof v !== 'object' || !Array.isArray(v.cards)) return null
  const cards = []
  for (const c of v.cards.slice(0, LIMITS.cards)) {
    if (!c || typeof c !== 'object' || typeof c.id !== 'string' || !KINDS.has(c.kind)) continue
    const out = { id: clip(c.id, 40), kind: c.kind, title: clip(c.title, 120), category: CATEGORIES.includes(c.category) ? c.category : 'Sonstiges', tags: Array.isArray(c.tags) ? c.tags.filter((t) => typeof t === 'string').slice(0, 6).map((t) => t.slice(0, 40)) : [], note: clip(c.note, 300), createdAt: clip(c.createdAt, 40) }
    if (typeof c.url === 'string' && /^https?:\/\//.test(c.url)) out.url = c.url.slice(0, 2000)
    if (typeof c.thumb === 'string' && HASH.test(c.thumb)) out.thumb = c.thumb
    if (typeof c.ratio === 'number' && c.ratio > 0 && c.ratio < 10) out.ratio = c.ratio
    if (typeof c.origin === 'string') out.origin = clip(c.origin, 40)
    cards.push(out)
  }
  return { updatedAt: clip(v.updatedAt, 40) || new Date().toISOString(), cards }
}

/** Hochgeladene Dateien ohne Eintrag (Upload abgebrochen, Eintrag nie gesendet) bleiben so lange liegen. */
export const ORPHAN_MS = 24 * 60 * 60 * 1000

/** Dateien unter inbox/files/, auf die kein Eintrag zeigt und die älter als 24 h sind. */
async function orphanFiles(s, now = Date.now()) {
  const files = await s.list(FILE_DIR)
  if (!files.length) return []
  const used = new Set()
  for (const b of await s.list(ENTRY_DIR)) {
    const e = await readEntry(s, b.pathname.slice(ENTRY_DIR.length, -5))
    if (typeof e?.file?.pathname === 'string') used.add(e.file.pathname)
  }
  return files
    .filter((f) => !used.has(f.pathname))
    .filter((f) => {
      const at = f.uploadedAt ? new Date(f.uploadedAt).getTime() : NaN
      // Ohne bekannte Zeit nicht löschen: könnte ein Upload sein, der gerade läuft.
      return Number.isFinite(at) && now - at > ORPHAN_MS
    })
    .map((f) => f.pathname)
}

/** GET liest den Auszug (Handy), PUT schreibt ihn (BaxOS). PUT ?prune=1 räumt nicht mehr benutzte Vorschaubilder und verwaiste Uploads ab. */
export async function board(request, env = process.env) {
  const denied = guard(request, env)
  if (denied) return denied
  const s = await store()
  if (request.method === 'GET') {
    const r = await s.get(BOARD_FILE, { fresh: true })
    if (!r) return json(200, { updatedAt: '', cards: [] })
    return new Response(r.stream, { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } })
  }
  if (request.method === 'PUT') {
    const body = await readJson(request, LIMITS.board)
    if (body.error) return body.error
    const b = cleanBoard(body.value)
    if (!b) return fail(400, 'Unlesbarer Auszug.')
    await s.put(BOARD_FILE, Buffer.from(JSON.stringify(b)), 'application/json', true)
    let pruned = 0
    let orphaned = 0
    if (new URL(request.url).searchParams.get('prune') === '1') {
      const used = new Set(b.cards.map((c) => c.thumb).filter(Boolean))
      const stale = (await s.list(THUMB_DIR)).map((x) => x.pathname).filter((p) => !used.has(p.slice(THUMB_DIR.length, -4)))
      if (stale.length) await s.del(stale)
      pruned = stale.length
      const orphans = await orphanFiles(s)
      if (orphans.length) await s.del(orphans)
      orphaned = orphans.length
    }
    return json(200, { ok: true, cards: b.cards.length, pruned, orphaned })
  }
  return fail(405, 'Methode nicht erlaubt.')
}

const isJpeg = (b) => b.length > 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff

/** GET/PUT /api/thumb?h=<hash>: Vorschaubild, benannt nach dem Inhalt (sha256, 32 Zeichen). */
export async function thumb(request, env = process.env) {
  const denied = guard(request, env)
  if (denied) return denied
  const h = new URL(request.url).searchParams.get('h') ?? ''
  if (!HASH.test(h)) return fail(400, 'Ungültiger Name.')
  const s = await store()
  const path = `${THUMB_DIR}${h}.jpg`
  if (request.method === 'GET') {
    const r = await s.get(path)
    if (!r) return fail(404, 'Nicht gefunden.')
    // Der Name ist der Inhalt: der Browser darf es lange behalten, aber nur für sich.
    return new Response(r.stream, { headers: { 'Content-Type': 'image/jpeg', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, max-age=31536000, immutable' } })
  }
  if (request.method === 'PUT') {
    const buf = await readBytes(request, LIMITS.thumb)
    if (!buf) return fail(413, 'Vorschaubilder höchstens 400 KB.')
    if (!isJpeg(buf)) return fail(415, 'Nur JPEG.')
    if (createHash('sha256').update(buf).digest('hex').slice(0, 32) !== h) return fail(400, 'Name passt nicht zum Inhalt.')
    await s.put(path, buf, 'image/jpeg', true)
    return json(201, { ok: true })
  }
  return fail(405, 'Methode nicht erlaubt.')
}

/** Leitet eine Funktion an die Route weiter und fängt Fehler ab, ohne Einzelheiten nach außen. */
export async function handle(route, request) {
  try {
    return await route(request)
  } catch (err) {
    console.error('Cloud-Funktion:', err instanceof Error ? err.message : String(err))
    return fail(500, 'Interner Fehler.')
  }
}
