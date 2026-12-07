/*
 * VIDEO-EDITOR: baut ohne Agent aus Skript, Screens und Stil ein Drehbuch. Eine Zeile im Skript ist eine Szene,
 * die erste der Hook, eine letzte Zeile mit „·“ das Outro (Marke · Claim · Adresse). Die Screens gehen der Reihe
 * nach an die mittleren Zeilen. Jede Szene lässt sich im Editor umstellen. Rein, ohne Electron, damit testbar.
 */
import { MAX_SZENEN, MAX_ZEILE, parseDrehbuch, SYMBOLE, type Drehbuch, type Punkt, type Symbol, type Szene, type Uebergang, type VideoFormat, type VideoStil } from './video'

export type EditorTyp = 'auto' | 'hook' | 'screen' | 'aussage' | 'symbol' | 'zahl' | 'outro'
export const EDITOR_TYPEN: { id: EditorTyp; label: string }[] = [
  { id: 'auto', label: 'Automatisch' },
  { id: 'hook', label: 'Hook' },
  { id: 'screen', label: 'Screen' },
  { id: 'aussage', label: 'Text' },
  { id: 'symbol', label: 'Symbol' },
  { id: 'zahl', label: 'Zahl' },
  { id: 'outro', label: 'Outro' }
]

/** Was der Nutzer an einer Szene von Hand ändert. Schlüssel ist die Zeilennummer (ab 0). */
export interface SzenenWahl {
  typ?: EditorTyp
  /** Screens dieser Szene (Karten-IDs). Ohne Angabe verteilt der Editor die Screens der Reihe nach. */
  screens?: string[]
  /** Stelle zum Tippen und Zoomen auf dem letzten Screen (Anteil 0 bis 1). */
  punkt?: Punkt
  symbol?: Symbol
}

export interface EditorStil {
  format: VideoFormat
  motion: 'ruhig' | 'dynamisch'
  schnitt: 'weich' | 'gemischt' | 'hart'
  darstellung: 'handy' | 'flach' | 'vollbild'
  ringe: boolean
  leuchten: boolean
  koernung: boolean
  finger: boolean
  zoom: boolean
  untertitel: boolean
  /** Sekunden je Szene (Mindestdauer). */
  tempo: number
  erzaehler: boolean
  /** keine, ruhig (eingebaut), beschreibung (erzeugt beim Render) oder klang:<id> (gewählte Variante). */
  musik: Drehbuch['musik']
  /** Musik in Worten für ElevenLabs (bei beschreibung und klang:<id>). */
  musikBeschreibung: string
}

export const STANDARD_STIL: EditorStil = {
  format: '9:16',
  motion: 'ruhig',
  schnitt: 'weich',
  darstellung: 'handy',
  ringe: true,
  leuchten: true,
  koernung: true,
  finger: true,
  zoom: false,
  untertitel: false,
  tempo: 2.6,
  erzaehler: false,
  musik: 'ruhig',
  musikBeschreibung: ''
}

export interface EditorEingabe {
  titel: string
  skript: string
  /** Gewählte Screens in Reihenfolge (Karten-IDs von Bild-Karten). */
  screens: string[]
  stil: EditorStil
  wahl?: Record<number, SzenenWahl>
  /** Logo-Karte fürs Outro (optional). */
  logo?: string
}

/** Eine Szene, wie der Editor sie anzeigt: Typ, Zeile, Screens und ein Hinweis, falls etwas nicht passt. */
export interface EditorSzene {
  zeile: number
  text: string
  typ: Exclude<EditorTyp, 'auto'>
  auto: boolean
  screens: string[]
  hinweis?: string
}

export interface EditorErgebnis {
  szenen: EditorSzene[]
  /** null, solange noch Hinweise offen sind. */
  drehbuch: Drehbuch | null
  fehler: string[]
  /** Hinweise, die den Render nicht sperren (z. B. Zeilen über 12 fallen weg). */
  warnungen: string[]
}

/** Zeilen des Skripts: leere fallen weg, Aufzählungszeichen und Nummern am Anfang auch. */
export function skriptZeilen(skript: string): string[] {
  return skript
    .split(/\r?\n/)
    .map((z) =>
      z
        .replace(/^\s*(?:[-*•–]|\d{1,2}[.)])\s+/, '')
        .replace(/\s+/g, ' ')
        .trim()
    )
    .filter(Boolean)
}

const worte = (s: string): number => s.split(' ').filter(Boolean).length
const OUTRO_TEIL = /\s+[·|]\s+/
const URL = /^(?:https?:\/\/)?[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/\S*)?$/i
/** Zahl mit Einheit, die als Zahl-Szene taugt („480 €“, „53 %“, „3 Std.“, „5x“). */
const ZAHL = /(-?\d[\d.]*(?:,\d+)?\s?(?:€|%|x(?![a-zäöüß])|Stunden|Std\.?(?![a-zäöüß])|Minuten|Min\.?(?![a-zäöüß])|Sekunden|Sek\.?(?![a-zäöüß])|Tagen|Tage))/i

/** Symbol nach Schlagwort, sonst keins. */
const SYMBOL_WORTE: [RegExp, Symbol][] = [
  [/€|euro|geld|kosten|preis|zahl(?:ung|en)|miete/i, 'euro'],
  [/beleg|quittung|rechnung/i, 'beleg'],
  [/zeit|minute|stunde|schnell|sofort|uhr/i, 'uhr'],
  [/frist|termin|kalender|monat|jahr/i, 'kalender'],
  [/haus|wohnung|immobilie|objekt|vermiet/i, 'haus'],
  [/sicher|schutz|datenschutz|dsgvo/i, 'schutz'],
  [/warn|fehler|risiko|achtung|mahnung/i, 'warnung'],
  [/such|find|prüf/i, 'lupe'],
  [/dokument|vertrag|unterlagen|pdf/i, 'dokument'],
  [/ordner|ablage|archiv/i, 'ordner'],
  [/nachricht|benachrichtig|erinner|push/i, 'glocke'],
  [/handy|\bapp\b|smartphone/i, 'handy'],
  [/wachstum|wächst|steiger/i, 'wachstum'],
  [/spar/i, 'sparschwein'],
  [/erledigt|geschafft|abgehakt/i, 'haken'],
  [/\?$/, 'frage']
]
export function symbolFuer(text: string): Symbol | null {
  for (const [re, s] of SYMBOL_WORTE) if (re.test(text)) return s
  return null
}

/** Übergang je Szene nach dem gewählten Schnitt. undefined = Vorlage wechselt weich ab. */
function uebergang(schnitt: EditorStil['schnitt'], i: number): Uebergang | undefined {
  if (i === 0 || schnitt === 'weich') return undefined
  if (schnitt === 'hart') return 'schnitt'
  return (['wisch', 'zoom', 'schnitt', 'kreis'] as const)[(i - 1) % 4]
}

/** Zwei Zeilen fürs Bild: an einer Satzgrenze oder in der Mitte geteilt, jede höchstens MAX_ZEILE Zeichen. */
function zweiZeilen(t: string): [string, string] | null {
  const ws = t.split(' ')
  let best: [string, string] | null = null
  for (let k = 1; k < ws.length; k++) {
    const a = ws.slice(0, k).join(' ')
    const b = ws.slice(k).join(' ')
    if (a.length > MAX_ZEILE || b.length > MAX_ZEILE) continue
    if (!best || Math.abs(a.length - b.length) < Math.abs(best[0].length - best[1].length) || /[.,:!?]$/.test(a)) best = [a, b]
    if (/[.,:!?]$/.test(a)) break
  }
  return best
}

/**
 * Baut aus Skript, Screens und Stil die Szenen und, wenn alles passt, das Drehbuch.
 * Regeln (fest, damit das Ergebnis vorhersehbar ist):
 * 1. Erste Zeile: Hook (höchstens 4 Wörter), sonst großer Text.
 * 2. Letzte Zeile mit „·“: Outro (Marke · Claim · Adresse).
 * 3. Mittlere Zeilen mit Zahl und Einheit: Zahl-Szene. Sonst bekommen sie der Reihe nach je einen Screen.
 * 4. Sind die Screens aufgebraucht: Symbol, wenn ein Schlagwort passt, sonst großer Text.
 */
export function editorPlan(e: EditorEingabe): EditorErgebnis {
  const zeilen = skriptZeilen(e.skript).slice(0, MAX_SZENEN)
  const fehler: string[] = []
  const warnungen: string[] = []
  if (!zeilen.length) return { szenen: [], drehbuch: null, fehler: ['Schreib ein Skript: eine Zeile pro Szene.'], warnungen }
  if (skriptZeilen(e.skript).length > MAX_SZENEN) warnungen.push(`Höchstens ${MAX_SZENEN} Zeilen. Die übrigen fallen weg.`)
  // Handwahl nur für vorhandene Zeilen und nur mit Screens, die noch gewählt sind.
  const wahl: Record<number, SzenenWahl> = {}
  for (const [k, w] of Object.entries(e.wahl ?? {})) {
    const i = Number(k)
    if (!(i >= 0 && i < zeilen.length)) continue
    const sc = w.screens?.filter((id) => e.screens.includes(id))
    wahl[i] = { ...w, screens: sc?.length ? sc : undefined }
  }
  const frei = [...e.screens].filter((id) => !Object.values(wahl).some((w) => w.screens?.includes(id)))
  let next = 0
  const szenen: EditorSzene[] = []
  const out: Szene[] = []
  zeilen.forEach((text, i) => {
    const w = wahl[i] ?? {}
    const letzte = i === zeilen.length - 1
    let typ: EditorSzene['typ']
    if (w.typ && w.typ !== 'auto') typ = w.typ
    else if (i === 0 && zeilen.length > 1) typ = worte(text) <= 4 ? 'hook' : 'aussage'
    else if (letzte && OUTRO_TEIL.test(text)) typ = 'outro'
    else if (ZAHL.test(text)) typ = 'zahl'
    else if (w.screens?.length || (next < frei.length && text.length <= 40)) typ = 'screen'
    else typ = symbolFuer(text) ? 'symbol' : 'aussage'
    let screens: string[] = []
    if (typ === 'screen') {
      if (w.screens?.length) screens = w.screens.slice(0, 3)
      else if (next < frei.length) screens = [frei[next++]]
    }
    const sz: EditorSzene = { zeile: i, text, typ, auto: !w.typ || w.typ === 'auto', screens }
    const hin = (h: string): void => {
      sz.hinweis = h
      fehler.push(`Zeile ${i + 1}: ${h}`)
    }
    const ue = uebergang(e.stil.schnitt, i)
    let s: Szene | null = null
    switch (typ) {
      case 'hook': {
        const h = text.toUpperCase().replace(/[.!]+$/, '').trim()
        if (worte(text) > 4) hin('Ein Hook hat höchstens 4 Wörter. Kürze die Zeile oder stell die Szene auf „Text“.')
        else if (!h) hin('Der Hook braucht Text.')
        else s = { typ: 'hook', text: h, sprecher: text }
        break
      }
      case 'aussage': {
        if (text.length <= 48) s = { typ: 'aussage', text, sprecher: text }
        else {
          const zz = zweiZeilen(text)
          if (zz && zz[0].length <= 48) s = { typ: 'aussage', text: zz[0], zeile2: zz[1], sprecher: text }
          else hin(`Zu lang für eine Text-Szene (höchstens ${MAX_ZEILE * 2} Zeichen in zwei Zeilen). Teile die Zeile.`)
        }
        break
      }
      case 'symbol': {
        const sym = w.symbol ?? symbolFuer(text) ?? 'haken'
        if (text.length > 48) hin('Zu lang für eine Symbol-Szene (höchstens 48 Zeichen).')
        else s = { typ: 'symbol', symbol: sym, text, sprecher: text }
        break
      }
      case 'zahl': {
        const m = ZAHL.exec(text)
        if (!m) {
          hin('In der Zeile steht keine Zahl mit Einheit (z. B. „480 €“, „53 %“, „3 Std.“).')
          break
        }
        const wert = m[1].trim().slice(0, 18)
        if (text.length > 240) {
          hin('Zu lang (höchstens 240 Zeichen).')
          break
        }
        const rest = (text.slice(0, m.index) + text.slice(m.index + m[0].length)).replace(/\s+/g, ' ').replace(/^[\s,.:–-]+|[\s,.:–-]+$/g, '').trim()
        s = { typ: 'zahl', wert, label: (rest || 'Ergebnis').slice(0, 40), sprecher: text }
        break
      }
      case 'screen': {
        if (!screens.length) hin('Kein Screen frei. Wähle links einen Screen aus oder stell die Szene um.')
        else if (text.length > 40) hin('Neben dem Handy stehen höchstens 40 Zeichen. Kürze die Zeile.')
        else {
          const p = w.punkt ?? (e.stil.finger || e.stil.zoom ? { x: 0.5, y: 0.55 } : undefined)
          s = { typ: 'screen', karten: screens, text, seite: szenen.filter((x) => x.typ === 'screen').length % 2 ? 'links' : 'rechts', ...(e.stil.finger && p ? { tipp: p } : {}), ...(e.stil.zoom && p ? { zoom: p } : {}), sprecher: text }
        }
        break
      }
      case 'outro': {
        const teile = text.split(OUTRO_TEIL).map((x) => x.trim()).filter(Boolean)
        const url = teile.find((x) => URL.test(x))
        const rest = teile.filter((x) => x !== url)
        const marke = rest[0] ?? ''
        const claim = rest.slice(1).join(' · ')
        if (!marke || !claim) hin('Outro so schreiben: Marke · Claim · Adresse (z. B. „ImmoMVP · Vermieten ohne Verwalten · immomvp.de“).')
        else s = { typ: 'outro', marke: marke.slice(0, 40), claim: claim.slice(0, 70), ...(url ? { url } : {}), ...(e.logo ? { karte: e.logo } : {}), sprecher: [marke, claim].join('. ').slice(0, 240) }
        if (!letzte) hin('Das Outro steht am Ende.')
        break
      }
    }
    if (s && ue) s.uebergang = ue
    if (s) out.push(s)
    szenen.push(sz)
  })
  if (szenen.filter((s) => s.typ === 'hook').length > 1) fehler.push('Nur ein Hook pro Video.')
  if (szenen.filter((s) => s.typ === 'outro').length > 1) fehler.push('Nur ein Outro pro Video.')
  const stil: VideoStil = {
    motion: e.stil.motion,
    darstellung: e.stil.darstellung,
    ringe: e.stil.ringe,
    leuchten: e.stil.leuchten,
    koernung: e.stil.koernung,
    untertitel: e.stil.untertitel,
    tempo: e.stil.tempo
  }
  const titel = e.titel.trim() || zeilen[0].slice(0, 60)
  // Die Beschreibung zählt nur bei erzeugter Musik; bei „Ruhig“ würde sie sonst das Erzeugen auslösen.
  const mb = e.stil.musik === 'beschreibung' || e.stil.musik.startsWith('klang:') ? (e.stil.musikBeschreibung ?? '').trim() : ''
  let drehbuch: Drehbuch | null = fehler.length ? null : { titel, format: e.stil.format, musik: e.stil.musik, ...(mb ? { musikBeschreibung: mb } : {}), erzaehler: e.stil.erzaehler, szenen: out, stil }
  // Dieselbe Prüfung wie beim Render: was sie ablehnt, sperrt schon hier den Knopf.
  if (drehbuch) {
    const p = parseDrehbuch(drehbuch)
    if (p.ok) drehbuch = p.drehbuch
    else {
      fehler.push(...p.fehler)
      drehbuch = null
    }
  }
  return { szenen, drehbuch, fehler, warnungen }
}

/** Grobe Länge in Sekunden für die Vorschau (ohne Erzähler genau, mit Erzähler geschätzt). */
export function geschaetzteDauer(e: EditorEingabe): number {
  const z = skriptZeilen(e.skript).slice(0, MAX_SZENEN)
  const sprech = z.reduce((n, t) => n + Math.max(e.stil.tempo, worte(t) / 2.4 + 0.4), 0)
  return Math.round((e.stil.erzaehler ? sprech : z.length * e.stil.tempo) * 10 + 26) / 10
}

export const ALLE_SYMBOLE = SYMBOLE
