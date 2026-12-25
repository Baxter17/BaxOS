import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { crc32, deflateRawSync } from 'node:zlib'
import { afterEach, describe, expect, it } from 'vitest'
import { gitRunner, Projects } from '../src/main/projects'
import type { Exec } from '../src/main/projectChecks'
import { ANSICHT_MARKE, paketName, RobloxAnsicht, STAENDE_BEHALTEN, WERKZEUGE, type AnsichtDeps } from '../src/main/robloxAnsicht'
import { ROBLOX_EXECUTOR_RULES } from '../src/main/robloxTeam'
import type { AnsichtZustand } from '../src/shared/robloxAnsicht'

const tmp = (): string => mkdtempSync(join(tmpdir(), 'baxos-ansicht-'))
const ident = { GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.com', GIT_CONFIG_NOSYSTEM: '1' }
const git = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...ident, HOME: cwd } }).trim()

/** ZIP mit genau einer Datei, wie die Pakete von rojo und lune. */
function zip(name: string, data: Buffer): Buffer {
  const n = Buffer.from(name)
  const c = deflateRawSync(data)
  const kopf = Buffer.alloc(30)
  kopf.writeUInt32LE(0x04034b50, 0)
  kopf.writeUInt16LE(8, 8)
  kopf.writeUInt32LE(crc32(data), 14)
  kopf.writeUInt32LE(c.length, 18)
  kopf.writeUInt32LE(data.length, 22)
  kopf.writeUInt16LE(n.length, 26)
  const cd = Buffer.alloc(46)
  cd.writeUInt32LE(0x02014b50, 0)
  cd.writeUInt16LE(8, 10)
  cd.writeUInt32LE(crc32(data), 16)
  cd.writeUInt32LE(c.length, 20)
  cd.writeUInt32LE(data.length, 24)
  cd.writeUInt16LE(n.length, 28)
  const ende = Buffer.alloc(22)
  ende.writeUInt32LE(0x06054b50, 0)
  ende.writeUInt16LE(1, 8)
  ende.writeUInt16LE(1, 10)
  ende.writeUInt32LE(46 + n.length, 12)
  ende.writeUInt32LE(30 + n.length + c.length, 16)
  return Buffer.concat([kopf, n, c, cd, n, ende])
}

const PAKET = 'windows-x86_64'
const pakete = { rojo: zip('rojo.exe', Buffer.from('ROJO')), lune: zip('lune.exe', Buffer.from('LUNE')) }
const echt = { rojo: WERKZEUGE.rojo.sha256[PAKET], lune: WERKZEUGE.lune.sha256[PAKET] }
const summen = (an: boolean): void => {
  for (const k of ['rojo', 'lune'] as const) WERKZEUGE[k].sha256[PAKET] = an ? createHash('sha256').update(pakete[k]).digest('hex') : echt[k]
}
afterEach(() => summen(false))

/** Repo des Spiels: origin (GitHub), ein Klon für das Team und ein zweiter, der wie ein Pull Request nach main schreibt. */
function spiel(): { klon: string; push: (datei: string, inhalt: string, titel: string, text?: string) => string } {
  const base = tmp()
  git(base, 'init', '-q', '--bare', '-b', 'main', 'origin.git')
  git(base, 'clone', '-q', 'origin.git', 'seed')
  const seed = join(base, 'seed')
  const push = (datei: string, inhalt: string, titel: string, text = ''): string => {
    mkdirSync(join(seed, datei, '..'), { recursive: true })
    writeFileSync(join(seed, datei), inhalt)
    git(seed, 'add', '.')
    git(seed, 'commit', '-q', '-m', titel, ...(text ? ['-m', text] : []))
    git(seed, 'push', '-q', 'origin', 'HEAD:main')
    return git(seed, 'rev-parse', 'HEAD')
  }
  push('default.project.json', '{}', 'Start')
  push('werkzeuge/bauen.luau', '-- bauen', 'Bauen')
  git(base, 'clone', '-q', 'origin.git', 'klon')
  return { klon: join(base, 'klon'), push }
}

function aufbau(o: Partial<AnsichtDeps> & { lune?: number; rojo?: number } = {}) {
  summen(true)
  const s = spiel()
  const dir = join(tmp(), 'roblox')
  const projects = new Projects({ run: gitRunner(), root: tmp() })
  const geladen: string[] = []
  const rufe: { file: string; args: string[]; cwd: string; env: Record<string, string> }[] = []
  const offen: string[] = []
  const schritte: string[] = []
  // Statt rojo und lune: schreibt, was im Quelltext steht, in die Ausgabedatei.
  const exec: Exec = async (r, opts) => {
    rufe.push({ file: r.file, args: r.args, cwd: opts.cwd, env: opts.env })
    const inhalt = existsSync(join(opts.cwd, 'src/a.luau')) ? readFileSync(join(opts.cwd, 'src/a.luau'), 'utf8') : 'leer'
    if (basename(r.file) === 'rojo.exe') {
      if (o.rojo) return { code: o.rojo, out: 'Building\n\u001b[31m[ERROR rojo] kaputt\u001b[0m', timedOut: false }
      writeFileSync(r.args[3], `roh:${inhalt}`)
    } else {
      if (o.lune) return { code: o.lune, out: 'attempt to index nil', timedOut: false }
      writeFileSync(`${r.args[3]}.rbxl`, `fertig:${inhalt}`)
    }
    return { code: 0, out: '', timedOut: false }
  }
  const a = new RobloxAnsicht({
    dir,
    platform: 'win32',
    arch: 'x64',
    fetch: async (url) => {
      geladen.push(url)
      return new Response(new Uint8Array(url.includes('rojo') ? pakete.rojo : pakete.lune))
    },
    projekt: async () => ({ path: s.klon, name: 'Hotel', branch: 'main' }),
    holen: async (p, b) => {
      await projects.fetchTarget(p, b, undefined)
      return projects.stand(p, b)
    },
    archiv: (p, sha, ziel) => projects.archiv(p, sha, ziel),
    exec,
    env: () => ({ PATH: '/bin' }),
    oeffnen: async (f) => (offen.push(f), ''),
    geaendert: (z: AnsichtZustand) => void (z.schritt && schritte.push(z.schritt)),
    ...o
  })
  return { a, s, dir, geladen, rufe, offen, schritte }
}

describe('Roblox-Ansicht: Werkzeuge', () => {
  it('hat für Windows und Mac eine feste Prüfsumme je Paket', () => {
    for (const w of Object.values(WERKZEUGE)) {
      for (const p of ['windows-x86_64', 'windows-aarch64', 'macos-x86_64', 'macos-aarch64']) expect(w.sha256[p], `${w.name} ${p}`).toMatch(/^[0-9a-f]{64}$/)
      expect(w.url(PAKET)).toContain(`/v${w.version}/${w.name}-${w.version}-${PAKET}.zip`)
    }
    expect(paketName('win32', 'x64')).toBe('windows-x86_64')
    expect(paketName('darwin', 'arm64')).toBe('macos-aarch64')
  })

  it('startet nichts, wenn die Prüfsumme nicht stimmt', async () => {
    const t = aufbau()
    summen(false)
    const z = await t.a.oeffnen()
    expect(z.fehler).toContain('Prüfsumme')
    expect(t.rufe).toEqual([])
    expect(t.offen).toEqual([])
    expect(existsSync(join(t.dir, 'werkzeuge'))).toBe(false)
  })
})

describe('Roblox-Ansicht: aktuellen Stand öffnen', () => {
  it('holt main von GitHub, baut in zwei Schritten und öffnet den fertigen Place', async () => {
    const t = aufbau()
    const sha = t.s.push('src/a.luau', 'neu', 'Merge pull request #7 from x/y', 'Schnee-Shop und Kalender')
    const z = await t.a.oeffnen()
    expect(z.offen).toMatchObject({ branch: 'main', sha, titel: 'Schnee-Shop und Kalender' })
    expect(z.offen?.hinweis).toBeUndefined()
    expect(t.offen).toHaveLength(1)
    expect(basename(t.offen[0])).toBe(`Hotel ${ANSICHT_MARKE} main ${sha.slice(0, 7)}.rbxl`)
    expect(readFileSync(t.offen[0], 'utf8')).toBe('fertig:neu')
    expect(t.rufe.map((r) => basename(r.file))).toEqual(['rojo.exe', 'lune.exe'])
    expect(t.rufe[0].env).toEqual({ PATH: '/bin' })
    expect(t.schritte).toEqual(['Holt den Stand von GitHub', 'Lädt rojo (nur beim ersten Mal)', 'Lädt lune (nur beim ersten Mal)', 'Baut den Place', 'Öffnet Roblox Studio'])
    // Bauordner ist weg
    expect(readdirSync(t.dir).filter((f) => f.startsWith('bau-'))).toEqual([])
  })

  it('lässt den Projektordner des Teams unberührt, auch mit offener Arbeit', async () => {
    const t = aufbau()
    git(t.s.klon, 'switch', '-q', '-c', 'baxos/arbeit')
    writeFileSync(join(t.s.klon, 'default.project.json'), 'in Arbeit')
    const vorher = [git(t.s.klon, 'status', '--porcelain', '--branch'), git(t.s.klon, 'rev-parse', 'HEAD', 'main'), git(t.s.klon, 'worktree', 'list')]
    t.s.push('src/a.luau', 'neu', 'Neu')
    expect((await t.a.oeffnen()).fehler).toBeUndefined()
    expect([git(t.s.klon, 'status', '--porcelain', '--branch'), git(t.s.klon, 'rev-parse', 'HEAD', 'main'), git(t.s.klon, 'worktree', 'list')]).toEqual(vorher)
    expect(readFileSync(t.offen[0], 'utf8')).toBe('fertig:neu')
  })

  it('baut denselben Stand nicht doppelt und lädt die Werkzeuge nur einmal', async () => {
    const t = aufbau()
    await t.a.oeffnen()
    await t.a.oeffnen()
    expect(t.offen[1]).toBe(t.offen[0])
    expect(t.rufe).toHaveLength(2)
    t.s.push('src/a.luau', 'v2', 'Zweite')
    await t.a.oeffnen()
    expect(readFileSync(t.offen[2], 'utf8')).toBe('fertig:v2')
    expect(t.geladen).toHaveLength(2)
  })

  it('zwei Klicks gleichzeitig sind ein Vorgang', async () => {
    const t = aufbau()
    const [x, y] = await Promise.all([t.a.oeffnen(), t.a.oeffnen()])
    expect(x).toBe(y)
    expect(t.offen).toHaveLength(1)
  })

  it('überschreibt nie, was Thomas in Studio gespeichert hat', async () => {
    const t = aufbau()
    await t.a.oeffnen()
    writeFileSync(t.offen[0], 'von Hand')
    await t.a.oeffnen()
    expect(t.offen[1]).toMatch(/ \(2\)\.rbxl$/)
    expect(readFileSync(t.offen[0], 'utf8')).toBe('von Hand')
    for (let i = 0; i < STAENDE_BEHALTEN + 2; i++) {
      t.s.push('src/a.luau', `v${i}`, `Stand ${i}`)
      await t.a.oeffnen()
    }
    const da = readdirSync(join(t.dir, 'staende'))
    expect(da).toHaveLength(STAENDE_BEHALTEN + 1)
    expect(readFileSync(t.offen[0], 'utf8')).toBe('von Hand')
  })

  it('lässt einen in Studio offenen Stand beim Aufräumen liegen', async () => {
    const t = aufbau()
    await t.a.oeffnen()
    writeFileSync(`${t.offen[0]}.lock`, '')
    for (let i = 0; i < STAENDE_BEHALTEN + 1; i++) {
      t.s.push('src/a.luau', `v${i}`, `Stand ${i}`)
      await t.a.oeffnen()
    }
    expect(existsSync(t.offen[0])).toBe(true)
    expect(existsSync(t.offen[1])).toBe(false)
  })
})

describe('Roblox-Ansicht: wenn etwas schiefgeht', () => {
  it('öffnet den rohen Place mit Hinweis, wenn nur das Einbauen scheitert, und versucht es beim nächsten Mal neu', async () => {
    const t = aufbau({ lune: 1 })
    const z = await t.a.oeffnen()
    expect(z.offen?.hinweis).toContain('attempt to index nil')
    expect(readFileSync(t.offen[0], 'utf8')).toBe('roh:leer')
    await t.a.oeffnen()
    expect(t.rufe).toHaveLength(4)
  })

  it('nennt den Fehler von rojo und öffnet nichts', async () => {
    const t = aufbau({ rojo: 1 })
    const z = await t.a.oeffnen()
    expect(z.fehler).toBe('Der Stand von main lässt sich nicht bauen: Building [ERROR rojo] kaputt')
    expect(t.offen).toEqual([])
    expect(readdirSync(t.dir).filter((f) => f.startsWith('bau-'))).toEqual([])
  })

  it('sagt, was fehlt: Projekt, GitHub, Download, Studio', async () => {
    expect((await aufbau({ projekt: async () => 'Token fehlt.' }).a.oeffnen()).fehler).toBe('Token fehlt.')
    expect((await aufbau({ holen: async () => Promise.reject(new Error('GitHub ist nicht erreichbar.')) }).a.oeffnen()).fehler).toBe('GitHub ist nicht erreichbar.')
    expect((await aufbau({ fetch: async () => new Response('', { status: 503 }) }).a.oeffnen()).fehler).toContain('rojo ließ sich nicht laden (GitHub meldet Fehler 503)')
    expect((await aufbau({ oeffnen: async () => 'kein Programm' }).a.oeffnen()).fehler).toMatch(/Ist Studio installiert\? Die Datei liegt hier: .+\.rbxl$/)
  })

  it('schließt den Hinweis, aber nicht mitten im Lauf', async () => {
    const t = aufbau()
    const lauf = t.a.oeffnen()
    t.a.schliessen()
    expect(t.a.zustand().schritt).toBeTruthy()
    await lauf
    t.a.schliessen()
    expect(t.a.zustand()).toEqual({})
  })
})

describe('Roblox-Team', () => {
  it('lässt die Fenster von Thomas in Ruhe', () => {
    expect(ROBLOX_EXECUTOR_RULES).toContain(`„${ANSICHT_MARKE}“`)
  })
})
