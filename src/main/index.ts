import { app, BrowserWindow, dialog, ipcMain, Menu, net, type MenuItemConstructorOptions, safeStorage, Notification, protocol, shell, utilityProcess, type UtilityProcess } from 'electron'
import { execFile, execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { watch } from 'chokidar'
import { CATEGORIES, RATIOS, TEAMS, type AgentEvent, type Card, type Ratio, type ChatMessage, type RunRequest, type TeamDef, type TeamId, type WorkerEvent, type WorkerRequest } from '../shared/types'
import { chatIdFromUrl, chatUrl, isMarkColor, MARK_COLORS } from '../shared/chatmarks'
import { Attention } from './attention'
import { ASSET_NAME, Board, isCategory } from './board'
import { codexProvider, Images, openaiProvider } from './images'
import { Ledger } from './ledger'
import { Secrets } from './secrets'
import { Library, motionBrief } from './library'
import { Skills, slugify } from './skills'
import { extractJson, Pipeline, type StepRequest, type StepResult } from './pipeline'
import { CATEGORIZER_SYSTEM, executorSystem, LEARN_SYSTEM, orchestratorSystem } from './prompts'
import { allowedSecrets, connectorInfos, connectorsFor, loadSettings, saveSettings } from './settings'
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
let skills: Skills
let library: Library
let secrets: Secrets
let images: Images
let codexInstalled: boolean | null = null

/** Umgebung für Verbindungen: gespeicherte Zugangsdaten gehen vor Umgebungsvariablen. */
const env = (): NodeJS.ProcessEnv => ({ ...process.env, ...secrets.all() })

function hasCodex(): boolean {
  if (codexInstalled === null) {
    try {
      execFileSync(process.platform === 'win32' ? 'where' : 'which', ['codex'], { stdio: 'ignore' })
      codexInstalled = true
    } catch {
      codexInstalled = false
    }
  }
  return codexInstalled
}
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
    const reply = (result: string): void => void workers.get(team)?.postMessage({ type: 'rpc-reply', rpcId: ev.rpcId, result } satisfies WorkerRequest)
    if (team === 'system') return reply('Nicht verfügbar.')
    if (ev.method === 'image_generate') {
      void agentImages(team, ev.params).then(reply)
      return
    }
    const r = board.tool(ev.method, ev.params, team)
    reply(r.text)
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
      const c = connectorsFor(loadSettings(SETTINGS_FILE), team, env())
      Object.assign(req, { tools: ['Read', 'Glob', 'Grep'], maxTurns: 25, mcpServers: c.mcpServers, extraArgs: c.extraArgs, autoAllow: c.autoAllow || undefined, boardTools: true, extraDirs: [board.assets] })
    }
    runs.set(team, { runId, role: step.role, stream: step.stream, resolve, reject })
    worker(team).postMessage(req)
  })
}

/** Bildgenerierung im Auftrag eines Teams. Die Antwort geht als kurzer Text an den Agenten zurück. */
async function agentImages(team: TeamId, p: Record<string, unknown>): Promise<string> {
  if (!loadSettings(SETTINGS_FILE).images.agentsMayGenerate) return 'Bildgenerierung durch Teams ist in den Einstellungen abgeschaltet.'
  try {
    const job = await images.generate(
      {
        prompt: typeof p.prompt === 'string' ? p.prompt : '',
        ratio: (typeof p.format === 'string' && p.format in RATIOS ? p.format : '1:1') as Ratio,
        count: typeof p.anzahl === 'number' ? p.anzahl : 1,
        refCards: Array.isArray(p.referenzKarten) ? p.referenzKarten.filter((x): x is string => typeof x === 'string').slice(0, 4) : [],
        category: isCategory(p.kategorie) ? p.kategorie : 'Content',
        team
      },
      team
    )
    boardChanged()
    if (job.status === 'fehler') return `Fehlgeschlagen: ${job.error}`
    return `${job.cards.length} Bild(er) erzeugt und im Board abgelegt. Karten: ${job.cards.map((c) => c.id).join(', ')}.${job.error ? ` ${job.error}` : ''}`
  } catch (err) {
    return `Nicht gestartet: ${err instanceof Error ? err.message : String(err)}`
  }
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

function libraryChanged(): void {
  win?.webContents.send('library:changed')
}

/** Nach einer Freigabe: Skill anlegen oder verbessern und passende Vorschläge für andere Teams erzeugen. */
function learn(team: TeamId, j: Record<string, unknown>, noteId: string | null): void {
  const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' ? (v as Record<string, unknown>) : null)
  const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')
  let changed: { slug: string; name: string } | null = null
  const fresh = obj(j.skill)
  if (fresh && str(fresh.name) && str(fresh.anleitung)) {
    const s = skills.create(team, str(fresh.name), str(fresh.beschreibung), str(fresh.anleitung))
    if (s) {
      changed = s
      say(team, 'note', 'Master', `Skill „${s.name}“ gespeichert (Version ${s.version}).`)
    }
  }
  const upd = obj(j.skillUpdate)
  if (upd && str(upd.name) && str(upd.anleitung)) {
    const s = skills.improve(team, slugify(str(upd.name)), str(upd.anleitung), str(upd.grund))
    if (s) {
      changed = s
      say(team, 'note', 'Master', `Skill „${s.name}“ verbessert (Version ${s.version}).`)
    }
  }
  for (const t of Array.isArray(j.fuerTeams) ? j.fuerTeams : []) {
    const o = obj(t)
    if (!o || !isTeam(o.team) || o.team === team) continue
    if (changed) library.suggest({ kind: 'skill', title: `Skill „${changed.name}“`, fromTeam: team, toTeam: o.team, why: str(o.grund), ref: `${team}/${changed.slug}` })
    else if (noteId) library.suggest({ kind: 'notiz', title: `Notiz „${vault.read(noteId)?.title ?? noteId}“`, fromTeam: team, toTeam: o.team, why: str(o.grund), ref: noteId })
  }
  vault.reload()
  libraryChanged()
}

function learnStatus(text: string): void {
  win?.webContents.send('learn:status', text)
}

/** Wertet Lernmaterial abschnittsweise mit Haiku aus: eine Notiz fürs Gedächtnis, bei einem Vorgehen ein Skill-Vorschlag. */
function learnFromText(target: TeamId | 'shared', title: string, text: string, source: string): string {
  const clean = text.replace(/^\d+\s*$|^\d\d:\d\d[:\d.,]*\s*-->.*$|^WEBVTT.*$/gm, '').replace(/\n{2,}/g, '\n').trim()
  if (clean.length < 200) return 'Der Text ist zu kurz, um daraus zu lernen.'
  const SIZE = 7000
  const MAX = 10
  const chunks: string[] = []
  for (let i = 0; i < clean.length && chunks.length < MAX; i += SIZE) chunks.push(clean.slice(i, i + SIZE))
  const cut = clean.length > SIZE * MAX
  systemQueue = systemQueue.then(async () => {
    const points: string[] = []
    const steps: string[] = []
    try {
      for (const [i, chunk] of chunks.entries()) {
        learnStatus(`„${title}“: Abschnitt ${i + 1} von ${chunks.length} wird ausgewertet …`)
        const r = await runStep('system', { role: 'categorizer', model: loadSettings(SETTINGS_FILE).models.analyzer, system: LEARN_SYSTEM, prompt: `Titel: ${title}\n\nAbschnitt ${i + 1} von ${chunks.length}:\n${chunk}`, tools: false, stream: false })
        const j = extractJson<Record<string, unknown>>(r.text)
        const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.trim() !== '') : [])
        points.push(...list(j?.punkte).slice(0, 6))
        steps.push(...list(j?.schritte))
      }
      if (!points.length) return learnStatus(`„${title}“: Es ließ sich nichts Verwertbares entnehmen.`)
      const day = new Date().toISOString().slice(0, 10)
      const folder = target === 'shared' ? 'shared' : `teams/${target}`
      const body = [`---\ntype: learning\nteam: ${target}\ntags: [lernen]\nupdated: ${day}\n---`, `# ${title}`, `Quelle: ${source}`, points.map((p) => `- ${p}`).join('\n'), cut ? 'Hinweis: Das Material war länger, ausgewertet wurde nur der Anfang.' : ''].filter(Boolean).join('\n\n')
      vault.write(folder, `lernen-${title}`, body + '\n')
      if (steps.length >= 3) {
        const teams = target === 'shared' ? TEAMS.map((t) => t.id) : [target]
        for (const t of teams) {
          library.suggest({ kind: 'skill-neu', title: `Neuer Skill aus „${title}“`, fromTeam: 'lernen', toTeam: t, why: `Das Material beschreibt ein Vorgehen in ${steps.length} Schritten.`, ref: `lernen/${slugify(title)}`, payload: { description: `Vorgehen aus „${title}“`, body: steps.slice(0, 20).map((x, i) => `${i + 1}. ${x}`).join('\n') } })
        }
      }
      libraryChanged()
      learnStatus(`„${title}“: Notiz mit ${points.length} Punkten gespeichert${steps.length >= 3 ? ', dazu ein Skill-Vorschlag' : ''}${cut ? '. Nur der Anfang wurde ausgewertet' : ''}.`)
    } catch (err) {
      learnStatus(`„${title}“: Auswertung fehlgeschlagen. ${err instanceof Error ? err.message : ''}`)
    }
  })
  return `Auswertung gestartet (${chunks.length} Abschnitt${chunks.length === 1 ? '' : 'e'}).`
}

/** Erstellt ein Transkript mit dem lokalen Whisper-Programm, falls es installiert ist. */
function transcribe(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const out = mkdtempSync(join(tmpdir(), 'baxos-whisper-'))
    execFile('whisper', [file, '--output_format', 'txt', '--output_dir', out], { timeout: 60 * 60 * 1000 }, (err) => {
      if (err) return reject(new Error((err as NodeJS.ErrnoException).code === 'ENOENT' ? 'Für Videos und Audio braucht BaxOS das Programm „whisper“ auf diesem Rechner. Alternativ das Transkript als Text einfügen.' : `Whisper meldet einen Fehler: ${err.message.slice(0, 200)}`))
      const txt = readdirSync(out).find((f) => f.endsWith('.txt'))
      if (!txt) return reject(new Error('Whisper hat kein Transkript geliefert.'))
      resolve(readFileSync(join(out, txt), 'utf8'))
    })
  })
}

async function send(team: TeamId, text: string, preset?: Parameters<Pipeline['start']>[2]): Promise<void> {
  if (busy.has(team)) return
  busy.add(team)
  // Eine neue Nachricht beantwortet offene Rückfragen dieses Teams.
  attention.resolveWhere((i) => i.team === team && i.kind === 'rueckfrage', 'ok')
  say(team, 'user', '', text)
  try {
    await pipeline.start(team, text, preset)
  } finally {
    release(team)
  }
}

function release(team: TeamId): void {
  busy.delete(team)
  emit({ team, type: 'idle' })
}

/** Menüleiste: jeder Bereich hat einen Menüpunkt und ein Tastenkürzel, Einstellungen liegen im App-Menü. */
function buildMenu(): void {
  const go = (label: string, command: string, accelerator?: string): MenuItemConstructorOptions => ({ label, accelerator, click: () => win?.webContents.send('menu:command', command) })
  const mac = process.platform === 'darwin'
  const settings = go('Einstellungen …', 'connections', 'CmdOrCtrl+,')
  const template: MenuItemConstructorOptions[] = [
    ...(mac ? [{ label: 'BaxOS', submenu: [{ role: 'about' }, { type: 'separator' }, settings, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' }] } as MenuItemConstructorOptions] : []),
    { label: 'Datei', submenu: [...(mac ? [] : [settings, { type: 'separator' } as MenuItemConstructorOptions]), mac ? { role: 'close' } : { role: 'quit' }] },
    { label: 'Bearbeiten', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
    {
      label: 'Darstellung',
      submenu: [go('Befehlspalette', 'palette', 'CmdOrCtrl+K'), go('Seitenleiste ein- oder ausblenden', 'sidebar', 'CmdOrCtrl+B'), { type: 'separator' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }]
    },
    {
      label: 'Gehe zu',
      submenu: [
        go('Übersicht', 'overview', 'CmdOrCtrl+Shift+H'),
        go('Master', 'master', 'CmdOrCtrl+0'),
        ...TEAMS.map((t, i) => go(`${t.name}-Team`, t.id, `CmdOrCtrl+${i + 1}`)),
        { type: 'separator' },
        go('Claude-App', 'claude', 'CmdOrCtrl+5'),
        go('Referenz-Board', 'board', 'CmdOrCtrl+6'),
        go('Bilder', 'images', 'CmdOrCtrl+7'),
        go('Motion', 'motion', 'CmdOrCtrl+8'),
        go('Gedächtnis', 'memory', 'CmdOrCtrl+9'),
        go('Skills und Lernen', 'skills', 'CmdOrCtrl+Shift+L'),
        go('Verbindungen', 'connections')
      ]
    },
    { label: 'Fenster', submenu: [{ role: 'minimize' }, { role: 'zoom' }] }
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#111113',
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
  skills = new Skills(VAULT_DIR)
  secrets = new Secrets(join(ROOT, 'secrets.json'), {
    available: () => safeStorage.isEncryptionAvailable(),
    encrypt: (t) => safeStorage.encryptString(t),
    decrypt: (b) => safeStorage.decryptString(b)
  })
  images = new Images(
    join(ROOT, 'images.json'),
    board,
    () => {
      const cfg = loadSettings(SETTINGS_FILE).images
      if (cfg.provider === 'openai') {
        const key = secrets.get('OPENAI_API_KEY')
        return key ? { id: 'openai', run: openaiProvider(key, cfg.openaiModel, (url, init) => net.fetch(String(url), init as RequestInit)) } : 'Für OpenAI fehlt der API-Schlüssel. Trage ihn unter Verbindungen ein.'
      }
      return { id: 'chatgpt', run: codexProvider() }
    },
    () => loadSettings(SETTINGS_FILE).images.dailyLimit,
    () => win?.webContents.send('images:changed')
  )
  library = new Library(join(ROOT, 'library.json'))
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
      const c = connectorsFor(loadSettings(SETTINGS_FILE), team, env())
      return executorSystem(teamDef(team), VAULT_DIR, c.labels, skills.indexText(team))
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
      return vault.write(`teams/${team}`, `sitzung-${day}-${note.titel}`, body + '\n')
    },
    learnContext: (team) => ({
      skills: skills.list(team).map((s) => `- ${s.name}: ${s.description}`).join('\n'),
      otherTeams: TEAMS.filter((t) => t.id !== team).map((t) => `${t.id}: ${t.focus}`).join('\n')
    }),
    learn: (team, _task, j, noteId) => learn(team, j, noteId),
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
  ipcMain.handle('skills:list', () => skills.list())
  ipcMain.handle('skills:body', (_e, team: unknown, slug: unknown, version: unknown) => (isTeam(team) && typeof slug === 'string' ? skills.body(team, slugify(slug), typeof version === 'string' ? version : undefined) : ''))
  ipcMain.handle('skills:rollback', (_e, team: unknown, slug: unknown, version: unknown) => {
    if (isTeam(team) && typeof slug === 'string' && typeof version === 'string' && skills.rollback(team, slugify(slug), version)) libraryChanged()
  })
  ipcMain.handle('workflows:list', () => library.workflows())
  ipcMain.handle('workflows:save', (_e, team: unknown, name: unknown) => {
    if (!isTeam(team) || typeof name !== 'string') return null
    const task = pipeline.task(team)
    if (!task?.plan || task.plan.rueckfrage || task.status !== 'freigegeben') return null
    const w = library.saveWorkflow(team, name, task.plan)
    libraryChanged()
    return w
  })
  ipcMain.handle('workflows:run', (_e, id: unknown, team: unknown, input: unknown) => {
    if (typeof id !== 'string' || !isTeam(team)) return 'Workflow nicht gefunden.'
    if (busy.has(team)) return `Das ${teamDef(team).name}-Team arbeitet gerade an einer anderen Aufgabe.`
    const p = library.planFor(id, typeof input === 'string' ? input : '')
    if (!p) return 'Workflow nicht gefunden.'
    libraryChanged()
    void send(team, `Workflow „${p.workflow.name}“${typeof input === 'string' && input.trim() ? `: ${input.trim()}` : ''}`, { plan: p.plan, workflowId: p.workflow.id, name: p.workflow.name })
    return ''
  })
  ipcMain.handle('workflows:remove', (_e, id: unknown) => {
    if (typeof id !== 'string') return
    library.removeWorkflow(id)
    libraryChanged()
  })
  ipcMain.handle('suggestions:list', () => library.suggestions())
  ipcMain.handle('suggestions:decide', (_e, id: unknown, accept: unknown) => {
    if (typeof id !== 'string') return
    const x = library.decide(id, accept === true)
    if (x && x.status === 'angenommen') {
      if (x.kind === 'skill') {
        const [from, slug] = x.ref.split('/')
        if (isTeam(from)) skills.copyTo(from, slug, x.toTeam)
      } else if (x.kind === 'skill-neu' && x.payload) {
        skills.create(x.toTeam, x.title.replace(/^Neuer Skill aus „|“$/g, ''), x.payload.description, x.payload.body, { derivedFrom: x.ref })
      } else if (x.kind === 'notiz') {
        const n = vault.read(x.ref)
        if (n) vault.write(`teams/${x.toTeam}`, `hinweis-${n.id}`, `---\ntype: learning\nteam: ${x.toTeam}\ntags: [hinweis]\n---\n# Hinweis: ${n.title}\n\nVom ${x.fromTeam}-Team, relevant für dieses Team: ${x.why}\n\nSiehe [[${n.id}]].\n`)
      }
      vault.reload()
    }
    libraryChanged()
  })
  const target = (v: unknown): TeamId | 'shared' | null => (v === 'shared' ? 'shared' : isTeam(v) ? v : null)
  ipcMain.handle('learn:text', (_e, team: unknown, title: unknown, text: unknown) => {
    const t = target(team)
    if (!t || typeof text !== 'string') return 'Bitte Ziel und Text angeben.'
    return learnFromText(t, typeof title === 'string' && title.trim() ? title.trim().slice(0, 80) : 'Lernmaterial', text, 'eingefügter Text')
  })
  ipcMain.handle('learn:file', async (_e, team: unknown) => {
    const t = target(team)
    if (!t || !win) return 'Bitte ein Ziel wählen.'
    const pick = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'Transkript, Video oder Audio', extensions: ['txt', 'srt', 'vtt', 'md', 'mp4', 'mov', 'mkv', 'webm', 'mp3', 'm4a', 'wav'] }] })
    const file = pick.filePaths[0]
    if (pick.canceled || !file) return ''
    const name = basename(file).replace(/\.[^.]+$/, '').slice(0, 80)
    if (/\.(txt|srt|vtt|md)$/i.test(file)) return learnFromText(t, name, readFileSync(file, 'utf8'), basename(file))
    learnStatus(`„${name}“: Transkript wird erstellt, das kann einige Minuten dauern …`)
    try {
      return learnFromText(t, name, await transcribe(file), basename(file))
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Transkript fehlgeschlagen.'
      learnStatus(`„${name}“: ${msg}`)
      return msg
    }
  })
  ipcMain.handle('motion:list', () => library.motion())
  ipcMain.handle('motion:save', (_e, b: unknown) => {
    const m = b as { id?: unknown; name?: unknown; nodes?: unknown; edges?: unknown } | null
    if (m && typeof m.id === 'string' && typeof m.name === 'string' && Array.isArray(m.nodes) && Array.isArray(m.edges)) library.saveMotion(m as Parameters<Library['saveMotion']>[0])
  })
  ipcMain.handle('motion:remove', (_e, id: unknown) => {
    if (typeof id === 'string') library.removeMotion(id)
  })
  ipcMain.handle('motion:run', (_e, id: unknown, team: unknown) => {
    const b = library.motion().find((x) => x.id === id)
    if (!b || !isTeam(team)) return 'Board nicht gefunden.'
    const c = connectorsFor(loadSettings(SETTINGS_FILE), team, env())
    if (!c.labels.includes('Bild- und Videogenerierung')) return `Für das ${teamDef(team).name}-Team ist keine Bild- und Videogenerierung verbunden. Richte sie unter Verbindungen ein.`
    if (busy.has(team)) return `Das ${teamDef(team).name}-Team arbeitet gerade an einer anderen Aufgabe.`
    const brief = motionBrief(b, (cid) => board.card(cid)?.title ?? null)
    if ('error' in brief) return brief.error
    void send(team, brief.text)
    return ''
  })
  ipcMain.handle('connectors:list', () => connectorInfos(loadSettings(SETTINGS_FILE), (n) => secrets.has(n) || !!process.env[n]))
  ipcMain.handle('connectors:update', (_e, id: unknown, patch: unknown) => {
    const st = loadSettings(SETTINGS_FILE)
    const c = typeof id === 'string' ? st.connectors[id] : undefined
    const p = patch as { enabled?: unknown; teams?: unknown } | null
    if (!c || !p) return
    if (typeof p.enabled === 'boolean') c.enabled = p.enabled
    if (p.teams === 'alle') c.teams = 'alle'
    else if (Array.isArray(p.teams)) c.teams = p.teams.filter(isTeam)
    saveSettings(SETTINGS_FILE, st)
  })
  ipcMain.handle('secrets:set', (_e, name: unknown, value: unknown) => {
    if (typeof name !== 'string' || typeof value !== 'string' || !allowedSecrets(loadSettings(SETTINGS_FILE)).has(name)) return 'Unbekannte Zugangsdaten.'
    return secrets.set(name, value)
  })
  ipcMain.handle('marks:list', () => library.chatMarks())
  ipcMain.handle('marks:set', (_e, url: unknown, title: unknown, color: unknown) => (typeof url === 'string' ? library.markChat(url, typeof title === 'string' ? title : '', color) : null))
  ipcMain.handle('marks:remove', (_e, id: unknown) => {
    if (typeof id === 'string') library.unmarkChat(id)
  })
  // Referenz aus dem Claude-Tab: markierter Text als Textkarte, sonst der Chat als Link-Karte.
  ipcMain.handle('board:addChatRef', (_e, ref: unknown) => {
    const r = ref as { url?: unknown; title?: unknown; text?: unknown; color?: unknown } | null
    const id = r && typeof r.url === 'string' ? chatIdFromUrl(r.url) : null
    if (!r || !id) return null
    const title = (typeof r.title === 'string' ? r.title : '').replace(/\s*[-–|]\s*Claude\s*$/i, '').trim().slice(0, 100) || 'Claude-Chat'
    const tags = ['claude', ...(isMarkColor(r.color) ? [MARK_COLORS[r.color].label] : [])]
    const text = typeof r.text === 'string' ? r.text.trim().slice(0, 20000) : ''
    const before = board.cards().length
    const card = text ? board.addText(title, text, 'claude', { tags }) : board.addUrl(chatUrl(id), 'claude', { title, tags })
    if (!card) return null
    if (text) board.update(card.id, { note: `Aus dem Claude-Chat: ${chatUrl(id)}` })
    return added(board.card(card.id), board.cards().length > before)
  })
  ipcMain.handle('images:list', () => images.jobs())
  ipcMain.handle('images:status', () => {
    const cfg = loadSettings(SETTINGS_FILE).images
    return { provider: cfg.provider, codexInstalled: hasCodex(), openaiKey: secrets.has('OPENAI_API_KEY'), openaiModel: cfg.openaiModel, usedToday: images.usedToday(), dailyLimit: cfg.dailyLimit, agentsMayGenerate: cfg.agentsMayGenerate, secureStorage: secrets.available() }
  })
  ipcMain.handle('images:settings', (_e, patch: unknown) => {
    const p = patch as { provider?: unknown; dailyLimit?: unknown; agentsMayGenerate?: unknown } | null
    if (!p) return
    const st = loadSettings(SETTINGS_FILE)
    if (p.provider === 'chatgpt' || p.provider === 'openai') st.images.provider = p.provider
    if (typeof p.dailyLimit === 'number' && Number.isFinite(p.dailyLimit)) st.images.dailyLimit = Math.min(500, Math.max(1, Math.round(p.dailyLimit)))
    if (typeof p.agentsMayGenerate === 'boolean') st.images.agentsMayGenerate = p.agentsMayGenerate
    saveSettings(SETTINGS_FILE, st)
    win?.webContents.send('images:changed')
  })
  ipcMain.handle('images:generate', (_e, req: unknown) => {
    const r = req as { prompt?: unknown; ratio?: unknown; count?: unknown; refCards?: unknown; category?: unknown } | null
    if (!r || typeof r.prompt !== 'string' || !r.prompt.trim()) return 'Bitte beschreibe, was entstehen soll.'
    if (loadSettings(SETTINGS_FILE).images.provider === 'openai' && !secrets.has('OPENAI_API_KEY')) return 'Für OpenAI fehlt der API-Schlüssel. Trage ihn unter Verbindungen ein.'
    if (images.usedToday() + (typeof r.count === 'number' ? r.count : 1) > loadSettings(SETTINGS_FILE).images.dailyLimit) return 'Das Tageslimit ist erreicht. Du kannst es unter Verbindungen ändern.'
    void images
      .generate({ prompt: r.prompt, ratio: (typeof r.ratio === 'string' && r.ratio in RATIOS ? r.ratio : '1:1') as Ratio, count: typeof r.count === 'number' ? r.count : 1, refCards: Array.isArray(r.refCards) ? r.refCards.filter((x): x is string => typeof x === 'string').slice(0, 4) : [], category: CATEGORIES.find((c) => c === r.category) ?? 'Content' }, 'du')
      .then(() => boardChanged())
      .catch(() => {})
    return ''
  })
  ipcMain.handle('settings:open', () => shell.openPath(SETTINGS_FILE))

  buildMenu()
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
