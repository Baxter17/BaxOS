import { describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { erzeugeKlang, geraeuschSek, Klaenge, klangAssetFile, klangPrompt, markenklang, musikMs, type KlangFetch } from '../src/main/klang'
import { brauchtSchleife, findFfmpeg, mixArgs, prepareRender, runFfmpeg } from '../src/main/video'
import { normalizeBlock } from '../src/main/blocks'
import { VideoRenderer } from '../src/main/videoTool'
import { parseDrehbuch, type Drehbuch } from '../src/shared/video'
import { editorPlan, STANDARD_STIL } from '../src/shared/videoEditor'

const MP3 = Buffer.alloc(4000, 7)
type Seen = { url: string; headers: Record<string, string>; body: string }
/** Falsches fetch: merkt sich die Anfragen und liefert Ton (oder einen Fehler). */
const fake = (o: { status?: number; text?: string; bytes?: Buffer; len?: string } = {}): { f: KlangFetch; seen: Seen[] } => {
  const seen: Seen[] = []
  const f: KlangFetch = async (url, init) => {
    seen.push({ url, headers: init.headers, body: init.body })
    const status = o.status ?? 200
    const bytes = o.bytes ?? MP3
    return {
      ok: status < 400,
      status,
      text: async () => o.text ?? '',
      arrayBuffer: async () => new Uint8Array(bytes).buffer as ArrayBuffer,
      headers: { get: (n: string) => (n === 'content-length' ? (o.len ?? null) : null) }
    }
  }
  return { f, seen }
}

describe('Klang von ElevenLabs', () => {
  it('Musik: richtige Adresse, Länge in ms mit Zugabe, ohne Gesang, Schlüssel nur im Kopf', async () => {
    const { f, seen } = fake()
    const buf = await erzeugeKlang({ key: 'geheim', fetch: f }, 'musik', 'Warmes Klavier, 90 BPM', 20)
    expect(buf.length).toBe(4000)
    expect(seen[0].url).toBe('https://api.elevenlabs.io/v1/music?output_format=mp3_44100_128')
    expect(seen[0].headers['xi-api-key']).toBe('geheim')
    expect(seen[0].url).not.toContain('geheim')
    expect(seen[0].body).not.toContain('geheim')
    expect(JSON.parse(seen[0].body)).toEqual({ prompt: 'Warmes Klavier, 90 BPM', music_length_ms: 21500, force_instrumental: true })
    expect(seen[0].body).not.toContain('seed')
  })

  it('Geräusch: Sound-Effects-Adresse, Länge in Sekunden, Schlüssel nur im Kopf', async () => {
    const { f, seen } = fake()
    await erzeugeKlang({ key: 'geheim', fetch: f }, 'geraeusch', 'weicher Whoosh', 2.34)
    expect(seen[0].url).toBe('https://api.elevenlabs.io/v1/sound-generation?output_format=mp3_44100_128')
    expect(seen[0].headers['xi-api-key']).toBe('geheim')
    expect(seen[0].url + seen[0].body).not.toContain('geheim')
    expect(JSON.parse(seen[0].body)).toEqual({ text: 'weicher Whoosh', duration_seconds: 2.3, prompt_influence: 0.4 })
  })

  it('hält die Grenzen der Längen ein', () => {
    expect(musikMs(0.5)).toBe(3000)
    expect(musikMs(30)).toBe(31500)
    expect(musikMs(5000)).toBe(600000)
    expect(geraeuschSek(0.1)).toBe(0.5)
    expect(geraeuschSek(45)).toBe(30)
    expect(geraeuschSek(1.26)).toBe(1.3)
  })

  it('verständliche Fehler, leere Antwort und zu große Datei', async () => {
    const k = (o: Parameters<typeof fake>[0]) => erzeugeKlang({ key: 'k', fetch: fake(o).f }, 'musik', 'x', 10)
    await expect(k({ status: 401 })).rejects.toThrow(/lehnt den Schlüssel ab/)
    await expect(k({ status: 401, text: '{"detail":{"status":"missing_permissions"}}' })).rejects.toThrow(/Recht „Music“/)
    await expect(k({ status: 402 })).rejects.toThrow(/Kontingent/)
    await expect(k({ status: 400, text: 'quota_exceeded' })).rejects.toThrow(/Kontingent/)
    await expect(k({ status: 429 })).rejects.toThrow(/bremst/)
    await expect(k({ status: 422 })).rejects.toThrow(/nimmt diese Beschreibung nicht an/)
    await expect(k({ status: 500 })).rejects.toThrow(/antwortet mit 500/)
    await expect(k({ bytes: Buffer.alloc(200) })).rejects.toThrow(/keinen Ton/)
    await expect(k({ len: String(50 * 1024 * 1024) })).rejects.toThrow(/zu groß/)
    await expect(erzeugeKlang({ key: 'k', fetch: fake().f }, 'musik', '   ', 10)).rejects.toThrow(/Beschreibung fehlt/)
  })

  it('bricht nach der Zeitgrenze ab', async () => {
    const haengt: KlangFetch = (_u, init) => new Promise((_ok, no) => init.signal?.addEventListener('abort', () => no(new Error('aborted'))))
    await expect(erzeugeKlang({ key: 'k', fetch: haengt, timeoutMs: 20 }, 'geraeusch', 'Klick', 1)).rejects.toThrow(/zu lange/)
  })

  it('baut den Prompt auf dem Markenklang, kurz und ohne Doppeltes', () => {
    const marke = markenklang({ purpose: 'Musik in allen Videos', usage: 'Warmes Klavier, 80–95 BPM', details: 'Keine Vocals, kein EDM.' })
    expect(marke).toBe('Musik in allen Videos Warmes Klavier, 80–95 BPM Keine Vocals, kein EDM.')
    const p = klangPrompt('musik', 'Treibender, heller Beat', marke)
    expect(p).toMatch(/^Treibender, heller Beat\. Markenklang, immer einhalten: Musik in allen Videos/)
    expect(klangPrompt('musik', 'x'.repeat(900), marke).length).toBeLessThanOrEqual(600)
    expect(klangPrompt('geraeusch', 'Whoosh', 'y'.repeat(900)).length).toBeLessThanOrEqual(300)
    expect(klangPrompt('musik', 'Ruhig', '')).toBe('Ruhig')
    expect(klangPrompt('musik', `Etwas ${marke} mehr`, marke)).toBe(`Etwas ${marke} mehr`)
    expect(markenklang(undefined)).toBe('')
  })
})

describe('Klang-Ablage', () => {
  it('nimmt beim Render bei gleichem Prompt und gleicher Länge die vorhandene Datei', async () => {
    const store = new Klaenge(mkdtempSync(join(tmpdir(), 'klang-')))
    const { f, seen } = fake()
    const a = await store.cached({ key: 'k', fetch: f }, 'musik', 'Klavier', 'Klavier. Markenklang', 20.3)
    const b = await store.cached({ key: 'k', fetch: f }, 'musik', 'Klavier', 'Klavier. Markenklang', 20.7)
    expect(seen).toHaveLength(1)
    expect(a).toMatchObject({ id: b.id, neu: true })
    expect(b.neu).toBe(false)
    expect(readFileSync(b.file).length).toBe(4000)
    // Musik wird auf ganze Sekunden aufgerundet bestellt.
    expect(JSON.parse(seen[0].body).music_length_ms).toBe(22500)
    await store.cached({ key: 'k', fetch: f }, 'musik', 'Klavier', 'Klavier. Markenklang', 25)
    await store.cached({ key: 'k', fetch: f }, 'geraeusch', 'Klavier', 'Klavier. Markenklang', 20.3)
    expect(seen).toHaveLength(3)
    expect(store.get(a.id)).toMatchObject({ art: 'musik', beschreibung: 'Klavier', dauer: 21 })
  })

  it('legt Varianten mit eigener ID ab, liest nur gültige IDs', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'klang-'))
    const store = new Klaenge(dir)
    const { f } = fake()
    const a = await store.create({ key: 'k', fetch: f }, 'musik', 'Klavier', 'Klavier', 30)
    const b = await store.create({ key: 'k', fetch: f }, 'musik', 'Klavier', 'Klavier', 30)
    expect(a.id).toMatch(/^[0-9a-f]{16}$/)
    expect(a.id).not.toBe(b.id)
    expect(store.list('musik').map((m) => m.id).sort()).toEqual([a.id, b.id].sort())
    expect(store.list('geraeusch')).toEqual([])
    expect(store.file(a.id)).toBe(join(dir, `${a.id}.mp3`))
    for (const bad of ['../x', `${a.id}/..`, a.id.toUpperCase(), 'abc']) expect(store.file(bad)).toBeNull()
  })

  it('liefert über bax-asset nur klang/<16 hex>.mp3 aus', () => {
    const dir = join(tmpdir(), 'k')
    expect(klangAssetFile(dir, '/klang/0123456789abcdef.mp3')).toBe(join(dir, '0123456789abcdef.mp3'))
    for (const bad of ['/klang/../board.json', '/klang/..%2F..%2Fx.mp3', '/klang/0123456789abcdef.wav', '/klang/0123456789ABCDEF.mp3', '/klang/sub/0123456789abcdef.mp3', '/0123456789abcdef.mp3', '/klang/0123456789abcdef.mp3/..']) expect(klangAssetFile(dir, bad)).toBeNull()
  })
})

describe('Drehbuch mit Klang', () => {
  const szene = { typ: 'aussage', text: 'Hallo', sprecher: 'Hallo.' }
  const ok = (v: Record<string, unknown>): Drehbuch => {
    const r = parseDrehbuch({ titel: 'X', szenen: [szene], ...v })
    if (!r.ok) throw new Error(r.fehler.join(' '))
    return r.drehbuch
  }
  it('nimmt Verweise, Beschreibungen und freie Geräusche an', () => {
    expect(ok({ musik: 'klang:0123456789abcdef' }).musik).toBe('klang:0123456789abcdef')
    expect(ok({ musikBeschreibung: 'Ruhiges Klavier, 90 BPM' })).toMatchObject({ musik: 'beschreibung', musikBeschreibung: 'Ruhiges Klavier, 90 BPM' })
    expect(ok({ musik: 'beschreibung', musikBeschreibung: 'Klavier' }).musik).toBe('beschreibung')
    expect(ok({ musik: 'ruhig', musikBeschreibung: 'Klavier' }).musik).toBe('beschreibung')
    const keine = ok({ musik: 'keine', musikBeschreibung: 'Klavier' })
    expect(keine.musik).toBe('keine')
    expect(keine.musikBeschreibung).toBeUndefined()
    expect(ok({}).musik).toBe('ruhig')
    const s = ok({ szenen: [{ ...szene, geraeusch: 'weicher\nWhoosh' }, { ...szene, geraeusch: 'klang:0123456789abcdef' }, { ...szene, geraeusch: 'openverse:4bc43a04-ef46-4544-a0c1-63c63f56e276' }] }).szenen
    expect(s.map((x) => x.geraeusch)).toEqual(['weicher Whoosh', 'klang:0123456789abcdef', 'openverse:4bc43a04-ef46-4544-a0c1-63c63f56e276'])
  })

  it('lehnt Unklares ab, ohne Openverse zu nennen', () => {
    const r = parseDrehbuch({ titel: 'X', musik: 'upbeat piano', musikBeschreibung: 'y'.repeat(301), szenen: [{ ...szene, geraeusch: 'z'.repeat(161) }, { ...szene, geraeusch: 'klang:123' }] })
    expect(r.ok).toBe(false)
    if (r.ok) return
    const t = r.fehler.join('\n')
    expect(t).toMatch(/musikBeschreibung hat höchstens 300 Zeichen/)
    expect(t).toMatch(/musik ist "ruhig", "keine", "beschreibung"/)
    expect(t).toMatch(/Szene 1: geraeusch hat höchstens 160 Zeichen/)
    expect(t).toMatch(/Szene 2: geraeusch "klang:123" ist kein gültiger Verweis/)
    expect(t).not.toMatch(/openverse|musik_suchen/i)
    const leer = parseDrehbuch({ titel: 'X', musik: 'beschreibung', szenen: [szene] })
    expect(!leer.ok && leer.fehler.join()).toMatch(/braucht musikBeschreibung/)
  })

  it('Editor: Beschreibung zählt nur bei erzeugter Musik', () => {
    const plan = (musik: Drehbuch['musik']) => editorPlan({ titel: 'T', skript: 'Kurzer Hook\nZweite Zeile', screens: [], stil: { ...STANDARD_STIL, musik, musikBeschreibung: 'Klavier' } }).drehbuch!
    expect(plan('ruhig')).toMatchObject({ musik: 'ruhig' })
    expect(plan('ruhig').musikBeschreibung).toBeUndefined()
    expect(plan('beschreibung')).toMatchObject({ musik: 'beschreibung', musikBeschreibung: 'Klavier' })
    expect(plan('klang:0123456789abcdef')).toMatchObject({ musik: 'klang:0123456789abcdef', musikBeschreibung: 'Klavier' })
  })
})

describe('Ton mischen mit erzeugter Musik', () => {
  it('ohne Schleife, wenn das Stück lang genug ist, mit fester Lautheit; Geräusch so lang wie die Szene', () => {
    const j = mixArgs({ vo: 'vo.mp3', music: 'm.mp3', musicLoop: false, musicNorm: true, sfx: [{ file: 'g.mp3', at: 1, len: 4.5 }], dauer: 10, voOffset: 0, out: 'o.wav' }).join(' ')
    expect(j).not.toContain('-stream_loop')
    expect(j).toContain('loudnorm=I=-30:TP=-3:LRA=11')
    expect(j).toContain('afade=t=out:st=8.800:d=1.2,volume=1[m]')
    expect(j).toContain('atrim=0:4.5,afade=t=out:st=4.1:d=0.4')
    const ohne = mixArgs({ music: 'm.mp3', musicLoop: true, musicNorm: true, dauer: 10, voOffset: 0, out: 'o.wav' }).join(' ')
    expect(ohne).toContain('-stream_loop -1 -i m.mp3')
    expect(ohne).toContain('loudnorm=I=-17')
    // Eingebaute Musik bleibt wie bisher: leise, ohne loudnorm.
    expect(mixArgs({ music: 'm.wav', dauer: 10, voOffset: 0, out: 'o.wav' }).join(' ')).not.toMatch(/loudnorm=I=-(17|30)/)
    expect(mixArgs({ sfx: [{ file: 'g.mp3', at: 0 }], dauer: 5, voOffset: 0, out: 'o.wav' }).join(' ')).toContain('atrim=0:3,afade=t=out:st=2.6:d=0.4')
  })
})

describe('Baustein Klang', () => {
  it('ist eine eigene Art', () => {
    const b = normalizeBlock({ name: 'Ruhiger Markenklang', kind: 'klang', usage: 'Warmes Klavier, 80–95 BPM' }, undefined, { id: () => 'b1', now: 'x', cardExists: () => true })
    expect(b).toMatchObject({ kind: 'klang', name: 'Ruhiger Markenklang', cards: [] })
    expect(normalizeBlock({ name: 'X', kind: 'laut' as never }, undefined, { id: () => 'b1', now: 'x', cardExists: () => true })).toMatch(/Vorlage und Klang/)
  })
})

describe('Klang im Video-Werkzeug', () => {
  const renderer = (key: string | undefined) => {
    const root = mkdtempSync(join(tmpdir(), 'klangtool-'))
    const { f, seen } = fake()
    const r = new VideoRenderer({
      root, configFile: join(root, 'video.json'), resDir: root, home: root, card: () => undefined, assetPath: (a) => a, key: () => key, fetch: (() => undefined) as never, open: (async () => undefined) as never, addVideo: async () => 'nein',
      klang: { store: new Klaenge(join(root, 'klang')), marke: (team) => (team === 'content' ? 'Warmes Klavier' : ''), fetch: f }
    })
    return { r, seen }
  }
  it('erzeugt zwei Varianten auf dem Markenklang', async () => {
    const { r, seen } = renderer('geheim')
    const v = await r.klangVarianten('Heller Beat', 30)
    expect(Array.isArray(v) && v.length).toBe(2)
    if (typeof v === 'string') return
    expect(v[0].id).not.toBe(v[1].id)
    expect(JSON.parse(seen[0].body).prompt).toContain('Markenklang, immer einhalten: Warmes Klavier')
  })
  it('sagt ohne Schlüssel oder Beschreibung klar, was fehlt', async () => {
    expect(await renderer(undefined).r.klangVarianten('Beat', 30)).toMatch(/ElevenLabs-Schlüssel/)
    expect(await renderer('k').r.klangNeu('content', 'geraeusch', '  ', 1)).toMatch(/Beschreib das Geräusch/)
  })
})

// Mit echtem ffmpeg: Rückfall ohne Schlüssel, erzeugte Musik beim Render, Schleife nur wenn nötig.
const FF = findFfmpeg({ home: process.env.HOME ?? '', path: process.env.PATH ?? '' })
describe.skipIf(!FF)('Render mit erzeugtem Klang', () => {
  const db = (v: Record<string, unknown>): Drehbuch => {
    const r = parseDrehbuch({ titel: 'X', erzaehler: false, szenen: [{ typ: 'aussage', text: 'Hallo', sprecher: 'Ein kurzer Satz.', geraeusch: 'leiser Klick' }, { typ: 'aussage', text: 'Tschüss', sprecher: 'Noch ein Satz.' }], ...v })
    if (!r.ok) throw new Error(r.fehler.join())
    return r.drehbuch
  }
  it('rendert ohne Schlüssel mit der ruhigen Musik und sagt es', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'klangprep-'))
    const out = await prepareRender({ ffmpeg: FF!, dir, drehbuch: db({ musikBeschreibung: 'Klavier' }), cardFile: () => ({ error: 'x' }), tts: null, klang: { datei: () => null, erzeugen: null }, toUrl: (f) => f })
    expect(out.warnings).toEqual(['Ohne ElevenLabs-Schlüssel keine erzeugte Musik. Gerendert mit der ruhigen Musik.', 'Ohne ElevenLabs-Schlüssel keine erzeugten Geräusche. Ohne sie gerendert.'])
    expect(existsSync(join(dir, 'music.wav'))).toBe(true)
    expect(statSync(out.audio).size).toBeGreaterThan(48000 * 4)
    expect(out.credits).toEqual([])
  }, 60000)

  it('erzeugt Musik in Videolänge und Geräusche in Szenenlänge', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'klangprep-'))
    const ton = join(dir, 'ton.mp3')
    await runFfmpeg(FF!, ['-f', 'lavfi', '-i', 'sine=frequency=330:duration=12', ton])
    const calls: { art: string; text: string; dauer: number }[] = []
    const schritte: string[] = []
    const out = await prepareRender({
      ffmpeg: FF!, dir: join(dir, 'w'), drehbuch: db({ musikBeschreibung: 'Klavier' }), cardFile: () => ({ error: 'x' }), tts: null, toUrl: (f) => f, progress: (t) => schritte.push(t),
      klang: { datei: () => null, erzeugen: async (art, text, dauer) => (calls.push({ art, text, dauer }), ton) }
    })
    expect(out.warnings).toEqual([])
    expect(calls.map((c) => c.art)).toEqual(['musik', 'geraeusch'])
    expect(calls[0].dauer).toBeCloseTo(out.plan.dauer, 3)
    expect(calls[1]).toMatchObject({ text: 'leiser Klick' })
    expect(calls[1].dauer).toBeCloseTo(Math.min(6, out.plan.zeit.szenen[0].b - out.plan.zeit.szenen[0].a), 3)
    expect(schritte).toEqual(expect.arrayContaining(['Musik wird erzeugt', 'Geräusche werden erzeugt']))
    expect(existsSync(join(dir, 'w', 'music.wav'))).toBe(false)
    expect(await brauchtSchleife(FF!, ton, 10)).toBe(false)
    expect(await brauchtSchleife(FF!, ton, 20)).toBe(true)
    expect(await brauchtSchleife(FF!, join(dir, 'gibtsnicht.mp3'), 5)).toBe(true)
  }, 60000)

  it('nimmt eine gewählte Variante, fehlt sie, die ruhige Musik', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'klangprep-'))
    const ton = join(dir, 'ton.mp3')
    await runFfmpeg(FF!, ['-f', 'lavfi', '-i', 'sine=duration=3', ton])
    let erzeugt = 0
    const klang = { datei: (id: string) => (id === '0123456789abcdef' ? ton : null), erzeugen: async () => (erzeugt++, ton) }
    const a = await prepareRender({ ffmpeg: FF!, dir: join(dir, 'a'), drehbuch: db({ musik: 'klang:0123456789abcdef' }), cardFile: () => ({ error: 'x' }), tts: null, klang, toUrl: (f) => f })
    expect(existsSync(join(dir, 'a', 'music.wav'))).toBe(false)
    expect(a.warnings).toEqual([])
    const b = await prepareRender({ ffmpeg: FF!, dir: join(dir, 'b'), drehbuch: db({ musik: 'klang:fedcba9876543210' }), cardFile: () => ({ error: 'x' }), tts: null, klang, toUrl: (f) => f })
    expect(b.warnings[0]).toMatch(/gewählte Musik fehlt/)
    expect(existsSync(join(dir, 'b', 'music.wav'))).toBe(true)
    // Nur die Geräusche wurden erzeugt, nie die Musik.
    expect(erzeugt).toBe(2)
  }, 60000)
})
