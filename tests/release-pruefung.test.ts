import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
// @ts-expect-error reines JS-Modul
import { erwarteteDateien, leseLatest, pruefeRelease } from '../scripts/release-pruefung.mjs'

const latestText = (version: string, datei: string, sha = 'abc==') =>
  `version: ${version}\nfiles:\n  - url: ${datei}\n    sha512: ${sha}\n    size: 5\npath: ${datei}\nsha512: ${sha}\nreleaseDate: '2026-12-01T00:00:00.000Z'\n`

describe('release-pruefung', () => {
  let ordner = ''
  beforeEach(() => {
    ordner = mkdtempSync(join(tmpdir(), 'baxos-release-'))
  })
  afterEach(() => rmSync(ordner, { recursive: true, force: true }))

  const hash = async () => 'abc=='
  const fuelle = (version: string, yml = latestText(version, `BaxOS Setup ${version}.exe`)) => {
    const s = erwarteteDateien(version)
    writeFileSync(join(ordner, s.installer), 'datei')
    writeFileSync(join(ordner, s.blockmap), 'map')
    writeFileSync(join(ordner, s.latest), yml)
  }

  it('nennt die erwarteten Dateinamen zur Version', () => {
    expect(erwarteteDateien('0.54.0')).toEqual({
      installer: 'BaxOS Setup 0.54.0.exe',
      blockmap: 'BaxOS Setup 0.54.0.exe.blockmap',
      latest: 'latest.yml'
    })
  })

  it('liest latest.yml mit Leerzeichen im Dateinamen und Anführungszeichen', () => {
    const l = leseLatest("version: '0.54.0'\nfiles:\n  - url: BaxOS Setup 0.54.0.exe\npath: BaxOS Setup 0.54.0.exe\nsha512: xyz\n")
    expect(l).toEqual({ version: '0.54.0', path: 'BaxOS Setup 0.54.0.exe', sha512: 'xyz', urls: ['BaxOS Setup 0.54.0.exe'] })
  })

  it('besteht, wenn alles vollständig ist und zur Version passt', async () => {
    fuelle('0.54.0')
    const r = await pruefeRelease({ ordner, version: '0.54.0', hash })
    expect(r.ok).toBe(true)
    expect(r.dateien.map((d: { name: string }) => d.name)).toHaveLength(3)
  })

  it('meldet fehlende Dateien', async () => {
    const r = await pruefeRelease({ ordner, version: '0.54.0', hash })
    expect(r.ok).toBe(false)
    expect(r.fehler.join('\n')).toContain('Fehlt (installer): BaxOS Setup 0.54.0.exe')
    expect(r.fehler.join('\n')).toContain('Fehlt (latest): latest.yml')
  })

  it('meldet einen fehlenden Ausgabeordner', async () => {
    const r = await pruefeRelease({ ordner: join(ordner, 'gibtsnicht'), version: '0.54.0', hash })
    expect(r.ok).toBe(false)
  })

  it('meldet eine latest.yml mit falscher Version', async () => {
    fuelle('0.54.0', latestText('0.53.0', 'BaxOS Setup 0.53.0.exe'))
    const r = await pruefeRelease({ ordner, version: '0.54.0', hash })
    expect(r.ok).toBe(false)
    expect(r.fehler.join('\n')).toContain('latest.yml nennt Version 0.53.0')
    expect(r.fehler.join('\n')).toContain('erwartet „BaxOS Setup 0.54.0.exe“')
  })

  it('meldet eine falsche Prüfsumme', async () => {
    fuelle('0.54.0')
    const r = await pruefeRelease({ ordner, version: '0.54.0', hash: async () => 'andere==' })
    expect(r.ok).toBe(false)
    expect(r.fehler.join('\n')).toContain('Prüfsumme')
  })

  it('meldet leere Dateien und warnt vor Resten anderer Versionen', async () => {
    fuelle('0.54.0')
    writeFileSync(join(ordner, 'BaxOS Setup 0.54.0.exe.blockmap'), '')
    writeFileSync(join(ordner, 'BaxOS Setup 0.53.0.exe'), 'alt')
    const r = await pruefeRelease({ ordner, version: '0.54.0', hash })
    expect(r.ok).toBe(false)
    expect(r.fehler.join('\n')).toContain('Leer (blockmap)')
    expect(r.hinweise.join('\n')).toContain('BaxOS Setup 0.53.0.exe')
  })
})
