import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'

/*
 * Bilder von außen ins Board holen (Werkzeug image_import). Die Adresse kommt von einem Agenten,
 * der Webseiten liest, also potenziell von einer fremden Seite. Deshalb streng: nur https, keine
 * Adressen im eigenen Netz, keine Weiterleitungen, nur echte Bilder, Größe und Zeit begrenzt.
 */

/** Wie MEDIA_MAX.image in media.ts: Bilder bis 50 MB. */
export const IMPORT_MAX_BYTES = 50 * 1024 * 1024
export const IMPORT_TIMEOUT_MS = 30_000
export const IMPORT_TYPES: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' }

/** IPv4 als Zahl, auch in dezimaler, hexadezimaler, oktaler oder verkürzter Schreibweise. */
export function parseIPv4(host: string): number | null {
  const parts = host.split('.')
  if (parts.length < 1 || parts.length > 4 || parts.some((p) => p === '')) return null
  const nums: number[] = []
  for (const p of parts) {
    let n: number
    if (/^0x[0-9a-f]*$/i.test(p)) n = p.length === 2 ? 0 : parseInt(p.slice(2), 16)
    else if (/^0[0-7]+$/.test(p)) n = parseInt(p, 8)
    else if (/^\d+$/.test(p)) n = parseInt(p, 10)
    else return null
    if (!Number.isFinite(n)) return null
    nums.push(n)
  }
  const last = nums.pop()!
  if (nums.some((n) => n > 255) || last >= 256 ** (4 - nums.length)) return null
  return nums.reduce((acc, n, i) => acc + n * 256 ** (3 - i), 0) + last
}

const inRange = (ip: number, base: string, bits: number): boolean => {
  const b = parseIPv4(base)!
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0
  return ((ip & mask) >>> 0) === ((b & mask) >>> 0)
}

/** Loopback, privat, Link-Local, CGNAT, Multicast und reservierte Bereiche. */
export function blockedIPv4(ip: number): boolean {
  const ranges: [string, number][] = [
    ['0.0.0.0', 8],
    ['10.0.0.0', 8],
    ['100.64.0.0', 10],
    ['127.0.0.0', 8],
    ['169.254.0.0', 16],
    ['172.16.0.0', 12],
    ['192.0.0.0', 24],
    ['192.0.2.0', 24],
    ['192.168.0.0', 16],
    ['198.18.0.0', 15],
    ['198.51.100.0', 24],
    ['203.0.113.0', 24],
    ['224.0.0.0', 4],
    ['240.0.0.0', 4]
  ]
  return ranges.some(([b, n]) => inRange(ip, b, n))
}

/** IPv6 in acht 16-Bit-Gruppen, eingebettetes IPv4 am Ende eingeschlossen. */
export function parseIPv6(host: string): number[] | null {
  let h = host.replace(/^\[|\]$/g, '').split('%')[0].toLowerCase()
  if (!h.includes(':')) return null
  const v4 = /(\d+\.\d+\.\d+\.\d+)$/.exec(h)
  if (v4) {
    const n = parseIPv4(v4[1])
    if (n === null) return null
    h = h.slice(0, -v4[1].length) + `${((n >>> 16) & 0xffff).toString(16)}:${(n & 0xffff).toString(16)}`
  }
  const halves = h.split('::')
  if (halves.length > 2) return null
  const head = halves[0] ? halves[0].split(':') : []
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : []
  const fill = halves.length === 2 ? 8 - head.length - tail.length : 0
  if (fill < 0 || (halves.length === 1 && head.length !== 8)) return null
  const groups = [...head, ...Array(fill).fill('0'), ...tail]
  if (groups.length !== 8 || groups.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return null
  return groups.map((g) => parseInt(g, 16))
}

export function blockedIPv6(g: number[]): boolean {
  const zeroTo = (n: number): boolean => g.slice(0, n).every((x) => x === 0)
  if (zeroTo(7) && (g[7] === 0 || g[7] === 1)) return true // :: und ::1
  if (zeroTo(5) && g[5] === 0xffff) return blockedIPv4(g[6] * 65536 + g[7]) // ::ffff:a.b.c.d
  if (zeroTo(6)) return blockedIPv4(g[6] * 65536 + g[7]) // ::a.b.c.d (veraltet)
  if (g[0] === 0x64 && g[1] === 0xff9b) return blockedIPv4(g[6] * 65536 + g[7]) // NAT64
  if ((g[0] & 0xfe00) === 0xfc00) return true // fc00::/7 eindeutig lokal
  if ((g[0] & 0xffc0) === 0xfe80) return true // fe80::/10 Link-Local
  if ((g[0] & 0xffc0) === 0xfec0) return true // fec0::/10 Site-Local (veraltet)
  if ((g[0] & 0xff00) === 0xff00) return true // Multicast
  if (g[0] === 0x2001 && g[1] === 0x0db8) return true // Dokumentation
  return false
}

/** true, wenn eine IP-Adresse (Text) ins eigene Netz zeigt. Unlesbare Adressen gelten als gesperrt. */
export function blockedAddress(addr: string): boolean {
  if (isIP(addr) === 4) return blockedIPv4(parseIPv4(addr)!)
  const v6 = parseIPv6(addr)
  return v6 ? blockedIPv6(v6) : true
}

/**
 * Prüft eine Bildadresse, bevor irgendetwas geladen wird. Gibt die bereinigte URL oder einen
 * Fehlertext zurück. Der URL-Parser normalisiert Zahlenschreibweisen von IPv4 bereits, die eigene
 * Auswertung fängt zusätzlich ab, was er durchlassen würde.
 */
export function checkImportUrl(raw: string): { url: URL } | { error: string } {
  let u: URL
  try {
    u = new URL(raw.trim())
  } catch {
    return { error: 'Das ist keine gültige Adresse.' }
  }
  if (u.protocol !== 'https:') return { error: 'Nur https-Adressen sind erlaubt.' }
  if (u.username || u.password) return { error: 'Adressen mit Zugangsdaten sind nicht erlaubt.' }
  if (u.port && u.port !== '443') return { error: 'Nur der Standard-Port 443 ist erlaubt.' }
  const host = u.hostname.toLowerCase().replace(/\.$/, '')
  if (!host) return { error: 'Die Adresse hat keinen Host.' }
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.lan') || host.endsWith('.home.arpa')) return { error: 'Adressen im eigenen Netz sind nicht erlaubt.' }
  if (host.startsWith('[')) return blockedAddress(host) ? { error: 'Adressen im eigenen Netz sind nicht erlaubt.' } : { url: u }
  const v4 = parseIPv4(host)
  if (v4 !== null) return blockedIPv4(v4) ? { error: 'Adressen im eigenen Netz sind nicht erlaubt.' } : { url: u }
  if (/^[0-9.]+$/.test(host) || /^0x/i.test(host)) return { error: 'Unklare IP-Schreibweise.' }
  if (!host.includes('.')) return { error: 'Hostnamen ohne Domain sind nicht erlaubt.' }
  return { url: u }
}

/** Erkennt das Bildformat an den ersten Bytes. */
export function sniffImage(b: Uint8Array): string | null {
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png'
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg'
  if (b.length >= 12 && String.fromCharCode(...b.slice(0, 4)) === 'RIFF' && String.fromCharCode(...b.slice(8, 12)) === 'WEBP') return 'webp'
  if (b.length >= 6 && String.fromCharCode(...b.slice(0, 4)) === 'GIF8') return 'gif'
  return null
}

export type FetchLike = (url: string, init: { redirect: 'manual'; signal: AbortSignal; headers: Record<string, string> }) => Promise<Response>
export type Resolver = (host: string) => Promise<string[]>

const dnsResolve: Resolver = async (host) => (await lookup(host, { all: true, verbatim: true })).map((a) => a.address)

/**
 * Lädt eine Adresse von außen nach den Regeln von checkImportUrl: Host vorher aufgelöst und jede
 * Adresse geprüft, keine Weiterleitungen, Größe beim Lesen gezählt, Zeitlimit. Ein Rest bleibt:
 * zwischen Prüfung und Abruf könnte der DNS-Eintrag wechseln.
 */
export async function safeFetch(raw: string, o: { maxBytes: number; timeoutMs: number; accept: string; fetchFn?: FetchLike; resolve?: Resolver; tooBig: string; slow?: string; maxRedirects?: number }): Promise<{ data: Buffer; type: string; url: string; charset?: string }> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), o.timeoutMs)
  try {
    let next = raw
    // Weiterleitungen nur, wenn der Aufrufer sie erlaubt; jedes Ziel wird wie die erste Adresse geprüft (Host, DNS, Port).
    for (let hop = 0; ; hop++) {
      const checked = checkImportUrl(next)
      if ('error' in checked) throw new Error(checked.error)
      const host = checked.url.hostname.replace(/^\[|\]$/g, '')
      if (!isIP(host)) {
        const addrs = await (o.resolve ?? dnsResolve)(host).catch(() => [] as string[])
        if (!addrs.length) throw new Error('Der Host ließ sich nicht auflösen.')
        if (addrs.some(blockedAddress)) throw new Error('Der Host zeigt ins eigene Netz.')
      }
      const res = await (o.fetchFn ?? (fetch as unknown as FetchLike))(checked.url.href, { redirect: 'manual', signal: ctrl.signal, headers: { Accept: o.accept } })
      if ((res.status >= 300 && res.status < 400) || res.type === 'opaqueredirect') {
        const ziel = res.headers.get('location')
        if (!o.maxRedirects || hop >= o.maxRedirects || !ziel) throw new Error(o.maxRedirects ? 'Die Adresse leitet zu oft oder ohne Ziel weiter.' : 'Die Adresse leitet weiter. Weiterleitungen folgt BaxOS nicht, nimm die direkte Adresse.')
        next = new URL(ziel, checked.url).href
        await res.body?.cancel().catch(() => {})
        continue
      }
      if (!res.ok) throw new Error(`Der Server antwortet mit ${res.status}.`)
      const type = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
      const len = Number(res.headers.get('content-length') ?? '0')
      if (len > o.maxBytes) throw new Error(o.tooBig)
      if (!res.body) throw new Error('Der Server hat keine Daten geliefert.')
      const chunks: Uint8Array[] = []
      let size = 0
      const reader = res.body.getReader()
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        size += value.byteLength
        if (size > o.maxBytes) {
          await reader.cancel().catch(() => {})
          throw new Error(o.tooBig)
        }
        chunks.push(value)
      }
      const charset = /charset=["']?([\w-]+)/i.exec(res.headers.get('content-type') ?? '')?.[1]
      return { data: Buffer.concat(chunks), type, url: checked.url.href, ...(charset ? { charset: charset.toLowerCase() } : {}) }
    }
  } catch (err) {
    if (ctrl.signal.aborted) throw new Error(o.slow ?? `Das Laden hat länger als ${Math.round(o.timeoutMs / 1000)} Sekunden gedauert.`)
    throw err
  } finally {
    clearTimeout(timer)
  }
}

/** Lädt ein Bild für image_import: nur PNG, JPEG, WebP, GIF bis 50 MB, Format am Inhalt geprüft. */
export async function fetchImage(raw: string, fetchFn?: FetchLike, resolve?: Resolver, timeoutMs = IMPORT_TIMEOUT_MS): Promise<{ data: Buffer; ext: string }> {
  try {
    const { data, type } = await safeFetch(raw, { maxBytes: IMPORT_MAX_BYTES, timeoutMs, accept: 'image/png,image/jpeg,image/webp,image/gif', fetchFn, resolve, tooBig: 'Das Bild ist größer als 50 MB.', slow: 'Das Laden hat länger als 30 Sekunden gedauert.' })
    if (!IMPORT_TYPES[type]) throw new Error(`Kein unterstütztes Bild (${type || 'ohne Typ'}). Erlaubt sind PNG, JPEG, WebP und GIF.`)
    const real = sniffImage(data)
    if (!real) throw new Error('Die Datei ist kein lesbares Bild.')
    return { data, ext: real }
  } catch (err) {
    const m = err instanceof Error ? err.message : String(err)
    if (/^Der Server antwortet mit (401|403)/.test(m)) throw new Error(`${m} Ist die Bildadresse nur angemeldet erreichbar, lade das Bild herunter und zieh es ins Board.`)
    throw err
  }
}

/** KI-CLIPS: Video von einer https-Adresse (z. B. aus ChatGPT/Sora), bis 300 MB, 2 Minuten Zeit. */
export const CLIP_MAX_BYTES = 300 * 1024 * 1024
export async function fetchVideo(raw: string, fetchFn?: FetchLike, resolve?: Resolver, timeoutMs = 120_000): Promise<{ data: Buffer; ext: string }> {
  const { data, type } = await safeFetch(raw, { maxBytes: CLIP_MAX_BYTES, timeoutMs, accept: 'video/mp4,video/webm,video/quicktime,application/octet-stream', fetchFn, resolve, tooBig: 'Das Video ist größer als 300 MB.', slow: 'Das Laden hat länger als 2 Minuten gedauert.' })
  const t = type.split(';')[0].trim().toLowerCase()
  const ext = t === 'video/webm' ? 'webm' : t === 'video/quicktime' ? 'mov' : t === 'video/mp4' || t === 'application/octet-stream' || !t ? 'mp4' : ''
  if (!ext) throw new Error(`Kein unterstütztes Video (${t}). Erlaubt sind MP4, WebM und MOV.`)
  return { data, ext }
}
