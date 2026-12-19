import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { clipEinbau, clipHolen } from '../src/main/clipHolen'
import { findFfmpeg, runFfmpeg } from '../src/main/video'
import type { Card } from '../src/shared/types'

function aufbau() {
  const base = mkdtempSync(join(tmpdir(), 'baxos-cliph-'))
  const ws = join(base, 'projekt')
  const aussen = join(base, 'aussen')
  mkdirSync(ws)
  mkdirSync(aussen)
  writeFileSync(join(base, 'figur.webm'), 'WEBM')
  writeFileSync(join(base, 'film.mp4'), 'MP4')
  const karten: Record<string, Partial<Card>> = {
    w1: { id: 'w1', kind: 'video', title: 'Handy Figur', asset: 'figur.webm' },
    m1: { id: 'm1', kind: 'video', title: 'Film', asset: 'film.mp4' },
    b1: { id: 'b1', kind: 'image', title: 'Bild', asset: 'bild.png' },
    v0: { id: 'v0', kind: 'video', title: 'Ohne Datei' }
  }
  const d = { workspace: ws as string | undefined, card: (id: string) => (karten[id] as Card | undefined) ?? null, assetPath: (a: string) => join(base, a) }
  return { base, ws, aussen, d }
}

describe('clip_holen', () => {
  it('legt den Clip in einen Unterordner und nennt den Remotion-Aufruf', async () => {
    const { ws, d } = aufbau()
    const t = (await clipHolen(d, { karte: 'w1', ordner: 'launch/public/figuren', name: 'handy' }))
    expect(readFileSync(join(ws, 'launch', 'public', 'figuren', 'handy.webm'), 'utf8')).toBe('WEBM')
    expect(t).toContain('Abgelegt: launch/public/figuren/handy.webm')
    expect(t).toContain("src={staticFile('figuren/handy.webm')}")
    // Ohne Messung gilt WebM (aus Blender) als durchsichtig.
    expect(t).toContain('<OffthreadVideo transparent')
    expect(t).toContain('<Sequence from={<Startframe der Szene>} durationInFrames={90}>')
    expect(t).toContain('x 60–850, y 260–1440')
  })
  it('nimmt MP4 ohne transparent und leitet den Namen aus dem Titel ab', async () => {
    const { ws, d } = aufbau()
    const t = (await clipHolen(d, { karte: 'w1', ordner: 'public' }))
    expect(existsSync(join(ws, 'public', 'handy-figur.webm'))).toBe(true)
    const m = (await clipHolen(d, { karte: 'm1', ordner: 'public', name: 'film' }))
    expect(m).toContain("staticFile('film.mp4')")
    expect(m).not.toContain('transparent')
    expect(t).toContain('Abgelegt')
  })
  it('ohne Arbeitsordner, Karte oder Video', async () => {
    const { d } = aufbau()
    expect((await clipHolen({ ...d, workspace: undefined }, { karte: 'w1', ordner: 'public' }))).toContain('nur in einer Aufgabe mit Projekt')
    expect((await clipHolen(d, { karte: 'nix', ordner: 'public' }))).toContain('gibt es nicht')
    expect((await clipHolen(d, { karte: 'b1', ordner: 'public' }))).toContain('kein Video')
    expect((await clipHolen(d, { karte: 'v0', ordner: 'public' }))).toContain('kein Video')
    expect((await clipHolen(d, { ordner: 'public' }))).toContain('karte fehlt')
  })
  it('verweigert .git, node_modules (auch in Großschreibung) und ..', async () => {
    const { ws, d } = aufbau()
    for (const o of ['.git/x', 'node_modules/y', 'NODE_MODULES/y', 'a/.GIT', '../aussen', 'public/../../aussen']) {
      const t = (await clipHolen(d, { karte: 'w1', ordner: o }))
      expect(t, o).toContain('ordner muss im Arbeitsordner liegen')
    }
    expect(existsSync(join(ws, '.git'))).toBe(false)
    expect(existsSync(join(ws, 'node_modules'))).toBe(false)
  })
  it('verweigert einen Ordner, der per Verknüpfung nach außen zeigt', async () => {
    const { ws, aussen, d } = aufbau()
    try {
      symlinkSync(aussen, join(ws, 'raus'), 'dir')
    } catch {
      return
    }
    expect((await clipHolen(d, { karte: 'w1', ordner: 'raus' }))).toContain('ordner muss im Arbeitsordner liegen')
    expect((await clipHolen(d, { karte: 'w1', ordner: 'raus/neu' }))).toContain('ordner muss im Arbeitsordner liegen')
    expect(existsSync(join(aussen, 'handy.webm'))).toBe(false)
    expect(existsSync(join(aussen, 'neu'))).toBe(false)
  })
  it('verweigert eine vorhandene Zieldatei, die eine Verknüpfung ist', async () => {
    const { ws, aussen, d } = aufbau()
    mkdirSync(join(ws, 'public'))
    writeFileSync(join(aussen, 'geheim.webm'), 'ORIGINAL')
    try {
      symlinkSync(join(aussen, 'geheim.webm'), join(ws, 'public', 'handy.webm'), 'file')
    } catch {
      return
    }
    expect((await clipHolen(d, { karte: 'w1', ordner: 'public', name: 'handy' }))).toContain('keine normale Datei')
    expect(readFileSync(join(aussen, 'geheim.webm'), 'utf8')).toBe('ORIGINAL')
  })
  it('lehnt ungültige Namen ab', async () => {
    const { ws, d } = aufbau()
    for (const n of ['../x', 'a/b', 'a.b', '', 'x'.repeat(41), 'ä']) expect((await clipHolen(d, { karte: 'w1', ordner: 'public', name: n })), n).toContain('name darf nur')
    expect(existsSync(join(ws, 'public'))).toBe(false)
  })
})

describe('clip_holen: Einbau-Hinweise', () => {
  it('nennt Länge, Frames, Schleife oder Halten und setzt Querformat in die Safe-Zone', () => {
    const z = clipEinbau('figur.mp4', { dauer: 2.5, breite: 1920, hoehe: 1080, fps: 30, codec: 'h264', alpha: false }, false).join('\n')
    expect(z).toContain('Clip: 2,5 s (75 Frames bei 30 fps), 1920×1080, 30 fps, ohne Alpha')
    expect(z).toContain('durationInFrames={75}')
    expect(z).toContain('<Loop durationInFrames={75}>')
    expect(z).toContain('<Freeze frame={74}>')
    expect(z).toContain('top: 260, left: 60, width: 790, height: 1180')
    expect(z).not.toContain('transparent')
    // Gemessenes WebM ohne Alpha bekommt kein transparent.
    expect(clipEinbau('x.webm', { dauer: 3, breite: 1080, hoehe: 1920, fps: 30, codec: 'vp9', alpha: false }, true).join('\n')).not.toContain('transparent')
  })
})

// Mit echtem ffmpeg: Messwerte aus der Datei (Alpha über alpha_mode der VP9-Spur).
const FF = findFfmpeg({ home: process.env.HOME ?? '', path: process.env.PATH ?? '' })
describe.skipIf(!FF)('clip_holen mit ffmpeg', () => {
  it('misst Länge, Größe, fps und Alpha', async () => {
    const { base, ws, d } = aufbau()
    await runFfmpeg(FF!, ['-f', 'lavfi', '-i', 'color=c=red@0.5:s=108x192:r=60:d=1,format=rgba', '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-b:v', '0', '-crf', '40', join(base, 'figur.webm')])
    const t = await clipHolen({ ...d, ffmpeg: () => FF }, { karte: 'w1', ordner: 'public', name: 'figur' })
    expect(existsSync(join(ws, 'public', 'figur.webm'))).toBe(true)
    expect(t).toContain('Clip: 1,0 s (30 Frames bei 30 fps), 108×192, 60 fps, mit durchsichtigem Hintergrund (Alpha).')
    expect(t).toContain("<AbsoluteFill><OffthreadVideo transparent src={staticFile('figur.webm')}")
    expect(t).toContain('durationInFrames={30}')
    await runFfmpeg(FF!, ['-f', 'lavfi', '-i', 'testsrc=s=108x192:r=30:d=2', '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuv420p', join(base, 'figur.webm')])
    const o = await clipHolen({ ...d, ffmpeg: () => FF }, { karte: 'w1', ordner: 'public', name: 'voll' })
    expect(o).toContain('2,0 s (60 Frames bei 30 fps)')
    expect(o).toContain('ohne Alpha')
    expect(o).not.toContain('transparent')
  }, 30000)
})
