import { compileFunction } from 'node:vm'
import { readFile } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { BrowserWindow, nativeImage, screen, session, type NativeImage, type Session } from 'electron'
import { join, resolve, sep } from 'node:path'
import { hideMark, MARK_BITS, readMark, type FrameSource, type RenderPlan } from './video'

/*
 * ABSCHOTTUNG: Freie Szenen enthalten Code der Agenten. Das Render-Fenster läuft darum in einer eigenen
 * Sitzung (nur im Speicher), die nur die Vorlage und die Dateien des Plans laden darf: kein Netz, keine
 * anderen Dateien der Festplatte (sonst ließen sich fremde Bilder über Probebilder auslesen), keine Rechte.
 * 3D-Modelle kommen über ein eigenes Schema (GLB_SCHEME) mit Einmal-Kennung statt als Base64 im Plan.
 */
export const GLB_SCHEME = 'baxglb'
export const VIDEO_PARTITION = 'baxos-video'
const norm = (p: string): string => (process.platform === 'win32' ? resolve(p).toLowerCase() : resolve(p))
const allowFiles = new Map<string, number>()
const allowDirs = new Map<string, number>()
const glbFiles = new Map<string, string>()
const bump = (m: Map<string, number>, k: string, d: number): void => {
  const n = (m.get(k) ?? 0) + d
  if (n > 0) m.set(k, n)
  else m.delete(k)
}
/** Darf das Render-Fenster diese Adresse laden? */
export function videoUrlAllowed(url: string): boolean {
  if (url.startsWith('data:') || url.startsWith('blob:') || url.startsWith(`${GLB_SCHEME}:`) || url.startsWith('devtools:')) return true
  if (!url.startsWith('file:')) return false
  let p: string
  try {
    p = norm(fileURLToPath(url))
  } catch {
    return false
  }
  if (allowFiles.has(p)) return true
  for (const d of allowDirs.keys()) if (p === d || p.startsWith(d + sep)) return true
  return false
}
let videoSes: Session | null = null
function videoSession(): Session {
  if (videoSes) return videoSes
  const ses = session.fromPartition(VIDEO_PARTITION)
  ses.webRequest.onBeforeRequest((d, cb) => cb({ cancel: !videoUrlAllowed(d.url) }))
  ses.setPermissionRequestHandler((_w, _p, cb) => cb(false))
  ses.setPermissionCheckHandler(() => false)
  ses.protocol.handle(GLB_SCHEME, async (req) => {
    const token = new URL(req.url).pathname.replace(/^\/+/, '')
    const f = glbFiles.get(token)
    if (!f) return new Response('', { status: 404 })
    return new Response(await readFile(f), { headers: { 'content-type': 'model/gltf-binary', 'access-control-allow-origin': '*' } })
  })
  videoSes = ses
  return ses
}
/** Erlaubte Dateien eines Plans freischalten; gibt den Plan mit GLB-Adressen und eine Freigabe zurück. */
function allowPlan(resDir: string, plan: RenderPlan): { plan: RenderPlan; release: () => void } {
  const files: string[] = []
  const tokens: string[] = []
  const toPath = (u: string): string | null => {
    try {
      return u.startsWith('file:') ? norm(fileURLToPath(u)) : null
    } catch {
      return null
    }
  }
  const assets = plan.assets.map((a) => {
    if (!a) return a
    for (const u of [a.src, ...(a.srcs ?? []), ...(a.frames ?? []), ...Object.values(a.map ?? {})]) {
      const p = u ? toPath(u) : null
      if (p) files.push(p)
    }
    if (!a.glbs) return a
    const glbs: Record<string, string> = {}
    for (const [id, u] of Object.entries(a.glbs)) {
      const p = toPath(u)
      if (!p) continue
      const t = randomBytes(16).toString('hex')
      glbFiles.set(t, p)
      tokens.push(t)
      glbs[id] = `${GLB_SCHEME}://m/${t}`
    }
    return { ...a, glbs }
  })
  const dir = norm(resDir)
  bump(allowDirs, dir, 1)
  for (const f of files) bump(allowFiles, f, 1)
  let done = false
  return {
    plan: { ...plan, assets },
    release: () => {
      if (done) return
      done = true
      bump(allowDirs, dir, -1)
      for (const f of files) bump(allowFiles, f, -1)
      for (const t of tokens) glbFiles.delete(t)
    }
  }
}

/**
 * Unsichtbares Fenster (Offscreen-Rendering, Faktor 1) mit der Videovorlage aus resources/video.
 * Kein Node, Sandbox, keine Navigation. Damit nie ein altes Bild im Video landet, malt die Vorlage die
 * Bildnummer als Marke in die unterste Zeile; BaxOS nimmt erst das paint-Bild mit der richtigen Nummer.
 */
/**
 * Verkleinerung des Fensters: Windows begrenzt auch unsichtbare Fenster auf die Bildschirmhöhe (1080 × 1920
 * wurde dort 1080 × 1032). Darum ist das Fenster k-mal kleiner, die Seite mit Zoom 1/k gleich aufgebaut und
 * mit Gerätefaktor k gemalt: Das Bild hat wieder genau w × h Pixel, scharf. k teilt Breite und Höhe ohne Rest.
 */
export function renderScale(w: number, h: number, maxW: number, maxH: number): number {
  for (const k of [1, 2, 3, 4, 5, 6]) if (w % k === 0 && h % k === 0 && w / k <= maxW && h / k <= maxH) return k
  return 6
}

export async function openFrameSource(resDir: string, plan0: RenderPlan): Promise<FrameSource & { image(t: number): Promise<NativeImage> }> {
  const { plan, release } = allowPlan(resDir, plan0)
  const area = screen.getPrimaryDisplay().workAreaSize
  const forced = Number(process.env.BAXOS_VIDEO_SCALE)
  const k = forced >= 1 && forced <= 6 ? forced : renderScale(plan.w, plan.h, area.width - 40, area.height - 40)
  const win = new BrowserWindow({
    show: false,
    width: plan.w / k,
    height: plan.h / k,
    useContentSize: true,
    enableLargerThanScreen: true,
    frame: false,
    webPreferences: { offscreen: { deviceScaleFactor: k }, zoomFactor: 1 / k, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, spellcheck: false, session: videoSession() }
  })
  win.on('closed', release)
  // Kein WebRTC über UDP (sonst ginge Code der freien Szenen an der Sperre vorbei ins Netz).
  win.webContents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  win.webContents.setFrameRate(60)
  const { w, h } = plan
  let want = -1
  let pending: { resolve: (b: Buffer) => void; reject: (e: Error) => void } | null = null
  let broken: Error | null = null
  const fail = (e: Error): void => {
    broken = e
    const p = pending
    pending = null
    p?.reject(e)
  }
  win.webContents.on('render-process-gone', (_e, d) => fail(new Error(`Die Videovorlage ist abgestürzt (${d.reason}).`)))
  win.webContents.on('paint', (_e, _dirty, img) => {
    if (!pending) return
    const size = img.getSize()
    // Kein Strecken: Ein kleineres Bild hieße, die Bühne ist abgeschnitten.
    if (size.width !== w || size.height !== h) return fail(new Error(`Das Renderfenster hat ${size.width}×${size.height} statt ${w}×${h} Pixel.`))
    const b = img.toBitmap()
    if (b.length !== w * h * 4 || readMark(b, w, h) !== want) return
    const p = pending
    pending = null
    p.resolve(b)
  })
  const withTimeout = <T>(p: Promise<T>, ms: number, msg: string): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(msg)), ms)
      p.then(
        (v) => (clearTimeout(t), resolve(v)),
        (e: unknown) => (clearTimeout(t), reject(e instanceof Error ? e : new Error(String(e))))
      )
    })
  try {
    await win.loadFile(join(resDir, 'index.html'))
    win.setContentSize(w / k, h / k)
    win.webContents.setZoomFactor(1 / k)
    // FREIE SZENEN: Code des Teams als Funktion je Szene. executeJavaScript statt Inline-Skript, weil die
    // Vorlage per CSP nur Skripte aus Dateien lädt; Netz und Navigation bleiben gesperrt.
    for (const [i, sz] of plan.szenen.entries()) {
      if (sz.typ !== 'frei') continue
      // Genau ein Funktionsrumpf (compileFunction), sonst könnte Code aus dem Rumpf ausbrechen und beim
      // Einsetzen schon laufen. executeJavaScript meldet Syntaxfehler sonst nur als „Script failed to execute“.
      try {
        compileFunction(sz.js, ['root', 'api'])
      } catch (e) {
        throw new Error(`Szene ${i + 1} (frei): Fehler im js: ${e instanceof Error ? e.message : String(e)}`)
      }
      await withTimeout(win.webContents.executeJavaScript(`(window.__FREI = window.__FREI || {})[${i}] = function (root, api) {${sz.js}\n};\n1`), 20_000, `Szene ${i + 1} (frei): Code lässt sich nicht laden (Zeitlimit).`)
    }
    const ok = await withTimeout(win.webContents.executeJavaScript(`window.PLAN = ${JSON.stringify(plan)}; window.__init().then(() => window.__ready).then((v) => v, (e) => 'FEHLER:' + ((e && e.message) || e))`), 90_000, 'Die Videovorlage lud nicht (Zeitlimit).')
    if (typeof ok === 'string' && ok.startsWith('FEHLER:')) throw new Error(ok.slice(7))
    if (ok !== true) throw new Error('Die Videovorlage ließ sich nicht starten.')
  } catch (e) {
    win.destroy()
    throw e
  }
  let n = 0
  const grab = async (t: number): Promise<Buffer> => {
    if (broken) throw broken
    n = (n + 1) % (1 << MARK_BITS)
    want = n
    // render(t) darf ein Promise liefern (Clip-Bilder werden nachgeladen). Danach Marke setzen und auf das passende paint warten.
    const r = await withTimeout(win.webContents.executeJavaScript(`Promise.resolve().then(() => window.render(${Number(t).toFixed(4)})).then(() => { window.__mark(${n}); return 1 }, (e) => 'FEHLER:' + ((e && e.message) || e))`), 20_000, 'Die Videovorlage antwortet nicht mehr.')
    if (typeof r === 'string' && r.startsWith('FEHLER:')) throw new Error(r.slice(7))
    const got = new Promise<Buffer>((resolve, reject) => {
      pending = { resolve, reject }
      let tries = 0
      const again = (): void => {
        if (pending?.resolve !== resolve) return
        if (++tries > 20) return fail(new Error('Die Videovorlage malt nicht mehr.'))
        win.webContents.invalidate()
        setTimeout(again, 150)
      }
      setTimeout(again, 150)
    })
    win.webContents.invalidate()
    const b = await got
    hideMark(b, w, h)
    return b
  }
  return {
    image: async (t) => nativeImage.createFromBitmap(await grab(t), { width: w, height: h }),
    frame: grab,
    close: () => {
      if (!win.isDestroyed()) win.destroy()
    }
  }
}
