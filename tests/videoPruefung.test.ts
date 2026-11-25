import { describe, expect, it } from 'vitest'
import { verkleinern, aenderung, stillstaende, bewegungJeSzene, kachel, verkleinernBild } from '../src/shared/videoPruefung'

const bild = (w: number, h: number, f: (x: number, y: number) => number) => {
  const b = new Uint8Array(w * h * 4)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = f(x, y); b.set([v, v, v, 255], (y * w + x) * 4) }
  return b
}

describe('Bewegungsprüfung', () => {
  it('kleine lokale Änderung zählt (Zelle statt ganzes Bild)', () => {
    const a = verkleinern(bild(120, 160, () => 0), 120, 160, 4)
    const b = verkleinern(bild(120, 160, (x, y) => (x < 20 && y < 20 ? 255 : 0)), 120, 160, 4)
    expect(a.w).toBe(30)
    expect(aenderung(a, a)).toBe(0)
    expect(aenderung(a, b)).toBeGreaterThan(0.5)
  })
  it('findet Stillstand ab 0,75 s und markiert den ruhigen Schluss', () => {
    const szenen = [{ i: 0, a: 0, b: 3 }, { i: 1, a: 3, b: 6 }]
    const d = [0.1, 0.1, 0.001, 0.001, 0.001, 0.1, 0.1, 0.1, 0.1, 0.001, 0.001, 0.001, 0.001, 0.001, 0.001, 0.001, 0.001, 0.001, 0.001, 0.001, 0.001, 0.001, 0.001, 0.001]
    const proben = d.map((x, k) => ({ t: (k + 1) / 4, d: x }))
    const s = stillstaende(proben, 0.25, szenen, 6)
    expect(s).toEqual([{ szene: 1, von: 0.5, bis: 1.25, schluss: false }, { szene: 2, von: 2.25, bis: 6, schluss: true }])
    expect(stillstaende(proben.slice(0, 4), 0.25, szenen, 6)).toEqual([])
  })
  it('bewertet die Bewegung je Szene', () => {
    const b = bewegungJeSzene([{ t: 1, d: 0.2 }, { t: 2, d: 0.001 }], [{ i: 0, a: 0, b: 1.5 }, { i: 1, a: 1.5, b: 3 }], 0.25)
    expect(b.map((x) => x.wort)).toEqual(['viel', 'kaum'])
  })
  it('die Probe über den Schnitt zählt nicht zur neuen Szene', () => {
    // Statische Szene ab 1,0 s: die Probe bei 1,1 misst 0,9 → 1,1 (den Schnitt) und fällt heraus.
    const b = bewegungJeSzene([{ t: 1.1, d: 0.5 }, { t: 1.35, d: 0 }, { t: 1.6, d: 0 }], [{ i: 0, a: 0, b: 1 }, { i: 1, a: 1, b: 1.8 }], 0.25)
    expect(b[1].wort).toBe('kaum')
  })
  it('Kachel: Maße mit Fuge, auch für 4:5', () => {
    const k = kachel(Array.from({ length: 12 }, () => verkleinernBild(new Uint8Array(1080 * 1350 * 4), 1080, 1350, 4)), 270, 337, 6)
    expect([k.w, k.h]).toEqual([6 * 270 + 5 * 4, 2 * 337 + 4])
    expect(k.data.length).toBe(k.w * k.h * 4)
  })
})

describe('Vergleich mit Referenz', () => {
  it('Bildwechsel, Palette, Helligkeit, Balken', async () => {
    const { wechselAnteil, bildwechsel, palette, helligkeit, balken } = await import('../src/shared/videoPruefung')
    const schwarz = verkleinern(bild(60, 80, () => 0), 60, 80, 2)
    const weiss = verkleinern(bild(60, 80, () => 255), 60, 80, 2)
    expect(wechselAnteil(schwarz, weiss)).toBe(1)
    expect(wechselAnteil(schwarz, schwarz)).toBe(0)
    expect(bildwechsel([{ t: 0.1, anteil: 0.1 }, { t: 0.2, anteil: 0.9 }, { t: 0.3, anteil: 0.8 }, { t: 0.4, anteil: 0.1 }, { t: 0.5, anteil: 0.7 }])).toEqual([0.2, 0.5])
    expect(palette([schwarz, weiss], 2).map((p) => [p.hex, p.anteil])).toEqual([['#000000', 0.5], ['#FFFFFF', 0.5]])
    expect(helligkeit([weiss])).toBeCloseTo(1, 5)
    expect(balken([0, 5, 10], 10)).toBe('▁▅█')
  })
})
