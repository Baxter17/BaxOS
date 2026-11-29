// Packt fertige Bildgrößen in die Icon-Formate von Windows (ICO) und macOS (ICNS). Reines Node, ohne Abhängigkeiten.

/** Größen im Windows-Icon (Taskleiste, Startmenü, Desktop, Installer). */
export const ICO_GROESSEN = [16, 20, 24, 32, 40, 48, 64, 128, 256]

/** Einträge im macOS-Icon: Kennung und Kantenlänge in Pixeln. */
export const ICNS_EINTRAEGE = [
  ['icp4', 16],
  ['icp5', 32],
  ['ic11', 32],
  ['ic12', 64],
  ['ic07', 128],
  ['ic08', 256],
  ['ic13', 256],
  ['ic09', 512],
  ['ic14', 512],
  ['ic10', 1024]
]

/** Ein unkomprimiertes Bild im ICO (BGRA, von unten nach oben, plus leere Maske): das lesen auch NSIS und ältere Programme. */
function dib(bgra, n) {
  const kopf = Buffer.alloc(40)
  kopf.writeUInt32LE(40, 0)
  kopf.writeInt32LE(n, 4)
  kopf.writeInt32LE(n * 2, 8)
  kopf.writeUInt16LE(1, 12)
  kopf.writeUInt16LE(32, 14)
  const zeilen = []
  for (let y = n - 1; y >= 0; y--) zeilen.push(bgra.subarray(y * n * 4, (y + 1) * n * 4))
  return Buffer.concat([kopf, ...zeilen, Buffer.alloc(Math.ceil(n / 32) * 4 * n)])
}

/** @param {{ groesse: number, png: Buffer, bgra: Buffer }[]} bilder bgra ohne vormultipliziertes Alpha */
export function ico(bilder) {
  const daten = bilder.map((b) => (b.groesse >= 256 ? b.png : dib(b.bgra, b.groesse)))
  const kopf = Buffer.alloc(6 + 16 * bilder.length)
  kopf.writeUInt16LE(1, 2)
  kopf.writeUInt16LE(bilder.length, 4)
  let ab = kopf.length
  bilder.forEach((b, i) => {
    const p = 6 + 16 * i
    kopf[p] = b.groesse % 256
    kopf[p + 1] = b.groesse % 256
    kopf.writeUInt16LE(1, p + 4)
    kopf.writeUInt16LE(32, p + 6)
    kopf.writeUInt32LE(daten[i].length, p + 8)
    kopf.writeUInt32LE(ab, p + 12)
    ab += daten[i].length
  })
  return Buffer.concat([kopf, ...daten])
}

/** @param {(groesse: number) => Buffer} png */
export function icns(png) {
  const teile = ICNS_EINTRAEGE.map(([art, n]) => {
    const p = png(n)
    const kopf = Buffer.alloc(8)
    kopf.write(art, 0, 'ascii')
    kopf.writeUInt32BE(p.length + 8, 4)
    return Buffer.concat([kopf, p])
  })
  const kopf = Buffer.alloc(8)
  kopf.write('icns', 0, 'ascii')
  kopf.writeUInt32BE(8 + teile.reduce((s, t) => s + t.length, 0), 4)
  return Buffer.concat([kopf, ...teile])
}
