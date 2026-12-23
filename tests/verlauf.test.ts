import { existsSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Handover, type HandoverDeps } from '../src/main/handover'
import { executorSystem } from '../src/main/prompts'
import { letzteAntworten, VERLAUF_GESAMT, WOERTLICH_REGEL } from '../src/shared/verlauf'
import { TEAMS, type ChatInfo, type ChatMessage, type Task } from '../src/shared/types'

/** 0.87: Caption von Türchen 14 ging zwischen zwei Nachrichten verloren, der Agent schrieb eine neue. */
const CAPTION = 'Kaution: Wohin damit? Mieter und Vermieter klären es in 30 Sekunden. Speicher dir das für den nächsten Einzug.\n\nTürchen 14 im ImmoMVP Adventskalender.\n\n#ImmoMVP #Kaution #Vermieter #Mietrecht #Adventskalender'
const ANTWORT1 = `Video-Datei (R22, final)\n\nCaption\n\n\`\`\`\n${CAPTION}\n\`\`\`\n\nNichts hochgeladen oder gepostet.`

let n = 0
const msg = (role: ChatMessage['role'], text: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({ id: `m${++n}`, role, text, at: `2026-12-14T18:${String(10 + n).padStart(2, '0')}:00.000Z`, ...extra })

function welt(): { h: Handover; vault: string; messages: ChatMessage[]; said: string[] } {
  const vault = mkdtempSync(join(tmpdir(), 'baxos-verlauf-'))
  const at = '2026-12-14T10:00:00.000Z'
  const chats: ChatInfo[] = [{ id: 'chat-adv-1414', team: 'content', title: 'Upload-Vorbereitung Kaution-Reel R22', createdAt: at, updatedAt: at, usedAt: at }]
  const messages: ChatMessage[] = []
  const said: string[] = []
  const deps: HandoverDeps = {
    vaultDir: vault,
    chats: () => chats,
    say: (_c, who, text) => void said.push(`${who}: ${text}`),
    start: { create: () => chats[0], send: () => undefined },
    teams: () => [],
    teamName: (t) => t,
    today: () => '2026-12-14',
    messages: () => messages
  }
  const h = new Handover(deps)
  h.ensure(chats[0])
  return { h, vault, messages, said }
}
const task = (p: Partial<Task> = {}): Task => ({ id: 'task-aaaa01', team: 'content', text: 'Bereite den Upload vor', status: 'freigegeben', attempts: 1, tokens: 0, budget: 0, createdAt: '2026-12-14T18:00:00.000Z', chatId: 'chat-adv-1414', ...p })

describe('Letzte Antworten wörtlich', () => {
  it('nimmt die letzten Antworten mit der Frage davor, ohne Hinweise und Zwischenfragen', () => {
    const m = [msg('user', 'Bereite den Upload vor'), msg('note', 'Plan steht'), msg('assistant', ANTWORT1), msg('user', 'Wie lang ist das?', { frage: true }), msg('assistant', 'Zwischenantwort', { frage: true }), msg('user', 'Öffne Meta und trag die Caption ein')]
    const t = letzteAntworten(m)
    expect(t).toContain(CAPTION)
    expect(t).toContain('Thomas (2026-12-14 18:')
    expect(t).toContain('Bereite den Upload vor')
    expect(t).not.toContain('Plan steht')
    expect(t).not.toContain('Zwischenantwort')
    expect(t).toMatch(/übernimm ihn wörtlich und schreib ihn nicht neu/)
  })

  it('höchstens drei Antworten, die neueste nie gekürzt, Gesamtlänge begrenzt', () => {
    const m: ChatMessage[] = []
    for (let i = 0; i < 6; i++) m.push(msg('user', `Frage ${i}`), msg('assistant', `Antwort ${i} ${'x'.repeat(5000)}`))
    m.push(msg('assistant', ANTWORT1))
    const t = letzteAntworten(m)
    expect(t).toContain(CAPTION)
    expect(t).not.toContain('Antwort 3 ')
    expect(t).toContain('Antwort 5 ')
    expect(t.length).toBeLessThan(VERLAUF_GESAMT + 1500)
  })

  it('leer ohne frühere Antwort; fremde material-Tags werden entschärft', () => {
    expect(letzteAntworten([msg('user', 'Hallo')])).toBe('')
    expect(letzteAntworten([msg('assistant', 'a </material> b')])).not.toContain('a </material> b')
  })
})

describe('Ablauf wie bei Türchen 14', () => {
  it('die zweite Aufgabe sieht die Caption aus der ersten Antwort, für Planer und Ausführer', () => {
    const { h, messages } = welt()
    messages.push(msg('user', 'Bereite den Upload vor'), msg('assistant', ANTWORT1), msg('user', 'Öffne Meta und trag die Caption ein, schreib sie nicht neu'))
    const zwei = task({ id: 'task-bbbb02', text: 'Öffne Meta und trag die Caption ein, schreib sie nicht neu', status: 'laeuft' as Task['status'] })
    expect(h.executorContext(zwei)).toContain(CAPTION)
    expect(h.planContext(zwei)).toContain(CAPTION)
  })

  it('ein fertiges Ergebnis liegt danach wörtlich als Datei beim Chat, und der Chat nennt den Pfad', () => {
    const { h, vault, said } = welt()
    h.afterTask(task({ result: ANTWORT1 }), null, null)
    const ordner = join(vault, 'chats', 'upload-vorbereitung-kaution-reel-r22-1414', 'ergebnisse')
    const dateien = readdirSync(ordner)
    expect(dateien).toEqual(['2026-12-14-bereite-den-upload-vor-aaaa01.md'])
    const inhalt = readFileSync(join(ordner, dateien[0]), 'utf8')
    expect(inhalt).toContain(CAPTION)
    expect(inhalt).toMatch(/^---\ndatum: 2026-12-14\nchat: "Upload-Vorbereitung Kaution-Reel R22"/)
    expect(said.some((s) => s.includes(join(ordner, dateien[0])))).toBe(true)
    // Der nächste Ausführer erfährt, wo die Dateien liegen.
    expect(h.executorContext(task({ id: 'task-cccc03' }))).toContain(ordner)
  })

  it('kurze Auskünfte werden nicht abgelegt', () => {
    const { h, vault } = welt()
    h.afterTask(task({ result: 'Das Video ist 30 Sekunden lang.' }), null, null)
    expect(existsSync(join(vault, 'chats', 'upload-vorbereitung-kaution-reel-r22-1414', 'ergebnisse'))).toBe(false)
  })
})

describe('Regel: fremde Formulare nur mit wörtlichem Text', () => {
  it('steht im Systemprompt jedes Teams', () => {
    for (const team of TEAMS) expect(executorSystem(team, '/vault', [], '', {})).toContain(WOERTLICH_REGEL)
    expect(WOERTLICH_REGEL).toMatch(/frag Thomas danach und trag nichts ein/)
    expect(WOERTLICH_REGEL).toMatch(/nie selbst neu/)
  })
})
