import { app, BrowserWindow, dialog, ipcMain, Menu, net, type MenuItemConstructorOptions, safeStorage, Notification, protocol, shell, utilityProcess, type UtilityProcess } from 'electron'
import { execFile, execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { watch } from 'chokidar'
import { ACCOUNT_IDS, CATEGORIES, IMAGE_PROVIDERS, RATIOS, TEAMS, type AccountId, type AgentEvent, type Card, type ImageProviderId, type ProjectInfo, type Ratio, type ChatMessage, type RunRequest, type Task, type TaskChanges, type TeamDef, type TeamId, type WorkerEvent, type WorkerRequest } from '../shared/types'
import { chatIdFromUrl, chatUrl, isMarkColor, MARK_COLORS } from '../shared/chatmarks'
import { Attention } from './attention'
import { ASSET_NAME, Board, isCategory } from './board'
import { codexProvider, geminiProvider, Images, openaiProvider } from './images'
import { fetchImage } from './imports'
import { agentEnv, TaskGrants } from './policy'
import { gitRunner, projectFor, Projects, pullRequest } from './projects'
import { Ledger } from './ledger'
import { Secrets } from './secrets'
import { Library, motionBrief } from './library'
import { Skills, slugify } from './skills'
import { extractJson, Pipeline, type StepRequest, type StepResult } from './pipeline'
import { CATEGORIZER_SYSTEM, executorSystem, LEARN_SYSTEM, orchestratorSystem } from './prompts'
import { accountInfos, accountsFor, allowedSecrets, browserImageBlocker, connectorInfos, connectorsFor, loadSettings, saveSettings, type Settings } from './settings'
import { ensureVault, Vault } from './vault'

const ROOT = join(homedir(), 'BaxOS')
const VAULT_DIR = join(ROOT, 'vault')
const CHAT_DIR = join(ROOT, 'chats')
const WORK_DIR = join(ROOT, 'workspaces')
const SETTINGS_FILE = join(ROOT, 'settings.json')
const PROJECTS_DIR = join(ROOT, 'projects')

type WorkerKey = TeamId | 'system'

// Bilder aus dem Asset-Ordner laufen über ein eigenes Schema, damit das Fenster keinen Dateizugriff braucht.
protocol.registerSchemesAsPrivileged([{ scheme: 'bax-asset', privileges: { standard: true, secure: true } }])

interface ChatState {
  sessionId?: string
  /** Arbeitsordner, in dem die Sitzung entstand. Claude Code findet Sitzungen nur im selben Ordner wieder. */
  sessionCwd?: string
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
const permissions = new Map<string, { team: TeamId; permId: string; key: string; taskId?: string }>()
/** „Für diese Aufgabe erlauben“: je Team und Aufgabe, nur im Main-Prozess. */
const grants = new TaskGrants()
/** Offene Fragen aus ask_approval: Master-Eintrag → Antwort an den Agenten. */
const approvals = new Map<string, (answer: string) => void>()
/** Push- und Pull-Request-Stand je Aufgabe. */
const shipped = new Map<string, { pushed: boolean; prUrl?: string }>()
const projects = new Projects({ run: gitRunner(), root: PROJECTS_DIR })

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
  // Der Agent-Prozess bekommt keine Zugangsdaten: die Umgebung ist bereinigt (policy.ts).
  w = utilityProcess.fork(join(import.meta.dirname, 'agentWorker.js'), [], { serviceName: `baxos-${team}`, env: agentEnv(process.env) })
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
    if (ev.method === 'ask_approval') {
      askApproval(team, ev.params, reply)
      return
    }
    if (ev.method === 'image_import') {
      void importImage(team, ev.params).then(reply)
      return
    }
    const r = board.tool(ev.method, ev.params, team)
    reply(r.text)
    if (r.changed) boardChanged(r.changed.kind === 'artifact' ? r.changed.id : undefined)
  } else if (ev.type === 'permission') {
    if (team === 'system') return
    const taskId = pipeline.task(team)?.id
    const reply = (allow: boolean): void => void workers.get(team)?.postMessage({ type: 'permission-reply', permId: ev.permId, allow } satisfies WorkerRequest)
    // Für diese Aufgabe schon erlaubt: gilt nur für genau denselben Befehl bzw. Chrome-Server.
    if (ev.kind !== 'mcp' && grants.has(team, taskId, ev.key)) return reply(true)
    const name = teamDef(team).name
    const bash = ev.kind === 'bash'
    const chrome = ev.kind === 'chrome'
    const item = attention.add({
      team,
      taskId,
      kind: 'freigabe',
      title: bash ? 'Freigabe für einen Befehl' : chrome ? 'Freigabe im Browser' : 'Freigabe für eine Aktion',
      detail: bash
        ? `Das ${name}-Team möchte im Projekt ausführen:\n${ev.input}${ev.reason ? `\n\nGrund der Nachfrage: ${ev.reason}` : ''}`
        : `Das ${name}-Team möchte ${ev.tool.replace(/^mcp__/, '').replace(/__/g, ' → ')} ausführen.\n${ev.input}`,
      actions:
        bash || chrome
          ? [
              { id: 'allow', label: 'Einmal erlauben', primary: true },
              { id: 'allow-task', label: bash ? 'Für diese Aufgabe erlauben' : 'Browser für diese Aufgabe erlauben' },
              { id: 'deny', label: 'Ablehnen' }
            ]
          : [
              { id: 'allow', label: 'Erlauben', primary: true },
              { id: 'deny', label: 'Ablehnen' }
            ]
    })
    permissions.set(item.id, { team, permId: ev.permId, key: ev.kind === 'mcp' ? '' : ev.key, taskId })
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

/** Das aktive Projekt eines Teams, nur wenn sein Ordner noch da ist. */
function activeProject(team: TeamId, st: Settings = loadSettings(SETTINGS_FILE)): ReturnType<typeof projectFor> {
  const p = projectFor(st.projects, team)
  return p && existsSync(p.path) ? p : null
}

const executorCwd = (team: TeamId): string => activeProject(team)?.path ?? join(WORK_DIR, team)

/** Führt einen Schritt der Aufgabe im Agent-Prozess des Teams aus. */
function runStep(team: WorkerKey, step: StepRequest): Promise<StepResult> {
  return new Promise((resolve, reject) => {
    const runId = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    const work = join(WORK_DIR, team)
    mkdirSync(work, { recursive: true })
    const req: RunRequest = { type: 'run', runId, model: step.model, systemPrompt: step.system, prompt: step.prompt, tools: [], cwd: work, vaultDir: VAULT_DIR, sessionId: step.resume, maxTurns: 1, stream: step.stream }
    if (step.tools && team !== 'system') {
      const st = loadSettings(SETTINGS_FILE)
      const c = connectorsFor(st, team, env())
      // Mit Projekt arbeitet der Ausführer im Klon und darf dort schreiben, sonst nur lesen.
      const project = step.role === 'executor' ? activeProject(team, st) : null
      Object.assign(req, {
        cwd: project?.path ?? work,
        tools: project ? ['Read', 'Glob', 'Grep', 'Edit', 'Write', 'Bash'] : ['Read', 'Glob', 'Grep'],
        roots: { read: [...(project ? [project.path] : []), VAULT_DIR, board.assets, work], write: project ? [project.path] : [] },
        maxTurns: project ? 60 : 25,
        mcpServers: c.mcpServers,
        extraArgs: c.extraArgs,
        autoAllow: c.autoAllowBy,
        chromeAllow: c.chromeAllow || undefined,
        boardTools: true,
        extraDirs: [board.assets, work]
      })
    }
    runs.set(team, { runId, role: step.role, stream: step.stream, resolve, reject })
    worker(team).postMessage(req)
  })
}

/** Projekt einer laufenden oder fertigen Aufgabe, über die beim Start gemerkte ID. */
function projectOf(task: Task | null): ReturnType<typeof projectFor> {
  const id = task?.workspace?.projectId
  return (id && loadSettings(SETTINGS_FILE).projects.find((p) => p.id === id)) || null
}

const githubToken = (): string | undefined => secrets.get('GITHUB_TOKEN') ?? process.env.GITHUB_TOKEN

async function projectInfos(): Promise<ProjectInfo[]> {
  const list = loadSettings(SETTINGS_FILE).projects
  return Promise.all(
    list.map(async (p, i) => {
      const shadowed = p.teams.filter((t) => list.slice(0, i).some((q) => q.teams.includes(t)))
      if (!existsSync(p.path)) return { ...p, exists: false, branch: '', clean: false, dirty: 0, shadowed, error: 'Der Ordner fehlt.' }
      try {
        const st = await projects.status(p.path)
        return { ...p, exists: true, branch: st.branch, clean: st.clean, dirty: st.dirty, shadowed }
      } catch (err) {
        return { ...p, exists: true, branch: '', clean: false, dirty: 0, shadowed, error: err instanceof Error ? err.message : String(err) }
      }
    })
  )
}

function addProject(p: Awaited<ReturnType<Projects['connectFolder']>>): string {
  const st = loadSettings(SETTINGS_FILE)
  if (st.projects.some((x) => x.path === p.path)) return 'Dieses Projekt ist schon verbunden.'
  // Ein neues Projekt bekommt Coding nur, wenn Coding noch keins hat.
  p.teams = st.projects.some((x) => x.teams.includes('coding')) ? [] : ['coding']
  st.projects.push(p)
  saveSettings(SETTINGS_FILE, st)
  return ''
}

/** Bildauftrag für einen Browser-Anbieter: das Design-Team bedient den Dienst über Chrome. */
function browserImageTask(provider: 'chatgpt-browser' | 'gemini-browser', r: { prompt: string; ratio: string; count: number; refCards: string[]; category: string }): string {
  const service = provider === 'chatgpt-browser' ? 'ChatGPT (https://chatgpt.com)' : 'Gemini (https://gemini.google.com)'
  return [
    `Bildauftrag aus dem Bereich Bilder: Erzeuge ${r.count} ${r.count === 1 ? 'Bild' : 'Bilder'} im Format ${r.ratio} mit ${service} im angemeldeten Browser über die Chrome-Erweiterung.`,
    `Prompt:\n${r.prompt}`,
    r.refCards.length ? `Referenzbilder aus dem Board: ${r.refCards.join(', ')}. Sieh sie mit board_get an und beschreibe sie im Prompt mit.` : '',
    `Lege jedes Ergebnis mit image_import in der Kategorie ${r.category} ab und nenne die Karten-IDs. Kein Text dazu, keine weiteren Aktionen im Konto.`
  ]
    .filter(Boolean)
    .join('\n\n')
}

/** Werkzeug ask_approval: ein Master-Eintrag, die Antwort geht an den wartenden Agenten. */
function askApproval(team: TeamId, p: Record<string, unknown>, reply: (r: string) => void): void {
  const aktion = (typeof p.aktion === 'string' ? p.aktion : 'Aktion').trim().slice(0, 200) || 'Aktion'
  const inhalt = (typeof p.inhalt === 'string' ? p.inhalt : '').slice(0, 8000)
  const item = attention.add({
    team,
    taskId: pipeline.task(team)?.id,
    kind: 'freigabe',
    title: `Freigabe: ${aktion}`,
    detail: `Das ${teamDef(team).name}-Team fragt vor dieser Aktion:\n${inhalt || '(ohne Inhalt)'}`,
    actions: [
      { id: 'approve', label: 'Freigeben', primary: true },
      { id: 'deny', label: 'Ablehnen' }
    ]
  })
  approvals.set(item.id, reply)
}

/** Werkzeug image_import: Bild von einer https-Adresse laden und als Karte ablegen. */
async function importImage(team: TeamId, p: Record<string, unknown>): Promise<string> {
  try {
    const { data, ext } = await fetchImage(typeof p.url === 'string' ? p.url : '')
    const title = (typeof p.titel === 'string' && p.titel.trim()) || 'Importiertes Bild'
    const card = board.addImage(`import.${ext}`, data, 'generiert', { title, note: `Quelle: ${String(p.url).slice(0, 500)}`, category: isCategory(p.kategorie) ? p.kategorie : 'Content', tags: ['generiert', 'import'], team })
    if (!card) return 'Das Bild ließ sich nicht ablegen.'
    boardChanged()
    return `Im Board abgelegt. Karte: ${card.id}.`
  } catch (err) {
    return `Nicht importiert: ${err instanceof Error ? err.message : String(err)}`
  }
}

/** Bildgenerierung im Auftrag eines Teams. Die Antwort geht als kurzer Text an den Agenten zurück. */
async function agentImages(team: TeamId, p: Record<string, unknown>): Promise<string> {
  const st = loadSettings(SETTINGS_FILE)
  if (!st.images.agentsMayGenerate) return 'Bildgenerierung durch Teams ist in den Einstellungen abgeschaltet.'
  if (st.images.provider === 'chatgpt-browser' || st.images.provider === 'gemini-browser') {
    const label = IMAGE_PROVIDERS[st.images.provider]
    const id = st.images.provider === 'chatgpt-browser' ? 'chatgpt' : 'gemini'
    return accountsFor(st, team).some((a) => a.id === id)
      ? `Eingestellt ist ${label}. Erzeuge die Bilder selbst im Browser über die Chrome-Erweiterung und lege sie mit image_import im Board ab.`
      : `Eingestellt ist ${label}, das Konto ist für dein Team aber nicht verbunden. Sag Thomas, dass er unter Verbindungen das Konto und Chrome für dein Team anschalten muss.`
  }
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
      if (cfg.provider === 'gemini') {
        const key = secrets.get('GEMINI_API_KEY')
        return key ? { id: 'gemini', run: geminiProvider(key, cfg.geminiModel, (url, init) => net.fetch(String(url), init as RequestInit)) } : 'Für Gemini fehlt der API-Schlüssel. Trage ihn unter Verbindungen ein.'
      }
      if (cfg.provider !== 'chatgpt') return `${IMAGE_PROVIDERS[cfg.provider]} erzeugt keine Bilder direkt, sondern über das Design-Team.`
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
      const st = loadSettings(SETTINGS_FILE)
      const c = connectorsFor(st, team, env())
      const p = activeProject(team, st)
      const project = p ? { name: p.name, repo: p.repo, path: p.path, flutter: existsSync(join(p.path, 'pubspec.yaml')) } : undefined
      return executorSystem(teamDef(team), VAULT_DIR, c.labels, skills.indexText(team), { project, accounts: accountsFor(st, team) })
    },
    // Vor der ersten Ausführung: Arbeits-Branch im Projekt des Teams anlegen.
    prepare: async (task) => {
      const p = projectFor(loadSettings(SETTINGS_FILE).projects, task.team)
      if (!p) return undefined
      if (!existsSync(p.path)) throw new Error(`Der Projektordner ${p.path} fehlt. Verbinde das Projekt unter Verbindungen neu oder trenne es.`)
      const b = await projects.startBranch(p.path, task.id, p.defaultBranch)
      return { projectId: p.id, project: p.name, branch: b.branch, note: b.note || undefined }
    },
    review: async (task) => {
      const p = projectOf(task)
      if (!p) return ''
      const c = await projects.changes(p.path, p.defaultBranch, 20_000)
      const list = c.files.map((f) => `${f.path} ${f.untracked ? '(neu, nicht committet)' : f.binary ? '(binär)' : `+${f.added} -${f.removed}`}`).join('\n')
      return [`Geänderte Dateien im Projekt ${p.name} (Branch ${c.branch}):\n${list || '(keine)'}`, c.uncommitted ? `Nicht committete Änderungen: ${c.uncommitted}` : '', c.diff ? `Diff (gekürzt):\n${c.diff}${c.truncated ? '\n[gekürzt]' : ''}` : ''].filter(Boolean).join('\n\n')
    },
    memoryIndex: (team) => vault.indexText(team),
    noteIds: () => vault.ids(),
    say,
    onTask: (task) => {
      // Mit dem Ende der Aufgabe verfallen ihre Freigaben.
      if (task.status === 'freigegeben' || task.status === 'verworfen' || task.status === 'fehler') grants.end(task.team, task.id)
      emit({ team: task.team, type: 'task', task })
    },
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
    // Wechselt der Arbeitsordner (Projekt verbunden oder getrennt), beginnt eine neue Sitzung.
    getSession: (team) => (chat(team).sessionCwd === executorCwd(team) || (!chat(team).sessionCwd && !activeProject(team)) ? chat(team).sessionId : undefined),
    setSession: (team, id) => {
      chat(team).sessionId = id
      chat(team).sessionCwd = executorCwd(team)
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
      const answer = approvals.get(item.id)
      approvals.delete(item.id)
      answer?.(action === 'approve' ? 'Freigegeben' : 'Abgelehnt, nicht ausführen')
      const p = permissions.get(item.id)
      permissions.delete(item.id)
      if (p) {
        // Die Aufgaben-Freigabe gilt nur, solange dieselbe Aufgabe läuft.
        if (action === 'allow-task' && p.key && p.taskId && pipeline.task(p.team)?.id === p.taskId) grants.grant(p.team, p.taskId, p.key)
        workers.get(p.team)?.postMessage({ type: 'permission-reply', permId: p.permId, allow: action === 'allow' || (action === 'allow-task' && !!p.key) } satisfies WorkerRequest)
      }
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
    const st = loadSettings(SETTINGS_FILE)
    return {
      provider: cfg.provider,
      codexInstalled: hasCodex(),
      openaiKey: secrets.has('OPENAI_API_KEY'),
      openaiModel: cfg.openaiModel,
      geminiKey: secrets.has('GEMINI_API_KEY'),
      geminiModel: cfg.geminiModel,
      browser: { 'chatgpt-browser': browserImageBlocker(st, 'chatgpt'), 'gemini-browser': browserImageBlocker(st, 'gemini') },
      usedToday: images.usedToday(),
      dailyLimit: cfg.dailyLimit,
      agentsMayGenerate: cfg.agentsMayGenerate,
      secureStorage: secrets.available()
    }
  })
  ipcMain.handle('images:settings', (_e, patch: unknown) => {
    const p = patch as { provider?: unknown; dailyLimit?: unknown; agentsMayGenerate?: unknown } | null
    if (!p) return
    const st = loadSettings(SETTINGS_FILE)
    if (typeof p.provider === 'string' && p.provider in IMAGE_PROVIDERS) {
      const id = p.provider as ImageProviderId
      // Browser-Anbieter nur, wenn Konto und Chrome für das Design-Team an sind.
      if (id === 'chatgpt-browser' || id === 'gemini-browser' ? !browserImageBlocker(st, id === 'chatgpt-browser' ? 'chatgpt' : 'gemini') : true) st.images.provider = id
    }
    if (typeof p.dailyLimit === 'number' && Number.isFinite(p.dailyLimit)) st.images.dailyLimit = Math.min(500, Math.max(1, Math.round(p.dailyLimit)))
    if (typeof p.agentsMayGenerate === 'boolean') st.images.agentsMayGenerate = p.agentsMayGenerate
    saveSettings(SETTINGS_FILE, st)
    win?.webContents.send('images:changed')
  })
  ipcMain.handle('images:generate', (_e, req: unknown) => {
    const r = req as { prompt?: unknown; ratio?: unknown; count?: unknown; refCards?: unknown; category?: unknown } | null
    if (!r || typeof r.prompt !== 'string' || !r.prompt.trim()) return 'Bitte beschreibe, was entstehen soll.'
    const st = loadSettings(SETTINGS_FILE)
    const provider = st.images.provider
    if (provider === 'openai' && !secrets.has('OPENAI_API_KEY')) return 'Für OpenAI fehlt der API-Schlüssel. Trage ihn unter Verbindungen ein.'
    if (provider === 'gemini' && !secrets.has('GEMINI_API_KEY')) return 'Für Gemini fehlt der API-Schlüssel. Trage ihn unter Verbindungen ein.'
    if (provider === 'chatgpt-browser' || provider === 'gemini-browser') {
      const blocker = browserImageBlocker(st, provider === 'chatgpt-browser' ? 'chatgpt' : 'gemini')
      if (blocker) return blocker
      if (busy.has('design')) return 'Das Design-Team arbeitet gerade an einer anderen Aufgabe. Versuch es gleich noch einmal.'
      const refCards = Array.isArray(r.refCards) ? r.refCards.filter((x): x is string => typeof x === 'string' && !!board.card(x)).slice(0, 4) : []
      const count = typeof r.count === 'number' ? Math.min(4, Math.max(1, Math.round(r.count))) : 1
      void send('design', browserImageTask(provider, { prompt: r.prompt.trim().slice(0, 4000), ratio: typeof r.ratio === 'string' && r.ratio in RATIOS ? r.ratio : '1:1', count, refCards, category: CATEGORIES.find((c) => c === r.category) ?? 'Content' }))
      return ''
    }
    if (images.usedToday() + (typeof r.count === 'number' ? r.count : 1) > loadSettings(SETTINGS_FILE).images.dailyLimit) return 'Das Tageslimit ist erreicht. Du kannst es unter Verbindungen ändern.'
    void images
      .generate({ prompt: r.prompt, ratio: (typeof r.ratio === 'string' && r.ratio in RATIOS ? r.ratio : '1:1') as Ratio, count: typeof r.count === 'number' ? r.count : 1, refCards: Array.isArray(r.refCards) ? r.refCards.filter((x): x is string => typeof x === 'string').slice(0, 4) : [], category: CATEGORIES.find((c) => c === r.category) ?? 'Content' }, 'du')
      .then(() => boardChanged())
      .catch(() => {})
    return ''
  })
  ipcMain.handle('settings:open', () => shell.openPath(SETTINGS_FILE))

  // Projekte: Klonen, lokale Ordner, Teams. Trennen löscht nie etwas auf der Platte.
  ipcMain.handle('projects:list', () => projectInfos())
  ipcMain.handle('projects:connectRepo', async (_e, repo: unknown) => {
    if (typeof repo !== 'string') return 'Gib das Repo als owner/name an.'
    try {
      return addProject(await projects.connectRepo(repo, githubToken()))
    } catch (err) {
      return err instanceof Error ? err.message : String(err)
    }
  })
  ipcMain.handle('projects:connectFolder', async () => {
    if (!win) return ''
    const pick = await dialog.showOpenDialog(win, { title: 'Lokalen Klon wählen', properties: ['openDirectory'] })
    const dir = pick.filePaths[0]
    if (pick.canceled || !dir) return ''
    try {
      return addProject(await projects.connectFolder(dir))
    } catch (err) {
      return err instanceof Error ? err.message : String(err)
    }
  })
  ipcMain.handle('projects:update', (_e, id: unknown, patch: unknown) => {
    const st = loadSettings(SETTINGS_FILE)
    const p = st.projects.find((x) => x.id === id)
    const teams = (patch as { teams?: unknown } | null)?.teams
    if (!p || !Array.isArray(teams)) return
    p.teams = teams.filter(isTeam)
    saveSettings(SETTINGS_FILE, st)
  })
  ipcMain.handle('projects:remove', (_e, id: unknown) => {
    const st = loadSettings(SETTINGS_FILE)
    st.projects = st.projects.filter((x) => x.id !== id)
    saveSettings(SETTINGS_FILE, st)
  })
  ipcMain.handle('task:changes', async (_e, team: unknown): Promise<TaskChanges | null> => {
    if (!isTeam(team)) return null
    const task = pipeline.task(team)
    if (!task?.workspace) return null
    const p = projectOf(task)
    const s0 = shipped.get(task.id) ?? { pushed: false }
    const base: TaskChanges = { project: task.workspace.project, branch: task.workspace.branch, base: p?.defaultBranch ?? '', note: task.workspace.note, files: [], diff: '', truncated: false, uncommitted: 0, approved: task.status === 'freigegeben', pushed: s0.pushed, prUrl: s0.prUrl, tokenSet: !!githubToken(), repo: p?.repo }
    if (!p || !existsSync(p.path)) return { ...base, error: 'Das Projekt ist nicht mehr verbunden oder der Ordner fehlt.' }
    try {
      const c = await projects.changes(p.path, p.defaultBranch)
      return { ...base, branch: c.branch, files: c.files, diff: c.diff, truncated: c.truncated, uncommitted: c.uncommitted }
    } catch (err) {
      return { ...base, error: err instanceof Error ? err.message : String(err) }
    }
  })
  // Push und Pull Request löst nur der Nutzer aus, nie ein Agent.
  ipcMain.handle('task:push', async (_e, team: unknown) => {
    if (!isTeam(team)) return 'Unbekanntes Team.'
    const task = pipeline.task(team)
    const p = projectOf(task)
    if (!task?.workspace || !p) return 'Zu dieser Aufgabe gehört kein Projekt.'
    if (task.status !== 'freigegeben') return 'Gepusht wird erst nach der Freigabe der Aufgabe.'
    if (busy.has(team)) return 'Das Team arbeitet noch.'
    try {
      const st = await projects.status(p.path)
      if (st.branch !== task.workspace.branch) return `Im Projekt ist ${st.branch} ausgecheckt, nicht der Arbeits-Branch ${task.workspace.branch}.`
      await projects.push(p.path, githubToken(), p.defaultBranch)
      shipped.set(task.id, { ...shipped.get(task.id), pushed: true })
      return ''
    } catch (err) {
      return err instanceof Error ? err.message : String(err)
    }
  })
  ipcMain.handle('task:pullRequest', async (_e, team: unknown) => {
    if (!isTeam(team)) return 'Unbekanntes Team.'
    const task = pipeline.task(team)
    const p = projectOf(task)
    const done = task && shipped.get(task.id)
    if (!task?.workspace || !p) return 'Zu dieser Aufgabe gehört kein Projekt.'
    if (!done?.pushed) return 'Erst pushen, dann den Pull Request erstellen.'
    if (!p.repo) return 'Dieses Projekt liegt nicht auf GitHub. Einen Pull Request gibt es nur für GitHub-Repos.'
    const token = githubToken()
    if (!token) return 'Für den Pull Request fehlt das GitHub-Token. Trag es unter Verbindungen ein.'
    if (done.prUrl) {
      void shell.openExternal(done.prUrl)
      return ''
    }
    try {
      const title = task.text.split('\n')[0].slice(0, 72)
      const body = [`Aufgabe an das ${teamDef(team).name}-Team in BaxOS:`, task.text.slice(0, 2000), '', 'Ergebnis:', (task.result ?? '').slice(0, 6000)].join('\n')
      const url = await pullRequest(p.repo, token, task.workspace.branch, p.defaultBranch, title, body, (u, init) => net.fetch(u, init))
      shipped.set(task.id, { pushed: true, prUrl: url })
      if (/^https:\/\/github\.com\//.test(url)) void shell.openExternal(url)
      return ''
    } catch (err) {
      return err instanceof Error ? err.message : String(err)
    }
  })
  ipcMain.handle('accounts:list', () => accountInfos(loadSettings(SETTINGS_FILE)))
  ipcMain.handle('accounts:update', (_e, id: unknown, patch: unknown) => {
    if (!ACCOUNT_IDS.includes(id as AccountId)) return
    const st = loadSettings(SETTINGS_FILE)
    const a = st.accounts[id as AccountId]
    const p = patch as { enabled?: unknown; handle?: unknown; teams?: unknown } | null
    if (!p) return
    if (typeof p.enabled === 'boolean') a.enabled = p.enabled
    if (typeof p.handle === 'string') a.handle = p.handle.trim().slice(0, 120)
    if (Array.isArray(p.teams)) a.teams = p.teams.filter(isTeam)
    saveSettings(SETTINGS_FILE, st)
    win?.webContents.send('images:changed')
  })

  buildMenu()
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
