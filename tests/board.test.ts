import { existsSync, mkdtempSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ASSET_NAME, Board } from '../src/main/board'

const fresh = (): { b: Board; dir: string } => {
  const dir = mkdtempSync(join(tmpdir(), 'baxos-board-'))
  return { b: new Board(dir), dir }
}
const PNG = Buffer.from('89504e470d0a1a0a0000', 'hex')

describe('Board', () => {
  it('legt Text, Link und Bild ab und findet sie über Suche und Kategorie', () => {
    const { b } = fresh()
    b.addText('Tonalität', 'Wir duzen private Vermieter.', 'paste', { category: 'Content', tags: ['Ton', 'ton', ' Marke '] })
    const link = b.addUrl('https://example.com/dashboards', 'url')!
    const img = b.addImage('Dunkles_Dashboard.PNG', PNG, 'drop')!
    expect(b.cards()).toHaveLength(3)
    expect(b.cards('vermieter').map((c) => c.title)).toEqual(['Tonalität'])
    expect(b.cards('', 'Content')[0].tags).toEqual(['ton', 'marke'])
    expect(link).toMatchObject({ kind: 'url', title: 'example.com/dashboards', review: true })
    expect(img).toMatchObject({ kind: 'image', title: 'Dunkles Dashboard', review: true })
    expect(ASSET_NAME.test(img.asset!)).toBe(true)
    expect(b.cards('', 'Zu prüfen')).toHaveLength(2)
  })

  it('lehnt ungültige Links und fremde Dateitypen ab und legt Doppeltes nicht zweimal an', () => {
    const { b, dir } = fresh()
    expect(b.addUrl('javascript:alert(1)', 'url')).toBeNull()
    expect(b.addUrl('kein link', 'url')).toBeNull()
    expect(b.addImage('script.exe', PNG, 'drop')).toBeNull()
    expect(b.addImage('leer.png', Buffer.alloc(0), 'drop')).toBeNull()
    const a = b.addImage('a.png', PNG, 'drop')!
    expect(b.addImage('b.png', PNG, 'paste')!.id).toBe(a.id)
    const u = b.addUrl('https://example.com', 'url')!
    expect(b.addUrl('https://example.com/', 'url')!.id).toBe(u.id)
    expect(readdirSync(join(dir, 'assets'))).toHaveLength(1)
  })

  it('bestätigt die Kategorie beim Ändern und blendet entfernte Karten nur aus', () => {
    const { b, dir } = fresh()
    const c = b.addImage('x.png', PNG, 'drop')!
    b.update(c.id, { category: 'UI-Design', tags: ['dashboard'] })
    expect(b.card(c.id)).toMatchObject({ category: 'UI-Design', review: false, tags: ['dashboard'] })
    b.update(c.id, { category: 'Unsinn' as never })
    expect(b.card(c.id)!.category).toBe('UI-Design')
    b.remove(c.id)
    expect(b.cards()).toEqual([])
    expect(existsSync(join(dir, 'assets', c.asset!))).toBe(true)
  })

  it('hält Artifact und Karte synchron und überschreibt keine Version', () => {
    const { b, dir } = fresh()
    const { artifact, card } = b.saveArtifact('Onboarding A', 'html', '<h1>A</h1>', { team: 'design', category: 'UI-Design' })
    expect(card).toMatchObject({ kind: 'artifact', artifactId: artifact.id, team: 'design', review: false })
    expect(b.addVersion(artifact.id, '<h1>A</h1>')!.versions).toHaveLength(1)
    expect(b.addVersion(artifact.id, '<h1>B</h1>')!.versions).toHaveLength(2)
    expect(b.artifact(artifact.id)).toMatchObject({ version: 2, content: '<h1>B</h1>' })
    expect(b.artifact(artifact.id, 1)).toMatchObject({ version: 1, content: '<h1>A</h1>' })
    b.update(card.id, { title: 'Onboarding Variante A' })
    expect(b.artifact(artifact.id)!.artifact.title).toBe('Onboarding Variante A')
    const again = new Board(dir)
    expect(again.cards()).toHaveLength(1)
    expect(again.artifact(artifact.id)!.artifact.versions).toHaveLength(2)
  })

  it('bedient die Agent-Werkzeuge', () => {
    const { b } = fresh()
    expect(b.tool('board_search', { suche: '' }, 'design').text).toBe('Keine Karten gefunden.')
    const saved = b.tool('artifact_save', { titel: 'Hero', art: 'html', inhalt: '<p>1</p>', kategorie: 'UI-Design' }, 'design')
    const id = /Artifact (\S+),/.exec(saved.text)![1]
    expect(saved.changed).toMatchObject({ kind: 'artifact', team: 'design', category: 'UI-Design' })
    expect(b.tool('artifact_update', { id, inhalt: '<p>2</p>' }, 'design').text).toContain('Version 2')
    expect(b.tool('artifact_update', { id: 'fehlt', inhalt: 'x' }, 'design').text).toContain('nicht gefunden')
    expect(b.tool('artifact_save', { titel: 'Leer', art: 'html', inhalt: ' ', kategorie: 'UI-Design' }, 'design').changed).toBeUndefined()
    expect(b.tool('board_add', { titel: 'Ref', art: 'url', inhalt: 'file:///etc/passwd', kategorie: 'Content' }, 'content').text).toContain('ungültig')
    b.tool('board_add', { titel: 'Hook-Regeln', art: 'text', inhalt: 'Kurz und konkret.', kategorie: 'Marketing', tags: ['hook'] }, 'marketing')
    const found = b.tool('board_search', { suche: 'hook', kategorie: 'Marketing' }, 'design').text
    expect(found).toContain('Hook-Regeln')
    expect(found).not.toContain('Hero')
    const cardId = found.split(' | ')[0]
    expect(b.tool('board_get', { id: cardId }, 'design').text).toContain('Kurz und konkret.')
    expect(b.tool('board_get', { id: saved.changed!.id }, 'design').text).toContain('<p>2</p>')
    expect(b.tool('gibt_es_nicht', {}, 'design').text).toBe('Unbekanntes Werkzeug.')
  })
})
