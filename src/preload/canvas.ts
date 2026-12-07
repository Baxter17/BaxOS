import { ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import type { CanvasApi } from '../shared/canvasTypes'

/** Canvas im Referenz-Board und Design-Systeme. */
export const canvasApi: CanvasApi = {
  canvasState: () => ipcRenderer.invoke('canvas:state'),
  canvasElement: (id) => ipcRenderer.invoke('canvas:element', id),
  canvasAddPage: (name) => ipcRenderer.invoke('canvas:addPage', name),
  canvasRenamePage: (id, name, systemId) => ipcRenderer.invoke('canvas:renamePage', id, name, systemId),
  canvasRemovePage: (id, force) => ipcRenderer.invoke('canvas:removePage', id, force === true),
  canvasAdd: (pageId, input) => ipcRenderer.invoke('canvas:add', pageId, input),
  canvasUpdate: (id, patch) => ipcRenderer.invoke('canvas:update', id, patch),
  canvasDuplicate: (id) => ipcRenderer.invoke('canvas:duplicate', id),
  canvasRemove: (id) => ipcRenderer.invoke('canvas:remove', id),
  canvasPin: (id, pin) => ipcRenderer.invoke('canvas:pin', id, pin),
  canvasPinDone: (id, pinId, done) => ipcRenderer.invoke('canvas:pinDone', id, pinId, done),
  canvasTeamDiff: (id, team) => ipcRenderer.invoke('canvas:teamDiff', id, team),
  canvasCopy: (text) => ipcRenderer.invoke('canvas:copy', text),
  canvasCopyImage: (rect) => ipcRenderer.invoke('canvas:copyImage', rect),
  canvasMarkImplementing: (ids, team) => ipcRenderer.invoke('canvas:markImplementing', ids, team),
  canvasAsTemplate: (id) => ipcRenderer.invoke('canvas:asTemplate', id),
  onCanvasChanged: (cb) => {
    const fn = (): void => cb()
    ipcRenderer.on('canvas:changed', fn)
    return () => ipcRenderer.removeListener('canvas:changed', fn)
  },
  onCanvasReveal: (cb) => {
    const fn = (_e: IpcRendererEvent, id: string): void => cb(id)
    ipcRenderer.on('canvas:reveal', fn)
    return () => ipcRenderer.removeListener('canvas:reveal', fn)
  },
  canvasReveal: (id) => ipcRenderer.invoke('canvas:reveal', id),
  draftAnswer: (input) => ipcRenderer.invoke('canvas:draftAnswer', input),
  draftExempt: (team) => ipcRenderer.invoke('canvas:draftExempt', team),
  designSystems: () => ipcRenderer.invoke('design:list'),
  designSave: (input) => ipcRenderer.invoke('design:save', input),
  designRemove: (id) => ipcRenderer.invoke('design:remove', id),
  designImport: (input) => ipcRenderer.invoke('design:import', input),
  designImportDropped: (file, systemId) => ipcRenderer.invoke('design:import', { file: webUtils.getPathForFile(file), ...(systemId ? { systemId } : {}) }),
  designCandidates: (projectId) => ipcRenderer.invoke('design:candidates', projectId),
  designPickFile: () => ipcRenderer.invoke('design:pickFile')
}
