import { erzaehlerFluss, erzaehlerMaengel, type ErzaehlFormat } from '../shared/erzaehler'
import { istVideotyp, type Videotyp } from '../shared/videotypen'
import { STIMME_ID, stimmenLaden, type Stimme } from './stimmen'

/*
 * VORAUSSETZUNGEN: Vor einem Video-Brief mit Erzähler prüft BaxOS selbst, ob der Weg frei ist: Schlüssel, Stimme im
 * Konto, Guthaben, Render-Weg und (geschätzt) ob der Sprechtext in die Länge passt. Ein Auftrag an Content mit
 * Erzähler geht erst nach dieser Prüfung raus, und ihr Ergebnis steht im Auftrag. Fehlt etwas, braucht der Auftrag
 * einen Plan B. So schreibt niemand einen Brief mit einer Stimme, die gar nicht erzeugt werden kann.
 */

/** Gesprochene Wörter je Sekunde (Deutsch, ElevenLabs, ruhiges Tempo). Nur für die Schätzung. */
export const WORTE_JE_SEKUNDE = 2.5
/** So viel länger darf der Text sein, bevor er als zu lang gilt (der Brief erlaubt höchstens 8 % Tempo). */
export const TEMPO_SPIELRAUM = 1.08
/** So lange gilt eine Prüfung für Aufträge derselben Aufgabe. */
export const PRUEFUNG_GILT_MS = 6 * 60 * 60 * 1000

/** Erzähler, Stimme oder Sprechtext im Auftrag: dann braucht er die Prüfung. */
export const ERZAEHLER = /\b(erzähler\w*|sprecher\w*|stimme|stimmen-id|stimmwahl|voice ?over|sprechtext\w*|sprechskript\w*|off-text|vertonung|vertonen|einsprechen)\b/i
export const PLAN_B = /plan b|ersatzstimme|ersatz-stimme|ohne erzähler|falls .{0,40}(nicht|fehlt)/i

/*
 * TUTORIAL: Neben Reels (Sekunden) gibt es YouTube-Tutorials (2 bis 8 Minuten, je Kapitel eine Sprechdatei). Die
 * Grenzen hängen am Format, damit ein Tutorial mit 3.000 bis 6.000 Zeichen Sprechtext nicht als zu lang gilt.
 */
export type VideoFormat = ErzaehlFormat
export const FORMAT_GRENZEN: Record<VideoFormat, { zeichen: number; dauer: number }> = {
  reel: { zeichen: 5000, dauer: 600 },
  tutorial: { zeichen: 12000, dauer: 900 }
}
/** Tutorial-Länge in Sekunden (Sprechdauer, geschätzt). Länger wird eine Reihe. */
export const TUTORIAL_SEK = { min: 60, max: 8 * 60 }
/** Höchstens so viele Zeichen nimmt sprache_erzeugen je Aufruf (Schema in agentWorker.ts). */
export const ZEICHEN_JE_DATEI = 2500

export interface VoraussetzungsEingabe {
  stimme?: string
  sprechtext?: string
  /** Platz für den Sprechtext in Sekunden. */
  dauer?: number
  weg?: 'video_rendern' | 'remotion'
  /** reel (Standard) oder tutorial (YouTube, 16:9, Kapitel durch Leerzeilen getrennt). */
  format?: VideoFormat
  /** VIDEOTYP: Im Dialog gelten die Regeln für den Erzähler nicht, und jede Person braucht eine eigene Stimme. */
  typ?: Videotyp
  /** Weitere Stimmen neben stimme (Dialog: je Person eine). */
  weitereStimmen?: string[]
}

/** Eingabe aus den Parametern des Werkzeugs, auf die Grenzen des Formats gekürzt. */
export function voraussetzungsEingabe(p: Record<string, unknown>): VoraussetzungsEingabe {
  const format: VideoFormat = p.format === 'tutorial' ? 'tutorial' : 'reel'
  const g = FORMAT_GRENZEN[format]
  const stimme = typeof p.stimme === 'string' && p.stimme.trim() ? p.stimme.trim() : undefined
  const weg = p.weg === 'remotion' || p.weg === 'video_rendern' ? p.weg : format === 'tutorial' ? 'remotion' : 'video_rendern'
  return {
    ...(stimme ? { stimme } : {}),
    ...(typeof p.sprechtext === 'string' ? { sprechtext: p.sprechtext.slice(0, g.zeichen) } : {}),
    ...(typeof p.dauer === 'number' && p.dauer > 0 ? { dauer: Math.min(p.dauer, g.dauer) } : {}),
    weg,
    format,
    ...(format === 'reel' && istVideotyp(p.videotyp) ? { typ: p.videotyp } : {}),
    ...(Array.isArray(p.weitere_stimmen) ? { weitereStimmen: [...new Set(p.weitere_stimmen.filter((x): x is string => typeof x === 'string').map((x) => x.trim()).filter((x) => x && x !== stimme))].slice(0, 4) } : {})
  }
}

/** Kapitel eines Tutorial-Sprechtexts: durch Leerzeilen getrennt. */
export function kapitelTexte(text: string): string[] {
  return text
    .split(/\r?\n\s*\r?\n/)
    .map((x) => x.trim())
    .filter(Boolean)
}

export interface VoraussetzungsDeps {
  key: string | null
  standardStimme: string
  ffmpeg: boolean
  fetch: (url: string, init: { method: string; headers: Record<string, string> }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown>; text(): Promise<string> }>
  jetzt?: Date
}

export interface PruefPunkt {
  punkt: string
  /** true erfüllt, false fehlt (Hindernis), null nicht prüfbar (Hinweis). */
  ok: boolean | null
  text: string
}

export interface Pruefung {
  ok: boolean
  at: string
  punkte: PruefPunkt[]
  /** Nur bei Tutorials gesetzt. */
  format?: VideoFormat
}

const zahl = (n: number): string => (Math.round(n * 10) / 10).toString().replace('.', ',')

/** Geschätzte Sprechdauer in Sekunden. */
export function sprechdauer(text: string): number {
  const worte = text.trim().split(/\s+/).filter(Boolean).length
  return worte / WORTE_JE_SEKUNDE
}

/** Guthaben aus GET /v1/user/subscription: verbleibende Zeichen, oder null. */
export function guthabenLesen(raw: unknown): { rest: number; limit: number } | null {
  if (!raw || typeof raw !== 'object') return null
  const o = raw as Record<string, unknown>
  const used = Number(o.character_count)
  const limit = Number(o.character_limit)
  if (!Number.isFinite(used) || !Number.isFinite(limit) || limit <= 0) return null
  return { rest: Math.max(0, limit - used), limit }
}

export async function voraussetzungenPruefen(e: VoraussetzungsEingabe, d: VoraussetzungsDeps): Promise<Pruefung> {
  const punkte: PruefPunkt[] = []
  const format: VideoFormat = e.format ?? 'reel'
  const tutorial = format === 'tutorial'
  const weg = e.weg ?? (tutorial ? 'remotion' : 'video_rendern')
  const text = (e.sprechtext ?? '').trim()

  // Schlüssel
  if (!d.key) punkte.push({ punkt: 'Schlüssel', ok: false, text: 'In BaxOS ist kein ElevenLabs-Schlüssel eingetragen (Verbindungen, Video). Ohne ihn gibt es keine Stimme.' })
  else punkte.push({ punkt: 'Schlüssel', ok: true, text: 'ElevenLabs-Schlüssel ist in BaxOS eingetragen. Er wirkt nur über die Werkzeuge von BaxOS, nicht in eigenen Skripten.' })

  // Stimme im Konto
  let konto: Stimme[] | null = null
  const stimme = e.stimme?.trim() || d.standardStimme
  if (!STIMME_ID.test(stimme)) punkte.push({ punkt: 'Stimme', ok: false, text: `„${stimme}“ ist keine Stimmen-ID.` })
  else if (d.key) {
    let fehler = ''
    try {
      konto = await stimmenLaden(d.key, d.fetch)
    } catch (err) {
      fehler = err instanceof Error ? err.message : String(err)
    }
    const liste: Stimme[] | null = konto
    const s = liste?.find((x) => x.id === stimme)
    if (liste && s) punkte.push({ punkt: 'Stimme', ok: true, text: `${s.name} (${stimme})${s.merkmale.length ? `, ${s.merkmale.slice(0, 3).join(', ')}` : ''} ist im Konto.${e.stimme ? '' : ' Das ist die Standardstimme: leg sie im Brief ausdrücklich fest.'}` })
    else if (liste) punkte.push({ punkt: 'Stimme', ok: false, text: `${stimme} ist nicht im ElevenLabs-Konto. Wähl eine aus stimmen_liste.` })
    else punkte.push({ punkt: 'Stimme', ok: false, text: `Stimmen nicht abrufbar: ${fehler}` })
  } else punkte.push({ punkt: 'Stimme', ok: false, text: `${stimme} lässt sich ohne Schlüssel nicht prüfen.` })

  // DIALOG: je Person eine eigene Stimme, jede im Konto.
  const weitere = e.weitereStimmen ?? []
  if (weitere.length && d.key) {
    const fehlt = konto ? weitere.filter((x) => !konto!.some((k) => k.id === x)) : null
    punkte.push({ punkt: 'Weitere Stimmen', ok: fehlt ? fehlt.length === 0 : false, text: !fehlt ? 'Nicht prüfbar, die Stimmen sind nicht abrufbar.' : fehlt.length ? `${fehlt.join(', ')} ${fehlt.length === 1 ? 'ist' : 'sind'} nicht im ElevenLabs-Konto. Wähl aus stimmen_liste.` : `${weitere.map((x) => `${konto!.find((k) => k.id === x)!.name} (${x})`).join(', ')} ${weitere.length === 1 ? 'ist' : 'sind'} im Konto.` })
  } else if (e.typ === 'dialog' && !weitere.length) punkte.push({ punkt: 'Weitere Stimmen', ok: null, text: 'Nur eine Stimme genannt. Im gesprochenen Dialog hat jede Person ihre eigene: nenn die anderen unter weitere_stimmen.' })

  // Guthaben
  if (d.key) {
    try {
      const res = await d.fetch('https://api.elevenlabs.io/v1/user/subscription', { method: 'GET', headers: { 'xi-api-key': d.key, Accept: 'application/json' } })
      const g = res.ok ? guthabenLesen(await res.json()) : null
      if (!g) punkte.push({ punkt: 'Guthaben', ok: null, text: res.ok ? 'ElevenLabs nennt kein Guthaben.' : `Guthaben nicht lesbar (ElevenLabs ${res.status}). Der Schlüssel braucht dafür das Recht „User: Read“.` })
      else {
        // Tutorial: nachgebessert wird je Kapitel, nicht der ganze Text, darum doppelt statt dreifach.
        const braucht = Math.max(500, text.length * (tutorial ? 2 : 3))
        const wofuer = tutorial ? 'Text und Nachbesserungen einzelner Kapitel' : 'Text und zwei Nachbesserungen'
        punkte.push({ punkt: 'Guthaben', ok: g.rest >= braucht, text: `${g.rest.toLocaleString('de-DE')} von ${g.limit.toLocaleString('de-DE')} Zeichen frei${g.rest >= braucht ? '' : `, zu wenig für ${wofuer} (etwa ${braucht.toLocaleString('de-DE')})`}.` })
      }
    } catch (err) {
      punkte.push({ punkt: 'Guthaben', ok: null, text: `Guthaben nicht lesbar: ${err instanceof Error ? err.message : String(err)}` })
    }
  }

  // Render-Weg
  if (tutorial && weg === 'video_rendern') punkte.push({ punkt: 'Render-Weg', ok: false, text: 'Tutorials (16:9, Kapitel) baut Content mit Remotion, nicht mit video_rendern. Prüf mit weg remotion.' })
  else if (tutorial) punkte.push({ punkt: 'Render-Weg', ok: null, text: 'Remotion, 16:9: Content spricht je Kapitel eine Datei mit sprache_erzeugen und ordner ein, alle mit derselben Stimme, und rendert mit remotion_rendern. Der Arbeitsordner braucht ein Remotion-Projekt.' })
  else if (weg === 'video_rendern') punkte.push({ punkt: 'Render-Weg', ok: d.ffmpeg, text: d.ffmpeg ? 'video_rendern: ffmpeg ist da, die Stimme steht im Drehbuch unter "stimme".' : 'video_rendern: ffmpeg fehlt auf diesem Rechner.' })
  else punkte.push({ punkt: 'Render-Weg', ok: null, text: 'Remotion: Content legt die Sprechspur mit sprache_erzeugen und ordner ab, alle Zeilen mit derselben Stimme. Der Arbeitsordner braucht ein Remotion-Projekt.' })

  // Sprechlänge
  if (text) {
    const s = sprechdauer(text)
    if (e.dauer && e.dauer > 0) {
      const passt = s <= e.dauer * TEMPO_SPIELRAUM
      punkte.push({ punkt: 'Sprechlänge', ok: passt, text: `Geschätzt ${zahl(s)} s Sprache für ${zahl(e.dauer)} s Platz${passt ? '' : `: kürz den Text um etwa ${Math.ceil((s - e.dauer) * WORTE_JE_SEKUNDE)} Wörter`}. Geschätzt, nicht gemessen.` })
    } else punkte.push({ punkt: 'Sprechlänge', ok: null, text: `Geschätzt ${zahl(s)} s Sprache. Miss den Platz im fertigen Bild und gib dauer an.` })
  }

  // TUTORIAL: 2 bis 8 Minuten, je Kapitel eine Datei unter der Grenze von sprache_erzeugen.
  const kapitel = tutorial && text ? kapitelTexte(text) : []
  if (tutorial && text) {
    const s = sprechdauer(text)
    const min = (n: number): string => zahl(n / 60)
    if (s > TUTORIAL_SEK.max * TEMPO_SPIELRAUM) punkte.push({ punkt: 'Tutorial-Länge', ok: false, text: `Geschätzt ${min(s)} min Sprache, mehr als ${min(TUTORIAL_SEK.max)} min. Teil das Thema in eine Reihe mit je einem Brief.` })
    else if (s < TUTORIAL_SEK.min) punkte.push({ punkt: 'Tutorial-Länge', ok: null, text: `Geschätzt nur ${zahl(s)} s Sprache. Ein Tutorial dauert 2 bis 8 min; reicht ein Reel?` })
    else punkte.push({ punkt: 'Tutorial-Länge', ok: true, text: `Geschätzt ${min(s)} min Sprache in ${kapitel.length} ${kapitel.length === 1 ? 'Abschnitt' : 'Kapiteln'}.` })
    const zuLang = kapitel.map((k, i) => ({ i, n: k.length })).filter((k) => k.n > ZEICHEN_JE_DATEI)
    if (zuLang.length)
      punkte.push({ punkt: 'Kapitel', ok: false, text: `${zuLang.map((k) => `Kapitel ${k.i + 1} hat ${k.n.toLocaleString('de-DE')} Zeichen`).join(', ')}. sprache_erzeugen nimmt höchstens ${ZEICHEN_JE_DATEI.toLocaleString('de-DE')} Zeichen je Datei: teil das Kapitel oder kürz es. Trenn die Kapitel im Sprechtext mit einer Leerzeile.` })
    else if (kapitel.length < 3) punkte.push({ punkt: 'Kapitel', ok: null, text: 'Weniger als 3 Kapitel im Sprechtext. Trenn die Kapitel mit einer Leerzeile; YouTube zeigt Kapitel erst ab 3 Marken.' })
    else punkte.push({ punkt: 'Kapitel', ok: true, text: `${kapitel.length} Kapitel, jedes unter ${ZEICHEN_JE_DATEI.toLocaleString('de-DE')} Zeichen: je Kapitel eine Datei mit sprache_erzeugen.` })
  }

  // ERZÄHLER: Der geplante Text erzählt, er liest nicht vor und zählt nicht auf.
  // DIALOG: Was Figuren sagen, ist keine Erzählung; das beurteilt der Kritiker.
  if (text && e.typ !== 'dialog') {
    const teile = kapitel.length ? kapitel : [text]
    const m = [...teile.flatMap((k, i) => erzaehlerMaengel(k, '', kapitel.length > 1 ? `Kapitel ${i + 1}` : 'Sprechtext', format)), ...erzaehlerFluss(text.split(/(?<=[.!?])\s+/))]
    punkte.push({ punkt: 'Erzählweise', ok: m.length === 0, text: m.length ? m.join(' ') : 'Erzählt statt vorgelesen (Prüfung auf Aufzählung, Zitate und Kommentare zum Video).' })
  }
  return { ok: punkte.every((p) => p.ok !== false), at: (d.jetzt ?? new Date()).toISOString(), punkte, ...(tutorial ? { format } : {}) }
}

/** Block für den Brief und den Auftrag. */
export function pruefungText(p: Pruefung): string {
  const zeit = new Date(p.at).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
  const zeichen = (ok: boolean | null): string => (ok === true ? '✓' : ok === false ? '✗' : '?')
  return [
    `VORAUSSETZUNGEN (von BaxOS geprüft, ${zeit}${p.format === 'tutorial' ? ', Tutorial' : ''}): ${p.ok ? 'alles da.' : 'es fehlt etwas, Plan B nötig.'}`,
    ...p.punkte.map((x) => `${zeichen(x.ok)} ${x.punkt}: ${x.text}`)
  ].join('\n')
}

/**
 * Darf ein Auftrag raus? null = ja. Sonst der Satz, warum nicht. Nur Aufträge an Content mit Erzähler brauchen
 * die Prüfung; schlug sie fehl, braucht der Auftrag einen Plan B.
 */
export function auftragFreiFuerErzaehler(o: { ziel: string; text: string; pruefung?: Pruefung; jetzt?: number }): string | null {
  if (o.ziel !== 'content' || !ERZAEHLER.test(o.text)) return null
  const jetzt = o.jetzt ?? Date.now()
  if (!o.pruefung || jetzt - Date.parse(o.pruefung.at) > PRUEFUNG_GILT_MS)
    return 'Nicht übergeben: Der Auftrag hat einen Erzähler. Prüf zuerst mit voraussetzungen_pruefen (Stimme, Schlüssel, Guthaben, Render-Weg, Sprechlänge) und schreib das Ergebnis oben in den Brief. Dann den Auftrag noch einmal geben.'
  if (!o.pruefung.ok && !PLAN_B.test(o.text))
    return `Nicht übergeben: Die Prüfung fand Lücken.\n${pruefungText(o.pruefung)}\nKlär das mit Thomas oder gib Content einen Plan B (etwa eine andere Stimme oder ohne Erzähler) und schreib „Plan B:“ in den Auftrag.`
  return null
}
