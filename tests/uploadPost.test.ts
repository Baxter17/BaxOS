import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  facebookArt,
  ortszeit,
  UP_API,
  UP_GRENZEN,
  upArt,
  upEingabeAus,
  upFehlerText,
  upFormFelder,
  upGesamt,
  upKontenAus,
  upStandAus,
  upTextProbleme,
  upUploadAntwort,
  upVideoProbleme,
  ytTitel,
  type UpPost
} from '../src/shared/uploadPost'
import { clipInfoAus } from '../src/shared/clipInfo'
import { UP_UNTERBROCHEN, UploadPostHub, upKeyAblage, type UpDeps } from '../src/main/uploadPost'
import { registerUploadPost } from '../src/main/uploadPostIpc'

const tmp = (n: string): string => mkdtempSync(join(tmpdir(), `up-${n}-`))

const MP4 = (o: { w?: number; h?: number; dauer?: string; fps?: number } = {}): string => `Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'reel.mp4':
  Duration: ${o.dauer ?? '00:00:20.00'}, start: 0.000000, bitrate: 4000 kb/s
  Stream #0:0[0x1](und): Video: h264 (High) (avc1 / 0x31637661), yuv420p(progressive), ${o.w ?? 1080}x${o.h ?? 1920} [SAR 1:1 DAR 9:16], 3800 kb/s, ${o.fps ?? 30} fps, ${o.fps ?? 30} tbr, 15360 tbn (default)
  Stream #0:1[0x2](und): Audio: aac (LC) (mp4a / 0x6134706D), 48000 Hz, stereo, fltp, 192 kb/s (default)`

const KEY = 'up-geheimer-schluessel-123'

// ── Reine Logik ──

describe('Texte je Plattform', () => {
  it('prüft Caption-Grenzen für TikTok und Instagram', () => {
    expect(upTextProbleme({ plattformen: ['tiktok', 'instagram'], caption: 'a'.repeat(2200) })).toEqual([])
    const lang = upTextProbleme({ plattformen: ['tiktok', 'instagram', 'facebook'], caption: 'a'.repeat(2201) })
    expect(lang).toHaveLength(2)
    expect(lang[0]).toMatch(/^TikTok: .*2201 Zeichen/)
    expect(upTextProbleme({ plattformen: ['instagram'], caption: Array.from({ length: 31 }, (_, i) => `#t${i}`).join(' ') })[0]).toMatch(/31 Hashtags/)
    // TikTok zählt Hashtags nicht.
    expect(upTextProbleme({ plattformen: ['tiktok'], caption: Array.from({ length: 31 }, (_, i) => `#t${i}`).join(' ') })).toEqual([])
  })
  it('prüft YouTube-Titel, Beschreibung und Tags', () => {
    expect(upTextProbleme({ plattformen: ['youtube'], caption: 'x', titel: 'T'.repeat(100) })).toEqual([])
    expect(upTextProbleme({ plattformen: ['youtube'], caption: 'x', titel: 'T'.repeat(101) })[0]).toMatch(/Titel hat 101 Zeichen/)
    expect(upTextProbleme({ plattformen: ['youtube'], caption: 'x', titel: 'a <b>' }).join(' ')).toMatch(/kein < oder >/)
    expect(upTextProbleme({ plattformen: ['youtube'], caption: 'x', beschreibung: 'ä'.repeat(2501) })[0]).toMatch(/5002 Bytes/)
    expect(upTextProbleme({ plattformen: ['youtube'], caption: 'x', tags: Array.from({ length: 60 }, () => 'tutorial') })[0]).toMatch(/Tags haben zusammen 539 Zeichen/)
    // Ohne eigenen Titel: Kartentitel, auf 100 Zeichen gekürzt.
    expect(upTextProbleme({ plattformen: ['youtube'], caption: 'x' }, 'K'.repeat(300))).toEqual([])
    expect(ytTitel({ caption: 'x' }, 'BaxOS Tutorial: Boards')).toBe('BaxOS Tutorial: Boards')
    expect(Array.from(ytTitel({ caption: 'x' }, 'wort '.repeat(40))).length).toBeLessThanOrEqual(UP_GRENZEN.ytTitelMax)
    expect(ytTitel({ caption: '\nErste Zeile\nzweite' })).toBe('Erste Zeile')
  })
})

describe('Video je Plattform', () => {
  const pruefe = (pl: Parameters<typeof upVideoProbleme>[0], ausgabe: string | null, bytes = 10_000_000, datei = '/x/v.mp4'): string[] => upVideoProbleme(pl, { datei, bytes, ausgabe })
  it('nimmt 9:16 überall', () => {
    for (const pl of ['tiktok', 'instagram', 'youtube', 'facebook'] as const) expect(pruefe(pl, MP4())).toEqual([])
  })
  it('will hochkant für TikTok und Instagram, nimmt Querformat auf YouTube und Facebook', () => {
    const quer = MP4({ w: 1920, h: 1080, dauer: '00:12:00.00' })
    expect(pruefe('tiktok', quer).join(' ')).toMatch(/TikTok: Seitenverhältnis 1920×1080.*TikTok: Länge 720,0 s/)
    expect(pruefe('instagram', quer).join(' ')).toMatch(/Instagram: Seitenverhältnis/)
    expect(pruefe('youtube', quer)).toEqual([])
    expect(pruefe('facebook', quer)).toEqual([])
    expect(facebookArt(clipInfoAus(quer))).toBe('VIDEO')
    expect(facebookArt(clipInfoAus(MP4()))).toBe('REELS')
    expect(upArt('youtube', clipInfoAus(quer))).toBe('Video')
    expect(upArt('youtube', clipInfoAus(MP4({ dauer: '00:02:59.00' })))).toBe('Short')
    expect(upArt('youtube', clipInfoAus(MP4({ dauer: '00:03:30.00' })))).toBe('Video')
  })
  it('prüft Größe, Format, Länge und Bildrate', () => {
    expect(pruefe('instagram', null, UP_GRENZEN.igMaxBytes + 1)[0]).toMatch(/Instagram: Die Datei hat 300 MB/)
    expect(pruefe('youtube', null, UP_GRENZEN.igMaxBytes + 1)).toEqual([])
    expect(pruefe('youtube', null, UP_GRENZEN.maxBytes + 1)[0]).toMatch(/höchstens 4 GB/)
    expect(pruefe('tiktok', null, 1, '/x/v.webm')[0]).toMatch(/WEBM.*MP4 oder MOV/)
    expect(pruefe('tiktok', MP4({ dauer: '00:00:02.00' })).join(' ')).toMatch(/mindestens 3 s/)
    expect(pruefe('instagram', MP4({ fps: 120 })).join(' ')).toMatch(/Bildrate 120/)
    expect(pruefe('tiktok', 'kein Video')).toEqual(['TikTok: Keine Videospur gefunden.'])
  })
})

describe('Formularfelder für /api/upload', () => {
  it('sofort: alle Plattformen, eigene Texte, async mit request_id', () => {
    const f = upFormFelder({ id: 'bax-1', profil: 'baxos', plattformen: ['tiktok', 'instagram', 'youtube', 'facebook'], caption: 'Neues Reel #bax', titel: 'Boards in 60 s', beschreibung: 'Lange Beschreibung', tags: ['baxos', ' tutorial '], facebook: 'REELS' })
    const alle = (k: string): string[] => f.filter(([x]) => x === k).map(([, v]) => v)
    const eins = (k: string): string | undefined => alle(k)[0]
    expect(eins('user')).toBe('baxos')
    expect(alle('platform[]')).toEqual(['tiktok', 'instagram', 'youtube', 'facebook'])
    expect(eins('title')).toBe('Boards in 60 s')
    expect(eins('tiktok_title')).toBe('Neues Reel #bax')
    expect(eins('post_mode')).toBe('DIRECT_POST')
    expect(eins('privacy_level')).toBeUndefined()
    expect(eins('instagram_description')).toBe('Neues Reel #bax')
    expect(eins('media_type')).toBe('REELS')
    expect(eins('facebook_description')).toBe('Neues Reel #bax')
    expect(eins('facebook_media_type')).toBe('REELS')
    expect(eins('youtube_title')).toBe('Boards in 60 s')
    expect(eins('youtube_description')).toBe('Lange Beschreibung')
    expect(alle('tags[]')).toEqual(['baxos', 'tutorial'])
    expect(eins('privacyStatus')).toBe('public')
    expect(eins('async_upload')).toBe('true')
    expect(eins('request_id')).toBe('bax-1')
    expect(eins('external_id')).toBe('bax-1')
    expect(eins('scheduled_date')).toBeUndefined()
  })
  it('geplant: Ortszeit mit Zeitzone, kein async', () => {
    const f = Object.fromEntries(upFormFelder({ id: 'bax-2', profil: 'p', plattformen: ['youtube'], caption: '', titel: 'T', wann: '2026-12-20T17:00:00.000Z', zeitzone: 'Europe/Berlin' }))
    expect(f).toMatchObject({ scheduled_date: '2026-12-20T18:00:00', timezone: 'Europe/Berlin', youtube_description: 'T' })
    expect(f.async_upload).toBeUndefined()
    expect(f.tiktok_title).toBeUndefined()
    expect(ortszeit('2026-07-01T10:30:00Z', 'Europe/Berlin')).toBe('2026-07-01T12:30:00')
    // Unbekannte Zone: UTC.
    expect(Object.fromEntries(upFormFelder({ id: 'x', profil: 'p', plattformen: ['tiktok'], caption: 'c', titel: 'T', wann: '2026-12-20T17:00:00Z', zeitzone: 'Mars/Olymp' }))).toMatchObject({ scheduled_date: '2026-12-20T17:00:00', timezone: 'UTC' })
  })
})

describe('Antworten und Fehler von Upload-Post', () => {
  it('übersetzt die wichtigen Fehler', () => {
    expect(upFehlerText({ success: false, message: 'Invalid or expired token' }, 401)).toMatch(/API-Schlüssel ist ungültig/)
    expect(upFehlerText({ success: false, message: 'TikTok uploads are not available on the Free plan. Please upgrade to a paid plan.' }, 403)).toMatch(/Basic-Tarif.*16 \$.*24 \$/)
    expect(upFehlerText({ success: false, error_code: 'plan_required', message: 'x' }, 403)).toMatch(/Basic-Tarif/)
    expect(upFehlerText({ success: false, message: 'This upload would exceed your monthly limit.' }, 429)).toMatch(/Monatskontingent/)
    expect(upFehlerText('Request Entity Too Large', 413)).toMatch(/zu groß.*4 GB/)
    expect(upFehlerText({ success: false, message: 'None of the requested platforms are valid for profile "p".' }, 400)).toMatch(/kein Konto verbunden/)
    expect(upFehlerText({ error_code: 'account_reauth_required', error: 'Expired access token' }, undefined, 'youtube')).toMatch(/^YouTube: Die Verbindung zum Konto ist abgelaufen.*Expired access token/)
    expect(upFehlerText({ success: false, message: 'User not found' }, 404)).toMatch(/Profil gibt es/)
    expect(upFehlerText({ error: 'boom' }, 500)).toMatch(/Serverfehler \(500\).*boom/)
    expect(upFehlerText(null)).toBe('Upload-Post meldet einen Fehler.')
  })
  it('liest Upload-Antworten: sofort fertig, im Hintergrund, geplant, Fehler', () => {
    expect(upUploadAntwort({ success: true, results: { instagram: { success: true, url: 'https://instagram.com/p/1' }, tiktok: { success: false, error: 'Expired access token' } } }, 200)).toEqual({
      art: 'fertig',
      ergebnisse: { instagram: { ok: true, url: 'https://instagram.com/p/1' }, tiktok: { ok: false, fehler: expect.stringMatching(/^TikTok: .*Expired access token/) } }
    })
    expect(upUploadAntwort({ success: true, message: 'Upload initiated successfully in background.', request_id: 'r1', total_platforms: 3 }, 200)).toEqual({ art: 'laeuft', requestId: 'r1' })
    expect(upUploadAntwort({ success: true, job_id: 'scheduler_job_123', scheduled_date: '2025-09-22T10:00:00Z' }, 202)).toEqual({ art: 'geplant', jobId: 'scheduler_job_123', wann: '2025-09-22T10:00:00Z' })
    expect(upUploadAntwort({ success: false, message: 'Username required in form data' }, 400)).toEqual({ art: 'fehler', text: expect.stringMatching(/Username required/) })
  })
  it('liest den Status: läuft, fertig, gescheitert, unbekannt', () => {
    // Beispiel aus der Doku: „Queued“ mit success true ist noch kein Ergebnis.
    const laeuft = upStandAus({ request_id: 'r', status: 'in_progress', completed: 1, total: 2, results: [{ platform: 'tiktok', success: true, message: 'Queued' }] }, 200, ['tiktok', 'youtube'])
    expect(laeuft).toMatchObject({ fertig: false, unbekannt: false, ergebnisse: {} })
    const teil = upStandAus({ status: 'in_progress', results: [{ platform: 'tiktok', status: 'completed', success: true, post_url: 'https://www.tiktok.com/@bax/video/1' }] }, 200, ['tiktok', 'youtube'])
    expect(teil).toMatchObject({ fertig: false, ergebnisse: { tiktok: { ok: true, url: 'https://www.tiktok.com/@bax/video/1' } } })
    const fertig = upStandAus({ status: 'completed', results: [{ platform: 'tiktok', success: true, post_url: null }, { platform: 'youtube', success: false, error_code: 'youtube_channel_daily_limit', error: 'quota' }] }, 200, ['tiktok', 'youtube'])
    expect(fertig.fertig).toBe(true)
    expect(fertig.ergebnisse.tiktok).toEqual({ ok: true })
    expect(fertig.ergebnisse.youtube?.fehler).toMatch(/YouTube: Tageslimit/)
    expect(upGesamt(['tiktok', 'youtube'], fertig.ergebnisse)).toBe('teilweise')
    const tot = upStandAus({ status: 'failed', message: 'Upload appears to have failed (no activity for over 1 hour)', completed: 0, total: 1, results: [] }, 200, ['instagram'])
    expect(tot).toMatchObject({ fertig: true, ergebnisse: { instagram: { ok: false, fehler: expect.stringMatching(/no activity/) } } })
    expect(upStandAus({ status: 'not_found', message: 'No upload request found with this ID' }, 404, ['tiktok']).unbekannt).toBe(true)
    // Entwurf im TikTok-Eingang ist nicht öffentlich.
    expect(upStandAus({ status: 'completed', results: [{ platform: 'tiktok', success: true, fallback_to_inbox: true, post_url: 'Video sent to Inbox (No Public URL)' }] }, 200, ['tiktok']).ergebnisse.tiktok).toEqual({ ok: false, fehler: expect.stringMatching(/TikTok-Entwürfen/) })
    expect(upStandAus({ status: 'completed', results: [{ platform: 'facebook', success: false, skipped: true, skip_reason: 'profile_platform_not_configured' }] }, 200, ['facebook']).ergebnisse.facebook?.fehler).toMatch(/kein Konto verbunden/)
  })
  it('liest Konten eines Profils', () => {
    expect(upKontenAus({ username: 'p', social_accounts: { tiktok: { handle: 'bax_mvp', display_name: 'Bax', reauth_required: true }, instagram: { display_name: 'IG User' }, youtube: '', facebook: null } })).toEqual({ konten: { tiktok: '@bax_mvp', instagram: 'IG User' }, abgelaufen: ['tiktok'] })
  })
  it('prüft Eingaben von der Oberfläche', () => {
    expect(upEingabeAus(null)).toBe('Ungültige Eingabe.')
    expect(upEingabeAus({ karte: 'k', plattformen: ['myspace'], caption: '' })).toBe('Ungültige Plattform.')
    expect(upEingabeAus({ karte: 'k', plattformen: ['tiktok'], caption: 'c', wann: 'morgen' })).toBe('Ungültige Zeit.')
    expect(upEingabeAus({ karte: 'k', plattformen: ['tiktok', 'tiktok', 'youtube'], caption: 'c', tags: [' a ', ''], trotzdem: 'ja' })).toEqual({ karte: 'k', plattformen: ['tiktok', 'youtube'], caption: 'c', tags: ['a'] })
  })
})

// ── UploadPostHub mit nachgebautem Upload-Post ──

interface Aufruf {
  url: string
  method: string
  headers: Record<string, string>
  felder?: [string, string][]
  datei?: { name: string; size: number }
}

interface FakeOpt {
  profile?: unknown[]
  plan?: string
  meStatus?: number
  /** Antworten auf Statusabfragen (request_id oder job_id), nacheinander. */
  status?: { http?: number; body: unknown }[]
  upload?: { http: number; body: unknown }
  verlauf?: unknown
  netzFehlerBeimUpload?: boolean
}

const PROFIL = { username: 'baxos', display_name: 'BaxOS', social_accounts: { tiktok: { handle: 'bax_mvp', display_name: 'Bax' }, instagram: { display_name: 'bax.ig' }, youtube: { display_name: 'Bax Kanal' }, facebook: { display_name: 'Bax Seite' } } }

function fakeUp(o: FakeOpt = {}): { fetch: UpDeps['fetch']; calls: Aufruf[] } {
  const calls: Aufruf[] = []
  const status = [...(o.status ?? [])]
  const json = (v: unknown, s = 200): Response => new Response(JSON.stringify(v), { status: s, headers: { 'Content-Type': 'application/json' } })
  const fetch: UpDeps['fetch'] = async (url, init) => {
    const method = init?.method ?? 'GET'
    const headers = (init?.headers ?? {}) as Record<string, string>
    const a: Aufruf = { url, method, headers }
    if (init?.body instanceof FormData) {
      a.felder = []
      for (const [k, v] of init.body.entries()) {
        if (typeof v === 'string') a.felder.push([k, v])
        else a.datei = { name: (v as File).name, size: v.size }
      }
    }
    calls.push(a)
    if (headers.Authorization !== `Apikey ${KEY}`) return json({ success: false, message: 'Invalid or expired token' }, 401)
    const u = new URL(url)
    const p = u.pathname
    if (p === '/api/uploadposts/me') return o.meStatus ? json({ success: false, message: 'x' }, o.meStatus) : json({ success: true, message: 'Token is valid', email: 'a@b.c', plan: o.plan ?? 'Basic', api_usage: { used: 4, limit: null, remaining: null, unlimited: true } })
    if (p === '/api/uploadposts/users') return json({ success: true, limit: 2, plan: (o.plan ?? 'basic').toLowerCase(), profiles: o.profile ?? [PROFIL] })
    if (p === '/api/upload' && method === 'POST') {
      if (o.netzFehlerBeimUpload) throw new TypeError('fetch failed')
      if (o.upload) return json(o.upload.body, o.upload.http)
      const f = Object.fromEntries(a.felder ?? [])
      if (f.scheduled_date) return json({ success: true, job_id: 'job_abc123xyz', scheduled_date: '2026-12-20T17:00:00Z' }, 202)
      return json({ success: true, message: 'Upload initiated successfully in background.', request_id: f.request_id, total_platforms: 3 })
    }
    if (p === '/api/uploadposts/status') {
      const s = status.shift() ?? { http: 404, body: { status: 'not_found', message: 'No upload request found with this ID' } }
      return json(s.body, s.http ?? 200)
    }
    if (p.startsWith('/api/uploadposts/schedule/') && method === 'DELETE') return json({ success: true, message: 'Job cancelled and assets deleted.', credits_refunded: 2 })
    if (p === '/api/uploadposts/schedule') return json({ scheduled_posts: [], total: 0, limit: null, offset: 0 })
    if (p === '/api/uploadposts/history') return json(o.verlauf ?? { history: [], total: 0, page: 1, limit: 10 })
    return json({ success: false, message: 'unbekannt' }, 400)
  }
  return { fetch, calls }
}

function hub(o: { dir?: string; fake?: ReturnType<typeof fakeUp>; freigabe?: { ok: boolean; fehlt: string[] }; now?: () => Date; probe?: string; keyStart?: string | null } = {}): { h: UploadPostHub; dir: string; fake: ReturnType<typeof fakeUp>; changed: ReturnType<typeof vi.fn>; key: { v: string | null } } {
  const dir = o.dir ?? tmp('hub')
  const video = join(dir, 'reel.mp4')
  writeFileSync(video, Buffer.alloc(4096, 1))
  const fake = o.fake ?? fakeUp()
  const key = { v: o.keyStart === undefined ? null : o.keyStart }
  const changed = vi.fn()
  const h = new UploadPostHub({
    dir: join(dir, 'upload-post'),
    fetch: fake.fetch,
    key: { get: () => key.v, set: (k) => void (key.v = k) },
    datei: (k) => (k === 'karte1' || k === 'karte2' ? { pfad: video, titel: `Reel ${k}` } : null),
    probe: async () => o.probe ?? MP4(),
    freigabe: () => o.freigabe ?? { ok: true, fehlt: [] },
    changed,
    now: o.now,
    pause: async () => undefined,
    zeitzone: () => 'Europe/Berlin'
  })
  return { h, dir, fake, changed, key }
}

/** Wartet, bis der Post nicht mehr läuft (oder geplant ist). */
const warte = async (h: UploadPostHub, id: string, bis: (p: UpPost) => boolean = (p) => p.status !== 'laeuft'): Promise<UpPost> => {
  for (let i = 0; i < 300; i++) {
    const p = h.liste().find((x) => x.id === id)
    if (p && bis(p)) return p
    await new Promise((r) => setTimeout(r, 2))
  }
  throw new Error('Zeit abgelaufen')
}

const post = async (h: UploadPostHub, e: Parameters<UploadPostHub['posten']>[0]): Promise<UpPost> => {
  const r = await h.posten(e)
  if (!('id' in r)) throw new Error(r.fehler)
  return r
}

const BEIDE_OK = { body: { status: 'completed', completed: 2, total: 2, results: [{ platform: 'tiktok', success: true, post_url: 'https://www.tiktok.com/@bax_mvp/video/7401' }, { platform: 'youtube', success: true, post_url: 'https://www.youtube.com/shorts/abc' }] } }

describe('UploadPostHub: verbinden', () => {
  it('prüft den Schlüssel, wählt das einzige Profil und speichert ihn nur in der Ablage', async () => {
    const { h, dir, key, fake } = hub()
    const s = await h.verbinden(`  ${KEY} `)
    expect(s).toMatchObject({ verbunden: true, profil: 'baxos', profile: ['baxos'], konten: { tiktok: '@bax_mvp', instagram: 'bax.ig', youtube: 'Bax Kanal', facebook: 'Bax Seite' }, plan: 'Basic', nutzung: { genutzt: 4, max: null } })
    expect(s.fehler).toBeUndefined()
    expect(key.v).toBe(KEY)
    expect(fake.calls.map((c) => c.url)).toEqual([`${UP_API}/uploadposts/me`, `${UP_API}/uploadposts/users`])
    expect(JSON.stringify(h.status())).not.toContain(KEY)
    for (const f of readdirSync(join(dir, 'upload-post'))) expect(readFileSync(join(dir, 'upload-post', f), 'utf8')).not.toContain(KEY)
  })
  it('lehnt einen falschen Schlüssel ab und speichert nichts', async () => {
    const { h, key } = hub()
    const s = await h.verbinden('falsch-123')
    expect(s.verbunden).toBe(false)
    expect(s.fehler).toMatch(/API-Schlüssel ist ungültig/)
    expect(key.v).toBeNull()
  })
  it('lässt bei mehreren Profilen wählen', async () => {
    const zweites = { username: 'kunde', social_accounts: { youtube: { display_name: 'Kunde TV' } } }
    const { h } = hub({ fake: fakeUp({ profile: [PROFIL, zweites] }) })
    const s = await h.verbinden(KEY)
    expect(s).toMatchObject({ verbunden: true, profile: ['baxos', 'kunde'], fehler: 'Wähle ein Profil.' })
    expect(s.profil).toBeUndefined()
    expect(await h.posten({ karte: 'karte1', plattformen: ['youtube'], caption: 'x' })).toEqual({ fehler: expect.stringMatching(/Wähle .* Profil/) })
    const k = await h.profilWaehlen('kunde')
    expect(k).toMatchObject({ profil: 'kunde', konten: { youtube: 'Kunde TV' } })
    expect((await h.profilWaehlen('gibtsnicht')).fehler).toMatch(/gibt es bei Upload-Post nicht/)
  })
})

describe('UploadPostHub: sofort posten', () => {
  it('lädt einmal zu allen Plattformen hoch und fragt den Stand ab', async () => {
    const fake = fakeUp({ status: [{ body: { status: 'in_progress', completed: 0, total: 2, results: [{ platform: 'tiktok', success: true, message: 'Queued' }] } }, BEIDE_OK] })
    const { h, dir, changed } = hub({ fake })
    await h.verbinden(KEY)
    const r = await post(h, { karte: 'karte1', plattformen: ['youtube', 'tiktok'], caption: 'Mein Reel #bax', produktion: 'prod1' })
    expect(r).toMatchObject({ status: 'laeuft', schritt: 'Hochladen', plattformen: ['tiktok', 'youtube'], titel: 'Reel karte1' })
    const p = await warte(h, r.id)
    expect(p).toMatchObject({ status: 'veroeffentlicht', produktion: 'prod1', ergebnisse: { tiktok: { ok: true, url: 'https://www.tiktok.com/@bax_mvp/video/7401' }, youtube: { ok: true, url: 'https://www.youtube.com/shorts/abc' } } })
    expect(p.schritt).toBeUndefined()
    expect(p).not.toHaveProperty('requestId')

    const uploads = fake.calls.filter((c) => c.url === `${UP_API}/upload`)
    expect(uploads).toHaveLength(1)
    const u = uploads[0]
    expect(u.method).toBe('POST')
    expect(u.headers).toMatchObject({ Authorization: `Apikey ${KEY}`, 'Idempotency-Key': r.id })
    expect(u.datei).toEqual({ name: 'reel.mp4', size: 4096 })
    const f = Object.fromEntries(u.felder!)
    expect(u.felder!.filter(([k]) => k === 'platform[]').map(([, v]) => v)).toEqual(['tiktok', 'youtube'])
    expect(f).toMatchObject({ user: 'baxos', title: 'Reel karte1', youtube_title: 'Reel karte1', tiktok_title: 'Mein Reel #bax', youtube_description: 'Mein Reel #bax', async_upload: 'true', request_id: r.id })
    const abfragen = fake.calls.filter((c) => c.url.startsWith(`${UP_API}/uploadposts/status?request_id=`))
    expect(abfragen).toHaveLength(2)
    expect(changed).toHaveBeenCalled()
    const datei = readFileSync(join(dir, 'upload-post', 'posts.json'), 'utf8')
    expect(datei).not.toContain(KEY)
    expect(datei).toContain('veroeffentlicht')
  })

  it('meldet teilweise und lässt nur die gescheiterte Plattform erneut zu', async () => {
    const fake = fakeUp({ status: [{ body: { status: 'completed', results: [{ platform: 'instagram', success: true, post_url: 'https://www.instagram.com/reel/x/' }, { platform: 'facebook', success: false, error_code: 'account_reauth_required', error: 'Expired access token' }] } }] })
    const { h } = hub({ fake })
    await h.verbinden(KEY)
    const r = await post(h, { karte: 'karte1', plattformen: ['instagram', 'facebook'], caption: 'x' })
    const p = await warte(h, r.id)
    expect(p.status).toBe('teilweise')
    expect(p.ergebnisse.facebook).toEqual({ ok: false, fehler: expect.stringMatching(/^Facebook: Die Verbindung zum Konto ist abgelaufen/) })
    expect(await h.posten({ karte: 'karte1', plattformen: ['instagram'], caption: 'x' })).toEqual({ fehler: expect.stringMatching(/auf Instagram schon veröffentlicht \(https:\/\/www\.instagram\.com\/reel\/x\/\)/) })
    const nochmal = await h.posten({ karte: 'karte1', plattformen: ['facebook'], caption: 'x' })
    expect('id' in nochmal).toBe(true)
  })

  it('meldet einen Fehler, wenn keine Plattform klappt', async () => {
    const { h } = hub({ fake: fakeUp({ status: [{ body: { status: 'failed', message: 'Upload appears to have failed (no activity for over 1 hour)', results: [] } }] }) })
    await h.verbinden(KEY)
    const p = await warte(h, (await post(h, { karte: 'karte1', plattformen: ['youtube'], caption: 'x' })).id)
    expect(p).toMatchObject({ status: 'fehler', fehler: expect.stringMatching(/no activity/) })
  })

  it('übersetzt eine Ablehnung beim Upload und postet nie doppelt', async () => {
    const { h, fake } = hub({ fake: fakeUp({ upload: { http: 403, body: { success: false, message: 'TikTok uploads are not available on the Free plan. Please upgrade to a paid plan.' } } }) })
    await h.verbinden(KEY)
    const p = await warte(h, (await post(h, { karte: 'karte1', plattformen: ['tiktok'], caption: 'x' })).id)
    expect(p).toMatchObject({ status: 'fehler', fehler: expect.stringMatching(/Basic-Tarif/) })
    expect(fake.calls.filter((c) => c.url === `${UP_API}/upload`)).toHaveLength(1)
    await h.tick()
    expect(fake.calls.filter((c) => c.url === `${UP_API}/upload`)).toHaveLength(1)
  })

  it('blockt einen zweiten Klick, solange der erste läuft', async () => {
    const { h } = hub({ fake: fakeUp({ status: [BEIDE_OK] }) })
    await h.verbinden(KEY)
    const [a, b] = await Promise.all([h.posten({ karte: 'karte1', plattformen: ['tiktok'], caption: 'x' }), h.posten({ karte: 'karte1', plattformen: ['tiktok'], caption: 'x' })])
    expect([a, b].filter((x) => 'id' in x)).toHaveLength(1)
    expect([a, b].find((x) => !('id' in x))).toEqual({ fehler: expect.stringMatching(/gerade geprüft|schon unterwegs/) })
  })
})

describe('UploadPostHub: planen', () => {
  it('plant auf dem Server, holt den Stand nach dem Termin und kann abbrechen', async () => {
    let jetzt = new Date('2026-12-20T10:00:00Z')
    const fake = fakeUp({ status: [{ body: { job_id: 'job_abc123xyz', status: 'completed', results: [{ platform: 'youtube', success: true, post_url: 'https://youtu.be/xyz' }] } }] })
    const { h } = hub({ fake, now: () => jetzt })
    await h.verbinden(KEY)
    const r = await post(h, { karte: 'karte1', plattformen: ['youtube'], caption: 'Tutorial', titel: 'BaxOS Tutorial', wann: '2026-12-20T17:00:00Z' })
    expect(r.geplantFuer).toBe('2026-12-20T17:00:00.000Z')
    const g = await warte(h, r.id)
    expect(g.status).toBe('geplant')
    const u = fake.calls.find((c) => c.url === `${UP_API}/upload`)!
    expect(Object.fromEntries(u.felder!)).toMatchObject({ scheduled_date: '2026-12-20T18:00:00', timezone: 'Europe/Berlin', title: 'BaxOS Tutorial', privacyStatus: 'public', external_id: r.id })
    expect(u.felder!.some(([k]) => k === 'async_upload')).toBe(false)
    // Vor dem Termin keine Abfrage.
    await h.tick()
    expect(fake.calls.some((c) => c.url.includes('/uploadposts/status'))).toBe(false)
    jetzt = new Date('2026-12-20T17:05:00Z')
    await h.tick()
    expect(fake.calls.some((c) => c.url === `${UP_API}/uploadposts/status?job_id=job_abc123xyz`)).toBe(true)
    expect(h.liste()[0]).toMatchObject({ status: 'veroeffentlicht', ergebnisse: { youtube: { ok: true, url: 'https://youtu.be/xyz' } } })
  })

  it('bricht einen geplanten Post bei Upload-Post ab', async () => {
    const { h, fake } = hub({ now: () => new Date('2026-12-20T10:00:00Z') })
    await h.verbinden(KEY)
    const r = await post(h, { karte: 'karte2', plattformen: ['tiktok', 'instagram'], caption: 'x', wann: '2026-12-21T09:00:00Z' })
    await warte(h, r.id)
    const l = await h.abbrechen(r.id)
    expect(fake.calls.find((c) => c.method === 'DELETE')?.url).toBe(`${UP_API}/uploadposts/schedule/job_abc123xyz`)
    expect(l[0].status).toBe('abgebrochen')
    // Abgebrochen zählt nicht als belegt.
    expect('id' in (await h.posten({ karte: 'karte2', plattformen: ['tiktok'], caption: 'x' }))).toBe(true)
  })

  it('findet einen veröffentlichten Job im Verlauf', async () => {
    let jetzt = new Date('2026-12-20T10:00:00Z')
    const fake = fakeUp({ verlauf: { history: [{ platform: 'facebook', success: true, post_url: 'https://facebook.com/reel/1', job_id: 'job_abc123xyz' }], total: 1 } })
    const { h } = hub({ fake, now: () => jetzt })
    await h.verbinden(KEY)
    const r = await post(h, { karte: 'karte1', plattformen: ['facebook'], caption: 'x', wann: '2026-12-20T17:00:00Z' })
    await warte(h, r.id)
    jetzt = new Date('2026-12-20T18:00:00Z')
    await h.tick()
    expect(h.liste()[0]).toMatchObject({ status: 'veroeffentlicht', ergebnisse: { facebook: { ok: true, url: 'https://facebook.com/reel/1' } } })
  })
})

describe('UploadPostHub: Prüfungen vor dem Posten', () => {
  it('blockt unter der Mindestlatte, außer auf ausdrücklichen Klick', async () => {
    const { h, fake } = hub({ freigabe: { ok: false, fehlt: ['Hook unter 2 s', 'Kritiker-Note'] }, fake: fakeUp({ status: [BEIDE_OK] }) })
    await h.verbinden(KEY)
    expect(await h.posten({ karte: 'karte1', plattformen: ['tiktok'], caption: 'x' })).toEqual({ fehler: 'Unter der Mindestlatte: Hook unter 2 s, Kritiker-Note.' })
    expect(h.liste()).toEqual([])
    const p = await warte(h, (await post(h, { karte: 'karte1', plattformen: ['tiktok', 'youtube'], caption: 'x', trotzdem: true })).id)
    expect(p.status).toBe('veroeffentlicht')
    expect(fake.calls.filter((c) => c.url === `${UP_API}/upload`)).toHaveLength(1)
  })

  it('prüft Verbindung, Plattformen, Konten, Tarif, Texte und Video', async () => {
    const a = hub()
    expect(await a.h.posten({ karte: 'karte1', plattformen: ['tiktok'], caption: 'x' })).toEqual({ fehler: expect.stringMatching(/nicht verbunden/) })
    await a.h.verbinden(KEY)
    expect(await a.h.posten({ karte: 'karte1', plattformen: [], caption: 'x' })).toEqual({ fehler: 'Wähle mindestens eine Plattform.' })
    expect(await a.h.posten({ karte: 'weg', plattformen: ['tiktok'], caption: 'x' })).toEqual({ fehler: 'Das Video ist nicht mehr da.' })
    expect(await a.h.posten({ karte: 'karte1', plattformen: ['youtube'], caption: 'x', titel: 'T'.repeat(120) })).toEqual({ fehler: expect.stringMatching(/YouTube: Der Titel hat 120 Zeichen/) })

    const nurYt = hub({ fake: fakeUp({ profile: [{ username: 'baxos', social_accounts: { youtube: { display_name: 'Kanal' }, tiktok: '' } }] }) })
    await nurYt.h.verbinden(KEY)
    expect(await nurYt.h.posten({ karte: 'karte1', plattformen: ['tiktok', 'youtube'], caption: 'x' })).toEqual({ fehler: expect.stringMatching(/kein Konto verbunden für TikTok/) })

    const frei = hub({ fake: fakeUp({ plan: 'Default' }) })
    await frei.h.verbinden(KEY)
    expect(await frei.h.posten({ karte: 'karte1', plattformen: ['tiktok'], caption: 'x' })).toEqual({ fehler: expect.stringMatching(/Basic-Tarif/) })

    const quer = hub({ probe: MP4({ w: 1920, h: 1080, dauer: '00:08:00.00' }) })
    await quer.h.verbinden(KEY)
    expect(await quer.h.posten({ karte: 'karte1', plattformen: ['instagram', 'youtube'], caption: 'x' })).toEqual({ fehler: expect.stringMatching(/passt nicht: Instagram: Seitenverhältnis 1920×1080/) })
    // Langes Tutorial im Querformat: YouTube und Facebook (als Seitenvideo) gehen.
    const ok = await post(quer.h, { karte: 'karte1', plattformen: ['youtube', 'facebook'], caption: 'x' })
    await warte(quer.h, ok.id, (x) => x.schritt !== 'Hochladen')
    const u = quer.fake.calls.find((c) => c.url === `${UP_API}/upload`)!
    expect(Object.fromEntries(u.felder!).facebook_media_type).toBe('VIDEO')
  })
})

describe('UploadPostHub: Neustart', () => {
  it('sendet nach einem Neustart beim Hochladen nie neu, sondern sieht nach', async () => {
    const dir = tmp('neustart')
    const a = hub({ dir, keyStart: KEY })
    await a.h.verbinden(KEY)
    const laeuft = { karte: 'karte1', titel: 'R', caption: 'x', plattformen: ['tiktok'], status: 'laeuft', at: '2026-12-20T10:00:00Z', schritt: 'Hochladen', ergebnisse: {} }
    writeFileSync(join(dir, 'upload-post', 'posts.json'), JSON.stringify([{ ...laeuft, id: 'bax-weg' }, { ...laeuft, id: 'bax-da', karte: 'karte2' }]))
    let n = 0
    const fake = fakeUp()
    const b = hub({
      dir,
      keyStart: KEY,
      fake: {
        calls: fake.calls,
        fetch: async (url, init) => {
          // Upload-Post kennt nur bax-da.
          if (url.includes('request_id=bax-da')) return new Response(JSON.stringify({ status: 'completed', results: [{ platform: 'tiktok', success: true, post_url: 'https://www.tiktok.com/@b/video/1' }] }))
          n++
          return fake.fetch(url, init)
        }
      }
    })
    await b.h.tick()
    const l = b.h.liste()
    expect(l.find((p) => p.id === 'bax-weg')).toMatchObject({ status: 'fehler', fehler: UP_UNTERBROCHEN })
    expect(l.find((p) => p.id === 'bax-da')).toMatchObject({ status: 'veroeffentlicht', ergebnisse: { tiktok: { ok: true } } })
    expect(fake.calls.some((c) => c.url === `${UP_API}/upload`)).toBe(false)
    expect(n).toBeGreaterThan(0)
  })

  it('sieht nach einem Netzfehler beim Upload nach statt neu zu senden', async () => {
    const { h, fake } = hub({ fake: fakeUp({ netzFehlerBeimUpload: true }) })
    await h.verbinden(KEY)
    const p = await warte(h, (await post(h, { karte: 'karte1', plattformen: ['tiktok'], caption: 'x' })).id)
    expect(p).toMatchObject({ status: 'fehler', fehler: expect.stringMatching(/Keine Verbindung zu Upload-Post/) })
    expect(fake.calls.filter((c) => c.url === `${UP_API}/upload`)).toHaveLength(1)
    expect(fake.calls.some((c) => c.url.includes('/uploadposts/status?request_id='))).toBe(true)
  })
})

describe('UploadPostHub: trennen', () => {
  it('bricht geplante Posts ab und löscht den Schlüssel', async () => {
    const { h, key, fake } = hub({ now: () => new Date('2026-12-20T10:00:00Z') })
    await h.verbinden(KEY)
    const r = await post(h, { karte: 'karte1', plattformen: ['youtube'], caption: 'x', wann: '2026-12-21T10:00:00Z' })
    await warte(h, r.id)
    const s = await h.trennen()
    expect(s.verbunden).toBe(false)
    expect(key.v).toBeNull()
    expect(fake.calls.some((c) => c.method === 'DELETE')).toBe(true)
    expect(h.liste()[0].status).toBe('abgebrochen')
  })
})

describe('Schlüssel-Ablage und IPC', () => {
  it('legt den Schlüssel verschlüsselt in key.json, nie im Klartext', () => {
    const dir = tmp('ablage')
    const cipher = { available: () => true, encrypt: (t: string) => Buffer.from(t.split('').reverse().join('')), decrypt: (b: Buffer) => b.toString().split('').reverse().join('') }
    const k = upKeyAblage(dir, cipher)
    expect(k.set(KEY)).toBe('')
    expect(k.get()).toBe(KEY)
    expect(readFileSync(join(dir, 'key.json'), 'utf8')).not.toContain(KEY)
    k.set(null)
    expect(k.get()).toBeNull()
    expect(upKeyAblage(tmp('ohne'), { ...cipher, available: () => false }).set(KEY)).toMatch(/keine sichere Ablage/)
  })

  it('nimmt nur Anfragen aus dem Hauptfenster an und gibt nie den Schlüssel heraus', async () => {
    const { h } = hub()
    const handler = new Map<string, (e: { sender: { id: number } }, ...a: unknown[]) => unknown>()
    const ipc = { handle: (ch: string, fn: (...a: never[]) => unknown) => void handler.set(ch, fn as never) }
    registerUploadPost(ipc as never, h, () => ({ webContents: { id: 7 } }) as never)
    expect([...handler.keys()].sort()).toEqual(['up:abbrechen', 'up:posten', 'up:posts', 'up:profil', 'up:status', 'up:trennen', 'up:verbinden'])
    const fremd = { sender: { id: 99 } }
    const eigen = { sender: { id: 7 } }
    expect(await handler.get('up:verbinden')!(fremd, KEY)).toMatchObject({ verbunden: false, fehler: 'Nicht erlaubt.' })
    expect(await handler.get('up:posten')!(fremd, { karte: 'karte1', plattformen: ['tiktok'], caption: 'x' })).toEqual({ fehler: 'Nicht erlaubt.' })
    expect(await handler.get('up:posts')!(fremd)).toEqual([])
    const s = await handler.get('up:verbinden')!(eigen, KEY)
    expect(JSON.stringify(s)).not.toContain(KEY)
    expect(await handler.get('up:posten')!(eigen, { karte: 'karte1', plattformen: ['tiktok'], caption: 'x', wann: 'kaputt' })).toEqual({ fehler: 'Ungültige Zeit.' })
  })
})
