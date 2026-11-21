import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import type { UsageEntry, UsageSummary } from '../shared/types'

/** Verbrauchs-Protokoll als JSONL-Datei: eine Zeile pro Modell und Lauf. */
export class Ledger {
  constructor(private readonly file: string) {}

  add(entry: UsageEntry): void {
    appendFileSync(this.file, JSON.stringify(entry) + '\n', 'utf8')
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

/**
 * Fortgesetzte Sitzungen melden laut SDK die Summe seit Beginn der Sitzung, nicht nur den neuen Lauf.
 * Damit nichts doppelt zählt, wird je Sitzung der letzte Stand gemerkt und nur der Zuwachs gebucht.
 * Ist ein gemeldeter Wert kleiner als der letzte Stand, war er offenbar nicht aufsummiert und gilt so.
 */
export class SessionTotals {
  private last = new Map<string, Map<string, Usage>>()

  delta(sessionId: string | undefined, resumed: boolean, usage: Usage[]): Usage[] {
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
    if (sessionId) {
      const m = resumed ? new Map(prev ?? []) : new Map<string, Usage>()
      for (const u of usage) m.set(u.model, u)
      this.last.set(sessionId, m)
      // Speicher klein halten: nur die jüngsten Sitzungen.
      if (this.last.size > 50) this.last.delete(this.last.keys().next().value as string)
    }
    return out
  }
}
