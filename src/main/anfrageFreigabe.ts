import { statSync } from 'node:fs'
import { isAbsolute } from 'node:path'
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

/** So lange und für so viele Schritte gilt eine Freigabe mit Inhalt (ask_approval) für den Klick danach. */
export const AUSSEN_MS = 10 * 60_000
export const AUSSEN_SCHRITTE = 3

/**
 * DOPPELTE FREIGABE (2026-12-05): Vor dem Veröffentlichen fragt das Team mit ask_approval, Thomas sieht Aktion und
 * vollständigen Inhalt. Danach fragte BaxOS beim Klick auf „Planen“ noch einmal. Jetzt gehören die nächsten Klicks
 * im Browser derselben Art (Veröffentlichen bzw. Löschen) zu dieser Freigabe: nur in derselben Aufgabe und demselben
 * Lauf, höchstens AUSSEN_SCHRITTE Schritte und AUSSEN_MS lang. Ein Stapel zählt jeden Schritt; enthält er Unklares,
 * fragt er. Dienste (MCP) deckt sie nie. Nur im Speicher.
 */
export class AussenFreigaben {
  private readonly offen = new Map<string, { aktion: string; arten: Sonder[]; bis: number; rest: number }>()

  constructor(private readonly jetzt: () => number = Date.now) {}

  erteilen(taskId: string | undefined, aktion: string): void {
    const a = aktion.trim().slice(0, 200) || 'Aktion'
    if (taskId) this.offen.set(taskId, { aktion: a, arten: aussenArten(a), bis: this.jetzt() + AUSSEN_MS, rest: AUSSEN_SCHRITTE })
  }

  /** Deckt die Freigabe diese Schritte (je Schritt seine Einstufung, ohne Gedeckte)? Dann zählen sie ab. */
  nehmen(taskId: string | undefined, stufen: readonly Sonder[]): string | null {
    if (!taskId || !stufen.length) return null
    const f = this.offen.get(taskId)
    if (!f) return null
    if (f.bis < this.jetzt()) {
      this.offen.delete(taskId)
      return null
    }
    if (stufen.length > f.rest || stufen.some((s) => !f.arten.includes(s))) return null
    f.rest -= stufen.length
    if (f.rest <= 0) this.offen.delete(taskId)
    return f.aktion
  }

  beenden(taskId: string): void {
    this.offen.delete(taskId)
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
const TEXT_WEG = /\b(rm|rmdir|shred|unlink|del|remove-item|delete|remove|drop|purge|wipe|prune|clean|reset|destroy|restore)\b|-delete\b|\bgit\s+(branch\s+-[dD]|stash\s+(drop|clear)|checkout\s+--)/i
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
const WEG = /(?<!\p{L})(lösch|delete|remove|entfern|verwerf|discard|archiv|trash|papierkorb|clear|leere|cancel|kündig|abmeld|log ?out|sign ?out|reset|zurücksetz)/iu

function text(t: string): Sonder | null {
  return RAUS.test(t) ? 'veroeffentlichen' : WEG.test(t) ? 'loeschen' : null
}

/** Welche Art Schritt eine Freigabe mit Inhalt deckt: Löschen nur, wenn die Aktion löscht; sonst Veröffentlichen. */
export function aussenArten(aktion: string): Sonder[] {
  const a = sauber(aktion)
  const weg = WEG.test(a) || B_WEG_FEST.test(a) || [...a.matchAll(B_WEG)].length > 0
  return weg && !RAUS.test(a) && ![...a.matchAll(B_RAUS)].length ? ['loeschen'] : weg ? ['veroeffentlichen', 'loeschen'] : ['veroeffentlichen']
}

const obj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

// ── Browser ─────────────────────────────────────────────────────────────────

const BROWSER_OFFEN = new Set(['tabs_context_mcp', 'tabs_create_mcp', 'tabs_close_mcp', 'read_page', 'get_page_text', 'find', 'read_console_messages', 'read_network_requests', 'resize_window', 'list_connected_browsers'])
const ANSEHEN = new Set(['screenshot', 'wait', 'scroll', 'zoom', 'hover', 'scroll_to'])
const KLICKEN = new Set(['left_click', 'right_click', 'double_click', 'triple_click', 'left_click_drag'])

/*
 * BROWSER-KLICKS (2026-12-05): Klicks beschreibt der Agent selbst (action_summary). Gezählt wird, was der Klick
 * auslöst, nicht jedes Wort darin. Vorher fragte „Opens the post settings“ oder „Accepts the cookie banner“ einzeln,
 * während „Schedules the reel for 18:00“ ohne Freigabe durchging. Jeder Satzteil (Komma, Punkt, „und“, „dann“) zählt
 * für sich, damit „Öffnet X und veröffentlicht Y“ nicht durchrutscht.
 * NACHGESCHÄRFT nach dem Review: Ein Aktionswort zählt im Zweifel. Nicht gezählt wird es nur als Name eines Bereichs
 * („post settings“), als Nomen nach einem Artikel („Types the caption for the post“) und beim bloßen Ansehen
 * („Opens the share dialog“) ohne Hinweis auf einen Knopf. Kaufen, Zahlen, Buchen und Bestätigen zählen wieder.
 * Regex mit g nur über matchAll benutzen (arbeitet auf einer Kopie); .test() wäre mit g zustandsbehaftet.
 */

/** Nach außen: veröffentlichen, planen, senden, kaufen, zahlen, buchen, einladen … */
const B_RAUS = /(?<!\p{L})(publish\p{L}*|republish\p{L}*|withdraw\p{L}*|payout\p{L}*|auszahl\p{L}*|abheb\p{L}*|veröffentlich\p{L}*|send|sends|sending|senden|sendet|sende|versend\p{L}*|abschick\p{L}*|absend\p{L}*|schickt|schicke|schicken|verschick\p{L}*|weiterleit\p{L}*|submit\p{L}*|einreich\p{L}*|übermittel\p{L}*|deploy\p{L}*|release\p{L}*|schedul\p{L}*|einplan\p{L}*|plant|planen|livestream\p{L}*|tweet\p{L}*|retweet\p{L}*|repost\p{L}*|boost\p{L}*|promot\p{L}*|buy\p{L}*|kauf\p{L}*|purchase\p{L}*|checkout|pay|pays|paying|payment\p{L}*|bezahl\p{L}*|zahle|zahlen|zahlt|zahlung\p{L}*|überweis\p{L}*|transfer\p{L}*|donat\p{L}*|spende|spenden|spendet|order|orders|ordering|ordered|bestell\p{L}*|book|books|booking|bookings|booked|buche|bucht|buchen|buchung\p{L}*|reserv\p{L}*|invit\p{L}*|einlad\p{L}*|subscrib\p{L}*|abonnier\p{L}*|bewirb|bewerben|unterschreib\p{L}*|unterzeichn\p{L}*|sign|signs|signing|signed)(?!\p{L})(?!\s+(in|into|out|on)(?!\p{L}))/giu
/** Feste Wendungen nach außen, sie zählen immer. */
const B_RAUS_FEST = /(?<!\p{L})(go(es|ing)? live|geh\p{L}* live|(start\p{L}*|begin\p{L}*) (the |a |an |die |den |das |eine |einen )?(live\p{L}*|stream\p{L}*|broadcast\p{L}*|übertragung|liveübertragung|livestream\p{L}*|subscription|abo|abonnement|trial|testphase|campaign|kampagne)|(stellt|stellen|puts?)(\s+\S+){0,4}\s+online|upgrade\p{L}*|free trial|kostenlos testen|(run\p{L}*|launch\p{L}*|activat\p{L}*|aktivier\p{L}*) (the |an? |die |den |das )?(ad|ads|anzeige\p{L}*|campaign\p{L}*|kampagne\p{L}*|subscription|abo\p{L}*)|live (gehen|geht|schalten|schaltet|stellen|stellt)|place\p{L}* (the |your |an? )?order|add\p{L}* to (the )?queue|zur warteschlange hinzufüg\p{L}*|forwards? (the|this|it|an?)|order now|buy now|jetzt (kaufen|bestellen|buchen|zahlen|bezahlen|posten|teilen|senden|veröffentlichen))(?!\p{L})/iu
/** Am Anfang eines Satzteils ist das Senden einer Nachricht („Messages Anna on Instagram“). */
const B_RAUS_ANFANG = /^(messages|dms|texts|emails|e-mails|mails|schreibt an)(?!\p{L})/iu
/** Nomen und Verb zugleich (post, share, like …): zählt als Tätigkeit oder Knopf, nicht als Nomen nach einem Artikel. */
const B_MEHRDEUTIG = /(?<!\p{L})(post|posts|posting|posten|postet|share|shares|sharing|teile|teilen|teilt|comment|comments|commenting|kommentier\p{L}*|reply|replies|replying|antworte|antworten|antwortet|like|likes|liking|follow|follows|following|folgen|folgt)(?!\p{L})/giu
/** Wendungen ohne Wirkung nach außen, vor der Prüfung entfernt. */
const B_OHNE = /(?<!\p{L})(in order to|sort(ier)? ?order|order by|follow(s|ing)? (the )?(link|links|url|steps?|instructions?|prompts?|redirects?)|folgt (dem|den|der) (link|links|schritten?|anweisung\p{L}*))(?!\p{L})/giu
/** Löschen und Verwerfen. */
const B_WEG = /(?<!\p{L})(lösch\p{L}*|bin|mülleimer\p{L}*|deactivat\p{L}*|disconnect\p{L}*|trennen|trennt|unsubscrib\p{L}*|unfollow\p{L}*|entfolg\p{L}*|overwrit\p{L}*|überschreib\p{L}*|absag\p{L}*|delete\p{L}*|remove\p{L}*|entfern\p{L}*|verwirf|verwerf\p{L}*|discard\p{L}*|archiv\p{L}*|trash\p{L}*|papierkorb|clear\p{L}*|leere|leeren|leert|cancel\p{L}*|kündig\p{L}*|storn\p{L}*|abmeld\p{L}*|reset\p{L}*|zurücksetz\p{L}*|unpublish\p{L}*|revok\p{L}*|widerruf\p{L}*)(?!\p{L})/giu
const B_WEG_FEST = /(?<!\p{L})(log ?out|logs out|sign ?out|signs out|without saving|ohne (zu )?speichern|move\p{L}* (it )?to (the )?(trash|bin)|in den papierkorb)(?!\p{L})/iu
/** Leeren und Abbrechen eines Eingabefelds oder Dialogs löscht nichts („Clears the caption field“, „Cancels the dialog“). */
const B_LEEREN = /^(clear|leer|cancel)/iu
const B_EINGABE = /^(field|feld|input|eingabe\p{L}*|search\p{L}*|suche|such\p{L}*|filter\p{L}*|selection|auswahl|text|caption\p{L}*|dialog\p{L}*|popup|pop-up|modal|banner|overlay|hinweis|crop|zuschnitt|editor|picker|datepicker|calendar|kalender|dropdown|menu|menü|zeitauswahl|datumsauswahl)$/iu
/** Mit diesen Dingen ist Abbrechen oder Leeren ein echtes Löschen („Cancel order“, „Clear data“). */
const B_OBJEKT = /(?<!\p{L})(order\p{L}*|booking\p{L}*|bestellung\p{L}*|buchung\p{L}*|subscription\p{L}*|abo|abos|abonnement\p{L}*|termin\p{L}*|appointment\p{L}*|reservation\p{L}*|reservierung\p{L}*|data|daten|history|verlauf|account\p{L}*|konto\p{L}*|membership\p{L}*|mitgliedschaft\p{L}*|vertrag\p{L}*|contract\p{L}*|payment\p{L}*|zahlung\p{L}*|plan)(?!\p{L})/iu
/** Zustimmen: nur beim Cookie-Hinweis harmlos, sonst unklar (Zugriff, Bedingungen, Berechtigungen). */
const B_ZUSTIMMEN = /(?<!\p{L})(accept\p{L}*|agree\p{L}*|allow\p{L}*|grant\p{L}*|authori[sz]\p{L}*|autorisier\p{L}*|akzeptier\p{L}*|zustimm\p{L}*|stimm\p{L}*(\s+\S+){0,6}\s+zu|erlaub\p{L}*|approve\p{L}*|genehmig\p{L}*)(?!\p{L})/iu
const B_COOKIE = /cookie/iu
/** Anmelden mit einem anderen Konto oder Zugriff geben: eine App bekommt Zugriff (OAuth). */
const B_ZUGANG = /(?<!\p{L})(continue as|weiter als|fortfahren als|(log|logs|sign|signs) in with|anmelden mit|meldet sich mit)(?!\p{L})/iu
const B_VERBINDEN = /(?<!\p{L})(connect\p{L}*|verbind\p{L}*|verknüpf\p{L}*|links|linking|linked|erteil\p{L}*|gewähr\p{L}*|authenticat\p{L}*)(?!\p{L})/iu
const B_GEBEN = /(?<!\p{L})(give|gives|giving|gibt|geben)(?!\p{L})/iu
const B_ZUGRIFF_ENG = /(?<!\p{L})(access|zugriff\p{L}*|permission\p{L}*|berechtigung\p{L}*)(?!\p{L})/iu
const B_ZUGRIFF = /(?<!\p{L})(access|zugriff\p{L}*|permission\p{L}*|berechtigung\p{L}*|oauth|apps?|account\p{L}*|konto\p{L}*|scopes?|terms|bedingung\p{L}*|agb|vertrag\p{L}*|contract\p{L}*|polic\p{L}*|richtlinie\p{L}*|notification\p{L}*|benachrichtigung\p{L}*|location|standort\p{L}*|camera|kamera|microphone|mikrofon)(?!\p{L})/iu
/** Bestätigen: nur in bekannt harmlosen Dialogen gedeckt, sonst unklar. */
const B_BESTAETIGEN = /(?<!\p{L})(confirm\p{L}*|bestätig\p{L}*)(?!\p{L})/iu
const B_BESTAETIGEN_HARMLOS = /(?<!\p{L})(time ?zone|zeitzone|date|datum|uhrzeit|time|zeit|crop\p{L}*|zuschnitt|size|größe|format|selection|auswahl|cookie\p{L}*|language|sprache)(?!\p{L})/iu
/** Mit diesen Verben führt der Satzteil das Genannte aus: dann zählt auch ein Nomen („Confirms the transfer“). */
const B_AUSFUEHREN = /(?<!\p{L})(confirm\p{L}*|bestätig\p{L}*|complet\p{L}*|abschließ\p{L}*|schließt ab|finali[sz]\p{L}*|place|places|placing|tätig\p{L}*|execut\p{L}*|ausführ\p{L}*|führt aus|initiat\p{L}*|proceed\p{L}*|fortfahr\p{L}*|fährt fort|veranlass\p{L}*|auslös\p{L}*|löst aus|ok|okay|yes|ja)(?!\p{L})/iu
/** Sichtbarkeit nach außen. */
const B_SICHTBAR = /(?<!\p{L})(public|öffentlich|everyone|anyone|anybody|unlisted|nicht gelistet|für alle sichtbar|jeder mit dem link)(?!\p{L})/iu
const B_SICHTBARKEIT = /(?<!\p{L})(visib\p{L}*|sichtbar\p{L}*|audience|zielgruppe|privacy|privatsphäre|who can see|wer sieht)(?!\p{L})/iu
/** Folgt eines dieser Wörter, ist ein Bereich gemeint („post settings“, „schedule time“), kein Auslöser. */
const B_KONTEXT = /^(settings?|einstellung\p{L}*|type|typ|tab|tabs|preview|vorschau|editor|composer|field|feld|caption|time|zeit|uhrzeit|date|datum|mode|modus|list|liste|section|bereich|insights|statistik\p{L}*|planner|planer|calendar|kalender|history|verlauf|format|panel|queue|warteschlange|tool|tools|page|seite|view|ansicht|overview|übersicht|status|analytics|dashboard|library|bibliothek|notes|hinweise)$/iu
/** Fenster und Menüs: ein Bereich, außer der Satzteil führt darin etwas aus („Clicks OK in the publish dialog“). */
const B_FENSTER = /^(dialog\p{L}*|popup|pop-up|modal|prompt|menu|menü|dropdown|window|fenster|options|optionen|sheet|overlay|banner|tooltip)$/iu
/** Zusammengesetzte Wörter wie „Veröffentlichungszeit“ oder „Einplanungsdatum“ sind Bereiche. */
const B_KONTEXT_TEIL = /(einstellung|vorschau|zeit|datum|modus|liste|bereich|planer|kalender|verlauf|typ|feld)\p{L}*$/iu
/** Satzteile, die nur ansehen oder bewegen. Ohne Klick darin zählt ein Aktionswort nur mit Knopf-Hinweis. */
const B_ANSEHEN = /^(opens|öffnet|closes|schließt|focuses|fokussiert|scrolls|scrollt|hovers|views|shows|zeigt|navigates|switches|wechselt|expands|collapses|klappt|verifies|prüft|überprüft|checks that|reviews|inspects|reads|liest|looks|searches|sucht|waits|wartet|zooms|goes to|geht zu|copies|kopiert|takes a screenshot)(?!\p{L})/iu
const B_KLICKT = /(?<!\p{L})(click\p{L}*|klick\p{L}*|press\p{L}*|drück\p{L}*|tap|taps|tapped|tapping|tippt auf|hit|hits|hitting|select\p{L}*|wählt|wähle|choos\p{L}*|toggl\p{L}*|submit\p{L}*)(?!\p{L})/iu
/** Verbindungswörter am Anfang eines Satzteils. */
const B_VERBINDER = /^((then|dann|and|und|finally|schließlich|danach|anschließend|sowie|also|außerdem|afterwards|but|aber)\s+)+/iu
const B_TRENNER = /\s*(?:[,;!?→⇒–—|]|[.:](?=\s|$)|\s(?:and|und|then|dann|sowie|&|but|aber|danach|anschließend|afterwards)\s)\s*/iu
/** Direkt davor: Anführungszeichen, Markdown, „labeled“, „Button“, „jetzt“: das Wort ist die Aufschrift eines Knopfs. */
const B_LABEL_VOR = /(["'„“”‚‘’«»`*]|(?<!\p{L})(labeled|labelled|named|called|titled|reading|says|aufschrift|beschriftet|namens|button|knopf|schaltfläche|now|jetzt|sofort))\s*$/iu
/** Direkt danach: Knopf, Symbol, Menüpunkt, „now“. */
const B_KNOPF = /^[\s"'„“”‚‘’«»`*)]*[-–]?\s*(now|jetzt|button|knopf|schaltfläche|icon|symbol|menu item|menüpunkt|menüeintrag|cta)(?!\p{L})/iu
/** „to share“, „zu teilen“: Tätigkeit. */
const B_ZU = /(?<!\p{L})(to|zu)\s+$/iu
const B_NOMEN_ENDE = /(ing|ed|ion|ions|ment|ments|ung|ungen)$/iu
/** Artikel oder Possessiv kurz davor: das Wort ist ein Nomen („the post“, „den Beitrag teilen“ nicht). */
const B_ARTIKEL = /(?<!\p{L})(the|a|an|this|that|these|those|my|your|our|his|her|its|their|der|die|das|den|dem|des|ein|eine|einen|einem|einer|eines|mein\p{L}*|dein\p{L}*|sein\p{L}*|ihr\p{L}*|unser\p{L}*|eure\p{L}*|dies\p{L}*|jede\p{L}*|kein\p{L}*)(\s+[\p{L}\p{N}-]+){0,2}\s+$/iu
/** Vor einem mehrdeutigen Wort: es ist der Name eines Knopfs oder Bereichs („Create post“, „New post“, „under Post to“). */
const B_NOMEN_VOR = /(?<!\p{L})(create|new|edit|view|scheduled|all|draft|neu\p{L}*|erstell\p{L}*|bearbeit\p{L}*|geplant\p{L}*|alle|entwurf|under|unter|in|im|from|aus|of|von)\s*["'„“”‚‘’«»`*]?\s*$/iu
/** „Posts“, „Likes“ … nur am Satzanfang ein Tun, sonst ein Reiter oder Zähler („Clicks 'Posts & reels'“). */
const B_MEHRZAHL = /^(posts|shares|comments|replies|likes|follows)$/iu
/** Partizip als Aufschrift („Clicks 'Scheduled'“): nur am Satzanfang oder beim Ausführen ein Tun. */
const B_PARTIZIP = /^(\p{L}+ed|veröffentlicht\p{L}*|bestellt\p{L}*|bezahlt\p{L}*)$/iu
/** Einstellungen ein- und ausschalten („Turns off comments“, „Disables sharing“). */
const B_SCHALTER = /(?<!\p{L})(off|on|aus|disabl\p{L}*|enabl\p{L}*|deaktivier\p{L}*|aktivier\p{L}*|hid\p{L}*|ausblend\p{L}*|limit\p{L}*|beschränk\p{L}*|turns?|schaltet)\s*["'„“‚‘«»]?\s*$/iu

/** Einheitliche Schreibweise: Vollbreite und zerlegte Umlaute vereinheitlicht, unsichtbare Zeichen entfernt. */
const sauber = (s: string): string => s.normalize('NFKC').replace(/\p{Cf}/gu, '')

const naechstesWort = (rest: string): string => /^[\s"'„“”‚‘’«»`*)]*(\p{L}+)/u.exec(rest)?.[1] ?? ''
const ANFUEHRUNG = /["„“”«»`*‚‘’]|(?<!\p{L})'|'(?!\p{L})/gu
/** Steht das Wort in Anführungszeichen, das Wort nach dem schließenden Zeichen („'Boost post' popup“ → popup). */
function nachZitat(vor: string, danach: string): string {
  if ((vor.match(ANFUEHRUNG) ?? []).length % 2 === 0) return ''
  const zu = danach.search(/["„“”«»`*‚‘’']/u)
  return zu < 0 ? '' : naechstesWort(danach.slice(zu + 1))
}
/** Name eines Bereichs („post settings“, „'Scheduling options'“, „the 'Share' dialog“), kein Auslöser. */
function istBereich(t: string, wort: string, vor: string, danach: string): boolean {
  const folgend = [naechstesWort(danach), nachZitat(vor, danach)]
  if (folgend.some((w) => B_KONTEXT.test(w))) return true
  if (folgend.some((w) => B_FENSTER.test(w)) && !B_AUSFUEHREN.test(t)) return true
  return wort.length > 9 && B_KONTEXT_TEIL.test(wort)
}

/** Zählt dieses Aktionswort im Satzteil? ansehen: nur ansehen, ohne Klick. */
function zaehlt(t: string, m: RegExpMatchArray, art: 'raus' | 'mehrdeutig' | 'weg', ansehen: boolean): boolean {
  const wort = m[0]
  const start = m.index ?? 0
  const vor = t.slice(0, start)
  const danach = t.slice(start + wort.length)
  const knopf = B_KNOPF.test(danach)
  if (!knopf && istBereich(t, wort, vor, danach)) return false
  if (art === 'mehrdeutig' && B_SCHALTER.test(vor)) return false
  const tun = B_ZU.test(vor) && !B_NOMEN_ENDE.test(wort)
  // Beim bloßen Ansehen zählt nur ein Knopf („Opens the Share button“) oder ein Zweck („Opens the menu to share“).
  if (ansehen) return knopf || tun
  if (knopf || tun) return true
  if (art === 'mehrdeutig' && (B_NOMEN_VOR.test(vor) || (start > 0 && B_MEHRZAHL.test(wort)))) return false
  if (art === 'raus' && start > 0 && B_PARTIZIP.test(wort) && !B_AUSFUEHREN.test(t)) return false
  if (B_LABEL_VOR.test(vor)) return true
  // Nomen nach Artikel: Löschen zählt („Clicks OK in the delete dialog“), sonst nur, wenn der Satzteil es ausführt („Finalizes the post“).
  if (B_ARTIKEL.test(vor)) return art === 'weg' || B_AUSFUEHREN.test(t)
  return true
}

/** Leeren oder Abbrechen in einem Eingabefeld oder Dialog, ohne Bestellung, Abo, Daten …? */
function nurEingabe(t: string, m: RegExpMatchArray): boolean {
  if (!B_LEEREN.test(m[1]) || B_OBJEKT.test(t)) return false
  const folgend = t.slice((m.index ?? 0) + m[0].length).split(/\s+/).map((w) => w.replace(/[^\p{L}-]/gu, '')).filter(Boolean).slice(0, 5)
  return folgend.some((w) => B_EINGABE.test(w))
}

/** Ein Satzteil einer Klick-Beschreibung. */
function klickTeil(roh: string): Sonder | null {
  const t = roh.replace(B_OHNE, ' ').trim().replace(B_VERBINDER, '').trim()
  if (!t) return null
  const ansehen = B_ANSEHEN.test(t) && !B_KLICKT.test(t)
  if (B_WEG_FEST.test(t)) return 'loeschen'
  for (const m of t.matchAll(B_WEG)) if (!nurEingabe(t, m) && zaehlt(t, m, 'weg', ansehen)) return 'loeschen'
  if (B_RAUS_FEST.test(t) || B_RAUS_ANFANG.test(t)) return 'veroeffentlichen'
  for (const m of t.matchAll(B_RAUS)) if (zaehlt(t, m, 'raus', ansehen)) return 'veroeffentlichen'
  for (const m of t.matchAll(B_MEHRDEUTIG)) if (zaehlt(t, m, 'mehrdeutig', ansehen)) return 'veroeffentlichen'
  if (B_SICHTBAR.test(t) && (!ansehen || B_SICHTBARKEIT.test(t))) return 'veroeffentlichen'
  if (B_BESTAETIGEN.test(t) && !B_BESTAETIGEN_HARMLOS.test(t)) return 'unklar'
  return null
}

/** Was ein beschriebener Klick auslöst. null = gedeckt. */
export function browserText(beschreibung: string): Sonder | null {
  const text = sauber(beschreibung)
  // Sehr lange Beschreibungen prüft BaxOS nicht Wort für Wort (Laufzeit): sie fragen.
  if (text.length > 500) return 'unklar'
  let schlimm: Sonder | null = null
  for (const teil of text.split(B_TRENNER)) {
    const x = klickTeil(teil)
    if (x === 'loeschen' || x === 'veroeffentlichen') return x
    schlimm = x ?? schlimm
  }
  // Zustimmen gilt für die ganze Beschreibung: „Accepts the cookie banner and the new terms“ ist nicht nur Cookies.
  if (B_ZUSTIMMEN.test(text) && (!B_COOKIE.test(text) || B_ZUGRIFF.test(text))) return 'unklar'
  // Zugriff geben oder ein Konto verbinden („Continue as Thomas“, „Connects the Instagram account“).
  if (B_ZUGANG.test(text) || (B_VERBINDEN.test(text) && B_ZUGRIFF.test(text)) || (B_GEBEN.test(text) && B_ZUGRIFF_ENG.test(text))) return 'unklar'
  return schlimm
}

/** Mehrzeiliger Text ist nur in Feldern für längeren Text sicher (dort ist Enter ein Zeilenumbruch, kein Absenden). */
const MEHRZEILIG = /(?<!\p{L})(caption\p{L}*|bildunterschrift\p{L}*|beschreibung\p{L}*|description\p{L}*|beitragstext\p{L}*|post text|bio|hashtags?|absatz|absätze|paragraph\p{L}*|mehrzeilig\p{L}*|multi-?line|skript\p{L}*|script\p{L}*|notiz\p{L}*|notes?|textarea|textfeld)(?!\p{L})/iu
/** In Chat, Nachricht und Kommentar schickt ein Zeilenumbruch ab. */
const CHAT = /(?<!\p{L})(chat\p{L}*|message\p{L}*|messenger|nachricht\p{L}*|comment\p{L}*|kommentar\p{L}*|reply|replies|antwort\p{L}*|dms?|direct|whatsapp|telegram|slack|signal|mail\p{L}*|e-?mail\p{L}*|sms|tweet\p{L}*|thread\p{L}*|inbox|posteingang)(?!\p{L})/iu
/** Enter in diesen Feldern schickt nichts nach außen. */
const SUCHE = /(?<!\p{L})(search\p{L}*|such\p{L}*|url|address bar|adressleiste|filter\p{L}*)(?!\p{L})/iu
/** Sichtbarkeit nach außen als Wert eines Auswahlfelds. */
const SICHTBAR_WERT = /^(live|public|öffentlich|published|veröffentlicht)\.?$/iu
/** Zeichen löschen beim Bearbeiten eines Textes. */
const TEXT_TASTE = /^((((ctrl|control|cmd|command|shift)\+)*(backspace|delete|del))|((ctrl|control|cmd|command)\+a))$/iu
const TEXTARBEIT = /(?<!\p{L})(character\p{L}*|zeichen|space|spaces|leerzeichen|typo\p{L}*|tippfehler\p{L}*|text|letter\p{L}*|buchstabe\p{L}*|word|words|wort|wörter|field|feld|input|eingabe)(?!\p{L})/iu
const SICHERE_TASTE = /^(escape|esc|tab|shift\+tab|arrow\w*|up|down|left|right|page_?up|page_?down|home|end)$/iu
/** Erlaubte Dateien zum Hochladen: Medien, PDF, Untertitel. */
const MEDIEN = /\.(mp4|mov|m4v|webm|mkv|avi|jpe?g|png|gif|webp|heic|heif|avif|svg|pdf|mp3|wav|m4a|aac|ogg|srt|vtt)$/iu

/** Eine einzelne, vorhandene Mediendatei, absolut und ohne Umwege. */
function hochladbar(p: unknown, roots: Roots): p is string {
  // Netzwerkpfade (\\server\freigabe) nie: schon das Prüfen baut unter Windows eine Verbindung auf.
  if (typeof p !== 'string' || !p.trim() || /^[\\/]{2}/.test(p) || /[*?]/.test(p) || !isAbsolute(p) || !MEDIEN.test(p) || p.split(/[\\/]/).includes('..')) return false
  // Windows: ein weiterer Doppelpunkt nach dem Laufwerk wäre ein versteckter Datenstrom.
  if (process.platform === 'win32' && p.indexOf(':', 2) !== -1) return false
  if (pathVerdict('Write', { file_path: p }, roots).verdict !== 'allow') return false
  try {
    return statSync(p).isFile()
  } catch {
    return false
  }
}

/** Dateien zum Hochladen: nur Medien aus dem eigenen Arbeitsordner des Teams (dort, wo es schreiben darf), nichts Geschütztes. */
function hochladen(input: Record<string, unknown>, roots: Roots | null | undefined): Sonder | null {
  const pfade = Array.isArray(input.paths) ? input.paths : typeof input.path === 'string' ? [input.path] : []
  if (!roots?.write.length || !pfade.length || pfade.length > 20) return 'unklar'
  return pfade.every((p) => hochladbar(p, roots)) ? null : 'unklar'
}

/** Enter oder Return. Mit Strg, Cmd, Alt o. ä. schickt das ab, mit Umschalt ist es ein Zeilenumbruch. */
function enterTaste(tasten: string): 'abschicken' | 'enter' | null {
  let enter = false
  for (const k of tasten.split(/\s+/)) {
    if (!/(^|\+)(kp_)?(enter|return)$/iu.test(k)) continue
    if (/^shift\+(kp_)?(enter|return)$/iu.test(k)) continue
    if (k.includes('+')) return 'abschicken'
    enter = true
  }
  return enter ? 'enter' : null
}

/** Ein einzelner Browser-Schritt. */
function browserSchritt(name: string, input: unknown, roots: Roots | null | undefined): Sonder | null {
  if (!obj(input)) return 'unklar'
  if (BROWSER_OFFEN.has(name)) return null
  if (name === 'navigate') return typeof input.url === 'string' && /^(back|forward|https?:\/\/\S+|[\w-]+(\.[\w-]+)+([/?#:]\S*)?)$/i.test(input.url.trim()) ? null : 'unklar'
  if (name === 'file_upload') return hochladen(input, roots)
  const was = typeof input.action_summary === 'string' ? sauber(input.action_summary).trim() : ''
  // Sehr lange Beschreibungen prüft BaxOS nicht Wort für Wort (Laufzeit): sie fragen.
  if (was.length > 500) return 'unklar'
  if (name === 'form_input') {
    // Ein Feld setzen schickt nichts ab. Kurze Werte sind meist Auswahlpunkte („Publish“, „Delete Permanently“, „Anyone“).
    const wert = typeof input.value === 'string' ? sauber(input.value).trim() : ''
    if (SICHTBAR_WERT.test(wert)) return 'veroeffentlichen'
    if (wert && wert.length <= 60 && !/[\n\r]/.test(wert)) {
      const w = B_SICHTBAR.test(wert) ? 'veroeffentlichen' : browserText(wert)
      if (w) return w
    }
    if (was.length >= 4) return browserText(was)
    return typeof input.value === 'string' || typeof input.value === 'number' ? null : 'unklar'
  }
  if (name !== 'computer') return 'unklar'
  const action = String(input.action)
  if (ANSEHEN.has(action)) return null
  if (action === 'type') {
    const tippt = String(input.text ?? '')
    if (!/[\n\r]/.test(tippt)) return null
    // Zeilenumbruch: nur in einem Feld für längeren Text, nie in Chat oder Kommentar, nicht am Ende (das schickt ab).
    return MEHRZEILIG.test(was) && !CHAT.test(was) && !/[\n\r]\s*$/.test(tippt) ? null : 'unklar'
  }
  if (action === 'key') {
    const tasten = String(input.text ?? '').trim()
    if (tasten && tasten.split(/\s+/).every((k) => TEXT_TASTE.test(k)) && (MEHRZEILIG.test(was) || TEXTARBEIT.test(was))) return null
    const enter = enterTaste(tasten)
    if (enter === 'abschicken') return 'veroeffentlichen'
    if (enter) {
      if (CHAT.test(was)) return 'veroeffentlichen'
      const x = was ? browserText(was) : null
      if (x) return x
      return SUCHE.test(was) || (MEHRZEILIG.test(was) && !CHAT.test(was)) ? null : 'unklar'
    }
    if (was.length < 4) return tasten.split(/\s+/).every((k) => SICHERE_TASTE.test(k)) ? null : 'unklar'
    return browserText(was)
  }
  if (KLICKEN.has(action)) return was.length < 4 ? 'unklar' : browserText(was)
  return 'unklar'
}

/** Einstufung jedes einzelnen Schritts einer Browser-Aktion (ein Stapel hat mehrere). */
export function browserStufen(name: string, input: unknown, roots?: Roots | null): (Sonder | null)[] {
  if (name !== 'browser_batch') return [browserSchritt(name, input, roots)]
  if (!obj(input) || !Array.isArray(input.actions) || !input.actions.length) return ['unklar']
  return input.actions.map((a) => (obj(a) && typeof a.name === 'string' && a.name.split('__').pop() !== 'browser_batch' ? browserSchritt(a.name.split('__').pop() ?? '', a.input, roots) : 'unklar'))
}

/** Der schwerste Schritt: Veröffentlichen oder Löschen vor Unklarem und Token. */
export function schwersterSchritt(stufen: readonly (Sonder | null)[]): Sonder | null {
  return stufen.find((s) => s === 'veroeffentlichen' || s === 'loeschen') ?? stufen.find((s) => s === 'unklar') ?? stufen.find((s) => s === 'token') ?? null
}

/**
 * Browser-Aktion. Klicks zählen nur mit Beschreibung (action_summary), die nichts Veröffentlichendes oder Löschendes
 * auslöst. Tippen schickt nichts ab, außer mit Zeilenumbruch außerhalb eines Textfelds. Hochladen nur aus dem eigenen
 * Arbeitsordner. roots: Ordner des Laufs (ohne sie ist Hochladen unklar).
 */
export function sonderBrowser(name: string, input: unknown, roots?: Roots | null): Sonder | null {
  return schwersterSchritt(browserStufen(name, input, roots))
}

/** Lesbare Schritte einer Browser-Aktion für den Chat: die Beschreibungen des Agenten, sonst die Adresse. */
export function browserSchritte(name: string, input: unknown): string[] {
  if (!obj(input)) return []
  if (name === 'browser_batch') return Array.isArray(input.actions) ? input.actions.flatMap((a) => (obj(a) && typeof a.name === 'string' ? browserSchritte(a.name.split('__').pop() ?? '', a.input) : [])) : []
  const was = typeof input.action_summary === 'string' ? input.action_summary.trim() : ''
  if (was) return [was.slice(0, 160)]
  if (name === 'navigate' && typeof input.url === 'string') return [`Öffnet ${input.url.replace(/^https?:\/\//, '').slice(0, 100)}`]
  if (name === 'file_upload') {
    const pfade = Array.isArray(input.paths) ? input.paths.filter((p): p is string => typeof p === 'string') : []
    return pfade.length ? [`Lädt hoch: ${pfade.map((p) => p.split(/[\\/]/).pop()).join(', ').slice(0, 160)}`] : []
  }
  if (name === 'computer' && input.action === 'type') return ['Tippt Text']
  return []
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
  const w = woerter(name)
  if (w.some((x) => M_WEG.has(x))) return 'loeschen'
  if (w.some((x) => M_RAUS.has(x)) || woerter(server).some((x) => x === 'github' || x === 'ads')) return 'veroeffentlichen'
  if (w.some((x) => M_KOSTEN.has(x))) return 'token'
  if (!w.some((x) => M_ERLAUBT.has(x)) || w.some((x) => M_HEIKEL.has(x)) || w.includes('run') || w.includes('execute')) return 'unklar'
  return eingabe(input)
}
