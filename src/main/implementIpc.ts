import { ipcMain } from 'electron'
import type { Implementer } from './implement'

/*
 * IPC für Umsetzungen: Fenster für die Einwilligung, Start, Block „Umsetzung“ beim Projekt.
 * Eine Zeile in index.ts ruft das auf. Eingaben aus dem Fenster prüft der Implementer selbst.
 */
export function registerImplement(impl: Implementer, changed: () => void, gestartet: (elementIds: string[]) => void = () => {}): void {
  ipcMain.handle('implement:options', (_e, ids: unknown) => impl.options(ids))
  ipcMain.handle('implement:start', async (_e, req: unknown) => {
    const r = await impl.request(req)
    // ENTWURF: Erst wenn die Umsetzung wirklich startet, ist der Eintrag „Entwurf umsetzen“ im Master erledigt.
    const ids = req && typeof req === 'object' && Array.isArray((req as { elementIds?: unknown }).elementIds) ? (req as { elementIds: unknown[] }).elementIds.filter((x): x is string => typeof x === 'string') : []
    if (r.chatId && ids.length) gestartet(ids)
    return r
  })
  ipcMain.handle('implement:settings', (_e, projectId: unknown) => impl.settings(projectId))
  ipcMain.handle('implement:setSettings', (_e, projectId: unknown, patch: unknown) => {
    const err = impl.setSettings(projectId, patch)
    if (!err) changed()
    return err
  })
}
