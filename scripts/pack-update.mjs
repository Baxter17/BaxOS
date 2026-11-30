// Packt den Programmcode (out/, resources/) als kleines Update-Paket für den Knopf „Aktualisieren“ in der App.
// Aufruf nach dem Build: node scripts/pack-update.mjs  →  dist/baxos-code.json.gz und dist/update.json
import { createHash } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, posix, relative, sep } from 'node:path'
import { gzipSync } from 'node:zlib'
import { packRoot } from './pack-root.mjs'

const root = packRoot(import.meta.url)
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const electron = JSON.parse(readFileSync(join(root, 'node_modules/electron/package.json'), 'utf8')).version
const files = []
const walk = (dir) => {
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) walk(full)
    else files.push({ path: relative(root, full).split(sep).join(posix.sep), data: readFileSync(full).toString('base64') })
  }
}
for (const dir of ['out', 'resources']) walk(join(root, dir))
const bundle = gzipSync(Buffer.from(JSON.stringify({ version: pkg.version, files })), { level: 9 })
const deps = createHash('sha256').update(JSON.stringify(Object.entries(pkg.dependencies ?? {}).sort())).digest('hex')
mkdirSync(join(root, 'dist'), { recursive: true })
writeFileSync(join(root, 'dist/baxos-code.json.gz'), bundle)
writeFileSync(join(root, 'dist/update.json'), JSON.stringify({ version: pkg.version, sha256: createHash('sha256').update(bundle).digest('hex'), size: bundle.length, deps, electron, files: files.length }, null, 2))
console.log(`Update-Paket ${pkg.version}: ${files.length} Dateien, ${(bundle.length / 1024 / 1024).toFixed(2)} MB`)
