// Ein Befehl für den lokalen Release aus dem gemergten main auf GitHub (Windows/PowerShell):
//   npm run release:main
// Ablauf: Arbeitskopie prüfen -> auf main wechseln -> origin/main per Fast-Forward holen -> npm ci -> release:lokal.
// Pusht nie, verwirft keine lokalen Änderungen, lädt nichts hoch.
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { packRoot, packVersion } from './pack-root.mjs'
import { aktualisiereMain } from './main-aktualisieren.mjs'

const wurzel = resolve(packRoot(import.meta.url))
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm'

const abbruch = (text) => {
  console.error(`\nABBRUCH: ${text}`)
  process.exit(1)
}

if (process.platform !== 'win32') abbruch('Dieses Skript baut den Windows-Installer und läuft nur unter Windows.')

const git = (args) => {
  const r = spawnSync('git', args, { cwd: wurzel, encoding: 'utf8' })
  return { status: r.status, stdout: r.stdout, stderr: r.error ? String(r.error.message) : r.stderr }
}

console.log(`BaxOS: main von GitHub holen und lokal bauen (${wurzel})`)
console.log('\n[1/3] Arbeitskopie prüfen, main aktualisieren')
const erg = aktualisiereMain(git, (t) => console.log(`  ${t}`))
if (!erg.ok) abbruch(erg.meldung)
console.log(erg.neu ? `  main steht jetzt auf ${erg.kurz} (vorher ${erg.vorher.slice(0, 7)})` : `  main war schon aktuell (${erg.kurz})`)

const lauf = (nr, name, args) => {
  console.log(`\n[${nr}/3] ${name}`)
  const r = spawnSync(npm, args, { cwd: wurzel, stdio: 'inherit', shell: true })
  if (r.status !== 0) abbruch(`${name} ist fehlgeschlagen.`)
}

lauf(2, 'Abhängigkeiten installieren (npm ci)', ['ci'])
lauf(3, 'Lokaler Release', ['run', 'release:lokal'])

const version = packVersion(wurzel)
const dist = join(wurzel, 'dist')
console.log('\n==== ERGEBNIS ====')
console.log(`Version: ${version}`)
console.log(`Commit:  ${erg.kurz} (main, Stand von GitHub)`)
console.log(`Dateien: ${dist}`)
if (existsSync(join(dist, 'update.json'))) {
  const u = JSON.parse(readFileSync(join(dist, 'update.json'), 'utf8'))
  if (u.version !== version) console.warn(`Hinweis: dist/update.json nennt ${u.version}. Für das Code-Update „node scripts/pack-update.mjs“ ausführen.`)
}
console.log('Nichts wurde hochgeladen oder gepusht.')
