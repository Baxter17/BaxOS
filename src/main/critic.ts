import type { Critique, CritiquePoint, Plan, TeamId, Verdict } from '../shared/types'

/*
 * Der Kritiker: fragt nicht, ob die Kriterien abgehakt sind (das macht die Prüfung), sondern ob das
 * Ergebnis gut ist. Staffelung nach Größe der Aufgabe, damit Kritik kaum zusätzliche Token kostet:
 *   S: kein eigener Aufruf, die Prüfung liefert Urteil und Kritik in einer Antwort.
 *   M: ein Kritiker nach bestandener Prüfung.
 *   L: zwei bis drei Kritiker mit verschiedenen Blickwinkeln, vom Plan festgelegt.
 * Beim BaxOS-Team ist ab M immer der Blickwinkel „Bricht das etwas Bestehendes?“ dabei.
 * Systemprompts sind fest (Prompt-Cache), alles Wechselnde steht in der Nutzernachricht.
 */

export const MAX_CRITICS = 3
export const BREAKS_EXISTING = 'Bricht das etwas Bestehendes?'

/** Standard-Blickwinkel je Team, wenn der Plan keinen nennt. Der erste gilt bei Stufe S und M. */
export const DEFAULT_ANGLES: Record<TeamId, string[]> = {
  coding: ['Korrektheit und Randfälle', 'Sicherheit und Datenschutz', 'Wartbarkeit und Tests'],
  design: ['Nutzbarkeit für den Nutzer', 'Stimmigkeit mit dem Design-System', 'Barrierefreiheit'],
  marketing: ['Wirkung auf die Zielgruppe', 'Belegbarkeit der Aussagen', 'Rechtliche Risiken in der Werbung'],
  content: ['Nutzen für den Leser', 'Fachliche Richtigkeit', 'Ton und Verständlichkeit'],
  assistenz: ['Vollständigkeit und Termintreue', 'Fehlannahmen und Risiken', 'Nächste Schritte für Thomas'],
  baxos: [BREAKS_EXISTING, 'Sicherheit und Rechte', 'Bedienbarkeit für Thomas'],
  '3d': ['Passt die Szene zu Auftrag und Referenzen', 'Licht, Material und Bewegung hochwertig', 'Brauchbar für das auftraggebende Team']
}

const clean = (s: unknown, max: number): string => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, max) : '')

/** Blickwinkel aus dem Plan säubern: Text, gekürzt, ohne Doppelte, höchstens drei. */
export function cleanAngles(v: unknown): { blickwinkel: string }[] | undefined {
  if (!Array.isArray(v)) return undefined
  const seen = new Set<string>()
  const out: { blickwinkel: string }[] = []
  for (const x of v) {
    const raw = typeof x === 'string' ? x : x && typeof x === 'object' ? (x as Record<string, unknown>).blickwinkel : undefined
    const b = clean(raw, 120)
    if (!b || seen.has(b.toLowerCase())) continue
    seen.add(b.toLowerCase())
    out.push({ blickwinkel: b })
    if (out.length >= MAX_CRITICS) break
  }
  return out.length ? out : undefined
}

/**
 * Welche Kritiker laufen. combined = true heißt: kein eigener Aufruf, die Prüfung liefert die Kritik mit.
 * Bei S ist es immer genau ein Blickwinkel im gemeinsamen Aufruf.
 */
export function criticsFor(plan: Plan, team: TeamId): { combined: boolean; angles: string[] } {
  const defaults = DEFAULT_ANGLES[team] ?? DEFAULT_ANGLES.coding
  if (plan.komplexitaet === 'S') return { combined: true, angles: [defaults[0]] }
  let angles: string[]
  if (plan.komplexitaet === 'M') angles = [plan.kritiker?.[0]?.blickwinkel ?? defaults[0]]
  else {
    const fromPlan = (plan.kritiker ?? []).map((k) => k.blickwinkel)
    angles = fromPlan.length >= 2 ? fromPlan : [...fromPlan, ...defaults.filter((d) => !fromPlan.includes(d))].slice(0, 2)
  }
  if (team === 'baxos' && !angles.includes(BREAKS_EXISTING)) angles = [BREAKS_EXISTING, ...angles]
  return { combined: false, angles: [...new Set(angles)].slice(0, MAX_CRITICS) }
}

const RULES = [
  'Regeln:',
  '- Du siehst Auftrag, Kriterien, Ergebnis, die in diesem Lauf entstandenen Inhalte und bei Projekten den Diff. Du hast keine Werkzeuge.',
  '- Frag, was ein strenger Fachkollege bemängeln würde: Was fehlt, was ist falsch oder riskant, was hilft Thomas nicht wirklich. Bleib bei deinem Blickwinkel.',
  '- schwere „hoch“ nur, wenn das Ergebnis so nicht verwendet werden sollte (falsch, gefährlich, bricht etwas, verfehlt den Zweck). Stil und Kleinigkeiten sind „niedrig“.',
  '- Höchstens 5 Punkte, jeder mit einem konkreten Vorschlag. Keine Punkte, nur um etwas zu sagen. Ist das Ergebnis gut, ist punkte leer.',
  '- urteil: ein Satz.'
]

export const CRITIC_SYSTEM = [
  'Du bist der Kritiker in BaxOS, dem Arbeits-OS von Thomas. Du prüfst die Qualität eines Ergebnisses aus einem vorgegebenen Blickwinkel.',
  'Antworte ausschließlich mit einem JSON-Objekt, ohne Text davor oder danach:',
  '{"urteil": string, "punkte": [{"schwere": "hoch" | "mittel" | "niedrig", "befund": string, "vorschlag": string}]}',
  ...RULES
].join('\n')

/** Prüfung und Kritik in einem Aufruf (Stufe S): kostet keinen zusätzlichen Modellaufruf. */
export const CHECK_AND_CRITIC_SYSTEM = [
  'Du bist Prüfer und Kritiker in BaxOS. Du machst zwei Dinge in einer Antwort.',
  '1. Prüfung: das Ergebnis ausschließlich gegen die genannten Akzeptanzkriterien. pass ist true, wenn kein Kriterium in der Sache verletzt ist. Ein Kriterium ist nur verletzt, wenn das Ergebnis es in der Sache nicht erfüllt: Verlangtes fehlt, ist falsch oder widerspricht sich. Länge, Aufbau, Wortwahl und zusätzliche Abschnitte verletzen kein Kriterium; nenne so etwas höchstens unter hinweise. Sagt das Ergebnis offen, was es nicht prüfen konnte und warum, ist das eine erfüllte Auskunft, kein Mangel. Im Zweifel gilt ein Kriterium als erfüllt. verletzt: je verletztem Kriterium ein kurzer Satz. hinweise: höchstens ein Satz, sonst leer.',
  '2. Kritik: unabhängig von den Kriterien, ob das Ergebnis gut ist, aus dem genannten Blickwinkel.',
  'Antworte ausschließlich mit einem JSON-Objekt, ohne Text davor oder danach:',
  '{"pass": boolean, "verletzt": string[], "hinweise": string, "kritik": {"urteil": string, "punkte": [{"schwere": "hoch" | "mittel" | "niedrig", "befund": string, "vorschlag": string}]}}',
  ...RULES
].join('\n')

export interface CriticInput {
  plan: Plan
  result: string
  /** Inhalte der in diesem Lauf entstandenen Artifacts, schon gekürzt (artifactDigest). */
  artifacts?: string
  /** Bei Projekten: Dateiliste und gekürzter Diff. */
  changes?: string
  blickwinkel: string
}

export function criticPrompt(i: CriticInput): string {
  return [
    `Blickwinkel: ${i.blickwinkel}`,
    `Auftrag:\n${i.plan.auftrag.slice(0, 3000)}`,
    `Akzeptanzkriterien:\n${i.plan.kriterien.map((k, n) => `${n + 1}. ${k}`).join('\n')}`,
    `Ergebnis:\n${i.result.slice(0, 12000)}`,
    i.artifacts ? i.artifacts.slice(0, 20000) : '',
    i.changes ? i.changes.slice(0, 30000) : ''
  ]
    .filter(Boolean)
    .join('\n\n')
}

/** Nutzernachricht für den gemeinsamen Aufruf: Kriterien zuerst, wie bei der Prüfung. */
export function checkAndCriticPrompt(i: CriticInput): string {
  return [
    `Akzeptanzkriterien:\n${i.plan.kriterien.map((k, n) => `${n + 1}. ${k}`).join('\n')}`,
    `Blickwinkel der Kritik: ${i.blickwinkel}`,
    `Auftrag:\n${i.plan.auftrag.slice(0, 3000)}`,
    `Ergebnis:\n${i.result.slice(0, 12000)}`,
    i.artifacts ? i.artifacts.slice(0, 20000) : '',
    i.changes ? i.changes.slice(0, 30000) : ''
  ]
    .filter(Boolean)
    .join('\n\n')
}

const SEVERITY = new Set(['hoch', 'mittel', 'niedrig'])

function points(v: unknown): CritiquePoint[] {
  if (!Array.isArray(v)) return []
  const out: CritiquePoint[] = []
  for (const x of v) {
    if (!x || typeof x !== 'object') continue
    const o = x as Record<string, unknown>
    const befund = clean(o.befund, 400)
    if (!befund) continue
    const s = clean(o.schwere, 10).toLowerCase()
    out.push({ schwere: (SEVERITY.has(s) ? s : 'mittel') as CritiquePoint['schwere'], befund, vorschlag: clean(o.vorschlag, 400) })
    if (out.length >= 5) break
  }
  return out
}

/** Liest ein Kritik-Objekt. null = unlesbar. */
export function critiqueFrom(o: unknown, blickwinkel: string): Critique | null {
  if (!o || typeof o !== 'object') return null
  const j = o as Record<string, unknown>
  if (typeof j.urteil !== 'string' && !Array.isArray(j.punkte)) return null
  if (j.punkte !== undefined && !Array.isArray(j.punkte)) return null
  return { blickwinkel, urteil: clean(j.urteil, 300), punkte: points(j.punkte) }
}

function firstJson(text: string): Record<string, unknown> | null {
  const a = text.indexOf('{')
  const b = text.lastIndexOf('}')
  if (a < 0 || b <= a) return null
  try {
    const v = JSON.parse(text.slice(a, b + 1)) as unknown
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/** Antwort eines Kritikers. null = unlesbar, das hält die Aufgabe nicht auf. */
export function parseCritique(text: string, blickwinkel: string): Critique | null {
  return critiqueFrom(firstJson(text), blickwinkel)
}

/**
 * Antwort des gemeinsamen Aufrufs. Ist schon das Prüfurteil unlesbar, gilt die Prüfung als nicht
 * bestanden (wie bei parseVerdict). Ist nur die Kritik unlesbar, ist critique null.
 */
export function parseCheckAndCritique(text: string, blickwinkel: string, verdictOf: (t: string) => Verdict): { verdict: Verdict; critique: Critique | null } {
  const j = firstJson(text)
  return { verdict: verdictOf(text), critique: critiqueFrom(j?.kritik, blickwinkel) }
}

export const high = (c: Critique): CritiquePoint[] => c.punkte.filter((p) => p.schwere === 'hoch')

/** Mängel für die Nachbesserung aus den hohen Punkten, mit Herkunft. */
export function defectsFrom(cs: Critique[]): string[] {
  return cs.flatMap((c) => high(c).map((p) => `Kritik (${c.blickwinkel}): ${p.befund}${p.vorschlag ? ` Vorschlag: ${p.vorschlag}` : ''}`))
}

const LABEL: Record<CritiquePoint['schwere'], string> = { hoch: 'wichtig', mittel: 'mittel', niedrig: 'klein' }

/** Notiz im Chat. Bei mehreren Kritikern steht der Blickwinkel davor. Ohne Punkte nur das Urteil. */
export function critiqueNote(c: Critique, several: boolean): string {
  const head = several ? `Blickwinkel „${c.blickwinkel}“: ${c.urteil || 'ohne Urteil'}` : c.urteil || 'Kritik ohne Urteil.'
  if (!c.punkte.length) return `${head}\nKeine Einwände.`
  return [head, ...c.punkte.map((p) => `• ${LABEL[p.schwere]}: ${p.befund}${p.vorschlag ? ` Vorschlag: ${p.vorschlag}` : ''}`)].join('\n')
}

/** Punkte für die Skill-Pflege: alle Punkte der letzten Runde, mit Schwere. */
export function critiqueForLearning(cs: Critique[]): string[] {
  return cs.flatMap((c) => c.punkte.map((p) => `[${p.schwere}] ${p.befund}${p.vorschlag ? ` (Vorschlag: ${p.vorschlag})` : ''}`))
}

/** Was im Lauf entstand: Artifacts mit Inhalt, Bilder nur mit Titel und Art. */
export interface RunOutput {
  title: string
  kind: string
  content?: string
}

/**
 * Gekürzte Inhalte der Artifacts dieses Laufs für Prüfung und Kritik. Jedes Artifact höchstens
 * perItem Zeichen, alle zusammen höchstens total. Bilder nur mit Titel und Art.
 */
export function artifactDigest(items: RunOutput[], perItem = 6000, total = 16000): string {
  if (!items.length) return ''
  let left = total
  const parts: string[] = []
  for (const it of items) {
    if (it.content === undefined) {
      parts.push(`- ${it.title || 'ohne Titel'} (${it.kind}, nur Titel)`)
      continue
    }
    const room = Math.max(0, Math.min(perItem, left))
    const body = it.content.slice(0, room)
    left -= body.length
    parts.push(`### ${it.title || 'ohne Titel'} (${it.kind})\n${body}${it.content.length > body.length ? '\n[gekürzt]' : ''}`)
  }
  return `In diesem Lauf entstanden (Artifacts und Bilder):\n${parts.join('\n\n')}`
}
