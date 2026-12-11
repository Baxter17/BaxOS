import { fold } from './relevance'

/*
 * Stand-Datei je Chat (README.md im Gedächtnis-Ordner unter chats/<ordner>/). Reine Funktionen, ohne Datei und
 * ohne Modell: Aufbau, Auslesen (nachsichtig, auch von Hand geändert), Aktualisieren nach einer Aufgabe,
 * Kürzen für den Plan und Verdichten ohne Verlust (Altes wandert in die Verlaufsdatei daneben).
 *
 * BaxOS schreibt nur seine eigenen Abschnitte. „Notizen von dir“ und unbekannte Abschnitte bleiben unberührt.
 * Ob Thomas einen Abschnitt von BaxOS geändert hat, erkennt die Ablage über einen Fingerabdruck der zuletzt
 * geschriebenen Fassung (handover.ts). Dann gilt seine Fassung als Grundlage, nicht die alte von BaxOS.
 */

export type StandKey = 'worum' | 'arbeitsweise' | 'stand' | 'entscheidungen' | 'offen' | 'zuletzt' | 'notizen'

export const STAND_SECTIONS: { key: StandKey; title: string }[] = [
  { key: 'worum', title: 'Worum es geht' },
  { key: 'arbeitsweise', title: 'So arbeiten wir' },
  { key: 'stand', title: 'Stand' },
  { key: 'entscheidungen', title: 'Entscheidungen' },
  { key: 'offen', title: 'Offen' },
  { key: 'zuletzt', title: 'Zuletzt' },
  { key: 'notizen', title: 'Notizen von dir' }
]

/** Abschnitte, die BaxOS schreibt. „Notizen von dir“ gehört Thomas. */
export const OWN_KEYS: StandKey[] = ['worum', 'arbeitsweise', 'stand', 'entscheidungen', 'offen', 'zuletzt']

/** Ab dieser Länge der ganzen Datei wird verdichtet (Zeichen). */
export const STAND_MAX_CHARS = 6000
/** So viel der Stand-Datei bekommt Fable beim Planen (Zeichen). */
export const STAND_PLAN_CHARS = 2500
/** So viel bekommt der Ausführer („So arbeiten wir“ und „Offen“). */
export const STAND_EXEC_CHARS = 1200
/** So viele Zeilen behält „Zuletzt“, ältere wandern in den Verlauf. */
export const ZULETZT_MAX = 8
/** Ab so vielen Punkten in „So arbeiten wir“ oder „Entscheidungen“ bittet BaxOS den Konsolidierer ums Verdichten. */
export const CONDENSE_ITEMS = 12
/** Beim Kürzen ohne Modell bleiben mindestens so viele Punkte je Abschnitt stehen. */
const KEEP_ON_TRIM: Partial<Record<StandKey, number>> = { zuletzt: 3, entscheidungen: 5, stand: 6 }

export interface StandBlock {
  /** Überschrift, wie sie in der Datei steht. */
  heading: string
  /** Bekannter Abschnitt oder null (von Thomas hinzugefügt, bleibt unverändert). */
  key: StandKey | null
  body: string
}

export interface StandDoc {
  /** Frontmatter als geordnete Liste. Unbekannte Felder bleiben erhalten. */
  front: [string, string][]
  title: string
  /** Text zwischen Titel und erstem Abschnitt. */
  preamble: string
  blocks: StandBlock[]
}

export interface StandMeta {
  team: string
  chatId: string
  title: string
  date: string
  /** Pfad der Todo-Datei im Gedächtnis ohne .md, für den Verweis. */
  todoLink?: string
}

const keyOf = (heading: string): StandKey | null => {
  const h = fold(heading).replace(/[^a-z ]/g, '').trim()
  if (h.startsWith('notizen')) return 'notizen'
  for (const s of STAND_SECTIONS) if (h === fold(s.title)) return s.key
  if (h === 'worum') return 'worum'
  if (h.startsWith('so arbeiten')) return 'arbeitsweise'
  if (h.startsWith('aktueller stand')) return 'stand'
  return null
}

/** Liest Frontmatter und Abschnitte. Nachsichtig: fehlende Abschnitte, andere Reihenfolge, eigene Überschriften. */
export function parseStand(text: string): StandDoc {
  const src = (text ?? '').replace(/\r\n/g, '\n')
  const front: [string, string][] = []
  let rest = src
  const m = /^---\n([\s\S]*?)\n---\n?/.exec(src)
  if (m) {
    rest = src.slice(m[0].length)
    for (const line of m[1].split('\n')) {
      const i = line.indexOf(':')
      if (i > 0) front.push([line.slice(0, i).trim(), line.slice(i + 1).trim()])
    }
  }
  let title = ''
  const pre: string[] = []
  const blocks: StandBlock[] = []
  let cur: StandBlock | null = null
  let fence = false
  for (const line of rest.split('\n')) {
    if (/^\s*```/.test(line)) fence = !fence
    const h1 = !fence && /^#\s+(.+)$/.exec(line)
    const h2 = !fence && /^##\s+(.+?)\s*#*\s*$/.exec(line)
    if (h1 && !title && !cur) {
      title = h1[1].trim()
      continue
    }
    if (h2) {
      cur = { heading: h2[1].trim(), key: keyOf(h2[1]), body: '' }
      blocks.push(cur)
      continue
    }
    if (cur) cur.body += `${line}\n`
    else pre.push(line)
  }
  for (const b of blocks) b.body = b.body.replace(/^\n+|\s+$/g, '')
  return { front, title, preamble: pre.join('\n').trim(), blocks }
}

export const section = (doc: StandDoc, key: StandKey): string => doc.blocks.find((b) => b.key === key)?.body ?? ''

/** Setzt einen Abschnitt. Fehlt er, kommt er an seine Stelle in der festen Reihenfolge. */
export function setSection(doc: StandDoc, key: StandKey, body: string): StandDoc {
  const blocks = doc.blocks.map((b) => ({ ...b }))
  const i = blocks.findIndex((b) => b.key === key)
  if (i >= 0) blocks[i].body = body.trim()
  else {
    // Vor dem ersten bekannten Abschnitt, der in der festen Reihenfolge später kommt, sonst ans Ende.
    const rank = (k: StandKey | null): number => (k ? STAND_SECTIONS.findIndex((s) => s.key === k) : -1)
    const order = rank(key)
    const later = blocks.findIndex((b) => rank(b.key) > order)
    blocks.splice(later >= 0 ? later : blocks.length, 0, { heading: STAND_SECTIONS[order].title, key, body: body.trim() })
  }
  return { ...doc, blocks }
}

/** Punkte eines Abschnitts: Stichpunkte, Nummern oder Zeilen. Kommentare und Leerzeilen fallen weg. */
export function items(body: string): string[] {
  return body
    .split('\n')
    .map((l) => l.replace(/^\s*(?:[-*+•]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/, '').trim())
    .filter((l) => l && !/^<!--.*-->$/.test(l) && !/^_.*_$/.test(l))
}

export const bullets = (list: string[]): string => list.map((x) => `- ${x}`).join('\n')

const norm = (s: string): string => fold(s).replace(/\[\[([^\]|]+)\|?([^\]]*)\]\]/g, '$2').replace(/[^a-z0-9]+/g, ' ').trim()

/**
 * STAND AKTUELL: Punkte, die eine neuere Entscheidung überholt hat, fallen weg (sie wandern in den Verlauf).
 * Ein Punkt zählt als gemeint, wenn er gleich ist oder den genannten Text enthält (Datum davor egal).
 */
export function ohneUeberholte(list: string[], ueberholt: string[]): { bleibt: string[]; weg: string[] } {
  const ziele = ueberholt.map((u) => norm(u.replace(/^\s*\d{4}-\d{2}-\d{2}:\s*/, ''))).filter((u) => u.length >= 8)
  if (!ziele.length) return { bleibt: list, weg: [] }
  const bleibt: string[] = []
  const weg: string[] = []
  for (const x of list) {
    const k = norm(x.replace(/^\s*\d{4}-\d{2}-\d{2}:\s*/, ''))
    if (ziele.some((z) => k === z || (z.length >= 12 && k.includes(z)))) weg.push(x)
    else bleibt.push(x)
  }
  return { bleibt, weg }
}

/** Wechselt Thomas eine frühere Entscheidung (andere Stimme, doch nicht, stattdessen …), lohnt der Gedächtnis-Pfleger. */
export const WENDE = /\b(doch|stattdessen|statt|lieber|nicht mehr|umstellen|umgestellt|zurückstellen|wechsel\w*|ersetz\w*|ander(e|en|er|es)|neue (stimme|version|fassung))\b/i

/** Vereinigung ohne Doppelte (Groß- und Kleinschreibung, Satzzeichen egal), Reihenfolge des ersten Auftretens. */
export function mergeItems(a: string[], b: string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const x of [...a, ...b]) {
    const k = norm(x)
    if (!k || seen.has(k)) continue
    seen.add(k)
    out.push(x)
  }
  return out
}

/** Fingerabdruck eines Abschnitts, unempfindlich gegen Leerraum am Rand und Zeilenenden. */
export function fingerprint(body: string): string {
  const s = body.replace(/\r\n/g, '\n').replace(/[ \t]+$/gm, '').trim()
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(36)
}

const yaml = (v: string): string => (/^[\w .,äöüÄÖÜß-]*$/.test(v) && !/^\s|\s$/.test(v) ? v : JSON.stringify(v))

/** Setzt die Felder von BaxOS im Frontmatter, andere bleiben in ihrer Reihenfolge. */
function withFront(doc: StandDoc, meta: StandMeta, type: string): [string, string][] {
  const own: [string, string][] = [
    ['type', type],
    ['team', meta.team || 'shared'],
    ['chat', meta.chatId],
    ['title', yaml(`${type === 'stand' ? 'Stand' : 'Todos'}: ${meta.title}`)],
    ['updated', meta.date]
  ]
  const keys = new Set(own.map(([k]) => k))
  return [...own, ...doc.front.filter(([k]) => !keys.has(k))]
}

/** Neue, leere Stand-Datei. Jeder Abschnitt ist da, „Notizen von dir“ wartet auf Thomas. */
export function emptyStand(meta: StandMeta): StandDoc {
  return {
    front: [],
    title: meta.title,
    preamble: '',
    blocks: STAND_SECTIONS.map((s) => ({ heading: s.title, key: s.key, body: '' }))
  }
}

/** Schreibt die Datei. Frontmatter und Titel kommen aus meta, die Abschnitte aus doc. */
export function serializeStand(doc: StandDoc, meta: StandMeta): string {
  const front = withFront(doc, meta, 'stand')
  const preamble = meta.todoLink ? doc.preamble.replace(/^Todos: .*$/m, '').trim() : doc.preamble
  const lines = [
    '---',
    ...front.map(([k, v]) => `${k}: ${v}`),
    '---',
    `# ${meta.title}`,
    '',
    ...(meta.todoLink ? [`Todos: [[${meta.todoLink}|Todos dieses Chats]]`, ''] : []),
    ...(preamble ? [preamble, ''] : [])
  ]
  for (const b of doc.blocks) lines.push(`## ${b.heading}`, '', ...(b.body ? [b.body, ''] : []))
  return `${lines.join('\n').replace(/\n+$/, '')}\n`
}

// ── Aktualisieren nach einer Aufgabe, ohne Modell ───────────────────────────

export interface StandUpdate {
  /** JJJJ-MM-TT */
  date: string
  /** Text der Aufgabe von Thomas (ohne angehängte Abschnitte). */
  task: string
  status: 'freigegeben' | 'eskaliert' | 'fehler'
  /** „Erledigt“ aus der Schlussform des Ausführers. */
  done: string[]
  /** Was offen ist (openItems der Aufgabe). */
  open: string[]
  /** Titel der entstandenen Artifacts und Bilder. */
  outputs: string[]
  /** Namen der benutzten Skills und Bausteine. */
  skills: string[]
  /** Sitzungsnotiz der Aufgabe, für den Verweis in „Zuletzt“. */
  noteId?: string
  /** Übergaben dieses Chats an andere, die noch nicht erledigt sind, als fertige Zeilen. */
  handoffs: string[]
  /** Vom Konsolidierer, wenn er ohnehin lief. */
  arbeitsweise?: string[]
  entscheidungen?: string[]
  /** Vom Konsolidierer: Punkte aus „So arbeiten wir“ und „Entscheidungen“, die diese Aufgabe überholt hat. */
  ueberholt?: string[]
  /** Vom Konsolidierer verdichtete, vollständige Fassungen. Die alten wandern in den Verlauf. */
  condensed?: { arbeitsweise?: string[]; entscheidungen?: string[] }
}

export interface StandResult {
  doc: StandDoc
  /** Was in den Verlauf wandert, je Abschnitt. Nichts geht verloren. */
  moved: { key: StandKey; items: string[] }[]
}

const STATUS_WORD: Record<StandUpdate['status'], string> = { freigegeben: 'erledigt', eskaliert: 'wartet auf dich', fehler: 'mit Fehler beendet' }

/** Erster Satz oder Anfang eines Textes, einzeilig. */
export function shortText(text: string, max = 120): string {
  const line = (text ?? '').replace(/\s+/g, ' ').trim()
  const first = /^(.+?[.!?])(\s|$)/.exec(line)?.[1] ?? line
  const t = first.length <= max ? first : `${first.slice(0, max - 1).replace(/\s+\S*$/, '')}…`
  return t
}

const SKILL_LINE = /^(benutzte\s+)?skills( und bausteine)?\s*:/i

/**
 * Neue Fassung der Abschnitte von BaxOS nach einer Aufgabe. edited: Abschnitte, die Thomas seit dem letzten
 * Schreiben geändert hat. Dort ist seine Fassung die Grundlage: es kommt nur hinzu, nichts wird ersetzt.
 */
export function applyTask(doc0: StandDoc, u: StandUpdate, edited: Set<StandKey>): StandResult {
  let doc = doc0
  const moved: StandResult['moved'] = []
  const move = (key: StandKey, list: string[]): void => {
    if (list.length) moved.push({ key, items: list })
  }

  if (!items(section(doc, 'worum')).length && u.task.trim()) doc = setSection(doc, 'worum', shortText(u.task, 200))

  // So arbeiten wir: Regeln von Thomas aus dem Konsolidierer, dazu benutzte Skills in einer Zeile.
  let weise = items(section(doc, 'arbeitsweise'))
  if (u.condensed?.arbeitsweise?.length && !edited.has('arbeitsweise')) {
    move('arbeitsweise', weise)
    weise = u.condensed.arbeitsweise
  }
  if (u.ueberholt?.length && !edited.has('arbeitsweise')) {
    const r = ohneUeberholte(weise, u.ueberholt)
    move('arbeitsweise', r.weg)
    weise = r.bleibt
  }
  weise = mergeItems(weise, u.arbeitsweise ?? [])
  if (u.skills.length) {
    const i = weise.findIndex((x) => SKILL_LINE.test(x))
    const had = i >= 0 ? weise[i].replace(SKILL_LINE, '').split(',').map((s) => s.trim()).filter(Boolean) : []
    const line = `Skills und Bausteine: ${mergeItems(had, u.skills).join(', ')}`
    if (i >= 0) weise[i] = line
    else weise.push(line)
  }
  doc = setSection(doc, 'arbeitsweise', bullets(weise))

  // Stand: was die letzte Aufgabe erreicht hat. Von Hand geändert: neue Punkte oben, seine bleiben.
  const head = `${STATUS_WORD[u.status][0].toUpperCase()}${STATUS_WORD[u.status].slice(1)} am ${u.date}: ${shortText(u.task, 100)}`
  const fresh = [head, ...u.done, ...u.outputs.map((o) => `Entstanden: ${o}`)]
  doc = setSection(doc, 'stand', bullets(edited.has('stand') ? mergeItems(fresh, items(section(doc, 'stand'))) : mergeItems(fresh, [])))

  // Entscheidungen: kommen dazu. Weg fällt nur, was verdichtet oder ausdrücklich überholt ist; das Alte liegt dann im Verlauf.
  let dec = items(section(doc, 'entscheidungen'))
  if (u.condensed?.entscheidungen?.length && !edited.has('entscheidungen')) {
    move('entscheidungen', dec)
    dec = u.condensed.entscheidungen
  }
  if (u.ueberholt?.length && !edited.has('entscheidungen')) {
    const r = ohneUeberholte(dec, u.ueberholt)
    move('entscheidungen', r.weg)
    dec = r.bleibt
  }
  dec = mergeItems(dec, (u.entscheidungen ?? []).map((d) => `${u.date}: ${d}`))
  doc = setSection(doc, 'entscheidungen', bullets(dec))

  // Offen: aus der Aufgabe und den offenen Übergaben. Von Hand geändert: seine Punkte bleiben dabei.
  const nowOpen = mergeItems(u.open, u.handoffs)
  const prevOpen = items(section(doc, 'offen')).filter((x) => !/^Übergabe an /.test(x))
  doc = setSection(doc, 'offen', bullets(edited.has('offen') ? mergeItems(nowOpen, prevOpen) : nowOpen))

  // Zuletzt: neue Zeile oben, ältere als ZULETZT_MAX wandern in den Verlauf.
  const line = `${u.date} · ${shortText(u.task, 90)} · ${STATUS_WORD[u.status]}${u.noteId ? ` · [[${u.noteId}]]` : ''}`
  const last = [line, ...items(section(doc, 'zuletzt'))]
  move('zuletzt', last.slice(ZULETZT_MAX))
  doc = setSection(doc, 'zuletzt', bullets(last.slice(0, ZULETZT_MAX)))
  return { doc, moved }
}

/** Nur die offenen Übergaben in „Offen“ neu setzen (eine Übergabe wurde erledigt). Andere Punkte bleiben. */
export function setHandoffs(doc: StandDoc, handoffs: string[]): StandDoc {
  const rest = items(section(doc, 'offen')).filter((x) => !/^Übergabe an /.test(x))
  return setSection(doc, 'offen', bullets(mergeItems(rest, handoffs)))
}

/** Eine Zeile in „Zuletzt“ voranstellen (Rückmeldung eines anderen Chats). */
export function addRecent(doc: StandDoc, line: string): StandResult {
  const last = [line, ...items(section(doc, 'zuletzt'))]
  return { doc: setSection(doc, 'zuletzt', bullets(last.slice(0, ZULETZT_MAX))), moved: last.length > ZULETZT_MAX ? [{ key: 'zuletzt', items: last.slice(ZULETZT_MAX) }] : [] }
}

/** Soll der Konsolidierer verdichten? Lange Datei oder viele Punkte. */
export function needsCondense(text: string, doc: StandDoc): boolean {
  return text.length > STAND_MAX_CHARS * 0.8 || items(section(doc, 'arbeitsweise')).length > CONDENSE_ITEMS || items(section(doc, 'entscheidungen')).length > CONDENSE_ITEMS
}

/**
 * Kürzen ohne Modell, wenn die Datei zu lang ist: die ältesten Punkte aus Zuletzt, Entscheidungen und Stand
 * wandern in den Verlauf, bis sie passt oder je Abschnitt nur noch das Minimum steht. „So arbeiten wir“,
 * „Worum es geht“, „Notizen von dir“ und eigene Abschnitte von Thomas werden nie gekürzt.
 */
export function trimStand(doc0: StandDoc, meta: StandMeta, max = STAND_MAX_CHARS): StandResult {
  let doc = doc0
  const moved: StandResult['moved'] = []
  const order: StandKey[] = ['zuletzt', 'entscheidungen', 'stand']
  for (const key of order) {
    const list = items(section(doc, key))
    const keep = KEEP_ON_TRIM[key] ?? 3
    const out: string[] = []
    while (serializeStand(doc, meta).length > max && list.length > keep) {
      // Zuletzt und Stand: das Neueste steht oben, also hinten kürzen. Entscheidungen: das Älteste steht oben.
      const gone = key === 'entscheidungen' ? list.shift()! : list.pop()!
      out.push(gone)
      doc = setSection(doc, key, bullets(list))
    }
    if (out.length) moved.push({ key, items: key === 'entscheidungen' ? out : out.reverse() })
  }
  return { doc, moved }
}

/** Abschnitt im Verlauf: Datum, je Abschnitt die gewanderten Punkte. */
export function historyEntry(date: string, moved: StandResult['moved']): string {
  const title = (k: StandKey): string => STAND_SECTIONS.find((s) => s.key === k)?.title ?? k
  return [`## ${date}`, '', ...moved.flatMap((m) => [`### ${title(m.key)}`, '', bullets(m.items), ''])].join('\n')
}

/** Kopf einer neuen Verlaufsdatei. */
export function historyHead(meta: StandMeta, folderLink: string): string {
  return `---\ntype: stand-verlauf\nteam: ${meta.team || 'shared'}\nchat: ${meta.chatId}\ntitle: ${yaml(`Verlauf: ${meta.title}`)}\narchived: true\n---\n# Verlauf: ${meta.title}\n\nÄltere Punkte aus [[${folderLink}|dem Stand]]. Nichts davon ist gelöscht.\n\n`
}

// ── Kürzen für Plan und Ausführung ──────────────────────────────────────────

/** Reihenfolge für den Plan: das Wichtigste zuerst, „Zuletzt“ am Ende. */
const PLAN_ORDER: StandKey[] = ['worum', 'arbeitsweise', 'offen', 'stand', 'entscheidungen', 'notizen', 'zuletzt']

function cut(doc: StandDoc, keys: StandKey[], max: number): string {
  const out: string[] = []
  let used = 0
  for (const key of keys) {
    const body = section(doc, key).replace(/<!--[\s\S]*?-->/g, '').trim()
    if (!body) continue
    const title = STAND_SECTIONS.find((s) => s.key === key)!.title
    const headLen = title.length + 5
    if (used + headLen + 20 > max) break
    const lines: string[] = []
    let len = used + headLen
    for (const l of body.split('\n')) {
      if (len + l.length + 1 > max) {
        lines.push('[gekürzt]')
        break
      }
      lines.push(l)
      len += l.length + 1
    }
    out.push(`### ${title}\n${lines.join('\n')}`)
    used = len
    if (lines[lines.length - 1] === '[gekürzt]') break
  }
  return out.join('\n')
}

/** Stand-Datei für den Plan, gekürzt auf max Zeichen, wichtigste Abschnitte zuerst. Leer, wenn nichts drinsteht. */
export function standForPlan(doc: StandDoc, max = STAND_PLAN_CHARS): string {
  return cut(doc, PLAN_ORDER, max)
}

/** Für den Ausführer: „So arbeiten wir“ und „Offen“. */
export function standForExecutor(doc: StandDoc, max = STAND_EXEC_CHARS): string {
  return cut(doc, ['arbeitsweise', 'offen'], max)
}

/** Kurzform für die rechte Leiste. */
export function standSummary(doc: StandDoc, max = 4): { stand: string[]; offen: string[]; more: number } {
  const stand = items(section(doc, 'stand'))
  const offen = items(section(doc, 'offen'))
  const clean = (s: string): string => s.replace(/\[\[([^\]|]+)\|?([^\]]*)\]\]/g, (_m, a: string, b: string) => b || a)
  return { stand: stand.slice(0, max).map(clean), offen: offen.slice(0, max).map(clean), more: Math.max(0, stand.length - max) + Math.max(0, offen.length - max) }
}

/** Gültiger Abschnitt (für Eingaben aus dem Fenster). */
export const isStandKey = (v: unknown): v is StandKey => typeof v === 'string' && STAND_SECTIONS.some((s) => s.key === v)
