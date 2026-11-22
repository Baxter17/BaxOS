import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { posix, win32 } from 'node:path'

/*
 * Visual Studio Code finden und öffnen. Die Befehle werden hier rein zusammengestellt und sind
 * testbar, gestartet wird über einen austauschbaren Runner. Unter Windows ist „code“ ein
 * .cmd-Skript und braucht die Shell: dann gehen nur selbst geprüfte, vorhandene Pfade ohne
 * Zeichen, die cmd.exe auch in Anführungszeichen auswertet, in die Befehlszeile.
 */

export interface EditorEnv {
  platform: NodeJS.Platform
  env: Record<string, string | undefined>
  exists(p: string): boolean
}

const P = (e: EditorEnv): typeof posix => (e.platform === 'win32' ? win32 : posix)

export const systemEnv = (): EditorEnv => ({ platform: process.platform, env: process.env, exists: existsSync })

/** Mögliche Orte des code-Befehls, zuerst der Suchpfad. */
export function candidates(e: EditorEnv): string[] {
  const win = e.platform === 'win32'
  const { join } = P(e)
  const names = win ? ['code.cmd'] : ['code']
  const path = (e.env.PATH ?? e.env.Path ?? '').split(P(e).delimiter).filter(Boolean)
  const out = path.flatMap((dir) => names.map((n) => join(dir, n)))
  if (e.platform === 'darwin') {
    out.push('/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code')
    if (e.env.HOME) out.push(join(e.env.HOME, 'Applications/Visual Studio Code.app/Contents/Resources/app/bin/code'))
    out.push('/usr/local/bin/code', '/opt/homebrew/bin/code')
  } else if (win) {
    if (e.env.LOCALAPPDATA) out.push(join(e.env.LOCALAPPDATA, 'Programs', 'Microsoft VS Code', 'bin', 'code.cmd'))
    for (const pf of [e.env.ProgramFiles, e.env['ProgramFiles(x86)']]) if (pf) out.push(join(pf, 'Microsoft VS Code', 'bin', 'code.cmd'))
  } else out.push('/usr/bin/code', '/usr/local/bin/code', '/snap/bin/code', '/usr/share/code/bin/code')
  return out
}

export function findCode(e: EditorEnv = systemEnv()): string | null {
  return candidates(e).find((p) => P(e).isAbsolute(p) && e.exists(p)) ?? null
}

export interface Command {
  file: string
  args: string[]
  /** true nur unter Windows für das .cmd-Skript. */
  shell: boolean
}

/** Zeichen, die cmd.exe auch innerhalb von Anführungszeichen auswertet oder die das Quoting brechen. */
const CMD_UNSAFE = /["%!\r\n^]/

function build(bin: string, args: string[], e: EditorEnv): Command {
  if (e.platform !== 'win32' || !/\.(cmd|bat)$/i.test(bin)) return { file: bin, args, shell: false }
  for (const a of [bin, ...args]) if (CMD_UNSAFE.test(a)) throw new Error('Der Pfad enthält Zeichen, die BaxOS unter Windows nicht sicher an VS Code übergeben kann.')
  const q = (s: string): string => (s.startsWith('-') ? s : `"${s}"`)
  return { file: `"${bin}" ${args.map(q).join(' ')}`, args: [], shell: true }
}

/** Ordner in einem neuen Fenster öffnen. */
export function openFolderCommand(bin: string, folder: string, e: EditorEnv = systemEnv()): Command {
  if (!P(e).isAbsolute(folder) || !e.exists(folder)) throw new Error('Den Ordner gibt es nicht.')
  return build(bin, ['--new-window', folder], e)
}

/** Datei an einer Zeile öffnen, im Fenster ihres Ordners (wird bei Bedarf geöffnet). */
export function openFileCommand(bin: string, folder: string, file: string, line = 1, e: EditorEnv = systemEnv()): Command {
  const { isAbsolute, join, relative } = P(e)
  const full = isAbsolute(file) ? file : join(folder, file)
  const rel = relative(folder, full)
  if (rel.startsWith('..') || isAbsolute(rel) || !e.exists(full)) throw new Error('Die Datei gibt es in der Arbeitskopie nicht.')
  if (!e.exists(folder)) throw new Error('Den Ordner gibt es nicht.')
  const n = Number.isInteger(line) && line > 0 ? line : 1
  return build(bin, [folder, '-g', `${full}:${n}`], e)
}

export type Starter = (c: Command) => Promise<void>

/** Startet VS Code losgelöst von BaxOS. */
export const startDetached: Starter = (c) =>
  new Promise((resolve, reject) => {
    const child = spawn(c.file, c.args, { shell: c.shell, detached: true, stdio: 'ignore', windowsHide: true })
    child.once('error', (err) => reject(new Error(`VS Code ließ sich nicht starten: ${err.message}`)))
    child.once('spawn', () => {
      child.unref()
      resolve()
    })
  })

/**
 * Öffnet einen Ordner in VS Code, wenn es da ist (Umsetzung: Thomas kann zusehen). Fehlt VS Code oder
 * scheitert der Start, läuft alles andere weiter: das Ergebnis sagt nur, was passiert ist.
 */
export async function openFolderIfFound(folder: string, e: EditorEnv = systemEnv(), start: Starter = startDetached): Promise<'geoeffnet' | 'fehlt'> {
  const bin = findCode(e)
  if (!bin) return 'fehlt'
  try {
    await start(openFolderCommand(bin, folder, e))
    return 'geoeffnet'
  } catch {
    return 'fehlt'
  }
}
