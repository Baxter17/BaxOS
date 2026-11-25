// Baut aus resources/video/motive/* das Modul src/shared/videoMotive.gen.ts (Motiv-Bibliothek der Video-Engine).
// Aufruf: npm run vendor:motive. Ordner mit _ am Anfang sind gemeinsame Teile (_kit, _vorspann.js, _basis.css, _handy.css).
import { readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const dir = join(root, 'resources/video/motive')
// Zeilenenden vereinheitlichen (Windows-Checkout mit CRLF ergibt sonst eine andere Datei).
const lies = (...p) => readFileSync(join(dir, ...p), 'utf8').replace(/\r\n/g, '\n')
const kit = (s) => s.replace(/\{\{kit:([a-z0-9.-]+)\}\}/g, (_, f) => kit(lies('_kit', f)))
const motive = {}
for (const name of readdirSync(dir).filter((n) => !n.startsWith('_')).sort()) {
  if (!existsSync(join(dir, name, 'motiv.json'))) continue
  const meta = JSON.parse(lies(name, 'motiv.json'))
  const roh = lies(name, 'szene.html').trim()
  const handy = roh.includes('{{kit:handy-')
  const html = kit(roh)
  const css = [lies('_basis.css'), handy ? lies('_kit', 'designb.css') + '\n' + lies('_handy.css') : '', lies(name, 'szene.css')].join('\n').trim()
  const js = lies('_vorspann.js') + '\n' + lies(name, 'szene.js')
  motive[name] = { ...meta, html, css, js }
}
const out = `// Erzeugt von scripts/build-motive.mjs aus resources/video/motive. Nicht von Hand ändern.\n/* eslint-disable */\nexport const MOTIVE: Record<string, MotivDef> = ${JSON.stringify(motive)}\n\nexport type MotivParam =\n  | { art: 'text'; max: number; pflicht?: boolean; standard?: string }\n  | { art: 'farbe'; standard: string }\n  | { art: 'zahl'; min: number; max: number; standard: number }\n  | { art: 'wahl'; werte: string[]; standard: string }\n  | { art: 'liste'; min: number; max: number; eintrag: number; pflicht?: boolean; standard: string[] }\n  | { art: 'eintraege'; min: number; max: number; felder: Record<string, number | 'zahl'>; standard: Record<string, string | number>[] }\n  | { art: 'karte' }\nexport type MotivDef = { beschreibung: string; dauer: number | { basis: number; je: Record<string, number> }; params: Record<string, MotivParam>; html: string; css: string; js: string }\n`
const ziel = join(root, 'src/shared/videoMotive.gen.ts')
if (process.argv.includes('--pruefen')) {
  if (!existsSync(ziel) || readFileSync(ziel, 'utf8').replace(/\r\n/g, '\n') !== out) { console.error('videoMotive.gen.ts ist veraltet: npm run vendor:motive'); process.exit(1) }
  process.exit(0)
}
writeFileSync(ziel, out)
console.log('Motive:', Object.keys(motive).map((k) => `${k} (${motive[k].html.length + motive[k].css.length + motive[k].js.length} Zeichen)`).join(', '))
