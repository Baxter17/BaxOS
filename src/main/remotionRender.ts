import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { resolveProgram } from './projectChecks'

/*
 * REMOTION-RENDER: Lange Remotion-Videos rendert der Main-Prozess, nicht der Agent über Bash. Ein Bash-Befehl darf
 * höchstens 10 Minuten laufen, ein 60-Sekunden-Film mit Bewegungsunschärfe braucht oft deutlich länger. Freigabe wie
 * bei „npx remotion render“ im Bash (Regel je Projekt), Fortschritt im Chat, danach eine Video-Karte im Board.
 */

/** Höchstens so lange darf ein Render laufen. */
export const REMOTION_ZEIT_MS = 3 * 60 * 60_000
/** Name einer Remotion-Komposition: nur Zeichen, die keine Shell und kein Pfad deuten kann. */
export const KOMPOSITION = /^[A-Za-z0-9_-]{1,80}$/

/** Ordner des Remotion-Projekts im Arbeitsordner, oder ein Fehlersatz. Nie außerhalb, nie in .git oder node_modules. */
export function remotionProjekt(root: string, projekt: unknown): string | { fehler: string } {
  const roh = typeof projekt === 'string' ? projekt.trim() : ''
  if (!roh || roh.length > 200) return { fehler: 'projekt fehlt: der Ordner des Remotion-Projekts im Arbeitsordner, etwa "immomvp-launchfilm".' }
  if (isAbsolute(roh) || roh.split(/[\\/]+/).includes('..')) return { fehler: 'projekt ist ein Ordner im Arbeitsordner, ohne „..“ und ohne absoluten Pfad.' }
  if (roh.split(/[\\/]+/).some((t) => /^(\.git|node_modules)$/i.test(t))) return { fehler: 'projekt darf nicht in .git oder node_modules liegen.' }
  const ziel = resolve(root, roh)
  if (!existsSync(ziel) || !statSync(ziel).isDirectory()) return { fehler: `Den Ordner ${roh} gibt es im Arbeitsordner nicht.` }
  // Verknüpfungen nach außen: der echte Ordner muss im Arbeitsordner liegen.
  const echt = realpathSync(ziel)
  const rel = relative(realpathSync(root), echt)
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel) || rel.split(sep).some((t) => /^(\.git|node_modules)$/i.test(t))) return { fehler: 'projekt muss echt im Arbeitsordner liegen.' }
  const pkg = join(echt, 'package.json')
  if (!existsSync(pkg)) return { fehler: `In ${roh} fehlt package.json. Ist das das Remotion-Projekt?` }
  try {
    const j = JSON.parse(readFileSync(pkg, 'utf8')) as { dependencies?: Record<string, unknown>; devDependencies?: Record<string, unknown> }
    const deps = { ...(j.dependencies ?? {}), ...(j.devDependencies ?? {}) }
    if (!('remotion' in deps) && !('@remotion/cli' in deps)) return { fehler: `${roh} ist kein Remotion-Projekt (remotion fehlt in package.json).` }
  } catch {
    return { fehler: `package.json in ${roh} ist nicht lesbar.` }
  }
  if (!existsSync(join(echt, 'node_modules', '@remotion', 'cli'))) return { fehler: `In ${roh} sind die Pakete nicht installiert. Führe dort zuerst npm install aus.` }
  return echt
}

/** Ausgabedatei unter out/: je Render eine neue Datei, damit frühere Fassungen bleiben. */
export function ausgabeName(komposition: string, now = new Date(), exists: (rel: string) => boolean = () => false): string {
  const z = (n: number): string => String(n).padStart(2, '0')
  const stamp = `${now.getFullYear()}${z(now.getMonth() + 1)}${z(now.getDate())}-${z(now.getHours())}${z(now.getMinutes())}`
  let name = `out/${komposition}-${stamp}.mp4`
  for (let i = 2; exists(name) && i < 100; i++) name = `out/${komposition}-${stamp}-${i}.mp4`
  return name
}

/** Argumente für „npx remotion render“. Nur geprüfte Werte, die Shell bekommt nichts Freies. */
export function renderArgs(komposition: string, ausgabe: string, von?: number, bis?: number): string[] {
  // „--frames=100-“ rendert bis zum Ende.
  const frames = von !== undefined || bis !== undefined ? [`--frames=${von ?? 0}-${bis ?? ''}`] : []
  return ['remotion', 'render', komposition, ausgabe, '--codec=h264', '--crf=18', ...frames]
}

/** Befehl als Text, für Freigabe und Regeln („npx remotion render …“). */
export const befehlText = (args: string[]): string => ['npx', ...args].join(' ')

/** Fortschritt aus einer Zeile der Remotion-Ausgabe: „Rendered 120/1800“, „Encoding … 900/1800“. */
export function remotionFortschritt(line: string): { phase: 'render' | 'encode'; k: number; n: number } | null {
  const m = /\b(Render(?:ed|ing)(?:\s+frames)?|Encod(?:ed|ing)(?:\s+frames)?|Stitch(?:ed|ing))\b[^\d\n]{0,80}?(\d{1,6})\s*\/\s*(\d{1,6})/i.exec(line)
  if (!m) return null
  const k = Number(m[2])
  const n = Number(m[3])
  if (!n || k > n) return null
  return { phase: /^render/i.test(m[1]) ? 'render' : 'encode', k, n }
}

export interface RemotionLauf {
  done: Promise<{ code: number; tail: string; timedOut: boolean }>
  stop: () => void
}

/** Startet den Render im Projektordner. Ausgabe zeilenweise an onLine, am Ende die letzten Zeilen. */
export function starteRemotion(o: { cwd: string; args: string[]; env: Record<string, string>; onLine?: (line: string) => void; timeoutMs?: number; platform?: NodeJS.Platform; spawnFn?: typeof spawn }): RemotionLauf | string {
  const platform = o.platform ?? process.platform
  const r = resolveProgram(['npx', ...o.args], platform, o.env, existsSync)
  if (!r) return 'npx wurde nicht gefunden. Ist Node.js installiert und im PATH?'
  const child: ChildProcess = (o.spawnFn ?? spawn)(r.file, r.args, { cwd: o.cwd, env: o.env, shell: r.shell, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
  const zeilen: string[] = []
  let rest = ''
  let timedOut = false
  const lies = (d: Buffer): void => {
    // Remotion schreibt Fortschritt mit \r in dieselbe Zeile.
    const teile = (rest + d.toString()).split(/\r?\n|\r/)
    rest = teile.pop() ?? ''
    for (const z of teile) {
      if (!z.trim()) continue
      zeilen.push(z.slice(0, 400))
      if (zeilen.length > 40) zeilen.shift()
      o.onLine?.(z)
    }
  }
  child.stdout?.on('data', lies)
  child.stderr?.on('data', lies)
  const stop = (): void => {
    if (child.exitCode !== null || child.killed) return
    // Unter Windows läuft npx in cmd.exe: den ganzen Baum beenden, sonst rendert Chrome weiter.
    if (platform === 'win32' && child.pid) spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => child.kill())
    else child.kill('SIGTERM')
  }
  const timer = setTimeout(() => {
    timedOut = true
    stop()
  }, o.timeoutMs ?? REMOTION_ZEIT_MS)
  const done = new Promise<{ code: number; tail: string; timedOut: boolean }>((fertig) => {
    child.on('error', (e) => {
      clearTimeout(timer)
      fertig({ code: -1, tail: e.message, timedOut })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (rest.trim()) {
        zeilen.push(rest.slice(0, 400))
        o.onLine?.(rest)
      }
      fertig({ code: typeof code === 'number' ? code : -1, tail: zeilen.slice(-15).join('\n').slice(-1500), timedOut })
    })
  })
  return { done, stop }
}
