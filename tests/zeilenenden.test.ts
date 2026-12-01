import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/** Windows holt Dateien sonst mit CRLF: Vorlagen und Skills kämen so in den Installer und würden anders gelesen. */
describe('Zeilenenden', () => {
  const wurzel = join(__dirname, '..')
  it('.gitattributes legt LF für alle Textdateien fest', () => {
    expect(readFileSync(join(wurzel, '.gitattributes'), 'utf8')).toMatch(/^\* text=auto eol=lf$/m)
  })
  it('Skills und Vorlagen in resources haben LF', () => {
    const md = readdirSync(join(wurzel, 'resources'), { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.md'))
    expect(md.length).toBeGreaterThan(2)
    for (const f of md) expect(readFileSync(join(wurzel, 'resources', f), 'utf8').includes('\r\n'), `${f} hat CRLF: im Projektordner „npm run zeilenenden“ ausführen (npm run release:lokal macht das selbst)`).toBe(false)
  })
})
