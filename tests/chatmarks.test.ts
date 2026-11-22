import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { chatIdFromUrl, marksCss } from '../src/shared/chatmarks'
import { Library } from '../src/main/library'

const ID = '3f2a9c1e-7b4d-4e8a-9f10-2c5d6e7f8a9b'
const ID2 = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'

describe('Claude-Chats markieren', () => {
  it('erkennt nur einzelne Chats auf claude.ai', () => {
    expect(chatIdFromUrl(`https://claude.ai/chat/${ID}`)).toBe(ID)
    expect(chatIdFromUrl(`https://claude.ai/chat/${ID.toUpperCase()}?x=1`)).toBe(ID)
    expect(chatIdFromUrl('https://claude.ai/new')).toBeNull()
    expect(chatIdFromUrl('https://claude.ai/chat/kurz')).toBeNull()
    expect(chatIdFromUrl(`https://claude.ai.boese.example/chat/${ID}`)).toBeNull()
    expect(chatIdFromUrl(`https://boese.example/?https://claude.ai/chat/${ID}`)).toBeNull()
  })

  it('speichert eine Farbe je Chat, ersetzt sie bei neuer Wahl und übersteht einen Neustart', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'baxos-marks-')), 'library.json')
    let t = '2026-11-21T10:00:00Z'
    const l = new Library(file, () => new Date(t))
    expect(l.markChat(`https://claude.ai/chat/${ID}?ref=1`, 'Mahnwesen planen - Claude', 'pink')).toMatchObject({ id: ID, url: `https://claude.ai/chat/${ID}`, title: 'Mahnwesen planen', color: 'pink' })
    t = '2026-11-21T11:00:00Z'
    l.markChat(`https://claude.ai/chat/${ID2}`, '', 'blau')
    l.markChat(`https://claude.ai/chat/${ID}`, 'Mahnwesen planen', 'gruen')
    expect(Object.fromEntries(l.chatMarks().map((m) => [m.id, `${m.color}|${m.title}`]))).toEqual({ [ID]: 'gruen|Mahnwesen planen', [ID2]: 'blau|Chat ohne Titel' })
    expect(l.markChat('https://claude.ai/new', 'x', 'pink')).toBeNull()
    expect(l.markChat(`https://claude.ai/chat/${ID}`, 'x', 'neonbunt')).toBeNull()
    const again = new Library(file)
    expect(again.chatMarks()).toHaveLength(2)
    again.unmarkChat(ID)
    expect(again.chatMarks().map((m) => m.id)).toEqual([ID2])
  })

  it('baut das Stylesheet nur aus geprüften IDs und Farben', () => {
    const css = marksCss([
      { id: ID, color: 'pink' },
      { id: '"]{} body{display:none} a[x="', color: 'pink' },
      { id: ID2, color: 'rot;}body{display:none' as never }
    ])
    expect(css).toBe(`a[href$="/chat/${ID}"]{box-shadow:inset 4px 0 0 #ff4696 !important;background-color:#ff469626 !important;border-radius:6px !important}`)
    expect(marksCss([])).toBe('')
  })
})

describe('Anmeldeseite im eingebetteten Claude-Tab', () => {
  it('erkennt die Anmeldung bei claude.ai und bei Google, sonst nichts', async () => {
    const { isLoginUrl } = await import('../src/shared/chatmarks')
    expect(isLoginUrl('https://claude.ai/login')).toBe(true)
    expect(isLoginUrl('https://claude.ai/login?returnTo=%2Fnew')).toBe(true)
    expect(isLoginUrl('https://accounts.google.com/o/oauth2/v2/auth?client_id=x')).toBe(true)
    expect(isLoginUrl('https://claude.ai/new')).toBe(false)
    expect(isLoginUrl('https://claude.ai/chat/123')).toBe(false)
    expect(isLoginUrl('https://claude.ai.evil.example/login')).toBe(false)
    expect(isLoginUrl('kein link')).toBe(false)
  })
})
