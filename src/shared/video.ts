/*
 * VIDEO: festes Schema für Videos des Content-Teams. Die KI schreibt nur ein Drehbuch (Szenen mit Typ, Text,
 * Board-Karte und Erzählersatz). Wie eine Szene aussieht, legen die Vorlagen in resources/video fest.
 * So folgt jedes Video demselben Aufbau. Hier: Prüfung des Drehbuchs, Zeitplan, Untertitel. Rein, ohne Electron.
 */

export type VideoFormat = '9:16' | '4:5'
export type Kamera = 'ruhig' | 'rein' | 'raus' | 'schwenk'
export type Farbe = 'blau' | 'gruen' | 'rot' | 'orange'
/** Linien-Symbole der Vorlage (resources/video/symbols.js). */
export const SYMBOLE = ['haken', 'uhr', 'dokument', 'euro', 'haus', 'lupe', 'kalender', 'warnung', 'pokal', 'stern', 'schloss', 'glocke', 'handy', 'ordner', 'wachstum', 'frage', 'beleg', 'sparschwein', 'blitz', 'funken', 'liste', 'schutz'] as const
export type Symbol = (typeof SYMBOLE)[number]
/** Stelle auf dem (letzten) Screen, Anteil 0 bis 1 von links und oben. */
export interface Punkt {
  x: number
  y: number
}

/** Optional in jeder Szene: Geräusch von Openverse zum Szenenbeginn („openverse:<id>“). */
export type Szene = SzeneBasis & { geraeusch?: string; uebergang?: Uebergang }
/** Übergang in diese Szene. Ohne Angabe wechseln zoom, schieben und kreis ab. */
export type Uebergang = 'zoom' | 'schieben' | 'kreis' | 'wisch' | 'schnitt'
export const UEBERGAENGE = ['zoom', 'schieben', 'kreis', 'wisch', 'schnitt'] as const
type SzeneBasis =
  | { typ: 'hook'; text: string; zeile2?: string; karte?: string; sprecher: string }
  | { typ: 'bild'; karte: string; titel?: string; zeile2?: string; kamera?: Kamera; sprecher: string }
  | { typ: 'clip'; karte: string; von?: number; titel?: string; zeile2?: string; sprecher: string }
  | { typ: 'zahl'; wert: string; label: string; titel?: string; farbe?: Farbe; karte?: string; sprecher: string }
  | { typ: 'liste'; titel: string; punkte: string[]; sprecher: string }
  | { typ: 'aussage'; text: string; zeile2?: string; sprecher: string }
  | { typ: 'symbol'; symbol: Symbol; text: string; sprecher: string }
  /** Produkt-Szene nach der Claude-Referenz: Handy in 3D, 1 bis 3 Screens nacheinander, Satz daneben, optional Tippen und Zoom. */
  | { typ: 'screen'; karten: string[]; text: string; seite: 'links' | 'rechts'; tipp?: Punkt; zoom?: Punkt; sprecher: string }
  | { typ: 'outro'; marke: string; claim: string; cta?: string; url?: string; karte?: string; sprecher?: string }

/** Stil aus dem Video-Editor. Alles optional: Drehbücher der Teams kommen ohne aus und sehen aus wie bisher. */
export interface VideoStil {
  /** ruhig = wie bisher, dynamisch = schnellere Übergänge und Wortaufbau. */
  motion?: 'ruhig' | 'dynamisch'
  /** Darstellung der Screens: Handy in 3D (Standard), flach ohne Kippen, Vollbild. */
  darstellung?: 'handy' | 'flach' | 'vollbild'
  ringe?: boolean
  leuchten?: boolean
  koernung?: boolean
  /** Untertitel ein- oder ausschalten. Ohne Angabe: nur mit Erzähler. */
  untertitel?: boolean
  /** Mindestdauer einer Szene in Sekunden (1,2 bis 6). */
  tempo?: number
}
export const STIL_TEMPO = { min: 1.2, max: 6 } as const

export interface Drehbuch {
  stil?: VideoStil
  titel: string
  format: VideoFormat
  /** ruhig = eingebaute Musik, keine, oder ein Stück von Openverse („openverse:<id>“). */
  musik: 'ruhig' | 'keine' | `openverse:${string}`
  /** false = ohne Erzählerstimme; die sprecher-Sätze stehen dann nur als Untertitel im Bild. */
  erzaehler: boolean
  szenen: Szene[]
}

/** Verweis auf ein Stück bei Openverse. */
export const OPENVERSE_REF = /^openverse:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i

export const SZENEN_TYPEN = ['hook', 'screen', 'bild', 'clip', 'zahl', 'liste', 'aussage', 'symbol', 'outro'] as const
export const MAX_SZENEN = 12
export const MAX_SPRECHER = 240
export const MAX_SPRECHER_GESAMT = 1100
/** Zeichen je Textzeile im Bild (84 px Inter, 920 px Breite). */
export const MAX_ZEILE = 30
/** Sprechtempo ohne Erzähler (Wörter je Sekunde), für die geschätzten Szenenlängen. */
export const WORTE_PRO_SEKUNDE = 2.4

const str = (v: unknown): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '')
const words = (s: string): number => (s ? s.split(' ').length : 0)

/**
 * Prüft ein Drehbuch vom Agenten. Gibt das bereinigte Drehbuch oder eine Liste klarer Fehler zurück,
 * mit denen der Agent es selbst richten kann.
 */
export function parseDrehbuch(raw: unknown): { ok: true; drehbuch: Drehbuch } | { ok: false; fehler: string[] } {
  const f: string[] = []
  let v = raw
  if (typeof v === 'string') {
    try {
      v = JSON.parse(v)
    } catch {
      return { ok: false, fehler: ['Das Drehbuch ist kein gültiges JSON.'] }
    }
  }
  if (!v || typeof v !== 'object') return { ok: false, fehler: ['Das Drehbuch fehlt.'] }
  const o = v as Record<string, unknown>
  const titel = str(o.titel).slice(0, 120)
  if (!titel) f.push('titel fehlt.')
  const format: VideoFormat = o.format === '4:5' ? '4:5' : '9:16'
  if (o.format !== undefined && o.format !== '9:16' && o.format !== '4:5') f.push('format muss "9:16" oder "4:5" sein.')
  const ov = typeof o.musik === 'string' ? OPENVERSE_REF.exec(o.musik.trim()) : null
  const musik: Drehbuch['musik'] = o.musik === 'keine' ? 'keine' : ov ? `openverse:${ov[1].toLowerCase()}` : 'ruhig'
  if (typeof o.musik === 'string' && o.musik.startsWith('openverse') && !ov) f.push('musik: Openverse-Stücke als "openverse:<id>" angeben (ID aus musik_suchen).')
  const roh = Array.isArray(o.szenen) ? o.szenen : []
  if (roh.length < 1) f.push('Mindestens eine Szene.')
  if (roh.length > MAX_SZENEN) f.push(`Höchstens ${MAX_SZENEN} Szenen.`)
  const szenen: Szene[] = []
  roh.slice(0, MAX_SZENEN).forEach((x, i) => {
    const n = `Szene ${i + 1}`
    if (!x || typeof x !== 'object') return void f.push(`${n}: ist kein Objekt.`)
    const s = x as Record<string, unknown>
    const typ = s.typ
    if (!SZENEN_TYPEN.includes(typ as (typeof SZENEN_TYPEN)[number])) return void f.push(`${n}: typ muss einer von ${SZENEN_TYPEN.join(', ')} sein.`)
    const sprecher = str(s.sprecher)
    if (typ !== 'outro' && !sprecher) f.push(`${n}: sprecher fehlt (der Satz des Erzählers zu dieser Szene).`)
    if (sprecher.length > MAX_SPRECHER) f.push(`${n}: sprecher ist länger als ${MAX_SPRECHER} Zeichen. Teile die Szene.`)
    const karte = str(s.karte) || undefined
    const titelS = str(s.titel) || undefined
    const zeile2 = str(s.zeile2) || undefined
    if (typ !== 'liste' && titelS && titelS.length > MAX_ZEILE) f.push(`${n}: titel hat höchstens ${MAX_ZEILE} Zeichen (eine Zeile im Bild).`)
    if (zeile2 && zeile2.length > MAX_ZEILE) f.push(`${n}: zeile2 hat höchstens ${MAX_ZEILE} Zeichen (eine Zeile im Bild).`)
    if (typ === 'liste' && titelS && titelS.length > MAX_ZEILE) f.push(`${n}: titel hat höchstens ${MAX_ZEILE} Zeichen.`)
    switch (typ) {
      case 'hook': {
        const text = str(s.text)
        if (!text) f.push(`${n}: text fehlt.`)
        if (words(text) > 4) f.push(`${n}: Der Hook hat höchstens 4 Wörter.`)
        szenen.push({ typ, text: text.toUpperCase(), ...(zeile2 ? { zeile2 } : {}), ...(karte ? { karte } : {}), sprecher })
        break
      }
      case 'bild':
      case 'clip': {
        if (!karte) f.push(`${n}: karte fehlt (ID einer ${typ === 'bild' ? 'Bild' : 'Video'}-Karte aus dem Board).`)
        const base = { karte: karte ?? '', ...(titelS ? { titel: titelS } : {}), ...(zeile2 ? { zeile2 } : {}), sprecher }
        if (typ === 'bild') {
          const kamera = (['ruhig', 'rein', 'raus', 'schwenk'] as const).find((k) => k === s.kamera) ?? 'rein'
          szenen.push({ typ, ...base, kamera })
        } else {
          const von = typeof s.von === 'number' && Number.isFinite(s.von) && s.von >= 0 ? s.von : 0
          szenen.push({ typ, ...base, von })
        }
        break
      }
      case 'zahl': {
        const wert = str(s.wert).slice(0, 18)
        const label = str(s.label).slice(0, 40)
        if (!wert) f.push(`${n}: wert fehlt (z. B. "480,00 €").`)
        if (!label) f.push(`${n}: label fehlt (Micro-Label über der Zahl).`)
        const farbe = (['blau', 'gruen', 'rot', 'orange'] as const).find((k) => k === s.farbe)
        szenen.push({ typ, wert, label, ...(titelS ? { titel: titelS } : {}), ...(farbe ? { farbe } : {}), ...(karte ? { karte } : {}), sprecher })
        break
      }
      case 'liste': {
        const punkte = (Array.isArray(s.punkte) ? s.punkte : []).map(str).filter(Boolean)
        if (!titelS) f.push(`${n}: titel fehlt.`)
        if (punkte.length < 2 || punkte.length > 5) f.push(`${n}: 2 bis 5 punkte.`)
        if (punkte.some((p) => p.length > 42)) f.push(`${n}: Jeder Punkt hat höchstens 42 Zeichen.`)
        szenen.push({ typ, titel: titelS ?? '', punkte: punkte.slice(0, 5).map((p) => p.slice(0, 42)), sprecher })
        break
      }
      case 'aussage': {
        const text = str(s.text)
        if (!text) f.push(`${n}: text fehlt.`)
        if (text.length > 48) f.push(`${n}: text hat höchstens 48 Zeichen (höchstens drei Zeilen im Bild).`)
        szenen.push({ typ, text, ...(zeile2 ? { zeile2 } : {}), sprecher })
        break
      }
      case 'screen': {
        const karten = (Array.isArray(s.karten) ? s.karten : karte ? [karte] : []).map(str).filter(Boolean)
        const text = str(s.text)
        if (karten.length < 1 || karten.length > 3) f.push(`${n}: karten sind 1 bis 3 Bild-Karten (Screens), die nacheinander im Handy erscheinen.`)
        if (!text) f.push(`${n}: text fehlt (kurzer Satz neben dem Handy, z. B. "Track The Traders").`)
        if (text.length > 40) f.push(`${n}: text hat höchstens 40 Zeichen.`)
        const punkt = (v: unknown, name: string): Punkt | undefined => {
          if (v === undefined || v === null) return undefined
          const o = v as Record<string, unknown>
          const x = Number(o?.x)
          const y = Number(o?.y)
          if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) {
            f.push(`${n}: ${name} braucht x und y zwischen 0 und 1 (Anteil des Screens von links und oben).`)
            return undefined
          }
          return { x, y }
        }
        const tipp = punkt(s.tipp, 'tipp')
        const zoom = punkt(s.zoom, 'zoom')
        szenen.push({ typ, karten: karten.slice(0, 3), text, seite: s.seite === 'links' ? 'links' : 'rechts', ...(tipp ? { tipp } : {}), ...(zoom ? { zoom } : {}), sprecher })
        break
      }
      case 'symbol': {
        const text = str(s.text)
        const symbol = SYMBOLE.find((k) => k === s.symbol)
        if (!symbol) f.push(`${n}: symbol muss einer von ${SYMBOLE.join(', ')} sein.`)
        if (!text) f.push(`${n}: text fehlt.`)
        if (text.length > 48) f.push(`${n}: text hat höchstens 48 Zeichen.`)
        szenen.push({ typ, symbol: symbol ?? 'haken', text, sprecher })
        break
      }
      case 'outro': {
        const marke = str(s.marke).slice(0, 40)
        const claim = str(s.claim).slice(0, 70)
        if (!marke) f.push(`${n}: marke fehlt (Name der Marke).`)
        if (!claim) f.push(`${n}: claim fehlt.`)
        const cta = str(s.cta).slice(0, 40) || undefined
        const url = str(s.url).slice(0, 60) || undefined
        szenen.push({ typ, marke, claim, ...(cta ? { cta } : {}), ...(url ? { url } : {}), ...(karte ? { karte } : {}), ...(sprecher ? { sprecher } : {}) })
        break
      }
    }
    if (s.uebergang !== undefined && szenen.length) {
      const u = UEBERGAENGE.find((x) => x === s.uebergang)
      if (!u) f.push(`${n}: uebergang ist einer von ${UEBERGAENGE.join(', ')}.`)
      else szenen[szenen.length - 1].uebergang = u
    }
    const g = str(s.geraeusch)
    if (g && szenen.length) {
      const m = OPENVERSE_REF.exec(g)
      if (!m) f.push(`${n}: geraeusch als "openverse:<id>" angeben (ID aus musik_suchen mit art geraeusch).`)
      else szenen[szenen.length - 1].geraeusch = `openverse:${m[1].toLowerCase()}`
    }
  })
  // Hook vorn und Outro hinten sind die Regel für ganze Videos (Skill), aber kein Muss: Ein Outro allein, ein
  // Intro oder ein einzelner Clip sind erlaubt. Steht ein Outro, dann am Ende.
  if (szenen.some((s, i) => s.typ === 'outro' && i !== szenen.length - 1)) f.push('Das outro steht am Ende.')
  if (szenen.filter((s) => s.typ === 'hook').length > 1) f.push('Nur ein hook pro Video.')
  if (szenen.filter((s) => s.typ === 'outro').length > 1) f.push('Nur ein outro pro Video.')
  const gesamt = szenen.reduce((n, s) => n + (s.sprecher?.length ?? 0), 0)
  if (gesamt > MAX_SPRECHER_GESAMT) f.push(`Der Erzählertext ist zusammen länger als ${MAX_SPRECHER_GESAMT} Zeichen (etwa 60 s). Kürze ihn.`)
  if (f.length) return { ok: false, fehler: f }
  const stil = parseStil(o.stil)
  return { ok: true, drehbuch: { titel, format, musik, erzaehler: o.erzaehler !== false, szenen, ...(stil ? { stil } : {}) } }
}

/** Stil nur mit gültigen Werten übernehmen, Unbekanntes fällt still weg. */
export function parseStil(v: unknown): VideoStil | undefined {
  if (!v || typeof v !== 'object') return undefined
  const o = v as Record<string, unknown>
  const out: VideoStil = {}
  if (o.motion === 'ruhig' || o.motion === 'dynamisch') out.motion = o.motion
  if (o.darstellung === 'handy' || o.darstellung === 'flach' || o.darstellung === 'vollbild') out.darstellung = o.darstellung
  for (const k of ['ringe', 'leuchten', 'koernung', 'untertitel'] as const) if (typeof o[k] === 'boolean') out[k] = o[k] as boolean
  if (typeof o.tempo === 'number' && Number.isFinite(o.tempo)) out.tempo = Math.min(STIL_TEMPO.max, Math.max(STIL_TEMPO.min, Math.round(o.tempo * 10) / 10))
  return Object.keys(out).length ? out : undefined
}

/** Karten-IDs, die das Drehbuch braucht, mit der erwarteten Art. */
export function cardsOf(d: Drehbuch): { id: string; kind: 'image' | 'video'; szene: number }[] {
  const out: { id: string; kind: 'image' | 'video'; szene: number }[] = []
  d.szenen.forEach((s, i) => {
    if (s.typ === 'screen') for (const k of s.karten) out.push({ id: k, kind: 'image', szene: i })
    else if (s.typ === 'clip') out.push({ id: s.karte, kind: 'video', szene: i })
    else if ('karte' in s && s.karte) out.push({ id: s.karte, kind: 'image', szene: i })
  })
  return out
}

/** Erzählertext als ein Stück, mit dem Zeichenbereich jeder Szene. */
export function narration(d: Drehbuch): { text: string; ranges: ({ from: number; to: number } | null)[] } {
  let text = ''
  const ranges = d.szenen.map((s) => {
    const t = s.sprecher?.trim()
    if (!t) return null
    if (text) text += ' '
    const from = text.length
    text += t
    return { from, to: text.length }
  })
  return { text, ranges }
}

/** Antwort von ElevenLabs „with-timestamps“: ein Eintrag je Zeichen. */
export interface Alignment {
  characters: string[]
  character_start_times_seconds: number[]
  character_end_times_seconds: number[]
}

export interface Wort {
  w: string
  a: number
  b: number
}

/** Wörter mit Start- und Endzeit aus der Zeichen-Ausrichtung. Zeitversatz `off` (Vorlauf vor dem Erzähler). */
export function wordsFromAlignment(al: Alignment, off = 0): (Wort & { i: number })[] {
  const out: (Wort & { i: number })[] = []
  let cur: (Wort & { i: number }) | null = null
  al.characters.forEach((c, i) => {
    const a = (al.character_start_times_seconds[i] ?? 0) + off
    const b = (al.character_end_times_seconds[i] ?? a) + off
    if (/\s/.test(c)) {
      if (cur) out.push(cur)
      cur = null
      return
    }
    if (!cur) cur = { w: c, a, b, i }
    else {
      cur.w += c
      cur.b = b
    }
  })
  if (cur) out.push(cur)
  return out
}

export interface SzenePlan {
  i: number
  a: number
  b: number
}

/** Abschnitt der Erzählerspur: [from, to) in der Spur, im Video ab `at`. */
export interface VoSeg {
  from: number
  to: number
  at: number
}

export interface Zeitplan {
  dauer: number
  szenen: SzenePlan[]
  /** Untertitel: [von, bis, Text]. */
  subs: [number, number, string][]
  /** Zeitversatz des Erzählers im Video. */
  voOffset: number
  /** Die Erzählerspur in Abschnitten je Szene. Muss eine Szene länger stehen als ihr Satz, rückt der Rest nach. */
  voSegs: VoSeg[]
}

export const VO_VORLAUF = 0.35
export const OUTRO_NACHLAUF = 2.6
export const MIN_SZENE = 1.6

/** Untertitel-Stücke: höchstens ~22 Zeichen, Satzende bricht immer. */
export function chunkWords(ws: Wort[], max = 22): Wort[][] {
  const out: Wort[][] = []
  let cur: Wort[] = []
  const len = (xs: Wort[]): number => xs.map((x) => x.w).join(' ').length
  for (const w of ws) {
    if (cur.length && len([...cur, w]) > max) {
      out.push(cur)
      cur = []
    }
    cur.push(w)
    if (/[.!?:]$/.test(w.w)) {
      out.push(cur)
      cur = []
    }
  }
  if (cur.length) out.push(cur)
  return out
}

/** Passt die Ausrichtung Zeichen für Zeichen zum gesendeten Text? Sonst landen Wörter in falschen Szenen. */
export function alignmentMatches(al: Alignment | null | undefined, text: string): boolean {
  return !!al && al.characters.join('') === text && al.character_start_times_seconds.length === al.characters.length && al.character_end_times_seconds.length === al.characters.length
}

/**
 * Zeitplan des Videos. Jede Szene beginnt kurz vor ihrem ersten gesprochenen Wort und dauert mindestens
 * MIN_SZENE. Ist ein Satz kürzer, rückt alles Folgende (Bild, Ton, Untertitel) um die Differenz nach:
 * Die Erzählerspur wird dazu an den Szenengrenzen geteilt (voSegs). Das Outro läuft OUTRO_NACHLAUF nach.
 * Ohne Ausrichtung: Wörter im festen Tempo geschätzt.
 */
export function buildZeitplan(d: Drehbuch, al?: Alignment | null): Zeitplan {
  const { text, ranges } = narration(d)
  const n = d.szenen.length
  // Wörter in Spurzeit (ohne Vorlauf).
  let ws: (Wort & { i: number })[] = []
  if (al && alignmentMatches(al, text)) {
    ws = wordsFromAlignment(al, 0)
  } else {
    let t = 0
    const per = 1 / WORTE_PRO_SEKUNDE
    let pos = 0
    ranges.forEach((r) => {
      if (!r) return
      for (const w of text.slice(r.from, r.to).split(' ')) {
        const i = text.indexOf(w, pos)
        pos = i + w.length
        ws.push({ w, a: t, b: t + per * 0.9, i })
        t += per
      }
      t += 0.25
    })
  }
  const span = ranges.map((r) => {
    if (!r) return null
    const inside = ws.filter((w) => w.i >= r.from && w.i < r.to)
    return inside.length ? { a: inside[0].a, b: inside[inside.length - 1].b, words: inside } : null
  })
  // Schnittpunkte in der Spur: Mitte der Pause zwischen zwei gesprochenen Szenen.
  const spoken = span.map((x, i) => (x ? i : -1)).filter((i) => i >= 0)
  const cutBefore = new Map<number, number>()
  spoken.forEach((i, k) => {
    if (k === 0) return cutBefore.set(i, 0)
    const prev = span[spoken[k - 1]]!
    cutBefore.set(i, (prev.b + span[i]!.a) / 2)
  })
  // Ohne Erzähler muss der Text im Bild lesbar sein: Szenen stehen etwas länger.
  const MIN = d.stil?.tempo ?? (d.erzaehler === false ? 2.2 : MIN_SZENE)
  const starts: number[] = []
  const shifts: number[] = []
  let shift = 0
  let last = 0
  let prevSpeechEnd = 0
  for (let i = 0; i < n; i++) {
    const sp = span[i]
    let a: number
    if (i === 0) a = 0
    else if (sp) {
      const want = VO_VORLAUF + shift + sp.a - 0.15
      a = Math.max(last + MIN, want)
      shift += a - want
    } else a = Math.max(last + MIN, prevSpeechEnd + 0.25)
    shifts.push(shift)
    if (sp) prevSpeechEnd = VO_VORLAUF + shift + sp.b
    starts.push(a)
    last = a
  }
  const dauer = Math.max(starts[n - 1] + OUTRO_NACHLAUF, prevSpeechEnd + OUTRO_NACHLAUF)
  const szenen = starts.map((a, i) => ({ i, a: round(a), b: round(i + 1 < n ? starts[i + 1] : dauer) }))
  const voSegs: VoSeg[] = []
  spoken.forEach((i, k) => {
    const from = cutBefore.get(i) ?? 0
    const to = k + 1 < spoken.length ? cutBefore.get(spoken[k + 1])! : span[i]!.b + 1.5
    voSegs.push({ from: round(from), to: round(to), at: round(VO_VORLAUF + shifts[i] + from) })
  })
  const subs: [number, number, string][] = []
  // Ohne Erzähler keine Untertitel: Sie würden nur den Bildtext wiederholen.
  // Der Editor kann sie ausdrücklich ein- oder ausschalten.
  if (d.stil?.untertitel ?? d.erzaehler !== false) spoken.forEach((si) => {
    const off = VO_VORLAUF + shifts[si]
    const parts = chunkWords(span[si]!.words)
    parts.forEach((p, k) => {
      const a = Math.max(p[0].a + off, szenen[si].a)
      const b = Math.min(k + 1 < parts.length ? parts[k + 1][0].a + off : p[p.length - 1].b + off + 0.25, szenen[si].b)
      if (b > a) subs.push([round(a), round(b), p.map((x) => x.w).join(' ')])
    })
  })
  return { dauer: round(dauer), szenen, subs, voOffset: VO_VORLAUF, voSegs }
}

const round = (x: number): number => Math.round(x * 1000) / 1000

export function stageSize(f: VideoFormat): { w: number; h: number } {
  return f === '4:5' ? { w: 1080, h: 1350 } : { w: 1080, h: 1920 }
}
