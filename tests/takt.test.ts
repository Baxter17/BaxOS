import { describe, expect, it } from 'vitest'
import { aufRaster, bpmAusText, endeAufSchlag, musikVersatz, nominellesRaster, RASTER_MIN_SZENE, TAKT_RATE, TAKT_SICHER, taktAus, taktSatz } from '../src/shared/takt'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { findFfmpeg, mixArgs, prepareRender, runFfmpeg, synthMusic, taktMessen } from '../src/main/video'
import { taktSatzRender } from '../src/main/videoTool'
import { buildZeitplan, parseDrehbuch, type Drehbuch } from '../src/shared/video'
import { taktJson } from '../src/shared/takt'

const SR = TAKT_RATE

/** Fester Zufall, damit jeder Lauf dieselbe Musik misst. */
const zufall = (seed: number): (() => number) => () => ((seed = (seed * 16807) % 2147483647) / 2147483647)

/**
 * Musik wie ein Reel-Beat: Bassdrum auf 1 und 3, Snare auf 2 und 4, Hi-Hat auf jedem Achtel, Bass und Flächen
 * darunter. vor: Sekunden ohne Schlagzeug am Anfang (nur Fläche). schwanken: zufällige Abweichung je Schlag (s).
 */
function beat(o: { bpm: number; sek: number; vor?: number; schwanken?: number; vierViertel?: boolean; seed?: number; offbeat?: number }): { s: Float32Array; schlaege: number[] } {
  const n = Math.round(o.sek * SR)
  const s = new Float32Array(n)
  const r = zufall(o.seed ?? 3)
  const p = 60 / o.bpm
  const vor = o.vor ?? 0
  const schlaege: number[] = []
  const add = (i: number, v: number): void => {
    if (i >= 0 && i < n) s[i] += v
  }
  // Fläche und Bass über die ganze Länge (kein Einsatz, nur Klang).
  for (let i = 0; i < n; i++) {
    const t = i / SR
    s[i] += 0.04 * (Math.sin(2 * Math.PI * 220 * t) + Math.sin(2 * Math.PI * 277 * t) + Math.sin(2 * Math.PI * 330 * t))
    s[i] += 0.05 * Math.sin(2 * Math.PI * 55 * t)
  }
  for (let k = 0; vor + k * p < o.sek - 0.3; k++) {
    const t = vor + k * p + (o.schwanken ? (r() - 0.5) * 2 * o.schwanken : 0)
    schlaege.push(t)
    const i0 = Math.round(t * SR)
    const kick = o.vierViertel || k % 2 === 0
    if (kick)
      for (let j = 0; j < 0.25 * SR; j++) {
        const tt = j / SR
        const f = 50 + 70 * Math.exp(-tt * 30)
        add(i0 + j, 0.8 * Math.sin(2 * Math.PI * f * tt) * Math.exp(-tt * 12))
      }
    if (k % 2 === 1) for (let j = 0; j < 0.15 * SR; j++) add(i0 + j, 0.35 * (r() * 2 - 1) * Math.exp(-(j / SR) * 25))
    // Hi-Hat auf dem Schlag und dem Achtel danach. offbeat: nur offene Hi-Hats zwischen den Schlägen (Elektro), so laut.
    if (o.offbeat) {
      const ih = Math.round((t + p / 2) * SR)
      let vor = 0
      for (let j = 0; j < 0.09 * SR; j++) {
        const z = r() * 2 - 1
        add(ih + j, o.offbeat * (z - vor) * Math.exp(-(j / SR) * 35))
        vor = z
      }
    } else
      for (const h of [0, p / 2]) {
        const ih = Math.round((t + h) * SR)
        for (let j = 0; j < 0.03 * SR; j++) add(ih + j, 0.12 * (r() * 2 - 1) * Math.exp(-(j / SR) * 120))
      }
  }
  return { s, schlaege }
}

/**
 * Elektro-Beat wie ein erzeugtes Reel-Stück: Bassdrum auf jedem Schlag, Clap auf 2 und 4, offene Hi-Hats und eine
 * Bassnote auf den Offbeats, Break ohne Bassdrum (Schlag 7 bis 10), Riser mit Claps auf Achteln (13 und 14), Drop ab 15.
 */
function elektro(bpm: number, vor: number, sek: number): { s: Float32Array; schlaege: number[] } {
  const n = Math.round(sek * SR)
  const s = new Float32Array(n)
  const r = zufall(11)
  const p = 60 / bpm
  const add = (i: number, v: number): void => {
    if (i >= 0 && i < n) s[i] += v
  }
  const ton = (t: number, dauer: number, f: number, g: number, saege: boolean): void => {
    for (let j = 0, i0 = Math.round(t * SR); j < dauer * SR; j++) {
      const tt = j / SR
      add(i0 + j, g * (saege ? 2 * ((f * tt) % 1) - 1 : Math.sin(2 * Math.PI * f * tt)) * Math.min(1, tt / 0.01, (dauer - tt) / 0.05))
    }
  }
  const rauschen = (t: number, dauer: number, g: number, abfall: number, hoch: boolean): void => {
    let vor = 0
    for (let j = 0, i0 = Math.round(t * SR); j < dauer * SR; j++) {
      const z = r() * 2 - 1
      add(i0 + j, g * (hoch ? z - vor : z) * Math.exp(-(j / SR) * abfall))
      vor = z
    }
  }
  const schlaege: number[] = []
  for (let k = 0; vor + k * p < sek - 0.5; k++) {
    const t = vor + k * p
    const brk = k >= 7 && k <= 10
    for (const f of [220, 261.6, 329.6]) ton(t, p, f, brk ? 0.035 : 0.018, false)
    if (brk) {
      rauschen(t + p / 2, 0.05, 0.06, 70, true)
      continue
    }
    schlaege.push(t)
    for (let j = 0, i0 = Math.round(t * SR); j < 0.3 * SR; j++) {
      const tt = j / SR
      add(i0 + j, 0.9 * Math.sin(2 * Math.PI * (48 + 110 * Math.exp(-tt * 28)) * tt) * Math.exp(-tt * 9))
    }
    if (k >= 13 && k <= 14) for (const h of [0, p / 2]) rauschen(t + h, 0.18, 0.3, 22, false)
    else if (k % 2 === 1) rauschen(t, 0.18, 0.35, 22, false)
    rauschen(t + p / 2, 0.05, k >= 15 ? 0.2 : 0.15, 70, true)
    ton(t, p * 0.45, 55, 0.14, true)
    ton(t + p / 2, p * 0.4, 110, 0.07, true)
  }
  return { s, schlaege }
}

/** Das Test-Stück aus dem Vorher/Nachher-Vergleich: 44,1 kHz, 112 BPM, erster Schlag 0,21 s, Break, Riser, Drop. */
function reelStueck(): { wav: Buffer; kicks: number[] } {
  const R = 44100, P = 60 / 112, VOR = 0.21, SEK = 19
  const n = Math.round(SEK * R)
  const s = new Float32Array(n)
  const r = zufall(7)
  const rnd = (): number => r() * 2 - 1
  const add = (i: number, v: number): void => {
    if (i >= 0 && i < n) s[i] += v
  }
  const kick = (t: number, g: number): void => {
    for (let j = 0, i0 = Math.round(t * R); j < 0.3 * R; j++) {
      const tt = j / R
      add(i0 + j, g * 0.9 * Math.sin(2 * Math.PI * (48 + 110 * Math.exp(-tt * 28)) * tt) * Math.exp(-tt * 9))
    }
  }
  const clap = (t: number, g: number): void => {
    for (let j = 0, i0 = Math.round(t * R); j < 0.18 * R; j++) {
      const tt = j / R
      add(i0 + j, g * (0.35 * rnd() + 0.12 * Math.sin(2 * Math.PI * 190 * tt)) * Math.exp(-tt * 22))
    }
  }
  let alt = 0
  const hat = (t: number, g: number): void => {
    for (let j = 0, i0 = Math.round(t * R); j < 0.05 * R; j++) {
      const z = rnd()
      add(i0 + j, g * 0.16 * (z - alt) * Math.exp(-(j / R) * 70))
      alt = z
    }
  }
  const ton = (t: number, dauer: number, f: number, g: number, saege: boolean): void => {
    for (let j = 0, i0 = Math.round(t * R); j < Math.round(dauer * R); j++) {
      const tt = j / R
      add(i0 + j, g * (saege ? 2 * ((f * tt) % 1) - 1 : Math.sin(2 * Math.PI * f * tt)) * Math.min(1, tt / 0.01) * Math.min(1, (dauer - tt) / 0.05))
    }
  }
  const akk = [[220, 261.6, 329.6], [174.6, 220, 261.6], [261.6, 329.6, 392], [196, 246.9, 293.7]]
  const bass = [55, 43.65, 65.4, 49]
  const kicks: number[] = []
  for (let k = 0; k < Math.floor((SEK - VOR) / P); k++) {
    const t = VOR + k * P
    const takt = Math.floor(k / 4) % 4
    const brk = k >= 7 && k <= 10, riser = k >= 11 && k <= 14, drop = k >= 15
    for (const f of akk[takt]) ton(t, P, f, brk ? 0.035 : 0.018, false)
    if (brk) {
      hat(t + P / 2, 0.4)
      continue
    }
    // Im Ausklang (letzte 1,5 s) wird alles leiser: diese Schläge muss die Messung nicht finden.
    if (t < SEK - 1.5) kicks.push(t)
    kick(t, k >= 25 ? 0.6 : drop ? 1.1 : 0.9)
    if (k % 2 === 1 && !riser) clap(t, drop ? 1.1 : 0.8)
    if (riser && k >= 13) {
      clap(t, 0.7)
      clap(t + P / 2, 0.7)
    }
    hat(t + P / 2, drop ? 1.2 : 0.9)
    if (drop) hat(t, 0.5)
    ton(t, P * 0.45, bass[takt], drop ? 0.16 : 0.11, true)
    ton(t + P / 2, P * 0.4, bass[takt] * 2, drop ? 0.08 : 0.05, true)
  }
  const r0 = VOR + 11 * P, r1 = VOR + 15 * P
  for (let i = Math.round(r0 * R); i < Math.round(r1 * R); i++) {
    const k = (i / R - r0) / (r1 - r0)
    add(i, 0.12 * k * k * rnd() + 0.06 * k * Math.sin(2 * Math.PI * (200 + 1800 * k * k) * (i / R)))
  }
  for (let j = 0; j < 1.2 * R; j++) add(Math.round(r1 * R) + j, 0.25 * rnd() * Math.exp(-(j / R) * 4))
  let max = 0
  for (let i = 0; i < n; i++) {
    const t = i / R
    if (t > SEK - 1.5) s[i] *= (SEK - t) / 1.5
    max = Math.max(max, Math.abs(s[i]))
  }
  const wav = Buffer.alloc(44 + n * 2)
  wav.write('RIFF', 0)
  wav.writeUInt32LE(36 + n * 2, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(R, 24)
  wav.writeUInt32LE(R * 2, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(n * 2, 40)
  for (let i = 0; i < n; i++) wav.writeInt16LE(Math.round((s[i] / max) * 0.89 * 32767), 44 + i * 2)
  return { wav, kicks }
}

/** Anteil der echten Schläge, die gemessen wurden (höchstens tol Sekunden daneben), und größte Abweichung. */
function treffer(gemessen: number[], echt: number[], tol = 0.03): { anteil: number; maxAbw: number; falsch: number } {
  let hit = 0
  let maxAbw = 0
  for (const e of echt) {
    const d = Math.min(...gemessen.map((g) => Math.abs(g - e)))
    if (d <= tol) {
      hit++
      maxAbw = Math.max(maxAbw, d)
    }
  }
  const falsch = gemessen.filter((g) => Math.min(...echt.map((e) => Math.abs(g - e))) > tol).length
  return { anteil: hit / echt.length, maxAbw, falsch }
}

/** WAV (16 Bit, Stereo) aus synthMusic als Mono-Samples in TAKT_RATE (einfaches Ausdünnen reicht für den Test). */
function wavMono(buf: Buffer): { s: Float32Array; rate: number } {
  const rate = buf.readUInt32LE(24)
  const n = (buf.length - 44) / 4
  const step = rate / SR
  const out = new Float32Array(Math.floor(n / step))
  for (let i = 0; i < out.length; i++) {
    const k = Math.floor(i * step)
    out[i] = (buf.readInt16LE(44 + k * 4) + buf.readInt16LE(46 + k * 4)) / 65536
  }
  return { s: out, rate: SR }
}

describe('Takt messen', () => {
  for (const bpm of [90, 100, 120, 128, 140]) {
    it(`findet ${bpm} BPM und jeden Schlag auf 30 ms genau`, () => {
      const m = beat({ bpm, sek: 20 })
      const t = taktAus(m.s, SR, bpmAusText(`treibender Beat, ${bpm} BPM`))!
      expect(t).not.toBeNull()
      expect(Math.abs(t.bpm - bpm)).toBeLessThan(bpm * 0.01)
      const h = treffer(t.schlaege, m.schlaege)
      expect(h.anteil).toBeGreaterThan(0.95)
      expect(h.falsch).toBe(0)
      expect(t.sicherheit).toBeGreaterThanOrEqual(TAKT_SICHER)
    })
  }

  it('offene Hi-Hats zwischen den Schlägen: die Schläge liegen auf der Bassdrum, nicht dazwischen', () => {
    for (const [bpm, lautstaerke] of [[112, 0.3], [124, 0.5], [100, 0.2]]) {
      const m = beat({ bpm, sek: 18, vor: 0.21, offbeat: lautstaerke, vierViertel: true, seed: bpm })
      const t = taktAus(m.s, SR, bpm)!
      expect(Math.abs(t.bpm - bpm)).toBeLessThan(bpm * 0.01)
      const h = treffer(t.schlaege, m.schlaege)
      expect(h.anteil).toBeGreaterThan(0.95)
      expect(h.falsch).toBe(0)
    }
  })

  it('Elektro mit Break und Riser: die Messung rastet nicht in einem Teil zwischen den Schlägen ein', () => {
    for (const [bpm, vor] of [[112, 0.21], [120, 0.37], [128, 0.05]]) {
      const m = elektro(bpm, vor, 19)
      const t = taktAus(m.s, SR, bpm)!
      expect(Math.abs(t.bpm - bpm)).toBeLessThan(bpm * 0.01)
      // Im Break gibt es keine Bassdrum: dort zählen nur die Schläge mit Bassdrum.
      const h = treffer(t.schlaege, m.schlaege)
      expect(h.anteil).toBeGreaterThan(0.95)
      const halb = t.schlaege.filter((g) => m.schlaege.some((e) => Math.abs(Math.abs(g - e) - 30 / bpm) < 0.03)).length
      expect(halb).toBe(0)
    }
  })

  it('findet das Tempo auch ohne Angabe in der Beschreibung', () => {
    const m = beat({ bpm: 112, sek: 20, seed: 9 })
    const t = taktAus(m.s, SR)!
    expect(Math.abs(t.bpm - 112)).toBeLessThan(1.2)
    expect(treffer(t.schlaege, m.schlaege).anteil).toBeGreaterThan(0.95)
  })

  it('erkennt ein Intro ohne Schlagzeug: der erste Schlag liegt danach', () => {
    const m = beat({ bpm: 120, sek: 20, vor: 1.37 })
    const t = taktAus(m.s, SR, 120)!
    expect(Math.abs(t.schlaege[0] - 1.37)).toBeLessThan(0.03)
    expect(treffer(t.schlaege, m.schlaege).anteil).toBeGreaterThan(0.95)
  })

  it('verträgt gespielte Ungenauigkeit (±12 ms je Schlag)', () => {
    const m = beat({ bpm: 100, sek: 20, schwanken: 0.012, seed: 5 })
    const t = taktAus(m.s, SR, 100)!
    expect(Math.abs(t.bpm - 100)).toBeLessThan(1)
    expect(treffer(t.schlaege, m.schlaege, 0.04).anteil).toBeGreaterThan(0.9)
  })

  it('der Taktanfang liegt auf einer Bassdrum (Schlag 1 oder 3)', () => {
    const m = beat({ bpm: 120, sek: 16, vor: 0.5 })
    const t = taktAus(m.s, SR, 120)!
    const eins = t.schlaege[t.eins]
    const k = Math.round((eins - 0.5) / 0.5)
    expect(Math.abs(k % 2)).toBe(0)
  })

  it('misst die eingebaute ruhige Musik (Zupfnoten alle 0,5 s) als 120 BPM', () => {
    const { s, rate } = wavMono(synthMusic(16))
    const t = taktAus(s, rate)!
    expect(Math.abs(t.bpm - 120)).toBeLessThan(1.5)
    const echt = Array.from({ length: 29 }, (_, k) => k * 0.5).filter((x) => x > 0.2 && x < 14)
    expect(treffer(t.schlaege, echt, 0.04).anteil).toBeGreaterThan(0.9)
  })

  it('Rauschen hat keinen klaren Beat', () => {
    const r = zufall(11)
    const s = new Float32Array(SR * 12).map(() => (r() * 2 - 1) * 0.3)
    const t = taktAus(s, SR)
    expect(t === null || t.sicherheit < TAKT_SICHER).toBe(true)
    if (t) expect(taktSatz(t)).toContain('Kein klarer Beat')
  })

  it('zu kurz oder still: null', () => {
    expect(taktAus(new Float32Array(SR * 2), SR)).toBeNull()
    expect(taktAus(new Float32Array(SR * 10), SR)).toBeNull()
  })

  it('liest das Tempo aus der Beschreibung', () => {
    expect(bpmAusText('Warmes Klavier, leiser Beat, 90 BPM, ruhig')).toBe(90)
    expect(bpmAusText('treibend, 127,5 bpm')).toBe(127.5)
    expect(bpmAusText('ohne Tempo')).toBeNull()
    expect(bpmAusText('500 BPM')).toBeNull()
  })
})

describe('Schnitte auf das Raster', () => {
  const schlaege = nominellesRaster(120, 20)

  it('legt Schnitte nahe am Schlag genau auf den Schlag, sonst auf das Achtel', () => {
    const r = aufRaster([0, 1.9, 3.27, 5.62, 8.05], schlaege)
    expect(r.starts).toEqual([0, 2, 3.25, 5.5, 8])
    expect(r.aufSchlag).toBe(3)
    expect(r.aufAchtel).toBe(1)
  })

  it('lässt Schnitte stehen, die zu weit weg liegen, und hält die Mindestlänge', () => {
    const grob = [0, 1, 2]
    expect(aufRaster([0, 0.5, 1.37], grob).starts).toEqual([0, 0.5, 1.37])
    // Viele zufällige Schnittfolgen: Reihenfolge bleibt, keine Szene wird kürzer als RASTER_MIN_SZENE.
    const r = zufall(17)
    for (let n = 0; n < 300; n++) {
      const starts = [0]
      for (let i = 0; i < 8; i++) starts.push(Math.round((starts[i] + RASTER_MIN_SZENE + r() * 1.6) * 1000) / 1000)
      const b = nominellesRaster(80 + Math.round(r() * 80), 20).map((x) => x + r() * 0.3)
      const neu = aufRaster(starts, b).starts
      expect(neu[0]).toBe(0)
      for (let i = 1; i < neu.length; i++) {
        expect(neu[i] - neu[i - 1]).toBeGreaterThanOrEqual(RASTER_MIN_SZENE - 1e-9)
        expect(Math.abs(neu[i] - starts[i])).toBeLessThanOrEqual(0.18 + 1e-9)
      }
    }
  })

  it('starre Szenen (Motive, feste Szenen) werden nie kürzer als geplant, die folgenden rücken höchstens 0,18 s nach', () => {
    const b = nominellesRaster(100, 20)
    // Ein Motiv von 3,1 s: frei würde der Wechsel auf den Schlag bei 3,0 rücken, starr bleibt er.
    expect(aufRaster([0, 3.1, 4.5], b).starts).toEqual([0, 3, 4.5])
    expect(aufRaster([0, 3.1, 4.5], b, [true]).starts).toEqual([0, 3.1, 4.5])
    // Wechsel davor darf nach hinten auf den Schlag; zwei starre hintereinander rücken gemeinsam.
    expect(aufRaster([0, 2.9, 3.5, 5.0], b, [true, true]).starts).toEqual([0, 3, 3.6, 5.1])
    const r = zufall(23)
    for (let n = 0; n < 300; n++) {
      const starts = [0]
      for (let i = 0; i < 9; i++) starts.push(Math.round((starts[i] + RASTER_MIN_SZENE + r() * 1.6) * 1000) / 1000)
      const starr = starts.map(() => r() < 0.5)
      const raster = nominellesRaster(80 + Math.round(r() * 80), 30).map((x) => x + r() * 0.3)
      const neu = aufRaster(starts, raster, starr).starts
      for (let i = 1; i < neu.length; i++) {
        const soll = starr[i - 1] ? starts[i] - starts[i - 1] : RASTER_MIN_SZENE
        expect(neu[i] - neu[i - 1]).toBeGreaterThanOrEqual(soll - 1e-6)
        expect(Math.abs(neu[i] - starts[i])).toBeLessThanOrEqual(0.18 + 1e-6)
      }
    }
  })

  it('Musik-Versatz: so vorgespult, dass die meisten Schnitte auf Schlägen liegen', () => {
    // Schläge bei 0,3 + k·0,5; Schnitte bei 1,0 / 2,0 / 3,5: mit 0,3 s Versatz liegen alle drei auf Schlägen.
    const b = Array.from({ length: 30 }, (_, k) => 0.3 + k * 0.5)
    expect(musikVersatz([1, 2, 3.5], b)).toBeCloseTo(0.3, 3)
    expect(musikVersatz([], b)).toBe(0)
  })

  it('Ende wächst bis zum nächsten Schlag, aber höchstens 0,6 s', () => {
    expect(endeAufSchlag(9.8, schlaege)).toBe(10)
    expect(endeAufSchlag(10, schlaege)).toBe(10)
    expect(endeAufSchlag(9.3, [0, 10])).toBe(9.3)
  })
})

describe('Beat-Sync im Zeitplan und beim Render', () => {
  const frei = (dauer: number, extra: Record<string, unknown> = {}) => ({ typ: 'frei', dauer, kamera: 'aus', html: '<div></div>', js: 'return () => {};', ...extra })
  const db = (szenen: Record<string, unknown>[], v: Record<string, unknown> = {}): Drehbuch => {
    const r = parseDrehbuch({ titel: 'Takt', erzaehler: false, musik: 'keine', szenen, ...v })
    if (!r.ok) throw new Error(r.fehler.join())
    return r.drehbuch
  }

  it('ohne Schläge bleibt der Zeitplan wie bisher', () => {
    const d = db([frei(1.9), frei(2.3), frei(1.1), frei(2.6)])
    expect(buildZeitplan(d, null).szenen.map((x) => x.a)).toEqual([0, 1.9, 4.2, 5.3])
  })

  it('mit Schlägen liegen die Schnitte auf dem Raster, das Ende auf einem Schlag', () => {
    const d = db([frei(1.9), frei(2.3), frei(1.1), frei(2.6)])
    const z = buildZeitplan(d, null, nominellesRaster(120, 12))
    // 1,9 → 2,0 (Schlag); 4,2 → 4,0 (Schlag, 0,2 zu weit) bzw. 4,25 (Achtel, 0,05); 5,3 → 5,5 (Schlag) oder 5,25 (Achtel)
    expect(z.szenen.map((x) => x.a)).toEqual([0, 2, 4.25, 5.25])
    expect((z.dauer * 2) % 1).toBe(0)
    for (const s of z.szenen) expect(s.b - s.a).toBeGreaterThanOrEqual(0.4)
  })

  it('der Erzähler bleibt an seiner Stelle, nur die Bildgrenzen wandern', () => {
    const d = parseDrehbuch({ titel: 'X', musik: 'keine', szenen: [{ typ: 'aussage', text: 'Eins', sprecher: 'Ein kurzer erster Satz.' }, { typ: 'aussage', text: 'Zwei', sprecher: 'Und ein zweiter Satz dazu.' }] })
    if (!d.ok) throw new Error(d.fehler.join())
    const ohne = buildZeitplan(d.drehbuch, null)
    const mit = buildZeitplan(d.drehbuch, null, nominellesRaster(100, 20))
    expect(mit.voSegs).toEqual(ohne.voSegs)
    expect(Math.abs(mit.szenen[1].a - ohne.szenen[1].a)).toBeLessThanOrEqual(0.18)
  })

  it('Musik vorgespult: ffmpeg spult vor dem Einlesen vor, Schleife nur danach', () => {
    const j = mixArgs({ music: 'm.mp3', musicNorm: true, musicStart: 0.42, dauer: 10, voOffset: 0, out: 'o.wav' })
    const i = j.indexOf('-ss')
    expect(j.slice(i, i + 4)).toEqual(['-ss', '0.420', '-i', 'm.mp3'])
    expect(mixArgs({ music: 'm.mp3', dauer: 10, voOffset: 0, out: 'o.wav' })).not.toContain('-ss')
  })

  it('Drehbuch: uebergangDauer 0,1 bis 1,5 s, nicht bei festen Schnitten; dauer ab 0,4 s', () => {
    expect(db([frei(2), frei(0.4, { uebergang: 'whip-hoch', uebergangDauer: 0.18 })]).szenen[1]).toMatchObject({ dauer: 0.4, uebergang: 'whip-hoch', uebergangDauer: 0.18 })
    for (const falsch of [0.05, 2, '0.3']) expect(parseDrehbuch({ titel: 'X', erzaehler: false, musik: 'keine', szenen: [frei(2), frei(2, { uebergang: 'zoom', uebergangDauer: falsch })] }).ok).toBe(false)
    expect(parseDrehbuch({ titel: 'X', erzaehler: false, musik: 'keine', szenen: [frei(2), frei(2, { uebergang: 'schnitt', uebergangDauer: 0.3 })] }).ok).toBe(false)
    expect(parseDrehbuch({ titel: 'X', erzaehler: false, musik: 'keine', szenen: [frei(2), frei(0.3)] }).ok).toBe(false)
  })
})

// Mit echtem ffmpeg: Musik als MP3 kodiert, wieder gelesen und gemessen; Render-Vorbereitung legt die Schnitte auf den Takt.
const FF = findFfmpeg({ home: process.env.HOME ?? '', path: process.env.PATH ?? '' })
describe.skipIf(!FF)('Beat-Sync mit ffmpeg', () => {
  const wav = (s: Float32Array): Buffer => {
    const b = Buffer.alloc(44 + s.length * 2)
    b.write('RIFF', 0)
    b.writeUInt32LE(36 + s.length * 2, 4)
    b.write('WAVEfmt ', 8)
    b.writeUInt32LE(16, 16)
    b.writeUInt16LE(1, 20)
    b.writeUInt16LE(1, 22)
    b.writeUInt32LE(SR, 24)
    b.writeUInt32LE(SR * 2, 28)
    b.writeUInt16LE(2, 32)
    b.writeUInt16LE(16, 34)
    b.write('data', 36)
    b.writeUInt32LE(s.length * 2, 40)
    for (let i = 0; i < s.length; i++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, s[i] * 0.8)) * 32767), 44 + i * 2)
    return b
  }

  it('Reel-Stück mit Break und Riser (44,1 kHz über ffmpeg): kein Teil rastet zwischen den Schlägen ein', async () => {
    // Genau das Stück, an dem der Vorher/Nachher-Vergleich den Fehler zeigte: bis zum Break lag die Messung einen
    // halben Schlag daneben (offene Hi-Hats), nach dem Riser wieder richtig.
    const dir = mkdtempSync(join(tmpdir(), 'taktreel-'))
    const m = reelStueck()
    writeFileSync(join(dir, 'reel.wav'), m.wav)
    const t = (await taktMessen(FF!, join(dir, 'reel.wav'), 112))!
    expect(Math.abs(t.bpm - 112)).toBeLessThan(1)
    expect(treffer(t.schlaege, m.kicks, 0.03).anteil).toBeGreaterThan(0.95)
    const halb = t.schlaege.filter((g) => m.kicks.some((e) => Math.abs(Math.abs(g - e) - 30 / 112) < 0.04)).length
    expect(halb).toBe(0)
  }, 60000)

  it('misst eine MP3 (über ffmpeg) auf 30 ms genau', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'takt-'))
    const m = beat({ bpm: 118, sek: 18, vor: 0.31 })
    writeFileSync(join(dir, 'b.wav'), wav(m.s))
    await runFfmpeg(FF!, ['-i', join(dir, 'b.wav'), '-c:a', 'libmp3lame', '-b:a', '128k', join(dir, 'b.mp3')])
    const t = (await taktMessen(FF!, join(dir, 'b.mp3'), 118))!
    expect(Math.abs(t.bpm - 118)).toBeLessThan(1)
    // MP3 hat am Anfang eine kleine Verzögerung des Kodierers (etwa 25 ms): darum 40 ms Toleranz.
    expect(treffer(t.schlaege, m.schlaege, 0.04).anteil).toBeGreaterThan(0.95)
    const j = JSON.parse(taktJson(t))
    expect(j.klarerBeat).toBe(true)
    expect(j.taktanfaenge.length).toBeGreaterThan(5)
    expect(await taktMessen(FF!, join(dir, 'fehlt.mp3'))).toBeNull()
  }, 60000)

  it('Render-Vorbereitung: erzeugte Musik vorgespult, Schnitte auf Schlägen, Takt im Plan', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'taktprep-'))
    // Musik mit Intro: erster Schlag bei 0,37 s, 120 BPM, 3 s länger als das Video (wie bei ElevenLabs: Video + 1,5 s).
    const m = beat({ bpm: 120, sek: 14, vor: 0.37 })
    writeFileSync(join(dir, 'musik.wav'), wav(m.s))
    const d = parseDrehbuch({ titel: 'Takt', erzaehler: false, musik: 'beschreibung', musikBeschreibung: 'treibender Beat, 120 BPM', szenen: [{ typ: 'frei', dauer: 1.9, kamera: 'aus', html: '<div></div>', js: 'return () => {};' }, { typ: 'frei', dauer: 2.3, kamera: 'aus', html: '<div></div>', js: 'return () => {};', uebergang: 'whip-hoch' }, { typ: 'frei', dauer: 1.1, kamera: 'aus', html: '<div></div>', js: 'return () => {};', uebergang: 'blitz' }, { typ: 'frei', dauer: 2.6, kamera: 'aus', html: '<div></div>', js: 'return () => {};', uebergang: 'schnitt' }] })
    if (!d.ok) throw new Error(d.fehler.join())
    const { plan, warnings } = await prepareRender({ ffmpeg: FF!, dir: join(dir, 'w'), drehbuch: d.drehbuch, cardFile: () => ({ error: 'x' }), tts: null, klang: { datei: () => null, erzeugen: async () => join(dir, 'musik.wav') }, toUrl: (f) => f })
    expect(warnings).toEqual([])
    const t = plan.takt!
    expect(t.gemessen).toBe(true)
    expect(Math.abs(t.bpm - 120)).toBeLessThan(1)
    // Alle drei Schnitte liegen genau auf einem gemessenen Schlag der (vorgespulten) Musik.
    expect(t.aufSchlag).toBe(3)
    for (const s of plan.zeit.szenen.slice(1)) expect(Math.min(...t.schlaege.map((b) => Math.abs(b - s.a)))).toBeLessThan(0.001)
    // Und die Schläge der vorgespulten Musik sind die echten Schläge (Datei-Zeit minus Versatz).
    expect(treffer(t.schlaege, m.schlaege.map((x) => x - (t.versatz ?? 0)).filter((x) => x >= 0 && x <= plan.dauer), 0.03).anteil).toBeGreaterThan(0.95)
    expect(taktSatzRender(t)).toMatch(/^Takt: 120 BPM, 3 von 3 Schnitten liegen genau auf einem Schlag/)
  }, 60000)

  it('Probebilder ohne Ton: Raster aus dem Tempo der Beschreibung, nichts verschoben', async () => {
    const d = parseDrehbuch({ titel: 'Takt', erzaehler: false, musik: 'beschreibung', musikBeschreibung: 'ruhiger Beat, 90 BPM', szenen: [{ typ: 'frei', dauer: 1.9, kamera: 'aus', html: '<div></div>', js: 'return () => {};' }, { typ: 'frei', dauer: 2, kamera: 'aus', html: '<div></div>', js: 'return () => {};' }] })
    if (!d.ok) throw new Error(d.fehler.join())
    const { plan } = await prepareRender({ ffmpeg: FF!, dir: mkdtempSync(join(tmpdir(), 'taktprobe-')), drehbuch: d.drehbuch, cardFile: () => ({ error: 'x' }), tts: null, toUrl: (f) => f, ohneTon: true })
    expect(plan.takt).toMatchObject({ bpm: 90, gemessen: false })
    expect(plan.zeit.szenen[1].a).toBe(1.9)
    expect(taktSatzRender(plan.takt)).toBe('')
  }, 60000)
})
