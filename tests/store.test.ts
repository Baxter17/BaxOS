import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { appendJsonl, fileLabel, isObject, onCorrupt, quarantine, readJson, readJsonl, renameWithRetry, RENAME_TRIES, tmpName, writeFileAtomic, writeJson, type Corruption } from '../src/main/store'
import { Library } from '../src/main/library'
import { loadSettings } from '../src/main/settings'
import { Board } from '../src/main/board'
import { Secrets } from '../src/main/secrets'

const tmp = (): string => mkdtempSync(join(tmpdir(), 'baxos-store-'))
const backups = (dir: string, name: string): string[] => readdirSync(dir).filter((f) => f.startsWith(`${name}.kaputt-`))

afterEach(() => onCorrupt(null))

describe('Sicheres Schreiben', () => {
  it('schreibt über eine Nachbardatei und lässt keine Reste liegen', () => {
    const dir = tmp()
    const f = join(dir, 'a.json')
    writeJson(f, { x: 1 })
    writeJson(f, { x: 2 })
    expect(readJson(f, null)).toEqual({ x: 2 })
    expect(readdirSync(dir)).toEqual(['a.json'])
  })

  it('eine halb geschriebene Nachbardatei schadet nicht', () => {
    const dir = tmp()
    const f = join(dir, 'a.json')
    writeJson(f, { ok: true })
    writeFileSync(tmpName(f), '{"ok": fal')
    expect(readJson(f, null)).toEqual({ ok: true })
    writeJson(f, { ok: 'neu' })
    expect(readJson(f, null)).toEqual({ ok: 'neu' })
    expect(existsSync(tmpName(f))).toBe(false)
  })

  it('sichert eine kaputte Datei, liefert den Fallback und meldet es', () => {
    const dir = tmp()
    const f = join(dir, 'settings.json')
    writeFileSync(f, '{"projects": [')
    const seen: Corruption[] = []
    let cb = ''
    const v = readJson(f, { leer: true }, { onCorrupt: (b) => (cb = b) })
    expect(v).toEqual({ leer: true })
    expect(existsSync(f)).toBe(false)
    const [b] = backups(dir, 'settings.json')
    expect(readFileSync(join(dir, b), 'utf8')).toBe('{"projects": [')
    expect(cb).toBe(join(dir, b))
    // Vor dem Anmelden gefundene Fälle werden nachgereicht.
    onCorrupt((c) => seen.push(c))
    expect(seen.map((c) => c.file)).toContain(f)
  })

  it('zweites Schreiben überschreibt die Sicherung nicht, zweiter Schaden bekommt eine eigene Sicherung', () => {
    const dir = tmp()
    const f = join(dir, 'library.json')
    onCorrupt(() => {})
    writeFileSync(f, 'kaputt 1')
    readJson(f, {})
    writeJson(f, { workflows: [] })
    writeJson(f, { workflows: [1] })
    writeFileSync(f, 'kaputt 2')
    readJson(f, {})
    const list = backups(dir, 'library.json')
    expect(list).toHaveLength(2)
    expect(list.map((b) => readFileSync(join(dir, b), 'utf8')).sort()).toEqual(['kaputt 1', 'kaputt 2'])
  })

  it('gleicher Zeitpunkt: Sicherungsnamen kollidieren nicht', () => {
    const dir = tmp()
    const f = join(dir, 'x.json')
    onCorrupt(() => {})
    const now = new Date('2026-11-21T10:00:00Z')
    writeFileSync(f, '1')
    const a = quarantine(f, now)
    writeFileSync(f, '2')
    const b = quarantine(f, now)
    expect(a).not.toBe(b)
    expect(b.endsWith('-2')).toBe(true)
  })

  it('falsche Form gilt als kaputt', () => {
    const dir = tmp()
    const f = join(dir, 'board.json')
    onCorrupt(() => {})
    writeFileSync(f, '[1, 2]')
    expect(readJson(f, { cards: [] }, { valid: (v): v is { cards: never[] } => isObject(v) })).toEqual({ cards: [] })
    expect(backups(dir, 'board.json')).toHaveLength(1)
  })

  it('wiederholt das Umbenennen bei EPERM (Windows) und gibt nach wenigen Versuchen auf', () => {
    let calls = 0
    const flaky = (): void => {
      calls++
      if (calls < 3) throw Object.assign(new Error('busy'), { code: 'EPERM' })
    }
    renameWithRetry('a', 'b', flaky)
    expect(calls).toBe(3)
    calls = 0
    const never = (): void => {
      calls++
      throw Object.assign(new Error('busy'), { code: 'EBUSY' })
    }
    expect(() => renameWithRetry('a', 'b', never)).toThrow('busy')
    expect(calls).toBe(RENAME_TRIES)
    calls = 0
    expect(() => renameWithRetry('a', 'b', () => { calls++; throw Object.assign(new Error('weg'), { code: 'ENOENT' }) })).toThrow('weg')
    expect(calls).toBe(1)
  })

  it('räumt die Nachbardatei weg, wenn das Umbenennen endgültig scheitert, und lässt das Original stehen', () => {
    const dir = tmp()
    const f = join(dir, 'a.json')
    writeJson(f, { alt: true })
    expect(() => writeFileAtomic(f, 'neu', () => { throw Object.assign(new Error('gesperrt'), { code: 'EACCES' }) })).toThrow('gesperrt')
    expect(readJson(f, null)).toEqual({ alt: true })
    expect(existsSync(tmpName(f))).toBe(false)
  })

  it('JSONL: kaputte letzte Zeile bricht das Lesen nicht ab, der nächste Eintrag beginnt auf neuer Zeile', () => {
    const f = join(tmp(), 'usage.jsonl')
    appendJsonl(f, { n: 1 })
    writeFileSync(f, readFileSync(f, 'utf8') + '{"n": 2, "hal')
    expect(readJsonl(f)).toEqual([{ n: 1 }])
    appendJsonl(f, { n: 3 })
    expect(readJsonl(f)).toEqual([{ n: 1 }, { n: 3 }])
    expect(readJsonl(join(tmp(), 'fehlt.jsonl'))).toEqual([])
  })

  it('nennt Dateien in Alltagssprache', () => {
    expect(fileLabel('/h/BaxOS/settings.json')).toBe('die Einstellungen')
    expect(fileLabel('/h/BaxOS/chats/coding.json')).toBe('den Chatverlauf')
    expect(fileLabel('/h/BaxOS/etwas.json')).toBe('etwas.json')
  })
})

describe('Ablagen nutzen das sichere Schreiben', () => {
  it('Einstellungen: kaputte Datei wird gesichert statt überschrieben, Projekte bleiben in der Sicherung', () => {
    const dir = tmp()
    const f = join(dir, 'settings.json')
    onCorrupt(() => {})
    writeFileSync(f, '{"projects": [{"id": "app", "path": "/x", "teams": ["coding"]}], ')
    const s = loadSettings(f)
    expect(s.projects).toEqual([])
    const [b] = backups(dir, 'settings.json')
    expect(readFileSync(join(dir, b), 'utf8')).toContain('"app"')
    expect(isObject(JSON.parse(readFileSync(f, 'utf8')))).toBe(true)
  })

  it('Bibliothek, Board und Zugangsdaten starten nach einem Schaden leer und sichern die Datei', () => {
    const dir = tmp()
    onCorrupt(() => {})
    writeFileSync(join(dir, 'library.json'), '{"workflows": [')
    expect(new Library(join(dir, 'library.json')).workflows()).toEqual([])
    writeFileSync(join(dir, 'board.json'), '{"cards": 5}')
    expect(new Board(dir).cards()).toEqual([])
    writeFileSync(join(dir, 'secrets.json'), '{"A": 1}')
    const sec = new Secrets(join(dir, 'secrets.json'), { available: () => true, encrypt: (t) => Buffer.from(t), decrypt: (b) => b.toString() })
    expect(sec.has('A')).toBe(false)
    for (const n of ['library.json', 'board.json', 'secrets.json']) expect(backups(dir, n)).toHaveLength(1)
  })
})
