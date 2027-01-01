import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrowserWindow, MessageBoxOptions } from 'electron'
import { absturzZaehlen, fensterRettung, MAX_ABSTUERZE } from '../src/main/fensterRettung'

const aufbau = (antwort: number | Promise<number> = 1) => {
  const webContents = Object.assign(new EventEmitter(), { reload: vi.fn(), forcefullyCrashRenderer: vi.fn() })
  const win = Object.assign(new EventEmitter(), { webContents, isDestroyed: () => false })
  const protokoll = vi.fn()
  const fragen = vi.fn(async (_w: BrowserWindow, _o: MessageBoxOptions) => ({ response: await antwort, checkboxChecked: false }))
  fensterRettung(win as unknown as BrowserWindow, { protokoll, fragen })
  const absturz = (reason = 'crashed'): void => void webContents.emit('render-process-gone', {}, { reason, exitCode: 1 })
  return { win, webContents, protokoll, fragen, absturz }
}

describe('Fenster-Rettung', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  it('zählt nur Abstürze der letzten Minute', () => {
    expect(absturzZaehlen([0, 1000], 2000)).toEqual({ zeiten: [0, 1000, 2000], selbst: true })
    expect(absturzZaehlen([0, 1000, 2000], 3000).selbst).toBe(false)
    expect(absturzZaehlen([0, 1000, 2000], 70_000)).toEqual({ zeiten: [70_000], selbst: true })
  })

  it('lädt nach einem Absturz von selbst neu und schreibt den Grund auf', () => {
    const t = aufbau()
    t.absturz('oom')
    vi.advanceTimersByTime(200)
    expect(t.webContents.reload).toHaveBeenCalledTimes(1)
    expect(t.protokoll).toHaveBeenCalledWith('oberflaeche-abgestuerzt', { grund: 'oom', code: 1 })
    expect(t.fragen).not.toHaveBeenCalled()
  })

  it('lässt normales Beenden in Ruhe', () => {
    const t = aufbau()
    t.absturz('clean-exit')
    vi.advanceTimersByTime(200)
    expect(t.webContents.reload).not.toHaveBeenCalled()
  })

  it('fragt bei Absturz in Serie, statt im Kreis zu laden', async () => {
    const t = aufbau(0)
    for (let i = 0; i < MAX_ABSTUERZE; i++) t.absturz()
    await vi.advanceTimersByTimeAsync(200)
    expect(t.webContents.reload).toHaveBeenCalledTimes(MAX_ABSTUERZE)
    t.absturz()
    await vi.advanceTimersByTimeAsync(200)
    expect(t.fragen).toHaveBeenCalledTimes(1)
    expect(t.webContents.reload).toHaveBeenCalledTimes(MAX_ABSTUERZE + 1)
  })

  it('beendet eine hängende Ansicht nur auf Wunsch', async () => {
    const warten = aufbau(1)
    warten.win.emit('unresponsive')
    await vi.advanceTimersByTimeAsync(10)
    expect(warten.webContents.forcefullyCrashRenderer).not.toHaveBeenCalled()
    const laden = aufbau(0)
    laden.win.emit('unresponsive')
    laden.win.emit('unresponsive')
    await vi.advanceTimersByTimeAsync(10)
    expect(laden.fragen).toHaveBeenCalledTimes(1)
    expect(laden.webContents.forcefullyCrashRenderer).toHaveBeenCalledTimes(1)
  })

  it('schließt die Frage, wenn die Ansicht wieder reagiert', async () => {
    const t = aufbau(new Promise<number>((ok) => setTimeout(() => ok(0), 100)))
    t.win.emit('unresponsive')
    t.win.emit('responsive')
    await vi.advanceTimersByTimeAsync(200)
    expect(t.fragen.mock.calls[0][1].signal?.aborted).toBe(true)
    expect(t.webContents.forcefullyCrashRenderer).not.toHaveBeenCalled()
  })
})
