import { ipcRenderer } from 'electron'
import type { MetaApi } from '../shared/meta'

/** META: Reels auf Instagram posten, sofort oder geplant. Das Token bleibt im Main-Prozess. */
export const metaApi: MetaApi = {
  metaStatus: () => ipcRenderer.invoke('meta:status'),
  metaVerbinden: (token) => ipcRenderer.invoke('meta:verbinden', token),
  metaTrennen: () => ipcRenderer.invoke('meta:trennen'),
  metaPosten: (e) => ipcRenderer.invoke('meta:posten', e),
  metaPosts: () => ipcRenderer.invoke('meta:posts'),
  metaPostAbbrechen: (id) => ipcRenderer.invoke('meta:abbrechen', id),
  onMetaChanged: (cb) => {
    const fn = (): void => cb()
    ipcRenderer.on('meta:changed', fn)
    return () => ipcRenderer.removeListener('meta:changed', fn)
  }
}
