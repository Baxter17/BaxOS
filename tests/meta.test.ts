import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { audioCodecAus, captionFehler, META_API_VERSION, META_GRAPH, metaFehlerText, naechsterSlot, postEingabeAus, REEL, SLOT_VORLAUF_MS, videoProbleme } from '../src/shared/meta'
import { META_TICK_MS, META_UNTERBROCHEN, MetaHub, metaTokenAblage, type MetaDeps } from '../src/main/meta'
import { registerMeta } from '../src/main/metaIpc'

const tmp = (n: string): string => mkdtempSync(join(tmpdir(), `meta-${n}-`))

const REEL_MP4 = (o: { w?: number; h?: number; dauer?: string; codec?: string; audio?: string; fps?: number } = {}): string => `Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'reel.mp4':
  Duration: ${o.dauer ?? '00:00:20.00'}, start: 0.000000, bitrate: 4000 kb/s
  Stream #0:0[0x1](und): Video: ${o.codec ?? 'h264'} (High) (avc1 / 0x31637661), yuv420p(progressive), ${o.w ?? 1080}x${o.h ?? 1920} [SAR 1:1 DAR 9:16], 3800 kb/s, ${o.fps ?? 30} fps, ${o.fps ?? 30} tbr, 15360 tbn (default)
    Metadata:
      handler_name    : VideoHandler
  Stream #0:1[0x2](und): Audio: ${o.audio ?? 'aac'} (LC) (mp4a / 0x6134706D), 48000 Hz, stereo, fltp, 192 kb/s (default)`

describe('Bildunterschrift', () => {
  it('lässt normale Texte durch', () => {
    expect(captionFehler('Neues Reel #bax @freund')).toBeNull()
    expect(captionFehler('')).toBeNull()
  })
  it('meldet zu lange Texte, zu viele Hashtags und Erwähnungen', () => {
    expect(captionFehler('a'.repeat(REEL.captionMax))).toBeNull()
    expect(captionFehler('a'.repeat(REEL.captionMax + 1))).toMatch(/2201 Zeichen.*höchstens 2200/)
    expect(captionFehler(Array.from({ length: 31 }, (_, i) => `#tag${i}`).join(' '))).toMatch(/31 Hashtags/)
    expect(captionFehler(Array.from({ length: 30 }, (_, i) => `#tag${i}`).join(' '))).toBeNull()
    expect(captionFehler(Array.from({ length: 21 }, (_, i) => `@konto${i}`).join(' '))).toMatch(/21 Konten/)
    // E-Mail-Adressen und Farbwerte im Wort zählen nicht.
    expect(captionFehler(Array.from({ length: 25 }, () => 'mail@firma.de').join(' '))).toBeNull()
  })
})

describe('Video-Prüfung', () => {
  it('nimmt ein 9:16-MP4 mit H.264 und AAC', () => {
    expect(videoProbleme({ datei: '/x/reel.mp4', bytes: 10_000_000, ausgabe: REEL_MP4() })).toEqual([])
    expect(audioCodecAus(REEL_MP4())).toBe('aac')
  })
  it('meldet Format, Größe, Seitenverhältnis, Länge, Codec und Ton', () => {
    expect(videoProbleme({ datei: '/x/a.webm', bytes: 1, ausgabe: null })[0]).toMatch(/WEBM.*MP4 oder MOV/)
    expect(videoProbleme({ datei: '/x/a.mp4', bytes: REEL.maxBytes + 1, ausgabe: null })[0]).toMatch(/Größe/)
    const quer = videoProbleme({ datei: '/x/a.mp4', bytes: 1, ausgabe: REEL_MP4({ w: 1920, h: 1080 }) })
    expect(quer.join(' ')).toMatch(/Seitenverhältnis: 1920×1080/)
    expect(videoProbleme({ datei: '/x/a.mp4', bytes: 1, ausgabe: REEL_MP4({ dauer: '00:00:02.00' }) }).join(' ')).toMatch(/Länge: 2,0 s/)
    expect(videoProbleme({ datei: '/x/a.mp4', bytes: 1, ausgabe: REEL_MP4({ dauer: '00:16:00.00' }) }).join(' ')).toMatch(/höchstens 15 Minuten/)
    expect(videoProbleme({ datei: '/x/a.mov', bytes: 1, ausgabe: REEL_MP4({ codec: 'prores' }) }).join(' ')).toMatch(/prores/)
    expect(videoProbleme({ datei: '/x/a.mp4', bytes: 1, ausgabe: REEL_MP4({ audio: 'mp3' }) }).join(' ')).toMatch(/Tonspur: mp3/)
    expect(videoProbleme({ datei: '/x/a.mp4', bytes: 1, ausgabe: REEL_MP4({ fps: 120 }) }).join(' ')).toMatch(/Bildrate/)
    expect(videoProbleme({ datei: '/x/a.mp4', bytes: 1, ausgabe: 'kein Video' })).toEqual(['Keine Videospur gefunden.'])
  })
  it('lässt 1080×1918 als 9:16 gelten', () => {
    expect(videoProbleme({ datei: '/x/a.mp4', bytes: 1, ausgabe: REEL_MP4({ w: 1080, h: 1918 }) })).toEqual([])
  })
})

describe('Nächster freier Termin', () => {
  const jetzt = new Date(2026, 11, 19, 17, 55) // 19.12. 17:55 Ortszeit
  it('nimmt die nächste Uhrzeit mit mindestens 10 Minuten Vorlauf', () => {
    expect(naechsterSlot(['18:30', '12:00'], jetzt, [])).toBe(new Date(2026, 11, 19, 18, 30).toISOString())
    // 18:00 liegt zu nah: nächster Tag 12:00.
    expect(naechsterSlot(['18:00', '12:00'], jetzt, [])).toBe(new Date(2026, 11, 20, 12, 0).toISOString())
  })
  it('überspringt belegte Termine', () => {
    const belegt = [new Date(2026, 11, 19, 18, 30).toISOString()]
    expect(naechsterSlot(['18:30', '12:00'], jetzt, belegt)).toBe(new Date(2026, 11, 20, 12, 0).toISOString())
  })
  it('ohne gültige Uhrzeiten: jetzt plus Vorlauf, auf 5 Minuten aufgerundet', () => {
    const t = Date.parse(naechsterSlot(['25:00', 'quatsch'], jetzt, []))
    expect(t).toBeGreaterThanOrEqual(jetzt.getTime() + SLOT_VORLAUF_MS)
    expect(new Date(t).getMinutes() % 5).toBe(0)
  })
})

describe('Fehler der Graph API', () => {
  it('übersetzt bekannte Codes', () => {
    expect(metaFehlerText({ error: { message: 'Error validating access token: Session has expired', type: 'OAuthException', code: 190 } })).toMatch(/Token ist abgelaufen/)
    expect(metaFehlerText({ error: { message: '(#10) Application does not have permission', code: 10 } })).toMatch(/fehlt ein Recht.*instagram_content_publish/)
    expect(metaFehlerText({ error: { message: 'limit', code: 9, error_subcode: 2207042 } })).toMatch(/Tageslimit/)
    expect(metaFehlerText({ error: { message: 'x', code: 4 } })).toMatch(/Zu viele Anfragen/)
    expect(metaFehlerText({ error: { message: 'Unsupported format', code: 352, error_subcode: 2207026 } })).toMatch(/Videoformat/)
  })
  it('kommt mit Unbekanntem klar', () => {
    expect(metaFehlerText(null, 500)).toBe('Instagram antwortet mit Fehler 500.')
    expect(metaFehlerText('Bad Gateway', 502)).toMatch(/502.*Bad Gateway/)
    expect(metaFehlerText({ debug_info: { type: 'ProcessingFailedError', message: 'Request processing failed' } })).toMatch(/Request processing failed/)
  })
})

describe('Eingabe von der Oberfläche', () => {
  it('prüft Form und Zeit', () => {
    expect(postEingabeAus(null)).toBe('Ungültige Eingabe.')
    expect(postEingabeAus({ karte: '', caption: '' })).toBe('Kein Video gewählt.')
    expect(postEingabeAus({ karte: 'k', caption: 'c', wann: 'morgen' })).toBe('Ungültige Zeit.')
    expect(postEingabeAus({ karte: 'k', caption: 'c', trotzdem: 'ja' })).toEqual({ karte: 'k', caption: 'c' })
    expect(postEingabeAus({ karte: 'k', caption: 'c', wann: '2026-12-20T17:00:00.000Z', trotzdem: true })).toEqual({ karte: 'k', caption: 'c', wann: '2026-12-20T17:00:00.000Z', trotzdem: true })
  })
})

// ── MetaHub mit nachgebautem Graph API ──

const TOKEN = 'EAAG-geheim-123'

interface Fake {
  fetch: MetaDeps['fetch']
  calls: { url: string; method: string; headers: Record<string, string>; body: string | number }[]
  status: string[]
}

function fakeMeta(o: { status?: string[]; accounts?: unknown; publishFail?: boolean; igTyp?: string } = {}): Fake {
  const calls: Fake['calls'] = []
  const status = [...(o.status ?? ['IN_PROGRESS', 'FINISHED'])]
  let published = 0
  const json = (v: unknown, s = 200): Response => new Response(JSON.stringify(v), { status: s, headers: { 'Content-Type': 'application/json' } })
  const fetch: MetaDeps['fetch'] = async (url, init) => {
    const method = init?.method ?? 'GET'
    const headers = (init?.headers ?? {}) as Record<string, string>
    const body = init?.body
    calls.push({ url, method, headers, body: typeof body === 'string' ? body : body ? (body as Uint8Array).byteLength : '' })
    const u = new URL(url)
    const p = u.pathname
    if (u.host === 'rupload.facebook.com') return json({ success: true, message: 'Upload successful.' })
    if (u.host === 'graph.instagram.com' && p.endsWith('/me')) return json(u.searchParams.get('fields')?.includes('account_type') ? { user_id: '1784', username: 'bax_ig', account_type: o.igTyp ?? 'BUSINESS', id: '999' } : { id: '999' })
    if (p.endsWith('/me/accounts')) return json(o.accounts ?? { data: [{ name: 'Bax Seite', instagram_business_account: { id: '1784', username: 'bax' } }] })
    if (p.endsWith('/me/permissions')) return json({ data: ['instagram_basic', 'instagram_content_publish', 'pages_show_list', 'pages_read_engagement', 'business_management'].map((permission) => ({ permission, status: 'granted' })) })
    if (p.endsWith('/1784/content_publishing_limit')) return json({ data: [{ quota_usage: 3, config: { quota_total: 50, quota_duration: 86400 } }] })
    if (p.endsWith('/1784/media') && method === 'POST') return json({ id: 'C1', uri: `https://rupload.facebook.com/ig-api-upload/${META_API_VERSION}/C1` })
    if (p.endsWith('/C1')) {
      const s = status.shift() ?? 'FINISHED'
      return json({ status_code: s, status: s === 'ERROR' ? 'Error: Media upload has failed with error code 2207026' : s, id: 'C1' })
    }
    if (p.endsWith('/1784/media_publish')) {
      published++
      return o.publishFail ? json({ error: { message: 'boom', code: 1 } }, 500) : json({ id: `M${published}` })
    }
    if (/\/M\d+$/.test(p)) return json({ permalink: 'https://www.instagram.com/reel/abc/', id: 'M1' })
    return json({ error: { message: 'unbekannt', code: 100 } }, 400)
  }
  return { fetch, calls, status }
}

function hub(o: { dir?: string; fake?: Fake; freigabe?: { ok: boolean; fehlt: string[] }; now?: () => Date; tokenStart?: string | null; probe?: string } = {}): { h: MetaHub; dir: string; fake: Fake; changed: ReturnType<typeof vi.fn>; token: { v: string | null } } {
  const dir = o.dir ?? tmp('hub')
  const video = join(dir, 'reel.mp4')
  writeFileSync(video, Buffer.alloc(2048, 1))
  const fake = o.fake ?? fakeMeta()
  const token = { v: o.tokenStart === undefined ? null : o.tokenStart }
  const changed = vi.fn()
  const h = new MetaHub({
    dir: join(dir, 'meta'),
    fetch: fake.fetch,
    token: { get: () => token.v, set: (t) => void (token.v = t) },
    datei: (k) => (k === 'karte1' || k === 'karte2' ? { pfad: video, titel: `Reel ${k}` } : null),
    ffmpeg: () => '/usr/bin/ffmpeg',
    probe: async () => o.probe ?? REEL_MP4(),
    freigabe: () => o.freigabe ?? { ok: true, fehlt: [] },
    changed,
    now: o.now,
    pause: async () => undefined
  })
  return { h, dir, fake, changed, token }
}

const fertig = async (h: MetaHub, id: string): Promise<void> => {
  for (let i = 0; i < 200; i++) {
    const p = h.liste().find((x) => x.id === id)
    if (p && p.status !== 'laeuft' && p.status !== 'geplant') return
    await new Promise((r) => setTimeout(r, 1))
  }
}

describe('MetaHub: verbinden', () => {
  it('findet das Instagram-Konto über die Seiten und speichert nur ein Kennzeichen', async () => {
    const { h, dir, token } = hub()
    const s = await h.verbinden(`  ${TOKEN} `)
    expect(s).toMatchObject({ verbunden: true, konto: { igUserId: '1784', username: 'bax', seite: 'Bax Seite' } })
    expect(token.v).toBe(TOKEN)
    expect(JSON.stringify(h.status())).not.toContain(TOKEN)
    for (const f of readdirSync(join(dir, 'meta'))) expect(readFileSync(join(dir, 'meta', f), 'utf8')).not.toContain(TOKEN)
  })
  it('meldet, wenn kein Business-Konto am Token hängt', async () => {
    const { h, token } = hub({ fake: fakeMeta({ accounts: { data: [{ name: 'Seite ohne IG' }] } }) })
    const s = await h.verbinden(TOKEN)
    expect(s.verbunden).toBe(false)
    expect(s.fehler).toMatch(/Kein Instagram-Business- oder Creator-Konto/)
    expect(token.v).toBeNull()
  })
  it('trennen löscht das Token und bricht geplante Posts ab', async () => {
    const { h, token } = hub({ now: () => new Date('2026-12-19T10:00:00Z') })
    await h.verbinden(TOKEN)
    const p = await h.posten({ karte: 'karte1', caption: 'x', wann: '2026-12-19T18:00:00Z' })
    expect('id' in p && p.status).toBe('geplant')
    const s = h.trennen()
    expect(s.verbunden).toBe(false)
    expect(token.v).toBeNull()
    expect(h.liste()[0].status).toBe('abgebrochen')
  })
})

describe('MetaHub: posten', () => {
  it('läuft den ganzen Weg: Container, Upload, Status, Veröffentlichen, Permalink', async () => {
    const { h, dir, fake, changed } = hub()
    await h.verbinden(TOKEN)
    const r = await h.posten({ karte: 'karte1', caption: 'Mein Reel #bax', produktion: 'prod1' })
    if (!('id' in r)) throw new Error(r.fehler)
    await fertig(h, r.id)
    const p = h.liste()[0]
    expect(p).toMatchObject({ status: 'veroeffentlicht', mediaId: 'M1', permalink: 'https://www.instagram.com/reel/abc/', produktion: 'prod1', titel: 'Reel karte1' })
    expect(p.schritt).toBeUndefined()

    const container = fake.calls.find((c) => c.url === `${META_GRAPH}/1784/media`)!
    expect(container.method).toBe('POST')
    const form = new URLSearchParams(String(container.body))
    expect(Object.fromEntries(form)).toMatchObject({ media_type: 'REELS', upload_type: 'resumable', caption: 'Mein Reel #bax', share_to_feed: 'true' })
    const upload = fake.calls.find((c) => c.url.startsWith('https://rupload.facebook.com/'))!
    expect(upload.url).toBe(`https://rupload.facebook.com/ig-api-upload/${META_API_VERSION}/C1`)
    expect(upload.headers).toMatchObject({ Authorization: `OAuth ${TOKEN}`, offset: '0', file_size: '2048' })
    expect(upload.body).toBe(2048)
    expect(fake.calls.filter((c) => c.url.includes('/C1?')).length).toBe(2) // IN_PROGRESS, dann FINISHED
    const pub = fake.calls.find((c) => c.url.endsWith('/1784/media_publish'))!
    expect(new URLSearchParams(String(pub.body)).get('creation_id')).toBe('C1')
    expect(changed).toHaveBeenCalled()
    // Das Token steht nie in posts.json.
    expect(readFileSync(join(dir, 'meta', 'posts.json'), 'utf8')).not.toContain(TOKEN)
    expect(readFileSync(join(dir, 'meta', 'posts.json'), 'utf8')).toContain('veroeffentlicht')
  })

  it('meldet einen Verarbeitungsfehler von Instagram', async () => {
    const { h, fake } = hub({ fake: fakeMeta({ status: ['IN_PROGRESS', 'ERROR'] }) })
    await h.verbinden(TOKEN)
    const r = await h.posten({ karte: 'karte1', caption: 'x' })
    if (!('id' in r)) throw new Error(r.fehler)
    await fertig(h, r.id)
    const p = h.liste()[0]
    expect(p.status).toBe('fehler')
    expect(p.fehler).toMatch(/nicht verarbeiten.*2207026/)
    expect(p.mediaId).toBeUndefined()
    expect(fake.calls.some((c) => c.url.endsWith('/media_publish'))).toBe(false)
  })

  it('blockt unter der Mindestlatte, außer auf ausdrücklichen Klick', async () => {
    const { h, fake } = hub({ freigabe: { ok: false, fehlt: ['Hook unter 2 s', 'Kritiker-Note'] } })
    await h.verbinden(TOKEN)
    const r = await h.posten({ karte: 'karte1', caption: 'x' })
    expect(r).toEqual({ fehler: 'Unter der Mindestlatte: Hook unter 2 s, Kritiker-Note.' })
    expect(h.liste()).toEqual([])
    const t = await h.posten({ karte: 'karte1', caption: 'x', trotzdem: true })
    if (!('id' in t)) throw new Error(t.fehler)
    await fertig(h, t.id)
    expect(h.liste()[0].status).toBe('veroeffentlicht')
    expect(fake.calls.filter((c) => c.url.endsWith('/media_publish')).length).toBe(1)
  })

  it('prüft Verbindung, Bildunterschrift und Video vorher', async () => {
    const a = hub()
    expect(await a.h.posten({ karte: 'karte1', caption: 'x' })).toEqual({ fehler: expect.stringMatching(/nicht verbunden/) })
    await a.h.verbinden(TOKEN)
    expect(await a.h.posten({ karte: 'weg', caption: 'x' })).toEqual({ fehler: 'Das Video ist nicht mehr da.' })
    expect(await a.h.posten({ karte: 'karte1', caption: '#a '.repeat(31) })).toEqual({ fehler: expect.stringMatching(/Hashtags/) })
    const b = hub({ probe: REEL_MP4({ w: 1920, h: 1080 }) })
    await b.h.verbinden(TOKEN)
    expect(await b.h.posten({ karte: 'karte1', caption: 'x' })).toEqual({ fehler: expect.stringMatching(/passt nicht für Reels.*Seitenverhältnis/) })
  })

  it('postet nie doppelt', async () => {
    const { h, fake } = hub()
    await h.verbinden(TOKEN)
    const r = await h.posten({ karte: 'karte1', caption: 'x' })
    // Zweiter Klick, während der erste noch läuft.
    expect(await h.posten({ karte: 'karte1', caption: 'x' })).toEqual({ fehler: expect.stringMatching(/gerade gepostet|schon veröffentlicht/) })
    if (!('id' in r)) throw new Error(r.fehler)
    await fertig(h, r.id)
    expect(await h.posten({ karte: 'karte1', caption: 'x' })).toEqual({ fehler: expect.stringMatching(/schon veröffentlicht: https:\/\/www\.instagram\.com/) })
    // Erneut ausführen tut nichts: mediaId steht schon.
    await h.ausfuehren(r.id)
    await Promise.all([h.ausfuehren(r.id), h.ausfuehren(r.id)])
    expect(fake.calls.filter((c) => c.url.endsWith('/media_publish')).length).toBe(1)
  })

  it('wiederholt nach einem Fehler beim Veröffentlichen nicht von selbst', async () => {
    const { h, fake } = hub({ fake: fakeMeta({ publishFail: true }) })
    await h.verbinden(TOKEN)
    const r = await h.posten({ karte: 'karte1', caption: 'x' })
    if (!('id' in r)) throw new Error(r.fehler)
    await fertig(h, r.id)
    expect(h.liste()[0].status).toBe('fehler')
    await h.tick()
    expect(fake.calls.filter((c) => c.url.endsWith('/media_publish')).length).toBe(1)
  })

  it('macht aus hängenden Läufen beim Start einen Fehler', () => {
    const dir = tmp('haengt')
    const a = hub({ dir })
    // Post von Hand als laufend speichern, dann BaxOS „neu starten“.
    writeFileSync(join(dir, 'meta', 'posts.json'), JSON.stringify([{ id: 'p1', karte: 'karte1', titel: 'R', caption: 'x', status: 'laeuft', at: '2026-12-19T10:00:00Z', schritt: 'Hochladen' }]))
    void a
    const b = hub({ dir })
    expect(b.h.liste()[0]).toMatchObject({ status: 'fehler', fehler: META_UNTERBROCHEN })
    expect(b.h.liste()[0].schritt).toBeUndefined()
  })
})

describe('MetaHub: Planen und Zeitplan', () => {
  afterEach(() => vi.useRealTimers())

  it('plant mit naechsterSlot und postet, sobald der Termin fällig ist', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
    const start = new Date(2026, 11, 19, 17, 55)
    vi.setSystemTime(start)
    const { h, fake } = hub({ now: () => new Date() })
    await h.verbinden(TOKEN)
    const wann = naechsterSlot(['18:30'], new Date(), h.liste().filter((p) => p.geplantFuer).map((p) => p.geplantFuer!))
    const r = await h.posten({ karte: 'karte1', caption: 'geplant', wann })
    if (!('id' in r)) throw new Error(r.fehler)
    expect(r).toMatchObject({ status: 'geplant', geplantFuer: new Date(2026, 11, 19, 18, 30).toISOString() })
    // Zweiter Post: der Slot ist belegt, also der nächste Tag.
    const wann2 = naechsterSlot(['18:30'], new Date(), h.liste().filter((p) => p.status === 'geplant').map((p) => p.geplantFuer!))
    expect(wann2).toBe(new Date(2026, 11, 20, 18, 30).toISOString())

    h.start()
    await vi.advanceTimersByTimeAsync(10 * META_TICK_MS)
    expect(fake.calls.some((c) => c.url.endsWith('/media_publish'))).toBe(false)
    vi.setSystemTime(new Date(2026, 11, 19, 18, 30, 5))
    await vi.advanceTimersByTimeAsync(META_TICK_MS)
    await fertig(h, r.id)
    h.stop()
    expect(h.liste()[0]).toMatchObject({ status: 'veroeffentlicht', mediaId: 'M1' })
    expect(fake.calls.filter((c) => c.url.endsWith('/media_publish')).length).toBe(1)
  })

  it('holt weit verpasste Termine nicht nach und lässt abgebrochene liegen', async () => {
    let jetzt = new Date('2026-12-19T10:00:00Z')
    const { h, fake } = hub({ now: () => jetzt })
    await h.verbinden(TOKEN)
    const a = await h.posten({ karte: 'karte1', caption: 'a', wann: '2026-12-19T12:00:00Z' })
    const b = await h.posten({ karte: 'karte2', caption: 'b', wann: '2026-12-19T12:00:00Z' })
    if (!('id' in a) || !('id' in b)) throw new Error('nicht geplant')
    h.abbrechen(b.id)
    jetzt = new Date('2026-12-19T15:00:00Z') // drei Stunden zu spät
    await h.tick()
    const l = h.liste()
    expect(l.find((p) => p.id === a.id)).toMatchObject({ status: 'fehler', fehler: expect.stringMatching(/Termin verpasst/) })
    expect(l.find((p) => p.id === b.id)?.status).toBe('abgebrochen')
    expect(fake.calls.some((c) => c.url.endsWith('/media_publish'))).toBe(false)
  })
})

describe('Token-Ablage und IPC', () => {
  it('legt das Token verschlüsselt in eine eigene Datei, nie im Klartext', () => {
    const dir = tmp('ablage')
    const cipher = { available: () => true, encrypt: (t: string) => Buffer.from(t.split('').reverse().join('')), decrypt: (b: Buffer) => b.toString().split('').reverse().join('') }
    const t = metaTokenAblage(dir, cipher)
    expect(t.set(TOKEN)).toBe('')
    expect(t.get()).toBe(TOKEN)
    expect(readFileSync(join(dir, 'token.json'), 'utf8')).not.toContain(TOKEN)
    t.set(null)
    expect(t.get()).toBeNull()
    const ohne = metaTokenAblage(tmp('ohne'), { ...cipher, available: () => false })
    expect(ohne.set(TOKEN)).toMatch(/keine sichere Ablage/)
  })

  it('nimmt nur Anfragen aus dem Hauptfenster an und gibt nie das Token heraus', async () => {
    const { h } = hub()
    const handler = new Map<string, (e: { sender: { id: number } }, ...a: unknown[]) => unknown>()
    const ipc = { handle: (ch: string, fn: (...a: never[]) => unknown) => void handler.set(ch, fn as never) }
    const win = { webContents: { id: 7 } }
    registerMeta(ipc as never, h, () => win as never)
    expect([...handler.keys()].sort()).toEqual(['meta:abbrechen', 'meta:posten', 'meta:posts', 'meta:status', 'meta:trennen', 'meta:verbinden'])
    const fremd = { sender: { id: 99 } }
    const eigen = { sender: { id: 7 } }
    expect(await handler.get('meta:verbinden')!(fremd, TOKEN)).toMatchObject({ verbunden: false, fehler: 'Nicht erlaubt.' })
    expect(await handler.get('meta:posten')!(fremd, { karte: 'karte1', caption: 'x' })).toEqual({ fehler: 'Nicht erlaubt.' })
    const s = await handler.get('meta:verbinden')!(eigen, TOKEN)
    expect(JSON.stringify(s)).not.toContain(TOKEN)
    expect(await handler.get('meta:posten')!(eigen, { karte: 'karte1', caption: 'x', wann: 'kaputt' })).toEqual({ fehler: 'Ungültige Zeit.' })
  })
})

describe('Instagram Login (Token beginnt mit IG)', () => {
  it('verbindet über graph.instagram.com und postet dort', async () => {
    const { h, fake } = hub()
    const st = await h.verbinden('IGAAtesttoken123')
    expect(st.verbunden).toBe(true)
    expect(st.konto).toMatchObject({ igUserId: '1784', username: 'bax_ig', api: 'instagram' })
    expect(fake.calls.every((c) => !c.url.includes('graph.facebook.com'))).toBe(true)
    const p = await h.posten({ karte: 'karte1', caption: 'Hallo #reel' })
    if (!('id' in p)) throw new Error(p.fehler)
    await fertig(h, p.id)
    expect(h.liste()[0]).toMatchObject({ status: 'veroeffentlicht', permalink: 'https://www.instagram.com/reel/abc/' })
    const graph = fake.calls.filter((c) => !c.url.includes('rupload.facebook.com'))
    expect(graph.length).toBeGreaterThan(3)
    expect(graph.every((c) => c.url.startsWith('https://graph.instagram.com/'))).toBe(true)
    expect(fake.calls.some((c) => c.url.includes('rupload.facebook.com'))).toBe(true)
  })

  it('lehnt ein privates Instagram-Konto mit klarem Satz ab', async () => {
    const { h } = hub({ fake: fakeMeta({ igTyp: 'PERSONAL' }) })
    const st = await h.verbinden('IGAAtesttoken123')
    expect(st.verbunden).toBe(false)
    expect(st.fehler).toMatch(/professionelles Konto/)
  })
})

describe('Upload-Server lehnt ab (Request processing failed)', () => {
  const ablehnen = (fake: Fake, mal: number): Fake => {
    let n = 0
    const fetch: MetaDeps['fetch'] = async (url, init) => {
      if (new URL(url).host === 'rupload.facebook.com' && n++ < mal) {
        fake.calls.push({ url, method: 'POST', headers: (init?.headers ?? {}) as Record<string, string>, body: 0 })
        return new Response(JSON.stringify({ debug_info: { retriable: false, type: 'ProcessingFailedError', message: '{"success":false,"error":{"message":"Request processing failed"}}' } }), { status: 400 })
      }
      return fake.fetch(url, init)
    }
    return { ...fake, fetch }
  }

  it('versucht es erneut und veröffentlicht beim zweiten Versuch, mit umgewandelter Datei', async () => {
    const fake = ablehnen(fakeMeta(), 1)
    const { h, dir } = hub({ fake, tokenStart: 'EAAtoken' })
    await h.verbinden('EAAtoken')
    const umgewandelt = join(dir, 'reel-fertig.mp4')
    writeFileSync(umgewandelt, Buffer.alloc(4096, 2))
    ;(h as unknown as { d: MetaDeps }).d.vorbereiten = async () => umgewandelt
    const p = await h.posten({ karte: 'karte1', caption: 'Hallo' })
    if (!('id' in p)) throw new Error(p.fehler)
    await fertig(h, p.id)
    expect(h.liste()[0].status).toBe('veroeffentlicht')
    const uploads = fake.calls.filter((c) => c.url.includes('rupload'))
    expect(uploads).toHaveLength(2)
    // Die umgewandelte Datei (4096 Bytes) ging hoch und ist danach weg.
    expect(uploads[1].headers.file_size).toBe('4096')
    expect(readdirSync(dir)).not.toContain('reel-fertig.mp4')
  })

  it('nach drei Versuchen (der letzte in einem neuen Upload) ein Fehler mit der Art', async () => {
    const fake = ablehnen(fakeMeta(), 5)
    const { h } = hub({ fake, tokenStart: 'EAAtoken' })
    await h.verbinden('EAAtoken')
    const p = await h.posten({ karte: 'karte1', caption: 'Hallo' })
    if (!('id' in p)) throw new Error(p.fehler)
    await fertig(h, p.id)
    const x = h.liste()[0]
    expect(x.status).toBe('fehler')
    expect(x.fehler).toMatch(/3 Versuche.*Request processing failed.*ProcessingFailedError/)
    expect(fake.calls.filter((c) => c.url.includes('rupload'))).toHaveLength(3)
    expect(fake.calls.filter((c) => c.url.endsWith('/1784/media') && c.method === 'POST')).toHaveLength(2)
    expect(fake.calls.some((c) => c.url.endsWith('/media_publish'))).toBe(false)
  })
})
