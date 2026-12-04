import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { SKRIPT_FORMAT_NAME, SKRIPT_FORMATE, type SkriptFormat, type VideoSkript } from '../shared/uiTypes'
import { isObject, readJson, writeJson } from './store'

/*
 * VIDEO-EDITOR: Ablage „Skripte“, getrennt vom Referenz-Board. Das Content-Team legt hier Reel-Skripte ab
 * (Werkzeug skript_speichern), der Editor wählt daraus. Eine Datei je Skript unter root/video/skripte/<id>.json.
 * VORGABEN: auch Beiträge, Karussells und Storys liegen hier, mit Format. Vorher gab es nur Reels, und ein Plan mit
 * „abwechselnd Reels und Beiträge“ wurde zu lauter Reels.
 */

const formatOf = (v: unknown): SkriptFormat | undefined => (typeof v === 'string' && (SKRIPT_FORMATE as string[]).includes(v) ? (v as SkriptFormat) : undefined)

export const MAX_SKRIPTE = 300
const MAX_TEXT = 4000
const ID = /^[a-z0-9]{6,24}$/

const clean = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/\r\n/g, '\n').trim().slice(0, max) : '')

export class VideoScripts {
  private readonly dir: string

  constructor(root: string) {
    this.dir = join(root, 'video', 'skripte')
  }

  private file(id: string): string {
    return join(this.dir, `${id}.json`)
  }

  private read(id: string): VideoSkript | null {
    if (!ID.test(id) || !existsSync(this.file(id))) return null
    const v = readJson<Record<string, unknown>>(this.file(id), {}, { valid: isObject })
    if (typeof v.text !== 'string' || typeof v.titel !== 'string') return null
    return {
      id,
      titel: v.titel,
      text: v.text,
      von: typeof v.von === 'string' ? v.von : 'du',
      notiz: typeof v.notiz === 'string' && v.notiz ? v.notiz : undefined,
      ...(formatOf(v.format) && v.format !== 'reel' ? { format: formatOf(v.format) } : {}),
      erstellt: typeof v.erstellt === 'number' ? v.erstellt : 0,
      geaendert: typeof v.geaendert === 'number' ? v.geaendert : 0
    }
  }

  /** Neueste zuerst. */
  list(): VideoSkript[] {
    if (!existsSync(this.dir)) return []
    return readdirSync(this.dir)
      .filter((f) => f.endsWith('.json'))
      .map((f) => this.read(f.slice(0, -5)))
      .filter((x): x is VideoSkript => !!x)
      .sort((a, b) => b.geaendert - a.geaendert)
  }

  get(id: string): VideoSkript | null {
    return this.read(id)
  }

  /** Neu anlegen (ohne id) oder ändern. Gibt das Skript oder einen Fehlersatz zurück. */
  save(input: { id?: string; titel?: unknown; text?: unknown; notiz?: unknown; format?: unknown }, von: string, now = Date.now()): VideoSkript | string {
    const text = clean(input.text, MAX_TEXT)
    if (!text) return 'Das Skript ist leer. Schreib eine Zeile pro Szene.'
    const titel = clean(input.titel, 80).replace(/\s+/g, ' ') || text.split('\n')[0].slice(0, 60)
    const notiz = clean(input.notiz, 500)
    const old = input.id ? this.read(input.id) : null
    if (input.id && !old) return `Das Skript ${input.id} gibt es nicht.`
    if (!old && this.list().length >= MAX_SKRIPTE) return `Es liegen schon ${MAX_SKRIPTE} Skripte ab. Lösch alte im Reiter „Skripte“.`
    const id = old?.id ?? `${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`.slice(0, 24)
    // Ohne Angabe bleibt das Format eines vorhandenen Skripts erhalten; neue ohne Angabe sind Reels.
    const format = input.format === undefined ? old?.format : formatOf(input.format)
    if (input.format !== undefined && !format) return 'Unbekanntes Format. Erlaubt: reel, beitrag, karussell, story.'
    const s: VideoSkript = { id, titel, text, von: old?.von ?? von, ...(notiz ? { notiz } : old?.notiz && input.notiz === undefined ? { notiz: old.notiz } : {}), ...(format && format !== 'reel' ? { format } : {}), erstellt: old?.erstellt ?? now, geaendert: now }
    mkdirSync(this.dir, { recursive: true })
    writeJson(this.file(id), s)
    return s
  }

  remove(id: string): boolean {
    if (!this.read(id)) return false
    rmSync(this.file(id), { force: true })
    return true
  }

  /** Antwort für das Werkzeug skript_liste. */
  listText(): string {
    const l = this.list()
    if (!l.length) return 'Noch keine Skripte im Reiter „Skripte“.'
    return l
      .slice(0, 40)
      .map((s) => `- ${s.id}: ${s.titel} (${SKRIPT_FORMAT_NAME[s.format ?? 'reel']}, ${s.text.split('\n').filter((z) => z.trim()).length} Zeilen, von ${s.von})`)
      .join('\n')
  }
}
