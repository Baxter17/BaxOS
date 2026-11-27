import { existsSync, lstatSync, mkdirSync, realpathSync } from 'node:fs'
import { copyFile } from 'node:fs/promises'
import { dirname, extname, join, relative } from 'node:path'
import type { Card } from '../shared/types'
import { musikErlaubt, musikZiel } from './openverse'

/*
 * Werkzeug clip_holen: kopiert eine Video-Karte aus dem Board (zum Beispiel einen 3D-Clip aus Blender) in den
 * Ordner eines Remotion-Projekts im Arbeitsordner der Aufgabe. Gleiche Pfadregeln wie musik_holen: nur im
 * Arbeitsordner, nie in .git oder node_modules, keine Verknüpfungen nach außen.
 */

const ENDUNGEN = new Set(['.mp4', '.webm', '.mov'])
const NAME = /^[a-z0-9-]{1,40}$/i
const ORT_FEHLER = 'ordner muss im Arbeitsordner liegen, nicht in .git oder node_modules.'

export interface ClipHolenDeps {
  /** Arbeitsordner der Aufgabe (undefined = keiner). */
  workspace: string | undefined
  card: (id: string) => Card | null | undefined
  assetPath: (asset: string) => string
}

/** Name ohne Endung: die Angabe, sonst aus dem Kartentitel, sonst „clip“. */
function clipName(p: Record<string, unknown>, karte: Card): string {
  if (typeof p.name === 'string' && NAME.test(p.name.trim())) return p.name.trim()
  const aus = karte.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '')
  return aus || 'clip'
}

export async function clipHolen(d: ClipHolenDeps, p: Record<string, unknown>): Promise<string> {
  const ws = d.workspace
  if (!ws || !existsSync(ws)) return 'Clips ins Projekt holen geht nur in einer Aufgabe mit Projekt (Arbeitsordner).'
  const id = typeof p.karte === 'string' ? p.karte.trim() : ''
  if (!id) return 'karte fehlt: die ID der Video-Karte.'
  if (p.name !== undefined && !(typeof p.name === 'string' && NAME.test(p.name.trim()))) return 'name darf nur Buchstaben, Ziffern und Bindestriche enthalten (höchstens 40 Zeichen), ohne Endung.'
  const karte = d.card(id)
  if (!karte) return `Die Karte ${id} gibt es nicht. Such sie mit board_search.`
  if (karte.kind !== 'video' || !karte.asset) return `Die Karte ${id} ist kein Video mit Datei. Gib die ID einer Video-Karte an.`
  const endung = extname(karte.asset).toLowerCase()
  if (!ENDUNGEN.has(endung)) return `Die Karte ${id} hat kein MP4, WebM oder MOV.`
  const quelle = d.assetPath(karte.asset)
  if (!existsSync(quelle)) return `Die Datei der Karte ${id} fehlt im Board.`
  const name = clipName(p, karte)
  let root: string
  try {
    root = realpathSync(ws)
  } catch {
    return 'Clips ins Projekt holen geht nur in einer Aufgabe mit Projekt (Arbeitsordner).'
  }
  const ziel = musikZiel(root, p.ordner)
  if (typeof ziel !== 'string') return ziel.fehler
  try {
    // Verknüpfungen nach außen oder in .git/node_modules: der nächste vorhandene Ordner muss echt im Arbeitsordner liegen.
    let basis = ziel
    while (!existsSync(basis) && dirname(basis) !== basis) basis = dirname(basis)
    if (!musikErlaubt(root, realpathSync(basis))) return ORT_FEHLER
    mkdirSync(ziel, { recursive: true })
    const echt = realpathSync(ziel)
    if (!musikErlaubt(root, echt)) return ORT_FEHLER
    const datei = join(echt, `${name}${endung}`)
    // Eine vorhandene Datei muss eine echte Datei sein, keine Verknüpfung auf etwas außerhalb.
    let vorhanden = true
    try {
      lstatSync(datei)
    } catch {
      vorhanden = false
    }
    if (vorhanden && !lstatSync(datei).isFile()) return `${relative(root, datei)} ist keine normale Datei. Wähl einen anderen name.`
    // Clips können Hunderte MB groß sein: nicht im Haupt-Thread blockierend kopieren.
    await copyFile(quelle, datei)
    const rel = relative(root, datei).split('\\').join('/')
    // staticFile liest relativ zu public: liegt die Datei unter public/, gehört nur der Rest in den Aufruf.
    const m = /(?:^|\/)public\/(.+)$/.exec(rel)
    const sf = m ? m[1] : `${name}${endung}`
    const webm = endung === '.webm'
    return [
      `Abgelegt: ${rel}.`,
      `In Remotion: <OffthreadVideo src={staticFile('${sf}')} />${webm ? ', bei WebM mit durchsichtigem Hintergrund: <OffthreadVideo transparent src={staticFile(\'' + sf + '\')} />' : ''}, wenn die Datei im public-Ordner liegt.`
    ].join('\n')
  } catch (err) {
    return `Nicht abgelegt: ${err instanceof Error ? err.message : String(err)}`
  }
}
