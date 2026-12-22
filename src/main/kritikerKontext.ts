import type { SkillInfo, Task, TeamId } from '../shared/types'
import type { StudioBewertung } from '../shared/studio'
import { bewertungAusText, type Bewertung, type VorFassung } from '../shared/videoBewertung'
import { referenzVideos, type ReferenzKarte } from '../shared/referenz'
import { obersterAuftraggeber } from './auftraege'
import { slashNames } from './prompts'

/*
 * KRITIKER-KONTEXT (video_bewerten): Was der Kritiker außer dem Video braucht, um fair zu messen. Das Ziel des Videos
 * (Auftrag von Thomas), den gewollten Stil (Skill, den Auftrag oder Brief nennen) und die Bewertung der Vorfassung
 * (Verbessern oder zweite Runde). Ohne diese drei hielt er einen Pixel-Look für Unschärfe und maß jede Fassung neu.
 */

/** Höchstens so viele Zeichen Auftrag und Stil gehen an den Kritiker. */
export const AUFTRAG_MAX = 2500
export const STIL_MAX = 2500
/** Höchstens so viele Stil-Skills. */
export const MAX_STIL_SKILLS = 2

/** Ein konkreter Look in Name oder Beschreibung eines Skills. */
const LOOK = /(?:\b(?:pixel|voxel|retro|8[- ]?bit|16[- ]?bit|rpg|comic|anime|cartoon|claymation|knete|hand[- ]?drawn|handgezeichnet|aquarell|watercolou?r|lo-?fi|vaporwave|isometrisch|isometric)|ästhetik)/i
/** Allgemeine Stil-Wörter zählen nur im Namen (die Beschreibung von „Video-Brief“ nennt „Stil“ nebenbei). */
const STIL_NAME = /(?:\b(?:stil|style|look|aesthetic)|ästhetik)/i
/** Im Skill-Text selbst nur eindeutige Looks. */
const STIL_TEXT = /\b(?:pixel[- ]?art|pixel-?look|voxel|8[- ]?bit|16[- ]?bit|claymation|handgezeichnet|hand[- ]?drawn|aquarell|watercolou?r)/i

type Aufgabe = Pick<Task, 'id' | 'team' | 'text' | 'original' | 'skillsUsed' | 'auftragVon'>

export interface KritikerKontextDeps {
  task: Aufgabe | null | undefined
  byId: (id: string) => Aufgabe | null | undefined
  brief?: string
  /** VERBESSERN: alte Video-Karte und ob gerade sie (vorher) oder die neue Fassung (nachher) bewertet wird. */
  verbessern?: { alt: string; modus: 'vorher' | 'nachher' }
  /** Letzte Bewertung dieser Aufgabe zum selben Brief, mit Länge des Videos. */
  letzte?: { bewertung: Bewertung; runde: number; dauer?: number }
  /** STUDIO: Produktionen mit ihren Aufgaben und der letzten Bewertung. */
  produktionen: () => { aufgaben: { id: string }[]; bewertung?: StudioBewertung; video?: { karte: string } }[]
  /** Text der Bewertungskarte, auf die eine Video-Karte zeigt (herkunft.bewertung). */
  bewertungText: (karte: string) => string | undefined
  skills: { list: () => SkillInfo[]; body: (team: TeamId, slug: string) => string }
}

export interface KritikerKontext {
  auftrag?: string
  stil?: string
  vorFassung?: VorFassung & { dauer?: number }
}

const wortlaut = (t: Aufgabe | null | undefined): string => (t ? (t.original ?? t.text ?? '').trim() : '')

/** Oberste Aufgabe der Kette, sonst die Aufgabe selbst. */
function wurzel(t: Aufgabe | null | undefined, byId: KritikerKontextDeps['byId']): Aufgabe | null | undefined {
  if (!t) return t
  const top = obersterAuftraggeber(t.id, byId)
  return (top ? byId(top) : null) ?? t
}

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * STIL: Skills, die Auftrag oder Brief mit /name oder Namen nennen, dazu benutzte Skills („team/slug“), wenn Name
 * oder Beschreibung nach einem Look klingen. Genannte Skills zählen, wenn Name, Beschreibung oder Anfang des Texts
 * einen Look nennen. Bei gleichem Kurznamen in mehreren Teams gewinnt das bauende Team.
 */
export function stilSkills(texte: string[], benutzt: string[], alle: SkillInfo[], body: (s: SkillInfo) => string, team?: TeamId): SkillInfo[] {
  const text = texte.join('\n')
  const slash = new Set(slashNames(text))
  const sortiert = [...alle].sort((a, b) => Number(b.team === team) - Number(a.team === team))
  const genannt = sortiert.filter((s) => slash.has(s.slug) || (s.name.trim().length >= 4 && new RegExp(`(^|[^\\p{L}\\p{N}])${escape(s.name.trim())}($|[^\\p{L}\\p{N}])`, 'iu').test(text)))
  const stilKopf = (s: SkillInfo): boolean => STIL_NAME.test(s.name) || LOOK.test(`${s.name} ${s.description}`)
  const out: SkillInfo[] = []
  const nehmen = (s: SkillInfo): void => {
    if (out.length < MAX_STIL_SKILLS && !out.some((x) => x.slug === s.slug)) out.push(s)
  }
  for (const s of genannt) if (stilKopf(s) || STIL_TEXT.test(body(s).slice(0, 1500))) nehmen(s)
  for (const b of benutzt) {
    const [t, slug] = b.includes('/') ? b.split('/') : [undefined, b]
    const s = sortiert.find((x) => x.slug === slug && (!t || x.team === t))
    if (s && stilKopf(s)) nehmen(s)
  }
  return out
}

/** Höchstens so viele Referenzen je Video. */
export const MAX_REFERENZEN = 4

/**
 * REFERENZ: Videos, die Thomas dem Auftrag mitgegeben hat. Nur seine eigene Nachricht zählt (die oberste Aufgabe der
 * Kette): Marketing hängt an den Auftrag für Content auch Vergleichsvideos, das sind keine Referenzen von Thomas.
 * Beim Verbessern gelten die Referenzen der alten Fassung weiter.
 */
export function auftragsReferenzen(d: { task: Aufgabe | null | undefined; byId: KritikerKontextDeps['byId']; karten: ReferenzKarte[]; alt?: { referenzen?: string[]; aufgaben?: string[] } }): { videos: string[]; fehlt: string[] } {
  const texte = [d.task, ...(d.alt?.aufgaben ?? []).map((id) => d.byId(id))].map((t) => wurzel(t, d.byId)?.text ?? '')
  const funde = texte.map((t) => referenzVideos(t, d.karten))
  const da = new Set(d.karten.filter((c) => c.kind === 'video' && !c.archived).map((c) => c.id))
  return {
    videos: [...new Set([...funde.flatMap((f) => f.videos), ...(d.alt?.referenzen ?? []).filter((id) => da.has(id))])].slice(0, MAX_REFERENZEN),
    fehlt: [...new Set(funde.flatMap((f) => f.fehlt))].slice(0, MAX_REFERENZEN)
  }
}

/** VORFASSUNG aus einer gespeicherten Bewertung. */
const ausBewertung = (b: Pick<Bewertung, 'gesamt' | 'kriterien' | 'aenderungen'>, runde?: number): VorFassung => ({
  gesamt: b.gesamt,
  kriterien: b.kriterien.map((k) => ({ name: k.name, note: k.note })),
  aenderungen: b.aenderungen.map((a) => ({ zeit: a.zeit, was: a.was })),
  ...(runde ? { runde } : {})
})

/** Ziel, Stil und Vorfassung für video_bewerten. Fehlt etwas, bleibt es weg. */
export function kritikerKontext(d: KritikerKontextDeps): KritikerKontext {
  const out: KritikerKontext = {}
  let produktionen: ReturnType<KritikerKontextDeps['produktionen']> = []
  try {
    produktionen = d.produktionen()
  } catch {
    produktionen = []
  }
  // VERBESSERN: Ziel ist der Auftrag, aus dem die alte Fassung entstand (Produktion der alten Karte), sonst die Kette jetzt.
  const altProd = d.verbessern ? produktionen.find((p) => p.video?.karte === d.verbessern!.alt || p.bewertung?.karte === d.verbessern!.alt) : undefined
  const altAufgaben = (altProd?.aufgaben ?? []).map((a) => d.byId(a.id)).filter((t): t is Aufgabe => !!t)
  const ziel = (altAufgaben[0] ? wurzel(altAufgaben[0], d.byId) : null) ?? wurzel(d.task, d.byId)
  const auftrag = wortlaut(ziel).slice(0, AUFTRAG_MAX)
  if (auftrag) out.auftrag = auftrag

  // STIL: aus Auftrag, Brief und den benutzten Skills der Kette.
  try {
    const alle = d.skills.list()
    const ketten = [d.task, wurzel(d.task, d.byId), ...altAufgaben].filter((t): t is Aufgabe => !!t)
    const benutzt = [...new Set(ketten.flatMap((t) => t.skillsUsed ?? []))]
    const texte = [auftrag, wortlaut(d.task), d.brief ?? ''].filter(Boolean)
    const body = (s: SkillInfo): string => d.skills.body(s.team, s.slug)
    const teile = stilSkills(texte, benutzt, alle, body, d.task?.team ?? ziel?.team)
      .map((s) => ({ s, b: body(s).trim() }))
      .filter((x) => x.b)
      .map((x) => `Skill „${x.s.name}“ (/${x.s.slug}):\n${x.b}`)
    const stil = teile.join('\n\n').slice(0, STIL_MAX).trim()
    if (stil) out.stil = stil
  } catch {
    // ohne Stil weiter
  }

  // VORFASSUNG: nachher = die letzte Bewertung dieser Aufgabe, sonst die gespeicherte der alten Karte.
  if (d.verbessern) {
    const alt = d.verbessern.alt
    const dieselbe = d.verbessern.modus === 'vorher'
    let v: VorFassung | null = !dieselbe && d.letzte ? ausBewertung(d.letzte.bewertung, d.letzte.runde) : null
    if (!v) {
      const b = produktionen.find((p) => p.bewertung?.karte === alt)?.bewertung
      if (b) v = ausBewertung({ gesamt: b.gesamt, kriterien: b.kriterien as Bewertung['kriterien'], aenderungen: b.aenderungen.map((a) => ({ ...a, warum: '' })) }, b.runde)
    }
    if (!v) {
      const t = d.bewertungText(alt)
      v = t ? bewertungAusText(t) : null
    }
    if (v) out.vorFassung = { ...v, ...(dieselbe ? { dieselbe: true } : {}) }
  } else if (d.letzte) {
    // Zweite Runde im selben Auftrag: nur bei gleicher Länge (prüft der Renderer).
    out.vorFassung = { ...ausBewertung(d.letzte.bewertung, d.letzte.runde), ...(d.letzte.dauer !== undefined ? { dauer: d.letzte.dauer } : {}) }
  }
  return out
}
