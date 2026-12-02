// BaxOS Cloud: Sammeln vom Handy und Board ansehen. Ohne Bibliotheken, der Schlüssel bleibt in diesem Browser.
const CATEGORIES = ['UI-Design', 'Content', 'Marketing', 'Motion', 'Coding', 'Sonstiges']
const KEY_NAME = 'baxos-key'
const SHARE_CACHE = 'baxos-share'
const $ = (id) => document.getElementById(id)

let key = localStorage.getItem(KEY_NAME) ?? ''
let boardCards = []
let filter = 'Alle'
const thumbUrls = new Map()

// ── Koppeln ────────────────────────────────────────────────────────────────

/** Schlüssel aus einem Kopplungs-Link (#k=…) oder direkt eingefügt. Tolerant gegen kodierte Zeichen (%23), Leerzeichen und Zeilenumbrüche, wie sie beim Kopieren auf dem Handy entstehen. */
function keyFrom(text) {
  let t = String(text ?? '').replace(/\s+/g, '')
  try {
    t = decodeURIComponent(t)
  } catch {
    /* schon dekodiert */
  }
  const m = /(?:^|[#&?/])k=([A-Za-z0-9_-]{32,128})/i.exec(t)
  if (m) return m[1]
  if (/^[A-Za-z0-9_-]{32,128}$/.test(t)) return t
  // Notfalls: der längste passende Block im Text (ein Schlüssel hat 43 Zeichen)
  const blocks = t.match(/[A-Za-z0-9_-]{40,128}/g) ?? []
  return blocks.sort((x, y) => y.length - x.length)[0] ?? ''
}

/** Schlüssel aus dem Kopplungs-Link holen und den Link sofort aus Adresse und Verlauf nehmen. Gespeichert wird er erst nach der Prüfung. */
function takeKeyFromHash() {
  const k = keyFrom(location.hash) || keyFrom(location.search) || (/k=/i.test(location.pathname) ? keyFrom(location.pathname) : '')
  if (!k) return ''
  // Den Schlüssel nicht im Verlauf oder in Lesezeichen stehen lassen.
  history.replaceState(null, '', location.pathname + location.search)
  return k
}

async function api(path, init = {}) {
  const res = await fetch(path, { ...init, headers: { ...(init.headers ?? {}), Authorization: `Bearer ${key}` } })
  if (res.status === 401) {
    // Unsere Funktion antwortet mit JSON. HTML heißt: Vercel selbst sperrt (Deployment Protection).
    const vercelLock = !(res.headers.get('content-type') ?? '').includes('application/json')
    showPairing(vercelLock ? 'Vercel lässt die Anfrage nicht durch (Anmeldeschutz). In Vercel unter baxos-cloud → Settings → Deployment Protection „Vercel Authentication“ ausschalten.' : 'Der Schlüssel wurde abgelehnt. Erneuere ihn in BaxOS oder kopiere den Link dort noch einmal.')
    throw new Error('401')
  }
  return res
}

async function errorText(res, fallback) {
  try {
    const j = await res.json()
    return j.error || fallback
  } catch {
    return fallback
  }
}

function showPairing(message = '') {
  $('view-koppeln').hidden = false
  $('view-sammeln').hidden = true
  $('view-board').hidden = true
  document.querySelector('.tabs').hidden = true
  $('unpair').hidden = true
  setMsg($('pair-msg'), message, true)
}

function showApp() {
  $('view-koppeln').hidden = true
  document.querySelector('.tabs').hidden = false
  $('unpair').hidden = false
  selectTab(location.hash === '#board' ? 'board' : 'sammeln')
}

function setMsg(el, text, error = false) {
  el.textContent = text
  el.className = `msg ${text ? (error ? 'err' : 'ok') : ''}`
}

$('pair-form').addEventListener('submit', async (e) => {
  e.preventDefault()
  const k = keyFrom($('pair-input').value)
  if (!k) return setMsg($('pair-msg'), `Darin steckt kein Schlüssel (${$('pair-input').value.trim().length} Zeichen erhalten). Füge den ganzen Link aus BaxOS ein, er endet auf #k= und 43 Zeichen.`, true)
  key = k
  try {
    const res = await api('/api/inbox')
    if (!res.ok) throw new Error(await errorText(res, 'Die Cloud antwortet nicht.'))
    localStorage.setItem(KEY_NAME, k)
    $('pair-input').value = ''
    showApp()
    refreshWaiting(await res.json())
  } catch (err) {
    if (err.message !== '401') setMsg($('pair-msg'), err.message || 'Keine Verbindung.', true)
  }
})

$('unpair').addEventListener('click', () => {
  localStorage.removeItem(KEY_NAME)
  key = ''
  clearItems()
  releaseThumbs(new Set())
  showPairing('Entkoppelt.')
})

// ── Ansichten ──────────────────────────────────────────────────────────────

function selectTab(name) {
  for (const t of ['sammeln', 'board']) {
    $(`tab-${t}`).setAttribute('aria-selected', String(t === name))
    $(`view-${t}`).hidden = t !== name
  }
  if (name === 'board') void loadBoard()
}
$('tab-sammeln').addEventListener('click', () => selectTab('sammeln'))
$('tab-board').addEventListener('click', () => selectTab('board'))

// ── Sammeln ────────────────────────────────────────────────────────────────

const cat = $('cat-input')
cat.append(new Option('Später einordnen', ''))
for (const c of CATEGORIES) cat.append(new Option(c, c))

const MB = 1024 * 1024
/** Grenzen wie in BaxOS (cloud/api/_lib.js LIMITS): Bilder 50 MB, Videos 2 GB. Die Anzahl der Dateien ist nicht begrenzt. */
const MAX = { image: 50 * MB, video: 2048 * MB }
/** Höchstens drei Uploads gleichzeitig, der Rest wartet in der Schlange. */
const PARALLEL = 3
/** Neue Versuche je Datei nach Netz- oder Serverfehlern: Wartezeiten (etwas gestreut), danach „fehlgeschlagen“. */
const RETRY_MS = [2000, 6000, 15000, 30000]
/** Fertige Uploads gesammelt eintragen (spart Speicher-Operationen bei Vercel): bis 25 je Eintrag, spätestens nach 4 s. */
const COMMIT_MAX = 25
const COMMIT_WAIT = 4000
/** So lange ohne Fortschritt: die Verbindung hängt, neu versuchen. */
const STALL_MS = 60000
/** Dateitypen wie in cloud/api/_lib.js (fileKind): erst die Endung, sonst der Typ. */
const TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime' }
const STATUS = { bereit: 'bereit', wartet: 'wartet', lädt: 'lädt hoch', eintragen: 'wird eingetragen', pause: 'wartet', fertig: 'angekommen', fehler: 'fehlgeschlagen', abgelehnt: 'nicht möglich' }
/** Diese Zeilen sind noch unterwegs: die Seite muss offen bleiben. */
const BUSY = new Set(['wartet', 'lädt', 'eintragen', 'pause'])

/**
 * Gewählte Dateien. Jede Zeile hält nur einen Verweis auf die Datei (File oder Eintrag im Teilen-Speicher), nie
 * ihren Inhalt: hochgeladen wird direkt von der Platte (XHR, große Videos in Teilen per File.slice), Vorschauen sind
 * kleine Canvas und entstehen erst, wenn die Zeile in Sicht kommt.
 */
let items = []
let nextId = 1
/** Laufende Uploads */
let active = 0
/** Hochgeladen, aber noch nicht eingetragen */
const commitQueue = []
let committing = false
let commitTimer = null
/** Eintragen erst wieder ab dieser Zeit (nach einem Fehler), Infinity = erst wenn Netz und Seite wieder da sind */
let commitAfter = 0
let wasBusy = false

class UploadError extends Error {
  /** kind: retry (später noch mal), stop (hat keinen Sinn), auth (Schlüssel), expired (Upload-Adresse abgelaufen) */
  constructor(message, kind = 'retry') {
    super(message)
    this.kind = kind
  }
}

const fmtSize = (n) => (n >= 1024 * MB ? `${(n / 1024 / MB).toLocaleString('de-DE', { maximumFractionDigits: 1 })} GB` : n >= MB ? `${(n / MB).toLocaleString('de-DE', { maximumFractionDigits: 1 })} MB` : `${Math.max(1, Math.round(n / 1024))} KB`)
const count = (n, one, many) => (n === 1 ? `Eine ${one}` : `${n} ${many}`)
const busy = () => committing || commitQueue.length > 0 || items.some((x) => BUSY.has(x.status))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function kindOf(name, type) {
  const ext = String(name ?? '').includes('.') ? String(name).split('.').pop().toLowerCase() : ''
  const t = TYPES[ext] ?? (Object.values(TYPES).includes(type) ? type : '')
  return t ? t.split('/')[0] : ''
}

function rejectReason(name, type, size, kind) {
  if (!kind) return /\.hei[cf]$/i.test(name) || /hei[cf]/i.test(type ?? '') ? 'HEIC kann BaxOS nicht lesen. Als JPG teilen.' : 'Nur Fotos (JPG, PNG, WebP, GIF) und Videos (MP4, WebM, MOV).'
  if (!size) return 'Die Datei ist leer.'
  if (size > MAX[kind]) return kind === 'image' ? 'Bilder höchstens 50 MB.' : 'Videos höchstens 2 GB.'
  return ''
}

/** Neue Zeile. getBlob liefert die Datei erst, wenn sie gebraucht wird; release gibt den Teilen-Speicher frei. */
function addItem({ name, size, type, getBlob, release }) {
  const kind = kindOf(name, type)
  const it = { id: nextId++, name: name || (kind === 'video' ? 'Video' : 'Foto'), size, type, kind, getBlob, release, status: 'bereit', loaded: 0, error: '', tries: 0, batch: null, uploaded: null, mpu: null, timer: null }
  const why = rejectReason(it.name, type, size, kind)
  if (why) Object.assign(it, { status: 'abgelehnt', error: why })
  items.push(it)
  touch(it)
  return it
}

function readFields() {
  return { title: $('title-input').value.trim(), category: cat.value, note: $('note-input').value, link: $('link-input').value.trim() }
}

/** Eine Runde: Dateien, die zusammen gesendet wurden, mit gemeinsamem Titel, Kategorie, Notiz und Link. */
function newBatch() {
  return { fields: readFields(), items: [], commit: null }
}
let current = null

function addFiles(list) {
  const files = [...list]
  if (!files.length) return
  // Nach einer fertigen Runde beginnt die Auswahl neu.
  if (!busy() && items.length && items.every((x) => x.status === 'fertig' || x.status === 'abgelehnt')) clearItems()
  const added = files.map((f) => addItem({ name: f.name, size: f.size, type: f.type, getBlob: async () => f }))
  const ok = added.filter((x) => x.status !== 'abgelehnt')
  const no = added.length - ok.length
  const skipped = no ? ` ${count(no, 'Datei geht', 'Dateien gehen')} nicht, der Grund steht in der Liste.` : ''
  if (busy()) {
    // Während des Hochladens: neue Dateien reihen sich hinten an, mit Titel, Kategorie und Notiz der laufenden Runde.
    if (!current) current = newBatch()
    for (const it of ok) join(it, current)
    setMsg($('send-msg'), `${ok.length ? `${count(ok.length, 'Datei', 'Dateien')} dazu.` : ''}${skipped}`.trim(), !ok.length)
    pump()
  } else setMsg($('send-msg'), skipped.trim(), !!no)
}

function join(it, batch) {
  it.batch = batch
  if (!batch.items.includes(it)) batch.items.push(it)
  enqueue(it)
}

/** In die Schlange. Schon Hochgeladenes muss nur noch eingetragen werden. */
function enqueue(it) {
  clearTimeout(it.timer)
  Object.assign(it, { error: '', tries: 0, timer: null })
  if (it.uploaded) {
    it.status = 'eintragen'
    it.readyAt = Date.now()
    if (!commitQueue.includes(it)) commitQueue.push(it)
  } else Object.assign(it, { status: 'wartet', loaded: 0 })
  touch(it)
}

function removeItem(it) {
  clearTimeout(it.timer)
  items = items.filter((x) => x !== it)
  if (it.batch) it.batch.items = it.batch.items.filter((x) => x !== it)
  void it.release?.()
  it.el?.remove()
  touch()
  pump()
}

function clearItems() {
  for (const it of items) {
    clearTimeout(it.timer)
    void it.release?.()
  }
  items = []
  current = null
  $('file-list').replaceChildren()
  touch()
}

/** Startet Uploads, bis drei laufen, und trägt Fertiges ein. Nach jeder Änderung aufrufen. */
function pump() {
  while (active < PARALLEL) {
    const it = items.find((x) => x.status === 'wartet')
    if (!it) break
    void run(it)
  }
  scheduleCommit()
  checkDone()
  touch()
}

async function run(it) {
  active++
  it.status = 'lädt'
  touch(it)
  try {
    await upload(it)
    // Inzwischen gestoppt (Schlüssel abgelehnt): hochgeladen bleibt es, eingetragen wird beim nächsten Senden.
    if (it.status === 'lädt') {
      Object.assign(it, { status: 'eintragen', error: '', readyAt: Date.now() })
      commitQueue.push(it)
    }
  } catch (err) {
    if (it.status === 'lädt') failed(it, err)
  } finally {
    active--
    touch(it)
    pump()
  }
}

/** Fehler einer Datei: neu versuchen mit wachsendem Abstand, ohne Netz oder bei gesperrtem Bildschirm warten. */
function failed(it, err) {
  const kind = err instanceof UploadError ? err.kind : 'retry'
  if (kind === 'auth') return stopAll()
  if (kind === 'stop') return Object.assign(it, { status: 'fehler', error: err.message })
  // Kein Netz oder Seite im Hintergrund (Bildschirm gesperrt): kein Versuch verbraucht, weiter, sobald es wieder geht.
  if (!navigator.onLine || document.visibilityState === 'hidden') return Object.assign(it, { status: 'pause', error: 'wartet auf Verbindung' })
  it.tries++
  if (it.tries > RETRY_MS.length) return Object.assign(it, { status: 'fehler', error: err?.message || 'Keine Verbindung.' })
  const wait = Math.round(RETRY_MS[it.tries - 1] * (0.8 + Math.random() * 0.4))
  Object.assign(it, { status: 'pause', error: `neuer Versuch in ${Math.max(1, Math.round(wait / 1000))} s` })
  it.timer = setTimeout(() => {
    it.timer = null
    if (it.status !== 'pause') return
    Object.assign(it, { status: 'wartet', error: '' })
    touch(it)
    pump()
  }, wait)
}

/** Netz wieder da oder Seite wieder sichtbar: Wartende sofort weiter. */
function wakeUp() {
  if (!navigator.onLine || document.visibilityState === 'hidden') return
  for (const it of items) {
    if (it.status !== 'pause') continue
    clearTimeout(it.timer)
    Object.assign(it, { status: 'wartet', error: '', timer: null })
    touch(it)
  }
  if (commitAfter > Date.now()) commitAfter = 0
  pump()
}

/** Schlüssel abgelehnt: alles anhalten. Hochgeladenes bleibt gemerkt, „Erneut“ trägt es nach dem Koppeln ein. */
function stopAll() {
  for (const it of items) {
    if (!BUSY.has(it.status)) continue
    clearTimeout(it.timer)
    Object.assign(it, { status: 'fehler', error: 'Schlüssel abgelehnt.', timer: null })
    touch(it)
  }
  commitQueue.length = 0
  checkDone()
  showPairing('Der Schlüssel wurde abgelehnt. Erneuere ihn in BaxOS oder kopiere den Link dort noch einmal.')
}

/** Anfrage an die eigene Schnittstelle. Wirft UploadError: kein Netz → retry, 401 → auth. */
async function call(path, init = {}) {
  const ctl = new AbortController()
  const t = setTimeout(() => ctl.abort(), 30000)
  try {
    const res = await fetch(path, { ...init, signal: ctl.signal, headers: { ...(init.headers ?? {}), Authorization: `Bearer ${key}` } })
    if (res.status === 401) throw new UploadError('Schlüssel abgelehnt.', 'auth')
    return res
  } catch (err) {
    throw err instanceof UploadError ? err : new UploadError('Keine Verbindung.')
  } finally {
    clearTimeout(t)
  }
}

/** Fehler aus einer Antwort: Überlastung und Serverfehler kommen wieder, der Rest nicht. */
async function failure(res, fallback) {
  let body = {}
  try {
    body = await res.json()
  } catch {
    /* kein JSON */
  }
  const err = new UploadError(body.error || fallback, res.status === 408 || res.status === 429 || res.status >= 500 ? 'retry' : 'stop')
  err.missing = Array.isArray(body.missing) ? body.missing : null
  return err
}

/** Anfrage mit Upload-Fortschritt (XHR liest den Inhalt selbst von der Platte). Hängt sie 60 s, wird abgebrochen. */
function xhrSend(method, url, headers, body, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    let last = Date.now()
    const watch = setInterval(() => Date.now() - last > STALL_MS && xhr.abort(), 5000)
    const end = (fn) => () => {
      clearInterval(watch)
      fn()
    }
    xhr.open(method, url)
    for (const [k, v] of Object.entries(headers ?? {})) xhr.setRequestHeader(k, v)
    xhr.upload.onprogress = (e) => {
      last = Date.now()
      if (onProgress && e.lengthComputable) onProgress(e.loaded)
    }
    xhr.onload = end(() => {
      if (xhr.status >= 200 && xhr.status < 300) return resolve(xhr.responseText)
      const big = /too_large|too large/i.test(xhr.responseText)
      // 403: Signatur abgelaufen. 400 sonst etwa „gibt es schon“ nach einem verlorenen Erfolg: neue Adresse holen.
      const kind = big ? 'stop' : xhr.status === 403 ? 'expired' : xhr.status === 400 || xhr.status === 408 || xhr.status === 429 || xhr.status >= 500 ? 'retry' : 'stop'
      const text = big ? 'Zu groß für die Cloud.' : xhr.status === 429 || xhr.status >= 500 ? 'Die Cloud ist gerade überlastet.' : xhr.status === 403 ? 'Die Upload-Adresse ist abgelaufen.' : `Der Speicher hat abgelehnt (${xhr.status}).`
      reject(new UploadError(text, kind))
    })
    xhr.onerror = end(() => reject(new UploadError('Upload abgebrochen.')))
    xhr.onabort = end(() => reject(new UploadError('Die Verbindung hing.')))
    xhr.send(body)
  })
}

/**
 * Große Dateien in Teilen (Multipart über die vorab signierte Adresse, wie im SDK von Vercel Blob): anlegen, jeden
 * Teil per File.slice hochladen (bis zu dreimal), abschließen. Im Speicher liegt höchstens ein Teil. Bricht es ab,
 * macht der nächste Versuch beim ersten fehlenden Teil weiter.
 */
async function uploadParts(it, blob, onProgress) {
  const m = it.mpu
  const { url, partSize } = m.slot.multipart
  const post = async (headers, body, progress) => JSON.parse(await xhrSend('POST', url, { ...m.slot.headers, ...headers }, body, progress))
  if (!m.uploadId) Object.assign(m, await post({ 'x-mpu-action': 'create' }))
  const ids = { 'x-mpu-upload-id': m.uploadId, 'x-mpu-key': encodeURIComponent(m.key) }
  const doneBytes = () => m.parts.reduce((s, p) => s + p.size, 0)
  for (let n = 1, at = 0; at < blob.size; n++, at += partSize) {
    if (m.parts.some((p) => p.partNumber === n)) continue
    const part = blob.slice(at, Math.min(blob.size, at + partSize))
    const base = doneBytes()
    for (let attempt = 1; ; attempt++) {
      try {
        const r = await post({ 'x-mpu-action': 'upload', 'x-mpu-part-number': String(n), ...ids }, part, (loaded) => onProgress(base + loaded))
        m.parts.push({ etag: r.etag, partNumber: n, size: part.size })
        break
      } catch (err) {
        if (attempt >= 3 || err.kind !== 'retry' || !navigator.onLine) throw err
        await sleep(1500 * attempt)
      }
    }
    onProgress(doneBytes())
  }
  const list = [...m.parts].sort((a, b) => a.partNumber - b.partNumber).map(({ etag, partNumber }) => ({ etag, partNumber }))
  await post({ 'x-mpu-action': 'complete', 'content-type': 'application/json', ...ids }, JSON.stringify(list))
}

/** Eine Datei hochladen: Upload-Adresse holen (bei jedem Versuch eine frische), ganz oder in Teilen hochladen. */
async function upload(it) {
  if (it.uploaded) return
  const blob = await it.getBlob()
  if (!blob) throw new UploadError('Die Datei ist nicht mehr da. Bitte neu wählen.', 'stop')
  const progress = (loaded) => {
    it.loaded = Math.min(blob.size, loaded)
    touch(it)
  }
  if (it.mpu) {
    // Großes Video, schon teilweise oben: dort weitermachen. Klappt das zweimal nicht, von vorn.
    try {
      await uploadParts(it, blob, progress)
      it.uploaded = { pathname: it.mpu.slot.pathname, name: it.name }
      it.mpu = null
      return
    } catch (err) {
      if (err.kind !== 'expired' && ++it.mpu.fails < 2) throw err
      it.mpu = null
    }
  }
  const res = await call('/api/upload', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: it.name, size: blob.size, type: blob.type || it.type }) })
  if (!res.ok) throw await failure(res, 'Die Datei wurde nicht angenommen.')
  const slot = await res.json()
  if (slot.multipart) {
    it.mpu = { slot, parts: [], fails: 0 }
    await uploadParts(it, blob, progress)
    it.mpu = null
  } else await xhrSend('PUT', slot.url, slot.headers, blob, progress)
  it.uploaded = { pathname: slot.pathname, name: it.name }
}

/** Neue Eintrags-ID (wie auf dem Server: Zeit, dann 16 Hex-Zeichen). Mit ihr ist das Eintragen wiederholbar. */
function entryId() {
  const r = crypto.getRandomValues(new Uint8Array(8))
  return `${Date.now().toString(36)}-${[...r].map((b) => b.toString(16).padStart(2, '0')).join('')}`
}

/** Die nächste Gruppe zum Eintragen: gleiche Runde, höchstens 25. Bleibt sie gleich, bleibt auch ihre ID. */
function nextGroup() {
  const b = commitQueue[0]?.batch
  if (!b) return null
  const group = commitQueue.filter((x) => x.batch === b).slice(0, COMMIT_MAX)
  const sig = group.map((x) => x.id).join(',')
  if (b.commit?.sig !== sig) b.commit = { sig, id: entryId(), tries: 0 }
  return { b, group }
}

/** Ohne Titel: leer, BaxOS nimmt den Dateinamen. Mit Titel und mehreren Dateien: „Titel 1“, „Titel 2“ … */
function entryBody(b, group) {
  const { title, category, note, link } = b.fields
  const many = b.items.length > 1
  return { id: b.commit.id, category, note, link, title: '', files: group.map((it) => ({ pathname: it.uploaded.pathname, name: it.name, ...(title ? { title: many ? `${title} ${b.items.indexOf(it) + 1}` : title } : {}) })) }
}

/**
 * Wann die nächste Gruppe eingetragen wird: sofort, wenn genug beisammen ist, nichts mehr hochlädt oder die Seite
 * gleich angehalten werden könnte, sonst 4 s nach dem ältesten fertigen Upload. Nach einem Fehler nicht vor
 * commitAfter. Der Zeitgeber ruft immer pump() auf, das hier neu entscheidet.
 */
function scheduleCommit() {
  clearTimeout(commitTimer)
  commitTimer = null
  if (!commitQueue.length || committing) return
  const now = Date.now()
  const idle = active === 0 && !items.some((x) => x.status === 'wartet')
  const due = commitQueue.length >= COMMIT_MAX || idle || document.visibilityState === 'hidden' ? now : commitQueue[0].readyAt + COMMIT_WAIT
  const at = Math.max(due, commitAfter)
  if (at <= now) return void commitNow()
  if (Number.isFinite(at)) commitTimer = setTimeout(pump, at - now)
}

const take = (it) => commitQueue.splice(commitQueue.indexOf(it), 1)

/** Trägt eine Gruppe fertiger Uploads ein. Erst danach gelten sie als angekommen. */
async function commitNow() {
  if (committing || !commitQueue.length || commitAfter > Date.now()) return
  const { b, group } = nextGroup()
  committing = true
  try {
    const res = await call('/api/inbox', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(entryBody(b, group)) })
    if (!res.ok) throw await failure(res, 'Nicht eingetragen.')
    b.commit = null
    for (const it of group) {
      take(it)
      Object.assign(it, { status: 'fertig', error: '' })
      // Datei aus dem Teilen-Speicher sofort freigeben.
      void it.release?.()
      touch(it)
    }
  } catch (err) {
    if (err.kind === 'auth') {
      committing = false
      return stopAll()
    }
    if (err.missing?.length) {
      // Diese Dateien sind nicht (mehr) in der Cloud: noch einmal hochladen. Der Rest wird gleich eingetragen.
      for (const it of group) {
        if (!err.missing.includes(it.uploaded.pathname)) continue
        take(it)
        it.uploaded = null
        failed(it, new UploadError('Nicht angekommen.'))
        touch(it)
      }
      b.commit = null
    } else if (err.kind === 'stop') {
      for (const it of group) {
        take(it)
        Object.assign(it, { status: 'fehler', error: err.message, uploaded: null })
        touch(it)
      }
      b.commit = null
    } else if (!navigator.onLine || document.visibilityState === 'hidden') commitAfter = Infinity
    else if (++b.commit.tries > RETRY_MS.length) {
      // Hochgeladen bleibt es: „Erneut“ trägt nur noch ein.
      for (const it of group) {
        take(it)
        Object.assign(it, { status: 'fehler', error: `Nicht eingetragen: ${err.message}` })
        touch(it)
      }
      b.commit = null
    } else commitAfter = Date.now() + RETRY_MS[b.commit.tries - 1]
  } finally {
    committing = false
    pump()
  }
}

/** Seite wird verlassen oder eingefroren: Fertiges noch eintragen (keepalive, dieselbe ID wie ein späterer Versuch). */
function flushCommits() {
  if (committing || !commitQueue.length) return
  const { b, group } = nextGroup()
  try {
    void fetch('/api/inbox', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` }, body: JSON.stringify(entryBody(b, group)) }).catch(() => {})
  } catch {
    /* zu groß für keepalive: der nächste Versuch kommt beim Zurückkehren */
  }
}

/** Fehlgeschlagene noch einmal, mit Titel, Kategorie und Notiz ihrer Runde. */
function retryFailed(list = items.filter((x) => x.status === 'fehler')) {
  for (const it of list) enqueue(it)
  pump()
}

/** „Senden“: Gewähltes als neue Runde, Fehlgeschlagene noch einmal, oder nur der Link. */
function sendAll() {
  const ready = items.filter((x) => x.status === 'bereit')
  if (ready.length) {
    current = newBatch()
    for (const it of ready) join(it, current)
  }
  const failedOnes = items.filter((x) => x.status === 'fehler')
  if (ready.length || failedOnes.length) {
    setMsg($('send-msg'), '')
    return retryFailed(failedOnes)
  }
  if (!items.some((x) => x.status !== 'abgelehnt') && $('link-input').value.trim()) void sendLink()
}

async function sendLink() {
  const msg = $('send-msg')
  const { title, category, note, link } = readFields()
  const btn = $('send-btn')
  btn.disabled = true
  try {
    const res = await api('/api/inbox', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title, category, note, link }) })
    if (!res.ok) throw new Error(await errorText(res, 'Nicht gespeichert.'))
    $('send-form').reset()
    setMsg(msg, 'Gesendet. Landet im Eingang, sobald BaxOS läuft.')
    void refreshWaiting()
  } catch (err) {
    if (err.message !== '401') setMsg(msg, err.message || 'Keine Verbindung.', true)
  } finally {
    touch()
  }
}

/** Beim Wechsel zwischen „läuft“ und „fertig“: Bildschirm wach halten, Felder sperren, Ergebnis melden. */
function checkDone() {
  const now = busy()
  $('fields').disabled = now
  if (now && !wasBusy) {
    wasBusy = true
    void holdWake(true)
  } else if (!now && wasBusy) {
    wasBusy = false
    void holdWake(false)
    const list = items.filter((x) => x.status !== 'abgelehnt')
    const ok = list.filter((x) => x.status === 'fertig').length
    const bad = list.filter((x) => x.status === 'fehler').length
    if (!list.length) return
    if (!bad) {
      $('send-form').reset()
      setMsg($('send-msg'), `${ok} von ${list.length} angekommen. ${ok === 1 ? 'Landet' : 'Landen'} im Eingang, sobald BaxOS läuft.`)
    } else setMsg($('send-msg'), `${ok} von ${list.length} angekommen. ${count(bad, 'Datei ist', 'Dateien sind')} fehlgeschlagen: „Erneut senden“ versucht es noch einmal.`, true)
    void refreshWaiting()
  }
}

// ── Bildschirm wach halten, nichts verlieren ──

let wake = null
const canWake = 'wakeLock' in navigator
async function holdWake(on) {
  if (!canWake) return
  if (on) {
    if (wake || document.visibilityState !== 'visible') return
    try {
      const w = await navigator.wakeLock.request('screen')
      // Inzwischen fertig geworden: gleich wieder freigeben.
      if (!busy()) return void w.release().catch(() => {})
      wake = w
      w.addEventListener('release', () => {
        if (wake === w) wake = null
      })
    } catch {
      wake = null
    }
  } else if (wake) {
    const w = wake
    wake = null
    await w.release().catch(() => {})
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    // Die Sperre endet mit dem Ausblenden: neu holen. Was beim Sperren abbrach, läuft gleich weiter.
    if (busy()) void holdWake(true)
    wakeUp()
    void checkUpdate()
  } else scheduleCommit() // Fertiges gleich eintragen, bevor das Handy die Seite anhält.
})
window.addEventListener('online', wakeUp)
window.addEventListener('offline', () => touch())
window.addEventListener('beforeunload', (e) => {
  if (!busy()) return
  e.preventDefault()
  e.returnValue = ''
})
window.addEventListener('pagehide', flushCommits)

// ── Anzeige ──

const dirty = new Set()
let frameQueued = false
/** Zeile (oder nur den Stand oben) beim nächsten Bild neu zeichnen. Viele Fortschrittsmeldungen ergeben ein Zeichnen. */
function touch(it) {
  if (it) dirty.add(it)
  if (frameQueued) return
  frameQueued = true
  requestAnimationFrame(() => {
    frameQueued = false
    for (const x of dirty) if (items.includes(x)) renderRow(x)
    dirty.clear()
    renderSummary()
    updateSend()
  })
}

const near = new IntersectionObserver(
  (entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue
      near.unobserve(e.target)
      const it = items.find((x) => x.el === e.target)
      if (it) previewQueue.push(it)
    }
    void makePreviews()
  },
  { rootMargin: '300px' }
)

/** Zeile anlegen oder aktualisieren (Vorschau bleibt stehen). */
function renderRow(it) {
  if (!it.el) {
    const li = document.createElement('li')
    li.className = 'file-row'
    const prev = document.createElement('div')
    prev.className = 'file-thumb'
    prev.textContent = it.kind === 'video' ? 'Video' : ''
    const info = document.createElement('div')
    info.className = 'file-info'
    const name = document.createElement('span')
    name.className = 'file-name ellipsis'
    name.textContent = it.name
    const meta = document.createElement('span')
    meta.className = 'file-meta'
    const bar = document.createElement('progress')
    bar.max = 100
    info.append(name, meta, bar)
    const act = document.createElement('div')
    act.className = 'file-act'
    li.append(prev, info, act)
    it.el = li
    $('file-list').append(li)
    if (it.status !== 'abgelehnt') near.observe(li)
  }
  const [, info, act] = it.el.children
  it.el.dataset.status = it.status
  const pct = it.size ? Math.round((it.loaded / it.size) * 100) : 0
  const state = it.status === 'lädt' ? `${STATUS.lädt} · ${pct} %` : it.status === 'pause' ? it.error : STATUS[it.status]
  const meta = info.children[1]
  meta.textContent = `${fmtSize(it.size)} · ${state}${it.error && it.status !== 'pause' ? ` · ${it.error}` : ''}`
  meta.className = `file-meta ${it.status === 'fehler' || it.status === 'abgelehnt' ? 'err' : it.status === 'fertig' ? 'ok' : it.status === 'pause' ? 'wait' : ''}`
  const bar = info.children[2]
  bar.hidden = it.status !== 'lädt'
  bar.value = pct
  act.replaceChildren()
  if (it.status === 'fehler') act.append(button('Erneut', () => retryFailed([it]), `${it.name} erneut senden`))
  if (['bereit', 'wartet', 'pause', 'fehler', 'abgelehnt'].includes(it.status)) act.append(button('Entfernen', () => removeItem(it), `${it.name} entfernen`))
  if (it.status === 'fertig') {
    const ok = document.createElement('span')
    ok.className = 'file-ok'
    ok.textContent = '✓'
    ok.setAttribute('aria-label', 'angekommen')
    act.append(ok)
  }
}

function button(text, onClick, label) {
  const b = document.createElement('button')
  b.type = 'button'
  b.className = 'btn compact'
  b.textContent = text
  if (label) b.setAttribute('aria-label', label)
  b.addEventListener('click', onClick)
  return b
}

/** Stand aller Dateien: „37 von 120 hochgeladen“, Rest, Fehler, Gesamtfortschritt nach Bytes. */
function renderSummary() {
  const list = items.filter((x) => x.status !== 'abgelehnt')
  const rejected = items.length - list.length
  const n = (s) => list.filter((x) => x.status === s).length
  const done = n('fertig')
  const bad = n('fehler')
  const running = busy()
  const total = list.reduce((s, x) => s + x.size, 0)
  const sent = list.reduce((s, x) => s + (x.status === 'fertig' || x.uploaded ? x.size : BUSY.has(x.status) ? x.loaded : 0), 0)
  const started = list.some((x) => x.status !== 'bereit')
  $('batch').hidden = !items.length
  $('batch').dataset.running = String(running)
  $('batch-count').textContent = !list.length ? '' : started ? `${done} von ${list.length} hochgeladen` : `${count(list.length, 'Datei', 'Dateien')}, zusammen ${fmtSize(total)}`
  const detail = []
  if (running) {
    const now = n('lädt')
    if (now) detail.push(`${now} ${now === 1 ? 'lädt' : 'laden'} gerade`)
    if (total > sent) detail.push(`noch ${fmtSize(total - sent)}`)
    if (!navigator.onLine) detail.push('kein Netz')
  }
  if (bad) detail.push(`${bad} fehlgeschlagen`)
  if (rejected) detail.push(`${rejected} nicht möglich`)
  $('batch-detail').textContent = detail.join(' · ')
  const bar = $('batch-bar')
  bar.hidden = !started || !list.length
  bar.value = total ? Math.round((sent / total) * 1000) : 0
  const note = $('batch-note')
  note.hidden = !running
  note.textContent = canWake ? 'Seite bitte offen lassen, bis alles oben ist. Der Bildschirm bleibt so lange an.' : 'Seite bitte offen lassen und das Handy nicht sperren, bis alles oben ist.'
  const again = bad === 1 ? 'Fehlgeschlagene erneut senden' : `${bad} fehlgeschlagene erneut senden`
  // Die Hauptaktion steht im Stand oben (bleibt beim Blättern sichtbar), während des Hochladens nur „erneut“.
  const ready = n('bereit')
  const send = $('batch-send')
  send.hidden = running || (!ready && !bad)
  send.textContent = ready > 1 ? `${ready} Dateien senden` : ready ? 'Senden' : again
  const retry = $('retry-btn')
  retry.hidden = !running || !bad
  retry.textContent = again
  $('clear-btn').hidden = running || !items.length
  $('fields-hint').hidden = list.length < 2
  $('title-label').textContent = list.length > 1 ? 'Titel (optional, wird durchnummeriert)' : 'Titel (optional)'
}

/** Unten nur noch „Senden“ für einen Link ohne Dateien; mit Dateien sendet der Knopf im Stand oben. */
function updateSend() {
  const files = items.some((x) => x.status !== 'abgelehnt')
  const btn = $('send-btn')
  btn.hidden = files
  btn.disabled = files || !$('link-input').value.trim()
}

/** Kleine Vorschauen, eine nach der anderen, nur für Zeilen in Sicht: das Bild wird verkleinert gelesen und gleich wieder freigegeben. */
const previewQueue = []
let previewing = false
async function makePreviews() {
  if (previewing) return
  previewing = true
  try {
    for (let it = previewQueue.shift(); it; it = previewQueue.shift()) {
      if (!items.includes(it)) continue
      try {
        const blob = await it.getBlob()
        if (!blob) continue
        const canvas = it.kind === 'video' ? await videoCanvas(blob) : await thumbCanvas(blob)
        if (canvas && it.el) it.el.firstElementChild.replaceChildren(canvas)
      } catch {
        /* ohne Vorschau weiter */
      }
    }
  } finally {
    previewing = false
  }
}

/** Erstes Bild eines Videos: das Video wird von der Platte gestreamt (Object-URL), nicht in den Speicher gelesen. */
async function videoCanvas(blob) {
  const url = URL.createObjectURL(blob)
  const v = document.createElement('video')
  v.muted = true
  v.playsInline = true
  v.preload = 'metadata'
  try {
    await new Promise((ok, fail) => {
      const t = setTimeout(() => fail(new Error('zu langsam')), 8000)
      v.onloadeddata = () => {
        v.onseeked = () => (clearTimeout(t), ok())
        v.currentTime = Math.min(0.1, (v.duration || 1) / 2)
      }
      v.onerror = () => (clearTimeout(t), fail(new Error('unlesbar')))
      v.src = url
    })
    return drawCover(v, v.videoWidth, v.videoHeight)
  } finally {
    v.removeAttribute('src')
    v.load()
    URL.revokeObjectURL(url)
  }
}

function drawCover(src, w, h) {
  const edge = 96
  const c = document.createElement('canvas')
  c.width = edge
  c.height = edge
  const s = Math.max(edge / w, edge / h)
  c.getContext('2d').drawImage(src, (edge - w * s) / 2, (edge - h * s) / 2, w * s, h * s)
  c.setAttribute('aria-hidden', 'true')
  return c
}

async function thumbCanvas(blob) {
  const edge = 96
  let src
  let close = () => {}
  try {
    src = await createImageBitmap(blob, { resizeWidth: edge * 2, resizeQuality: 'low' })
    close = () => src.close()
  } catch {
    // Ältere Browser: Bild über eine Object-URL, die gleich wieder freigegeben wird.
    const url = URL.createObjectURL(blob)
    src = new Image()
    src.decoding = 'async'
    src.src = url
    try {
      await src.decode()
    } finally {
      close = () => URL.revokeObjectURL(url)
    }
  }
  try {
    return drawCover(src, src.width, src.height)
  } finally {
    close()
  }
}

$('file-input').addEventListener('change', (e) => {
  addFiles(e.target.files ?? [])
  e.target.value = ''
})
$('camera-input').addEventListener('change', (e) => {
  addFiles([...(e.target.files ?? [])].slice(0, 1))
  e.target.value = ''
})
$('link-input').addEventListener('input', () => touch())
$('retry-btn').addEventListener('click', () => retryFailed())
$('clear-btn').addEventListener('click', () => {
  clearItems()
  setMsg($('send-msg'), '')
})

$('send-form').addEventListener('submit', (e) => {
  e.preventDefault()
  sendAll()
})

async function refreshWaiting(data) {
  try {
    const d = data ?? (await (await api('/api/inbox')).json())
    // Gesammelte Einträge zählen je Datei.
    const n = (d.entries ?? []).reduce((s, e) => s + (Array.isArray(e.files) ? e.files.length : 1), 0)
    $('waiting').textContent = n ? `${d.more ? 'Über ' : ''}${n === 1 && !d.more ? 'Eine Referenz wartet' : `${n} Referenzen warten`} darauf, dass BaxOS sie abholt.` : 'Nichts wartet. BaxOS hat alles abgeholt.'
  } catch {
    $('waiting').textContent = ''
  }
}

/** Über „Teilen → BaxOS“ (Android) angekommen: der Service Worker hat die Dateien im Teilen-Speicher abgelegt. */
async function takeShared() {
  if (!new URLSearchParams(location.search).has('geteilt') || !('caches' in window)) return
  history.replaceState(null, '', '/')
  const cache = await caches.open(SHARE_CACHE)
  const meta = await cache.match('/geteilt/meta')
  let n = 0
  if (meta) {
    const m = await meta.json()
    n = Number(m.files) || 0
    if (m.title) $('title-input').value = m.title.slice(0, 120)
    const link = [m.url, m.text].map((x) => /https?:\/\/\S+/.exec(x ?? '')?.[0]).find(Boolean)
    if (link) $('link-input').value = link
    else if (m.text) $('note-input').value = m.text.slice(0, 2000)
    await cache.delete('/geteilt/meta')
  }
  for (let i = 0; i < n; i++) {
    const key = `/geteilt/datei/${i}`
    const r = await cache.match(key)
    if (!r) continue
    // Nur Name, Größe und Typ merken; die Datei selbst bleibt im Speicher des Browsers, bis sie hochgeladen ist.
    addItem({
      name: decodeURIComponent(r.headers.get('x-name') ?? 'geteilt'),
      size: Number(r.headers.get('x-size') ?? 0),
      type: r.headers.get('content-type') ?? '',
      getBlob: async () => (await (await caches.open(SHARE_CACHE)).match(key))?.blob() ?? null,
      release: async () => (await caches.open(SHARE_CACHE)).delete(key)
    })
  }
  setMsg($('send-msg'), n > 1 ? `${n} Dateien geteilt. Auf Wunsch Kategorie wählen, dann senden.` : 'Geteilt. Auf Wunsch Kategorie wählen, dann senden.')
}

// ── Neue Fassung der Seite ─────────────────────────────────────────────────

let swReg = null
/** Nach „Neu ausrollen“ in BaxOS: der neue Service Worker übernimmt. Ist gerade nichts gewählt, gleich neu laden. */
function registerWorker() {
  if (!('serviceWorker' in navigator)) return
  const hadController = !!navigator.serviceWorker.controller
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController && !items.length) location.reload()
  })
  void navigator.serviceWorker
    .register('/sw.js')
    .then((r) => (swReg = r))
    .catch(() => {})
}
async function checkUpdate() {
  if (busy() || items.length) return
  await swReg?.update().catch(() => {})
}

// ── Board ansehen (nur lesen) ──────────────────────────────────────────────

async function loadBoard() {
  $('board-msg').className = 'muted'
  $('board-msg').textContent = 'Lädt'
  try {
    const res = await api('/api/board')
    if (!res.ok) throw new Error(await errorText(res, 'Das Board ließ sich nicht laden.'))
    const b = await res.json()
    boardCards = b.cards ?? []
    releaseThumbs(new Set(boardCards.map((c) => c.thumb).filter(Boolean)))
    $('board-msg').textContent = boardCards.length ? (b.updatedAt ? `Stand ${new Date(b.updatedAt).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })}` : '') : 'Noch nichts da. BaxOS schickt das Board, sobald es läuft.'
    renderFilters()
    renderGrid()
  } catch (err) {
    if (err.message !== '401') setMsg($('board-msg'), err.message || 'Keine Verbindung.', true)
  }
}

function renderFilters() {
  const box = $('filters')
  box.replaceChildren()
  for (const c of ['Alle', ...CATEGORIES]) {
    const n = c === 'Alle' ? boardCards.length : boardCards.filter((x) => x.category === c).length
    if (c !== 'Alle' && !n) continue
    const b = document.createElement('button')
    b.className = 'pill'
    b.type = 'button'
    b.textContent = `${c} ${n}`
    b.setAttribute('aria-pressed', String(filter === c))
    b.addEventListener('click', () => {
      filter = c
      renderFilters()
      renderGrid()
    })
    box.append(b)
  }
}

const KIND = { image: 'Bild', url: 'Link', text: 'Text', artifact: 'Artifact', video: 'Video', model: '3D-Modell' }

async function thumbUrl(h) {
  if (thumbUrls.has(h)) return thumbUrls.get(h)
  const p = api(`/api/thumb?h=${h}`)
    .then(async (r) => (r.ok ? URL.createObjectURL(await r.blob()) : ''))
    .catch(() => '')
    .then((u) => {
      // Fehler nicht dauerhaft merken: beim nächsten Anzeigen noch einmal versuchen.
      if (!u) thumbUrls.delete(h)
      return u
    })
  thumbUrls.set(h, p)
  return p
}

/** Gibt die Object-URLs der Vorschaubilder frei, die nicht mehr im Board stehen. */
function releaseThumbs(keep) {
  for (const [h, p] of thumbUrls) {
    if (keep.has(h)) continue
    thumbUrls.delete(h)
    void p.then((u) => u && URL.revokeObjectURL(u))
  }
}

const seen = new IntersectionObserver(
  (items) => {
    for (const it of items) {
      if (!it.isIntersecting) continue
      seen.unobserve(it.target)
      void thumbUrl(it.target.dataset.h).then((u) => u && (it.target.src = u))
    }
  },
  { rootMargin: '400px' }
)

function renderGrid() {
  const grid = $('grid')
  grid.replaceChildren()
  for (const c of boardCards.filter((x) => filter === 'Alle' || x.category === filter)) {
    const li = document.createElement('li')
    const b = document.createElement('button')
    b.className = 'tile'
    b.type = 'button'
    if (c.thumb) {
      const img = document.createElement('img')
      img.className = 'thumb'
      img.alt = ''
      img.dataset.h = c.thumb
      seen.observe(img)
      b.append(img)
    } else {
      const d = document.createElement('div')
      d.className = 'noimg'
      d.textContent = KIND[c.kind] ?? ''
      b.append(d)
    }
    const cap = document.createElement('div')
    cap.className = 'cap'
    cap.textContent = c.title || KIND[c.kind] || 'Karte'
    const meta = document.createElement('span')
    meta.textContent = c.category
    cap.append(meta)
    b.append(cap)
    b.addEventListener('click', () => void openDetail(c))
    li.append(b)
    grid.append(li)
  }
}

async function openDetail(c) {
  $('detail-title').textContent = c.title || KIND[c.kind] || 'Karte'
  $('detail-meta').textContent = [KIND[c.kind], c.category, ...(c.tags ?? [])].filter(Boolean).join(' · ')
  $('detail-note').textContent = c.note ?? ''
  const a = $('detail-link')
  a.hidden = !c.url
  if (c.url) a.href = c.url
  const media = $('detail-media')
  media.replaceChildren()
  if (c.thumb) {
    const img = document.createElement('img')
    img.alt = c.title ?? ''
    img.src = await thumbUrl(c.thumb)
    media.append(img)
  }
  $('detail').showModal()
}

// ── Start ──────────────────────────────────────────────────────────────────

async function start() {
  const fresh = takeKeyFromHash()
  registerWorker()
  await takeShared().catch(() => {})
  if (fresh) {
    // Neuer Kopplungs-Link: erst gegen /api/inbox prüfen, dann speichern. Sonst bleibt der bisherige Schlüssel.
    const before = key
    key = fresh
    try {
      const res = await api('/api/inbox')
      if (res.ok) {
        localStorage.setItem(KEY_NAME, fresh)
        showApp()
        void refreshWaiting(await res.json())
        return
      }
      key = before
      return showPairing(await errorText(res, 'Der Kopplungs-Link wurde nicht angenommen.'))
    } catch (err) {
      key = before
      // 401: api() zeigt die Kopplung schon an.
      if (err.message !== '401') showPairing('Keine Verbindung. Öffne den Kopplungs-Link noch einmal, sobald du online bist.')
      return
    }
  }
  if (!key) return showPairing()
  try {
    const res = await api('/api/inbox')
    if (!res.ok) return showPairing(await errorText(res, 'Die Cloud antwortet nicht.'))
    showApp()
    void refreshWaiting(await res.json())
  } catch (err) {
    // Offline: die Ansicht zeigen, Senden meldet den Fehler selbst.
    if (err.message !== '401') {
      showApp()
      $('waiting').textContent = 'Keine Verbindung zur Cloud.'
    }
  }
}
void start()
// Kopplungs-Link in einem schon offenen Tab: nur der Teil nach # ändert sich, die Seite lädt nicht neu.
window.addEventListener('hashchange', () => {
  if (keyFrom(location.hash)) void start()
})
