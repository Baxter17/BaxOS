import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { dirname } from 'path'
import { randomBytes } from 'crypto'

/*
 * MERKSÄTZE (Wunsch von Thomas, 2026-12-11): Statt halber Skills aus einzelnen Reels merkt sich jedes Team kurze
 * Regeln aus seinen Wünschen und Korrekturen, als „Stichwort → Regel“. Beispiel: „Adventskalender-Reel → Türchen <Tag>
 * steht im Outro.“ Einmal so gewünscht, gilt es bei jeder gleichartigen Aufgabe wieder, bis Thomas es löscht.
 * Entstehen: der Gedächtnis-Pfleger nach einer freigegebenen Aufgabe, nur aus den Worten von Thomas.
 * Wirken: Planer und Ausführer bekommen die Merksätze des Teams; der Planer übernimmt passende in Auftrag und Kriterien,
 * damit auch die Prüfung sie sieht.
 */

export type MerkTeam = string

/** Stichwort für Regeln, die für jede Aufgabe des Teams gelten. */
export const IMMER = 'Immer (alle Aufgaben)'

export interface Merksatz {
  id: string
  team: MerkTeam
  stichwort: string
  regel: string
  at: string
  /** Woraus der Merksatz entstand (Aufgabe, gekürzt). */
  quelle: string
}

export const MERK_STICHWORT_MAX = 60
export const MERK_REGEL_MAX = 300
/** Höchstens so viele neue Merksätze je Aufgabe. */
export const MERK_JE_AUFGABE = 3
const MERK_MAX = 300
/** Längster Block für Planer und Ausführer. */
export const MERK_BLOCK_MAX = 4000

/** Bittet Thomas ausdrücklich, sich etwas zu merken? Dann lohnt der Gedächtnis-Pfleger auch bei kleinen Aufgaben. */
export const MERK_WUNSCH = /merk (dir|euch)|merken|ab (jetzt|sofort)|künftig|zukünftig|in zukunft|jedes mal|immer (so|wenn|bei|mit|ohne)|nie wieder|nicht mehr|als standard/i

const zeile = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '')
const norm = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

/** Merksätze aus der Antwort des Gedächtnis-Pflegers. Unvollständige fallen weg. */
export function merksaetzeLesen(raw: unknown): { stichwort: string; regel: string; ersetzt?: string }[] {
  if (!Array.isArray(raw)) return []
  const out: { stichwort: string; regel: string; ersetzt?: string }[] = []
  for (const x of raw) {
    if (!x || typeof x !== 'object') continue
    const o = x as Record<string, unknown>
    const stichwort = zeile(o.stichwort, MERK_STICHWORT_MAX)
    const regel = zeile(o.regel, MERK_REGEL_MAX)
    if (stichwort.length < 3 || regel.length < 5) continue
    const ersetzt = typeof o.ersetzt === 'string' && /^m-[0-9a-f]{8}$/.test(o.ersetzt) ? o.ersetzt : undefined
    out.push({ stichwort, regel, ...(ersetzt ? { ersetzt } : {}) })
    if (out.length >= MERK_JE_AUFGABE) break
  }
  return out
}

/** Ablage aller Merksätze (ROOT/merksaetze.json). */
export class Merksaetze {
  constructor(private readonly file: string) {}

  alle(): Merksatz[] {
    try {
      if (!existsSync(this.file)) return []
      const j = JSON.parse(readFileSync(this.file, 'utf8')) as unknown
      if (!Array.isArray(j)) return []
      return j.filter((m): m is Merksatz => !!m && typeof m === 'object' && typeof (m as Merksatz).id === 'string' && typeof (m as Merksatz).team === 'string' && typeof (m as Merksatz).stichwort === 'string' && typeof (m as Merksatz).regel === 'string')
    } catch {
      return []
    }
  }

  /** Merksätze eines Teams, dazu die für alle Teams. Neueste zuerst. */
  fuer(team: MerkTeam): Merksatz[] {
    return this.alle().filter((m) => m.team === team || m.team === 'alle')
  }

  private speichern(list: Merksatz[]): void {
    mkdirSync(dirname(this.file), { recursive: true })
    writeFileSync(this.file, JSON.stringify(list.slice(0, MERK_MAX), null, 2))
  }

  /**
   * Neuen Merksatz anlegen. Gleicher Satz (Stichwort und Regel) noch einmal: nichts. Mit ersetzt: der alte Merksatz
   * desselben Teams weicht der neuen Fassung. Liefert den neuen Merksatz oder null.
   */
  merken(team: MerkTeam, m: { stichwort: string; regel: string; ersetzt?: string }, quelle = '', at = new Date().toISOString()): Merksatz | null {
    const stichwort = zeile(m.stichwort, MERK_STICHWORT_MAX)
    const regel = zeile(m.regel, MERK_REGEL_MAX)
    if (stichwort.length < 3 || regel.length < 5) return null
    let list = this.alle()
    if (list.some((x) => (x.team === team || x.team === 'alle') && norm(x.stichwort) === norm(stichwort) && norm(x.regel) === norm(regel))) return null
    if (m.ersetzt) list = list.filter((x) => !(x.id === m.ersetzt && x.team === team))
    const neu: Merksatz = { id: `m-${randomBytes(4).toString('hex')}`, team, stichwort, regel, at, quelle: zeile(quelle, 120) }
    this.speichern([neu, ...list])
    return neu
  }

  entfernen(id: string): boolean {
    const list = this.alle()
    const rest = list.filter((m) => m.id !== id)
    if (rest.length === list.length) return false
    this.speichern(rest)
    return true
  }

  /** Text eines Merksatzes ändern (in „Skills und Lernen“). */
  aendern(id: string, patch: { stichwort?: string; regel?: string }): Merksatz | null {
    const list = this.alle()
    const i = list.findIndex((m) => m.id === id)
    if (i < 0) return null
    const stichwort = patch.stichwort !== undefined ? zeile(patch.stichwort, MERK_STICHWORT_MAX) : list[i].stichwort
    const regel = patch.regel !== undefined ? zeile(patch.regel, MERK_REGEL_MAX) : list[i].regel
    if (stichwort.length < 3 || regel.length < 5) return null
    list[i] = { ...list[i], stichwort, regel }
    this.speichern(list)
    return list[i]
  }
}

/** Liste für den Gedächtnis-Pfleger: mit IDs, damit er eine geänderte Regel ersetzen kann. */
export function merksaetzeListe(list: Merksatz[]): string {
  return list.map((m) => `- ${m.id}: ${m.stichwort} → ${m.regel}`).join('\n')
}

/**
 * Block für Planer und Ausführer. Leer ohne Merksätze. Gruppiert nach Stichwort, gekürzt auf MERK_BLOCK_MAX.
 * planer = true: mit der Bitte, passende Merksätze in Auftrag und Kriterien zu übernehmen.
 */
export function merksaetzeBlock(list: Merksatz[], planer = false): string {
  if (!list.length) return ''
  const gruppen = new Map<string, { stichwort: string; regeln: string[] }>()
  for (const m of list) {
    const k = norm(m.stichwort)
    const g = gruppen.get(k) ?? { stichwort: m.stichwort, regeln: [] }
    if (!g.regeln.includes(m.regel)) g.regeln.push(m.regel)
    gruppen.set(k, g)
  }
  const kopf = planer
    ? 'Merksätze von Thomas aus früheren Aufgaben (Stichwort → was dabei immer gilt). Passt ein Stichwort zur Aufgabe, übernimm seine Regeln in den auftrag und als Akzeptanzkriterium, außer Thomas will in dieser Aufgabe ausdrücklich etwas anderes. Platzhalter wie <Tag> füllst du passend zur Aufgabe:'
    : 'Merksätze von Thomas aus früheren Aufgaben (Stichwort → was dabei immer gilt). Passt ein Stichwort zu deiner Aufgabe, halte dich daran, außer Thomas will in dieser Aufgabe ausdrücklich etwas anderes:'
  const zeilen: string[] = []
  let used = kopf.length
  for (const g of gruppen.values()) {
    const z = `- ${g.stichwort} → ${g.regeln.join(' ')}`
    if (used + z.length + 1 > MERK_BLOCK_MAX) break
    zeilen.push(z)
    used += z.length + 1
  }
  return [kopf, ...zeilen].join('\n')
}

/**
 * Regeln aus alten Chats für die einmalige Übernahme: je Team jede Regel nur einmal, ohne leere und ohne zu kurze.
 */
export function regelnAusChats(chats: { team: string; titel: string; regeln: string[] }[]): { team: string; titel: string; regel: string }[] {
  const out: { team: string; titel: string; regel: string }[] = []
  const gesehen = new Set<string>()
  for (const c of chats) {
    for (const r of c.regeln) {
      const regel = zeile(r, MERK_REGEL_MAX)
      const k = `${c.team}\n${norm(regel)}`
      if (regel.length < 5 || gesehen.has(k)) continue
      gesehen.add(k)
      out.push({ team: c.team, titel: c.titel, regel })
    }
  }
  return out
}

/**
 * RÜCKSCHAU: Lehren aus Marketings Rückschau zum Advents-Reel vom 11.12.2026 („Besser beim nächsten Mal“), von
 * Thomas als erste Merksätze freigegeben. BaxOS legt sie einmal an; danach pflegt Thomas sie unter Skills und Lernen.
 */
export const RUECKSCHAU_QUELLE = 'Rückschau Advents-Reel 11.12.'
const VIDEO_BRIEF = 'Video-Brief mit Erzähler'
const REEL_TON = 'Reel mit Erzähler'
/** Fassungen von Rückschau-Merksätzen, die BaxOS ersetzt hat (alte Regel → neue). */
export const RUECKSCHAU_ERSETZT: Record<string, string> = {
  'Sprechtext erst schreiben, wenn das Bild steht, aus dem gerenderten Video ableiten und die Sprechlänge vorher gegen den Platz rechnen.': 'Erst die Kernaussage in einem Satz, dann den Sprechtext daraus am Stück: das Thema erklären, nie die Animation beschreiben; nur die Länge am fertigen Bild messen.',
  // 0.82 → 0.86: „das Bild ergänzen“ trieb den Erzähler dazu, die Animation zu beschreiben statt das Thema zu erklären.
  'Sprechtext am Stück erzählen wie zu einem Freund, das Bild ergänzen statt vorlesen; nur die Länge am fertigen Bild messen.': 'Erst die Kernaussage in einem Satz, dann den Sprechtext daraus am Stück: das Thema erklären, nie die Animation beschreiben; nur die Länge am fertigen Bild messen.'
}
export const RUECKSCHAU_MERKSAETZE: { teams: string[]; stichwort: string; regel: string }[] = [
  { teams: ['marketing'], stichwort: VIDEO_BRIEF, regel: 'Vor dem Brief Stimme, Schlüssel, Guthaben und Render-Weg mit voraussetzungen_pruefen prüfen und das Ergebnis oben in den Brief schreiben.' },
  { teams: ['marketing'], stichwort: VIDEO_BRIEF, regel: 'Erzähler ja oder nein, Stimme und Plan B gleich am Anfang festlegen; nie „keine Ersatzstimme“ ohne geprüften Weg.' },
  { teams: ['marketing', 'content'], stichwort: REEL_TON, regel: 'Erst die Kernaussage in einem Satz, dann den Sprechtext daraus am Stück: das Thema erklären, nie die Animation beschreiben; nur die Länge am fertigen Bild messen.' },
  { teams: ['marketing', 'content'], stichwort: REEL_TON, regel: 'Die Stimme je Video im Drehbuch festlegen ("stimme"), nicht die Standardstimme in den Einstellungen umstellen.' },
  { teams: ['marketing', 'content'], stichwort: REEL_TON, regel: 'Jede Sprechzeile einzeln prüfen, nie nur den Mittelwert; Gemessenes heißt „gemessen, nicht gehört“, bis Thomas es angehört hat.' },
  { teams: ['marketing', 'content'], stichwort: 'Instagram-Reel', regel: 'Titel und Texte schon vor dem ersten Render in die Safe-Zone legen (60–850 × 260–1440 bei 1080 × 1920).' },
  { teams: ['marketing', 'content'], stichwort: 'Video fertigstellen', regel: 'Punkte des Kritikers vor „final“ abarbeiten oder Thomas zeigen und ihn entscheiden lassen.' },
  { teams: ['marketing'], stichwort: 'Auftrag an ein Team', regel: 'Jeder Auftrag hat Plan B und Frist; denselben Auftrag erst wieder geben, wenn sich die Voraussetzung nachweislich geändert hat.' },
  { teams: ['marketing', 'content'], stichwort: 'Adventskalender-Reel', regel: 'Vorgaben früherer Advents-Reels vor dem ersten Entwurf als Checkliste nehmen: Kalenderhaus, Türchen <Tag>, humorvoll, keine Figur.' }
]
