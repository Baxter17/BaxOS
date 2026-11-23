import { ipcRenderer } from 'electron'
import type { RemoteApi } from '../shared/remoteTypes'

/** Cloud-Coding: Verbindungen → Cloud-Server, Abbrechen einer Cloud-Aufgabe. */
export const remoteApi: RemoteApi = {
  remoteStatus: () => ipcRenderer.invoke('remote:status'),
  remoteSetTarget: (target) => ipcRenderer.invoke('remote:setTarget', target),
  remoteSetToken: (token) => ipcRenderer.invoke('remote:setToken', token),
  remoteSetGithubToken: (token) => ipcRenderer.invoke('remote:setGithubToken', token),
  remoteKey: () => ipcRenderer.invoke('remote:key'),
  remoteSetup: () => ipcRenderer.invoke('remote:setup'),
  remoteDoctor: () => ipcRenderer.invoke('remote:doctor'),
  remoteProbe: () => ipcRenderer.invoke('remote:probe'),
  remoteDisconnect: () => ipcRenderer.invoke('remote:disconnect'),
  remoteCancel: (taskId) => ipcRenderer.invoke('remote:cancel', taskId),
  remotePoll: () => ipcRenderer.invoke('remote:poll'),
  remoteConfirmHost: (ok) => ipcRenderer.invoke('remote:confirmHost', ok),
  remotePrune: () => ipcRenderer.invoke('remote:prune'),
  onRemoteChanged: (cb) => {
    const fn = (): void => cb()
    ipcRenderer.on('remote:changed', fn)
    return () => ipcRenderer.removeListener('remote:changed', fn)
  }
}
