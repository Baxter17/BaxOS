import { ipcRenderer } from 'electron'
import type { UiApi } from '../shared/uiTypes'

/** Selbsttest und Diktat. */
export const uiApi: UiApi = {
  uiFehler: (wo, text) => ipcRenderer.invoke('ui:fehler', wo, text),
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
  tokenSchwelle: () => ipcRenderer.invoke('settings:tokenSchwelle'),
  setTokenSchwelle: (n) => ipcRenderer.invoke('settings:setTokenSchwelle', n),
  autoApprove: () => ipcRenderer.invoke('settings:autoApprove'),
  autoModus: () => ipcRenderer.invoke('settings:autoModus'),
  setAutoModus: (on) => ipcRenderer.invoke('settings:setAutoModus', on),
  review: () => ipcRenderer.invoke('settings:review'),
  setReview: (on: boolean) => ipcRenderer.invoke('settings:setReview', on),
  codingSkills: () => ipcRenderer.invoke('settings:codingSkills'),
  setCodingSkills: (list: string[] | string) => ipcRenderer.invoke('settings:setCodingSkills', list),
  setAutoApprove: (on) => ipcRenderer.invoke('settings:setAutoApprove', on),
  userName: () => ipcRenderer.invoke('settings:name'),
  figmaSet: () => ipcRenderer.invoke('settings:figmaSet'),
  blendkitSet: () => ipcRenderer.invoke('settings:blendkitSet'),
  figmaBibliotheken: () => ipcRenderer.invoke('figma:bibliotheken'),
  figmaBibliothekAdd: (link) => ipcRenderer.invoke('figma:bibliothekAdd', link),
  figmaBibliothekRemove: (key) => ipcRenderer.invoke('figma:bibliothekRemove', key),
  videoStatus: () => ipcRenderer.invoke('video:status'),
  videoVerbessern: (cardId, wuensche) => ipcRenderer.invoke('video:verbessern', cardId, wuensche),
  videoSet: (patch: { voice?: string; ffmpeg?: string }) => ipcRenderer.invoke('video:set', patch),
  videoSkripte: () => ipcRenderer.invoke('video:skripte'),
  videoSkriptSave: (input) => ipcRenderer.invoke('video:skriptSave', input),
  videoSkriptRemove: (id) => ipcRenderer.invoke('video:skriptRemove', id),
  onVideoSkripteChanged: (cb) => {
    const fn = (): void => cb()
    ipcRenderer.on('video:skripteChanged', fn)
    return () => ipcRenderer.removeListener('video:skripteChanged', fn)
  },
  videoCanvasElements: () => ipcRenderer.invoke('video:canvasElements'),
  videoCanvasThumb: (id) => ipcRenderer.invoke('video:canvasThumb', id),
  videoScreen: (input) => ipcRenderer.invoke('video:screen', input),
  videoRender: (drehbuch) => ipcRenderer.invoke('video:render', drehbuch),
  onVideoProgress: (cb) => {
    const fn = (_e: unknown, text: string): void => cb(text)
    ipcRenderer.on('video:progress', fn)
    return () => ipcRenderer.removeListener('video:progress', fn)
  },
  videoKlangVarianten: (input) => ipcRenderer.invoke('video:klangVarianten', input),
  videoKlangMarke: () => ipcRenderer.invoke('video:klangMarke'),
  videoVorlagen: () => ipcRenderer.invoke('video:vorlagen'),
  videoVorlageSave: (v) => ipcRenderer.invoke('video:vorlageSave', v),
  videoVorlageRemove: (name) => ipcRenderer.invoke('video:vorlageRemove', name),
  setUserName: (name) => ipcRenderer.invoke('settings:setName', name)
}
