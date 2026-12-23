import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const yml = readFileSync('.github/workflows/build.yml', 'utf8')
const job = (name: string): string => yml.split(/^ {2}(?=\w[\w-]*:$)/m).find((b) => b.startsWith(`${name}:`)) ?? ''

describe('Workflow Installer bauen', () => {
  it('Mac-Fehler blockiert das Release nicht, Windows bleibt Pflicht', () => {
    const build = job('build')
    expect(build).toContain("continue-on-error: ${{ matrix.os == 'macos-latest' }}")
    expect(build).toContain('windows-latest')
    expect(job('release')).toMatch(/needs: build\s/)
  })

  it('Release-Job bricht ohne Mac-Dateien nicht ab', () => {
    const release = job('release')
    expect(release).toMatch(/download-artifact@v4\s+continue-on-error: true/)
    expect(release).toContain('shopt -s nullglob')
    expect(release).toContain('installer/*.dmg installer/*.exe')
  })
})
