import { describe, expect, it } from 'vitest'
import { authUrl, checkInput, describe as describeEvent, exchangeCode, expand, fetchIcs, fromGoogle, GoogleCalendar, IcsCache, loopback, parseIcs, parseLines, parseRule, pkce, toGoogle, toInput, wallToUtc, type JsonFetch } from '../src/main/calendar'
import { createHash } from 'node:crypto'

const TZ = 'Europe/Berlin'
const ms = (iso: string): number => Date.parse(iso)
const ics = (...events: string[]): string => ['BEGIN:VCALENDAR', 'VERSION:2.0', ...events.flatMap((e) => ['BEGIN:VEVENT', ...e.trim().split('\n').map((l) => l.trim()), 'END:VEVENT']), 'END:VCALENDAR'].join('\r\n')
const range = (from: string, to: string) => ({ fromMs: ms(from), toMs: ms(to), tz: TZ })

describe('Zeitzonen', () => {
  it('rechnet Ortszeit in Berlin um, auch über die Zeitumstellung', () => {
    expect(new Date(wallToUtc({ y: 2026, mo: 3, d: 28, h: 10, mi: 0, s: 0 }, TZ)).toISOString()).toBe('2026-03-28T09:00:00.000Z')
    expect(new Date(wallToUtc({ y: 2026, mo: 3, d: 30, h: 10, mi: 0, s: 0 }, TZ)).toISOString()).toBe('2026-03-30T08:00:00.000Z')
    expect(new Date(wallToUtc({ y: 2026, mo: 10, d: 25, h: 1, mi: 30, s: 0 }, TZ)).toISOString()).toBe('2026-10-24T23:30:00.000Z')
  })
})

describe('ICS lesen', () => {
  it('löst Zeilenfaltung, Parameter mit Anführungszeichen und Escapes auf', () => {
    const p = parseLines('SUMMARY:Lange\r\n  Zeile\r\nDTSTART;TZID="Europe/Berlin":20261121T100000\r\n')
    expect(p[0]).toEqual({ name: 'SUMMARY', params: {}, value: 'Lange Zeile' })
    expect(p[1].params.TZID).toBe('Europe/Berlin')
    const ev = parseIcs(ics('UID:a\nDTSTART:20261121T090000Z\nDTEND:20261121T100000Z\nSUMMARY:Zahnarzt\\, Kontrolle\nLOCATION:Hauptstr. 1\\nOffenburg\nDESCRIPTION:Karte\\; mitnehmen'), range('2026-11-21T00:00:00Z', '2026-11-22T00:00:00Z'))
    expect(ev).toEqual([{ id: `a#${ms('2026-11-21T09:00:00Z')}`, title: 'Zahnarzt, Kontrolle', start: '2026-11-21T09:00:00.000Z', end: '2026-11-21T10:00:00.000Z', allDay: false, location: 'Hauptstr. 1\nOffenburg', description: 'Karte; mitnehmen', source: 'ics', editable: false }])
  })
  it('liest TZID, ganztägige Termine und überspringt abgesagte', () => {
    const ev = parseIcs(
      ics('UID:t\nDTSTART;TZID=Europe/Berlin:20261121T100000\nDTEND;TZID=Europe/Berlin:20261121T113000\nSUMMARY:Besichtigung', 'UID:g\nDTSTART;VALUE=DATE:20261123\nDTEND;VALUE=DATE:20261125\nSUMMARY:Urlaub', 'UID:x\nSTATUS:CANCELLED\nDTSTART:20261121T120000Z\nSUMMARY:Abgesagt'),
      range('2026-11-20T00:00:00Z', '2026-11-30T00:00:00Z')
    )
    expect(ev.map((e) => [e.title, e.start, e.end, e.allDay])).toEqual([
      ['Besichtigung', '2026-11-21T09:00:00.000Z', '2026-11-21T10:30:00.000Z', false],
      ['Urlaub', '2026-11-23', '2026-11-25', true]
    ])
  })
  it('behält einen Termin über Mitternacht und eine Dauer statt Ende', () => {
    const ev = parseIcs(ics('UID:n\nDTSTART;TZID=Europe/Berlin:20261121T230000\nDTEND;TZID=Europe/Berlin:20261122T013000\nSUMMARY:Nachtschicht', 'UID:d\nDTSTART:20261122T080000Z\nDURATION:PT45M\nSUMMARY:Kurz'), range('2026-11-22T00:00:00Z', '2026-11-23T00:00:00Z'))
    expect(ev[0]).toMatchObject({ title: 'Nachtschicht', start: '2026-11-21T22:00:00.000Z', end: '2026-11-22T00:30:00.000Z' })
    expect(ev[1]).toMatchObject({ title: 'Kurz', end: '2026-11-22T08:45:00.000Z' })
  })
  it('hält eine wöchentliche Serie über die Sommerzeit auf derselben Ortszeit', () => {
    const ev = parseIcs(ics('UID:w\nDTSTART;TZID=Europe/Berlin:20260316T100000\nDTEND;TZID=Europe/Berlin:20260316T110000\nRRULE:FREQ=WEEKLY;COUNT=4\nSUMMARY:Jour fixe'), range('2026-03-01T00:00:00Z', '2026-05-01T00:00:00Z'))
    expect(ev.map((e) => e.start)).toEqual(['2026-03-16T09:00:00.000Z', '2026-03-23T09:00:00.000Z', '2026-03-30T08:00:00.000Z', '2026-04-06T08:00:00.000Z'])
  })
  it('wiederholt mit BYDAY, INTERVAL und UNTIL und lässt Ausnahmen weg', () => {
    const text = ics(
      'UID:s\nDTSTART;TZID=Europe/Berlin:20261102T183000\nDTEND;TZID=Europe/Berlin:20261102T193000\nRRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH;UNTIL=20261203T235959Z\nEXDATE;TZID=Europe/Berlin:20261116T183000\nSUMMARY:Sport',
      'UID:s\nRECURRENCE-ID;TZID=Europe/Berlin:20261105T183000\nDTSTART;TZID=Europe/Berlin:20261105T200000\nDTEND;TZID=Europe/Berlin:20261105T210000\nSUMMARY:Sport (verschoben)'
    )
    const ev = parseIcs(text, range('2026-11-01T00:00:00Z', '2026-12-31T00:00:00Z'))
    expect(ev.map((e) => `${e.title} ${e.start}`)).toEqual([
      'Sport 2026-11-02T17:30:00.000Z',
      'Sport (verschoben) 2026-11-05T19:00:00.000Z',
      'Sport 2026-11-19T17:30:00.000Z',
      'Sport 2026-11-30T17:30:00.000Z',
      'Sport 2026-12-03T17:30:00.000Z'
    ])
  })
  it('wiederholt täglich, monatlich und jährlich, auch ganztägig', () => {
    const t = ics('UID:d\nDTSTART:20261120T070000Z\nRRULE:FREQ=DAILY;INTERVAL=3;COUNT=3\nSUMMARY:D', 'UID:m\nDTSTART;VALUE=DATE:20260131\nRRULE:FREQ=MONTHLY;COUNT=4\nSUMMARY:Miete', 'UID:y\nDTSTART;VALUE=DATE:20001124\nRRULE:FREQ=YEARLY\nSUMMARY:Geburtstag')
    const ev = parseIcs(t, range('2026-01-01T00:00:00Z', '2026-12-31T00:00:00Z'))
    expect(ev.filter((e) => e.title === 'D').map((e) => e.start.slice(0, 10))).toEqual(['2026-11-20', '2026-11-23', '2026-11-26'])
    // Den 31. gibt es nicht in jedem Monat: Februar entfällt.
    expect(ev.filter((e) => e.title === 'Miete').map((e) => e.start)).toEqual(['2026-01-31', '2026-03-31', '2026-05-31', '2026-07-31'])
    expect(ev.filter((e) => e.title === 'Geburtstag').map((e) => e.start)).toEqual(['2026-11-24'])
  })
  it('zeigt bei unbekannten Regeln nur den ersten Termin statt falscher', () => {
    expect(parseRule('FREQ=MONTHLY;BYDAY=2MO', TZ)).toBeNull()
    expect(parseRule('FREQ=MONTHLY;BYSETPOS=-1;BYDAY=FR', TZ)).toBeNull()
    expect(parseRule('FREQ=HOURLY', TZ)).toBeNull()
    const ev = parseIcs(ics('UID:u\nDTSTART:20261102T080000Z\nRRULE:FREQ=MONTHLY;BYSETPOS=-1;BYDAY=FR\nSUMMARY:Letzter Freitag'), range('2026-11-01T00:00:00Z', '2027-03-01T00:00:00Z'))
    expect(ev).toHaveLength(1)
  })
  it('bricht lange Serien am Ende des Zeitraums ab', () => {
    const start = { ms: ms('2010-01-01T08:00:00Z'), wall: { y: 2010, mo: 1, d: 1, h: 8, mi: 0, s: 0 }, tz: 'UTC', allDay: false }
    const out = expand(start, { freq: 'DAILY', interval: 1 }, ms('2026-11-22T00:00:00Z'))
    expect(new Date(out[out.length - 1].ms).toISOString()).toBe('2026-11-21T08:00:00.000Z')
  })
})

describe('ICS abrufen', () => {
  const pub = async (): Promise<string[]> => ['142.250.0.1']
  it('lädt nur https, ohne Weiterleitung, und prüft das Format', async () => {
    const ok = (async () => new Response('BEGIN:VCALENDAR\r\nEND:VCALENDAR', { status: 200, headers: { 'content-type': 'text/calendar' } })) as never
    expect(await fetchIcs('webcal://calendar.google.com/x.ics', ok, pub)).toContain('VCALENDAR')
    await expect(fetchIcs('http://calendar.google.com/x.ics', ok, pub)).rejects.toThrow('https')
    await expect(fetchIcs('https://10.0.0.1/x.ics', ok, pub)).rejects.toThrow('eigenen Netz')
    await expect(fetchIcs('https://calendar.google.com/x.ics', (async () => new Response(null, { status: 301, headers: { location: 'https://evil.example' } })) as never, pub)).rejects.toThrow('Weiterleitungen')
    await expect(fetchIcs('https://calendar.google.com/x.ics', (async () => new Response('<html>', { status: 200 })) as never, pub)).rejects.toThrow('kein Kalender')
  })
  it('hält den Kalender fünf Minuten vor und zeigt ohne Netz den letzten Stand', async () => {
    let now = 1_000_000
    let calls = 0
    let fail = false
    let saved: { key: string; at: number; text: string } | null = null
    const c = new IcsCache(
      async () => {
        calls++
        if (fail) throw new Error('offline')
        return `TEXT${calls}`
      },
      { read: () => saved, write: (v) => (saved = v) },
      () => now
    )
    expect((await c.text('https://a')).text).toBe('TEXT1')
    now += 60_000
    expect((await c.text('https://a')).text).toBe('TEXT1')
    now += 5 * 60_000
    expect((await c.text('https://a')).text).toBe('TEXT2')
    fail = true
    now += 10 * 60_000
    expect(await c.text('https://a')).toMatchObject({ text: 'TEXT2', stale: 'offline' })
    await expect(c.text('https://andere')).rejects.toThrow('offline')
  })
})

describe('Google-Anmeldung', () => {
  it('bildet PKCE nach S256 und eine Anmeldeadresse mit allen Angaben', () => {
    const p = pkce()
    expect(p.verifier).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(p.challenge).toBe(createHash('sha256').update(p.verifier).digest('base64url'))
    const u = new URL(authUrl('cid', 'http://127.0.0.1:5555/oauth2callback', p.challenge, p.state))
    expect(Object.fromEntries(u.searchParams)).toMatchObject({ client_id: 'cid', scope: 'https://www.googleapis.com/auth/calendar.events', access_type: 'offline', prompt: 'consent', code_challenge_method: 'S256', code_challenge: p.challenge, state: p.state, response_type: 'code' })
  })
  it('nimmt den Rückruf nur auf 127.0.0.1 und nur mit passendem state an', async () => {
    const lb = await loopback('richtig')
    expect(lb.redirectUri).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/oauth2callback$/)
    const bad = await fetch(`${lb.redirectUri}?state=falsch&code=x`)
    expect(bad.status).toBe(400)
    await expect(lb.code).rejects.toThrow('state')
    const lb2 = await loopback('s2')
    const good = await fetch(`${lb2.redirectUri}?state=s2&code=abc`)
    expect(good.status).toBe(200)
    expect(await lb2.code).toBe('abc')
    await expect(fetch(`${lb2.redirectUri}?state=s2&code=nochmal`)).rejects.toThrow()
  })
  it('schließt nach dem Zeitlimit', async () => {
    const lb = await loopback('s', 30)
    await expect(lb.code).rejects.toThrow('5 Minuten')
  })
  it('tauscht den Code mit Verifier und meldet widerrufene Anmeldungen klar', async () => {
    const bodies: string[] = []
    const f: JsonFetch = async (_u, init) => {
      bodies.push(init.body!)
      return { ok: true, status: 200, json: async () => ({ access_token: 'at', expires_in: 3600, refresh_token: 'rt' }) }
    }
    const t = await exchangeCode(f, { code: 'c', verifier: 'v', redirectUri: 'http://127.0.0.1:1/oauth2callback', clientId: 'id', clientSecret: 'sec' }, 0)
    expect(t).toMatchObject({ accessToken: 'at', refreshToken: 'rt' })
    expect(Object.fromEntries(new URLSearchParams(bodies[0]))).toEqual({ grant_type: 'authorization_code', code: 'c', code_verifier: 'v', redirect_uri: 'http://127.0.0.1:1/oauth2callback', client_id: 'id', client_secret: 'sec' })
    const revoked: JsonFetch = async () => ({ ok: false, status: 400, json: async () => ({ error: 'invalid_grant' }) })
    await expect(exchangeCode(revoked, { code: 'c', verifier: 'v', redirectUri: 'x', clientId: 'id', clientSecret: 's' })).rejects.toThrow('Verbinde den Kalender neu')
  })
})

describe('Google Kalender', () => {
  function setup(responses: ((url: string, init: { method: string; headers: Record<string, string>; body?: string }) => { status: number; body?: unknown })[]) {
    const calls: { url: string; method: string; headers: Record<string, string>; body?: string }[] = []
    let now = 0
    const f: JsonFetch = async (url, init) => {
      calls.push({ url, ...init })
      if (url === 'https://oauth2.googleapis.com/token') return { ok: true, status: 200, json: async () => ({ access_token: `at${calls.filter((c) => c.url.includes('token')).length}`, expires_in: 3600 }) }
      const r = responses.shift()!(url, init)
      return { ok: r.status < 300, status: r.status, json: async () => r.body }
    }
    const g = new GoogleCalendar({ fetch: f, clientId: () => 'id', clientSecret: () => 'sec', refreshToken: () => 'rt', tz: TZ, now: () => now })
    return { g, calls, tick: (n: number) => (now += n) }
  }
  it('liest Termine und bildet sie ab', async () => {
    const s = setup([() => ({ status: 200, body: { items: [{ id: 'e1', summary: 'Zahnarzt', start: { dateTime: '2026-11-24T10:00:00+01:00' }, end: { dateTime: '2026-11-24T10:30:00+01:00' }, location: 'Offenburg' }, { id: 'e2', summary: 'Urlaub', start: { date: '2026-11-26' }, end: { date: '2026-11-28' } }, { id: 'e3', status: 'cancelled' }] } })])
    const list = await s.g.list(ms('2026-11-21T00:00:00Z'), ms('2026-12-05T00:00:00Z'))
    expect(list).toEqual([
      { id: 'e1', title: 'Zahnarzt', start: '2026-11-24T09:00:00.000Z', end: '2026-11-24T09:30:00.000Z', allDay: false, location: 'Offenburg', source: 'google', editable: true },
      { id: 'e2', title: 'Urlaub', start: '2026-11-26', end: '2026-11-28', allDay: true, source: 'google', editable: true }
    ])
    const q = new URL(s.calls[1].url).searchParams
    expect(Object.fromEntries(q)).toMatchObject({ singleEvents: 'true', orderBy: 'startTime', timeMin: '2026-11-21T00:00:00.000Z' })
    expect(s.calls[1].headers.Authorization).toBe('Bearer at1')
  })
  it('erneuert das Token nach Ablauf und bei 401 genau einmal', async () => {
    const s = setup([() => ({ status: 200, body: { items: [] } }), () => ({ status: 200, body: { items: [] } }), () => ({ status: 401 }), () => ({ status: 200, body: { items: [] } }), () => ({ status: 401 }), () => ({ status: 401 })])
    await s.g.list(0, 1)
    await s.g.list(0, 1)
    expect(s.calls.filter((c) => c.url.includes('token'))).toHaveLength(1)
    s.tick(3600_000)
    await s.g.list(0, 1)
    expect(s.calls.filter((c) => c.url.includes('token'))).toHaveLength(3)
    await expect(s.g.list(0, 1)).rejects.toThrow('Verbinde den Kalender unter Verbindungen neu')
  })
  it('sendet beim Anlegen, Ändern und Löschen die richtigen Anfragen', async () => {
    const created = { id: 'n1', summary: 'Zahnarzt', start: { dateTime: '2026-12-01T09:00:00Z' }, end: { dateTime: '2026-12-01T10:00:00Z' } }
    const s = setup([() => ({ status: 200, body: created }), () => ({ status: 200, body: created }), () => ({ status: 204 })])
    await s.g.create({ title: 'Zahnarzt', date: '2026-12-01', start: '10:00', end: '11:00', allDay: false, location: 'Praxis' })
    const post = s.calls[1]
    expect(post.method).toBe('POST')
    expect(JSON.parse(post.body!)).toEqual({ summary: 'Zahnarzt', location: 'Praxis', description: '', start: { dateTime: '2026-12-01T10:00:00', timeZone: TZ }, end: { dateTime: '2026-12-01T11:00:00', timeZone: TZ } })
    await s.g.update('n1/x', { title: 'Zahnarzt', date: '2026-12-08', allDay: true })
    expect(s.calls[2]).toMatchObject({ method: 'PATCH', url: 'https://www.googleapis.com/calendar/v3/calendars/primary/events/n1%2Fx' })
    expect(JSON.parse(s.calls[2].body!)).toMatchObject({ start: { date: '2026-12-08' }, end: { date: '2026-12-09' } })
    await s.g.remove('n1')
    expect(s.calls[3].method).toBe('DELETE')
  })
  it('meldet 403 und 404 im Klartext und prüft Eingaben vorher', async () => {
    const s = setup([() => ({ status: 403, body: { error: { message: 'Calendar API has not been used' } } }), () => ({ status: 404 })])
    await expect(s.g.list(0, 1)).rejects.toThrow('Calendar API in deinem Cloud-Projekt aktiviert')
    await expect(s.g.remove('weg')).rejects.toThrow('gibt es in Google Kalender nicht mehr')
    await expect(s.g.create({ title: '', date: '2026-12-01', allDay: true })).rejects.toThrow('Titel fehlt')
    expect(checkInput({ title: 'x', date: '1.12.2026', allDay: true })).toContain('JJJJ-MM-TT')
    expect(checkInput({ title: 'x', date: '2026-12-01', start: '25:00', allDay: false })).toContain('Startzeit')
    const none = new GoogleCalendar({ fetch: async () => ({ ok: true, status: 200, json: async () => ({}) }), clientId: () => undefined, clientSecret: () => undefined, refreshToken: () => undefined, tz: TZ })
    await expect(none.list(0, 1)).rejects.toThrow('nicht verbunden')
  })
  it('legt Termine über Mitternacht auf den Folgetag und beschreibt sie im Klartext', () => {
    expect(toGoogle({ title: 'Nacht', date: '2026-12-01', start: '23:00', end: '01:00', allDay: false }, TZ)).toMatchObject({ end: { dateTime: '2026-12-02T01:00:00' } })
    expect(toGoogle({ title: 'Ohne Ende', date: '2026-12-01', start: '23:30', allDay: false }, TZ)).toMatchObject({ end: { dateTime: '2026-12-02T00:30:00' } })
    expect(describeEvent({ title: 'Nacht', date: '2026-12-01', start: '23:00', end: '01:00', allDay: false, location: 'Kehl' })).toBe('Titel: Nacht\nDatum: Di., 01.12.2026\nUhrzeit: 23:00 bis 01:00 (am Folgetag)\nOrt: Kehl')
    const e = fromGoogle({ id: 'a', summary: 'A', start: { dateTime: '2026-12-01T22:00:00Z' }, end: { dateTime: '2026-12-02T00:00:00Z' } })!
    expect(toInput(e, TZ)).toMatchObject({ date: '2026-12-01', start: '23:00', end: '01:00', endDate: '2026-12-02' })
  })
})

describe('Agenda', () => {
  it('ordnet Termine nach Tagen, über Mitternacht an beiden Tagen, Ganztägiges zuerst', async () => {
    const { agenda } = await import('../src/shared/agenda')
    const ev = (id: string, start: string, end: string, allDay = false) => ({ id, title: id, start, end, allDay, source: 'ics' as const, editable: false })
    const days = agenda([ev('Nacht', '2026-11-21T22:00:00Z', '2026-11-22T00:30:00Z'), ev('Zahnarzt', '2026-11-21T09:00:00Z', '2026-11-21T09:30:00Z'), ev('Urlaub', '2026-11-21', '2026-11-23', true)], '2026-11-21', 3, TZ)
    expect(days.map((d) => [d.date, d.items.map((i) => `${i.event.title} ${i.time}`)])).toEqual([
      ['2026-11-21', ['Urlaub ganztägig', 'Zahnarzt 10:00–10:30', 'Nacht ab 23:00']],
      ['2026-11-22', ['Urlaub ganztägig', 'Nacht bis 01:30']],
      ['2026-11-23', []]
    ])
  })
})
