import { ipcRenderer } from 'electron'
import type { HandoverApi } from '../shared/handover'

/** Stand-Datei, Todos und Sprünge zwischen Chats. */
export const handoverApi: HandoverApi = {
  handover: (chatId) => ipcRenderer.invoke('handover:view', chatId),
  saveStandSection: (chatId, key, body) => ipcRenderer.invoke('handover:save', chatId, key, body),
  openStandFile: (chatId) => ipcRenderer.invoke('handover:openFile', chatId),
  openChatById: (chatId) => ipcRenderer.invoke('handover:openChat', chatId),
  chatTitles: (ids) => ipcRenderer.invoke('handover:titles', ids),
  onHandoverChanged: (cb) => {
    const fn = (): void => cb()
    ipcRenderer.on('handover:changed', fn)
    return () => ipcRenderer.removeListener('handover:changed', fn)
  }
}
