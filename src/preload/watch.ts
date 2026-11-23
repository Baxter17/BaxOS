import { ipcRenderer, type IpcRendererEvent } from 'electron'
import type { WatchApi } from '../shared/watch'

/** ZUSCHAUEN: Videos zerlegen, auswerten, Bildschirm aufnehmen, Link-Videos laden. */
export const watchApi: WatchApi = {
  watchStart: (cardId, team) => ipcRenderer.invoke('watch:start', cardId, team),
  watchSave: (cardId, upload) => ipcRenderer.invoke('watch:save', cardId, upload),
  watchFail: (cardId, message) => ipcRenderer.invoke('watch:fail', cardId, message),
  watchVideo: (cardId) => ipcRenderer.invoke('watch:video', cardId),
  watchReady: () => ipcRenderer.invoke('watch:ready'),
  watchProgress: (cardId) => ipcRenderer.send('watch:progress', cardId),
  onWatchSplit: (cb) => {
    const fn = (_e: IpcRendererEvent, cardId: string): void => cb(cardId)
    ipcRenderer.on('watch:split', fn)
    return () => ipcRenderer.removeListener('watch:split', fn)
  },
  watchSources: () => ipcRenderer.invoke('watch:sources'),
  watchPickSource: (id, mic) => ipcRenderer.invoke('watch:pickSource', id, mic),
  watchLoadLink: (cardId, accept) => ipcRenderer.invoke('watch:loadLink', cardId, accept)
}
