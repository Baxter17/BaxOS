import { ipcMain, session, systemPreferences, type BrowserWindow, type Session } from 'electron'
import { join } from 'node:path'
import type { HealthReport, MicAccess } from '../shared/uiTypes'
import { findCode } from './editor'
import { checkHealth, findOnPath } from './health'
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
