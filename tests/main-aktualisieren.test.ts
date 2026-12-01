import { describe, expect, it } from 'vitest'
// @ts-expect-error reines JS-Modul
import { aktualisiereMain } from '../scripts/main-aktualisieren.mjs'

type R = { status: number; stdout?: string; stderr?: string }

/** Falsches Git: antwortet nach dem Anfang der Argumente, merkt sich alle Aufrufe. */
const fake = (antworten: Record<string, R>) => {
  const aufrufe: string[] = []
  const git = (args: string[]): R => {
    const key = args.join(' ')
    aufrufe.push(key)
    return antworten[key] ?? { status: 0, stdout: '' }
  }
  return { git, aufrufe }
}

const basis = (extra: Record<string, R> = {}): Record<string, R> => ({
  'rev-parse --is-inside-work-tree': { status: 0, stdout: 'true\n' },
  'status --porcelain': { status: 0, stdout: '' },
  'symbolic-ref --short -q HEAD': { status: 0, stdout: 'main\n' },
  'rev-parse HEAD': { status: 0, stdout: 'aaaaaaa1111\n' },
  'rev-parse --verify origin/main': { status: 0, stdout: 'bbbbbbb2222\n' },
  'merge-base --is-ancestor HEAD origin/main': { status: 0 },
  'rev-parse --short HEAD': { status: 0, stdout: 'aaaaaaa\n' },
  ...extra
})

const verboten = ['push', 'reset', 'stash', 'clean', 'checkout']

describe('aktualisiereMain', () => {
  it('holt main per Fast-Forward und meldet Commit', () => {
    const f = fake(basis())
    const r = aktualisiereMain(f.git)
    expect(r.ok).toBe(true)
    expect(f.aufrufe).toContain('fetch origin main')
    expect(f.aufrufe).toContain('merge --ff-only origin/main')
    expect(r.kurz).toBe('aaaaaaa')
  })

  it('stoppt bei nicht committeten Änderungen und fasst nichts an', () => {
    const f = fake(basis({ 'status --porcelain': { status: 0, stdout: ' M src/a.ts\n?? neu.txt\n' } }))
    const r = aktualisiereMain(f.git)
    expect(r.ok).toBe(false)
    expect(r.meldung).toMatch(/nicht committete Änderungen/)
    expect(r.meldung).toContain('src/a.ts')
    expect(f.aufrufe.some((a) => a.startsWith('fetch') || a.startsWith('merge') || a.startsWith('switch'))).toBe(false)
  })

  it('stoppt, wenn main nicht per Fast-Forward aktualisierbar ist', () => {
    const f = fake(basis({ 'merge-base --is-ancestor HEAD origin/main': { status: 1 } }))
    const r = aktualisiereMain(f.git)
    expect(r.ok).toBe(false)
    expect(r.meldung).toMatch(/Fast-Forward ist nicht möglich/)
    expect(f.aufrufe.some((a) => a.startsWith('merge --ff-only'))).toBe(false)
  })

  it('wechselt von einem anderen Branch auf main', () => {
    const f = fake(basis({ 'symbolic-ref --short -q HEAD': { status: 0, stdout: 'baxos/x\n' } }))
    const r = aktualisiereMain(f.git)
    expect(r.ok).toBe(true)
    expect(r.zuvor).toBe('baxos/x')
    expect(f.aufrufe).toContain('switch main')
  })

  it('stoppt, wenn der Wechsel auf main scheitert', () => {
    const f = fake(basis({ 'symbolic-ref --short -q HEAD': { status: 0, stdout: 'baxos/x\n' }, 'switch main': { status: 128, stderr: 'fatal: main ist in anderem Ordner' } }))
    const r = aktualisiereMain(f.git)
    expect(r.ok).toBe(false)
    expect(r.meldung).toMatch(/Wechsel auf main nicht möglich/)
    expect(f.aufrufe.some((a) => a.startsWith('fetch'))).toBe(false)
  })

  it('stoppt bei losgelöstem HEAD', () => {
    const f = fake(basis({ 'symbolic-ref --short -q HEAD': { status: 1, stdout: '' } }))
    const r = aktualisiereMain(f.git)
    expect(r.ok).toBe(false)
    expect(r.meldung).toMatch(/losgelöster HEAD/)
  })

  it('stoppt mit klarer Meldung, wenn fetch scheitert', () => {
    const f = fake(basis({ 'fetch origin main': { status: 128, stderr: 'Authentication failed' } }))
    const r = aktualisiereMain(f.git)
    expect(r.ok).toBe(false)
    expect(r.meldung).toContain('Authentication failed')
  })

  it('stoppt außerhalb eines Git-Ordners', () => {
    const f = fake(basis({ 'rev-parse --is-inside-work-tree': { status: 128, stderr: 'fatal' } }))
    expect(aktualisiereMain(f.git).ok).toBe(false)
  })

  it('ruft nie push, reset, stash, clean oder checkout auf (auch nicht bei Abbruch)', () => {
    const fälle = [basis(), basis({ 'merge-base --is-ancestor HEAD origin/main': { status: 1 } }), basis({ 'status --porcelain': { status: 0, stdout: ' M x\n' } })]
    for (const antworten of fälle) {
      const f = fake(antworten)
      aktualisiereMain(f.git)
      for (const a of f.aufrufe) {
        expect(verboten).not.toContain(a.split(' ')[0])
        expect(a).not.toMatch(/--force|--hard/)
      }
    }
  })

  it('meldet, dass nichts Neues kam, wenn HEAD gleich bleibt', () => {
    const f = fake(basis())
    expect(aktualisiereMain(f.git).neu).toBe(false)
  })

  it('bereits auf aktuellem main: schreibt CRLF-Dateien mit LF neu, ohne reset', () => {
    const f = fake(
      basis({
        'ls-files --eol': {
          status: 0,
          stdout: 'i/lf    w/crlf  attr/text=auto eol=lf \tresources/baxos-team/baxos-architektur.md\ni/lf    w/lf    attr/text=auto eol=lf \tREADME.md\n'
        }
      })
    )
    const r = aktualisiereMain(f.git)
    expect(r.ok).toBe(true)
    expect(r.neu).toBe(false)
    expect(r.zeilenendenKorrigiert).toBe(1)
    expect(f.aufrufe).toContain('checkout-index --force --all')
    expect(f.aufrufe.filter((a) => ['reset', 'stash', 'clean', 'push'].includes(a.split(' ')[0]) || a.includes('--hard'))).toEqual([])
  })

  it('fasst die Arbeitskopie nicht an, wenn alle Dateien LF haben', () => {
    const f = fake(basis({ 'ls-files --eol': { status: 0, stdout: 'i/lf    w/lf    attr/text=auto eol=lf \ta.md\n' } }))
    const r = aktualisiereMain(f.git)
    expect(r.zeilenendenKorrigiert).toBe(0)
    expect(f.aufrufe.some((a) => a.startsWith('checkout-index'))).toBe(false)
  })

  it('meldet Abbruch, wenn das Neuschreiben der Zeilenenden scheitert', () => {
    const f = fake(
      basis({
        'ls-files --eol': { status: 0, stdout: 'i/lf    w/crlf  attr/text=auto eol=lf \ta.md\n' },
        'checkout-index --force --all': { status: 1, stderr: 'boom' }
      })
    )
    const r = aktualisiereMain(f.git)
    expect(r.ok).toBe(false)
    expect(r.meldung).toContain('boom')
  })
})
