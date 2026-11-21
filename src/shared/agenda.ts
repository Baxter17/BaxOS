import type { CalEvent } from './types'

/*
 * Agenda nach Tagen. Läuft im Fenster und in Tests, nur mit Intl. Ein Termin erscheint an jedem
 * Tag, den er berührt: über Mitternacht am ersten Tag mit „ab“, am letzten mit „bis“.
 */

export interface AgendaItem {
  event: CalEvent
  /** „10:00–11:00“, „ab 23:00“, „bis 01:30“ oder „ganztägig“. */
  time: string
  /** Für Sortierung im Tag: Minuten seit Mitternacht, Ganztägiges zuerst. */
  order: number
}

export interface AgendaDay {
  date: string
  items: AgendaItem[]
}

const keyFmt = new Map<string, Intl.DateTimeFormat>()
const timeFmt = new Map<string, Intl.DateTimeFormat>()

/** JJJJ-MM-TT eines Zeitpunkts in der Zone (ohne Zone: die des Rechners). */
export function dayOf(ms: number, tz?: string): string {
  const k = tz ?? ''
  let f = keyFmt.get(k)
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' })
    keyFmt.set(k, f)
  }
  return f.format(new Date(ms))
}

export function timeOf(ms: number, tz?: string): string {
  const k = tz ?? ''
  let f = timeFmt.get(k)
  if (!f) {
    f = new Intl.DateTimeFormat('de-DE', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    timeFmt.set(k, f)
  }
  return f.format(new Date(ms))
}

export function shiftDay(key: string, n: number): string {
  const [y, m, d] = key.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1, d + n))
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}`
}

const minutes = (hhmm: string): number => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5))

/** Tage ab `from` (JJJJ-MM-TT), je Tag die Termine. Leere Tage bleiben enthalten. */
export function agenda(events: CalEvent[], from: string, days: number, tz?: string): AgendaDay[] {
  const out: AgendaDay[] = Array.from({ length: days }, (_, i) => ({ date: shiftDay(from, i), items: [] }))
  const index = new Map(out.map((d, i) => [d.date, i]))
  for (const e of events) {
    if (e.allDay) {
      for (let k = e.start; k < e.end; k = shiftDay(k, 1)) {
        const i = index.get(k)
        if (i !== undefined) out[i].items.push({ event: e, time: 'ganztägig', order: -2 })
        if (k > out[out.length - 1].date) break
      }
      continue
    }
    const s = Date.parse(e.start)
    const en = Math.max(s, Date.parse(e.end))
    const first = dayOf(s, tz)
    const last = en > s ? dayOf(en - 1, tz) : first
    for (let k = first; k <= last; k = shiftDay(k, 1)) {
      const i = index.get(k)
      if (i === undefined) {
        if (k > out[out.length - 1].date) break
        continue
      }
      const st = timeOf(s, tz)
      const et = timeOf(en, tz)
      const time = first === last ? (en > s ? `${st}–${et}` : st) : k === first ? `ab ${st}` : k === last ? `bis ${et}` : 'ganztägig'
      out[i].items.push({ event: e, time, order: k === first ? minutes(st) : -1 })
    }
  }
  for (const d of out) d.items.sort((a, b) => a.order - b.order || a.event.title.localeCompare(b.event.title))
  return out
}
