import { existsSync, lstatSync, mkdirSync, realpathSync } from 'node:fs'
import { copyFile } from 'node:fs/promises'
import { dirname, extname, join, relative } from 'node:path'
import type { Card } from '../shared/types'
import { clipInfoAus, sekText, type ClipInfo } from '../shared/clipInfo'
import { SAFE_ZONE } from '../shared/videoBewertung'
import { musikErlaubt, musikZiel } from './openverse'
import { ffmpegInfo } from './video'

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
  /** ffmpeg zum Messen von Länge, Größe, fps und Alpha. Fehlt es: Hinweise ohne Messwerte. */
  ffmpeg?: () => string | null
}

/**
 * Hinweise für den Einbau in Remotion: Messwerte, eine fertige Sequence mit OffthreadVideo, Schleife oder Halten,
 * wenn die Szene länger ist, und die Platzierung in der sicheren Zone.
 */
export function clipEinbau(sf: string, info: ClipInfo | null, webm: boolean): string[] {
  // Durchsichtig nur, wenn gemessen; ohne Messung gilt WebM (aus Blender) als durchsichtig.
  const alpha = info ? info.alpha : webm
  const fps = info?.fps ?? null
  const frames30 = info?.dauer ? Math.round(info.dauer * 30) : null
  // Sichere Zone von Instagram bei 1080×1920 (60–850 × 260–1440).
  const z = { x0: SAFE_ZONE.links, x1: SAFE_ZONE.breite - SAFE_ZONE.rechts, y0: SAFE_ZONE.oben, y1: SAFE_ZONE.hoehe - SAFE_ZONE.unten }
  const zeilen: string[] = []
  if (info) {
    const teile = [
      info.dauer !== null ? `${sekText(info.dauer)} s${frames30 !== null ? ` (${frames30} Frames bei 30 fps)` : ''}` : 'Länge unbekannt',
      info.breite && info.hoehe ? `${info.breite}×${info.hoehe}` : null,
      fps ? `${Math.round(fps * 100) / 100} fps` : null,
      alpha ? 'mit durchsichtigem Hintergrund (Alpha)' : 'ohne Alpha (fester Hintergrund)'
    ].filter(Boolean)
    zeilen.push(`Clip: ${teile.join(', ')}.`)
  }
  const n = frames30 ?? 90
  // Hochformat-Clip (9:16) ist schon für das ganze Bild gerahmt; andere Formate in die sichere Zone setzen.
  const hoch = info?.breite && info.hoehe ? Math.abs(info.breite / info.hoehe - 9 / 16) < 0.02 : false
  const fuellen = `style={{ width: '100%', height: '100%', objectFit: '${hoch ? 'cover' : 'contain'}' }}`
  const video = `<OffthreadVideo ${alpha ? 'transparent ' : ''}src={staticFile('${sf}')} ${fuellen} />`
  const box = hoch ? '<AbsoluteFill>' : `<AbsoluteFill style={{ top: ${z.y0}, left: ${z.x0}, width: ${z.x1 - z.x0}, height: ${z.y1 - z.y0} }}>`
  zeilen.push(
    `In Remotion (Datei im public-Ordner, Komposition mit 30 fps; bei anderer fps durationInFrames = Sekunden × fps):`,
    `<Sequence from={<Startframe der Szene>} durationInFrames={${n}}>`,
    `  ${box}${video}</AbsoluteFill>`,
    `</Sequence>`,
    `Ist die Szene länger als der Clip: für Drehungen und Kreisläufe <Loop durationInFrames={${n}}> um das Video legen; sonst das letzte Bild halten (danach eine zweite Sequence ab Start + ${n} mit <Freeze frame={${Math.max(0, n - 1)}}> um dasselbe Video). Nie die Figur mitten in der Szene verschwinden oder einfrieren lassen, ohne dass es gewollt ist. Kürzer: endAt={…} am Video.`,
    `Platzierung: Das Motiv soll gut 60–75 % der Bildhöhe füllen und in der sicheren Zone liegen (bei 1080×1920: x ${z.x0}–${z.x1}, y ${z.y0}–${z.y1}); Text darüber oder darunter, nicht auf dem Motiv.${alpha ? ' Mit Alpha liegt die Figur über deinem Hintergrund, ohne schwarzen Kasten.' : ' Ohne Alpha bringt der Clip seinen eigenen Hintergrund mit: als ganzes Bild oder in einem Rahmen zeigen, nicht als freie Figur über Motion-Design.'}`
  )
  return zeilen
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
    let info: ClipInfo | null = null
    try {
      const ff = d.ffmpeg?.()
      info = ff ? clipInfoAus(await ffmpegInfo(ff, datei)) : null
    } catch {
      info = null
    }
    return [`Abgelegt: ${rel}.`, ...clipEinbau(sf, info, webm)].join('\n')
  } catch (err) {
    return `Nicht abgelegt: ${err instanceof Error ? err.message : String(err)}`
  }
}
