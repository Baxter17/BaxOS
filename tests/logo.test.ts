import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { APP_ID, fensterIcon, logoPfad, taskleiste } from '../src/main/logo'

const root = join(__dirname, '..')
const lies = (...p: string[]): string => readFileSync(join(root, ...p), 'utf8')
const roh = (...p: string[]): Buffer => readFileSync(join(root, ...p))
const pngBreite = (b: Buffer): number => b.readUInt32BE(16)

describe('BaxOS-Logo (Edelgrün, ohne Punkte)', () => {
  it('liegt als PNG (1024 × 1024, mit Transparenz) und SVG im Quelltext', () => {
    const png = readFileSync(logoPfad(root))
    expect(png.subarray(1, 4).toString()).toBe('PNG')
    expect(pngBreite(png)).toBe(1024)
    expect(png.readUInt32BE(20)).toBe(1024)
    expect(png[25]).toBe(6) // Farbtyp 6: RGBA
    const svg = lies('resources', 'logo', 'baxos-logo.svg')
    expect(svg).toContain('aria-label="BaxOS Logo"')
    // Einfarbig: der Knoten nur in Jade, keine helle Kontur, keine verschiedenen Ringfarben; die Kachel in Edelgrün.
    expect(svg).toContain('stroke="#4FB886"')
    expect(svg.match(/stroke="#[0-9A-F]{6}"/g)?.filter((x) => x !== 'stroke="#000"' && x !== 'stroke="#3F9D6E"')).toEqual(['stroke="#4FB886"'])
    expect(svg).toContain('#0B2114')
    expect(svg).not.toMatch(/EEF4F0|F6EEF0|23684A|7FD3A8|7B1E3A|4A0F22|B5395B/)
    // App-Symbol als Kachel: der Knoten füllt sie (wie andere Symbole in der Taskleiste), kein dünner Knoten auf leerem Grund.
    expect(svg).toMatch(/<rect x="6" y="6" width="188" height="188" rx="44"/)
    expect(svg).toContain('scale(1.16)')
  })

  it('hat keine Punkte, keinen Mittelpunkt und keine runden Ausschnitte an den Kreuzungen', () => {
    const svg = lies('resources', 'logo', 'baxos-logo.svg')
    expect(svg).not.toMatch(/<circle|<clipPath/i)
    // Drei Ringe, abwechselnd verflochten: je Ring vier Lücken an den Unterkreuzungen (Masken mA, mB, mC).
    expect(svg.match(/<ellipse/g)).toHaveLength(3)
    for (const m of ['mA', 'mB', 'mC']) expect(svg).toContain(`<g mask="url(#${m})">`)
    // Zeichen für die Oberfläche: derselbe Knoten ohne Kachel, eng zugeschnitten, damit er neben „BaxOS“ groß wirkt.
    const zeichen = lies('resources', 'logo', 'baxos-zeichen.svg')
    expect(zeichen).toContain('viewBox="30 30 140 140"')
    expect(zeichen.match(/<ellipse/g)).toHaveLength(3)
    expect(zeichen).toContain('stroke="#4FB886"')
    expect(zeichen).not.toContain('<rect x="6"')
  })

  it('das Windows-Icon enthält alle Größen und stimmige Verweise', () => {
    const ico = roh('resources', 'logo', 'baxos-logo.ico')
    expect(ico.readUInt16LE(2)).toBe(1)
    const n = ico.readUInt16LE(4)
    const groessen: number[] = []
    let ende = 6 + 16 * n
    for (let i = 0; i < n; i++) {
      const p = 6 + 16 * i
      groessen.push(ico[p] || 256)
      expect(ico.readUInt32LE(p + 12)).toBe(ende)
      ende += ico.readUInt32LE(p + 8)
    }
    expect(groessen).toEqual([16, 20, 24, 32, 40, 48, 64, 128, 256])
    expect(ende).toBe(ico.length)
  })

  it('das Mac-Icon enthält alle Größen bis 1024, die größte ist das Logo-PNG', () => {
    const icns = roh('resources', 'logo', 'baxos-logo.icns')
    expect(icns.subarray(0, 4).toString()).toBe('icns')
    expect(icns.readUInt32BE(4)).toBe(icns.length)
    const teile = new Map<string, Buffer>()
    for (let p = 8; p < icns.length; p += icns.readUInt32BE(p + 4)) teile.set(icns.subarray(p, p + 4).toString(), icns.subarray(p + 8, p + icns.readUInt32BE(p + 4)))
    expect([...teile.values()].map(pngBreite)).toEqual([16, 32, 32, 64, 128, 256, 256, 512, 512, 1024])
    expect(teile.get('ic10')!.equals(readFileSync(logoPfad(root)))).toBe(true)
  })

  it('fensterIcon: ICO unter Windows, sonst das PNG', () => {
    expect(fensterIcon('/app', 'win32')).toMatch(/resources[\\/]logo[\\/]baxos-logo\.ico$/)
    expect(fensterIcon('/app', 'darwin')).toBe(logoPfad('/app'))
    expect(existsSync(fensterIcon(root, 'win32'))).toBe(true)
  })

  it('die Taskleiste bekommt das Icon aus resources, nur in der installierten Windows-App', () => {
    expect(taskleiste('/app', 'win32', true, 'C:\\Programme\\BaxOS\\BaxOS.exe')).toEqual({
      appId: APP_ID,
      appIconPath: fensterIcon('/app', 'win32'),
      appIconIndex: 0,
      relaunchCommand: '"C:\\Programme\\BaxOS\\BaxOS.exe"',
      relaunchDisplayName: 'BaxOS'
    })
    expect(taskleiste('/app', 'win32', false, 'electron.exe')).toBeNull()
    expect(taskleiste('/app', 'darwin', true, 'BaxOS')).toBeNull()
  })

  it('Seitenleiste, Fenster, Favicon und Installer nutzen das Logo', () => {
    const app = lies('src', 'renderer', 'src', 'App.tsx')
    expect(app).toContain('baxos-zeichen.svg')
    expect(app).toContain('className="brand-logo"')
    for (const css of ['app.css', 'licht.css', 'ui2.css']) expect(lies('src', 'renderer', 'src', css)).not.toContain('.brand-mark')
    expect(lies('src', 'renderer', 'index.html')).toContain('resources/logo/baxos-zeichen.svg')
    const main = lies('src', 'main', 'index.ts')
    expect(main).toContain('icon: fensterIcon(')
    expect(main).toContain('win.setAppDetails(leiste)')
    const { build } = JSON.parse(lies('package.json'))
    expect(build.appId).toBe(APP_ID)
    expect(build.win.icon).toBe('resources/logo/baxos-logo.ico')
    expect(build.mac.icon).toBe('resources/logo/baxos-logo.icns')
    for (const f of [build.nsis.installerIcon, build.nsis.uninstallerIcon, build.nsis.installerHeaderIcon]) expect(f).toBe('resources/logo/baxos-logo.ico')
  })

  it('die Cloud-Seite zeigt dasselbe Logo als Favicon, Handy-Symbol und im Kopf', () => {
    expect(lies('cloud', 'public', 'icon.svg')).toBe(lies('resources', 'logo', 'baxos-logo.svg'))
    for (const n of [192, 512]) expect(pngBreite(roh('cloud', 'public', `icon-${n}.png`))).toBe(n)
    expect(lies('cloud', 'public', 'index.html')).toContain('<img class="mark" src="/icon.svg"')
  })
})
