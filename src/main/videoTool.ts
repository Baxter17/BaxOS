import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { MODELL_MAX_BYTES, drehbuchKompakt, parseDrehbuch, type Drehbuch } from '../shared/video'
import type { Card, TeamId } from '../shared/types'
import type { VideoStatus } from '../shared/uiTypes'
import { isObject, readJson, writeJson } from './store'
import { DEFAULT_VOICE, elevenTts, encodeVideo, findFfmpeg, posterTime, prepareRender, runFfmpeg, ffmpegInfo, type FrameSource, type RenderPlan } from './video'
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
  /** Openverse-Stück laden (VIDEO + OPENVERSE). */
  audio?: (id: string) => Promise<{ file: string; credit: string }>
  open: (resDir: string, plan: RenderPlan) => Promise<FrameSource & { image(t: number): Promise<{ toJPEG(q: number): Buffer; resize?(o: { width: number }): { toJPEG(q: number): Buffer } }> }>
  addVideo: (file: string, name: string, opts: { title: string; note: string; team: TeamId; poster: Buffer }) => Promise<Card | string>
  progress?: (team: TeamId, text: string) => void
  /** Ablage der Probebilder, die die Agents mit Read ansehen dürfen (im Board-Asset-Ordner). */
  probeDir?: string
  /** BGRA-Bild als JPEG (für Bewegungsstreifen). */
  jpeg?: (bgra: Uint8Array, w: number, h: number) => Buffer
}

/** Höchstens so viele Probebilder je Aufruf; Breite der Probebilder in Pixeln. */
export const PROBE_MAX = 12
const PROBE_W = 540

export class VideoRenderer {
  private busy: string | null = null

  constructor(private readonly d: VideoDeps) {}

  ffmpeg(): string | null {
    const cfg = loadVideoConfig(this.d.configFile)
    return findFfmpeg({ home: this.d.home, configured: cfg.ffmpeg, path: process.env.PATH ?? process.env.Path ?? '' })
  }

  status(): VideoStatus {
    const cfg = loadVideoConfig(this.d.configFile)
    return { ffmpeg: this.ffmpeg(), key: !!this.d.key(), voice: cfg.voice, configuredFfmpeg: cfg.ffmpeg, busy: this.busy }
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
      return await this.render(team, parsed.drehbuch, ff)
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
      if (p.art === 'vergleich') return await this.vergleich(src, plan, db, refDatei, ff, id, p)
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
   * Vergleich mit einer Referenz (video_probe, art „vergleich“): derselbe Abschnitt aus Referenz und eigenem Video,
   * je 8 Bilder je Sekunde, gemessen wie in der Bewegungsprüfung. Liefert ein Bild (oben Referenz, unten das eigene
   * Video, gleiche Zeitpunkte) und Zahlen zu Bildwechseln, Bewegung, Farben und Helligkeit.
   */
  private async vergleich(src: Awaited<ReturnType<VideoDeps['open']>>, plan: RenderPlan, db: Drehbuch, refDatei: string, ff: string, id: string, p: Record<string, unknown>): Promise<string> {
    const { w, h, dauer } = plan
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
    const eigen: Uint8Array[] = []
    for (let k = 0; k < refBilder.length; k++) eigen.push(verkleinernBild(await src.frame(von + (laenge * k) / Math.max(1, refBilder.length - 1)), w, h, 4))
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

  /** Probebilder älter als ein Tag weg. */
  private cleanProbes(): void {
    const d = this.d.probeDir
    if (!d || !existsSync(d)) return
    const old = Date.now() - 24 * 3600_000
    for (const f of readdirSync(d)) {
      const fp = join(d, f)
      try {
        if (statSync(fp).mtimeMs < old) rmSync(fp, { force: true })
      } catch {
        /* egal */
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
    const voice = loadVideoConfig(this.d.configFile).voice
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
        voCache: { dir: join(this.d.root, 'video', 'erzaehler'), key: voice },
        toUrl: (f) => pathToFileURL(f).href,
        progress: say
      })
      say('Bilder werden gerendert')
      src = await this.oeffnen(plan)
      const poster = (await src.image(posterTime(plan))).toJPEG(88)
      const out = join(dir, 'video.mp4')
      await encodeVideo({ ffmpeg: ff, plan, audio, out, source: src, progress: (k) => say(`Rendern ${Math.round(k * 100)} %`) })
      src.close()
      src = null
      const note = [`Gerendert aus einem Drehbuch (${db.format}, ${plan.dauer.toFixed(1)} s). Drehbuch zum Überarbeiten: video_drehbuch mit dieser Karte.`, ...warnings, ...(credits.length ? [`Ton (Namensnennung beim Veröffentlichen angeben): ${credits.join('; ')}`] : [])].join('\n')
      const card = await this.d.addVideo(out, `${slug(db.titel)}.mp4`, { title: db.titel, note, team, poster })
      if (typeof card === 'string') return `Render fertig, aber nicht abgelegt: ${card}`
      try {
        const store = join(this.d.root, 'video', 'drehbuecher')
        mkdirSync(store, { recursive: true })
        writeFileSync(join(store, `${card.id}.json`), JSON.stringify(drehbuchKompakt(db), null, 2))
      } catch {
        /* Das Video ist abgelegt, nur das Drehbuch fehlt dann. */
      }
      return [`Video im Board abgelegt. Karte: ${card.id}. Länge ${plan.dauer.toFixed(1)} s, Format ${db.format}.`, ...warnings, ...(credits.length ? [`Namensnennung für den Ton: ${credits.join('; ')}`] : [])].join(' ')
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
