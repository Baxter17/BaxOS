import { existsSync } from 'node:fs'
import { readJson, writeJson } from './store'
import type { AttentionItem } from '../shared/types'

/** Der Master: sammelt alles, was eine Entscheidung von Thomas braucht. Arbeitet ohne Modell, kostet keine Token. */
export class Attention {
  private items: AttentionItem[] = []

  constructor(
    private readonly file: string,
    private readonly onChange: (open: number, added?: AttentionItem) => void
  ) {
    if (existsSync(file)) {
      try {
        this.items = readJson<AttentionItem[]>(file, [], { valid: (v): v is AttentionItem[] => Array.isArray(v) })
      } catch {
        this.items = []
      }
    }
  }

  private save(added?: AttentionItem): void {
    // Offene Einträge bleiben alle erhalten, von den erledigten nur die letzten 30.
    const open = this.items.filter((i) => !i.resolved)
    const done = this.items.filter((i) => i.resolved).slice(-30)
    this.items = [...done, ...open]
    writeJson(this.file, this.items)
    this.onChange(open.length, added)
  }

  list(): AttentionItem[] {
    return [...this.items].reverse()
  }

  openCount(): number {
    return this.items.filter((i) => !i.resolved).length
  }

  add(item: Omit<AttentionItem, 'id' | 'at'>): AttentionItem {
    // Gleicher Fehler derselben Aufgabe: ein Eintrag mit Zähler statt eines Stapels. Auch nach
    // „Erneut versuchen“ kommt derselbe Eintrag wieder hoch, mit erhöhtem Zähler.
    if (item.kind === 'fehler' && item.taskId) {
      const same = this.items.find((i) => (!i.resolved || i.resolved === 'retry') && i.kind === 'fehler' && i.taskId === item.taskId && i.detail === item.detail)
      if (same) {
        same.resolved = undefined
        same.count = (same.count ?? 1) + 1
        same.at = new Date().toISOString()
        this.items = [...this.items.filter((i) => i !== same), same]
        this.save()
        return same
      }
    }
    const full: AttentionItem = { ...item, id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, at: new Date().toISOString() }
    this.items.push(full)
    this.save(full)
    return full
  }

  /** Markiert einen Eintrag als erledigt und gibt ihn zurück, falls er noch offen war. */
  resolve(id: string, action: string): AttentionItem | null {
    const item = this.items.find((i) => i.id === id)
    if (!item || item.resolved || !item.actions.some((a) => a.id === action)) return null
    item.resolved = action
    this.save()
    return item
  }

  /** Schließt einen offenen Eintrag, der nicht mehr bedienbar ist (z. B. nach einem Neustart). */
  close(id: string, reason: string): void {
    const item = this.items.find((i) => i.id === id)
    if (!item || item.resolved) return
    item.resolved = reason
    this.save()
  }

  /** Nach einem Update: offene Einträge, die zum Filter passen, bekommen die neuen Aktionen (etwa ein neuer Knopf). */
  aktionenErneuern(match: (i: AttentionItem) => boolean, actions: (i: AttentionItem) => AttentionItem['actions']): void {
    let changed = false
    for (const i of this.items) {
      if (i.resolved || !match(i)) continue
      const neu = actions(i)
      if (JSON.stringify(neu) === JSON.stringify(i.actions)) continue
      i.actions = neu
      changed = true
    }
    if (changed) this.save()
  }

  /** Einen Eintrag nachschlagen. */
  get(id: string): AttentionItem | null {
    return this.items.find((i) => i.id === id) ?? null
  }

  /** Erledigt offene Einträge, die zu einem Filter passen, z. B. Rückfragen nach einer neuen Nachricht. */
  resolveWhere(match: (i: AttentionItem) => boolean, action: string): void {
    let changed = false
    for (const i of this.items) {
      if (!i.resolved && match(i)) {
        i.resolved = action
        changed = true
      }
    }
    if (changed) this.save()
  }
}
