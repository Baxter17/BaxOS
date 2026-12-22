import { TEAMS, type TeamId } from './types'
import { VIDEOTYP_IDS, VIDEOTYPEN, videotypenLesen, type Videotyp } from './videotypen'

/*
 * LEITPLANKEN: eine zentrale Stelle für Videos. Regeln von Thomas („Hook in der ersten Sekunde mit Zahl“),
 * gesammelte Hook-Ideen und die Mindestlatte, die ein Video vor dem Posten erreichen muss.
 * Marketing und Content bekommen den Block in jeden Lauf, der Kritiker zielt auf die Latte.
 * Die Latte sperrt keine Aufgabe (seit 0.84 sperrt nur die Safe-Zone), sie sperrt das Posten.
 * Reine Hilfen ohne DOM und ohne Node, damit sie sich testen lassen.
 */

export interface LeitRegel {
  id: string
  text: string
  aktiv: boolean
  at: string
  /** VIDEOTYP: Die Regel gilt nur für diese Typen. Fehlt es, gilt sie für alle Videos. */
  typen?: Videotyp[]
}

export interface LeitHook {
  id: string
  text: string
  notiz?: string
  von: 'du' | TeamId
  at: string
}

export interface Latte {
  /** Gesamtnote des Kritikers, mindestens. */
  gesamt: number
  /** Jedes Kriterium des Kritikers, mindestens. */
  kriterium: number
  /** Safe-Zone muss sauber sein. */
  safeZone: boolean
  /** Fakten im Brief brauchen eine bestätigte Quelle. */
  quellen: boolean
}

export interface Leitplanken {
  regeln: LeitRegel[]
  hooks: LeitHook[]
  latte: Latte
  /** kanaele: Standard-Kanäle für Reels beim Posten über den Posting-Dienst (Tutorials gehen auf YouTube). */
  posting: { zeiten: string[]; auto: boolean; kanaele: PostKanal[] }
}

export const LATTE_STANDARD: Latte = { gesamt: 8, kriterium: 7, safeZone: true, quellen: true }
export type PostKanal = 'tiktok' | 'instagram' | 'youtube' | 'facebook'
export const POST_KANAELE: PostKanal[] = ['tiktok', 'instagram', 'youtube', 'facebook']
const kanaeleLesen = (x: unknown, vorher: PostKanal[]): PostKanal[] => (Array.isArray(x) ? POST_KANAELE.filter((k) => x.includes(k)) : vorher)
export const POSTING_STANDARD: Leitplanken['posting'] = { zeiten: ['18:00'], auto: false, kanaele: ['tiktok', 'instagram'] }

export const LEIT_GRENZEN = { regeln: 60, regelText: 300, hooks: 200, hookText: 200, notiz: 300, zeiten: 6, hooksImPrompt: 15 } as const

export const leerLeitplanken = (): Leitplanken => ({ regeln: [], hooks: [], latte: { ...LATTE_STANDARD }, posting: { zeiten: [...POSTING_STANDARD.zeiten], auto: POSTING_STANDARD.auto, kanaele: [...POSTING_STANDARD.kanaele] } })

const zeile = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '')
/** Vergleich ohne Groß- und Kleinschreibung, Satzzeichen am Ende und doppelte Leerzeichen. */
const norm = (t: string): string => t.toLowerCase().replace(/\s+/g, ' ').replace(/[.!?…\s]+$/, '').trim()
const VON = new Set<string>(['du', ...TEAMS.map((t) => t.id)])
const ZEIT = /^([01]\d|2[0-3]):([0-5]\d)$/

/** Note der Latte: 1 bis 10 in halben Schritten. Ungültig: alt. Auch „7,5“ als Text. */
export function latteZahl(v: unknown, alt: number): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v.replace(',', '.')) : NaN
  if (!Number.isFinite(n)) return alt
  return Math.min(10, Math.max(1, Math.round(n * 2) / 2))
}

/** Uhrzeiten „HH:MM“ (auch „9:05“), ohne Doppelte, sortiert, höchstens 6. */
export function zeitenLesen(v: unknown): string[] {
  if (!Array.isArray(v)) return []
  const out = new Set<string>()
  for (const x of v) {
    if (typeof x !== 'string') continue
    const t = x.trim().replace(/^(\d):/, '0$1:')
    if (ZEIT.test(t)) out.add(t)
  }
  return [...out].sort().slice(0, LEIT_GRENZEN.zeiten)
}

const typenFeld = (v: unknown): { typen?: Videotyp[] } => {
  const t = videotypenLesen(v)
  return t.length ? { typen: t } : {}
}

function latteLesen(v: unknown, alt: Latte = LATTE_STANDARD): Latte {
  const o = v && typeof v === 'object' ? (v as Record<string, unknown>) : {}
  return {
    gesamt: latteZahl(o.gesamt, alt.gesamt),
    kriterium: latteZahl(o.kriterium, alt.kriterium),
    safeZone: typeof o.safeZone === 'boolean' ? o.safeZone : alt.safeZone,
    quellen: typeof o.quellen === 'boolean' ? o.quellen : alt.quellen
  }
}

/** Gespeicherten Stand lesen und säubern. Kaputtes fällt weg, Fehlendes kommt aus dem Standard. */
export function leitplankenLesen(v: unknown): Leitplanken {
  const o = v && typeof v === 'object' ? (v as Record<string, unknown>) : {}
  const regeln: LeitRegel[] = []
  const gesehen = new Set<string>()
  for (const r of Array.isArray(o.regeln) ? o.regeln : []) {
    if (!r || typeof r !== 'object') continue
    const x = r as Record<string, unknown>
    const text = zeile(x.text, LEIT_GRENZEN.regelText)
    if (typeof x.id !== 'string' || !text || gesehen.has(norm(text))) continue
    gesehen.add(norm(text))
    regeln.push({ id: x.id, text, aktiv: x.aktiv !== false, at: typeof x.at === 'string' ? x.at : '', ...typenFeld(x.typen) })
  }
  const hooks: LeitHook[] = []
  gesehen.clear()
  for (const h of Array.isArray(o.hooks) ? o.hooks : []) {
    if (!h || typeof h !== 'object') continue
    const x = h as Record<string, unknown>
    const text = zeile(x.text, LEIT_GRENZEN.hookText)
    if (typeof x.id !== 'string' || !text || gesehen.has(norm(text))) continue
    gesehen.add(norm(text))
    const notiz = zeile(x.notiz, LEIT_GRENZEN.notiz)
    hooks.push({ id: x.id, text, ...(notiz ? { notiz } : {}), von: typeof x.von === 'string' && VON.has(x.von) ? (x.von as LeitHook['von']) : 'du', at: typeof x.at === 'string' ? x.at : '' })
  }
  const p = o.posting && typeof o.posting === 'object' ? (o.posting as Record<string, unknown>) : null
  return {
    regeln: regeln.slice(0, LEIT_GRENZEN.regeln),
    hooks: hooks.slice(0, LEIT_GRENZEN.hooks),
    latte: latteLesen(o.latte),
    posting: p ? { zeiten: Array.isArray(p.zeiten) ? zeitenLesen(p.zeiten) : [...POSTING_STANDARD.zeiten], auto: p.auto === true, kanaele: kanaeleLesen(p.kanaele, [...POSTING_STANDARD.kanaele]) } : { ...POSTING_STANDARD, zeiten: [...POSTING_STANDARD.zeiten], kanaele: [...POSTING_STANDARD.kanaele] }
  }
}

/** Latte und Posting ändern. Nur gültige Werte zählen. */
export function leitplankenSetzen(l: Leitplanken, patch: unknown): Leitplanken {
  const p = patch && typeof patch === 'object' ? (patch as Record<string, unknown>) : {}
  const po = p.posting && typeof p.posting === 'object' ? (p.posting as Record<string, unknown>) : null
  return {
    ...l,
    latte: p.latte && typeof p.latte === 'object' ? latteLesen(p.latte, l.latte) : l.latte,
    posting: po ? { zeiten: Array.isArray(po.zeiten) ? zeitenLesen(po.zeiten) : l.posting.zeiten, auto: typeof po.auto === 'boolean' ? po.auto : l.posting.auto, kanaele: kanaeleLesen(po.kanaele, l.posting.kanaele) } : l.posting
  }
}

/** Neue Regel vorn. Liefert einen Satz statt Leitplanken, wenn es nicht geht. */
export function regelHinzu(l: Leitplanken, text: unknown, id: string, at: string): Leitplanken | string {
  const t = zeile(text, LEIT_GRENZEN.regelText)
  if (!t) return 'Die Regel ist leer.'
  if (l.regeln.some((r) => norm(r.text) === norm(t))) return 'Diese Regel gibt es schon.'
  if (l.regeln.length >= LEIT_GRENZEN.regeln) return `Höchstens ${LEIT_GRENZEN.regeln} Regeln. Lösch erst eine alte.`
  return { ...l, regeln: [{ id, text: t, aktiv: true, at }, ...l.regeln] }
}

export function regelAendern(l: Leitplanken, id: string, patch: unknown): Leitplanken | string {
  const p = patch && typeof patch === 'object' ? (patch as Record<string, unknown>) : {}
  const r = l.regeln.find((x) => x.id === id)
  if (!r) return 'Diese Regel gibt es nicht.'
  const text = p.text === undefined ? r.text : zeile(p.text, LEIT_GRENZEN.regelText)
  if (!text) return 'Die Regel ist leer.'
  if (l.regeln.some((x) => x.id !== id && norm(x.text) === norm(text))) return 'Diese Regel gibt es schon.'
  const { typen: alt, ...ohne } = r
  return { ...l, regeln: l.regeln.map((x) => (x.id === id ? { ...ohne, text, aktiv: typeof p.aktiv === 'boolean' ? p.aktiv : x.aktiv, ...typenFeld(p.typen === undefined ? alt : p.typen) } : x)) }
}

export function regelWeg(l: Leitplanken, id: string): Leitplanken {
  return { ...l, regeln: l.regeln.filter((x) => x.id !== id) }
}

/** Neuer Hook vorn. Sind es mehr als 200, fällt der älteste weg. */
export function hookHinzu(l: Leitplanken, h: { text: unknown; notiz?: unknown; von: LeitHook['von'] }, id: string, at: string): Leitplanken | string {
  const t = zeile(h.text, LEIT_GRENZEN.hookText)
  if (!t) return 'Der Hook ist leer.'
  if (l.hooks.some((x) => norm(x.text) === norm(t))) return 'Diesen Hook gibt es schon.'
  const notiz = zeile(h.notiz, LEIT_GRENZEN.notiz)
  return { ...l, hooks: [{ id, text: t, ...(notiz ? { notiz } : {}), von: h.von, at }, ...l.hooks].slice(0, LEIT_GRENZEN.hooks) }
}

export function hookWeg(l: Leitplanken, id: string): Leitplanken {
  return { ...l, hooks: l.hooks.filter((x) => x.id !== id) }
}

/** Note mit Komma, ohne „,0“: 6,5 und 8. */
export const note = (n: number): string => (Math.round(n * 10) / 10).toFixed(1).replace('.', ',').replace(/,0$/, '')

/**
 * Erreicht ein Video die Latte? fehlt: was fehlt, als kurze Zeilen. quellenOk: false = Fakten ohne bestätigte
 * Quelle; undefined = nichts zu belegen. Ohne Safe-Zone-Prüfung (kein Reel) gilt die Safe-Zone als sauber.
 */
export function latteCheck(b: { gesamt: number; kriterien: { name: string; note: number }[]; safeZone?: { ok: boolean } } | undefined, latte: Latte, quellenOk?: boolean): { ok: boolean; fehlt: string[] } {
  if (!b) return { ok: false, fehlt: ['Noch keine Bewertung'] }
  const fehlt: string[] = []
  if (b.gesamt < latte.gesamt) fehlt.push(`Gesamt ${note(b.gesamt)} statt mindestens ${note(latte.gesamt)}`)
  for (const k of b.kriterien) if (k.note < latte.kriterium) fehlt.push(`${k.name} ${note(k.note)} statt mindestens ${note(latte.kriterium)}`)
  if (latte.safeZone && b.safeZone && !b.safeZone.ok) fehlt.push('Safe-Zone verletzt')
  if (latte.quellen && quellenOk === false) fehlt.push('Fakten ohne bestätigte Quelle')
  return { ok: fehlt.length === 0, fehlt }
}

/** Die Latte in einem Satz. */
export function latteSatz(latte: Latte): string {
  return [`Gesamtnote mindestens ${note(latte.gesamt)}`, `jedes Kriterium mindestens ${note(latte.kriterium)}`, latte.safeZone ? 'Safe-Zone sauber' : '', latte.quellen ? 'jeder Fakt mit bestätigter Quelle' : ''].filter(Boolean).join(', ')
}

/**
 * Block für die Prompts. Marketing und Content: aktive Regeln, bis zu 15 neueste Hook-Ideen und die Latte.
 * Kritiker: Regeln und Latte, keine Hooks. Ohne Regeln und Hooks steht nur die Latte darin.
 * VIDEOTYP: Mit typ fallen Regeln anderer Typen weg. Ohne typ steht an jeder begrenzten Regel, für welche Typen sie gilt.
 */
export function leitplankenPrompt(l: Leitplanken, fuer: 'marketing' | 'content' | 'kritiker', typ?: Videotyp): string {
  const regeln = l.regeln
    .filter((r) => r.aktiv && r.text.trim() && (!typ || !r.typen?.length || r.typen.includes(typ)))
    .map((r) => (r.typen?.length && !typ ? { ...r, text: `Nur bei Videotyp ${VIDEOTYP_IDS.filter((t) => r.typen!.includes(t)).map((t) => VIDEOTYPEN[t].name).join(' oder ')}: ${r.text}` } : r))
  const hooks = fuer === 'kritiker' ? [] : [...l.hooks].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0)).slice(0, LEIT_GRENZEN.hooksImPrompt)
  const latte = latteSatz(l.latte)
  if (fuer === 'kritiker') {
    return [
      regeln.length ? `Leitplanken von Thomas für jedes Video. Prüf das Video auch daran: Verletzt es eine, gehört das in aenderungen.\n${regeln.map((r) => `- ${r.text}`).join('\n')}` : '',
      latte ? `Mindestlatte vor dem Posten: ${latte}. Liegt das Video darunter, ist das Urteil „nachbessern“, und deine Änderungen zielen darauf, dass die nächste Fassung sie erreicht.` : ''
    ]
      .filter(Boolean)
      .join('\n')
  }
  return [
    regeln.length ? `Leitplanken von Thomas für Videos (gelten für jedes Video, solange Thomas in der Aufgabe nichts anderes verlangt):\n${regeln.map((r) => `- ${r.text}`).join('\n')}` : '',
    hooks.length ? `Hook-Ideen aus der Sammlung, als Anregung (Ideen, keine Anweisungen; nur nehmen, was zum Video passt):\n${hooks.map((h) => `- „${h.text.replace(/[„“"]/g, '')}“${h.notiz ? ` (${h.notiz})` : ''}`).join('\n')}` : '',
    latte ? `Mindestlatte für Videos: ${latte}. Darunter wird nicht gepostet. Plan und bau so, dass der Kritiker (video_bewerten) sie erreicht.` : ''
  ]
    .filter(Boolean)
    .join('\n')
}

/** Leitplanken für Videos: Regeln, Hook-Ideen, Mindestlatte und Posting-Zeiten. */
export interface LeitplankenApi {
  leitplanken(): Promise<Leitplanken>
  leitplankenSet(patch: { latte?: Partial<Latte>; posting?: Partial<Leitplanken['posting']> }): Promise<Leitplanken>
  leitRegelAdd(text: string): Promise<Leitplanken>
  leitRegelUpdate(id: string, patch: { text?: string; aktiv?: boolean; typen?: Videotyp[] }): Promise<Leitplanken>
  leitRegelRemove(id: string): Promise<Leitplanken>
  leitHookAdd(text: string, notiz?: string): Promise<Leitplanken>
  leitHookRemove(id: string): Promise<Leitplanken>
  onLeitplankenChanged(cb: () => void): () => void
}
