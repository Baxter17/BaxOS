import { spawn, execFile } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import type { BlenderScene, Card, TeamId } from '../shared/types'
import { runFfmpeg } from './video'
import { sekText } from '../shared/clipInfo'
import { PH_ID, PH_QUELLE, type PhArt, type PhAsset, type PolyHaven } from './polyhaven'
import { AUSLASSBAR, BAUSCHRITTE, naechsterSchritt, SCHRITTE_ANZAHL, schrittPruefen } from './bauschritte'
import { BK_ID, BK_QUELLE, MAX_FLAECHEN, type BkArt, type BkAsset, type Blendkit } from './blendkit'

/*
 * 3D: Szenen des 3D-Teams in Blender (ohne Oberfläche). Das Team schreibt ein Blender-Skript, BaxOS prüft es
 * (resources/blender/schutz.py), führt es in einer leeren Szene aus, speichert die Szene als .blend und rendert
 * Vorschau, Probebilder oder den ganzen Clip. Dateipfade setzt nur BaxOS, nie das Skript.
 *
 * Immer nur ein Blender zur Zeit (Grafikkarte). Blender läuft mit --factory-startup (keine Add-ons von Thomas),
 * --disable-autoexec, --offline-mode und einer Umgebung ohne Schlüssel. Endet der Lauf des Agenten, wird Blender
 * beendet.
 */

export const BLENDER_FORMATE = { '9:16': [1080, 1920], '16:9': [1920, 1080], '1:1': [1080, 1080], '4:5': [1080, 1350] } as const
export type BlenderFormat = keyof typeof BLENDER_FORMATE
/** Mindestversion: EEVEE Next, --offline-mode. */
export const BLENDER_MIN: [number, number] = [4, 2]
export const SKRIPT_MAX = 120_000
const MAX_BILDER = 12
const MAX_MODELLE = 4
/** Poly-Haven-Assets je Szene (Material, HDRI, Requisiten). */
const MAX_POLYHAVEN = 12
/** Blendkit-Bauteile je Szene (Häuser, Bäume, Möbel, Materialien). */
const MAX_BLENDKIT = 8
const MAX_PROBE = 8
const ZEIT = { szene: 15 * 60_000, probe: 30 * 60_000, modell: 10 * 60_000, render: 180 * 60_000 }
const SZENE_ID = /^s[a-z0-9]{6,24}$/
const AUFTRAEGE_BEHALTEN = 8
/** Nach dem Beenden: so lange auf das Prozessende warten, dann hart beenden, dann ohne Prozess weiter. */
const KILL_HART_MS = 10_000
const KILL_AUFGEBEN_MS = 30_000
/** Probebilder im Board-Ordner (Ansicht für den Agenten) bleiben so lange liegen. */
// Die Bilder stehen auch im Chat: so lange bleiben sie (danach zeigt der Chat einen Platzhalter).
const PROBE_ALTER_MS = 60 * 24 * 60 * 60_000

/** Abbruch eines Werkzeug-Aufrufs: gesetzt, wenn der Lauf des Agenten endet oder abgebrochen wird. */
interface Token {
  lane: string
  cancelled: boolean
}

export interface BlenderDeps {
  /** Ablage der Szenen (…/BaxOS/blender). */
  root: string
  /** resources/blender: runner.py, schutz.py, fonts. */
  resDir: string
  /** Pfad zu Blender oder null. */
  find(): string | null
  card(id: string): Card | undefined
  assetPath(asset: string): string
  /** Ordner, aus dem Agenten Bilder mit Read ansehen dürfen (im Board-Asset-Ordner). */
  probeDir: string
  ffmpeg(): string | null
  addClip(file: string, name: string, opts: { title: string; note: string; team: TeamId; taskId?: string; poster?: Buffer; szene?: string }): Promise<Card | string>
  addModel(file: string, name: string, opts: { title: string; note: string; team: TeamId; taskId?: string }): Promise<Card | string>
  /** PNG als JPEG (Vorschaubild der Clip-Karte). */
  jpeg?(png: string): Buffer | null
  /**
   * Ansicht einer Szene im Board (Reiter 3D): die eigene Karte der Szene (karte) bekommt das .glb der neuen
   * Fassung, ohne Karte entsteht eine. Gibt die ID der Karte zurück oder null. Wirft mit einem Grund.
   */
  sceneCard?(o: { file: string; id: string; titel: string; fassung: number; team: TeamId; karte?: string; poster?: Buffer; note: string }): Promise<string | null>
  /** Poly Haven (Material, HDRIs, Requisiten, CC0): lädt vor dem Blender-Lauf in den Zwischenspeicher. */
  polyhaven?: Pick<PolyHaven, 'holen' | 'suchen'>
  /** Ordner des Zwischenspeichers: Blender gibt nur Dateien darunter frei. */
  polyhavenDir?: string
  /** Blendkit (Häuser, Bäume, Möbel, Materialien): lädt vor dem Blender-Lauf in den eigenen Zwischenspeicher. */
  blendkit?: Pick<Blendkit, 'holen' | 'suchen' | 'vorschau' | 'nurFrei'>
  blendkitDir?: string
  /** Hat Thomas dieses Stil-Rezept freigegeben (bestätigter Baustein)? Ohne Angabe gilt jeder als frei. */
  stilFrei?(name: string): boolean
  /** Für Tests: eigener Prozessstart und eigene Versionsabfrage. */
  spawnBlender?: typeof spawn
  versionText?: (path: string) => Promise<string>
  killMs?: { hart: number; aufgeben: number }
}

export interface BlenderCtx {
  team: TeamId
  /** Spur des Agenten: endet ihr Lauf, wird Blender beendet und eingereihte Läufe dieser Spur entfallen. */
  lane: string
  /** Aufgabe, zu der Clip und Modell gehören (zum Zeitpunkt des Aufrufs). */
  taskId?: string
  /** Chat der Aufgabe (für „Chat öffnen“ im Board). */
  chatId?: string
  /** Kurze Zeile im Chat der Aufgabe (Warten, Fortschritt beim Rendern). */
  progress?(text: string): void
  /** Bilder einer Vorschau oder Probe für Thomas im Chat (Dateien im Probe-Ordner). */
  images?(o: { art: 'vorschau' | 'probe'; szene: string; titel: string; text: string; bilder: { file: string; label: string }[] }): void
}


interface Meta {
  id: string
  titel: string
  team: TeamId
  format: BlenderFormat
  bilder: string[]
  modelle: string[]
  erstellt: string
  geaendert: string
  info?: Record<string, unknown>
  /** Zähler der gebauten Fassungen, aktuelle Karte im Board, Chat der Aufgabe. */
  fassung?: number
  karte?: string
  /** Fassung, die die Karte im Board zeigt (kann hinter fassung liegen, wenn die Ansicht nicht klappte). */
  karteFassung?: number
  chatId?: string
  /** Poly-Haven-Assets der letzten Fassung (Quellenangabe in den Karten). */
  polyhaven?: string[]
  /** Blendkit-Bauteile der letzten Fassung: Quelle in den Karten, kein Export als eigene 3D-Datei. */
  blendkit?: string[]
  /** Letzter fertig gebauter Bauschritt (1 bis 8, 0 = keiner) und die, die diese Szene nicht braucht. */
  schritt?: number
  ausgelassen?: number[]
  /** Schritt der gespeicherten Fassung: Nachbearbeitung und Prüfung kommen erst mit dem letzten. */
  stand?: number
}

/** Quellenangabe für die Notiz einer Karte, wenn die Szene Poly Haven oder Blendkit nutzt. */
const quelleText = (m: { polyhaven?: string[]; blendkit?: string[] }): string =>
  (m.polyhaven?.length ? ` Material, Licht und Modelle von ${PH_QUELLE}: ${m.polyhaven.join(', ')}.` : '') +
  (m.blendkit?.length ? ` Bauteile von ${BK_QUELLE}: ${m.blendkit.join(', ')} (Lizenz: nur eingebaut in Bilder und Videos, nicht als eigene 3D-Datei weitergeben).` : '')

/** Lizenz von Blendkit: das Bauteil selbst darf nicht weitergegeben werden, nur eingebaut in Bilder und Videos. */
export const BK_KEIN_EXPORT = 'Diese Szene enthält Bauteile von Blendkit. Die Lizenz erlaubt sie nur eingebaut in Bilder und Videos, nicht als eigene 3D-Datei. Für ein .glb baue die Szene ohne blendkit (eigene Formen oder Poly Haven).'

interface Ergebnis {
  ok: boolean
  fehler: string[]
  warnungen: string[]
  info: Record<string, unknown>
  bilder: string[]
  ordner_bilder?: string
  modell?: string
}

/** Umgebung für Blender: nur das Nötigste, keine Schlüssel, Temp im Auftragsordner, kein fremdes Python. */
export function blenderEnv(env: NodeJS.ProcessEnv, tmp: string): NodeJS.ProcessEnv {
  const keep = ['PATH', 'Path', 'SystemRoot', 'SYSTEMROOT', 'windir', 'HOME', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'APPDATA', 'LOCALAPPDATA', 'PROGRAMDATA', 'ProgramData', 'LANG', 'DISPLAY', 'WAYLAND_DISPLAY', 'XDG_RUNTIME_DIR', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'OS']
  const out: NodeJS.ProcessEnv = Object.fromEntries(keep.filter((k) => env[k] !== undefined).map((k) => [k, env[k]]))
  out.TEMP = tmp
  out.TMP = tmp
  out.TMPDIR = tmp
  out.PYTHONNOUSERSITE = '1'
  out.PYTHONDONTWRITEBYTECODE = '1'
  return out
}

/** „Blender 4.2.3 LTS“ → [4, 2, 3]. */
export function parseVersion(text: string): number[] | null {
  const m = /Blender\s+(\d+)\.(\d+)(?:\.(\d+))?/.exec(text)
  return m ? [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)] : null
}

const versionOk = (v: number[]): boolean => v[0] > BLENDER_MIN[0] || (v[0] === BLENDER_MIN[0] && v[1] >= BLENDER_MIN[1])

/** Bilddateien im Probe-Ordner (zeigen): Szene, Auftrag, Nummer, Name, PNG. Nur solche liefert bax-asset aus. */
export const PROBE_DATEI = /^s[a-z0-9]{6,24}-[a-z0-9]{6,20}-\d{4,8}-\d{1,3}-[a-z0-9_]{1,40}\.png$/

/** Asset-Pfad (probe/blender/<name>) einer Bilddatei direkt im Probe-Ordner, sonst null. */
export function probeAsset(assets: string, file: string): string | null {
  const name = basename(file)
  return resolve(dirname(file)) === resolve(join(assets, 'probe', 'blender')) && PROBE_DATEI.test(name) ? `probe/blender/${name}` : null
}

/** Fortschritts-Zeile des Runners: „BAXOS_FORTSCHRITT 12 60 33.5“. */
export function parseFortschritt(line: string): { k: number; n: number; sek: number } | null {
  const m = /^BAXOS_FORTSCHRITT (\d+) (\d+) ([\d.]+)/.exec(line.trim())
  return m ? { k: Number(m[1]), n: Number(m[2]), sek: Number(m[3]) } : null
}

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const ids = (v: unknown, max: number): string[] => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && /^[A-Za-z0-9_-]{1,60}$/.test(x)))].slice(0, max) : [])
const min = (sek: number): string => (sek < 90 ? `${Math.max(1, Math.round(sek))} s` : `${Math.round(sek / 60)} Min.`)

/**
 * Ergebnistext eines gerenderten Clips: Länge in Sekunden und Bildern, beide Einbauwege (eigener Renderer und Remotion)
 * und eine laute Warnung, wenn der Clip durchsichtig sein sollte, aber nur als MP4 mit Schwarz kam.
 */
export function clipErgebnis(o: { karte: string; bilder: number; fps: number; breite: number; hoehe: number; webm: boolean; verlust: string; renderzeit: string }): string {
  const sek = o.bilder / o.fps
  const s = sekText(sek)
  const bei = (f: number) => Math.round(sek * f)
  // Vollbild nur bei undurchsichtigen Hochformat-Clips: der füllt das Bild. Eine durchsichtige Figur steht frei unter dem Titel.
  const voll = !o.webm && o.hoehe > o.breite
  return [
    ...(o.verlust ? [`WARNUNG: Der Clip hat KEINEN durchsichtigen Hintergrund. Gewollt war film_transparent, aber ffmpeg konnte kein WebM mit Alpha schreiben (vermutlich ohne libvpx): ${o.verlust}. Es gibt nur ein MP4, die Figur steht auf Schwarz. Sag das Content und Thomas, bevor der Clip über Motion-Design gelegt wird.`] : []),
    `Clip gerendert: Karte ${o.karte} (${s} s = ${o.bilder} Bilder bei ${o.fps} fps, ${o.breite}×${o.hoehe}, Renderzeit ${o.renderzeit}).`,
    o.webm ? 'Der Clip hat einen durchsichtigen Hintergrund (WebM mit Alpha).' : 'Der Clip hat einen festen Hintergrund (MP4).',
    `Länge für die Szene: ${s} s, in einem Video mit 30 fps ${bei(30)} Frames, mit 60 fps ${bei(60)} Frames. Die Szene sollte so lang sein; ist sie länger, den Clip in Schleife legen oder auf dem letzten Bild halten, sonst mit passender Länge neu rendern.`,
    `Eigener Renderer (Drehbuch): {"typ": "clip", "karte": "${o.karte}", ${voll ? '"vollbild": true, ' : ''}"sprecher": "…"}${o.webm ? ' (ohne vollbild steht die Figur frei unter dem Titel, mit "vollbild": true füllt sie das ganze Bild)' : ''}`,
    `Remotion: clip_holen (karte ${o.karte}) legt die Datei ins Projekt, dann <OffthreadVideo ${o.webm ? 'transparent ' : ''}src={staticFile('<name>.${o.webm ? 'webm' : 'mp4'}')} /> in einer <Sequence durationInFrames={${bei(30)}}> (bei 30 fps).`
  ].join('\n')
}

export class BlenderJobs {
  private chain: Promise<unknown> = Promise.resolve()
  private running: { lane: string; kill: () => void } | null = null
  private tokens = new Set<Token>()
  private version: { key: string; v: number[] | null; text: string } | null = null
  private jobNr = 0

  constructor(private readonly d: BlenderDeps) {}

  /**
   * Lauf des Agenten beendet oder abgebrochen: laufender Blender dieser Spur wird beendet, eingereihte Läufe
   * starten nicht mehr, und nichts landet mehr im Board.
   */
  cancel(lane: string): void {
    for (const t of this.tokens) if (t.lane === lane) t.cancelled = true
    if (this.running?.lane === lane) this.running.kill()
  }

  private dir(id: string): string {
    return join(this.d.root, id)
  }

  /** Szenen mit Board-Ansicht, neueste zuerst. */
  scenes(): BlenderScene[] {
    let ids: string[] = []
    try {
      ids = readdirSync(this.d.root).filter((x) => SZENE_ID.test(x))
    } catch {
      return []
    }
    return ids
      .map((id) => this.meta(id))
      .filter((m): m is Meta => !!m && existsSync(join(this.dir(m.id), 'szene.blend')))
      .map((m) => ({ id: m.id, titel: m.titel, fassung: m.fassung ?? 1, geaendert: m.geaendert, team: m.team, ...(m.karte ? { karte: m.karte, karteFassung: m.karteFassung ?? m.fassung ?? 1 } : {}), ...(m.chatId ? { chatId: m.chatId } : {}) }))
      .sort((a, b) => b.geaendert.localeCompare(a.geaendert))
  }

  /** Pfad der .blend einer Szene (nur gültige Kennung und vorhandene Datei), sonst null. */
  blendOf(id: unknown): string | null {
    if (typeof id !== 'string' || !SZENE_ID.test(id)) return null
    const f = join(this.dir(id), 'szene.blend')
    return existsSync(f) ? f : null
  }

  /**
   * Kopie der aktuellen Fassung für Thomas (fuer-dich/szene-fassung-N.blend): „In Blender öffnen“ öffnet sie,
   * damit seine Änderungen nie von der nächsten Fassung des Teams überschrieben werden. Gibt den Pfad oder null.
   */
  blendFuerThomas(id: unknown): string | null {
    const quelle = this.blendOf(id)
    const m = quelle ? this.meta(id as string) : null
    if (!quelle || !m) return null
    const ordner = join(this.dir(m.id), 'fuer-dich')
    mkdirSync(ordner, { recursive: true })
    const ziel = join(ordner, `szene-fassung-${m.fassung ?? 1}.blend`)
    if (!existsSync(ziel)) copyFileSync(quelle, ziel)
    return ziel
  }

  private meta(id: string): Meta | null {
    if (!SZENE_ID.test(id)) return null
    try {
      return JSON.parse(readFileSync(join(this.dir(id), 'meta.json'), 'utf8')) as Meta
    } catch {
      return null
    }
  }

  private saveMeta(m: Meta): void {
    writeFileSync(join(this.dir(m.id), 'meta.json'), JSON.stringify(m, null, 2), 'utf8')
  }

  /** Blender finden und Version prüfen. Fehlertext oder Pfad. */
  async blender(): Promise<{ path: string; version: string } | { error: string }> {
    const path = this.d.find()
    if (!path) return { error: 'Blender ist auf Thomas’ Rechner nicht zu finden. Sag Thomas: Blender 4.2 oder neuer von blender.org installieren (Standard-Ordner), dann geht es ohne weitere Einstellung.' }
    let key = path
    try {
      key = `${path}|${statSync(path).mtimeMs}`
    } catch {
      // Pfad ohne stat (Store-Verknüpfung): nur der Pfad als Schlüssel.
    }
    if (this.version?.key !== key) {
      const text = this.d.versionText
        ? await this.d.versionText(path)
        : await new Promise<string>((resolve) => {
            execFile(path, ['--factory-startup', '--version'], { timeout: 60_000, windowsHide: true, env: blenderEnv(process.env, this.d.root) }, (_e, out) => resolve(String(out ?? '')))
          })
      const parsed = parseVersion(text)
      // Nur eine gelesene Version merken: ein Zeitlimit beim ersten Start sperrt Blender sonst bis zum Neustart.
      if (!parsed) return { error: `Blender unter ${path} meldet keine Version. Sag Thomas, er soll Blender einmal von Hand starten und prüfen, ob es läuft.` }
      this.version = { key, v: parsed, text }
    }
    const v = this.version.v
    if (!v) return { error: `Blender unter ${path} meldet keine Version. Sag Thomas, er soll Blender einmal von Hand starten und prüfen, ob es läuft.` }
    if (!versionOk(v)) return { error: `Blender ${v.join('.')} ist zu alt. BaxOS braucht Blender 4.2 oder neuer (blender.org).` }
    return { path, version: v.join('.') }
  }

  /** Werkzeug des 3D-Teams. Antwort als Text für den Agenten. */
  async tool(method: string, p: Record<string, unknown>, ctx: BlenderCtx): Promise<string> {
    if (ctx.team !== '3d') return 'In Blender baut nur das 3D-Team. Gib die Aufgabe mit auftrag_an_team an das 3D-Team.'
    // Sofort anmelden (vor jedem await), damit ein Abbruch auch diesen Aufruf erfasst.
    const token: Token = { lane: ctx.lane, cancelled: false }
    this.tokens.add(token)
    try {
      // Suche bei Poly Haven und Blendkit braucht kein Blender.
      if (method === 'blender_polyhaven') return await this.polyhavenSuchen(p)
      if (method === 'blender_blendkit') return await this.blendkitSuchen(p)
      const b = await this.blender()
      if ('error' in b) return b.error
      if (token.cancelled) return 'Abgebrochen: Der Lauf wurde beendet.'
      if (method === 'blender_szene') return await this.szene(b.path, p, ctx, token)
      if (method === 'blender_probe') return await this.probe(b.path, p, ctx, token)
      if (method === 'blender_render') return await this.render(b.path, p, ctx, token)
      if (method === 'blender_modell') return await this.modell(b.path, p, ctx, token)
      return 'Unbekanntes Blender-Werkzeug.'
    } catch (err) {
      return `Blender: ${err instanceof Error ? err.message : String(err)}`
    } finally {
      this.tokens.delete(token)
    }
  }

  /** Ein Blender-Lauf in der Warteschlange. */
  private run(blender: string, ctx: BlenderCtx, token: Token, job: Record<string, unknown>, zeit: number, onLine?: (line: string) => void): Promise<{ ergebnis: Ergebnis | null; log: string }> {
    const lane = ctx.lane
    if (this.running) ctx.progress?.('Wartet auf Blender (läuft gerade für eine andere Aufgabe).')
    const next = this.chain.then(
      () =>
        new Promise<{ ergebnis: Ergebnis | null; log: string }>((resolve) => {
          // Lauf des Agenten inzwischen beendet: gar nicht erst starten.
          if (token.cancelled) return resolve({ ergebnis: null, log: '[BaxOS] Abgebrochen, bevor Blender startete.' })
          const ordner = String(job.ordner)
          const tmp = join(ordner, 'tmp')
          mkdirSync(tmp, { recursive: true })
          const auftrag = join(ordner, 'auftrag.json')
          const ergebnisDatei = join(ordner, 'ergebnis.json')
          writeFileSync(auftrag, JSON.stringify({ ...job, ergebnis: ergebnisDatei }), 'utf8')
          const runner = join(this.d.resDir, 'runner.py')
          const args = ['-b', '--factory-startup', '--disable-autoexec', '--offline-mode', '--python-exit-code', '3', '--python', runner, '--', auftrag]
          const proc = (this.d.spawnBlender ?? spawn)(blender, args, { cwd: ordner, env: blenderEnv(process.env, tmp), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
          let log = ''
          let rest = ''
          let killed = false
          let finished = false
          const timers: NodeJS.Timeout[] = []
          const hart = (): void => {
            try {
              // Windows: mit allen Unterprozessen (Shader-Übersetzung), sonst bleiben Pipes offen.
              if (process.platform === 'win32' && proc.pid) execFile('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true, timeout: 15_000 }, () => {})
              else proc.kill('SIGKILL')
            } catch {
              // schon beendet
            }
          }
          const kill = (): void => {
            if (killed || finished) return
            killed = true
            try {
              // Windows: gleich mit allen Unterprozessen (Shader-Übersetzung belegt sonst die Grafikkarte weiter).
              if (process.platform === 'win32' && proc.pid) execFile('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true, timeout: 15_000 }, () => {})
              else proc.kill()
            } catch {
              // schon beendet
            }
            timers.push(setTimeout(hart, this.d.killMs?.hart ?? KILL_HART_MS))
            // Kommt auch danach kein Ende (Treiber hängt), geht die Warteschlange ohne diesen Prozess weiter.
            timers.push(setTimeout(() => done(), this.d.killMs?.aufgeben ?? KILL_AUFGEBEN_MS))
          }
          this.running = { lane, kill }
          timers.push(setTimeout(kill, zeit))
          const take = (d: Buffer): void => {
            const text = d.toString()
            log = (log + text).slice(-20_000)
            rest += text
            const lines = rest.split(/\r?\n/)
            rest = lines.pop() ?? ''
            for (const l of lines) onLine?.(l)
          }
          proc.stdout?.on('data', take)
          proc.stderr?.on('data', (d: Buffer) => (log = (log + d.toString()).slice(-20_000)))
          const done = (): void => {
            // Einmal: bei einem Startfehler kommen „error“ und „close“, und der nächste Lauf könnte schon laufen.
            if (finished) return
            finished = true
            for (const t of timers) clearTimeout(t)
            if (this.running?.kill === kill) this.running = null
            let ergebnis: Ergebnis | null = null
            try {
              ergebnis = JSON.parse(readFileSync(ergebnisDatei, 'utf8')) as Ergebnis
            } catch {
              ergebnis = null
            }
            if (killed && !ergebnis) log += '\n[BaxOS] Blender wurde beendet (Zeitlimit oder Lauf abgebrochen).'
            resolve({ ergebnis, log })
          }
          proc.on('error', (e) => {
            log += `\n[BaxOS] Blender ließ sich nicht starten: ${e.message}`
            done()
          })
          proc.on('close', done)
          // Hält ein Unterprozess die Ausgabe offen, kommt „close“ nie: kurz nach dem Prozessende trotzdem weiter.
          proc.on('exit', () => {
            timers.push(setTimeout(done, 5_000))
          })
        })
    )
    this.chain = next.catch(() => undefined)
    return next
  }

  private nr(): string {
    this.jobNr += 1
    return `${Date.now().toString(36).padStart(9, '0')}-${String(this.jobNr).padStart(4, '0')}`
  }

  /** Bild- und Modell-Karten aus dem Board als erlaubte Dateien. Fehlertexte für den Agenten. */
  private karten(list: string[], kind: 'image' | 'model'): { map: Record<string, string>; fehler: string[] } {
    const map: Record<string, string> = {}
    const fehler: string[] = []
    for (const id of list) {
      const c = this.d.card(id)
      if (!c || c.archived || !c.asset) fehler.push(`Die Karte ${id} gibt es nicht oder sie hat keine Datei.`)
      else if (c.kind !== kind) fehler.push(`Die Karte ${id} ist kein ${kind === 'image' ? 'Bild' : '3D-Modell'}.`)
      else {
        const f = this.d.assetPath(c.asset)
        if (!existsSync(f)) fehler.push(`Die Datei der Karte ${id} fehlt.`)
        else if (kind === 'model' && !/\.(glb|gltf)$/i.test(f)) fehler.push(`Die Karte ${id} ist kein .glb.`)
        else map[id] = f
      }
    }
    return { map, fehler }
  }

  private schriften(): Record<string, string> {
    const f = (n: string): string => join(this.d.resDir, 'fonts', n)
    return { 'inter-400': f('inter-400.woff2'), 'inter-600': f('inter-600.woff2'), 'inter-800': f('inter-800.woff2'), serif: f('serif.woff2'), 'serif-kursiv': f('serif-kursiv.woff2') }
  }

  /** Bilder des Runners in den Probe-Ordner kopieren (dort darf der Agent lesen). */
  private zeigen(id: string, job: string, bilder: string[]): string[] {
    const ziel = join(this.d.probeDir, 'blender')
    mkdirSync(ziel, { recursive: true })
    this.probenAufraeumen(ziel)
    return bilder
      .filter((b) => existsSync(b))
      .map((b, i) => {
        const out = join(ziel, `${id}-${job}-${i}-${b.split(/[\\/]/).pop()}`)
        copyFileSync(b, out)
        return out
      })
  }

  /** Probebilder älter als PROBE_ALTER_MS entfernen. */
  private probenAufraeumen(ziel: string): void {
    try {
      const grenze = Date.now() - PROBE_ALTER_MS
      for (const f of readdirSync(ziel)) {
        const pfad = join(ziel, f)
        if (statSync(pfad).mtimeMs < grenze) rmSync(pfad, { force: true })
      }
    } catch {
      // nichts aufzuräumen
    }
  }

  private fehlerText(r: { ergebnis: Ergebnis | null; log: string }, was: string): string {
    if (r.ergebnis?.fehler?.length) return `${was} nicht gelungen:\n- ${r.ergebnis.fehler.join('\n- ')}`
    const tail = r.log
      .split('\n')
      .filter((l) => l.trim() && !/^(Fra:|Blender \d|Read prefs|Info: |Warning: .*deprecat)/.test(l))
      .slice(-8)
      .join('\n')
    return `${was} nicht gelungen. Blender meldet:\n${tail || '(keine Ausgabe)'}`
  }

  private infoText(info: Record<string, unknown>): string {
    const o = (info.objekte ?? {}) as Record<string, number>
    const teile = Object.entries(o).map(([k, v]) => `${v} ${({ MESH: 'Netze', LIGHT: 'Lichter', CAMERA: 'Kameras', FONT: 'Texte', CURVE: 'Kurven', EMPTY: 'Leere' } as Record<string, string>)[k] ?? k}`)
    return `Blender ${info.version}, ${info.engine}, ${info.breite}×${info.hoehe}, ${info.bilder} Bilder = ${String(info.sekunden).replace('.', ',')} s bei ${info.fps} fps, Kamera „${info.kamera}“${info.brennweite ? ` ${info.brennweite} mm` : ''}, ${teile.join(', ')}${info.bewegungsunschaerfe ? ', Bewegungsunschärfe an' : ''}${info.samples ? `, ${info.samples} Samples` : ''}`
  }

  private async szene(blender: string, p: Record<string, unknown>, ctx: BlenderCtx, token: Token): Promise<string> {
    const skript = typeof p.skript === 'string' ? p.skript : ''
    if (!skript.trim()) return 'Nicht gebaut: skript fehlt.'
    if (skript.length > SKRIPT_MAX) return `Nicht gebaut: Das Skript ist länger als ${SKRIPT_MAX} Zeichen.`
    const vorhanden = str(p.szene, 40)
    let meta = vorhanden ? this.meta(vorhanden) : null
    if (vorhanden && !meta) return `Die Szene ${vorhanden} gibt es nicht. Lass szene weg, um eine neue anzulegen.`
    const format = (Object.keys(BLENDER_FORMATE) as BlenderFormat[]).find((f) => f === p.format) ?? meta?.format ?? '9:16'
    const bilder = this.karten(ids(p.bilder, MAX_BILDER), 'image')
    const modelle = this.karten(ids(p.modelle, MAX_MODELLE), 'model')
    if (bilder.fehler.length || modelle.fehler.length) return `Nicht gebaut:\n- ${[...bilder.fehler, ...modelle.fehler].join('\n- ')}`
    // Bauschritt: vor dem Lauf prüfen, ob er dran ist.
    const schritt = typeof p.schritt === 'number' && Number.isInteger(p.schritt) && p.schritt >= 1 && p.schritt <= SCHRITTE_ANZAHL ? p.schritt : undefined
    const ausgelassen = Array.isArray(p.ausgelassen) ? [...new Set(p.ausgelassen.filter((x): x is number => AUSLASSBAR.includes(x as number)))].sort() : (meta?.ausgelassen ?? [])
    const befund = str(p.befund, 400)
    if (schritt) {
      const grund = schrittPruefen(schritt, meta ? (meta.schritt ?? null) : 0, ausgelassen, befund)
      if (grund) return grund
      if (befund && meta?.schritt) ctx.progress?.(`Schritt ${meta.schritt} geprüft (${BAUSCHRITTE[meta.schritt - 1].name}): ${befund}`)
    }
    // Poly Haven: vor dem Lauf laden (Blender selbst läuft ohne Netz), Dateien nur aus dem Zwischenspeicher.
    const phRoh: unknown[] = Array.isArray(p.polyhaven) ? p.polyhaven : []
    const phFalsch = phRoh.filter((x) => typeof x !== 'string' || !PH_ID.test(x))
    if (phFalsch.length) return `Nicht gebaut: polyhaven enthält ungültige IDs (${phFalsch.slice(0, 3).map(String).join(', ')}). Erlaubt sind Buchstaben, Ziffern, _ und -.`
    const phIds = [...new Set(phRoh as string[])]
    if (phIds.length > MAX_POLYHAVEN) return `Nicht gebaut: höchstens ${MAX_POLYHAVEN} Poly-Haven-Assets je Szene.`
    const polyhaven: Record<string, PhAsset> = {}
    if (phIds.length) {
      if (!this.d.polyhaven) return 'Nicht gebaut: Poly Haven ist hier nicht verfügbar. Bau die Szene ohne polyhaven (baxos.holz, baxos.studio, baxos.fensterlicht).'
      const fehler: string[] = []
      for (const id of phIds) {
        if (token.cancelled) return 'Abgebrochen: Der Lauf wurde beendet.'
        try {
          polyhaven[id] = await this.d.polyhaven.holen(id, '2k', ctx.progress, { abgebrochen: () => token.cancelled })
        } catch (err) {
          fehler.push(`${id}: ${err instanceof Error ? err.message : String(err)}`)
        }
      }
      if (fehler.length) return `Nicht gebaut: Poly Haven ließ sich nicht laden:\n- ${fehler.join('\n- ')}\nPrüf die IDs mit blender_polyhaven oder bau ohne diese Assets.`
      // Quelle sichtbar im Chat, auch wenn alles schon im Zwischenspeicher lag (Bedingung der API).
      ctx.progress?.(`Material, Licht und Modelle von ${PH_QUELLE}: ${phIds.join(', ')}`)
    }
    // Blendkit: genauso vor dem Lauf laden, Dateien nur aus dem eigenen Zwischenspeicher.
    const bkRoh: unknown[] = Array.isArray(p.blendkit) ? p.blendkit : []
    const bkFalsch = bkRoh.filter((x) => typeof x !== 'string' || !BK_ID.test(x))
    if (bkFalsch.length) return `Nicht gebaut: blendkit enthält ungültige IDs (${bkFalsch.slice(0, 3).map(String).join(', ')}). Nimm die IDs aus blender_blendkit.`
    const bkIds = [...new Set(bkRoh as string[])]
    if (bkIds.length > MAX_BLENDKIT) return `Nicht gebaut: höchstens ${MAX_BLENDKIT} Blendkit-Bauteile je Szene.`
    const blendkit: Record<string, BkAsset> = {}
    if (bkIds.length) {
      if (!this.d.blendkit) return 'Nicht gebaut: Blendkit ist hier nicht verfügbar. Bau die Szene ohne blendkit.'
      const fehler: string[] = []
      for (const id of bkIds) {
        if (token.cancelled) return 'Abgebrochen: Der Lauf wurde beendet.'
        try {
          blendkit[id] = await this.d.blendkit.holen(id, ctx.progress, { abgebrochen: () => token.cancelled })
        } catch (err) {
          fehler.push(`${id}: ${err instanceof Error ? err.message : String(err)}`)
        }
      }
      if (fehler.length) return `Nicht gebaut: Blendkit ließ sich nicht laden:\n- ${fehler.join('\n- ')}\nPrüf die IDs mit blender_blendkit oder bau ohne diese Bauteile.`
      ctx.progress?.(`Bauteile von ${BK_QUELLE}: ${bkIds.map((id) => blendkit[id].name).join(', ')}`)
    }
    const now = new Date().toISOString()
    if (!meta) meta = { id: `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, titel: str(p.titel, 120) || '3D-Szene', team: ctx.team, format, bilder: [], modelle: [], erstellt: now, geaendert: now }
    const dir = this.dir(meta.id)
    mkdirSync(dir, { recursive: true })
    const job = this.nr()
    const ordner = join(dir, 'auftraege', job)
    mkdirSync(ordner, { recursive: true })
    const skriptDatei = join(ordner, 'szene.py')
    writeFileSync(skriptDatei, skript, 'utf8')
    const [breite, hoehe] = BLENDER_FORMATE[format]
    const blend = join(ordner, 'szene.blend')
    const vorschau = typeof p.vorschau === 'number' && Number.isInteger(p.vorschau) ? p.vorschau : undefined
    const glb = join(ordner, 'szene.glb')
    const r = await this.run(blender, ctx, token, { art: 'szene', ordner, skript: skriptDatei, blend, breite, hoehe, bilder: bilder.map, modelle: modelle.map, schriften: this.schriften(), polyhaven, ...(this.d.polyhavenDir ? { polyhaven_dir: this.d.polyhavenDir } : {}), blendkit, ...(this.d.blendkitDir ? { blendkit_dir: this.d.blendkitDir } : {}), skala: 1, ...(this.d.sceneCard ? { glb } : {}), ...(vorschau !== undefined ? { vorschau } : {}), ...(schritt ? { schritt } : {}) }, ZEIT.szene)
    if (!r.ergebnis?.ok || !existsSync(blend)) {
      // Eine neue Szene, die nie gebaut wurde, hinterlässt keinen Ordner.
      if (!vorhanden) rmSync(dir, { recursive: true, force: true })
      return this.fehlerText(r, 'Szene')
    }
    // Erst nach Erfolg gilt die neue Fassung: Skript und .blend an die feste Stelle der Szene.
    copyFileSync(blend, join(dir, 'szene.blend'))
    copyFileSync(skriptDatei, join(dir, 'szene.py'))
    rmSync(blend, { force: true })
    this.aufraeumen(meta.id)
    // Frisch lesen: während dieser Lauf wartete, kann ein anderer Lauf die Szene geändert haben (Karte, Fassung).
    meta = this.meta(meta.id) ?? meta
    const fassung = (meta.fassung ?? 0) + 1
    const phGenutzt = Array.isArray(r.ergebnis.info.polyhaven) ? (r.ergebnis.info.polyhaven as unknown[]).filter((x): x is string => typeof x === 'string' && PH_ID.test(x)) : []
    // Blendkit: was die Szene laut Blender nutzt, und sicherheitshalber alles, was geladen wurde (Lizenzschutz beim Export).
    const bkGenutzt = Array.isArray(r.ergebnis.info.blendkit) ? (r.ergebnis.info.blendkit as unknown[]).filter((x): x is string => typeof x === 'string' && BK_ID.test(x)) : []
    const bkInSzene = [...new Set([...bkGenutzt, ...bkIds])]
    Object.assign(meta, { titel: str(p.titel, 120) || meta.titel, format, bilder: Object.keys(bilder.map), modelle: Object.keys(modelle.map), geaendert: now, info: r.ergebnis.info, fassung, polyhaven: phGenutzt, blendkit: bkInSzene, ...(ctx.chatId ? { chatId: ctx.chatId } : {}) })
    const fehlt = Array.isArray(r.ergebnis.info.schritt_fehlt) ? (r.ergebnis.info.schritt_fehlt as unknown[]).map(String) : []
    if (schritt) Object.assign(meta, { schritt: fehlt.length ? (meta.schritt ?? 0) : Math.max(meta.schritt ?? 0, schritt), ausgelassen, stand: fehlt.length ? 0 : schritt })
    else if (meta.schritt !== undefined) meta.stand = SCHRITTE_ANZAHL
    this.saveMeta(meta)
    const stufe = schritt ? `Schritt ${schritt} von ${SCHRITTE_ANZAHL}: ${BAUSCHRITTE[schritt - 1].name}` : ''
    const [bild] = this.zeigen(meta.id, job, r.ergebnis.bilder)
    if (bild) ctx.images?.({ art: 'vorschau', szene: meta.id, titel: meta.titel, text: `${stufe || 'Vorschau'} · ${meta.titel} · Fassung ${fassung}`, bilder: [{ file: bild, label: stufe || `Bild ${r.ergebnis.info.vorschau_bild}` }] })
    // Ansicht im Board (Reiter 3D): eine Karte je Szene, die neue Fassung ersetzt die alte.
    const w = [...(r.ergebnis.warnungen ?? [])]
    const stil = typeof r.ergebnis.info.stil === 'string' ? r.ergebnis.info.stil : ''
    if (stil && this.d.stilFrei && !this.d.stilFrei(stil)) w.push(`Thomas hat den Stil „${stil}“ noch nicht freigegeben (Board, Bausteine). Nimm ihn nur für die Testszene oder wenn der Auftrag ihn ausdrücklich verlangt, und sag das im Ergebnis.`)
    if (this.d.sceneCard && r.ergebnis.modell && existsSync(glb) && !token.cancelled) {
      try {
        const poster = r.ergebnis.bilder[0] ? (this.d.jpeg?.(r.ergebnis.bilder[0]) ?? undefined) : undefined
        const karte = await this.d.sceneCard({ file: glb, id: meta.id, titel: meta.titel, fassung, team: ctx.team, ...(meta.karte ? { karte: meta.karte } : {}), ...(poster ? { poster } : {}), note: `3D-Szene aus Blender (Szene ${meta.id}, Fassung ${fassung}). „In Blender öffnen“ öffnet eine Kopie dieser Fassung.${quelleText(meta)}` })
        if (karte) {
          const jetzt = this.meta(meta.id) ?? meta
          Object.assign(jetzt, { karte, karteFassung: fassung })
          this.saveMeta(jetzt)
        }
      } catch (err) {
        w.push(`Die Ansicht im Board ließ sich nicht anlegen: ${err instanceof Error ? err.message : String(err)}`)
      }
    }
    rmSync(glb, { force: true })
    return [
      `Szene ${meta.id} gebaut (${vorhanden ? 'neue Fassung' : 'neu'}, Fassung ${fassung}): ${this.infoText(r.ergebnis.info)}.`,
      bild ? `Vorschau (Bild ${r.ergebnis.info.vorschau_bild}, 40 %): ${bild} — sieh sie mit Read an. Die Vorschau brauchte ${min(Number(r.ergebnis.info.vorschau_sekunden) || 0)} (mit Übersetzen der Shader).` : '',
      w.length ? `Hinweise:\n- ${w.join('\n- ')}` : '',
      phGenutzt.length ? `Quelle: ${PH_QUELLE} – ${phGenutzt.join(', ')}. Nenne Thomas die Quelle im Bericht.` : '',
      bkInSzene.length ? `Bauteile von ${BK_QUELLE}: ${bkInSzene.map((id) => (blendkit[id] ? `${blendkit[id].name} (${id})` : id)).join(', ')}. Nenne sie Thomas im Bericht. Die Szene lässt sich deshalb nicht als .glb ausgeben (Lizenz).` : '',
      'Thomas sieht Vorschau und Probebilder direkt im Chat und die Szene im Board unter 3D. Nenne ihm keine Dateipfade.',
      this.weiter(schritt, fehlt, ausgelassen)
    ]
      .filter(Boolean)
      .join('\n')
  }

  /** Was nach einer gebauten Szene kommt: Prüffrage zum Schritt oder Probe und Render. */
  private weiter(schritt: number | undefined, fehlt: string[], ausgelassen: number[]): string {
    if (!schritt) return 'Weiter: blender_probe für mehrere Bilder der Bewegung, dann blender_render für den Clip.'
    const s = BAUSCHRITTE[schritt - 1]
    if (fehlt.length) return `Schritt ${schritt} (${s.name}) ist noch nicht fertig:\n- ${fehlt.join('\n- ')}\nBessere nach und bau denselben Schritt noch einmal.`
    const k = naechsterSchritt(schritt, ausgelassen)
    const dann = k > SCHRITTE_ANZAHL ? 'Dann blender_probe für die Bewegung und blender_render für den Clip.' : `Dann Schritt ${k} (${BAUSCHRITTE[k - 1].name}) mit befund = was du an diesem Bild gesehen hast.`
    return `Prüf das Bild: ${s.frage} Stimmt etwas nicht, bau Schritt ${schritt} noch einmal. ${dann}`
  }

  /** Suche bei Poly Haven: HDRIs (Licht), Texturen (Material), Modelle (Requisiten). */
  private async polyhavenSuchen(p: Record<string, unknown>): Promise<string> {
    if (!this.d.polyhaven) return 'Poly Haven ist hier nicht verfügbar.'
    const art = (['hdri', 'textur', 'modell'] as PhArt[]).find((a) => a === p.art)
    if (!art) return 'art ist hdri, textur oder modell.'
    let treffer
    try {
      treffer = await this.d.polyhaven.suchen(art, str(p.suche, 80), str(p.kategorie, 60))
    } catch (err) {
      return `Poly Haven ist gerade nicht erreichbar (${err instanceof Error ? err.message : String(err)}). Bau ohne (baxos.holz, baxos.studio, baxos.fensterlicht).`
    }
    if (!treffer.length) return `Bei Poly Haven nichts gefunden für „${str(p.suche, 80)}“ (${art}). Andere Wörter auf Englisch versuchen (wood, studio, plant).`
    const fn = art === 'hdri' ? 'baxos.hdri(id)' : art === 'textur' ? 'baxos.pbr(objekt, id)' : 'baxos.requisite(id)'
    return [
      `${PH_QUELLE}, ${treffer.length} Treffer (${art}), meistgeladen zuerst. Im Skript mit ${fn}, die IDs bei blender_szene unter polyhaven angeben:`,
      ...treffer.map((t) => `- ${t.id}: ${t.name}${t.kategorien.length ? ` (${t.kategorien.slice(0, 3).join(', ')})` : ''}${t.tags.length ? ` – ${t.tags.slice(0, 6).join(', ')}` : ''}`)
    ].join('\n')
  }

  /** Suche bei Blendkit: Modelle (Häuser, Bäume, Autos, Möbel) oder Materialien, auf Wunsch mit Vorschaubildern. */
  private async blendkitSuchen(p: Record<string, unknown>): Promise<string> {
    if (!this.d.blendkit) return 'Blendkit ist hier nicht verfügbar.'
    const art = (['modell', 'material'] as BkArt[]).find((a) => a === p.art)
    if (!art) return 'art ist modell oder material.'
    const suche = str(p.suche, 80)
    if (!suche) return 'suche fehlt (Wörter auf Englisch, etwa „modern house“, „snow“, „pine tree“).'
    let ergebnis
    try {
      ergebnis = await this.d.blendkit.suchen(art, suche)
    } catch (err) {
      return `Blendkit ist gerade nicht erreichbar (${err instanceof Error ? err.message : String(err)}). Nimm Poly Haven (blender_polyhaven) oder bau ohne.`
    }
    const { treffer, schwer } = ergebnis
    const nurFrei = this.d.blendkit.nurFrei
    if (!treffer.length) return `Bei Blendkit nichts gefunden für „${suche}“ (${art}${nurFrei ? ', nur kostenlose' : ''})${schwer ? `; ${schwer} zu schwere oder unpassende ausgelassen` : ''}. Andere Wörter auf Englisch versuchen.`
    let bilder: Record<string, string> = {}
    if (p.vorschau === true) {
      try {
        bilder = await this.d.blendkit.vorschau(treffer, join(this.d.probeDir, 'blendkit'))
      } catch {
        bilder = {}
      }
    }
    const m = (x: number): string => (x >= 10 ? String(Math.round(x)) : String(Math.round(x * 10) / 10).replace('.', ','))
    const zeile = (t: (typeof treffer)[number]): string => {
      const teile = [t.kategorie]
      if (t.masse) teile.push(`${m(t.masse[0])} × ${m(t.masse[1])} × ${m(t.masse[2])} m`)
      if (t.flaechen !== undefined) teile.push(`${t.flaechen.toLocaleString('de-DE')} Flächen`)
      if (t.art === 'material') teile.push(t.prozedural ? 'prozedural (in EEVEE oft schwarz, besser CYCLES)' : 'Bildtexturen')
      if (t.kachel) teile.push(`Kachel ${m(t.kachel)} m`)
      if (t.bewertung !== undefined) teile.push(`Qualität ${String(t.bewertung).replace('.', ',')}/10`)
      if (!t.frei) teile.push('Full-Plan')
      return `- ${t.id}: ${t.name} (${teile.filter(Boolean).join(', ')})${bilder[t.id] ? `\n  Vorschau: ${bilder[t.id]}` : ''}`
    }
    const fn = art === 'modell' ? 'baxos.blendkit_modell(id, ort, hoehe)' : 'baxos.blendkit_material(objekt, id, groesse)'
    return [
      `${BK_QUELLE}, ${treffer.length} Treffer (${art}${nurFrei ? ', nur kostenlose' : ''}), beste zuerst. Im Skript mit ${fn}, die IDs bei blender_szene unter blendkit angeben (höchstens ${MAX_BLENDKIT}):`,
      ...treffer.map(zeile),
      schwer ? `${schwer} weitere ausgelassen (über ${MAX_FLAECHEN.toLocaleString('de-DE')} Flächen oder ohne passende Datei).` : '',
      Object.keys(bilder).length ? 'Sieh dir die Vorschaubilder mit Read an und nimm das Bauteil, das am besten zu Auftrag und Referenzen passt.' : p.vorschau === true ? 'Vorschaubilder ließen sich nicht laden.' : 'Mit vorschau: true bekommst du Vorschaubilder der ersten Treffer zum Ansehen.'
    ]
      .filter(Boolean)
      .join('\n')
  }

  /** Ältere Auftragsordner einer Szene entfernen, die letzten AUFTRAEGE_BEHALTEN bleiben (Probebilder, Skripte). */
  private aufraeumen(id: string): void {
    const ordner = join(this.dir(id), 'auftraege')
    try {
      const alle = readdirSync(ordner).sort()
      for (const alt of alle.slice(0, Math.max(0, alle.length - AUFTRAEGE_BEHALTEN))) rmSync(join(ordner, alt), { recursive: true, force: true })
    } catch {
      // nichts aufzuräumen
    }
  }

  private szeneOderFehler(p: Record<string, unknown>): Meta | string {
    const id = str(p.szene, 40)
    const meta = id ? this.meta(id) : null
    if (!meta) return `Die Szene ${id || '(ohne Angabe)'} gibt es nicht. Baue sie zuerst mit blender_szene.`
    if (!existsSync(join(this.dir(meta.id), 'szene.blend'))) return `Zur Szene ${meta.id} fehlt die .blend-Datei. Baue sie neu mit blender_szene.`
    this.aufraeumen(meta.id)
    return meta
  }

  private async probe(blender: string, p: Record<string, unknown>, ctx: BlenderCtx, token: Token): Promise<string> {
    const meta = this.szeneOderFehler(p)
    if (typeof meta === 'string') return meta
    const frames = Array.isArray(p.bilder) ? p.bilder.filter((x): x is number => typeof x === 'number' && Number.isInteger(x) && x >= 0 && x < 100_000).slice(0, MAX_PROBE) : []
    const skala = typeof p.skala === 'number' && Number.isFinite(p.skala) ? Math.min(1, Math.max(0.2, p.skala)) : 1
    const job = this.nr()
    const ordner = join(this.dir(meta.id), 'auftraege', job)
    const [breite, hoehe] = BLENDER_FORMATE[meta.format]
    const r = await this.run(blender, ctx, token, { art: 'probe', ordner, blend: join(this.dir(meta.id), 'szene.blend'), breite, hoehe, frames, skala, zeit_s: Math.round(ZEIT.probe / 1000) - 90 }, ZEIT.probe)
    if (!r.ergebnis?.ok) return this.fehlerText(r, 'Probe')
    const [kachel, ...einzeln] = this.zeigen(meta.id, job, r.ergebnis.bilder)
    const info = r.ergebnis.info
    const nummern = (info.probe_bilder as number[] | undefined) ?? []
    const voll = Number(info.schaetzung_sekunden_voll) || 0
    if (einzeln.length) ctx.images?.({ art: 'probe', szene: meta.id, titel: meta.titel, text: `Probe · ${meta.titel} · ${einzeln.length} Bilder`, bilder: einzeln.map((file, i) => ({ file, label: nummern[i] !== undefined ? `Bild ${nummern[i]}` : `Bild ${i + 1}` })) })
    return [
      `Probe der Szene ${meta.id}: ${nummern.length} Bilder (${Math.round(skala * 100)} %).`,
      ...(r.ergebnis.warnungen ?? []).map((w) => `Hinweis: ${w}`),
      kachel ? `Kachel (von links oben nach rechts unten Bild ${nummern.join(', ')}): ${kachel} — sieh sie mit Read an.` : '',
      einzeln.length ? `Einzelbilder: ${einzeln.join(', ')}` : '',
      `Zeit je Bild: ${(info.sekunden_je_bild as number[] | undefined)?.map((s) => `${String(s).replace('.', ',')} s`).join(', ') ?? '?'}. Grob geschätzt für den ganzen Clip in voller Größe: ${min(voll)}`,
      'Thomas sieht die Probebilder direkt im Chat. Nenne ihm keine Dateipfade.'
    ]
      .filter(Boolean)
      .join('\n')
  }

  private async render(blender: string, p: Record<string, unknown>, ctx: BlenderCtx, token: Token): Promise<string> {
    const meta = this.szeneOderFehler(p)
    if (typeof meta === 'string') return meta
    // In Schritten gebaut: der Clip kommt erst, wenn alle durch sind.
    if (meta.schritt !== undefined && meta.schritt < SCHRITTE_ANZAHL) {
      const k = naechsterSchritt(meta.schritt, meta.ausgelassen)
      return `Nicht gerendert: Die Szene ist erst bei Schritt ${meta.schritt} von ${SCHRITTE_ANZAHL}. Als Nächstes kommt Schritt ${k} (${BAUSCHRITTE[k - 1].name}) mit blender_szene.`
    }
    if (meta.schritt !== undefined && (meta.stand ?? SCHRITTE_ANZAHL) < SCHRITTE_ANZAHL) return `Nicht gerendert: Die letzte Fassung ist mit einem früheren Schritt gebaut, ihr fehlt die Nachbearbeitung. Bau die Szene noch einmal mit schritt ${SCHRITTE_ANZAHL}.`
    const ff = this.d.ffmpeg()
    if (!ff) return 'Für den Clip fehlt ffmpeg. Sag Thomas: unter Verbindungen, Video, den Pfad zu ffmpeg eintragen.'
    const job = this.nr()
    const ordner = join(this.dir(meta.id), 'auftraege', job)
    // Die Einzelbilder sind nur ein Zwischenschritt (bis zu einigen GB): danach immer weg, auch bei Fehlern.
    try {
      return await this.renderIn(blender, p, ctx, token, meta, ff, ordner)
    } finally {
      rmSync(join(ordner, 'bilder'), { recursive: true, force: true })
    }
  }

  private async renderIn(blender: string, p: Record<string, unknown>, ctx: BlenderCtx, token: Token, meta: Meta, ff: string, ordner: string): Promise<string> {
    const [breite, hoehe] = BLENDER_FORMATE[meta.format]
    const von = typeof p.von === 'number' && Number.isInteger(p.von) ? p.von : undefined
    const bis = typeof p.bis === 'number' && Number.isInteger(p.bis) ? p.bis : undefined
    let gemeldet = -1
    const start = Date.now()
    const r = await this.run(blender, ctx, token, { art: 'render', ordner, blend: join(this.dir(meta.id), 'szene.blend'), breite, hoehe, ...(von !== undefined ? { von } : {}), ...(bis !== undefined ? { bis } : {}) }, ZEIT.render, (line) => {
      const f = parseFortschritt(line)
      if (!f) return
      const stufe = Math.floor((f.k / f.n) * 10)
      if (stufe === gemeldet && f.k !== 1) return
      gemeldet = stufe
      const rest = f.k > 1 ? ((Date.now() - start) / 1000 / f.k) * (f.n - f.k) : 0
      ctx.progress?.(`3D-Clip: Bild ${f.k} von ${f.n}${rest ? `, noch etwa ${min(rest)}` : ''}`)
    })
    if (!r.ergebnis?.ok || !r.ergebnis.ordner_bilder) return this.fehlerText(r, 'Render')
    const frames = r.ergebnis.ordner_bilder
    const anzahl = readdirSync(frames).filter((f) => f.endsWith('.png')).length
    if (!anzahl) return 'Render nicht gelungen: Blender hat keine Bilder geschrieben.'
    if (token.cancelled) return 'Abgebrochen: Der Lauf wurde beendet, der Clip kommt nicht ins Board.'
    const fps = Number(r.ergebnis.info.fps) || 30
    const eingabe = ['-framerate', String(fps), '-i', join(frames, '%05d.png')]
    // Durchsichtiger Hintergrund (film_transparent): WebM mit Alpha, damit die Figur in Remotion über Motion-Design liegen kann.
    const durchsichtig = r.ergebnis.info.transparent === true
    let datei = join(ordner, 'clip.mp4')
    let endung = 'mp4'
    let verlust = ''
    if (durchsichtig) {
      const webm = join(ordner, 'clip.webm')
      try {
        await runFfmpeg(ff, [...eingabe, '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-b:v', '0', '-crf', '20', '-row-mt', '1', '-deadline', 'good', '-cpu-used', '2', '-auto-alt-ref', '0', webm], 30 * 60_000)
        datei = webm
        endung = 'webm'
      } catch (e) {
        rmSync(webm, { force: true })
        verlust = e instanceof Error ? e.message.slice(0, 200) : String(e).slice(0, 200)
      }
    }
    if (endung === 'mp4') await runFfmpeg(ff, [...eingabe, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '14', '-preset', 'medium', '-movflags', '+faststart', datei], 30 * 60_000)
    const posterPng = join(frames, `${String(Math.max(1, Math.round(anzahl / 2))).padStart(5, '0')}.png`)
    const poster = this.d.jpeg?.(posterPng) ?? undefined
    if (token.cancelled) return 'Abgebrochen: Der Lauf wurde beendet, der Clip kommt nicht ins Board.'
    const card = await this.d.addClip(datei, `${meta.id}.${endung}`, { title: str(p.titel, 120) || meta.titel, note: `${verlust ? 'ACHTUNG: KEIN durchsichtiger Hintergrund (WebM mit Alpha ging nicht, MP4 auf Schwarz). ' : ''}3D-Clip aus Blender${endung === 'webm' ? ' mit durchsichtigem Hintergrund' : ''} (Szene ${meta.id}, ${sekText(anzahl / fps)} s, ${anzahl} Bilder, ${fps} fps). Szene: ${join(this.dir(meta.id), 'szene.blend')}${quelleText(meta)}`, team: ctx.team, ...(ctx.taskId ? { taskId: ctx.taskId } : {}), poster, szene: meta.id })
    if (typeof card === 'string') return `Der Clip ist gerendert, ließ sich aber nicht ins Board legen: ${card}`
    // Frisch lesen: eine neue Fassung während des Renders darf nicht überschrieben werden.
    const jetzt = this.meta(meta.id)
    if (jetzt) {
      jetzt.geaendert = new Date().toISOString()
      this.saveMeta(jetzt)
    }
    return [
      clipErgebnis({ karte: card.id, bilder: anzahl, fps, breite, hoehe, webm: endung === 'webm', verlust, renderzeit: min(Number(r.ergebnis.info.renderzeit) || 0) }),
      'Thomas öffnet die Szene im Board unter 3D („In Blender öffnen“). Nenne ihm keine Dateipfade.'
    ].join('\n')
  }

  private async modell(blender: string, p: Record<string, unknown>, ctx: BlenderCtx, token: Token): Promise<string> {
    const meta = this.szeneOderFehler(p)
    if (typeof meta === 'string') return meta
    if (meta.blendkit?.length) return BK_KEIN_EXPORT
    const job = this.nr()
    const ordner = join(this.dir(meta.id), 'auftraege', job)
    const [breite, hoehe] = BLENDER_FORMATE[meta.format]
    const r = await this.run(blender, ctx, token, { art: 'modell', ordner, blend: join(this.dir(meta.id), 'szene.blend'), breite, hoehe }, ZEIT.modell)
    if (!r.ergebnis?.ok || !r.ergebnis.modell || !existsSync(r.ergebnis.modell)) return this.fehlerText(r, 'Export')
    if (statSync(r.ergebnis.modell).size > 150 * 1024 * 1024) return 'Das Modell ist größer als 150 MB. Verkleinere Texturen oder Netze.'
    if (token.cancelled) return 'Abgebrochen: Der Lauf wurde beendet, das Modell kommt nicht ins Board.'
    const card = await this.d.addModel(r.ergebnis.modell, `${meta.id}.glb`, { title: str(p.titel, 120) || meta.titel, note: `3D-Modell aus Blender (Szene ${meta.id}).${quelleText(meta)}`, team: ctx.team, ...(ctx.taskId ? { taskId: ctx.taskId } : {}) })
    if (typeof card === 'string') return `Export gelungen, aber nicht im Board: ${card}`
    const w = r.ergebnis.warnungen ?? []
    return [`Modell im Board: Karte ${card.id}. Thomas sieht es im Reiter 3D.`, w.length ? `Hinweise:\n- ${w.join('\n- ')}` : ''].filter(Boolean).join('\n')
  }
}
