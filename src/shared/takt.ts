/**
 * TAKT: Schläge in einer Musik messen, damit Schnitte genau auf dem Beat liegen. Rein, ohne Electron und ohne ffmpeg:
 * bekommt Mono-Samples und liefert Tempo, Schläge und den vermuteten Taktanfang.
 *
 * Verfahren wie in der Musikforschung üblich (Ellis 2007, „Beat Tracking by Dynamic Programming“, so auch in librosa):
 * 1. Einsatzkurve: spektraler Fluss (wie stark die Lautstärke je Frequenz von Fenster zu Fenster steigt).
 * 2. Tempo: Autokorrelation der Kurve, gewichtet um ein erwartetes Tempo (aus der Musikbeschreibung, sonst 120 BPM).
 * 3. Schläge: dynamische Programmierung, die starke Einsätze im passenden Abstand zu einer Kette verbindet.
 * 4. Taktanfang: die Lage (1 bis 4) mit dem meisten Bass auf den Schlägen.
 */

export interface Takt {
  /** Tempo in Schlägen je Minute, auf eine Nachkommastelle. */
  bpm: number
  /** Sekunden je Schlag. */
  periode: number
  /** Zeitpunkte der Schläge in Sekunden (auf ms gerundet), aufsteigend. */
  schlaege: number[]
  /** Index des ersten vermuteten Taktanfangs in schlaege (0 bis 3); jeder vierte Schlag danach ist eine „Eins“. */
  eins: number
  /** 0 bis 1: wie regelmäßig die Musik pulsiert. Unter TAKT_SICHER gibt es keinen klaren Beat (Flächen, Ambient). */
  sicherheit: number
  /** Gemessene Länge der Musik in Sekunden (höchstens TAKT_MAX_SEK). */
  laenge: number
}

/** Ab dieser Sicherheit legt BaxOS Schnitte auf die Schläge. */
export const TAKT_SICHER = 0.2
/** Abtastrate, mit der ffmpeg die Musik für die Messung liefert. */
export const TAKT_RATE = 22050
/** Höchstens so viele Sekunden Musik werden gemessen. */
export const TAKT_MAX_SEK = 600

const N = 1024
const HOP = 256
/** Der Fluss erreicht seinen Höchstwert etwas vor dem Schlag (11 ms); an Testmusik mit bekannten Schlägen gemessen. */
const FLUSS_VORLAUF = 0.011
const BPM_MIN = 60
const BPM_MAX = 200

const round = (x: number, d = 3): number => Math.round(x * 10 ** d) / 10 ** d

/** Tempo aus einer Beschreibung wie „treibender Beat, 120 BPM“ (60 bis 200), sonst null. */
export function bpmAusText(text: string | undefined): number | null {
  const m = /(\d{2,3}(?:[.,]\d+)?)\s*bpm/i.exec(text ?? '')
  if (!m) return null
  const v = Number(m[1].replace(',', '.'))
  return v >= BPM_MIN && v <= BPM_MAX ? v : null
}

/** Radix-2-FFT an Ort und Stelle (re, im haben Länge N, eine Zweierpotenz). */
function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      ;[re[i], re[j]] = [re[j], re[i]]
      ;[im[i], im[j]] = [im[j], im[i]]
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len
    const wr = Math.cos(ang)
    const wi = Math.sin(ang)
    for (let i = 0; i < n; i += len) {
      let cr = 1
      let ci = 0
      for (let k = 0; k < len / 2; k++) {
        const a = i + k
        const b = a + len / 2
        const xr = re[b] * cr - im[b] * ci
        const xi = re[b] * ci + im[b] * cr
        re[b] = re[a] - xr
        im[b] = im[a] - xi
        re[a] += xr
        im[a] += xi
        const t = cr * wr - ci * wi
        ci = cr * wi + ci * wr
        cr = t
      }
    }
  }
}

/**
 * Einsatzkurven: spektraler Fluss über alle Frequenzen (voll) und nur im Bass bis 150 Hz (bass), je Fenster
 * (HOP Samples). Fenster mittig: Wert i gehört zur Zeit i·HOP/rate.
 */
export function einsatzKurve(s: Float32Array, rate: number): { voll: Float64Array; bass: Float64Array; fps: number } {
  const frames = Math.max(0, Math.floor(s.length / HOP))
  const voll = new Float64Array(frames)
  const bass = new Float64Array(frames)
  const fenster = new Float64Array(N)
  for (let i = 0; i < N; i++) fenster[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N)
  const bins = N / 2 + 1
  const bassBis = Math.max(2, Math.round((150 * N) / rate))
  let vorher = new Float64Array(bins)
  let jetzt = new Float64Array(bins)
  const re = new Float64Array(N)
  const im = new Float64Array(N)
  for (let f = 0; f < frames; f++) {
    const start = f * HOP - N / 2
    for (let i = 0; i < N; i++) {
      const k = start + i
      re[i] = k >= 0 && k < s.length ? s[k] * fenster[i] : 0
      im[i] = 0
    }
    fft(re, im)
    let v = 0
    let b = 0
    for (let k = 0; k < bins; k++) {
      // Logarithmisch verdichtet, damit leise Instrumente auch zählen.
      jetzt[k] = Math.log1p(100 * Math.hypot(re[k], im[k]))
      const d = jetzt[k] - vorher[k]
      // Erstes Fenster gegen Stille: ein Schlag genau bei 0 s zählt auch.
      if (d > 0) {
        v += d
        if (k >= 1 && k <= bassBis) b += d
      }
    }
    voll[f] = v
    bass[f] = b
    ;[vorher, jetzt] = [jetzt, vorher]
  }
  return { voll, bass, fps: rate / HOP }
}

/** Gleitenden Mittelwert abziehen (Lautstärkeverlauf), nur Anstiege behalten, auf Standardabweichung 1. */
function normieren(x: Float64Array, breite: number): Float64Array {
  const n = x.length
  const out = new Float64Array(n)
  const pre = new Float64Array(n + 1)
  for (let i = 0; i < n; i++) pre[i + 1] = pre[i] + x[i]
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - breite)
    const b = Math.min(n, i + breite + 1)
    out[i] = Math.max(0, x[i] - (pre[b] - pre[a]) / (b - a))
  }
  let q = 0
  for (let i = 0; i < n; i++) q += out[i] * out[i]
  const sd = Math.sqrt(q / Math.max(1, n))
  if (sd > 0) for (let i = 0; i < n; i++) out[i] /= sd
  return out
}

/** Autokorrelation für Verschiebungen 0 … maxLag, je Paar gemittelt. */
function autokorrelation(o: Float64Array, maxLag: number): Float64Array {
  const r = new Float64Array(maxLag + 1)
  for (let lag = 0; lag <= maxLag; lag++) {
    let s = 0
    const m = o.length - lag
    for (let i = 0; i < m; i++) s += o[i] * o[i + lag]
    r[lag] = m > 0 ? s / m : 0
  }
  return r
}

/** Schlagabstand in Fenstern (mit Nachkommastellen) und Sicherheit. hint: erwartete BPM. */
function tempo(o: Float64Array, fps: number, hint: number | null): { lag: number; sicherheit: number } | null {
  const minLag = Math.floor((60 / BPM_MAX) * fps)
  const maxLag = Math.ceil((60 / BPM_MIN) * fps)
  if (o.length < maxLag * 3) return null
  const r = autokorrelation(o, Math.min(o.length - 1, maxLag * 2 + 2))
  if (!(r[0] > 0)) return null
  // Gewicht um das erwartete Tempo (log-Normal in Oktaven): mit Angabe eng, sonst breit um 120 BPM.
  const mitte = (60 / (hint ?? 120)) * fps
  const breite = hint ? 0.45 : 1.0
  let best = -1
  let bestScore = -Infinity
  for (let lag = minLag; lag <= maxLag; lag++) {
    const w = Math.exp(-0.5 * (Math.log2(lag / mitte) / breite) ** 2)
    // Doppelter Abstand stützt den Schlag (ein echter Beat wiederholt sich auch nach zwei Schlägen).
    const s = w * (r[lag] + 0.5 * (r[lag * 2] ?? 0))
    if (s > bestScore) {
      bestScore = s
      best = lag
    }
  }
  if (best < 0) return null
  // Höchster Punkt zwischen zwei Fenstern (Parabel durch die Nachbarn).
  const a = r[best - 1] ?? r[best]
  const b = r[best]
  const c = r[best + 1] ?? r[best]
  const nenner = a - 2 * b + c
  const fein = nenner < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / nenner)) : 0
  // Sicherheit aus der Kurve ohne Mittelwert: wie stark sie sich nach einem Schlag wiederholt (Rauschen ≈ 0).
  let mittel = 0
  for (let i = 0; i < o.length; i++) mittel += o[i]
  mittel /= o.length
  const z = o.map((x) => x - mittel)
  const rz = autokorrelation(z, Math.ceil(best + 1))
  const lagR = Math.round(best + fein)
  const sicherheit = rz[0] > 0 ? Math.max(0, Math.min(1, Math.max(rz[lagR] ?? 0, rz[best] ?? 0) / rz[0])) : 0
  return { lag: best + fein, sicherheit }
}

/**
 * Schläge als Kette starker Einsätze im Abstand periode (Fenster): jeder Schlag bekommt seinen Einsatz plus den besten
 * Vorgänger, abzüglich einer Strafe, je weiter der Abstand vom Tempo abweicht (Ellis 2007, Straffheit 100).
 */
function schlagKette(o: Float64Array, periode: number): { kette: number[]; lokal: Float64Array; grenze: number } {
  const n = o.length
  // Einsätze leicht weichzeichnen (Gauß über etwa 1/16 Schlag), damit kleine Verschiebungen nicht zählen.
  const halb = Math.max(1, Math.round(periode))
  const g: number[] = []
  for (let k = -halb; k <= halb; k++) g.push(Math.exp(-0.5 * ((k * 32) / periode) ** 2))
  const lokal = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    let s = 0
    for (let k = -halb; k <= halb; k++) {
      const j = i + k
      if (j >= 0 && j < n) s += o[j] * g[k + halb]
    }
    lokal[i] = s
  }
  const summe = new Float64Array(n)
  const zurueck = new Int32Array(n).fill(-1)
  const von = Math.round(periode / 2)
  const bis = Math.round(periode * 2)
  for (let i = 0; i < n; i++) {
    let best = -Infinity
    let bj = -1
    for (let d = von; d <= bis; d++) {
      const j = i - d
      if (j < 0) break
      const s = summe[j] - 100 * Math.log(d / periode) ** 2
      if (s > best) {
        best = s
        bj = j
      }
    }
    summe[i] = lokal[i] + (bj >= 0 && best > 0 ? best : 0)
    zurueck[i] = bj >= 0 && best > 0 ? bj : -1
  }
  // Schwach heißt: unter der Hälfte des quadratischen Mittels der geglätteten Einsätze (Stille, Ausklang).
  let q = 0
  for (let i = 0; i < n; i++) q += lokal[i] * lokal[i]
  const grenze = 0.5 * Math.sqrt(q / Math.max(1, n))
  // Letzter Schlag: der letzte deutliche Hochpunkt der Summe (über der Hälfte des Medians der Hochpunkte), der auf
  // einem echten Einsatz liegt. Nach dem letzten Schlag hat die Summe sonst einen Hochpunkt im leeren Raum.
  const hoch: number[] = []
  for (let i = 1; i < n - 1; i++) if (summe[i] > summe[i - 1] && summe[i] >= summe[i + 1] && lokal[i] >= grenze) hoch.push(i)
  if (!hoch.length) return { kette: [], lokal, grenze }
  const werte = hoch.map((i) => summe[i]).sort((a, b) => a - b)
  const median = werte[Math.floor(werte.length / 2)]
  let ende = hoch[hoch.length - 1]
  for (let k = hoch.length - 1; k >= 0; k--)
    if (summe[hoch[k]] >= 0.5 * median) {
      ende = hoch[k]
      break
    }
  const kette: number[] = []
  for (let i = ende; i >= 0; i = zurueck[i]) {
    kette.push(i)
    if (zurueck[i] < 0) break
  }
  kette.reverse()
  // Schwache Schläge am Anfang und Ende abschneiden.
  let a = 0
  let b = kette.length
  while (a < b && lokal[kette[a]] < grenze) a++
  while (b > a && lokal[kette[b - 1]] < grenze) b--
  return { kette: kette.slice(a, b), lokal, grenze }
}

/** Höchster Einsatz bis rad Fenster um i, mit Parabel durch die Nachbarn: Lage in Fenstern (mit Nachkommastellen) und Höhe. */
function spitze(o: Float64Array, i: number, rad: number): { at: number; hoehe: number } {
  const c0 = Math.max(0, Math.min(o.length - 1, Math.round(i)))
  let m = c0
  for (let d = -rad; d <= rad; d++) if ((o[c0 + d] ?? -1) > o[m]) m = c0 + d
  const a = o[m - 1] ?? o[m]
  const c = o[m + 1] ?? o[m]
  const nenner = a - 2 * o[m] + c
  const f = nenner < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / nenner)) : 0
  return { at: m + f, hoehe: o[m] }
}

/**
 * Erzeugte Musik hat ein festes Tempo. Liegt die Kette (fast) auf einer Geraden t = a + b·k, gilt das Gitter dieser
 * Geraden über die ganze Musik: Schläge ohne Einsatz bekommen ihren Gitterplatz, Schläge mit Einsatz rasten auf ihn
 * ein. Das richtet Ausreißer an den Rändern (ein Hi-Hat nach dem letzten Schlag) und Lücken. null, wenn das Tempo
 * schwankt (dann gilt die Kette).
 */
function gitter(kette: number[], periode: number, o: Float64Array, lokal: Float64Array, grenze: number): { schlaege: number[]; periode: number } | null {
  if (kette.length < 4) return null
  const idx = [0]
  for (let k = 1; k < kette.length; k++) idx.push(idx[k - 1] + Math.max(1, Math.round((kette[k] - kette[k - 1]) / periode)))
  let drin = kette.map((_, k) => k)
  let a = 0
  let b = periode
  for (let runde = 0; runde < 3; runde++) {
    const n = drin.length
    const mx = drin.reduce((s, k) => s + idx[k], 0) / n
    const my = drin.reduce((s, k) => s + kette[k], 0) / n
    let sxy = 0
    let sxx = 0
    for (const k of drin) {
      sxy += (idx[k] - mx) * (kette[k] - my)
      sxx += (idx[k] - mx) ** 2
    }
    if (!(sxx > 0)) return null
    b = sxy / sxx
    a = my - b * mx
    drin = kette.map((_, k) => k).filter((k) => Math.abs(kette[k] - (a + b * idx[k])) <= 0.1 * b)
    if (drin.length < 4) return null
  }
  if (drin.length < 0.8 * kette.length || Math.abs(b - periode) > 0.05 * periode) return null
  const out: number[] = []
  const rad = Math.max(2, Math.round(0.06 * b))
  for (let j = Math.ceil((-a - rad) / b); a + b * j < o.length; j++) {
    const g = a + b * j
    const s = spitze(o, g, rad)
    out.push(Math.max(0, s.hoehe >= 1 && Math.abs(s.at - g) <= rad ? s.at : g))
  }
  // Ränder ohne Musik (Stille, Ausklang) weglassen.
  const stark = (x: number): boolean => (lokal[Math.round(x)] ?? 0) >= grenze
  let von = 0
  let bis = out.length
  while (von < bis && !stark(out[von])) von++
  while (bis > von && !stark(out[bis - 1])) bis--
  return { schlaege: out.slice(von, bis), periode: b }
}

/** Ab diesem Verhältnis Bass zwischen den Schlägen zu Bass auf den Schlägen liegt die Kette auf dem Gegenschlag. */
const GEGENSCHLAG = 1.5
/** Fenster der Prüfung: so viele Schläge vor und nach dem geprüften. */
const GEGENSCHLAG_FENSTER = 4

/**
 * Offene Hi-Hats zwischen den Schlägen (typisch für Elektro) sind im vollen Fluss oft stärker als die Bassdrum, dann
 * rastet die Kette genau einen halben Schlag daneben ein, manchmal nur in einem Teil des Stücks (bis zu einem Break).
 * Die Bassdrum liegt fast immer auf dem Schlag: Hat in der Umgebung eines Schlags (± GEGENSCHLAG_FENSTER Schläge) die
 * Lage einen halben Schlag weiter deutlich mehr Bass, wandert er dorthin. Danach richtet das Gitter die Übergänge.
 */
function gegenschlag(pos: number[], lag: number, o: Float64Array, bassAn: (x: number) => number): number[] {
  if (pos.length < 4) return pos
  const halb = lag / 2
  const auf = pos.map(bassAn)
  const zwischen = pos.map((x) => bassAn(x + halb))
  const rad = Math.max(2, Math.round(0.06 * lag))
  const fein = (g: number): number => {
    const s = spitze(o, g, rad)
    return s.hoehe >= 1 && Math.abs(s.at - g) <= rad ? s.at : g
  }
  const neu: number[] = []
  let geaendert = false
  pos.forEach((x, i) => {
    let a = 0
    let z = 0
    let n = 0
    for (let j = Math.max(0, i - GEGENSCHLAG_FENSTER); j <= Math.min(pos.length - 1, i + GEGENSCHLAG_FENSTER); j++, n++) {
      a += auf[j]
      z += zwischen[j]
    }
    if (!(z > GEGENSCHLAG * a && z / n >= 0.5)) return void neu.push(x)
    geaendert = true
    // Vor dem ersten Schlag liegt dann noch einer (die Bassdrum vor dem ersten Hi-Hat).
    if (i === 0 && x - halb >= 0) neu.push(fein(x - halb))
    if (x + halb < o.length) neu.push(fein(x + halb))
  })
  if (!geaendert) return pos
  // Zwei Schläge, die am Übergang fast zusammenfallen, sind einer.
  const sortiert = neu.sort((x, y) => x - y).filter((x, i, a) => i === 0 || x - a[i - 1] > 0.3 * lag)
  // Ränder ohne Bassdrum (Vorlauf, Ausklang) weglassen.
  const stark = sortiert.map(bassAn)
  const mitte = [...stark].sort((x, y) => x - y)[Math.floor(stark.length / 2)]
  let von = 0
  let bis = sortiert.length
  while (von < bis && stark[von] < 0.5 * mitte) von++
  while (bis > von && stark[bis - 1] < 0.5 * mitte) bis--
  return sortiert.slice(von, bis)
}

/**
 * Tempo und Schläge einer Musik. samples: Mono, beliebige Rate (TAKT_RATE empfohlen). hint: erwartete BPM aus der
 * Beschreibung. null, wenn die Musik zu kurz (unter 4 s) oder still ist.
 */
export function taktAus(samples: Float32Array, rate: number, hint: number | null = null): Takt | null {
  if (!(rate > 0) || samples.length < rate * 4) return null
  const teil = samples.length > rate * TAKT_MAX_SEK ? samples.subarray(0, rate * TAKT_MAX_SEK) : samples
  const { voll, bass, fps } = einsatzKurve(teil, rate)
  const o = normieren(voll, Math.round(fps * 0.5))
  const t = tempo(o, fps, hint)
  if (!t) return null
  const { kette, lokal, grenze } = schlagKette(o, t.lag)
  if (kette.length < 2) return null
  const b = normieren(bass, Math.round(fps * 0.5))
  const bassAn = (x: number): number => {
    let m = 0
    for (let d = -2; d <= 2; d++) m = Math.max(m, b[Math.round(x) + d] ?? 0)
    return m
  }
  // Genauer als ein Fenster (11,6 ms): höchster Einsatz in der Nähe, Parabel durch die Nachbarn. Dann auf die Bassdrum.
  const genau = gegenschlag(
    kette.map((i) => spitze(o, i, 2).at),
    t.lag,
    o,
    bassAn
  )
  // Festes Tempo: Gitter über die ganze Musik. Sonst die Kette, Tempo aus dem Median der Abstände.
  const fest = gitter(genau, t.lag, o, lokal, grenze)
  const abst = genau.slice(1).map((x, i) => x - genau[i]).sort((a, b) => a - b)
  const lagF = fest?.periode ?? abst[Math.floor(abst.length / 2)] ?? t.lag
  const periode = lagF / fps
  const pos = fest?.schlaege ?? genau
  if (pos.length < 2) return null
  // Taktanfang: Lage mit dem meisten Bass (Bassdrum auf 1 und 3, die 1 meist am stärksten).
  const lage = [0, 0, 0, 0]
  pos.forEach((x, k) => {
    lage[k % 4] += bassAn(x)
  })
  const eins = lage.indexOf(Math.max(...lage))
  // Fester Vorlauf des Flusses: er steigt schon, wenn der Schlag den Rand des Fensters erreicht.
  const schlaege = pos.map((x) => round(Math.max(0, x / fps + FLUSS_VORLAUF)))
  return { bpm: round(60 / periode, 1), periode: round(periode, 4), schlaege, eins, sicherheit: round(t.sicherheit, 2), laenge: round(teil.length / rate) }
}

/** Kurzer Satz für die Werkzeuge: Tempo, Sicherheit, erste Schläge, Taktanfang. */
export function taktSatz(t: Takt): string {
  const de = (x: number, d = 2): string => x.toLocaleString('de-DE', { maximumFractionDigits: d })
  if (t.sicherheit < TAKT_SICHER) return `Kein klarer Beat gemessen (Sicherheit ${de(t.sicherheit)}): Schnitte frei setzen, nicht auf ein Raster.`
  const eins = t.schlaege[t.eins]
  return `Takt gemessen: ${de(t.bpm, 1)} BPM, ein Schlag alle ${de(t.periode, 3)} s, erster Schlag bei ${de(t.schlaege[0], 3)} s, Taktanfang vermutlich bei ${de(eins ?? t.schlaege[0], 3)} s (Sicherheit ${de(t.sicherheit)}).`
}

/** Raster für Schnitte: Schläge und die Achtel dazwischen (Achtel nur, wenn der Abstand zum Nachbarn passt). */
function raster(schlaege: number[]): { t: number; schlag: boolean }[] {
  const out: { t: number; schlag: boolean }[] = []
  schlaege.forEach((t, k) => {
    out.push({ t, schlag: true })
    const n = schlaege[k + 1]
    if (n !== undefined) out.push({ t: (t + n) / 2, schlag: false })
  })
  return out
}

/** Für das Einrasten: so weit darf ein Schnitt höchstens wandern (Sekunden). */
export const RASTER_TOLERANZ = { schlag: 0.18, achtel: 0.1 } as const
/** Kürzeste Szene nach dem Einrasten. */
export const RASTER_MIN_SZENE = 0.4
/** So weit darf das Ende eines Videos höchstens auf den nächsten Schlag wachsen. */
export const RASTER_ENDE = 0.6
/** So weit (Sekunden) darf die Musik höchstens vorgespult werden, damit ihre Schläge auf die Schnitte fallen. */
export const MUSIK_VERSATZ_MAX = 1.0

/**
 * Musik so weit vorspulen (versatz), dass möglichst viele Schnitte auf einem Schlag liegen. schnitte: Zeiten im Video.
 * Gleich gut: der kleinere Versatz. max: höchstens so weit (die Musik muss danach noch bis zum Ende reichen).
 * Liefert den Versatz in Sekunden (0 … MUSIK_VERSATZ_MAX).
 */
export function musikVersatz(schnitte: number[], schlaege: number[], max: number = MUSIK_VERSATZ_MAX): number {
  const grenze = Math.min(MUSIK_VERSATZ_MAX, Math.max(0, max))
  if (!schnitte.length || !schlaege.length) return 0
  const kandidaten = new Set<number>([0])
  for (const c of schnitte) for (const b of schlaege) if (b - c >= 0 && b - c <= grenze) kandidaten.add(round(b - c))
  let best = 0
  let bestWert = -Infinity
  for (const v of [...kandidaten].sort((a, b) => a - b)) {
    let treffer = 0
    let fehler = 0
    for (const c of schnitte) {
      let d = Infinity
      for (const b of schlaege) d = Math.min(d, Math.abs(b - v - c))
      if (d <= RASTER_TOLERANZ.schlag) {
        treffer++
        fehler += d
      }
    }
    // Erst die Zahl der Treffer, dann wie genau sie sitzen.
    const wert = treffer * 10 - fehler
    if (wert > bestWert + 1e-9) {
      bestWert = wert
      best = v
    }
  }
  return best
}

/**
 * Szenenwechsel auf das Raster legen: auf den nächsten Schlag (bis RASTER_TOLERANZ.schlag), sonst auf ein Achtel
 * (bis RASTER_TOLERANZ.achtel). Reihenfolge und Mindestlänge (RASTER_MIN_SZENE) bleiben. schlaege in Videozeit.
 * starr[i]: Szene i darf nicht kürzer werden als geplant (Motive und feste Szenen haben eine feste Animation; nur
 * freie Szenen bekommen ihre echte Länge und dürfen schrumpfen). Ein Wechsel nach einer starren Szene rückt darum nur
 * nach hinten, die folgenden rücken mit (höchstens RASTER_TOLERANZ.schlag insgesamt).
 * starts[0] bleibt 0. Liefert neue Startzeiten und wie viele auf einem Schlag bzw. Achtel liegen.
 */
export function aufRaster(starts: number[], schlaege: number[], starr: boolean[] = []): { starts: number[]; aufSchlag: number; aufAchtel: number } {
  const r = raster(schlaege)
  const out = [...starts]
  const minLaenge = (i: number): number => (starr[i] && i + 1 < starts.length ? Math.max(RASTER_MIN_SZENE, starts[i + 1] - starts[i]) : RASTER_MIN_SZENE)
  let aufSchlag = 0
  let aufAchtel = 0
  for (let i = 1; i < out.length; i++) {
    const c = starts[i]
    const unten = out[i - 1] + minLaenge(i - 1) - 1e-9
    // Eine elastische Szene i darf durch einen späteren Start nicht unter die Mindestlänge fallen; eine starre rückt
    // als Ganzes nach hinten (der nächste Wechsel folgt über unten).
    const oben = starr[i] ? Infinity : (starts[i + 1] ?? Infinity) - RASTER_MIN_SZENE
    let ziel: { t: number; schlag: boolean } | null = null
    let dz = Infinity
    for (const x of r) {
      if (x.t < unten || x.t > oben) continue
      const d = Math.abs(x.t - c)
      const tol = x.schlag ? RASTER_TOLERANZ.schlag : RASTER_TOLERANZ.achtel
      if (d > tol) continue
      // Schläge gehen vor: ein Achtel gewinnt nur, wenn er deutlich näher liegt.
      const kosten = x.schlag ? d : d + 0.06
      if (kosten < dz) {
        dz = kosten
        ziel = x
      }
    }
    if (!ziel) {
      out[i] = round(Math.max(c, unten))
      continue
    }
    out[i] = round(ziel.t)
    if (ziel.schlag) aufSchlag++
    else aufAchtel++
  }
  return { starts: out, aufSchlag, aufAchtel }
}

/** Ende eines Videos auf den nächsten Schlag verlängern, wenn er höchstens RASTER_ENDE entfernt liegt. */
export function endeAufSchlag(ende: number, schlaege: number[]): number {
  const n = schlaege.find((b) => b >= ende - 1e-6)
  return n !== undefined && n - ende <= RASTER_ENDE ? round(n) : ende
}

/** Nominelles Raster aus einem Tempo (für Probebilder ohne Musik): Schläge ab 0 bis dauer. */
export function nominellesRaster(bpm: number, dauer: number): number[] {
  const p = 60 / bpm
  const out: number[] = []
  for (let t = 0; t <= dauer + 1e-6 && out.length < 2000; t += p) out.push(round(t))
  return out
}

/** Inhalt von <name>.takt.json neben einer Musik im Remotion-Projekt: Schläge und Taktanfänge in Sekunden. */
export function taktJson(t: Takt): string {
  const sicher = t.sicherheit >= TAKT_SICHER
  return JSON.stringify(
    {
      bpm: t.bpm,
      periode: t.periode,
      sicherheit: t.sicherheit,
      klarerBeat: sicher,
      schlaege: sicher ? t.schlaege : [],
      taktanfaenge: sicher ? t.schlaege.filter((_, k) => k >= t.eins && (k - t.eins) % 4 === 0) : [],
      hinweis: sicher
        ? 'Sekunden ab Beginn der Datei. Frame = Math.round(Sekunde * fps). Schnitte und Akzente auf schlaege, große Wechsel auf taktanfaenge (geschätzt aus dem Bass).'
        : 'Kein klarer Beat gemessen: Schnitte frei nach Bild und Erzähler setzen.'
    },
    null,
    2
  )
}