import type { PostKanal } from './leitplanken'
import { istVideotyp, VIDEOTYPEN, type Videotyp } from './videotypen'

/*
 * REDAKTIONSPLAN: Serien mit Folgen (Themen von dir oder Vorschläge von Marketing). Jede freigegebene Folge bekommt
 * einen Termin aus dem Rhythmus der Serie. BaxOS startet die Produktion VORLAUF Tage vorher, höchstens PARALLEL Folgen
 * gleichzeitig, prüft die Mindestlatte und plant das Video beim Posting-Dienst zum Termin ein. Reine Logik, getestet in
 * tests/redaktion.test.ts. Main: src/main/redaktion.ts, Ansicht: src/renderer/src/Redaktion.tsx.
 */

/** bereit: fertig über der Mindestlatte, du lädst es selbst hoch (TikTok Studio, Meta Business Suite) und planst es dort. */
export type FolgeStatus = 'idee' | 'freigegeben' | 'in_arbeit' | 'bereit' | 'geplant' | 'gepostet' | 'problem'

export interface Folge {
  id: string
  nr: number
  thema: string
  notiz?: string
  von: 'du' | 'marketing'
  status: FolgeStatus
  /** Posttermin (ISO). Freigegebene Folgen bekommen ihn aus dem Rhythmus, ab Produktionsstart steht er fest. */
  termin?: string
  /** Chat der Produktion bei Marketing (darüber findet BaxOS die Produktion im Studio). */
  chatId?: string
  gestartet?: string
  /** Geplanter Post beim Posting-Dienst. */
  postId?: string
  /** Produktion im Studio (neueste Fassung), für die Knöpfe zum Hochladen. */
  produktion?: string
  /** Was fehlt oder schiefging (bei status problem) oder eine Warnung kurz vor dem Termin. */
  hinweis?: string
}

export interface Serie {
  id: string
  name: string
  /** Worum es in der Serie geht: Zielgruppe, Ton, Stil (geht in jeden Auftrag). */
  ziel: string
  format: 'reel' | 'tutorial'
  /** VIDEOTYP der Folgen (nur Reels). Fehlt er, wählt Marketing je Folge. */
  videotyp?: Videotyp
  kanaele: PostKanal[]
  /** Wochentage (0 = Sonntag … 6 = Samstag) und Uhrzeit HH:MM. */
  tage: number[]
  zeit: string
  /** Erster möglicher Tag (YYYY-MM-DD). */
  start: string
  status: 'aktiv' | 'pausiert'
  folgen: Folge[]
  at: string
}

export const VORLAUF_TAGE = 3
export const PARALLEL = 2
export const MAX_FOLGEN = 60
const TAG_MS = 86_400_000
export const WOCHENTAG = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'] as const

export interface SerieEingabe {
  name?: unknown
  ziel?: unknown
  format?: unknown
  /** Typ der Folgen; leer = Marketing wählt je Folge. */
  videotyp?: unknown
  kanaele?: unknown
  tage?: unknown
  zeit?: unknown
  start?: unknown
  status?: unknown
}

const txt = (x: unknown, max: number): string => (typeof x === 'string' ? x.replace(/\s+/g, ' ').trim().slice(0, max) : '')
const KANAELE: PostKanal[] = ['tiktok', 'instagram', 'youtube', 'facebook']

/** Neue Serie oder Änderung prüfen. Liefert die Felder oder einen Satz, was nicht stimmt. */
export function serieFelder(e: SerieEingabe, vorher?: Serie): Omit<Serie, 'id' | 'folgen' | 'at'> | string {
  const name = e.name === undefined && vorher ? vorher.name : txt(e.name, 80)
  if (!name) return 'Gib der Serie einen Namen.'
  const format = e.format === 'tutorial' || e.format === 'reel' ? e.format : (vorher?.format ?? 'reel')
  const kanaele = Array.isArray(e.kanaele) ? KANAELE.filter((k) => (e.kanaele as unknown[]).includes(k)) : (vorher?.kanaele ?? (format === 'tutorial' ? ['youtube'] : ['tiktok', 'instagram']))
  if (!kanaele.length) return 'Wähl mindestens einen Kanal.'
  if (format === 'tutorial' && kanaele.some((k) => k !== 'youtube')) return 'Tutorials (16:9) gehen nur auf YouTube.'
  const tage = Array.isArray(e.tage) ? [...new Set((e.tage as unknown[]).filter((t): t is number => typeof t === 'number' && Number.isInteger(t) && t >= 0 && t <= 6))].sort() : (vorher?.tage ?? [])
  if (!tage.length) return 'Wähl mindestens einen Wochentag.'
  const zeit = e.zeit === undefined && vorher ? vorher.zeit : txt(e.zeit, 5)
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(zeit)) return 'Uhrzeit als HH:MM, etwa 18:00.'
  const start = e.start === undefined && vorher ? vorher.start : txt(e.start, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || Number.isNaN(Date.parse(`${start}T00:00:00`))) return 'Startdatum als JJJJ-MM-TT.'
  const ziel = e.ziel === undefined && vorher ? vorher.ziel : txt(e.ziel, 1500)
  const status = e.status === 'pausiert' || e.status === 'aktiv' ? e.status : (vorher?.status ?? 'aktiv')
  // Eine Änderung ohne videotyp lässt ihn, wie er ist; '' nimmt ihn weg.
  const typ = e.videotyp === undefined ? vorher?.videotyp : e.videotyp
  return { name, ziel, format, videotyp: format === 'reel' && istVideotyp(typ) ? typ : undefined, kanaele, tage, zeit, start, status }
}

/** Die nächsten n Termine der Serie ab einem Zeitpunkt (Ortszeit), ohne die belegten. */
export function termine(s: Pick<Serie, 'tage' | 'zeit' | 'start'>, ab: Date, n: number, belegt: string[] = []): string[] {
  const [h, m] = s.zeit.split(':').map(Number)
  const besetzt = new Set(belegt.map((b) => new Date(b).getTime()))
  const startTag = new Date(`${s.start}T00:00:00`)
  const tag = new Date(Math.max(ab.getTime(), startTag.getTime()))
  tag.setHours(0, 0, 0, 0)
  const out: string[] = []
  for (let i = 0; i < 800 && out.length < n; i++) {
    const t = new Date(tag.getFullYear(), tag.getMonth(), tag.getDate() + i, h, m)
    if (!s.tage.includes(t.getDay()) || t.getTime() <= ab.getTime() || t.getTime() < startTag.getTime() || besetzt.has(t.getTime())) continue
    out.push(t.toISOString())
  }
  return out
}

/** Hat die Folge einen festen Termin (läuft schon oder ist eingeplant)? */
const fest = (f: Folge): boolean => f.status === 'in_arbeit' || f.status === 'bereit' || f.status === 'geplant' || f.status === 'gepostet' || (f.status === 'problem' && !!f.chatId)

/**
 * Freigegebene Folgen bekommen in ihrer Reihenfolge die nächsten freien Termine. Laufende und eingeplante behalten
 * ihren. Ideen haben keinen Termin.
 */
export function termineVerteilen(s: Serie, jetzt: Date): Serie {
  const belegt = s.folgen.filter((f) => fest(f) && f.termin).map((f) => f.termin!)
  const offen = s.folgen.filter((f) => f.status === 'freigegeben').sort((a, b) => a.nr - b.nr)
  const t = termine(s, jetzt, offen.length, belegt)
  const neu = new Map(offen.map((f, i) => [f.id, t[i]]))
  return { ...s, folgen: s.folgen.map((f) => (f.status === 'idee' ? { ...f, termin: undefined } : neu.has(f.id) ? { ...f, termin: neu.get(f.id) } : f)) }
}

/** Folgen, deren Produktion jetzt starten soll: Termin in höchstens VORLAUF Tagen, höchstens PARALLEL gleichzeitig. */
export function startbereit(s: Serie, jetzt: Date, vorlauf = VORLAUF_TAGE, parallel = PARALLEL): Folge[] {
  if (s.status !== 'aktiv') return []
  const laufend = s.folgen.filter((f) => f.status === 'in_arbeit').length
  const frei = Math.max(0, parallel - laufend)
  return s.folgen
    .filter((f) => f.status === 'freigegeben' && f.termin && Date.parse(f.termin) - jetzt.getTime() <= vorlauf * TAG_MS)
    .sort((a, b) => Date.parse(a.termin!) - Date.parse(b.termin!))
    .slice(0, frei)
}

/** Warnung kurz vor dem Termin: noch nicht eingeplant, weniger als 24 Stunden Zeit oder schon vorbei. */
export function terminWarnung(f: Folge, jetzt: Date): string | null {
  if (!f.termin || f.status === 'geplant' || f.status === 'gepostet' || f.status === 'idee') return null
  const rest = Date.parse(f.termin) - jetzt.getTime()
  if (rest < 0) return f.status === 'bereit' ? 'Termin vorbei: lade das Video hoch oder verschieb die Folge.' : 'Termin verpasst: das Video war nicht rechtzeitig fertig.'
  if (rest < TAG_MS) return f.status === 'bereit' ? `Termin in ${Math.max(1, Math.round(rest / 3_600_000))} Stunden: jetzt hochladen und einplanen.` : `Termin in ${Math.max(1, Math.round(rest / 3_600_000))} Stunden, das Video ist noch nicht eingeplant.`
  return null
}

/** TikTok plant höchstens 10 Tage im Voraus: ab dann lohnt das Hochladen. */
export const TIKTOK_PLAN_TAGE = 10

/** Hinweis für eine Folge, die bereit zum Hochladen ist. */
export function bereitHinweis(f: Folge, jetzt: Date): string {
  if (!f.termin) return 'Bereit: in TikTok Studio und Meta Business Suite hochladen und einplanen.'
  const tage = (Date.parse(f.termin) - jetzt.getTime()) / TAG_MS
  const wann = new Date(f.termin).toLocaleString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
  return tage > TIKTOK_PLAN_TAGE ? `Bereit für ${wann}. TikTok nimmt Planungen erst ab ${TIKTOK_PLAN_TAGE} Tagen vorher an.` : `Bereit für ${wann}: in TikTok Studio und Meta Business Suite hochladen und dort einplanen, dann als gepostet markieren.`
}

/** Themenliste aus dem Werkzeug serie_themen (Marketing schlägt vor). */
export function themenLesen(x: unknown): { thema: string; notiz?: string }[] {
  return (Array.isArray(x) ? x : []).slice(0, 30).flatMap((o) => {
    const r: Record<string, unknown> = o && typeof o === 'object' ? (o as Record<string, unknown>) : { thema: o }
    const thema = txt(r.thema, 200)
    const notiz = txt(r.notiz, 300)
    return thema ? [{ thema, ...(notiz ? { notiz } : {}) }] : []
  })
}

/** Auftrag an Marketing für eine Folge. */
export function folgeAuftrag(s: Serie, f: Folge): string {
  const wann = f.termin ? new Date(f.termin).toLocaleString('de-DE', { weekday: 'long', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : 'bald'
  const tutorial = s.format === 'tutorial'
  return [
    `Redaktionsplan: Folge ${f.nr} der Serie „${s.name}“. Thema: ${f.thema}${f.notiz ? ` (${f.notiz})` : ''}.`,
    s.videotyp && !tutorial ? `Videotyp: ${VIDEOTYPEN[s.videotyp].name}` : '',
    s.ziel ? `Worum es in der Serie geht: ${s.ziel}` : '',
    `Format: ${tutorial ? 'Tutorial für YouTube (16:9). Schreib den Tutorial-Brief (Skill „Tutorial-Brief“), speichere Titel, Beschreibung mit Kapitelmarken und Tags mit studio_youtube.' : 'Reel (9:16). Schreib den Video-Brief und die Caption (studio_caption).'}`,
    `Gepostet wird am ${wann} auf ${s.kanaele.join(', ')}. BaxOS plant es selbst ein, sobald das Video die Mindestlatte erreicht: gib den Brief an Content und sorg dafür, dass das Video vorher fertig ist. Poste nie selbst.`
  ]
    .filter(Boolean)
    .join('\n\n')
}

/** Auftrag an Marketing: Themen vorschlagen. */
export function vorschlagAuftrag(s: Serie, anzahl: number): string {
  const schon = s.folgen.map((f) => `- ${f.thema}`).join('\n')
  return [
    `Redaktionsplan: Schlag ${anzahl} Themen für die Serie „${s.name}“ (${s.format === 'tutorial' ? 'Tutorials für YouTube' : 'Reels'}) vor.`,
    s.ziel ? `Worum es in der Serie geht: ${s.ziel}` : '',
    s.videotyp && s.format === 'reel' ? `Jede Folge ist vom Videotyp ${VIDEOTYPEN[s.videotyp].name} (${VIDEOTYPEN[s.videotyp].wofuer}): Schlag nur Themen vor, die so erzählt stark sind.` : '',
    schon ? `Diese Themen gibt es schon (nichts doppelt):\n${schon}` : '',
    `Nutz die Hook-Ideen und Regeln aus den Leitplanken. Jedes Thema ist ein kurzer Satz, dazu in notiz der Hook oder der Kern. Speichere die Liste mit serie_themen (serie „${s.id}“). Baue noch kein Video, Thomas gibt die Themen erst frei.`
  ]
    .filter(Boolean)
    .join('\n\n')
}

/** Kurzer Stand der Serie für die Liste. */
export function serieStand(s: Serie): { ideen: number; offen: number; laufend: number; bereit: number; geplant: number; gepostet: number; probleme: number } {
  const n = (st: FolgeStatus): number => s.folgen.filter((f) => f.status === st).length
  return { ideen: n('idee'), offen: n('freigegeben'), laufend: n('in_arbeit'), bereit: n('bereit'), geplant: n('geplant'), gepostet: n('gepostet'), probleme: n('problem') }
}

/** Schnittstelle zum Renderer (preload/redaktion.ts). */
export interface RedaktionApi {
  redaktion(): Promise<Serie[]>
  onRedaktionChanged(cb: () => void): () => void
  serieAnlegen(e: SerieEingabe): Promise<Serie | { fehler: string }>
  serieAendern(id: string, e: SerieEingabe): Promise<Serie | { fehler: string }>
  serieEntfernen(id: string): Promise<void>
  folgeHinzu(serie: string, thema: string, notiz?: string): Promise<Serie | { fehler: string }>
  /** freigegeben true: Idee freigeben (bekommt einen Termin), false: zurück zur Idee (nur vor dem Start). */
  folgeAendern(serie: string, folge: string, patch: { thema?: string; notiz?: string; freigegeben?: boolean; verschieben?: boolean }): Promise<Serie | { fehler: string }>
  folgeEntfernen(serie: string, folge: string): Promise<Serie | { fehler: string }>
  alleFreigeben(serie: string): Promise<Serie | { fehler: string }>
  themenVorschlagen(serie: string, anzahl: number): Promise<{ chatId: string } | { fehler: string }>
}
