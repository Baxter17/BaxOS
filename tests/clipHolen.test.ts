import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { clipHolen } from '../src/main/clipHolen'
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
    expect(t).toContain("<OffthreadVideo src={staticFile('figuren/handy.webm')} />")
    expect(t).toContain('transparent')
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
