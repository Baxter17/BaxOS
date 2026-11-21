/*
 * Reine Hilfen fürs Diktat: WAV kodieren (mono, 16 kHz, 16 Bit), Pegel messen, Text an der
 * Cursor-Stelle einfügen. Ohne DOM, damit sie sich testen lassen.
 */

export const TARGET_RATE = 16000
/** Höchstdauer einer Aufnahme in Sekunden, wie im Main-Prozess. */
export const MAX_SECONDS = 300

/** Fasst Blöcke zusammen und rechnet auf die Zielrate um (Mittelwert je Ausgabeabtastung). */
export function resample(chunks: Float32Array[], inRate: number, outRate = TARGET_RATE): Float32Array {
  const total = chunks.reduce((n, c) => n + c.length, 0)
  const all = new Float32Array(total)
  let at = 0
  for (const c of chunks) {
    all.set(c, at)
    at += c.length
  }
  if (inRate === outRate) return all
  const ratio = inRate / outRate
  const out = new Float32Array(Math.floor(total / ratio))
  for (let i = 0; i < out.length; i++) {
    const from = Math.floor(i * ratio)
    const to = Math.min(total, Math.max(from + 1, Math.floor((i + 1) * ratio)))
    let sum = 0
    for (let j = from; j < to; j++) sum += all[j]
    out[i] = sum / (to - from)
  }
  return out
}

/** WAV mit 44-Byte-Kopf, PCM 16 Bit, mono. */
export function encodeWav(samples: Float32Array, rate = TARGET_RATE): ArrayBuffer {
  const buf = new ArrayBuffer(44 + samples.length * 2)
  const v = new DataView(buf)
  const str = (o: number, s: string): void => {
    for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i))
  }
  str(0, 'RIFF')
  v.setUint32(4, 36 + samples.length * 2, true)
  str(8, 'WAVE')
  str(12, 'fmt ')
  v.setUint32(16, 16, true)
  v.setUint16(20, 1, true)
  v.setUint16(22, 1, true)
  v.setUint32(24, rate, true)
  v.setUint32(28, rate * 2, true)
  v.setUint16(32, 2, true)
  v.setUint16(34, 16, true)
  str(36, 'data')
  v.setUint32(40, samples.length * 2, true)
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]))
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true)
  }
  return buf
}

/** Pegel 0 bis 1 aus einem Block (RMS, für die Anzeige etwas angehoben). */
export function level(block: Float32Array): number {
  let sum = 0
  for (let i = 0; i < block.length; i++) sum += block[i] * block[i]
  const rms = Math.sqrt(sum / Math.max(1, block.length))
  return Math.min(1, rms * 4)
}

/** Fügt Text an der Auswahl ein, mit Leerzeichen zum Nachbarn, wenn nötig. Gibt neuen Text und Cursor zurück. */
export function insertText(value: string, start: number, end: number, text: string): { value: string; caret: number } {
  const a = Math.max(0, Math.min(start, value.length))
  const b = Math.max(a, Math.min(end, value.length))
  const before = value.slice(0, a)
  const after = value.slice(b)
  const t = text.trim()
  const pre = before && !/\s$/.test(before) ? ' ' : ''
  const post = after && !/^[\s.,;:!?)]/.test(after) ? ' ' : ''
  const next = `${before}${pre}${t}${post}${after}`
  return { value: next, caret: before.length + pre.length + t.length + post.length }
}

/** 0:07, 1:23 */
export const clock = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`
