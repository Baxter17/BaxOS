import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { describe, expect, it } from 'vitest'
import { ausgabeName, befehlText, KOMPOSITION, remotionFortschritt, remotionProjekt, renderArgs, starteRemotion } from '../src/main/remotionRender'
import { commandRules } from '../src/main/policy'

function arbeitsordner() {
  // Echter Pfad (macOS: /var ist ein Link auf /private/var); remotionProjekt gibt den echten Pfad zurück.
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'remotion-')))
  const film = join(root, 'film')
  mkdirSync(join(film, 'node_modules', '@remotion', 'cli'), { recursive: true })
  writeFileSync(join(film, 'package.json'), JSON.stringify({ dependencies: { remotion: '4.0.0', '@remotion/cli': '4.0.0' } }))
  mkdirSync(join(root, 'app'))
  writeFileSync(join(root, 'app', 'package.json'), JSON.stringify({ dependencies: { react: '18' } }))
  mkdirSync(join(root, 'leer'))
  writeFileSync(join(root, 'leer', 'package.json'), JSON.stringify({ dependencies: { remotion: '4' } }))
  const draussen = mkdtempSync(join(tmpdir(), 'remotion-aussen-'))
  symlinkSync(draussen, join(root, 'link'))
  return { root, film }
}

describe('REMOTION-RENDER: Projekt, Ausgabe, Befehl', () => {
  it('nimmt nur ein echtes Remotion-Projekt im Arbeitsordner', () => {
    const { root, film } = arbeitsordner()
    expect(remotionProjekt(root, 'film')).toBe(film)
    for (const [p, fehler] of [
      ['', 'projekt fehlt'],
      ['../x', 'ohne „..“'],
      ['/etc', 'ohne „..“ und ohne absoluten Pfad'],
      ['film/node_modules', 'node_modules'],
      ['fehlt', 'gibt es im Arbeitsordner nicht'],
      ['app', 'kein Remotion-Projekt'],
      ['leer', 'npm install'],
      ['link', 'echt im Arbeitsordner']
    ] as const) {
      const r = remotionProjekt(root, p)
      expect(typeof r === 'object' && r.fehler, p).toContain(fehler)
    }
  })
  it('legt jede Fassung in eine neue Datei unter out/', () => {
    const t = new Date(2026, 10, 27, 9, 5)
    expect(ausgabeName('Reel15', t)).toBe('out/Reel15-20261127-0905.mp4')
    const da = new Set(['out/Reel15-20261127-0905.mp4', 'out/Reel15-20261127-0905-2.mp4'])
    expect(ausgabeName('Reel15', t, (r) => da.has(r))).toBe('out/Reel15-20261127-0905-3.mp4')
  })
  it('baut nur geprüfte Argumente, und „Immer erlauben“ greift wie bei npx remotion render im Bash', () => {
    expect(KOMPOSITION.test('Reel15_v2-a')).toBe(true)
    for (const k of ['a b', 'x;rm', '../x', '$(x)', '']) expect(KOMPOSITION.test(k), k).toBe(false)
    const args = renderArgs('Reel15', 'out/a.mp4')
    expect(befehlText(args)).toBe('npx remotion render Reel15 out/a.mp4 --codec=h264 --crf=18')
    expect(renderArgs('Reel15', 'out/a.mp4', 100, 250)).toContain('--frames=100-250')
    expect(renderArgs('Reel15', 'out/a.mp4', 100)).toContain('--frames=100-')
    const { root, film } = arbeitsordner()
    const r = commandRules(befehlText(args), { cwd: film, read: [root], write: [root] })
    expect(r.reason).toBe('')
    expect(r.rules).toEqual(['npx remotion render'])
  })
  it('liest den Fortschritt aus der Ausgabe von Remotion', () => {
    expect(remotionFortschritt('Rendered 120/1800, time remaining: 3m')).toEqual({ phase: 'render', k: 120, n: 1800 })
    expect(remotionFortschritt('Rendering frames ━━━━━━━━━━━ 450/1800')).toEqual({ phase: 'render', k: 450, n: 1800 })
    expect(remotionFortschritt('Encoded 900/1800')).toEqual({ phase: 'encode', k: 900, n: 1800 })
    expect(remotionFortschritt('Bundling 50%')).toBeNull()
    expect(remotionFortschritt('Rendered 5/0')).toBeNull()
  })
})

describe('REMOTION-RENDER: Lauf', () => {
  /** PATH-Ordner mit einem npx, das auf diesem System gefunden wird (Suche nach Linux-Regeln scheitert an Pfaden wie C:\…). */
  const npxOrdner = () => {
    const bin = mkdtempSync(join(tmpdir(), 'bin-'))
    const npx = join(bin, process.platform === 'win32' ? 'npx.exe' : 'npx')
    writeFileSync(npx, '#!/bin/sh\n', { mode: 0o755 })
    return { bin, npx }
  }
  const fakeSpawn =(code: number, zeilen: string[], gesehen: { file?: string; args?: string[]; shell?: unknown; cwd?: string } = {}) =>
    ((file: string, args: string[], opts: { shell?: unknown; cwd?: string }) => {
      Object.assign(gesehen, { file, args, shell: opts.shell, cwd: opts.cwd })
      const c = new EventEmitter() as EventEmitter & { stdout: PassThrough; stderr: PassThrough; exitCode: number | null; killed: boolean; pid: number; kill: () => boolean }
      c.stdout = new PassThrough()
      c.stderr = new PassThrough()
      c.exitCode = null
      c.killed = false
      c.pid = undefined as never
      c.kill = () => {
        c.killed = true
        setTimeout(() => c.emit('close', null), 0)
        return true
      }
      if (code >= 0)
        setTimeout(() => {
          c.stdout.write(zeilen.join('\r'))
          setTimeout(() => {
            c.exitCode = code
            c.emit('close', code)
          }, 5)
        }, 5)
      return c
    }) as never

  it('startet npx im Projektordner ohne Shell, meldet jede Zeile und am Ende die letzten', async () => {
    const { bin, npx } = npxOrdner()
    const gesehen: { file?: string; args?: string[]; shell?: unknown; cwd?: string } = {}
    const zeilen: string[] = []
    const lauf = starteRemotion({ cwd: '/projekt', args: ['remotion', 'render', 'A', 'out/a.mp4'], env: { PATH: bin }, spawnFn: fakeSpawn(0, ['Rendered 1/2', 'Rendered 2/2', 'Encoded 2/2'], gesehen), onLine: (l) => zeilen.push(l) })
    if (typeof lauf === 'string') throw new Error(lauf)
    const r = await lauf.done
    expect(r).toMatchObject({ code: 0, timedOut: false })
    expect(r.tail).toContain('Encoded 2/2')
    expect(zeilen).toEqual(['Rendered 1/2', 'Rendered 2/2', 'Encoded 2/2'])
    expect(gesehen).toMatchObject({ file: npx, args: ['remotion', 'render', 'A', 'out/a.mp4'], shell: false, cwd: '/projekt' })
  })
  it('bricht nach der Frist ab und sagt es', async () => {
    const { bin } = npxOrdner()
    const lauf = starteRemotion({ cwd: '/p', args: ['remotion'], env: { PATH: bin }, timeoutMs: 20, spawnFn: fakeSpawn(-1, []) })
    if (typeof lauf === 'string') throw new Error(lauf)
    expect((await lauf.done).timedOut).toBe(true)
  })
  it.skipIf(process.platform === 'win32')('beendet beim Abbruch den ganzen Prozessbaum, nicht nur npx', async () => {
    // Ein „npx“, das wie Remotion Kindprozesse startet, die die Ausgabe offen halten.
    const bin = mkdtempSync(join(tmpdir(), 'bin-'))
    writeFileSync(join(bin, 'npx'), '#!/bin/sh\necho "Rendered 1/100"\nsleep 30 &\nsleep 30\n', { mode: 0o755 })
    const t0 = Date.now()
    const lauf = starteRemotion({ cwd: bin, args: ['remotion', 'render'], env: { PATH: `${bin}:/usr/bin:/bin` }, platform: process.platform, timeoutMs: 300 })
    if (typeof lauf === 'string') throw new Error(lauf)
    const r = await lauf.done
    expect(r.timedOut).toBe(true)
    expect(r.tail).toContain('Rendered 1/100')
    // Ohne Gruppen-Kill hielte das zweite sleep die Rohre 30 s offen.
    expect(Date.now() - t0).toBeLessThan(3000)
  }, 15000)
  it('ohne npx im PATH gibt es einen klaren Satz statt eines Absturzes', () => {
    expect(starteRemotion({ cwd: '/p', args: ['remotion'], env: { PATH: mkdtempSync(join(tmpdir(), 'leer-')) }, platform: 'linux' })).toMatch(/npx wurde nicht gefunden/)
  })
})
