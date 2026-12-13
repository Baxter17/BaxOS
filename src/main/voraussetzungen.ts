import { erzaehlerFluss, erzaehlerMaengel } from '../shared/erzaehler'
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

export interface VoraussetzungsEingabe {
  stimme?: string
  sprechtext?: string
  /** Platz für den Sprechtext in Sekunden. */
  dauer?: number
  weg?: 'video_rendern' | 'remotion'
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
  const weg = e.weg ?? 'video_rendern'
  const text = (e.sprechtext ?? '').trim()

  // Schlüssel
  if (!d.key) punkte.push({ punkt: 'Schlüssel', ok: false, text: 'In BaxOS ist kein ElevenLabs-Schlüssel eingetragen (Verbindungen, Video). Ohne ihn gibt es keine Stimme.' })
  else punkte.push({ punkt: 'Schlüssel', ok: true, text: 'ElevenLabs-Schlüssel ist in BaxOS eingetragen. Er wirkt nur über die Werkzeuge von BaxOS, nicht in eigenen Skripten.' })

  // Stimme im Konto
  const stimme = e.stimme?.trim() || d.standardStimme
  if (!STIMME_ID.test(stimme)) punkte.push({ punkt: 'Stimme', ok: false, text: `„${stimme}“ ist keine Stimmen-ID.` })
  else if (d.key) {
    let liste: Stimme[] | null = null
    let fehler = ''
    try {
      liste = await stimmenLaden(d.key, d.fetch)
    } catch (err) {
      fehler = err instanceof Error ? err.message : String(err)
    }
    const s = liste?.find((x) => x.id === stimme)
    if (liste && s) punkte.push({ punkt: 'Stimme', ok: true, text: `${s.name} (${stimme})${s.merkmale.length ? `, ${s.merkmale.slice(0, 3).join(', ')}` : ''} ist im Konto.${e.stimme ? '' : ' Das ist die Standardstimme: leg sie im Brief ausdrücklich fest.'}` })
    else if (liste) punkte.push({ punkt: 'Stimme', ok: false, text: `${stimme} ist nicht im ElevenLabs-Konto. Wähl eine aus stimmen_liste.` })
    else punkte.push({ punkt: 'Stimme', ok: false, text: `Stimmen nicht abrufbar: ${fehler}` })
  } else punkte.push({ punkt: 'Stimme', ok: false, text: `${stimme} lässt sich ohne Schlüssel nicht prüfen.` })

  // Guthaben
  if (d.key) {
    try {
      const res = await d.fetch('https://api.elevenlabs.io/v1/user/subscription', { method: 'GET', headers: { 'xi-api-key': d.key, Accept: 'application/json' } })
      const g = res.ok ? guthabenLesen(await res.json()) : null
      if (!g) punkte.push({ punkt: 'Guthaben', ok: null, text: res.ok ? 'ElevenLabs nennt kein Guthaben.' : `Guthaben nicht lesbar (ElevenLabs ${res.status}). Der Schlüssel braucht dafür das Recht „User: Read“.` })
      else {
        const braucht = Math.max(500, text.length * 3)
        punkte.push({ punkt: 'Guthaben', ok: g.rest >= braucht, text: `${g.rest.toLocaleString('de-DE')} von ${g.limit.toLocaleString('de-DE')} Zeichen frei${g.rest >= braucht ? '' : `, zu wenig für Text und zwei Nachbesserungen (etwa ${braucht.toLocaleString('de-DE')})`}.` })
      }
    } catch (err) {
      punkte.push({ punkt: 'Guthaben', ok: null, text: `Guthaben nicht lesbar: ${err instanceof Error ? err.message : String(err)}` })
    }
  }

  // Render-Weg
  if (weg === 'video_rendern') punkte.push({ punkt: 'Render-Weg', ok: d.ffmpeg, text: d.ffmpeg ? 'video_rendern: ffmpeg ist da, die Stimme steht im Drehbuch unter "stimme".' : 'video_rendern: ffmpeg fehlt auf diesem Rechner.' })
  else punkte.push({ punkt: 'Render-Weg', ok: null, text: 'Remotion: Content legt die Sprechspur mit sprache_erzeugen und ordner ab, alle Zeilen mit derselben Stimme. Der Arbeitsordner braucht ein Remotion-Projekt.' })

  // Sprechlänge
  if (text) {
    const s = sprechdauer(text)
    if (e.dauer && e.dauer > 0) {
      const passt = s <= e.dauer * TEMPO_SPIELRAUM
      punkte.push({ punkt: 'Sprechlänge', ok: passt, text: `Geschätzt ${zahl(s)} s Sprache für ${zahl(e.dauer)} s Platz${passt ? '' : `: kürz den Text um etwa ${Math.ceil((s - e.dauer) * WORTE_JE_SEKUNDE)} Wörter`}. Geschätzt, nicht gemessen.` })
    } else punkte.push({ punkt: 'Sprechlänge', ok: null, text: `Geschätzt ${zahl(s)} s Sprache. Miss den Platz im fertigen Bild und gib dauer an.` })
  }

  // ERZÄHLER: Der geplante Text erzählt, er liest nicht vor und zählt nicht auf.
  if (text) {
    const m = [...erzaehlerMaengel(text), ...erzaehlerFluss(text.split(/(?<=[.!?])\s+/))]
    punkte.push({ punkt: 'Erzählweise', ok: m.length === 0, text: m.length ? m.join(' ') : 'Erzählt statt vorgelesen (Prüfung auf Aufzählung, Zitate und Kommentare zum Video).' })
  }
  return { ok: punkte.every((p) => p.ok !== false), at: (d.jetzt ?? new Date()).toISOString(), punkte }
}

/** Block für den Brief und den Auftrag. */
export function pruefungText(p: Pruefung): string {
  const zeit = new Date(p.at).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
  const zeichen = (ok: boolean | null): string => (ok === true ? '✓' : ok === false ? '✗' : '?')
  return [
    `VORAUSSETZUNGEN (von BaxOS geprüft, ${zeit}): ${p.ok ? 'alles da.' : 'es fehlt etwas, Plan B nötig.'}`,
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
