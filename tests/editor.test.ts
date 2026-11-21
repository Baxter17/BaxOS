import { describe, expect, it } from 'vitest'
import { candidates, findCode, openFileCommand, openFolderCommand, type EditorEnv } from '../src/main/editor'

const env = (platform: NodeJS.Platform, files: string[], vars: Record<string, string> = {}): EditorEnv => ({ platform, env: vars, exists: (p) => files.includes(p) })

describe('VS Code finden', () => {
  it('nimmt zuerst den Suchpfad, dann die üblichen Installationsorte', () => {
    expect(findCode(env('linux', ['/opt/x/code', '/usr/bin/code'], { PATH: '/opt/x:/bin' }))).toBe('/opt/x/code')
    expect(findCode(env('darwin', ['/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code'], { PATH: '/usr/bin' }))).toBe('/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code')
    const win = env('win32', ['C:/Users/t/AppData/Local/Programs/Microsoft VS Code/bin/code.cmd'], { PATH: 'C:/Windows', LOCALAPPDATA: 'C:/Users/t/AppData/Local' })
    expect(candidates(win)).toContain('C:\\Users\\t\\AppData\\Local\\Programs\\Microsoft VS Code\\bin\\code.cmd')
    expect(findCode(env('win32', ['C:\\Users\\t\\AppData\\Local\\Programs\\Microsoft VS Code\\bin\\code.cmd'], { PATH: 'C:\\Windows', LOCALAPPDATA: 'C:\\Users\\t\\AppData\\Local' }))).toContain('code.cmd')
    expect(findCode(env('linux', [], { PATH: '/bin' }))).toBeNull()
  })
})

describe('VS Code öffnen', () => {
  const files = ['/w/app', '/w/app/lib/login.dart', '/bin/code']
  it('öffnet Ordner im neuen Fenster und Dateien mit Zeile, ohne Shell', () => {
    const e = env('linux', files)
    expect(openFolderCommand('/bin/code', '/w/app', e)).toEqual({ file: '/bin/code', args: ['--new-window', '/w/app'], shell: false })
    expect(openFileCommand('/bin/code', '/w/app', 'lib/login.dart', 12, e)).toEqual({ file: '/bin/code', args: ['/w/app', '-g', '/w/app/lib/login.dart:12'], shell: false })
    expect(openFileCommand('/bin/code', '/w/app', 'lib/login.dart', -3, e).args[2]).toBe('/w/app/lib/login.dart:1')
  })
  it('übergibt nur vorhandene Pfade in der Arbeitskopie', () => {
    const e = env('linux', files)
    expect(() => openFolderCommand('/bin/code', '/w/gibt-es-nicht', e)).toThrow('nicht')
    expect(() => openFileCommand('/bin/code', '/w/app', '../../etc/passwd', 1, e)).toThrow('nicht')
    expect(() => openFolderCommand('/bin/code', 'relativ', e)).toThrow()
  })
  it('quotet unter Windows sauber und lehnt gefährliche Zeichen ab', () => {
    const bin = 'C:/VS Code/bin/code.cmd'
    const e = env('win32', [bin, 'C:/Projekte/mein app', 'C:/Projekte/100%', 'C:/Projekte/a"b'])
    expect(openFolderCommand(bin, 'C:/Projekte/mein app', e)).toEqual({ file: '"C:/VS Code/bin/code.cmd" --new-window "C:/Projekte/mein app"', args: [], shell: true })
    expect(() => openFolderCommand(bin, 'C:/Projekte/100%', e)).toThrow('nicht sicher')
    expect(() => openFolderCommand(bin, 'C:/Projekte/a"b', e)).toThrow('nicht sicher')
  })
})
