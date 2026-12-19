import { ipcRenderer } from 'electron'
import type { LeitplankenApi } from '../shared/leitplanken'

/** LEITPLANKEN: Regeln, Hook-Ideen, Mindestlatte und Posting-Zeiten für Videos. */
export const leitplankenApi: LeitplankenApi = {
  leitplanken: () => ipcRenderer.invoke('leit:get'),
  leitplankenSet: (patch) => ipcRenderer.invoke('leit:set', patch),
  leitRegelAdd: (text) => ipcRenderer.invoke('leit:regelAdd', text),
  leitRegelUpdate: (id, patch) => ipcRenderer.invoke('leit:regelUpdate', id, patch),
  leitRegelRemove: (id) => ipcRenderer.invoke('leit:regelRemove', id),
  leitHookAdd: (text, notiz) => ipcRenderer.invoke('leit:hookAdd', text, notiz),
  leitHookRemove: (id) => ipcRenderer.invoke('leit:hookRemove', id),
  onLeitplankenChanged: (cb) => {
    const fn = (): void => cb()
    ipcRenderer.on('leit:changed', fn)
    return () => ipcRenderer.removeListener('leit:changed', fn)
  }
}
