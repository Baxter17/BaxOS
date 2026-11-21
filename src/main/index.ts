import { app, BrowserWindow, ipcMain, net, Notification, protocol, shell, utilityProcess, type UtilityProcess } from 'electron'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { watch } from 'chokidar'
import { TEAMS, type AgentEvent, type Card, type ChatMessage, type RunRequest, type TeamDef, type TeamId, type WorkerEvent, type WorkerRequest } from '../shared/types'
import { Attention } from './attention'
import { ASSET_NAME, Board, isCategory } from './board'
import { Ledger } from './ledger'
import { extractJson, Pipeline, type StepRequest, type StepResult } from './pipeline'
import { CATEGORIZER_SYSTEM, executorSystem, orchestratorSystem } from './prompts'
import { connectorInfos, connectorsFor, loadSettings } from './settings'
import { ensureVault, Vault } from './vault'

const ROOT = join(homedir(), 'BaxOS')
const VAULT_DIR = join(ROOT, 'vault')
const CHAT_DIR = join(ROOT, 'chats')
const WORK_DIR = join(ROOT, 'workspaces')
const SETTINGS_FILE = join(ROOT, 'settings.json')

type WorkerKey = TeamId | 'system'

// Bilder aus dem Asset-Ordner laufen über ein eigenes Schema, damit das Fenster keinen Dateizugriff braucht.
protocol.registerSchemesAsPrivileged([{ scheme: 'bax-asset', privileges: { standard: true, secure: true } }])

interface ChatState {
  sessionId?: string
  messages: ChatMessage[]
}
interface ActiveRun {
  runId: string
  role: StepRequest['role']
  stream: boolean
  resolve(r: StepResult): void
  reject(e: Error): void
}

let win: BrowserWindow | null = null
let vault: Vault
let ledger: Ledger
let attention: Attention
let pipeline: Pipeline
let board: Board
const chats = new Map<TeamId, ChatState>()
const workers = new Map<WorkerKey, UtilityProcess>()
const runs = new Map<WorkerKey, ActiveRun>()
const busy = new Set<TeamId>()
/** Offene Werkzeug-Freigaben: Master-Eintrag → Antwort an den Agent-Prozess. */
const permissions = new Map<string, { team: TeamId; permId: string }>()

const teamDef = (team: TeamId): TeamDef => TEAMS.find((t) => t.id === team)!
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

function emit(e: AgentEvent): void {
  win?.webContents.send('agent:event', e)
}

function say(team: TeamId, role: ChatMessage['role'], who: string, text: string): void {
  const message: ChatMessage = { id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, role, who: who || undefined, text, at: new Date().toISOString() }
  chat(team).messages.push(message)
  saveChat(team)
  emit({ team, type: 'message', message })
}

/** Ein eigener Prozess pro Team: stürzt ein Team ab, laufen die anderen weiter. */
function worker(team: WorkerKey): UtilityProcess {
  let w = workers.get(team)
  if (w) return w
  w = utilityProcess.fork(join(import.meta.dirname, 'agentWorker.js'), [], { serviceName: `baxos-${team}` })
  w.on('message', (ev: WorkerEvent) => onWorkerEvent(team, ev))
  w.on('exit', () => {
    workers.delete(team)
    const run = runs.get(team)
    runs.delete(team)
    run?.reject(new Error('Der Agent-Prozess wurde unerwartet beendet.'))
  })
  workers.set(team, w)
  return w
}

function onWorkerEvent(team: WorkerKey, ev: WorkerEvent): void {
  const run = runs.get(team)
  if (!run || run.runId !== ev.runId) return
  if (ev.type === 'delta') {
    if (run.stream && team !== 'system') emit({ team, type: 'delta', text: ev.text })
  } else if (ev.type === 'rpc') {
    const r = team === 'system' ? { text: 'Nicht verfügbar.' } : board.tool(ev.method, ev.params, team)
    workers.get(team)?.postMessage({ type: 'rpc-reply', rpcId: ev.rpcId, result: r.text } satisfies WorkerRequest)
    if (r.changed) boardChanged(r.changed.kind === 'artifact' ? r.changed.id : undefined)
  } else if (ev.type === 'permission') {
    if (team === 'system') return
    const item = attention.add({
      team,
      kind: 'freigabe',
      title: 'Freigabe für eine Aktion',
      detail: `Das ${teamDef(team).name}-Team möchte ${ev.tool.replace(/^mcp__/, '').replace(/__/g, ' → ')} ausführen.\n${ev.input}`,
      actions: [
        { id: 'allow', label: 'Erlauben', primary: true },
        { id: 'deny', label: 'Ablehnen' }
      ]
    })
    permissions.set(item.id, { team, permId: ev.permId })
  } else if (ev.type === 'done' || ev.type === 'error') {
    runs.delete(team)
    if (ev.type === 'done') {
      const at = new Date().toISOString()
      let tokens = 0
      for (const u of ev.usage) {
        ledger.add({ at, team, role: run.role, ...u })
        tokens += u.inputTokens + u.outputTokens
      }
      run.resolve({ text: ev.text, sessionId: ev.sessionId, tokens })
    } else run.reject(new Error(ev.message))
  }
}

/** Führt einen Schritt der Aufgabe im Agent-Prozess des Teams aus. */
function runStep(team: WorkerKey, step: StepRequest): Promise<StepResult> {
  return new Promise((resolve, reject) => {
    const runId = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    const cwd = join(WORK_DIR, team)
    mkdirSync(cwd, { recursive: true })
    const req: RunRequest = { type: 'run', runId, model: step.model, systemPrompt: step.system, prompt: step.prompt, tools: [], cwd, vaultDir: VAULT_DIR, sessionId: step.resume, maxTurns: 1, stream: step.stream }
    if (step.tools && team !== 'system') {
      const c = connectorsFor(loadSettings(SETTINGS_FILE), team, process.env)
      Object.assign(req, { tools: ['Read', 'Glob', 'Grep'], maxTurns: 25, mcpServers: c.mcpServers, extraArgs: c.extraArgs, autoAllow: c.autoAllow || undefined, boardTools: true, extraDirs: [board.assets] })
    }
    runs.set(team, { runId, role: step.role, stream: step.stream, resolve, reject })
    worker(team).postMessage(req)
  })
}

function boardChanged(openedCardId?: string): void {
  win?.webContents.send('board:changed', openedCardId)
}

let systemQueue: Promise<void> = Promise.resolve()

/** Lässt Haiku eine neue Karte einordnen. Läuft nacheinander im Hintergrund, ein Fehler lässt die Karte bei „Zu prüfen“. */
function categorize(card: Card): void {
  systemQueue = systemQueue.then(async () => {
    try {
      const facts = [`Titel: ${card.title}`, `Art: ${card.kind}`, card.url && `Link: ${card.url}`, card.text && `Text: ${card.text.slice(0, 1200)}`].filter(Boolean).join('\n')
      const r = await runStep('system', { role: 'categorizer', model: loadSettings(SETTINGS_FILE).models.analyzer, system: CATEGORIZER_SYSTEM, prompt: facts, tools: false, stream: false })
      const j = extractJson<Record<string, unknown>>(r.text)
      // Hat Thomas die Karte inzwischen selbst eingeordnet oder entfernt, gilt seine Entscheidung.
      if (!j || !isCategory(j.kategorie) || !board.card(card.id)?.review) return
      board.update(card.id, { category: j.kategorie, tags: Array.isArray(j.tags) ? (j.tags as string[]).slice(0, 4) : [], review: j.sicher !== true })
      boardChanged()
    } catch {
      // bleibt bei „Zu prüfen“
    }
  })
}

async function send(team: TeamId, text: string): Promise<void> {
  if (busy.has(team)) return
  busy.add(team)
  // Eine neue Nachricht beantwortet offene Rückfragen dieses Teams.
  attention.resolveWhere((i) => i.team === team && i.kind === 'rueckfrage', 'ok')
  say(team, 'user', '', text)
  try {
    await pipeline.start(team, text)
  } finally {
    release(team)
  }
}

function release(team: TeamId): void {
  busy.delete(team)
  emit({ team, type: 'idle' })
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
      sandbox: false,
      webviewTag: true
    }
  })
  // Der eingebettete Claude-Tab darf nur claude.ai laden und bekommt keine BaxOS-Rechte.
  win.webContents.on('will-attach-webview', (event, prefs, params) => {
    delete prefs.preload
    prefs.nodeIntegration = false
    prefs.contextIsolation = true
    if (!params.src.startsWith('https://claude.ai/')) event.preventDefault()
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
  loadSettings(SETTINGS_FILE)
  vault = new Vault(VAULT_DIR)
  vault.reload()
  ledger = new Ledger(join(ROOT, 'usage.jsonl'))
  board = new Board(ROOT)
  protocol.handle('bax-asset', (request) => {
    const name = basename(new URL(request.url).pathname)
    if (!ASSET_NAME.test(name)) return new Response('Nicht gefunden', { status: 404 })
    return net.fetch(pathToFileURL(join(board.assets, name)).toString())
  })

  attention = new Attention(join(ROOT, 'attention.json'), (open, added) => {
    app.setBadgeCount(open)
    win?.webContents.send('attention:changed')
    // Der Master meldet sich nur, wenn du gerade nicht in BaxOS bist.
    if (added && !win?.isFocused() && Notification.isSupported()) {
      const n = new Notification({ title: `BaxOS · ${added.title}`, body: added.detail.slice(0, 180) })
      n.on('click', () => {
        win?.show()
        win?.focus()
      })
      n.show()
    }
  })
  app.setBadgeCount(attention.openCount())

  pipeline = new Pipeline({
    run: runStep,
    models: () => loadSettings(SETTINGS_FILE).models,
    orchestratorSystem: (team) => orchestratorSystem(teamDef(team)),
    executorSystem: (team) => {
      const c = connectorsFor(loadSettings(SETTINGS_FILE), team, process.env)
      return executorSystem(teamDef(team), VAULT_DIR, c.labels)
    },
    memoryIndex: (team) => vault.indexText(team),
    noteIds: () => vault.ids(),
    say,
    onTask: (task) => emit({ team: task.team, type: 'task', task }),
    attention: (item) => void attention.add(item),
    saveSessionNote: (team, task, note) => {
      const known = new Set(vault.ids())
      const links = note.links.filter((l) => known.has(l))
      const day = task.createdAt.slice(0, 10)
      const body = [
        `---\ntype: session\nteam: ${team}\ntags: [sitzung]\nupdated: ${day}\n---`,
        `# ${note.titel}`,
        `Aufgabe: ${task.text.replace(/\s+/g, ' ').slice(0, 300)}`,
        note.zusammenfassung,
        note.fakten.length ? `## Fakten\n${note.fakten.map((f) => `- ${f}`).join('\n')}` : '',
        links.length ? `Verknüpft: ${links.map((l) => `[[${l}]]`).join(' ')}` : ''
      ]
        .filter(Boolean)
        .join('\n\n')
      vault.write(`teams/${team}`, `sitzung-${day}-${note.titel}`, body + '\n')
    },
    getSession: (team) => chat(team).sessionId,
    setSession: (team, id) => {
      chat(team).sessionId = id
      saveChat(team)
    }
  })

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
    if (isTeam(team) && typeof text === 'string' && text.trim()) void send(team, text.trim())
  })
  ipcMain.handle('chat:cancel', (_e, team: unknown) => {
    if (isTeam(team)) workers.get(team)?.postMessage({ type: 'cancel' } satisfies WorkerRequest)
  })
  ipcMain.handle('chat:busy', () => [...busy])
  ipcMain.handle('task:get', (_e, team: unknown) => (isTeam(team) ? pipeline.task(team) : null))
  ipcMain.handle('usage:today', () => {
    const d = new Date()
    d.setHours(0, 0, 0, 0)
    return ledger.summary(d)
  })
  ipcMain.handle('vault:notes', (_e, q: unknown) => vault.search(typeof q === 'string' ? q : ''))
  ipcMain.handle('vault:note', (_e, id: unknown) => (typeof id === 'string' ? vault.read(id) : null))
  ipcMain.handle('vault:graph', () => vault.graph())
  ipcMain.handle('vault:open', () => shell.openPath(VAULT_DIR))
  ipcMain.handle('attention:list', () => attention.list())
  ipcMain.handle('attention:resolve', (_e, id: unknown, action: unknown) => {
    if (typeof id !== 'string' || typeof action !== 'string') return
    const item = attention.resolve(id, action)
    if (!item) return
    if (item.kind === 'freigabe') {
      const p = permissions.get(item.id)
      permissions.delete(item.id)
      if (p) workers.get(p.team)?.postMessage({ type: 'permission-reply', permId: p.permId, allow: action === 'allow' } satisfies WorkerRequest)
    } else if ((item.kind === 'eskalation' || item.kind === 'budget') && item.taskId && !busy.has(item.team)) {
      busy.add(item.team)
      void pipeline.resolve(item.taskId, action).finally(() => release(item.team))
    }
  })
  ipcMain.handle('board:cards', (_e, q: unknown, cat: unknown) => board.cards(typeof q === 'string' ? q : '', typeof cat === 'string' ? cat : ''))
  const added = (card: Card | null, fresh: boolean): Card | null => {
    if (card) {
      boardChanged()
      if (fresh && card.review && card.kind !== 'image') categorize(card)
    }
    return card
  }
  ipcMain.handle('board:addText', (_e, title: unknown, text: unknown, source: unknown, team: unknown) => {
    if (typeof text !== 'string' || !text.trim()) return null
    return added(board.addText(typeof title === 'string' ? title : '', text, source === 'chat' ? 'chat' : 'paste', { team: isTeam(team) ? team : undefined }), true)
  })
  ipcMain.handle('board:addUrl', (_e, url: unknown) => {
    if (typeof url !== 'string') return null
    const before = board.cards().length
    const card = board.addUrl(url, 'url')
    return added(card, board.cards().length > before)
  })
  ipcMain.handle('board:addImage', (_e, name: unknown, data: unknown, source: unknown) => {
    if (typeof name !== 'string' || !(data instanceof ArrayBuffer) || data.byteLength > 25 * 1024 * 1024) return null
    return added(board.addImage(name, Buffer.from(data), source === 'claude' ? 'claude' : source === 'paste' ? 'paste' : 'drop'), false)
  })
  ipcMain.handle('board:update', (_e, id: unknown, patch: unknown) => {
    if (typeof id === 'string' && patch && typeof patch === 'object' && board.update(id, patch as Parameters<Board['update']>[1])) boardChanged()
  })
  ipcMain.handle('board:remove', (_e, id: unknown) => {
    if (typeof id !== 'string') return
    board.remove(id)
    boardChanged()
  })
  ipcMain.handle('artifact:get', (_e, id: unknown, version: unknown) => (typeof id === 'string' ? board.artifact(id, typeof version === 'number' ? version : undefined) : null))
  ipcMain.handle('connectors:list', () => connectorInfos(loadSettings(SETTINGS_FILE)))
  ipcMain.handle('settings:open', () => shell.openPath(SETTINGS_FILE))

  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
