// Blob-Attrappe im Speicher, für Tests und den lokalen Probelauf (dev/server.mjs). Wird nicht ausgerollt.
// Große Dateien liegen als Liste von Stücken (wie die Teile eines Multipart-Uploads) und werden gestreamt ausgeliefert,
// nie zu einem Puffer zusammengefügt.
import { randomBytes } from 'node:crypto'

const sizeOf = (parts) => parts.reduce((n, p) => n + p.length, 0)

/** Liefert die Stücke nacheinander als Web-Stream aus. */
function streamOf(parts) {
  let i = 0
  return new ReadableStream({
    pull(c) {
      if (i < parts.length) c.enqueue(new Uint8Array(parts[i].buffer, parts[i].byteOffset, parts[i].length)), i++
      else c.close()
    }
  })
}

export function memoryStore(base = 'http://blob.local') {
  const blobs = new Map()
  const pending = new Map()
  const uploads = new Map()
  const reads = new Map()
  const entry = (parts, contentType) => ({ parts, contentType, uploadedAt: new Date(), get data() { return Buffer.concat(parts) } })
  return {
    blobs,
    async put(pathname, data, contentType, overwrite) {
      if (!overwrite && blobs.has(pathname)) throw new Error('Gibt es schon.')
      blobs.set(pathname, entry([Buffer.from(data)], contentType))
    },
    async get(pathname) {
      const b = blobs.get(pathname)
      return b ? { stream: streamOf(b.parts), contentType: b.contentType, size: sizeOf(b.parts) } : null
    },
    async head(pathname) {
      const b = blobs.get(pathname)
      return b ? { size: sizeOf(b.parts), contentType: b.contentType } : null
    },
    async list(prefix) {
      return [...blobs.entries()].filter(([p]) => p.startsWith(prefix)).map(([pathname, b]) => ({ pathname, size: sizeOf(b.parts), uploadedAt: b.uploadedAt }))
    },
    async del(pathnames) {
      for (const p of pathnames) blobs.delete(p)
    },
    async presignPut(pathname, { maxBytes, contentType }) {
      const token = randomBytes(12).toString('hex')
      pending.set(token, { pathname, maxBytes, contentType })
      return { url: `${base}/_blob/put?token=${token}`, mpuUrl: `${base}/_blob/mpu?token=${token}`, headers: { 'x-api-version': '13', 'x-vercel-blob-access': 'private', 'x-content-type': contentType } }
    },
    async presignGet(pathname, { validMs }) {
      const token = randomBytes(12).toString('hex')
      reads.set(token, { pathname, until: Date.now() + validMs })
      return `${base}/_blob/get?token=${token}`
    },
    /** Lesen über die signierte Adresse: gestreamt, wie es Vercel Blob tun würde. */
    acceptGet(token) {
      const r = reads.get(token)
      const b = r && r.until > Date.now() ? blobs.get(r.pathname) : null
      if (!b) return null
      return { stream: streamOf(b.parts), contentType: b.contentType, size: sizeOf(b.parts) }
    },
    /** Nimmt den Upload an der signierten Adresse an, wie es Vercel Blob tun würde. data: Puffer oder Liste von Stücken. */
    acceptPut(token, data) {
      const p = pending.get(token)
      if (!p) return { status: 403, body: { error: 'Ungültige Signatur.' } }
      const parts = Array.isArray(data) ? data : [Buffer.from(data)]
      if (sizeOf(parts) > p.maxBytes) return { status: 400, body: { error: 'file_too_large' } }
      if (blobs.has(p.pathname)) return { status: 400, body: { error: 'Gibt es schon.' } }
      pending.delete(token)
      blobs.set(p.pathname, entry(parts, p.contentType))
      return { status: 200, body: { pathname: p.pathname, url: `${base}/${p.pathname}`, contentType: p.contentType } }
    },
    /**
     * Multipart wie /mpu bei Vercel Blob: action aus x-mpu-action (create, upload, complete).
     * headers: Kopfzeilen der Anfrage (klein geschrieben), data: Inhalt des Teils oder die Teileliste (JSON).
     */
    acceptMpu(token, headers, data) {
      const p = pending.get(token)
      if (!p) return { status: 403, body: { error: 'Ungültige Signatur.' } }
      const action = headers['x-mpu-action']
      if (action === 'create') {
        const uploadId = randomBytes(8).toString('hex')
        uploads.set(uploadId, { token, key: p.pathname, parts: new Map() })
        return { status: 200, body: { key: p.pathname, uploadId } }
      }
      const u = uploads.get(headers['x-mpu-upload-id'] ?? '')
      if (!u || u.token !== token || decodeURIComponent(headers['x-mpu-key'] ?? '') !== u.key) return { status: 400, body: { error: 'Unbekannter Upload.' } }
      if (action === 'upload') {
        const n = Number(headers['x-mpu-part-number'])
        if (!Number.isInteger(n) || n < 1 || n > 10000) return { status: 400, body: { error: 'Ungültige Teilnummer.' } }
        const buf = Buffer.from(data)
        u.parts.set(n, buf)
        if (sizeOf([...u.parts.values()]) > p.maxBytes) {
          uploads.delete(headers['x-mpu-upload-id'])
          return { status: 400, body: { error: 'file_too_large' } }
        }
        return { status: 200, body: { etag: `"${n}-${buf.length}"` } }
      }
      if (action === 'complete') {
        let list
        try {
          list = JSON.parse(Buffer.from(data).toString('utf8'))
        } catch {
          return { status: 400, body: { error: 'Teileliste unlesbar.' } }
        }
        const ordered = [...list].sort((a, b) => a.partNumber - b.partNumber)
        const parts = []
        for (const [i, x] of ordered.entries()) {
          const buf = u.parts.get(x.partNumber)
          if (!buf || x.partNumber !== i + 1 || x.etag !== `"${x.partNumber}-${buf.length}"`) return { status: 400, body: { error: 'Teile passen nicht.' } }
          parts.push(buf)
        }
        uploads.delete(headers['x-mpu-upload-id'])
        return this.acceptPut(token, parts)
      }
      return { status: 400, body: { error: 'Unbekannte Aktion.' } }
    }
  }
}
