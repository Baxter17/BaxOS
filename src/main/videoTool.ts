import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseDrehbuch, type Drehbuch } from '../shared/video'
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
  open: (resDir: string, plan: RenderPlan) => Promise<FrameSource & { image(t: number): Promise<{ toJPEG(q: number): Buffer }> }>
  addVideo: (file: string, name: string, opts: { title: string; note: string; team: TeamId; poster: Buffer }) => Promise<Card | string>
  progress?: (team: TeamId, text: string) => void
}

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
  private cardFile(id: string, kind: 'image' | 'video'): string | { error: string } {
    const c = this.d.card(id)
    if (!c || c.archived) return { error: `Die Karte ${id} gibt es nicht.` }
    if (c.kind !== kind || !c.asset) return { error: `Die Karte ${id} ist ${c.kind === 'video' ? 'ein Video' : c.kind === 'image' ? 'ein Bild' : 'keine Bild- oder Video-Datei'}, gebraucht wird ${kind === 'video' ? 'ein Video' : 'ein Bild'}.` }
    const f = this.d.assetPath(c.asset)
    return existsSync(f) ? f : { error: `Die Datei der Karte ${id} fehlt.` }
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
