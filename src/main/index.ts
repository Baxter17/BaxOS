import { app, BrowserWindow, ipcMain, shell, utilityProcess, type UtilityProcess } from 'electron'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { watch } from 'chokidar'
import { TEAMS, type AgentEvent, type ChatMessage, type TeamId, type WorkerEvent, type WorkerRequest } from '../shared/types'
import { Ledger } from './ledger'
import { teamSystemPrompt } from './prompts'
import { ensureVault, Vault } from './vault'

const ROOT = join(homedir(), 'BaxOS')
const VAULT_DIR = join(ROOT, 'vault')
const CHAT_DIR = join(ROOT, 'chats')
const WORK_DIR = join(ROOT, 'workspaces')
const SETTINGS_FILE = join(ROOT, 'settings.json')

interface Settings {
  models: { orchestrator: string; executorDefault: string; executorHeavy: string; analyzer: string }
}
const DEFAULT_SETTINGS: Settings = {
  models: { orchestrator: 'claude-fable-5-2', executorDefault: 'sonnet', executorHeavy: 'opus', analyzer: 'haiku' }
}

function loadSettings(): Settings {
  if (!existsSync(SETTINGS_FILE)) {
    writeFileSync(SETTINGS_FILE, JSON.stringify(DEFAULT_SETTINGS, null, 2), 'utf8')
    return DEFAULT_SETTINGS
  }
  try {
    const s = JSON.parse(readFileSync(SETTINGS_FILE, 'utf8')) as Partial<Settings>
    return { models: { ...DEFAULT_SETTINGS.models, ...s.models } }
  } catch {
    return DEFAULT_SETTINGS
  }
}

interface ChatState {
  sessionId?: string
  messages: ChatMessage[]
}

let win: BrowserWindow | null = null
let vault: Vault
let ledger: Ledger
const chats = new Map<TeamId, ChatState>()
const workers = new Map<TeamId, UtilityProcess>()
const busy = new Set<TeamId>()

const chatFile = (team: TeamId): string => join(CHAT_DIR, `${team}.json`)

function chat(team: TeamId): ChatState {
  let c = chats.get(team)
  if (!c) {
    c = { messages: [] }
    if (existsSync(chatFile(team))) {
      try {
        c = JSON.parse(readFileSync(chatFile(team), 'utf8')) as ChatState
      } catch {
        // beschädigte Datei: mit leerem Chat starten
      }
    }
    chats.set(team, c)
  }
  return c
}

function saveChat(team: TeamId): void {
  writeFileSync(chatFile(team), JSON.stringify(chat(team), null, 2), 'utf8')
}

function newMessage(role: ChatMessage['role'], text: string): ChatMessage {
  return { id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, role, text, at: new Date().toISOString() }
}

function emit(e: AgentEvent): void {
  win?.webContents.send('agent:event', e)
}

/** Ein eigener Prozess pro Team: stürzt ein Team ab, laufen die anderen weiter. */
function worker(team: TeamId): UtilityProcess {
  let w = workers.get(team)
  if (w) return w
  w = utilityProcess.fork(join(import.meta.dirname, 'agentWorker.js'), [], { serviceName: `baxos-${team}` })
  w.on('message', (ev: WorkerEvent) => onWorkerEvent(team, ev))
  w.on('exit', () => {
    workers.delete(team)
    if (busy.delete(team)) {
      const message = newMessage('error', 'Der Agent-Prozess wurde unerwartet beendet.')
      chat(team).messages.push(message)
      saveChat(team)
      emit({ team, type: 'error', message })
    }
  })
  workers.set(team, w)
  return w
}

function onWorkerEvent(team: TeamId, ev: WorkerEvent): void {
  if (ev.type === 'delta') {
    emit({ team, type: 'delta', text: ev.text })
    return
  }
  busy.delete(team)
  const c = chat(team)
  if (ev.type === 'done') {
    c.sessionId = ev.sessionId
    const message = newMessage('assistant', ev.text)
    c.messages.push(message)
    const at = new Date().toISOString()
    for (const u of ev.usage) ledger.add({ at, team, ...u })
    emit({ team, type: 'done', message })
  } else {
    const message = newMessage('error', ev.message)
    c.messages.push(message)
    emit({ team, type: 'error', message })
  }
  saveChat(team)
}

function send(team: TeamId, text: string): void {
  if (busy.has(team)) return
  const def = TEAMS.find((t) => t.id === team)
  if (!def) return
  const c = chat(team)
  c.messages.push(newMessage('user', text))
  saveChat(team)
  busy.add(team)
  const cwd = join(WORK_DIR, team)
  mkdirSync(cwd, { recursive: true })
  const req: WorkerRequest = {
    type: 'run',
    prompt: text,
    model: loadSettings().models.executorDefault,
    systemPrompt: teamSystemPrompt(def, VAULT_DIR, vault.indexText(team)),
    cwd,
    vaultDir: VAULT_DIR,
    sessionId: c.sessionId
  }
  worker(team).postMessage(req)
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#0E0F11',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.mjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url)
    return { action: 'deny' }
  })
  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void win.loadFile(join(import.meta.dirname, '../renderer/index.html'))
  win.on('closed', () => (win = null))
}

const isTeam = (v: unknown): v is TeamId => TEAMS.some((t) => t.id === v)

void app.whenReady().then(() => {
  for (const d of [ROOT, CHAT_DIR, WORK_DIR]) mkdirSync(d, { recursive: true })
  ensureVault(
    VAULT_DIR,
    TEAMS.map((t) => t.id)
  )
  loadSettings()
  vault = new Vault(VAULT_DIR)
  vault.reload()
  ledger = new Ledger(join(ROOT, 'usage.jsonl'))

  let timer: NodeJS.Timeout | null = null
  watch(VAULT_DIR, { ignoreInitial: true }).on('all', () => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => {
      vault.reload()
      win?.webContents.send('vault:changed')
    }, 300)
  })

  ipcMain.handle('chat:history', (_e, team: unknown) => (isTeam(team) ? chat(team).messages : []))
  ipcMain.handle('chat:send', (_e, team: unknown, text: unknown) => {
    if (isTeam(team) && typeof text === 'string' && text.trim()) send(team, text.trim())
  })
  ipcMain.handle('chat:cancel', (_e, team: unknown) => {
    if (isTeam(team)) workers.get(team)?.postMessage({ type: 'cancel' } satisfies WorkerRequest)
  })
  ipcMain.handle('usage:today', () => {
    const d = new Date()
    d.setHours(0, 0, 0, 0)
    return ledger.summary(d)
  })
  ipcMain.handle('vault:notes', (_e, q: unknown) => vault.search(typeof q === 'string' ? q : ''))
  ipcMain.handle('vault:note', (_e, id: unknown) => (typeof id === 'string' ? vault.read(id) : null))
  ipcMain.handle('vault:open', () => shell.openPath(VAULT_DIR))

  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
