import { existsSync, readdirSync } from 'node:fs'
import { posix, relative, resolve, win32 } from 'node:path'
import { findOnPath } from './health'

/*
 * 3D-Dateien aus dem Board in Blender öffnen. Blender lädt .glb/.gltf nicht als Dokument, sondern über
 * den Import (bpy.ops.import_scene.gltf). Der Python-Ausdruck ist fest; der Dateipfad steht als eigenes
 * Argument hinter „--“ und wird im Skript aus sys.argv gelesen, nie in den Python-Text eingesetzt.
 */

/** Fester Python-Ausdruck: leere Szene, dann die Datei nach „--“ importieren. */
export const BLENDER_IMPORT_EXPR = [
  'import bpy, sys',
  'p = sys.argv[sys.argv.index("--") + 1]',
  'bpy.ops.wm.read_factory_settings(use_empty=True)',
  'bpy.ops.import_scene.gltf(filepath=p)'
].join('; ')

/** Argumentliste für execFile. Der Pfad ist ein eigenes Argument. */
export function blenderArgs(file: string): string[] {
  return ['--python-expr', BLENDER_IMPORT_EXPR, '--', file]
}

interface FindOpts {
  platform?: NodeJS.Platform
  path?: string
  exists?: (p: string) => boolean
  list?: (dir: string) => string[]
  env?: NodeJS.ProcessEnv
}

/** Sucht Blender, ohne es zu starten: Suchpfad, unter macOS das Programmpaket, unter Windows die üblichen Ordner. */
export function findBlender(o: FindOpts = {}): string | null {
  const platform = o.platform ?? process.platform
  const exists = o.exists ?? existsSync
  const list =
    o.list ??
    ((d: string): string[] => {
      try {
        return readdirSync(d)
      } catch {
        return []
      }
    })
  const env = o.env ?? process.env
  const onPath = findOnPath('blender', { path: o.path, platform, exists })
  // Unter Windows nur eine echte .exe: Skripte (.cmd) bräuchten eine Shell.
  if (onPath && (platform !== 'win32' || onPath.toLowerCase().endsWith('.exe'))) return onPath
  if (platform === 'darwin') {
    for (const p of ['/Applications/Blender.app/Contents/MacOS/Blender', posix.join(env.HOME ?? '', 'Applications/Blender.app/Contents/MacOS/Blender')]) if (exists(p)) return p
  }
  if (platform === 'win32') {
    const bases = [env.ProgramFiles ?? 'C:\\Program Files', env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)'].map((b) => win32.join(b, 'Blender Foundation'))
    for (const base of bases) {
      // Neueste Version zuerst (Ordner „Blender 4.2“, „Blender 3.6“ …).
      const dirs = list(base)
        .filter((d) => /^blender/i.test(d))
        .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
      for (const d of dirs) {
        const exe = win32.join(base, d, 'blender.exe')
        if (exists(exe)) return exe
      }
    }
    // Steam-Ausgabe von Blender.
    for (const base of [env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', env.ProgramFiles ?? 'C:\\Program Files']) {
      const steam = win32.join(base, 'Steam', 'steamapps', 'common', 'Blender', 'blender.exe')
      if (exists(steam)) return steam
    }
    const store = win32.join(env.LOCALAPPDATA ?? '', 'Microsoft', 'WindowsApps', 'blender.exe')
    if (env.LOCALAPPDATA && exists(store)) return store
  }
  return null
}

/** true, wenn der Pfad eine Datei direkt im Asset-Ordner ist (kein Ausbruch mit .. oder anderen Laufwerken). */
export function insideAssets(assets: string, file: string): boolean {
  const rel = relative(resolve(assets), resolve(file))
  return !!rel && !rel.startsWith('..') && !rel.includes('/') && !rel.includes('\\') && rel !== '.' && !/^[a-z]:/i.test(rel)
}
