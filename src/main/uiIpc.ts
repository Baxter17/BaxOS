import { ipcMain, session, systemPreferences, type BrowserWindow, type Session } from 'electron'
import { join } from 'node:path'
import type { HealthReport, MicAccess } from '../shared/uiTypes'
import { findCode } from './editor'
import { execFile, type ChildProcess } from 'node:child_process'
import { checkHealth, claudeBinary, findOnPath, LOGIN_ARGS, LOGIN_TIMEOUT, readLogin } from './health'
import { budgetLevel, cleanName, loadSettings, saveSettings } from './settings'
import type { RoleModels } from '../shared/uiTypes'
import { validModel } from '../shared/models'
import { TOKEN_SCHWELLE_STANDARD, tokenSchwelle } from './anfrageFreigabe'
import { agentEnv } from './policy'
import { accessHint, loadVoiceConfig, permissionDecision, saveVoiceConfig, transcribeVoice, voiceStatus } from './voice'

/*
 * IPC für Selbsttest und Diktat, dazu die Rechte für das Mikrofon. Eine Zeile in index.ts ruft das auf.
 */

export interface UiDeps {
  root: string
  window: () => BrowserWindow | null
  openaiKey: () => string | undefined
  fetch: (url: string, init: RequestInit) => Promise<Response>
  /** Ergebnis der Suchpfad-Übernahme beim Start. */
  path: Promise<HealthReport['path']>
}

/** Rechte für Mikrofon und Kamera: nur das eigene Fenster bekommt das Mikrofon, der Claude-Tab nie. */
function guard(s: Session, deps: UiDeps, own: boolean): void {
  const devOrigin = process.env.ELECTRON_RENDERER_URL ?? null
  const isApp = (wc: Electron.WebContents | null): boolean => own && !!wc && wc.id === deps.window()?.webContents.id
  s.setPermissionRequestHandler((wc, permission, callback, details) => {
    const d = details as { mediaTypes?: string[]; requestingUrl?: string }
    callback(permissionDecision({ permission, mediaTypes: d.mediaTypes, requestingUrl: d.requestingUrl ?? wc.getURL(), appWindow: isApp(wc), devOrigin }))
  })
  s.setPermissionCheckHandler((wc, permission, origin, details) => {
    if (permission !== 'media') return true
    const d = details as { mediaType?: string; requestingUrl?: string }
    return permissionDecision({ permission, mediaTypes: [d.mediaType === 'video' ? 'video' : 'audio'], requestingUrl: d.requestingUrl ?? origin, appWindow: isApp(wc), devOrigin })
  })
}

export function registerUi(deps: UiDeps): void {
  const file = join(deps.root, 'voice.json')
  const have = (): { whisper: boolean; openaiKey: boolean } => ({ whisper: !!findOnPath('whisper'), openaiKey: !!deps.openaiKey() })

  guard(session.defaultSession, deps, true)
  // Der eingebettete Claude-Tab läuft in einer eigenen Partition: dort nie Mikrofon oder Kamera.
  guard(session.fromPartition('persist:claude'), deps, false)

  ipcMain.handle('health:check', async () => {
    const path = await deps.path
    // Dieselbe Umgebung wie die Agent-Prozesse: was sie an Anmeldung sehen, sieht auch der Test.
    return checkHealth({ env: agentEnv(process.env), findCode: () => findCode(), path })
  })
  // Anmeldung: nur das offizielle Programm starten, nie selbst Zugangsdaten anfassen. Kein Terminal nötig.
  let login: { child: ChildProcess; done: Promise<string> } | null = null
  ipcMain.handle('health:login', () => {
    if (login) return login.done
    const bin = claudeBinary()
    if (!bin) return readLogin({ code: 1, stdout: '', missing: true })
    let child: ChildProcess
    const done = new Promise<string>((resolve) => {
      child = execFile(bin, LOGIN_ARGS, { timeout: LOGIN_TIMEOUT, env: agentEnv(process.env), windowsHide: true }, (err) => {
        const e = err as (NodeJS.ErrnoException & { killed?: boolean; code?: number | string }) | null
        resolve(e ? readLogin({ code: typeof e.code === 'number' ? e.code : 1, stdout: '', missing: e.code === 'ENOENT', timedOut: !!e.killed }) : '')
      })
      // Keine Eingabe: fragt das Programm nach einem Code, endet es mit der Frist statt zu hängen.
      child.stdin?.end()
    }).finally(() => (login = null))
    login = { child: child!, done }
    return done
  })
  ipcMain.handle('health:loginCancel', () => void login?.child.kill())
  const settingsFile = join(deps.root, 'settings.json')
  const ROLES: (keyof RoleModels)[] = ['orchestrator', 'executorDefault', 'executorHeavy', 'analyzer', 'critic']
  ipcMain.handle('models:get', () => loadSettings(settingsFile).models)
  ipcMain.handle('models:set', (_e, role: unknown, model: unknown) => {
    if (!ROLES.includes(role as keyof RoleModels) || typeof model !== 'string') return 'Unbekannte Rolle.'
    if (!validModel(model)) return 'Erlaubt sind fable, opus, sonnet, haiku oder eine volle Kennung wie claude-sonnet-4-5.'
    const st = loadSettings(settingsFile)
    st.models[role as keyof RoleModels] = model.trim()
    saveSettings(settingsFile, st)
    return ''
  })
  // Budget je Aufgabe: knapp, normal oder großzügig.
  ipcMain.handle('settings:budget', () => budgetLevel(loadSettings(settingsFile).budget))
  ipcMain.handle('settings:setBudget', (_e, level: unknown) => {
    const st = loadSettings(settingsFile)
    const clean = budgetLevel(level)
    if (clean === 'normal') delete st.budget
    else st.budget = clean
    saveSettings(settingsFile, st)
    return clean
  })
  // Schwelle für sehr token-intensive Aufgaben.
  ipcMain.handle('settings:tokenSchwelle', () => tokenSchwelle(loadSettings(settingsFile).tokenSchwelle))
  ipcMain.handle('settings:setTokenSchwelle', (_e, n: unknown) => {
    const st = loadSettings(settingsFile)
    const clean = tokenSchwelle(n)
    if (clean === TOKEN_SCHWELLE_STANDARD) delete st.tokenSchwelle
    else st.tokenSchwelle = clean
    saveSettings(settingsFile, st)
    return clean
  })
  // Automatisch freigeben: nur Unriskantes, die Regeln dafür stehen in policy.ts (autoApproves).
  ipcMain.handle('settings:autoApprove', () => loadSettings(settingsFile).autoApprove === true)
  ipcMain.handle('settings:review', () => loadSettings(settingsFile).review === true)
  ipcMain.handle('settings:setReview', (_e, on: unknown) => {
    const st = loadSettings(settingsFile)
    if (on === true) st.review = true
    else delete st.review
    saveSettings(settingsFile, st)
    return st.review === true
  })
  // AUTO-MODUS: Standard. Aus = eine Freigabe pro Anfrage wie früher.
  ipcMain.handle('settings:autoModus', () => loadSettings(settingsFile).freigabe !== 'anfrage')
  ipcMain.handle('settings:setAutoModus', (_e, on: unknown) => {
    const st = loadSettings(settingsFile)
    if (on === false) st.freigabe = 'anfrage'
    else delete st.freigabe
    saveSettings(settingsFile, st)
    return st.freigabe !== 'anfrage'
  })
  ipcMain.handle('settings:setAutoApprove', (_e, on: unknown) => {
    const st = loadSettings(settingsFile)
    if (on === true) st.autoApprove = true
    else delete st.autoApprove
    saveSettings(settingsFile, st)
    return st.autoApprove === true
  })
  // Wie BaxOS dich nennt: die eine Einstellung der Oberfläche in settings.json.
  ipcMain.handle('settings:name', () => loadSettings(settingsFile).name ?? '')
  ipcMain.handle('settings:setName', (_e, name: unknown) => {
    const st = loadSettings(settingsFile)
    const clean = cleanName(name)
    if (clean) st.name = clean
    else delete st.name
    saveSettings(settingsFile, st)
    return clean
  })
  ipcMain.handle('voice:status', () => voiceStatus(loadVoiceConfig(file), have()))
  ipcMain.handle('voice:settings', (_e, patch: unknown) => {
    const p = patch as { route?: unknown; openaiModel?: unknown } | null
    if (!p || typeof p !== 'object') return
    saveVoiceConfig(file, { route: p.route === 'auto' || p.route === 'lokal' || p.route === 'openai' ? p.route : undefined, openaiModel: typeof p.openaiModel === 'string' ? p.openaiModel : undefined })
  })
  ipcMain.handle('voice:transcribe', (e, wav: unknown) => {
    if (e.sender.id !== deps.window()?.webContents.id) return { error: 'Nicht erlaubt.' }
    if (!(wav instanceof ArrayBuffer)) return { error: 'Die Aufnahme ist beschädigt. Versuch es noch einmal.' }
    return transcribeVoice(Buffer.from(wav), { config: loadVoiceConfig(file), have: have(), key: deps.openaiKey, fetch: deps.fetch })
  })
  ipcMain.handle('voice:access', async (): Promise<MicAccess> => {
    if (process.platform !== 'darwin' && process.platform !== 'win32') return { ok: true, hint: '' }
    let status = systemPreferences.getMediaAccessStatus('microphone')
    if (status === 'not-determined' && process.platform === 'darwin') status = (await systemPreferences.askForMediaAccess('microphone')) ? 'granted' : 'denied'
    return status === 'denied' || status === 'restricted' ? { ok: false, hint: accessHint(process.platform) } : { ok: true, hint: '' }
  })
}
