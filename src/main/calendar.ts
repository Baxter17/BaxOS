import { createHash, randomBytes } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { CalEvent, EventInput } from '../shared/types'
import { safeFetch, type FetchLike, type Resolver } from './imports'

/*
 * Google Kalender. Lesen geht über die geheime iCal-Adresse (ohne Anmeldung) oder über OAuth,
 * Schreiben nur über OAuth mit dem eigenen OAuth-Client des Nutzers. Zeitzonen rechnet Intl um,
 * es gibt keine Bibliothek. Was der ICS-Parser nicht sicher versteht, ergibt lieber einen Termin
 * zu wenig als einen falschen.
 */

// ── Zeitzonen ──────────────────────────────────────────────────────────────

const fmtCache = new Map<string, Intl.DateTimeFormat>()
function fmt(tz: string): Intl.DateTimeFormat {
  let f = fmtCache.get(tz)
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    fmtCache.set(tz, f)
  }
  return f
}

export function validTz(tz: string): boolean {
  try {
    fmt(tz)
    return true
  } catch {
    return false
  }
}

export interface Wall {
  y: number
  mo: number
  d: number
  h: number
  mi: number
  s: number
}

/** Ortszeit-Bestandteile eines Zeitpunkts in einer Zone. */
export function wallOf(ms: number, tz: string): Wall {
  const p: Record<string, number> = {}
  for (const x of fmt(tz).formatToParts(new Date(ms))) if (x.type !== 'literal') p[x.type] = Number(x.value)
  return { y: p.year, mo: p.month, d: p.day, h: p.hour === 24 ? 0 : p.hour, mi: p.minute, s: p.second }
}

const offset = (ms: number, tz: string): number => {
  const w = wallOf(ms, tz)
  return Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi, w.s) - Math.floor(ms / 1000) * 1000
}

/** Ortszeit in einer Zone → UTC-Millisekunden. In der Sommerzeit-Lücke rückt die Zeit vor. */
export function wallToUtc(w: Wall, tz: string): number {
  const guess = Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi, w.s)
  const o1 = offset(guess, tz)
  const t = guess - o1
  const o2 = offset(t, tz)
  return o1 === o2 ? t : guess - o2
}

/** Häufige Windows-Zonennamen aus Outlook-Exporten. */
const WINDOWS_TZ: Record<string, string> = {
  'W. Europe Standard Time': 'Europe/Berlin',
  'Central Europe Standard Time': 'Europe/Budapest',
  'Romance Standard Time': 'Europe/Paris',
  'GMT Standard Time': 'Europe/London',
  'Eastern Standard Time': 'America/New_York',
  'Pacific Standard Time': 'America/Los_Angeles',
  UTC: 'UTC'
}

function zone(tzid: string | undefined, fallback: string): string {
  if (!tzid) return fallback
  const t = tzid.replace(/^\//, '')
  if (validTz(t)) return t
  return WINDOWS_TZ[t] ?? fallback
}

const pad = (n: number, l = 2): string => String(n).padStart(l, '0')
export const dateKey = (w: { y: number; mo: number; d: number }): string => `${pad(w.y, 4)}-${pad(w.mo)}-${pad(w.d)}`
const addDays = (w: Wall, n: number): Wall => {
  const t = new Date(Date.UTC(w.y, w.mo - 1, w.d + n))
  return { ...w, y: t.getUTCFullYear(), mo: t.getUTCMonth() + 1, d: t.getUTCDate() }
}
export function addDaysKey(key: string, n: number): string {
  const [y, mo, d] = key.split('-').map(Number)
  return dateKey(addDays({ y, mo, d, h: 0, mi: 0, s: 0 }, n))
}

// ── ICS lesen ──────────────────────────────────────────────────────────────

interface Prop {
  name: string
  params: Record<string, string>
  value: string
}

/** Zeilenfaltung auflösen und Eigenschaften zerlegen. */
export function parseLines(text: string): Prop[] {
  const raw = text.replace(/\r\n|\r/g, '\n').replace(/\n[ \t]/g, '')
  const out: Prop[] = []
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue
    let i = 0
    let quoted = false
    for (; i < line.length; i++) {
      if (line[i] === '"') quoted = !quoted
      else if (line[i] === ':' && !quoted) break
    }
    if (i >= line.length) continue
    const head = line.slice(0, i).split(/;(?=(?:[^"]*"[^"]*")*[^"]*$)/)
    const params: Record<string, string> = {}
    for (const p of head.slice(1)) {
      const eq = p.indexOf('=')
      if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, '')
    }
    out.push({ name: head[0].toUpperCase(), params, value: line.slice(i + 1) })
  }
  return out
}

const unescape = (v: string): string => v.replace(/\\([\\;,nN])/g, (_m, c: string) => (c === 'n' || c === 'N' ? '\n' : c))

interface When {
  /** UTC-Millisekunden des Beginns (bei Ganztägigem: Mitternacht UTC des Datums, nur zum Ordnen). */
  ms: number
  wall: Wall
  tz: string
  allDay: boolean
}

function parseWhen(p: Prop, fallbackTz: string): When | null {
  const v = p.value.trim()
  const date = /^(\d{4})(\d{2})(\d{2})$/.exec(v)
  if (date || p.params.VALUE === 'DATE') {
    const m = date ?? /^(\d{4})(\d{2})(\d{2})/.exec(v)
    if (!m) return null
    const wall = { y: +m[1], mo: +m[2], d: +m[3], h: 0, mi: 0, s: 0 }
    return { ms: Date.UTC(wall.y, wall.mo - 1, wall.d), wall, tz: 'UTC', allDay: true }
  }
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/.exec(v)
  if (!m) return null
  const wall = { y: +m[1], mo: +m[2], d: +m[3], h: +m[4], mi: +m[5], s: +m[6] }
  const tz = m[7] ? 'UTC' : zone(p.params.TZID, fallbackTz)
  return { ms: wallToUtc(wall, tz), wall, tz, allDay: false }
}

function parseDuration(v: string): number | null {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(v.trim())
  if (!m) return null
  const ms = (((+(m[2] ?? 0) * 7 + +(m[3] ?? 0)) * 24 + +(m[4] ?? 0)) * 60 + +(m[5] ?? 0)) * 60_000 + +(m[6] ?? 0) * 1000
  return m[1] === '-' ? -ms : ms
}

export interface Rule {
  freq: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY'
  interval: number
  count?: number
  until?: When
  byday?: number[]
}

const DAYS = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU']
const SUPPORTED = new Set(['FREQ', 'INTERVAL', 'COUNT', 'UNTIL', 'BYDAY', 'WKST'])

/** RRULE lesen. null = nicht sicher auswertbar, dann gilt nur der erste Termin. */
export function parseRule(v: string, fallbackTz: string): Rule | null {
  const parts = Object.fromEntries(v.split(';').filter(Boolean).map((x) => x.split('=') as [string, string]).map(([k, val]) => [k.toUpperCase(), val ?? '']))
  if (Object.keys(parts).some((k) => !SUPPORTED.has(k))) return null
  const freq = parts.FREQ
  if (freq !== 'DAILY' && freq !== 'WEEKLY' && freq !== 'MONTHLY' && freq !== 'YEARLY') return null
  const interval = parts.INTERVAL ? Number(parts.INTERVAL) : 1
  if (!Number.isInteger(interval) || interval < 1) return null
  if (parts.WKST && parts.WKST !== 'MO' && interval > 1) return null
  const rule: Rule = { freq, interval }
  if (parts.COUNT) {
    const c = Number(parts.COUNT)
    if (!Number.isInteger(c) || c < 1) return null
    rule.count = c
  }
  if (parts.UNTIL) {
    const u = parseWhen({ name: 'UNTIL', params: {}, value: parts.UNTIL }, fallbackTz)
    if (!u) return null
    rule.until = u
  }
  if (parts.BYDAY) {
    if (freq !== 'WEEKLY') return null
    const days = parts.BYDAY.split(',').map((d) => DAYS.indexOf(d))
    if (days.some((d) => d < 0)) return null // auch „2MO“ und ähnliches
    rule.byday = [...new Set(days)].sort((a, b) => a - b)
  }
  return rule
}

const weekday = (w: Wall): number => (new Date(Date.UTC(w.y, w.mo - 1, w.d)).getUTCDay() + 6) % 7

/**
 * Beginnzeiten einer Serie in Ortszeit, bis `toMs` überschritten ist. Die Serie läuft in der Zone
 * des Beginns, ein wöchentlicher Termin um 10 Uhr bleibt also auch nach der Zeitumstellung um 10 Uhr.
 */
export function expand(start: When, rule: Rule, toMs: number, cap = 50_000): When[] {
  const out: When[] = []
  const at = (w: Wall): When => ({ wall: w, tz: start.tz, allDay: start.allDay, ms: start.allDay ? Date.UTC(w.y, w.mo - 1, w.d) : wallToUtc(w, start.tz) })
  const untilMs = rule.until ? (rule.until.allDay && !start.allDay ? wallToUtc({ ...rule.until.wall, h: 23, mi: 59, s: 59 }, start.tz) : rule.until.ms) : Infinity
  const push = (w: When): boolean => {
    if (w.ms < start.ms) return true
    if (w.ms > untilMs || w.ms > toMs) return false
    out.push(w)
    return !(rule.count && out.length >= rule.count)
  }
  if (!push(start)) return out
  for (let k = 1; k < cap; k++) {
    let next: When[] = []
    if (rule.freq === 'DAILY') next = [at(addDays(start.wall, k * rule.interval))]
    else if (rule.freq === 'WEEKLY') {
      if (rule.byday) {
        // Woche k*interval ab dem Montag der ersten Woche, Tage in Wochenreihenfolge.
        const monday = addDays(start.wall, -weekday(start.wall))
        const base = (k - 1) * rule.interval
        next = rule.byday.map((d) => at(addDays(monday, base * 7 + d))).filter((w) => w.ms > start.ms)
      } else next = [at(addDays(start.wall, k * 7 * rule.interval))]
    } else {
      const months = rule.freq === 'MONTHLY' ? k * rule.interval : k * rule.interval * 12
      const t = new Date(Date.UTC(start.wall.y, start.wall.mo - 1 + months, 1))
      const w = { ...start.wall, y: t.getUTCFullYear(), mo: t.getUTCMonth() + 1 }
      // Den 31. oder den 29. Februar gibt es nicht jeden Monat: dann entfällt der Termin.
      const valid = new Date(Date.UTC(w.y, w.mo - 1, w.d)).getUTCMonth() === w.mo - 1
      next = valid ? [at(w)] : []
    }
    for (const w of next) if (!push(w)) return out
    if (next.length && next[next.length - 1].ms > Math.min(toMs, untilMs)) return out
  }
  return out
}

export interface IcsOptions {
  fromMs: number
  toMs: number
  /** Zone für Zeiten ohne TZID und für Ganztägiges. */
  tz: string
}

/** Liest VEVENTs im Zeitraum, mit Wiederholungen, Ausnahmen und geänderten Einzelterminen. */
export function parseIcs(text: string, o: IcsOptions): CalEvent[] {
  const props = parseLines(text)
  const events: Prop[][] = []
  let cur: Prop[] | null = null
  let depth = 0
  for (const p of props) {
    if (p.name === 'BEGIN' && p.value.toUpperCase() === 'VEVENT') {
      cur = []
      depth = 0
    } else if (cur && p.name === 'BEGIN') depth++
    else if (cur && p.name === 'END' && p.value.toUpperCase() === 'VEVENT') {
      events.push(cur)
      cur = null
    } else if (cur && p.name === 'END') depth--
    else if (cur && depth === 0) cur.push(p)
  }
  // Geänderte Einzeltermine einer Serie (RECURRENCE-ID) ersetzen den regulären Termin.
  const overridden = new Map<string, Set<number>>()
  for (const ev of events) {
    const rid = ev.find((p) => p.name === 'RECURRENCE-ID')
    const uid = ev.find((p) => p.name === 'UID')?.value ?? ''
    const when = rid && parseWhen(rid, o.tz)
    if (when) overridden.set(uid, (overridden.get(uid) ?? new Set()).add(when.ms))
  }
  const out: CalEvent[] = []
  for (const ev of events) {
    const get = (n: string): Prop | undefined => ev.find((p) => p.name === n)
    if (get('STATUS')?.value.toUpperCase() === 'CANCELLED') continue
    const dtstart = get('DTSTART')
    const start = dtstart && parseWhen(dtstart, o.tz)
    if (!start) continue
    const uid = get('UID')?.value ?? `${start.ms}`
    const dtend = get('DTEND')
    const endWhen = dtend && parseWhen(dtend, o.tz)
    const dur = get('DURATION') ? parseDuration(get('DURATION')!.value) : null
    const length = endWhen ? Math.max(0, endWhen.ms - start.ms) : dur !== null ? Math.max(0, dur) : start.allDay ? 86_400_000 : 0
    const exdates = new Set<number>()
    for (const p of ev.filter((x) => x.name === 'EXDATE')) for (const v of p.value.split(',')) {
      const w = parseWhen({ ...p, value: v }, o.tz)
      if (w) exdates.add(w.ms)
    }
    const isOverride = !!get('RECURRENCE-ID')
    const rruleProp = get('RRULE')
    const rule = rruleProp && !isOverride ? parseRule(rruleProp.value, o.tz) : null
    const starts = rule ? expand(start, rule, o.toMs) : [start]
    const skip = isOverride ? undefined : overridden.get(uid)
    for (const s of starts) {
      if (exdates.has(s.ms) || skip?.has(s.ms)) continue
      const endMs = s.ms + length
      let ev2: CalEvent
      if (s.allDay) {
        const days = Math.max(1, Math.round(length / 86_400_000))
        const startKey = dateKey(s.wall)
        const endKey = addDaysKey(startKey, days)
        // Ganztägiges liegt im Zeitraum, wenn sich die Tage in der eigenen Zone überschneiden.
        const fromKey = dateKey(wallOf(o.fromMs, o.tz))
        const toKey = dateKey(wallOf(o.toMs, o.tz))
        if (endKey <= fromKey || startKey > toKey) continue
        ev2 = { id: `${uid}#${startKey}`, title: '', start: startKey, end: endKey, allDay: true, source: 'ics', editable: false }
      } else {
        if (endMs <= o.fromMs && !(length === 0 && s.ms >= o.fromMs)) continue
        if (s.ms >= o.toMs) continue
        ev2 = { id: `${uid}#${s.ms}`, title: '', start: new Date(s.ms).toISOString(), end: new Date(endMs).toISOString(), allDay: false, source: 'ics', editable: false }
      }
      ev2.title = unescape(get('SUMMARY')?.value ?? '').trim() || '(ohne Titel)'
      const loc = get('LOCATION')?.value
      const desc = get('DESCRIPTION')?.value
      if (loc) ev2.location = unescape(loc).trim()
      if (desc) ev2.description = unescape(desc).trim().slice(0, 4000)
      out.push(ev2)
    }
  }
  return sortEvents(out, o.tz)
}

/** Beginn zum Ordnen: Ganztägiges zählt ab Mitternacht in der eigenen Zone. */
export function startMs(e: CalEvent, tz: string): number {
  if (!e.allDay) return Date.parse(e.start)
  const [y, mo, d] = e.start.split('-').map(Number)
  return wallToUtc({ y, mo, d, h: 0, mi: 0, s: 0 }, tz)
}

export function sortEvents(list: CalEvent[], tz: string): CalEvent[] {
  return [...list].sort((a, b) => startMs(a, tz) - startMs(b, tz) || Number(b.allDay) - Number(a.allDay) || a.title.localeCompare(b.title))
}

// ── ICS abrufen ────────────────────────────────────────────────────────────

export const ICS_MAX_BYTES = 5 * 1024 * 1024
export const ICS_CACHE_MS = 5 * 60_000

/** Holt den Kalender über die geheime iCal-Adresse. webcal:// wird zu https://. */
export async function fetchIcs(url: string, fetchFn?: FetchLike, resolve?: Resolver): Promise<string> {
  const u = url.trim().replace(/^webcal:\/\//i, 'https://')
  const { data } = await safeFetch(u, { maxBytes: ICS_MAX_BYTES, timeoutMs: 20_000, accept: 'text/calendar', fetchFn, resolve, tooBig: 'Der Kalender ist größer als 5 MB.' })
  const text = data.toString('utf8')
  if (!/BEGIN:VCALENDAR/i.test(text)) throw new Error('Unter der Adresse liegt kein Kalender im iCal-Format.')
  return text
}

/** Zwischenspeicher für den ICS-Text, damit nicht jede Ansicht den Kalender neu lädt. */
export class IcsCache {
  constructor(
    private readonly load: (url: string) => Promise<string>,
    private readonly store: { read(): { key: string; at: number; text: string } | null; write(v: { key: string; at: number; text: string }): void },
    private readonly now: () => number = Date.now
  ) {}

  private key(url: string): string {
    return createHash('sha256').update(url).digest('hex').slice(0, 16)
  }

  async text(url: string, force = false): Promise<{ text: string; at: number; stale?: string }> {
    const key = this.key(url)
    const cached = this.store.read()
    if (!force && cached && cached.key === key && this.now() - cached.at < ICS_CACHE_MS) return { text: cached.text, at: cached.at }
    try {
      const text = await this.load(url)
      const v = { key, at: this.now(), text }
      this.store.write(v)
      return { text, at: v.at }
    } catch (err) {
      // Ohne Netz bleibt der letzte Stand sichtbar, mit Hinweis.
      if (cached && cached.key === key) return { text: cached.text, at: cached.at, stale: err instanceof Error ? err.message : String(err) }
      throw err
    }
  }
}

// ── Google OAuth ───────────────────────────────────────────────────────────

export const GOOGLE_SCOPE = 'https://www.googleapis.com/auth/calendar.events'
export const GOOGLE_AUTH = 'https://accounts.google.com/o/oauth2/v2/auth'
export const GOOGLE_TOKEN = 'https://oauth2.googleapis.com/token'
export const GOOGLE_EVENTS = 'https://www.googleapis.com/calendar/v3/calendars/primary/events'

const b64url = (b: Buffer): string => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

export function pkce(random: (n: number) => Buffer = randomBytes): { verifier: string; challenge: string; state: string } {
  const verifier = b64url(random(32))
  return { verifier, challenge: b64url(createHash('sha256').update(verifier).digest()), state: b64url(random(16)) }
}

export function authUrl(clientId: string, redirectUri: string, challenge: string, state: string): string {
  const q = new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri, response_type: 'code', scope: GOOGLE_SCOPE, access_type: 'offline', prompt: 'consent', code_challenge: challenge, code_challenge_method: 'S256', state })
  return `${GOOGLE_AUTH}?${q.toString()}`
}

const PAGE = (title: string, text: string): string =>
  `<!doctype html><html lang="de"><meta charset="utf-8"><title>${title}</title><body style="font:15px system-ui;background:#111113;color:#f2f2f3;display:grid;place-items:center;height:100vh;margin:0"><div><h1 style="font-size:18px">${title}</h1><p style="color:#9a9aa3">${text}</p></div></body></html>`

/**
 * Lokaler Rückruf für die Anmeldung: nur auf 127.0.0.1, Zufallsport, schließt nach dem ersten
 * passenden Rückruf oder nach dem Zeitlimit. Ein falscher state wird abgelehnt.
 */
export function loopback(state: string, timeoutMs = 5 * 60_000): Promise<{ redirectUri: string; code: Promise<string>; close(): void }> {
  return new Promise((resolveStart, rejectStart) => {
    let finish: (err: Error | null, code?: string) => void = () => {}
    const code = new Promise<string>((res, rej) => {
      finish = (err, c) => (err ? rej(err) : res(c!))
    })
    code.catch(() => {})
    const server: Server = createServer((req, res) => {
      const u = new URL(req.url ?? '/', 'http://127.0.0.1')
      if (u.pathname !== '/oauth2callback') {
        res.writeHead(404).end()
        return
      }
      const err = u.searchParams.get('error')
      if (u.searchParams.get('state') !== state) {
        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' }).end(PAGE('Anmeldung abgelehnt', 'Die Antwort passt nicht zu dieser Anmeldung. Starte sie in BaxOS neu.'))
        done(new Error('Die Antwort von Google passt nicht zu dieser Anmeldung (state). Starte die Anmeldung neu.'))
        return
      }
      if (err || !u.searchParams.get('code')) {
        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' }).end(PAGE('Anmeldung abgebrochen', 'Du kannst dieses Fenster schließen.'))
        done(new Error(err === 'access_denied' ? 'Du hast den Zugriff bei Google abgelehnt.' : `Google meldet: ${err ?? 'kein Code'}.`))
        return
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(PAGE('BaxOS ist verbunden', 'Du kannst dieses Fenster schließen und zu BaxOS zurückkehren.'))
      done(null, u.searchParams.get('code')!)
    })
    const timer = setTimeout(() => done(new Error('Die Anmeldung hat länger als 5 Minuten gedauert. Starte sie neu.')), timeoutMs)
    let closed = false
    function done(err: Error | null, c?: string): void {
      if (closed) return
      closed = true
      clearTimeout(timer)
      server.close()
      finish(err, c)
    }
    server.on('error', rejectStart)
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      if (!addr || typeof addr === 'string') return rejectStart(new Error('Kein freier Port.'))
      resolveStart({ redirectUri: `http://127.0.0.1:${addr.port}/oauth2callback`, code, close: () => done(new Error('Abgebrochen.')) })
    })
  })
}

export type JsonFetch = (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>

export interface TokenSet {
  accessToken: string
  expiresAt: number
  refreshToken?: string
}

async function tokenRequest(fetchFn: JsonFetch, body: Record<string, string>, now: number): Promise<TokenSet> {
  const res = await fetchFn(GOOGLE_TOKEN, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body).toString() }).catch((e: unknown) => {
    throw new Error(`Google ist nicht erreichbar (${e instanceof Error ? e.message : String(e)}).`)
  })
  const j = (await res.json().catch(() => null)) as { access_token?: string; expires_in?: number; refresh_token?: string; error?: string; error_description?: string } | null
  if (!res.ok || !j?.access_token) {
    if (j?.error === 'invalid_grant') throw new Error('Die Anmeldung bei Google ist abgelaufen oder wurde widerrufen. Verbinde den Kalender neu.')
    if (j?.error === 'invalid_client') throw new Error('Google kennt diesen OAuth-Client nicht. Prüfe Client-ID und Client-Secret.')
    throw new Error(`Google meldet beim Anmelden Fehler ${res.status}: ${j?.error_description ?? j?.error ?? 'keine Angabe'}`)
  }
  return { accessToken: j.access_token, expiresAt: now + Math.max(60, j.expires_in ?? 3600) * 1000 - 60_000, refreshToken: j.refresh_token }
}

export function exchangeCode(fetchFn: JsonFetch, a: { code: string; verifier: string; redirectUri: string; clientId: string; clientSecret: string }, now = Date.now()): Promise<TokenSet> {
  return tokenRequest(fetchFn, { grant_type: 'authorization_code', code: a.code, code_verifier: a.verifier, redirect_uri: a.redirectUri, client_id: a.clientId, client_secret: a.clientSecret }, now)
}

export function refreshAccess(fetchFn: JsonFetch, a: { refreshToken: string; clientId: string; clientSecret: string }, now = Date.now()): Promise<TokenSet> {
  return tokenRequest(fetchFn, { grant_type: 'refresh_token', refresh_token: a.refreshToken, client_id: a.clientId, client_secret: a.clientSecret }, now)
}

// ── Google Kalender REST ───────────────────────────────────────────────────

interface GEvent {
  id?: string
  summary?: string
  location?: string
  description?: string
  status?: string
  start?: { date?: string; dateTime?: string }
  end?: { date?: string; dateTime?: string }
}

export function fromGoogle(g: GEvent): CalEvent | null {
  if (!g.id || g.status === 'cancelled' || !g.start) return null
  const allDay = !!g.start.date
  const start = allDay ? g.start.date! : new Date(g.start.dateTime ?? '').toISOString()
  const end = allDay ? (g.end?.date ?? addDaysKey(g.start.date!, 1)) : new Date(g.end?.dateTime ?? g.start.dateTime ?? '').toISOString()
  const ev: CalEvent = { id: g.id, title: g.summary?.trim() || '(ohne Titel)', start, end, allDay, source: 'google', editable: true }
  if (g.location) ev.location = g.location
  if (g.description) ev.description = g.description.slice(0, 4000)
  return ev
}

const DATE = /^\d{4}-\d{2}-\d{2}$/
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/

/** Prüft eine Eingabe und gibt eine Fehlermeldung oder ''. */
export function checkInput(i: EventInput): string {
  if (!i.title?.trim()) return 'Der Titel fehlt.'
  if (i.title.length > 300) return 'Der Titel ist zu lang.'
  if (!DATE.test(i.date) || Number.isNaN(Date.parse(i.date))) return 'Das Datum fehlt oder hat nicht die Form JJJJ-MM-TT.'
  if (i.endDate && (!DATE.test(i.endDate) || i.endDate < i.date)) return 'Das Enddatum liegt vor dem Beginn.'
  if (!i.allDay) {
    if (!i.start || !TIME.test(i.start)) return 'Die Startzeit fehlt oder hat nicht die Form HH:MM.'
    if (i.end && !TIME.test(i.end)) return 'Die Endzeit hat nicht die Form HH:MM.'
  }
  return ''
}

/** Rumpf für Google. Endet ein Termin vor seinem Beginn, liegt das Ende am nächsten Tag (über Mitternacht). */
export function toGoogle(i: EventInput, tz: string): Record<string, unknown> {
  const body: Record<string, unknown> = { summary: i.title.trim(), location: i.location?.trim() ?? '', description: i.description?.trim() ?? '' }
  if (i.allDay) {
    body.start = { date: i.date }
    body.end = { date: addDaysKey(i.endDate ?? i.date, 1) }
  } else {
    const start = i.start!
    let end = i.end
    let endDate = i.endDate ?? i.date
    if (!end) {
      const h = Number(start.slice(0, 2)) + 1
      end = `${pad(h % 24)}:${start.slice(3)}`
      if (h >= 24) endDate = addDaysKey(endDate, 1)
    } else if (!i.endDate && end <= start) endDate = addDaysKey(i.date, 1)
    body.start = { dateTime: `${i.date}T${start}:00`, timeZone: tz }
    body.end = { dateTime: `${endDate}T${end}:00`, timeZone: tz }
  }
  return body
}

/** Vorhandener Termin als Eingabe in Ortszeit, damit Änderungen darauf aufbauen. */
export function toInput(e: CalEvent, tz: string): EventInput {
  if (e.allDay) {
    const last = addDaysKey(e.end, -1)
    return { title: e.title, date: e.start, endDate: last > e.start ? last : undefined, allDay: true, location: e.location, description: e.description }
  }
  const s = wallOf(Date.parse(e.start), tz)
  const en = wallOf(Date.parse(e.end), tz)
  const endDate = dateKey(en)
  return { title: e.title, date: dateKey(s), start: `${pad(s.h)}:${pad(s.mi)}`, end: `${pad(en.h)}:${pad(en.mi)}`, endDate: endDate !== dateKey(s) ? endDate : undefined, allDay: false, location: e.location, description: e.description }
}

const WD = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa']
/** Klartext für den Master: Titel, Datum, Uhrzeit, Ort. */
export function describe(i: EventInput): string {
  const day = (k: string): string => {
    const [y, mo, d] = k.split('-').map(Number)
    return `${WD[new Date(Date.UTC(y, mo - 1, d)).getUTCDay()]}., ${pad(d)}.${pad(mo)}.${y}`
  }
  const lines = [`Titel: ${i.title}`, `Datum: ${day(i.date)}${i.endDate && i.endDate !== i.date ? ` bis ${day(i.endDate)}` : ''}`]
  lines.push(i.allDay ? 'Uhrzeit: ganztägig' : `Uhrzeit: ${i.start}${i.end ? ` bis ${i.end}` : ' (1 Stunde)'}${!i.endDate && i.end && i.start && i.end <= i.start ? ' (am Folgetag)' : ''}`)
  if (i.location) lines.push(`Ort: ${i.location}`)
  if (i.description) lines.push(`Beschreibung: ${i.description.slice(0, 600)}`)
  return lines.join('\n')
}

export interface GoogleDeps {
  fetch: JsonFetch
  clientId(): string | undefined
  clientSecret(): string | undefined
  refreshToken(): string | undefined
  tz: string
  now?: () => number
}

/** Zugriff auf den Hauptkalender. Das Access-Token liegt nur im Speicher. */
export class GoogleCalendar {
  private token: { value: string; expiresAt: number } | null = null

  constructor(private readonly d: GoogleDeps) {}

  connected(): boolean {
    return !!(this.d.refreshToken() && this.d.clientId() && this.d.clientSecret())
  }

  forget(): void {
    this.token = null
  }

  private async access(force = false): Promise<string> {
    const now = (this.d.now ?? Date.now)()
    if (!force && this.token && this.token.expiresAt > now) return this.token.value
    const refreshToken = this.d.refreshToken()
    const clientId = this.d.clientId()
    const clientSecret = this.d.clientSecret()
    if (!refreshToken || !clientId || !clientSecret) throw new Error('Google Kalender ist nicht verbunden. Verbinde ihn unter Verbindungen.')
    const t = await refreshAccess(this.d.fetch, { refreshToken, clientId, clientSecret }, now)
    this.token = { value: t.accessToken, expiresAt: t.expiresAt }
    return t.accessToken
  }

  /** Anfrage mit Token. Bei 401 einmal neu anmelden und wiederholen. */
  private async call(method: string, url: string, body?: unknown): Promise<unknown> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await this.access(attempt > 0)
      const res = await this.d
        .fetch(url, { method, headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined })
        .catch((e: unknown) => {
          throw new Error(`Google ist nicht erreichbar (${e instanceof Error ? e.message : String(e)}).`)
        })
      if (res.status === 401 && attempt === 0) {
        this.token = null
        continue
      }
      if (res.status === 204) return null
      const j = (await res.json().catch(() => null)) as { error?: { message?: string } } | null
      if (res.ok) return j
      if (res.status === 401) throw new Error('Google hat die Anmeldung abgelehnt. Verbinde den Kalender unter Verbindungen neu.')
      if (res.status === 403) throw new Error(`Google verweigert den Zugriff. Prüfe, ob die Google Calendar API in deinem Cloud-Projekt aktiviert ist und du den Zugriff erlaubt hast. (${j?.error?.message ?? '403'})`)
      if (res.status === 404 || res.status === 410) throw new Error('Diesen Termin gibt es in Google Kalender nicht mehr.')
      throw new Error(`Google Kalender meldet Fehler ${res.status}: ${j?.error?.message ?? 'keine Angabe'}`)
    }
    throw new Error('Google hat die Anmeldung abgelehnt. Verbinde den Kalender unter Verbindungen neu.')
  }

  async list(fromMs: number, toMs: number): Promise<CalEvent[]> {
    const out: CalEvent[] = []
    let pageToken = ''
    for (let page = 0; page < 10; page++) {
      const q = new URLSearchParams({ timeMin: new Date(fromMs).toISOString(), timeMax: new Date(toMs).toISOString(), singleEvents: 'true', orderBy: 'startTime', maxResults: '250' })
      if (pageToken) q.set('pageToken', pageToken)
      const j = (await this.call('GET', `${GOOGLE_EVENTS}?${q.toString()}`)) as { items?: GEvent[]; nextPageToken?: string } | null
      for (const g of j?.items ?? []) {
        const e = fromGoogle(g)
        if (e) out.push(e)
      }
      if (!j?.nextPageToken) break
      pageToken = j.nextPageToken
    }
    return sortEvents(out, this.d.tz)
  }

  async get(id: string): Promise<CalEvent> {
    const e = fromGoogle((await this.call('GET', `${GOOGLE_EVENTS}/${encodeURIComponent(id)}`)) as GEvent)
    if (!e) throw new Error('Diesen Termin gibt es in Google Kalender nicht mehr.')
    return e
  }

  async create(i: EventInput): Promise<CalEvent> {
    const err = checkInput(i)
    if (err) throw new Error(err)
    const e = fromGoogle((await this.call('POST', GOOGLE_EVENTS, toGoogle(i, this.d.tz))) as GEvent)
    if (!e) throw new Error('Google hat den Termin nicht bestätigt.')
    return e
  }

  async update(id: string, i: EventInput): Promise<CalEvent> {
    const err = checkInput(i)
    if (err) throw new Error(err)
    const e = fromGoogle((await this.call('PATCH', `${GOOGLE_EVENTS}/${encodeURIComponent(id)}`, toGoogle(i, this.d.tz))) as GEvent)
    if (!e) throw new Error('Google hat die Änderung nicht bestätigt.')
    return e
  }

  async remove(id: string): Promise<void> {
    await this.call('DELETE', `${GOOGLE_EVENTS}/${encodeURIComponent(id)}`)
  }
}
