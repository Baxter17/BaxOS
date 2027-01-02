import type { AgentRole, Task, TaskAgent } from './types'
import { fold } from './relevance'

/*
 * Daten für die rechte Leiste im Chat, ohne Modellaufruf: was gemacht wurde, was offen ist, welche Skills und
 * Verbindungen benutzt wurden und welche Agenten des Teams gearbeitet haben. Reine Funktionen, getestet.
 */

// ── Benutzte Skills und Verbindungen ───────────────────────────────────────

/** Liest der Agent eine SKILL.md, ist der Skill benutzt. Gibt „team/slug“ zurück oder null. */
export function skillRead(tool: string, input: unknown): string | null {
  if (tool !== 'Read' || !input || typeof input !== 'object') return null
  const path = (input as { file_path?: unknown }).file_path
  if (typeof path !== 'string') return null
  const m = /(?:^|[\\/])skills[\\/]([a-z]+)[\\/]([a-z0-9-]+)[\\/]SKILL\.md$/i.exec(path)
  return m ? `${m[1].toLowerCase()}/${m[2].toLowerCase()}` : null
}

/** Text eines Werkzeugergebnisses (Zeichenkette oder Liste von Textblöcken). */
export const toolText = (c: unknown): string =>
  typeof c === 'string' ? c : Array.isArray(c) ? c.map((x) => (x && typeof x === 'object' && typeof (x as { text?: unknown }).text === 'string' ? (x as { text: string }).text : '')).join('\n') : ''

/** Pfade von .md-Dateien in einer Ausgabe von Grep oder Glob (auch „pfad:zeile:treffer“). */
export const mdPaths = (text: string): string[] => [...new Set([...text.matchAll(/(?:^|[\s"'(])((?:[A-Za-z]:)?[^\s"':()]*\.md)(?=$|[\s:"')])/gm)].map((m) => m[1]))].slice(0, 200)

/** Verständliche Namen bekannter Verbindungen (ID in den Einstellungen). */
const KNOWN: Record<string, string> = { 'meta-ads': 'Meta Ads', lexware: 'Lexware', github: 'GitHub', chrome: 'Browser' }

/**
 * Verständlicher Name der Verbindung hinter einem Werkzeug, oder null, wenn es keine ist (Lesen, Schreiben,
 * Befehle, Rückfragen). Unbekannte Dienste heißen wie in den Verbindungen eingestellt, sonst wie ihr Server.
 */
export function connectionName(tool: string, connectors: { id: string; label: string }[] = []): string | null {
  if (tool === 'WebFetch' || tool === 'WebSearch') return 'Web'
  if (!tool.startsWith('mcp__')) return null
  const [, server = '', ...rest] = tool.split('__')
  const name = rest.join('__')
  if (/chrome|browser/i.test(server)) return 'Browser'
  if (server === 'baxos') {
    if (name.startsWith('calendar_')) return 'Kalender'
    if (name.startsWith('board_') || name.startsWith('artifact_')) return 'Board'
    if (name.startsWith('image_')) return 'Bilder'
    return null
  }
  return KNOWN[server] ?? connectors.find((c) => c.id === server)?.label ?? server
}

/** Benutzte Verbindungen einer Liste von Werkzeugnamen, jede einmal, in der Reihenfolge des ersten Aufrufs. */
export function connectionNames(tools: string[], connectors: { id: string; label: string }[] = []): string[] {
  const out: string[] = []
  for (const t of tools) {
    const n = connectionName(t, connectors)
    if (n && !out.includes(n)) out.push(n)
  }
  return out
}

/** Name einer eingestellten Verbindung für die Leiste (dieselben Namen wie bei benutzten Verbindungen). */
export const connectorName = (id: string, label: string): string => KNOWN[id] ?? label

/**
 * Verbindungen, die eine Aufgabe dem Text nach braucht. Bewusst eng: nur ausdrücklich genannte Dienste,
 * damit „fehlt“ nicht bei jeder Erwähnung eines Wortes erscheint.
 */
export function neededConnections(text: string): string[] {
  const t = fold(text)
  const out: string[] = []
  if (/\b(termin|termine|kalender|kalendereintrag)\b/.test(t)) out.push('Kalender')
  if (/\b(instagram|tiktok|youtube|chatgpt|gemini|im browser|in chrome)\b/.test(t)) out.push('Browser')
  if (/\b(meta ads|facebook ads|ads manager|werbeanzeigenmanager)\b/.test(t)) out.push('Meta Ads')
  if (/\blexware\b/.test(t)) out.push('Lexware')
  if (/\b(github issue|github issues|issues auf github)\b/.test(t)) out.push('GitHub')
  return out
}

// ── Was gemacht wurde, was offen ist ────────────────────────────────────────

/** Feste, knappe Form am Ende jeder Antwort des Ausführers (im festen Systemprompt, der Cache bleibt). */
export const SUMMARY_RULE =
  '- Beende jede Antwort mit zwei kurzen Abschnitten, genau so überschrieben: „Erledigt:“ mit einem bis fünf Stichpunkten, was du gemacht hast, und „Offen:“ mit Stichpunkten, was fehlt oder Thomas noch tun muss, oder „Offen: nichts“.'

// Überschrift „Erledigt“ oder „Offen“: mit Doppelpunkt, als Markdown-Überschrift oder fett allein auf der Zeile.
const HEAD = /^\s*(#{1,4}\s*)?(\*\*|__)?\s*(erledigt|gemacht|noch offen|offen|fehlt)\s*(?:\*\*|__)?\s*(:)?\s*(?:\*\*|__)?\s*(.*)$/i
function heading(line: string): { kind: 'done' | 'open'; rest: string } | null {
  const h = HEAD.exec(line)
  if (!h) return null
  const [, hash, bold, word, colon, rest = ''] = h
  if (!colon && !(hash && !rest.trim()) && !(bold && !rest.trim())) return null
  return { kind: /erledigt|gemacht/i.test(word) ? 'done' : 'open', rest }
}
const BULLET = /^\s*(?:[-*•]|\d+[.)])\s+(.*)$/
const NOTHING = /^(nichts|keine?s?|nichts offen|alles erledigt|-|–|—)\.?$/i
const MAX_POINTS = 5
const MAX_LEN = 160

const clean = (s: string): string => {
  const t = s.replace(/\*\*|__|`/g, '').replace(/\[\[([^\]|]+)(\|[^\]]+)?\]\]/g, '$1').replace(/\s+/g, ' ').trim()
  return t.length > MAX_LEN ? `${t.slice(0, MAX_LEN - 1).trimEnd()}…` : t
}

export interface Summary {
  done: string[]
  open: string[]
  /** true = die Antwort hatte die feste Form, false = erste Sätze als Ersatz. */
  formatted: boolean
}

/**
 * Liest „Erledigt:“ und „Offen:“ aus der Schlussantwort, nachsichtig: Überschrift mit oder ohne #, fett oder
 * nicht, Stichpunkte mit -, *, • oder Nummer. Fehlt die Form, stehen die ersten Sätze unter „Erledigt“.
 */
export function parseSummary(text: string): Summary {
  const done: string[] = []
  const open: string[] = []
  let section: 'done' | 'open' | null = null
  let found = false
  let blankAfterContent = false
  for (const line of (text ?? '').split(/\r?\n/)) {
    const h = heading(line)
    if (h) {
      found = true
      section = h.kind
      blankAfterContent = false
      const rest = clean(h.rest)
      if (rest && !NOTHING.test(rest)) (section === 'done' ? done : open).push(rest)
      continue
    }
    if (!section) continue
    if (!line.trim()) {
      blankAfterContent = (section === 'done' ? done : open).length > 0 || blankAfterContent
      continue
    }
    const b = BULLET.exec(line)
    // Fließtext nach einer Leerzeile gehört nicht mehr zum Abschnitt.
    if (!b && blankAfterContent) {
      section = null
      continue
    }
    const item = clean(b ? b[1] : line)
    if (item && !NOTHING.test(item)) (section === 'done' ? done : open).push(item)
  }
  if (found && (done.length || open.length || /offen/i.test(text))) return { done: done.slice(0, MAX_POINTS), open: open.slice(0, MAX_POINTS), formatted: true }
  return { done: firstSentences(text), open: [], formatted: false }
}

/**
 * Trennt die Schlussform „Erledigt/Offen“ vom eigentlichen Ergebnis. Der Verlauf zeigt das Ergebnis und klappt
 * die Schlussform ein, weil sie schon in der Leiste steht. Besteht die Antwort nur aus der Schlussform, bleibt sie ganz.
 */
export function splitSummary(text: string): { main: string; summary: string } {
  const lines = (text ?? '').split(/\r?\n/)
  const i = lines.findIndex((l) => heading(l) !== null)
  if (i < 0) return { main: text ?? '', summary: '' }
  const main = lines.slice(0, i).join('\n').trim()
  if (!main) return { main: text ?? '', summary: '' }
  return { main, summary: lines.slice(i).join('\n').trim() }
}

/** Die ersten Sätze einer Antwort ohne Überschriften, Codeblöcke und Aufzählungszeichen. */
export function firstSentences(text: string, max = 2): string[] {
  const plain = (text ?? '')
    .replace(/```[\s\S]*?```/g, ' ')
    .split(/\r?\n/)
    .filter((l) => !/^\s*#/.test(l))
    .map((l) => l.replace(BULLET, '$1'))
    .join(' ')
  const sentences = clean(plain.replace(/\s+/g, ' '))
    .split(/(?<=[.!?])\s+(?=[A-ZÄÖÜ0-9„])/)
    .map((s) => s.trim())
    .filter(Boolean)
  return sentences.slice(0, max).map(clean)
}

export type OpenSource = 'ausfuehrung' | 'pruefung' | 'kritik' | 'rueckfrage' | 'verbindung' | 'wartet'

export interface OpenItem {
  text: string
  source: OpenSource
}

/**
 * Was fehlt: offene Punkte aus der Antwort, nicht erfüllte Prüfpunkte, nicht behobene Kritik (wichtig und
 * mittel), offene Rückfragen und Pausen, fehlende Verbindungen. Jeder Punkt einmal.
 */
export function openItems(task: Task): OpenItem[] {
  const out: OpenItem[] = []
  const seen = new Set<string>()
  const add = (text: string, source: OpenSource): void => {
    const t = clean(text)
    const key = t.toLowerCase()
    if (!t || seen.has(key)) return
    seen.add(key)
    out.push({ text: t, source })
  }
  if (task.plan?.rueckfrage && (task.status === 'wartet' || task.status === 'planung')) add(task.plan.rueckfrage, 'rueckfrage')
  if (task.paused) add(task.paused.reason, 'wartet')
  // ANHALTEN: angehalten, wartet auf „Fortsetzen“.
  if (task.status === 'angehalten') add('Angehalten. „Fortsetzen“ macht dort weiter.', 'wartet')
  if (task.result) for (const o of parseSummary(task.result).open) add(o, 'ausfuehrung')
  // Mängel aus Prüfung und Kritik nur, solange die Aufgabe auf dich wartet. Nach Freigabe oder Verwerfen
  // sind sie erledigt und stehen nicht mehr unter „Offen“ (sonst sammeln sich alte Punkte früherer Versuche).
  const pending = task.status === 'eskaliert' || task.status === 'wartet'
  if (pending) {
    const fromCritic = new Set((task.critiques ?? []).flatMap((c) => c.punkte.map((p) => clean(p.befund).toLowerCase())))
    if (task.verdict && !task.verdict.pass) for (const v of task.verdict.verletzt) add(v, fromCritic.has(clean(v).toLowerCase()) ? 'kritik' : 'pruefung')
    for (const c of task.critiques ?? []) for (const p of c.punkte) if (p.schwere === 'hoch') add(p.befund, 'kritik')
  }
  // Was die Aufgabe am Ende doch benutzt hat, fehlt nicht.
  for (const m of task.missing ?? []) if (!task.connections?.includes(m)) add(`Verbindung fehlt: ${m}`, 'verbindung')
  return out.slice(0, 5)
}

// ── Agenten des Teams ───────────────────────────────────────────────────────

export type AgentViewState = 'arbeitet' | 'fertig' | 'fehler' | 'kommt noch' | 'nicht gebraucht' | 'wartet auf dich'

export interface AgentView {
  key: string
  role: AgentRole
  label: string
  /** Blickwinkel bei Kritik. */
  angle?: string
  model?: string
  state: AgentViewState
  runs: number
  /** Anteil an den Kosten der Aufgabe in Prozent, gerundet. */
  share: number
  /** TEMPO: Summe der abgeschlossenen Läufe in Millisekunden. */
  ms?: number
  /** TEMPO: Start des laufenden Laufs (ISO), nur solange der Agent wirklich arbeitet. */
  seit?: string
}

const ROLE_LABEL: Record<AgentRole, string> = { plan: 'Plan', ausfuehrung: 'Ausführung', pruefung: 'Prüfung', kritik: 'Kritik', gedaechtnis: 'Gedächtnis' }
const ORDER: AgentRole[] = ['plan', 'ausfuehrung', 'pruefung', 'kritik', 'gedaechtnis']
const RUNNING = new Set<Task['status']>(['planung', 'ausfuehrung', 'pruefung', 'nachbessern'])

/** Modelle je Rolle, wie unter „Rollen und Modelle“ eingestellt. */
export interface ModelsByRole {
  orchestrator: string
  executorDefault: string
  executorHeavy?: string
  analyzer: string
  critic?: string
}

/** Agenten in Ruhe (ohne Aufgabe): Plan, Ausführung, Prüfung, Kritik mit ihren eingestellten Modellen. */
export function restingAgents(models: ModelsByRole | null): AgentView[] {
  const m: Partial<Record<AgentRole, string | undefined>> = { plan: models?.orchestrator, ausfuehrung: models?.executorDefault, pruefung: models?.analyzer, kritik: models?.critic ?? models?.executorDefault }
  return (['plan', 'ausfuehrung', 'pruefung', 'kritik'] as AgentRole[]).map((role) => ({ key: role, role, label: ROLE_LABEL[role], model: m[role], state: 'nicht gebraucht', runs: 0, share: 0 }))
}

/**
 * Agenten einer Aufgabe mit Zustand: arbeitet, fertig, kommt noch, nicht gebraucht. Geplante Agenten, die
 * nicht liefen, sind nach dem Ende „nicht gebraucht“. Eine pausierte Aufgabe zeigt den arbeitenden Agenten
 * als „wartet auf dich“. Ältere Aufgaben ohne Angaben zeigen die Rollen ohne Zustand.
 */
export function teamAgents(task: Task, models: ModelsByRole | null = null): AgentView[] {
  const running = RUNNING.has(task.status) && !task.interrupted
  // ANHALTEN: Eine angehaltene Aufgabe läuft nicht, ihre Agenten kommen aber beim Fortsetzen noch.
  const halted = task.status === 'angehalten'
  const list: TaskAgent[] = task.agents ?? []
  const total = task.costUsd ?? list.reduce((k, a) => k + a.costUsd, 0)
  const views: AgentView[] = []
  const view = (a: TaskAgent): AgentView => {
    let state: AgentViewState
    if (a.state === 'arbeitet') state = !running ? 'fertig' : task.paused ? 'wartet auf dich' : 'arbeitet'
    else if (a.state === 'geplant') state = running || halted ? 'kommt noch' : 'nicht gebraucht'
    else state = a.state
    const label = a.role === 'pruefung' && a.angle ? 'Prüfung und Kritik' : ROLE_LABEL[a.role]
    return { key: `${a.role}:${a.angle ?? ''}`, role: a.role, label, angle: a.angle, model: a.model || undefined, state, runs: a.runs, share: total > 0 ? Math.round((a.costUsd / total) * 100) : 0, ...(a.ms ? { ms: a.ms } : {}), ...(state === 'arbeitet' && a.seit ? { seit: a.seit } : {}) }
  }
  for (const role of ORDER) {
    const own = list.filter((a) => a.role === role)
    if (own.length) {
      views.push(...own.map(view))
      continue
    }
    // Kritik steckt bei Stufe S in der Prüfung.
    if (role === 'kritik' && list.some((a) => a.role === 'pruefung' && a.angle)) continue
    if (!task.agents && !running) {
      // Ältere Aufgabe ohne Angaben: was ihr Stand belegt, ist fertig, der Rest nicht gebraucht.
      const ran = role === 'plan' ? !!task.plan && !task.workflowId : role === 'ausfuehrung' ? task.result !== undefined : role === 'pruefung' ? !!task.verdict : role === 'kritik' ? !!task.critiques?.length : false
      views.push({ key: `${role}:`, role, label: ROLE_LABEL[role], state: ran ? 'fertig' : 'nicht gebraucht', runs: ran ? 1 : 0, share: 0 })
      continue
    }
    const later = (running || halted) && ORDER.indexOf(role) > ORDER.indexOf(currentRole(task))
    const model = role === 'plan' ? models?.orchestrator : role === 'ausfuehrung' ? (task.model ?? models?.executorDefault) : role === 'kritik' ? (models?.critic ?? models?.executorDefault) : models?.analyzer
    views.push({ key: `${role}:`, role, label: ROLE_LABEL[role], model, state: later ? 'kommt noch' : running && role === currentRole(task) ? 'arbeitet' : 'nicht gebraucht', runs: 0, share: 0 })
  }
  return views
}

/** Rolle, in der eine laufende Aufgabe dem Status nach steht (eine angehaltene: wo sie anhielt). */
function currentRole(task: Task): AgentRole {
  const step = task.status === 'angehalten' ? task.halt?.step : undefined
  if (step) return step === 'planung' ? 'plan' : step === 'ausfuehrung' ? 'ausfuehrung' : step === 'kritik' ? 'kritik' : 'pruefung'
  if (task.status === 'planung') return 'plan'
  if (task.status === 'ausfuehrung' || task.status === 'nachbessern') return 'ausfuehrung'
  return 'pruefung'
}

// ── Ruhige Leiste: Gruppen, Kurzformen, Klappzustand ────────────────────────

/** Agenten einer Rolle als eine Zeile der Leiste. Kritiker mit Blickwinkel stehen zusammen in einer Gruppe. */
export interface AgentGroup {
  key: string
  role: AgentRole
  label: string
  /** Zustand der Gruppe: der wichtigste ihrer Mitglieder (Fehler vor Warten vor Arbeiten vor „kommt noch“). */
  state: AgentViewState
  members: AgentView[]
  /** true, wenn die Mitglieder Blickwinkel haben (dann klappt die Zeile die Blickwinkel auf). */
  angled: boolean
}

const STATE_RANK: AgentViewState[] = ['fehler', 'wartet auf dich', 'arbeitet', 'kommt noch', 'fertig', 'nicht gebraucht']

/** Zustand mehrerer Agenten als einer: der wichtigste zuerst, „fertig“ vor „nicht gebraucht“. */
export const groupState = (states: AgentViewState[]): AgentViewState => STATE_RANK.find((s) => states.includes(s)) ?? 'nicht gebraucht'

/**
 * Fasst aufeinanderfolgende Agenten derselben Rolle mit Blickwinkel (die Kritiker) zu einer Gruppe zusammen.
 * Agenten ohne Blickwinkel bleiben je eine Zeile. Reihenfolge und Mitglieder bleiben vollständig erhalten.
 */
export function agentGroups(list: AgentView[]): AgentGroup[] {
  const out: AgentGroup[] = []
  for (const a of list) {
    const last = out[out.length - 1]
    if (a.angle && last?.angled && last.role === a.role) {
      last.members.push(a)
      last.state = groupState(last.members.map((m) => m.state))
      continue
    }
    out.push({ key: a.key, role: a.role, label: a.label, state: a.state, members: [a], angled: !!a.angle })
  }
  return out
}

/** Blickwinkel in Kurzname und Frage: „Hook und Viralität: Trägt jedes Reel …?“. Ohne Doppelpunkt nur der Name. */
export function splitAngle(angle: string): { name: string; question: string } {
  const t = (angle ?? '').trim()
  const i = t.indexOf(':')
  if (i <= 0 || i > 60) return { name: t, question: '' }
  return { name: t.slice(0, i).trim(), question: t.slice(i + 1).trim() }
}

/** Beschriftung einer Gruppe in einer Zeile: „Kritik · 3 Blickwinkel“ oder „Kritik · Hook und Viralität“. */
export function groupLabel(g: AgentGroup): string {
  if (!g.angled) return g.label
  return g.members.length > 1 ? `${g.label} · ${g.members.length} Blickwinkel` : `${g.label} · ${splitAngle(g.members[0].angle ?? '').name}`
}

const counted = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`

/**
 * Kurzform von „Benutzt“ für den zugeklappten Kopf: „4 Skills, keine Verbindung“. Canvas, Bausteine und Chats
 * nur, wenn es sie gibt. Leer, wenn gar nichts benutzt wurde (dann fällt der Abschnitt weg).
 */
export function usedSummary(n: { skills: number; connections: number; canvas?: number; blocks?: number; chats?: number }): string {
  const extra = [n.canvas ? counted(n.canvas, 'Canvas-Element', 'Canvas-Elemente') : '', n.blocks ? counted(n.blocks, 'Baustein', 'Bausteine') : '', n.chats ? counted(n.chats, 'Chat', 'Chats') : ''].filter(Boolean)
  if (!n.skills && !n.connections && !extra.length) return ''
  return [n.skills ? counted(n.skills, 'Skill', 'Skills') : 'keine Skills', n.connections ? counted(n.connections, 'Verbindung', 'Verbindungen') : 'keine Verbindung', ...extra].join(', ')
}

/**
 * Verbrauch als dünner Balken: Kosten gegen das Budget in Dollar („1,20 $ von 5 $“), bei älteren Aufgaben ohne
 * Dollar-Budget die Token. level: ab 80 % knapp, ab 100 % voll (für die Farbe des Balkens).
 */
export function budgetLine(t: Pick<Task, 'costUsd' | 'budgetUsd' | 'tokens' | 'budget'>): { label: 'Kosten' | 'Token'; share: number; text: string; level: 'ok' | 'knapp' | 'voll' } {
  const usd = (v: number, whole = false): string => new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'USD', minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2 }).format(v)
  const num = new Intl.NumberFormat('de-DE')
  const level = (s: number): 'ok' | 'knapp' | 'voll' => (s >= 1 ? 'voll' : s >= 0.8 ? 'knapp' : 'ok')
  if (typeof t.budgetUsd === 'number' && t.budgetUsd > 0) {
    const cost = t.costUsd ?? 0
    const share = Math.min(1, Math.max(0, cost / t.budgetUsd))
    return { label: 'Kosten', share, text: `${usd(cost)} von ${usd(t.budgetUsd, Number.isInteger(t.budgetUsd))}`, level: level(share) }
  }
  const share = Math.min(1, Math.max(0, (t.tokens ?? 0) / Math.max(1, t.budget ?? 0)))
  return { label: 'Token', share, text: `${num.format(t.tokens ?? 0)} von ${num.format(t.budget ?? 0)}`, level: level(share) }
}

/** TEMPO: Laufzeit eines Agenten bis jetzt: abgeschlossene Läufe plus der laufende. 0, wenn nichts lief. */
export function agentMs(a: Pick<AgentView, 'ms' | 'seit'>, now: number = Date.now()): number {
  const start = a.seit ? Date.parse(a.seit) : NaN
  return (a.ms ?? 0) + (Number.isNaN(start) ? 0 : Math.max(0, now - start))
}

/** TEMPO: Dauer knapp und lesbar: „8 s“, „2 Min. 5 s“, „14 Min.“, „1 Std. 3 Min.“. Leer unter einer Sekunde. */
export function dauerLabel(ms: number): string {
  const sek = Math.floor(ms / 1000)
  if (sek < 1) return ''
  if (sek < 60) return `${sek} s`
  const min = Math.floor(sek / 60)
  if (min < 10) return sek % 60 ? `${min} Min. ${sek % 60} s` : `${min} Min.`
  if (min < 60) return `${min} Min.`
  const h = Math.floor(min / 60)
  return min % 60 ? `${h} Std. ${min % 60} Min.` : `${h} Std.`
}

/** Wie lange etwas schon läuft oder wartet: „seit 14 Min.“, „seit 1 Std. 5 Min.“, „seit 2 Tagen“. */
export function sinceLabel(iso: string | undefined, now: number = Date.now()): string {
  const start = iso ? new Date(iso).getTime() : NaN
  if (Number.isNaN(start)) return ''
  const min = Math.max(0, Math.floor((now - start) / 60_000))
  if (min < 1) return 'gerade eben'
  if (min < 60) return `seit ${min} Min.`
  const h = Math.floor(min / 60)
  if (h < 24) return min % 60 ? `seit ${h} Std. ${min % 60} Min.` : `seit ${h} Std.`
  const d = Math.floor(h / 24)
  return d === 1 ? 'seit 1 Tag' : `seit ${d} Tagen`
}

/**
 * Klappzustand der Abschnitte, je Team gemerkt. Gespeichert wird nur, was vom Standard abweicht: „id“ heißt
 * zugeklappt (Standard offen, wie bisher), „+id“ heißt aufgeklappt (Standard zu, etwa „Benutzt“).
 */
export function sectionOpen(stored: ReadonlySet<string>, id: string, defaultOpen = true): boolean {
  return defaultOpen ? !stored.has(id) : stored.has(`+${id}`)
}

/** Klappt einen Abschnitt um und gibt die neue Menge zum Speichern zurück. */
export function toggleSection(stored: ReadonlySet<string>, id: string, defaultOpen = true): Set<string> {
  const open = sectionOpen(stored, id, defaultOpen)
  const next = new Set(stored)
  next.delete(id)
  next.delete(`+${id}`)
  if (open && defaultOpen) next.add(id)
  if (!open && !defaultOpen) next.add(`+${id}`)
  return next
}

/** KURZ: Obergrenze für die Antwort an Thomas (ohne bestellte Ergebnisse wie Skript oder Caption). */
export const ANTWORT_WORTE = 120

export const KURZ_RULE = `- Deine Antwort an Thomas ist kurz: höchstens etwa ${ANTWORT_WORTE} Wörter, das Wichtigste zuerst, keine Wiederholung des Auftrags, keine Aufzählung deiner Zwischenschritte. Hat Thomas ein Ergebnis zum Weiterverwenden bestellt (Skript, Caption, Text, Hook-Liste), steht es vollständig in einem eigenen Abschnitt mit Überschrift wie „## Skript“ oder „## Caption“; dafür gilt die Grenze nicht.`

/** Überschriften, unter denen ein Ergebnis zum Weiterverwenden steht. */
const ERGEBNIS_KOPF = /^\s*(#{1,4}\s*|\*\*)\s*(skript|sprechtext|caption|captions|hooks?|text|post|beitrag|story|storys|karussell|e-?mail|brief|drehbuch|titel|bio|newsletter|anzeige|ad-text|werbetext|entwurf)\b/im

/**
 * BOARD: Lohnt „Zum Board“ für diese Antwort? Nur bei echten Ergebnissen: ein Abschnitt wie „## Skript“ oder
 * „## Caption“, ein Codeblock, oder ein langer Hauptteil (über das Doppelte der Antwortgrenze).
 */
export function istAblegbar(text: string): boolean {
  const main = splitSummary(text ?? '').main
  if (ERGEBNIS_KOPF.test(main) || /```/.test(main)) return true
  return main.split(/\s+/).filter(Boolean).length > ANTWORT_WORTE * 2
}

/** Wörter, die Arbeit verlangen statt einer Auskunft. */
const ARBEIT = /(?<!\p{L})(mach|macht|mache|machen|erstell\w*|bau\w*|schreib\w*|render\w*|generier\w*|erzeug\w*|post\w*|veröffentlich\w*|änder\w*|aender\w*|füg\w*|lösch\w*|entfern\w*|aktualisier\w*|implementier\w*|programmier\w*|fix\w*|behebe?\w*|repariere?\w*|übernimm|übernehm\w*|leg\w* an|schick\w*|send\w*|plan\w*|recherchier\w*|analysier\w*|prüf\w*|teste?\w*|dreh\w*|schneid\w*|übersetz\w*|formulier\w*|entwirf|entwerf\w*|überarbeit\w*|optimier\w*|verbesser\w*)(?!\p{L})/iu
const FRAGEWORT = /^\s*(wie|was|warum|wieso|weshalb|wo|wann|wer|welche[rsmn]?|wieviel\w*|ist|sind|gibt es|hast du|habt ihr|kannst du mir sagen|weißt du|stimmt es|bist du)\b/i

/**
 * SCHNELLWEG: kurze Frage nach einer Auskunft, ohne Arbeitsauftrag. Sie geht ohne Planer direkt an das Team
 * (eine Antwort, keine Prüfung). Im Zweifel nein.
 */
export function istSchnellFrage(text: string): boolean {
  const t = (text ?? '').trim()
  if (!t || t.length > 300 || t.split('\n').length > 3) return false
  if (ARBEIT.test(t)) return false
  // Jeder Satz muss fragen. „Der Ton ist zu laut. Und wie öffne ich das Menü?“ ist Arbeit mit einer Frage dahinter.
  return t.split(/(?<=[.!?])\s+|\n+/).filter(Boolean).every((s, i) => /\?\s*$/.test(s) || FRAGEWORT.test(s) || (i > 0 && s.split(/\s+/).length <= 2))
}
