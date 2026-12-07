import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { argbToCss, kebab, parseCssTokens, parseDartTokens } from '../src/main/designTokens'
import { applyToken, offSystem, parseColor, plainText, tokenCss, usedFonts, usedTokens } from '../src/shared/designCheck'
import { DesignSystems, findTokenFile, systemBrief, systemDetail } from '../src/main/designSystem'
import type { DesignToken } from '../src/shared/canvasTypes'

const dir = (): string => mkdtempSync(join(tmpdir(), 'baxos-ds-'))

const DART = `
import 'package:flutter/material.dart';

/// Farben und Maße von ImmoMVP.
class DesignTokens {
  DesignTokens._();
  // Marke
  static const Color primary = Color(0xFF1E5EFF);
  static const Color primaryLight = Color(0x331E5EFF);
  static const surface = Color(0xFFFFFFFF);
  static const Color textMain = Color.fromARGB(255, 17, 24, 39);
  static const Color overlay = Color.fromRGBO(0, 0, 0, 0.5);
  /* static const Color alt = Color(0xFF000000); */
  static const double spacingS = 8;
  static const double spacingM = 16.0;
  static const double radiusCard = 12;
  static const double fontSizeBody = 15;
  static const FontWeight weightBold = FontWeight.w600;
  static const double elevation = 2; // keine bekannte Art
  static final BorderRadius radiusButton = BorderRadius.circular(8);
  static const String appName = 'ImmoMVP';
}

class AppColors {
  static const Color primary = Color(0xFF0040DD);
}
`

describe('Leser für DesignTokens.dart', () => {
  it('übernimmt Farben, Abstände, Rundungen, Schrift und benennt gleiche Namen nach Klasse', () => {
    const t = parseDartTokens(DART)
    const by = Object.fromEntries(t.map((x) => [x.name, x]))
    expect(by['design-tokens-primary']).toMatchObject({ type: 'farbe', value: '#1E5EFF', source: 'DesignTokens.primary' })
    expect(by['app-colors-primary']).toMatchObject({ type: 'farbe', value: '#0040DD' })
    expect(by['primary-light'].value).toBe('#1E5EFF33')
    expect(by.surface.value).toBe('#FFFFFF')
    expect(by['text-main'].value).toBe('#111827')
    expect(by.overlay.value).toBe('#00000080')
    expect(by['spacing-s']).toMatchObject({ type: 'abstand', value: '8px' })
    expect(by['spacing-m'].value).toBe('16px')
    expect(by['radius-card']).toMatchObject({ type: 'radius', value: '12px' })
    expect(by['radius-button']).toMatchObject({ type: 'radius', value: '8px' })
    expect(by['font-size-body']).toMatchObject({ type: 'schriftgroesse', value: '15px' })
    expect(by['weight-bold']).toMatchObject({ type: 'schriftgewicht', value: '600' })
    expect(by.alt).toBeUndefined()
    expect(by.elevation).toBeUndefined()
    expect(by['app-name']).toBeUndefined()
  })

  it('Hilfen: kebab-case und ARGB', () => {
    expect(kebab('spacingXL')).toBe('spacing-xl')
    expect(kebab('_text_main')).toBe('text-main')
    expect(argbToCss(0xff1e5eff)).toBe('#1E5EFF')
    expect(argbToCss(0x80000000)).toBe('#00000080')
  })
})

describe('Leser für tokens.css', () => {
  it('liest die echten Tokens von BaxOS', () => {
    const css = readFileSync(join(__dirname, '..', 'src', 'renderer', 'src', 'tokens.css'), 'utf8')
    const t = parseCssTokens(css)
    const by = Object.fromEntries(t.map((x) => [x.name, x]))
    expect(by.accent).toMatchObject({ type: 'farbe', value: '#c6ec52' })
    expect(by['accent-soft'].type).toBe('farbe')
    expect(by['space-4']).toMatchObject({ type: 'abstand', value: '16px' })
    expect(by['radius-l']).toMatchObject({ type: 'radius', value: '12px' })
    expect(by.font.type).toBe('schrift')
    expect(t.length).toBeGreaterThan(30)
  })

  it('erste Definition gilt, Verweise bekommen den Wert, auf den sie zeigen', () => {
    const t = parseCssTokens(':root{--a:#fff;--gap-s:4px;--b:var(--a);--c:var(--nicht-da)} .dark{--a:#000} /* --x: 1px */')
    expect(t.map((x) => `${x.name}=${x.value}`)).toEqual(['a=#fff', 'gap-s=4px', 'b=#fff'])
  })
})

const TOKENS: DesignToken[] = [
  { name: 'primary', type: 'farbe', value: '#1E5EFF' },
  { name: 'surface', type: 'farbe', value: '#FFFFFF' },
  { name: 'text-main', type: 'farbe', value: '#111827' },
  { name: 'space-2', type: 'abstand', value: '8px' },
  { name: 'space-4', type: 'abstand', value: '16px' },
  { name: 'radius-m', type: 'radius', value: '8px' },
  { name: 'radius-l', type: 'radius', value: '12px' },
  { name: 'body', type: 'schriftgroesse', value: '15px' },
  { name: 'font', type: 'schrift', value: "Inter, sans-serif" }
]

describe('Prüfung „außerhalb des Systems“', () => {
  it('meldet fremde Farben und Maße mit dem nächsten Token, Tokens und Haarlinien gelten', () => {
    const css = `.btn{background:#1e5eff;color:#fff;padding:10px 16px;border-radius:7px;border:1px solid rgb(17,24,39);font-size:15px;margin:0}
      .card{background:var(--surface);box-shadow:0 2px 4px #333;padding:var(--space-4)}`
    const html = '<button class="btn" style="color: #ff0000; gap: 12px">Ok</button>'
    const off = offSystem(html, css, TOKENS)
    expect(off.map((o) => `${o.prop} ${o.value} → ${o.nearest?.name}`)).toEqual(['padding 10px → space-2', 'border-radius 7px → radius-m', 'box-shadow #333 → text-main', 'color #ff0000 → text-main', 'gap 12px → space-2'])
  })

  it('ohne Tokens wird nichts gemeldet', () => {
    expect(offSystem('', 'a{color:red;padding:3px}', [])).toEqual([])
  })

  it('übernimmt den nächsten Token in CSS und style-Attributen', () => {
    const r = applyToken('<p style="padding: 10px">x</p>', '.a{padding:10px 16px}.b{margin:10px}', { prop: 'padding', value: '10px' }, 'space-2')
    expect(r.css).toBe('.a{padding:var(--space-2) 16px}.b{margin:10px}')
    expect(r.html).toBe('<p style="padding: var(--space-2)">x</p>')
    expect(offSystem(r.html, r.css, TOKENS).map((o) => o.prop)).toEqual(['margin'])
  })

  it('benutzte Tokens, Schriften, Text und Variablen für den Rahmen', () => {
    expect(usedTokens('<p style="color:var(--primary)">', 'a{padding:var(--space-4)}', TOKENS).map((t) => t.name)).toEqual(['primary', 'space-4'])
    expect(usedFonts('', 'body{font-family:var(--font)} h1{font: 600 20px/1.2 "SF Pro", sans-serif}', TOKENS)).toEqual(['Inter', 'SF Pro'])
    expect(plainText('<div><h2>Miete</h2><p>850&nbsp;€</p></div>')).toBe('Miete\n850 €')
    expect(tokenCss([{ name: 'a', type: 'farbe', value: '#fff' }, { name: 'b;x', type: 'farbe', value: 'red' }, { name: 'c', type: 'farbe', value: 'red;}body{' }])).toBe(':root{--a:#fff}')
    expect(parseColor('hsl(0, 100%, 50%)')).toEqual({ r: 255, g: 0, b: 0, a: 1 })
  })
})

describe('Design-Systeme', () => {
  it('übernimmt aus einem Projekt, merkt Änderungen der Quelle und schreibt sie nie', () => {
    const root = dir()
    const proj = dir()
    mkdirSync(join(proj, 'lib', 'theme'), { recursive: true })
    mkdirSync(join(proj, 'node_modules', 'x'), { recursive: true })
    writeFileSync(join(proj, 'node_modules', 'x', 'tokens.css'), ':root{--a:#000}')
    const file = join(proj, 'lib', 'theme', 'DesignTokens.dart')
    writeFileSync(file, DART)
    expect(findTokenFile(proj)).toBe(file)
    const ds = new DesignSystems(root)
    const s = ds.importFile(file, { projectId: 'p1', name: 'ImmoMVP', base: proj })
    if (typeof s === 'string') throw new Error(s)
    expect(s.standard).toBe(true)
    expect(s.rules).toContain('DesignTokens.dart')
    expect(ds.staleness(s)).toBeUndefined()
    writeFileSync(file, `${DART}\n// geändert`)
    expect(ds.staleness(s)).toBe('geaendert')
    expect(readFileSync(file, 'utf8')).toContain('// geändert')
    // Neu einlesen ersetzt die Tokens und behält Regeln
    const again = ds.importFile(file, { systemId: s.id })
    if (typeof again === 'string') throw new Error(again)
    expect(again.id).toBe(s.id)
    expect(ds.staleness(again)).toBeUndefined()
    expect(new DesignSystems(root).all()).toHaveLength(1)
    expect(ds.forProject('p1')?.id).toBe(s.id)
  })

  it('Zusammenfassung für Teams ist kurz, Einzelheiten über design_get', () => {
    const root = dir()
    const ds = new DesignSystems(root)
    const s = ds.save({ name: 'ImmoMVP', tokens: TOKENS, rules: '- Nur Tokens\n- Nie Verläufe', source: { kind: 'dart', path: 'x/DesignTokens.dart', hash: 'x', at: '' } }) as Exclude<ReturnType<DesignSystems['save']>, string>
    const brief = systemBrief(s, [], true)
    expect(brief).toContain('Design-System „ImmoMVP“')
    expect(brief).toContain('3 Farben')
    expect(brief).toContain('0 Komponente(n)')
    expect(brief).toContain('Farben im Code kommen ausschließlich aus DesignTokens.dart.')
    expect(brief).not.toContain('#1E5EFF')
    expect(systemDetail(s, [])).toContain('--primary: #1E5EFF')
    expect(ds.save({ name: 'immomvp' })).toMatch(/schon ein Design-System/)
  })
})
