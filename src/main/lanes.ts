import type { Lane, TeamId } from '../shared/types'

/*
 * PARALLEL: Wahl der Spur für eine neue Nachricht. Ein Team arbeitet bis zu max Aufgaben gleichzeitig, jede in
 * eigener Spur („design“, „design~2“ …). Ein Chat hat immer nur eine laufende Aufgabe: Nachrichten im selben Chat
 * bauen aufeinander auf und reihen sich deshalb dahinter ein.
 */
export const lanesFor = (team: TeamId, n: number): Lane[] => [team, ...Array.from({ length: Math.max(0, n - 1) }, (_, i) => `${team}~${i + 2}` as Lane)]

export function pickLane(o: { team: TeamId; chatId: string; max: number; busy: (l: Lane) => boolean; chatOf: (l: Lane) => string | undefined; all: number; avoid?: (l: Lane) => boolean }): { lane: Lane } | { wait: 'chat' | 'voll'; lane?: undefined } {
  const lanes = lanesFor(o.team, o.all)
  if (lanes.some((l) => o.busy(l) && o.chatOf(l) === o.chatId)) return { wait: 'chat' }
  const free = lanes.slice(0, Math.max(1, o.max)).filter((l) => !o.busy(l))
  // Spuren, die gemieden werden sollen (dort wartet eine Aufgabe auf ein anderes Team), nur als letzte Wahl.
  const pick = free.find((l) => !o.avoid?.(l)) ?? free[0]
  return pick ? { lane: pick } : { wait: 'voll' }
}
