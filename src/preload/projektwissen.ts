import { ipcRenderer, type IpcRendererEvent } from 'electron'
import type { ProjektWissenApi } from '../shared/projektwissenTypes'

/** PROJEKTWISSEN: Projekt-Skills, Hooks-Einwilligung, Standard-Skills, Prüfen in Verbindungen. */
export const projektwissenApi: ProjektWissenApi = {
  projektWissen: () => ipcRenderer.invoke('projektwissen:list'),
  projektSkills: (team) => ipcRenderer.invoke('projektwissen:team', team),
  projektHooks: (projectId, on) => ipcRenderer.invoke('projektwissen:hooks', projectId, on),
  projektPruefen: (projectId) => ipcRenderer.invoke('projektwissen:pruefen', projectId),
  setStandardSkill: (target, on) => ipcRenderer.invoke('projektwissen:standard', target, on),
  onProjektWissenChanged: (cb) => {
    const fn = (_e: IpcRendererEvent): void => cb()
    ipcRenderer.on('projektwissen:changed', fn)
    return () => ipcRenderer.removeListener('projektwissen:changed', fn)
  }
}
