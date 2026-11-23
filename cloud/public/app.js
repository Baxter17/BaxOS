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
/** Grenzen wie in BaxOS (cloud/api/_lib.js LIMITS): Bilder 50 MB, Videos 2 GB. */
const MAX = { image: 50 * MB, video: 2048 * MB }
/** Höchstens so viele Dateien auf einmal, gleichzeitig laufen höchstens zwei Uploads. */
const MAX_FILES = 30
const PARALLEL = 2
const IMAGE_EXT = /\.(png|jpe?g|webp|gif|heic|heif)$/i
const VIDEO_EXT = /\.(mp4|m4v|webm|mov)$/i

/**
 * Gewählte Dateien. Jede Zeile hält nur einen Verweis auf die Datei (File oder Eintrag im Teilen-Speicher), nie
 * ihren Inhalt: hochgeladen wird in Stücken direkt von der Platte (File.slice), Vorschauen sind kleine Canvas.
 */
let items = []
let sending = false
let nextId = 1

const fmtSize = (n) => (n >= 1024 * MB ? `${(n / 1024 / MB).toLocaleString('de-DE', { maximumFractionDigits: 1 })} GB` : n >= MB ? `${(n / MB).toLocaleString('de-DE', { maximumFractionDigits: 1 })} MB` : `${Math.max(1, Math.round(n / 1024))} KB`)
const kindOf = (name, type) => (String(type).startsWith('video/') || VIDEO_EXT.test(name) ? 'video' : String(type).startsWith('image/') || IMAGE_EXT.test(name) ? 'image' : '')

/** Neue Zeile. getBlob liefert die Datei erst, wenn sie gebraucht wird; release gibt den Teilen-Speicher frei. */
function addItem({ name, size, type, getBlob, release }) {
  const kind = kindOf(name, type)
  const it = { id: nextId++, name: name || (kind === 'video' ? 'Video' : 'Foto'), size, type, kind, getBlob, release, status: 'bereit', progress: 0, error: '' }
  if (!kind) Object.assign(it, { status: 'abgelehnt', error: 'Nur Bilder und Videos.' })
  else if (!size) Object.assign(it, { status: 'abgelehnt', error: 'Die Datei ist leer.' })
  else if (size > MAX[kind]) Object.assign(it, { status: 'abgelehnt', error: kind === 'image' ? 'Bilder höchstens 50 MB.' : 'Videos höchstens 2 GB.' })
  items.push(it)
  return it
}

function addFiles(list) {
  // Nach einer fertigen Runde beginnt die Auswahl neu.
  if (!sending && items.length && items.every((x) => x.status === 'fertig' || x.status === 'abgelehnt')) clearItems()
  const room = MAX_FILES - items.length
  const files = [...list]
  for (const f of files.slice(0, Math.max(0, room))) addItem({ name: f.name, size: f.size, type: f.type, getBlob: async () => f })
  if (files.length > room) setMsg($('send-msg'), `Höchstens ${MAX_FILES} Dateien auf einmal. ${files.length - Math.max(0, room)} nicht übernommen.`, true)
  else setMsg($('send-msg'), '')
  renderItems()
  void makePreviews()
}

function removeItem(it) {
  items = items.filter((x) => x !== it)
  void it.release?.()
  it.el?.remove()
  renderItems()
}

function clearItems() {
  for (const it of items) void it.release?.()
  items = []
  $('file-list').replaceChildren()
}

const STATUS = { bereit: 'bereit', wartet: 'wartet', lädt: 'lädt hoch', fertig: 'angekommen', fehler: 'fehlgeschlagen', abgelehnt: 'nicht möglich' }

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
  }
  const [, info, act] = it.el.children
  it.el.dataset.status = it.status
  const meta = info.children[1]
  meta.textContent = `${fmtSize(it.size)} · ${it.status === 'lädt' ? `${it.progress} %` : STATUS[it.status]}${it.error ? ` · ${it.error}` : ''}`
  meta.className = `file-meta ${it.status === 'fehler' || it.status === 'abgelehnt' ? 'err' : it.status === 'fertig' ? 'ok' : ''}`
  const bar = info.children[2]
  bar.hidden = it.status !== 'lädt'
  bar.value = it.progress
  act.replaceChildren()
  if (it.status === 'fehler' && !sending) act.append(button('Erneut', () => void sendAll([it])))
  if (['bereit', 'fehler', 'abgelehnt'].includes(it.status) && !sending) act.append(button('Entfernen', () => removeItem(it), `${it.name} entfernen`))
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

function renderItems() {
  for (const it of items) renderRow(it)
  const n = items.filter((x) => x.status !== 'abgelehnt').length
  const sum = $('file-sum')
  sum.hidden = !items.length
  const total = items.reduce((s, x) => s + (x.status === 'abgelehnt' ? 0 : x.size), 0)
  sum.textContent = items.length ? `${n === 1 ? 'Eine Datei' : `${n} Dateien`}, zusammen ${fmtSize(total)}` : ''
  $('title-label').textContent = n > 1 ? 'Titel-Präfix (optional, wird durchnummeriert)' : 'Titel'
  updateSend()
}

function updateSend() {
  const open = items.filter((x) => x.status === 'bereit' || x.status === 'fehler')
  const failed = items.some((x) => x.status === 'fehler')
  const btn = $('send-btn')
  btn.disabled = sending || (!open.length && !(items.length === 0 && $('link-input').value.trim()))
  btn.textContent = sending ? 'Sendet' : failed && open.every((x) => x.status === 'fehler') ? 'Fehlgeschlagene erneut senden' : open.length > 1 ? `${open.length} Dateien senden` : 'Senden'
}

/** Kleine Vorschauen, eine nach der anderen: das Bild wird verkleinert gelesen und gleich wieder freigegeben. */
let previewing = false
async function makePreviews() {
  if (previewing) return
  previewing = true
  try {
    for (;;) {
      const it = items.find((x) => x.kind && !x.preview && x.status !== 'abgelehnt')
      if (!it) break
      it.preview = true
      try {
        const blob = await it.getBlob()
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
$('link-input').addEventListener('input', updateSend)

/** Anfrage mit Upload-Fortschritt (XHR liest den Inhalt selbst von der Platte). Gibt den Antworttext zurück. */
function xhrSend(method, url, headers, body, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open(method, url)
    for (const [k, v] of Object.entries(headers ?? {})) xhr.setRequestHeader(k, v)
    if (onProgress) xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded)
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve(xhr.responseText) : reject(new Error(`Upload abgelehnt (${xhr.status}).`)))
    xhr.onerror = () => reject(new Error('Upload abgebrochen. Prüf die Verbindung.'))
    xhr.send(body)
  })
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/**
 * Große Dateien in Teilen (Multipart über die vorab signierte Adresse, wie im SDK von Vercel Blob): anlegen, jeden
 * Teil per File.slice hochladen (bis zu dreimal), abschließen. Im Speicher liegt höchstens ein Teil.
 */
async function uploadParts(slot, blob, onProgress) {
  const { url, partSize } = slot.multipart
  const post = async (headers, body, progress) => JSON.parse(await xhrSend('POST', url, { ...slot.headers, ...headers }, body, progress))
  const { key, uploadId } = await post({ 'x-mpu-action': 'create' })
  const ids = { 'x-mpu-upload-id': uploadId, 'x-mpu-key': encodeURIComponent(key) }
  const parts = []
  let done = 0
  for (let i = 0, n = 1; i < blob.size; i += partSize, n++) {
    const part = blob.slice(i, Math.min(blob.size, i + partSize))
    for (let attempt = 1; ; attempt++) {
      try {
        const r = await post({ 'x-mpu-action': 'upload', 'x-mpu-part-number': String(n), ...ids }, part, (loaded) => onProgress(done + loaded))
        parts.push({ etag: r.etag, partNumber: n })
        break
      } catch (err) {
        if (attempt >= 3) throw err
        await sleep(1500 * attempt)
      }
    }
    done += part.size
    onProgress(done)
  }
  await post({ 'x-mpu-action': 'complete', 'content-type': 'application/json', ...ids }, JSON.stringify(parts))
}

/** Eine Datei: Upload-Adresse holen, hochladen (ganz oder in Teilen), Eintrag anlegen. Wirft bei Fehlern. */
async function sendItem(it, common, title) {
  if (!it.uploaded) {
    const blob = await it.getBlob()
    if (!blob) throw new Error('Die Datei ist nicht mehr da. Bitte neu wählen.')
    const res = await api('/api/upload', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: it.name, size: blob.size, type: blob.type || it.type }) })
    if (!res.ok) throw new Error(await errorText(res, 'Die Datei wurde nicht angenommen.'))
    const slot = await res.json()
    const progress = (loaded) => {
      it.progress = Math.min(100, Math.round((loaded / blob.size) * 100))
      renderRow(it)
    }
    if (slot.multipart) await uploadParts(slot, blob, progress)
    else await xhrSend('PUT', slot.url, slot.headers, blob, progress)
    it.uploaded = { pathname: slot.pathname, name: it.name }
  }
  const res = await api('/api/inbox', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...common, title, file: it.uploaded }) })
  if (!res.ok) throw new Error(await errorText(res, 'Nicht gespeichert.'))
}

/** Sendet die offenen Dateien, höchstens zwei gleichzeitig. Ein Fehler hält die anderen nicht auf. */
async function sendAll(only) {
  if (sending) return
  const msg = $('send-msg')
  const common = { category: cat.value, note: $('note-input').value, link: $('link-input').value.trim() }
  const prefix = $('title-input').value.trim()
  const sendable = items.filter((x) => x.status !== 'abgelehnt')
  const todo = (only ?? sendable).filter((x) => x.status === 'bereit' || x.status === 'fehler')
  if (!sendable.length) {
    // Nur ein Link
    if (!common.link) return
    sending = true
    updateSend()
    try {
      const res = await api('/api/inbox', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...common, title: prefix }) })
      if (!res.ok) throw new Error(await errorText(res, 'Nicht gespeichert.'))
      $('send-form').reset()
      setMsg(msg, 'Gesendet. Landet im Eingang, sobald BaxOS läuft.')
      void refreshWaiting()
    } catch (err) {
      if (err.message !== '401') setMsg(msg, err.message || 'Keine Verbindung.', true)
    } finally {
      sending = false
      updateSend()
    }
    return
  }
  sending = true
  setMsg(msg, '')
  for (const it of todo) Object.assign(it, { status: 'wartet', error: '', progress: 0 })
  renderItems()
  const queue = [...todo]
  const worker = async () => {
    for (let it = queue.shift(); it; it = queue.shift()) {
      it.status = 'lädt'
      renderRow(it)
      const n = sendable.indexOf(it) + 1
      const title = sendable.length > 1 ? (prefix ? `${prefix} ${n}` : '') : prefix
      try {
        await sendItem(it, common, title)
        it.status = 'fertig'
        // Datei aus dem Teilen-Speicher sofort freigeben, der Verweis wird nicht mehr gebraucht.
        void it.release?.()
        it.getBlob = async () => null
      } catch (err) {
        it.status = 'fehler'
        it.error = err.message === '401' ? 'Schlüssel abgelehnt.' : err.message || 'Keine Verbindung.'
      }
      renderRow(it)
    }
  }
  await Promise.all(Array.from({ length: Math.min(PARALLEL, queue.length) }, worker))
  sending = false
  const ok = sendable.filter((x) => x.status === 'fertig').length
  const failed = sendable.length - ok
  renderItems()
  if (!failed) {
    $('send-form').reset()
    renderItems()
    setMsg(msg, `${ok} von ${sendable.length} angekommen. ${ok === 1 ? 'Landet' : 'Landen'} im Eingang, sobald BaxOS läuft.`)
  } else setMsg(msg, `${ok} von ${sendable.length} angekommen. ${failed === 1 ? 'Eine Datei ist' : `${failed} Dateien sind`} fehlgeschlagen: „Erneut“ versucht es noch einmal.`, true)
  void refreshWaiting()
}

$('send-form').addEventListener('submit', (e) => {
  e.preventDefault()
  void sendAll()
})

async function refreshWaiting(data) {
  try {
    const d = data ?? (await (await api('/api/inbox')).json())
    const n = d.entries?.length ?? 0
    $('waiting').textContent = n ? `${n === 1 ? 'Ein Eintrag wartet' : `${n} Einträge warten`} darauf, dass BaxOS sie abholt.` : 'Nichts wartet. BaxOS hat alles abgeholt.'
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
  let count = 0
  if (meta) {
    const m = await meta.json()
    count = Number(m.files) || 0
    if (m.title) $('title-input').value = m.title.slice(0, 120)
    const link = [m.url, m.text].map((x) => /https?:\/\/\S+/.exec(x ?? '')?.[0]).find(Boolean)
    if (link) $('link-input').value = link
    else if (m.text) $('note-input').value = m.text.slice(0, 2000)
    await cache.delete('/geteilt/meta')
  }
  for (let i = 0; i < Math.min(count, MAX_FILES); i++) {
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
  renderItems()
  void makePreviews()
  setMsg($('send-msg'), count > 1 ? `${count} Dateien geteilt. Kategorie wählen und senden.` : 'Geteilt. Kategorie wählen und senden.')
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
  if ('serviceWorker' in navigator) void navigator.serviceWorker.register('/sw.js').catch(() => {})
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
