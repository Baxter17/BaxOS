import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// Eigene Symbole: Die Regeln aus ICONS.md, die man an den Dateien prüfen kann.
const DIR = join(__dirname, '../src/renderer/src/assets/icons')
const files = readdirSync(DIR).filter((f) => f.endsWith('.svg'))
const TEAM = ['code', 'nib', 'megaphone', 'document', 'check', 'window', 'cube', 'spark']

describe('BaxOS-Symbole', () => {
  it('es gibt den ganzen Satz', () => {
    expect(files.length).toBe(24)
  })
  it.each(files)('%s hält die Regeln ein', (f) => {
    const s = readFileSync(join(DIR, f), 'utf8')
    const n = TEAM.includes(f.replace('.svg', '')) ? 16 : 18
    expect(s).toContain(`viewBox="0 0 ${n} ${n}"`)
    expect(s).toContain('stroke-width="1.5"')
    expect(s).toContain('stroke-linecap="round"')
    // Nur currentColor, keine festen Farben, keine IDs (doppelt eingebettet brächen sie)
    expect(s).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(/i)
    expect(s).not.toMatch(/\bid=|<mask|<clipPath|<filter|Gradient/)
  })
  it('die Komponenten decken jede Datei ab', () => {
    const tsx = readFileSync(join(__dirname, '../src/renderer/src/icons.tsx'), 'utf8')
    for (const f of files) {
      const k = f.replace('.svg', '')
      expect(tsx).toContain(`export const Icon${k[0].toUpperCase()}${k.slice(1)} =`)
    }
  })
})
