import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { encodeWav, insertText, level, resample } from '../src/renderer/src/dictation'
import { accessHint, checkWav, chooseRoute, leftovers, loadVoiceConfig, micAllowed, MISSING_ANY, MISSING_KEY, MISSING_WHISPER, openaiError, openaiForm, permissionDecision, saveVoiceConfig, transcribeVoice, VOICE_DEFAULTS, voiceStatus, whisperArgs, type Exec, type TranscribeDeps } from '../src/main/voice'

const tone = (seconds: number, rate = 16000): Float32Array => Float32Array.from({ length: Math.round(seconds * rate) }, (_, i) => Math.sin((i / rate) * 2 * Math.PI * 440) * 0.5)
const wav = (seconds: number): Buffer => Buffer.from(encodeWav(resample([tone(seconds)], 16000)))

describe('WAV-Kodierung', () => {
  it('schreibt einen gültigen Kopf: RIFF, PCM, mono, 16 kHz, 16 Bit, richtige Längen', () => {
    const b = Buffer.from(encodeWav(tone(1)))
    expect(b.toString('ascii', 0, 4)).toBe('RIFF')
    expect(b.toString('ascii', 8, 12)).toBe('WAVE')
    expect(b.toString('ascii', 12, 16)).toBe('fmt ')
    expect(b.readUInt32LE(16)).toBe(16)
    expect(b.readUInt16LE(20)).toBe(1)
    expect(b.readUInt16LE(22)).toBe(1)
    expect(b.readUInt32LE(24)).toBe(16000)
    expect(b.readUInt32LE(28)).toBe(32000)
    expect(b.readUInt16LE(32)).toBe(2)
    expect(b.readUInt16LE(34)).toBe(16)
    expect(b.toString('ascii', 36, 40)).toBe('data')
    expect(b.readUInt32LE(40)).toBe(32000)
    expect(b.readUInt32LE(4)).toBe(36 + 32000)
    expect(b.length).toBe(44 + 32000)
  })

  it('begrenzt Werte auf den 16-Bit-Bereich', () => {
    const b = Buffer.from(encodeWav(Float32Array.from([2, -2, 0, 0.5])))
    expect(b.readInt16LE(44)).toBe(32767)
    expect(b.readInt16LE(46)).toBe(-32768)
    expect(b.readInt16LE(48)).toBe(0)
    expect(b.readInt16LE(50)).toBe(16383)
  })

  it('rechnet 48 kHz auf 16 kHz um und fügt Blöcke zusammen', () => {
    const out = resample([tone(0.5, 48000), tone(0.5, 48000)], 48000, 16000)
    expect(out.length).toBe(16000)
    expect(resample([new Float32Array([1, 1, 1, 0, 0, 0])], 48000, 16000)).toEqual(new Float32Array([1, 0]))
    expect(resample([tone(1)], 16000).length).toBe(16000)
  })

  it('misst den Pegel zwischen 0 und 1', () => {
    expect(level(new Float32Array(100))).toBe(0)
    expect(level(Float32Array.from({ length: 100 }, () => 1))).toBe(1)
    expect(level(tone(0.1))).toBeGreaterThan(0.5)
  })

  it('der Main-Prozess akzeptiert genau dieses Format', () => {
    expect(checkWav(wav(1))).toBe('')
    expect(checkWav(Buffer.from(encodeWav(tone(1, 44100), 44100)))).toMatch(/Format/)
    expect(checkWav(wav(0.1))).toMatch(/zu kurz/)
    expect(checkWav(Buffer.from('kein wav, nur Text, mindestens vierundvierzig Zeichen lang'))).toMatch(/beschädigt/)
    expect(checkWav(Buffer.alloc(16000 * 2 * 320))).toMatch(/zu lang/)
  })
})

describe('Text an der Cursor-Stelle einfügen', () => {
  it('setzt Leerzeichen zum Nachbarn und den Cursor dahinter', () => {
    expect(insertText('', 0, 0, ' Hallo ')).toEqual({ value: 'Hallo', caret: 5 })
    expect(insertText('Bitte prüfen', 12, 12, 'die Mieterliste')).toEqual({ value: 'Bitte prüfen die Mieterliste', caret: 28 })
    expect(insertText('Erst dann', 4, 4, 'das hier')).toEqual({ value: 'Erst das hier dann', caret: 13 })
    expect(insertText('Ende.', 0, 0, 'Am')).toEqual({ value: 'Am Ende.', caret: 3 })
    expect(insertText('a XXX b', 2, 5, 'neu')).toEqual({ value: 'a neu b', caret: 5 })
    expect(insertText('Satz', 4, 4, 'weiter').value).toBe('Satz weiter')
    expect(insertText('Text', 99, 99, 'mehr').value).toBe('Text mehr')
  })
})

describe('Wahl des Erkennungswegs', () => {
  const none = { whisper: false, openaiKey: false }
  it('automatisch: lokal vor OpenAI, sonst klare Meldung', () => {
    expect(chooseRoute('auto', { whisper: true, openaiKey: true })).toEqual({ route: 'lokal' })
    expect(chooseRoute('auto', { whisper: false, openaiKey: true })).toEqual({ route: 'openai' })
    expect(chooseRoute('auto', none)).toEqual({ missing: MISSING_ANY })
    expect(MISSING_ANY).toMatch(/^Für Diktat fehlt noch/)
  })
  it('fest gewählter Weg nimmt nie den anderen', () => {
    expect(chooseRoute('lokal', { whisper: false, openaiKey: true })).toEqual({ missing: MISSING_WHISPER })
    expect(chooseRoute('openai', { whisper: true, openaiKey: false })).toEqual({ missing: MISSING_KEY })
    expect(chooseRoute('openai', { whisper: true, openaiKey: true })).toEqual({ route: 'openai' })
  })
  it('Status nennt den aktiven Weg', () => {
    expect(voiceStatus(VOICE_DEFAULTS, { whisper: false, openaiKey: true })).toMatchObject({ route: 'auto', active: 'openai', missing: '', openaiModel: 'gpt-transcribe', language: 'de' })
    expect(voiceStatus(VOICE_DEFAULTS, none)).toMatchObject({ active: null, missing: MISSING_ANY })
  })
})

describe('Einstellungen fürs Diktat', () => {
  let dir: string
  beforeEach(() => (dir = mkdtempSync(join(tmpdir(), 'bax-voice-cfg-'))))
  afterEach(() => rmSync(dir, { recursive: true, force: true }))
  it('Standard ohne Datei, Modell einstellbar, Unsinn wird verworfen', () => {
    const f = join(dir, 'voice.json')
    expect(loadVoiceConfig(f)).toEqual(VOICE_DEFAULTS)
    saveVoiceConfig(f, { route: 'openai', openaiModel: 'gpt-4o-mini-transcribe' })
    expect(loadVoiceConfig(f)).toMatchObject({ route: 'openai', openaiModel: 'gpt-4o-mini-transcribe' })
    saveVoiceConfig(f, { route: 'quatsch' as never, openaiModel: 'a b; rm -rf' })
    expect(loadVoiceConfig(f)).toMatchObject({ route: 'openai', openaiModel: 'gpt-4o-mini-transcribe' })
    writeFileSync(f, '{kaputt')
    expect(loadVoiceConfig(f)).toEqual(VOICE_DEFAULTS)
  })
})

describe('Erkennung und Aufräumen', () => {
  let tmp: string
  beforeEach(() => (tmp = mkdtempSync(join(tmpdir(), 'bax-voice-'))))
  afterEach(() => rmSync(tmp, { recursive: true, force: true }))
  const deps = (over: Partial<TranscribeDeps> = {}): TranscribeDeps => ({ config: { ...VOICE_DEFAULTS }, have: { whisper: true, openaiKey: false }, key: () => undefined, fetch: async () => new Response('{}'), tmp, ...over })

  it('lokal: ruft whisper mit Argumentliste, liest den Text, löscht Ton und Transkript', async () => {
    let seen: { cmd: string; args: string[]; audio: number } | null = null
    const exec: Exec = async (cmd, args) => {
      seen = { cmd, args, audio: readFileSync(args[0]).length }
      writeFileSync(join(args[args.indexOf('--output_dir') + 1], 'diktat.txt'), '  Bitte die Mieterliste\nprüfen. ')
    }
    const r = await transcribeVoice(wav(1), deps({ exec }))
    expect(r).toEqual({ text: 'Bitte die Mieterliste prüfen.' })
    expect(seen!.cmd).toBe('whisper')
    expect(seen!.args).toContain('--language')
    expect(seen!.args[seen!.args.indexOf('--language') + 1]).toBe('de')
    expect(seen!.audio).toBe(44 + 32000)
    expect(leftovers(tmp)).toEqual([])
  })

  it('löscht den Temp-Ordner auch, wenn Whisper scheitert oder fehlt', async () => {
    const fail: Exec = async () => {
      throw Object.assign(new Error('boom'), { code: 1 })
    }
    expect(await transcribeVoice(wav(1), deps({ exec: fail }))).toEqual({ error: expect.stringMatching(/Whisper konnte/) })
    expect(leftovers(tmp)).toEqual([])
    const missing: Exec = async () => {
      throw Object.assign(new Error('nope'), { code: 'ENOENT' })
    }
    expect(await transcribeVoice(wav(1), deps({ exec: missing }))).toEqual({ error: MISSING_WHISPER, action: 'connections' })
    expect(leftovers(tmp)).toEqual([])
    const empty: Exec = async (_c, args) => writeFileSync(join(args[args.indexOf('--output_dir') + 1], 'x.txt'), '   ')
    expect(await transcribeVoice(wav(1), deps({ exec: empty }))).toEqual({ error: expect.stringMatching(/keine Sprache erkannt/) })
    expect(leftovers(tmp)).toEqual([])
  })

  it('ohne jeden Weg: Meldung mit Sprung zu Verbindungen, nichts auf der Platte', async () => {
    expect(await transcribeVoice(wav(1), deps({ have: { whisper: false, openaiKey: false } }))).toEqual({ error: MISSING_ANY, action: 'connections' })
    expect(await transcribeVoice(wav(0.1), deps())).toEqual({ error: expect.stringMatching(/zu kurz/) })
    expect(leftovers(tmp)).toEqual([])
  })

  it('OpenAI: richtiger Endpunkt, Schlüssel nur im Kopf, Sprache Deutsch, Fehler ohne Schlüssel im Text', async () => {
    let call: { url: string; auth: string; form: FormData } | null = null
    const fetch = async (url: string, init: RequestInit): Promise<Response> => {
      call = { url, auth: (init.headers as Record<string, string>).Authorization, form: init.body as FormData }
      return new Response(JSON.stringify({ text: 'Hallo Welt' }), { status: 200 })
    }
    const d = deps({ have: { whisper: false, openaiKey: true }, key: () => 'sk-geheim', fetch })
    expect(await transcribeVoice(wav(1), d)).toEqual({ text: 'Hallo Welt' })
    expect(call!.url).toBe('https://api.openai.com/v1/audio/transcriptions')
    expect(call!.auth).toBe('Bearer sk-geheim')
    expect(call!.form.get('model')).toBe('gpt-transcribe')
    expect(call!.form.getAll('languages[]')).toEqual(['de'])
    expect(call!.form.get('language')).toBeNull()
    expect(leftovers(tmp)).toEqual([])

    const bad = deps({ have: { whisper: false, openaiKey: true }, key: () => 'sk-geheim', fetch: async () => new Response('nein', { status: 401 }) })
    const r = await transcribeVoice(wav(1), bad)
    expect(r).toEqual({ error: expect.stringMatching(/abgelehnt/), action: 'connections' })
    expect(JSON.stringify(r)).not.toContain('sk-geheim')
    const offline = deps({ have: { whisper: false, openaiKey: true }, key: () => 'sk-geheim', fetch: async () => Promise.reject(new Error('ENOTFOUND sk-geheim')) })
    const o = await transcribeVoice(wav(1), offline)
    expect(o).toEqual({ error: expect.stringMatching(/nicht erreichbar/) })
    expect(JSON.stringify(o)).not.toContain('sk-geheim')
  })

  it('ältere Modelle bekommen „language“ statt „languages[]“', () => {
    const f = openaiForm(wav(1), { ...VOICE_DEFAULTS, openaiModel: 'whisper-1' })
    expect(f.get('language')).toBe('de')
    expect(f.getAll('languages[]')).toEqual([])
  })

  it('Fehlertexte sagen, was zu tun ist', () => {
    expect(openaiError(429).message).toMatch(/später/)
    expect(openaiError(404)).toMatchObject({ action: 'connections' })
    expect(openaiError(500).message).toMatch(/Fehler 500/)
    expect(whisperArgs('/t/a.wav', '/t', 'de', 'medium')).toEqual(['/t/a.wav', '--output_format', 'txt', '--output_dir', '/t', '--language', 'de', '--task', 'transcribe', '--model', 'medium', '--fp16', 'False'])
    // Ohne eigene Wahl: small statt des langsamen Standards (turbo).
    expect(whisperArgs('/t/a.wav', '/t', 'de')).toContain('small')
  })
})

describe('Mikrofon-Rechte', () => {
  const base = { permission: 'media', mediaTypes: ['audio'], requestingUrl: 'file:///app/out/renderer/index.html', appWindow: true, devOrigin: null }
  it('erlaubt das Mikrofon nur der eigenen Oberfläche', () => {
    expect(micAllowed(base)).toBe(true)
    expect(micAllowed({ ...base, requestingUrl: 'http://localhost:5173/', devOrigin: 'http://localhost:5173' })).toBe(true)
  })
  it('nie für die Claude-Seite, andere Adressen, Webviews oder die Kamera', () => {
    expect(micAllowed({ ...base, requestingUrl: 'https://claude.ai/chat/1' })).toBe(false)
    expect(micAllowed({ ...base, appWindow: false })).toBe(false)
    expect(micAllowed({ ...base, mediaTypes: ['audio', 'video'] })).toBe(false)
    expect(micAllowed({ ...base, mediaTypes: [] })).toBe(false)
    expect(micAllowed({ ...base, requestingUrl: 'http://localhost:9999/', devOrigin: 'http://localhost:5173' })).toBe(false)
    expect(micAllowed({ ...base, requestingUrl: 'http://evil.example/', devOrigin: null })).toBe(false)
    expect(micAllowed({ ...base, permission: 'geolocation' })).toBe(false)
  })
  it('andere Rechte bleiben beim bisherigen Standard', () => {
    expect(permissionDecision({ ...base, permission: 'clipboard-sanitized-write', appWindow: false, requestingUrl: 'https://claude.ai/' })).toBe(true)
    expect(permissionDecision({ ...base, appWindow: false, requestingUrl: 'https://claude.ai/' })).toBe(false)
  })
  it('sagt, wo man den Zugriff wieder einschaltet', () => {
    expect(accessHint('darwin')).toMatch(/Systemeinstellungen.*Datenschutz & Sicherheit.*Mikrofon/)
    expect(accessHint('win32')).toMatch(/Windows-Einstellungen/)
  })
})
