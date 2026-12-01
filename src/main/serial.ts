/*
 * PARALLEL: Mehrere Aufgaben im selben Repo. Git-Schritte, die gemeinsame Dateien des Repos anfassen (fetch, worktree,
 * Branch-Wechsel), laufen je Schlüssel nacheinander. Gleichzeitig scheitern sie sonst an den Sperren von Git, und eine
 * Arbeitskopie würde still von einem alten Stand starten. Ein Fehler hält die folgenden Schritte nicht auf.
 */
export class Serial {
  private readonly tail = new Map<string, Promise<unknown>>()

  run<T>(key: string, job: () => Promise<T>): Promise<T> {
    const before = this.tail.get(key) ?? Promise.resolve()
    const mine = before.then(job, job)
    const end = mine.then(
      () => undefined,
      () => undefined
    )
    this.tail.set(key, end)
    void end.then(() => {
      if (this.tail.get(key) === end) this.tail.delete(key)
    })
    return mine
  }
}
