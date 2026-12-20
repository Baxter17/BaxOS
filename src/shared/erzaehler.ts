/*
 * ERZÄHLER: Ein guter Erzähler erklärt das Thema, er liest nicht vor und beschreibt nicht die Animation. Er spricht wie
 * zu einem Freund, zählt nicht auf („Punkt 1“, „erstens“) und zitiert nichts. Diese Regeln gelten für Marketing (Brief),
 * Content (Drehbuch, Remotion) und den Kritiker. erzaehlerMaengel prüft einen Sprechtext ohne Modell.
 */

export const ERZAEHLER_REGEL = [
  'Erzähler: Er erklärt das Thema, er beschreibt nicht das Bild. Wie ein Freund, der sich auskennt und es dir in 15 Sekunden erklärt.',
  '- Fang mit der Kernaussage an: ein Satz, was der Vermieter danach weiß oder tut. Daraus schreibst du den Sprechtext am Stück und verteilst ihn erst dann auf die Szenen.',
  '- Er erklärt die Sache selbst: was es bedeutet, warum es wichtig ist, was man tun soll. Fachbegriffe des Themas (etwa Kaltmiete, Nebenkosten, Rendite) sagt er ruhig und erklärt sie in Alltagssprache.',
  '- Nie beschreiben, was sich im Bild bewegt oder erscheint: kein „der Ball rollt rein“, „jetzt taucht … auf“, „wird eingeblendet“, „fliegt ins Bild“. Die Animation zeigt es schon, der Erzähler sagt, was es heißt.',
  '- Bildtexte nicht Wort für Wort vorlesen. Dieselben Themenwörter in Bild und Ton sind gut; nur ganze Titel oder Zeilen nachsprechen ist Vorlesen.',
  '- Alltagssprache in Du-Form, kurze Sätze, wie gesprochen. Keine Werbefloskeln, kein Amtsdeutsch.',
  '- Keine Aufzählung ansagen: kein „Punkt 1“, „erstens“, „Schritt 2“, „Satz 3“, „Tipp Nummer …“. Übergänge wie im Gespräch („Und dann?“, „Das Gute:“).',
  '- Nichts zitieren und sich nicht selbst kommentieren: keine Anführungszeichen, kein „wie du hier siehst“, „in diesem Video“, „auf dem Bild“, „hier steht“.',
  '- Pausen setzt du mit <break time="0.8s" /> direkt im Text (höchstens 3 s je Zeichen), etwa nach einer Frage oder vor der Pointe. Wünscht Thomas andere Pausen, änderst du genau diese Zeichen und sprichst neu ein. sprache_erzeugen legt neben die MP3 eine Zeitliste (<name>.zeiten.json) mit Start, Ende und Pause nach jedem Satz; an ihr richtest du Schnitte und Einblendungen aus. Den Inhalt des Texts bestimmt das Thema, nie das Bild.',
  '- „Am Stück“ heißt am Stück schreiben, nicht zwingend am Stück einsprechen. Für genaue Pausen an Schnitten sprich lieber je Szene eine Datei ein.',
  '- Die Länge misst du am Platz in Sekunden; den Inhalt nimmst du aus dem Thema und der Kernaussage.',
  '- Prüfung: Wer nur den Ton hört, ohne Bild, muss das Thema verstehen. Beschreibt der Text vor allem, was zu sehen ist, ist er nicht natürlich.',
  '- Im Tutorial (YouTube, 16:9) spricht er je Kapitel am Stück und eine Datei je Kapitel. Er darf sagen, wo man klickt und warum („Tipp oben rechts auf Plus“), und Übergänge wie „Als Nächstes“ sind dort erlaubt. Was sich im Bild bewegt, beschreibt er auch dort nicht, und Kapitel zählt er nicht ab („Schritt 2“).'
].join('\n')

/** Format des Videos: Reel (Standard) oder Tutorial für YouTube. Im Tutorial sind Übergänge wie „Als Nächstes“ erlaubt. */
export type ErzaehlFormat = 'reel' | 'tutorial'

/*
 * PAUSEN: ElevenLabs (eleven_multilingual_v2) versteht Pausen-Zeichen im Text: <break time="0.8s" />, höchstens 3 s.
 * Sie sind kein Zitat und kein Text; die Prüfung übersieht sie, nur ihre Länge wird geprüft.
 */
export const PAUSE_MAX_SEK = 3
export const PAUSE_ZEICHEN = /<break\s+time\s*=\s*["']?(\d+(?:[.,]\d+)?)\s*(s|ms)["']?\s*\/?>/gi

/** Text ohne Pausen-Zeichen (für Prüfung und Untertitel). */
export function ohnePausen(text: string): string {
  return text.replace(PAUSE_ZEICHEN, ' ').replace(/[ \t]{2,}/g, ' ').trim()
}

/** Mängel der Pausen-Zeichen: zu lang, oder ein Tag, das ElevenLabs nicht kennt. */
export function pausenMaengel(text: string, wo = 'Sprechtext'): string[] {
  const out: string[] = []
  for (const m of text.matchAll(PAUSE_ZEICHEN)) {
    const sek = Number(m[1].replace(',', '.')) / (m[2].toLowerCase() === 'ms' ? 1000 : 1)
    if (!(sek > 0) || sek > PAUSE_MAX_SEK) out.push(`${wo}: Pause ${m[0]} ist zu lang. Höchstens ${PAUSE_MAX_SEK} s je Pausen-Zeichen.`)
  }
  const rest = text.replace(PAUSE_ZEICHEN, '')
  if (/<[^>]*>/.test(rest)) out.push(`${wo}: Unbekanntes Zeichen in spitzen Klammern. Für Pausen nur <break time="0.8s" />.`)
  return out
}

/** Aufzählungen, die man im Gespräch nie ansagt. */
const AUFZAEHLUNG = /\b(punkt|schritt|satz|tipp|teil|nummer|nr\.?|regel|fehler|grund)\s*(nummer\s*)?(\d+|eins|zwei|drei|vier|fünf)\b|\b(erstens|zweitens|drittens|viertens|fünftens|als erstes|als zweites|als nächstes|zum ersten|zum zweiten)\b|^\s*\d+[.)]\s/i
/** TUTORIAL: Wer eine Aufgabe zeigt, sagt natürlich „Als Erstes“ oder „Als Nächstes“. Nur das Abzählen bleibt ein Mangel. */
const AUFZAEHLUNG_TUTORIAL = /\b(punkt|schritt|satz|tipp|teil|nummer|nr\.?|regel|fehler|grund)\s*(nummer\s*)?(\d+|eins|zwei|drei|vier|fünf)\b|\b(erstens|zweitens|drittens|viertens|fünftens)\b|^\s*\d+[.)]\s/i
/** Kommentar über das Video statt Erzählung. */
const SELBSTBEZUG = /\b(wie (du|ihr|man) (hier |oben |unten )?(sehen kannst|siehst|seht|sieht)|in diesem (video|reel|clip)|auf (dem|diesem) bild|hier steht|da steht|im bild (steht|siehst)|wie (oben|unten) (zu sehen|gezeigt)|dieses (video|reel) zeigt|folie)\b/i
/**
 * Beschreibung der Animation statt Erklärung des Themas („der Ball rollt rein“, „jetzt taucht … auf“). Nur Hinweis.
 * Nur klare Bewegungsverben (nicht „fallen an“, „wachsen“, die im Thema vorkommen); \p{L}-Grenzen, weil \b vor Umlauten versagt.
 */
const BILDBESCHREIBUNG = /(?<!\p{L})(rollt|rollen|fliegt|fliegen|hüpft|hüpfen|ploppt|ploppen|poppt|poppen|gleitet|gleiten|schiebt sich|schieben sich|dreht sich|drehen sich|zoomt|blinkt|blinken|leuchtet auf|leuchten auf|tauch(?:t|en)(?:\s+[\p{L}\d-]+){0,4}\s+auf|eingeblendet|ausgeblendet|blendet ein|kommt ins bild|kommen ins bild|ins bild (?:rollt|fliegt|kommt|gleitet))(?!\p{L})(\s+(rein|herein|hinein|raus|heraus|ein|weg|hoch|runter|ins bild|aus dem bild)(?!\p{L}))?/iu

/** Zitate im Sprechtext („…“, "…", ‚…‘, »…«). */
const ZITAT = /[„“"»«‚‘]/

const worte = (s: string): string[] =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9äöüß\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3)

/** Anteil der Wörter des Sprechtexts, die wortgleich im Bild stehen (0 bis 1). */
export function vorleseAnteil(sprecher: string, bild: string): number {
  const s = worte(sprecher)
  if (s.length < 3) return 0
  const b = new Set(worte(bild))
  if (!b.size) return 0
  return s.filter((w) => b.has(w)).length / s.length
}

/** Ab diesem Anteil liest der Erzähler das Bild vor. */
export const VORLESE_GRENZE = 0.6

/**
 * Mängel eines Sprechtexts. bild: Texte, die zur selben Zeit im Bild stehen (Titel, Zeile 2, Liste). wo: Präfix für
 * die Meldung, etwa „Szene 3“. format: im Tutorial sind „Als Erstes“ und „Als Nächstes“ erlaubt. Leer, wenn der Text erzählt.
 */
export function erzaehlerMaengel(sprecher: string, bild = '', wo = 'Sprechtext', format: ErzaehlFormat = 'reel'): string[] {
  const out: string[] = pausenMaengel(sprecher, wo)
  const t = ohnePausen(sprecher.replace(/<[^>]*>/g, ' '))
  if (!t) return out
  const a = (format === 'tutorial' ? AUFZAEHLUNG_TUTORIAL : AUFZAEHLUNG).exec(t)
  if (a) out.push(`${wo}: „${a[0].trim()}“ sagt eine Aufzählung an. Erzähl den Übergang wie im Gespräch.`)
  const z = SELBSTBEZUG.exec(t)
  if (z) out.push(`${wo}: „${z[0].trim()}“ kommentiert das Video. Erzähl die Sache selbst.`)
  const b = BILDBESCHREIBUNG.exec(t)
  if (b) out.push(`${wo}: „${b[0].trim()}“ beschreibt die Animation. Erklär stattdessen das Thema: was es bedeutet, warum es wichtig ist.`)
  if (ZITAT.test(t)) out.push(`${wo}: Anführungszeichen. Der Erzähler zitiert nicht, auch nicht sich selbst oder den Bildtext.`)
  if (bild.trim() && vorleseAnteil(t, bild) >= VORLESE_GRENZE) out.push(`${wo}: Der Erzähler liest den Bildtext vor („${bild.replace(/\s+/g, ' ').trim().slice(0, 60)}“). Erklär, was es bedeutet, statt die Zeile nachzusprechen.`)
  return out
}

/** Mängel über den ganzen Erzähltext: gleicher Satzanfang in fast jeder Zeile klingt wie eine Liste. */
export function erzaehlerFluss(zeilen0: string[]): string[] {
  const zeilen = zeilen0.map(ohnePausen)
  const anfang = zeilen.map((z) => z.toLowerCase().replace(/[^a-z0-9äöüß\s]/g, ' ').trim().split(/\s+/)[0]).filter(Boolean)
  if (anfang.length < 4) return []
  const zahl = new Map<string, number>()
  for (const w of anfang) zahl.set(w, (zahl.get(w) ?? 0) + 1)
  const [w, n] = [...zahl.entries()].sort((a, b) => b[1] - a[1])[0]
  return n >= Math.ceil(anfang.length * 0.6) ? [`Erzähler: ${n} von ${anfang.length} Sätzen beginnen mit „${w}“. Das klingt wie eine Liste, nicht wie eine Geschichte.`] : []
}

export interface SatzZeit {
  satz: string
  von: number
  bis: number
  /** Stille bis zum nächsten Satz (Sekunden), beim letzten 0. */
  pauseDanach: number
}

const r2 = (n: number): number => Math.round(n * 100) / 100

/**
 * Sätze mit Start und Ende aus der Zeichen-Ausrichtung von ElevenLabs. Pausen-Zeichen und andere Tags zählen nicht
 * als Text. Ein Satz endet an . ! ? oder … vor Leerraum oder am Ende.
 */
export function satzZeiten(al: { characters: string[]; character_start_times_seconds: number[]; character_end_times_seconds: number[] }): SatzZeit[] {
  const n = Math.min(al.characters.length, al.character_start_times_seconds.length, al.character_end_times_seconds.length)
  const saetze: { satz: string; von: number; bis: number }[] = []
  let buf = ''
  let von = -1
  let bis = 0
  let tag = false
  const fertig = (): void => {
    const t = buf.replace(/\s+/g, ' ').trim()
    if (t && von >= 0) saetze.push({ satz: t, von: r2(von), bis: r2(bis) })
    buf = ''
    von = -1
  }
  for (let i = 0; i < n; i++) {
    const c = al.characters[i]
    if (c === '<') tag = true
    if (tag) {
      if (c === '>') tag = false
      continue
    }
    if (/\S/.test(c)) {
      if (von < 0) von = al.character_start_times_seconds[i]
      bis = al.character_end_times_seconds[i]
    }
    buf += c
    const naechstes = i + 1 < n ? al.characters[i + 1] : ' '
    if (/[.!?…]/.test(c) && /[\s<]/.test(naechstes)) fertig()
  }
  fertig()
  return saetze.map((x, i) => ({ ...x, pauseDanach: i + 1 < saetze.length ? r2(Math.max(0, saetze[i + 1].von - x.bis)) : 0 }))
}

/** Kurzfassung der Zeitliste für die Antwort an das Team. */
export function satzZeitenText(z: SatzZeit[]): string {
  const f = (n: number): string => n.toFixed(2).replace('.', ',')
  return z.map((x, i) => `${i + 1}. ${f(x.von)}–${f(x.bis)} s${x.pauseDanach ? `, Pause ${f(x.pauseDanach)} s` : ''}: ${x.satz.slice(0, 60)}${x.satz.length > 60 ? '…' : ''}`).join('\n')
}
