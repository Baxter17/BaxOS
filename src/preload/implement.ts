import { ipcRenderer } from 'electron'
import type { ImplementApi } from '../shared/implementTypes'

/** Umsetzung: Fenster für die Einwilligung, Start, Einstellungen beim Projekt. */
export const implementApi: ImplementApi = {
  implementOptions: (elementIds) => ipcRenderer.invoke('implement:options', elementIds),
  implement: (req) => ipcRenderer.invoke('implement:start', req),
  implementSettings: (projectId) => ipcRenderer.invoke('implement:settings', projectId),
  setImplementSettings: (projectId, patch) => ipcRenderer.invoke('implement:setSettings', projectId, patch)
}
