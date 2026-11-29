// Erzeugt alle Logo-Dateien aus resources/logo/baxos-logo.svg: npx electron scripts/build-logo.mjs
// Electron zeichnet das SVG in jeder Größe selbst (Chromium), es braucht keine weitere Abhängigkeit.
import { app, BrowserWindow } from 'electron'
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ICNS_EINTRAEGE, ICO_GROESSEN, icns, ico } from './logoDateien.mjs'

const root = join(import.meta.dirname, '..')
const ziel = join(root, 'resources', 'logo')
const cloud = join(root, 'cloud', 'public')
const svgDatei = join(ziel, 'baxos-logo.svg')
/** Grund der Cloud-Icons: Handys brauchen eine deckende Fläche, es gilt die Farbe aus dem Manifest. */
const grund = JSON.parse(readFileSync(join(cloud, 'manifest.webmanifest'), 'utf8')).background_color

/** Zeichnet das SVG in n × n Pixeln und liefert PNG und Rohdaten. */
async function zeichne(win, n, farbe) {
  const r = await win.webContents.executeJavaScript(`(async () => {
    const im = new Image()
    im.src = ${JSON.stringify(`data:image/svg+xml;base64,${readFileSync(svgDatei).toString('base64')}`)}
    await im.decode()
    const c = document.createElement('canvas')
    c.width = c.height = ${n}
    const x = c.getContext('2d')
    ${farbe ? `x.fillStyle = ${JSON.stringify(farbe)}; x.fillRect(0, 0, ${n}, ${n})` : ''}
    x.drawImage(im, 0, 0, ${n}, ${n})
    return { png: c.toDataURL('image/png').split(',')[1], rgba: Array.from(x.getImageData(0, 0, ${n}, ${n}).data) }
  })()`)
  const bgra = Buffer.from(r.rgba)
  for (let i = 0; i < bgra.length; i += 4) [bgra[i], bgra[i + 2]] = [bgra[i + 2], bgra[i]]
  return { groesse: n, png: Buffer.from(r.png, 'base64'), bgra }
}

async function los() {
  await app.whenReady()
  const win = new BrowserWindow({ show: false })
  await win.loadURL('about:blank')
  const bilder = new Map()
  for (const n of new Set([...ICO_GROESSEN, ...ICNS_EINTRAEGE.map((e) => e[1])])) bilder.set(n, await zeichne(win, n))
  writeFileSync(join(ziel, 'baxos-logo.png'), bilder.get(1024).png)
  writeFileSync(join(ziel, 'baxos-logo.ico'), ico(ICO_GROESSEN.map((n) => bilder.get(n))))
  writeFileSync(join(ziel, 'baxos-logo.icns'), icns((n) => bilder.get(n).png))
  // --cloud: auch die Icons der Cloud-Seite (Favicon, Handy-Startbildschirm).
  if (process.argv.includes('--cloud')) {
    copyFileSync(svgDatei, join(cloud, 'icon.svg'))
    for (const n of [192, 512]) writeFileSync(join(cloud, `icon-${n}.png`), (await zeichne(win, n, grund)).png)
  }
}

los().then(
  () => app.exit(0),
  (err) => {
    console.error(err)
    app.exit(1)
  }
)
