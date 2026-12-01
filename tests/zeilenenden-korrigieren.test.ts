import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
// @ts-expect-error reines JS-Modul
import { gitIn, korrigiereZeilenenden } from '../scripts/zeilenenden.mjs'

type R = { status: number; stdout?: string; stderr?: string }

const ordner: string[] = []
afterEach(() => {
  for (const o of ordner.splice(0)) rmSync(o, { recursive: true, force: true })
})

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe']
  })

const hatCrlf = (pfad: string): boolean => readFileSync(pfad, 'utf8').includes('\r\n')

/**
 * Stellt den Zustand auf Thomas' Rechner nach: Dateien mit CRLF ausgecheckt (core.autocrlf=true), danach kam die
 * .gitattributes mit eol=lf. Der Index kennt die Dateien mit alter Zeit, darum gilt der Baum als sauber und git schreibt nichts neu.
 */
const festgefahren = (dateien: string[]): string => {
  const dir = mkdtempSync(join(tmpdir(), 'baxos-eol-'))
  ordner.push(dir)
  git(dir, 'init', '-q', '-b', 'main')
  git(dir, 'config', 'core.autocrlf', 'false')
  for (const d of dateien) {
    mkdirSync(dirname(join(dir, d)), { recursive: true })
    writeFileSync(join(dir, d), 'zeile 1\nzeile 2\n')
  }
  git(dir, 'add', '-A')
  git(dir, 'commit', '-qm', 'ohne gitattributes')
  git(dir, 'config', 'core.autocrlf', 'true')
  for (const d of dateien) rmSync(join(dir, d))
  git(dir, 'checkout', '--', '.')
  writeFileSync(join(dir, '.gitattributes'), '* text=auto eol=lf\n')
  git(dir, 'add', '.gitattributes')
  git(dir, 'commit', '-qm', 'gitattributes')
  // Alte Dateizeiten wie bei einem Ordner, der seit Wochen liegt (sonst prüft git aus Vorsicht den Inhalt).
  const alt = new Date(Date.now() - 3600_000)
  for (const d of dateien) utimesSync(join(dir, d), alt, alt)
  git(dir, 'update-index', '-q', '--refresh')
  return dir
}

describe('korrigiereZeilenenden mit echtem git', () => {
  it('schreibt CRLF-Dateien, die git für unverändert hält, mit LF neu', () => {
    const dir = festgefahren(['resources/baxos-team/baxos-architektur.md', 'resources/skill.md'])
    // Ausgangslage wie im Release-Lauf: CRLF in der Datei, git status leer.
    expect(hatCrlf(join(dir, 'resources/baxos-team/baxos-architektur.md'))).toBe(true)
    expect(git(dir, 'status', '--porcelain')).toBe('')

    const r = korrigiereZeilenenden(gitIn(dir))
    expect(r.ok).toBe(true)
    expect([...r.korrigiert].sort()).toEqual(['resources/baxos-team/baxos-architektur.md', 'resources/skill.md'])
    expect(hatCrlf(join(dir, 'resources/baxos-team/baxos-architektur.md'))).toBe(false)
    expect(hatCrlf(join(dir, 'resources/skill.md'))).toBe(false)
    expect(git(dir, 'status', '--porcelain')).toBe('')
    expect(git(dir, 'ls-files', '--eol')).not.toMatch(/w\/crlf/)
  })

  it('lässt Dateien mit lokalen Änderungen unangetastet', () => {
    const dir = festgefahren(['resources/a.md', 'resources/b.md'])
    writeFileSync(join(dir, 'resources/b.md'), 'zeile 1\r\neigene Änderung\r\n')

    const r = korrigiereZeilenenden(gitIn(dir))
    expect(r.ok).toBe(true)
    expect(r.korrigiert).toEqual(['resources/a.md'])
    expect(r.uebersprungen).toEqual(['resources/b.md'])
    expect(readFileSync(join(dir, 'resources/b.md'), 'utf8')).toBe('zeile 1\r\neigene Änderung\r\n')
    expect(hatCrlf(join(dir, 'resources/a.md'))).toBe(false)
    expect(git(dir, 'status', '--porcelain').trim()).toBe('M resources/b.md')
  })

  it('kommt mit Umlauten, Leerzeichen und eckigen Klammern im Dateinamen zurecht', () => {
    const name = 'resources/Vorlagen [neu]/Übersicht (1).md'
    const dir = festgefahren([name])
    const r = korrigiereZeilenenden(gitIn(dir))
    expect(r.ok).toBe(true)
    expect(r.korrigiert).toEqual([name])
    expect(hatCrlf(join(dir, name))).toBe(false)
    expect(git(dir, 'status', '--porcelain')).toBe('')
  })

  it('tut nichts, wenn alles LF hat', () => {
    const dir = festgefahren(['resources/a.md'])
    expect(korrigiereZeilenenden(gitIn(dir)).korrigiert).toHaveLength(1)
    const zweiter = korrigiereZeilenenden(gitIn(dir))
    expect(zweiter).toEqual({ ok: true, korrigiert: [], uebersprungen: [] })
  })

  it('außerhalb eines Git-Ordners: nichts zu tun, kein Abbruch', () => {
    const dir = mkdtempSync(join(tmpdir(), 'baxos-eol-'))
    ordner.push(dir)
    expect(korrigiereZeilenenden(gitIn(dir))).toEqual({ ok: true, korrigiert: [], uebersprungen: [] })
  })
})

describe('korrigiereZeilenenden (Abläufe)', () => {
  const zeile = (p: string) => `i/lf    w/crlf  attr/text=auto eol=lf \t${p}\0`
  const fake = (antworten: Record<string, R>) => {
    const aufrufe: string[] = []
    const g = (args: string[]): R => {
      const key = args.join(' ')
      aufrufe.push(key)
      const treffer = Object.keys(antworten).find((k) => key.startsWith(k))
      return treffer ? antworten[treffer] : { status: 0, stdout: '' }
    }
    return { g, aufrufe }
  }

  it('setzt den Index zurück, wenn das Auschecken scheitert', () => {
    const f = fake({
      'ls-files --eol -z': { status: 0, stdout: zeile('a.md') },
      '--literal-pathspecs checkout HEAD': { status: 1, stderr: 'Datei gesperrt' }
    })
    const r = korrigiereZeilenenden(f.g)
    expect(r.ok).toBe(false)
    expect(r.meldung).toContain('Datei gesperrt')
    expect(f.aufrufe).toContain('--literal-pathspecs reset -q HEAD -- a.md')
  })

  it('arbeitet viele Dateien in Paketen ab (Länge der Befehlszeile unter Windows)', () => {
    const viele = Array.from({ length: 250 }, (_, i) => `r/${i}.md`)
    const f = fake({ 'ls-files --eol -z': { status: 0, stdout: viele.map(zeile).join('') } })
    const r = korrigiereZeilenenden(f.g)
    expect(r.ok).toBe(true)
    expect(r.korrigiert).toHaveLength(250)
    expect(f.aufrufe.filter((a) => a.includes(' rm --cached '))).toHaveLength(3)
    expect(f.aufrufe.filter((a) => a.includes(' checkout HEAD '))).toHaveLength(3)
  })

  it('ignoriert Dateien, die schon im Repo CRLF haben oder LF in der Arbeitskopie', () => {
    const f = fake({
      'ls-files --eol -z': { status: 0, stdout: 'i/crlf  w/crlf  attr/text=auto eol=lf \talt.bat\0i/lf    w/lf    attr/text=auto eol=lf \tok.md\0' }
    })
    expect(korrigiereZeilenenden(f.g)).toEqual({ ok: true, korrigiert: [], uebersprungen: [] })
    expect(f.aufrufe).toEqual(['ls-files --eol -z'])
  })
})
