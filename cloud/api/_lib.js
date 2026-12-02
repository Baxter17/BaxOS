// Gemeinsamer Teil der Cloud-Funktionen (Vercel, Node). Dateien mit „_“ am Anfang werden keine eigene Funktion.
// Der Speicher kommt über eine Schnittstelle: auf Vercel @vercel/blob (privater Store), in Tests eine Attrappe.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

export const CATEGORIES = ['UI-Design', 'Content', 'Marketing', 'Motion', 'Coding', 'Sonstiges']

const MB = 1024 * 1024
/**
 * Grenzen. Bilder 50 MB, Videos 2 GB wie im Board von BaxOS (src/main/media.ts). Die Anzahl der Dateien ist nicht
 * begrenzt: das Handy trägt fertige Uploads gesammelt ein, höchstens `files` je Eintrag (ein JSON bis `entry`).
 * `entries` ist nur die Seitengröße der Liste für BaxOS: wartet mehr, liefert die Liste `more` und `next`, BaxOS
 * blättert weiter. Schutz vor Missbrauch bleibt der Schlüssel, dazu Größe und Typ in jeder signierten Upload-Adresse.
 */
export const LIMITS = { image: 50 * MB, video: 2048 * MB, thumb: 400 * 1024, board: 4 * MB, entry: 64 * 1024, files: 50, cards: 3000, entries: 300 }
/** Gleichzeitige Lesezugriffe auf den Store in einer Funktion (Liste mit vielen Einträgen, Prüfung gesammelter Dateien). */
const READ_PARALLEL = 8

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

/** Zeit vorn, damit die Liste nach Eingang sortiert ist. Mehrere in derselben Millisekunde bleiben in Reihenfolge. */
let lastIdAt = 0
const newId = () => {
  lastIdAt = Math.max(Date.now(), lastIdAt + 1)
  return `${lastIdAt.toString(36)}-${randomBytes(8).toString('hex')}`
}

/**
 * ID, die das Handy für einen Eintrag vorschlägt: macht das Eintragen wiederholbar. Geht die Antwort unterwegs
 * verloren und das Handy schickt denselben Eintrag noch einmal, entsteht kein zweiter. Nur mit einer Zeit nahe der
 * Server-Zeit (±1 Tag), damit die Reihenfolge der Liste stimmt.
 */
function proposedId(v) {
  if (typeof v !== 'string' || !ID.test(v)) return ''
  const t = parseInt(v.split('-')[0], 36)
  return Math.abs(Date.now() - t) < 24 * 60 * 60 * 1000 ? v : ''
}

/** Wendet fn auf alle Elemente an, höchstens n gleichzeitig. Reihenfolge des Ergebnisses wie die Eingabe. */
async function mapLimit(list, n, fn) {
  const out = new Array(list.length)
  let next = 0
  const worker = async () => {
    while (next < list.length) {
      const i = next++
      out[i] = await fn(list[i], i)
    }
  }
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, worker))
  return out
}

/** Dateien eines Eintrags: neu als Liste (gesammelt eingetragen), älter als einzelne Datei. */
const filesOf = (e) => (Array.isArray(e?.files) ? e.files : e?.file && typeof e.file === 'object' ? [e.file] : []).filter((f) => f && typeof f === 'object')
const FILE_PATH = /^inbox\/files\/[a-f0-9]{32}\/[\w.\-]+$/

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
  const pub = (f) => ({ name: clip(f.name, 120), size: Number(f.size) || 0, contentType: clip(f.contentType, 60), ...(clip(f.title, 120) ? { title: clip(f.title, 120) } : {}) })
  if (Array.isArray(e.files)) out.files = filesOf(e).slice(0, LIMITS.files).map(pub)
  else if (e.file && typeof e.file === 'object') out.file = pub(e.file)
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
    // Seitenweise, älteste zuerst (die ID beginnt mit der Zeit). ?after=<id> liefert die Einträge danach.
    const after = url.searchParams.get('after') ?? ''
    if (after && !ID.test(after)) return fail(400, 'Ungültige Position.')
    const ids = (await s.list(ENTRY_DIR))
      .map((b) => b.pathname.slice(ENTRY_DIR.length, -5))
      .filter((id) => ID.test(id) && id > after)
      .sort()
    const page = ids.slice(0, LIMITS.entries)
    // Parallel lesen: 300 Einträge nacheinander dauerten auf Vercel leicht 20 s und mehr.
    const entries = (await mapLimit(page, READ_PARALLEL, async (id) => cleanEntry(await readEntry(s, id)))).filter(Boolean)
    return json(200, { entries, ...(ids.length > page.length ? { more: true, next: page[page.length - 1] } : {}) })
  }
  if (request.method === 'POST') {
    const body = await readJson(request, LIMITS.entry)
    if (body.error) return body.error
    const v = body.value ?? {}
    const link = validLink(v.link)
    if (link === null) return fail(400, 'Der Link muss mit http:// oder https:// beginnen.')
    // Neu: files (gesammelt, bis LIMITS.files), älter: file (eine Datei je Eintrag).
    const many = Array.isArray(v.files)
    const raw = many ? v.files : v.file ? [v.file] : []
    if (raw.length > LIMITS.files) return fail(413, `Höchstens ${LIMITS.files} Dateien je Eintrag.`)
    if (raw.some((f) => !f || typeof f !== 'object' || typeof f.pathname !== 'string' || !FILE_PATH.test(f.pathname) || f.pathname.includes('..'))) return fail(400, 'Unbekannte Datei.')
    // Wiederholt das Handy einen Eintrag, dessen Antwort verloren ging: derselbe Eintrag, kein zweiter.
    const id = proposedId(v.id) || newId()
    if (id === v.id && (await s.head(`${ENTRY_DIR}${id}.json`))) return json(201, { id, again: true })
    const checked = await mapLimit(raw, READ_PARALLEL, async (f) => {
      const k = fileKind(f.pathname)
      const meta = k ? await s.head(f.pathname) : null
      if (!k || !meta) return { missing: f.pathname }
      if (meta.size > k.max) return { missing: f.pathname, big: true }
      return { file: { pathname: f.pathname, name: clip(f.name, 120) || f.pathname.split('/').pop(), size: meta.size, contentType: k.contentType, ...(clip(f.title, 120) ? { title: clip(f.title, 120) } : {}) } }
    })
    const big = checked.filter((c) => c.big).map((c) => c.missing)
    if (big.length) await s.del(big)
    const missing = checked.filter((c) => c.missing).map((c) => c.missing)
    if (missing.length) {
      // Nichts wird eingetragen. Das Handy lädt genau diese Dateien noch einmal hoch und trägt dann ein.
      const error = raw.length === 1 ? (big.length ? 'Die Datei ist zu groß.' : 'Die Datei ist nicht angekommen.') : `${missing.length} von ${raw.length} Dateien sind nicht angekommen.`
      return json(raw.length === 1 && big.length ? 413 : 400, { error, missing })
    }
    const files = checked.map((c) => c.file)
    if (!files.length && !link) return fail(400, 'Datei oder Link fehlt.')
    const entry = { id, createdAt: new Date().toISOString(), title: clip(v.title, 120), category: CATEGORIES.includes(v.category) ? v.category : '', note: clip(v.note, 2000), ...(link ? { link } : {}), ...(many ? { files } : files.length ? { file: files[0] } : {}) }
    await s.put(`${ENTRY_DIR}${entry.id}.json`, Buffer.from(JSON.stringify(entry)), 'application/json', false)
    await writeStamp(s, entry.id)
    return json(201, { id: entry.id })
  }
  if (request.method === 'DELETE') {
    const id = url.searchParams.get('id') ?? ''
    if (!ID.test(id)) return fail(400, 'Ungültige ID.')
    const e = await readEntry(s, id)
    const paths = [`${ENTRY_DIR}${id}.json`, ...filesOf(e).map((f) => f.pathname).filter((p) => typeof p === 'string' && p.startsWith(FILE_DIR))]
    await s.del(paths)
    return json(200, { ok: true })
  }
  return fail(405, 'Methode nicht erlaubt.')
}

/**
 * GET /api/file?id=[&n=] → eine Datei eines Eintrags (n: Nummer in einem gesammelten Eintrag, ab 0), gestreamt aus dem privaten Store.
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
  const n = Number(params.get('n') ?? 0)
  const f = Number.isInteger(n) && n >= 0 ? filesOf(await readEntry(s, params.get('id')))[n] : undefined
  if (typeof f?.pathname !== 'string' || !f.pathname.startsWith(FILE_DIR)) return fail(404, 'Nicht gefunden.')
  if (params.get('direct') === '1' && s.presignGet) {
    const meta = await s.head(f.pathname)
    if (!meta) return fail(404, 'Nicht gefunden.')
    const url = await s.presignGet(f.pathname, { validMs: 60 * 60 * 1000 })
    return json(200, { url, size: meta.size, contentType: f.contentType || meta.contentType || '' })
  }
  const r = await s.get(f.pathname)
  if (!r) return fail(404, 'Nicht gefunden.')
  return new Response(r.stream, { headers: { 'Content-Type': f.contentType || r.contentType || 'application/octet-stream', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store', ...(r.size ? { 'Content-Length': String(r.size) } : {}) } })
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
  const entries = await mapLimit(await s.list(ENTRY_DIR), READ_PARALLEL, (b) => readEntry(s, b.pathname.slice(ENTRY_DIR.length, -5)))
  for (const e of entries) for (const f of filesOf(e)) if (typeof f.pathname === 'string') used.add(f.pathname)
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
