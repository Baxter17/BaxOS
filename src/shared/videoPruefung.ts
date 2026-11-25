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

// ── Vergleich mit einer Referenz (Methode nach „reanimate“ von Niaz Morshed, MIT: gleich aufnehmen, messen, vergleichen) ──

/** Anteil der Zellen (zx × zy), die sich zwischen zwei Bildern deutlich ändern (0 bis 1). Hoch = Schnitt oder Schwenk. */
export function wechselAnteil(a: Klein, b: Klein, zx = 6, zy = 8, schwelle = 0.06): number {
  if (a.w !== b.w || a.h !== b.h) return 1
  const cw = Math.max(1, Math.floor(a.w / zx)), ch = Math.max(1, Math.floor(a.h / zy))
  let n = 0
  for (let cy = 0; cy < zy; cy++) {
    for (let cx = 0; cx < zx; cx++) {
      let s = 0, k = 0
      for (let y = cy * ch; y < Math.min(a.h, (cy + 1) * ch); y++) {
        for (let x = cx * cw; x < Math.min(a.w, (cx + 1) * cw); x++) {
          const i = (y * a.w + x) * 3
          s += Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) + Math.abs(a.data[i + 2] - b.data[i + 2]); k += 3
        }
      }
      if (k && s / k / 255 > schwelle) n++
    }
  }
  return n / (zx * zy)
}

/** Bildwechsel (Schnitte und schnelle Schwenks): Proben mit Anteil ≥ grenze, direkt aufeinanderfolgende zusammengefasst. */
export function bildwechsel(proben: { t: number; anteil: number }[], grenze = 0.6): number[] {
  const out: number[] = []
  let vorher = false
  for (const p of proben) {
    const ja = p.anteil >= grenze
    if (ja && !vorher) out.push(p.t)
    vorher = ja
  }
  return out
}

/** Häufigste Farben (Kanäle in Puffer-Reihenfolge B, G, R) mit Anteil, ähnliche zusammengefasst. */
export function palette(bilder: Klein[], n = 5): { hex: string; anteil: number }[] {
  const zaehl = new Map<number, { r: number; g: number; b: number; k: number }>()
  let gesamt = 0
  for (const b of bilder) {
    for (let i = 0; i < b.data.length; i += 3) {
      const B = b.data[i], G = b.data[i + 1], R = b.data[i + 2]
      const key = ((R >> 5) << 6) | ((G >> 5) << 3) | (B >> 5)
      const e = zaehl.get(key) ?? { r: 0, g: 0, b: 0, k: 0 }
      e.r += R; e.g += G; e.b += B; e.k++
      zaehl.set(key, e)
      gesamt++
    }
  }
  const hex = (e: { r: number; g: number; b: number; k: number }) => '#' + [e.r, e.g, e.b].map((v) => Math.round(v / e.k).toString(16).padStart(2, '0')).join('').toUpperCase()
  return [...zaehl.values()].sort((a, b) => b.k - a.k).slice(0, n).map((e) => ({ hex: hex(e), anteil: gesamt ? e.k / gesamt : 0 }))
}

/** Mittlere Helligkeit 0 bis 1. */
export function helligkeit(bilder: Klein[]): number {
  let s = 0, n = 0
  for (const b of bilder) for (let i = 0; i < b.data.length; i += 3) { s += 0.114 * b.data[i] + 0.587 * b.data[i + 1] + 0.299 * b.data[i + 2]; n++ }
  return n ? s / n / 255 : 0
}

/** Verlauf als Balken (▁ bis █), Werte gemeinsam skaliert über max. */
export function balken(werte: number[], max: number): string {
  const z = '▁▂▃▄▅▆▇█'
  return werte.map((v) => z[Math.max(0, Math.min(7, Math.round((v / (max || 1)) * 7)))]).join('')
}

/** Bild (BGRA, w × h) mittig auf eine schwarze Fläche kw × kh setzen (für die Kachel). */
export function mittig(buf: Uint8Array, w: number, h: number, kw: number, kh: number): Uint8Array {
  const out = new Uint8Array(kw * kh * 4)
  for (let i = 3; i < out.length; i += 4) out[i] = 255
  const ox = Math.max(0, Math.floor((kw - w) / 2)), oy = Math.max(0, Math.floor((kh - h) / 2))
  for (let y = 0; y < Math.min(h, kh); y++) out.set(buf.subarray(y * w * 4, y * w * 4 + Math.min(w, kw) * 4), ((oy + y) * kw + ox) * 4)
  return out
}

/** Größe eines Videos aus der Ausgabe von „ffmpeg -i“ (erster Videostrom). */
export function videoGroesse(ausgabe: string): { w: number; h: number } | null {
  const m = /Stream #[^\n]*Video:[^\n]*?\b(\d{2,5})x(\d{2,5})\b/.exec(ausgabe)
  return m ? { w: Number(m[1]), h: Number(m[2]) } : null
}
