import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { blocksFor } from '../src/main/blocks'
import { Board } from '../src/main/board'
import { stilAufruf, stileVorschlagen, stilFrei, stilRezepte } from '../src/main/stilRezepte'

const DIR = join(process.cwd(), 'resources', 'blender', 'stile')
const fresh = (): { b: Board; marke: string } => {
  const dir = mkdtempSync(join(tmpdir(), 'baxos-stile-'))
  return { b: new Board(dir), marke: join(dir, 'stil-rezepte.json') }
}

describe('Stil-Rezepte', () => {
  it('jedes Rezept hat alle fünf Teile, Werte und ein Bild der Testszene', () => {
    const r = stilRezepte(DIR)
    expect(Object.keys(r)).toEqual(['kino', 'comic', 'voxel'])
    for (const [n, s] of Object.entries(r)) {
      for (const k of ['titel', 'wofuer', 'licht', 'material', 'kamera', 'bewegung'] as const) expect(s[k].length, `${n} ${k}`).toBeGreaterThan(3)
      expect(s.verbote.length, n).toBeGreaterThanOrEqual(3)
      expect(existsSync(join(DIR, `${n}.jpg`)), n).toBe(true)
    }
  })
  it('legt je Stil einen Entwurf mit Bild ab, gilt erst nach der Freigabe und kommt nach dem Verwerfen nicht wieder', () => {
    const { b, marke } = fresh()
    expect(stileVorschlagen(DIR, marke, b)).toEqual(['kino', 'comic', 'voxel'])
    const blocks = b.blocks()
    expect(blocks.map((x) => [x.name, x.kind, x.draft, x.cards.length])).toEqual(expect.arrayContaining([['Kino-realistisch', 'stil', true, 1], ['Comic-3D', 'stil', true, 1], ['Voxel', 'stil', true, 1]]))
    const kino = blocks.find((x) => x.name === 'Kino-realistisch')!
    expect(b.card(kino.cards[0])).toMatchObject({ kind: 'image', category: 'Motion' })
    expect(kino.details).toContain(stilAufruf('kino'))
    expect(stilFrei(b.blocks(), 'kino')).toBe(false)
    expect(blocksFor(b.blocks(), '3d')).toEqual([])
    b.saveBlock({ ...kino, draft: false })
    expect(stilFrei(b.blocks(), 'kino')).toBe(true)
    expect(stilFrei(b.blocks(), 'comic')).toBe(false)
    expect(blocksFor(b.blocks(), '3d').map((x) => x.name)).toEqual(['Kino-realistisch'])
    // Zweiter Start: nichts Neues, auch nicht für Verworfenes.
    b.removeBlock(blocks.find((x) => x.name === 'Voxel')!.id)
    expect(stileVorschlagen(DIR, marke, b)).toEqual([])
    expect(b.blocks()).toHaveLength(2)
    expect(JSON.parse(readFileSync(marke, 'utf8'))).toEqual(['kino', 'comic', 'voxel'])
  })
  it('wartet mit einem Stil, dessen Bild fehlt', () => {
    const { b, marke } = fresh()
    const dir = mkdtempSync(join(tmpdir(), 'baxos-stilbilder-'))
    cpSync(DIR, dir, { recursive: true })
    rmSync(join(dir, 'voxel.jpg'))
    expect(stileVorschlagen(dir, marke, b)).toEqual(['kino', 'comic'])
    cpSync(join(DIR, 'voxel.jpg'), join(dir, 'voxel.jpg'))
    expect(stileVorschlagen(dir, marke, b)).toEqual(['voxel'])
  })
})
