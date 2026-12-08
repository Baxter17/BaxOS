import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { figmaApi, parseFigmaUrl, isFigmaCommunity, COMMUNITY_HINWEIS, type FigmaGet } from './figma'
import { fetchImage, safeFetch, type FetchLike, type Resolver } from './imports'
import { musikErlaubt, musikZiel } from './openverse'

/*
 * Figma-Bibliotheken: Bauteile (Komponenten) einer Figma-Datei wie des iOS-UI-Kits finden und einzeln 1:1 als PNG
 * oder SVG holen, damit Teams Gerät, Statusleiste, Sperrbildschirm, Mitteilungen, Sheets oder Buttons nicht selbst
 * nachzeichnen. Nur lesend über die REST-API mit dem Figma-Token; das Token bleibt im Hauptprozess.
 *
 * Welche Bauteile es gibt, steht in einem Verzeichnis je Datei (Zwischenspeicher, neu bei neuer Dateiversion):
 *  1. veröffentlichte Bauteile (GET /files/:key/components), falls die Datei als Bibliothek veröffentlicht ist,
 *  2. sonst die Bauteil-Liste der Datei (GET /files/:key?depth=1, Feld components),
 *  3. sonst die Seiten selbst (GET /files/:key/nodes), Ebene für Ebene, mit fester Höchstzahl an Abfragen.
 */

export interface FigmaElement {
  /** Node-ID in der Datei, z. B. „12:34“. */
  id: string
  /** Name des Bauteils, bei Varianten die Eigenschaften („Appearance=Light, Size=Large“). */
  name: string
  /** Name des Variantensatzes (Component Set), falls das Bauteil eine Variante ist. */
  set?: string
  seite?: string
  /** Nächster Rahmen oder Abschnitt um das Bauteil. */
  rahmen?: string
  w?: number
  h?: number
  beschreibung?: string
}

export interface FigmaIndex {
  key: string
  datei: string
  version: string
  quelle: 'veroeffentlicht' | 'datei' | 'seiten'
  elemente: FigmaElement[]
  /** true, wenn die Höchstzahl an Abfragen erreicht war und Teile der Datei fehlen. */
  unvollstaendig?: boolean
  /** Zeitpunkt (ms), an dem die Version zuletzt geprüft wurde. */
  geprueft: number
}

export interface FigmaBibliothek {
  name: string
  key: string
}

const MAX_ELEMENTE = 10_000
const MAX_ANFRAGEN = 8
const TIEFE = 4
const IDS_JE_ANFRAGE = 40
/** So lange gilt ein Verzeichnis ohne neue Versionsprüfung (Figma begrenzt die Abfragen stark). */
export const PRUEFEN_MS = 10 * 60_000
const NODE_ID = /^\d+:\d+$/
const KEY = /^[A-Za-z0-9]{10,40}$/
const SVG_MAX = 20 * 1024 * 1024

const text = (v: unknown, max = 200): string => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '')
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})

/** Bibliothek aus Name, Key oder Link wählen. Leer: die einzige verbundene. Gibt Key und Name oder einen Fehlersatz. */
export function waehleBibliothek(libs: FigmaBibliothek[], angabe: unknown): FigmaBibliothek | string {
  const a = typeof angabe === 'string' ? angabe.trim() : ''
  if (a && isFigmaCommunity(a)) return COMMUNITY_HINWEIS
  if (a.startsWith('http')) {
    const link = parseFigmaUrl(a)
    if (!link) return 'Das ist kein Figma-Link auf eine Datei (figma.com/design/…).'
    return libs.find((l) => l.key === link.key) ?? { key: link.key, name: link.key }
  }
  if (a) {
    const lower = a.toLowerCase()
    const hit = libs.find((l) => l.key === a) ?? libs.find((l) => l.name.toLowerCase() === lower) ?? libs.find((l) => l.name.toLowerCase().includes(lower))
    if (hit) return hit
    if (KEY.test(a)) return { key: a, name: a }
    return `Eine Figma-Bibliothek „${a}“ ist nicht verbunden.${libs.length ? ` Verbunden: ${libs.map((l) => l.name).join(', ')}.` : ' Thomas trägt sie unter Verbindungen, Figma ein.'}`
  }
  if (libs.length === 1) return libs[0]
  if (!libs.length) return 'Es ist keine Figma-Bibliothek verbunden. Sag Thomas: unter Verbindungen, Figma, den Link der Kit-Datei eintragen (zum Beispiel seiner Kopie des iOS-UI-Kits).'
  return `Mehrere Figma-Bibliotheken sind verbunden: ${libs.map((l) => l.name).join(', ')}. Gib bibliothek an.`
}

/** Name einer Datei aus dem Link (…/design/KEY/iOS-and-iPadOS-27 → „iOS and iPadOS 27“). */
export function nameAusLink(raw: string): string {
  try {
    const teil = new URL(raw).pathname.split('/')[3] ?? ''
    return text(decodeURIComponent(teil).replace(/[-_]+/g, ' '), 60) || 'Figma-Datei'
  } catch {
    return 'Figma-Datei'
  }
}

type Knoten = { id?: unknown; name?: unknown; type?: unknown; children?: unknown; absoluteBoundingBox?: unknown; description?: unknown }

const groesse = (n: Knoten): { w?: number; h?: number } => {
  const b = obj(n.absoluteBoundingBox)
  return typeof b.width === 'number' && typeof b.height === 'number' ? { w: Math.round(b.width), h: Math.round(b.height) } : {}
}

/**
 * Baut das Verzeichnis einer Datei. Gibt es zurück oder einen Fehlersatz. kopf: Antwort von GET /files/:key?depth=1,
 * falls schon geholt (für die Versionsprüfung).
 */
export async function baueIndex(key: string, get: FigmaGet, o: { kopf?: Record<string, unknown>; now?: () => number; maxAnfragen?: number } = {}): Promise<FigmaIndex | string> {
  const now = o.now ?? Date.now
  let kopf = o.kopf
  if (!kopf) {
    const r = await get(`/files/${key}?depth=1`)
    if (!r.ok) return r.error
    kopf = r.json
  }
  const datei = text(kopf.name, 120) || key
  const version = text(kopf.version, 60)
  const basis = { key, datei, version, geprueft: now() }

  // 1. Als Bibliothek veröffentlicht: Liste mit Seite und Rahmen. Fehler hier sind kein Abbruch (Entwürfe sind oft nicht veröffentlicht).
  const pub = await get(`/files/${key}/components`)
  if (!pub.ok && pub.status === 429) return pub.error
  const pubListe = pub.ok && Array.isArray(obj(pub.json.meta).components) ? (obj(pub.json.meta).components as unknown[]) : []
  if (pubListe.length) {
    const elemente: FigmaElement[] = []
    for (const c of pubListe.slice(0, MAX_ELEMENTE)) {
      const k = obj(c)
      const id = text(k.node_id, 40)
      if (!NODE_ID.test(id)) continue
      const fr = obj(k.containing_frame)
      const set = text(obj(fr.containingComponentSet).name ?? obj(fr.containingStateGroup).name, 120)
      const rahmen = text(fr.name, 120)
      elemente.push({ id, name: text(k.name, 160), ...(set ? { set } : {}), ...(text(fr.pageName) ? { seite: text(fr.pageName, 120) } : {}), ...(rahmen && rahmen !== set ? { rahmen } : {}), ...(text(k.description) ? { beschreibung: text(k.description, 200) } : {}) })
    }
    if (elemente.length) return { ...basis, quelle: 'veroeffentlicht', elemente }
  }

  // 2. Bauteil-Liste der Datei (ohne Seite und Rahmen). Bauteile aus anderen Dateien (remote) zählen nicht.
  //    Bei depth=1 ist die Liste oft leer (Figma füllt sie aus den gelesenen Ebenen); dann folgt Schritt 3.
  const sets = obj(kopf.componentSets)
  const ausListe: FigmaElement[] = []
  for (const [id, c] of Object.entries(obj(kopf.components))) {
    const k = obj(c)
    if (!NODE_ID.test(id) || k.remote === true) continue
    const set = text(obj(sets[text(k.componentSetId, 40)]).name, 120)
    ausListe.push({ id, name: text(k.name, 160), ...(set ? { set } : {}), ...(text(k.description) ? { beschreibung: text(k.description, 200) } : {}) })
    if (ausListe.length >= MAX_ELEMENTE) break
  }
  if (ausListe.length) return { ...basis, quelle: 'datei', elemente: ausListe }

  // 3. Seiten durchgehen. Fehlen einem Knoten die Kinder, war die Tiefe zu Ende: er kommt in die nächste Runde.
  const seiten = (Array.isArray(obj(kopf.document).children) ? (obj(kopf.document).children as Knoten[]) : []).filter((p) => NODE_ID.test(text(p.id, 40)))
  if (!seiten.length) return 'Die Datei hat keine Seiten, die BaxOS lesen kann.'
  const elemente: FigmaElement[] = []
  const gesehen = new Set<string>()
  type Offen = { id: string; seite: string; pfad: string[] }
  let offen: Offen[] = seiten.map((p) => ({ id: text(p.id, 40), seite: text(p.name, 120), pfad: [] }))
  let anfragen = 0
  const max = o.maxAnfragen ?? MAX_ANFRAGEN
  const add = (e: FigmaElement): void => {
    if (gesehen.has(e.id) || elemente.length >= MAX_ELEMENTE) return
    gesehen.add(e.id)
    elemente.push(e)
  }
  const walk = (n: Knoten, seite: string, pfad: string[], naechste: Offen[]): void => {
    const id = text(n.id, 40)
    const typ = text(n.type, 40)
    const name = text(n.name, 160)
    if (!NODE_ID.test(id)) return
    const kinder = Array.isArray(n.children) ? (n.children as Knoten[]) : null
    const rahmen = pfad[pfad.length - 1]
    if (typ === 'COMPONENT') {
      add({ id, name, seite, ...(rahmen ? { rahmen } : {}), ...groesse(n), ...(text(n.description) ? { beschreibung: text(n.description, 200) } : {}) })
      return
    }
    if (typ === 'COMPONENT_SET') {
      if (!kinder) return void naechste.push({ id, seite, pfad })
      for (const k of kinder) {
        const kid = text(k.id, 40)
        if (text(k.type, 40) === 'COMPONENT' && NODE_ID.test(kid)) add({ id: kid, name: text(k.name, 160), set: name, seite, ...(rahmen ? { rahmen } : {}), ...groesse(k), ...(text(n.description) ? { beschreibung: text(n.description, 200) } : {}) })
      }
      return
    }
    if (!/^(CANVAS|FRAME|SECTION|GROUP)$/.test(typ)) return
    if (!kinder) return void naechste.push({ id, seite, pfad })
    const weiter = typ === 'CANVAS' ? pfad : [...pfad, name]
    for (const k of kinder) walk(k, seite, weiter, naechste)
  }
  while (offen.length && anfragen < max && elemente.length < MAX_ELEMENTE) {
    const runde = offen.slice(0, IDS_JE_ANFRAGE)
    offen = offen.slice(IDS_JE_ANFRAGE)
    anfragen++
    const r = await get(`/files/${key}/nodes?ids=${encodeURIComponent(runde.map((x) => x.id).join(','))}&depth=${TIEFE}`)
    if (!r.ok) {
      // Schon etwas gefunden: das Verzeichnis gilt als unvollständig (die Runde bleibt offen) und wird später neu gebaut.
      if (elemente.length) {
        offen = [...runde, ...offen]
        break
      }
      return r.error
    }
    const nodes = obj(r.json.nodes)
    const naechste: Offen[] = []
    for (const x of runde) {
      const doc = obj(obj(nodes[x.id]).document) as Knoten
      if (!Object.keys(doc).length) continue
      // x.pfad ist der Pfad bis zum Elternteil; walk hängt den Namen des Knotens selbst an.
      walk(doc, x.seite, x.pfad, naechste)
    }
    offen = [...offen, ...naechste]
  }
  if (!elemente.length) return offen.length ? 'Figma hat zu viele Ebenen für eine Suche. Lass die Kit-Datei in Figma als Bibliothek veröffentlichen, dann geht es mit einer Abfrage.' : 'In der Datei gibt es keine Bauteile (Komponenten). Nimm die Kit-Datei mit den Bauteilen, nicht eine Datei mit fertigen Screens.'
  return { ...basis, quelle: 'seiten', elemente, ...(offen.length ? { unvollstaendig: true } : {}) }
}

/** Zwischenspeicher je Datei: …/figma/<key>.json. Ein kaputter oder fremder Inhalt zählt als leer. */
export function liesIndex(dir: string, key: string): FigmaIndex | null {
  if (!KEY.test(key)) return null
  try {
    const v = JSON.parse(readFileSync(join(dir, `${key}.json`), 'utf8')) as FigmaIndex
    return v && v.key === key && Array.isArray(v.elemente) && typeof v.version === 'string' ? v : null
  } catch {
    return null
  }
}

function schreibIndex(dir: string, idx: FigmaIndex): void {
  try {
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, `${idx.key}.json`), JSON.stringify(idx), 'utf8')
  } catch {
    /* ohne Zwischenspeicher geht es auch, nur langsamer */
  }
}

/**
 * Verzeichnis holen: aus dem Zwischenspeicher, solange es jünger als PRUEFEN_MS ist oder die Dateiversion gleich blieb
 * (und es vollständig ist), sonst neu bauen. Ist Figma gerade nicht erreichbar, gilt das alte Verzeichnis weiter.
 */
export async function ladeIndex(key: string, token: string, d: { dir: string; apiFetch?: typeof fetch; now?: () => number; neu?: boolean }): Promise<FigmaIndex | string> {
  if (!KEY.test(key)) return 'Das ist kein gültiger Figma-Dateischlüssel.'
  const now = d.now ?? Date.now
  const alt = liesIndex(d.dir, key)
  if (alt && !d.neu && now() - alt.geprueft < PRUEFEN_MS) return alt
  const get = figmaApi(token, d.apiFetch)
  const kopf = await get(`/files/${key}?depth=1`)
  if (!kopf.ok) return alt ?? kopf.error
  // Ein unvollständiges Verzeichnis (Figma bremste beim Bauen) wird bei der nächsten Prüfung neu gebaut, auch bei gleicher Version.
  if (alt && !d.neu && !alt.unvollstaendig && text(kopf.json.version, 60) === alt.version) {
    const frisch = { ...alt, geprueft: now() }
    schreibIndex(d.dir, frisch)
    return frisch
  }
  const idx = await baueIndex(key, get, { kopf: kopf.json, now })
  if (typeof idx === 'string') return alt ?? idx
  schreibIndex(d.dir, idx)
  return idx
}

/** Kleinschreibung ohne Akzente, ß → ss. */
const norm = (s: string): string => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/ß/g, 'ss')

/** Deutsche Wörter → Namen im (englischen) Kit. */
const SYNONYME: Record<string, string> = {
  sperrbildschirm: 'lock screen',
  mitteilung: 'notification',
  benachrichtigung: 'notification',
  statusleiste: 'status bar',
  tastatur: 'keyboard',
  schalter: 'toggle',
  regler: 'slider',
  knopf: 'button',
  taste: 'button',
  seitenleiste: 'sidebar',
  seitenanzeige: 'page control',
  handy: 'iphone',
  rahmen: 'frame',
  insel: 'dynamic island',
  hell: 'light',
  dunkel: 'dark',
  suche: 'search',
  liste: 'list',
  reiter: 'tab bar',
  warnung: 'alert'
}

/** Deutsches Wort im Synonym-Verzeichnis, auch in der Mehrzahl („Mitteilungen“, „Schaltern“, „Menüs“). */
function synonym(w: string): string | undefined {
  if (SYNONYME[w]) return SYNONYME[w]
  for (const endung of ['en', 'n', 'e', 's']) if (w.length > endung.length + 3 && w.endsWith(endung) && SYNONYME[w.slice(0, -endung.length)]) return SYNONYME[w.slice(0, -endung.length)]
  return undefined
}

/** Suchwörter: Synonyme werden ersetzt, Satzzeichen und Bindestriche trennen. */
export function suchwoerter(suche: string): string[] {
  const roh = norm(suche).split(/[^a-z0-9]+/).filter(Boolean)
  return roh.flatMap((w) => synonym(w)?.split(' ') ?? [w])
}

/**
 * Bauteile zur Suche: zuerst die, in denen jedes Wort in Name, Satz, Rahmen, Seite oder Beschreibung steht (Name und
 * Satz zählen mehr). Passt keins ganz, die mit den meisten Wörtern („iPhone-Rahmen“ findet „iPhone 17 Pro“); dann ist
 * teilweise gesetzt.
 */
export function sucheMitInfo(idx: FigmaIndex, suche: string, max = 25): { elemente: FigmaElement[]; teilweise: boolean } {
  const woerter = suchwoerter(suche)
  if (!woerter.length) return { elemente: [], teilweise: false }
  const treffer: { e: FigmaElement; punkte: number; woerter: number }[] = []
  for (const e of idx.elemente) {
    const name = norm(e.name)
    const set = norm(e.set ?? '')
    const rest = norm(`${e.rahmen ?? ''} ${e.seite ?? ''} ${e.beschreibung ?? ''}`)
    let punkte = 0
    let gefunden = 0
    for (const w of woerter) {
      const p = (name.includes(w) ? 3 : 0) + (set.includes(w) ? 3 : 0) + (rest.includes(w) ? 1 : 0)
      if (p) gefunden++
      punkte += p
    }
    if (gefunden) treffer.push({ e, punkte, woerter: gefunden })
  }
  const bester = Math.max(0, ...treffer.map((t) => t.woerter))
  const elemente = treffer
    .filter((t) => t.woerter === bester)
    .sort((a, b) => b.punkte - a.punkte || `${a.e.set ?? ''}${a.e.name}`.length - `${b.e.set ?? ''}${b.e.name}`.length)
    .slice(0, Math.max(1, Math.min(60, max)))
    .map((t) => t.e)
  return { elemente, teilweise: elemente.length > 0 && bester < woerter.length }
}

export const sucheElemente = (idx: FigmaIndex, suche: string, max = 25): FigmaElement[] => sucheMitInfo(idx, suche, max).elemente

const zeile = (e: FigmaElement): string =>
  [`${e.id} | ${e.set ? `${e.set} / ${e.name}` : e.name}`, [e.seite, e.rahmen].filter(Boolean).join(' › '), e.w && e.h ? `${e.w}×${e.h}` : '', e.beschreibung ?? ''].filter(Boolean).join(' | ')

/** Antwort des Werkzeugs figma_elemente. Ohne Suchwort: Überblick über Seiten und Variantensätze. */
export function elementeText(idx: FigmaIndex, suche: string, max = 25): string {
  const kopf = `Bibliothek „${idx.datei}“: ${idx.elemente.length} Bauteile${idx.unvollstaendig ? ' (nicht alle Ebenen gelesen)' : ''}.`
  if (!suchwoerter(suche).length) {
    const gruppen = new Map<string, number>()
    for (const e of idx.elemente) {
      const g = [e.seite, e.set ?? e.rahmen].filter(Boolean).join(' › ') || e.name
      gruppen.set(g, (gruppen.get(g) ?? 0) + 1)
    }
    const liste = [...gruppen.entries()].slice(0, 120).map(([g, n]) => `- ${g} (${n})`)
    return [kopf, 'Gruppen (Seite › Satz oder Rahmen, Anzahl):', ...liste, gruppen.size > 120 ? `… und ${gruppen.size - 120} weitere. Such gezielt.` : '', 'Such mit Begriffen wie im Kit (englisch), z. B. „iPhone 17 Pro“, „Lock Screen“, „Notification“, „Status Bar“.'].filter(Boolean).join('\n')
  }
  const { elemente: t, teilweise } = sucheMitInfo(idx, suche, max)
  if (!t.length) return `${kopf}\nNichts gefunden für „${suche}“. Versuch es mit weniger oder englischen Wörtern wie im Kit, oder ohne suche für den Überblick.`
  return [kopf, `${teilweise ? 'Kein Bauteil passt zu allen Wörtern. Am nächsten' : 'Treffer'} für „${suche}“ (ID | Satz / Variante | Seite › Rahmen | Größe in pt):`, ...t.map(zeile), 'Hol Bauteile mit figma_element_holen (ids). Varianten (hell/dunkel, Größen) sind eigene IDs: nimm die passende.'].join('\n')
}

/** Prüft ein geladenes SVG: Text, beginnt mit <svg oder <?xml, ohne Skripte, Ereignis-Attribute oder eingebettete Seiten. */
export function svgPruefen(data: Buffer): string | null {
  const t = data.toString('utf8').replace(/^\uFEFF/, '').trimStart()
  if (!/^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(t)) return 'Figma lieferte kein SVG.'
  if (/<script|<foreignObject|\son[a-z]+\s*=|javascript:/i.test(t)) return 'Das SVG enthält Skripte. BaxOS nimmt es nicht.'
  // Verweise nur innerhalb des SVG (#id) oder auf eingebettete Bilder; alles andere (auch verschlüsselt) gilt als fremd.
  for (const m of t.matchAll(/href\s*=\s*["']([^"']*)["']/gi)) if (!/^(#|data:image\/(png|jpe?g|webp|gif);base64,)/i.test(m[1].trim())) return 'Das SVG verweist nach außen. BaxOS nimmt es nicht.'
  return null
}

/** Dateiname aus dem Namen des Bauteils: Kleinbuchstaben, Ziffern, Bindestriche. */
export function dateiName(e: { name: string; set?: string }): string {
  const roh = e.set ? `${e.set}-${e.name.replace(/[A-Za-z ]+=/g, '')}` : e.name
  return norm(roh).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '') || 'figma-element'
}

/**
 * Exportiert Bauteile 1:1 (volle Größe des Bauteils, Text als Vektoren im SVG). PNG mit groesse 1 bis 4 (Standard 3,
 * wie ein iPhone-Display). Gibt Dateien zurück oder einen Fehlersatz; einzelne fehlende Bilder lassen die anderen nicht scheitern.
 */
export async function exportiereElemente(
  key: string,
  ids: string[],
  token: string,
  o: { format: 'png' | 'svg'; groesse: number },
  deps: { apiFetch?: typeof fetch; fetchFn?: FetchLike; resolve?: Resolver } = {}
): Promise<{ id: string; data: Buffer; ext: 'png' | 'svg' }[] | string> {
  const gute = [...new Set(ids.map((i) => i.trim().replace('-', ':')))].filter((i) => NODE_ID.test(i))
  if (!gute.length) return 'Keine gültige ID. IDs sehen so aus: 12:34 (aus figma_elemente).'
  const scale = Math.min(4, Math.max(1, Math.round(Number.isFinite(o.groesse) ? o.groesse : 3)))
  const get = figmaApi(token, deps.apiFetch)
  const params = o.format === 'svg' ? 'format=svg&svg_outline_text=true&use_absolute_bounds=true' : `format=png&scale=${scale}&use_absolute_bounds=true`
  const r = await get(`/images/${key}?ids=${encodeURIComponent(gute.join(','))}&${params}`)
  if (!r.ok) return r.error
  if (r.json.err) return `Figma konnte nicht exportieren: ${text(r.json.err, 200)}`
  const urls = obj(r.json.images)
  const out: { id: string; data: Buffer; ext: 'png' | 'svg' }[] = []
  const fehlt: string[] = []
  for (const id of gute) {
    const url = typeof urls[id] === 'string' ? (urls[id] as string) : ''
    if (!url) {
      fehlt.push(id)
      continue
    }
    try {
      if (o.format === 'svg') {
        const got = await safeFetch(url, { maxBytes: SVG_MAX, timeoutMs: 30_000, accept: 'image/svg+xml', fetchFn: deps.fetchFn, resolve: deps.resolve, tooBig: 'Das SVG ist größer als 20 MB.' })
        const fehler = svgPruefen(got.data)
        if (fehler) throw new Error(fehler)
        out.push({ id, data: got.data, ext: 'svg' })
      } else {
        const got = await fetchImage(url, deps.fetchFn, deps.resolve)
        out.push({ id, data: got.data, ext: 'png' })
      }
    } catch {
      fehlt.push(id)
    }
  }
  if (!out.length) return `Figma lieferte kein Bild für ${fehlt.join(', ')}. Prüf die IDs mit figma_elemente.`
  return out
}

/**
 * Legt eine Datei in einen Ordner des Arbeitsordners (etwa public/figma eines Remotion-Projekts). Gleiche Regeln wie
 * clip_holen: nur im Arbeitsordner, nie in .git oder node_modules, keine Verknüpfungen nach außen.
 * Gibt den Pfad relativ zum Arbeitsordner zurück oder { fehler }.
 */
export function inProjektAblegen(ws: string | undefined, ordner: unknown, datei: string, data: Buffer, o: { ersetzen?: boolean } = {}): string | { fehler: string } {
  const ORT = 'ordner muss im Arbeitsordner liegen, nicht in .git oder node_modules.'
  if (!ws || !existsSync(ws)) return { fehler: 'Ins Projekt ablegen geht nur in einer Aufgabe mit Projekt (Arbeitsordner). Lass ordner weg, dann landen die Bauteile in den Medien.' }
  if (!/^[a-z0-9-]{1,60}\.(png|svg)$/.test(datei)) return { fehler: 'Ungültiger Dateiname.' }
  let root: string
  try {
    root = realpathSync(ws)
  } catch {
    return { fehler: 'Der Arbeitsordner fehlt.' }
  }
  const ziel = musikZiel(root, ordner)
  if (typeof ziel !== 'string') return ziel
  try {
    let basis = ziel
    while (!existsSync(basis) && dirname(basis) !== basis) basis = dirname(basis)
    if (!musikErlaubt(root, realpathSync(basis))) return { fehler: ORT }
    mkdirSync(ziel, { recursive: true })
    const echt = realpathSync(ziel)
    if (!musikErlaubt(root, echt)) return { fehler: ORT }
    const [stamm, endung] = [datei.replace(/\.(png|svg)$/, ''), datei.slice(datei.lastIndexOf('.'))]
    // Eine vorhandene Datei mit anderem Inhalt (etwa ein anderes Bauteil mit gleichem Namen) bleibt, außer der Name war gewollt.
    for (let n = 1; n <= 30; n++) {
      const pfad = join(echt, n === 1 ? datei : `${stamm.slice(0, 56)}-${n}${endung}`)
      let st: ReturnType<typeof lstatSync> | null = null
      try {
        st = lstatSync(pfad)
      } catch {
        st = null
      }
      if (st && !st.isFile()) return { fehler: `${relative(root, pfad)} ist keine normale Datei. Wähl einen anderen name.` }
      if (st && !o.ersetzen && !readFileSync(pfad).equals(data)) continue
      if (!st || !readFileSync(pfad).equals(data)) writeFileSync(pfad, data)
      return relative(root, pfad).split('\\').join('/')
    }
    return { fehler: 'Im Ordner liegen zu viele Dateien mit diesem Namen. Gib name an.' }
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code
    return { fehler: code === 'ENOSPC' ? 'Auf dem Datenträger ist kein Platz mehr.' : code === 'EACCES' || code === 'EPERM' ? 'BaxOS darf in diesen Ordner nicht schreiben.' : 'Die Datei ließ sich nicht ablegen.' }
  }
}

/** Aufruf in Remotion für eine Datei unter public/. */
export function remotionAufruf(rel: string): string {
  const m = /(?:^|\/)public\/(.+)$/.exec(rel)
  return m ? `<Img src={staticFile('${m[1]}')} />` : `(liegt nicht unter public/: für staticFile in den public-Ordner legen)`
}
