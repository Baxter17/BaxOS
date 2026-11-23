// Service Worker: hält die Seite offline bereit und nimmt „Teilen → BaxOS“ (Android) entgegen.
// Schnittstellen (/api/) gehen nie in den Speicher.
const VERSION = 'baxos-cloud-1'
const SHELL = ['/', '/index.html', '/app.js', '/style.css', '/manifest.webmanifest', '/icon.svg', '/icon-192.png', '/icon-512.png']
const SHARE_CACHE = 'baxos-share'

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches
      .open(VERSION)
      .then((c) => c.addAll(SHELL))
      .then(() => self.skipWaiting())
  )
})

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION && k !== SHARE_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  )
})

/** Geteiltes zwischenlegen, die Seite holt es mit ?geteilt=1 ab und zeigt es im Formular. */
async function takeShare(request) {
  const form = await request.formData()
  const cache = await caches.open(SHARE_CACHE)
  const meta = { title: String(form.get('title') ?? ''), text: String(form.get('text') ?? ''), url: String(form.get('url') ?? '') }
  await cache.put('/geteilt/meta', new Response(JSON.stringify(meta), { headers: { 'Content-Type': 'application/json' } }))
  const f = form.get('file')
  if (f && typeof f === 'object' && f.size > 0) await cache.put('/geteilt/datei', new Response(f, { headers: { 'Content-Type': f.type || 'application/octet-stream', 'x-name': encodeURIComponent(f.name || 'geteilt') } }))
  else await cache.delete('/geteilt/datei')
  return Response.redirect('/?geteilt=1', 303)
}

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url)
  if (url.origin !== location.origin) return
  if (url.pathname === '/share' && e.request.method === 'POST') return e.respondWith(takeShare(e.request))
  if (e.request.method !== 'GET' || url.pathname.startsWith('/api/')) return
  // Erst das Netz (neue Fassung nach dem Ausrollen), ohne Netz der Speicher.
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok && SHELL.includes(url.pathname)) {
          const copy = res.clone()
          void caches.open(VERSION).then((c) => c.put(e.request, copy))
        }
        return res
      })
      .catch(() => caches.match(e.request).then((r) => r ?? caches.match('/index.html')))
  )
})
