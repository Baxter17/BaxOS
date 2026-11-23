// Speicher über @vercel/blob, privater Store. Auf Vercel meldet sich das SDK per OIDC an (Store mit dem Projekt verbunden).
// Uploads aus dem Browser laufen über vorab signierte Adressen: dafür braucht es kein statisches Lese-Schreib-Token.
import { del, get, head, issueSignedToken, list, parseStoreIdFromDelegationToken, presignUrl, put } from '@vercel/blob'

const ACCESS = 'private'

export const blobStore = {
  async put(pathname, data, contentType, overwrite) {
    await put(pathname, data, { access: ACCESS, contentType, addRandomSuffix: false, allowOverwrite: !!overwrite })
  },
  async get(pathname, opts = {}) {
    const r = await get(pathname, { access: ACCESS, ...(opts.fresh ? { useCache: false } : {}) })
    if (!r || r.statusCode !== 200 || !r.stream) return null
    return { stream: r.stream, contentType: r.blob.contentType, size: r.blob.size }
  },
  async head(pathname) {
    try {
      const h = await head(pathname)
      return { size: h.size, contentType: h.contentType }
    } catch {
      return null
    }
  },
  async list(prefix) {
    const out = []
    let cursor
    do {
      const r = await list({ prefix, cursor, limit: 1000 })
      out.push(...r.blobs.map((b) => ({ pathname: b.pathname, size: b.size, uploadedAt: b.uploadedAt })))
      cursor = r.hasMore ? r.cursor : undefined
    } while (cursor)
    return out
  },
  async del(pathnames) {
    if (pathnames.length) await del(pathnames)
  },
  /**
   * Upload-Adresse für genau diesen Pfad, mit Größen- und Typgrenze. url: ein PUT (wie uploadPresigned),
   * mpuUrl: dieselbe Signatur für den Multipart-Weg (POST /mpu mit x-mpu-action create/upload/complete, wie
   * createMultipartUpload/uploadPart/completeMultipartUpload im SDK 2.9 sie mit presignedUrlPayload schicken).
   */
  async presignPut(pathname, { maxBytes, contentType, validMs = 15 * 60 * 1000 }) {
    const validUntil = Date.now() + validMs
    const token = await issueSignedToken({ pathname, operations: ['put'], allowedContentTypes: [contentType], maximumSizeInBytes: maxBytes, validUntil })
    const { presignedUrl } = await presignUrl(token, { operation: 'put', pathname, access: ACCESS, allowedContentTypes: [contentType], maximumSizeInBytes: maxBytes, addRandomSuffix: false, allowOverwrite: false, validUntil })
    // Dieselben Kopfzeilen, die uploadPresigned aus @vercel/blob/client mitschickt (SDK 2.9).
    const headers = { 'x-api-version': '13', 'x-vercel-blob-store-id': parseStoreIdFromDelegationToken(token.delegationToken) ?? '', 'x-vercel-blob-access': ACCESS, 'x-content-type': contentType }
    const mpu = new URL(presignedUrl)
    mpu.pathname = mpu.pathname.replace(/\/?$/, '/mpu')
    return { url: presignedUrl, mpuUrl: mpu.toString(), headers }
  },
  /** Lese-Adresse für genau diesen Pfad (BaxOS lädt große Videos direkt, ohne Funktion dazwischen). */
  async presignGet(pathname, { validMs }) {
    const validUntil = Date.now() + validMs
    const token = await issueSignedToken({ pathname, operations: ['get'], validUntil })
    const { presignedUrl } = await presignUrl(token, { operation: 'get', pathname, access: ACCESS, validUntil })
    return presignedUrl
  }
}
