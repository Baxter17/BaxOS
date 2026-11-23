import { audioChunks, clock, colorDiff, cutTimes, detectCuts, frameDiff, isSilent, NO_TRANSCRIPT_SETUP, pickFrames, probeTimes, sceneSpans, stripScenes, stripTimes, usableDuration, WATCH, type WatchCuts, type WatchUpload } from '../../shared/watch'
import { encodeWav } from './dictation'

/*
 * ZUSCHAUEN: Zerlegen im Renderer, ohne ffmpeg. <video> + Canvas für Schlüsselbilder und Bewegungsstreifen,
 * decodeAudioData und OfflineAudioContext für den Ton (16 kHz mono), Abschrift über die vorhandene
 * Spracherkennung (voice:transcribe) in Stücken unter 300 s. Das Main bittet per watch:split darum.
 */

type Progress = (text: string) => void

function once(el: EventTarget, ok: string, ms: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => done(new Error('Das Video antwortet nicht.')), ms)
    const onOk = (): void => done()
    const onErr = (): void => done(new Error('Das Video ließ sich nicht lesen.'))
    function done(err?: Error): void {
      clearTimeout(timer)
      el.removeEventListener(ok, onOk)
      el.removeEventListener('error', onErr)
      if (err) reject(err)
      else resolve()
    }
    el.addEventListener(ok, onOk)
    el.addEventListener('error', onErr)
  })
}

async function seek(v: HTMLVideoElement, t: number): Promise<void> {
  if (Math.abs(v.currentTime - t) < 0.001 && v.readyState >= 2) return
  const p = once(v, 'seeked', 15_000)
  v.currentTime = t
  await p
}

const jpeg = (c: HTMLCanvasElement): Promise<ArrayBuffer> =>
  new Promise((resolve, reject) => c.toBlob((b) => (b ? void b.arrayBuffer().then(resolve, reject) : reject(new Error('Bild ließ sich nicht speichern.'))), 'image/jpeg', WATCH.jpegQuality))

function canvas(w: number, h: number): { c: HTMLCanvasElement; g: CanvasRenderingContext2D } {
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(w))
  c.height = Math.max(1, Math.round(h))
  const g = c.getContext('2d', { willReadFrequently: true })
  if (!g) throw new Error('Kein Canvas verfügbar.')
  return { c, g }
}

/** Länge auch bei WebM aus MediaRecorder (dort steht zunächst Infinity). */
async function realDuration(v: HTMLVideoElement): Promise<number> {
  if (Number.isFinite(v.duration) && v.duration > 0) return v.duration
  const p = once(v, 'seeked', 30_000)
  v.currentTime = 1e7
  await p
  const d = v.duration
  return Number.isFinite(d) && d > 0 ? d : v.currentTime
}

/** Höchstens so große Videos bekommen eine Abschrift (decodeAudioData braucht die ganze Datei). */
export const AUDIO_MAX_BYTES = 400 * 1024 * 1024

/** Größe des Videos über einen Teilabruf von einem Byte (bax-asset kann Range). 0 = unbekannt. */
async function videoBytes(url: string): Promise<number> {
  try {
    const res = await fetch(url, { headers: { Range: 'bytes=0-0' } })
    const total = /\/(\d+)$/.exec(res.headers.get('content-range') ?? '')?.[1]
    void res.body?.cancel()
    return total ? Number(total) : Number(res.headers.get('content-length') ?? 0)
  } catch {
    return 0
  }
}

/** Ton als 16 kHz mono. null = kein Ton im Video. Die Datei kommt erst hier (einmal) in den Speicher. */
async function audio16k(url: string, seconds: number): Promise<Float32Array | null> {
  let decoded: AudioBuffer
  try {
    const res = await fetch(url)
    if (!res.ok) return null
    decoded = await new OfflineAudioContext(1, 1, WATCH.sampleRate).decodeAudioData(await res.arrayBuffer())
  } catch {
    return null
  }
  const length = Math.max(1, Math.ceil(Math.min(decoded.duration, seconds) * WATCH.sampleRate))
  const ctx = new OfflineAudioContext(1, length, WATCH.sampleRate)
  const src = ctx.createBufferSource()
  src.buffer = decoded
  src.connect(ctx.destination)
  src.start()
  const out = await ctx.startRendering()
  return out.getChannelData(0)
}

/** Abschrift über die Spracherkennung von BaxOS, Stück für Stück. */
async function transcribe(samples: Float32Array, progress: Progress): Promise<{ transcript: string; note?: string }> {
  const parts: string[] = []
  const chunks = audioChunks(samples.length)
  for (const [i, [a, b]] of chunks.entries()) {
    const block = samples.subarray(a, b)
    if (isSilent(block) || b - a < WATCH.sampleRate * 0.5) continue
    progress(`Ton wird abgeschrieben, Stück ${i + 1} von ${chunks.length}`)
    const r = await window.bax.transcribe(encodeWav(block, WATCH.sampleRate))
    if ('text' in r) parts.push(`[${clock(a / WATCH.sampleRate)}] ${r.text}`)
    // Kein Weg zur Spracherkennung eingerichtet: klar sagen, wo man ihn einrichtet.
    else if (r.action === 'connections') return { transcript: parts.join('\n'), note: parts.length ? `Abschrift unvollständig. ${NO_TRANSCRIPT_SETUP}` : NO_TRANSCRIPT_SETUP }
    else parts.push(`[${clock(a / WATCH.sampleRate)}] (nicht erkannt)`)
  }
  return { transcript: parts.join('\n'), note: parts.length ? undefined : 'Im Video wurde keine Sprache gefunden.' }
}

/** Schnittzählung: zieht das Video in kleinen Schritten durch und merkt sich nur die Bilddifferenzen. */
async function countCuts(v: HTMLVideoElement, duration: number, w: number, h: number, progress: Progress): Promise<WatchCuts> {
  const tiny = canvas(32, Math.max(1, (32 * h) / w))
  const probes: { t: number; diff: number }[] = []
  let prev: Uint8ClampedArray | null = null
  const times = cutTimes(duration)
  for (const [i, t] of times.entries()) {
    if (i % 25 === 0) progress(`Schnitte werden gezählt, ${Math.round((i / times.length) * 100)} %`)
    await seek(v, t)
    tiny.g.drawImage(v, 0, 0, tiny.c.width, tiny.c.height)
    const data = tiny.g.getImageData(0, 0, tiny.c.width, tiny.c.height).data
    probes.push({ t, diff: prev ? colorDiff(prev, data) : 0 })
    prev = data
  }
  return detectCuts(probes, duration)
}

/** Zerlegt das Video einer Karte in Schlüsselbilder, Bewegungsstreifen und Abschrift. */
export async function splitVideo(cardId: string, progress: Progress = () => {}): Promise<WatchUpload> {
  // Das Video kommt über bax-asset:// direkt aus dem Board-Ordner, gestreamt statt als ganze Bytes per IPC.
  // crossOrigin + CORS-Kopf des eigenen Fensters (assetProtocol.ts): der Canvas bleibt lesbar.
  const url = await window.bax.watchVideo(cardId)
  if (!url) throw new Error('Die Videodatei wurde nicht gefunden.')
  const v = document.createElement('video')
  v.crossOrigin = 'anonymous'
  v.muted = true
  v.playsInline = true
  v.preload = 'auto'
  try {
    const meta = once(v, 'loadedmetadata', 60_000)
    v.src = url
    await meta
    const duration = usableDuration(await realDuration(v))
    if (!duration) throw new Error('Die Länge des Videos ist unbekannt.')
    const w = v.videoWidth
    const h = v.videoHeight
    if (!w || !h) throw new Error('Das Video hat kein Bild.')

    // 1. Proben für Szenenwechsel: kleine Bilder vergleichen.
    const small = canvas(64, (64 * h) / w)
    const probes: { t: number; diff: number }[] = []
    let prev: Uint8ClampedArray | null = null
    const times = probeTimes(duration)
    for (const [i, t] of times.entries()) {
      if (i % 10 === 0) progress(`Szenen werden gesucht, ${Math.round((i / times.length) * 100)} %`)
      await seek(v, t)
      small.g.drawImage(v, 0, 0, small.c.width, small.c.height)
      const data = small.g.getImageData(0, 0, small.c.width, small.c.height).data
      probes.push({ t, diff: prev ? frameDiff(prev, data) : 0 })
      prev = data
    }

    // 1b. Schnitte: feine Proben (alle 0,2 s), nur Differenzwerte, keine Bilder. Winzige Bilder reichen dafür.
    const schnitte = await countCuts(v, duration, w, h, progress)

    // 2. Schlüsselbilder, 768 px breit (kleinere Videos in Originalgröße).
    const picks = pickFrames(probes, duration)
    const scale = Math.min(1, WATCH.width / w)
    const big = canvas(w * scale, h * scale)
    const frames: WatchUpload['frames'] = []
    for (const [i, p] of picks.entries()) {
      progress(`Schlüsselbild ${i + 1} von ${picks.length}`)
      await seek(v, p.t)
      big.g.drawImage(v, 0, 0, big.c.width, big.c.height)
      frames.push({ t: p.t, reason: p.reason, data: await jpeg(big.c) })
    }

    // 3. Bewegungsstreifen: je Szene 6 Bilder im Abstand 0,1 s nebeneinander in einem Bild.
    const spans = stripScenes(sceneSpans(picks, duration))
    const tw = Math.min(WATCH.stripTile, w)
    const th = (tw * h) / w
    // 4 px Lücke zwischen den Bildern (bleibt leer und wird im JPEG schwarz), damit die Grenzen klar sind.
    const gap = 4
    const strip = canvas(tw * WATCH.stripCount + gap * (WATCH.stripCount - 1), th)
    const strips: WatchUpload['strips'] = []
    for (const [i, s] of spans.entries()) {
      progress(`Bewegungsstreifen ${i + 1} von ${spans.length}`)
      const ts = stripTimes(s.von, s.bis)
      strip.g.clearRect(0, 0, strip.c.width, strip.c.height)
      for (const [k, t] of ts.entries()) {
        await seek(v, t)
        strip.g.drawImage(v, k * (tw + gap), 0, tw, strip.c.height)
      }
      strips.push({ von: s.von, bis: s.bis, times: ts, data: await jpeg(strip.c) })
    }

    // 4. Ton → Abschrift.
    progress('Ton wird gelesen')
    // Der Ton braucht die ganze Datei im Speicher: bei sehr großen Videos (bis 2 GB) lieber ohne Abschrift.
    const bytes = await videoBytes(url)
    const tooBig = bytes > AUDIO_MAX_BYTES
    const samples = tooBig ? null : await audio16k(url, duration)
    const t = samples ? await transcribe(samples, progress) : { transcript: '', note: tooBig ? `Keine Abschrift: Das Video ist größer als ${AUDIO_MAX_BYTES / 1024 / 1024} MB, der Ton ließe sich nur ganz im Speicher lesen.` : 'Das Video hat keinen Ton.' }
    return { duration, width: w, height: h, frames, strips, transcript: t.transcript, ...(t.note ? { transcriptNote: t.note } : {}), schnitte }
  } finally {
    v.removeAttribute('src')
    v.load()
  }
}

/** Fortschritt fürs Video-Detail (Ereignis im Fenster, kein IPC). */
export const WATCH_PROGRESS = 'bax-watch-progress'

let started = false
let queue: Promise<void> = Promise.resolve()
/** Karten, die hinter einem anderen Video warten: bekommen jede Minute ein Lebenszeichen. */
const waiting = new Set<string>()
/** Hört auf watch:split vom Main und zerlegt nacheinander. Einmal beim Start der Oberfläche. */
export function startWatchRunner(): void {
  if (started || !window.bax?.onWatchSplit) return
  started = true
  // Main: was jetzt noch als „zerlegen“ offen ist, stammt von einer früheren Seite und scheitert sofort.
  void window.bax.watchReady?.()
  setInterval(() => {
    for (const id of waiting) window.bax.watchProgress?.(id)
  }, 60_000)
  window.bax.onWatchSplit((cardId) => {
    waiting.add(cardId)
    queue = queue.then(async () => {
      waiting.delete(cardId)
      // Jeder Fortschritt ist zugleich das Lebenszeichen fürs Main (Zeitgrenze ohne Meldung: 5 Minuten).
      const progress = (text: string): void => {
        window.bax.watchProgress?.(cardId)
        window.dispatchEvent(new CustomEvent(WATCH_PROGRESS, { detail: { cardId, text } }))
      }
      try {
        const up = await splitVideo(cardId, progress)
        progress('Bilder werden gespeichert')
        await window.bax.watchSave(cardId, up)
      } catch (err) {
        await window.bax.watchFail(cardId, `Zerlegen fehlgeschlagen: ${err instanceof Error ? err.message : String(err)}`)
      } finally {
        progress('')
      }
    })
  })
}
