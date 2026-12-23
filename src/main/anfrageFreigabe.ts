import { sonderLuau } from './luau'
import { bashVerdict, canonical, commandRules, harmlessRedirect, isDeploy, lex, pathVerdict, segmentVerdict, within, type Roots } from './policy'

/*
 * EINE FREIGABE PRO ANFRAGE (Entscheidung von Thomas, 2026-12-01): Gibt Thomas eine Anfrage frei, laufen alle weiteren
 * Schritte ohne Rückfrage. Eine eigene Freigabe brauchen nur Veröffentlichen, Löschen, sehr token-intensive Aufgaben
 * und alles, was BaxOS nicht sicher einordnen kann (darin könnte Veröffentlichen oder Löschen stecken).
 * policy.ts urteilt unverändert: Hier landet nur, was dort „ask“ ist, Gesperrtes bleibt gesperrt.
 */

export type Sonder = 'veroeffentlichen' | 'loeschen' | 'token' | 'unklar'

export const SONDER_LABEL: Record<Sonder, string> = {
  veroeffentlichen: 'Veröffentlichen',
  loeschen: 'Löschen',
  token: 'sehr token-intensiv',
  unklar: 'nicht sicher einzuordnen'
}

/**
 * „Für diese Aufgabe erlauben“ bei verbundenen Diensten (Wunsch von Thomas, 2026-12-23): Schlüssel der Freigabe für
 * dieses Werkzeug oder null, wenn es den Knopf nicht gibt. Nur für Unklares, nie für Veröffentlichen und Löschen; die
 * Freigabe greift auch später nur, solange der Aufruf wieder als unklar gilt.
 */
export const werkzeugFuerAufgabe = (sonder: Sonder | null, kind: 'bash' | 'mcp' | 'chrome', tool: string): string | null =>
  sonder === 'unklar' && kind !== 'bash' ? `werkzeug:${tool}` : null

export const ANFRAGE_HINWEIS = 'Danach arbeitet das Team alle weiteren Schritte dieser Anfrage ohne Rückfrage durch. Veröffentlichen, Löschen und sehr token-intensive Aufgaben fragen weiter einzeln.'

/** Freigegebene Anfragen. Ein Auftrag an ein anderes Team gehört zur Anfrage der Aufgabe, die ihn gab. Nur im Speicher. */
export class AnfrageFreigaben {
  private readonly ids = new Set<string>()

  constructor(private readonly auftraggeber: (taskId: string) => string | undefined = () => undefined) {}

  erteilen(taskId: string | undefined): void {
    if (taskId) this.ids.add(this.auftraggeber(taskId) ?? taskId)
  }

  gilt(taskId: string | undefined): boolean {
    if (!taskId) return false
    const eltern = this.auftraggeber(taskId)
    return this.ids.has(taskId) || (!!eltern && this.ids.has(eltern))
  }

  /** Mit dem Ende der Aufgabe verfällt ihre Freigabe. Ein fertiger Auftrag beendet nicht die des Auftraggebers. */
  beenden(taskId: string): void {
    this.ids.delete(taskId)
  }
}

// ── Token ───────────────────────────────────────────────────────────────────

/** Wählbare Schwellen: ab so vielen Token (ohne zwischengespeicherte) gilt eine Aufgabe als sehr token-intensiv. */
export const TOKEN_SCHWELLEN = [200_000, 500_000, 1_000_000, 2_000_000] as const
export const TOKEN_SCHWELLE_STANDARD = 500_000
export const tokenSchwelle = (v: unknown): number => (TOKEN_SCHWELLEN.includes(v as (typeof TOKEN_SCHWELLEN)[number]) ? (v as number) : TOKEN_SCHWELLE_STANDARD)

export interface TokenStand {
  schwelle: number
  /** Geschätzter Verbrauch laut Stufe des Plans. */
  schaetzung: number
  verbraucht: number
}

/** Braucht die Aufgabe jetzt eine eigene Freigabe? bis = so weit hat Thomas sie schon freigegeben. */
export function tokenFragt(s: TokenStand, bis = 0): boolean {
  const stand = Math.max(s.schaetzung, s.verbraucht)
  return stand >= s.schwelle && stand >= bis
}

/** Nach einer Freigabe: erst eine weitere volle Schwelle später wird wieder gefragt. */
export const tokenBis = (s: TokenStand): number => Math.max(s.schaetzung, s.verbraucht) + s.schwelle

// ── Shell-Befehle ───────────────────────────────────────────────────────────

/** Hinweise aus lex, nach denen die Zerlegung trotzdem eindeutig ist. */
const EINDEUTIG = new Set(['Der Befehl enthält einen Zeilenumbruch.', 'Hintergrundprozess mit &.'])
/** npx nur für Werkzeuge, die im Projekt arbeiten. Andere Pakete können alles tun. */
const NPX = new Set(['vitest', 'jest', 'tsc', 'eslint', 'prettier', 'vue-tsc', 'electron-vite', 'vite', 'playwright', 'tsx', 'ts-node', 'remotion'])
const REMOTION = new Set(['render', 'still', 'compositions', 'bundle'])
const NAME_RAUS = /publish|deploy|release|upload|veroeffentlich|veröffentlich|send|push|share/i
const NAME_WEG = /delete|remove|destroy|purge|wipe|clean|loesch|lösch|drop|reset|prune/i
const TEXT_WEG = /\b(rm|rmdir|rmtree|rmSync|rmdirSync|unlinkSync|shred|unlink|del|remove-item|delete|remove|drop|purge|wipe|prune|clean|reset|destroy|restore)\b|-delete\b|\bgit\s+(branch\s+-[dD]|stash\s+(drop|clear)|checkout\s+--)/i
const TEXT_RAUS = /\b(push|publish|deploy|release|upload|curl|wget|ssh|scp|rsync|sftp|ftp|gh|invoke-webrequest|share|send)\b/i
const GIT_MERGE = /^(--no-edit|--no-ff|--ff-only|--squash|(?!-)[\w./@^~-]+)$/
const PLATZHALTER = /[*?[\]{}~]/

const bezeichnung = (text: string): Sonder => (isDeploy(text) || TEXT_RAUS.test(text) ? 'veroeffentlichen' : TEXT_WEG.test(text) ? 'loeschen' : 'unklar')

/** Wort so, dass die Zerlegung es wieder genau so liest. null = nicht sicher. */
function zitat(w: string): string | null {
  if (/^[\w@%+=:,./-]+$/.test(w)) return w
  return /['\n\r]/.test(w) ? null : `'${w}'`
}

/** Ein Teil des Befehls, den policy.ts nachfragt. null = durch die Anfrage gedeckt. */
function teil(words: string[], roots: Roots): Sonder | null {
  const [cmd, ...args] = words
  const text = words.join(' ')
  if (cmd === 'cp' || cmd === 'mv') {
    const opts = args.filter((a) => a.startsWith('-'))
    const pfade = args.filter((a) => !a.startsWith('-'))
    if (opts.some((o) => !/^-[afnprRuv]+$/.test(o)) || pfade.length < 2 || pfade.some((p) => PLATZHALTER.test(p))) return bezeichnung(text)
    const ok = pfade.every((p, i) => pathVerdict(cmd === 'mv' || i === pfade.length - 1 ? 'Write' : 'Read', { file_path: p }, roots).verdict === 'allow')
    return ok ? null : 'unklar'
  }
  if (cmd === 'git') return (args[0] === 'merge' || args[0] === 'cherry-pick') && args.length > 1 && args.slice(1).every((a) => GIT_MERGE.test(a)) ? null : bezeichnung(text)
  const zitiert = words.map(zitat)
  if (zitiert.includes(null)) return bezeichnung(text)
  const { rules, reason } = commandRules(zitiert.join(' '), roots)
  if (reason || rules.length !== 1) return bezeichnung(text)
  const regel = rules[0]
  if (NAME_RAUS.test(regel)) return 'veroeffentlichen'
  if (NAME_WEG.test(regel)) return 'loeschen'
  if (cmd === 'npx' || cmd === 'pnpx') {
    const pos = args.filter((a) => !a.startsWith('-'))
    if (!NPX.has(pos[0])) return bezeichnung(text) === 'unklar' && /^(gh-pages|np|semantic-release|release-it|surge)$/.test(pos[0] ?? '') ? 'veroeffentlichen' : bezeichnung(text)
    if (pos[0] === 'remotion' && !REMOTION.has(pos[1])) return bezeichnung(text)
    // npx tsx skript.ts: der Name des Skripts zählt wie bei node.
    if ((pos[0] === 'tsx' || pos[0] === 'ts-node') && (args.some((a) => /^(-e|-p|--eval|--print|-r|--require|--import)(=|$)/.test(a)) || !pos[1])) return 'unklar'
    if ((pos[0] === 'tsx' || pos[0] === 'ts-node') && NAME_RAUS.test(pos[1])) return 'veroeffentlichen'
    if ((pos[0] === 'tsx' || pos[0] === 'ts-node') && NAME_WEG.test(pos[1])) return 'loeschen'
  }
  // make, gradle, mvn, python …: auch weitere Ziele prüfen, nicht nur das erste Wort der Regel.
  if (/^(make|gradle|\.\/gradlew|mvn|dotnet|cargo|deno|flutter|dart)$/.test(cmd)) {
    const pos = args.filter((a) => !a.startsWith('-'))
    if (pos.some((p) => NAME_RAUS.test(p))) return 'veroeffentlichen'
    if (pos.some((p) => NAME_WEG.test(p))) return 'loeschen'
  }
  return null
}

/** Warum ein nachgefragter Befehl eine eigene Freigabe braucht. null = durch die Freigabe der Anfrage gedeckt. */
export function sonderBefehl(command: string, roots: Roots | null): Sonder | null {
  const text = command.trim().replace(/\s&$/, '')
  if (!text || !roots?.write.length || text.length > 4000) return bezeichnung(text)
  if (isDeploy(text)) return 'veroeffentlichen'
  if (bashVerdict(text, roots).verdict === 'deny') return bezeichnung(text)
  const { segments, joins, asks, redirects } = lex(text)
  if (!segments.length || asks.some((a) => !EINDEUTIG.has(a))) return bezeichnung(text)
  let r = roots
  let erster = 0
  if (segments[0][0] === 'cd') {
    if (segments[0].length !== 2 || PLATZHALTER.test(segments[0][1]) || !joins.every((j) => j === '' || j === '&&')) return bezeichnung(text)
    r = { ...roots, cwd: canonical(segments[0][1], roots.cwd, roots.home) }
    erster = 1
  }
  if (segments.slice(erster).some((s) => s[0] === 'cd') || !within(canonical('.', r.cwd, r.home), r.write)) return bezeichnung(text)
  for (const rd of redirects) {
    if (harmlessRedirect(rd.target)) continue
    const wo = rd.seg < erster ? roots : r
    if (PLATZHALTER.test(rd.target) || pathVerdict(rd.dir === '<' ? 'Read' : 'Write', { file_path: rd.target }, wo).verdict !== 'allow') return bezeichnung(text)
  }
  let schlimm: Sonder | null = null
  for (const s of segments.slice(erster)) {
    if (segmentVerdict(s, r).verdict === 'allow') continue
    const x = teil(s, r)
    if (x && x !== 'unklar') return x
    schlimm = x ?? schlimm
  }
  return schlimm
}

// ── Texte in Browser und Diensten ───────────────────────────────────────────

const RAUS = /(?<!\p{L})(publish|veröffentlich|post(s|e|en|ing|et)?(?!\p{L})|send|sende|senden|versend|abschick|absend|share|teile|teilen|submit|upload|hochlad|deploy|release|buy|kauf|bestell|purchase|checkout|pay(s|ing|ment)?(?!\p{L})|bezahl|zahle|zahlung|order|book(s|ing)?(?!\p{L})|buchen|buche|invite|einlad|lade.* ein(?!\p{L})|reply|antwort|comment|kommentier|follow|folge|subscribe|abonnier|like(s)?(?!\p{L})|confirm|bestätig|accept|akzeptier|grant|erlaub)/iu
const WEG = /(?<!\p{L})(lösch|delet|remov|entfern|verwerf|discard|archiv|trash|papierkorb|clear|leere|cancel|kündig|abmeld|log ?out|sign ?out|reset|zurücksetz)/iu

function text(t: string): Sonder | null {
  return RAUS.test(t) ? 'veroeffentlichen' : WEG.test(t) ? 'loeschen' : null
}

const obj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

// ── Browser ─────────────────────────────────────────────────────────────────

const BROWSER_OFFEN = new Set(['tabs_context_mcp', 'tabs_create_mcp', 'tabs_close_mcp', 'read_page', 'get_page_text', 'find', 'read_console_messages', 'read_network_requests', 'resize_window', 'list_connected_browsers'])
const ANSEHEN = new Set(['screenshot', 'wait', 'scroll', 'zoom', 'hover', 'scroll_to'])
const HANDELN = new Set(['left_click', 'right_click', 'double_click', 'triple_click', 'left_click_drag', 'key', 'type'])

/** Browser-Aktion. Klicks zählen nur mit Beschreibung (action_summary), die nichts Veröffentlichendes oder Löschendes nennt. */
export function sonderBrowser(name: string, input: unknown): Sonder | null {
  if (!obj(input)) return 'unklar'
  if (BROWSER_OFFEN.has(name)) return null
  if (name === 'navigate') return typeof input.url === 'string' && /^(back|forward|https?:\/\/\S+|[\w-]+(\.[\w-]+)+([/?#:]\S*)?)$/i.test(input.url.trim()) ? null : 'unklar'
  if (name === 'browser_batch') {
    if (!Array.isArray(input.actions) || !input.actions.length) return 'unklar'
    for (const a of input.actions) {
      const x = obj(a) && typeof a.name === 'string' && a.name !== 'browser_batch' ? sonderBrowser(a.name.split('__').pop() ?? '', a.input) : 'unklar'
      if (x) return x
    }
    return null
  }
  if (name === 'computer' && ANSEHEN.has(String(input.action))) return null
  if (name === 'form_input' || (name === 'computer' && HANDELN.has(String(input.action)))) {
    const was = typeof input.action_summary === 'string' ? input.action_summary.trim() : ''
    if (was.length < 4) return 'unklar'
    // Strg+Enter schickt in vielen Feldern ab.
    if (input.action === 'key' && /(ctrl|cmd|meta)\+(enter|return)/i.test(String(input.text ?? ''))) return 'veroeffentlichen'
    if (input.action === 'type' && /[\n\r]/.test(String(input.text ?? ''))) return 'unklar'
    return browserText(was)
  }
  return 'unklar'
}

/** Cookie-Banner, Einwilligung und eine Auswahl (etwa eine Stimme) bestätigen ist kein Senden. */
const HARMLOS_BROWSER = /(cookie|consent|einwillig|auswahl|selection|stimme|voice)/iu
const BESTAETIGEN = /(?<!\p{L})(accept\p{L}*|erlaub\p{L}*|akzeptier\p{L}*|confirm\p{L}*|bestätig\p{L}*)/giu

/**
 * Text einer Browser-Aktion. Nennt er ein Cookie-Banner, eine Einwilligung oder eine Auswahl, zählt „bestätigen“ oder
 * „akzeptieren“ darin nicht als Veröffentlichen. Alles andere im Satz (senden, posten, kaufen, löschen …) zählt weiter.
 */
function browserText(was: string): Sonder | null {
  const r = text(was)
  if (r !== 'veroeffentlichen' || !HARMLOS_BROWSER.test(was)) return r
  return text(was.replace(BESTAETIGEN, ' '))
}

// ── Verbundene Dienste (MCP) ────────────────────────────────────────────────

const woerter = (name: string): string[] => name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
const M_ERLAUBT = new Set(['create', 'update', 'edit', 'set', 'add', 'rename', 'save', 'insert', 'append', 'move', 'copy', 'duplicate'])
const M_RAUS = new Set('publish publication post posts send message messages email mail sms call phone share sharing deploy deployment release upload submit schedule scheduled reply comment react reaction invite invitation buy purchase pay payment checkout order book rent push pull merge issue pr review fork repository gist ad ads adset adsets campaign campaigns story reel tweet'.split(' '))
const M_WEG = new Set('delete remove archive cancel clear purge reset destroy drop trash unpublish revoke disconnect detach discard erase'.split(' '))
const M_KOSTEN = new Set('generate render train upscale generation'.split(' '))
const M_HEIKEL = new Set('secret secrets permission permissions webhook webhooks token key keys account accounts user users member members role roles billing domain dns setting settings access auth invoice invoices workspace'.split(' '))
const M_FELD = /^(action|operation|op|method|mode|command|status|state|visibility|access|privacy|type)$/i
const M_FLAG = /^(archived?|deleted?|published?|public|finali[sz]e|send|notify|force|live|active|enabled)$/i
const M_WERT = /^(public|live|active|published|everyone|anyone|open|put|post)$/i

/** Steckt in den Angaben selbst eine Aktion nach außen oder ein Löschen? */
function eingabe(v: unknown, tiefe = 0): Sonder | null {
  if (tiefe > 6) return 'unklar'
  if (Array.isArray(v)) {
    for (const x of v) {
      const s = eingabe(x, tiefe + 1)
      if (s) return s
    }
    return null
  }
  if (!obj(v)) return null
  for (const [k, x] of Object.entries(v)) {
    if (M_FLAG.test(k) && x !== false && x !== null && x !== undefined && x !== '') return /archiv|delet/i.test(k) ? 'loeschen' : 'veroeffentlichen'
    if (k.toLowerCase() === 'draft' && x === false) return 'veroeffentlichen'
    if (M_FELD.test(k) && typeof x === 'string') {
      const s = M_WERT.test(x.trim()) ? 'veroeffentlichen' : text(x)
      if (s) return s
    }
    const s = eingabe(x, tiefe + 1)
    if (s) return s
  }
  return null
}

/** Schreibendes Werkzeug eines verbundenen Dienstes. */
export function sonderDienst(server: string, name: string, input: unknown): Sonder | null {
  if (server === 'roblox-studio' && name === 'execute_luau') return sonderLuau(input)
  const w = woerter(name)
  if (w.some((x) => M_WEG.has(x))) return 'loeschen'
  if (w.some((x) => M_RAUS.has(x)) || woerter(server).some((x) => x === 'github' || x === 'ads')) return 'veroeffentlichen'
  if (w.some((x) => M_KOSTEN.has(x))) return 'token'
  if (!w.some((x) => M_ERLAUBT.has(x)) || w.some((x) => M_HEIKEL.has(x)) || w.includes('run') || w.includes('execute')) return 'unklar'
  return eingabe(input)
}
