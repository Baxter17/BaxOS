import { createHash } from 'node:crypto'
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync, writeSync } from 'node:fs'
import { dirname, join, normalize, relative, sep } from 'node:path'

/*
 * 3D: Material, Licht und Requisiten von Poly Haven (polyhaven.com, alles CC0) für die Sets des 3D-Teams.
 * BaxOS lädt die Dateien vor dem Blender-Lauf über die öffentliche API (api.polyhaven.com) in einen Zwischenspeicher
 * und gibt Blender nur die Pfade (Blender selbst läuft ohne Netz). Bedingungen der API (ToS 2.4, 2.5): eigener
 * User-Agent mit dem Namen der Software, sichtbare Quellenangabe „Poly Haven“ dort, wo die Inhalte erscheinen
 * (Fortschrittszeile im Chat, Antwort an das Team, Notiz der Karten im Board).
 *
 * Dem Zwischenspeicher wird nicht blind vertraut: das Manifest enthält nur relative Namen, jeder Pfad muss nach dem
 * Auflösen von Verknüpfungen im Ordner des Assets liegen, Verknüpfungen selbst gelten nicht.
 */

export type PhArt = 'hdri' | 'textur' | 'modell'
export const PH_QUELLE = 'Poly Haven (polyhaven.com, CC0)'
export const PH_ID = /^[A-Za-z0-9_-]{2,64}$/
const API = 'https://api.polyhaven.com'
const TYP: Record<PhArt, string> = { hdri: 'hdris', textur: 'textures', modell: 'models' }
const TYP_NR: Record<number, PhArt> = { 0: 'hdri', 1: 'textur', 2: 'modell' }
const ARTEN: PhArt[] = ['hdri', 'textur', 'modell']
const AUFLOESUNGEN = ['1k', '2k', '4k'] as const
export type PhAufloesung = (typeof AUFLOESUNGEN)[number]
/** Größen-Grenzen gegen Ausreißer (8K-Texturen, riesige Modelle), gezählt an den echten Bytes. */
const MAX_DATEI = 150 * 1024 * 1024
const MAX_ASSET = 400 * 1024 * 1024
const LISTE_MS = 6 * 60 * 60_000
/** Zeit je Anfrage; ein hängender Download blockiert den Bau sonst unbegrenzt. */
const ZEIT_MS = 180_000
const MAX_WEITERLEITUNGEN = 3
/** Texturkarten: Schlüssel der API (klein geschrieben) → Name für Blender. arm (AO, Rauheit, Metall) nur ohne Rauheit. */
const KARTEN: [string, string[]][] = [
  ['diffuse', ['diffuse', 'diff', 'albedo', 'col', 'color']],
  ['normal', ['nor_gl']],
  ['rauheit', ['rough', 'roughness']],
  ['metall', ['metal', 'metallic']],
  ['verschiebung', ['disp', 'displacement', 'height']]
]

export interface PhAsset {
  id: string
  art: PhArt
  name: string
  aufloesung: string
  /** Absolute Pfade. hdri: { hdri }; textur: { diffuse, normal?, rauheit?, arm?, metall?, verschiebung? }; modell: { gltf } */
  dateien: Record<string, string>
  /** Ordner des Assets im Zwischenspeicher (Modelle bringen dort Texturen mit). */
  ordner: string
}

export interface PhTreffer {
  id: string
  name: string
  kategorien: string[]
  tags: string[]
}

type FetchInit = { headers?: Record<string, string>; redirect?: 'manual' | 'follow'; signal?: AbortSignal }

export interface PhDeps {
  /** Zwischenspeicher (…/BaxOS/polyhaven). */
  dir: string
  /** fetch des Hauptprozesses (Electron net.fetch, beachtet den System-Proxy); in Tests ein Platzhalter. */
  fetch: (url: string, init?: FetchInit) => Promise<Response>
  /** Eigener User-Agent mit Namen und Version (ToS 2.4). */
  userAgent: string
  /** Für Tests: andere API-Adresse und andere erlaubte Download-Hosts, kürzere Zeit je Anfrage. */
  api?: string
  hosts?: (host: string) => boolean
  zeitMs?: number
  now?: () => number
}

type Datei = { url?: unknown; md5?: unknown; size?: unknown; include?: unknown }

const istDatei = (x: unknown): x is Datei => !!x && typeof x === 'object' && typeof (x as Datei).url === 'string'

/** Abbruch von außen (Lauf des Agenten endet) oder nach Zeit. */
export interface PhAbbruch {
  abgebrochen?: () => boolean
}

export class PolyHaven {
  private listen = new Map<string, { at: number; daten: Record<string, Record<string, unknown>> }>()
  private laeuft = new Map<string, Promise<PhAsset>>()

  constructor(private d: PhDeps) {}

  private get api(): string {
    return this.d.api ?? API
  }

  private hostErlaubt(u: URL, apiErlaubt = false): boolean {
    if (this.d.hosts) return this.d.hosts(u.host)
    if (u.protocol !== 'https:') return false
    if (apiErlaubt && u.hostname === 'api.polyhaven.com') return true
    return u.hostname === 'dl.polyhaven.org' || u.hostname.endsWith('.polyhaven.org') || u.hostname.endsWith('.polyhaven.com')
  }

  /** Anfrage mit eigenem User-Agent, Zeitlimit und Weiterleitungen nur zu Poly Haven (jeder Sprung wird geprüft). */
  private async anfrage(url: string, accept: string, apiErlaubt: boolean): Promise<Response> {
    let ziel = url
    for (let sprung = 0; sprung <= MAX_WEITERLEITUNGEN; sprung++) {
      let u: URL
      try {
        u = new URL(ziel)
      } catch {
        throw new Error('Poly Haven lieferte eine ungültige Adresse.')
      }
      if (!this.hostErlaubt(u, apiErlaubt)) throw new Error(`Download von ${u.host} ist nicht erlaubt (nur Poly Haven).`)
      const init = (redirect: 'manual' | 'follow'): FetchInit => ({ headers: { 'User-Agent': this.d.userAgent, Accept: accept }, redirect, signal: AbortSignal.timeout(this.d.zeitMs ?? ZEIT_MS) })
      const r = await this.d.fetch(u.toString(), init('manual'))
      if (r.status >= 300 && r.status < 400) {
        const weiter = r.headers.get('location')
        if (!weiter) throw new Error(`Poly Haven leitet ohne Ziel weiter (${r.status}).`)
        ziel = new URL(weiter, u).toString()
        continue
      }
      if (r.type === 'opaqueredirect' || r.status === 0) {
        // Chromium (Electron net.fetch) zeigt das Ziel einer Weiterleitung bei 'manual' nicht: folgen, Ziel prüfen.
        const f = await this.d.fetch(u.toString(), init('follow'))
        let end: URL | null = null
        try {
          end = f.url ? new URL(f.url) : null
        } catch {
          end = null
        }
        if (!end || !this.hostErlaubt(end, apiErlaubt)) throw new Error(`Poly Haven leitete zu ${end ? end.host : 'einer unbekannten Adresse'} weiter. Das ist nicht erlaubt.`)
        return f
      }
      return r
    }
    throw new Error('Zu viele Weiterleitungen.')
  }

  private async json(url: string): Promise<unknown> {
    const r = await this.anfrage(url, 'application/json', true)
    if (r.status === 404) throw new Error('nicht gefunden')
    if (!r.ok) throw new Error(`Poly Haven antwortet mit ${r.status}`)
    return r.json()
  }

  /** Suche nach Assets einer Art. Wörter der Suche müssen in Name, ID, Kategorien oder Tags vorkommen. */
  async suchen(art: PhArt, suche = '', kategorie = ''): Promise<PhTreffer[]> {
    const url = `${this.api}/assets?type=${TYP[art]}${kategorie ? `&categories=${encodeURIComponent(kategorie)}` : ''}`
    const jetzt = (this.d.now ?? Date.now)()
    let eintrag = this.listen.get(url)
    if (!eintrag || jetzt - eintrag.at > LISTE_MS) {
      const daten = await this.json(url)
      if (!daten || typeof daten !== 'object') throw new Error('Poly Haven lieferte keine Liste.')
      eintrag = { at: jetzt, daten: daten as Record<string, Record<string, unknown>> }
      this.listen.set(url, eintrag)
    }
    const woerter = suche.toLowerCase().split(/[\s,]+/).filter(Boolean)
    const liste = (x: unknown): string[] => (Array.isArray(x) ? x.filter((v): v is string => typeof v === 'string') : [])
    return Object.entries(eintrag.daten)
      .filter(([id]) => PH_ID.test(id))
      .map(([id, a]) => ({ id, name: typeof a.name === 'string' ? a.name : id, kategorien: liste(a.categories), tags: liste(a.tags), n: typeof a.download_count === 'number' ? a.download_count : 0 }))
      .filter((a) => {
        const text = [a.id, a.name, ...a.kategorien, ...a.tags].join(' ').toLowerCase()
        return woerter.every((w) => text.includes(w))
      })
      .sort((a, b) => b.n - a.n)
      .slice(0, 25)
      .map(({ n: _n, ...a }) => a)
  }

  /** Lädt ein Asset (oder nimmt es aus dem Zwischenspeicher). Gleichzeitige Aufrufe für dieselbe ID teilen sich den Lauf. */
  holen(id: string, aufloesung: PhAufloesung = '2k', progress?: (text: string) => void, abbruch: PhAbbruch = {}): Promise<PhAsset> {
    if (!PH_ID.test(id)) return Promise.reject(new Error(`„${id}“ ist keine gültige Poly-Haven-ID.`))
    const key = `${id}@${aufloesung}`
    const alt = this.laeuft.get(key)
    if (alt) return alt
    const p = this.laden(id, aufloesung, progress, abbruch).finally(() => this.laeuft.delete(key))
    this.laeuft.set(key, p)
    return p
  }

  /** Ordner je angefragter Auflösung (die echte Auflösung steht im Manifest). */
  private ordner(id: string, aufloesung: string): string {
    return join(this.d.dir, id, aufloesung)
  }

  /** Gültiger Eintrag im Zwischenspeicher oder null: relative Namen, echte Dateien (keine Verknüpfungen) im Ordner. */
  private ausSpeicher(id: string, aufloesung: string): PhAsset | null {
    const ordner = this.ordner(id, aufloesung)
    const m = join(ordner, 'manifest.json')
    if (!existsSync(m)) return null
    try {
      const roh = JSON.parse(readFileSync(m, 'utf8')) as { id?: unknown; art?: unknown; name?: unknown; aufloesung?: unknown; dateien?: unknown }
      if (roh.id !== id || !ARTEN.includes(roh.art as PhArt) || !roh.dateien || typeof roh.dateien !== 'object') return null
      const wurzel = realpathSync(ordner)
      const dateien: Record<string, string> = {}
      for (const [k, rel] of Object.entries(roh.dateien as Record<string, unknown>)) {
        const sauber = typeof rel === 'string' ? sichererPfad(rel) : null
        if (!sauber) return null
        const pfad = join(ordner, sauber)
        if (!imOrdner(wurzel, pfad)) return null
        dateien[k] = pfad
      }
      // Auch Begleitdateien eines Modells müssen echte Dateien im Ordner sein (Blender bekommt den ganzen Ordner frei).
      for (const f of alleDateien(ordner)) if (!imOrdner(wurzel, f)) return null
      const pflicht = { hdri: 'hdri', textur: 'diffuse', modell: 'gltf' }[roh.art as PhArt]
      if (!dateien[pflicht]) return null
      return { id, art: roh.art as PhArt, name: typeof roh.name === 'string' ? roh.name.slice(0, 120) : id, aufloesung: typeof roh.aufloesung === 'string' ? roh.aufloesung.slice(0, 4) : aufloesung, dateien, ordner }
    } catch {
      return null
    }
  }

  private async laden(id: string, aufloesung: PhAufloesung, progress: ((text: string) => void) | undefined, abbruch: PhAbbruch): Promise<PhAsset> {
    const fertig = this.ausSpeicher(id, aufloesung)
    if (fertig) return fertig
    let info: Record<string, unknown>
    try {
      info = (await this.json(`${this.api}/info/${encodeURIComponent(id)}`)) as Record<string, unknown>
    } catch (e) {
      throw new Error(`Poly Haven kennt „${id}“ nicht (${e instanceof Error ? e.message : String(e)}). Such mit blender_polyhaven.`)
    }
    const art = TYP_NR[Number(info.type)]
    if (!art) throw new Error(`„${id}“ hat eine unbekannte Art.`)
    const name = typeof info.name === 'string' ? info.name.slice(0, 120) : id
    const baum = (await this.json(`${this.api}/files/${encodeURIComponent(id)}`)) as Record<string, Record<string, Record<string, unknown>>>
    // Gewünschte Auflösung, sonst die nächstkleinere, sonst die kleinste vorhandene.
    const wahl = (zweig: Record<string, unknown> | undefined): string | null => {
      if (!zweig || typeof zweig !== 'object') return null
      const da = AUFLOESUNGEN.filter((r) => zweig[r])
      if (!da.length) return null
      const i = AUFLOESUNGEN.indexOf(aufloesung)
      return [...da].reverse().find((r) => AUFLOESUNGEN.indexOf(r) <= i) ?? da[0]
    }
    const plan: { name: string; rel: string; datei: Datei }[] = []
    let res = aufloesung as string
    if (art === 'hdri') {
      const r = wahl(baum.hdri)
      const f = r ? ((baum.hdri[r] as Record<string, unknown>).hdr ?? (baum.hdri[r] as Record<string, unknown>).exr) : null
      if (!r || !istDatei(f)) throw new Error(`Zu „${id}“ gibt es keine HDR-Datei.`)
      res = r
      plan.push({ name: 'hdri', rel: `${id}_${r}.${String(f.url).toLowerCase().endsWith('.exr') ? 'exr' : 'hdr'}`, datei: f })
    } else if (art === 'textur') {
      const schluessel = Object.keys(baum)
      const karte = (namen: string[]): { r: string; f: Datei; ext: string } | null => {
        const k = schluessel.find((s) => namen.includes(s.toLowerCase()))
        const r = k ? wahl(baum[k]) : null
        if (!k || !r) return null
        const formate = baum[k][r] as Record<string, unknown>
        const f = formate.jpg ?? formate.png
        return istDatei(f) ? { r, f, ext: formate.jpg ? 'jpg' : 'png' } : null
      }
      for (const [n, namen] of KARTEN) {
        const k = karte(namen)
        if (!k) continue
        if (n === 'diffuse') res = k.r
        plan.push({ name: n, rel: `${n}.${k.ext}`, datei: k.f })
      }
      if (!plan.some((p) => p.name === 'rauheit')) {
        const arm = karte(['arm'])
        if (arm) plan.push({ name: 'arm', rel: `arm.${arm.ext}`, datei: arm.f })
      }
      if (!plan.some((p) => p.name === 'diffuse')) throw new Error(`Zu „${id}“ gibt es keine Farbtextur.`)
    } else {
      const r = wahl(baum.gltf)
      const f = r ? (baum.gltf[r] as Record<string, unknown>).gltf : null
      if (!r || !istDatei(f)) throw new Error(`Zu „${id}“ gibt es kein glTF-Modell.`)
      res = r
      plan.push({ name: 'gltf', rel: `${id}.gltf`, datei: f })
      const inc = f.include && typeof f.include === 'object' ? (f.include as Record<string, unknown>) : {}
      for (const [rel, d] of Object.entries(inc)) {
        if (!istDatei(d)) continue
        plan.push({ name: '', rel, datei: d })
      }
    }
    const angesagt = plan.reduce((s, p) => s + (typeof p.datei.size === 'number' ? p.datei.size : 0), 0)
    if (angesagt > MAX_ASSET) throw new Error(`„${id}“ ist zu groß (${Math.round(angesagt / 1024 / 1024)} MB). Nimm eine kleinere Auflösung.`)
    for (const p of plan) if (!sichererPfad(p.rel)) throw new Error(`„${id}“ enthält einen ungültigen Dateipfad.`)
    const ziel = this.ordner(id, aufloesung)
    const tmp = `${ziel}.laden-${process.pid}-${Date.now().toString(36)}`
    rmSync(tmp, { recursive: true, force: true })
    mkdirSync(tmp, { recursive: true })
    progress?.(`Poly Haven: lade „${name}“ (${res}, ${plan.length} ${plan.length === 1 ? 'Datei' : 'Dateien'}${angesagt ? `, ${Math.max(1, Math.round(angesagt / 1024 / 1024))} MB` : ''}) …`)
    try {
      const dateien: Record<string, string> = {}
      let summe = 0
      for (const p of plan) {
        if (abbruch.abgebrochen?.()) throw new Error('Abgebrochen.')
        const rel = sichererPfad(p.rel)!
        const pfad = join(tmp, rel)
        mkdirSync(dirname(pfad), { recursive: true })
        summe += await this.download(String(p.datei.url), typeof p.datei.md5 === 'string' ? p.datei.md5 : '', pfad, MAX_ASSET - summe, abbruch)
        if (p.name) dateien[p.name] = rel
      }
      writeFileSync(join(tmp, 'manifest.json'), JSON.stringify({ id, art, name, aufloesung: res, dateien }, null, 1))
      // Hat ein anderer Lauf (zweites BaxOS) inzwischen fertig geladen, gilt dessen Ordner.
      const schon = this.ausSpeicher(id, aufloesung)
      if (schon) {
        rmSync(tmp, { recursive: true, force: true })
        return schon
      }
      rmSync(ziel, { recursive: true, force: true, maxRetries: 3 })
      mkdirSync(dirname(ziel), { recursive: true })
      umbenennen(tmp, ziel)
      const a = this.ausSpeicher(id, aufloesung)
      if (!a) throw new Error(`„${id}“ ließ sich nicht im Zwischenspeicher ablegen.`)
      return a
    } catch (e) {
      rmSync(tmp, { recursive: true, force: true })
      throw e
    }
  }

  /** Lädt eine Datei Stück für Stück in pfad (höchstens min(MAX_DATEI, rest) Bytes), prüft die Prüfsumme. Gibt die Größe zurück. */
  private async download(url: string, md5: string, pfad: string, rest: number, abbruch: PhAbbruch): Promise<number> {
    if (!/^[a-f0-9]{32}$/i.test(md5)) throw new Error('Poly Haven lieferte keine Prüfsumme.')
    const r = await this.anfrage(url, '*/*', false)
    if (!r.ok || !r.body) throw new Error(`Download fehlgeschlagen (${r.status}).`)
    const grenze = Math.min(MAX_DATEI, rest)
    const laenge = Number(r.headers.get('content-length') ?? 0)
    if (laenge > grenze) throw new Error('Datei zu groß.')
    const hash = createHash('md5')
    const fd = openSync(pfad, 'w')
    let n = 0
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
        if (n > grenze) {
          await leser.cancel()
          throw new Error('Datei zu groß.')
        }
        hash.update(value)
        writeSync(fd, value)
      }
    } finally {
      closeSync(fd)
    }
    if (hash.digest('hex') !== md5.toLowerCase()) throw new Error('Prüfsumme stimmt nicht (Download beschädigt).')
    return n
  }
}

/** Relativer Pfad ohne Ausbruch aus dem Ordner (kein .., kein absoluter Pfad, nur übliche Zeichen). */
export function sichererPfad(rel: string): string | null {
  if (typeof rel !== 'string' || !rel || rel.length > 200) return null
  if (!/^[A-Za-z0-9_./-]+$/.test(rel) || rel.startsWith('/') || rel.split('/').some((t) => t === '..' || t === '.' || t === '')) return null
  const n = normalize(rel)
  if (n.startsWith('..') || n.startsWith(sep)) return null
  return n
}

/** Datei ist eine echte Datei (keine Verknüpfung) und liegt nach dem Auflösen unter wurzel. */
export function imOrdner(wurzel: string, pfad: string): boolean {
  try {
    if (!lstatSync(pfad).isFile()) return false
    const echt = realpathSync(pfad)
    const r = relative(wurzel, echt)
    return !!r && !r.startsWith('..') && !r.startsWith(sep) && !/^[A-Za-z]:/.test(r)
  } catch {
    return false
  }
}

export function alleDateien(ordner: string): string[] {
  const out: string[] = []
  for (const e of readdirSync(ordner, { withFileTypes: true })) {
    const p = join(ordner, e.name)
    if (e.isDirectory()) out.push(...alleDateien(p))
    else out.push(p)
  }
  return out
}

/** rename mit kurzer Wiederholung (Windows: Virenscanner hält Dateien kurz fest). */
export function umbenennen(von: string, nach: string): void {
  for (let i = 0; ; i++) {
    try {
      renameSync(von, nach)
      return
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code
      if (i >= 4 || !['EPERM', 'EBUSY', 'EACCES'].includes(code ?? '')) throw e
      const bis = Date.now() + 150 * (i + 1)
      while (Date.now() < bis) {
        /* kurz warten */
      }
    }
  }
}
