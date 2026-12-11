import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { dirname } from 'path'

/*
 * STIMMEN: Erzählerstimmen von ElevenLabs für Videos und Reels. Der Schlüssel bleibt im Hauptprozess (policy.ts,
 * SECRET_ENV): Agents fragen Stimmen und Proben über die Werkzeuge stimmen_liste und sprache_erzeugen an, statt
 * ElevenLabs selbst aufzurufen. Ohne Schlüssel käme ihre Anfrage dort ohne Kopf an („Neither authorization header
 * nor xi-api-key received“).
 * Damit Reels abwechslungsreich klingen, merkt sich BaxOS, welche Stimme zuletzt benutzt wurde (Verlauf).
 */

export const STIMME_ID = /^[A-Za-z0-9]{10,40}$/
/** So viele der zuletzt benutzten Stimmen gelten als „zuletzt dran“. */
export const STIMMEN_ABSTAND = 3
/** Höchstlänge eines Textes für sprache_erzeugen (etwa 2 Minuten Sprache). */
export const SPRACHE_MAX_ZEICHEN = 2500
const VERLAUF_MAX = 50

export interface Stimme {
  id: string
  name: string
  /** Geschlecht, Alter, Akzent, Einsatz, soweit ElevenLabs sie nennt. */
  merkmale: string[]
}

export interface StimmenEintrag {
  voice: string
  titel: string
  at: string
}

type GetFetch = (url: string, init: { method: string; headers: Record<string, string> }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown>; text(): Promise<string> }>

const s = (v: unknown, max = 60): string => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '')

/** Antwort von GET /v1/voices lesen. Unbrauchbare Einträge fallen weg. */
export function stimmenLesen(raw: unknown): Stimme[] {
  const voices = raw && typeof raw === 'object' && Array.isArray((raw as { voices?: unknown }).voices) ? (raw as { voices: unknown[] }).voices : []
  const out: Stimme[] = []
  for (const v of voices) {
    if (!v || typeof v !== 'object') continue
    const o = v as Record<string, unknown>
    const id = s(o.voice_id, 40)
    if (!STIMME_ID.test(id) || out.some((x) => x.id === id)) continue
    const labels = o.labels && typeof o.labels === 'object' ? (o.labels as Record<string, unknown>) : {}
    const merkmale = ['gender', 'age', 'accent', 'descriptive', 'description', 'use_case', 'language'].map((k) => s(labels[k], 30)).filter(Boolean)
    out.push({ id, name: s(o.name) || id, merkmale })
    if (out.length >= 200) break
  }
  return out
}

/** Stimmen des Kontos bei ElevenLabs. Wirft einen verständlichen Fehler. */
export async function stimmenLaden(key: string, fetch: GetFetch): Promise<Stimme[]> {
  const res = await fetch('https://api.elevenlabs.io/v1/voices', { method: 'GET', headers: { 'xi-api-key': key, Accept: 'application/json' } })
  if (!res.ok) {
    if (res.status === 401 || res.status === 403) throw new Error('ElevenLabs gibt die Stimmen mit diesem Schlüssel nicht heraus. Gib ihm unter ElevenLabs, API Keys das Recht „Voices: Read“.')
    if (res.status === 429) throw new Error('ElevenLabs bremst gerade. Versuch es in einer Minute noch einmal.')
    throw new Error(`ElevenLabs antwortet mit ${res.status}.`)
  }
  return stimmenLesen(await res.json())
}

/** Verlauf der benutzten Stimmen (ROOT/video/stimmen-verlauf.json), neueste zuerst. */
export class StimmenVerlauf {
  constructor(private readonly file: string) {}

  alle(): StimmenEintrag[] {
    try {
      if (!existsSync(this.file)) return []
      const j = JSON.parse(readFileSync(this.file, 'utf8')) as unknown
      if (!Array.isArray(j)) return []
      return j.filter((e): e is StimmenEintrag => !!e && typeof e === 'object' && STIMME_ID.test(String((e as StimmenEintrag).voice)) && typeof (e as StimmenEintrag).at === 'string').map((e) => ({ voice: e.voice, titel: s(e.titel, 120), at: e.at }))
    } catch {
      return []
    }
  }

  merken(voice: string, titel: string, at = new Date().toISOString()): void {
    if (!STIMME_ID.test(voice)) return
    const next = [{ voice, titel: s(titel, 120), at }, ...this.alle()].slice(0, VERLAUF_MAX)
    try {
      mkdirSync(dirname(this.file), { recursive: true })
      writeFileSync(this.file, JSON.stringify(next, null, 2))
    } catch {
      /* Ohne Verlauf geht es weiter, nur die Abwechslung fehlt dann. */
    }
  }

  /** Die zuletzt benutzten verschiedenen Stimmen, neueste zuerst. */
  zuletzt(n = STIMMEN_ABSTAND): string[] {
    const out: string[] = []
    for (const e of this.alle()) {
      if (!out.includes(e.voice)) out.push(e.voice)
      if (out.length >= n) break
    }
    return out
  }
}

/** Antwort von stimmen_liste: alle Stimmen, markiert mit Standard und „zuletzt benutzt“. */
export function stimmenText(stimmen: Stimme[], o: { standard: string; zuletzt: string[]; verlauf: StimmenEintrag[] }): string {
  if (!stimmen.length) return 'Im ElevenLabs-Konto ist keine Stimme zu finden.'
  const name = (id: string): string => stimmen.find((x) => x.id === id)?.name ?? id
  const zeile = (x: Stimme): string => {
    const tags = [x.id === o.standard ? 'Standard in den Einstellungen' : '', o.zuletzt.includes(x.id) ? 'zuletzt benutzt' : ''].filter(Boolean)
    return `- ${x.id} | ${x.name}${x.merkmale.length ? ` | ${x.merkmale.join(', ')}` : ''}${tags.length ? ` | ${tags.join(', ')}` : ''}`
  }
  return [
    `Stimmen im ElevenLabs-Konto (ID | Name | Merkmale):`,
    ...stimmen.map(zeile),
    '',
    o.verlauf.length ? `Zuletzt benutzt: ${o.verlauf.slice(0, 10).map((e) => `${name(e.voice)} (${e.at.slice(0, 10)}${e.titel ? `, ${e.titel}` : ''})`).join('; ')}` : 'Noch kein Video mit Stimme im Verlauf.',
    `Nennt Thomas keine Stimme, nimm eine, die nicht unter den letzten ${STIMMEN_ABSTAND} benutzten ist und zum Video passt. Nennt er eine (Name, Geschlecht, Art), nimm die passende aus dieser Liste.`,
    'Probe hören: sprache_erzeugen mit stimme und einem kurzen Satz. Im Drehbuch: "stimme": "<ID>". Für Remotion: sprache_erzeugen mit ordner.'
  ].join('\n')
}

/*
 * ZEILEN: Welche Stimme jede Sprechdatei im Arbeitsordner spricht (ROOT/video/zeilen-stimmen.json). So fällt ein
 * Stimmenmix auf, bevor Thomas ihn hört: eine Zeile mit der Standardstimme zwischen Zeilen einer anderen Stimme.
 * Belegt wird die Stimmen-ID je Datei, nicht ein gemessener Mittelwert.
 */

const ZEILEN_MAX = 500

/** Wünscht Thomas ausdrücklich mehrere Stimmen (Dialog, Rollen), ist ein Mix kein Fehler. */
export const MEHRSTIMMIG = /\b(dialog|gespräch|zwei stimmen|mehrere stimmen|verschiedene stimmen|zwei sprecher|sprecherin und (ein )?sprecher|sprecher und (eine )?sprecherin|rollen ?spiel|mit rollen)\b/i

export interface ZeilenEintrag {
  datei: string
  voice: string
  at: string
}

export interface StimmenGruppe {
  voice: string
  dateien: string[]
}

export class ZeilenStimmen {
  constructor(
    private readonly file: string,
    private readonly gibtEs: (datei: string) => boolean = existsSync
  ) {}

  private lesen(): ZeilenEintrag[] {
    try {
      if (!existsSync(this.file)) return []
      const j = JSON.parse(readFileSync(this.file, 'utf8')) as unknown
      if (!Array.isArray(j)) return []
      return j.filter((e): e is ZeilenEintrag => !!e && typeof e === 'object' && typeof (e as ZeilenEintrag).datei === 'string' && stimmeOk((e as ZeilenEintrag).voice))
    } catch {
      return []
    }
  }

  /** Eine Sprechdatei wurde (neu) erzeugt. Eine ältere Angabe zur selben Datei gilt nicht mehr. */
  merken(datei: string, voice: string, at = new Date().toISOString()): void {
    if (!STIMME_ID.test(voice)) return
    const next = [{ datei, voice, at }, ...this.lesen().filter((e) => e.datei !== datei)].slice(0, ZEILEN_MAX)
    try {
      mkdirSync(dirname(this.file), { recursive: true })
      writeFileSync(this.file, JSON.stringify(next, null, 2))
    } catch {
      /* Ohne Liste fehlt nur die Mix-Prüfung. */
    }
  }

  /** Stimmen der vorhandenen Sprechdateien eines Ordners, die häufigste zuerst. */
  gruppen(ordner: string): StimmenGruppe[] {
    const by = new Map<string, string[]>()
    for (const e of this.lesen()) {
      if (dirname(e.datei) !== ordner || !this.gibtEs(e.datei)) continue
      by.set(e.voice, [...(by.get(e.voice) ?? []), e.datei])
    }
    return [...by.entries()].map(([voice, dateien]) => ({ voice, dateien: dateien.sort() })).sort((a, b) => b.dateien.length - a.dateien.length || a.voice.localeCompare(b.voice))
  }

  /** Die Stimme, mit der die anderen Zeilen dieses Ordners sprechen (die häufigste), sonst undefined. */
  stimmeIn(ordner: string): string | undefined {
    return this.gruppen(ordner)[0]?.voice
  }
}

const stimmeOk = (v: unknown): v is string => typeof v === 'string' && STIMME_ID.test(v)

/**
 * Mangel für die Prüfung: In einem Ordner sprechen die Zeilen mit verschiedenen Stimmen. name: Pfad für die Ausgabe
 * (relativ zum Arbeitsordner). Leer, wenn alles eine Stimme ist oder Thomas mehrere Stimmen will.
 */
export function stimmenMixMangel(ordner: { gruppen: StimmenGruppe[]; name: (datei: string) => string }[], wunsch: string): string[] {
  if (MEHRSTIMMIG.test(wunsch)) return []
  const out: string[] = []
  for (const o of ordner) {
    if (o.gruppen.length < 2) continue
    const [haupt, ...rest] = o.gruppen
    const fremd = rest.flatMap((g) => g.dateien.map((d) => `${o.name(d)} (${g.voice})`))
    out.push(`Stimmenmix: Die meisten Sprechzeilen sprechen mit ${haupt.voice}, diese mit einer anderen Stimme: ${fremd.join(', ')}. Sprich sie mit sprache_erzeugen und stimme ${haupt.voice} neu ein, oder lösche die Datei, wenn sie nicht ins Video gehört. Erst dann ist das Video fertig.`)
  }
  return out
}
