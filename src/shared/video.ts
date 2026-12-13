import { erzaehlerFluss, erzaehlerMaengel } from './erzaehler'
import { MOTIVE } from './videoMotive.gen'
import { aufRaster, endeAufSchlag } from './takt'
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

/**
 * Optional in jeder Szene: Geräusch zum Szenenbeginn. Eine kurze Beschreibung („leiser Whoosh“), die BaxOS beim
 * Render in Szenenlänge erzeugt (ElevenLabs), ein gewählter Klang („klang:<id>“) oder ein altes „openverse:<id>“.
 */
export type Szene = SzeneBasis & {
  geraeusch?: string
  uebergang?: Uebergang
  /** Länge des Übergangs in diese Szene in Sekunden (UEBERGANG_DAUER); ohne Angabe die feste Länge der Art. */
  uebergangDauer?: number
  /** Mindestdauer in Sekunden (SZENE_DAUER: 0,4 bis 15). */
  dauer?: number
}
/** Grenzen für dauer je Szene (kurze Stakkato-Szenen bis lange Ruhe) und für die Länge eines Übergangs. */
export const SZENE_DAUER = { min: 0.4, max: 15 } as const
export const UEBERGANG_DAUER = { min: 0.1, max: 1.5 } as const
/** Übergang in diese Szene. Ohne Angabe wechseln zoom, schieben und kreis ab. */
export type Uebergang = 'zoom' | 'schieben' | 'kreis' | 'wisch' | 'schnitt' | 'durchflug' | 'blitz' | 'lichtleck' | 'fokus' | 'abblende' | 'whip-hoch' | 'whip-runter' | 'whip-rechts'
export const UEBERGAENGE = ['zoom', 'schieben', 'kreis', 'wisch', 'schnitt', 'durchflug', 'blitz', 'lichtleck', 'fokus', 'abblende', 'whip-hoch', 'whip-runter', 'whip-rechts'] as const
type SzeneBasis =
  | { typ: 'hook'; text: string; zeile2?: string; karte?: string; sprecher: string }
  | { typ: 'bild'; karte: string; titel?: string; zeile2?: string; kamera?: Kamera; sprecher: string }
  | { typ: 'clip'; karte: string; von?: number; titel?: string; zeile2?: string; /** 3D: Clip füllt das ganze Bild (z. B. vom 3D-Team), ohne Rahmen und Neigung. */ vollbild?: boolean; sprecher: string }
  | { typ: 'zahl'; wert: string; label: string; titel?: string; farbe?: Farbe; karte?: string; sprecher: string }
  | { typ: 'liste'; titel: string; punkte: string[]; sprecher: string }
  | { typ: 'aussage'; text: string; zeile2?: string; sprecher: string }
  | { typ: 'symbol'; symbol: Symbol; text: string; sprecher: string }
  /** Produkt-Szene nach der Claude-Referenz: Handy in 3D, 1 bis 3 Screens nacheinander, Satz daneben, optional Tippen und Zoom. */
  | { typ: 'screen'; karten: string[]; text: string; seite: 'links' | 'rechts'; tipp?: Punkt; zoom?: Punkt; sprecher: string }
  | { typ: 'outro'; marke: string; claim: string; cta?: string; url?: string; karte?: string; sprecher?: string }
  /**
   * FREIE SZENE: eigener Animationscode des Teams (HTML, CSS, JS). Das JS ist der Rumpf von function (root, api)
   * und gibt eine Funktion (l, d) zurück, die das Bild zur Szenenzeit l (Sekunden) malt. Bilder über data-karte,
   * 3D-Modelle über api.modell(id). Läuft im abgeschotteten Render-Fenster ohne Netz.
   */
  | { typ: 'frei'; html?: string; css?: string; js: string; karten?: string[]; modelle?: string[]; text?: string; kamera?: 'aus'; sprecher?: string; /** Aus einem Motiv erzeugt: Name, geprüfte Werte und die ursprüngliche Szene (für video_drehbuch). */ motiv?: string; p?: Record<string, unknown>; quelle?: Record<string, unknown> }
  /** 3D-MODELL: ein .glb aus dem Board in Bewegung (Kamera), optional mit Satz darüber. */
  | { typ: 'modell'; karte: string; text?: string; kamera?: ModellKamera; sprecher?: string }

export const MODELL_KAMERAS = ['drehen', 'heran', 'schwenk', 'ruhig', 'flug'] as const
export type ModellKamera = (typeof MODELL_KAMERAS)[number]
/** Größen für freie Szenen (Zeichen) und 3D-Modelle im Video (Bytes). */
export const FREI_MAX = { html: 60000, css: 40000, js: 40000, gesamt: 250000, karten: 8, modelle: 2 } as const
/** Höchstlänge eines Drehbuchs (JSON) in Zeichen, wie im Werkzeug. */
export const MAX_DREHBUCH = 300000
export const MODELL_MAX_BYTES = 40 * 1024 * 1024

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
  /** Finishing über das ganze Video (wie im Compositing eines Studios). Ohne Angabe: aus. */
  finish?: VideoFinish
}
export const STIL_TEMPO = { min: 1.2, max: 6 } as const

/** Stärken von 0 (aus) bis 1. look färbt das ganze Bild leicht ein. */
export interface VideoFinish {
  ueberstrahlung: number
  lichtschein: number
  staub: number
  vignette: number
  look: 'neutral' | 'kuehl' | 'warm'
}

/** Voreinstellungen: dezent für ruhige Produktvideos, kino für Referenzen mit viel Licht und Tiefe. */
export const FINISH_VORLAGEN: Record<'dezent' | 'kino', VideoFinish> = {
  dezent: { ueberstrahlung: 0.35, lichtschein: 0.25, staub: 0.2, vignette: 0.25, look: 'neutral' },
  kino: { ueberstrahlung: 0.6, lichtschein: 0.45, staub: 0.4, vignette: 0.4, look: 'kuehl' }
}

/** Finishing aus Vorlage („dezent“, „kino“) oder Einzelwerten; Einzelwerte überschreiben die Vorlage. */
export function parseFinish(v: unknown): VideoFinish | undefined {
  if (v === 'dezent' || v === 'kino') return { ...FINISH_VORLAGEN[v] }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined
  const o = v as Record<string, unknown>
  const basis: VideoFinish = o.vorlage === 'kino' || o.vorlage === 'dezent' ? { ...FINISH_VORLAGEN[o.vorlage] } : { ueberstrahlung: 0, lichtschein: 0, staub: 0, vignette: 0, look: 'neutral' }
  for (const k of ['ueberstrahlung', 'lichtschein', 'staub', 'vignette'] as const) {
    const x = o[k]
    if (typeof x === 'number' && Number.isFinite(x)) basis[k] = Math.round(Math.min(1, Math.max(0, x)) * 100) / 100
  }
  if (o.look === 'neutral' || o.look === 'kuehl' || o.look === 'warm') basis.look = o.look
  return basis.ueberstrahlung || basis.lichtschein || basis.staub || basis.vignette || basis.look !== 'neutral' ? basis : undefined
}

export interface Drehbuch {
  stil?: VideoStil
  titel: string
  format: VideoFormat
  /**
   * ruhig = eingebaute Musik, keine = ohne Musik, beschreibung = BaxOS erzeugt die Musik beim Render aus
   * musikBeschreibung (ElevenLabs, auf dem Klang-Baustein der Marke), klang:<id> = ein gewähltes, schon erzeugtes
   * Stück. openverse:<id> gibt es nur noch in alten Drehbüchern.
   */
  musik: 'ruhig' | 'keine' | 'beschreibung' | `klang:${string}` | `openverse:${string}`
  /** Musik in Worten: Stimmung, Instrumente, Tempo (höchstens 300 Zeichen). */
  musikBeschreibung?: string
  /** false = ohne Erzählerstimme; die sprecher-Sätze stehen dann nur als Untertitel im Bild. */
  erzaehler: boolean
  /** Stimmen-ID bei ElevenLabs für dieses Video (aus stimmen_liste). Ohne Angabe gilt die Stimme aus den Einstellungen. */
  stimme?: string
  szenen: Szene[]
}

/** Verweis auf ein Stück bei Openverse (nur alte Drehbücher). */
export const OPENVERSE_REF = /^openverse:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i
/** Verweis auf einen erzeugten Klang (Musik oder Geräusch) unter ROOT/video/klang. */
export const KLANG_REF = /^klang:([0-9a-f]{16})$/
export const MAX_MUSIK_BESCHREIBUNG = 300
export const MAX_GERAEUSCH = 160
/** Ein erzeugtes Geräusch läuft höchstens so lange (Sekunden), auch wenn die Szene länger ist. */
export const GERAEUSCH_MAX_SEK = 6

export const SZENEN_TYPEN = ['hook', 'screen', 'bild', 'clip', 'zahl', 'liste', 'aussage', 'symbol', 'outro', 'frei', 'modell', 'motiv'] as const
export const MAX_SZENEN = 12
export const MAX_SPRECHER = 240
export const MAX_SPRECHER_GESAMT = 1100
/** Zeichen je Textzeile im Bild (84 px Inter, 920 px Breite). */
export const MAX_ZEILE = 30
/** Sprechtempo ohne Erzähler (Wörter je Sekunde), für die geschätzten Szenenlängen. */
export const WORTE_PRO_SEKUNDE = 2.4

const str = (v: unknown): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '')
/** Code bleibt wie geschrieben (Zeilenumbrüche!), nur \r fällt weg. */
const code = (v: unknown): string => (typeof v === 'string' ? v.replace(/\r\n?/g, '\n') : '')
const ids = (v: unknown, max: number): string[] => (Array.isArray(v) ? v.map((x) => str(x)).filter(Boolean).slice(0, max) : [])
const words = (s: string): number => (s ? s.split(' ').length : 0)

/**
 * Prüft ein Drehbuch vom Agenten. Gibt das bereinigte Drehbuch oder eine Liste klarer Fehler zurück,
 * mit denen der Agent es selbst richten kann.
 */
/** Motiv-Bibliothek: { typ: "motiv", motiv: "<name>", …Werte } wird zu einer freien Szene mit geprüften Werten (api.p). */
export function motivSzene(s: Record<string, unknown>, n: string, f: string[], index = 0): Record<string, unknown> | undefined {
  const name = str(s.motiv)
  const def = Object.prototype.hasOwnProperty.call(MOTIVE, name) ? MOTIVE[name] : undefined
  if (!def) {
    f.push(`${n}: motiv muss eines von ${Object.keys(MOTIVE).join(', ')} sein.`)
    return undefined
  }
  const p: Record<string, unknown> = {}
  const vorher = f.length
  let karte: string | undefined
  for (const [k, d] of Object.entries(def.params)) {
    const v = s[k]
    const da = v !== undefined && v !== null && v !== ''
    switch (d.art) {
      case 'text': {
        // Ein leerer Text ist eine Angabe (Zeile weglassen), nur ein fehlender nimmt den Standard.
        const t = v === undefined || v === null ? d.standard ?? '' : str(v)
        if (v !== undefined && v !== null && typeof v !== 'string') f.push(`${n}: ${k} ist Text.`)
        if (d.pflicht && !t) f.push(`${n}: ${k} fehlt.`)
        if (t.length > d.max) f.push(`${n}: ${k} hat höchstens ${d.max} Zeichen.`)
        p[k] = t
        break
      }
      case 'farbe': {
        const t = da ? str(v) : d.standard
        if (!/^#[0-9a-fA-F]{6}$/.test(t)) f.push(`${n}: ${k} ist eine Farbe wie "#0A84FF".`)
        p[k] = t
        break
      }
      case 'zahl': {
        const z = da ? v : d.standard
        if (typeof z !== 'number' || !Number.isFinite(z) || z < d.min || z > d.max) f.push(`${n}: ${k} ist eine Zahl von ${d.min} bis ${d.max}.`)
        p[k] = typeof z === 'number' && Number.isFinite(z) ? Math.round(z * 100) / 100 : d.standard
        break
      }
      case 'wahl': {
        const t = da ? str(v) : d.standard
        if (!d.werte.includes(t)) f.push(`${n}: ${k} ist einer von ${d.werte.join(', ')}.`)
        p[k] = t
        break
      }
      case 'liste': {
        const a = da ? v : d.standard
        const l = Array.isArray(a) ? a.map((x) => str(x)) : []
        if (!Array.isArray(a)) f.push(`${n}: ${k} ist eine Liste von Texten.`)
        else if (l.length < d.min || l.length > d.max) f.push(`${n}: ${k} hat ${d.min} bis ${d.max} Einträge.`)
        if (l.some((x) => !x || x.length > d.eintrag)) f.push(`${n}: jeder Eintrag in ${k} hat 1 bis ${d.eintrag} Zeichen.`)
        p[k] = l
        break
      }
      case 'eintraege': {
        const a = da ? v : d.standard
        if (!Array.isArray(a) || a.length < d.min || a.length > d.max) {
          f.push(`${n}: ${k} ist eine Liste mit ${d.min} bis ${d.max} Einträgen (${Object.keys(d.felder).join(', ')}).`)
          p[k] = []
          break
        }
        p[k] = a.map((e, i) => {
          const o = e && typeof e === 'object' ? (e as Record<string, unknown>) : {}
          const out: Record<string, string | number> = {}
          for (const [fk, fd] of Object.entries(d.felder)) {
            if (fd === 'zahl') {
              const z = o[fk]
              if (typeof z !== 'number' || !Number.isFinite(z) || z < 0 || z > 99999999) f.push(`${n}: ${k}[${i + 1}].${fk} ist eine Zahl ab 0.`)
              out[fk] = typeof z === 'number' && Number.isFinite(z) ? Math.round(z * 100) / 100 : 0
            } else {
              const t = str(o[fk])
              if (!t || t.length > fd) f.push(`${n}: ${k}[${i + 1}].${fk} hat 1 bis ${fd} Zeichen.`)
              out[fk] = t
            }
          }
          return out
        })
        break
      }
      case 'karte': {
        const t = str(v)
        if (t && !/^[A-Za-z0-9_-]{1,64}$/.test(t)) f.push(`${n}: ${k} ist die ID einer Karte aus dem Board.`)
        if (t) karte = t
        p[k] = t
        break
      }
    }
  }
  if (def.params.logo && p.logo === 'karte' && !karte) f.push(`${n}: logo "karte" braucht karte (ID einer Bildkarte mit dem Logo).`)
  for (const k of Object.keys(s)) if (!['typ', 'motiv', 'dauer', 'sprecher', 'uebergang', 'uebergangDauer', 'geraeusch'].includes(k) && !def.params[k]) f.push(`${n}: ${k} gibt es beim Motiv ${name} nicht (erlaubt: ${Object.keys(def.params).join(', ')}).`)
  const dauer = Math.round((typeof def.dauer === 'number' ? def.dauer : Object.entries(def.dauer.je).reduce((t, [k, je]) => t + je * (Array.isArray(p[k]) ? (p[k] as unknown[]).length : 0), def.dauer.basis)) * 100) / 100
  // Kürzer als der Ablauf des Motivs schneidet es ab (Schlusswort, Abgang); länger ist erlaubt.
  if (typeof s.dauer === 'number' && s.dauer < dauer - 1e-6) f.push(`${n}: dauer beim Motiv ${name} mindestens ${String(dauer).replace('.', ',')} s (so lange dauert sein Ablauf mit diesen Werten).`)
  if (f.length > vorher) return undefined
  const escH = (t: string): string => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string)
  // {{id}}: Kennung der Szene, damit SVG-IDs (Verläufe, Clips) bei zwei gleichen Motiven nicht kollidieren.
  const html = def.html.replace(/\{\{([a-z0-9]+)\}\}/g, (_, k: string) => (k === 'id' ? `s${index}` : typeof p[k] === 'string' ? escH(p[k] as string) : ''))
  const quelle: Record<string, unknown> = { typ: 'motiv', motiv: name, ...p }
  if (!p.karte) delete quelle.karte
  for (const k of ['dauer', 'uebergang', 'uebergangDauer', 'sprecher', 'geraeusch']) if (s[k] !== undefined) quelle[k] = s[k]
  return {
    typ: 'frei', motiv: name, p, quelle, html, css: def.css, js: def.js, kamera: 'aus',
    ...(karte ? { karten: [karte] } : {}),
    dauer: s.dauer ?? dauer,
    uebergang: s.uebergang ?? 'schnitt',
    ...(s.uebergangDauer !== undefined ? { uebergangDauer: s.uebergangDauer } : {}),
    ...(s.sprecher !== undefined ? { sprecher: s.sprecher } : {}),
    ...(s.geraeusch !== undefined ? { geraeusch: s.geraeusch } : {})
  }
}

/** Drehbuch zum Speichern und Überarbeiten: Motiv-Szenen wieder in ihrer kurzen Form ({ typ: "motiv", … }). */
export function drehbuchKompakt(d: Drehbuch): Record<string, unknown> {
  return { ...d, szenen: d.szenen.map((s) => (s.typ === 'frei' && s.quelle ? s.quelle : s)) }
}

/**
 * ERZÄHLER als Hinweis (erzaehler.ts): Er erzählt, er liest nicht vor. Sperrt nichts; video_rendern nennt es beim
 * Ergebnis. Ohne Erzähler bestimmen die Sätze nur die Länge, dann leer.
 */
export function erzaehlerHinweise(d: Drehbuch): string[] {
  if (d.erzaehler === false) return []
  const out: string[] = []
  d.szenen.forEach((sz, i) => {
    if (!sz.sprecher) return
    const r = sz as Record<string, unknown>
    const bild = ['text', 'zeile2', 'titel', 'label', 'wert'].map((k) => (typeof r[k] === 'string' ? r[k] : '')).concat(Array.isArray(r.punkte) ? (r.punkte as unknown[]).filter((x): x is string => typeof x === 'string') : []).join(' ')
    out.push(...erzaehlerMaengel(sz.sprecher, bild, `Szene ${i + 1}, sprecher`))
  })
  return [...out, ...erzaehlerFluss(d.szenen.map((sz) => sz.sprecher ?? '').filter(Boolean))]
}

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
  // Als Objekt übergeben gilt dieselbe Grenze wie als Text (sonst ließe sich der Code beliebig aufblähen).
  if (typeof raw !== 'string') {
    let laenge = 0
    try {
      laenge = JSON.stringify(v).length
    } catch {
      return { ok: false, fehler: ['Das Drehbuch lässt sich nicht lesen.'] }
    }
    if (laenge > MAX_DREHBUCH) return { ok: false, fehler: [`Das Drehbuch ist länger als ${MAX_DREHBUCH} Zeichen.`] }
  } else if (raw.length > MAX_DREHBUCH) return { ok: false, fehler: [`Das Drehbuch ist länger als ${MAX_DREHBUCH} Zeichen.`] }
  const o = v as Record<string, unknown>
  const titel = str(o.titel).slice(0, 120)
  if (!titel) f.push('titel fehlt.')
  const format: VideoFormat = o.format === '4:5' ? '4:5' : '9:16'
  if (o.format !== undefined && o.format !== '9:16' && o.format !== '4:5') f.push('format muss "9:16" oder "4:5" sein.')
  const mb = str(o.musikBeschreibung)
  if (mb.length > MAX_MUSIK_BESCHREIBUNG) f.push(`musikBeschreibung hat höchstens ${MAX_MUSIK_BESCHREIBUNG} Zeichen.`)
  const mw = typeof o.musik === 'string' ? o.musik.trim() : o.musik
  const ov = typeof mw === 'string' ? OPENVERSE_REF.exec(mw) : null
  const kl = typeof mw === 'string' ? KLANG_REF.exec(mw.toLowerCase()) : null
  // Eine Beschreibung ohne Verweis heißt: BaxOS erzeugt die Musik beim Render. „keine“ und Verweise gehen vor.
  let musik: Drehbuch['musik'] = 'ruhig'
  if (mw === 'keine') musik = 'keine'
  else if (kl) musik = `klang:${kl[1]}`
  else if (ov) musik = `openverse:${ov[1].toLowerCase()}`
  else if (mw === 'beschreibung' || ((mw === undefined || mw === null || mw === '' || mw === 'ruhig') && mb)) musik = 'beschreibung'
  else if (mw !== undefined && mw !== null && mw !== '' && mw !== 'ruhig') f.push('musik ist "ruhig", "keine", "beschreibung" (mit musikBeschreibung: Stimmung, Instrumente, Tempo) oder "klang:<id>" (ID aus klang_erzeugen).')
  if (musik === 'beschreibung' && !mb) f.push('musik "beschreibung" braucht musikBeschreibung (Stimmung, Instrumente, Tempo).')
  const stimme = typeof o.stimme === 'string' ? o.stimme.trim() : ''
  if (o.stimme !== undefined && o.stimme !== null && o.stimme !== '' && !/^[A-Za-z0-9]{10,40}$/.test(stimme)) f.push('stimme ist eine Stimmen-ID aus stimmen_liste (10 bis 40 Buchstaben und Ziffern).')
  const roh = Array.isArray(o.szenen) ? o.szenen : []
  if (roh.length < 1) f.push('Mindestens eine Szene.')
  if (roh.length > MAX_SZENEN) f.push(`Höchstens ${MAX_SZENEN} Szenen.`)
  const szenen: Szene[] = []
  roh.slice(0, MAX_SZENEN).forEach((x, i) => {
    const n = `Szene ${i + 1}`
    if (!x || typeof x !== 'object') return void f.push(`${n}: ist kein Objekt.`)
    let s = x as Record<string, unknown>
    // Nur echte Motive dürfen motiv, p und quelle tragen und sind vom Code-Budget und HTML-Filter ausgenommen.
    const ausMotiv = s.typ === 'motiv'
    if (ausMotiv) {
      const m = motivSzene(s, n, f, i)
      if (!m) return
      s = m
    }
    const typ = s.typ
    if (!SZENEN_TYPEN.includes(typ as (typeof SZENEN_TYPEN)[number])) return void f.push(`${n}: typ muss einer von ${SZENEN_TYPEN.join(', ')} sein.`)
    const sprecher = str(s.sprecher)
    const stumm = typ === 'outro' || typ === 'frei' || typ === 'modell'
    if (!stumm && !sprecher) f.push(`${n}: sprecher fehlt (der Satz des Erzählers zu dieser Szene).`)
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
          szenen.push({ typ, ...base, von, ...(s.vollbild === true ? { vollbild: true } : {}) })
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
      case 'frei': {
        const html = code(s.html)
        const css = code(s.css)
        const js = code(s.js)
        if (!js.trim()) f.push(`${n}: js fehlt (Rumpf von function (root, api), gibt (l, d) => { … } zurück).`)
        if (html.length > FREI_MAX.html) f.push(`${n}: html hat höchstens ${FREI_MAX.html} Zeichen.`)
        if (css.length > FREI_MAX.css) f.push(`${n}: css hat höchstens ${FREI_MAX.css} Zeichen.`)
        if (js.length > FREI_MAX.js) f.push(`${n}: js hat höchstens ${FREI_MAX.js} Zeichen.`)
        if (!ausMotiv && /<(script|iframe|object|embed|style|link|meta|base)\b|\bon[a-z]+\s*=/i.test(html)) f.push(`${n}: html ohne <script>, <style>, <link>, <iframe> und on…-Attribute. Stil gehört ins css, Logik ins js.`)
        const karten = ids(s.karten, FREI_MAX.karten)
        const modelle = ids(s.modelle, FREI_MAX.modelle)
        const text = str(s.text).slice(0, 120) || undefined
        if (s.kamera !== undefined && s.kamera !== 'aus') f.push(`${n}: kamera bei frei nur "aus" (sonst schiebt BaxOS die Szene leicht heran).`)
        const motiv = ausMotiv ? { motiv: s.motiv as string, p: s.p as Record<string, unknown>, quelle: s.quelle as Record<string, unknown> } : {}
        szenen.push({ typ, js, ...(s.kamera === 'aus' ? { kamera: 'aus' as const } : {}), ...(html ? { html } : {}), ...(css ? { css } : {}), ...(karten.length ? { karten } : {}), ...(modelle.length ? { modelle } : {}), ...(text ? { text } : {}), ...(sprecher ? { sprecher } : {}), ...motiv })
        break
      }
      case 'modell': {
        if (!karte) f.push(`${n}: karte fehlt (ID einer 3D-Modell-Karte aus dem Board).`)
        const text = str(s.text).slice(0, 60) || undefined
        const kamera = MODELL_KAMERAS.find((k) => k === s.kamera)
        if (s.kamera !== undefined && !kamera) f.push(`${n}: kamera ist eine von ${MODELL_KAMERAS.join(', ')}.`)
        szenen.push({ typ, karte: karte ?? '', ...(text ? { text } : {}), ...(kamera ? { kamera } : {}), ...(sprecher ? { sprecher } : {}) })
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
    if (s.dauer !== undefined && szenen.length) {
      const d = Number(s.dauer)
      if (!Number.isFinite(d) || d < SZENE_DAUER.min || d > SZENE_DAUER.max) f.push(`${n}: dauer in Sekunden, 0,4 bis 15.`)
      else szenen[szenen.length - 1].dauer = Math.round(d * 100) / 100
    }
    if (s.uebergangDauer !== undefined && szenen.length) {
      const d = Number(s.uebergangDauer)
      if (typeof s.uebergangDauer !== 'number' || !Number.isFinite(d) || d < UEBERGANG_DAUER.min || d > UEBERGANG_DAUER.max) f.push(`${n}: uebergangDauer in Sekunden, 0,1 bis 1,5.`)
      else if (s.uebergang === 'schnitt' || s.uebergang === 'abblende') {
        // Ein Motiv ohne eigenen uebergang wechselt mit schnitt: das soll die Meldung sagen, nicht „für schnitt“.
        const motivOhne = ausMotiv && (x as Record<string, unknown>).uebergang === undefined
        f.push(motivOhne ? `${n}: uebergangDauer braucht beim Motiv einen eigenen uebergang (ohne Angabe wechselt ein Motiv mit schnitt, der hat keine Länge).` : `${n}: uebergangDauer gilt nicht für ${s.uebergang} (fester Schnitt).`)
      }
      else szenen[szenen.length - 1].uebergangDauer = Math.round(d * 100) / 100
    }
    const g = str(s.geraeusch)
    if (g && szenen.length) {
      const ovg = OPENVERSE_REF.exec(g)
      const klg = KLANG_REF.exec(g.toLowerCase())
      if (klg) szenen[szenen.length - 1].geraeusch = `klang:${klg[1]}`
      else if (ovg) szenen[szenen.length - 1].geraeusch = `openverse:${ovg[1].toLowerCase()}`
      else if (/^(klang|openverse):/i.test(g)) f.push(`${n}: geraeusch "${g.slice(0, 40)}" ist kein gültiger Verweis. Nimm "klang:<id>" aus klang_erzeugen oder beschreib das Geräusch in Worten.`)
      else if (g.length > MAX_GERAEUSCH) f.push(`${n}: geraeusch hat höchstens ${MAX_GERAEUSCH} Zeichen (kurz beschreiben, z. B. "leiser Whoosh").`)
      else szenen[szenen.length - 1].geraeusch = g
    }
  })
  // Hook vorn und Outro hinten sind die Regel für ganze Videos (Skill), aber kein Muss: Ein Outro allein, ein
  // Intro oder ein einzelner Clip sind erlaubt. Steht ein Outro, dann am Ende.
  if (szenen.some((s, i) => s.typ === 'outro' && i !== szenen.length - 1)) f.push('Das outro steht am Ende.')
  if (szenen.filter((s) => s.typ === 'hook').length > 1) f.push('Nur ein hook pro Video.')
  if (szenen.filter((s) => s.typ === 'outro').length > 1) f.push('Nur ein outro pro Video.')
  const codeGesamt = szenen.reduce((n, s) => n + (s.typ === 'frei' && !s.motiv ? s.js.length + (s.html?.length ?? 0) + (s.css?.length ?? 0) : 0), 0)
  if (codeGesamt > FREI_MAX.gesamt) f.push(`Der Code der freien Szenen ist zusammen länger als ${FREI_MAX.gesamt} Zeichen.`)
  const gesamt = szenen.reduce((n, s) => n + (s.sprecher?.length ?? 0), 0)
  if (gesamt > MAX_SPRECHER_GESAMT) f.push(`Der Erzählertext ist zusammen länger als ${MAX_SPRECHER_GESAMT} Zeichen (etwa 60 s). Kürze ihn.`)
  // PAUSEN: Im Drehbuch entstehen Pausen aus den Szenen (dauer), Zeichen im Text erschienen sonst im Untertitel.
  if (o.erzaehler !== false) szenen.forEach((sz, i) => {
    if (sz.sprecher && /<[^>]*>/.test(sz.sprecher)) f.push(`Szene ${i + 1}, sprecher: Keine Zeichen in spitzen Klammern. Eine längere Pause im Drehbuch machst du mit "dauer" der Szene (Mindestlänge), nicht mit <break>.`)
  })
  if (f.length) return { ok: false, fehler: f }
  const stil = parseStil(o.stil)
  return { ok: true, drehbuch: { titel, format, musik, ...(mb && musik !== 'keine' ? { musikBeschreibung: mb } : {}), erzaehler: o.erzaehler !== false, ...(stimme ? { stimme } : {}), szenen, ...(stil ? { stil } : {}) } }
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
  const finish = parseFinish(o.finish)
  if (finish) out.finish = finish
  return Object.keys(out).length ? out : undefined
}

/** Karten-IDs, die das Drehbuch braucht, mit der erwarteten Art. */
export function cardsOf(d: Drehbuch): { id: string; kind: 'image' | 'video' | 'model'; szene: number }[] {
  const out: { id: string; kind: 'image' | 'video' | 'model'; szene: number }[] = []
  d.szenen.forEach((s, i) => {
    if (s.typ === 'screen') for (const k of s.karten) out.push({ id: k, kind: 'image', szene: i })
    else if (s.typ === 'frei') {
      for (const k of s.karten ?? []) out.push({ id: k, kind: 'image', szene: i })
      for (const k of s.modelle ?? []) out.push({ id: k, kind: 'model', szene: i })
    } else if (s.typ === 'modell') out.push({ id: s.karte, kind: 'model', szene: i })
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
 * schlaege (Videozeit, Beat-Sync): Schnitte rasten auf den nächsten Schlag oder das Achtel dazwischen ein, das Ende auf
 * den nächsten Schlag (takt.ts). Der Erzähler bleibt, wo er ist; nur die Bildgrenzen wandern um höchstens 0,18 s.
 */
export function buildZeitplan(d: Drehbuch, al?: Alignment | null, schlaege?: number[]): Zeitplan {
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
  const MIN0 = d.stil?.tempo ?? (d.erzaehler === false ? 2.2 : MIN_SZENE)
  // Eine Szene mit eigener dauer steht mindestens so lange.
  // Eine ausdrückliche dauer gilt (schnelle Schnitte), sonst die Grundlänge aus tempo bzw. Erzähler.
  const minOf = (i: number): number => d.szenen[i]?.dauer ?? MIN0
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
      a = Math.max(last + minOf(i - 1), want)
      shift += a - want
    } else a = Math.max(last + minOf(i - 1), prevSpeechEnd + 0.25)
    shifts.push(shift)
    if (sp) prevSpeechEnd = VO_VORLAUF + shift + sp.b
    starts.push(a)
    last = a
  }
  let dauer = Math.max(starts[n - 1] + Math.max(OUTRO_NACHLAUF, d.szenen[n - 1]?.dauer ?? 0), prevSpeechEnd + OUTRO_NACHLAUF)
  if (schlaege?.length) {
    // Nur selbst gebaute freie Szenen bekommen ihre echte Länge (d) und dürfen beim Einrasten kürzer werden. Motive
    // (intern auch frei) und feste Szenen haben eine feste Animation: sie werden höchstens länger.
    const r = aufRaster(starts, schlaege, d.szenen.map((x) => x.typ !== 'frei' || !!x.motiv))
    // Die letzte Szene steht nach dem Einrasten mindestens so lange wie vorher.
    const rest = dauer - starts[n - 1]
    starts.splice(0, n, ...r.starts)
    dauer = endeAufSchlag(Math.max(dauer, starts[n - 1] + rest), schlaege)
  }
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
