import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { bashVerdict, canonical, commandRules, harmlessRedirect, isDeploy, lex, pathVerdict, segmentVerdict, within, type Roots } from './policy'

/*
 * INTERN ODER EXTERN: Interne Schritte (Rendern, Entwürfe bauen, Mediendateien lesen) laufen ohne Freigabe, alles
 * nach außen (Posten, Push, Release, Deploy, Versand) fragt weiter bei Thomas nach. policy.ts urteilt unverändert:
 * Hier landet nur, was dort „ask“ ist, Gesperrtes bleibt gesperrt. Alles, was sich nicht sicher als intern
 * erkennen lässt, gilt als extern. Entscheidung von Thomas, 2026-11-29.
 */

/** Werkzeuge des Main-Prozesses, die nur innerhalb von BaxOS wirken und früher eine Freigabe brauchten. */
const INTERNE_WERKZEUGE = new Set(['remotion_rendern'])

export const internesWerkzeug = (name: string): boolean => INTERNE_WERKZEUGE.has(name)

/** Steht eines der Zeichen außerhalb von Anführungszeichen? Die Shell würde es dort selbst auswerten. */
function offen(text: string, zeichen: RegExp): boolean {
  let quote = ''
  for (const c of text) {
    if (quote) {
      if (c === quote) quote = ''
    } else if (c === "'" || c === '"') quote = c
    else if (zeichen.test(c)) return true
  }
  return false
}

/** Ordner von cwd aufwärts bis zum Projektordner. */
function ordnerBisProjekt(roots: Roots): string[] {
  const out: string[] = []
  let d = canonical('.', roots.cwd, roots.home)
  while (within(d, roots.write)) {
    out.push(d)
    const up = dirname(d)
    if (up === d) break
    d = up
  }
  return out
}

/**
 * true, wenn ein Befehl, den policy.ts nachfragt, nur intern wirkt. Genau ein Teil darf nachfragepflichtig sein,
 * davor höchstens ein cd im Projekt, der Rest sind ohnehin erlaubte Lesebefehle.
 */
export function internerBefehl(command: string, roots: Roots): boolean {
  const text = command.trim()
  // Rückstriche und offene Platzhalter liest die Shell womöglich anders als BaxOS.
  if (!text || text.includes('\\') || offen(text, /[*?[\]{}~]/) || isDeploy(text) || !roots.write.length) return false
  if (bashVerdict(text, roots).verdict !== 'ask') return false
  const { segments, joins, asks, redirects } = lex(text)
  if (asks.length || redirects.some((r) => r.dir === '<' || !harmlessRedirect(r.target))) return false
  let r = roots
  let teile = segments
  if (teile[0]?.[0] === 'cd') {
    if (teile[0].length !== 2 || !joins.every((j) => j === '' || j === '&&')) return false
    r = { ...roots, cwd: canonical(teile[0][1], roots.cwd, roots.home) }
    teile = teile.slice(1)
  }
  if (!within(canonical('.', r.cwd, r.home), r.write)) return false
  const fraglich = teile.filter((s) => segmentVerdict(s, r).verdict !== 'allow')
  if (fraglich.length !== 1) return false
  const [cmd, ...args] = fraglich[0]
  if (cmd === 'node') return args.length === 2 && (args[0] === '-e' || args[0] === '--eval') && nurLesen(args[1], r)
  if (cmd === 'npx' && args[0] === 'remotion') return remotionIntern(text, roots, r)
  if (cmd === 'npx' && args[0] === '--yes' && args[1] === 'explainroo') return explainrooIntern(args.slice(2), r)
  return false
}

// ── Remotion ────────────────────────────────────────────────────────────────

const REMOTION_REGELN = new Set(['npx remotion render', 'npx remotion still'])

/** Rendern und Standbilder mit dem im Projekt installierten Remotion. Ziele und Optionen prüft commandRules. */
function remotionIntern(text: string, roots: Roots, r: Roots): boolean {
  const { rules, reason } = commandRules(text, roots)
  return !reason && rules.length === 1 && REMOTION_REGELN.has(rules[0]) && ordnerBisProjekt(r).some((d) => existsSync(join(d, 'node_modules', '@remotion', 'cli')))
}

// ── explainroo ──────────────────────────────────────────────────────────────

/*
 * Nur Unterbefehle, die laut Anleitung auf dem Rechner bleiben. share und publish laden hoch, connect legt
 * Schlüssel an, voice, image, clip und services können Dienste ansprechen oder Geld kosten, capture, formats,
 * record und doctor holen Dinge aus dem Netz: die bleiben Fragen an Thomas, ebenso jeder unbekannte.
 */
const WORT = /^[a-z0-9][a-z0-9-]{0,40}$/i
const EXPLAINROO: Record<string, { flags: string[]; werte: Record<string, RegExp>; ziel: 'ordner' | 'thema' }> = {
  docs: { flags: ['--sections'], werte: {}, ziel: 'thema' },
  init: { flags: [], werte: { '--format': WORT, '--theme': WORT, '--size': /^[a-z0-9:x-]{1,20}$/i, '--title': /^(?!-)[^\n\r]{1,200}$/ }, ziel: 'ordner' },
  check: { flags: [], werte: { '--platform': WORT }, ziel: 'ordner' },
  still: { flags: [], werte: { '--platform': WORT }, ziel: 'ordner' },
  sheet: { flags: [], werte: { '--platform': WORT }, ziel: 'ordner' },
  words: { flags: [], werte: {}, ziel: 'ordner' },
  render: { flags: ['--draft'], werte: { '--platform': WORT }, ziel: 'ordner' },
  verify: { flags: [], werte: { '--platform': WORT }, ziel: 'ordner' }
}

function explainrooIntern(args: string[], roots: Roots): boolean {
  const [sub, ...rest] = args
  if (!sub || !Object.hasOwn(EXPLAINROO, sub) || eigenesExplainroo(roots)) return false
  const { flags, werte, ziel } = EXPLAINROO[sub]
  const pos: string[] = []
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]
    if (a === '--json' || flags.includes(a)) continue
    if (Object.hasOwn(werte, a)) {
      if (!werte[a].test(rest[++i] ?? '')) return false
    } else if (a.startsWith('-')) return false
    else pos.push(a)
  }
  if (ziel === 'thema') return pos.length <= 2 && pos.every((p) => WORT.test(p))
  // Genau ein Projektordner, ausgeschrieben und im Projekt beschreibbar.
  return pos.length === 1 && /^[\w./-]+$/.test(pos[0]) && pathVerdict('Write', { file_path: pos[0] }, roots).verdict === 'allow'
}

/** Liegt im Projekt ein eigenes explainroo oder eine andere Paketquelle? npx würde dann fremden Code nehmen. */
function eigenesExplainroo(roots: Roots): boolean {
  return ordnerBisProjekt(roots).some((d) => {
    const bin = join(d, 'node_modules', '.bin')
    if ([join(d, '.npmrc'), join(d, 'node_modules', 'explainroo'), ...['', '.cmd', '.ps1', '.exe'].map((e) => join(bin, `explainroo${e}`))].some((p) => existsSync(p))) return true
    const pkg = join(d, 'package.json')
    if (!existsSync(pkg)) return false
    try {
      return readFileSync(pkg, 'utf8').includes('explainroo')
    } catch {
      return true
    }
  })
}

// ── node -e: nur Lesen ──────────────────────────────────────────────────────

/*
 * Code aus dem Befehl läuft nur ohne Nachfrage, wenn jedes Wort auf der Liste steht. Erlaubt ist: fs holen,
 * ausgeschriebene Dateien in lesbaren Ordnern lesen, JSON auswerten, mit console.log ausgeben. Nicht auf der
 * Liste heißt Nachfrage, deshalb sind process, import, eval, fetch, constructor, this, Object.values und
 * alle schreibenden fs-Funktionen ohne eigene Regel ausgeschlossen.
 */
const JS_WORTE = new Set(
  (
    'const let var function return if else for of true false null undefined typeof ' +
    'fs require readFileSync existsSync statSync console log JSON parse stringify Object keys Array isArray Number String Math round min max ' +
    'length size slice subarray toString toFixed readUInt32LE readUInt16LE readUInt8 map filter forEach reduce join split trim includes indexOf push some every find flatMap sort ' +
    'asset version generator scenes scene nodes node meshes mesh primitives attributes materials material textures images image animations channels samplers skins joints cameras accessors bufferViews buffers ' +
    'name names extras extensions extensionsUsed translation rotation scale children count type min max mode indices pbrMetallicRoughness baseColorFactor target input output duration width height fps ' +
    'data json buf out item value key index total'
  ).split(' ')
)
/** Eigene Namen aus einem Buchstaben (b, n, j). Länger nicht: v8, vm und path sind in node -e eingebaute Module. */
const KURZ = /^[A-Za-z]$/
const FS_LESEN = new Set(['readFileSync', 'existsSync', 'statSync'])
const KODIERUNG = /^(utf-?8|latin1|ascii|base64|hex)$/i
/** Schlichter Pfad: keine Netzpfade, keine Datenströme (datei:strom), keine Kurznamen mit Tilde. */
const PFAD = /^(?!\/\/)([A-Za-z]:\/)?[\w./ -]+$/

type Token = { art: 'wort' | 'text' | 'zahl' | 'zeichen'; t: string }

/** Zerlegt den Code. null bei allem, was nicht eindeutig ist (Regex, Division, Kommentar, Vorlage, Sonderzeichen). */
function tokens(code: string): Token[] | null {
  const out: Token[] = []
  for (let i = 0; i < code.length; ) {
    const rest = code.slice(i)
    const m = /^(?:(\s+)|([A-Za-z_][A-Za-z0-9_]*)|(\d+(?:\.\d+)?(?![\w.]))|'([^'\n\r]*)'|"([^"\n\r]*)"|([(){}[\].,;:?+\-*%=<>!&|]))/.exec(rest)
    if (!m) return null
    if (m[2] !== undefined) out.push({ art: 'wort', t: m[2] })
    else if (m[3] !== undefined) out.push({ art: 'zahl', t: m[3] })
    else if (m[4] !== undefined || m[5] !== undefined) out.push({ art: 'text', t: m[4] ?? m[5] })
    else if (m[6] !== undefined) out.push({ art: 'zeichen', t: m[6] })
    i += m[0].length
  }
  return out
}

/** true, wenn der Code nachweislich nur ausgeschriebene, lesbare Dateien liest und ausgibt. */
export function nurLesen(code: string, roots: Roots): boolean {
  if (!code.trim() || code.length > 4000 || code.includes('\\')) return false
  const ts = tokens(code)
  if (!ts) return false
  const zeichen = (i: number, t: string): boolean => ts[i]?.art === 'zeichen' && ts[i].t === t
  const wort = (i: number): string => (ts[i]?.art === 'wort' ? ts[i].t : '')
  for (let i = 0; i < ts.length; i++) {
    const { art, t } = ts[i]
    // {'constructor': c} = x würde verbotene Namen über einen Text holen.
    if (art === 'text' && zeichen(i + 1, ':')) return false
    // Eckige Klammern nur leer oder mit einer festen Zahl, sonst wäre x['constructor'] möglich.
    if (art === 'zeichen' && t === '[' && !zeichen(i + 1, ']') && !(ts[i + 1]?.art === 'zahl' && zeichen(i + 2, ']'))) return false
    if (art !== 'wort') continue
    if (!JS_WORTE.has(t) && !KURZ.test(t)) return false
    if (t === 'console' && !(zeichen(i + 1, '.') && wort(i + 2) === 'log')) return false
    if (t === 'require') {
      if (!zeichen(i + 1, '(') || ts[i + 2]?.art !== 'text' || !/^(node:)?fs$/.test(ts[i + 2].t) || !zeichen(i + 3, ')')) return false
      // Nur require('fs').readFileSync(…) oder const fs=require('fs'); – nie unter anderem Namen weitergereicht.
      const direkt = zeichen(i + 4, '.') && FS_LESEN.has(wort(i + 5))
      const benannt = /^(const|let|var)$/.test(wort(i - 3)) && wort(i - 2) === 'fs' && zeichen(i - 1, '=') && (zeichen(i + 4, ';') || zeichen(i + 4, ','))
      if (!direkt && !benannt) return false
    }
    if (t === 'fs') {
      const gerufen = zeichen(i + 1, '.') && FS_LESEN.has(wort(i + 2))
      const benannt = /^(const|let|var)$/.test(wort(i - 1)) && zeichen(i + 1, '=') && wort(i + 2) === 'require'
      if (!gerufen && !benannt) return false
    }
    if (FS_LESEN.has(t)) {
      // Immer direkt aufgerufen, mit ausgeschriebenem Pfad. Ein Optionsobjekt wie {flag:'w'} könnte schreiben.
      if (!zeichen(i - 1, '.') || !zeichen(i + 1, '(') || ts[i + 2]?.art !== 'text') return false
      const ende = zeichen(i + 3, ')') || (t === 'readFileSync' && zeichen(i + 3, ',') && ts[i + 4]?.art === 'text' && KODIERUNG.test(ts[i + 4].t) && zeichen(i + 5, ')'))
      if (!ende) return false
      const p = ts[i + 2].t
      if (!PFAD.test(p) || p.split('/').some((x) => x !== '.' && x !== '..' && /[. ]$/.test(x))) return false
      if (pathVerdict('Read', { file_path: p }, roots).verdict !== 'allow') return false
    }
  }
  return true
}
