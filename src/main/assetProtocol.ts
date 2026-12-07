import { createReadStream, statSync } from 'node:fs'
import { extname } from 'node:path'
import { Readable } from 'node:stream'

/*
 * Auslieferung des Asset-Ordners über bax-asset://. Videos brauchen Teilabrufe (Range), sonst lässt
 * sich nicht spulen und manche Formate spielen gar nicht.
 */

export const ASSET_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.html': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8'
}

/** Liest einen Range-Kopf („bytes=a-b“, „bytes=a-“, „bytes=-n“). null = ganze Datei, 'invalid' = nicht erfüllbar. */
export function parseRange(header: string | null | undefined, size: number): { start: number; end: number } | null | 'invalid' {
  if (!header) return null
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  // Mehrere Bereiche oder andere Einheiten: ganze Datei, das ist erlaubt.
  if (!m) return null
  const [, a, b] = m
  if (!a && !b) return 'invalid'
  let start: number
  let end: number
  if (!a) {
    const n = Number(b)
    if (n === 0) return 'invalid'
    start = Math.max(0, size - n)
    end = size - 1
  } else {
    start = Number(a)
    end = b ? Math.min(Number(b), size - 1) : size - 1
  }
  if (start >= size || start > end) return 'invalid'
  return { start, end }
}

/**
 * CORS-Kopf nur für das eigene Fenster: Das Zerlegen lädt Videos mit crossOrigin='anonymous', damit der Canvas
 * lesbar bleibt. Andere Herkünfte (Canvas-Rahmen, fremde Seiten) bekommen keinen Kopf und können Pixel nicht lesen.
 * own: Herkunft der Oberfläche, im Paket „file://“, in der Entwicklung die Adresse des Vite-Servers.
 */
export function assetCors(origin: string | null | undefined, own: string): Record<string, string> {
  if (!origin || !own || origin === 'null' || origin !== own) return {}
  return { 'Access-Control-Allow-Origin': origin, 'Access-Control-Expose-Headers': 'Content-Range', Vary: 'Origin' }
}

/** Herkunft der eigenen Oberfläche, wie Chromium sie im Origin-Kopf schickt. */
export function ownOrigin(devUrl: string | undefined): string {
  if (!devUrl) return 'file://'
  try {
    return new URL(devUrl).origin
  } catch {
    return ''
  }
}

/** Antwort für eine Datei des Asset-Ordners, mit Teilabruf. extra: zusätzliche Kopfzeilen (CORS). */
export function assetResponse(file: string, range: string | null | undefined, extra: Record<string, string> = {}): Response {
  let size: number
  try {
    const st = statSync(file)
    if (!st.isFile()) return new Response('Nicht gefunden', { status: 404 })
    size = st.size
  } catch {
    return new Response('Nicht gefunden', { status: 404 })
  }
  const type = ASSET_MIME[extname(file).toLowerCase()] ?? 'application/octet-stream'
  const base = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff', ...extra }
  const r = parseRange(range, size)
  if (r === 'invalid') return new Response(null, { status: 416, headers: { ...base, 'Content-Range': `bytes */${size}` } })
  const stream = (start: number, end: number): ReadableStream => Readable.toWeb(createReadStream(file, { start, end })) as unknown as ReadableStream
  if (!r) return new Response(size ? stream(0, size - 1) : null, { status: 200, headers: { ...base, 'Content-Length': String(size) } })
  return new Response(stream(r.start, r.end), { status: 206, headers: { ...base, 'Content-Length': String(r.end - r.start + 1), 'Content-Range': `bytes ${r.start}-${r.end}/${size}` } })
}
