import { describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SYMBOLE, alignmentMatches, buildZeitplan, chunkWords, narration, parseDrehbuch, wordsFromAlignment, type Alignment, type Drehbuch } from '../src/shared/video'
import { elevenTts, encodeArgs, ffmpegEnv, findFfmpeg, hideMark, mixArgs, prepareRender, readMark, runFfmpeg, synthMusic } from '../src/main/video'
import { loadVideoConfig, saveVideoConfig } from '../src/main/videoTool'

const gut = {
  titel: 'Belege per Foto',
  format: '9:16',
  musik: 'ruhig',
  szenen: [
    { typ: 'hook', text: 'Belege abtippen?', sprecher: 'Belege abtippen? Das war einmal.' },
    { typ: 'bild', karte: 'k1', titel: 'Foto machen.', sprecher: 'Du fotografierst die Rechnung.' },
    { typ: 'zahl', wert: '480,00 €', label: 'Betrag erkannt', farbe: 'gruen', sprecher: 'Vierhundertachtzig Euro.' },
    { typ: 'outro', marke: 'ImmoMVP', claim: 'Ein ruhiges Cockpit.', url: 'immomvp.de' }
  ]
}

const align = (text: string, cps = 15): Alignment => {
  const chars = [...text]
  return { characters: chars, character_start_times_seconds: chars.map((_, i) => i / cps), character_end_times_seconds: chars.map((_, i) => (i + 1) / cps) }
}

describe('Drehbuch prüfen', () => {
  it('nimmt ein gültiges Drehbuch an, auch als JSON-Text, und schreibt den Hook in Versalien', () => {
    const r = parseDrehbuch(JSON.stringify(gut))
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.drehbuch.szenen[0]).toMatchObject({ typ: 'hook', text: 'BELEGE ABTIPPEN?' })
    expect(r.drehbuch.szenen[1]).toMatchObject({ kamera: 'rein' })
  })

  it('meldet klare Fehler, die der Agent selbst beheben kann', () => {
    const r = parseDrehbuch({
      titel: '',
      format: '16:9',
      szenen: [
        { typ: 'bild', sprecher: 'x' },
        { typ: 'hook', text: 'eins zwei drei vier fünf', sprecher: 'x' },
        { typ: 'liste', titel: 'T', punkte: ['a'], sprecher: 'x' },
        { typ: 'quatsch' }
      ]
    })
    expect(r.ok).toBe(false)
    if (r.ok) return
    const all = r.fehler.join(' | ')
    expect(all).toMatch(/titel fehlt/)
    expect(all).toMatch(/format muss/)
    expect(all).toMatch(/Szene 1: karte fehlt/)
    expect(all).toMatch(/höchstens 4 Wörter/)
    expect(all).toMatch(/2 bis 5 punkte/)
    expect(all).toMatch(/Szene 4: typ muss/)
  })

  it('erlaubt Teile wie ein Outro allein, verlangt das Outro aber am Ende', () => {
    expect(parseDrehbuch({ titel: 'Outro', szenen: [gut.szenen[3]] }).ok).toBe(true)
    const r = parseDrehbuch({ titel: 'X', szenen: [gut.szenen[3], gut.szenen[0]] })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.fehler.join()).toMatch(/outro steht am Ende/)
  })

  it('nimmt screen-Szenen mit Tippen, Zoom und Übergang an und prüft die Punkte', () => {
    const r = parseDrehbuch({ titel: 'X', szenen: [{ typ: 'screen', karten: ['a', 'b'], text: 'Alle Gruppen.', seite: 'links', tipp: { x: 0.5, y: 0.2 }, zoom: { x: 0.4, y: 0.6 }, sprecher: 'x', uebergang: 'kreis' }] })
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.drehbuch.szenen[0]).toMatchObject({ typ: 'screen', karten: ['a', 'b'], seite: 'links', uebergang: 'kreis' })
    const bad = parseDrehbuch({ titel: 'X', szenen: [{ typ: 'screen', karten: [], text: 'x', tipp: { x: 2, y: 0 }, sprecher: 'x', uebergang: 'stern' }] })
    expect(bad.ok).toBe(false)
    if (!bad.ok) {
      const all = bad.fehler.join(' | ')
      expect(all).toMatch(/1 bis 3 Bild-Karten/)
      expect(all).toMatch(/tipp braucht x und y/)
      expect(all).toMatch(/uebergang ist einer von/)
    }
  })

  it('lehnt zu lange Bildtexte ab statt still zu kürzen', () => {
    const r = parseDrehbuch({ ...gut, szenen: [gut.szenen[0], { ...gut.szenen[1], titel: 'Dieser Titel ist eindeutig viel zu lang für eine Zeile' }, gut.szenen[3]] })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.fehler.join()).toMatch(/titel hat höchstens 30 Zeichen/)
  })

  it('lehnt kaputtes JSON und zu langen Erzählertext ab', () => {
    expect(parseDrehbuch('{kaputt').ok).toBe(false)
    const lang = { ...gut, szenen: [gut.szenen[0], ...Array.from({ length: 8 }, () => ({ typ: 'aussage', text: 'x', sprecher: 'a'.repeat(200) })), gut.szenen[3]] }
    const r = parseDrehbuch(lang)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.fehler.join()).toMatch(/zusammen länger/)
  })
})

describe('Zeitplan und Untertitel', () => {
  const db = (parseDrehbuch(gut) as { ok: true; drehbuch: Drehbuch }).drehbuch

  it('setzt den Erzählertext mit Zeichenbereichen je Szene zusammen', () => {
    const { text, ranges } = narration(db)
    expect(text.slice(ranges[1]!.from, ranges[1]!.to)).toBe('Du fotografierst die Rechnung.')
    expect(ranges[3]).toBeNull()
  })

  it('liest Wörter mit Zeiten aus der Zeichen-Ausrichtung', () => {
    const ws = wordsFromAlignment(align('Hallo du da'), 0.5)
    expect(ws.map((w) => w.w)).toEqual(['Hallo', 'du', 'da'])
    expect(ws[0].a).toBeCloseTo(0.5)
    expect(ws[1].i).toBe(6)
  })

  it('schneidet jede Szene kurz vor ihrem ersten Wort, Outro läuft nach', () => {
    const { text, ranges } = narration(db)
    const z = buildZeitplan(db, align(text))
    expect(z.szenen[0].a).toBe(0)
    const ersteWortSzene2 = 0.35 + ranges[1]!.from / 15 // Hook ist lang genug, keine Verschiebung
    expect(z.szenen[1].a).toBeCloseTo(Math.max(1.6, ersteWortSzene2 - 0.15), 2)
    z.szenen.forEach((s, i) => {
      expect(s.b).toBeGreaterThan(s.a)
      if (i > 0) expect(s.a).toBe(z.szenen[i - 1].b)
    })
    expect(z.dauer).toBeGreaterThanOrEqual(0.35 + text.length / 15 + 2.5)
    // Kein Untertitel läuft über einen Szenenschnitt.
    for (const [a, b] of z.subs) {
      const sc = z.szenen.find((s) => a >= s.a && a < s.b)!
      expect(b).toBeLessThanOrEqual(sc.b)
    }
  })

  it('rückt bei zu kurzen Sätzen Bild, Ton und Untertitel gemeinsam nach', () => {
    const r = parseDrehbuch({ ...gut, szenen: [{ typ: 'hook', text: 'Kurz', sprecher: 'Kurz.' }, { typ: 'aussage', text: 'Auch kurz', sprecher: 'Ja.' }, { typ: 'aussage', text: 'Dritte', sprecher: 'Und hier kommt ein längerer Satz.' }, gut.szenen[3]] }) as { ok: true; drehbuch: Drehbuch }
    const { text } = narration(r.drehbuch)
    const z = buildZeitplan(r.drehbuch, align(text))
    expect(z.szenen[1].a).toBeCloseTo(1.6, 2)
    expect(z.szenen[2].a - z.szenen[1].a).toBeGreaterThanOrEqual(1.6 - 1e-9)
    // Der Ton der dritten Szene beginnt mit ihrem Bild (0,15 s Vorlauf), nicht davor.
    const seg = z.voSegs[2]
    const firstWord = text.indexOf('Und') / 15
    expect(seg.at + (firstWord - seg.from)).toBeCloseTo(z.szenen[2].a + 0.15, 2)
    // Jedes Untertitel-Stück liegt in seiner Szene.
    expect(z.subs.find((x) => x[2].startsWith('Und'))![0]).toBeGreaterThanOrEqual(z.szenen[2].a)
  })

  it('erkennt eine Ausrichtung, die nicht zum Text passt', () => {
    expect(alignmentMatches(align('Hallo'), 'Hallo')).toBe(true)
    expect(alignmentMatches(align('Hallo'), 'Hallo du')).toBe(false)
    expect(alignmentMatches(null, 'x')).toBe(false)
  })

  it('schätzt ohne Erzähler die Längen aus der Wortzahl', () => {
    const z = buildZeitplan(db, null)
    expect(z.szenen).toHaveLength(4)
    expect(z.subs.length).toBeGreaterThan(0)
    expect(z.dauer).toBeGreaterThan(6)
  })

  it('bricht Untertitel am Satzende und nach etwa 22 Zeichen', () => {
    const ws = ['Du', 'fotografierst', 'die', 'Rechnung.', 'Fertig.'].map((w, i) => ({ w, a: i, b: i + 0.5 }))
    expect(chunkWords(ws).map((c) => c.map((x) => x.w).join(' '))).toEqual(['Du fotografierst die', 'Rechnung.', 'Fertig.'])
  })
})

describe('Vorlage', () => {
  it('hat für jedes Symbol des Schemas eine vollständige Strichzeichnung', () => {
    const src = readFileSync(join(__dirname, '..', 'resources', 'video', 'symbols.js'), 'utf8')
    const map = JSON.parse(src.slice(src.indexOf('{'), src.lastIndexOf('}') + 1)) as Record<string, string>
    for (const k of SYMBOLE) {
      expect(map[k], k).toBeTruthy()
      // Lucide-Icons bestehen aus mehreren Teilen; keins darf leer oder abgeschnitten sein.
      expect(map[k].match(/<(path|circle|rect|line|polyline|polygon) [^>]+\/>/g)?.length ?? 0, k).toBeGreaterThan(0)
    }
    expect(map.euro.split('<path').length - 1).toBe(3)
  })
})

describe('Werkzeuge', () => {
  it('findet ffmpeg im eingestellten Pfad, in ~/.brag-tools und im PATH', () => {
    const has = (set: string[]) => (p: string) => set.includes(p)
    expect(findFfmpeg({ home: '/h', configured: '/x/ff', exists: has(['/x/ff']), platform: 'linux' })).toBe('/x/ff')
    expect(findFfmpeg({ home: '/h', exists: has([join('/h', '.brag-tools', 'node_modules', 'ffmpeg-static', 'ffmpeg')]), platform: 'linux' })).toContain('.brag-tools')
    expect(findFfmpeg({ home: '/h', path: '/usr/bin', exists: has([join('/usr/bin', 'ffmpeg')]), platform: 'linux' })).toBe(join('/usr/bin', 'ffmpeg'))
    expect(findFfmpeg({ home: '/h', path: '', exists: () => false })).toBeNull()
    expect(findFfmpeg({ home: '/h', configured: ' "C:\\tools\\ffmpeg.exe" ', exists: has(['C:\\tools\\ffmpeg.exe']), platform: 'win32' })).toBe('C:\\tools\\ffmpeg.exe')
  })

  it('gibt ffmpeg keine Schlüssel mit', () => {
    const env = ffmpegEnv({ PATH: '/bin', ELEVENLABS_API_KEY: 'x', FIGMA_TOKEN: 'y', TEMP: '/t' })
    expect(env).toEqual({ PATH: '/bin', TEMP: '/t' })
  })

  it('mischt Erzähler mit Vorlauf und leiser Musik auf −14 LUFS', () => {
    const a = mixArgs({ vo: 'vo.mp3', segs: [{ from: 0, to: 2.1, at: 0.35 }, { from: 2.1, to: 5, at: 2.95 }], music: 'm.wav', dauer: 12, voOffset: 0.35, out: 'mix.wav' })
    const fc = a[a.indexOf('-filter_complex') + 1]
    expect(a.join(' ')).toContain('-ss 2.100 -t 2.900 -i vo.mp3')
    expect(fc).toContain('[1:a]aformat=sample_rates=48000:channel_layouts=stereo,adelay=2950|2950[v1]')
    expect(fc).toContain('amix=inputs=3')
    expect(mixArgs({ vo: 'v.mp3', dauer: 5, voOffset: 0.35, out: 'x.wav' }).join(' ')).toContain('adelay=350|350')
    expect(fc).toContain('volume=0.2')
    expect(fc).toContain('loudnorm=I=-14')
    expect(mixArgs({ dauer: 5, voOffset: 0.35, out: 'x.wav' })).toContain('anullsrc=r=48000:cl=stereo')
    expect(mixArgs({ music: 'm.wav', dauer: 5, voOffset: 0.35, out: 'x.wav' }).join(' ')).not.toContain('amix')
  })

  it('kodiert wie der Brag-Master (H.264 High, BT.709, Faststart)', () => {
    const a = encodeArgs({ w: 1080, h: 1920, audio: 'a.wav', dauer: 20, out: 'o.mp4' }).join(' ')
    expect(a).toContain('-pix_fmt bgra -s 1080x1920')
    expect(a).toContain('-profile:v high')
    expect(a).toContain('-colorspace bt709')
    expect(a).toContain('+faststart')
  })

  it('erzeugt ruhige Musik als gültige WAV-Datei mit der richtigen Länge', () => {
    const w = synthMusic(3)
    expect(w.toString('ascii', 0, 4)).toBe('RIFF')
    expect(w.readUInt32LE(40)).toBe(48000 * 3 * 4)
  })

  it('liest und versteckt die Bildnummer in der untersten Zeile', () => {
    const w = 300, h = 4, b = Buffer.alloc(w * h * 4)
    const n = 0b1010000000000101
    for (let bit = 0; bit < 16; bit++) if ((n >> bit) & 1) for (let x = bit * 16; x < bit * 16 + 16; x++) b.fill(255, ((h - 1) * w + x) * 4, ((h - 1) * w + x) * 4 + 4)
    expect(readMark(b, w, h)).toBe(n)
    hideMark(b, w, h)
    expect(readMark(b, w, h)).toBe(0)
  })

  it('ElevenLabs: Schlüssel nur im Kopf, verständliche Fehler', async () => {
    let seen: { url: string; headers: Record<string, string>; body: string } | null = null
    const ok = async (url: string, init: { headers: Record<string, string>; body: string }) => {
      seen = { url, headers: init.headers, body: init.body }
      return { ok: true, status: 200, json: async () => ({ audio_base64: Buffer.from('mp3').toString('base64'), alignment: align('Hallo') }), text: async () => '' }
    }
    const r = await elevenTts('Hallo', 'JBFqnCBsd6RMkjVDRZzb', 'geheim', ok)
    expect(r.audio.toString()).toBe('mp3')
    expect(seen!.url).toMatch(/^https:\/\/api\.elevenlabs\.io\/v1\/text-to-speech\/JBFqnCBsd6RMkjVDRZzb\/with-timestamps/)
    expect(seen!.headers['xi-api-key']).toBe('geheim')
    expect(seen!.body).not.toContain('geheim')
    const fail = (status: number, text = '') => async () => ({ ok: false, status, json: async () => ({}), text: async () => text })
    await expect(elevenTts('x', 'JBFqnCBsd6RMkjVDRZzb', 'k', fail(401))).rejects.toThrow(/Schlüssel/)
    await expect(elevenTts('x', 'JBFqnCBsd6RMkjVDRZzb', 'k', fail(400, 'quota_exceeded'))).rejects.toThrow(/Kontingent/)
    await expect(elevenTts('x', '../böse', 'k', fail(200))).rejects.toThrow(/Stimmen-ID/)
  })

  it('speichert Stimme und ffmpeg-Pfad, lehnt ungültige Stimmen ab', () => {
    const f = join(mkdtempSync(join(tmpdir(), 'vid-')), 'video.json')
    expect(loadVideoConfig(f).voice).toBe('JBFqnCBsd6RMkjVDRZzb')
    expect(saveVideoConfig(f, { voice: 'x y' })).toMatch(/ungültig/)
    expect(saveVideoConfig(f, { voice: 'AbCdEfGhIj12', ffmpeg: ' /opt/ffmpeg ' })).toEqual({ voice: 'AbCdEfGhIj12', ffmpeg: '/opt/ffmpeg' })
  })
})

// Mit echtem ffmpeg (wenn vorhanden): Vorbereitung inkl. Ton, Clip-Zerlegung und Fehler bei fehlender Karte.
const FF = findFfmpeg({ home: process.env.HOME ?? '', path: process.env.PATH ?? '' }) ?? (existsSync('/tmp/ff/node_modules/ffmpeg-static/ffmpeg') ? '/tmp/ff/node_modules/ffmpeg-static/ffmpeg' : null)
describe.skipIf(!FF)('Render-Vorbereitung mit ffmpeg', () => {
  it('mischt den Ton auf die Videolänge und zerlegt Clips in Einzelbilder', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'vidprep-'))
    const clip = join(dir, 'c.mp4')
    await runFfmpeg(FF!, ['-f', 'lavfi', '-i', 'testsrc=size=320x568:rate=30:duration=4', '-pix_fmt', 'yuv420p', clip])
    const r = parseDrehbuch({ ...gut, szenen: [gut.szenen[0], { typ: 'clip', karte: 'v1', von: 1, sprecher: 'Hier siehst du den Abgleich.' }, gut.szenen[3]] })
    if (!r.ok) throw new Error(r.fehler.join())
    const voiceText = narration(r.drehbuch).text
    const { plan, audio, warnings } = await prepareRender({
      ffmpeg: FF!,
      dir: join(dir, 'w'),
      drehbuch: r.drehbuch,
      cardFile: (id) => (id === 'v1' ? clip : { error: 'fehlt' }),
      tts: async () => {
        await runFfmpeg(FF!, ['-f', 'lavfi', '-i', 'sine=frequency=220:duration=3', join(dir, 'vo.mp3')])
        return { audio: readFileSync(join(dir, 'vo.mp3')), alignment: align(voiceText) }
      },
      toUrl: (f) => 'file://' + f
    })
    expect(warnings).toEqual([])
    expect(plan.assets[1]?.frames?.length).toBeGreaterThan(20)
    expect(statSync(audio).size).toBeGreaterThan(48000 * 4 * plan.dauer * 0.9)
  }, 60000)

  it('zerlegt durchsichtige 60-fps-Clips als PNG mit Alpha in 60 fps', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'vidalpha-'))
    const clip = join(dir, 'figur.webm')
    await runFfmpeg(FF!, ['-f', 'lavfi', '-i', 'color=c=red@0.5:s=180x320:r=60:d=4,format=rgba', '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-b:v', '0', '-crf', '40', clip])
    const r = parseDrehbuch({ ...gut, musik: 'keine', szenen: [gut.szenen[0], { typ: 'clip', karte: 'v1', vollbild: true, sprecher: 'Hier steht die Figur frei im Bild.' }, gut.szenen[3]] })
    if (!r.ok) throw new Error(r.fehler.join())
    const { plan } = await prepareRender({ ffmpeg: FF!, dir: join(dir, 'w'), drehbuch: r.drehbuch, cardFile: (id) => (id === 'v1' ? clip : { error: 'fehlt' }), tts: null, toUrl: (f) => f, ohneTon: true })
    const a = plan.assets[1]!
    expect(a.alpha).toBe(true)
    expect(a.fps).toBe(60)
    expect(a.frames!.every((f) => f.endsWith('.png'))).toBe(true)
    expect(a.frames!.length).toBeGreaterThan(100)
    // Der Alpha-Kanal bleibt erhalten (halb durchsichtig), statt auf Schwarz zu liegen.
    const px = execFileSync(FF!, ['-hide_banner', '-loglevel', 'error', '-i', a.frames![0], '-f', 'rawvideo', '-pix_fmt', 'rgba', '-frames:v', '1', '-'])
    expect(px[3]).toBeGreaterThan(100)
    expect(px[3]).toBeLessThan(160)
  }, 60000)

  it('bezahlt den Erzähler bei gleichem Text und gleicher Stimme nur einmal', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'vidcache-'))
    const r = parseDrehbuch({ ...gut, musik: 'keine', szenen: [gut.szenen[0], { typ: 'aussage', text: 'Test', sprecher: 'Ein Satz.' }, gut.szenen[3]] }) as { ok: true; drehbuch: Drehbuch }
    const text = narration(r.drehbuch).text
    let calls = 0
    const tts = async () => {
      calls++
      await runFfmpeg(FF!, ['-f', 'lavfi', '-i', 'sine=duration=2', join(dir, 'v.mp3')])
      return { audio: readFileSync(join(dir, 'v.mp3')), alignment: align(text) }
    }
    const run = (k: string) => prepareRender({ ffmpeg: FF!, dir: join(dir, k), drehbuch: r.drehbuch, cardFile: () => ({ error: 'x' }), tts, voCache: { dir: join(dir, 'cache'), key: 'stimme' }, toUrl: (f) => f })
    await run('a')
    const second = await run('b')
    expect(calls).toBe(1)
    expect(second.warnings).toEqual([])
  }, 60000)

  it('spricht mit "erzaehler": false nichts ein und zeigt keine Untertitel', async () => {
    let called = false
    const r = parseDrehbuch({ ...gut, erzaehler: false, musik: 'keine', szenen: [gut.szenen[0], { typ: 'aussage', text: 'Test', sprecher: 'Ein Satz.' }, gut.szenen[3]] }) as { ok: true; drehbuch: Drehbuch }
    expect(r.drehbuch.erzaehler).toBe(false)
    const out = await prepareRender({ ffmpeg: FF!, dir: mkdtempSync(join(tmpdir(), 'vidstumm-')), drehbuch: r.drehbuch, cardFile: () => ({ error: 'x' }), tts: async () => ((called = true), { audio: Buffer.alloc(0), alignment: align('x') }), toUrl: (f) => f })
    expect(called).toBe(false)
    expect(out.warnings).toEqual([])
    expect(out.plan.zeit.subs).toEqual([])
    expect(out.plan.zeit.szenen).toHaveLength(3)
  }, 60000)

  it('bricht vor dem Erzähler ab, wenn eine Karte fehlt', async () => {
    let called = false
    const r = parseDrehbuch(gut) as { ok: true; drehbuch: Drehbuch }
    await expect(
      prepareRender({ ffmpeg: FF!, dir: mkdtempSync(join(tmpdir(), 'vidx-')), drehbuch: r.drehbuch, cardFile: () => ({ error: 'Die Karte k1 gibt es nicht.' }), tts: async () => ((called = true), { audio: Buffer.alloc(0), alignment: align('x') }), toUrl: (f) => f })
    ).rejects.toThrow(/Szene 2: Die Karte k1 gibt es nicht/)
    expect(called).toBe(false)
  })
})
