import { ipcMain } from 'electron'
import type { Implementer } from './implement'

/*
 * IPC für Umsetzungen: Fenster für die Einwilligung, Start, Block „Umsetzung“ beim Projekt.
 * Eine Zeile in index.ts ruft das auf. Eingaben aus dem Fenster prüft der Implementer selbst.
 */
export function registerImplement(impl: Implementer, changed: () => void): void {
  ipcMain.handle('implement:options', (_e, ids: unknown) => impl.options(ids))
  ipcMain.handle('implement:start', (_e, req: unknown) => impl.request(req))
  ipcMain.handle('implement:settings', (_e, projectId: unknown) => impl.settings(projectId))
  ipcMain.handle('implement:setSettings', (_e, projectId: unknown, patch: unknown) => {
    const err = impl.setSettings(projectId, patch)
    if (!err) changed()
    return err
  })
}
