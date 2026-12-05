import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { FREIGABE_ANFRAGE, FREIGABE_AUSSEN, gedeckterSchritt, INTERN_OHNE_FREIGABE, schrittText, zeilenBuendeln } from '../src/shared/freigabeZeilen'
import type { ChatMessage } from '../src/shared/types'

/*
 * FREIGABE-ZEILEN: Gedeckte Schritte stehen weiter einzeln in den Daten, im Verlauf aber als eine Zeile. Vorher
 * sah ein Browser-Lauf mit zwanzig Klicks aus wie zwanzig Freigaben.
 */

let n = 0
const msg = (role: ChatMessage['role'], text: string, who?: string): ChatMessage => ({ id: `m${++n}`, role, text, at: `2026-12-05T09:${String(n).padStart(2, '0')}:00.000Z`, ...(who ? { who } : {}) })
const schritt = (t: string): ChatMessage => msg('note', `${FREIGABE_ANFRAGE}Browser: ${t}`, 'Master')

describe('Gedeckte Schritte bündeln', () => {
  it('erkennt nur Zeilen des Masters ohne Rückfrage', () => {
    expect(gedeckterSchritt(schritt('Clicks Next'))).toBe(true)
    expect(gedeckterSchritt(msg('note', `${INTERN_OHNE_FREIGABE}npx remotion render`, 'Master'))).toBe(true)
    // Ein Klick, den Thomas mit Inhalt freigegeben hat, bleibt sichtbar.
    expect(gedeckterSchritt(msg('note', `${FREIGABE_AUSSEN}„Reel planen“: Browser: Clicks Schedule`, 'Master'))).toBe(false)
    expect(gedeckterSchritt(msg('assistant', `${FREIGABE_ANFRAGE}x`))).toBe(false)
    expect(gedeckterSchritt(msg('note', `${FREIGABE_ANFRAGE}x`, 'Plan'))).toBe(false)
    expect(schrittText(`${FREIGABE_ANFRAGE}Browser: Clicks Next`)).toBe('Browser: Clicks Next')
    expect(schrittText('Plan steht.')).toBe('Plan steht.')
  })
  it('fasst aufeinanderfolgende Schritte zusammen, ein einzelner bleibt, Reihenfolge bleibt', () => {
    const a = msg('user', 'Bitte die Reels planen')
    const s1 = schritt('Opens the composer')
    const s2 = schritt('Clicks Next')
    const s3 = schritt('Types the caption')
    const b = msg('note', `${FREIGABE_AUSSEN}„Reel planen“: Browser: Clicks Schedule`, 'Master')
    const s4 = schritt('Opens the planner')
    const c = msg('assistant', 'Beide Reels sind geplant.')
    const z = zeilenBuendeln([a, s1, s2, s3, b, s4, c])
    expect(z.map((x) => (x.art === 'schritte' ? x.schritte.map((m) => m.id) : x.m.id))).toEqual([a.id, [s1.id, s2.id, s3.id], b.id, s4.id, c.id])
    expect(z[1]).toMatchObject({ art: 'schritte', id: `schritte-${s1.id}` })
    expect(zeilenBuendeln([])).toEqual([])
    expect(zeilenBuendeln([s1, s2], 3).every((x) => x.art === 'nachricht')).toBe(true)
  })
  it('der Chat zeigt gebündelte Schritte als eine Zeile mit allen Schritten aufklappbar', () => {
    const chat = readFileSync(join(__dirname, '..', 'src', 'renderer', 'src', 'Chat.tsx'), 'utf8')
    expect(chat).toContain('zeilenBuendeln(messages ?? [])')
    expect(chat).toContain('<SchritteLine key={`schritte-${m.id}`} schritte={buendel.get(m.id)!} />')
    expect(chat).toContain(') : gebuendelt.has(m.id) ? null : m.id === chat?.routed?.messageId ? (')
  })
})
