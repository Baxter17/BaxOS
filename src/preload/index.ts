import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { AgentEvent, BaxApi } from '../shared/types'

const api: BaxApi = {
  platform: process.platform,
  history: (team) => ipcRenderer.invoke('chat:history', team),
  send: (team, text) => ipcRenderer.invoke('chat:send', team, text),
  cancel: (team) => ipcRenderer.invoke('chat:cancel', team),
  onAgentEvent: (cb) => {
    const fn = (_e: IpcRendererEvent, ev: AgentEvent): void => cb(ev)
    ipcRenderer.on('agent:event', fn)
    return () => ipcRenderer.removeListener('agent:event', fn)
  },
  usageToday: () => ipcRenderer.invoke('usage:today'),
  notes: (query) => ipcRenderer.invoke('vault:notes', query),
  note: (id) => ipcRenderer.invoke('vault:note', id),
  onVaultChanged: (cb) => {
    const fn = (): void => cb()
    ipcRenderer.on('vault:changed', fn)
    return () => ipcRenderer.removeListener('vault:changed', fn)
  },
  openVault: () => ipcRenderer.invoke('vault:open')
}

contextBridge.exposeInMainWorld('bax', api)
