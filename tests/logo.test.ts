import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { logoPfad } from '../src/main/logo'

const root = join(__dirname, '..')

describe('BaxOS-Logo Variante 2 (Weinrot)', () => {
  it('liegt als PNG (1024 × 1024) und SVG im Quelltext', () => {
    const png = readFileSync(logoPfad(root))
    expect(png.subarray(1, 4).toString()).toBe('PNG')
    expect(png.readUInt32BE(16)).toBe(1024)
    expect(png.readUInt32BE(20)).toBe(1024)
    const svg = readFileSync(join(root, 'resources', 'logo', 'baxos-logo.svg'), 'utf8')
    expect(svg).toContain('aria-label="BaxOS Logo"')
    for (const farbe of ['#7B1E3A', '#4A0F22', '#B5395B', '#F6EEF0']) expect(svg).toContain(farbe)
  })

  it('logoPfad zeigt auf resources/logo', () => {
    expect(logoPfad('/app')).toMatch(/resources[\\/]logo[\\/]baxos-logo\.png$/)
    expect(existsSync(logoPfad(root))).toBe(true)
  })

  it('Seitenleiste, Fenster und Installer nutzen das Logo', () => {
    const app = readFileSync(join(root, 'src', 'renderer', 'src', 'App.tsx'), 'utf8')
    expect(app).toContain('baxos-logo.png')
    expect(app).toContain('className="brand-logo"')
    expect(app).not.toContain('className="brand-mark"')
    expect(readFileSync(join(root, 'src', 'main', 'index.ts'), 'utf8')).toContain('icon: logoPfad(')
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
    expect(pkg.build.win.icon).toBe('resources/logo/baxos-logo.png')
    expect(pkg.build.mac.icon).toBe('resources/logo/baxos-logo.png')
  })
})
