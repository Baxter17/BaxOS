import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// Eigene Symbole: Die Regeln aus ICONS.md, die man an den Dateien prüfen kann.
const DIR = join(__dirname, '../src/renderer/src/assets/icons')
const files = readdirSync(DIR).filter((f) => f.endsWith('.svg'))
// Im 18er-Raster gezeichnet (Symbolleiste, Kennzahlen), alle anderen im 16er-Raster
const RAIL = ['search', 'dashboard', 'tray', 'calendar', 'bubble', 'pin', 'gallery', 'picture', 'film', 'motion', 'graph', 'mortarboard', 'sliders', 'chevrons', 'pulse', 'wallet']

describe('BaxOS-Symbole', () => {
  it('es gibt den ganzen Satz', () => {
    expect(files.length).toBe(121)
  })
  it.each(files)('%s hält die Regeln ein', (f) => {
    const s = readFileSync(join(DIR, f), 'utf8')
    const n = RAIL.includes(f.replace('.svg', '')) ? 18 : 16
    expect(s).toContain(`viewBox="0 0 ${n} ${n}"`)
    expect(s).toContain('stroke-width="1.5"')
    expect(s).toContain('stroke-linecap="round"')
    // Nur currentColor, keine festen Farben, keine IDs (doppelt eingebettet brächen sie)
    expect(s).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(/i)
    expect(s).not.toMatch(/\bid=|<mask|<clipPath|<filter|Gradient/)
  })
  it('der Renderer zeigt keine lucide-Symbole mehr, nur der Typ bleibt', () => {
    const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : /\.tsx?$/.test(e.name) ? [join(d, e.name)] : []))
    for (const file of walk(join(__dirname, '../src/renderer/src'))) {
      for (const m of readFileSync(file, 'utf8').matchAll(/import\s+(type\s+)?\{([^}]*)\}\s+from\s+'lucide-react'/g)) {
        const names = m[2].split(',').map((x) => x.trim()).filter(Boolean)
        expect(m[1] || names.every((x) => x.startsWith('type ')), file).toBeTruthy()
      }
    }
  })
  it('die Komponenten decken jede Datei ab', () => {
    const tsx = readFileSync(join(__dirname, '../src/renderer/src/icons.tsx'), 'utf8')
    for (const f of files) {
      const k = f.replace('.svg', '')
      expect(tsx).toContain(`export const Icon${k[0].toUpperCase()}${k.slice(1)} =`)
    }
  })
})
