import type { TeamId } from './types'

/*
 * STUDIO: Eine Produktion ist die ganze Auftragskette eines Videos (Marketing → Content → 3D), gebündelt unter der
 * obersten Aufgabe. BaxOS sammelt hier, was die Teams tun (Werkzeuge, Ergebnisse, Fortschritt), und baut daraus die
 * Schrittliste, die Spuren der Timeline, die 3D-Clips und die Kontaktbögen. Reine Logik ohne Electron, getestet in
 * tests/studio.test.ts. Main-Prozess: src/main/studio.ts, Ansicht: src/renderer/src/Studio.tsx.
 */

export type StudioSchrittId = 'brief' | 'stimme' | 'timing' | 'musik' | 'dreiD' | 'komposition' | 'render' | 'kritik'
export type SchrittStatus = 'offen' | 'laeuft' | 'fertig' | 'fehler'

export const STUDIO_SCHRITTE: readonly { id: StudioSchrittId; label: string }[] = [
  { id: 'brief', label: 'Brief schreiben' },
  { id: 'stimme', label: 'Erzähler einsprechen' },
  { id: 'timing', label: 'Jeden Satz timen' },
  { id: 'musik', label: 'Musik und Takt' },
  { id: 'dreiD', label: '3D-Szenen bauen' },
  { id: 'komposition', label: 'Szenen schneiden' },
  { id: 'render', label: 'Alle Frames rendern' },
  { id: 'kritik', label: 'Kritiker prüft' }
]

export interface StudioSchritt {
  id: StudioSchrittId
  status: SchrittStatus
  team?: TeamId
  /** Letzte Zeile zu diesem Schritt (Werkzeug-Hinweis oder Ergebnis). */
  text?: string
  seit?: string
  bis?: string
}

export interface StudioEreignis {
  at: string
  team: TeamId
  text: string
  art: 'werkzeug' | 'ergebnis' | 'fehler' | 'du'
  schritt?: StudioSchrittId
  /** Gleiche Werkzeuge hintereinander werden zusammengefasst. */
  anzahl?: number
  werkzeug?: string
}

export interface StudioSzene {
  nr: number
  von: number
  bis: number
  titel: string
  typ?: string
  /** Video-Karte eines 3D-Clips in dieser Szene. */
  clip?: string
}
export interface StudioZeile {
  von: number
  bis: number
  text: string
}
export interface StudioKlang {
  von: number
  bis: number
  titel: string
}
export interface StudioSpuren {
  dauer: number
  szenen: StudioSzene[]
  stimme: StudioZeile[]
  untertitel: StudioZeile[]
  musik: StudioKlang[]
  schlaege: number[]
  geraeusche: StudioKlang[]
  /** Woher die Szenen stammen: Drehbuch des eigenen Renderers, Meldung des Teams (Remotion) oder nur Ton. */
  quelle: 'drehbuch' | 'gemeldet' | 'ton'
}

export type ClipFreigabe = 'offen' | 'frei' | 'abgelehnt'
export interface StudioClip {
  karte: string
  titel: string
  /** Vorschaubild (Name im Asset-Ordner). */
  poster?: string
  /** Videodatei (Name im Asset-Ordner). */
  asset?: string
  dauer?: number
  alpha?: boolean
  freigabe: ClipFreigabe
  grund?: string
  at: string
}

export interface StudioRender {
  weg: 'remotion' | 'eigen'
  phase: 'render' | 'zusammensetzen' | 'fertig' | 'fehler'
  bild: number
  bilder: number
  seit: string
  text?: string
  restSek?: number
}

export interface StudioBewertung {
  runde: number
  gesamt: number
  urteil: 'fertig' | 'nachbessern'
  kriterien: { name: string; note: number }[]
  aenderungen: { zeit: string; was: string }[]
  karte?: string
}

export interface StudioProduktion {
  id: string
  titel: string
  team: TeamId
  chatId?: string
  start: string
  geaendert: string
  status: 'laeuft' | 'wartet' | 'fertig' | 'fehler'
  /** Alle Aufgaben der Kette mit Team und Chat (zum Anhalten und für Hinweise). */
  aufgaben: { id: string; team: TeamId; chatId?: string; aktiv: boolean }[]
  schritte: StudioSchritt[]
  ereignisse: StudioEreignis[]
  spuren?: StudioSpuren
  render?: StudioRender
  /** Kontaktbögen (Dateinamen im Studio-Ordner der Produktion). */
  boegen: string[]
  clips: StudioClip[]
  bewertung?: StudioBewertung
  /** Fertige Fassung: Video-Karte und Datei im Asset-Ordner. */
  video?: { karte: string; asset?: string }
  /** Wartet BaxOS gerade auf deine Freigabe eines 3D-Clips? */
  wartetAuf?: { karte: string; seit: string }
  /** FASSUNGEN: erste Produktion des Videos, Nummer dieser Fassung, Produktion davor und die früheren Videos. */
  kette?: string
  fassung?: number
  vorgaenger?: string
  fassungen?: { karte: string; asset?: string; at: string; gesamt?: number }[]
  /** Text zum Posten (schreibt Marketing mit studio_caption, du änderst ihn im Studio). */
  caption?: string
  /** FORMAT: Reel (9:16, Standard) oder Tutorial (16:9, YouTube). */
  format?: 'reel' | 'tutorial'
  /** YOUTUBE: Titel, Beschreibung (mit Kapitelmarken) und Tags, von Marketing (studio_youtube) oder von dir. */
  youtube?: { titel: string; beschreibung: string; tags: string[] }
  /** GEPOSTET: über Instagram aus BaxOS oder von dir von Hand markiert (etwa in der Instagram-App gepostet). */
  gepostet?: { at: string; wie: 'instagram' | 'dienst' | 'manuell'; link?: string }
}

export interface StudioEinstellungen {
  /** 3D-Clips erst nach deiner Freigabe ins Video einbauen. */
  clipFreigabe: boolean
}
export const STUDIO_STANDARD: StudioEinstellungen = { clipFreigabe: false }

/** Höchstens so viele Ereignisse je Produktion. */
export const MAX_EREIGNISSE = 400
/** Höchstens so viele Produktionen werden aufgehoben. */
export const MAX_PRODUKTIONEN = 40
/** Studio-Dateien (Kontaktbögen) im Asset-Protokoll. */
export const STUDIO_DATEI = /^[a-z0-9][a-z0-9._-]{0,80}\.(jpg|png)$/i
export const STUDIO_ID = /^[A-Za-z0-9_-]{1,80}$/

/** Werkzeugname ohne MCP-Vorsatz (mcp__baxos__sprache_erzeugen → sprache_erzeugen). */
export function werkzeugName(raw: string): string {
  return raw.replace(/^mcp__[a-z0-9_-]+__/i, '')
}

/** Werkzeuge, mit denen eine Produktion beginnt. Blender allein ist noch kein Video (eigene 3D-Aufgaben). */
const START = new Set(['voraussetzungen_pruefen', 'stimmen_liste', 'quellen_belegen', 'sprache_erzeugen', 'klang_erzeugen', 'remotion_rendern', 'video_rendern', 'video_bewerten', 'clip_holen', 'studio_szenen'])
export const startetProduktion = (name: string): boolean => START.has(werkzeugName(name))

/** Zu welchem Schritt gehört ein Werkzeug? null = nur im Verlauf. */
export function werkzeugSchritt(raw: string, team: TeamId): StudioSchrittId | null {
  const n = werkzeugName(raw)
  if (['voraussetzungen_pruefen', 'stimmen_liste', 'quellen_belegen'].includes(n)) return 'brief'
  if (n === 'auftrag_an_team') return team === 'marketing' ? 'brief' : 'dreiD'
  if (n === 'sprache_erzeugen') return 'stimme'
  if (n === 'klang_erzeugen') return 'musik'
  if (n.startsWith('blender_') || n === 'clip_holen') return 'dreiD'
  if (n === 'studio_szenen') return 'komposition'
  if (['Write', 'Edit', 'MultiEdit'].includes(n) && team === 'content') return 'komposition'
  if (['remotion_rendern', 'video_rendern', 'video_probe'].includes(n)) return 'render'
  if (['video_bewerten', 'video_kritik'].includes(n)) return 'kritik'
  if (n === 'board_add' && team === 'marketing') return 'brief'
  return null
}

const LABEL: Record<string, string> = {
  voraussetzungen_pruefen: 'Voraussetzungen prüfen',
  stimmen_liste: 'Stimmen ansehen',
  quellen_belegen: 'Fakten belegen',
  auftrag_an_team: 'Auftrag an ein Team',
  sprache_erzeugen: 'Erzähler einsprechen',
  klang_erzeugen: 'Musik oder Geräusch erzeugen',
  blender_szene: '3D-Szene bauen',
  blender_probe: '3D-Probebilder',
  blender_render: '3D-Clip rendern',
  blender_blendkit: 'Modelle bei Blendkit suchen',
  blender_polyhaven: 'Material bei Poly Haven suchen',
  clip_holen: '3D-Clip ins Projekt holen',
  studio_szenen: 'Szenenliste melden',
  remotion_rendern: 'Remotion rendert',
  video_rendern: 'Video rendern',
  video_probe: 'Probebilder rendern',
  video_bewerten: 'Kritiker bewertet',
  video_kritik: 'Art Director prüft',
  video_ansehen: 'Video ansehen',
  board_add: 'Karte anlegen',
  board_get: 'Karte lesen',
  board_search: 'Board durchsuchen',
  Read: 'Datei lesen',
  Write: 'Datei schreiben',
  Edit: 'Datei ändern',
  MultiEdit: 'Datei ändern',
  Bash: 'Befehl',
  Grep: 'Suchen',
  Glob: 'Dateien suchen'
}
export function werkzeugLabel(raw: string): string {
  const n = werkzeugName(raw)
  return LABEL[n] ?? n.replace(/_/g, ' ')
}

export function neueProduktion(id: string, titel: string, team: TeamId, at: string, chatId?: string): StudioProduktion {
  return {
    id,
    titel: kurzTitel(titel),
    team,
    ...(chatId ? { chatId } : {}),
    start: at,
    geaendert: at,
    status: 'laeuft',
    aufgaben: [],
    schritte: STUDIO_SCHRITTE.map((s) => ({ id: s.id, status: 'offen' as const })),
    ereignisse: [],
    boegen: [],
    clips: []
  }
}

/** Erste Zeile ohne Markdown, höchstens 80 Zeichen. */
export function kurzTitel(text: string): string {
  const z = (text.split('\n').find((l) => l.trim()) ?? '').replace(/[#*_`>]/g, '').replace(/\s+/g, ' ').trim()
  return z.length > 80 ? `${z.slice(0, 79).trimEnd()}…` : z || 'Video'
}

/** Aufgabe der Kette merken (Team, Chat, läuft sie gerade). */
export function aufgabeMerken(p: StudioProduktion, a: { id: string; team: TeamId; chatId?: string; aktiv: boolean }): void {
  const i = p.aufgaben.findIndex((x) => x.id === a.id)
  if (i >= 0) p.aufgaben[i] = { ...p.aufgaben[i], ...a }
  else p.aufgaben.push(a)
}

export function ereignisAnhaengen(p: StudioProduktion, e: StudioEreignis): void {
  const letzte = p.ereignisse[p.ereignisse.length - 1]
  // Gleiches Werkzeug desselben Teams direkt hintereinander: eine Zeile mit Zähler (Lesen, Suchen, Schreiben).
  if (letzte && e.art === 'werkzeug' && letzte.art === 'werkzeug' && letzte.team === e.team && letzte.werkzeug && letzte.werkzeug === e.werkzeug) {
    letzte.anzahl = (letzte.anzahl ?? 1) + 1
    letzte.text = e.text
    letzte.at = e.at
  } else p.ereignisse.push(e)
  if (p.ereignisse.length > MAX_EREIGNISSE) p.ereignisse.splice(0, p.ereignisse.length - MAX_EREIGNISSE)
  p.geaendert = e.at
}

export function schrittSetzen(p: StudioProduktion, id: StudioSchrittId, status: SchrittStatus, at: string, team?: TeamId, text?: string): void {
  const s = p.schritte.find((x) => x.id === id)
  if (!s) return
  if (status === 'laeuft' && s.status !== 'laeuft') {
    s.seit = at
    delete s.bis
  }
  if (status === 'fertig' || status === 'fehler') s.bis = at
  s.status = status
  if (team) s.team = team
  if (text) s.text = text.slice(0, 240)
  p.geaendert = at
}

/** Ein Team ruft ein Werkzeug auf: Verlauf, Schritt läuft, frühere laufende Schritte desselben Teams sind fertig. */
export function werkzeugAnwenden(p: StudioProduktion, w: { team: TeamId; name: string; hint?: string; at: string }): void {
  const n = werkzeugName(w.name)
  const schritt = werkzeugSchritt(n, w.team)
  const text = `${werkzeugLabel(n)}${w.hint ? `: ${w.hint.replace(/\s+/g, ' ').slice(0, 160)}` : ''}`
  ereignisAnhaengen(p, { at: w.at, team: w.team, text, art: 'werkzeug', werkzeug: n, ...(schritt ? { schritt } : {}) })
  if (!schritt) return
  const idx = STUDIO_SCHRITTE.findIndex((s) => s.id === schritt)
  for (const s of p.schritte) {
    const j = STUDIO_SCHRITTE.findIndex((x) => x.id === s.id)
    if (j < idx && s.status === 'laeuft' && s.team === w.team) schrittSetzen(p, s.id, 'fertig', w.at)
  }
  schrittSetzen(p, schritt, 'laeuft', w.at, w.team, text)
  if (p.status !== 'wartet') p.status = 'laeuft'
}

/** Liest ein Werkzeug-Ergebnis als Fehler? Die Werkzeuge beginnen dann mit festen Wörtern. */
export function ergebnisFehler(text: string): boolean {
  return /^(Nicht |Render fehlgeschlagen|Abgebrochen|Fehler|Grenze erreicht|Von Thomas abgelehnt)/.test(text.trim())
}

/** Ergebnis eines Werkzeugs: Schritt fertig oder Fehler, Zeile im Verlauf. */
export function ergebnisAnwenden(p: StudioProduktion, e: { team: TeamId; name: string; text: string; at: string }): void {
  const n = werkzeugName(e.name)
  const schritt = werkzeugSchritt(n, e.team)
  if (!schritt) return
  const fehler = ergebnisFehler(e.text)
  const zeile = (e.text.split('\n').find((l) => l.trim()) ?? '').trim().slice(0, 240)
  ereignisAnhaengen(p, { at: e.at, team: e.team, text: zeile || werkzeugLabel(n), art: fehler ? 'fehler' : 'ergebnis', schritt })
  // Einige Werkzeuge schließen ihren Schritt nicht ab (die 3D-Kette hat mehrere Schritte, die Liste der Stimmen gehört zum Brief).
  const offenLassen = ['stimmen_liste', 'voraussetzungen_pruefen', 'quellen_belegen', 'blender_szene', 'blender_probe', 'blender_blendkit', 'blender_polyhaven', 'video_probe', 'auftrag_an_team']
  if (fehler) schrittSetzen(p, schritt, 'fehler', e.at, e.team, zeile)
  else if (!offenLassen.includes(n)) schrittSetzen(p, schritt, 'fertig', e.at, e.team, zeile)
  // Marketing gibt den Brief an Content: der Brief ist fertig (die Aufgabe wartet nur noch auf das Ergebnis).
  else if (n === 'auftrag_an_team' && e.team === 'marketing') schrittSetzen(p, 'brief', 'fertig', e.at, e.team, zeile)
  // Sprache mit Zeitliste: auch das Timing ist fertig.
  if (n === 'sprache_erzeugen' && !fehler && /Zeitliste/.test(e.text)) schrittSetzen(p, 'timing', 'fertig', e.at, e.team, 'Satzzeiten liegen neben der Sprechdatei')
  if (n === 'video_bewerten' && !fehler) schrittSetzen(p, 'kritik', /nachbessern/i.test(e.text) ? 'laeuft' : 'fertig', e.at, e.team)
}

/** Die Aufgabe der Kette ist vorbei: laufende Schritte schließen. ok=false nur, wenn die oberste Aufgabe scheitert. */
export function abschliessen(p: StudioProduktion, ok: boolean, at: string): void {
  for (const s of p.schritte) if (s.status === 'laeuft') schrittSetzen(p, s.id, ok ? 'fertig' : 'fehler', at)
  p.status = ok ? 'fertig' : 'fehler'
  delete p.wartetAuf
  p.geaendert = at
}

// ── Spuren ──

const zahl = (x: unknown): number | undefined => (typeof x === 'number' && Number.isFinite(x) && x >= 0 && x <= 3600 ? Math.round(x * 1000) / 1000 : undefined)
const txt = (x: unknown, max = 160): string => (typeof x === 'string' ? x.replace(/\s+/g, ' ').trim().slice(0, max) : '')

/** Satzzeiten (`<name>.zeiten.json`) als Stimmspur, um den Einsatz der Stimme verschoben. */
export function stimmeAusZeiten(json: unknown, ab = 0): StudioZeile[] {
  const saetze = json && typeof json === 'object' && Array.isArray((json as { saetze?: unknown }).saetze) ? (json as { saetze: unknown[] }).saetze : []
  const out: StudioZeile[] = []
  for (const s of saetze.slice(0, 200)) {
    if (!s || typeof s !== 'object') continue
    const o = s as Record<string, unknown>
    const von = zahl(o.von)
    const bis = zahl(o.bis)
    const text = txt(o.satz, 300)
    if (von === undefined || bis === undefined || bis < von || !text) continue
    out.push({ von: von + ab, bis: bis + ab, text })
  }
  return out
}

/** Leere Spuren, falls noch keine Szenen bekannt sind. */
export function leereSpuren(): StudioSpuren {
  return { dauer: 0, szenen: [], stimme: [], untertitel: [], musik: [], schlaege: [], geraeusche: [], quelle: 'ton' }
}

/** Dauer aus allem, was die Spuren schon wissen. */
export function spurDauer(s: StudioSpuren): number {
  const enden = [...s.szenen.map((x) => x.bis), ...s.stimme.map((x) => x.bis), ...s.untertitel.map((x) => x.bis), ...s.geraeusche.map((x) => x.bis)]
  const inhalt = enden.length ? Math.max(...enden) : 0
  const musik = s.musik.length ? Math.max(...s.musik.map((x) => x.bis)) : 0
  // Die Musik ist oft länger als das Video: sie zählt nur, wenn es sonst nichts gibt.
  return Math.round((inhalt || musik) * 1000) / 1000
}

/**
 * Werkzeug studio_szenen: Content meldet nach dem Bau einer Remotion-Komposition die Szenen (Sekunden), damit das
 * Studio die Timeline zeigt. Gibt die Spuren oder einen Fehlertext zurück.
 */
export function spurenAusMeldung(p: Record<string, unknown>, vorher?: StudioSpuren): StudioSpuren | string {
  const liste = Array.isArray(p.szenen) ? p.szenen : []
  if (!liste.length) return 'szenen fehlt: eine Liste mit von, bis (Sekunden) und titel je Szene.'
  if (liste.length > 60) return 'Höchstens 60 Szenen.'
  const szenen: StudioSzene[] = []
  for (const [i, s] of liste.entries()) {
    if (!s || typeof s !== 'object') return `Szene ${i + 1}: Objekt mit von, bis und titel erwartet.`
    const o = s as Record<string, unknown>
    const von = zahl(o.von)
    const bis = zahl(o.bis)
    if (von === undefined || bis === undefined || bis <= von) return `Szene ${i + 1}: von und bis in Sekunden, bis größer als von.`
    const clip = txt(o.clip, 80)
    szenen.push({ nr: i + 1, von, bis, titel: txt(o.titel, 80) || `Szene ${i + 1}`, ...(txt(o.typ, 30) ? { typ: txt(o.typ, 30) } : {}), ...(clip ? { clip } : {}) })
  }
  szenen.sort((a, b) => a.von - b.von)
  szenen.forEach((s, i) => (s.nr = i + 1))
  const zeilen = (x: unknown): StudioZeile[] =>
    (Array.isArray(x) ? x : []).slice(0, 300).flatMap((z) => {
      if (!z || typeof z !== 'object') return []
      const o = z as Record<string, unknown>
      const von = zahl(o.von)
      const bis = zahl(o.bis)
      const text = txt(o.text, 300)
      return von !== undefined && bis !== undefined && bis > von && text ? [{ von, bis, text }] : []
    })
  const klaenge = (x: unknown): StudioKlang[] =>
    (Array.isArray(x) ? x : []).slice(0, 60).flatMap((z) => {
      if (!z || typeof z !== 'object') return []
      const o = z as Record<string, unknown>
      const von = zahl(o.von)
      const bis = zahl(o.bis)
      return von !== undefined && bis !== undefined && bis > von ? [{ von, bis, titel: txt(o.titel, 60) || 'Geräusch' }] : []
    })
  const ab = zahl(p.stimmeAb) ?? 0
  const basis = vorher ?? leereSpuren()
  // Die Stimme kennt BaxOS aus der Zeitliste; gemeldet wird nur, wann sie im Video einsetzt.
  const stimmeVorher = basis.stimme.length && basis.quelle === 'ton' ? basis.stimme.map((z) => ({ ...z, von: z.von + ab, bis: z.bis + ab })) : basis.stimme
  const s: StudioSpuren = {
    ...basis,
    szenen,
    stimme: stimmeVorher,
    untertitel: zeilen(p.untertitel).length ? zeilen(p.untertitel) : basis.untertitel,
    geraeusche: klaenge(p.geraeusche).length ? klaenge(p.geraeusche) : basis.geraeusche,
    quelle: 'gemeldet',
    dauer: 0
  }
  s.dauer = zahl(p.dauer) ?? spurDauer(s)
  return s
}

/** Spuren aus dem Zeitplan des eigenen Renderers (Szenen, Untertitel, Stimme). */
export function spurenAusZeitplan(
  z: { dauer: number; szenen: { i: number; a: number; b: number }[]; subs: [number, number, string][] },
  szenen: { typ: string; titel?: string; karte?: string }[],
  vorher?: StudioSpuren
): StudioSpuren {
  const basis = vorher ?? leereSpuren()
  const ss: StudioSzene[] = z.szenen.map((x, n) => ({ nr: n + 1, von: x.a, bis: x.b, titel: szenen[x.i]?.titel || `Szene ${n + 1}`, typ: szenen[x.i]?.typ, ...(szenen[x.i]?.typ === 'clip' && szenen[x.i]?.karte ? { clip: szenen[x.i].karte } : {}) }))
  const subs = z.subs.map(([von, bis, text]) => ({ von, bis, text: txt(text, 300) })).filter((s) => s.text && s.bis > s.von)
  return { ...basis, szenen: ss, untertitel: subs, stimme: basis.stimme.length ? basis.stimme : subs, quelle: 'drehbuch', dauer: z.dauer }
}

// ── Render ──

/** Fortschritt aus einer Zeile wie „Rendern: Bild 480 von 959, noch etwa 3 Min.“ */
export function renderZeile(text: string): { phase: 'render' | 'zusammensetzen'; bild: number; bilder: number; restSek?: number } | null {
  // Eigener Renderer: „Rendern 45 %“.
  const pz = /^Rendern (\d{1,3}) %$/.exec(text.trim())
  if (pz) return { phase: 'render', bild: Math.min(100, Number(pz[1])), bilder: 100 }
  const m = /(Rendern|Zusammensetzen): Bild (\d+) von (\d+)(?:, noch etwa (\d+) Min\.)?/.exec(text)
  if (!m) return null
  const bilder = Number(m[3])
  if (!bilder) return null
  return { phase: m[1] === 'Rendern' ? 'render' : 'zusammensetzen', bild: Math.min(Number(m[2]), bilder), bilder, ...(m[4] ? { restSek: Number(m[4]) * 60 } : {}) }
}

/** Anteil 0 bis 1: Rendern zählt 90 %, Zusammensetzen die letzten 10 %. */
export function renderAnteil(r: StudioRender | undefined): number {
  if (!r) return 0
  if (r.phase === 'fertig') return 1
  const f = r.bilder ? r.bild / r.bilder : 0
  return Math.max(0, Math.min(1, r.phase === 'zusammensetzen' ? 0.9 + f * 0.1 : f * 0.9))
}

// ── Steuern ──

export type StudioSpurId = 'szene' | 'stimme' | 'untertitel' | 'musik' | 'geraeusch' | 'drei'
export const SPUR_NAME: Record<StudioSpurId, string> = { szene: 'Szene', stimme: 'Stimme', untertitel: 'Untertitel', musik: 'Musik', geraeusch: 'Geräusch', drei: '3D-Clip' }

export type StudioAenderung =
  | { art: 'laenge'; szene: number; titel: string; von: number; bis: number; neuBis: number }
  | { art: 'element'; spur: StudioSpurId; von: number; bis: number; titel: string; text: string }
  | { art: 'gesamt'; text: string }
  | { art: 'sprechtext'; von: number; alt: string; neu: string }
  | { art: 'notiz'; zeit: number; text: string }
  | { art: 'clip'; karte: string; titel: string; text: string }

/** Zeit als 0:04,2. */
export function zeitText(sek: number): string {
  const s = Math.max(0, sek)
  const m = Math.floor(s / 60)
  const r = s - m * 60
  return `${m}:${r < 10 ? '0' : ''}${r.toFixed(1).replace('.', ',')}`
}

/** Änderungen aus der Timeline als Wunschliste für „Verbessern“ (eine Zeile je Wunsch). */
export function aenderungenText(liste: StudioAenderung[]): string {
  return liste
    .map((a) => {
      if (a.art === 'laenge') {
        const d = a.neuBis - a.bis
        return `Szene ${a.szene} „${a.titel}“ (${zeitText(a.von)}–${zeitText(a.bis)}): ${Math.abs(d).toFixed(1).replace('.', ',')} s ${d > 0 ? 'länger' : 'kürzer'}, endet bei ${zeitText(a.neuBis)}.`
      }
      if (a.art === 'sprechtext') return `Sprechtext bei ${zeitText(a.von)} ändern: statt „${a.alt}“ soll der Erzähler sagen: „${a.neu}“${/[.!?]$/.test(a.neu) ? '' : '.'} Neu einsprechen, gleiche Stimme.`
      if (a.art === 'clip') return `3D-Clip „${a.titel}“ (Karte ${a.karte}): ${a.text}`
      if (a.art === 'element') return a.titel.startsWith('ganze Spur') ? `${SPUR_NAME[a.spur]} im ganzen Video: ${a.text}` : `${SPUR_NAME[a.spur]} „${a.titel}“ (${zeitText(a.von)}–${zeitText(a.bis)}): ${a.text}`
      if (a.art === 'gesamt') return `Ganzes Video: ${a.text}`
      return `Bei ${zeitText(a.zeit)}: ${a.text}`
    })
    .join('\n')
}

/** Nächster Schlag zu einer Zeit (bis 0,25 s), sonst die Zeit selbst. Für das Ziehen von Szenengrenzen. */
export function aufSchlag(t: number, schlaege: number[], fang = 0.25): number {
  let best = t
  let abstand = fang
  for (const s of schlaege) {
    const d = Math.abs(s - t)
    if (d <= abstand) {
      abstand = d
      best = s
    }
  }
  return Math.round(best * 1000) / 1000
}

/** Schnittstelle zum Renderer (preload/studio.ts). */
export interface StudioApi {
  studioListe(): Promise<StudioProduktion[]>
  onStudioChanged(cb: () => void): () => void
  studioEinstellungen(): Promise<StudioEinstellungen>
  setStudioEinstellungen(patch: Partial<StudioEinstellungen>): Promise<StudioEinstellungen>
  /** 3D-Clip freigeben (ok) oder ablehnen (mit Grund, geht an das Team zurück). */
  studioClipFreigabe(id: string, karte: string, ok: boolean, grund?: string): Promise<string>
  /** Alle laufenden Aufgaben der Produktion anhalten. */
  studioAnhalten(id: string): Promise<string>
  /** Änderungen an das Team: mit fertigem Video als „Verbessern“, sonst als Nachricht in den laufenden Chat. */
  studioSenden(id: string, text: string): Promise<{ chatId: string; team: string } | { fehler: string }>
  studioEntfernen(id: string): Promise<void>
  /** Caption zum Posten ändern. */
  studioCaption(id: string, text: string): Promise<string>
  /** Als gepostet markieren (true, optional mit Link) oder die Markierung entfernen (false). */
  studioGepostet(id: string, gepostet: boolean, link?: string): Promise<string>
  /** Selbst hochladen: Text kopieren, Datei zeigen, Upload-Seite öffnen. */
  studioHochladen(id: string, ziel: HochladenZiel): Promise<{ kopiert: boolean; seite: string } | { fehler: string }>
  /** Caption von BaxOS schreiben lassen (ein Modellaufruf). */
  studioCaptionErzeugen(id: string): Promise<{ caption: string } | { fehler: string }>
  /** Neues Video: Auftrag an Marketing in einem eigenen Chat, als Reel oder als Tutorial für YouTube. */
  studioNeu(text: string, format?: 'reel' | 'tutorial'): Promise<{ chatId: string; team: string } | { fehler: string }>
  /** YouTube-Angaben ändern. */
  studioYoutube(id: string, patch: { titel?: string; beschreibung?: string; tags?: string[] }): Promise<string>
}

/** Kurzer Titel einer Drehbuch-Szene für die Timeline. */
export function szeneTitel(s: Record<string, unknown>): string {
  for (const k of ['titel', 'text', 'label', 'claim', 'wert']) {
    const v = s[k]
    if (typeof v === 'string' && v.trim()) return v.replace(/\s+/g, ' ').trim().slice(0, 60)
  }
  return typeof s.typ === 'string' ? s.typ : 'Szene'
}

// ── Fassungen und Ton aus dem Projekt ──

/**
 * VERBESSERN: Eine neue Fassung übernimmt vom Vorgänger Szenen, Stimme, Musik, Geräusche, 3D-Clips und Caption,
 * damit jedes Video im Studio bearbeitbar bleibt, auch wenn das Team in der neuen Fassung nichts neu erzeugt.
 */
export function fassungErben(neu: StudioProduktion, alt: StudioProduktion): void {
  neu.kette = alt.kette ?? alt.id
  if (alt.format) neu.format = alt.format
  if (alt.youtube) neu.youtube = { ...alt.youtube, tags: [...alt.youtube.tags] }
  neu.fassung = (alt.fassung ?? 1) + 1
  neu.vorgaenger = alt.id
  neu.titel = alt.titel
  if (alt.spuren) neu.spuren = JSON.parse(JSON.stringify(alt.spuren)) as StudioSpuren
  neu.clips = alt.clips.map((c) => ({ ...c }))
  if (alt.caption) neu.caption = alt.caption
  const frueher = [...(alt.fassungen ?? [])]
  if (alt.video) frueher.push({ karte: alt.video.karte, ...(alt.video.asset ? { asset: alt.video.asset } : {}), at: alt.geaendert, ...(alt.bewertung ? { gesamt: alt.bewertung.gesamt } : {}) })
  neu.fassungen = frueher.slice(-20)
}

/** Stimmspur aus mehreren Sprechdateien, je mit Einsatz im Video (Sekunden). */
export function stimmeAusDateien(eintraege: { ab: number; zeiten: unknown }[]): StudioZeile[] {
  return eintraege.flatMap((e) => stimmeAusZeiten(e.zeiten, e.ab)).sort((a, b) => a.von - b.von).slice(0, 300)
}

/** Musikstück aus einer takt.json (Schläge in Sekunden), um den Einsatz verschoben. */
export function musikAusTakt(json: unknown, titel: string, ab = 0, bis?: number): { klang: StudioKlang; schlaege: number[] } {
  const roh = json && typeof json === 'object' && Array.isArray((json as { schlaege?: unknown }).schlaege) ? (json as { schlaege: unknown[] }).schlaege : []
  const schlaege = roh.filter((x): x is number => typeof x === 'number' && Number.isFinite(x) && x >= 0).slice(0, 4000).map((x) => Math.round((x + ab) * 1000) / 1000)
  const ende = bis ?? (schlaege.length ? schlaege[schlaege.length - 1] + 0.5 : ab + 1)
  return { klang: { von: ab, bis: Math.round(ende * 1000) / 1000, titel: titel.slice(0, 60) || 'Musik' }, schlaege }
}

/** Liest stimme und musik aus einer Meldung (studio_szenen): Dateinamen im public-Ordner mit Einsatz. */
export function tonAusMeldung(p: Record<string, unknown>): { stimme: { datei: string; ab: number }[]; musik: { datei: string; ab: number; bis?: number; titel?: string }[] } {
  const liste = (x: unknown): Record<string, unknown>[] => (Array.isArray(x) ? x.filter((o): o is Record<string, unknown> => !!o && typeof o === 'object').slice(0, 40) : [])
  const datei = (x: unknown): string => (typeof x === 'string' && /^[A-Za-z0-9._/-]{1,160}$/.test(x) && !x.includes('..') ? x.replace(/^\/+/, '') : '')
  const stimme = liste(p.stimme).flatMap((o) => (datei(o.datei) ? [{ datei: datei(o.datei), ab: zahl(o.ab) ?? 0 }] : []))
  const musik = liste(p.musik).flatMap((o) => {
    const d = datei(o.datei)
    if (!d) return []
    const bis = zahl(o.bis)
    return [{ datei: d, ab: zahl(o.ab) ?? 0, ...(bis !== undefined ? { bis } : {}), ...(txt(o.titel, 60) ? { titel: txt(o.titel, 60) } : {}) }]
  })
  return { stimme, musik }
}

// ── Caption erzeugen ──

export const CAPTION_SYSTEM = [
  'Du schreibst die Instagram-Caption zu einem Reel. Deutsch, Du-Form, Alltagssprache, keine Werbewörter.',
  'Aufbau: Die erste Zeile ist ein Hook (höchstens 80 Zeichen), der neugierig macht und nicht den Untertitel wiederholt. Dann 1 bis 3 kurze Sätze mit dem Nutzen. Dann eine Aufforderung (speichern, teilen oder kommentieren). Am Ende 3 bis 8 passende Hashtags in einer Zeile.',
  'Höchstens 2200 Zeichen, höchstens 30 Hashtags, keine Erwähnungen mit @, keine erfundenen Fakten oder Zahlen, die nicht im Material stehen.',
  'Antworte nur mit der Caption, ohne Anführungszeichen und ohne Erklärung.'
].join('\n')

/** Material für die Caption: Auftrag, Sprechtext, Untertitel, Szenen, Leitplanken und die alte Caption. */
export function captionPrompt(p: StudioProduktion, auftrag: string, leitplanken: string): string {
  const s = p.spuren
  const teile = [
    `Video: ${p.titel}`,
    auftrag.trim() ? `Auftrag:\n${auftrag.trim().slice(0, 3000)}` : '',
    s?.stimme.length ? `Sprechtext:\n${s.stimme.map((z) => z.text).join(' ').slice(0, 2000)}` : '',
    s?.untertitel.length ? `Untertitel:\n${s.untertitel.map((z) => z.text).join(' / ').slice(0, 1200)}` : '',
    s?.szenen.length ? `Szenen: ${s.szenen.map((z) => z.titel).join(' · ').slice(0, 1200)}` : '',
    leitplanken.trim() ? `Leitplanken des Kanals:\n${leitplanken.trim().slice(0, 3000)}` : '',
    p.caption?.trim() ? `Bisherige Caption (besser machen, nicht kopieren):\n${p.caption.trim().slice(0, 2200)}` : ''
  ]
  return teile.filter(Boolean).join('\n\n')
}

/** Antwort des Modells als Caption: ohne Code-Zäune und Anführungszeichen, höchstens 30 Hashtags und 2200 Zeichen. */
export function captionAusAntwort(text: string): string {
  let t = text.trim().replace(/^```[a-z]*\n?|```$/gi, '').trim()
  t = t.replace(/^(Caption|Bildunterschrift):\s*/i, '')
  if (/^„.*“$/s.test(t) || /^".*"$/s.test(t)) t = t.slice(1, -1).trim()
  let n = 0
  t = t.replace(/#[\p{L}\p{N}_]+/gu, (h) => (++n <= 30 ? h : '')).replace(/[ \t]+\n/g, '\n').replace(/[ \t]{2,}/g, ' ')
  return t.trim().slice(0, 2200)
}

// ── Videos mit Fassungen ──

export interface StudioVideo {
  /** Erste Produktion der Kette (Fassung 1). */
  id: string
  /** Alle Fassungen, aufsteigend (1, 2, 3 …). */
  fassungen: StudioProduktion[]
  /** Die neueste Fassung. */
  aktuell: StudioProduktion
  status: StudioProduktion['status']
  geaendert: string
}

const fassungNr = (p: StudioProduktion): number => p.fassung ?? 1

/**
 * Bündelt Produktionen zu Videos: alle Fassungen einer Kette in einer Zeile. Videos, an denen gerade gearbeitet wird
 * oder die auf dich warten, stehen oben, sonst das zuletzt geänderte zuerst.
 */
export function videosGruppieren(liste: StudioProduktion[]): StudioVideo[] {
  const gruppen = new Map<string, StudioProduktion[]>()
  for (const p of liste) {
    const k = p.kette ?? p.id
    gruppen.set(k, [...(gruppen.get(k) ?? []), p])
  }
  const videos = [...gruppen.entries()].map(([id, fs]): StudioVideo => {
    const fassungen = [...fs].sort((a, b) => fassungNr(a) - fassungNr(b) || a.start.localeCompare(b.start))
    const aktuell = fassungen[fassungen.length - 1]
    const status = fassungen.some((f) => f.status === 'wartet') ? 'wartet' : fassungen.some((f) => f.status === 'laeuft') ? 'laeuft' : aktuell.status
    const geaendert = fassungen.map((f) => f.geaendert).sort().pop() ?? aktuell.geaendert
    return { id, fassungen, aktuell, status, geaendert }
  })
  const aktiv = (v: StudioVideo): number => (v.status === 'laeuft' || v.status === 'wartet' ? 0 : 1)
  return videos.sort((a, b) => aktiv(a) - aktiv(b) || b.geaendert.localeCompare(a.geaendert))
}

// ── Format und YouTube ──

/** Erkennt ein Tutorial am Auftrag (Tutorial, Anleitung, YouTube, Erklärvideo, längeres Video). */
export const istTutorialAuftrag = (text: string): boolean => /\b(tutorial|anleitung|youtube|erklärvideo|erklaervideo|längeres video)\b/i.test(text)

/** YouTube-Angaben prüfen und kürzen: Titel höchstens 100, Beschreibung 5000, bis 15 Tags (zusammen höchstens 500 Zeichen). */
export function youtubeLesen(x: unknown, vorher?: StudioProduktion['youtube']): NonNullable<StudioProduktion['youtube']> | string {
  const o = x && typeof x === 'object' ? (x as Record<string, unknown>) : {}
  const titel = typeof o.titel === 'string' ? o.titel.replace(/\s+/g, ' ').trim() : (vorher?.titel ?? '')
  const beschreibung = typeof o.beschreibung === 'string' ? o.beschreibung.trim() : (vorher?.beschreibung ?? '')
  const tagsRoh = Array.isArray(o.tags) ? o.tags : typeof o.tags === 'string' ? o.tags.split(',') : (vorher?.tags ?? [])
  if (titel.length > 100) return `Titel zu lang: ${titel.length} Zeichen, YouTube erlaubt 100.`
  if (beschreibung.length > 5000) return `Beschreibung zu lang: ${beschreibung.length} Zeichen, YouTube erlaubt 5000.`
  if (/[<>]/.test(titel + beschreibung)) return 'YouTube erlaubt keine spitzen Klammern < > in Titel und Beschreibung.'
  const tags: string[] = []
  let laenge = 0
  for (const t of tagsRoh) {
    const tag = typeof t === 'string' ? t.replace(/^#/, '').replace(/\s+/g, ' ').trim().slice(0, 60) : ''
    if (!tag || tags.includes(tag) || tags.length >= 15 || laenge + tag.length > 500) continue
    tags.push(tag)
    laenge += tag.length
  }
  return { titel, beschreibung, tags }
}

// ── Hochladen von Hand ──

/** Wohin du ein Video selbst hochlädst: TikTok Studio, Meta Business Suite (Instagram und Facebook) oder YouTube Studio. */
export type HochladenZiel = 'tiktok' | 'meta' | 'youtube'
export const HOCHLADEN: Record<HochladenZiel, { name: string; url: string }> = {
  tiktok: { name: 'TikTok Studio', url: 'https://www.tiktok.com/tiktokstudio/upload' },
  meta: { name: 'Meta Business Suite', url: 'https://business.facebook.com/' },
  youtube: { name: 'YouTube Studio', url: 'https://studio.youtube.com/' }
}

/** Text für die Zwischenablage: Caption, bei YouTube Titel und Beschreibung mit Tags. */
export function hochladenText(p: Pick<StudioProduktion, 'caption' | 'youtube'>, ziel: HochladenZiel): string {
  if (ziel === 'youtube' && p.youtube?.titel) return [p.youtube.titel, '', p.youtube.beschreibung, ...(p.youtube.tags.length ? ['', p.youtube.tags.map((t) => `#${t.replace(/\s+/g, '')}`).join(' ')] : [])].join('\n').trim()
  return (p.caption ?? p.youtube?.beschreibung ?? '').trim()
}
