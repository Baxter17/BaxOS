import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { GERAEUSCH_MAX_SEK, KLANG_REF, alignmentMatches, buildZeitplan, cardsOf, narration, stageSize, type Alignment, type Drehbuch, type VoSeg, type Zeitplan } from '../shared/video'
import { videoDauer } from '../shared/artDirector'
import { alphaDecoder, clipInfoAus, type ClipInfo } from '../shared/clipInfo'
import { bpmAusText, musikVersatz, nominellesRaster, RASTER_ENDE, RASTER_TOLERANZ, taktAus, TAKT_MAX_SEK, TAKT_RATE, TAKT_SICHER, type Takt } from '../shared/takt'

/*
 * VIDEO: Render eines Drehbuchs. Ablauf: Erzähler (ElevenLabs, Zeitstempel je Zeichen) → Zeitplan →
 * Clips in Einzelbilder → Ton mischen → jedes Bild in einem unsichtbaren Fenster abfilmen und an ffmpeg geben.
 * ffmpeg kommt aus Thomas' Brag-Werkzeugen (~/.brag-tools) oder aus dem PATH. Kein Paket in BaxOS nötig.
 */

/** Bildrate des fertigen Videos: 60 für flüssige Bewegung. Clips werden mit CLIP_FPS zerlegt (60-fps-Clips mit FPS). */
export const FPS = 60
export const CLIP_FPS = 30
export const DEFAULT_VOICE = 'JBFqnCBsd6RMkjVDRZzb'
export const ELEVEN_MODEL = 'eleven_multilingual_v2'

type Exists = (p: string) => boolean

const isFile: Exists = (p) => {
  try {
    return statSync(p).isFile()
  } catch {
    return false
  }
}

/** Sucht ffmpeg: eingestellter Pfad (auch mit Anführungszeichen aus „Als Pfad kopieren“), ~/.brag-tools (ffmpeg-static), dann der PATH. */
export function findFfmpeg(o: { home: string; configured?: string; path?: string; platform?: NodeJS.Platform; exists?: Exists }): string | null {
  const ex = o.exists ?? isFile
  const exe = (o.platform ?? process.platform) === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'
  const cands = [
    (o.configured ?? '').trim().replace(/^"(.*)"$/, '$1'),
    join(o.home, '.brag-tools', 'node_modules', 'ffmpeg-static', exe),
    ...(o.path ?? '').split(delimiter).filter(Boolean).map((d) => join(d, exe))
  ].filter(Boolean)
  return cands.find((c) => ex(c)) ?? null
}

type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown>; text(): Promise<string> }>

/** ElevenLabs mit Zeitstempeln. Der Schlüssel geht nur an api.elevenlabs.io. */
export async function elevenTts(text: string, voice: string, key: string, fetch: Fetch): Promise<{ audio: Buffer; alignment: Alignment }> {
  if (!/^[A-Za-z0-9]{10,40}$/.test(voice)) throw new Error('Die Stimmen-ID ist ungültig.')
  const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voice}/with-timestamps?output_format=mp3_44100_128`, {
    method: 'POST',
    headers: { 'xi-api-key': key, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ text, model_id: ELEVEN_MODEL, voice_settings: { stability: 0.5, similarity_boost: 0.75 } })
  })
  if (!res.ok) {
    let detail = ''
    try {
      detail = (await res.text()).slice(0, 300)
    } catch {
      /* leer */
    }
    if (res.status === 401) throw new Error('ElevenLabs lehnt den Schlüssel ab. Prüf ihn unter Verbindungen, Video.')
    if (res.status === 402 || /quota|credits/i.test(detail)) throw new Error('Das ElevenLabs-Kontingent ist aufgebraucht.')
    if (res.status === 404 || /voice/i.test(detail)) throw new Error('ElevenLabs kennt diese Stimme nicht oder sie ist im Tarif gesperrt. Nimm eine Standardstimme.')
    if (res.status === 429) throw new Error('ElevenLabs bremst gerade. Versuch es in einer Minute noch einmal.')
    throw new Error(`ElevenLabs antwortet mit ${res.status}.`)
  }
  const j = (await res.json()) as { audio_base64?: string; alignment?: Alignment }
  if (!j.audio_base64 || !j.alignment?.characters?.length) throw new Error('ElevenLabs lieferte keinen Ton.')
  return { audio: Buffer.from(j.audio_base64, 'base64'), alignment: j.alignment }
}

/** Tempo der eingebauten ruhigen Musik: eine Zupfnote alle 0,5 s ab 0, ein Akkord alle 2 s. */
export const RUHIG_BPM = 120

/**
 * Ruhige Musik, nach dem Ton der Brag-Reels von Thomas: weiche Pad-Akkorde (je Takt 2 s), leise Zupfnoten,
 * am Ende ausgeblendet. 48 kHz Stereo, 16 Bit. Immer gleich (fester Zufall).
 */
export function synthMusic(dur: number): Buffer {
  const SR = 48000, N = Math.round(SR * dur)
  const L = new Float32Array(N), R = new Float32Array(N)
  const mtof = (m: number): number => 440 * Math.pow(2, (m - 69) / 12)
  const pan = (p: number): [number, number] => [Math.cos(((p + 1) * Math.PI) / 4), Math.sin(((p + 1) * Math.PI) / 4)]
  const add = (i: number, l: number, r: number): void => {
    if (i >= 0 && i < N) {
      L[i] += l
      R[i] += r
    }
  }
  const CH = [[52, 59, 62, 64, 67], [48, 60, 64, 67, 71], [43, 55, 59, 62, 67], [50, 57, 62, 66, 69]]
  let seed = 7
  const rnd = (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647)
  for (let bar = 0; bar * 2 < dur; bar++) {
    const t0 = bar * 2 - 0.05, t1 = bar * 2 + 2.15
    for (const m of CH[bar % 4]) {
      for (const [det, side] of [[-0.1, -0.55], [0.1, 0.55]]) {
        const f = mtof(m) * Math.pow(2, det / 12), [pl, pr] = pan(side)
        let ph = rnd(), lp = 0
        for (let i = Math.max(0, Math.floor(t0 * SR)); i < Math.min(N, Math.floor(t1 * SR)); i++) {
          const t = i / SR, a = Math.min(1, (t - t0) / 0.2) * Math.min(1, (t1 - t) / 0.25)
          ph += f / SR
          ph -= Math.floor(ph)
          lp += 0.04 * (2 * ph - 1 - lp)
          const v = lp * a * 0.03
          add(i, v * pl, v * pr)
        }
      }
    }
  }
  for (let s = 0; s * 0.5 < dur - 1.5; s++) {
    const t = s * 0.5, notes = CH[Math.floor(t / 2) % 4], f = mtof(notes[1 + (s % 4)] + 12), i0 = Math.floor(t * SR), [pl, pr] = pan(((s % 5) - 2) * 0.3)
    for (let k = 0; k < 0.3 * SR; k++) {
      const tt = k / SR, env = Math.min(1, tt / 0.003) * Math.exp(-tt * 15)
      const v = Math.sin(2 * Math.PI * f * tt) * env * 0.035
      add(i0 + k, v * pl, v * pr)
    }
  }
  let pk = 0
  for (let i = 0; i < N; i++) pk = Math.max(pk, Math.abs(L[i]), Math.abs(R[i]))
  const g = 0.9 / (pk || 1), buf = Buffer.alloc(44 + N * 4)
  buf.write('RIFF', 0)
  buf.writeUInt32LE(36 + N * 4, 4)
  buf.write('WAVEfmt ', 8)
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20)
  buf.writeUInt16LE(2, 22)
  buf.writeUInt32LE(SR, 24)
  buf.writeUInt32LE(SR * 4, 28)
  buf.writeUInt16LE(4, 32)
  buf.writeUInt16LE(16, 34)
  buf.write('data', 36)
  buf.writeUInt32LE(N * 4, 40)
  for (let i = 0; i < N; i++) {
    const fade = Math.min(1, (dur - i / SR) / 1.2, (i / SR) / 0.3)
    buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, L[i] * g * fade)) * 32767), 44 + i * 4)
    buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, R[i] * g * fade)) * 32767), 46 + i * 4)
  }
  return buf
}

/** Umgebung für ffmpeg: nur das Nötigste, keine Schlüssel. */
export function ffmpegEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const keep = ['PATH', 'Path', 'SystemRoot', 'SYSTEMROOT', 'TEMP', 'TMP', 'TMPDIR', 'HOME', 'USERPROFILE', 'LANG']
  return Object.fromEntries(keep.filter((k) => env[k] !== undefined).map((k) => [k, env[k]]))
}

/** Ausgabe von „ffmpeg -i datei“ (Formatangaben); ffmpeg endet dabei mit Fehler, weil keine Ausgabe genannt ist. */
export function ffmpegInfo(ffmpeg: string, datei: string, timeoutMs = 20_000): Promise<string> {
  return new Promise((resolve) => {
    const p = spawn(ffmpeg, ['-hide_banner', '-nostdin', '-i', datei], { windowsHide: true, env: ffmpegEnv(), stdio: ['ignore', 'ignore', 'pipe'] })
    let out = ''
    const timer = setTimeout(() => p.kill(), timeoutMs)
    p.stderr!.on('data', (d: Buffer) => (out = (out + d.toString()).slice(0, 20000)))
    p.on('error', () => { clearTimeout(timer); resolve('') })
    p.on('close', () => { clearTimeout(timer); resolve(out) })
  })
}

/**
 * Takt einer Musikdatei messen: ffmpeg liefert Mono-Samples (TAKT_RATE, höchstens TAKT_MAX_SEK), takt.ts findet Tempo
 * und Schläge. hint: erwartete BPM (aus der Beschreibung). null, wenn ffmpeg die Datei nicht lesen kann oder nichts pulsiert.
 */
export function taktMessen(ffmpeg: string, datei: string, hint: number | null = null, timeoutMs = 60_000): Promise<Takt | null> {
  return new Promise((resolve) => {
    const max = TAKT_RATE * TAKT_MAX_SEK * 4
    const p = spawn(ffmpeg, ['-hide_banner', '-nostdin', '-loglevel', 'error', '-i', datei, '-t', String(TAKT_MAX_SEK), '-vn', '-ac', '1', '-ar', String(TAKT_RATE), '-f', 'f32le', '-'], { windowsHide: true, env: ffmpegEnv(), stdio: ['ignore', 'pipe', 'ignore'] })
    const teile: Buffer[] = []
    let laenge = 0
    const timer = setTimeout(() => p.kill(), timeoutMs)
    p.stdout!.on('data', (d: Buffer) => {
      if (laenge >= max) return
      teile.push(d)
      laenge += d.length
    })
    p.on('error', () => {
      clearTimeout(timer)
      resolve(null)
    })
    p.on('close', (code) => {
      clearTimeout(timer)
      if (code !== 0 || laenge < 4) return resolve(null)
      const buf = Buffer.concat(teile).subarray(0, Math.min(laenge, max) - (Math.min(laenge, max) % 4))
      // Eigene Kopie: Float32Array braucht eine durch 4 teilbare Startadresse.
      const s = new Float32Array(buf.length / 4)
      for (let i = 0; i < s.length; i++) s[i] = buf.readFloatLE(i * 4)
      try {
        resolve(taktAus(s, TAKT_RATE, hint))
      } catch {
        resolve(null)
      }
    })
  })
}

/** ffmpeg ohne Shell und ohne stdin ausführen, mit Zeitlimit. Fehlertext kommt gekürzt zurück. */
export function runFfmpeg(ffmpeg: string, args: string[], timeoutMs = 10 * 60_000): Promise<void> {
  return new Promise((resolve, reject) => {
    const p = spawn(ffmpeg, ['-hide_banner', '-nostdin', '-loglevel', 'error', '-y', ...args], { windowsHide: true, env: ffmpegEnv(), stdio: ['ignore', 'ignore', 'pipe'] })
    let err = ''
    const timer = setTimeout(() => {
      p.kill()
      reject(new Error('ffmpeg brauchte zu lange und wurde beendet.'))
    }, timeoutMs)
    p.stderr!.on('data', (d: Buffer) => (err = (err + d.toString()).slice(-2000)))
    p.on('error', (e) => {
      clearTimeout(timer)
      reject(new Error(`ffmpeg ließ sich nicht starten: ${e.message}`))
    })
    p.on('close', (code) => {
      clearTimeout(timer)
      if (code === 0) resolve()
      else reject(new Error(`ffmpeg Fehler ${code}: ${err.trim().slice(-400)}`))
    })
  })
}

/**
 * Argumente für die Tonspur: Erzähler in Abschnitten je Szene an ihre Videozeit gelegt (rückt nach, wenn eine
 * Szene länger stehen muss), Musik leise darunter, auf −14 LUFS.
 * musicLoop: Stück in Schleife (wenn es kürzer als das Video ist). musicNorm: fremdes oder erzeugtes Stück, erst auf
 * feste Lautheit bringen (ohne Angabe wie musicLoop, so wie früher bei Openverse).
 * sfx.len: so lange läuft das Geräusch höchstens (Sekunden, Standard 3).
 */
export function mixArgs(o: { vo?: string; segs?: VoSeg[]; music?: string; musicLoop?: boolean; musicNorm?: boolean; musicStart?: number; sfx?: { file: string; at: number; len?: number }[]; dauer: number; voOffset: number; out: string }): string[] {
  const d = o.dauer.toFixed(3)
  if (!o.vo && !o.music && !o.sfx?.length) return ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', d, '-c:a', 'pcm_s16le', o.out]
  const ins: string[] = []
  const parts: string[] = []
  const labels: string[] = []
  let n = 0
  if (o.vo) {
    // Jeder Abschnitt als eigene Eingabe (-ss/-t): kein asplit, das bei leeren Abschnitten hängen bleibt.
    const segs = o.segs?.length ? o.segs : [{ from: 0, to: 1e6, at: o.voOffset }]
    segs.forEach((g, k) => {
      ins.push('-ss', g.from.toFixed(3), ...(g.to >= 1e5 ? [] : ['-t', Math.max(0.05, g.to - g.from).toFixed(3)]), '-i', o.vo!)
      const ms = Math.round(g.at * 1000)
      parts.push(`[${n}:a]aformat=sample_rates=48000:channel_layouts=stereo,adelay=${ms}|${ms}[v${k}]`)
      labels.push(`[v${k}]`)
      n++
    })
  }
  if (o.music) {
    // Fremde und erzeugte Stücke laufen in Schleife, falls kürzer, und werden am Ende ausgeblendet.
    // musicStart: so weit vorgespult, dass die Schläge der Musik auf den Schnitten liegen (Beat-Sync).
    const start = o.musicStart && o.musicStart > 0 ? ['-ss', o.musicStart.toFixed(3)] : []
    ins.push(...(o.musicLoop ? ['-stream_loop', '-1'] : []), ...start, '-i', o.music)
    const fade = Math.max(0, o.dauer - 1.2).toFixed(3)
    // Fremde Stücke sind oft sehr laut gemastert: erst auf feste Lautheit bringen, mit Erzähler deutlich darunter
    // (etwa 10 dB unter der Stimme), dann ausblenden. Die eingebaute Musik ist schon leise genug.
    const fremd = o.musicNorm ?? !!o.musicLoop
    const norm = fremd ? `loudnorm=I=${o.vo ? -30 : -17}:TP=-3:LRA=11,aresample=48000,` : ''
    parts.push(`[${n}:a]aformat=sample_rates=48000:channel_layouts=stereo,atrim=0:${d},${norm}afade=t=out:st=${fade}:d=1.2,volume=${fremd ? '1' : o.vo ? '0.22' : '0.85'}[m]`)
    labels.push('[m]')
    n++
  }
  ;(o.sfx ?? []).forEach((g, k) => {
    // Geräusch zum Szenenbeginn, höchstens len (Standard 3 s), leicht unter der Stimme.
    const ms = Math.max(0, Math.round(g.at * 1000))
    const len = Math.max(0.5, g.len ?? 3)
    ins.push('-i', g.file)
    // Geräusche dezent: leise und mit Begrenzer, damit ein lauter Whoosh nicht über alles knallt.
    parts.push(`[${n}:a]aformat=sample_rates=48000:channel_layouts=stereo,atrim=0:${+len.toFixed(3)},afade=t=out:st=${+Math.max(0, len - 0.4).toFixed(3)}:d=0.4,volume=0.5,alimiter=limit=0.25:level=false,adelay=${ms}|${ms}[g${k}]`)
    labels.push(`[g${k}]`)
    n++
  })
  const head = labels.length > 1 ? `${labels.join('')}amix=inputs=${labels.length}:duration=longest:normalize=0,` : labels[0]
  parts.push(`${head}apad,atrim=0:${d},loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000[a]`)
  return [...ins, '-filter_complex', parts.join(';'), '-map', '[a]', '-ac', '2', '-c:a', 'pcm_s16le', '-t', d, o.out]
}

/** Läuft ein Stück kürzer als das Video? Länge unbekannt (Datei unlesbar): lieber in Schleife. */
export async function brauchtSchleife(ffmpeg: string, datei: string, dauer: number, start = 0): Promise<boolean> {
  const len = videoDauer(await ffmpegInfo(ffmpeg, datei))
  return len === null || len - start < dauer
}

/** Endkodierung wie im Brag-Master: H.264 High, CRF 16, BT.709, AAC 256 kbit/s, Faststart. Bilder kommen roh (BGRA) über stdin. */
export function encodeArgs(o: { w: number; h: number; audio: string; dauer: number; out: string }): string[] {
  return [
    '-f', 'rawvideo', '-pix_fmt', 'bgra', '-s', `${o.w}x${o.h}`, '-framerate', String(FPS), '-i', '-',
    '-i', o.audio,
    '-filter_complex', '[0:v]scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,setsar=1[v]',
    '-map', '[v]', '-map', '1:a',
    '-c:v', 'libx264', '-profile:v', 'high', '-level:v', '5.1', '-preset', 'medium', '-crf', '16', '-r', String(FPS), '-g', String(FPS * 2),
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
    '-c:a', 'aac', '-b:a', '256k', '-ac', '2', '-t', o.dauer.toFixed(3), '-movflags', '+faststart', '-tag:v', 'avc1', o.out
  ]
}

export interface SceneAsset {
  /** Freie Szene: Karten-ID → Bild-URL. */
  map?: Record<string, string>
  /** 3D-Modelle: Karten-ID → Adresse der GLB-Datei. */
  glbs?: Record<string, string>
  src?: string
  /** Mehrere Screens einer screen-Szene. */
  srcs?: string[]
  frames?: string[]
  fps?: number
  /** Clip mit durchsichtigem Hintergrund: Einzelbilder als PNG, die Vorlage malt sie frei über die Szene. */
  alpha?: boolean
}

/**
 * ffmpeg-Aufruf zum Zerlegen eines Clips in Einzelbilder. Durchsichtige Clips als PNG mit Alpha (VP9 über libvpx
 * gelesen), undurchsichtige als JPG (klein). Clips mit 50 fps oder mehr in der Bildrate des Videos, sonst CLIP_FPS.
 */
export function clipAuszug(o: { datei: string; info: ClipInfo | null; voll: boolean; buehne: { w: number; h: number }; von: number; len: number; out: string }): { args: string[]; endung: 'png' | 'jpg'; fps: number; alpha: boolean } {
  const alpha = o.info?.alpha === true
  const fps = (o.info?.fps ?? 0) >= 50 ? FPS : CLIP_FPS
  const st = o.buehne
  // Vollbild: erst mittig auf das Seitenverhältnis des Videos zuschneiden (wie beim Zeichnen), dann auf
  // höchstens Bildbreite. Ein Querformat-Clip wird so nicht aus 1080 px Breite auf das Ganze hochgezogen.
  const vf = o.voll ? `fps=${fps},crop='min(iw,ih*${st.w}/${st.h})':'min(ih,iw*${st.h}/${st.w})',scale='min(${st.w},iw)':-2` : `fps=${fps},scale='min(900,iw)':-2`
  const endung = alpha ? 'png' : 'jpg'
  const ziel = join(o.out, `f%04d.${endung}`).replace(/%(?!04d)/g, '%%')
  const qualitaet = alpha ? ['-pix_fmt', 'rgba', '-compression_level', '3'] : ['-q:v', o.voll ? '2' : '3']
  return { args: ['-ss', String(o.von), ...alphaDecoder(o.info), '-i', o.datei, '-t', o.len.toFixed(3), '-vf', vf, ...qualitaet, ziel], endung, fps, alpha }
}

export interface RenderPlan {
  w: number
  h: number
  dauer: number
  szenen: Drehbuch['szenen']
  zeit: Zeitplan
  assets: (SceneAsset | null)[]
  /** Stil aus dem Video-Editor (Ringe, Leuchten, Körnung, Motion, Darstellung). */
  stil?: Drehbuch['stil']
  /**
   * Takt für freie Szenen (api.takt): Schläge in Videozeit. gemessen = aus der Musik dieses Renders, sonst ein Raster
   * aus dem Tempo der Musikbeschreibung (Probebilder ohne Ton).
   */
  takt?: {
    schlaege: number[]
    bpm: number
    periode: number
    gemessen: boolean
    /** Beat-Sync im Render: Schnitte genau auf einem Schlag, Schnitte gesamt, Musik vorgespult (s), verschobene Schnitte. */
    aufSchlag?: number
    schnitte?: number
    versatz?: number
    verschoben?: number
  }
}

export interface KlangDeps {
  /** MP3 eines gewählten Klangs (klang:<id>), sonst null. */
  datei: (id: string) => string | null
  /** Erzeugt Musik oder Geräusch auf dem Markenklang, aus dem Zwischenspeicher, wenn schon einmal erzeugt. null = kein Schlüssel. */
  erzeugen: ((art: 'musik' | 'geraeusch', beschreibung: string, dauer: number) => Promise<string>) | null
}

export interface PrepareDeps {
  ffmpeg: string
  dir: string
  drehbuch: Drehbuch
  /** Dateipfad zu einer Karten-ID oder ein Fehlersatz. */
  cardFile: (id: string, kind: 'image' | 'video' | 'model') => string | { error: string }
  /** Erzähler; null = ohne Erzähler (Zeiten geschätzt). */
  tts: ((text: string) => Promise<{ audio: Buffer; alignment: Alignment }>) | null
  /** Stück von Openverse laden (Datei im Zwischenspeicher) mit Namensnennung. Nur noch für alte Drehbücher. */
  audio?: (id: string) => Promise<{ file: string; credit: string }>
  /** Erzeugte Klänge (ElevenLabs): gewählte Datei zu einer ID und Erzeugen beim Render (null = kein Schlüssel). */
  klang?: KlangDeps
  /** Ablage für Erzählerspuren (Text + Stimme), damit ein Neuversuch nicht neu bezahlt wird. */
  voCache?: { dir: string; key: string }
  toUrl: (file: string) => string
  progress?: (text: string) => void
  /** Probebilder: ohne Ton (kein Mischen, keine Musik, keine Geräusche). */
  ohneTon?: boolean
}

/** Alles vor dem Abfilmen: Ton, Zeitplan, Clip-Bilder, Plan für die Vorlage. */
export async function prepareRender(d: PrepareDeps): Promise<{ plan: RenderPlan; audio: string; warnings: string[]; credits: string[] }> {
  mkdirSync(d.dir, { recursive: true })
  const warnings: string[] = []
  const db = d.drehbuch
  // Karten zuerst prüfen, bevor Geld für den Erzähler ausgegeben wird.
  const files = new Map<number, string[]>()
  const byId = new Map<number, { id: string; kind: string; f: string }[]>()
  const missing: string[] = []
  for (const c of cardsOf(db)) {
    const f = d.cardFile(c.id, c.kind)
    if (typeof f === 'string') {
      files.set(c.szene, [...(files.get(c.szene) ?? []), f])
      byId.set(c.szene, [...(byId.get(c.szene) ?? []), { id: c.id, kind: c.kind, f }])
    } else missing.push(`Szene ${c.szene + 1}: ${f.error}`)
  }
  if (missing.length) throw new Error(missing.join(' '))
  let alignment: Alignment | null = null
  let vo: string | undefined
  const { text } = narration(db)
  if (d.tts && text && db.erzaehler !== false) {
    vo = join(d.dir, 'vo.mp3')
    const h = d.voCache ? createHash('sha256').update(`${d.voCache.key}\n${text}`).digest('hex').slice(0, 24) : ''
    const cached = d.voCache ? { mp3: join(d.voCache.dir, `${h}.mp3`), json: join(d.voCache.dir, `${h}.json`) } : null
    if (cached && existsSync(cached.mp3) && existsSync(cached.json)) {
      copyFileSync(cached.mp3, vo)
      alignment = JSON.parse(readFileSync(cached.json, 'utf8')) as Alignment
    } else {
      d.progress?.('Erzähler spricht ein')
      const r = await d.tts(text)
      writeFileSync(vo, r.audio)
      alignment = r.alignment
      if (cached) {
        mkdirSync(d.voCache!.dir, { recursive: true })
        writeFileSync(cached.mp3, r.audio)
        writeFileSync(cached.json, JSON.stringify(r.alignment))
      }
    }
    if (!alignmentMatches(alignment, text)) {
      warnings.push('Die Zeitstempel von ElevenLabs passten nicht zum Text. Szenen und Untertitel sind geschätzt.')
      alignment = null
    }
  } else if (text && db.erzaehler !== false) warnings.push('Ohne Erzähler gerendert: Für ElevenLabs fehlt der Schlüssel. Szenenlängen sind geschätzt.')
  let zeit = buildZeitplan(db, alignment)
  let music: string | undefined
  const credits: string[] = []
  const loadAudio = async (ref: string): Promise<string> => {
    if (!d.audio) throw new Error('Openverse ist hier nicht verfügbar.')
    const r = await d.audio(ref.slice('openverse:'.length))
    if (!credits.includes(r.credit)) credits.push(r.credit)
    return r.file
  }
  const fehler = (e: unknown): string => (e instanceof Error ? e.message : String(e))
  // eingebaut: die ruhige Musik aus synthMusic (auch als Rückfall), mit festem Raster für den Beat-Sync.
  let eingebaut = false
  const ruhig = (): string => {
    const f = join(d.dir, 'music.wav')
    writeFileSync(f, synthMusic(zeit.dauer + 0.5))
    eingebaut = true
    return f
  }
  // fremd: Openverse, gewählter oder erzeugter Klang. Diese Stücke werden auf feste Lautheit gebracht.
  let fremd = false
  if (d.ohneTon || db.musik === 'keine') {
    /* Probebilder brauchen keinen Ton, „keine“ heißt ohne Musik. */
  } else if (db.musik === 'ruhig') {
    music = ruhig()
  } else if (db.musik.startsWith('openverse:')) {
    d.progress?.('Musik wird geladen')
    music = await loadAudio(db.musik)
    fremd = true
  } else if (db.musik.startsWith('klang:')) {
    const f = d.klang?.datei(KLANG_REF.exec(db.musik)?.[1] ?? '') ?? null
    if (f) {
      music = f
      fremd = true
    } else {
      warnings.push('Die gewählte Musik fehlt in der Ablage. Gerendert mit der ruhigen Musik.')
      music = ruhig()
    }
  } else if (db.musik === 'beschreibung') {
    if (!d.klang?.erzeugen) {
      warnings.push('Ohne ElevenLabs-Schlüssel keine erzeugte Musik. Gerendert mit der ruhigen Musik.')
      music = ruhig()
    } else {
      d.progress?.('Musik wird erzeugt')
      try {
        music = await d.klang.erzeugen('musik', db.musikBeschreibung ?? '', zeit.dauer)
        fremd = true
      } catch (e) {
        warnings.push(`Musik nicht erzeugt: ${fehler(e)} Gerendert mit der ruhigen Musik.`)
        music = ruhig()
      }
    }
  }
  // BEAT-SYNC: Schläge der Musik messen und die Schnitte darauf legen. Erzeugte und gewählte Stücke werden dazu höchstens
  // 1 s vorgespult, damit möglichst viele Schnitte schon auf einem Schlag liegen. Die eingebaute Musik hat ein festes
  // Raster (Zupfnote alle 0,5 s ab 0) und entsteht danach in der neuen Länge neu.
  let musicStart = 0
  let takt: RenderPlan['takt']
  if (music && !d.ohneTon) {
    let t: { schlaege: number[]; bpm: number; periode: number; laenge: number } | null = null
    if (eingebaut) t = { schlaege: nominellesRaster(RUHIG_BPM, zeit.dauer + 2), bpm: RUHIG_BPM, periode: 60 / RUHIG_BPM, laenge: Infinity }
    else {
      d.progress?.('Takt der Musik wird gemessen')
      const m = await taktMessen(d.ffmpeg, music, bpmAusText(db.musikBeschreibung))
      if (m && m.sicherheit >= TAKT_SICHER) t = m
      // Nur wenn wirklich Musik gemessen wurde (lang genug), sonst ist das kein Befund.
      else if (m) warnings.push('Takt: In der Musik ließ sich kein klarer Beat messen, die Schnitte bleiben, wo sie waren.')
    }
    if (t) {
      const vorher = zeit.szenen.map((x) => x.a)
      if (db.szenen.length > 1) {
        // Vorspulen nur so weit, dass die Musik danach noch bis zum (vielleicht auf den Schlag verlängerten) Ende reicht.
        const spielraum = t.laenge - zeit.dauer - RASTER_ENDE - RASTER_TOLERANZ.schlag
        musicStart = eingebaut ? 0 : musikVersatz(vorher.slice(1), t.schlaege, spielraum)
        zeit = buildZeitplan(db, alignment, t.schlaege.map((b) => Math.round((b - musicStart) * 1000) / 1000).filter((b) => b >= 0))
        if (eingebaut) music = ruhig()
      }
      const schlaege = t.schlaege.map((b) => Math.round((b - musicStart) * 1000) / 1000).filter((b) => b >= 0 && b <= zeit.dauer + 1e-6)
      const set = new Set(schlaege.map((b) => Math.round(b * 1000)))
      const aufSchlag = zeit.szenen.slice(1).filter((x) => set.has(Math.round(x.a * 1000))).length
      takt = { schlaege, bpm: Math.round(t.bpm * 10) / 10, periode: Math.round(t.periode * 10000) / 10000, gemessen: true, aufSchlag, schnitte: db.szenen.length - 1, versatz: musicStart, verschoben: zeit.szenen.filter((x, i) => Math.abs(x.a - vorher[i]) > 1e-6).length }
    }
  }
  // Ohne Ton (Probebilder) oder ohne Musik: Raster aus dem Tempo der Beschreibung, wenn es eines nennt. Mit Musik, deren
  // Takt sich nicht messen ließ, kein Raster: es läge neben den echten Schlägen.
  if (!takt && !(music && !d.ohneTon)) {
    const bpm = bpmAusText(db.musikBeschreibung)
    if (bpm) takt = { schlaege: nominellesRaster(bpm, zeit.dauer), bpm, periode: Math.round((60 / bpm) * 10000) / 10000, gemessen: false }
  }
  const sfx: { file: string; at: number; len?: number }[] = []
  let ohneSchluessel = false
  let erzeugtMeldung = false
  for (let i = 0; i < db.szenen.length && !d.ohneTon; i++) {
    const g = db.szenen[i].geraeusch
    if (!g) continue
    const at = zeit.szenen[i].a
    // Erzeugte Geräusche laufen so lange wie die Szene, höchstens GERAEUSCH_MAX_SEK.
    const len = Math.min(GERAEUSCH_MAX_SEK, Math.max(0.5, zeit.szenen[i].b - at))
    if (g.startsWith('openverse:')) sfx.push({ file: await loadAudio(g), at })
    else if (KLANG_REF.test(g)) {
      const f = d.klang?.datei(g.slice('klang:'.length)) ?? null
      if (f) sfx.push({ file: f, at, len })
      else warnings.push(`Szene ${i + 1}: Das gewählte Geräusch fehlt in der Ablage, ohne Geräusch gerendert.`)
    } else if (!d.klang?.erzeugen) ohneSchluessel = true
    else {
      if (!erzeugtMeldung) d.progress?.('Geräusche werden erzeugt')
      erzeugtMeldung = true
      try {
        sfx.push({ file: await d.klang.erzeugen('geraeusch', g, len), at, len })
      } catch (e) {
        warnings.push(`Szene ${i + 1}: Geräusch nicht erzeugt: ${fehler(e)}`)
      }
    }
  }
  if (ohneSchluessel) warnings.push('Ohne ElevenLabs-Schlüssel keine erzeugten Geräusche. Ohne sie gerendert.')
  // Erzeugte Stücke nur in Schleife, wenn sie kürzer als das Video sind (Länge unbekannt: lieber Schleife).
  let musicLoop = false
  if (music && fremd) {
    if (db.musik.startsWith('openverse:')) musicLoop = true
    else musicLoop = await brauchtSchleife(d.ffmpeg, music, zeit.dauer, musicStart)
  }
  const audio = join(d.dir, 'mix.wav')
  if (!d.ohneTon) d.progress?.('Ton wird gemischt')
  if (!d.ohneTon) await runFfmpeg(d.ffmpeg, mixArgs({ vo, segs: alignment ? zeit.voSegs : undefined, music, musicLoop, musicNorm: fremd, musicStart, sfx, dauer: zeit.dauer, voOffset: zeit.voOffset, out: audio }))
  const assets: (SceneAsset | null)[] = []
  for (let i = 0; i < db.szenen.length; i++) {
    const s = db.szenen[i]
    const fs = files.get(i)
    const f = fs?.[0]
    if (!f) {
      assets.push(null)
      continue
    }
    if (s.typ === 'frei' || s.typ === 'modell') {
      const map: Record<string, string> = {}
      const glbs: Record<string, string> = {}
      for (const x of byId.get(i) ?? []) {
        // Modelle als Datei-Adresse; das Render-Fenster liefert sie über ein eigenes Schema aus.
        if (x.kind === 'model') glbs[x.id] = d.toUrl(x.f)
        else map[x.id] = d.toUrl(x.f)
      }
      assets.push({ map, glbs })
    } else if (s.typ === 'clip') {
      d.progress?.(`Clip für Szene ${i + 1} wird zerlegt`)
      const out = join(d.dir, `clip${i}`)
      mkdirSync(out, { recursive: true })
      const len = zeit.szenen[i].b - zeit.szenen[i].a + 0.3
      // Auf Rahmengröße (höchstens 900 px breit), damit die Vorlage nicht Gigabytes an Bildern hält. Im Vollbild volle Breite und bessere Qualität.
      const voll = s.vollbild === true
      // Durchsichtige Clips (WebM mit Alpha aus Blender) als PNG, sonst lägen sie auf Schwarz. 60-fps-Clips in 60 fps.
      const info = clipInfoAus(await ffmpegInfo(d.ffmpeg, f))
      const z = clipAuszug({ datei: f, info, voll, buehne: stageSize(db.format), von: s.von ?? 0, len, out })
      await runFfmpeg(d.ffmpeg, z.args)
      const frames = readdirSync(out).filter((x) => x.endsWith(`.${z.endung}`)).sort().map((x) => d.toUrl(join(out, x)))
      if (!frames.length) throw new Error(`Szene ${i + 1}: Aus dem Video ließen sich ab Sekunde ${s.von ?? 0} keine Bilder lesen.`)
      assets.push({ frames, fps: z.fps, ...(z.alpha ? { alpha: true } : {}) })
    } else if (s.typ === 'screen') assets.push({ src: d.toUrl(f), srcs: fs!.map((x) => d.toUrl(x)) })
    else assets.push({ src: d.toUrl(f) })
  }
  const { w, h } = stageSize(db.format)
  const plan: RenderPlan = { w, h, dauer: zeit.dauer, szenen: db.szenen, zeit, assets, ...(db.stil ? { stil: db.stil } : {}), ...(takt ? { takt } : {}) }
  writeFileSync(join(d.dir, 'plan.json'), JSON.stringify(plan, null, 2))
  return { plan, audio, warnings, credits }
}

/** Ein Bild der Vorlage: BGRA-Rohdaten in genau w×h. */
export interface FrameSource {
  frame(t: number): Promise<Buffer>
  close(): void
}

/** Filmt alle Bilder ab und kodiert sie mit dem Ton zur MP4. */
export async function encodeVideo(o: { ffmpeg: string; plan: RenderPlan; audio: string; out: string; source: FrameSource; progress?: (k: number) => void; signal?: { aborted: boolean } }): Promise<void> {
  const { w, h, dauer } = o.plan
  const n = Math.round(dauer * FPS)
  const p = spawn(o.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', ...encodeArgs({ w, h, audio: o.audio, dauer, out: o.out })], { windowsHide: true, env: ffmpegEnv(), stdio: ['pipe', 'ignore', 'pipe'] })
  let err = ''
  p.stderr!.on('data', (d: Buffer) => (err = (err + d.toString()).slice(-2000)))
  let exited = false
  const closed = new Promise<number | null>((resolve, reject) => {
    p.on('error', (e) => reject(new Error(`ffmpeg ließ sich nicht starten: ${e.message}`)))
    p.on('close', (code) => {
      exited = true
      resolve(code)
    })
  })
  closed.catch(() => undefined)
  p.stdin!.on('error', () => undefined)
  const early = (): Error => new Error(`ffmpeg hat vorzeitig aufgehört: ${err.trim().slice(-400) || 'ohne Meldung'}`)
  try {
    for (let f = 0; f < n; f++) {
      if (o.signal?.aborted) throw new Error('Abgebrochen.')
      const buf = await o.source.frame(f / FPS)
      if (buf.length !== w * h * 4) throw new Error(`Bild ${f} hat die falsche Größe (${buf.length} statt ${w * h * 4} Bytes).`)
      if (exited) throw early()
      if (!p.stdin!.write(buf)) await Promise.race([new Promise<void>((r) => p.stdin!.once('drain', () => r())), closed.then(() => undefined)])
      if (f % 15 === 0) o.progress?.(f / n)
    }
  } catch (e) {
    p.kill()
    throw e
  } finally {
    p.stdin!.end()
  }
  const code = await closed
  if (code !== 0) throw new Error(`ffmpeg Fehler ${code}: ${err.trim().slice(-400)}`)
}

/** Vorschaubild: ein eingeschwungenes Bild der ersten Szene nach dem Hook (oder Mitte). */
export function posterTime(plan: RenderPlan): number {
  const s = plan.zeit.szenen[1] ?? plan.zeit.szenen[0]
  return Math.min(plan.dauer - 0.1, s.a + Math.min(1.4, (s.b - s.a) * 0.6))
}

/** Bits der Bildnummer, die die Vorlage unten links als Marke malt (je 16 px schwarz oder weiß). */
export const MARK_BITS = 16
export const MARK_W = 16

/** Liest die Bildnummer aus der untersten Zeile eines BGRA-Bilds. */
export function readMark(buf: Buffer, w: number, h: number): number {
  let n = 0
  const row = (h - 1) * w * 4
  for (let b = 0; b < MARK_BITS; b++) {
    const x = b * MARK_W + MARK_W / 2
    if (buf[row + x * 4 + 1] > 128) n |= 1 << b
  }
  return n
}

/** Überschreibt die Markenzeile mit der Zeile darüber, damit sie im Video nicht zu sehen ist. */
export function hideMark(buf: Buffer, w: number, h: number): void {
  const len = MARK_BITS * MARK_W * 4
  buf.copy(buf, (h - 1) * w * 4, (h - 2) * w * 4, (h - 2) * w * 4 + len)
}

