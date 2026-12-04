import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Board } from '../src/main/board'
import { istMedium, MEDIEN_QUELLEN } from '../src/shared/boardShared'

/*
 * MEDIEN: Was die Teams erzeugen oder holen (Bilder, Videos, 3D, Canvas-Screens, Texte, Artifacts), liegt in „Medien“.
 * Das Referenz-Board zeigt nur, was Thomas sammelt. Vorher lag beides in einer Ablage und das Board war zugemüllt.
 */

const fresh = (): Board => new Board(mkdtempSync(join(tmpdir(), 'baxos-medien-')))
const PNG = Buffer.from('89504e470d0a1a0a0000', 'hex')

describe('Regel: Referenz oder Medium', () => {
  it('Karten der Teams sind Medien, alles von Thomas bleibt Referenz', () => {
    expect([...MEDIEN_QUELLEN]).toEqual(['agent', 'generiert'])
    for (const source of ['agent', 'generiert'] as const) expect(istMedium({ source })).toBe(true)
    for (const source of ['drop', 'paste', 'url', 'chat', 'claude', 'cloud'] as const) expect(istMedium({ source })).toBe(false)
  })
  it('„Als Referenz merken“ macht aus einem Medium eine Referenz', () => {
    expect(istMedium({ source: 'generiert', referenz: true })).toBe(false)
    expect(istMedium({ source: 'agent', referenz: false })).toBe(true)
  })
  it('alte Karten brauchen keine Umstellung: die Regel folgt aus der Quelle', () => {
    const b = fresh()
    const ref = b.addImage('moodboard.png', PNG, 'drop')!
    const text = b.addText('Hook-Ideen', 'Drei Hooks', 'agent', { team: 'content' })
    const artifact = b.saveArtifact('Landing-Entwurf', 'html', '<p>x</p>', { team: 'design' }).card
    const claude = b.saveArtifact('Aus Claude', 'html', '<p>y</p>', { source: 'claude' }).card
    expect([ref, text, artifact, claude].map(istMedium)).toEqual([false, true, true, false])
  })
})

describe('Board: Medien zurück ins Referenz-Board', () => {
  it('update mit referenz setzt und entfernt die Markierung', () => {
    const b = fresh()
    const c = b.addText('Ergebnis', 'Vom Team', 'agent', { team: 'content' })
    expect(b.update(c.id, { referenz: true })?.referenz).toBe(true)
    expect(istMedium(b.card(c.id)!)).toBe(false)
    expect(b.update(c.id, { referenz: false })?.referenz).toBeUndefined()
    expect(istMedium(b.card(c.id)!)).toBe(true)
  })
  it('sammelt Thomas denselben Link oder dieselbe Datei selbst, wird das Medium eine Referenz', () => {
    const b = fresh()
    const link = b.addUrl('https://example.com/reel', 'agent', { team: 'content' })!
    expect(istMedium(link)).toBe(true)
    expect(b.addUrl('https://example.com/reel', 'url')!.id).toBe(link.id)
    expect(istMedium(b.card(link.id)!)).toBe(false)

    const bild = b.addImage('gen.png', PNG, 'generiert', { team: 'content' })!
    expect(istMedium(bild)).toBe(true)
    expect(b.addImage('kopie.png', PNG, 'drop')!.id).toBe(bild.id)
    expect(istMedium(b.card(bild.id)!)).toBe(false)
  })
  it('ein Team, das dasselbe noch einmal ablegt, macht daraus keine Referenz', () => {
    const b = fresh()
    const link = b.addUrl('https://example.com/clip', 'agent', { team: 'content' })!
    b.addUrl('https://example.com/clip', 'agent', { team: 'marketing' })
    expect(istMedium(b.card(link.id)!)).toBe(true)
  })
})

describe('Werkzeuge der Agenten', () => {
  const seeded = (): { b: Board; ref: string; medium: string } => {
    const b = fresh()
    const ref = b.addText('Stil Wohnung hell', 'Viel Licht', 'chat', { category: 'Content' }).id
    const medium = b.addText('Stil Reel Tag 1', 'Hook und Szenen', 'agent', { category: 'Content', team: 'content' }).id
    return { b, ref, medium }
  }
  it('board_search findet beides und sagt, was Referenz und was Medium ist', () => {
    const { b, ref, medium } = seeded()
    const all = b.tool('board_search', { suche: 'stil' }, 'content').text
    expect(all).toContain(`${ref} | Referenz |`)
    expect(all).toContain(`${medium} | Medium von content |`)
  })
  it('board_search mit ablage trennt Referenzen und Medien', () => {
    const { b, ref, medium } = seeded()
    const refs = b.tool('board_search', { suche: 'stil', ablage: 'referenzen' }, 'content').text
    expect(refs).toContain(ref)
    expect(refs).not.toContain(medium)
    const med = b.tool('board_search', { suche: 'stil', ablage: 'medien' }, 'content').text
    expect(med).toContain(medium)
    expect(med).not.toContain(ref)
    // Unbekannte Ablage: wie „alle“.
    expect(b.tool('board_search', { suche: 'stil', ablage: 'quatsch' }, 'content').text).toContain(medium)
  })
  it('board_add und artifact_save legen in den Medien ab', () => {
    const b = fresh()
    const t = b.tool('board_add', { titel: 'Caption', art: 'text', inhalt: 'Text' }, 'content').changed!
    const a = b.tool('artifact_save', { titel: 'Seite', art: 'html', inhalt: '<p>z</p>' }, 'design').changed!
    expect(istMedium(t)).toBe(true)
    expect(istMedium(a)).toBe(true)
  })
})
