import { ipcRenderer } from 'electron'
import type { CloudApi } from '../shared/cloudTypes'

/** Cloud-Eingang (Vercel). */
export const cloudApi: CloudApi = {
  cloudStatus: () => ipcRenderer.invoke('cloud:status'),
  cloudSetup: (token) => ipcRenderer.invoke('cloud:setup', token),
  cloudRedeploy: () => ipcRenderer.invoke('cloud:redeploy'),
  cloudRotate: () => ipcRenderer.invoke('cloud:rotate'),
  cloudDisconnect: () => ipcRenderer.invoke('cloud:disconnect'),
  cloudSyncNow: () => ipcRenderer.invoke('cloud:syncNow'),
  cloudPairLink: () => ipcRenderer.invoke('cloud:pairLink'),
  cloudThumbJobs: () => ipcRenderer.invoke('cloud:thumbJobs'),
  cloudThumbSource: (asset) => ipcRenderer.invoke('cloud:thumbSource', asset),
  cloudThumbPut: (asset, jpeg) => ipcRenderer.invoke('cloud:thumbPut', asset, jpeg),
  onCloudChanged: (cb) => {
    const fn = (): void => cb()
    ipcRenderer.on('cloud:changed', fn)
    return () => ipcRenderer.removeListener('cloud:changed', fn)
  }
}
