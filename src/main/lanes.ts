import type { Lane, TeamId } from '../shared/types'
import { laneTeam } from '../shared/types'

/*
 * PARALLEL: Wahl der Spur für eine neue Nachricht. Ein Team arbeitet beliebig viele Aufgaben gleichzeitig, jede in
 * eigener Spur („design“, „design~2“ …) mit eigenem Agent-Prozess. Ein Chat hat immer nur eine laufende Aufgabe:
 * Nachrichten im selben Chat bauen aufeinander auf und reihen sich deshalb dahinter ein.
 */
export const laneAt = (team: TeamId, n: number): Lane => (n <= 1 ? team : (`${team}~${n}` as Lane))

/** Belegte Spuren mit dem Chat, für den sie belegt sind (schon bevor die Aufgabe darin angelegt ist). */
export class LaneBook {
  private readonly taken = new Map<Lane, string | undefined>()

  has(lane: Lane): boolean {
    return this.taken.has(lane)
  }
  add(lane: Lane, chatId?: string): void {
    this.taken.set(lane, chatId)
  }
  delete(lane: Lane): void {
    this.taken.delete(lane)
  }
  /** Chat, für den die Spur belegt wurde. undefined: nicht belegt oder ohne Chat belegt. */
  chat(lane: Lane): string | undefined {
    return this.taken.get(lane)
  }
  of(team: TeamId): Lane[] {
    return [...this.taken.keys()].filter((l) => laneTeam(l) === team)
  }
  [Symbol.iterator](): IterableIterator<Lane> {
    return this.taken.keys()
  }
}

/** Erste freie Spur des Teams. Es gibt immer eine. Gemiedene Spuren (dort wartet eine Aufgabe auf ein anderes Team) bleiben frei. */
export function freeLane(team: TeamId, busy: (l: Lane) => boolean, avoid: ReadonlySet<Lane> = new Set()): Lane {
  for (let n = 1; ; n++) {
    const lane = laneAt(team, n)
    if (!busy(lane) && !avoid.has(lane)) return lane
  }
}

export function pickLane(o: { team: TeamId; chatId: string; busy: LaneBook; chatOf: (l: Lane) => string | undefined; avoid?: ReadonlySet<Lane> }): { lane: Lane } | { wait: 'chat'; lane?: undefined } {
  if (o.busy.of(o.team).some((l) => o.chatOf(l) === o.chatId)) return { wait: 'chat' }
  return { lane: freeLane(o.team, (l) => o.busy.has(l), o.avoid) }
}

/**
 * Modus „Im Projektordner“: nur eine Aufgabe zur Zeit arbeitet im Ordner selbst. Läuft dort schon eine, bekommt die
 * nächste eine eigene Arbeitskopie, damit sich beide nicht gegenseitig überschreiben.
 */
export class FolderHolder {
  private readonly holder = new Map<string, string>()

  /** true = die Aufgabe darf im Ordner arbeiten. aktiv: läuft die Aufgabe mit dieser ID noch? */
  claim(path: string, taskId: string, aktiv: (taskId: string) => boolean): boolean {
    const now = this.holder.get(path)
    if (now && now !== taskId && aktiv(now)) return false
    this.holder.set(path, taskId)
    return true
  }
}

/** Aufträge, die auf eine bestimmte Spur warten (Fortsetzungen, Cloud-Ergebnisse). Je Chat läuft nur eine Sache zur Zeit. */
export class LaneJobs {
  private readonly jobs = new Map<Lane, { run: () => Promise<void>; chatId?: string }[]>()

  add(lane: Lane, run: () => Promise<void>, chatId?: string): void {
    this.jobs.set(lane, [...(this.jobs.get(lane) ?? []), { run, ...(chatId ? { chatId } : {}) }])
  }

  /** Nächster Auftrag einer freien Spur des Teams, dessen Chat gerade nicht arbeitet. Er verlässt die Schlange. */
  take(team: TeamId, busy: (l: Lane) => boolean, chatBusy: (chatId: string) => boolean): { lane: Lane; run: () => Promise<void>; chatId?: string } | null {
    for (const [lane, list] of this.jobs) {
      if (laneTeam(lane) !== team || busy(lane)) continue
      const i = list.findIndex((j) => !j.chatId || !chatBusy(j.chatId))
      if (i < 0) continue
      const [job] = list.splice(i, 1)
      if (!list.length) this.jobs.delete(lane)
      return { lane, ...job }
    }
    return null
  }
}
