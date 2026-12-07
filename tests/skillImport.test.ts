import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { crc32, deflateRawSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { TEAMS, type TeamId } from '../src/shared/types'
import {
  ImportError,
  ImportStage,
  extractZip,
  installStaged,
  listZip,
  MAX_FILE_BYTES,
  MAX_PREVIEW_MD_BYTES,
  parseGithub,
  parseSkillMarkdown,
  refCandidates,
  safeRelPath,
  stageFiles,
  stageGithub,
  stageMarkdown,
  stageZip,
  zipFiles,
  type SourceFile
} from '../src/main/skillImport'
import { Skills } from '../src/main/skills'
import { Vault } from '../src/main/vault'

const tmp = (): string => mkdtempSync(join(tmpdir(), 'baxos-import-'))
const isTeam = (v: unknown): v is TeamId => TEAMS.some((t) => t.id === v)

/** Kleiner ZIP-Schreiber für die Tests: gepackt (deflate) oder gespeichert, mit Unix-Rechten für Verknüpfungen. */
interface Entry {
  name: string
  data?: string | Buffer
  store?: boolean
  link?: boolean
  dir?: boolean
  /** Falsche Angaben im Verzeichnis, um Prüfungen auszulösen. */
  fakeSize?: number
  fakeCrc?: number
  flags?: number
}
function zip(entries: Entry[]): Buffer {
  const locals: Buffer[] = []
  const central: Buffer[] = []
  let offset = 0
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8')
    const data = e.dir ? Buffer.alloc(0) : Buffer.isBuffer(e.data) ? e.data : Buffer.from(e.data ?? '', 'utf8')
    const method = e.store || e.dir ? 0 : 8
    const packed = method === 8 ? deflateRawSync(data) : data
    const crc = e.fakeCrc ?? crc32(data) >>> 0
    const size = e.fakeSize ?? data.length
    const flags = 0x800 | (e.flags ?? 0)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(flags, 6)
    local.writeUInt16LE(method, 8)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(packed.length, 18)
    local.writeUInt32LE(size, 22)
    local.writeUInt16LE(name.length, 26)
    locals.push(local, name, packed)
    const c = Buffer.alloc(46)
    c.writeUInt32LE(0x02014b50, 0)
    c.writeUInt16LE((3 << 8) | 20, 4)
    c.writeUInt16LE(20, 6)
    c.writeUInt16LE(flags, 8)
    c.writeUInt16LE(method, 10)
    c.writeUInt32LE(crc, 16)
    c.writeUInt32LE(packed.length, 20)
    c.writeUInt32LE(size, 24)
    c.writeUInt16LE(name.length, 28)
    const mode = e.link ? 0o120777 : e.dir ? 0o040755 : 0o100644
    c.writeUInt32LE((mode << 16) >>> 0, 38)
    c.writeUInt32LE(offset, 42)
    central.push(c, name)
    offset += 30 + name.length + packed.length
  }
  const cd = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(cd.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, cd, end])
}

const skillMd = (name: string, description: string, body = `# ${name}\n\n1. Erst lesen\n2. Dann machen`): string => `---\nname: ${name}\ndescription: ${description}\n---\n\n${body}\n`
const file = (path: string, text: string): SourceFile => ({ path, size: Buffer.byteLength(text), read: () => Buffer.from(text) })

describe('ZIP lesen', () => {
  it('liest gepackte und gespeicherte Einträge samt Umlauten im Namen', () => {
    const buf = zip([
      { name: 'a/', dir: true },
      { name: 'a/SKILL.md', data: 'Hallo Welt '.repeat(50) },
      { name: 'a/über.txt', data: 'roh', store: true }
    ])
    const list = listZip(buf)
    expect(list.map((e) => [e.name, e.dir])).toEqual([
      ['a/', true],
      ['a/SKILL.md', false],
      ['a/über.txt', false]
    ])
    expect(extractZip(buf, list[1]).toString()).toBe('Hallo Welt '.repeat(50))
    expect(extractZip(buf, list[2]).toString()).toBe('roh')
  })

  it('lehnt kaputte, verschlüsselte und gefälschte Archive ab', () => {
    expect(() => listZip(Buffer.from('kein zip, nur Text, der lang genug ist'))).toThrow(ImportError)
    const enc = zip([{ name: 'x.md', data: 'x', flags: 1 }])
    expect(() => extractZip(enc, listZip(enc)[0])).toThrow(/verschlüsselt/)
    // Kopf sagt 3 Byte, entpackt wären es viel mehr: kein Auspacken über die Angabe hinaus.
    const bomb = zip([{ name: 'x.md', data: 'A'.repeat(100_000), fakeSize: 3 }])
    expect(() => extractZip(bomb, listZip(bomb)[0])).toThrow(/beschädigt/)
    const crc = zip([{ name: 'x.md', data: 'abc', fakeCrc: 1 }])
    expect(() => extractZip(crc, listZip(crc)[0])).toThrow(/beschädigt/)
    const cut = zip([{ name: 'x.md', data: 'abc' }])
    expect(() => listZip(cut.subarray(0, cut.length - 5))).toThrow(ImportError)
  })

  it('lässt Verknüpfungen und Pfade nach außen weg und kann eine Ebene und einen Unterordner abziehen', () => {
    const buf = zip([
      { name: 'repo-abc/skills/a/SKILL.md', data: 'x' },
      { name: 'repo-abc/skills/a/link', data: '/etc/passwd', link: true },
      { name: 'repo-abc/../../böse.md', data: 'x' },
      { name: '/absolut.md', data: 'x' },
      { name: 'repo-abc/README.md', data: 'x' }
    ])
    const all = zipFiles(buf, { strip: true })
    expect(all.files.map((f) => f.path)).toEqual(['skills/a/SKILL.md', 'README.md'])
    expect(all.links).toBe(1)
    expect(zipFiles(buf, { strip: true, sub: 'skills' }).files.map((f) => f.path)).toEqual(['a/SKILL.md'])
  })

  it('safeRelPath: nur relative Pfade ohne Ausbruch', () => {
    expect(safeRelPath('a\\b//./c.md')).toBe('a/b/c.md')
    for (const bad of ['../x', 'a/../../b', '/etc/passwd', 'C:\\Windows\\x', 'a/\u0000b', '']) expect(safeRelPath(bad)).toBeNull()
  })
})

describe('SKILL.md lesen', () => {
  it('versteht Anführungszeichen, mehrzeilige Werte, Kommentare, BOM und CRLF', () => {
    const text = '\uFEFF---\r\nname: "pdf"\r\ndescription: >\r\n  Liest PDFs,\r\n  füllt Formulare.\r\nlicense: \'Siehe LICENSE\'\r\nmetadata:\r\n  version: 1\r\nallowed-tools: Bash # Kommentar\r\n---\r\n# PDF\r\n\r\nSchritt 1\r\n'
    const r = parseSkillMarkdown(text)
    expect(r.head).toBe(true)
    expect(r.meta).toMatchObject({ name: 'pdf', description: 'Liest PDFs, füllt Formulare.', license: 'Siehe LICENSE', 'allowed-tools': 'Bash' })
    expect(r.body).toBe('# PDF\n\nSchritt 1')
    expect(parseSkillMarkdown('---\nname: x\ndescription: |\n  Zeile eins\n\n  Zeile zwei\n---\nText').meta.description).toBe('Zeile eins Zeile zwei')
    expect(parseSkillMarkdown('---\nname: x\ndescription: Anfang\n  und Fortsetzung\n---\nText').meta.description).toBe('Anfang und Fortsetzung')
    expect(parseSkillMarkdown('# Ohne Kopf\n\nText')).toEqual({ meta: {}, body: '# Ohne Kopf\n\nText', head: false })
  })
})

describe('Skills in einer Quelle finden', () => {
  it('jede SKILL.md wird ein Skill, Dateien gehören zum tiefsten Skill-Ordner, Geschütztes bleibt draußen', () => {
    const st = stageFiles(
      [
        file('README.md', 'Repo'),
        file('.claude-plugin/plugin.json', '{}'),
        file('commands/los.md', 'x'),
        file('skills/pdf/SKILL.md', skillMd('pdf', 'PDFs lesen')),
        file('skills/pdf/scripts/fill.py', 'print(1)'),
        file('skills/pdf/reference.md', 'Mehr'),
        file('skills/pdf/.env', 'GEHEIM=1'),
        file('skills/pdf/.git/config', 'x'),
        file('skills/pdf/node_modules/x/index.js', 'x'),
        file('skills/pdf/CHANGELOG.md', 'x'),
        file('skills/pdf/versions/1.0.0.md', 'x'),
        file('skills/pdf/key.pem', 'x'),
        { path: 'skills/pdf/riesig.bin', size: MAX_FILE_BYTES + 1, read: () => Buffer.alloc(0) },
        file('skills/pdf/forms/skill.md', skillMd('PDF-Formulare', 'Formulare füllen')),
        file('skills/pdf/forms/vorlage.txt', 'x'),
        file('extra/pdf/SKILL.md', skillMd('pdf', 'Noch ein PDF-Skill')),
        file('leer/SKILL.md', '---\nname: leer\ndescription: nichts\n---\n'),
        file('ohne/SKILL.md', '# Ohne Kopf\n\nDieser Skill erklärt, wie man ohne Kopf arbeitet.\n')
      ],
      { source: 'github.com/a/b', kind: 'github', fallbackName: 'b' }
    )
    const by = (id: string) => st.preview.items.find((x) => x.id === id)!
    expect(st.preview.items.map((x) => x.id)).toEqual(['extra/pdf', 'leer', 'ohne', 'skills/pdf', 'skills/pdf/forms'])
    expect(by('skills/pdf')).toMatchObject({ name: 'pdf', slug: 'pdf', description: 'PDFs lesen', files: ['reference.md', 'scripts/fill.py'], fileCount: 2, scripts: ['scripts/fill.py'] })
    expect(by('skills/pdf').notes.join(' ')).toMatch(/ein Skript/)
    expect(by('skills/pdf').notes.join(' ')).toMatch(/7 Dateien bleiben draußen \(versteckt, reserviert, Zugangsdaten, zu groß\)/)
    expect(by('skills/pdf/forms')).toMatchObject({ name: 'PDF-Formulare', files: ['vorlage.txt'] })
    expect(by('extra/pdf').notes).toEqual([])
    expect(by('skills/pdf').notes[0]).toMatch(/Gleicher Name wie der Skill in „extra\/pdf“/)
    expect(by('leer').invalid).toMatch(/leer/)
    expect(by('ohne')).toMatchObject({ name: 'ohne', description: 'Dieser Skill erklärt, wie man ohne Kopf arbeitet.' })
    expect(st.preview.notes.join(' ')).toMatch(/Befehle, Agents, Hooks oder MCP-Server/)
  })

  it('eine SKILL.md ganz oben: der Repo-Name ist der Ersatzname, alle Dateien gehören dazu', () => {
    const st = stageFiles([file('SKILL.md', '---\ndescription: Nur Beschreibung\n---\nText'), file('docs/a.md', 'x')], { source: 'x', kind: 'github', fallbackName: 'mein-repo' })
    expect(st.preview.items).toHaveLength(1)
    expect(st.preview.items[0]).toMatchObject({ id: '', name: 'mein-repo', files: ['docs/a.md'] })
  })

  it('ohne SKILL.md gibt es einen klaren Fehler', () => {
    expect(() => stageFiles([file('README.md', 'x')], { source: 'x', kind: 'zip', fallbackName: 'x' })).toThrow(/keine SKILL.md/)
  })

  it('einzelne Datei: Name aus dem Kopf, sonst aus dem Ordner (bei SKILL.md) oder dem Dateinamen', () => {
    expect(stageMarkdown(Buffer.from(skillMd('Hooks', 'Gute Hooks')), 'SKILL.md', 'irgendwo').preview.items[0].name).toBe('Hooks')
    expect(stageMarkdown(Buffer.from('# T\n\nEin Absatz mit genug Text.'), 'SKILL.md', 'mein-skill').preview.items[0].name).toBe('mein-skill')
    expect(stageMarkdown(Buffer.from('# T\n\nEin Absatz mit genug Text.'), 'newsletter.md', 'Downloads').preview.items[0].name).toBe('newsletter')
    expect(() => stageMarkdown(Buffer.alloc(2 * 1024 * 1024, 'a'), 'x.md', '')).toThrow(/größer/)
  })

  it('ZIP-Datei: Ordnerstruktur bleibt, Verknüpfungen werden gemeldet', () => {
    const st = stageZip(
      zip([
        { name: 'paket/a/SKILL.md', data: skillMd('A', 'Erster') },
        { name: 'paket/b/SKILL.md', data: skillMd('B', 'Zweiter') },
        { name: 'paket/b/l', data: 'x', link: true }
      ]),
      'paket.zip'
    )
    expect(st.preview).toMatchObject({ source: 'paket.zip', kind: 'zip' })
    expect(st.preview.items.map((x) => x.path)).toEqual(['paket/a', 'paket/b'])
    expect(st.preview.notes.join(' ')).toMatch(/1 Verknüpfung bleibt draußen/)
  })
})

describe('GitHub', () => {
  it('versteht die üblichen Schreibweisen', () => {
    expect(parseGithub('anthropics/skills')).toEqual({ owner: 'anthropics', repo: 'skills', rest: [] })
    expect(parseGithub('https://github.com/anthropics/skills.git')).toEqual({ owner: 'anthropics', repo: 'skills', rest: [] })
    expect(parseGithub('git@github.com:a-b/c.d.git')).toEqual({ owner: 'a-b', repo: 'c.d', rest: [] })
    expect(parseGithub('github.com/a/b/tree/main/skills/pdf?x=1#y')).toEqual({ owner: 'a', repo: 'b', rest: ['main', 'skills', 'pdf'] })
    expect(parseGithub('https://www.github.com/a/b/blob/main/skills/pdf/SKILL.md')).toEqual({ owner: 'a', repo: 'b', rest: ['main', 'skills', 'pdf'] })
    for (const bad of ['', 'nur-ein-teil', 'https://gitlab.com/a/b', 'a/b/issues/1', 'a/b/tree/main/../x', '-a/b']) expect(parseGithub(bad)).toBeNull()
    expect(refCandidates(['feature', 'x', 'skills'])).toEqual([
      { ref: 'feature', path: 'x/skills' },
      { ref: 'feature/x', path: 'skills' },
      { ref: 'feature/x/skills', path: '' }
    ])
  })

  const repoZip = zip([
    { name: 'a-b-123/README.md', data: 'Repo' },
    { name: 'a-b-123/skills/pdf/SKILL.md', data: skillMd('pdf', 'PDFs') },
    { name: 'a-b-123/skills/pdf/x.py', data: 'print(1)' },
    { name: 'a-b-123/skills/docx/SKILL.md', data: skillMd('docx', 'Word') }
  ])
  const ok = (body: Buffer): Response => new Response(new Uint8Array(body), { status: 200, headers: { 'content-length': String(body.length) } })

  it('lädt das Repo als ZIP über die API, mit Token, und findet alle Skills', async () => {
    const calls: { url: string; auth?: string }[] = []
    const st = await stageGithub('https://github.com/a/b', {
      token: 'geheim',
      fetch: async (url, init) => {
        calls.push({ url, auth: (init?.headers as Record<string, string>)?.Authorization })
        return ok(repoZip)
      }
    })
    // Erst die Größe des Repos (ohne brauchbare Antwort: wie bisher über das Archiv), dann das Archiv
    expect(calls).toEqual([
      { url: 'https://api.github.com/repos/a/b', auth: 'Bearer geheim' },
      { url: 'https://api.github.com/repos/a/b/zipball', auth: 'Bearer geheim' }
    ])
    expect(st.preview).toMatchObject({ source: 'github.com/a/b', kind: 'github' })
    expect(st.preview.items.map((x) => x.path)).toEqual(['skills/docx', 'skills/pdf'])
  })

  it('Branch mit Schrägstrich: probiert die Aufteilungen durch; Unterordner wird zur obersten Ebene', async () => {
    const urls: string[] = []
    const st = await stageGithub('a/b/tree/feature/x/skills/pdf', {
      fetch: async (url) => {
        urls.push(url)
        return url.endsWith('/zipball/feature/x') ? ok(zip([{ name: 'a-b-1/skills/pdf/SKILL.md', data: skillMd('pdf', 'PDFs') }])) : new Response('', { status: 404 })
      }
    })
    expect(urls.filter((u) => u.includes('zipball'))).toEqual(['https://api.github.com/repos/a/b/zipball/feature', 'https://api.github.com/repos/a/b/zipball/feature/x'])
    expect(st.preview.source).toBe('github.com/a/b/tree/feature/x/skills/pdf')
    expect(st.preview.items).toHaveLength(1)
    expect(st.preview.items[0]).toMatchObject({ id: '', name: 'pdf' })
  })

  it('abgelehntes Token: zweiter Versuch ohne Token; Fehler sind Sätze für Thomas', async () => {
    const auths: (string | undefined)[] = []
    await stageGithub('a/b', {
      token: 'alt',
      fetch: async (u, init) => {
        const auth = (init?.headers as Record<string, string>)?.Authorization
        if (u.includes('zipball')) auths.push(auth)
        return auth ? new Response('', { status: 401 }) : ok(repoZip)
      }
    })
    expect(auths).toEqual(['Bearer alt', undefined])
    await expect(stageGithub('a/b', { fetch: async () => new Response('', { status: 404 }) })).rejects.toThrow(/nicht gefunden/)
    await expect(stageGithub('a/b', { fetch: async () => new Response('', { status: 403, headers: { 'x-ratelimit-remaining': '0' } }) })).rejects.toThrow(/begrenzt/)
    await expect(stageGithub('a/b', { fetch: async () => Promise.reject(new Error('offline')) })).rejects.toThrow(/nicht erreichbar/)
    await expect(stageGithub('a/b/tree/main/gibtsnicht', { fetch: async () => ok(repoZip) })).rejects.toThrow(/Den Ordner „gibtsnicht“ gibt es/)
    await expect(stageGithub('https://gitlab.com/a/b', { fetch: async () => ok(repoZip) })).rejects.toThrow(/keine GitHub-Adresse/)
  })
})

describe('Übernehmen', () => {
  const source = (): ReturnType<typeof stageFiles> =>
    stageFiles(
      [
        file('skills/pdf/SKILL.md', '---\nname: pdf\ndescription: PDFs lesen\nlicense: MIT\n---\n# PDF\n\n1. Öffnen'),
        file('skills/pdf/scripts/fill.py', 'print(1)'),
        file('skills/pdf/reference.md', '# Referenz'),
        file('extra/pdf/SKILL.md', skillMd('pdf', 'Zweiter PDF-Skill')),
        file('leer/SKILL.md', '---\nname: leer\n---\n')
      ],
      { source: 'github.com/a/b', kind: 'github', fallbackName: 'b' }
    )

  it('legt Skill und Dateien an, mit Herkunft im CHANGELOG; ein zweiter Import wird eine neue Version', () => {
    const dir = tmp()
    const skills = new Skills(dir)
    const r = installStaged(source(), [{ id: 'skills/pdf', team: 'design' }], { skills, isTeam, today: '2026-11-26' })
    expect(r.errors).toEqual([])
    expect(r.installed).toEqual([{ team: 'design', name: 'pdf', slug: 'pdf', version: '1.0.0', updated: false, unchanged: false, files: 2 }])
    const folder = join(dir, 'skills/design/pdf')
    expect(readFileSync(join(folder, 'SKILL.md'), 'utf8')).toBe('---\nname: pdf\ndescription: PDFs lesen\nversion: 1.0.0\nteam: design\nupdated: 2026-11-26\n---\n\n# PDF\n\n1. Öffnen\n')
    expect(readFileSync(join(folder, 'scripts/fill.py'), 'utf8')).toBe('print(1)')
    expect(readFileSync(join(folder, 'CHANGELOG.md'), 'utf8')).toBe('- 1.0.0 (2026-11-26): importiert aus github.com/a/b (skills/pdf), Lizenz: MIT\n')
    // Der Agent findet den Skill über die Liste im Prompt.
    expect(skills.indexText('design')).toContain('pdf: PDFs lesen')

    // Gleicher Inhalt: keine neue Version.
    expect(installStaged(source(), [{ id: 'skills/pdf', team: 'design' }], { skills, isTeam }).installed[0]).toMatchObject({ version: '1.0.0', unchanged: true })
    // Anderer Inhalt mit gleichem Namen: neue Version, neue Beschreibung, alte Fassung bleibt.
    const again = installStaged(source(), [{ id: 'extra/pdf', team: 'design' }], { skills, isTeam, today: '2026-11-27' })
    expect(again.installed[0]).toMatchObject({ version: '1.1.0', updated: true, unchanged: false })
    expect(skills.list('design')[0]).toMatchObject({ description: 'Zweiter PDF-Skill', versions: ['1.0.0', '1.1.0'] })
    expect(skills.body('design', 'pdf', '1.0.0')).toContain('1. Öffnen')
  })

  it('verweigert Doppeltes im selben Team, Ungültiges und Fremdes; anderes Team geht', () => {
    const dir = tmp()
    const skills = new Skills(dir)
    const r = installStaged(
      source(),
      [
        { id: 'skills/pdf', team: 'coding' },
        { id: 'extra/pdf', team: 'coding' },
        { id: 'extra/pdf', team: 'content' },
        { id: 'leer', team: 'coding' },
        { id: 'gibt/es/nicht', team: 'coding' },
        { id: 'skills/pdf', team: 'niemand' as TeamId }
      ],
      { skills, isTeam }
    )
    expect(r.installed.map((x) => `${x.team}/${x.slug}`)).toEqual(['coding/pdf', 'content/pdf'])
    expect(r.errors).toHaveLength(4)
    expect(r.errors.join(' ')).toMatch(/zweimal/)
    expect(r.errors.join(' ')).toMatch(/Anleitung in der SKILL.md ist leer/)
  })

  it('Dateien von Skills sind kein Gedächtnis: der Vault liest nur die SKILL.md', () => {
    const dir = tmp()
    const skills = new Skills(dir)
    installStaged(source(), [{ id: 'skills/pdf', team: 'coding' }], { skills, isTeam })
    mkdirSync(join(dir, 'teams/coding'), { recursive: true })
    writeFileSync(join(dir, 'teams/coding/reference.md'), '# Meine Notiz\n')
    const v = new Vault(dir)
    v.reload()
    const rels = v.entries().map((e) => e.rel)
    expect(rels).toContain('skills/coding/pdf/SKILL.md')
    expect(rels).toContain('teams/coding/reference.md')
    expect(rels).not.toContain('skills/coding/pdf/reference.md')
    expect(existsSync(join(dir, 'skills/coding/pdf/reference.md'))).toBe(true)
  })

  it('Vorschauen laufen ab und es bleiben höchstens drei', () => {
    let now = 0
    const s = new ImportStage(1000, 3, () => now)
    const ids = [1, 2, 3, 4].map(() => s.put(source()).id)
    expect(s.get(ids[0])).toBeNull()
    expect(s.get(ids[3])).not.toBeNull()
    now = 2000
    expect(s.get(ids[3])).toBeNull()
  })
})

describe('Befunde der Prüfung', () => {
  const stage1 = (extra: SourceFile[]) => stageFiles([file('s/SKILL.md', skillMd('s', 'Ein Skill')), ...extra], { source: 'x', kind: 'zip', fallbackName: 'x' })

  it('reservierte Namen gelten ohne Rücksicht auf Groß- und Kleinschreibung (macOS, Windows)', () => {
    const it = stage1([file('s/changelog.md', 'x'), file('s/CHANGELOG.MD', 'x'), file('s/Stats.json', 'x'), file('s/Versions/1.0.0.md', 'böse'), file('s/docs/changelog.md', 'ok')]).preview.items[0]
    expect(it.files).toEqual(['docs/changelog.md'])
    expect(it.notes.join(' ')).toMatch(/4 Dateien bleiben draußen \(reserviert\)/)
  })

  it('Namen, die auf macOS kollidieren, kommen nur einmal mit', () => {
    const it = stage1([file('s/README.md', 'a'), file('s/readme.md', 'b'), file('s/a', 'datei'), file('s/a/b.txt', 'im Ordner')]).preview.items[0]
    expect(it.files).toEqual(['a/b.txt', 'README.md'])
    expect(it.notes.join(' ')).toMatch(/2 Dateien bleiben draußen \(gleicher Name\)/)
  })

  it('geänderte Dateien bei gleicher Anleitung ergeben eine neue Version', () => {
    const dir = tmp()
    const skills = new Skills(dir)
    const src = (code: string) => stageFiles([file('p/SKILL.md', skillMd('p', 'Mit Skript')), file('p/run.py', code)], { source: 'x', kind: 'zip', fallbackName: 'x' })
    expect(installStaged(src('print(1)'), [{ id: 'p', team: 'coding' }], { skills, isTeam }).installed[0]).toMatchObject({ version: '1.0.0', unchanged: false })
    expect(installStaged(src('print(1)'), [{ id: 'p', team: 'coding' }], { skills, isTeam }).installed[0]).toMatchObject({ version: '1.0.0', unchanged: true })
    expect(installStaged(src('print(2)'), [{ id: 'p', team: 'coding' }], { skills, isTeam }).installed[0]).toMatchObject({ version: '1.1.0', unchanged: false })
    expect(readFileSync(join(dir, 'skills/coding/p/run.py'), 'utf8')).toBe('print(2)')
    expect(readFileSync(join(dir, 'skills/coding/p/CHANGELOG.md'), 'utf8').trim().split('\n')).toHaveLength(2)
  })

  it('passt eine Datei nicht zu Vorhandenem (Ordner statt Datei, Verknüpfung), entsteht nichts', () => {
    const dir = tmp()
    const skills = new Skills(dir)
    skills.create('coding', 'p', 'alt', 'Alte Anleitung', { today: '2026-11-01' })
    const folder = join(dir, 'skills/coding/p')
    writeFileSync(join(folder, 'a'), 'eine Datei')
    const r = installStaged(stageFiles([file('p/SKILL.md', skillMd('p', 'Neu')), file('p/a/b.txt', 'x')], { source: 'x', kind: 'zip', fallbackName: 'x' }), [{ id: 'p', team: 'coding' }], { skills, isTeam })
    expect(r.installed).toEqual([])
    expect(r.errors[0]).toMatch(/„a\/b.txt“ passt nicht/)
    expect(skills.list('coding')[0]).toMatchObject({ version: '1.0.0', description: 'alt' })

    const outside = join(tmp(), 'ziel.txt')
    writeFileSync(outside, 'unberührt')
    symlinkSync(outside, join(folder, 'link.txt'))
    const r2 = installStaged(stageFiles([file('p/SKILL.md', skillMd('p', 'Neu')), file('p/link.txt', 'überschrieben')], { source: 'x', kind: 'zip', fallbackName: 'x' }), [{ id: 'p', team: 'coding' }], { skills, isTeam })
    expect(r2.installed).toEqual([])
    expect(readFileSync(outside, 'utf8')).toBe('unberührt')
  })

  it('GitHub: kodierte Schrägstriche und .. in Branch oder Ordner werden abgelehnt', () => {
    expect(parseGithub('evil/x/tree/%2E%2E%2F%2E%2E%2F%2E%2E%2Fvictim%2Fpriv')).toBeNull()
    expect(parseGithub('a/b/tree/main/%2E%2E')).toBeNull()
    expect(parseGithub('a/b/tree/main/a%5Cb')).toBeNull()
    expect(parseGithub('a/b/tree/feature%20x/skills')).toEqual({ owner: 'a', repo: 'b', rest: ['feature x', 'skills'] })
  })

  it('leerer Kopf schluckt keinen Text', () => {
    expect(parseSkillMarkdown('---\n---\n# Titel\n\nSchritt eins\n\n---\n\nSchritt zwei')).toEqual({ meta: {}, body: '# Titel\n\nSchritt eins\n\n---\n\nSchritt zwei', head: true })
  })

  it('zu viel Anleitungstext in einer Vorschau: der Rest ist nicht übernehmbar, statt den Speicher zu füllen', () => {
    const big = 900 * 1024
    const fit = Math.floor(MAX_PREVIEW_MD_BYTES / big)
    const files = Array.from({ length: fit + 3 }, (_, i) => ({ path: `k${String(i).padStart(2, '0')}/SKILL.md`, size: big, read: () => Buffer.from(skillMd(`k${i}`, 'groß')) }))
    const items = stageFiles(files, { source: 'x', kind: 'zip', fallbackName: 'x' }).preview.items
    expect(items.filter((x) => !x.invalid)).toHaveLength(fit)
    expect(items[fit].invalid).toMatch(/zu viel Anleitungstext/)
  })
})

describe('GitHub: große Repos', () => {
  const SHA = 'a'.repeat(40)
  const md = skillMd('opuscar', 'Kurzfilme in Code')
  // Repo wie lemo-opuscar: ein kleiner Skill-Ordner, daneben große Bibliothek
  const tree = {
    truncated: false,
    tree: [
      { path: 'README.md', mode: '100644', type: 'blob', size: 100 },
      { path: 'styles', mode: '040000', type: 'tree' },
      { path: 'styles/poster.jpg', mode: '100644', type: 'blob', size: 90 * 1024 * 1024 },
      { path: 'plugin/skills/opuscar/SKILL.md', mode: '100644', type: 'blob', size: Buffer.byteLength(md) },
      { path: 'plugin/skills/opuscar/scripts/setup.sh', mode: '100644', type: 'blob', size: 8 },
      { path: 'plugin/skills/opuscar/.env', mode: '100644', type: 'blob', size: 5 },
      { path: 'plugin/skills/opuscar/link', mode: '120000', type: 'blob', size: 4 },
      { path: 'tools/dir/SKILL.md', mode: '100644', type: 'blob', size: Buffer.byteLength(skillMd('dir', 'Verzeichnis')) }
    ]
  }
  const raw: Record<string, string> = { 'plugin/skills/opuscar/SKILL.md': md, 'plugin/skills/opuscar/scripts/setup.sh': 'echo hi', 'tools/dir/SKILL.md': skillMd('dir', 'Verzeichnis') }
  const json = (v: unknown): Response => new Response(JSON.stringify(v), { status: 200 })
  const github = (opts: { size?: number; zipBytes?: number; tree?: unknown } = {}) => {
    const urls: string[] = []
    const fetch = async (url: string): Promise<Response> => {
      urls.push(url)
      if (url === 'https://api.github.com/repos/l/opus') return opts.size === undefined ? new Response('', { status: 500 }) : json({ size: opts.size })
      if (url.includes('/zipball')) return new Response(new Uint8Array(16), { status: 200, headers: { 'content-length': String(opts.zipBytes ?? 16) } })
      if (url.includes('/commits/')) return new Response(SHA, { status: 200 })
      if (url.includes(`/git/trees/${SHA}?recursive=1`)) return json(opts.tree ?? tree)
      const m = /^https:\/\/raw\.githubusercontent\.com\/l\/opus\/a{40}\/(.+)$/.exec(url)
      if (m && raw[decodeURIComponent(m[1])] !== undefined) return new Response(raw[decodeURIComponent(m[1])], { status: 200 })
      return new Response('', { status: 404 })
    }
    return { urls, fetch }
  }

  it('lädt bei großem Repo nur die Skill-Ordner, Datei für Datei', async () => {
    const gh = github({ size: 150 * 1024 })
    const st = await stageGithub('https://github.com/l/opus', { fetch: gh.fetch })
    expect(gh.urls.some((u) => u.includes('zipball'))).toBe(false)
    expect(gh.urls).toContain('https://api.github.com/repos/l/opus/commits/HEAD')
    // Nur Skill-Dateien, keine Bibliothek, keine versteckten Dateien, keine Verknüpfungen
    const rawUrls = gh.urls.filter((u) => u.includes('raw.githubusercontent.com')).sort()
    expect(rawUrls).toEqual([
      `https://raw.githubusercontent.com/l/opus/${SHA}/plugin/skills/opuscar/SKILL.md`,
      `https://raw.githubusercontent.com/l/opus/${SHA}/plugin/skills/opuscar/scripts/setup.sh`,
      `https://raw.githubusercontent.com/l/opus/${SHA}/tools/dir/SKILL.md`
    ])
    expect(st.preview.items.map((x) => x.path)).toEqual(['plugin/skills/opuscar', 'tools/dir'])
    const opus = st.items.get('plugin/skills/opuscar')!
    expect(opus.description).toBe('Kurzfilme in Code')
    expect(opus.files.map((f) => [f.rel, f.read().toString()])).toEqual([['scripts/setup.sh', 'echo hi']])
    expect(st.preview.notes.join(' ')).toContain('1 Verknüpfung')
  })

  it('Unterordner eines großen Repos', async () => {
    const gh = github({ size: 150 * 1024 })
    const st = await stageGithub('l/opus/tree/main/plugin/skills/opuscar', { fetch: gh.fetch })
    expect(gh.urls).toContain('https://api.github.com/repos/l/opus/commits/main')
    expect(st.preview.items.map((x) => x.name)).toEqual(['opuscar'])
    expect(gh.urls.filter((u) => u.includes('raw.githubusercontent.com'))).toHaveLength(2)
  })

  it('Archiv sprengt die Grenze, obwohl die Größe fehlte: dann ebenfalls einzeln', async () => {
    const gh = github({ zipBytes: 500 * 1024 * 1024 })
    const st = await stageGithub('l/opus', { fetch: gh.fetch })
    expect(gh.urls.some((u) => u.includes('zipball'))).toBe(true)
    expect(st.preview.items).toHaveLength(2)
  })

  it('zu viele Dateien oder abgeschnittene Liste: ein Satz mit dem Ausweg', async () => {
    const many = { truncated: false, tree: [{ path: 's/SKILL.md', mode: '100644', type: 'blob', size: 10 }, ...Array.from({ length: 2001 }, (_, i) => ({ path: `s/f${i}.txt`, mode: '100644', type: 'blob', size: 1 }))] }
    await expect(stageGithub('l/opus', { fetch: github({ size: 150 * 1024, tree: many }).fetch })).rejects.toThrow(/Ordner eines einzelnen Skills/)
    await expect(stageGithub('l/opus', { fetch: github({ size: 150 * 1024, tree: { truncated: true, tree: [] } }).fetch })).rejects.toThrow(/zu viele Dateien/)
    await expect(stageGithub('l/opus/tree/main/gibtsnicht', { fetch: github({ size: 150 * 1024 }).fetch })).rejects.toThrow(/Den Ordner „gibtsnicht“ gibt es/)
  })
})
