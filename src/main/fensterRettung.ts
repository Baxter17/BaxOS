import type { BrowserWindow, MessageBoxOptions, MessageBoxReturnValue } from 'electron'

/*
 * FENSTER-RETTUNG: Die Oberfläche ist ein eigener Prozess. Stürzt sie ab oder reagiert nicht mehr, laufen die Teams
 * im Hauptprozess weiter, du siehst aber nur ein stehendes Bild. Hier wird sie neu geladen, ohne BaxOS zu beenden:
 * ein Neustart würde alle laufenden Aufgaben unterbrechen.
 */

/** So viele Abstürze in so kurzer Zeit lädt BaxOS von selbst neu. Danach fragt es, sonst liefe es im Kreis. */
export const MAX_ABSTUERZE = 3
export const ABSTURZ_FENSTER_MS = 60_000

/** Abstürze im Zeitfenster samt dem neuen, und ob noch von selbst neu geladen wird. */
export function absturzZaehlen(bisher: number[], jetzt: number): { zeiten: number[]; selbst: boolean } {
  const zeiten = [...bisher.filter((t) => jetzt - t < ABSTURZ_FENSTER_MS), jetzt]
  return { zeiten, selbst: zeiten.length <= MAX_ABSTUERZE }
}

export interface RettungDeps {
  /** Eine Zeile ins Absturzprotokoll. */
  protokoll(art: string, angaben: Record<string, unknown>): void
  fragen(win: BrowserWindow, o: MessageBoxOptions): Promise<MessageBoxReturnValue>
}

export function fensterRettung(win: BrowserWindow, d: RettungDeps): void {
  let zeiten: number[] = []
  let frage: AbortController | null = null
  const neuLaden = (): void => {
    if (!win.isDestroyed()) win.webContents.reload()
  }

  win.webContents.on('render-process-gone', (_e, det) => {
    frage?.abort()
    if (det.reason === 'clean-exit' || win.isDestroyed()) return
    d.protokoll('oberflaeche-abgestuerzt', { grund: det.reason, code: det.exitCode })
    const z = absturzZaehlen(zeiten, Date.now())
    zeiten = z.zeiten
    // Nicht im Ereignis selbst neu laden: Chromium räumt den alten Prozess noch auf.
    if (z.selbst) return void setTimeout(neuLaden, 100)
    void d
      .fragen(win, { type: 'error', message: 'Die Ansicht stürzt immer wieder ab.', detail: 'Deine Aufgaben laufen weiter. Die Ursache steht in abstuerze.jsonl im Ordner BaxOS.', buttons: ['Noch einmal laden', 'Später'], defaultId: 0, cancelId: 1, noLink: true })
      .then((r) => {
        zeiten = []
        if (r.response === 0) neuLaden()
      })
  })

  win.on('unresponsive', () => {
    if (frage || win.isDestroyed()) return
    d.protokoll('oberflaeche-haengt', {})
    const eigene = new AbortController()
    frage = eigene
    void d
      .fragen(win, { type: 'warning', message: 'Die Ansicht reagiert nicht.', detail: 'Deine Aufgaben laufen weiter. Neu laden unterbricht nichts, nur ungesendeter Text geht verloren.', buttons: ['Ansicht neu laden', 'Warten'], defaultId: 0, cancelId: 1, noLink: true, signal: eigene.signal })
      .then((r) => {
        // Eine hängende Seite nimmt kein Neuladen an: Prozess beenden, render-process-gone lädt neu.
        if (r.response === 0 && !eigene.signal.aborted && !win.isDestroyed()) win.webContents.forcefullyCrashRenderer()
      })
      .finally(() => {
        if (frage === eigene) frage = null
      })
  })
  win.on('responsive', () => frage?.abort())
}
