import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ChatStore, migrateTasks, ownText, planMove } from '../src/main/chats'
import { TaskQueue, type QueueEntry } from '../src/main/tasks'
import { chatLamp, chatViews, DEFAULT_TITLE, executionStarted, isChatId, lastUsed, sidebarChats, titleFrom, type LampInput } from '../src/shared/chats'
import type { ChatInfo, ChatMessage, Task, TeamId } from '../src/shared/types'

const tmp = (): { dir: string; index: string } => {
  const root = mkdtempSync(join(tmpdir(), 'baxos-chats-'))
  const dir = join(root, 'chats')
  mkdirSync(dir)
  return { dir, index: join(root, 'chats.json') }
}
const msg = (role: ChatMessage['role'], text: string, at = new Date().toISOString()): ChatMessage => ({ id: `${role}-${Math.random()}`, role, text, at })
const task = (p: Partial<Task> = {}): Task => ({ id: 't1', team: 'content', text: 'Hooks schreiben', status: 'planung', attempts: 0, tokens: 0, budget: 0, createdAt: '2026-11-20T10:00:00.000Z', ...p })

describe('Titel aus der ersten Nachricht', () => {
  it('nimmt die erste Zeile ohne Markdown', () => {
    expect(titleFrom('## Drei Hooks für Reels\nmit Zahlen')).toBe('Drei Hooks für Reels')
    expect(titleFrom('   \n- **Login** reparieren')).toBe('Login reparieren')
  })
  it('kürzt an einer Wortgrenze mit Auslassung', () => {
    const t = titleFrom('Schreib mir bitte einen ausführlichen Blogartikel über Nebenkostenabrechnungen für private Vermieter')
    expect(t.length).toBeLessThanOrEqual(49)
    expect(t.endsWith('…')).toBe(true)
    expect(t).not.toMatch(/\s…$/)
  })
  it('ohne Text bleibt „Neuer Chat“', () => {
    expect(titleFrom('  \n ')).toBe(DEFAULT_TITLE)
  })
  it('prüft Kennungen streng (keine Pfade)', () => {
    expect(isChatId('coding')).toBe(true)
    expect(isChatId('chat-abc-12')).toBe(true)
    expect(isChatId('../secrets')).toBe(false)
    expect(isChatId('a/b')).toBe(false)
    expect(isChatId(3)).toBe(false)
  })
})

describe('Ablage der Chats', () => {
  it('legt Chats an, gibt Titel aus der ersten Nachricht und hält Verläufe getrennt', () => {
    const { dir, index } = tmp()
    const s = new ChatStore(dir, index)
    const a = s.create('content')
    const b = s.create('content')
    s.push(a.id, msg('user', 'Reel-Hooks zu Nebenkosten'))
    s.push(b.id, msg('user', 'Redaktionsplan Dezember'))
    expect(s.get(a.id)?.title).toBe('Reel-Hooks zu Nebenkosten')
    expect(s.messages(a.id).map((m) => m.text)).toEqual(['Reel-Hooks zu Nebenkosten'])
    expect(s.messages(b.id).map((m) => m.text)).toEqual(['Redaktionsplan Dezember'])
    // neu geladen: alles noch da
    const again = new ChatStore(dir, index)
    expect(again.all().map((c) => c.title).sort()).toEqual(['Redaktionsplan Dezember', 'Reel-Hooks zu Nebenkosten'])
    expect(again.messages(b.id)).toHaveLength(1)
  })

  it('umbenennen hält den Titel fest, archivieren blendet aus „zuletzt benutzt“ aus', () => {
    const { dir, index } = tmp()
    const s = new ChatStore(dir, index)
    const a = s.create('coding')
    s.rename(a.id, '  Login   Maske ')
    s.push(a.id, msg('user', 'Etwas ganz anderes'))
    expect(s.get(a.id)?.title).toBe('Login Maske')
    expect(s.get(a.id)?.named).toBe(true)
    expect(s.lastUsed('coding')?.id).toBe(a.id)
    s.archive(a.id, true)
    expect(s.lastUsed('coding')).toBeNull()
    // ohne Chat-Angabe entsteht dann ein neuer
    const r = s.resolve('coding')
    expect(r.id).not.toBe(a.id)
    s.archive(a.id, false)
    expect(s.get(a.id)?.archived).toBeUndefined()
  })

  it('ohne Chat-Angabe gilt der zuletzt benutzte Chat des Teams, ein fremder Chat zählt nicht', () => {
    const { dir, index } = tmp()
    const s = new ChatStore(dir, index)
    const a = s.create('design')
    const other = s.create('coding')
    s.push(a.id, msg('user', 'eins', '2026-11-20T10:00:00.000Z'))
    expect(s.resolve('design').id).toBe(a.id)
    expect(s.resolve('design', other.id).id).toBe(a.id)
    expect(s.resolve('design', 'gibt-es-nicht').id).toBe(a.id)
  })

  it('neue Antworten sind ungelesen, außer der Chat ist offen', () => {
    const { dir, index } = tmp()
    const s = new ChatStore(dir, index)
    const a = s.create('content')
    s.push(a.id, msg('assistant', 'Fertig'))
    expect(s.get(a.id)?.unread).toBe(true)
    s.view(a.id)
    expect(s.get(a.id)?.unread).toBeUndefined()
    s.push(a.id, msg('assistant', 'Noch was'))
    expect(s.get(a.id)?.unread).toBeUndefined()
    s.view(null)
    s.push(a.id, msg('error', 'Fehler'))
    expect(s.get(a.id)?.unread).toBe(true)
  })

  it('meldet jede Änderung', () => {
    const { dir, index } = tmp()
    let n = 0
    const s = new ChatStore(dir, index, () => n++)
    const a = s.create('content')
    s.push(a.id, msg('user', 'x'))
    expect(n).toBe(2)
  })
})

describe('Umzug aus 0.12', () => {
  const old = (dir: string, team: string, messages: ChatMessage[], extra: Record<string, unknown> = {}): void => writeFileSync(join(dir, `${team}.json`), JSON.stringify({ sessionId: 's1', messages, ...extra }))

  it('der bisherige Team-Chat wird der erste Chat des Teams, verlustfrei', () => {
    const { dir, index } = tmp()
    const messages = [msg('user', 'Login-Maske um E-Mail ergänzen', '2026-11-01T08:00:00.000Z'), msg('assistant', 'Erledigt', '2026-11-01T08:05:00.000Z')]
    old(dir, 'coding', messages)
    const before = readFileSync(join(dir, 'coding.json'), 'utf8')
    const s = new ChatStore(dir, index)
    expect(s.migrate(['coding', 'design'])).toEqual(['coding'])
    const c = s.get('coding')!
    expect(c).toMatchObject({ team: 'coding', title: 'Login-Maske um E-Mail ergänzen', createdAt: '2026-11-01T08:00:00.000Z', updatedAt: '2026-11-01T08:05:00.000Z' })
    expect(s.messages('coding')).toEqual(messages)
    // Die alte Datei bleibt unverändert, samt älterer Felder.
    expect(readFileSync(join(dir, 'coding.json'), 'utf8')).toBe(before)
    // Design hatte keinen Chat und keine Aufgaben: kein leerer Chat.
    expect(s.get('design')).toBeNull()
  })

  it('läuft er zweimal, ändert sich nichts', () => {
    const { dir, index } = tmp()
    old(dir, 'content', [msg('user', 'Redaktionsplan')])
    const s = new ChatStore(dir, index)
    s.migrate(['content'])
    const first = readFileSync(index, 'utf8')
    expect(s.migrate(['content'])).toEqual([])
    expect(new ChatStore(dir, index).migrate(['content'])).toEqual([])
    expect(readFileSync(index, 'utf8')).toBe(first)
    expect(new ChatStore(dir, index).all()).toHaveLength(1)
  })

  it('ein Team mit alten Aufgaben, aber ohne Chat-Datei bekommt seinen ersten Chat', () => {
    const { dir, index } = tmp()
    const s = new ChatStore(dir, index)
    expect(s.migrate(['assistenz'], new Set<TeamId>(['assistenz']))).toEqual(['assistenz'])
    expect(s.messages('assistenz')).toEqual([])
  })

  it('alte Aufgaben ohne Chat gehören zum ersten Chat, vorhandene Zuordnungen bleiben', () => {
    const tasks = [task({ id: 'a', team: 'coding' }), task({ id: 'b', team: 'coding', chatId: 'chat-x' }), task({ id: 'c', team: 'design' })]
    const changed = migrateTasks(tasks, new Set(['coding']))
    expect(changed.map((t) => [t.id, t.chatId])).toEqual([['a', 'coding']])
    expect(migrateTasks(changed, new Set(['coding']))).toEqual([])
  })

  it('Eingereihtes ohne Chat gehört zum ersten Chat des Teams', () => {
    let saved: QueueEntry[] = []
    const q = new TaskQueue([{ id: 'q1', team: 'coding', text: 'danach', at: '' }], (items) => (saved = items))
    expect(q.assignChats(new Set(['coding']))).toBe(true)
    expect(saved[0].chatId).toBe('coding')
    expect(q.assignChats(new Set(['coding']))).toBe(false)
  })
})

const info = (p: Partial<ChatInfo>): ChatInfo => ({ id: 'c1', team: 'content', title: 'T', createdAt: '2026-11-20T10:00:00.000Z', updatedAt: '2026-11-20T10:00:00.000Z', usedAt: '2026-11-20T10:00:00.000Z', ...p })
const lamp = (p: Partial<LampInput> = {}): LampInput => ({ running: new Map(), taskOf: () => null, needs: new Set(), queue: [], ...p })

describe('Zustand je Chat', () => {
  it('arbeitet nur der Chat, dessen Aufgabe gerade läuft', () => {
    const a = info({ id: 'a' })
    const b = info({ id: 'b' })
    const d = lamp({ running: new Map([['content', ['a']]]), taskOf: (id) => (id === 'a' ? task({ chatId: 'a', status: 'ausfuehrung' }) : null), queue: [{ id: 'q', team: 'content', chatId: 'b', text: 'zweites', at: '' }] })
    expect(chatLamp(a, d)).toBe('arbeitet')
    expect(chatLamp(b, d)).toBe('eingereiht')
    const views = chatViews([a, b], d)
    expect(views[1]).toMatchObject({ state: 'eingereiht', queued: [{ id: 'q', text: 'zweites', at: '' }] })
    // Aufgaben anderer Chats desselben Teams halten nichts auf: kein „wartet hinter“.
    expect(views[1]).not.toHaveProperty('behind')
    expect(views[0].queued).toEqual([])
  })
  it('wartet auf dich vor allem anderen, neu nach Eingereiht', () => {
    expect(chatLamp(info({}), lamp({ taskOf: () => task({ status: 'eskaliert' }) }))).toBe('wartet')
    expect(chatLamp(info({}), lamp({ taskOf: () => task({ status: 'ausfuehrung', paused: { reason: 'Freigabe', since: '' } }), running: new Map([['content', ['c1']]]) }))).toBe('wartet')
    expect(chatLamp(info({}), lamp({ needs: new Set(['c1']) }))).toBe('wartet')
    expect(chatLamp(info({ unread: true }), lamp())).toBe('neu')
    expect(chatLamp(info({}), lamp())).toBe('ruhig')
  })
  it('wartet die Aufgabe auf ein anderes Team, arbeitet der Chat (mit Stopp), nicht „wartet auf dich“', () => {
    expect(chatLamp(info({}), lamp({ taskOf: () => task({ status: 'wartet', auftragWarten: { seit: '' } }) }))).toBe('arbeitet')
    // Braucht derselbe Chat eine Freigabe von dir, geht das vor.
    expect(chatLamp(info({}), lamp({ taskOf: () => task({ status: 'wartet', auftragWarten: { seit: '' }, paused: { reason: 'x', since: '' } }) }))).toBe('wartet')
  })
  it('ein Chat ohne Team: arbeitet, solange der Master wählt, danach wartet er auf dich', () => {
    expect(chatLamp(info({ team: undefined, routing: true, pending: 'x' }), lamp())).toBe('arbeitet')
    expect(chatLamp(info({ team: undefined, pending: 'x' }), lamp())).toBe('wartet')
  })
})

describe('Seitenleiste', () => {
  const list = Array.from({ length: 7 }, (_, i) => info({ id: `c${i}`, updatedAt: `2026-11-2${i}T10:00:00.000Z`, usedAt: `2026-11-1${i}T10:00:00.000Z` }))
  it('zeigt höchstens fünf, neueste zuerst, und zählt den Rest', () => {
    const r = sidebarChats(list, 'content')
    expect(r.shown.map((c) => c.id)).toEqual(['c6', 'c5', 'c4', 'c3', 'c2'])
    expect(r.more).toBe(2)
  })
  it('der offene Chat bleibt immer sichtbar', () => {
    expect(sidebarChats(list, 'content', 'c0').shown.map((c) => c.id)).toContain('c0')
  })
  it('Archiv und fremde Teams zählen nicht', () => {
    const r = sidebarChats([...list.slice(0, 2), info({ id: 'x', archived: true }), info({ id: 'y', team: 'coding' })], 'content')
    expect(r.shown.map((c) => c.id)).toEqual(['c1', 'c0'])
    expect(lastUsed(list, 'content')?.id).toBe('c6')
  })
})

describe('Anderes Team', () => {
  const q = (id: string, text: string): QueueEntry => ({ id, team: 'marketing', chatId: 'c1', text, at: '' })
  it('vor Beginn der Ausführung: verschieben, eine laufende Planung wird abgebrochen', () => {
    expect(executionStarted(null)).toBe(false)
    expect(executionStarted(task({ status: 'planung' }))).toBe(false)
    expect(executionStarted(task({ status: 'wartet', plan: { rueckfrage: 'Welche Stadt?', komplexitaet: 'S', modell: 'standard', kriterien: [], auftrag: '' } }))).toBe(false)
    const p = planMove(task({ status: 'planung', text: 'Hooks schreiben\n\nVerbindliche Skills für diese Aufgabe: /reel-hooks' }), [], true)
    expect(p).toEqual({ started: false, abort: 't1', unqueue: [], texts: [{ text: 'Hooks schreiben', options: {} }] })
  })
  it('nur eingereiht: aus der alten Schlange nehmen und im neuen Team starten', () => {
    const p = planMove(null, [q('q1', 'erstes'), q('q2', 'zweites')], false)
    expect(p).toEqual({ started: false, unqueue: ['q1', 'q2'], texts: [{ text: 'erstes', options: {} }, { text: 'zweites', options: {} }] })
  })
  it('nach Beginn der Ausführung: abbrechen und neu starten', () => {
    expect(planMove(task({ status: 'ausfuehrung' }), [], true)).toMatchObject({ started: true, abort: 't1', texts: [{ text: 'Hooks schreiben' }] })
    expect(planMove(task({ status: 'eskaliert' }), [], false)).toMatchObject({ started: true, discard: 't1' })
  })
  it('eine fertige Aufgabe bleibt, wie sie ist, und startet im neuen Team neu; eine verworfene nicht', () => {
    const done = planMove(task({ status: 'freigegeben' }), [], false)
    expect(done.abort).toBeUndefined()
    expect(done.discard).toBeUndefined()
    expect(done.texts).toHaveLength(1)
    expect(planMove(task({ status: 'verworfen' }), [], false)).toEqual({ started: false, unqueue: [], texts: [] })
  })
  it('Text ohne angehängte Abschnitte', () => {
    expect(ownText('A\n\nReferenz-Karten im Board: x')).toBe('A')
  })
})
