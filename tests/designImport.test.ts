import { cpSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { crc32 } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { parseCssTokens, parseJsonTokens } from '../src/main/designTokens'
import { DesignSystems, findTokenFiles, systemDetail } from '../src/main/designSystem'
import type { DesignSystem } from '../src/shared/canvasTypes'

const FIXTURE = join(__dirname, 'fixtures', 'claude-design-system')
const dir = (): string => mkdtempSync(join(tmpdir(), 'baxos-dsimport-'))
const by = (s: DesignSystem | string): Record<string, { value: string; type: string; usage?: string; source?: string }> => {
  if (typeof s === 'string') throw new Error(s)
  return Object.fromEntries(s.tokens.map((t) => [t.name, t]))
}

/** Kleiner ZIP-Schreiber (gespeichert, ohne Packen) für die Tests. */
function zip(files: Record<string, string>): Buffer {
  const parts: Buffer[] = []
  const central: Buffer[] = []
  let offset = 0
  for (const [n, text] of Object.entries(files)) {
    const name = Buffer.from(n, 'utf8')
    const data = Buffer.from(text, 'utf8')
    const crc = crc32(data) >>> 0
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x800, 6)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(name.length, 26)
    parts.push(local, name, data)
    const c = Buffer.alloc(46)
    c.writeUInt32LE(0x02014b50, 0)
    c.writeUInt16LE((3 << 8) | 20, 4)
    c.writeUInt16LE(20, 6)
    c.writeUInt16LE(0x800, 8)
    c.writeUInt32LE(crc, 16)
    c.writeUInt32LE(data.length, 20)
    c.writeUInt32LE(data.length, 24)
    c.writeUInt16LE(name.length, 28)
    c.writeUInt32LE((0o100644 << 16) >>> 0, 38)
    c.writeUInt32LE(offset, 42)
    central.push(c, name)
    offset += 30 + name.length + data.length
  }
  const cd = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(Object.keys(files).length, 8)
  end.writeUInt16LE(Object.keys(files).length, 10)
  end.writeUInt32LE(cd.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...parts, cd, end])
}

describe('Claude-Design-System: tokens.json', () => {
  const src = readFileSync(join(FIXTURE, 'project', 'tokens.json'), 'utf8')

  it('liest Farben im ersten Thema, löst Verweise auf und behält die Hinweise', () => {
    const r = parseJsonTokens(src)!
    expect(r.kind).toBe('claude')
    expect(r.theme).toBe('light')
    expect(r.themes).toEqual(['light', 'dark', 'high-contrast'])
    const t = Object.fromEntries(r.tokens.map((x) => [x.name, x]))
    expect(t.surface).toMatchObject({ type: 'farbe', value: '#f4f5f7', usage: 'Page background.', source: 'color.surface' })
    expect(t.accent.value).toBe('#14171b')
    // „{accent}“ zeigt auf accent, „{ink-muted}“ auf ink-muted
    expect(t.focus).toMatchObject({ type: 'farbe', value: '#14171b' })
    expect(t['info-ink'].value).toBe('#686f7d')
    // Im ersten Thema hat line einen eigenen Wert, der Verweis gilt nur im Kontrast-Thema
    expect(t.line.value).toBe('#e3e5e9')
  })

  it('liest Abstände, Rundungen, Schatten, Schriften und Schriftstile', () => {
    const t = Object.fromEntries(parseJsonTokens(src)!.tokens.map((x) => [x.name, x]))
    expect(t['space-1']).toMatchObject({ type: 'abstand', value: '4px', usage: 'Icon-to-label gap.' })
    // „space-1.5“ wird ein gültiger CSS-Name, eine Zahl wird px
    expect(t['space-1-5']).toMatchObject({ type: 'abstand', value: '6px' })
    expect(t['radius-full']).toMatchObject({ type: 'radius', value: '9999px' })
    expect(t['shadow-sm']).toMatchObject({ type: 'schatten', value: '0 1px 2px #14171b14, 0 1px 3px #14171b1f' })
    expect(t.control).toMatchObject({ value: '40px', usage: 'Height of buttons and inputs.' })
    expect(t['font-sans']).toMatchObject({ type: 'schrift' })
    expect(t['font-sans'].value).toContain('system-ui')
    expect(t['display-font-size']).toMatchObject({ type: 'schriftgroesse', value: '32px', usage: 'Page titles only.' })
    expect(t['display-font-weight']).toMatchObject({ type: 'schriftgewicht', value: '700' })
    expect(t['display-line-height'].value).toBe('40px')
    expect(t['display-letter-spacing'].value).toBe('-0.01em')
    expect(t['code-font-size'].value).toBe('14px')
  })

  it('lässt kaputte Verweise und unsichere Werte weg', () => {
    const r = parseJsonTokens(
      JSON.stringify({
        color: {
          themes: [{ id: 'light' }],
          tokens: [
            { name: 'a', value: '{fehlt}' },
            { name: 'b', value: '{b}' },
            { name: 'c', value: 'red; background: url(x)' },
            { name: 'd', value: '#ffffff' }
          ]
        }
      })
    )!
    expect(r.tokens.map((t) => t.name)).toEqual(['d'])
  })
})

describe('Claude-Design-System als Ordner, ZIP oder einzelne Datei', () => {
  it('Ordner: Name aus design-system.json, README als Regeln, Quelle ist die tokens.json', () => {
    const root = dir()
    const folder = join(root, 'Seazar')
    cpSync(FIXTURE, folder, { recursive: true })
    const ds = new DesignSystems(dir())
    const s = ds.importFile(folder)
    if (typeof s === 'string') throw new Error(s)
    expect(s.name).toBe('Seazar')
    expect(s.source).toMatchObject({ kind: 'claude', path: join(folder, 'project', 'tokens.json') })
    expect(s.rules).toContain('Status always with icon and word')
    expect(s.rules).toContain('Claude-Design-System')
    expect(by(s).surface.value).toBe('#f4f5f7')
    expect(ds.staleness(s)).toBeUndefined()
    // Ändert sich die tokens.json, zeigt BaxOS das an; neu einlesen behält Regeln und Namen
    const file = join(folder, 'project', 'tokens.json')
    writeFileSync(file, readFileSync(file, 'utf8').replace('#f4f5f7', '#fafafa'))
    expect(ds.staleness(s)).toBe('geaendert')
    const again = ds.importFile(s.source!.path, { systemId: s.id })
    expect(by(again).surface.value).toBe('#fafafa')
    expect((again as DesignSystem).name).toBe('Seazar')
    expect((again as DesignSystem).rules).toBe(s.rules)
    expect(ds.all()).toHaveLength(1)
  })

  it('ZIP: liest project/tokens.json samt README, auch mit Ordner davor', () => {
    const files: Record<string, string> = {}
    for (const f of ['tokens.json', 'README.md', 'design-system.json']) files[`Seazar/project/${f}`] = readFileSync(join(FIXTURE, 'project', f), 'utf8')
    files['Seazar/project/components/Button/README.md'] = '# Button'
    const z = join(dir(), 'Seazar.zip')
    writeFileSync(z, zip(files))
    const ds = new DesignSystems(dir())
    const s = ds.importFile(z)
    if (typeof s === 'string') throw new Error(s)
    expect(s.name).toBe('Seazar')
    expect(s.source).toMatchObject({ kind: 'claude', path: z })
    expect(s.rules).toContain('Links are underlined')
    expect(by(s)['display-font-size'].value).toBe('32px')
    expect(ds.staleness(s)).toBeUndefined()
  })

  it('ZIP ohne tokens.json: verständlicher Satz statt Absturz', () => {
    const z = join(dir(), 'leer.zip')
    writeFileSync(z, zip({ 'x/README.md': '# leer' }))
    const r = new DesignSystems(dir()).importFile(z)
    expect(r).toContain('keine tokens.json')
  })

  it('design-system.json oder README.md gewählt: nimmt den Ordner daneben', () => {
    const folder = join(dir(), 'ds')
    cpSync(FIXTURE, folder, { recursive: true })
    const a = new DesignSystems(dir()).importFile(join(folder, 'project', 'design-system.json'))
    expect(typeof a === 'string' ? a : a.name).toBe('Seazar')
    const b = new DesignSystems(dir()).importFile(join(folder, 'project', 'README.md'))
    expect(typeof b === 'string' ? b : b.source?.kind).toBe('claude')
  })

  it('nur die tokens.json: übernimmt die Tokens, Name aus dem Fallback', () => {
    const s = new DesignSystems(dir()).importFile(join(FIXTURE, 'project', 'tokens.json'))
    if (typeof s === 'string') throw new Error(s)
    expect(s.source?.kind).toBe('claude')
    expect(s.name).toBe('Design-System')
    expect(s.tokens.length).toBeGreaterThan(20)
  })

  it('design_get zeigt den Hinweis zu jedem Token', () => {
    const s = new DesignSystems(dir()).importFile(join(FIXTURE, 'project', 'tokens.json')) as DesignSystem
    const text = systemDetail(s, [])
    expect(text).toContain('--surface: #f4f5f7 (color.surface) – Page background.')
  })
})

describe('Token-JSON im W3C-Format und Style Dictionary', () => {
  it('liest $value, $type, Gruppen-Typ, Verweise und Beschreibungen', () => {
    const r = parseJsonTokens(
      JSON.stringify({
        color: {
          $type: 'color',
          brand: { primary: { $value: '#1E5EFF', $description: 'Hauptfarbe' }, text: { $value: '{color.brand.primary}' } },
          srgb: { $value: { colorSpace: 'srgb', components: [1, 0, 0], alpha: 0.5 } }
        },
        spacing: { m: { $type: 'dimension', $value: { value: 16, unit: 'px' } } },
        radius: { card: { $type: 'dimension', $value: '12px' } },
        font: { body: { $type: 'fontFamily', $value: ['Inter Display', 'sans-serif'] }, bold: { $type: 'fontWeight', $value: 'semi-bold' } },
        shadow: { card: { $type: 'shadow', $value: { offsetX: '0px', offsetY: '2px', blur: '8px', spread: '0px', color: '#00000033' } } },
        motion: { fast: { $type: 'duration', $value: '120ms' } }
      })
    )!
    expect(r.kind).toBe('json')
    const t = Object.fromEntries(r.tokens.map((x) => [x.name, x]))
    expect(t['color-brand-primary']).toMatchObject({ type: 'farbe', value: '#1E5EFF', usage: 'Hauptfarbe', source: 'color.brand.primary' })
    expect(t['color-brand-text'].value).toBe('#1E5EFF')
    expect(t['color-srgb'].value).toBe('rgb(255 0 0 / 0.5)')
    expect(t['spacing-m']).toMatchObject({ type: 'abstand', value: '16px' })
    expect(t['radius-card']).toMatchObject({ type: 'radius', value: '12px' })
    expect(t['font-body']).toMatchObject({ type: 'schrift', value: '"Inter Display", sans-serif' })
    expect(t['font-bold']).toMatchObject({ type: 'schriftgewicht', value: '600' })
    expect(t['shadow-card']).toMatchObject({ type: 'schatten', value: '0px 2px 8px 0px #00000033' })
    expect(t['motion-fast']).toBeUndefined()
  })

  it('liest das ältere Style-Dictionary-Format (value statt $value)', () => {
    const r = parseJsonTokens(JSON.stringify({ color: { base: { red: { value: '#ff0000', type: 'color' } } }, size: { padding: { small: { value: '8px' } } } }))!
    const t = Object.fromEntries(r.tokens.map((x) => [x.name, x]))
    expect(t['color-base-red']).toMatchObject({ type: 'farbe', value: '#ff0000' })
    expect(t['size-padding-small']).toMatchObject({ type: 'abstand', value: '8px' })
  })

  it('kein gültiges JSON: verständliche Meldung', () => {
    const f = join(dir(), 'tokens.json')
    writeFileSync(f, '{ kaputt')
    expect(new DesignSystems(dir()).importFile(f)).toBe('Die JSON-Datei ist kein gültiges JSON.')
  })
})

describe('CSS-Verweise', () => {
  it('löst var(--x) auf, auch über Stufen und mit Ersatzwert; Kreise fallen weg', () => {
    const t = Object.fromEntries(
      parseCssTokens(`:root {
        --blue: #1e5eff;
        --accent: var(--blue);
        --focus: var(--accent);
        --ring: 0 0 0 2px var(--accent);
        --fallback: var(--fehlt, #000000);
        --a: var(--b);
        --b: var(--a);
      }
      [data-theme="dark"] { --blue: #000000; }`).map((x) => [x.name, x])
    )
    expect(t.accent).toMatchObject({ type: 'farbe', value: '#1e5eff' })
    expect(t.focus.value).toBe('#1e5eff')
    expect(t.ring.value).toBe('0 0 0 2px #1e5eff')
    expect(t.fallback.value).toBe('#000000')
    expect(t.a).toBeUndefined()
    expect(t.b).toBeUndefined()
  })
})

describe('Mehrere Token-Dateien im Projekt', () => {
  it('findet weitere Namen und sortiert die beste nach vorn', () => {
    const p = dir()
    mkdirSync(join(p, 'lib', 'theme'), { recursive: true })
    mkdirSync(join(p, 'design'), { recursive: true })
    mkdirSync(join(p, 'node_modules', 'x'), { recursive: true })
    writeFileSync(join(p, 'lib', 'theme', 'app_theme.dart'), 'class T { static const Color a = Color(0xFF000000); }')
    writeFileSync(join(p, 'design', 'tokens.json'), '{}')
    writeFileSync(join(p, 'lib', 'design_tokens.dart'), 'class D { static const Color a = Color(0xFF000000); }')
    writeFileSync(join(p, 'node_modules', 'x', 'tokens.json'), '{}')
    writeFileSync(join(p, 'package.json'), '{}')
    const files = findTokenFiles(p).map((f) => f.slice(p.length + 1).replace(/\\/g, '/'))
    expect(files).toEqual(['lib/design_tokens.dart', 'lib/theme/app_theme.dart', 'design/tokens.json'])
  })

  it('zwei Systeme aus einem Projekt: das erste bleibt Standard', () => {
    const p = dir()
    writeFileSync(join(p, 'DesignTokens.dart'), 'class D { static const Color primary = Color(0xFF1E5EFF); }')
    writeFileSync(join(p, 'tokens.css'), ':root { --bg: #ffffff; }')
    const ds = new DesignSystems(dir())
    const a = ds.importFile(join(p, 'DesignTokens.dart'), { projectId: 'p1', name: 'App' }) as DesignSystem
    const b = ds.importFile(join(p, 'tokens.css'), { projectId: 'p1', name: 'Web' }) as DesignSystem
    expect(a.standard).toBe(true)
    expect(b.standard).toBeUndefined()
    expect(ds.forProject('p1')?.id).toBe(a.id)
  })
})
