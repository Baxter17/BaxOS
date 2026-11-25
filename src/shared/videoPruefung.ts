/*
 * Bewegungsprüfung für Videos: misst, wie stark sich das Bild zwischen zwei Proben ändert (lokal je Zelle,
 * damit auch kleine Bewegungen wie ein Haken oder ein Ring zählen) und findet Stellen ohne Bewegung.
 * Rein, ohne Electron. Bilder kommen als BGRA- oder RGBA-Puffer (die Reihenfolge der Kanäle ist egal).
 */

export type Klein = { data: Uint8Array; w: number; h: number }

/** Box-Mittel auf ein grobes Raster (Faktor f in beiden Richtungen), nur Farbkanäle. */
export function verkleinern(buf: Uint8Array, w: number, h: number, f: number): Klein {
  const kw = Math.floor(w / f), kh = Math.floor(h / f)
  const out = new Uint8Array(kw * kh * 3)
  // Nur jedes zweite Pixel in jeder Richtung lesen: reicht für die Messung und spart Zeit.
  const s = Math.max(1, Math.floor(f / 4))
  for (let y = 0; y < kh; y++) {
    for (let x = 0; x < kw; x++) {
      let r = 0, g = 0, b = 0, n = 0
      for (let yy = y * f; yy < (y + 1) * f; yy += s) {
        let o = (yy * w + x * f) * 4
        for (let xx = 0; xx < f; xx += s, o += 4 * s) {
          r += buf[o]; g += buf[o + 1]; b += buf[o + 2]; n++
        }
      }
      const k = (y * kw + x) * 3
      out[k] = r / n; out[k + 1] = g / n; out[k + 2] = b / n
    }
  }
  return { data: out, w: kw, h: kh }
}

/** Größte mittlere Änderung in einer Zelle (Raster zx × zy), 0 bis 1. */
export function aenderung(a: Klein, b: Klein, zx = 6, zy = 8): number {
  if (a.w !== b.w || a.h !== b.h) return 1
  const cw = Math.max(1, Math.floor(a.w / zx)), ch = Math.max(1, Math.floor(a.h / zy))
  let max = 0
  for (let cy = 0; cy < zy; cy++) {
    for (let cx = 0; cx < zx; cx++) {
      let s = 0, n = 0
      for (let y = cy * ch; y < Math.min(a.h, (cy + 1) * ch); y++) {
        for (let x = cx * cw; x < Math.min(a.w, (cx + 1) * cw); x++) {
          const k = (y * a.w + x) * 3
          s += Math.abs(a.data[k] - b.data[k]) + Math.abs(a.data[k + 1] - b.data[k + 1]) + Math.abs(a.data[k + 2] - b.data[k + 2]); n += 3
        }
      }
      if (n) max = Math.max(max, s / n / 255)
    }
  }
  return max
}

export const STILL_SCHWELLE = 0.012
export const STILL_MIN = 0.75

export type Probe = { t: number; d: number }
export type Stillstand = { szene: number; von: number; bis: number; schluss: boolean }

/**
 * Stellen, an denen sich mindestens STILL_MIN Sekunden lang kaum etwas bewegt. proben: Änderung zwischen
 * t − Abstand und t. Der ruhige Schluss des letzten Bilds (Outro steht) ist als schluss markiert.
 */
export function stillstaende(proben: Probe[], abstand: number, szenen: { i: number; a: number; b: number }[], dauer: number): Stillstand[] {
  const out: Stillstand[] = []
  let start = -1
  const fertig = (ende: number) => {
    if (start < 0) return
    const von = proben[start].t - abstand, bis = proben[ende].t
    if (bis - von >= STILL_MIN - 1e-6) {
      const mitte = (von + bis) / 2
      const sz = szenen.find((z) => mitte >= z.a && mitte < z.b) ?? szenen[szenen.length - 1]
      out.push({ szene: sz.i + 1, von: Math.max(0, von), bis, schluss: sz.i === szenen.length - 1 && bis >= dauer - abstand - 1e-6 })
    }
    start = -1
  }
  proben.forEach((p, k) => {
    if (p.d < STILL_SCHWELLE) { if (start < 0) start = k } else fertig(k - 1)
  })
  fertig(proben.length - 1)
  return out
}

/** Bewegung je Szene als Wort, aus dem Mittel der Proben in der Szene. */
export function bewegungJeSzene(proben: Probe[], szenen: { i: number; a: number; b: number }[], abstand: number): { szene: number; wert: number; wort: string }[] {
  return szenen.map((z) => {
    // Nur Proben ganz in der Szene: die über den Schnitt misst den Wechsel, nicht die Bewegung der Szene.
    const p = proben.filter((x) => x.t - abstand >= z.a - 1e-6 && x.t <= z.b + 1e-6)
    const wert = p.length ? p.reduce((s, x) => s + Math.min(0.3, x.d), 0) / p.length : 0
    return { szene: z.i + 1, wert, wort: wert < 0.02 ? 'kaum' : wert < 0.06 ? 'wenig' : wert < 0.15 ? 'gut' : 'viel' }
  })
}

/** Bild auf jedes f-te Pixel verkleinern (BGRA bleibt BGRA), für die Kachel. */
export function verkleinernBild(buf: Uint8Array, w: number, h: number, f: number): Uint8Array {
  const kw = Math.floor(w / f), kh = Math.floor(h / f)
  const out = new Uint8Array(kw * kh * 4)
  for (let y = 0; y < kh; y++) {
    for (let x = 0; x < kw; x++) {
      const i = ((y * f + (f >> 1)) * w + x * f + (f >> 1)) * 4, o = (y * kw + x) * 4
      out[o] = buf[i]; out[o + 1] = buf[i + 1]; out[o + 2] = buf[i + 2]; out[o + 3] = 255
    }
  }
  return out
}

/** Gleich große kleine Bilder (kw × kh, BGRA) als Kachel mit spalten Spalten und 4 px Fuge. */
export function kachel(bilder: Uint8Array[], kw: number, kh: number, spalten: number): { data: Uint8Array; w: number; h: number } {
  const fuge = 4
  const zeilen = Math.ceil(bilder.length / spalten)
  const W = spalten * kw + (spalten - 1) * fuge, H = zeilen * kh + (zeilen - 1) * fuge
  const out = new Uint8Array(W * H * 4)
  for (let i = 3; i < out.length; i += 4) out[i] = 255
  bilder.forEach((b, n) => {
    const ox = (n % spalten) * (kw + fuge), oy = Math.floor(n / spalten) * (kh + fuge)
    for (let y = 0; y < kh; y++) out.set(b.subarray(y * kw * 4, (y + 1) * kw * 4), ((oy + y) * W + ox) * 4)
  })
  return { data: out, w: W, h: H }
}
