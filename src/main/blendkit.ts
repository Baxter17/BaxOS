import { createHash, randomUUID } from 'node:crypto'
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync, writeSync } from 'node:fs'
import { join, sep } from 'node:path'
import { alleDateien, imOrdner, umbenennen } from './polyhaven'

/*
 * 3D: Häuser, Bäume, Autos, Möbel und Materialien von Blendkit (blendkit.com, früher BlenderKit) für die Sets des
 * 3D-Teams. Wie bei Poly Haven lädt BaxOS die Dateien vor dem Blender-Lauf in einen Zwischenspeicher und gibt
 * Blender nur die Pfade (Blender selbst läuft ohne Netz).
 *
 * Bedingungen (Terms 2026, Art. 5 und 7): Zugriff über APIs ist erlaubt, ohne Überlastung des Dienstes (darum
 * Zwischenspeicher für Suche und Dateien, Grenzen für Größe und Anzahl). Bilder und Videos für Werbung und soziale
 * Medien sind erlaubt, eine Nennung des Urhebers ist nicht nötig. Verboten ist, das Bauteil selbst weiterzugeben:
 * darum gibt BaxOS Szenen mit Blendkit-Bauteilen nicht als eigene 3D-Datei aus (blender_modell).
 *
 * Ohne Schlüssel gibt es nur die kostenlosen Bauteile. Mit dem Schlüssel eines Full-Plans alle. Der Schlüssel
 * geht nur an die API von Blendkit, nie an die Download- oder Bild-Server.
 */

export type BkArt = 'modell' | 'material'
export const BK_QUELLE = 'Blendkit (blendkit.com)'
export const BK_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const API = 'https://www.blendkit.com/api/v1'
const API_HOSTS = ['www.blendkit.com', 'www.blenderkit.com']
const DATEI_HOSTS = ['assets.blendkit.com', 'assets.blenderkit.com']
const BILD_HOSTS = ['public.blenderkit.com', 'public.blendkit.com']
const TYP: Record<BkArt, string> = { modell: 'model', material: 'material' }
const LIZENZEN = ['royalty_free', 'cc_zero']
/** Größte Datei (gezählt an den echten Bytes) und schwerstes Modell, das noch in vertretbarer Zeit rendert. */
const MAX_DATEI = 250 * 1024 * 1024
export const MAX_FLAECHEN = 1_500_000
const LISTE_MS = 6 * 60 * 60_000
/** Zeit für eine Anfrage an API oder Bild-Server; eine große Datei darf länger brauchen (250 MB bei etwa 300 kB/s). */
const ZEIT_MS = 180_000
const DATEI_ZEIT_MS = 15 * 60_000
/** Reste abgebrochener Läufe (Ordner „<id>.laden-…“), die älter sind, räumt der nächste Lauf weg. */
const RESTE_MS = 60 * 60_000
const MAX_WEITERLEITUNGEN = 3
const MAX_TREFFER = 20
export const MAX_VORSCHAU = 8
const VORSCHAU_MAX = 4 * 1024 * 1024
const VORSCHAU_ALTER_MS = 30 * 24 * 60 * 60_000
/**
 * Datei je Art, in dieser Reihenfolge. Modelle: glTF ohne Draco-Kompression (öffnet in jedem Blender, Materialien
 * sind in EEVEE sicher), dann das komprimierte glTF, dann eine .blend mit eingepackten Texturen. Materialien gibt es
 * nur als .blend: die Fassungen mit eingepackten Texturen (2K, 1K) zuerst, prozedurale haben nur „blend“.
 */
const WAHL: Record<BkArt, string[]> = {
  modell: ['gltf_godot', 'gltf', 'resolution_2K', 'resolution_1K', 'blend'],
  material: ['resolution_2K', 'resolution_1K', 'blend']
}

export interface BkTreffer {
  id: string
  art: BkArt
  name: string
  kategorie: string
  lizenz: string
  frei: boolean
  /** Flächen (Modelle). */
  flaechen?: number
  /** Breite, Tiefe, Höhe in Metern (Modelle). */
  masse?: [number, number, number]
  /** Material ohne Bildtexturen (in EEVEE oft schwarz). */
  prozedural?: boolean
  /** Kantenlänge einer Kachel in Metern (Materialien). */
  kachel?: number
  /** Qualität laut Bewertungen (0 bis 10). */
  bewertung?: number
  /** Datei, die BaxOS laden würde (glb oder blend), oder null, wenn keine passt. */
  format: 'glb' | 'blend' | null
  vorschauUrl?: string
}

export interface BkAsset {
  id: string
  art: BkArt
  name: string
  format: 'glb' | 'blend'
  /** Absoluter Pfad der Datei im Zwischenspeicher. */
  datei: string
  ordner: string
  lizenz: string
  /** Kostenlos (ohne Full-Plan nutzbar). */
  frei: boolean
  flaechen?: number
  masse?: [number, number, number]
  prozedural?: boolean
  kachel?: number
}

/** Fehler einer Anfrage an Blendkit mit dem HTTP-Status (0: keine Antwort). */
class BkFehler extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message)
  }
}

type FetchInit = { headers?: Record<string, string>; redirect?: 'manual' | 'follow'; signal?: AbortSignal }

export interface BkDeps {
  /** Zwischenspeicher (…/BaxOS/blendkit). */
  dir: string
  /** fetch des Hauptprozesses (Electron net.fetch); in Tests ein Platzhalter. */
  fetch: (url: string, init?: FetchInit) => Promise<Response>
  userAgent: string
  /** API-Schlüssel eines Full-Plans (optional). Ohne nur kostenlose Bauteile. */
  key?: () => string | undefined
  /** Für Tests: andere API-Adresse und andere erlaubte Hosts, kürzere Zeit je Anfrage. */
  api?: string
  hosts?: (art: 'api' | 'datei' | 'bild', host: string) => boolean
  zeitMs?: number
  now?: () => number
}

export interface BkAbbruch {
  abgebrochen?: () => boolean
}

type Roh = Record<string, unknown>

const zahl = (x: unknown): number | undefined => (typeof x === 'number' && Number.isFinite(x) ? x : undefined)
const text = (x: unknown, max: number): string => (typeof x === 'string' ? x.replace(/\s+/g, ' ').trim().slice(0, max) : '')

/** Kennwerte eines Assets: in der Suche als dictParameters, in der Einzelabfrage als Liste parameters. */
function kennwerte(a: Roh): Roh {
  if (a.dictParameters && typeof a.dictParameters === 'object') return a.dictParameters as Roh
  const out: Roh = {}
  if (Array.isArray(a.parameters)) for (const p of a.parameters as Roh[]) if (p && typeof p.parameterType === 'string') out[p.parameterType] = p.value
  return out
}

function dateiTypen(a: Roh): Map<string, Roh> {
  const m = new Map<string, Roh>()
  if (Array.isArray(a.files)) for (const f of a.files as Roh[]) if (f && typeof f.fileType === 'string' && typeof f.downloadUrl === 'string') m.set(f.fileType, f)
  return m
}

/** Datei, die BaxOS für dieses Asset laden würde (Reihenfolge WAHL, Größe unter der Grenze). */
function dateiWahl(art: BkArt, a: Roh): { typ: string; f: Roh } | null {
  const da = dateiTypen(a)
  for (const typ of WAHL[art]) {
    const f = da.get(typ)
    const groesse = zahl(f?.fileUploadSize)
    if (f && (groesse === undefined || groesse <= MAX_DATEI)) return { typ, f }
  }
  return null
}

const formatVon = (typ: string): 'glb' | 'blend' => (typ.startsWith('gltf') ? 'glb' : 'blend')

/** Flächen beim Rendern (mit Modifikatoren wie Unterteilung); das Grundnetz allein kann viel kleiner sein. */
function flaechenVon(k: Roh): number | undefined {
  const a = zahl(k.faceCount)
  const b = zahl(k.faceCountRender)
  return a === undefined ? b : b === undefined ? a : Math.max(a, b)
}

/** Material ohne Bildtexturen: laut Kennwert, sonst daran, dass es nur die .blend ohne Texturen gibt. */
const prozeduralVon = (k: Roh, typ: string): boolean => (typeof k.procedural === 'boolean' ? k.procedural : typ === 'blend')

/** Form eines API-Schlüssels von Blendkit (sonst gilt er nicht und geht nirgends hin). */
export function schluesselOk(k: string | undefined): boolean {
  return !!k && /^[A-Za-z0-9._-]{10,200}$/.test(k.trim())
}

/** Suchwörter ohne Filter-Syntax der API (kein „:“), nur Buchstaben, Ziffern, Bindestrich. */
export function suchwoerter(suche: string): string {
  return suche
    .normalize('NFKC')
    .split(/[\s,;]+/)
    .filter((w) => w && !w.includes(':'))
    .map((w) => w.replace(/[^\p{L}\p{N}-]/gu, ''))
    .filter(Boolean)
    .slice(0, 8)
    .join(' ')
    .slice(0, 80)
}

interface Lauf {
  p: Promise<BkAsset>
  /** Alle, die auf diesen Lauf warten: abgebrochen wird erst, wenn alle abbrechen. */
  wartende: BkAbbruch[]
  fortschritt: ((text: string) => void)[]
}

export class Blendkit {
  private listen = new Map<string, { at: number; daten: BkTreffer[]; schwer: number }>()
  private laeuft = new Map<string, Lauf>()

  constructor(private d: BkDeps) {}

  private get api(): string {
    return this.d.api ?? API
  }

  private schluessel(): string | undefined {
    const k = this.d.key?.()?.trim()
    return schluesselOk(k) ? k : undefined
  }

  private hostErlaubt(art: 'api' | 'datei' | 'bild', u: URL): boolean {
    if (this.d.hosts) return this.d.hosts(art, u.host)
    if (u.protocol !== 'https:') return false
    return (art === 'api' ? API_HOSTS : art === 'datei' ? DATEI_HOSTS : BILD_HOSTS).includes(u.hostname)
  }

  /**
   * Anfrage mit eigenem User-Agent und Zeitlimit. Weiterleitungen nur zu Hosts derselben Art, jeder Sprung wird
   * geprüft. Der Schlüssel geht nur an die API; eine Weiterleitung, deren Ziel unsichtbar bleibt, wird mit
   * Schlüssel nicht verfolgt.
   */
  private async anfrage(url: string, art: 'api' | 'datei' | 'bild', accept: string): Promise<Response> {
    const key = art === 'api' ? this.schluessel() : undefined
    let ziel = url
    for (let sprung = 0; sprung <= MAX_WEITERLEITUNGEN; sprung++) {
      let u: URL
      try {
        u = new URL(ziel)
      } catch {
        throw new Error('Blendkit lieferte eine ungültige Adresse.')
      }
      if (!this.hostErlaubt(art, u)) throw new Error(`Abruf von ${u.host} ist nicht erlaubt (nur Blendkit).`)
      const init = (redirect: 'manual' | 'follow'): FetchInit => ({
        headers: { 'User-Agent': this.d.userAgent, Accept: accept, ...(key ? { Authorization: `Bearer ${key}` } : {}) },
        redirect,
        signal: AbortSignal.timeout(this.d.zeitMs ?? (art === 'datei' ? DATEI_ZEIT_MS : ZEIT_MS))
      })
      const r = await this.d.fetch(u.toString(), init('manual'))
      if (r.status >= 300 && r.status < 400) {
        const weiter = r.headers.get('location')
        if (!weiter) throw new Error(`Blendkit leitet ohne Ziel weiter (${r.status}).`)
        ziel = new URL(weiter, u).toString()
        continue
      }
      if (r.type === 'opaqueredirect' || r.status === 0) {
        // Chromium zeigt das Ziel einer Weiterleitung bei 'manual' nicht. Mit Schlüssel nie blind folgen.
        if (key) throw new Error('Blendkit leitet an eine unbekannte Adresse weiter.')
        const f = await this.d.fetch(u.toString(), init('follow'))
        let end: URL | null = null
        try {
          end = f.url ? new URL(f.url) : null
        } catch {
          end = null
        }
        if (!end || !this.hostErlaubt(art, end)) throw new Error(`Blendkit leitete zu ${end ? end.host : 'einer unbekannten Adresse'} weiter. Das ist nicht erlaubt.`)
        return f
      }
      return r
    }
    throw new Error('Zu viele Weiterleitungen.')
  }

  private async json(url: string): Promise<Roh> {
    let r: Response
    try {
      r = await this.anfrage(url, 'api', 'application/json')
    } catch (e) {
      throw new BkFehler(e instanceof Error ? e.message : String(e), 0)
    }
    if (r.status === 404) throw new BkFehler('nicht gefunden', 404)
    if (r.status === 401 || r.status === 403) throw new BkFehler(this.schluessel() ? 'Blendkit lehnt den Schlüssel ab. Prüf ihn unter Verbindungen, Blendkit.' : `Blendkit verweigert den Zugriff (${r.status}).`, r.status)
    if (r.status === 429) throw new BkFehler('Blendkit bremst gerade (zu viele Abfragen). Versuch es in einer Minute noch einmal.', 429)
    if (!r.ok) throw new BkFehler(`Blendkit antwortet mit ${r.status}`, r.status)
    const j = (await r.json()) as unknown
    if (!j || typeof j !== 'object') throw new BkFehler('Blendkit lieferte keine Daten.', r.status)
    return j as Roh
  }

  /** Ohne Schlüssel nur kostenlose Bauteile. */
  get nurFrei(): boolean {
    return !this.schluessel()
  }

  /**
   * Suche nach Modellen oder Materialien (Wörter auf Englisch). Ohne Schlüssel nur kostenlose. Zu schwere Modelle
   * (über MAX_FLAECHEN Flächen) und Bauteile ohne passende Datei fallen weg; ihre Zahl steht in schwer.
   */
  async suchen(art: BkArt, suche: string): Promise<{ treffer: BkTreffer[]; schwer: number }> {
    const woerter = suchwoerter(suche)
    // Ohne echte Wörter lieferte die API nur irgendwelche beliebten Bauteile.
    if (!woerter) return { treffer: [], schwer: 0 }
    const filter = `asset_type:${TYP[art]}${this.nurFrei ? ' is_free:true' : ''}`
    const url = `${this.api}/search/?query=${encodeURIComponent(`${woerter} ${filter}`.trim())}&page_size=${MAX_TREFFER}`
    const jetzt = (this.d.now ?? Date.now)()
    const alt = this.listen.get(url)
    if (alt && jetzt - alt.at <= LISTE_MS) return { treffer: alt.daten, schwer: alt.schwer }
    const daten = await this.json(url)
    const roh = Array.isArray(daten.results) ? (daten.results as Roh[]) : []
    let schwer = 0
    const treffer: BkTreffer[] = []
    for (const a of roh) {
      if (!a || typeof a.id !== 'string' || !BK_ID.test(a.id) || a.assetType !== TYP[art]) continue
      if (this.nurFrei && a.isFree !== true) continue
      if (!LIZENZEN.includes(String(a.license))) continue
      const k = kennwerte(a)
      const flaechen = flaechenVon(k)
      const wahl = dateiWahl(art, a)
      if ((flaechen !== undefined && flaechen > MAX_FLAECHEN) || !wahl) {
        schwer++
        continue
      }
      const [x, y, z] = [zahl(k.dimensionX), zahl(k.dimensionY), zahl(k.dimensionZ)]
      const q = a.ratingsAverage && typeof a.ratingsAverage === 'object' ? zahl((a.ratingsAverage as Roh).quality) : undefined
      treffer.push({
        id: a.id,
        art,
        name: text(a.displayName, 80) || text(a.name, 80) || a.id,
        kategorie: text(a.category, 40),
        lizenz: String(a.license),
        frei: a.isFree === true,
        ...(flaechen !== undefined ? { flaechen } : {}),
        ...(x !== undefined && y !== undefined && z !== undefined ? { masse: [x, y, z] as [number, number, number] } : {}),
        ...(art === 'material' ? { prozedural: prozeduralVon(k, wahl.typ) } : {}),
        ...(zahl(k.textureSizeMeters) !== undefined ? { kachel: zahl(k.textureSizeMeters) } : {}),
        ...(q !== undefined ? { bewertung: Math.round(q * 10) / 10 } : {}),
        format: formatVon(wahl.typ),
        ...(typeof a.thumbnailMiddleUrl === 'string' ? { vorschauUrl: a.thumbnailMiddleUrl } : {})
      })
    }
    this.listen.set(url, { at: jetzt, daten: treffer, schwer })
    return { treffer, schwer }
  }

  /**
   * Vorschaubilder der Treffer (höchstens MAX_VORSCHAU) in ordner, damit der Agent sie mit Read ansehen kann.
   * Nur PNG, JPEG oder WebP von den Bild-Servern von Blendkit. Gibt id → Datei zurück; was nicht klappt, fehlt.
   */
  async vorschau(treffer: BkTreffer[], ordner: string): Promise<Record<string, string>> {
    mkdirSync(ordner, { recursive: true })
    this.vorschauAufraeumen(ordner)
    const out: Record<string, string> = {}
    for (const t of treffer.slice(0, MAX_VORSCHAU)) {
      if (!t.vorschauUrl || !BK_ID.test(t.id)) continue
      const fertig = ['png', 'jpg', 'webp'].map((e) => join(ordner, `bk-${t.id}.${e}`)).find((f) => existsSync(f))
      if (fertig) {
        out[t.id] = fertig
        continue
      }
      try {
        const r = await this.anfrage(t.vorschauUrl, 'bild', 'image/*')
        if (!r.ok || !r.body || Number(r.headers.get('content-length') ?? 0) > VORSCHAU_MAX) continue
        const daten = await begrenztLesen(r.body, VORSCHAU_MAX)
        if (!daten) continue
        const endung = bildArt(daten)
        if (!endung) continue
        const f = join(ordner, `bk-${t.id}.${endung}`)
        writeFileSync(f, daten)
        out[t.id] = f
      } catch {
        // ein fehlendes Vorschaubild hält die Suche nicht auf
      }
    }
    return out
  }

  private vorschauAufraeumen(ordner: string): void {
    try {
      const grenze = Date.now() - VORSCHAU_ALTER_MS
      for (const f of readdirSync(ordner)) {
        const p = join(ordner, f)
        if (statSync(p).mtimeMs < grenze) rmSync(p, { force: true })
      }
    } catch {
      // nichts aufzuräumen
    }
  }

  /**
   * Lädt ein Bauteil (oder nimmt es aus dem Zwischenspeicher). Gleichzeitige Aufrufe für dieselbe ID teilen sich den
   * Lauf: jeder bekommt die Fortschrittszeilen, abgebrochen wird erst, wenn alle Wartenden abbrechen.
   */
  holen(id: string, progress?: (text: string) => void, abbruch: BkAbbruch = {}): Promise<BkAsset> {
    if (!BK_ID.test(id)) return Promise.reject(new Error(`„${id}“ ist keine gültige Blendkit-ID.`))
    let lauf = this.laeuft.get(id)
    if (!lauf) {
      const neu: Lauf = { p: Promise.resolve() as unknown as Promise<BkAsset>, wartende: [], fortschritt: [] }
      neu.p = this.laden(
        id,
        (text) => neu.fortschritt.forEach((f) => f(text)),
        { abgebrochen: () => neu.wartende.length > 0 && neu.wartende.every((w) => w.abgebrochen?.() === true) }
      ).finally(() => this.laeuft.delete(id))
      this.laeuft.set(id, neu)
      lauf = neu
    }
    lauf.wartende.push(abbruch)
    if (progress) lauf.fortschritt.push(progress)
    return lauf.p
  }

  private ordner(id: string): string {
    return join(this.d.dir, id)
  }

  /** Reste abgebrochener Läufe (Absturz während des Ladens) wegräumen. */
  private resteAufraeumen(): void {
    try {
      const grenze = (this.d.now ?? Date.now)() - RESTE_MS
      for (const f of readdirSync(this.d.dir)) {
        if (!/^[0-9a-f-]{36}\.laden-/.test(f)) continue
        const p = join(this.d.dir, f)
        if (statSync(p).mtimeMs < grenze) rmSync(p, { recursive: true, force: true })
      }
    } catch {
      // nichts aufzuräumen
    }
  }

  /**
   * Ist die Datei ein Bauteil aus dem Zwischenspeicher oder eine genaue Kopie davon? Dann darf sie nicht als eigenes
   * 3D-Modell ins Board (Lizenz). Gehasht wird nur, wenn die Größe genau passt.
   */
  kennt(datei: string): boolean {
    let echt: string
    try {
      echt = realpathSync(datei)
    } catch {
      return false
    }
    let wurzel: string
    try {
      wurzel = realpathSync(this.d.dir)
    } catch {
      return false
    }
    if (echt === wurzel || echt.startsWith(wurzel + sep)) return true
    let groesse: number
    try {
      groesse = statSync(echt).size
    } catch {
      return false
    }
    let eigen: string | undefined
    const hash = (f: string): string => createHash('sha256').update(readFileSync(f)).digest('hex')
    try {
      for (const id of readdirSync(wurzel)) {
        if (!BK_ID.test(id)) continue
        for (const name of ['asset.glb', 'asset.blend']) {
          const f = join(wurzel, id, name)
          if (!existsSync(f) || statSync(f).size !== groesse) continue
          eigen ??= hash(echt)
          if (hash(f) === eigen) return true
        }
      }
    } catch {
      return false
    }
    return false
  }

  /** Gültiger Eintrag im Zwischenspeicher oder null: relativer Name, echte Datei (keine Verknüpfung) im Ordner. */
  private ausSpeicher(id: string): BkAsset | null {
    const ordner = this.ordner(id)
    const m = join(ordner, 'manifest.json')
    if (!existsSync(m)) return null
    try {
      const roh = JSON.parse(readFileSync(m, 'utf8')) as Roh
      if (roh.id !== id || (roh.art !== 'modell' && roh.art !== 'material') || (roh.format !== 'glb' && roh.format !== 'blend')) return null
      if (typeof roh.datei !== 'string' || !/^asset\.(glb|blend)$/.test(roh.datei) || !roh.datei.endsWith(roh.format)) return null
      const wurzel = realpathSync(ordner)
      const datei = join(ordner, roh.datei)
      if (!imOrdner(wurzel, datei)) return null
      for (const f of alleDateien(ordner)) if (!imOrdner(wurzel, f)) return null
      const masse = Array.isArray(roh.masse) && roh.masse.length === 3 && roh.masse.every((v) => zahl(v) !== undefined) ? (roh.masse as [number, number, number]) : undefined
      return {
        id,
        art: roh.art as BkArt,
        name: text(roh.name, 120) || id,
        format: roh.format as 'glb' | 'blend',
        datei,
        ordner,
        lizenz: text(roh.lizenz, 20),
        // Ohne Angabe gilt es als Full-Plan-Bauteil (sicher für den Fall ohne Schlüssel).
        frei: roh.frei === true,
        ...(zahl(roh.flaechen) !== undefined ? { flaechen: zahl(roh.flaechen) } : {}),
        ...(masse ? { masse } : {}),
        ...(typeof roh.prozedural === 'boolean' ? { prozedural: roh.prozedural } : {}),
        ...(zahl(roh.kachel) !== undefined ? { kachel: zahl(roh.kachel) } : {})
      }
    } catch {
      return null
    }
  }

  private async laden(id: string, progress: ((text: string) => void) | undefined, abbruch: BkAbbruch): Promise<BkAsset> {
    const nurFullPlan = `„${id}“ gibt es nur mit dem Full-Plan von Blendkit. Nimm ein kostenloses Bauteil (blender_blendkit zeigt nur solche).`
    const fertig = this.ausSpeicher(id)
    if (fertig) {
      // Auch aus dem Zwischenspeicher: ohne Schlüssel nur kostenlose Bauteile.
      if (this.nurFrei && !fertig.frei) throw new Error(nurFullPlan)
      return fertig
    }
    this.resteAufraeumen()
    let a: Roh
    try {
      a = await this.json(`${this.api}/assets/${id}/`)
    } catch (e) {
      if (e instanceof BkFehler && e.status === 404) throw new Error(`Blendkit kennt „${id}“ nicht. Such mit blender_blendkit.`)
      throw new Error(`Blendkit ist gerade nicht erreichbar (${e instanceof Error ? e.message : String(e)}).`)
    }
    const art: BkArt | null = a.assetType === 'model' ? 'modell' : a.assetType === 'material' ? 'material' : null
    if (!art || a.id !== id) throw new Error(`„${id}“ ist kein Modell und kein Material von Blendkit.`)
    if (!LIZENZEN.includes(String(a.license))) throw new Error(`„${id}“ hat eine unbekannte Lizenz.`)
    if (this.nurFrei && a.isFree !== true) throw new Error(nurFullPlan)
    const k = kennwerte(a)
    const flaechen = flaechenVon(k)
    if (flaechen !== undefined && flaechen > MAX_FLAECHEN) throw new Error(`„${id}“ hat ${flaechen.toLocaleString('de-DE')} Flächen, mehr als ${MAX_FLAECHEN.toLocaleString('de-DE')}. Nimm ein leichteres Modell.`)
    const wahl = dateiWahl(art, a)
    if (!wahl) throw new Error(`Zu „${id}“ gibt es keine passende Datei.`)
    const name = text(a.displayName, 120) || text(a.name, 120) || id
    const format = formatVon(wahl.typ)
    // Download-Adresse holen (signiert, auf dem Download-Server von Blendkit).
    const dl = String(wahl.f.downloadUrl)
    let dlUrl: URL
    try {
      dlUrl = new URL(dl)
    } catch {
      throw new Error(`„${id}“ hat eine ungültige Download-Adresse.`)
    }
    if (!this.hostErlaubt('api', dlUrl)) throw new Error(`Download von ${dlUrl.host} ist nicht erlaubt (nur Blendkit).`)
    dlUrl.searchParams.set('scene_uuid', szeneUuid(this.d.dir))
    const keinPlan = `Blendkit gibt „${name}“ nicht frei: Das Bauteil gibt es nur mit dem Full-Plan, und der Schlüssel unter Verbindungen, Blendkit gehört offenbar zu keinem. Nimm ein kostenloses Bauteil.`
    let antwort: Roh
    try {
      antwort = await this.json(dlUrl.toString())
    } catch (e) {
      if (e instanceof BkFehler && (e.status === 401 || e.status === 403) && a.isFree !== true) throw new Error(keinPlan)
      throw e
    }
    const pfad = typeof antwort.filePath === 'string' ? antwort.filePath : ''
    if (!pfad) throw new Error(a.isFree === true ? `Blendkit gibt „${name}“ gerade nicht frei.` : keinPlan)
    const groesse = zahl(wahl.f.fileUploadSize)
    progress?.(`Blendkit: lade „${name}“ (${format === 'glb' ? 'glTF' : '.blend'}${groesse ? `, ${Math.max(1, Math.round(groesse / 1024 / 1024))} MB` : ''}) …`)
    const ziel = this.ordner(id)
    const tmp = `${ziel}.laden-${process.pid}-${Date.now().toString(36)}`
    rmSync(tmp, { recursive: true, force: true })
    mkdirSync(tmp, { recursive: true })
    try {
      const datei = `asset.${format}`
      await this.download(pfad, join(tmp, datei), format, abbruch)
      const masse = [zahl(k.dimensionX), zahl(k.dimensionY), zahl(k.dimensionZ)]
      writeFileSync(
        join(tmp, 'manifest.json'),
        JSON.stringify(
          {
            id,
            art,
            name,
            format,
            datei,
            lizenz: String(a.license),
            frei: a.isFree === true,
            ...(flaechen !== undefined ? { flaechen } : {}),
            ...(masse.every((v) => v !== undefined) ? { masse } : {}),
            ...(art === 'material' ? { prozedural: prozeduralVon(k, wahl.typ) } : {}),
            ...(zahl(k.textureSizeMeters) !== undefined ? { kachel: zahl(k.textureSizeMeters) } : {})
          },
          null,
          1
        )
      )
      // Hat ein anderer Lauf inzwischen fertig geladen, gilt dessen Ordner.
      const schon = this.ausSpeicher(id)
      if (schon) {
        rmSync(tmp, { recursive: true, force: true })
        return schon
      }
      rmSync(ziel, { recursive: true, force: true, maxRetries: 3 })
      mkdirSync(this.d.dir, { recursive: true })
      umbenennen(tmp, ziel)
      const fertigGeladen = this.ausSpeicher(id)
      if (!fertigGeladen) throw new Error(`„${id}“ ließ sich nicht im Zwischenspeicher ablegen.`)
      return fertigGeladen
    } catch (e) {
      rmSync(tmp, { recursive: true, force: true })
      throw e
    }
  }

  /** Lädt die Datei Stück für Stück (höchstens MAX_DATEI Bytes) und prüft, ob sie wirklich glTF oder .blend ist. */
  private async download(url: string, pfad: string, format: 'glb' | 'blend', abbruch: BkAbbruch): Promise<number> {
    const r = await this.anfrage(url, 'datei', '*/*')
    if (!r.ok || !r.body) throw new Error(`Download fehlgeschlagen (${r.status}).`)
    const laenge = Number(r.headers.get('content-length') ?? 0)
    if (laenge > MAX_DATEI) throw new Error('Datei zu groß.')
    const fd = openSync(pfad, 'w')
    let n = 0
    let kopf = Buffer.alloc(0)
    try {
      const leser = r.body.getReader()
      for (;;) {
        if (abbruch.abgebrochen?.()) {
          await leser.cancel()
          throw new Error('Abgebrochen.')
        }
        const { done, value } = await leser.read()
        if (done) break
        n += value.length
        if (n > MAX_DATEI) {
          await leser.cancel()
          throw new Error('Datei zu groß.')
        }
        if (kopf.length < 16) kopf = Buffer.concat([kopf, Buffer.from(value.subarray(0, 16))]).subarray(0, 16)
        writeSync(fd, value)
      }
    } finally {
      closeSync(fd)
    }
    if (!dateiArtStimmt(kopf, format)) throw new Error(`Blendkit lieferte keine ${format === 'glb' ? 'glTF' : '.blend'}-Datei.`)
    return n
  }
}

/** Liest einen Datenstrom bis max Bytes; mehr ergibt null (und bricht den Strom ab). */
async function begrenztLesen(body: ReadableStream<Uint8Array>, max: number): Promise<Buffer | null> {
  const leser = body.getReader()
  const teile: Buffer[] = []
  let n = 0
  for (;;) {
    const { done, value } = await leser.read()
    if (done) break
    n += value.length
    if (n > max) {
      await leser.cancel()
      return null
    }
    teile.push(Buffer.from(value))
  }
  return Buffer.concat(teile)
}

/** glTF beginnt mit „glTF“, eine .blend mit „BLENDER“ (oder ist mit zstd bzw. gzip gepackt). */
export function dateiArtStimmt(kopf: Buffer, format: 'glb' | 'blend'): boolean {
  if (format === 'glb') return kopf.subarray(0, 4).toString('latin1') === 'glTF'
  const zstd = kopf[0] === 0x28 && kopf[1] === 0xb5 && kopf[2] === 0x2f && kopf[3] === 0xfd
  const gzip = kopf[0] === 0x1f && kopf[1] === 0x8b
  return kopf.subarray(0, 7).toString('latin1') === 'BLENDER' || zstd || gzip
}

/** PNG, JPEG oder WebP an den ersten Bytes, sonst null. */
export function bildArt(b: Buffer): 'png' | 'jpg' | 'webp' | null {
  if (b.length > 8 && b[0] === 0x89 && b.subarray(1, 4).toString('latin1') === 'PNG') return 'png'
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg'
  if (b.length > 12 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'webp'
  return null
}

/**
 * Kennung dieser BaxOS-Installation für Downloads (Blendkit zählt Downloads je Szene). Zufällig, einmal angelegt,
 * im Zwischenspeicher; enthält nichts über Thomas.
 */
function szeneUuid(dir: string): string {
  const f = join(dir, 'installation.json')
  try {
    const j = JSON.parse(readFileSync(f, 'utf8')) as { uuid?: unknown }
    if (typeof j.uuid === 'string' && BK_ID.test(j.uuid)) return j.uuid
  } catch {
    // neu anlegen
  }
  const uuid = randomUUID()
  try {
    mkdirSync(dir, { recursive: true })
    writeFileSync(f, JSON.stringify({ uuid }))
  } catch {
    // ohne Datei gilt die Kennung nur für diesen Lauf
  }
  return uuid
}
