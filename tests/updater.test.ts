import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { compareVersions, depsKey, safePath, unpack, Updater } from '../src/main/updater'
import { applyPending, confirmStart, readState, writeState } from '../updater/swap.mjs'

/** Ein Programmordner wie in der installierten App. */
function appDir(version = '1.0.0', deps: Record<string, string> = { a: '1' }): string {
  const root = mkdtempSync(join(tmpdir(), 'baxos-update-'))
  mkdirSync(join(root, 'out', 'main'), { recursive: true })
  mkdirSync(join(root, 'resources'), { recursive: true })
  writeFileSync(join(root, 'out', 'main', 'index.js'), 'alt')
  writeFileSync(join(root, 'resources', 'r.txt'), 'alt')
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'baxos', version, dependencies: deps }))
  return root
}

function bundle(version: string, files: Record<string, string>): { buf: Buffer; sha256: string; files: number } {
  const list = Object.entries(files).map(([path, text]) => ({ path, data: Buffer.from(text).toString('base64') }))
  const buf = gzipSync(Buffer.from(JSON.stringify({ version, files: list })))
  return { buf, sha256: createHash('sha256').update(buf).digest('hex'), files: list.length }
}

const read = (root: string, ...p: string[]): string => readFileSync(join(root, ...p), 'utf8')
const version = (root: string): string => JSON.parse(read(root, 'package.json')).version

describe('Update: Paket prüfen und entpacken', () => {
  it('vergleicht Versionen und erkennt erlaubte Pfade', () => {
    expect(compareVersions('0.17.0', '0.16.3')).toBeGreaterThan(0)
    expect(compareVersions('0.16.3', '0.16.3')).toBe(0)
    expect(compareVersions('0.16.10', '0.16.9')).toBeGreaterThan(0)
    expect(compareVersions('0.9.0', '0.16.0')).toBeLessThan(0)
    expect(safePath('out/main/index.js')).toBe(true)
    expect(safePath('resources/baxos-team/a b.md')).toBe(true)
    for (const bad of ['../x', 'out/../package.json', 'package.json', 'node_modules/x.js', 'out//x', '/etc/passwd', 'out\\x', 'boot.mjs', 'updater/swap.mjs', 'out/./x']) expect(safePath(bad)).toBe(false)
  })

  it('entpackt nach out.next und resources.next, ohne den laufenden Code zu berühren', () => {
    const root = appDir()
    const b = bundle('1.1.0', { 'out/main/index.js': 'neu', 'out/renderer/index.html': '<html>', 'resources/r.txt': 'neu' })
    unpack(b.buf, root, { version: '1.1.0', sha256: b.sha256, files: b.files })
    expect(read(root, 'out.next', 'main', 'index.js')).toBe('neu')
    expect(read(root, 'resources.next', 'r.txt')).toBe('neu')
    expect(read(root, 'out', 'main', 'index.js')).toBe('alt')
  })

  it('lehnt falsche Prüfsumme, falsche Version, unerlaubte Pfade und unvollständige Pakete ab', () => {
    const root = appDir()
    const ok = bundle('1.1.0', { 'out/main/index.js': 'neu' })
    expect(() => unpack(ok.buf, root, { version: '1.1.0', sha256: 'falsch', files: 1 })).toThrow(/Prüfsumme/)
    expect(() => unpack(ok.buf, root, { version: '1.2.0', sha256: ok.sha256, files: 1 })).toThrow(/passt nicht/)
    const evil = bundle('1.1.0', { 'out/main/index.js': 'neu', 'out/../package.json': '{}' })
    expect(() => unpack(evil.buf, root, { version: '1.1.0', sha256: evil.sha256, files: 2 })).toThrow(/unerlaubte/)
    const half = bundle('1.1.0', { 'out/renderer/index.html': 'x' })
    expect(() => unpack(half.buf, root, { version: '1.1.0', sha256: half.sha256, files: 1 })).toThrow(/unvollständig/)
    expect(existsSync(join(root, 'out.next'))).toBe(false)
    expect(read(root, 'package.json')).toContain('1.0.0')
  })
})

describe('Update: Tausch beim Start', () => {
  const prepared = (): string => {
    const root = appDir()
    const b = bundle('1.1.0', { 'out/main/index.js': 'neu', 'resources/r.txt': 'neu' })
    unpack(b.buf, root, { version: '1.1.0', sha256: b.sha256, files: b.files })
    writeState(root, { pending: { version: '1.1.0' } })
    return root
  }

  it('setzt das Update ein, hebt die alte Fassung auf und gilt nach der Bestätigung', () => {
    const root = prepared()
    expect(applyPending(root)).toEqual({ applied: '1.1.0' })
    expect(read(root, 'out', 'main', 'index.js')).toBe('neu')
    expect(read(root, 'out.prev', 'main', 'index.js')).toBe('alt')
    expect(read(root, 'resources', 'r.txt')).toBe('neu')
    expect(version(root)).toBe('1.1.0')
    expect(readState(root).starting).toEqual({ version: '1.1.0', prevVersion: '1.0.0' })
    confirmStart(root)
    expect(readState(root)).toEqual({})
    // Ein weiterer Start ändert nichts mehr.
    expect(applyPending(root)).toEqual({})
    expect(read(root, 'out', 'main', 'index.js')).toBe('neu')
  })

  it('nimmt ein Update zurück, dessen Start nie bestätigt wurde', () => {
    const root = prepared()
    applyPending(root)
    // Kein confirmStart: die neue Fassung ist beim Start gescheitert.
    expect(applyPending(root)).toEqual({ rolledBack: '1.1.0' })
    expect(read(root, 'out', 'main', 'index.js')).toBe('alt')
    expect(read(root, 'resources', 'r.txt')).toBe('alt')
    expect(version(root)).toBe('1.0.0')
    expect(readState(root)).toEqual({ rolledBack: '1.1.0' })
    // Danach startet die alte Fassung normal weiter.
    expect(applyPending(root)).toEqual({})
  })

  it('tut nichts ohne wartendes Update oder ohne entpackten Code', () => {
    const root = appDir()
    expect(applyPending(root)).toEqual({})
    writeState(root, { pending: { version: '9.9.9' } })
    expect(applyPending(root)).toEqual({})
    expect(version(root)).toBe('1.0.0')
  })
})

describe('Update: Suche und Laden', () => {
  const release = (m: object) => ({ html_url: 'https://github.com/Baxter17/baxos/releases/tag/v1.1.0', assets: [{ name: 'update.json', url: 'https://api.github.com/a/1' }, { name: 'baxos-code.json.gz', url: 'https://api.github.com/a/2' }], m })
  function updater(root: string, m: Record<string, unknown>, buf?: Buffer, token: string | null = 'tok') {
    const seen: { url: string; auth?: string }[] = []
    const u = new Updater({
      root,
      version: () => JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version,
      electron: '45.4.1',
      token: () => token ?? undefined,
      fetch: async (url, init) => {
        seen.push({ url, auth: (init?.headers as Record<string, string>)?.Authorization })
        if (url.endsWith('/releases/latest')) return new Response(JSON.stringify(release(m)), { status: token ? 200 : 404 })
        if (url.endsWith('/a/1')) return new Response(JSON.stringify(m))
        return new Response(new Uint8Array(buf ?? Buffer.alloc(0)))
      }
    })
    return { u, seen }
  }
  const manifest = (b: { sha256: string; files: number; buf: Buffer }, extra: object = {}) => ({ version: '1.1.0', sha256: b.sha256, size: b.buf.length, deps: depsKey({ a: '1' }), electron: '45.0.0', files: b.files, ...extra })

  it('findet eine neuere Fassung, lädt sie und legt sie für den Neustart bereit', async () => {
    const root = appDir()
    const b = bundle('1.1.0', { 'out/main/index.js': 'neu' })
    const { u, seen } = updater(root, manifest(b), b.buf)
    expect(await u.check()).toMatchObject({ current: '1.0.0', latest: '1.1.0', state: 'verfuegbar' })
    expect(await u.download()).toMatchObject({ state: 'bereit', latest: '1.1.0' })
    expect(readState(root).pending).toEqual({ version: '1.1.0' })
    expect(seen.every((s) => s.auth === 'Bearer tok')).toBe(true)
    expect(seen.every((s) => s.url.startsWith('https://api.github.com/'))).toBe(true)
    // Eine erneute Suche meldet das bereitliegende Update, ohne etwas zu laden.
    expect((await u.check()).state).toBe('bereit')
  })

  it('meldet „aktuell“, wenn nichts Neueres da ist', async () => {
    const root = appDir('1.1.0')
    const b = bundle('1.1.0', { 'out/main/index.js': 'neu' })
    expect((await updater(root, manifest(b), b.buf).u.check()).state).toBe('aktuell')
  })

  it('verlangt den Installer bei neuen Abhängigkeiten oder neuem Electron', async () => {
    const root = appDir()
    const b = bundle('1.1.0', { 'out/main/index.js': 'neu' })
    expect((await updater(root, manifest(b, { deps: depsKey({ a: '2' }) }), b.buf).u.check()).state).toBe('installer')
    expect((await updater(root, manifest(b, { electron: '46.0.0' }), b.buf).u.check()).state).toBe('installer')
  })

  it('lässt bei beschädigtem Paket alles, wie es ist', async () => {
    const root = appDir()
    const b = bundle('1.1.0', { 'out/main/index.js': 'neu' })
    const { u } = updater(root, manifest(b), Buffer.from('kaputt'))
    await u.check()
    expect(await u.download()).toMatchObject({ state: 'fehler' })
    expect(existsSync(join(root, 'out.next'))).toBe(false)
    expect(readState(root)).toEqual({})
  })

  it('sagt ohne Token, was fehlt', async () => {
    const root = appDir()
    const b = bundle('1.1.0', { 'out/main/index.js': 'neu' })
    const r = await updater(root, manifest(b), b.buf, null).u.check()
    expect(r.state).toBe('fehler')
    expect(r.message).toContain('GitHub-Token')
  })
})
