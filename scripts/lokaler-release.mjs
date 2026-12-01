// Lokaler Release für Windows: Typecheck, Tests, Build, Installer, dann Prüfung der Dateien.
// Aufruf: npm run release:lokal
// Lädt nichts hoch, pusht nicht, braucht keine Zugangsdaten. Das Anlegen des Releases bleibt bei Thomas.
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { packRoot, packVersion } from './pack-root.mjs'
import { erwarteteDateien, groesseText, pruefeRelease } from './release-pruefung.mjs'
import { gitIn, korrigiereZeilenenden } from './zeilenenden.mjs'

const wurzel = resolve(packRoot(import.meta.url))
const version = packVersion(wurzel)
const ordner = join(wurzel, 'dist')
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm'
const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx'

const abbruch = (text) => {
  console.error(`\nABBRUCH: ${text}`)
  process.exit(1)
}

const schritt = (nr, name, cmd, args, env = {}) => {
  console.log(`\n[${nr}/5] ${name}`)
  const r = spawnSync(cmd, args, { cwd: wurzel, stdio: 'inherit', shell: process.platform === 'win32', env: { ...process.env, ...env } })
  if (r.status !== 0) abbruch(`${name} ist fehlgeschlagen.`)
}

if (process.platform !== 'win32') abbruch('Dieses Skript baut den Windows-Installer und läuft nur unter Windows.')
if (!existsSync(join(wurzel, 'node_modules'))) abbruch('node_modules fehlt. Erst „npm ci“ ausführen.')

console.log(`BaxOS ${version}: lokaler Release aus ${wurzel}`)

// Alte Dateien dieser Version entfernen, damit nur frisch gebaute die Prüfung bestehen.
const soll = erwarteteDateien(version)
for (const name of Object.values(soll)) rmSync(join(ordner, name), { force: true })

// CRLF-Altbestand aus der Zeit vor der .gitattributes auf LF bringen, sonst scheitert der Zeilenenden-Test und der Installer
// bekäme Skills mit CRLF. Fasst nur Dateien ohne lokale Änderung an.
console.log('\n[0/5] Zeilenenden prüfen')
const zeilen = korrigiereZeilenenden(gitIn(wurzel), (t) => console.log(`  ${t}`))
if (!zeilen.ok) abbruch(zeilen.meldung)
if (zeilen.korrigiert.length === 0) console.log('  Nichts zu korrigieren')

schritt(1, 'Typecheck', npm, ['run', 'typecheck'])
schritt(2, 'Tests', npm, ['test'])
schritt(3, 'Build', npm, ['run', 'build'])
// latest.yml entsteht nur mit einem publish-Eintrag. Er gilt nur für diesen Aufruf (nichts wird veröffentlicht, package.json bleibt gleich).
const url = 'https://github.com/Baxter17/baxos/releases/latest/download'
schritt(4, 'Installer paketieren', npx, ['electron-builder', '--win', 'nsis', '--publish', 'never', '-c.publish.provider=generic', `-c.publish.url=${url}`], {
  CSC_IDENTITY_AUTO_DISCOVERY: 'false'
})

console.log('\n[5/5] Dateien prüfen')
const ergebnis = await pruefeRelease({ ordner, version })
for (const h of ergebnis.hinweise) console.warn(`Hinweis: ${h}`)
if (!ergebnis.ok) {
  for (const f of ergebnis.fehler) console.error(`  - ${f}`)
  abbruch('Die Release-Dateien sind unvollständig oder passen nicht zu package.json.')
}

console.log(`\nFERTIG. Version ${version}`)
console.log(`Ordner: ${ordner}`)
for (const d of ergebnis.dateien) console.log(`  ${d.name}  (${groesseText(d.groesse)})`)
console.log('\nNichts wurde hochgeladen oder gepusht. Das Release legst du selbst an.')
if (existsSync(join(ordner, 'update.json'))) {
  const u = JSON.parse(readFileSync(join(ordner, 'update.json'), 'utf8'))
  if (u.version !== version) console.warn(`Hinweis: dist/update.json nennt ${u.version}. Für das Code-Update „node scripts/pack-update.mjs“ ausführen.`)
}
