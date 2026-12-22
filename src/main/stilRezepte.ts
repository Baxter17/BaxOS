import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Block, Card } from '../shared/types'

/*
 * Stil-Rezepte fürs 3D-Team (resources/blender/stile/stile.json, dieselbe Datei liest Blender). Beim ersten Start legt
 * BaxOS je Rezept einen Entwurf unter Bausteine ab, mit dem Bild der gemeinsamen Testszene. Thomas gibt ihn frei oder
 * verwirft ihn; was er verworfen hat, kommt nicht wieder.
 */

export interface StilRezept {
  titel: string
  wofuer: string
  licht: string
  material: string
  kamera: string
  bewegung: string
  verbote: string[]
}

export function stilRezepte(dir: string): Record<string, StilRezept> {
  return JSON.parse(readFileSync(join(dir, 'stile.json'), 'utf8')) as Record<string, StilRezept>
}

/** Aufruf im Skript, an dem BaxOS erkennt, zu welchem Rezept ein Baustein gehört. */
export const stilAufruf = (name: string): string => `baxos.stil('${name}'`

export function stilBeschreibung(name: string, r: StilRezept): string {
  return [`Bauwerte: ${stilAufruf(name)}) am Anfang des Skripts, die festen Werte setzt BaxOS.`, `Licht: ${r.licht}`, `Material: ${r.material}`, `Kamera: ${r.kamera}`, `Bewegung: ${r.bewegung}`, `Verboten: ${r.verbote.join(', ')}.`].join('\n')
}

/** Hat Thomas einen Stil-Baustein mit diesem Rezept bestätigt? */
export function stilFrei(blocks: Block[], name: string): boolean {
  return blocks.some((b) => b.kind === 'stil' && !b.draft && `${b.usage}\n${b.details}`.includes(stilAufruf(name)))
}

export interface StilBoard {
  addFile(name: string, data: Buffer, source: Card['source'], opts: { title: string; note: string; category: 'Motion'; tags: string[]; team: '3d'; only: 'image' }): Card | string
  saveBlock(input: Partial<Block>): Block | string
}

/** Entwürfe der Rezepte ablegen, je Rezept einmal (merkt sich das in marke). Gibt die Namen der neuen zurück. */
export function stileVorschlagen(dir: string, marke: string, board: StilBoard): string[] {
  let schon: string[] = []
  try {
    const x: unknown = JSON.parse(readFileSync(marke, 'utf8'))
    if (Array.isArray(x)) schon = x.filter((s): s is string => typeof s === 'string')
  } catch {
    // erster Start
  }
  const neu: string[] = []
  for (const [name, r] of Object.entries(stilRezepte(dir))) {
    const bild = join(dir, `${name}.jpg`)
    if (schon.includes(name) || !existsSync(bild)) continue
    const karte = board.addFile(`stil-${name}.jpg`, readFileSync(bild), 'generiert', { title: `Testszene: ${r.titel}`, note: 'Dieselbe Szene für jeden Stil: Mietshaus in einer Regennacht. So sieht dieser Stil aus.', category: 'Motion', tags: ['3d', 'stil', 'testszene'], team: '3d', only: 'image' })
    if (typeof karte === 'string') continue
    const b = board.saveBlock({ name: r.titel, kind: 'stil', purpose: r.wofuer, usage: `Im 3D-Brief unter Stil „${r.titel}“ nennen. Das 3D-Team baut dann mit ${stilAufruf(name)}).`, details: stilBeschreibung(name, r), cards: [karte.id], teams: 'alle', standard: false, draft: true })
    if (typeof b === 'string') continue
    neu.push(name)
  }
  if (neu.length) writeFileSync(marke, JSON.stringify([...schon, ...neu]), 'utf8')
  return neu
}
