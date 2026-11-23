// Lokaler Probelauf ohne Vercel: dieselben Funktionen, Blob-Attrappe im Speicher, Seite aus public/.
// Aufruf: BAXOS_KEY=<mind. 32 Zeichen> node cloud/dev/server.mjs [port]
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as lib from '../api/_lib.js'
import { memoryStore } from './memoryStore.js'

const here = fileURLToPath(new URL('.', import.meta.url))
const pub = join(here, '..', 'public')
const port = Number(process.argv[2] ?? process.env.PORT ?? 8787)
const base = `http://127.0.0.1:${port}`
const store = memoryStore(base)
lib.setStore(store)

const ROUTES = { upload: lib.upload, inbox: lib.inbox, file: lib.file, board: lib.board, thumb: lib.thumb }
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json' }

const body = (req) =>
  new Promise((resolve, reject) => {
    const parts = []
    req.on('data', (c) => parts.push(c))
    req.on('end', () => resolve(Buffer.concat(parts)))
    req.on('error', reject)
  })

createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', base)
    if (url.pathname === '/_blob/put' && req.method === 'PUT') {
      const r = store.acceptPut(url.searchParams.get('token') ?? '', await body(req))
      res.writeHead(r.status, { 'Content-Type': 'application/json' }).end(JSON.stringify(r.body))
      return
    }
    const m = /^\/api\/(\w+)$/.exec(url.pathname)
    if (m && ROUTES[m[1]]) {
      const data = req.method === 'GET' || req.method === 'HEAD' ? undefined : await body(req)
      const headers = new Headers()
      for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v)
      const out = await lib.handle(ROUTES[m[1]], new Request(url, { method: req.method, headers, body: data }))
      res.writeHead(out.status, Object.fromEntries(out.headers))
      res.end(Buffer.from(await out.arrayBuffer()))
      return
    }
    const rel = url.pathname === '/' ? 'index.html' : normalize(url.pathname).replace(/^[/\\]+/, '')
    if (rel.includes('..')) return void res.writeHead(400).end()
    const data = await readFile(join(pub, rel)).catch(() => null)
    if (!data) return void res.writeHead(404).end('Nicht gefunden')
    res.writeHead(200, { 'Content-Type': TYPES[extname(rel)] ?? 'application/octet-stream' }).end(data)
  } catch (err) {
    res.writeHead(500).end(String(err instanceof Error ? err.message : err))
  }
}).listen(port, '127.0.0.1', () => console.log(`BaxOS Cloud lokal: ${base}`))
