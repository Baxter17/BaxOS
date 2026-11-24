import { BrowserWindow, nativeImage, type NativeImage } from 'electron'
import { join } from 'node:path'
import { hideMark, MARK_BITS, readMark, type FrameSource, type RenderPlan } from './video'

/**
 * Unsichtbares Fenster (Offscreen-Rendering, Faktor 1) mit der Videovorlage aus resources/video.
 * Kein Node, Sandbox, keine Navigation. Damit nie ein altes Bild im Video landet, malt die Vorlage die
 * Bildnummer als Marke in die unterste Zeile; BaxOS nimmt erst das paint-Bild mit der richtigen Nummer.
 */
export async function openFrameSource(resDir: string, plan: RenderPlan): Promise<FrameSource & { image(t: number): Promise<NativeImage> }> {
  const win = new BrowserWindow({
    show: false,
    width: plan.w,
    height: plan.h,
    useContentSize: true,
    enableLargerThanScreen: true,
    frame: false,
    webPreferences: { offscreen: { deviceScaleFactor: 1 }, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, spellcheck: false }
  })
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
    win.setContentSize(w, h)
    const ok = await withTimeout(win.webContents.executeJavaScript(`window.PLAN = ${JSON.stringify(plan)}; window.__init().then(() => window.__ready)`), 60_000, 'Die Videovorlage lud nicht (Zeitlimit).')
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
    await withTimeout(win.webContents.executeJavaScript(`Promise.resolve(window.render(${Number(t).toFixed(4)})).then(() => { window.__mark(${n}); return 1 })`), 20_000, 'Die Videovorlage antwortet nicht mehr.')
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
