import { existsSync, readFileSync } from 'node:fs'
import { appendJsonl } from './store'
import type { UsageEntry, UsageSummary } from '../shared/types'

/** Verbrauchs-Protokoll als JSONL-Datei: eine Zeile pro Modell und Lauf. */
export class Ledger {
  constructor(private readonly file: string) {}

  add(entry: UsageEntry): void {
    appendJsonl(this.file, entry)
  }

  entries(): UsageEntry[] {
    if (!existsSync(this.file)) return []
    const out: UsageEntry[] = []
    for (const line of readFileSync(this.file, 'utf8').split('\n')) {
      if (!line.trim()) continue
      try {
        out.push(JSON.parse(line) as UsageEntry)
      } catch {
        // beschädigte Zeile überspringen
      }
    }
    return out
  }

  /** Summe aller Einträge ab dem angegebenen Zeitpunkt. */
  summary(since: Date): UsageSummary {
    const s: UsageSummary = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, costUsd: 0, runs: 0, byTeam: {} }
    for (const e of this.entries()) {
      if (new Date(e.at) < since) continue
      s.inputTokens += e.inputTokens
      s.outputTokens += e.outputTokens
      s.cacheReadTokens += e.cacheReadTokens
      s.costUsd += e.costUsd
      s.runs += 1
      const t = (s.byTeam[e.team] ??= { tokens: 0, runs: 0 })
      t.tokens += e.inputTokens + e.outputTokens
      t.runs += 1
    }
    return s
  }
}

/** Listenpreise als Rückfall in US-Dollar je Million Token, wenn das SDK keine Kosten meldet (Sonnet-Niveau, eher zu hoch). */
const FALLBACK = { input: 3, output: 15, cacheWrite: 3.75, cacheRead: 0.3 }

/**
 * Kosten eines Laufs in US-Dollar. Maßgeblich ist costUsd aus dem SDK (enthält Cache-Lesen und
 * -Schreiben). Meldet das SDK 0, obwohl Token angefallen sind, wird mit Listenpreisen geschätzt,
 * damit die Budgetbremse nie blind ist.
 */
export function usageCost(u: Pick<UsageEntry, 'inputTokens' | 'outputTokens' | 'cacheReadTokens' | 'cacheWriteTokens' | 'costUsd'>): number {
  if (u.costUsd > 0) return u.costUsd
  const m = 1_000_000
  return (u.inputTokens * FALLBACK.input + u.outputTokens * FALLBACK.output + (u.cacheWriteTokens ?? 0) * FALLBACK.cacheWrite + (u.cacheReadTokens ?? 0) * FALLBACK.cacheRead) / m
}

/** Alle Token eines Laufs, Cache eingeschlossen. */
export const allTokens = (u: Pick<UsageEntry, 'inputTokens' | 'outputTokens' | 'cacheReadTokens' | 'cacheWriteTokens'>): number => u.inputTokens + u.outputTokens + (u.cacheReadTokens ?? 0) + (u.cacheWriteTokens ?? 0)

type Usage = Omit<UsageEntry, 'at' | 'team' | 'role'>

/** ANHALTEN: Gespeicherter Stand je Sitzung (letzter gemeldeter Stand je Modell), damit er einen Neustart überlebt. */
export type SessionUsage = Record<string, Usage[]>

const isUsage = (u: unknown): u is Usage => {
  const x = u as Record<string, unknown> | null
  return !!x && typeof x.model === 'string' && ['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'costUsd'].every((k) => typeof x[k] === 'number' && Number.isFinite(x[k]))
}

/**
 * Fortgesetzte Sitzungen melden laut SDK die Summe seit Beginn der Sitzung, nicht nur den neuen Lauf (auch
 * nach einem Neustart: die Summe steht im Protokoll der Sitzung, einschließlich der fertigen Aufrufe eines
 * abgebrochenen Laufs). Damit nichts doppelt zählt, wird je Sitzung der letzte Stand gemerkt und nur der
 * Zuwachs gebucht. Ist ein gemeldeter Wert kleiner als der letzte Stand, war er offenbar nicht aufsummiert
 * und gilt so. Mit onChange wird der Stand gespeichert und überlebt einen Neustart von BaxOS.
 */
export class SessionTotals {
  private last = new Map<string, Map<string, Usage>>()

  constructor(
    initial: SessionUsage = {},
    private readonly onChange: (all: SessionUsage) => void = () => {},
    /** So viele Sitzungen bleiben gemerkt, die jüngsten. */
    private readonly max = 50
  ) {
    for (const [id, list] of Object.entries(initial && typeof initial === 'object' ? initial : {})) {
      if (!Array.isArray(list)) continue
      const ok = list.filter(isUsage)
      if (ok.length) this.last.set(id, new Map(ok.map((u) => [u.model, { ...u }])))
    }
  }

  /** remember = false: nur rechnen, den Stand nicht merken (Läufe, die nie fortgesetzt werden). */
  delta(sessionId: string | undefined, resumed: boolean, usage: Usage[], remember = true): Usage[] {
    const prev = sessionId && resumed ? this.last.get(sessionId) : undefined
    const out = usage.map((u) => {
      const p = prev?.get(u.model)
      if (!p || u.costUsd < p.costUsd || u.inputTokens + u.outputTokens < p.inputTokens + p.outputTokens) return u
      return {
        model: u.model,
        inputTokens: u.inputTokens - p.inputTokens,
        outputTokens: u.outputTokens - p.outputTokens,
        cacheReadTokens: u.cacheReadTokens - p.cacheReadTokens,
        cacheWriteTokens: u.cacheWriteTokens - p.cacheWriteTokens,
        costUsd: u.costUsd - p.costUsd
      }
    })
    if (sessionId && remember) {
      const m = resumed ? new Map(prev ?? []) : new Map<string, Usage>()
      for (const u of usage) m.set(u.model, u)
      // Zuletzt benutzt steht hinten: so fallen nur lange ungenutzte Sitzungen heraus.
      this.last.delete(sessionId)
      this.last.set(sessionId, m)
      while (this.last.size > this.max) this.last.delete(this.last.keys().next().value as string)
      this.onChange(this.toJSON())
    }
    return out
  }

  toJSON(): SessionUsage {
    return Object.fromEntries([...this.last].map(([id, m]) => [id, [...m.values()]]))
  }
}
