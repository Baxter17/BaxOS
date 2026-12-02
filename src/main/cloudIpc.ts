import { app, ipcMain, type BrowserWindow } from 'electron'
import { join } from 'node:path'
import type { CloudStatus } from '../shared/cloudTypes'
import type { Card } from '../shared/types'
import type { Board } from './board'
import { CLOUD_KEY, cloudFiles, CloudSync, FOCUS_GAP_MS, nextStampDelay, STAMP_EVERY_MS, SYNC_EVERY_MS, VERCEL_TOKEN, VercelCloud } from './cloud'
import type { Secrets } from './secrets'

/*
 * IPC und Zeitplan des Cloud-Eingangs. Eine Zeile in index.ts ruft registerCloud auf, boardChanged() hängt an der
 * vorhandenen Board-Meldung. Geheimnisse bleiben im Main-Prozess; nur der Kopplungs-Link (für den QR-Code) geht
 * auf ausdrückliche Anfrage an die Oberfläche.
 */

export interface CloudIpcDeps {
  root: string
  /** Programmordner (app.getAppPath()), darunter resources/cloud */
  appRoot: string
  board: Board
  secrets: Secrets
  window: () => BrowserWindow | null
  fetch: (url: string, init?: RequestInit) => Promise<Response>
  /** Board neu laden lassen (board:changed) */
  boardChanged: () => void
  /** Neuer Link aus der Cloud: Vorschau holen wie bei eingefügten Links */
  linkAdded: (card: Card) => void
}

export interface CloudHandle {
  /** Nach jeder Board-Änderung: Auszug gedrosselt hochladen. */
  boardChanged(): void
}

/** Text, wenn gekoppelte Geräte nach dem Trennen weiter hineinkommen (ohne Token oder bei einem Fehler bei Vercel). */
export const DISCONNECT_OPEN = 'Gekoppelte Geräte haben weiter Zugriff, bis du das Projekt bei Vercel löschst.'

/**
 * Trennen: zuerst Board-Auszug und Vorschaubilder in der Cloud leeren, dann (mit Vercel-Token) BAXOS_KEY auf
 * einen unbekannten Zufallswert setzen und neu ausrollen, erst danach alles Lokale vergessen.
 * '' = getrennt und gesperrt, sonst der Hinweis, was offen bleibt.
 */
export async function disconnect(o: { sync: Pick<CloudSync, 'wipe' | 'reset'>; vercel: Pick<VercelCloud, 'lockOut'>; hasToken: () => boolean; forget: () => void }): Promise<string> {
  const notes: string[] = []
  if (!(await o.sync.wipe().catch(() => false))) notes.push('Der Board-Auszug in der Cloud ließ sich nicht leeren.')
  const locked = o.hasToken() ? (await o.vercel.lockOut().catch(() => 'Fehler')) === '' : false
  if (!locked) notes.push(DISCONNECT_OPEN)
  o.forget()
  o.sync.reset()
  return notes.join(' ')
}

export function registerCloud(d: CloudIpcDeps): CloudHandle {
  const notify = (): void => d.window()?.webContents.send('cloud:changed')
  // Wie bei den anderen Zugangsdaten: ersatzweise aus der Umgebung (Entwicklung, Probelauf ohne Schlüsselbund).
  const key = (): string | undefined => d.secrets.get(CLOUD_KEY) ?? process.env[CLOUD_KEY]
  const sync = new CloudSync({
    dir: join(d.root, 'cloud'),
    fetch: d.fetch,
    board: d.board,
    key,
    onBoardChanged: d.boardChanged,
    onLinkAdded: d.linkAdded,
    onChange: notify
  })
  const vercel = new VercelCloud({
    fetch: d.fetch,
    sync,
    token: () => d.secrets.get(VERCEL_TOKEN),
    key,
    setKey: (k) => d.secrets.set(CLOUD_KEY, k),
    files: () => cloudFiles(join(d.appRoot, 'resources', 'cloud')),
    onStep: notify
  })
  const status = (): CloudStatus => ({ ...sync.status(), ...vercel.status(), tokenSet: d.secrets.has(VERCEL_TOKEN) })

  ipcMain.handle('cloud:status', () => status())
  ipcMain.handle('cloud:setup', (_e, token: unknown) => {
    if (typeof token === 'string' && token.trim()) {
      const t = token.trim()
      if (!/^[A-Za-z0-9_-]{16,200}$/.test(t)) return 'Das sieht nicht nach einem Vercel-Token aus.'
      const err = d.secrets.set(VERCEL_TOKEN, t)
      if (err) return err
    }
    if (!d.secrets.has(VERCEL_TOKEN)) return 'Füg zuerst das Vercel-Token ein.'
    return vercel.setup()
  })
  ipcMain.handle('cloud:redeploy', () => (d.secrets.has(VERCEL_TOKEN) ? vercel.redeploy() : 'Für das Ausrollen braucht BaxOS das Vercel-Token. Füg es unter Einrichten ein.'))
  ipcMain.handle('cloud:rotate', () => (d.secrets.has(VERCEL_TOKEN) ? vercel.rotate() : 'Für einen neuen Schlüssel braucht BaxOS das Vercel-Token. Füg es unter Einrichten ein.'))
  ipcMain.handle('cloud:disconnect', () => disconnect({ sync, vercel, hasToken: () => d.secrets.has(VERCEL_TOKEN), forget: () => {
    d.secrets.set(CLOUD_KEY, '')
    d.secrets.set(VERCEL_TOKEN, '')
  } }))
  ipcMain.handle('cloud:syncNow', async () => {
    await sync.sync()
    sync.boardChanged()
    return status()
  })
  ipcMain.handle('cloud:pairLink', () => {
    const url = sync.config().url
    const k = key()
    return url && k ? `${url.replace(/\/+$/, '')}/#k=${k}` : ''
  })
  ipcMain.handle('cloud:thumbJobs', () => sync.thumbJobs())
  ipcMain.handle('cloud:thumbSource', (_e, asset: unknown) => (typeof asset === 'string' ? sync.thumbSource(asset) : null))
  ipcMain.handle('cloud:thumbPut', (_e, asset: unknown, jpeg: unknown) => {
    if (typeof asset !== 'string') return
    sync.putThumb(asset, jpeg instanceof ArrayBuffer ? new Uint8Array(jpeg) : jpeg instanceof Uint8Array ? jpeg : null)
  })

  // Abgleich: kurz nach dem Start, Marker alle 20 s und beim Fokus (höchstens einmal pro Minute), voll stündlich.
  const OLD_CLOUD_EVERY_MS = 10 * 60_000
  let lastFocus = 0
  setTimeout(() => {
    // Nach einem Update von BaxOS: läuft auf Vercel noch die alte Seite, einmal von selbst neu ausrollen (mit Token).
    void sync.sync().then(() => vercel.autoUpdate())
    sync.boardChanged()
  }, 4000)
  // Sicherheitsnetz: voller Abgleich stündlich. Eine alte Cloud ohne Marker gleicht weiter alle 10 Minuten voll ab.
  let lastFull = Date.now()
  setInterval(() => {
    const every = sync.status().outdated ? OLD_CLOUD_EVERY_MS : SYNC_EVERY_MS
    if (Date.now() - lastFull < every) return
    lastFull = Date.now()
    void sync.sync()
  }, 60_000).unref()
  // Ohne Knopf: alle 20 s nur den Änderungsmarker abfragen, voller Abgleich nur bei Änderung. Netzfehler: länger warten.
  let stampWait = STAMP_EVERY_MS
  let stopped = false
  const stampTick = async (): Promise<void> => {
    const r = await sync.checkStamp().catch(() => 'error' as const)
    stampWait = nextStampDelay(stampWait, r)
    if (!stopped) setTimeout(() => void stampTick(), stampWait).unref()
  }
  setTimeout(() => void stampTick(), STAMP_EVERY_MS).unref()
  app.on('browser-window-focus', () => {
    if (Date.now() - lastFocus < FOCUS_GAP_MS) return
    lastFocus = Date.now()
    // Erst nur der Marker (kostet keine list-Operation); eine Cloud ohne Marker gleicht voll ab.
    void sync
      .checkStamp()
      .then((r) => (r === 'old' ? sync.sync() : undefined))
      .catch(() => undefined)
  })
  app.on('before-quit', () => {
    stopped = true
    sync.dispose()
  })

  return { boardChanged: () => sync.boardChanged() }
}
