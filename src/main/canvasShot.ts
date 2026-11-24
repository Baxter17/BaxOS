import { BrowserWindow, nativeImage, screen } from 'electron'
import { join } from 'node:path'
import { hideMark, readMark } from './video'

/*
 * Canvas-Element als Bild: Das gespeicherte (bereits gesäuberte) HTML und CSS mit den Tokens seines
 * Design-Systems in einem unsichtbaren Fenster malen. Damit zeigen Videos echte Screens aus dem Design-File
 * statt erfundener Bilder. Gleiche Technik wie die Videovorlage (videoWindow.ts): Seite aus resources/video,
 * Inhalt per Skript, Bildnummer als Marke, nur das passende paint-Bild zählt.
 */

const BASE = 'body{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;font-size:15px;color:#111827}'

/** Verkleinerung k: Fenster k-mal kleiner, Seite mit zoom 1/k, Gerätefaktor dsf·k. Windows begrenzt sonst auf den Bildschirm. */
export function shotScale(w: number, h: number, maxW: number, maxH: number): number {
  let k = 1
  while ((w / k > maxW || h / k > maxH) && k < 8) k++
  return k
}

export async function shootElement(o: { resDir: string; html: string; css: string; vars: string; w: number; h: number }): Promise<Buffer> {
  const w = Math.max(40, Math.round(o.w))
  const h = Math.max(40, Math.round(o.h))
  // Kleine Screens doppelt scharf, große (über 1200 px) in Originalgröße.
  const dsf = Math.max(w, h) <= 1200 ? 2 : 1
  const area = screen.getPrimaryDisplay().workAreaSize
  const k = shotScale(w, h, area.width - 40, area.height - 40)
  const pw = Math.round(w * dsf)
  const ph = Math.round(h * dsf)
  const win = new BrowserWindow({
    show: false,
    width: Math.ceil(w / k),
    height: Math.ceil(h / k),
    useContentSize: true,
    enableLargerThanScreen: true,
    frame: false,
    webPreferences: { offscreen: { deviceScaleFactor: dsf * k }, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, spellcheck: false }
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  win.webContents.setFrameRate(60)
  const want = 1 + Math.floor(Math.random() * 60000)
  // Die Marke braucht 256 px Breite; schmalere Elemente nehmen das erste Bild nach dem Setzen des Inhalts.
  const marked = pw >= 256
  let ready = false
  try {
    const got = new Promise<Buffer>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Der Screen wurde nicht gemalt.')), 20_000)
      win.webContents.on('paint', (_e, _d, img) => {
        const s = img.getSize()
        if (s.width !== pw || s.height !== ph) return
        const b = img.toBitmap()
        if (marked ? readMark(b, pw, ph) !== want : !ready) return
        clearTimeout(timer)
        resolve(Buffer.from(b))
      })
    })
    got.catch(() => undefined)
    await win.loadFile(join(o.resDir, 'shot.html'))
    win.setContentSize(Math.ceil(w / k), Math.ceil(h / k))
    await win.webContents.executeJavaScript(`window.__shot(${JSON.stringify({ html: o.html, css: `${BASE}\n${o.vars}\n${o.css}`, w, h, zoom: 1 / k, scale: dsf })}).then(() => { window.__mark(${want}); return 1 })`)
    ready = true
    const again = setInterval(() => !win.isDestroyed() && win.webContents.invalidate(), 200)
    win.webContents.invalidate()
    let b: Buffer
    try {
      b = await got
    } finally {
      clearInterval(again)
    }
    if (marked) hideMark(b, pw, ph)
    return nativeImage.createFromBitmap(b, { width: pw, height: ph }).toPNG()
  } finally {
    if (!win.isDestroyed()) win.destroy()
  }
}
