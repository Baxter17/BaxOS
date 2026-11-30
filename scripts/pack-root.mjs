// Projektordner des Pack-Skripts: immer der Ordner über scripts/, nie das aktuelle Arbeitsverzeichnis.
// So liest der Bau die Version aus der package.json desselben Checkouts, in dem das Skript liegt.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const packRoot = (metaUrl) => join(dirname(fileURLToPath(metaUrl)), '..')
export const packVersion = (root) => JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version
