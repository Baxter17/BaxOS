import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { insideAttachments, parseAttachments, safeName, saveAttachments } from '../src/main/attachments'
import { Board } from '../src/main/board'
import { planMove } from '../src/main/chats'
import { executorSystem, orchestratorSystem, parseSendOptions, taskText } from '../src/main/prompts'
import { acceptFiles, attachmentSection, boardCanTake, fileKind, fileSize, MAX_ATTACHMENT_BYTES, MAX_ATTACHMENTS, ownText, parseAttachmentSection } from '../src/shared/attachments'
import { REFERENCE_RULE, referenceSection } from '../src/shared/referenz'
import type { Task } from '../src/shared/types'

const temp = (): string => mkdtempSync(join(tmpdir(), 'baxos-anhang-'))
const bytes = (n: number): Uint8Array => new Uint8Array(n).fill(7)
const MP3 = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(40, 1)])
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
const team = { id: 'content' as const, name: 'Content', colorVar: '', focus: 'Reels' }

describe('Annahme im Eingabefeld', () => {
  it('nimmt jeden Dateityp an, meldet leere, zu große und zu viele', () => {
    const r = acceptFiles(0, [
      { name: 'beat.mp3', size: 10 },
      { name: 'angebot.pdf', size: 10 },
      { name: 'projekt.zip', size: 10 },
      { name: 'leer.txt', size: 0 },
      { name: 'roh.mov', size: MAX_ATTACHMENT_BYTES + 1 }
    ])
    expect(r.accepted.map((f) => f.name)).toEqual(['beat.mp3', 'angebot.pdf', 'projekt.zip'])
    expect(r.error).toBe('„leer.txt“ ist leer. „roh.mov“ ist größer als 500 MB.')
    const full = acceptFiles(MAX_ATTACHMENTS - 1, [
      { name: 'x', size: 1 },
      { name: 'y', size: 1 }
    ])
    expect(full.accepted).toHaveLength(1)
    expect(full.error).toBe('Höchstens 10 Dateien pro Nachricht.')
  })

  it('zeigt Größen auf Deutsch und das passende Symbol', () => {
    expect(fileSize(500)).toBe('1 KB')
    expect(fileSize(1.25 * 1024 * 1024)).toBe('1,3 MB')
    expect(fileSize(22 * 1024 * 1024)).toBe('22 MB')
    expect(['a.mp3', 'b.WAV', 'c.png', 'd.mp4', 'e.pdf'].map(fileKind)).toEqual(['audio', 'audio', 'bild', 'video', 'datei'])
  })

  it('bietet „Zum Board hinzufügen“ nur für Arten an, die das Board kennt', () => {
    expect(['a.png', 'b.mp4', 'c.glb'].every(boardCanTake)).toBe(true)
    expect(['a.mp3', 'b.pdf', 'ohne-endung'].some(boardCanTake)).toBe(false)
  })
})

describe('Ablage im Main', () => {
  it('säubert Dateinamen', () => {
    expect(safeName('C:\\Users\\x\\..\\Bild 1.png')).toBe('Bild 1.png')
    expect(safeName('../../etc/passwd')).toBe('passwd')
    expect(safeName('a<b>:c?|d.txt')).toBe('abcd.txt')
    expect(safeName('zeile\nzwei.mp3')).toBe('zeilezwei.mp3')
    expect(safeName('.versteckt')).toBe('versteckt')
    expect(safeName('')).toBe('datei')
  })

  it('prüft, was das Fenster schickt', () => {
    const dir = temp()
    const mp3 = join(dir, 'beat.mp3')
    const env = join(dir, '.env')
    writeFileSync(mp3, MP3)
    writeFileSync(env, 'X=1')
    expect(parseAttachments(undefined)).toEqual({ files: [] })
    expect(parseAttachments([{ name: 'beat.mp3', path: mp3 }]).files).toMatchObject([{ name: 'beat.mp3', size: MP3.length }])
    expect(parseAttachments([{ name: 'shot.png', data: bytes(3).buffer }]).files).toMatchObject([{ name: 'shot.png', size: 3 }])
    expect(parseAttachments([{ name: 'a.png', data: 'keine bytes' }]).error).toContain('ließ sich nicht lesen')
    expect(parseAttachments([{ name: 'a.png', path: join(dir, 'fehlt.png') }]).error).toContain('ließ sich nicht lesen')
    expect(parseAttachments([{ name: 'ordner', path: dir }]).error).toContain('ist keine Datei')
    expect(parseAttachments([{ name: '.env', data: bytes(1).buffer }]).error).toContain('Schlüsseldatei')
    expect(parseAttachments(Array.from({ length: 11 }, (_, i) => ({ name: `${i}.txt`, data: bytes(1).buffer }))).error).toBe('Höchstens 10 Dateien pro Nachricht.')
  })

  it('nimmt keine Schlüsseldatei unter harmlosem Namen', () => {
    const dir = temp()
    mkdirSync(join(dir, '.ssh'))
    writeFileSync(join(dir, 'server.pem'), 'x')
    writeFileSync(join(dir, '.ssh', 'config'), 'x')
    expect(parseAttachments([{ name: 'foto.png', path: join(dir, 'server.pem') }]).error).toContain('Schlüsseldatei')
    expect(parseAttachments([{ name: 'notiz.txt', path: join(dir, '.ssh', 'config') }]).error).toContain('Schlüsseldatei')
  })

  it('legt eine MP3 beim Chat ab, überschreibt nichts und kopiert beim erneuten Versuch nicht noch einmal', async () => {
    const src = join(temp(), 'beat.mp3')
    writeFileSync(src, MP3)
    const root = join(temp(), 'anhaenge')
    const incoming = parseAttachments([{ name: 'beat.mp3', path: src }]).files
    const [a] = await saveAttachments(root, 'chat-1', incoming)
    const [b] = await saveAttachments(root, 'chat-1', incoming)
    expect(a).toEqual({ name: 'beat.mp3', path: join(root, 'chat-1', 'beat.mp3'), size: MP3.length })
    expect(readFileSync(a.path).equals(MP3)).toBe(true)
    expect(b.name).toBe('beat-2.mp3')
    const again = await saveAttachments(root, 'chat-1', parseAttachments([{ name: a.name, path: a.path }]).files)
    expect(again[0].name).toBe('beat.mp3')
    expect(readdirSync(join(root, 'chat-1'))).toHaveLength(2)
    expect(await saveAttachments(root, 'leer', [])).toEqual([])
    expect(existsSync(join(root, 'leer'))).toBe(false)
  })
})

describe('Board nur auf ausdrücklichen Wunsch', () => {
  it('ein Anhang erzeugt keine Karte, erst das Hinzufügen legt eine in den Eingang', async () => {
    const home = temp()
    const board = new Board(home)
    const root = join(board.assets, 'anhaenge')
    const [f] = await saveAttachments(root, 'c1', parseAttachments([{ name: 'mood.png', data: new Uint8Array(PNG).buffer }]).files)
    expect(board.cards()).toEqual([])
    expect(new Board(home).cards()).toEqual([])
    const file = insideAttachments(root, f.path)!
    const card = await board.addFilePath(file, f.name, 'drop')
    expect(typeof card === 'object' && card.inbox).toBe(true)
    expect(board.cards()).toHaveLength(1)
  })

  it('gibt nur Dateien aus dem Ordner der Anhänge frei', async () => {
    const home = temp()
    const root = join(home, 'anhaenge')
    const outside = join(home, 'geheim.png')
    writeFileSync(outside, PNG)
    await saveAttachments(root, 'c1', parseAttachments([{ name: 'a.png', data: new Uint8Array(PNG).buffer }]).files)
    expect(insideAttachments(root, outside)).toBeNull()
    expect(insideAttachments(root, join(root, '..', 'geheim.png'))).toBeNull()
    expect(insideAttachments(root, join(root, 'c1'))).toBeNull()
    expect(insideAttachments(root, root)).toBeNull()
    expect(insideAttachments(root, 42)).toBeNull()
  })
})

describe('Weitergabe an die Aufgabe', () => {
  const files = [{ name: 'beat (final).mp3', path: 'C:\\BaxOS\\board\\assets\\anhaenge\\c1\\beat (final).mp3', size: 2048 }]

  it('hängt die Pfade an und liest sie zurück', () => {
    const t = taskText('Schneide auf den Beat', [{ id: 'k1', title: 'Reel' }], [], 'Bausteine der Marke (x)', files)
    expect(t).toContain('- beat (final).mp3 | 2048 | C:\\BaxOS\\board\\assets\\anhaenge\\c1\\beat (final).mp3')
    expect(parseAttachmentSection(t)).toEqual(files)
    expect(ownText(t)).toBe('Schneide auf den Beat')
    expect(ownText(taskText('Nur Dateien', [], [], '', files))).toBe('Nur Dateien')
    expect(attachmentSection([])).toBe('')
    expect(parseAttachmentSection('Nichts dabei')).toEqual([])
  })

  it('nimmt Anhänge zu einem anderen Team mit', () => {
    const task = { id: 't1', status: 'planung', text: taskText('Los', [], [], '', files) } as unknown as Task
    expect(planMove(task, [], false).texts).toEqual([{ text: 'Los', options: { files } }])
  })

  it('übernimmt keine abgelegten Pfade aus dem Fenster', () => {
    expect(parseSendOptions({ cards: ['k1'], files: [{ name: 'x', path: 'C:\\Windows\\x', size: 1 }] })).toEqual({ model: undefined, cards: ['k1'] })
  })
})

describe('Referenz-Regel', () => {
  it('steht im Auftrag, sobald Karten angehängt sind, und nur dann', () => {
    const t = taskText('Reel bauen', Array.from({ length: 10 }, (_, i) => ({ id: `k${i}`, title: `Video ${i}` })), [])
    expect(t).toContain(REFERENCE_RULE)
    expect(taskText('Reel bauen', [], [])).toBe('Reel bauen')
    expect(referenceSection([])).toBe('')
    expect(ownText(t)).toBe('Reel bauen')
  })

  it('sagt: Inspiration, nur Stil, Design aus der Marke, nichts kopieren', () => {
    expect(REFERENCE_RULE).toContain('unverbindliche Inspiration')
    expect(REFERENCE_RULE).toContain('nur den Stil')
    expect(REFERENCE_RULE).toContain('Design-System und den Bausteinen der Marke (ImmoMVP')
    expect(REFERENCE_RULE).toContain('Kopiere keine Inhalte')
  })

  it('ist fest in Plan und Ausführung verankert', () => {
    expect(executorSystem(team, '/vault', [])).toContain(REFERENCE_RULE)
    expect(orchestratorSystem(team)).toContain('Verlange nie, eine Referenz nachzubauen')
    expect(orchestratorSystem(team)).toContain('angehängte Dateien in der Aufgabe')
  })
})
