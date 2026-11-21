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
