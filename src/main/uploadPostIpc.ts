import type { BrowserWindow, IpcMain, IpcMainInvokeEvent } from 'electron'
import { upEingabeAus } from '../shared/uploadPost'
import type { UploadPostHub } from './uploadPost'

/*
 * POSTING-DIENST: IPC für Upload-Post. Nur das Hauptfenster darf posten oder den Schlüssel setzen. Der Schlüssel geht
 * nur hinein, nie heraus: die Oberfläche bekommt Status, Profile, Konten und Posts ohne Schlüssel.
 */

export const UP_CHANGED = 'up:changed'

export function registerUploadPost(ipc: Pick<IpcMain, 'handle'>, hub: UploadPostHub, win: () => BrowserWindow | null): void {
  const own = (e: IpcMainInvokeEvent): boolean => !!win() && e.sender.id === win()?.webContents.id
  const nein = { fehler: 'Nicht erlaubt.' }
  ipc.handle('up:status', (e) => (own(e) ? hub.status() : { verbunden: false, fehler: nein.fehler }))
  ipc.handle('up:verbinden', (e, key: unknown) => (own(e) && typeof key === 'string' ? hub.verbinden(key) : { verbunden: false, fehler: nein.fehler }))
  ipc.handle('up:profil', (e, profil: unknown) => (own(e) && typeof profil === 'string' && profil.length <= 200 ? hub.profilWaehlen(profil) : { verbunden: false, fehler: nein.fehler }))
  ipc.handle('up:trennen', (e) => (own(e) ? hub.trennen() : { verbunden: false, fehler: nein.fehler }))
  ipc.handle('up:posten', (e, eingabe: unknown) => {
    if (!own(e)) return nein
    const x = upEingabeAus(eingabe)
    return typeof x === 'string' ? { fehler: x } : hub.posten(x)
  })
  ipc.handle('up:posts', (e) => (own(e) ? hub.listeAuffrischen() : []))
  ipc.handle('up:abbrechen', (e, id: unknown) => (own(e) && typeof id === 'string' ? hub.abbrechen(id) : []))
}

/** Für die Meldung an das Fenster: changed in den UploadPostHub-Abhängigkeiten. */
export function upMelden(win: () => BrowserWindow | null): () => void {
  return () => win()?.webContents.send(UP_CHANGED)
}
