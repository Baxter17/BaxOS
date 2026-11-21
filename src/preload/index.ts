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
  openVault: () => ipcRenderer.invoke('vault:open'),
  busy: () => ipcRenderer.invoke('chat:busy'),
  task: (team) => ipcRenderer.invoke('task:get', team),
  attention: () => ipcRenderer.invoke('attention:list'),
  onAttention: (cb) => {
    const fn = (): void => cb()
    ipcRenderer.on('attention:changed', fn)
    return () => ipcRenderer.removeListener('attention:changed', fn)
  },
  resolveAttention: (id, action) => ipcRenderer.invoke('attention:resolve', id, action),
  graph: () => ipcRenderer.invoke('vault:graph'),
  connectors: () => ipcRenderer.invoke('connectors:list'),
  openSettings: () => ipcRenderer.invoke('settings:open'),
  cards: (query, category) => ipcRenderer.invoke('board:cards', query, category),
  addText: (title, text, source, team) => ipcRenderer.invoke('board:addText', title, text, source, team),
  addUrl: (url) => ipcRenderer.invoke('board:addUrl', url),
  addImage: (name, data, source) => ipcRenderer.invoke('board:addImage', name, data, source),
  updateCard: (id, patch) => ipcRenderer.invoke('board:update', id, patch),
  removeCard: (id) => ipcRenderer.invoke('board:remove', id),
  artifact: (id, version) => ipcRenderer.invoke('artifact:get', id, version),
  onBoardChanged: (cb) => {
    const fn = (_e: IpcRendererEvent, opened?: string): void => cb(opened)
    ipcRenderer.on('board:changed', fn)
    return () => ipcRenderer.removeListener('board:changed', fn)
  }
}

contextBridge.exposeInMainWorld('bax', api)
