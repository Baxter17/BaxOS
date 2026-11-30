import { describe, expect, it } from 'vitest'
import { pathToFileURL } from 'node:url'
import { join, resolve } from 'node:path'
// @ts-expect-error reines JS-Modul
import { packRoot, packVersion } from '../scripts/pack-root.mjs'
import pkg from '../package.json'

describe('pack-root', () => {
  it('nimmt den Ordner über scripts/, unabhängig vom Arbeitsverzeichnis', () => {
    const url = pathToFileURL(join(resolve('.'), 'scripts', 'pack-update.mjs')).href
    expect(resolve(packRoot(url))).toBe(resolve('.'))
  })
  it('liest die Version aus der package.json dieses Checkouts', () => {
    expect(packVersion(resolve('.'))).toBe(pkg.version)
  })
})
