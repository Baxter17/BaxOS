import { execFileSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'

// Windows und macOS unterscheiden bei Dateinamen nicht zwischen groß und klein. Zwei Dateien, die sich nur darin
// unterscheiden (etwa Motion.tsx und motion.ts), brechen dort den Build, unter Linux fällt es nicht auf.
describe('Dateinamen', () => {
  it('kein Name kommt in anderer Groß- und Kleinschreibung doppelt vor', () => {
    const files = execFileSync('git', ['ls-files'], { cwd: __dirname, encoding: 'utf8' }).split('\n').filter(Boolean)
    const seen = new Map<string, string>()
    const clash: string[] = []
    for (const f of files) {
      // Ohne Endung: Import-Pfade nennen keine Endung, also kollidieren auch Motion.tsx und motion.ts.
      const key = f.replace(/\.(tsx?|jsx?|mjs|cjs)$/, '').toLowerCase()
      const other = seen.get(key)
      if (other && other !== f) clash.push(`${other} ↔ ${f}`)
      else seen.set(key, f)
    }
    expect(clash).toEqual([])
  })
})
