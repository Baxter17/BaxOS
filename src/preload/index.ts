import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import type { AgentEvent, BaxApi } from '../shared/types'
import { uiApi } from './ui'
import { handoverApi } from './handover'
import { implementApi } from './implement'
import { skillImportApi } from './skillImport'
import { projektwissenApi } from './projektwissen' // PROJEKTWISSEN
import { canvasApi } from './canvas'
// ZUSCHAUEN
import { watchApi } from './watch'
import { cloudApi } from './cloud' // Cloud-Eingang
// REMOTE: Cloud-Coding
import { remoteApi } from './remote'
// STUDIO
import { studioApi } from './studio'
import { redaktionApi } from './redaktion'
// META: Instagram
import { metaApi } from './meta'
// POSTING-DIENST: Upload-Post
import { uploadPostApi } from './uploadPost'
import { robloxAnsichtApi } from './robloxAnsicht' // ROBLOX-ANSICHT
// LEITPLANKEN
import { leitplankenApi } from './leitplanken'
import type { UpdateApi } from '../shared/updateTypes'

const updateApi: UpdateApi = {
  updateCheck: () => ipcRenderer.invoke('update:check'),
  updateDownload: () => ipcRenderer.invoke('update:download'),
  updateRestart: () => ipcRenderer.invoke('update:restart'),
  updateOpenPage: () => ipcRenderer.invoke('update:page')
}

const api: BaxApi = {
  ...uiApi,
  ...handoverApi,
  ...implementApi,
  ...skillImportApi,
  ...projektwissenApi, // PROJEKTWISSEN
  ...canvasApi,
  ...remoteApi,
  ...updateApi,
  ...watchApi,
  ...cloudApi, // Cloud-Eingang
  ...studioApi, // STUDIO
  ...redaktionApi, // REDAKTIONSPLAN
  ...metaApi, // META: Instagram
  ...uploadPostApi, // POSTING-DIENST: Upload-Post
  ...leitplankenApi, // LEITPLANKEN
  ...robloxAnsichtApi, // ROBLOX-ANSICHT
  platform: process.platform,
  history: (team) => ipcRenderer.invoke('chat:history', team),
  send: (team, text, options, chatId) => ipcRenderer.invoke('chat:send', team, text, options, chatId),
  filePath: (file) => {
    try {
      return webUtils.getPathForFile(file)
    } catch {
      return ''
    }
  },
  attachmentToBoard: (path) => ipcRenderer.invoke('chat:attachmentToBoard', path),
  cancel: (team, chatId) => ipcRenderer.invoke('chat:cancel', team, chatId),
  ask: (team, text, chatId, art) => ipcRenderer.invoke('chat:ask', team, text, chatId, art),
  // ANHALTEN: laufende Aufgabe anhalten und später fortsetzen.
  halt: (team, chatId) => ipcRenderer.invoke('chat:halt', team, chatId),
  resume: (team, chatId) => ipcRenderer.invoke('chat:resume', team, chatId),
  chats: () => ipcRenderer.invoke('chats:list'),
  chatHistory: (chatId) => ipcRenderer.invoke('chats:history', chatId),
  chatTask: (chatId) => ipcRenderer.invoke('chats:task', chatId),
  newChat: (text, target) => ipcRenderer.invoke('chats:new', text, target),
  renameChat: (chatId, title) => ipcRenderer.invoke('chats:rename', chatId, title),
  archiveChat: (chatId, archived) => ipcRenderer.invoke('chats:archive', chatId, archived),
  viewChat: (chatId) => ipcRenderer.invoke('chats:view', chatId),
  moveChat: (chatId, team) => ipcRenderer.invoke('chats:move', chatId, team),
  onChatsChanged: (cb) => {
    const fn = (): void => cb()
    ipcRenderer.on('chats:changed', fn)
    return () => ipcRenderer.removeListener('chats:changed', fn)
  },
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
  updateConnector: (id, patch) => ipcRenderer.invoke('connectors:update', id, patch),
  addConnector: (input) => ipcRenderer.invoke('connectors:add', input),
  removeConnector: (id) => ipcRenderer.invoke('connectors:remove', id),
  setSecret: (name, value) => ipcRenderer.invoke('secrets:set', name, value),
  onMenu: (cb) => {
    const fn = (_e: IpcRendererEvent, command: string): void => cb(command)
    ipcRenderer.on('menu:command', fn)
    return () => ipcRenderer.removeListener('menu:command', fn)
  },
  chatMarks: () => ipcRenderer.invoke('marks:list'),
  markChat: (url, title, color) => ipcRenderer.invoke('marks:set', url, title, color),
  unmarkChat: (id) => ipcRenderer.invoke('marks:remove', id),
  addChatRef: (ref) => ipcRenderer.invoke('board:addChatRef', ref),
  claudeArtifacts: (wcId, chatUrl) => ipcRenderer.invoke('claude:artifacts', wcId, chatUrl),
  claudeArtifactSave: (wcId, chatUrl, key) => ipcRenderer.invoke('claude:artifactSave', wcId, chatUrl, key),
  images: () => ipcRenderer.invoke('images:list'),
  imageStatus: () => ipcRenderer.invoke('images:status'),
  setImageSettings: (patch) => ipcRenderer.invoke('images:settings', patch),
  generateImages: (req) => ipcRenderer.invoke('images:generate', req),
  onImagesChanged: (cb) => {
    const fn = (): void => cb()
    ipcRenderer.on('images:changed', fn)
    return () => ipcRenderer.removeListener('images:changed', fn)
  },
  openSettings: () => ipcRenderer.invoke('settings:open'),
  cards: (query, category) => ipcRenderer.invoke('board:cards', query, category),
  addText: (title, text, source, team) => ipcRenderer.invoke('board:addText', title, text, source, team),
  addUrl: (url) => ipcRenderer.invoke('board:addUrl', url),
  addImage: (name, data, source) => ipcRenderer.invoke('board:addImage', name, data, source),
  updateCard: (id, patch) => ipcRenderer.invoke('board:update', id, patch),
  removeCard: (id) => ipcRenderer.invoke('board:remove', id),
  addFile: (name, data, source, extra) => ipcRenderer.invoke('board:addFile', name, data, source, extra),
  // Pfad nur aus einer echten Datei (Ziehen, Auswahl); eingefügte Daten ohne Pfad: null.
  addFileFromDisk: (file, source, extra) => {
    let path = ''
    try {
      path = webUtils.getPathForFile(file)
    } catch {
      path = ''
    }
    return path ? ipcRenderer.invoke('board:addFilePath', path, file.name, source, extra) : Promise.resolve(null)
  },
  setPoster: (id, data) => ipcRenderer.invoke('board:setPoster', id, data),
  triageCards: (ids, action, category) => ipcRenderer.invoke('board:triage', ids, action, category),
  blocks: () => ipcRenderer.invoke('blocks:list'),
  saveBlock: (block) => ipcRenderer.invoke('blocks:save', block),
  removeBlock: (id) => ipcRenderer.invoke('blocks:remove', id),
  openModel: (id, how) => ipcRenderer.invoke('board:openModel', id, how),
  modelBytes: (id) => ipcRenderer.invoke('board:modelBytes', id),
  modelOpener: () => ipcRenderer.invoke('board:modelOpener'),
  blenderScenes: () => ipcRenderer.invoke('blender:scenes'),
  blenderOpen: (id, how) => ipcRenderer.invoke('blender:open', id, how),
  onBoardScene: (cb) => {
    const fn = (_e: IpcRendererEvent, id: string): void => cb(id)
    ipcRenderer.on('board:scene', fn)
    return () => ipcRenderer.removeListener('board:scene', fn)
  },
  artifact: (id, version) => ipcRenderer.invoke('artifact:get', id, version),
  onBoardChanged: (cb) => {
    const fn = (_e: IpcRendererEvent, opened?: string): void => cb(opened)
    ipcRenderer.on('board:changed', fn)
    return () => ipcRenderer.removeListener('board:changed', fn)
  },
  skills: () => ipcRenderer.invoke('skills:list'),
  skillBody: (team, slug, version) => ipcRenderer.invoke('skills:body', team, slug, version),
  skillRollback: (team, slug, version) => ipcRenderer.invoke('skills:rollback', team, slug, version),
  skillRemove: (team, slug) => ipcRenderer.invoke('skills:remove', team, slug),
  workflows: () => ipcRenderer.invoke('workflows:list'),
  saveWorkflow: (team, name, taskId) => ipcRenderer.invoke('workflows:save', team, name, taskId),
  runWorkflow: (id, team, input) => ipcRenderer.invoke('workflows:run', id, team, input),
  removeWorkflow: (id) => ipcRenderer.invoke('workflows:remove', id),
  suggestions: () => ipcRenderer.invoke('suggestions:list'),
  decideSuggestion: (id, accept) => ipcRenderer.invoke('suggestions:decide', id, accept),
  openInApp: (target) => ipcRenderer.invoke('ui:open', target),
  onLibraryChanged: (cb) => {
    const fn = (): void => cb()
    ipcRenderer.on('library:changed', fn)
    return () => ipcRenderer.removeListener('library:changed', fn)
  },
  learnText: (team, title, text) => ipcRenderer.invoke('learn:text', team, title, text),
  merksaetze: () => ipcRenderer.invoke('merksaetze:list'),
  merksatzAendern: (id, patch) => ipcRenderer.invoke('merksaetze:update', id, patch),
  merksatzLoeschen: (id) => ipcRenderer.invoke('merksaetze:remove', id),
  learnFile: (team) => ipcRenderer.invoke('learn:file', team),
  onLearnStatus: (cb) => {
    const fn = (_e: IpcRendererEvent, status: string): void => cb(status)
    ipcRenderer.on('learn:status', fn)
    return () => ipcRenderer.removeListener('learn:status', fn)
  },
  motion: () => ipcRenderer.invoke('motion:list'),
  saveMotion: (board) => ipcRenderer.invoke('motion:save', board),
  removeMotion: (id) => ipcRenderer.invoke('motion:remove', id),
  runMotion: (id, team) => ipcRenderer.invoke('motion:run', id, team),
  projects: () => ipcRenderer.invoke('projects:list'),
  connectRepo: (repo) => ipcRenderer.invoke('projects:connectRepo', repo),
  connectFolder: () => ipcRenderer.invoke('projects:connectFolder'),
  updateProject: (id, patch) => ipcRenderer.invoke('projects:update', id, patch),
  removeProject: (id) => ipcRenderer.invoke('projects:remove', id),
  changeProjectFolder: (id) => ipcRenderer.invoke('projects:changeFolder', id),
  setupAblage: (team) => ipcRenderer.invoke('projects:ablage', team),
  taskChanges: (team, taskId) => ipcRenderer.invoke('task:changes', team, taskId),
  pushTask: (team, taskId) => ipcRenderer.invoke('task:push', team, taskId),
  pullRequest: (team, taskId) => ipcRenderer.invoke('task:pullRequest', team, taskId),
  accounts: () => ipcRenderer.invoke('accounts:list'),
  updateAccount: (id, patch) => ipcRenderer.invoke('accounts:update', id, patch),
  calendarStatus: () => ipcRenderer.invoke('calendar:status'),
  calendarList: (from, to, force) => ipcRenderer.invoke('calendar:list', from, to, force),
  calendarCreate: (input) => ipcRenderer.invoke('calendar:create', input),
  calendarUpdate: (id, input) => ipcRenderer.invoke('calendar:update', id, input),
  calendarDelete: (id) => ipcRenderer.invoke('calendar:delete', id),
  calendarConnect: () => ipcRenderer.invoke('calendar:connect'),
  calendarDisconnect: () => ipcRenderer.invoke('calendar:disconnect'),
  onCalendarChanged: (cb) => {
    const fn = (): void => cb()
    ipcRenderer.on('calendar:changed', fn)
    return () => ipcRenderer.removeListener('calendar:changed', fn)
  },
  editorStatus: () => ipcRenderer.invoke('editor:status'),
  openProjectInEditor: (id) => ipcRenderer.invoke('editor:openProject', id),
  openTaskInEditor: (team, file, line, taskId) => ipcRenderer.invoke('editor:openTask', team, file, line, taskId),
  removeWorktree: (team, confirmed, taskId) => ipcRenderer.invoke('task:removeWorktree', team, confirmed, taskId),
  teamProject: (team) => ipcRenderer.invoke('projects:teamProject', team),
  // LIEFERN: alte Arbeitskopien aufräumen
  cleanupProject: (id) => ipcRenderer.invoke('projects:aufraeumen', id),
  startDebug: (team, report) => ipcRenderer.invoke('debug:start', team, report),
  unqueue: (team, id) => ipcRenderer.invoke('chat:unqueue', team, id),
  revokeCommand: (projectId, command) => ipcRenderer.invoke('projects:revokeCommand', projectId, command)
}

contextBridge.exposeInMainWorld('bax', api)
