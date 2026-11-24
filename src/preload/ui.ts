import { ipcRenderer } from 'electron'
import type { UiApi } from '../shared/uiTypes'

/** Selbsttest und Diktat. */
export const uiApi: UiApi = {
  health: () => ipcRenderer.invoke('health:check'),
  voiceStatus: () => ipcRenderer.invoke('voice:status'),
  setVoice: (patch) => ipcRenderer.invoke('voice:settings', patch),
  transcribe: (wav) => ipcRenderer.invoke('voice:transcribe', wav),
  micAccess: () => ipcRenderer.invoke('voice:access'),
  claudeLogin: () => ipcRenderer.invoke('health:login'),
  claudeLoginCancel: () => ipcRenderer.invoke('health:loginCancel'),
  roleModels: () => ipcRenderer.invoke('models:get'),
  setRoleModel: (role, model) => ipcRenderer.invoke('models:set', role, model),
  budgetLevel: () => ipcRenderer.invoke('settings:budget'),
  setBudgetLevel: (level) => ipcRenderer.invoke('settings:setBudget', level),
  autoApprove: () => ipcRenderer.invoke('settings:autoApprove'),
  review: () => ipcRenderer.invoke('settings:review'),
  setReview: (on: boolean) => ipcRenderer.invoke('settings:setReview', on),
  setAutoApprove: (on) => ipcRenderer.invoke('settings:setAutoApprove', on),
  userName: () => ipcRenderer.invoke('settings:name'),
  figmaSet: () => ipcRenderer.invoke('settings:figmaSet'),
  videoStatus: () => ipcRenderer.invoke('video:status'),
  videoSet: (patch: { voice?: string; ffmpeg?: string }) => ipcRenderer.invoke('video:set', patch),
  setUserName: (name) => ipcRenderer.invoke('settings:setName', name)
}
