import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
// @ts-expect-error reines JS-Modul
import { erwarteteDateien, leseLatest, pruefeRelease, releaseBefehl, releaseDateien, sha256Von } from '../scripts/release-pruefung.mjs'

const latestText = (version: string, datei: string, sha = 'abc==') =>
  `version: ${version}\nfiles:\n  - url: ${datei}\n    sha512: ${sha}\n    size: 5\npath: ${datei}\nsha512: ${sha}\nreleaseDate: '2026-12-01T00:00:00.000Z'\n`

describe('release-pruefung', () => {
  let ordner = ''
  beforeEach(() => {
    ordner = mkdtempSync(join(tmpdir(), 'baxos-release-'))
  })
  afterEach(() => rmSync(ordner, { recursive: true, force: true }))

  const hash = async () => 'abc=='
  const hash256 = async () => 'f00'
  const manifest = (version: string, extra: Record<string, unknown> = {}) => JSON.stringify({ version, sha256: 'f00', size: 5, ...extra })
  const fuelle = (version: string, yml = latestText(version, `BaxOS Setup ${version}.exe`), json = manifest(version)) => {
    const s = erwarteteDateien(version)
    writeFileSync(join(ordner, s.installer), 'datei')
    writeFileSync(join(ordner, s.blockmap), 'map')
    writeFileSync(join(ordner, s.latest), yml)
    writeFileSync(join(ordner, s.paket), 'paket')
    writeFileSync(join(ordner, s.manifest), json)
  }

  it('nennt die erwarteten Dateinamen zur Version', () => {
    expect(erwarteteDateien('0.54.0')).toEqual({
      installer: 'BaxOS Setup 0.54.0.exe',
      blockmap: 'BaxOS Setup 0.54.0.exe.blockmap',
      latest: 'latest.yml',
      manifest: 'update.json',
      paket: 'baxos-code.json.gz'
    })
  })

  it('liest latest.yml mit Leerzeichen im Dateinamen und Anführungszeichen', () => {
    const l = leseLatest("version: '0.54.0'\nfiles:\n  - url: BaxOS Setup 0.54.0.exe\npath: BaxOS Setup 0.54.0.exe\nsha512: xyz\n")
    expect(l).toEqual({ version: '0.54.0', path: 'BaxOS Setup 0.54.0.exe', sha512: 'xyz', urls: ['BaxOS Setup 0.54.0.exe'] })
  })

  it('besteht, wenn alles vollständig ist und zur Version passt', async () => {
    fuelle('0.54.0')
    const r = await pruefeRelease({ ordner, version: '0.54.0', hash, hash256 })
    expect(r.ok).toBe(true)
    expect(r.dateien.map((d: { name: string }) => d.name)).toHaveLength(5)
  })

  it('meldet fehlende Dateien', async () => {
    const r = await pruefeRelease({ ordner, version: '0.54.0', hash, hash256 })
    expect(r.ok).toBe(false)
    expect(r.fehler.join('\n')).toContain('Fehlt (installer): BaxOS Setup 0.54.0.exe')
    expect(r.fehler.join('\n')).toContain('Fehlt (latest): latest.yml')
    expect(r.fehler.join('\n')).toContain('Fehlt (manifest): update.json')
    expect(r.fehler.join('\n')).toContain('Fehlt (paket): baxos-code.json.gz')
  })

  it('meldet ein fehlendes Update-Paket, auch wenn der Installer da ist', async () => {
    fuelle('0.54.0')
    rmSync(join(ordner, 'update.json'))
    rmSync(join(ordner, 'baxos-code.json.gz'))
    const r = await pruefeRelease({ ordner, version: '0.54.0', hash, hash256 })
    expect(r.ok).toBe(false)
    expect(r.fehler).toEqual(['Fehlt (manifest): update.json', 'Fehlt (paket): baxos-code.json.gz'])
  })

  it('meldet eine update.json mit falscher Version, Größe oder Prüfsumme', async () => {
    fuelle('0.54.0', undefined, manifest('0.53.0', { size: 99 }))
    const r = await pruefeRelease({ ordner, version: '0.54.0', hash, hash256: async () => 'anders' })
    expect(r.ok).toBe(false)
    const text = r.fehler.join('\n')
    expect(text).toContain('update.json nennt Version 0.53.0')
    expect(text).toContain('Größe von baxos-code.json.gz')
    expect(text).toContain('Prüfsumme von baxos-code.json.gz')
  })

  it('meldet eine kaputte update.json', async () => {
    fuelle('0.54.0', undefined, '{kaputt')
    const r = await pruefeRelease({ ordner, version: '0.54.0', hash, hash256 })
    expect(r.fehler).toContain('update.json ist kein gültiges JSON')
  })

  it('rechnet SHA-256 wie pack-update.mjs (hex)', async () => {
    writeFileSync(join(ordner, 'x'), 'abc')
    expect(await sha256Von(join(ordner, 'x'))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  })

  it('nennt die Dateien fürs Release und den gh-Befehl mit Anführungszeichen um Namen mit Leerzeichen', () => {
    expect(releaseDateien('0.57.2')).toEqual(['baxos-code.json.gz', 'update.json', 'BaxOS Setup 0.57.2.exe'])
    const b = releaseBefehl({ version: '0.57.2', commit: 'abc123' })
    expect(b).toMatch(/^gh release create v0\.57\.2 dist\/baxos-code\.json\.gz dist\/update\.json "dist\/BaxOS Setup 0\.57\.2\.exe" --repo Baxter17\/baxos --target abc123 --title "BaxOS 0\.57\.2" /)
    expect(releaseBefehl({ version: '0.57.2', commit: '' })).not.toContain('--target')
  })

  it('meldet einen fehlenden Ausgabeordner', async () => {
    const r = await pruefeRelease({ ordner: join(ordner, 'gibtsnicht'), version: '0.54.0', hash, hash256 })
    expect(r.ok).toBe(false)
  })

  it('meldet eine latest.yml mit falscher Version', async () => {
    fuelle('0.54.0', latestText('0.53.0', 'BaxOS Setup 0.53.0.exe'))
    const r = await pruefeRelease({ ordner, version: '0.54.0', hash, hash256 })
    expect(r.ok).toBe(false)
    expect(r.fehler.join('\n')).toContain('latest.yml nennt Version 0.53.0')
    expect(r.fehler.join('\n')).toContain('erwartet „BaxOS Setup 0.54.0.exe“')
  })

  it('meldet eine falsche Prüfsumme', async () => {
    fuelle('0.54.0')
    const r = await pruefeRelease({ ordner, version: '0.54.0', hash: async () => 'andere==', hash256 })
    expect(r.ok).toBe(false)
    expect(r.fehler.join('\n')).toContain('Prüfsumme')
  })

  it('meldet leere Dateien und warnt vor Resten anderer Versionen', async () => {
    fuelle('0.54.0')
    writeFileSync(join(ordner, 'BaxOS Setup 0.54.0.exe.blockmap'), '')
    writeFileSync(join(ordner, 'BaxOS Setup 0.53.0.exe'), 'alt')
    const r = await pruefeRelease({ ordner, version: '0.54.0', hash, hash256 })
    expect(r.ok).toBe(false)
    expect(r.fehler.join('\n')).toContain('Leer (blockmap)')
    expect(r.hinweise.join('\n')).toContain('BaxOS Setup 0.53.0.exe')
  })
})
