import { execFile } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import type { Project, TeamId } from '../shared/types'
import { repoErlaubt } from './robloxTeam'

/*
 * ABLAGE: Arbeitsordner eines Teams, das keinen Code für ein Produkt schreibt (Content: Remotion-Projekt, Skripte,
 * Musik, Voiceover, Renders). Liegt unter ~/BaxOS/ablage/<team>, ist ein lokales Git ohne GitHub (Fassungen bleiben
 * nachvollziehbar) und wird nie gepusht. Das Team arbeitet dort direkt auf main, ohne Branch je Chat: alle Chats des
 * Teams sehen denselben Stand. Hintergrund: Content arbeitete im ImmoMVP-Repo und landete nach „Freigeben“ in dessen
 * main (ImmoMVP PR #1071).
 */

/** Teams, deren Arbeit als Pull Request in ein Repo gehen darf. Alle anderen liefern nie nach GitHub aus. */
export const CODE_TEAMS: readonly TeamId[] = ['coding', 'baxos', 'roblox']

/** Teams, die eine eigene Ablage bekommen. */
export const ABLAGE_TEAMS: readonly TeamId[] = ['content']

/** Darf das Ergebnis dieser Aufgabe nach GitHub (Push, Pull Request, Zusammenführen)? Roblox nur in sein eigenes Repo. */
export function darfAusliefern(team: TeamId, p: Pick<Project, 'ablage' | 'repo'> | null | undefined): boolean {
  return CODE_TEAMS.includes(team) && !p?.ablage && repoErlaubt(team, p?.repo)
}

/** Branch je Chat (Arbeit direkt im Projektordner) nur für Code-Teams. Andere Teams nehmen eine Arbeitskopie je Aufgabe. */
export function chatModusFuer(team: TeamId): boolean {
  return CODE_TEAMS.includes(team)
}

export const ablagePfad = (root: string, team: TeamId): string => join(root, 'ablage', team)

/** git mit Ausgabe als Text; Fehler kommen als code zurück, nie als Ausnahme. */
export type Git = (args: string[], cwd: string) => Promise<{ code: number; stdout: string; stderr: string }>
/** git mit Ausgabe als Bytes (Bilder, Musik aus einem Branch). */
export type GitBytes = (args: string[], cwd: string) => Promise<Buffer | null>

export const gitText: Git = (args, cwd) =>
  new Promise((done) =>
    execFile('git', args, { cwd, maxBuffer: 64 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => done({ code: err ? (typeof (err as { code?: unknown }).code === 'number' ? ((err as { code: number }).code) : 1) : 0, stdout: String(stdout), stderr: String(stderr) }))
  )

export const gitBytes: GitBytes = (args, cwd) =>
  new Promise((done) => execFile('git', args, { cwd, encoding: 'buffer', maxBuffer: 1024 * 1024 * 1024, windowsHide: true }, (err, stdout) => done(err ? null : (stdout as Buffer))))

/** Ordner, die nie mitkommen: Abhängigkeiten, Renders, Zwischenstände. Renders liegen ohnehin als Karten im Board. */
const NIE = new Set(['node_modules', 'out', '.cache', '.remotion', 'dist', 'build', '.git', '.dart_tool', '.next'])
/** Ordner, in denen beim Suchen kein Remotion-Projekt steckt (Flutter, Plattformen, Backend). */
const SUCHE_NICHT = new Set([...NIE, 'android', 'ios', 'macos', 'linux', 'windows', 'web', 'lib', 'backend', 'test', 'packages', '.github', '.claude', '.agents', '.codex'])
const TIEFE = 4

/** package.json eines Remotion-Projekts? */
export function istRemotion(text: string): boolean {
  try {
    const j = JSON.parse(text) as { dependencies?: Record<string, unknown>; devDependencies?: Record<string, unknown> }
    return ['remotion', '@remotion/cli'].some((n) => !!j.dependencies?.[n] || !!j.devDependencies?.[n])
  } catch {
    return false
  }
}

/** Fundstelle eines Remotion-Projekts: relativer Ordner, aus dem Arbeitsordner oder aus einem lokalen Branch. */
export interface Fund {
  rel: string
  quelle: 'ordner' | 'branch'
  branch?: string
  zeit?: number
}

/** Remotion-Projekte im Arbeitsordner (ohne Abhängigkeiten, höchstens TIEFE Ebenen). rel mit „/“. */
export function findeImOrdner(wurzel: string): Fund[] {
  const out: Fund[] = []
  const gehe = (dir: string, tiefe: number): void => {
    const pkg = join(dir, 'package.json')
    if (dir !== wurzel && existsSync(pkg)) {
      try {
        if (istRemotion(readFileSync(pkg, 'utf8'))) {
          out.push({ rel: relative(wurzel, dir).split(sep).join('/'), quelle: 'ordner' })
          return
        }
      } catch {
        // Unlesbar: weiter suchen.
      }
    }
    if (tiefe >= TIEFE) return
    let eintraege: import('node:fs').Dirent[] = []
    try {
      eintraege = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of eintraege) if (e.isDirectory() && !e.isSymbolicLink() && !SUCHE_NICHT.has(e.name) && !e.name.startsWith('.')) gehe(join(dir, e.name), tiefe + 1)
  }
  gehe(wurzel, 0)
  return out
}

/** Remotion-Projekte auf lokalen Branches baxos/… (dort liegt Arbeit, die nie zusammengeführt wurde). */
export async function findeInBranches(repo: string, git: Git): Promise<Fund[]> {
  const refs = await git(['for-each-ref', '--format=%(refname:short)%09%(committerdate:unix)', 'refs/heads/baxos/'], repo)
  if (refs.code !== 0) return []
  const out: Fund[] = []
  for (const zeile of refs.stdout.split('\n').filter(Boolean)) {
    const [branch, zeit] = zeile.split('\t')
    const dateien = await git(['ls-tree', '-r', '--name-only', `refs/heads/${branch}`], repo)
    if (dateien.code !== 0) continue
    const pakete = dateien.stdout.split('\n').filter((f) => /(^|\/)package\.json$/.test(f) && f.includes('/') && !f.split('/').some((t) => NIE.has(t)))
    for (const f of pakete) {
      if (f.split('/').length - 1 > TIEFE) continue
      const inhalt = await git(['show', `refs/heads/${branch}:${f}`], repo)
      if (inhalt.code === 0 && istRemotion(inhalt.stdout)) out.push({ rel: dirname(f), quelle: 'branch', branch, zeit: Number(zeit) || 0 })
    }
  }
  return out
}

/** Je Ordner eine Quelle: der Arbeitsordner geht vor (aktuellster Stand, auch nicht Committetes), sonst der jüngste Branch. */
export function waehle(funde: Fund[]): Fund[] {
  const je = new Map<string, Fund>()
  for (const f of funde) {
    const da = je.get(f.rel)
    if (!da || (da.quelle === 'branch' && (f.quelle === 'ordner' || (f.zeit ?? 0) > (da.zeit ?? 0)))) je.set(f.rel, f)
  }
  // Verschachtelte Funde fallen weg, der äußere Ordner bringt sie mit.
  const alle = [...je.values()]
  return alle.filter((f) => !alle.some((g) => g !== f && f.rel.startsWith(`${g.rel}/`))).sort((a, b) => a.rel.localeCompare(b.rel))
}

/** Kopiert einen Fund in die Ablage. Steht dort schon etwas unter dem Namen, bleibt es (kein Überschreiben). */
export async function kopiere(f: Fund, quelle: string, ziel: string, git: Git, bytes: GitBytes): Promise<'kopiert' | 'schon da'> {
  const nach = join(ziel, ...f.rel.split('/'))
  if (existsSync(nach)) return 'schon da'
  if (f.quelle === 'ordner') {
    const von = join(quelle, ...f.rel.split('/'))
    // Nur innerhalb des Funds filtern: der Pfad davor (etwa C:\Users\…\build\…) zählt nicht.
    cpSync(von, nach, { recursive: true, filter: (src) => !relative(von, src).split(/[\\/]/).some((t) => NIE.has(t)) })
    return 'kopiert'
  }
  const liste = await git(['ls-tree', '-r', '--name-only', `refs/heads/${f.branch}`, '--', f.rel], quelle)
  for (const datei of liste.stdout.split('\n').filter(Boolean)) {
    if (datei.split('/').some((t) => NIE.has(t))) continue
    const b = await bytes(['show', `refs/heads/${f.branch}:${datei}`], quelle)
    if (!b) continue
    const pfad = join(ziel, ...datei.split('/'))
    mkdirSync(dirname(pfad), { recursive: true })
    writeFileSync(pfad, b)
  }
  return 'kopiert'
}

const IDENT = ['-c', 'user.name=BaxOS', '-c', 'user.email=baxos@localhost']
const GITIGNORE = ['# Ablage von BaxOS: Abhängigkeiten und Renders kommen nicht ins Git.', 'node_modules/', 'out/', '.cache/', '.remotion/', 'dist/', ''].join('\n')

/** Legt die Ablage an (Ordner, lokales Git auf main, .gitignore, erster Commit). Mehrfach aufrufbar. */
export async function ablageAnlegen(dir: string, team: TeamId, git: Git): Promise<void> {
  mkdirSync(dir, { recursive: true })
  if (!existsSync(join(dir, '.git'))) {
    const init = await git(['init', '-q'], dir)
    if (init.code !== 0) throw new Error(`Die Ablage ließ sich nicht anlegen: ${init.stderr.trim().slice(0, 200)}`)
    await git(['symbolic-ref', 'HEAD', 'refs/heads/main'], dir)
  }
  if (!existsSync(join(dir, '.gitignore'))) writeFileSync(join(dir, '.gitignore'), GITIGNORE)
  if (!existsSync(join(dir, 'README.md'))) writeFileSync(join(dir, 'README.md'), `# Ablage ${team}\n\nArbeitsordner des ${team === 'content' ? 'Content' : team}-Teams in BaxOS. Lokal, ohne GitHub. Ergebnisse stehen als Karten im Board.\n`)
  if ((await git(['rev-parse', '--verify', '--quiet', 'HEAD'], dir)).code !== 0) {
    await git(['add', '-A'], dir)
    await git([...IDENT, 'commit', '-q', '-m', 'Ablage angelegt'], dir)
  }
}

export interface Umzug {
  projekt: Project
  /** Lesbare Zeilen: was woher übernommen wurde. */
  uebernommen: string[]
}

/**
 * Richtet die Ablage eines Teams ein und übernimmt dessen Remotion-Projekte aus dem bisherigen Projekt (Arbeitsordner
 * und lokale Branches baxos/…). Am alten Ort ändert sich nichts. Gibt das neue Projekt zurück; Einstellungen schreibt
 * der Aufrufer (Team umhängen).
 */
export async function ablageEinrichten(o: { root: string; team: TeamId; alt?: Project | null; id: string; git?: Git; bytes?: GitBytes }): Promise<Umzug> {
  const git = o.git ?? gitText
  const bytes = o.bytes ?? gitBytes
  const dir = ablagePfad(o.root, o.team)
  await ablageAnlegen(dir, o.team, git)
  const uebernommen: string[] = []
  if (o.alt && existsSync(o.alt.path)) {
    const funde = waehle([...findeImOrdner(o.alt.path), ...(await findeInBranches(o.alt.path, git))])
    for (const f of funde) {
      const r = await kopiere(f, o.alt.path, dir, git, bytes)
      const woher = f.quelle === 'ordner' ? `aus dem Arbeitsordner von ${o.alt.name}` : `aus ${o.alt.name}, Branch ${f.branch}`
      uebernommen.push(r === 'kopiert' ? `${f.rel} (${woher})` : `${f.rel} war schon in der Ablage`)
    }
    if (uebernommen.length) {
      await git(['add', '-A'], dir)
      await git([...IDENT, 'commit', '-q', '-m', `Übernommen aus ${o.alt.name}: ${funde.map((f) => f.rel).join(', ')}`], dir)
    }
  }
  const projekt: Project = { id: o.id, name: `${o.team === 'content' ? 'Content' : o.team}-Ablage`, path: dir, teams: [o.team], defaultBranch: 'main', ablage: true }
  return { projekt, uebernommen }
}
