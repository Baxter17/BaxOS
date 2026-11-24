import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { MODELL_MAX_BYTES, parseDrehbuch, type Drehbuch } from '../shared/video'
import type { Card, TeamId } from '../shared/types'
import type { VideoStatus } from '../shared/uiTypes'
import { isObject, readJson, writeJson } from './store'
import { DEFAULT_VOICE, elevenTts, encodeVideo, findFfmpeg, posterTime, prepareRender, type FrameSource, type RenderPlan } from './video'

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
      src = await this.d.open(this.d.resDir, plan)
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
      src = await this.d.open(this.d.resDir, plan)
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
        writeFileSync(join(store, `${card.id}.json`), JSON.stringify(db, null, 2))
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
