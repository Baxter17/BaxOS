// Blob-Attrappe im Speicher, für Tests und den lokalen Probelauf (dev/server.mjs). Wird nicht ausgerollt.
import { randomBytes } from 'node:crypto'

export function memoryStore(base = 'http://blob.local') {
  const blobs = new Map()
  const pending = new Map()
  const stream = (buf) => new Response(buf).body
  return {
    blobs,
    async put(pathname, data, contentType, overwrite) {
      if (!overwrite && blobs.has(pathname)) throw new Error('Gibt es schon.')
      blobs.set(pathname, { data: Buffer.from(data), contentType, uploadedAt: new Date() })
    },
    async get(pathname) {
      const b = blobs.get(pathname)
      return b ? { stream: stream(b.data), contentType: b.contentType, size: b.data.length } : null
    },
    async head(pathname) {
      const b = blobs.get(pathname)
      return b ? { size: b.data.length, contentType: b.contentType } : null
    },
    async list(prefix) {
      return [...blobs.entries()].filter(([p]) => p.startsWith(prefix)).map(([pathname, b]) => ({ pathname, size: b.data.length, uploadedAt: b.uploadedAt }))
    },
    async del(pathnames) {
      for (const p of pathnames) blobs.delete(p)
    },
    async presignPut(pathname, { maxBytes, contentType }) {
      const token = randomBytes(12).toString('hex')
      pending.set(token, { pathname, maxBytes, contentType })
      return { url: `${base}/_blob/put?token=${token}`, headers: { 'x-api-version': '13', 'x-vercel-blob-access': 'private', 'x-content-type': contentType } }
    },
    /** Nimmt den Upload an der signierten Adresse an, wie es Vercel Blob tun würde. */
    acceptPut(token, data) {
      const p = pending.get(token)
      if (!p) return { status: 403, body: { error: 'Ungültige Signatur.' } }
      if (data.length > p.maxBytes) return { status: 400, body: { error: 'file_too_large' } }
      if (blobs.has(p.pathname)) return { status: 400, body: { error: 'Gibt es schon.' } }
      pending.delete(token)
      blobs.set(p.pathname, { data: Buffer.from(data), contentType: p.contentType, uploadedAt: new Date() })
      return { status: 200, body: { pathname: p.pathname, url: `${base}/${p.pathname}`, contentType: p.contentType } }
    }
  }
}
