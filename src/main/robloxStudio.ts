import { lstatSync, readdirSync, statSync, type Stats } from 'node:fs'
import { join } from 'node:path'
import type { StudioAntwort } from '../shared/types'

/*
 * „In Roblox Studio öffnen“: die gebaute Spieldatei aus dem Arbeitsordner des Chats. Sie liegt in bau/ und nicht auf
 * GitHub, das Team baut sie (Weg in der CLAUDE.md des Spiels). BaxOS baut nicht selbst: Ein neuer Bau überschreibt,
 * was Thomas in Studio von Hand gespeichert hat.
 */

/** Reihenfolge der Ordner: bau/ zuerst, sonst direkt im Projekt. */
const ORTE = ['bau', '.']
/** Daraus entsteht die Spieldatei. */
const QUELLEN = ['src', 'vorlagen', 'default.project.json']

const datei = (p: string): Stats | null => {
  try {
    // lstat: Verknüpfungen zählen nicht, sonst ginge eine Datei außerhalb des Projekts auf.
    const s = lstatSync(p)
    return s.isFile() ? s : null
  } catch {
    return null
  }
}

/** Die neueste Spieldatei. roh.rbxl ist nur ein Zwischenschritt des Baus. */
export function spielDatei(dir: string): { pfad: string; zeit: number } | null {
  for (const ort of ORTE) {
    let namen: string[] = []
    try {
      namen = readdirSync(join(dir, ort))
    } catch {
      continue
    }
    const treffer = namen
      .filter((n) => /\.rbxlx?$/i.test(n) && !/^roh\./i.test(n))
      .flatMap((n) => {
        const pfad = join(dir, ort, n)
        const s = datei(pfad)
        return s && s.size > 0 ? [{ pfad, zeit: s.mtimeMs }] : []
      })
      .sort((a, b) => b.zeit - a.zeit)
    if (treffer[0]) return treffer[0]
  }
  return null
}

/** Letzte Änderung am Code des Spiels. Ordner zählen mit, damit gelöschte Dateien auffallen. */
export function codeZeit(dir: string): number {
  const zeit = (p: string): number => {
    try {
      const s = lstatSync(p)
      if (s.isSymbolicLink()) return 0
      return s.isDirectory() ? readdirSync(p).reduce((m, n) => Math.max(m, zeit(join(p, n))), s.mtimeMs) : s.mtimeMs
    } catch {
      return 0
    }
  }
  return Math.max(...QUELLEN.map((q) => zeit(join(dir, q))))
}

const uhr = (ms: number): string => new Date(ms).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })

/**
 * Öffnet die Spieldatei mit dem Programm, das Windows oder macOS dafür kennt (Roblox Studio trägt sich dort ein).
 * trotzdem = auch öffnen, wenn der Code neuer ist als die Datei.
 */
export async function oeffneInStudio(dir: string | null, trotzdem: boolean, oeffnen: (pfad: string) => Promise<string>): Promise<StudioAntwort> {
  if (!dir) return { art: 'fehler', text: 'Das Roblox-Projekt ist auf diesem Rechner nicht verbunden.' }
  try {
    if (!statSync(dir).isDirectory()) throw new Error()
  } catch {
    return { art: 'fehler', text: 'Der Arbeitsordner dieses Chats ist nicht mehr da.' }
  }
  const spiel = spielDatei(dir)
  if (!spiel) return { art: 'fehlt', text: 'In diesem Ordner gibt es noch keine Spieldatei. Das Team muss sie erst bauen.' }
  if (!trotzdem && codeZeit(dir) > spiel.zeit) return { art: 'alt', text: `Die Spieldatei ist vom ${uhr(spiel.zeit)}, der Code wurde danach geändert.` }
  const err = await oeffnen(spiel.pfad)
  if (err) return { art: 'fehler', text: 'Roblox Studio ließ sich nicht öffnen. Ist es installiert und für .rbxl-Dateien eingestellt?' }
  return { art: 'offen', text: `Roblox Studio wird geöffnet, Spielstand vom ${uhr(spiel.zeit)}. Dort oben auf „Play“ klicken oder F5 drücken.` }
}
