import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }))

import { ipcMain } from 'electron'
import { registerImplement } from '../src/main/implementIpc'
import type { Implementer } from '../src/main/implement'
import type { ImplementResult } from '../src/shared/implementTypes'

/*
 * ENTWURF: Der Master-Eintrag „Entwurf umsetzen“ bleibt offen, bis die Umsetzung wirklich startet. Vorher schloss
 * ein Klick ihn sofort, auch wenn das Fenster (Projekt wählen, Einwilligung) abgebrochen wurde: dann war der Entwurf
 * freigegeben, aber nirgends mehr als offen sichtbar.
 */

function starten(antwort: ImplementResult): { start: (req: unknown) => Promise<ImplementResult>; gestartet: string[][] } {
  const handle = vi.mocked(ipcMain.handle)
  handle.mockClear()
  const gestartet: string[][] = []
  const impl = { request: async () => antwort, options: vi.fn(), settings: vi.fn(), setSettings: vi.fn() } as unknown as Implementer
  registerImplement(impl, () => {}, (ids) => void gestartet.push(ids))
  const handler = handle.mock.calls.find(([kanal]) => kanal === 'implement:start')![1] as (e: unknown, req: unknown) => Promise<ImplementResult>
  return { start: (req) => handler({}, req), gestartet }
}

describe('Umsetzung starten: Master-Eintrag erst bei echtem Start erledigt', () => {
  it('Start mit Chat: der Eintrag zu genau diesen Elementen ist erledigt', async () => {
    const { start, gestartet } = starten({ chatId: 'chat-um' })
    expect(await start({ elementIds: ['e1', 'e2', 3] })).toEqual({ chatId: 'chat-um' })
    expect(gestartet).toEqual([['e1', 'e2']])
  })
  it('Fenster nötig, Fehler oder ohne Elemente: der Eintrag bleibt offen', async () => {
    for (const antwort of [{ ask: true }, { error: 'Kein Projekt verbunden.' }] satisfies ImplementResult[]) {
      const { start, gestartet } = starten(antwort)
      await start({ elementIds: ['e1'] })
      expect(gestartet).toEqual([])
    }
    const { start, gestartet } = starten({ chatId: 'chat-um' })
    await start({})
    await start(null)
    expect(gestartet).toEqual([])
  })
})
