import type { BrowserWindow, IpcMain, IpcMainInvokeEvent } from 'electron'
import { postEingabeAus } from '../shared/meta'
import type { MetaHub } from './meta'

/*
 * META: IPC für Instagram. Nur das Hauptfenster darf posten oder das Token setzen. Das Token geht nur hinein,
 * nie heraus: die Oberfläche bekommt Status, Konto und Posts ohne Token.
 */

export const META_CHANGED = 'meta:changed'

export function registerMeta(ipc: Pick<IpcMain, 'handle'>, hub: MetaHub, win: () => BrowserWindow | null): void {
  const own = (e: IpcMainInvokeEvent): boolean => !!win() && e.sender.id === win()?.webContents.id
  const nein = { fehler: 'Nicht erlaubt.' }
  ipc.handle('meta:status', (e) => (own(e) ? hub.status() : { verbunden: false, fehler: nein.fehler }))
  ipc.handle('meta:verbinden', (e, token: unknown) => (own(e) && typeof token === 'string' ? hub.verbinden(token) : { verbunden: false, fehler: nein.fehler }))
  ipc.handle('meta:trennen', (e) => (own(e) ? hub.trennen() : { verbunden: false, fehler: nein.fehler }))
  ipc.handle('meta:posten', (e, eingabe: unknown) => {
    if (!own(e)) return nein
    const x = postEingabeAus(eingabe)
    return typeof x === 'string' ? { fehler: x } : hub.posten(x)
  })
  ipc.handle('meta:posts', (e) => (own(e) ? hub.liste() : []))
  ipc.handle('meta:abbrechen', (e, id: unknown) => (own(e) && typeof id === 'string' ? hub.abbrechen(id) : []))
}

/** Für die Board-Meldung an das Fenster: changed in den MetaHub-Abhängigkeiten. */
export function metaMelden(win: () => BrowserWindow | null): () => void {
  return () => win()?.webContents.send(META_CHANGED)
}
