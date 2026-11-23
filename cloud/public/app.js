// BaxOS Cloud: Sammeln vom Handy und Board ansehen. Ohne Bibliotheken, der Schlüssel bleibt in diesem Browser.
const CATEGORIES = ['UI-Design', 'Content', 'Marketing', 'Motion', 'Coding', 'Sonstiges']
const KEY_NAME = 'baxos-key'
const SHARE_CACHE = 'baxos-share'
const $ = (id) => document.getElementById(id)

let key = localStorage.getItem(KEY_NAME) ?? ''
let file = null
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

function setFile(f) {
  file = f
  $('file-name').textContent = f ? f.name || 'Kamera' : 'Keine Datei gewählt'
  $('file-clear').hidden = !f
  const img = $('file-preview')
  if (img.src) URL.revokeObjectURL(img.src)
  if (f && f.type.startsWith('image/')) {
    img.src = URL.createObjectURL(f)
    img.hidden = false
  } else {
    img.removeAttribute('src')
    img.hidden = true
  }
  updateSend()
}

function updateSend() {
  $('send-btn').disabled = !file && !$('link-input').value.trim()
}
$('file-input').addEventListener('change', (e) => setFile(e.target.files?.[0] ?? null))
$('file-clear').addEventListener('click', () => {
  $('file-input').value = ''
  setFile(null)
})
$('link-input').addEventListener('input', updateSend)

/** Lädt die Datei mit Fortschritt an die vorab signierte Adresse. */
function putFile(url, headers, body, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('PUT', url)
    for (const [k, v] of Object.entries(headers ?? {})) xhr.setRequestHeader(k, v)
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100))
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`Upload abgelehnt (${xhr.status}).`)))
    xhr.onerror = () => reject(new Error('Upload abgebrochen. Prüf die Verbindung.'))
    xhr.send(body)
  })
}

$('send-form').addEventListener('submit', async (e) => {
  e.preventDefault()
  const btn = $('send-btn')
  const msg = $('send-msg')
  const progress = $('progress')
  btn.disabled = true
  setMsg(msg, '')
  try {
    let uploaded
    if (file) {
      const res = await api('/api/upload', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: file.name || 'kamera', size: file.size, type: file.type }) })
      if (!res.ok) throw new Error(await errorText(res, 'Die Datei wurde nicht angenommen.'))
      const slot = await res.json()
      progress.hidden = false
      progress.value = 0
      await putFile(slot.url, slot.headers, file, (p) => (progress.value = p))
      uploaded = { pathname: slot.pathname, name: file.name || slot.pathname.split('/').pop() }
    }
    const body = { title: $('title-input').value, category: cat.value, note: $('note-input').value, link: $('link-input').value.trim(), ...(uploaded ? { file: uploaded } : {}) }
    const res = await api('/api/inbox', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    if (!res.ok) throw new Error(await errorText(res, 'Nicht gespeichert.'))
    $('send-form').reset()
    setFile(null)
    setMsg(msg, 'Gesendet. Landet im Eingang, sobald BaxOS läuft.')
    void refreshWaiting()
  } catch (err) {
    if (err.message !== '401') setMsg(msg, err.message || 'Keine Verbindung.', true)
  } finally {
    progress.hidden = true
    updateSend()
  }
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

/** Über „Teilen → BaxOS“ (Android) angekommen: der Service Worker hat es zwischengelegt. */
async function takeShared() {
  if (!new URLSearchParams(location.search).has('geteilt') || !('caches' in window)) return
  history.replaceState(null, '', '/')
  const cache = await caches.open(SHARE_CACHE)
  const meta = await cache.match('/geteilt/meta')
  const f = await cache.match('/geteilt/datei')
  if (meta) {
    const m = await meta.json()
    if (m.title) $('title-input').value = m.title.slice(0, 120)
    const link = [m.url, m.text].map((x) => /https?:\/\/\S+/.exec(x ?? '')?.[0]).find(Boolean)
    if (link) $('link-input').value = link
    else if (m.text) $('note-input').value = m.text.slice(0, 2000)
  }
  if (f) {
    const blob = await f.blob()
    setFile(new File([blob], decodeURIComponent(f.headers.get('x-name') ?? 'geteilt'), { type: blob.type }))
  }
  await caches.delete(SHARE_CACHE)
  updateSend()
  setMsg($('send-msg'), 'Geteilt. Kategorie wählen und senden.')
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
