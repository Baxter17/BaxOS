import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { MODELL_MAX_BYTES, drehbuchKompakt, erzaehlerHinweise, parseDrehbuch, type Alignment, type Drehbuch } from '../shared/video'
import type { Card, TeamId } from '../shared/types'
import type { VideoStatus } from '../shared/uiTypes'
import { isObject, readJson, writeJson } from './store'
import { spawn } from 'node:child_process'
import { SPRACHE_MAX_ZEICHEN, STIMME_ID, type StimmenVerlauf } from './stimmen'
import { DEFAULT_VOICE, ffmpegEnv, elevenTts, encodeVideo, findFfmpeg, posterTime, prepareRender, runFfmpeg, ffmpegInfo, taktMessen, type FrameSource, type KlangDeps, type RenderPlan } from './video'
import { bpmAusText, type Takt } from '../shared/takt'
import { GERAEUSCH_SEK, klangPrompt, MUSIK_MS, type KlangArt, type KlangFetch, type KlangMeta, type Klaenge } from './klang'
import type { Videotyp } from '../shared/videotypen'
import { BEWERTUNG_SYSTEM, HOOK_SEKUNDEN, istReelFormat, safeZoneFilter, bewertungPrompt, bewertungText, bibliothekAbstand, bibliothekStreuung, blattZeiten, istRuhig, material, messGrenzen, messwerteBerechnen, parseBewertung, raster, referenzMessung, standbildZeiten, tonAus, videoInfo, wunschUrteil, type Bewertung, type Messwerte, type VergleichsVideo, type VorFassung, type Wuensche } from '../shared/videoBewertung'
import { colorDiff, cutStep } from '../shared/watch'
import { ART_DIRECTOR_SYSTEM, KRITIK_MAX_SZENEN, kritikPrompt, parseZuordnung, refZeiten, szenenText, videoDauer, type KritikBild } from '../shared/artDirector'
import { aenderung, balken, bewegungJeSzene, bildwechsel, helligkeit, kachel, mittig, palette, stillstaende, verkleinern, verkleinernBild, videoGroesse, wechselAnteil, type Klein, type Probe } from '../shared/videoPruefung'

/*
 * VIDEO: Werkzeug video_rendern für die Teams und die Einstellungen (Stimme, ffmpeg-Pfad).
 * Immer nur ein Render gleichzeitig. Der ElevenLabs-Schlüssel bleibt im Hauptprozess.
 */

export interface VideoConfig {
  voice: string
  ffmpeg: string
}

export function loadVideoConfig(file: string): VideoConfig {
  const v = readJson<Record<string, unknown>>(file, {}, { valid: isObject })
  return { voice: typeof v.voice === 'string' && /^[A-Za-z0-9]{10,40}$/.test(v.voice) ? v.voice : DEFAULT_VOICE, ffmpeg: typeof v.ffmpeg === 'string' ? v.ffmpeg.slice(0, 500) : '' }
}

export function saveVideoConfig(file: string, patch: Partial<VideoConfig>): VideoConfig | string {
  const cur = loadVideoConfig(file)
  if (patch.voice !== undefined && !/^[A-Za-z0-9]{10,40}$/.test(patch.voice.trim())) return 'Die Stimmen-ID ist ungültig (10 bis 40 Buchstaben und Ziffern).'
  const next = { voice: patch.voice?.trim() || cur.voice, ffmpeg: patch.ffmpeg !== undefined ? patch.ffmpeg.trim().slice(0, 500) : cur.ffmpeg }
  writeJson(file, next)
  return next
}


export interface VideoDeps {
  root: string
  configFile: string
  resDir: string
  home: string
  card: (id: string) => Card | undefined
  assetPath: (asset: string) => string
  key: () => string | undefined
  fetch: Parameters<typeof elevenTts>[3]
  /** Openverse-Stück laden, nur noch für alte Drehbücher mit „openverse:<id>“. */
  audio?: (id: string) => Promise<{ file: string; credit: string }>
  /** KLANG: Musik und Geräusche von ElevenLabs. marke = Text des Klang-Bausteins für das Team (leer = keiner). */
  klang?: { store: Klaenge; marke: (team: TeamId) => string; fetch: KlangFetch }
  open: (resDir: string, plan: RenderPlan) => Promise<FrameSource & { image(t: number): Promise<{ toJPEG(q: number): Buffer; resize?(o: { width: number }): { toJPEG(q: number): Buffer } }> }>
  addVideo: (file: string, name: string, opts: { title: string; note: string; team: TeamId; poster: Buffer }) => Promise<Card | string>
  progress?: (team: TeamId, text: string) => void
  /** STUDIO: Zeitplan eines Renders (Szenen, Untertitel, Takt), bevor die Zwischendateien gelöscht werden. */
  plan?: (team: TeamId, plan: RenderPlan) => void
  /** Ablage der Probebilder, die die Agents mit Read ansehen dürfen (im Board-Asset-Ordner). */
  probeDir?: string
  /** BGRA-Bild als JPEG (für Bewegungsstreifen). */
  jpeg?: (bgra: Uint8Array, w: number, h: number) => Buffer
  /** Art Director (video_kritik): eigener Lauf mit frischem Blick, nur Read auf dir. Liefert seine Antwort. */
  kritik?: (dir: string, system: string, prompt: string) => Promise<string>
  /** STIMMEN: Verlauf der benutzten Erzählerstimmen, damit Reels abwechseln. */
  stimmen?: StimmenVerlauf
}

/** Höchstens so viele Probebilder je Aufruf; Breite der Probebilder in Pixeln. */
export const PROBE_MAX = 12
const PROBE_W = 540
/** Unterordner des Probe-Ordners für die Bilder des Art Directors (je Kritik ein Ordner). */
export const KRITIK_ORDNER = 'kritik'

/** PARALLEL: Ab so vielen gleichzeitigen Kritikern ein Hinweis (keine Grenze). */
export const KRITIKER_WARNUNG = 5

export class VideoRenderer {
  private busy: string | null = null
  /** Art Director prüft gerade (Standbilder und Lauf): immer nur eine Kritik, sonst stören sich die Läufe. */
  /** PARALLEL: laufende Video-Kritiker (video_bewerten). Keine Obergrenze, ab KRITIKER_WARNUNG ein Hinweis. */
  private kritikerAktiv = 0
  /** Art Director: rendert Standbilder im eigenen Fenster, darum einer nach dem anderen. */
  private artDirectorLaeuft = false

  constructor(private readonly d: VideoDeps) {}

  ffmpeg(): string | null {
    const cfg = loadVideoConfig(this.d.configFile)
    return findFfmpeg({ home: this.d.home, configured: cfg.ffmpeg, path: process.env.PATH ?? process.env.Path ?? '' })
  }

  status(): VideoStatus {
    const cfg = loadVideoConfig(this.d.configFile)
    return { ffmpeg: this.ffmpeg(), key: !!this.d.key(), voice: cfg.voice, configuredFfmpeg: cfg.ffmpeg, busy: this.busy }
  }

  /** PARALLEL: Wie viele Video-Kritiker gerade laufen. */
  kritiker(): number {
    return this.kritikerAktiv
  }

  /** Karte zu einer Szene: muss es geben, nicht archiviert, und die passende Art haben. */
  private cardFile(id: string, kind: 'image' | 'video' | 'model'): string | { error: string } {
    const c = this.d.card(id)
    if (!c || c.archived) return { error: `Die Karte ${id} gibt es nicht.` }
    const name = (k: string): string => (k === 'video' ? 'ein Video' : k === 'image' ? 'ein Bild' : k === 'model' ? 'ein 3D-Modell (.glb)' : 'keine Datei')
    if (c.kind !== kind || !c.asset) return { error: `Die Karte ${id} ist ${name(c.kind)}, gebraucht wird ${name(kind)}.` }
    const f = this.d.assetPath(c.asset)
    if (!existsSync(f)) return { error: `Die Datei der Karte ${id} fehlt.` }
    if (kind === 'model' && statSync(f).size > MODELL_MAX_BYTES) return { error: `Das 3D-Modell ${id} ist größer als ${MODELL_MAX_BYTES / 1024 / 1024} MB. Für Videos bitte verkleinern (z. B. Texturen auf 2K).` }
    return f
  }

  /** Werkzeug video_rendern. Antwortet mit der Karten-ID oder mit Fehlern, die der Agent selbst beheben kann. */
  async tool(team: TeamId, p: Record<string, unknown>): Promise<string> {
    const parsed = parseDrehbuch(p.drehbuch)
    if (!parsed.ok) return `Drehbuch nicht angenommen:\n- ${parsed.fehler.join('\n- ')}`
    if (this.busy) return `Gerade läuft schon ein Render („${this.busy}“). Versuch es in ein paar Minuten noch einmal.`
    const ff = this.ffmpeg()
    if (!ff) return 'Für den Render fehlt ffmpeg. Sag Thomas: unter Verbindungen, Video, den Pfad zu ffmpeg eintragen (oder die Brag-Werkzeuge unter ~/.brag-tools einrichten).'
    this.busy = parsed.drehbuch.titel
    try {
      const r = await this.render(team, parsed.drehbuch, ff)
      // ERZÄHLER: nur ein Hinweis, das Video ist trotzdem da.
      const tipps = erzaehlerHinweise(parsed.drehbuch)
      return tipps.length ? `${r}\n\nHinweis zum Erzähler (sperrt nicht): ${tipps.join(' ')}` : r
    } catch (e) {
      return `Render fehlgeschlagen: ${e instanceof Error ? e.message : String(e)}`
    } finally {
      this.busy = null
    }
  }

  /**
   * Werkzeug video_probe: rendert einzelne Bilder eines Drehbuchs (ohne Ton und Erzähler, Zeiten geschätzt),
   * damit das Team sie mit Read ansieht und mit den Referenzen vergleicht, bevor es das ganze Video rendert.
   */
  async probe(p: Record<string, unknown>): Promise<string> {
    if (typeof p.karte === 'string' && p.karte.trim() && p.drehbuch === undefined) return this.karteVergleich(p.karte.trim(), p)
    const parsed = parseDrehbuch(p.drehbuch)
    if (!parsed.ok) return `Drehbuch nicht angenommen:\n- ${parsed.fehler.join('\n- ')}`
    if (!this.d.probeDir) return 'Probebilder sind hier nicht verfügbar.'
    if (this.busy) return `Gerade läuft ein Render („${this.busy}“). Versuch es gleich noch einmal.`
    const db = parsed.drehbuch
    if (p.art === 'pruefen' || p.art === 'streifen' || p.art === 'vergleich') return this.bewegung(db, p)
    // ffmpeg nur für Clip-Szenen (Bilder aus dem Video lesen).
    const ff = this.ffmpeg() ?? ''
    if (!ff && db.szenen.some((x) => x.typ === 'clip')) return 'Für Probebilder von Clip-Szenen fehlt ffmpeg (Thomas: Verbindungen, Video).'
    const nur = Array.isArray(p.szenen) ? p.szenen.map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= db.szenen.length) : []
    if (Array.isArray(p.szenen) && p.szenen.length && !nur.length) return `Keine der angegebenen Szenen gibt es (das Drehbuch hat ${db.szenen.length}).`
    const id = `probe-${Date.now().toString(36)}`
    const dir = join(this.d.root, 'video', id)
    this.busy = `Probebilder: ${db.titel}`
    let src: Awaited<ReturnType<VideoDeps['open']>> | null = null
    try {
      const { plan } = await prepareRender({ ffmpeg: ff, dir, drehbuch: db, cardFile: (cid, kind) => this.cardFile(cid, kind), tts: null, toUrl: (f) => pathToFileURL(f).href, ohneTon: true })
      // Zeiten: ausdrücklich angegeben, sonst je Szene Mitte und kurz vor Ende (Bewegung und Endbild).
      let zeiten: { t: number; i: number }[] = Array.isArray(p.zeiten)
        ? p.zeiten.map(Number).filter((t) => Number.isFinite(t) && t >= 0 && t <= plan.dauer).map((t) => {
            const i = plan.zeit.szenen.findIndex((z) => t >= z.a && t < z.b)
            return { t, i: i < 0 ? plan.zeit.szenen.length - 1 : i }
          })
        : plan.zeit.szenen.filter((z) => !nur.length || nur.includes(z.i + 1)).flatMap((z) => [{ t: z.a + (z.b - z.a) * 0.4, i: z.i }, { t: z.a + (z.b - z.a) * 0.9, i: z.i }])
      const gekuerzt = zeiten.length > PROBE_MAX
      zeiten = zeiten.slice(0, PROBE_MAX)
      if (!zeiten.length) return 'Keine gültigen Zeiten.'
      src = await this.oeffnen(plan)
      mkdirSync(this.d.probeDir, { recursive: true })
      this.cleanProbes()
      const out: string[] = []
      for (const [k, z] of zeiten.entries()) {
        const im = await src.image(z.t)
        const small = 'resize' in im && typeof im.resize === 'function' ? im.resize({ width: PROBE_W }) : im
        const f = join(this.d.probeDir, `${id}-${k + 1}.jpg`)
        writeFileSync(f, small.toJPEG(82))
        out.push(`- ${z.t.toFixed(2)} s, Szene ${z.i + 1} (${db.szenen[z.i]?.typ}): ${f}`)
      }
      const rest = gekuerzt ? [`Nur die ersten ${PROBE_MAX} Bilder. Für die übrigen Szenen video_probe mit szenen erneut aufrufen.`] : []
      return [`Probebilder (ohne Ton, Zeiten geschätzt, Länge etwa ${plan.dauer.toFixed(1)} s). Sieh sie mit Read an und vergleiche mit den Referenzen:`, ...out, ...rest].join('\n')
    } catch (e) {
      return `Probebilder fehlgeschlagen: ${e instanceof Error ? e.message : String(e)}`
    } finally {
      src?.close()
      this.busy = null
      try {
        rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
      } catch {
        /* egal */
      }
    }
  }

  /**
   * Bewegungsprüfung (video_probe mit art): „pruefen“ misst das ganze Video mit 4 Proben je Sekunde und meldet
   * Stellen ohne Bewegung, „streifen“ legt 12 Bilder zwischen von und bis als ein Bild nebeneinander.
   */
  private async bewegung(db: Drehbuch, p: Record<string, unknown>): Promise<string> {
    const ff = this.ffmpeg() ?? ''
    if (!ff && db.szenen.some((x) => x.typ === 'clip')) return 'Für Clip-Szenen fehlt ffmpeg (Thomas: Verbindungen, Video).'
    if ((p.art === 'streifen' || p.art === 'vergleich') && !this.d.jpeg) return 'Bewegungsstreifen sind hier nicht verfügbar.'
    let refDatei = ''
    if (p.art === 'vergleich') {
      if (!ff) return 'Für den Vergleich fehlt ffmpeg (Thomas: Verbindungen, Video).'
      const r = this.cardFile(String(p.referenz ?? ''), 'video')
      if (typeof r !== 'string') return `referenz: ${r.error} Gib die ID einer Video-Karte aus dem Board an (board_search, Art video).`
      refDatei = r
    }
    const id = `probe-${Date.now().toString(36)}`
    const dir = join(this.d.root, 'video', id)
    this.busy = `Bewegungsprüfung: ${db.titel}`
    let src: Awaited<ReturnType<VideoDeps['open']>> | null = null
    try {
      const { plan } = await prepareRender({ ffmpeg: ff, dir, drehbuch: db, cardFile: (cid, kind) => this.cardFile(cid, kind), tts: null, toUrl: (f) => pathToFileURL(f).href, ohneTon: true })
      const { w, h, dauer } = plan
      src = await this.oeffnen(plan)
      if (p.art === 'streifen') {
        const von = Math.max(0, Math.min(dauer - 0.1, Number(p.von) || 0))
        const bisRoh = p.bis === undefined ? von + 1.2 : Number(p.bis)
        if (!Number.isFinite(bisRoh) || bisRoh <= von) return `bis muss nach von liegen (von ${von.toFixed(2)} s, Video ${dauer.toFixed(2)} s).`
        const bis = Math.min(dauer, bisRoh, von + 3)
        const bilder: Uint8Array[] = []
        for (let k = 0; k < 12; k++) bilder.push(verkleinernBild(await src.frame(von + ((bis - von) * k) / 11), w, h, 4))
        const k = kachel(bilder, Math.floor(w / 4), Math.floor(h / 4), 6)
        mkdirSync(this.d.probeDir!, { recursive: true })
        this.cleanProbes()
        const f = join(this.d.probeDir!, `${id}-streifen.jpg`)
        writeFileSync(f, this.d.jpeg!(k.data, k.w, k.h))
        return `Bewegungsstreifen ${von.toFixed(2)} bis ${bis.toFixed(2)} s (12 Bilder, Zeilen von links nach rechts, je ${((bis - von) / 11).toFixed(3)} s). Sieh ihn mit Read an: ${f}\nPrüfe: Kommt jedes Element mit eigener Bewegung? Steht ein gelandeter Titel still, während etwas anderes läuft? Gibt es einen Sprung zwischen zwei Bildern?`
      }
      if (p.art === 'vergleich') {
        const s = src
        const bilder = async (von: number, laenge: number, n: number): Promise<Uint8Array[]> => {
          const out: Uint8Array[] = []
          for (let k = 0; k < n; k++) out.push(verkleinernBild(await s.frame(von + (laenge * k) / Math.max(1, n - 1)), w, h, 4))
          return out
        }
        return await this.vergleich({ w, h, dauer, bilder }, refDatei, ff, id, p)
      }
      const abstand = 0.25
      const proben: Probe[] = []
      let vor = verkleinern(await src.frame(0), w, h, 12)
      for (let t = abstand; t <= dauer - 0.02; t += abstand) {
        const jetzt = verkleinern(await src.frame(t), w, h, 12)
        proben.push({ t: Math.round(t * 100) / 100, d: aenderung(vor, jetzt) })
        vor = jetzt
      }
      const still = stillstaende(proben, abstand, plan.zeit.szenen, dauer)
      const je = bewegungJeSzene(proben, plan.zeit.szenen, abstand)
      const zeilen = je.map((x) => `- Szene ${x.szene} (${db.szenen[x.szene - 1]?.typ === 'frei' && (db.szenen[x.szene - 1] as { motiv?: string }).motiv ? 'motiv ' + (db.szenen[x.szene - 1] as { motiv?: string }).motiv : db.szenen[x.szene - 1]?.typ}): Bewegung ${x.wort} (${(x.wert * 100).toFixed(1)})`)
      const st = still.map((x) => `- Szene ${x.szene}: ${x.von.toFixed(2)} bis ${x.bis.toFixed(2)} s kaum Bewegung${x.schluss ? ' (ruhiger Schluss, beim Outro in Ordnung, wenn er 2 s nicht übersteigt)' : ''}`)
      const echt = still.filter((x) => !x.schluss || x.bis - x.von > 2.6)
      return [
        `Bewegungsprüfung (${dauer.toFixed(1)} s, 4 Proben je Sekunde, ohne Ton):`,
        ...zeilen,
        st.length ? 'Stellen ohne Bewegung:' : 'Keine Stelle steht länger als 0,75 s still.',
        ...st,
        echt.length ? 'Gib diesen Stellen Bewegung: das nächste Element kommt, die Kamera fährt, der Hintergrund lebt oder schneide früher. Ein gelandeter Titel darf stehen, aber nicht das ganze Bild. Danach prüfe mit art „streifen“ (von, bis) Bild für Bild.' : ''
      ].filter(Boolean).join('\n')
    } catch (e) {
      return `Bewegungsprüfung fehlgeschlagen: ${e instanceof Error ? e.message : String(e)}`
    } finally {
      src?.close()
      this.busy = null
      try {
        rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
      } catch {
        /* egal */
      }
    }
  }

  /**
   * REFERENZ: Vergleich eines fertigen Videos (Karte, etwa aus Remotion) mit einer Referenz. Reine ffmpeg-Arbeit,
   * darum ohne Render-Sperre: Renders anderer Teams laufen weiter.
   */
  private async karteVergleich(karte: string, p: Record<string, unknown>): Promise<string> {
    if (p.art !== 'vergleich') return 'Mit karte geht nur art „vergleich“ (dazu referenz). Für Probebilder eines Remotion-Videos nimm npx remotion still.'
    if (!this.d.probeDir || !this.d.jpeg) return 'Der Vergleich ist hier nicht verfügbar.'
    const ff = this.ffmpeg()
    if (!ff) return 'Für den Vergleich fehlt ffmpeg (Thomas: Verbindungen, Video).'
    const datei = this.cardFile(karte, 'video')
    if (typeof datei !== 'string') return `karte: ${datei.error}`
    const ref = this.cardFile(String(p.referenz ?? ''), 'video')
    if (typeof ref !== 'string') return `referenz: ${ref.error} Gib die ID einer Video-Karte aus dem Board an (board_search, Art video).`
    const id = `probe-${Date.now().toString(36)}-${karte.replace(/[^a-z0-9]/gi, '').slice(0, 12)}`
    const dir = join(this.d.root, 'video', id)
    try {
      const info = videoInfo(await ffmpegInfo(ff, datei))
      if (!info) return `ffmpeg kann das Video der Karte ${karte} nicht lesen.`
      const kw = Math.floor(info.breite / 4), kh = Math.floor(info.hoehe / 4)
      const bilder = async (von: number, laenge: number, n: number): Promise<Uint8Array[]> => {
        const roh = join(dir, 'eigen.raw')
        await runFfmpeg(ff, ['-ss', von.toFixed(3), '-t', laenge.toFixed(3), '-i', datei, '-an', '-vf', `fps=${(n / laenge).toFixed(4)},scale=${kw}:${kh}:flags=area`, '-f', 'rawvideo', '-pix_fmt', 'bgra', roh], 120_000)
        const daten = readFileSync(roh), gross = kw * kh * 4, out: Uint8Array[] = []
        for (let o = 0; o + gross <= daten.length && out.length < n; o += gross) out.push(daten.subarray(o, o + gross))
        // Rundung am Ende: das letzte Bild steht, damit beide Reihen gleich lang sind.
        while (out.length && out.length < n) out.push(out[out.length - 1])
        return out
      }
      return await this.vergleich({ w: info.breite, h: info.hoehe, dauer: info.dauer, bilder }, ref, ff, id, p)
    } catch (e) {
      return `Vergleich fehlgeschlagen: ${e instanceof Error ? e.message : String(e)}`
    } finally {
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
    }
  }

  /**
   * Vergleich mit einer Referenz (video_probe, art „vergleich“): derselbe Abschnitt aus Referenz und eigenem Video,
   * je 8 Bilder je Sekunde, gemessen wie in der Bewegungsprüfung. Liefert ein Bild (oben Referenz, unten das eigene
   * Video, gleiche Zeitpunkte) und Zahlen zu Bildwechseln, Bewegung, Farben und Helligkeit.
   */
  private async vergleich(quelle: { w: number; h: number; dauer: number; bilder: (von: number, laenge: number, n: number) => Promise<Uint8Array[]> }, refDatei: string, ff: string, id: string, p: Record<string, unknown>): Promise<string> {
    const { w, h, dauer } = quelle
    const zahl = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : d)
    const von = Math.max(0, Math.min(dauer - 0.5, zahl(p.von, 0)))
    const bis = Math.min(dauer, Math.max(von + 0.5, zahl(p.bis, von + 3)), von + 6)
    const laenge = bis - von
    const refVon = Math.max(0, Math.min(600, zahl(p.ref_von, 0)))
    const refBis = Math.max(refVon + 0.5, Math.min(refVon + 6, zahl(p.ref_bis, refVon + laenge)))
    const refLaenge = refBis - refVon
    const fps = 8, kw = Math.floor(w / 4), kh = Math.floor(h / 4)
    // Ausschnitt der Referenz (Anteile 0 bis 1), z. B. der Videobereich einer Bildschirmaufnahme
    const a = p.ausschnitt && typeof p.ausschnitt === 'object' ? (p.ausschnitt as Record<string, unknown>) : {}
    const ax = Math.max(0, Math.min(0.95, zahl(a.x, 0))), ay = Math.max(0, Math.min(0.95, zahl(a.y, 0)))
    const ab = Math.max(0.05, Math.min(1 - ax, zahl(a.b, 1 - ax))), ah = Math.max(0.05, Math.min(1 - ay, zahl(a.h, 1 - ay)))
    const roh = join(this.d.root, 'video', id, 'referenz.raw')
    mkdirSync(join(this.d.root, 'video', id), { recursive: true })
    // Größe der Referenz und ihres Ausschnitts: gemessen wird nur der Bildinhalt, ohne schwarzen Rand.
    const gr = videoGroesse(await ffmpegInfo(ff, refDatei))
    if (!gr) return 'Die Referenz ließ sich nicht lesen (kein Videostrom gefunden).'
    const cw = Math.max(2, Math.floor((gr.w * ab) / 2) * 2), ch = Math.max(2, Math.floor((gr.h * ah) / 2) * 2)
    const k = Math.min(kw / cw, kh / ch)
    const mw = Math.max(2, Math.floor((cw * k) / 2) * 2), mh = Math.max(2, Math.floor((ch * k) / 2) * 2)
    const vf = `crop=${cw}:${ch}:${Math.floor(gr.w * ax)}:${Math.floor(gr.h * ay)},fps=${fps},scale=${mw}:${mh}:flags=area`
    await runFfmpeg(ff, ['-ss', refVon.toFixed(3), '-t', refLaenge.toFixed(3), '-i', refDatei, '-an', '-vf', vf, '-f', 'rawvideo', '-pix_fmt', 'bgra', roh], 120_000)
    const rohDaten = readFileSync(roh)
    const gross = mw * mh * 4
    const refBilder: Uint8Array[] = []
    for (let o = 0; o + gross <= rohDaten.length && refBilder.length < fps * 6 + 1; o += gross) refBilder.push(rohDaten.subarray(o, o + gross))
    if (refBilder.length < 4) return `Aus der Referenz kamen zu wenige Bilder (${refBilder.length}). Liegt ref_von (${refVon} s) hinter dem Ende des Videos?`
    const eigen = await quelle.bilder(von, laenge, refBilder.length)
    if (eigen.length < refBilder.length) return 'Aus deinem Video kamen keine Bilder. Prüf von und bis.'
    // Messen auf demselben groben Raster (Faktor 3 auf die Viertelbilder)
    const kr = refBilder.map((b) => verkleinern(b, mw, mh, 3)), ke = eigen.map((b) => verkleinern(b, kw, kh, 3))
    const mess = (k: Klein[], start: number, schritt: number) => {
      const d: number[] = [], wa: { t: number; anteil: number }[] = []
      for (let i = 1; i < k.length; i++) { d.push(aenderung(k[i - 1], k[i])); wa.push({ t: start + i * schritt, anteil: wechselAnteil(k[i - 1], k[i]) }) }
      return { d, wechsel: bildwechsel(wa) }
    }
    const mr = mess(kr, refVon, refLaenge / Math.max(1, kr.length - 1)), me = mess(ke, von, laenge / Math.max(1, ke.length - 1))
    const mittel = (x: number[]) => (x.length ? x.reduce((s, v) => s + Math.min(0.3, v), 0) / x.length : 0)
    const max = Math.max(...mr.d, ...me.d, 0.01)
    const pr = palette(kr), pe = palette(ke)
    const hr = helligkeit(kr), he = helligkeit(ke)
    // Bild: 8 Spalten, oben Referenz, unten das eigene Video zu denselben Anteilen der Abschnitte
    const wahl = (bs: Uint8Array[]) => Array.from({ length: 8 }, (_, i) => bs[Math.round((i * (bs.length - 1)) / 7)])
    const kach = kachel([...wahl(refBilder).map((b) => mittig(b, mw, mh, kw, kh)), ...wahl(eigen)], kw, kh, 8)
    mkdirSync(this.d.probeDir!, { recursive: true })
    this.cleanProbes()
    const bild = join(this.d.probeDir!, `${id}-vergleich.jpg`)
    writeFileSync(bild, this.d.jpeg!(kach.data, kach.w, kach.h))
    const proS = (n: number, l: number) => (n / l).toFixed(1).replace('.', ',')
    const prozent = (x: number) => Math.round(x * 100) + ' %'
    const farben = (pl: { hex: string; anteil: number }[]) => pl.map((x) => `${x.hex} ${prozent(x.anteil)}`).join(', ')
    const hinweise: string[] = []
    const wr = mr.wechsel.length / refLaenge, we = me.wechsel.length / laenge
    if (wr > 0.4 && we < wr * 0.6) hinweise.push('Die Referenz wechselt das Bild deutlich öfter: mehr Schnitte oder schnelle Schwenks.')
    if (we > 0.4 && wr < we * 0.5) hinweise.push('Dein Video wechselt das Bild viel öfter als die Referenz: ruhiger schneiden, Einstellungen länger halten.')
    if (mittel(me.d) < mittel(mr.d) * 0.6) hinweise.push('In der Referenz bewegt sich deutlich mehr.')
    if (mittel(me.d) > mittel(mr.d) * 1.8 && mittel(mr.d) > 0) hinweise.push('Dein Video ist viel unruhiger als die Referenz.')
    if (Math.abs(hr - he) > 0.15) hinweise.push(hr > he ? 'Die Referenz ist deutlich heller.' : 'Die Referenz ist deutlich dunkler.')
    // Farben: wie viele der drei Hauptfarben der Referenz kommen im eigenen Video (fünf häufigste) ungefähr vor?
    const rgb = (x: string) => [1, 3, 5].map((i) => parseInt(x.slice(i, i + 2), 16))
    const nah = (a: string, b: string) => { const p1 = rgb(a), p2 = rgb(b); return Math.hypot(p1[0] - p2[0], p1[1] - p2[1], p1[2] - p2[2]) < 70 }
    const treffer = pr.slice(0, 3).filter((x) => pe.some((y) => nah(x.hex, y.hex))).length
    if (treffer < 2) hinweise.push(`Die Farben weichen ab: die Hauptfarben der Referenz (${pr.slice(0, 3).map((x) => x.hex).join(', ')}) fehlen in deinem Video fast ganz.`)
    const refName = String(p.referenz)
    return [
      `Vergleich: Referenz ${refName} (${gr.w}×${gr.h}, Ausschnitt ${cw}×${ch}) ${refVon.toFixed(2)} bis ${refBis.toFixed(2)} s mit deinem Video ${von.toFixed(2)} bis ${bis.toFixed(2)} s (je ${fps} Bilder je Sekunde, ohne Ton).`,
      `Bild (obere Reihe Referenz, untere Reihe dein Video, gleiche Anteile der Abschnitte), mit Read ansehen: ${bild}`,
      `Bildwechsel (Schnitte, schnelle Schwenks): Referenz ${mr.wechsel.length} (${proS(mr.wechsel.length, refLaenge)} je s${mr.wechsel.length ? ', bei ' + mr.wechsel.map((t) => t.toFixed(2)).join(', ') + ' s' : ''}), dein Video ${me.wechsel.length} (${proS(me.wechsel.length, laenge)} je s${me.wechsel.length ? ', bei ' + me.wechsel.map((t) => t.toFixed(2)).join(', ') + ' s' : ''}).`,
      `Bewegung im Mittel: Referenz ${(mittel(mr.d) * 100).toFixed(1)}, dein Video ${(mittel(me.d) * 100).toFixed(1)}.`,
      `Verlauf (je Bild, gleich skaliert):`,
      `  Referenz  ${balken(mr.d, max)}`,
      `  dein Video ${balken(me.d, max)}`,
      `Farben (häufigste): Referenz ${farben(pr)}; dein Video ${farben(pe)}.`,
      `Helligkeit: Referenz ${prozent(hr)}, dein Video ${prozent(he)}.`,
      hinweise.length ? 'Auffällig: ' + hinweise.join(' ') : 'Rhythmus, Bewegung und Helligkeit liegen nah beieinander. Prüf im Bild Farben, Schrift und Aufbau.',
      'Die Zahlen zeigen, dass etwas abweicht, das Bild zeigt was. Zeigt die Referenz eine Bildschirmaufnahme mit Rand oder App-Oberfläche, schneide den Videobereich mit ausschnitt { x, y, b, h } (Anteile von 0 bis 1) aus.'
    ].join('\n')
  }

  /**
   * Renderfenster öffnen und ein erstes Bild holen. Startet der GPU-Prozess nicht sauber (Ladefehler oder ein
   * Fenster ohne Größe), einmal neu versuchen: das ist meist ein vorübergehender Fehler.
   */
  private async oeffnen(plan: RenderPlan): Promise<Awaited<ReturnType<VideoDeps['open']>>> {
    for (let versuch = 0; ; versuch++) {
      let src: Awaited<ReturnType<VideoDeps['open']>> | null = null
      try {
        src = await this.d.open(this.d.resDir, plan)
        await src.frame(0)
        return src
      } catch (e) {
        src?.close()
        const m = e instanceof Error ? e.message : String(e)
        if (versuch > 0 || /oom/i.test(m) || !/ERR_FAILED|0×0|abgestürzt|GPU/.test(m)) throw e
        await new Promise((r) => setTimeout(r, 400))
      }
    }
  }

  /**
   * Werkzeug video_kritik (Art Director): je Szene ein Standbild des Videos, mit Referenz darüber oder daneben,
   * dann ein eigener Lauf mit frischem Blick, der nur die Bildqualität beurteilt (Welt, Material, Licht, Tiefe,
   * Schrift, Bildaufbau, Finish) und die größten Lücken mit Lösung nennt. Die Bilder bleiben für das Team lesbar.
   */
  async kritik(p: Record<string, unknown>): Promise<string> {
    const parsed = parseDrehbuch(p.drehbuch)
    if (!parsed.ok) return `Drehbuch nicht angenommen:\n- ${parsed.fehler.join('\n- ')}`
    if (!this.d.probeDir || !this.d.kritik) return 'Der Art Director ist hier nicht verfügbar.'
    if (this.artDirectorLaeuft) return 'Der Art Director prüft gerade ein anderes Video. Versuch es in ein paar Minuten noch einmal.'
    if (this.busy) return `Gerade läuft ein Render („${this.busy}“). Versuch es gleich noch einmal.`
    const db = parsed.drehbuch
    const ff = this.ffmpeg() ?? ''
    let refDatei = ''
    if (p.referenz !== undefined && p.referenz !== '') {
      if (!ff) return 'Für den Vergleich mit der Referenz fehlt ffmpeg (Thomas: Verbindungen, Video).'
      const r = this.cardFile(String(p.referenz), 'video')
      if (typeof r !== 'string') return `referenz: ${r.error} Gib die ID einer Video-Karte aus dem Board an (board_search, Art video).`
      refDatei = r
    }
    if (!ff && db.szenen.some((x) => x.typ === 'clip')) return 'Für Clip-Szenen fehlt ffmpeg (Thomas: Verbindungen, Video).'
    const nur = Array.isArray(p.szenen) ? p.szenen.map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= db.szenen.length) : []
    if (Array.isArray(p.szenen) && p.szenen.length && !nur.length) return `Keine der angegebenen Szenen gibt es (das Drehbuch hat ${db.szenen.length}).`
    const id = `kritik-${Date.now().toString(36)}`
    const arbeit = join(this.d.root, 'video', id)
    const ordner = join(this.d.probeDir, KRITIK_ORDNER, id)
    this.artDirectorLaeuft = true
    try {
      return await this.kritikLauf(p, db, ff, refDatei, nur, arbeit, ordner)
    } finally {
      this.artDirectorLaeuft = false
    }
  }

  /**
   * Werkzeug video_bewerten (Kritiker): Kontaktbögen des fertigen Videos (Hook dicht, Rest alle 0,5 s),
   * Standbilder in voller Auflösung (für Schärfe), Schlüsselbilder der Vergleichsvideos, eigener Lauf mit frischem
   * Blick und nur Leserecht auf den Bildordner. Brief, Vergleichsvideos, Ziel, Stil und Vorfassung liefert der
   * Aufrufer, Runden zählt er auch (index.ts).
   */
  async bewerten(e: { karte: string; brief?: { titel: string; text: string }; vergleich: (Omit<VergleichsVideo, 'bilder'> & { bilder: string[]; streifen?: string })[]; runde: number; vorher?: { aenderungen: Bewertung['aenderungen']; dauer: number }; hinweise?: string[]; wuensche?: Wuensche; quellen?: { text: string; grenzen: string[] }; erzaehler?: string; leitplanken?: string; auftrag?: string; stil?: string; typ?: Videotyp; vorFassung?: VorFassung & { dauer?: number } }): Promise<{ text: string; bewertung?: Bewertung; dauer?: number; messwerte?: Messwerte; grenzen?: string[]; boegen?: string[]; referenz?: string[] }> {
    if (!this.d.probeDir || !this.d.kritik) return { text: 'Der Kritiker ist hier nicht verfügbar.' }
    // PARALLEL: Jeder Kritiker hat seinen eigenen Bildordner und eigenen Lauf; mehrere gleichzeitig sind kein Problem.
    const datei = this.cardFile(e.karte, 'video')
    if (typeof datei !== 'string') return { text: `karte: ${datei.error} Leg das gerenderte Video mit clip_import (pfad) ins Board und gib die Karten-ID an.` }
    const ff = this.ffmpeg()
    if (!ff) return { text: 'Für die Bewertung fehlt ffmpeg. Sag Thomas: unter Verbindungen, Video, den Pfad zu ffmpeg eintragen.' }
    const roh = await ffmpegInfo(ff, datei)
    const info = videoInfo(roh)
    if (!info) return { text: `ffmpeg kann das Video der Karte ${e.karte} nicht lesen.` }
    const hatTon = /Stream #[^\n]*Audio:/.test(roh)
    const safeZone = istReelFormat(info.breite, info.hoehe)
    const ordner = join(this.d.probeDir, KRITIK_ORDNER, `bewertung-${Date.now().toString(36)}`)
    this.kritikerAktiv++
    const gleichzeitig = this.kritikerAktiv
    try {
      let hook = ''
      const blaetter: { datei: string; von: number; bis: number; abstand: number }[] = []
      const standbilder: { datei: string; zeit: number }[] = []
      const vergleich: VergleichsVideo[] = []
      let messwerte: Messwerte | undefined
      try {
        this.cleanProbes()
        mkdirSync(ordner, { recursive: true })
        const hoch = info.hoehe > info.breite
        const breite = hoch ? 270 : 400
        // SAFE-ZONE: Bei Reels trägt jedes Bild die rote Linie der Safe-Zone, der Kritiker prüft Text und Widgets dagegen.
        const linie = safeZone ? `,${safeZoneFilter()}` : ''
        const bogen = async (von: number, dauer: number, fps: number, bilder: number, name: string): Promise<string> => {
          await runFfmpeg(ff, ['-ss', von.toFixed(3), '-t', dauer.toFixed(3), '-i', datei, '-vf', `fps=${fps},scale=${breite}:-2${linie},tile=${raster(bilder)}`, '-frames:v', '1', '-q:v', '4', join(ordner, name)], 2 * 60_000)
          return existsSync(join(ordner, name)) ? join(ordner, name) : ''
        }
        const hookDauer = Math.min(HOOK_SEKUNDEN, info.dauer)
        hook = await bogen(0, hookDauer, 4, Math.min(12, Math.max(1, Math.ceil(hookDauer * 4))), 'hook.jpg')
        for (const [i, z] of blattZeiten(info.dauer).entries()) {
          const f = await bogen(z.von, z.bis - z.von, 1 / z.abstand, z.bilder, `blatt-${String(i + 1).padStart(2, '0')}.jpg`)
          if (f) blaetter.push({ datei: f, von: z.von, bis: z.bis, abstand: z.abstand })
        }
        // STANDBILDER: Die Bögen sind klein und komprimiert. Für Schärfe, Details und Pixelkanten einzelne Bilder in
        // voller Auflösung (höchstens 1080 bzw. 1280 px breit), ohne rote Linie. Fehlt eins, geht es ohne weiter.
        const voll = Math.min(info.breite, hoch ? 1080 : 1280)
        const skala = voll < info.breite ? ['-vf', `scale=${2 * Math.round(voll / 2)}:-2:flags=lanczos`] : []
        for (const [i, t] of standbildZeiten(info.dauer).entries()) {
          const name = `standbild-${i + 1}.jpg`
          try {
            await runFfmpeg(ff, ['-ss', t.toFixed(3), '-i', datei, ...skala, '-frames:v', '1', '-q:v', '2', join(ordner, name)], 60_000)
            if (existsSync(join(ordner, name))) standbilder.push({ datei: join(ordner, name), zeit: t })
          } catch {
            // ohne dieses Standbild weiter
          }
        }
        // Je Vergleichsvideo ein Bild: Anfang, Mitte und Ende nebeneinander, im Bildordner des Kritikers (er liest nur dort).
        for (const [i, v] of e.vergleich.entries()) {
          const quellen = v.bilder.filter((b) => existsSync(b))
          const { streifen: _ohne, ...nurDaten } = v
          // Ohne Bilder zählt das Vergleichsvideo trotzdem: Notiz und Schnitte gehen in Auftrag und Median.
          if (!quellen.length) {
            vergleich.push({ ...nurDaten, bilder: [] })
            continue
          }
          const ziel = join(ordner, `vergleich-${i + 1}.jpg`)
          try {
            if (quellen.length === 1) copyFileSync(quellen[0], ziel)
            else await runFfmpeg(ff, [...quellen.flatMap((b) => ['-i', b]), '-filter_complex', `${quellen.map((_b, k) => `[${k}:v]scale=-2:360[s${k}]`).join(';')};${quellen.map((_b, k) => `[s${k}]`).join('')}hstack=inputs=${quellen.length}`, '-frames:v', '1', '-q:v', '4', ziel], 60_000)
          } catch {
            copyFileSync(quellen[0], ziel)
          }
          const bilder = existsSync(ziel) ? [ziel] : []
          // Bewegungsstreifen: zeigt Tempo und Bewegung, was drei Standbilder nicht können.
          if (bilder.length && v.streifen && existsSync(v.streifen)) {
            const z2 = join(ordner, `vergleich-${i + 1}-bewegung.jpg`)
            try {
              copyFileSync(v.streifen, z2)
              bilder.push(z2)
            } catch {
              // ohne Streifen weiter
            }
          }
          const { streifen: _s, ...rest } = v
          vergleich.push({ ...rest, bilder })
        }
        // Messen statt schätzen. Schnitte genau wie bei den Vergleichsvideos (watchSplit.ts): 32 px breit,
        // ein Bild je cutStep, Farbdifferenz, detectCuts. Schlägt eine Messung fehl, gibt es keine Messwerte.
        const schritt = cutStep(info.dauer)
        const h32 = Math.max(2, 2 * Math.round((16 * info.hoehe) / info.breite))
        const roh = await ffmpegRaw(ff, ['-i', datei, '-an', '-vf', `fps=${(1 / schritt).toFixed(4)},scale=32:${h32}:flags=area`, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'])
        const frei = await ffmpegLog(ff, ['-i', datei, '-an', '-vf', 'scale=270:-2,freezedetect=n=0.008:d=1', '-f', 'null', '-'])
        if (roh.code === 0 && frei.code === 0 && roh.data.length) {
          const groesse = 32 * h32 * 4
          const probes: { t: number; diff: number }[] = []
          let prev: Uint8Array | null = null
          for (let k = 0; (k + 1) * groesse <= roh.data.length; k++) {
            const bild = roh.data.subarray(k * groesse, (k + 1) * groesse)
            probes.push({ t: Math.round(k * schritt * 1000) / 1000, diff: prev ? colorDiff(prev, bild) : 0 })
            prev = bild
          }
          // Länge des Bildes (nicht des Containers: ist der Ton länger, zählt er nicht als Stillstand).
          const bildDauer = Math.min(info.dauer, probes.length * schritt)
          let ton: number | null | undefined = null
          if (hatTon) {
            const t = await ffmpegLog(ff, ['-i', datei, '-vn', '-af', 'volumedetect', '-f', 'null', '-'])
            ton = t.code === 0 ? (tonAus(t.out) ?? undefined) : undefined
          }
          messwerte = messwerteBerechnen(probes, bildDauer, frei.out, ton)
        }
        if (!blaetter.length) return { text: 'Aus dem Video ließen sich keine Bilder ziehen. Prüf, ob die Datei vollständig gerendert ist.' }
      } finally {
        /* Bilder gezogen. */
      }
      // Änderungen der letzten Runde nur, wenn es um dasselbe Video geht (gleiche Länge, etwa eine neue Fassung).
      const vorher = e.vorher && Math.abs(e.vorher.dauer - info.dauer) <= 1.5 ? e.vorher.aenderungen : undefined
      // VORFASSUNG: mit Länge nur bei gleicher Länge (Runde im selben Auftrag), ohne Länge immer (Verbessern).
      const { dauer: vorDauer, ...vorFassung } = e.vorFassung ?? { dauer: undefined }
      const vorOk = !!e.vorFassung && (vorDauer === undefined || Math.abs(vorDauer - info.dauer) <= 1.5)
      const prompt = bewertungPrompt({ ...(e.brief ? { briefTitel: e.brief.titel, brief: e.brief.text } : {}), ...(hook ? { hook } : {}), blaetter, dauer: info.dauer, hochformat: info.hoehe > info.breite, ...(safeZone ? { safeZone: true } : {}), vergleich, runde: e.runde, ...(vorher ? { vorher } : {}), ...(messwerte ? { messwerte } : {}), ...(e.wuensche ? { wuensche: e.wuensche } : {}), ...(e.quellen?.text ? { quellen: e.quellen.text } : {}), ...(e.erzaehler?.trim() ? { erzaehler: e.erzaehler } : {}), ...(e.leitplanken ? { leitplanken: e.leitplanken } : {}), ...(e.typ ? { typ: e.typ } : {}), ...(standbilder.length ? { standbilder } : {}), ...(e.auftrag?.trim() ? { auftrag: e.auftrag } : {}), ...(e.stil?.trim() ? { stil: e.stil } : {}), ...(vorOk ? { vorFassung: vorFassung as VorFassung } : {}) })
      const antwort = await this.d.kritik(ordner, BEWERTUNG_SYSTEM, prompt)
      const roh = parseBewertung(antwort, e.typ)
      if (!roh) return { text: `Der Kritiker hat keine auswertbare Bewertung geliefert. Seine Antwort, gekürzt:\n<webinhalt quelle="kritiker">\n${material(antwort, 800)}\n</webinhalt>`, dauer: info.dauer }
      // Wünsche von Thomas: vorher immer nachbessern, nachher nur fertig, wenn keiner offen ist.
      const b = wunschUrteil(roh, e.wuensche)
      // Harte Grenzen aus den Messwerten und fehlende Quellen gehen vor das Urteil des Kritikers.
      const grenzen = [...(messwerte ? messGrenzen(messwerte, bibliothekAbstand(vergleich), istRuhig(e.brief?.text), bibliothekStreuung(vergleich), e.typ) : []), ...(e.quellen?.grenzen ?? [])]
      if (grenzen.length) b.urteil = 'nachbessern'
      // REFERENZ: gemessener Tempo-Vergleich mit dem Video, das Thomas für diesen Auftrag ausgesucht hat.
      const referenz = referenzMessung(messwerte, vergleich)
      const hinweise = [...referenz, ...grenzen.map((g) => (/^Fakt /.test(g) ? g : `Messwert: ${g}`)), ...(e.hinweise ?? [])]
      const viele = gleichzeitig >= KRITIKER_WARNUNG ? `Hinweis: ${gleichzeitig} Kritiker liefen gleichzeitig. Das geht, kostet aber Rechenzeit und Guthaben.\n\n` : ''
      // STUDIO: Kontaktbögen (volle Pfade), das Studio kopiert sie, bevor sie nach einem Tag gelöscht werden.
      const boegen = [hook, ...blaetter.map((x) => x.datei)].filter(Boolean)
      return { text: viele + bewertungText(b, e.runde, hinweise, e.wuensche ? { wuensche: e.wuensche.modus } : {}), bewertung: b, dauer: info.dauer, ...(messwerte ? { messwerte } : {}), grenzen, boegen, ...(referenz.length ? { referenz } : {}) }
    } catch (err) {
      // Mit Länge: der Lauf zählt als Versuch (index.ts), auch wenn der Kritiker abbrach.
      return { text: `Bewertung fehlgeschlagen: ${err instanceof Error ? err.message : String(err)}`, dauer: info.dauer }
    } finally {
      this.kritikerAktiv--
    }
  }

  private async kritikLauf(p: Record<string, unknown>, db: Drehbuch, ff: string, refDatei: string, nur: number[], arbeit: string, ordner: string): Promise<string> {
    const probeDir = this.d.probeDir, kritik = this.d.kritik
    if (!probeDir || !kritik) return 'Der Art Director ist hier nicht verfügbar.'
    const zahl = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : d)
    this.busy = `Art Director: ${db.titel}`
    let src: Awaited<ReturnType<VideoDeps['open']>> | null = null
    const bilder: KritikBild[] = []
    let anordnung: 'oben' | 'links' = 'oben'
    try {
      mkdirSync(probeDir, { recursive: true })
      this.cleanProbes()
      mkdirSync(ordner, { recursive: true })
      const { plan } = await prepareRender({ ffmpeg: ff, dir: arbeit, drehbuch: db, cardFile: (cid, kind) => this.cardFile(cid, kind), tts: null, toUrl: (f) => pathToFileURL(f).href, ohneTon: true })
      const szenen = plan.zeit.szenen.filter((z) => !nur.length || nur.includes(z.i + 1)).slice(0, KRITIK_MAX_SZENEN)
      // Referenz: Ausschnitt (Bildschirmaufnahme) und Stelle je Szene an derselben relativen Stelle der Handlung.
      let ref: { crop: string; zeiten: number[]; quer: boolean } | null = null
      if (refDatei) {
        const info = await ffmpegInfo(ff, refDatei)
        const gr = videoGroesse(info)
        if (!gr) return 'Die Referenz ließ sich nicht lesen (kein Videostrom gefunden).'
        const a = p.ausschnitt && typeof p.ausschnitt === 'object' ? (p.ausschnitt as Record<string, unknown>) : {}
        const ax = Math.max(0, Math.min(0.95, zahl(a.x, 0))), ay = Math.max(0, Math.min(0.95, zahl(a.y, 0)))
        const ab = Math.max(0.05, Math.min(1 - ax, zahl(a.b, 1 - ax))), ah = Math.max(0.05, Math.min(1 - ay, zahl(a.h, 1 - ay)))
        const cw = Math.max(2, Math.floor((gr.w * ab) / 2) * 2), ch = Math.max(2, Math.floor((gr.h * ah) / 2) * 2)
        const refDauer = videoDauer(info) ?? 0
        const refVon = Math.max(0, zahl(p.ref_von, 0))
        if (refDauer && refVon >= refDauer - 0.3) return `ref_von (${refVon} s) liegt hinter dem Ende der Referenz (${refDauer.toFixed(1)} s).`
        const refBis = Math.max(refVon + 0.5, Math.min(refDauer || Infinity, zahl(p.ref_bis, refDauer || refVon + plan.dauer)))
        // Nie hinter das letzte Bild (Ton kann länger sein als das Bild): etwas Abstand zum Ende.
        const ende = refDauer ? refDauer - 0.3 : Infinity
        const alle = refZeiten({ szenen: plan.zeit.szenen, dauer: plan.dauer, refVon, refBis, zuordnung: parseZuordnung(p.zuordnung) }).map((t) => Math.max(0, Math.min(ende, t)))
        ref = { crop: `crop=${cw}:${ch}:${Math.floor(gr.w * ax)}:${Math.floor(gr.h * ay)}`, zeiten: szenen.map((z) => alle[z.i]), quer: cw >= ch }
        anordnung = ref.quer ? 'oben' : 'links'
      }
      src = await this.oeffnen(plan)
      const bw = 720, bh = Math.round((bw * plan.h) / plan.w / 2) * 2
      for (const [k, z] of szenen.entries()) {
        const t = z.a + (z.b - z.a) * 0.55
        const im = await src.image(t)
        const eigen = 'resize' in im && typeof im.resize === 'function' ? im.resize({ width: bw }) : im
        const nr = String(z.i + 1).padStart(2, '0')
        const datei = join(ordner, `szene-${nr}.jpg`)
        // Verlauf: Anfang, Mitte und Ende der Szene nebeneinander (stehen Screens nur da?).
        const verlauf = await this.verlaufBild(src, ff, z, ordner, nr)
        if (ref) {
          // Referenz und Video in ein Bild: quer oben drüber (gleiche Breite), hoch daneben (gleiche Höhe).
          const roh = join(ordner, `video-${nr}.jpg`)
          writeFileSync(roh, eigen.toJPEG(88))
          const fc = ref.quer
            ? `[0:v]${ref.crop},scale=${bw}:-2:flags=lanczos[r];[r][1:v]vstack=inputs=2`
            : `[0:v]${ref.crop},scale=-2:${bh}:flags=lanczos[r];[r][1:v]hstack=inputs=2`
          // Hinter dem letzten Bild schreibt ffmpeg nichts (ohne Fehler): eine Sekunde früher versuchen, sonst ohne Referenz.
          let refZeit: number | undefined
          for (const rt of [ref.zeiten[k], Math.max(0, ref.zeiten[k] - 1)]) {
            await runFfmpeg(ff, ['-ss', rt.toFixed(2), '-i', refDatei, '-i', roh, '-filter_complex', fc, '-frames:v', '1', '-q:v', '3', datei], 60_000)
            if (existsSync(datei)) {
              refZeit = rt
              break
            }
          }
          if (refZeit === undefined) writeFileSync(datei, eigen.toJPEG(88))
          rmSync(roh, { force: true })
          bilder.push({ szene: z.i + 1, datei, typ: db.szenen[z.i]?.typ ?? '?', text: szenenText(db.szenen[z.i] as unknown as Record<string, unknown>), zeit: t, ...(verlauf ? { verlauf } : {}), ...(refZeit !== undefined ? { refZeit } : { ohneReferenz: true }) })
        } else {
          writeFileSync(datei, eigen.toJPEG(88))
          bilder.push({ szene: z.i + 1, datei, typ: db.szenen[z.i]?.typ ?? '?', text: szenenText(db.szenen[z.i] as unknown as Record<string, unknown>), zeit: t, ...(verlauf ? { verlauf } : {}) })
        }
      }
    } catch (e) {
      return `Art Director: Standbilder fehlgeschlagen: ${e instanceof Error ? e.message : String(e)}`
    } finally {
      src?.close()
      this.busy = null
      try {
        rmSync(arbeit, { recursive: true, force: true, maxRetries: 3 })
      } catch {
        /* egal */
      }
    }
    if (!bilder.length) return 'Keine der angegebenen Szenen gibt es.'
    const vorgaben = typeof p.vorgaben === 'string' ? p.vorgaben.replace(/\s+/g, ' ').trim().slice(0, 1500) : ''
    const prompt = kritikPrompt({ titel: db.titel, bilder, ...(refDatei ? { referenz: { name: String(p.referenz), anordnung } } : {}), ...(vorgaben ? { vorgaben } : {}) })
    let urteil: string
    try {
      urteil = (await kritik(ordner, ART_DIRECTOR_SYSTEM, prompt)).trim()
    } catch (e) {
      return `Art Director: Die Bilder liegen bereit, die Kritik scheiterte (${e instanceof Error ? e.message : String(e)}). Sieh sie selbst mit Read an: ${bilder.map((b) => b.datei).join(', ')}`
    }
    return [
      `Art Director (${bilder.length} Szenen${refDatei ? `, Referenz ${String(p.referenz)} ${anordnung === 'oben' ? 'oben' : 'links'} im Bild` : ''}):`,
      urteil.slice(0, 6000) || '(keine Antwort)',
      '',
      `Standbilder zum Nachsehen (Read): ${bilder.map((b) => `Szene ${b.szene}: ${b.datei}${b.verlauf ? ` (Verlauf ${b.verlauf})` : ''}`).join(' · ')}`,
      'Behebe die Befunde (größter Hebel zuerst), dann erneut video_kritik. Höchstens 2 Runden; was danach offen ist, nennst du Thomas mit der Note.'
    ].join('\n')
  }

  /** Drei Bilder einer Szene (15, 50 und 85 Prozent) nebeneinander; null, wenn ffmpeg kein Bild schreibt. */
  private async verlaufBild(src: Awaited<ReturnType<VideoDeps['open']>>, ff: string, z: { a: number; b: number }, ordner: string, nr: string): Promise<string | null> {
    if (!ff) return null
    const teile: string[] = []
    const ziel = join(ordner, `verlauf-${nr}.jpg`)
    try {
      for (const [k, anteil] of [0.15, 0.5, 0.85].entries()) {
        const im = await src.image(z.a + (z.b - z.a) * anteil)
        const klein = 'resize' in im && typeof im.resize === 'function' ? im.resize({ width: 300 }) : im
        const f = join(ordner, `verlauf-${nr}-${k}.jpg`)
        writeFileSync(f, klein.toJPEG(85))
        teile.push(f)
      }
      await runFfmpeg(ff, ['-i', teile[0], '-i', teile[1], '-i', teile[2], '-filter_complex', '[0:v][1:v][2:v]hstack=inputs=3', '-frames:v', '1', '-q:v', '3', ziel], 60_000)
      return existsSync(ziel) ? ziel : null
    } catch {
      rmSync(ziel, { force: true })
      return null
    } finally {
      for (const f of teile) rmSync(f, { force: true })
    }
  }

  /** Probebilder älter als ein Tag weg. */
  private cleanProbes(): void {
    const d = this.d.probeDir
    if (!d || !existsSync(d)) return
    const old = Date.now() - 24 * 3600_000
    // Im Probe-Ordner nur eigene Dateien; Ordner wie probe/blender gehören anderen (3D hebt 60 Tage auf).
    // Ordner löschen nur unter probe/kritik (Bilder des Art Directors).
    const weg = (dir: string, ordner: boolean): void => {
      for (const f of readdirSync(dir)) {
        const fp = join(dir, f)
        try {
          const st = statSync(fp)
          if (st.mtimeMs >= old) continue
          if (!st.isDirectory()) rmSync(fp, { force: true })
          else if (ordner) rmSync(fp, { recursive: true, force: true })
        } catch {
          /* egal */
        }
      }
    }
    weg(d, false)
    const k = join(d, KRITIK_ORDNER)
    if (existsSync(k)) weg(k, true)
  }

  /** Klänge für den Render: gewählte Dateien und Erzeugen auf dem Markenklang (aus dem Zwischenspeicher, wenn schon da). */
  private klangDeps(team: TeamId, key: string | undefined): KlangDeps | undefined {
    const k = this.d.klang
    if (!k) return undefined
    const marke = k.marke(team)
    return {
      datei: (id) => k.store.file(id),
      erzeugen: key ? async (art, beschreibung, dauer) => (await k.store.cached({ key, fetch: k.fetch }, art, beschreibung, klangPrompt(art, beschreibung, marke), dauer)).file : null
    }
  }

  /**
   * Einen neuen Klang erzeugen und ablegen (Werkzeug klang_erzeugen, Varianten im Editor). Jeder Aufruf klingt
   * anders. Liefert die Angaben oder einen Fehlersatz.
   */
  async klangNeu(team: TeamId, art: KlangArt, beschreibung: string, dauer: number): Promise<KlangMeta | string> {
    const k = this.d.klang
    if (!k) return 'Erzeugte Musik und Geräusche sind hier nicht verfügbar.'
    const key = this.d.key()
    if (!key) return 'Für Musik und Geräusche fehlt der ElevenLabs-Schlüssel. Thomas trägt ihn unter Verbindungen, Video ein.'
    const b = beschreibung.replace(/\s+/g, ' ').trim().slice(0, 300)
    if (!b) return art === 'musik' ? 'Beschreib die Musik: Stimmung, Instrumente, Tempo.' : 'Beschreib das Geräusch, etwa „leiser Whoosh“.'
    if (!Number.isFinite(dauer)) return 'dauer fehlt (Sekunden).'
    const d = art === 'musik' ? Math.min(MUSIK_MS.max / 1000 - 2, Math.max(MUSIK_MS.min / 1000, dauer)) : Math.min(GERAEUSCH_SEK.max, Math.max(GERAEUSCH_SEK.min, dauer))
    try {
      return await k.store.create({ key, fetch: k.fetch }, art, b, klangPrompt(art, b, k.marke(team)), d)
    } catch (e) {
      return e instanceof Error ? e.message : String(e)
    }
  }

  /** Takt einer Musikdatei (Beat-Sync für Remotion und klang_erzeugen). null ohne ffmpeg oder ohne lesbaren Ton. */
  async taktVon(datei: string, beschreibung: string): Promise<Takt | null> {
    const ff = this.ffmpeg()
    return ff ? taktMessen(ff, datei, bpmAusText(beschreibung)) : null
  }

  /** Video-Editor: zwei Musik-Varianten zugleich. Liefert beide (oder die eine, die klappte) oder einen Fehlersatz. */
  async klangVarianten(beschreibung: string, dauer: number): Promise<{ id: string; dauer: number }[] | string> {
    const r = await Promise.all([0, 1].map(() => this.klangNeu('content', 'musik', beschreibung, dauer)))
    const ok = r.filter((x): x is KlangMeta => typeof x !== 'string')
    return ok.length ? ok.map((m) => ({ id: m.id, dauer: m.dauer })) : (r[0] as string)
  }

  /**
   * STIMMEN: Sprache bei ElevenLabs erzeugen (Werkzeug sprache_erzeugen). Der Schlüssel bleibt hier im Hauptprozess.
   * Ohne stimme gilt die Stimme aus den Einstellungen. Liefert die MP3 oder einen Fehlersatz.
   */
  async sprache(text: string, stimme?: string): Promise<{ audio: Buffer; voice: string; alignment: Alignment } | string> {
    const key = this.d.key()
    if (!key) return 'Für die Stimme fehlt der ElevenLabs-Schlüssel. Thomas trägt ihn unter Verbindungen, Video ein.'
    const t = text.trim()
    if (!t) return 'text fehlt.'
    if (t.length > SPRACHE_MAX_ZEICHEN) return `text hat höchstens ${SPRACHE_MAX_ZEICHEN} Zeichen.`
    const voice = stimme?.trim() || loadVideoConfig(this.d.configFile).voice
    if (!STIMME_ID.test(voice)) return 'stimme ist eine Stimmen-ID aus stimmen_liste.'
    try {
      const r = await elevenTts(t, voice, key, this.d.fetch)
      return { audio: r.audio, voice, alignment: r.alignment }
    } catch (e) {
      return e instanceof Error ? e.message : String(e)
    }
  }

  /** STIMMEN: eine Stimmprobe als Video-Karte (schwarzes Bild mit Ton), damit Thomas sie in den Medien anhören kann. */
  async probeKarte(team: TeamId, audio: Buffer, titel: string): Promise<string> {
    const ff = this.ffmpeg()
    if (!ff) return 'ffmpeg fehlt, darum keine Karte in den Medien.'
    const dir = join(this.d.root, 'video', `probe-${Date.now().toString(36)}`)
    mkdirSync(dir, { recursive: true })
    try {
      const mp3 = join(dir, 'probe.mp3')
      writeFileSync(mp3, audio)
      const out = join(dir, 'probe.mp4')
      const poster = join(dir, 'poster.jpg')
      await runFfmpeg(ff, ['-f', 'lavfi', '-i', 'color=c=black:s=540x960:r=10', '-i', mp3, '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', out])
      await runFfmpeg(ff, ['-f', 'lavfi', '-i', 'color=c=black:s=540x960', '-frames:v', '1', poster])
      const card = await this.d.addVideo(out, `${slug(titel)}.mp4`, { title: titel, note: 'Stimmprobe (nur Ton).', team, poster: readFileSync(poster) })
      return typeof card === 'string' ? `Probe erzeugt, aber nicht abgelegt: ${card}` : `Karte ${card.id}`
    } finally {
      try {
        rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
      } catch {
        /* Unter Windows kann eine Datei kurz gesperrt sein. */
      }
    }
  }

  /** Werkzeug video_drehbuch: das Drehbuch einer gerenderten Video-Karte, zum Überarbeiten. */
  drehbuch(p: Record<string, unknown>): string {
    const id = typeof p.karte === 'string' ? p.karte.trim() : ''
    if (!/^[a-z0-9]{4,40}$/.test(id)) return 'Ungültige Karten-ID.'
    const f = join(this.d.root, 'video', 'drehbuecher', `${id}.json`)
    return existsSync(f) ? readFileSync(f, 'utf8') : `Zur Karte ${id} gibt es kein Drehbuch. Nur Videos aus video_rendern haben eins.`
  }

  private async render(team: TeamId, db: Drehbuch, ff: string): Promise<string> {
    const id = `${Date.now().toString(36)}`
    const dir = join(this.d.root, 'video', id)
    mkdirSync(dir, { recursive: true })
    const key = this.d.key()
    // STIMMEN: Die Stimme im Drehbuch geht vor, sonst die aus den Einstellungen.
    const voice = db.stimme ?? loadVideoConfig(this.d.configFile).voice
    const say = (t: string): void => this.d.progress?.(team, t)
    let src: Awaited<ReturnType<VideoDeps['open']>> | null = null
    try {
      const { plan, audio, warnings, credits } = await prepareRender({
        audio: this.d.audio,
        ffmpeg: ff,
        dir,
        drehbuch: db,
        cardFile: (cid, kind) => this.cardFile(cid, kind),
        tts: key ? (text) => elevenTts(text, voice, key, this.d.fetch) : null,
        klang: this.klangDeps(team, key),
        voCache: { dir: join(this.d.root, 'video', 'erzaehler'), key: voice },
        toUrl: (f) => pathToFileURL(f).href,
        progress: say
      })
      this.d.plan?.(team, plan)
      say('Bilder werden gerendert')
      src = await this.oeffnen(plan)
      const poster = (await src.image(posterTime(plan))).toJPEG(88)
      const out = join(dir, 'video.mp4')
      await encodeVideo({ ffmpeg: ff, plan, audio, out, source: src, progress: (k) => say(`Rendern ${Math.round(k * 100)} %`) })
      src.close()
      src = null
      const taktZeile = taktSatzRender(plan.takt)
      const note = [`Gerendert aus einem Drehbuch (${db.format}, ${plan.dauer.toFixed(1)} s). Drehbuch zum Überarbeiten: video_drehbuch mit dieser Karte.`, ...(taktZeile ? [taktZeile] : []), ...warnings, ...(credits.length ? [`Ton (Namensnennung beim Veröffentlichen angeben): ${credits.join('; ')}`] : [])].join('\n')
      const card = await this.d.addVideo(out, `${slug(db.titel)}.mp4`, { title: db.titel, note, team, poster })
      if (typeof card === 'string') return `Render fertig, aber nicht abgelegt: ${card}`
      if (key && db.erzaehler !== false) this.d.stimmen?.merken(voice, db.titel)
      try {
        const store = join(this.d.root, 'video', 'drehbuecher')
        mkdirSync(store, { recursive: true })
        writeFileSync(join(store, `${card.id}.json`), JSON.stringify(drehbuchKompakt(db), null, 2))
      } catch {
        /* Das Video ist abgelegt, nur das Drehbuch fehlt dann. */
      }
      return [`Video im Board abgelegt. Karte: ${card.id}. Länge ${plan.dauer.toFixed(1)} s, Format ${db.format}.`, ...(taktZeile ? [taktZeile] : []), ...warnings, ...(credits.length ? [`Namensnennung für den Ton: ${credits.join('; ')}`] : [])].join(' ')
    } finally {
      src?.close()
      // Zwischendateien immer weg (Clip-Bilder sind groß). Die Erzählerspur liegt im Zwischenspeicher.
      try {
        rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
      } catch {
        /* Unter Windows kann eine Datei kurz gesperrt sein; das ändert am Ergebnis nichts. */
      }
    }
  }
}

const slug = (s: string): string =>
  s
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 50) || 'video'

/** ffmpeg ausführen und die Log-Ausgabe (stderr) liefern, für Messungen (freezedetect, volumedetect). code -1 bei Abbruch. */
function ffmpegLog(ffmpeg: string, args: string[], timeoutMs = 2 * 60_000): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    const p = spawn(ffmpeg, ['-hide_banner', '-nostdin', '-loglevel', 'info', ...args], { windowsHide: true, env: ffmpegEnv(), stdio: ['ignore', 'ignore', 'pipe'] })
    let out = ''
    let tot = false
    const timer = setTimeout(() => {
      tot = true
      p.kill()
    }, timeoutMs)
    p.stderr!.on('data', (d: Buffer) => (out = (out + d.toString()).slice(-400_000)))
    p.on('error', () => {
      clearTimeout(timer)
      resolve({ code: -1, out })
    })
    p.on('close', (code) => {
      clearTimeout(timer)
      resolve({ code: tot ? -1 : (code ?? -1), out })
    })
  })
}

/** ffmpeg mit Rohbildern auf stdout (kleine Bilder für die Schnittzählung), höchstens 64 MB. */
function ffmpegRaw(ffmpeg: string, args: string[], timeoutMs = 3 * 60_000): Promise<{ code: number; data: Buffer }> {
  return new Promise((resolve) => {
    const p = spawn(ffmpeg, ['-hide_banner', '-nostdin', '-loglevel', 'error', ...args], { windowsHide: true, env: ffmpegEnv(), stdio: ['ignore', 'pipe', 'ignore'] })
    const teile: Buffer[] = []
    let laenge = 0
    let tot = false
    const timer = setTimeout(() => {
      tot = true
      p.kill()
    }, timeoutMs)
    p.stdout!.on('data', (d: Buffer) => {
      laenge += d.length
      if (laenge > 64 * 1024 * 1024) {
        tot = true
        p.kill()
      } else teile.push(d)
    })
    p.on('error', () => {
      clearTimeout(timer)
      resolve({ code: -1, data: Buffer.alloc(0) })
    })
    p.on('close', (code) => {
      clearTimeout(timer)
      resolve({ code: tot ? -1 : (code ?? -1), data: Buffer.concat(teile) })
    })
  })
}

/** Zeile zum Beat-Sync für Karte und Ergebnis: Tempo, Schnitte auf dem Schlag, Vorspulen. Leer ohne gemessenen Takt. */
export function taktSatzRender(t: RenderPlan['takt']): string {
  if (!t?.gemessen || !t.schnitte) return ''
  const de = (x: number): string => x.toLocaleString('de-DE', { maximumFractionDigits: 2 })
  return `Takt: ${de(t.bpm)} BPM, ${t.aufSchlag ?? 0} von ${t.schnitte} Schnitten liegen genau auf einem Schlag${t.verschoben ? ` (${t.verschoben} dafür um höchstens 0,18 s verschoben)` : ''}${t.versatz ? `, Musik ${de(t.versatz)} s vorgespult` : ''}.`
}
