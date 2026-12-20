import { ipcRenderer } from 'electron'
import type { UploadPostApi } from '../shared/uploadPost'

/** POSTING-DIENST: Videos über Upload-Post auf TikTok, Instagram, YouTube und Facebook. Der Schlüssel bleibt im Main-Prozess. */
export const uploadPostApi: UploadPostApi = {
  upStatus: () => ipcRenderer.invoke('up:status'),
  upVerbinden: (apiKey) => ipcRenderer.invoke('up:verbinden', apiKey),
  upProfil: (profil) => ipcRenderer.invoke('up:profil', profil),
  upTrennen: () => ipcRenderer.invoke('up:trennen'),
  upPosten: (e) => ipcRenderer.invoke('up:posten', e),
  upPosts: () => ipcRenderer.invoke('up:posts'),
  upAbbrechen: (id) => ipcRenderer.invoke('up:abbrechen', id),
  onUpChanged: (cb) => {
    const fn = (): void => cb()
    ipcRenderer.on('up:changed', fn)
    return () => ipcRenderer.removeListener('up:changed', fn)
  }
}
