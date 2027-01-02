import type { Arbeit, ChatMessage, Schritt } from './types'

/*
 * EINE ZEILE: Was ein Team gerade tut, steht im Chat in einer einzigen Zeile („Liest Hud.luau · 2 Min · 5 Schritte“),
 * aufklappbar zu den Schritten in normaler Sprache. Freigaben und technische Meldungen gehören in diese Schritte statt
 * als eigene Zeilen in den Chat. Dieselben Regeln klappen die Protokollzeilen alter Chats zusammen.
 */

/** So viele Schritte hebt eine Zeile auf. Gezählt wird weiter. */
export const SCHRITTE_MAX = 200

/** Ein Schritt ohne Uhrzeit, dazu der Satz für „läuft gerade“. */
export type NeuerSchritt = Omit<Schritt, 'at'> & { jetzt?: string }

const datei = (p: string): string => p.split(/[\\/]/).filter(Boolean).pop() ?? ''
const kurz = (s: string, n: number): string => {
  const t = s.replace(/\s+/g, ' ').trim()
  return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t
}
const satz = (jetzt: string, was: string, art: Schritt['art'] = 'sonst'): NeuerSchritt => ({ art, was, jetzt })

/** Werkzeuge von BaxOS: [läuft gerade, erledigt]. null = nicht der Rede wert. */
const BAXOS: Record<string, [string, string] | null> = {
  ask_approval: null,
  todo_list: null,
  todo_done: null,
  chat_list: null,
  chat_read: ['Liest in einem anderen Chat nach', 'In einem anderen Chat nachgelesen'],
  chat_note: ['Hinterlässt eine Notiz in einem anderen Chat', 'Notiz in einem anderen Chat hinterlassen'],
  auftrag_an_team: ['Gibt einen Teil an ein anderes Team', 'Teil an ein anderes Team gegeben'],
  artifact_save: ['Legt das Ergebnis im Board ab', 'Ergebnis im Board abgelegt'],
  artifact_update: ['Überarbeitet das Ergebnis im Board', 'Ergebnis im Board überarbeitet'],
  baustein_get: ['Sieht sich die Bausteine der Marke an', 'Bausteine der Marke angesehen'],
  board_add: ['Legt eine Karte im Board ab', 'Karte im Board abgelegt'],
  board_get: ['Sieht sich eine Karte im Board an', 'Karte im Board angesehen'],
  board_search: ['Sucht im Board', 'Im Board gesucht'],
  calendar_list: ['Sieht in den Kalender', 'Im Kalender nachgesehen'],
  calendar_create: ['Trägt einen Termin ein', 'Termin eingetragen'],
  calendar_update: ['Ändert einen Termin', 'Termin geändert'],
  calendar_delete: ['Löscht einen Termin', 'Termin gelöscht'],
  image_generate: ['Erzeugt Bilder', 'Bilder erzeugt'],
  image_import: ['Holt ein Bild', 'Bild geholt'],
  klang_erzeugen: ['Erzeugt einen Klang', 'Klang erzeugt'],
  sprache_erzeugen: ['Spricht den Text ein', 'Text eingesprochen'],
  stimmen_liste: ['Sucht eine Stimme aus', 'Stimme ausgesucht'],
  merksatz_speichern: ['Merkt sich etwas', 'Etwas gemerkt'],
  modell_import: ['Holt ein 3D-Modell', '3D-Modell geholt'],
  quellen_belegen: ['Prüft die Quellen', 'Quellen geprüft'],
  remotion_rendern: ['Rendert das Video', 'Video gerendert'],
  skript_speichern: ['Speichert das Skript', 'Skript gespeichert'],
  skript_lesen: ['Liest das Skript', 'Skript gelesen'],
  skript_liste: ['Sieht die Skripte durch', 'Skripte durchgesehen'],
  video_ansehen: ['Sieht sich das Video an', 'Video angesehen'],
  video_bewerten: ['Bewertet das Video', 'Video bewertet'],
  video_kritik: ['Lässt das Video prüfen', 'Video prüfen lassen'],
  video_probe: ['Macht Probebilder', 'Probebilder gemacht'],
  video_drehbuch: ['Schreibt das Drehbuch', 'Drehbuch geschrieben'],
  video_rendern: ['Rendert das Video', 'Video gerendert'],
  voraussetzungen_pruefen: ['Prüft die Voraussetzungen', 'Voraussetzungen geprüft'],
  blender_szene: ['Baut die 3D-Szene', '3D-Szene gebaut'],
  blender_probe: ['Macht ein Probebild in Blender', 'Probebild in Blender gemacht'],
  blender_render: ['Rendert in Blender', 'In Blender gerendert'],
  blender_modell: ['Baut das 3D-Modell', '3D-Modell gebaut']
}

/** Nach dem ersten Wort eines unbekannten Werkzeugs: was es tut, mit dem Dienst dahinter. */
function dienstSchritt(dienst: string, werkzeug: string, hinweis: string): NeuerSchritt {
  const w = werkzeug.toLowerCase()
  const nach = hinweis ? ` nach „${kurz(hinweis, 60)}“` : ''
  if (/search|find|query|suche/.test(w)) return satz(`Sucht in ${dienst}${nach}`, `In ${dienst}${nach} gesucht`)
  if (/generate|render|create_(image|video|speech|audio)|erzeug/.test(w)) return satz(`Erzeugt etwas mit ${dienst}`, `Mit ${dienst} erzeugt`)
  if (/screenshot|capture|snapshot/.test(w)) return satz(`Sieht sich ${dienst} an`, `Bild aus ${dienst} angesehen`)
  if (/get|list|read|inspect|status|info|tree|lesen/.test(w)) return satz(`Sieht in ${dienst} nach`, `In ${dienst} nachgesehen`)
  if (/create|insert|add|update|edit|write|set|upload|import|anlegen/.test(w)) return satz(`Ändert etwas in ${dienst}`, `In ${dienst} geändert`)
  return satz(`Arbeitet in ${dienst}`, `In ${dienst} gearbeitet`)
}

/** Ein Befehl in normaler Sprache. */
function befehlSchritt(befehl: string): NeuerSchritt | null {
  const c = befehl.trim().replace(/^(cd\s+("[^"]*"|\S+)\s*(&&|;)\s*)+/, '')
  // Commit-Texte und Suchwörter dürfen nicht entscheiden, was der Befehl ist.
  const k = c.replace(/"[^"]*"|'[^']*'/g, '').toLowerCase()
  if (/^git\b/.test(k)) {
    if (/^git (-c \S+ )*add\b/.test(k)) return null
    if (/\bcommit\b/.test(k)) return satz('Sichert den Stand', 'Stand gesichert')
    if (/\bpush\b/.test(k)) return satz('Lädt den Stand hoch', 'Stand hochgeladen')
    return satz('Sieht sich die Änderungen an', 'Änderungen angesehen')
  }
  if (/^gh\b/.test(k)) return satz('Sieht auf GitHub nach', 'Auf GitHub nachgesehen')
  if (/^(ls|dir|cat|type|head|tail|find|grep|rg|wc|pwd|tree|sed -n|awk|get-content|get-childitem|select-string|test-path|echo)\b/.test(k)) return satz('Sieht im Projekt nach', 'Im Projekt nachgesehen')
  if (/\b(npm|pnpm|yarn) (i|ci|install|add)\b|\bpub get\b|\bpip3? install\b/.test(k)) return satz('Installiert Pakete', 'Pakete installiert')
  if (/\b(tsc|typecheck|analyze|eslint|lint|selene|luau-lsp|stylua)\b/.test(k)) return satz('Prüft den Code', 'Code geprüft')
  if (/\b(vitest|jest|pytest|tests?)\b|[\\/.]test\b/.test(k)) {
    const namen = [...new Set([...c.matchAll(/([\w-]+)\.(?:test|spec)\.\w+|\btests?[\\/]([\w-]+)\.\w+/g)].map((m) => m[1] ?? m[2]))].slice(0, 3)
    return satz('Lässt die Tests laufen', `Tests gestartet${namen.length ? `: ${namen.join(', ')}` : ''}`)
  }
  if (/\bremotion\b/.test(k)) return satz('Rendert das Video', 'Video gerendert')
  if (/\bffmpeg|\bffprobe/.test(k)) return satz('Bearbeitet das Video', 'Video bearbeitet')
  if (/\bdeploy\b/.test(k)) return satz('Stellt online', 'Online gestellt')
  if (/\bbuild\b/.test(k)) return satz('Baut das Projekt', 'Projekt gebaut')
  const name = kurz(c.split(/\s+/).slice(0, 2).join(' '), 40)
  return name ? satz('Führt einen Befehl aus', `Befehl ausgeführt: ${name}`) : null
}

/** Ein Werkzeugaufruf als Schritt in normaler Sprache. hinweis kommt aus werkzeugHinweis. null = gehört nicht in die Liste. */
export function werkzeugSchritt(name: string, hinweis = ''): NeuerSchritt | null {
  const d = datei(hinweis)
  switch (name) {
    case 'Read':
    case 'NotebookRead': {
      if (/^skill\.md$/i.test(d)) {
        const skill = hinweis.split(/[\\/]/).filter(Boolean).slice(-2)[0]
        return satz('Liest eine Anleitung', `Anleitung „${skill}“ gelesen`)
      }
      return { art: 'lesen', was: d || 'Datei', jetzt: `Liest ${d || 'eine Datei'}` }
    }
    case 'Edit':
    case 'Write':
    case 'MultiEdit':
    case 'NotebookEdit':
      return { art: 'aendern', was: d || 'Datei', jetzt: `Ändert ${d || 'eine Datei'}` }
    case 'Glob':
    case 'Grep':
      return satz('Sucht im Projekt', 'Im Projekt gesucht')
    case 'Bash':
    case 'PowerShell':
      return befehlSchritt(hinweis)
    case 'WebSearch':
      return satz(hinweis ? `Sucht im Netz nach „${kurz(hinweis, 60)}“` : 'Sucht im Netz', hinweis ? `Im Netz nach „${kurz(hinweis, 60)}“ gesucht` : 'Im Netz gesucht')
    case 'WebFetch':
      return satz(hinweis ? `Liest ${hinweis}` : 'Liest eine Webseite', hinweis ? `${hinweis} gelesen` : 'Webseite gelesen')
    case 'Skill':
      return satz('Liest eine Anleitung', hinweis ? `Anleitung „${kurz(hinweis, 40)}“ gelesen` : 'Anleitung gelesen')
    case 'Task':
    case 'Agent':
      return satz('Lässt einen Helfer mitarbeiten', 'Helfer eingesetzt')
  }
  const m = /^mcp__(.+?)__(.+)$/.exec(name)
  // ToolSearch, TodoWrite und Ähnliches: Verwaltung des Agenten, kein Schritt.
  if (!m) return null
  if (m[1] === 'baxos') {
    const s = BAXOS[m[2]]
    if (s === null) return null
    if (s) return satz(s[0], s[1])
    if (m[2].startsWith('figma_') || m[2] === 'design_get') return satz('Sieht in Figma nach', 'In Figma nachgesehen')
    if (m[2].startsWith('canvas_')) return satz('Arbeitet auf dem Canvas', 'Auf dem Canvas gearbeitet')
    if (m[2].startsWith('studio_')) return satz('Arbeitet im Studio', 'Im Studio gearbeitet')
    return satz('Arbeitet in BaxOS', 'In BaxOS gearbeitet')
  }
  return dienstSchritt(/chrome|browser/i.test(m[1]) ? 'Chrome' : m[1].replace(/^(plugin|claude_ai)_/, '').replace(/[_-]+/g, ' ').trim(), m[2], hinweis)
}

/**
 * Reine Ansage vor einem Werkzeugaufruf („Ich sehe mir jetzt die Datei an.“): gehört in die Schritte, nicht als
 * Nachricht in den Chat. Erkenntnisse, Antworten und alles Längere bleiben Nachrichten.
 */
export function istAnsage(text: string): boolean {
  const t = text.trim()
  if (!t) return true
  if (t.length > 160 || /\n/.test(t) || t.includes('?')) return false
  if (/[.!…]\s+\S/.test(t.replace(/\b(z|d|u)\. ?(B|h|a)\./g, ''))) return false
  if (/:$/.test(t) && t.length <= 90) return true
  return /^((gut|ok|okay|alles klar|perfekt|super)[,.!]?\s+)?((jetzt|nun|als nächstes|zuerst|dann|danach|erst|weiter)\s+([a-zäöüß]+e\s+ich|noch|geht)\b|ich\s+(schaue|sehe|lese|prüfe|suche|starte|öffne|hole|beginne|fange|lasse|mache|teste|baue|schreibe|passe|ändere|sichere|committe|werde)\b|let me\b|now\b|next\b|i'll\b|i will\b)/i.test(t)
}

/** Aus „Automatisch geprüft und freigegeben: …“ alter Chats: welcher Schritt dahintersteckte. */
function freigabeSchritt(was: string): NeuerSchritt {
  const m = /^(\S+) → (\S+) ausführen\./.exec(was)
  return (m ? werkzeugSchritt(`mcp__${m[1]}__${m[2]}`) : befehlSchritt(was)) ?? satz('', 'Stand gesichert')
}

const FREIGABE = /^(?:Automatisch geprüft und freigegeben|Automatisch freigegeben(?: \(Erzeugung\))?|Mit der Anfrage freigegeben|Für diese Aufgabe erlaubt|Intern, ohne Freigabe): ([\s\S]*)$/

/** Meldungen, die nur wiederholen, was direkt darüber steht (Ergebnis oder Antwort auf eine Änderung). */
const ENDE = /^(Fertig\.|Prüfung bestanden(?: nach \d+ Nachbesserung\(en\))?\.|Im Projekt hat sich nichts geändert\. Es gibt nichts zu pushen\.|Deine Änderung ist beim Team\. .*)$/

/**
 * Technische Meldung, die in die Schritte gehört statt als Zeile in den Chat. null = bleibt sichtbar (Fragen,
 * Entscheidungen, Warten, Fehler, Auslieferung). was leer = entfällt ganz.
 */
export function leiserSchritt(text: string): NeuerSchritt | null {
  const t = text.trim()
  const frei = FREIGABE.exec(t)
  if (frei) return { art: 'frei', was: kurz(frei[1], 200) }
  if (ENDE.test(t)) return { art: 'sonst', was: '' }
  if (/^Plan steht\b/.test(t)) return satz('', 'Plan gemacht')
  // Folgt auf den Satz noch ein Hinweis (etwa ungesicherte Änderungen), bleibt die Meldung sichtbar.
  if (/^Arbeits-Branch \S+ (im Projekt .+?\.|im Projektordner, .*arbeiten darauf weiter\.)$/.test(t)) return satz('', 'Eigenen Stand angelegt')
  if (/^Weiter auf \S+ (im Projektordner|in der Arbeitskopie dieses Chats)\.$/.test(t)) return satz('', 'Auf dem Stand dieses Chats weitergemacht')
  if (/^Workflow „.*“ gestartet/.test(t)) return satz('', 'Workflow gestartet')
  if (/^Viele Arbeitsschritte: /.test(t)) return satz('', 'Längere Arbeit, macht weiter')
  if (/^In der Arbeitskopie (ist|sind) noch .*sichert sie jetzt\.$/.test(t)) return satz('Sichert den Stand', 'Stand gesichert')
  if (/^Projektprüfung grün: /.test(t)) return satz('', kurz(t.replace(/^Projektprüfung grün: /, 'Projekt geprüft: ').replace(/\.$/, ''), 120), 'pruefen')
  if (/^Render gestartet: /.test(t)) return satz('Rendert das Video', 'Render gestartet')
  if (/^(Rendern|Zusammensetzen): Bild \d+ von \d+/.test(t)) return satz(t.replace(/\.$/, ''), 'Video gerendert')
  if (/^Die bisherige Sitzung des Agenten war nicht mehr da\./.test(t)) return satz('', 'Neu angesetzt, der Plan gilt weiter')
  if (/^Die Antwort des Kritikers.* war nicht lesbar\./.test(t)) return satz('', 'Zweite Prüfung war nicht lesbar', 'pruefen')
  if (/^(Nachbesserung nötig:|[\s\S]* Zurück ans Team \(\d+ von \d+\):)\n/.test(t)) {
    const punkte = t.split('\n').filter((l) => /^\s*•/.test(l)).map((l) => l.replace(/^\s*•\s*/, ''))
    return satz('Bessert nach', `Nachgebessert${punkte[0] ? `: ${kurz(punkte[0], 110)}${punkte.length > 1 ? ` (und ${punkte.length - 1} mehr)` : ''}` : ''}`, 'pruefen')
  }
  return null
}

/** Meldung der Kritiker (who „Kritik“): steht in der Leiste und in den Schritten, nicht als Zeile. */
const istKritik = (m: Pick<ChatMessage, 'who'>): boolean => m.who === 'Kritik'

/** Wie leiserSchritt, mit Absender. Meldungen mit Bildern bleiben immer. */
export function leiseMeldung(m: Pick<ChatMessage, 'role' | 'who' | 'text' | 'images'>): NeuerSchritt | null {
  if (m.role !== 'note' || m.images?.length) return null
  return leiserSchritt(m.text) ?? (istKritik(m) ? satz('Prüft das Ergebnis', 'Ergebnis geprüft', 'pruefen') : null)
}

/** Schritte, die in der Zeile zählen. Freigaben und Ansagen sind keine eigene Arbeit. */
export const zaehlt = (s: Pick<Schritt, 'art'>): boolean => s.art !== 'frei' && s.art !== 'sagt'

const liste = (a: string[]): string => (a.length < 2 ? (a[0] ?? '') : `${a.slice(0, -1).join(', ')} und ${a[a.length - 1]}`)

/** Die aufgeklappte Liste: gleiche Schritte hintereinander stehen in einer Zeile, Freigaben zusammen in der letzten. */
export function schrittZeilen(schritte: Schritt[]): { at: string; text: string }[] {
  const out: { at: string; text: string }[] = []
  const frei = schritte.filter((s) => s.art === 'frei')
  const rest = schritte.filter((s) => s.art !== 'frei')
  for (let i = 0; i < rest.length; ) {
    const s = rest[i]
    let k = i + 1
    const dateien = s.art === 'lesen' || s.art === 'aendern'
    while (k < rest.length && rest[k].art === s.art && rest[k].fehler === s.fehler && (dateien || rest[k].was === s.was)) k++
    const ende = s.fehler ? ' (hat nicht geklappt)' : ''
    if (dateien) {
      const namen = [...new Set(rest.slice(i, k).map((x) => x.was))]
      out.push({ at: s.at, text: `${namen.length > 3 ? `${namen.length} Dateien` : liste(namen)} ${s.art === 'lesen' ? 'gelesen' : 'geändert'}${ende}` })
    } else {
      // Prüfungen und Ansagen stehen einmal da, Wiederholungen von Arbeit mit Anzahl.
      out.push({ at: s.at, text: k - i > 1 && s.art === 'sonst' ? `${k - i} Mal ${s.was}${ende}` : s.was + ende })
    }
    i = k
  }
  if (frei.length) out.push({ at: frei[frei.length - 1].at, text: `${frei.length === 1 ? '1 Schritt' : `${frei.length} Schritte`} automatisch geprüft und freigegeben` })
  return out
}

/** „40 Sek“, „7 Min“, „1 Std 5 Min“. */
export function arbeitsDauer(ms: number): string {
  const sek = Math.max(0, Math.floor(ms / 1000))
  if (sek < 60) return `${sek} Sek`
  const min = Math.floor(sek / 60)
  return min < 60 ? `${min} Min` : `${Math.floor(min / 60)} Std${min % 60 ? ` ${min % 60} Min` : ''}`
}

export const schritteText = (n: number): string => `${n} ${n === 1 ? 'Schritt' : 'Schritte'}`

/**
 * Nachricht in den Verlauf einsetzen, in BaxOS und im Fenster gleich: Die laufende Arbeitszeile steht immer ganz unten,
 * neue Nachrichten rutschen davor. Ist die Arbeit fertig, bleibt sie, wo sie ist, und das Ergebnis folgt darunter.
 */
export function einsetzen(messages: ChatMessage[], m: ChatMessage): ChatMessage[] {
  const i = messages.findIndex((x) => x.id === m.id)
  if (m.arbeit) {
    if (i < 0) return [...messages, m]
    return m.arbeit.fertig ? messages.map((x, k) => (k === i ? m : x)) : [...messages.slice(0, i), ...messages.slice(i + 1), m]
  }
  if (i >= 0) return messages
  const letzte = messages[messages.length - 1]
  return letzte?.arbeit && !letzte.arbeit.fertig ? [...messages.slice(0, -1), m, letzte] : [...messages, m]
}

/** Nach einem Neustart läuft nichts mehr: offene Arbeitszeilen schließen. */
export const abschliessen = (m: ChatMessage): ChatMessage => (m.arbeit && !m.arbeit.fertig ? { ...m, arbeit: { ...m.arbeit, fertig: true, jetzt: undefined, bis: m.arbeit.schritte[m.arbeit.schritte.length - 1]?.at ?? m.arbeit.von } } : m)

/** Verlauf für die Anzeige: Protokollzeilen alter Chats klappen zu einer Arbeitszeile zusammen. */
export function falten(messages: ChatMessage[]): ChatMessage[] {
  const out: ChatMessage[] = []
  let lauf: ChatMessage[] = []
  const ab = (): void => {
    const schritte: Schritt[] = lauf.flatMap((m) => {
      const s = leiseMeldung(m)!
      const { jetzt: _jetzt, ...rein } = s.art === 'frei' ? freigabeSchritt(s.was) : s
      return rein.was ? [{ ...rein, at: m.at }] : []
    })
    if (schritte.length) {
      const arbeit: Arbeit = { von: lauf[0].at, bis: lauf[lauf.length - 1].at, fertig: true, schritte, anzahl: schritte.length }
      out.push({ id: `arbeit-${lauf[0].id}`, role: 'note', text: '', at: lauf[0].at, arbeit })
    }
    lauf = []
  }
  for (const m of messages) {
    if (leiseMeldung(m)) lauf.push(m)
    else {
      ab()
      out.push(m)
    }
  }
  ab()
  return out
}

/** Der Anfang eines Textfelds aus JSON, das noch geschrieben wird: so steht die Antwort schon da, bevor der Plan fertig ist. */
export function teilFeld(json: string, feld: string): string {
  const m = new RegExp(`"${feld}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)`).exec(json)
  if (!m) return ''
  // Ein halbes \\u-Zeichen am Ende wartet auf den Rest.
  const roh = m[1].replace(/\\u[0-9a-fA-F]{0,3}$/, '')
  try {
    return JSON.parse(`"${roh.replace(/\n/g, '\\n').replace(/\t/g, '\\t')}"`) as string
  } catch {
    return ''
  }
}
