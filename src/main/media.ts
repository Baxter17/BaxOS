export { linksIn, ORIGIN_LABEL } from '../shared/boardShared'
import { fetchImage, safeFetch, sniffImage, type FetchLike, type Resolver } from './imports'

/*
 * Medien im Referenz-Board: Art am Inhalt erkennen (nie an der Endung), Größengrenzen, Seitenverhältnis,
 * Herkunft eines Links und Vorschau einer Seite (Titel, Vorschaubild) über den sicheren Abruf.
 */

export type MediaKind = 'image' | 'video' | 'model'

/** Größengrenzen je Art. */
export const MEDIA_MAX: Record<MediaKind, number> = { image: 50 * 1024 * 1024, video: 2 * 1024 * 1024 * 1024, model: 100 * 1024 * 1024 }
export const MEDIA_LIMIT_TEXT = 'Bilder bis 50 MB, Videos (MP4, WebM, MOV) bis 2 GB, 3D-Modelle (GLB, glTF) bis 100 MB'
/** Bis zu dieser Größe liest BaxOS eine Datei ganz ein, darüber nur gestreamt (große Videos). */
export const READ_WHOLE_MAX = 64 * 1024 * 1024

/** Erlaubte Endungen. Die Endung allein entscheidet nichts, eine fremde Endung wird aber abgelehnt. */
export const KNOWN_EXT = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'mp4', 'm4v', 'webm', 'mov', 'glb', 'gltf'])

const ascii = (b: Uint8Array, from: number, to: number): string => String.fromCharCode(...b.slice(from, to))

/** Erkennt Bild, Video oder 3D-Modell an den ersten Bytes. */
export function sniffMedia(b: Uint8Array): { kind: MediaKind; ext: string } | null {
  const img = sniffImage(b)
  if (img) return { kind: 'image', ext: img }
  // ISO-Mediendatei (MP4, MOV): Box-Größe, dann „ftyp“. QuickTime ohne ftyp beginnt mit moov, mdat, wide oder free.
  if (b.length >= 12 && ascii(b, 4, 8) === 'ftyp') return { kind: 'video', ext: ascii(b, 8, 10) === 'qt' ? 'mov' : 'mp4' }
  if (b.length >= 8 && ['moov', 'mdat', 'wide'].includes(ascii(b, 4, 8))) return { kind: 'video', ext: 'mov' }
  // WebM (Matroska/EBML)
  if (b.length >= 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return { kind: 'video', ext: 'webm' }
  // Binäres glTF
  if (b.length >= 12 && ascii(b, 0, 4) === 'glTF') return { kind: 'model', ext: 'glb' }
  // glTF als JSON: muss sich lesen lassen und asset.version tragen.
  if (b.length >= 2 && b.length < 50 * 1024 * 1024) {
    let i = 0
    if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) i = 3
    while (i < b.length && (b[i] === 0x20 || b[i] === 0x0a || b[i] === 0x0d || b[i] === 0x09)) i++
    if (b[i] === 0x7b) {
      try {
        const j = JSON.parse(Buffer.from(b).toString('utf8')) as { asset?: { version?: unknown } }
        if (j && typeof j.asset?.version === 'string') return { kind: 'model', ext: 'gltf' }
      } catch {
        return null
      }
    }
  }
  return null
}

/** Prüft Endung, Inhalt und Größe einer Datei. Gibt Art und Endung oder einen Fehlersatz zurück. */
export function checkMedia(name: string, data: Uint8Array): { kind: MediaKind; ext: string } | { error: string } {
  const ext = (name.split('.').pop() ?? '').toLowerCase()
  if (!data.length) return { error: 'Die Datei ist leer.' }
  if (!KNOWN_EXT.has(ext)) return { error: `„${name}“ ist keine unterstützte Datei. Angenommen werden ${MEDIA_LIMIT_TEXT}.` }
  const m = sniffMedia(data)
  if (!m) return { error: `„${name}“ ließ sich nicht als Bild, Video oder 3D-Modell lesen.` }
  if (data.length > MEDIA_MAX[m.kind]) return { error: `„${name}“ ist zu groß. Erlaubt sind ${MEDIA_LIMIT_TEXT}.` }
  return m
}

/** Breite und Höhe aus dem Kopf von PNG, JPEG, GIF und WebP. */
export function imageSize(b: Uint8Array): { w: number; h: number } | null {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength)
  const kind = sniffImage(b)
  try {
    if (kind === 'png' && b.length >= 24) return { w: dv.getUint32(16), h: dv.getUint32(20) }
    if (kind === 'gif' && b.length >= 10) return { w: dv.getUint16(6, true), h: dv.getUint16(8, true) }
    if (kind === 'webp' && b.length >= 30) {
      const chunk = ascii(b, 12, 16)
      if (chunk === 'VP8X') return { w: 1 + (b[24] | (b[25] << 8) | (b[26] << 16)), h: 1 + (b[27] | (b[28] << 8) | (b[29] << 16)) }
      if (chunk === 'VP8 ') return { w: dv.getUint16(26, true) & 0x3fff, h: dv.getUint16(28, true) & 0x3fff }
      if (chunk === 'VP8L') {
        const bits = dv.getUint32(21, true)
        return { w: (bits & 0x3fff) + 1, h: ((bits >> 14) & 0x3fff) + 1 }
      }
    }
    if (kind === 'jpg') {
      let i = 2
      while (i + 9 < b.length) {
        if (b[i] !== 0xff) return null
        const marker = b[i + 1]
        const len = dv.getUint16(i + 2)
        // SOF0 bis SOF15 ohne DHT (C4), JPG (C8) und DAC (CC)
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { h: dv.getUint16(i + 5), w: dv.getUint16(i + 7) }
        i += 2 + len
      }
    }
  } catch {
    return null
  }
  return null
}

/** GIF oder WebP mit Animation. */
export function isAnimated(b: Uint8Array): boolean {
  const kind = sniffImage(b)
  if (kind === 'gif') {
    // Mehr als ein Bildblock (Graphic Control Extension zählt grob die Einzelbilder).
    let frames = 0
    for (let i = 0; i + 2 < b.length && frames < 2; i++) if (b[i] === 0x21 && b[i + 1] === 0xf9 && b[i + 2] === 0x04) frames++
    return frames > 1
  }
  if (kind === 'webp' && b.length >= 21 && ascii(b, 12, 16) === 'VP8X') return (b[20] & 0x02) !== 0
  return false
}

/** Seitenverhältnis eines Bildes, auf drei Stellen gerundet und auf vernünftige Werte begrenzt. */
export function ratioOf(size: { w: number; h: number } | null): number | undefined {
  if (!size || size.w <= 0 || size.h <= 0) return undefined
  return Math.round(Math.min(4, Math.max(0.25, size.w / size.h)) * 1000) / 1000
}

/** Bekannte Quellen. Der Rest heißt nach dem Seitennamen. */
const ORIGINS: [RegExp, string][] = [
  [/(^|\.)(x\.com|twitter\.com|t\.co|fxtwitter\.com|vxtwitter\.com)$/, 'x'],
  [/(^|\.)(reddit\.com|redd\.it|redditmedia\.com)$/, 'reddit'],
  [/(^|\.)(pinterest\.[a-z.]+|pin\.it|pinimg\.com)$/, 'pinterest'],
  [/(^|\.)mobbin\.com$/, 'mobbin'],
  [/(^|\.)figma\.com$/, 'figma']
]

/** Herkunft aus einer Adresse: x, reddit, pinterest, mobbin oder der Seitenname ohne www. */
export function linkOrigin(raw: string): string | undefined {
  let host: string
  try {
    host = new URL(raw).hostname.toLowerCase().replace(/\.$/, '')
  } catch {
    return undefined
  }
  if (!host) return undefined
  const known = ORIGINS.find(([re]) => re.test(host))
  if (known) return known[1]
  return host.replace(/^(www|m|mobile)\./, '')
}

const decodeEntities = (s: string): string =>
  s
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')

/** Titel und Vorschaubild aus dem Kopf einer HTML-Seite (Open Graph, Twitter Card, title). */
export function parseLinkMeta(html: string, base: string): { title?: string; image?: string } {
  const head = html.slice(0, 400_000)
  const metas = [...head.matchAll(/<meta\b[^>]*>/gi)].map((m) => {
    const attr = (n: string): string | undefined => new RegExp(`\\b${n}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(m[0])?.slice(2).find((x) => x !== undefined)
    return { key: (attr('property') ?? attr('name') ?? '').toLowerCase(), content: attr('content') }
  })
  const get = (...keys: string[]): string | undefined => {
    for (const k of keys) {
      const v = metas.find((m) => m.key === k && m.content?.trim())?.content
      if (v) return decodeEntities(v.trim())
    }
    return undefined
  }
  const titleTag = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(head)?.[1]
  const roh = (get('og:title', 'twitter:title') ?? (titleTag ? decodeEntities(titleTag.replace(/\s+/g, ' ').trim()) : undefined))?.slice(0, 120)
  // X nennt ohne Anmeldung jede Seite nur „X“. Dann sagt die Adresse mit dem Namen des Kontos mehr.
  const title = roh === 'X' && linkOrigin(base) === 'x' ? undefined : roh
  let image = get('og:image:secure_url', 'og:image', 'og:image:url', 'twitter:image', 'twitter:image:src')
  if (image) {
    try {
      image = new URL(image, base).href
    } catch {
      image = undefined
    }
  }
  return { ...(title ? { title } : {}), ...(image ? { image } : {}) }
}

export const PREVIEW_PAGE_BYTES = 1024 * 1024
export const PREVIEW_TIMEOUT_MS = 10_000

/**
 * Vorschau eines Links: Seite über den sicheren Abruf (nur https, keine internen Adressen, keine
 * Weiterleitungen, Größe und Zeit begrenzt), dann das Vorschaubild ebenso. Liefert die Seite nichts
 * (Anmeldung, Weiterleitung, Sperre), kommt ein leeres Ergebnis zurück, nie ein Fehler.
 */
export async function fetchLinkPreview(url: string, deps: { fetchFn?: FetchLike; resolve?: Resolver; timeoutMs?: number } = {}): Promise<{ title?: string; image?: { data: Buffer; ext: string } }> {
  let meta: { title?: string; image?: string }
  try {
    const page = await safeFetch(url, { maxBytes: PREVIEW_PAGE_BYTES, timeoutMs: deps.timeoutMs ?? PREVIEW_TIMEOUT_MS, accept: 'text/html,application/xhtml+xml', fetchFn: deps.fetchFn, resolve: deps.resolve, tooBig: 'Die Seite ist zu groß.' })
    if (page.type && !/html|xml/.test(page.type)) return {}
    meta = parseLinkMeta(page.data.toString('utf8'), url)
  } catch {
    return {}
  }
  if (!meta.image) return meta.title ? { title: meta.title } : {}
  try {
    const image = await fetchImage(meta.image, deps.fetchFn, deps.resolve, deps.timeoutMs ?? PREVIEW_TIMEOUT_MS)
    return { ...(meta.title ? { title: meta.title } : {}), image }
  } catch {
    return meta.title ? { title: meta.title } : {}
  }
}
