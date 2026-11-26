import { ipcRenderer, webUtils } from 'electron'
import type { SkillImportApi } from '../shared/skillImportTypes'

/** Skills importieren: ZIP, SKILL.md oder GitHub-Repo, erst Vorschau, dann Übernehmen. */
export const skillImportApi: SkillImportApi = {
  skillImportPick: (kind) => ipcRenderer.invoke('skillImport:pick', kind),
  skillImportGithub: (input) => ipcRenderer.invoke('skillImport:github', input),
  skillImportFile: (file) => ipcRenderer.invoke('skillImport:path', webUtils.getPathForFile(file)),
  skillImportBody: (previewId, itemId) => ipcRenderer.invoke('skillImport:body', previewId, itemId),
  skillImportInstall: (previewId, picks) => ipcRenderer.invoke('skillImport:install', previewId, picks),
  skillImportCancel: (previewId) => ipcRenderer.invoke('skillImport:cancel', previewId)
}
