import { join } from 'node:path'
import { readJson, writeJson } from './store'

/*
 * QUELLEN: Behauptet ein Video eine Tatsache („ab 2027 gilt …“), steht sie im Video-Brief unter FAKTEN (F1, F2 …).
 * Marketing belegt jede mit quellen_belegen, während Content baut: Adresse und wörtliches Zitat. BaxOS lädt die Seite
 * und prüft, ob das Zitat dort steht. Der Kritiker gibt ein Video erst frei, wenn jeder Fakt bestätigt ist.
 */

export type QuellenStatus = 'bestaetigt' | 'zitat_fehlt' | 'nicht_erreichbar' | 'nicht_pruefbar' | 'ungueltig'

export interface QuelleEintrag {
  /** F1, F2 … wie im Brief. */
  fakt: string
  /** Die Aussage, wie sie im Video steht. */
  aussage: string
  url: string
  /** Wörtlich von der Seite. */
  zitat: string
  herausgeber?: string
  status: QuellenStatus
  /** Ein Satz, warum der Status so ist. */
  grund: string
  geprueft: string
}

export interface Fakt {
  id: string
  aussage: string
}

const MAX_SEITE = 3 * 1024 * 1024
const ZEIT_MS = 20_000
export const STATUS_TEXT: Record<QuellenStatus, string> = {
  bestaetigt: 'bestätigt',
  zitat_fehlt: 'Zitat nicht auf der Seite gefunden',
  nicht_erreichbar: 'Seite nicht erreichbar',
  nicht_pruefbar: 'nicht automatisch prüfbar',
  ungueltig: 'ungültig'
}

/** Fakten aus dem Abschnitt FAKTEN des Briefs: „F1: …“. „keine“ oder ohne Abschnitt: keine Fakten. */
export function faktenAusBrief(text: string): Fakt[] {
  const zeilen = text.replace(/\r\n/g, '\n').split('\n')
  const start = zeilen.findIndex((z) => /^\s*#*\s*FAKTEN\b/.test(z))
  if (start < 0) return []
  const out: Fakt[] = []
  for (const z of zeilen.slice(start + 1)) {
    // Nächste Überschrift in Versalien (PRÜFEN, ABGABE …) beendet den Abschnitt.
    if (/^\s*#*\s*[A-ZÄÖÜ][A-ZÄÖÜ ,&()/-]{3,}\s*$/.test(z)) break
    const m = /^\s*[-*•]?\s*(F\d{1,2})\s*[:·–-]\s*(.+?)\s*$/.exec(z)
    if (m && !out.some((f) => f.id === m[1])) out.push({ id: m[1], aussage: m[2].slice(0, 400) })
  }
  return out.slice(0, 12)
}

/** Nur öffentliche https-Seiten: keine IP-Adressen, kein localhost, keine internen Namen. */
export function quelleErlaubt(url: string): string {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return 'Das ist keine gültige Adresse.'
  }
  if (u.protocol !== 'https:') return 'Nur https-Adressen.'
  if (u.username || u.password) return 'Adressen mit Zugangsdaten sind nicht erlaubt.'
  const host = u.hostname.toLowerCase()
  if (!host.includes('.') || /^[\d.]+$/.test(host) || host.includes(':') || host.startsWith('[')) return 'Nur Seiten mit Domainnamen, keine IP-Adressen.'
  if (/(^|\.)(localhost|local|internal|intranet|lan|home|corp)$/.test(host)) return 'Interne Adressen sind nicht erlaubt.'
  return ''
}

/** Text so angleichen, dass Anführungszeichen, Striche, Leerraum und Silbentrennung keinen Unterschied machen. */
export function angleichen(t: string): string {
  return t
    .replace(/­/g, '')
    .replace(/[„“”"«»‚‘’']/g, '"')
    .replace(/[‐‑‒–—−]/g, '-')
    .replace(/&nbsp;| | /g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', auml: 'ä', ouml: 'ö', uuml: 'ü', Auml: 'Ä', Ouml: 'Ö', Uuml: 'Ü', szlig: 'ß', sect: '§', euro: '€', ndash: '–', mdash: '—', bdquo: '„', ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’', shy: '­' }

/** Sichtbarer Text einer HTML-Seite (ohne Skripte, Stile und Tags). */
export function seitenText(html: string): string {
  return html
    .replace(/<(script|style|noscript|template)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<br\s*\/?>|<\/(p|div|li|h\d|td|tr|section|article)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#(\d{1,6});/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]{1,6});/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]{2,8});/gi, (m, n: string) => ENTITIES[n] ?? m)
}

/** Zeichensatz aus Content-Type oder meta-Angabe, sonst UTF-8. */
function zeichensatz(typ: string, kopf: Buffer): string {
  const m = /charset=["']?([\w-]+)/i.exec(typ) ?? /<meta[^>]+charset=["']?([\w-]+)/i.exec(kopf.toString('latin1'))
  return (m?.[1] ?? 'utf-8').toLowerCase()
}

export type QuellenFetch = (url: string, init?: { signal?: AbortSignal; headers?: Record<string, string> }) => Promise<{ ok: boolean; status: number; headers: { get(name: string): string | null }; arrayBuffer(): Promise<ArrayBuffer> }>

/** Lädt die Seite und prüft, ob das Zitat wörtlich darauf steht. */
export async function pruefeQuelle(fetch: QuellenFetch, e: Omit<QuelleEintrag, 'status' | 'grund' | 'geprueft'>, now = new Date()): Promise<QuelleEintrag> {
  const fertig = (status: QuellenStatus, grund: string): QuelleEintrag => ({ ...e, status, grund, geprueft: now.toISOString() })
  const falsch = quelleErlaubt(e.url)
  if (falsch) return fertig('ungueltig', falsch)
  const zitat = angleichen(e.zitat)
  if (zitat.length < 15) return fertig('ungueltig', 'Das Zitat ist zu kurz. Nimm einen ganzen Satz wörtlich von der Seite (mindestens 15 Zeichen).')
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), ZEIT_MS)
  try {
    const res = await fetch(e.url, { signal: ctrl.signal, headers: { Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5' } })
    if (!res.ok) return fertig('nicht_erreichbar', `Die Seite antwortet mit ${res.status}.`)
    const typ = res.headers.get('content-type') ?? ''
    const len = Number(res.headers.get('content-length') ?? 0)
    if (len > MAX_SEITE) return fertig('nicht_pruefbar', 'Die Seite ist größer als 3 MB.')
    if (/pdf|octet-stream|image|video|audio/i.test(typ)) return fertig('nicht_pruefbar', 'PDFs und Dateien kann BaxOS nicht prüfen. Nimm eine HTML-Seite mit demselben Inhalt, etwa gesetze-im-internet.de oder die Seite des Ministeriums.')
    const buf = Buffer.from(await res.arrayBuffer())
    if (buf.length > MAX_SEITE) return fertig('nicht_pruefbar', 'Die Seite ist größer als 3 MB.')
    let roh: string
    try {
      roh = new TextDecoder(zeichensatz(typ, buf.subarray(0, 4096))).decode(buf)
    } catch {
      roh = buf.toString('utf8')
    }
    const seite = angleichen(/html|xml/i.test(typ) || /<html|<body/i.test(roh.slice(0, 2000)) ? seitenText(roh) : roh)
    return seite.includes(zitat) ? fertig('bestaetigt', 'Das Zitat steht wörtlich auf der Seite.') : fertig('zitat_fehlt', 'Das Zitat steht so nicht auf der Seite. Kopier den Satz genau, wie er dort steht.')
  } catch (err) {
    return fertig('nicht_erreichbar', ctrl.signal.aborted ? 'Die Seite hat nicht innerhalb von 20 Sekunden geantwortet.' : `Die Seite ließ sich nicht laden (${err instanceof Error ? err.message.slice(0, 120) : 'Fehler'}).`)
  } finally {
    clearTimeout(timer)
  }
}

/** Fakten ohne bestätigte Quelle, als harte Grenze für den Kritiker. */
export function quellenGrenzen(fakten: Fakt[], eintraege: QuelleEintrag[]): string[] {
  return fakten
    .filter((f) => !eintraege.some((q) => q.fakt === f.id && q.status === 'bestaetigt'))
    .map((f) => {
      const q = eintraege.find((x) => x.fakt === f.id)
      return `Fakt ${f.id} („${f.aussage.slice(0, 80)}“) hat ${q ? `keine bestätigte Quelle (${STATUS_TEXT[q.status]})` : 'noch keine Quelle'}. Das belegt Marketing mit quellen_belegen. Content ändert dafür nichts am Video, außer Marketing streicht den Fakt.`
    })
}

/** Abschnitt für den Kritiker: Fakten mit Beleg. Seitentext kommt nicht hinein, nur das geprüfte Zitat. */
export function quellenPrompt(fakten: Fakt[], eintraege: QuelleEintrag[], material: (t: string, max: number) => string): string {
  if (!fakten.length) return ''
  return [
    'Fakten des Briefs und ihre Belege (von BaxOS geprüft: steht das Zitat wörtlich auf der Seite):',
    '<quellen>',
    ...fakten.map((f) => {
      const q = eintraege.find((x) => x.fakt === f.id)
      return `${f.id}: ${material(f.aussage, 300)}\n   ${q ? `${STATUS_TEXT[q.status]} · ${material(q.url, 200)} · Zitat: „${material(q.zitat, 400)}“` : 'noch ohne Quelle'}`
    }),
    '</quellen>'
  ].join('\n')
}

/** Übersicht als Markdown für die Quellen-Karte im Board. */
export function quellenMarkdown(briefTitel: string, fakten: Fakt[], eintraege: QuelleEintrag[]): string {
  const ids = [...new Set([...fakten.map((f) => f.id), ...eintraege.map((q) => q.fakt)])]
  return [
    `# Quellen: ${briefTitel}`,
    '',
    'Jede Tatsache im Video braucht eine geprüfte Quelle. BaxOS hat die Seite geladen und das Zitat darauf gesucht.',
    '',
    ...ids.map((id) => {
      const f = fakten.find((x) => x.id === id)
      const q = eintraege.find((x) => x.fakt === id)
      return [
        `## ${id}: ${f?.aussage ?? q?.aussage ?? ''}`,
        q ? `- Status: **${STATUS_TEXT[q.status]}** (${q.grund})` : '- Status: **noch ohne Quelle**',
        q ? `- Quelle: ${q.herausgeber ? `${q.herausgeber}, ` : ''}${q.url}` : '',
        q ? `- Zitat: „${q.zitat}“` : '',
        q ? `- Geprüft: ${q.geprueft.slice(0, 10)}` : ''
      ]
        .filter(Boolean)
        .join('\n')
    })
  ].join('\n')
}

/** Ablage je Brief: geprüfte Quellen und die Karte der Übersicht. */
export class QuellenStore {
  private file: string
  private data: Record<string, { eintraege: QuelleEintrag[]; karte?: string }>
  constructor(root: string) {
    this.file = join(root, 'quellen.json')
    this.data = readJson<Record<string, { eintraege: QuelleEintrag[]; karte?: string }>>(this.file, {}, { valid: (v): v is Record<string, { eintraege: QuelleEintrag[]; karte?: string }> => !!v && typeof v === 'object' && !Array.isArray(v) })
  }
  get(brief: string): { eintraege: QuelleEintrag[]; karte?: string } {
    const d = this.data[brief]
    return { eintraege: Array.isArray(d?.eintraege) ? d.eintraege : [], ...(d?.karte ? { karte: d.karte } : {}) }
  }
  /** Neue Prüfungen ersetzen ältere desselben Fakts. */
  set(brief: string, neu: QuelleEintrag[], karte?: string): QuelleEintrag[] {
    const alt = this.get(brief)
    const eintraege = [...alt.eintraege.filter((q) => !neu.some((n) => n.fakt === q.fakt)), ...neu].sort((a, b) => a.fakt.localeCompare(b.fakt, 'de', { numeric: true }))
    this.data[brief] = { eintraege, ...((karte ?? alt.karte) ? { karte: karte ?? alt.karte } : {}) }
    writeJson(this.file, this.data)
    return eintraege
  }
}
