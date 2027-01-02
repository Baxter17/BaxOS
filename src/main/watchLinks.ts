import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from './store'
import { isYoutube, YOUTUBE_HINT, ytdlpArgs } from '../shared/watch'

/*
 * Videos von Links (YouTube, Instagram, TikTok, X) über yt-dlp. BaxOS lädt die Einzelbinärdatei bei Bedarf
 * nach ROOT/tools und prüft sie gegen die fest eingetragene Prüfsumme. Ein Format ohne Zusammenführen,
 * also kein ffmpeg. Aufruf mit execFile ohne Shell.
 */

/** Stand von https://github.com/yt-dlp/yt-dlp/releases (SHA2-256SUMS), geprüft am 23.11.2026. */
export const YTDLP_VERSION = '2026.10.21'
export const YTDLP_FILES: Record<string, { asset: string; sha256: string }> = {
  'win32-x64': { asset: 'yt-dlp.exe', sha256: '33121d192d706e62f684a06f80918e3f3a8ba52ac3a65213b6951c39c7d9f555' },
  'win32-arm64': { asset: 'yt-dlp_arm64.exe', sha256: '1380a9f105302764e6a5d383c2f07238ae242f0f4fbf3414aea00e56619a79b3' },
  'darwin-x64': { asset: 'yt-dlp_macos', sha256: '7a6fe71d7d680f1fb0ac18d4949873d77db2859e90017c0f44bd94b23be4ee40' },
  'darwin-arm64': { asset: 'yt-dlp_macos', sha256: '7a6fe71d7d680f1fb0ac18d4949873d77db2859e90017c0f44bd94b23be4ee40' },
  'linux-x64': { asset: 'yt-dlp_linux', sha256: 'd8bd33fca9d5b23bd5b9952b3fca36db5c46331933fda9f598a3da14ce2c243f' },
  'linux-arm64': { asset: 'yt-dlp_linux_aarch64', sha256: 'e137c2171b0b8ef648e6136e86aa70c65923e93e434f01c93901d64744b190aa' }
}

export const ytdlpFile = (platform: NodeJS.Platform, arch: string): { asset: string; sha256: string } | null => YTDLP_FILES[`${platform}-${arch}`] ?? null
export const ytdlpUrl = (asset: string): string => `https://github.com/yt-dlp/yt-dlp/releases/download/${YTDLP_VERSION}/${asset}`
export const ytdlpPath = (tools: string, platform: NodeJS.Platform): string => join(tools, platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp')

/** Ausweg, wenn der Download nicht klappt. */
export const LINK_WAY_OUT = 'Ausweg: Speichere das Video auf dem Handy oder Rechner und zieh die Datei ins Board, oder nimm es mit „Bildschirm aufnehmen“ auf.'

export const sha256 = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex')

type Fetch = (url: string, init?: RequestInit) => Promise<Response>

/** Geprüfte Dateien dieses Laufs: einmal je Start reicht. */
const verified = new Set<string>()

/**
 * Pfad zu einem geprüften yt-dlp. Fehlt es oder stimmt die Prüfsumme nicht, wird es neu geladen.
 * Wirft mit einem verständlichen Satz.
 */
export async function ensureYtdlp(tools: string, fetch: Fetch, platform: NodeJS.Platform = process.platform, arch: string = process.arch): Promise<string> {
  const f = ytdlpFile(platform, arch)
  if (!f) throw new Error(`Für dieses System (${platform}, ${arch}) gibt es kein passendes yt-dlp. ${LINK_WAY_OUT}`)
  const file = ytdlpPath(tools, platform)
  if (verified.has(file) && existsSync(file)) return file
  if (existsSync(file) && sha256(readFileSync(file)) === f.sha256) {
    verified.add(file)
    return file
  }
  let res: Response
  try {
    res = await fetch(ytdlpUrl(f.asset), { signal: AbortSignal.timeout(5 * 60_000) })
  } catch {
    throw new Error(`yt-dlp ließ sich nicht laden. Prüf die Internetverbindung. ${LINK_WAY_OUT}`)
  }
  if (!res.ok) throw new Error(`yt-dlp ließ sich nicht laden (Fehler ${res.status}). ${LINK_WAY_OUT}`)
  const data = new Uint8Array(await res.arrayBuffer())
  if (sha256(data) !== f.sha256) throw new Error(`Die geladene yt-dlp-Datei hat nicht die erwartete Prüfsumme und wurde verworfen. ${LINK_WAY_OUT}`)
  mkdirSync(tools, { recursive: true })
  writeFileAtomic(file, data)
  if (platform !== 'win32') chmodSync(file, 0o755)
  verified.add(file)
  return file
}

export type Exec = (cmd: string, args: string[], opts: { timeout: number; env: NodeJS.ProcessEnv }) => Promise<{ stdout: string; stderr: string }>
export const execYtdlp: Exec = (cmd, args, opts) =>
  new Promise((resolve, reject) =>
    execFile(cmd, args, { timeout: opts.timeout, env: opts.env, windowsHide: true, shell: false, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) return reject(Object.assign(err, { stdout: String(stdout), stderr: String(stderr) }))
      resolve({ stdout: String(stdout), stderr: String(stderr) })
    })
  )

/** Ehrlicher Satz zu einer Ausgabe von yt-dlp, immer mit Ausweg. youtube: Hinweis auf die fehlende JS-Laufzeit. */
export function ytdlpError(out: string, timedOut = false, youtube = false): string {
  const s = out.toLowerCase()
  const why = timedOut
    ? 'Der Download hat zu lange gedauert.'
    : /larger than max-filesize|file is larger/.test(s)
      ? 'Das Video ist größer als 2 GB.'
      : /does not pass filter|duration</.test(s)
        ? 'Das Video ist länger als 20 Minuten.'
        : /unsupported url|no video formats|no video could be found|not available|unavailable|http error 404|\b404\b/.test(s)
          ? 'Unter diesem Link wurde kein Video gefunden.'
          : /sign in|log ?in|private video|cookies|age.restricted|\binappropriate\b|confirm you/.test(s)
            ? 'Die Plattform verlangt eine Anmeldung oder das Video ist privat.'
            : /rate.?limit|\b429\b|too many/.test(s)
              ? 'Die Plattform blockt gerade zu viele Abrufe.'
              : 'Die Plattform hat den Download abgelehnt.'
  return `${why}${youtube ? ` ${YOUTUBE_HINT}` : ''} ${LINK_WAY_OUT}`
}

/** Lädt ein Video nach outDir/video.<ext>. Gibt den Dateinamen zurück oder wirft mit Satz und Ausweg. */
export async function downloadVideo(bin: string, url: string, outDir: string, env: NodeJS.ProcessEnv, exec: Exec = execYtdlp, list: (dir: string) => string[]): Promise<string> {
  let out = ''
  try {
    const r = await exec(bin, ytdlpArgs(url, join(outDir, 'video.%(ext)s')), { timeout: 15 * 60_000, env })
    out = `${r.stdout}\n${r.stderr}`
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; killed?: boolean; code?: string }
    if (e.code === 'ENOENT') throw new Error(`yt-dlp ließ sich nicht starten. ${LINK_WAY_OUT}`)
    throw new Error(ytdlpError(`${e.stdout ?? ''}\n${e.stderr ?? ''}`, !!e.killed, isYoutube(url)))
  }
  const file = list(outDir).find((f) => /^video\.(mp4|webm|mov|m4v)$/i.test(f))
  // Filter (Länge) oder Größe greifen ohne Fehlercode: dann liegt keine Datei da.
  if (!file) throw new Error(ytdlpError(out, false, isYoutube(url)))
  return file
}
