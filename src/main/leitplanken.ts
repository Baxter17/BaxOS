import { randomBytes } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { BrowserWindow, IpcMain, IpcMainInvokeEvent } from 'electron'
import { hookHinzu, hookWeg, leitplankenLesen, leitplankenSetzen, regelAendern, regelHinzu, regelWeg, type LeitHook, type Leitplanken } from '../shared/leitplanken'
import { isObject, readJson, writeJson } from './store'

/*
 * LEITPLANKEN: Regeln, Hook-Ideen, Mindestlatte und Posting-Zeiten für Videos in ~/BaxOS/studio/leitplanken.json.
 * Thomas pflegt sie im Studio, Marketing und Content legen Hooks mit dem Werkzeug hook_speichern ab.
 */

export class LeitplankenStore {
  private readonly file: string

  constructor(dir: string, private readonly changed: () => void = () => {}) {
    this.file = join(dir, 'leitplanken.json')
  }

  get(): Leitplanken {
    return leitplankenLesen(readJson<Record<string, unknown>>(this.file, {}, { valid: isObject }))
  }

  private save(l: Leitplanken): Leitplanken {
    mkdirSync(join(this.file, '..'), { recursive: true })
    writeJson(this.file, l)
    this.changed()
    return l
  }

  /** Neuer Stand oder ein Satz, warum nicht. Bei einem Satz bleibt alles, wie es war. */
  private apply(r: Leitplanken | string): Leitplanken | string {
    return typeof r === 'string' ? r : this.save(r)
  }

  private static id(prefix: string): string {
    return `${prefix}-${randomBytes(4).toString('hex')}`
  }

  set(patch: unknown): Leitplanken {
    return this.save(leitplankenSetzen(this.get(), patch))
  }

  regelAdd(text: unknown): Leitplanken | string {
    return this.apply(regelHinzu(this.get(), text, LeitplankenStore.id('r'), new Date().toISOString()))
  }

  regelUpdate(id: unknown, patch: unknown): Leitplanken | string {
    return typeof id === 'string' ? this.apply(regelAendern(this.get(), id, patch)) : 'Diese Regel gibt es nicht.'
  }

  regelRemove(id: unknown): Leitplanken {
    const l = this.get()
    return typeof id === 'string' && l.regeln.some((r) => r.id === id) ? this.save(regelWeg(l, id)) : l
  }

  hookAdd(text: unknown, notiz: unknown, von: LeitHook['von']): Leitplanken | string {
    return this.apply(hookHinzu(this.get(), { text, notiz, von }, LeitplankenStore.id('h'), new Date().toISOString()))
  }

  hookRemove(id: unknown): Leitplanken {
    const l = this.get()
    return typeof id === 'string' && l.hooks.some((h) => h.id === id) ? this.save(hookWeg(l, id)) : l
  }
}

/** IPC fürs Fenster. Gelingt etwas nicht, kommt der unveränderte Stand zurück. Das Ereignis leit:changed schickt der changed-Rückruf. */
export function registerLeitplanken(ipc: Pick<IpcMain, 'handle'>, store: LeitplankenStore, win: () => BrowserWindow | null): void {
  // Nur das Hauptfenster ändert (nicht das abgeschottete Render-Fenster mit Code der Agenten).
  const own = (e: IpcMainInvokeEvent): boolean => e.sender.id === win()?.webContents.id
  const stand = (r: Leitplanken | string): Leitplanken => (typeof r === 'string' ? store.get() : r)
  ipc.handle('leit:get', () => store.get())
  ipc.handle('leit:set', (e, patch: unknown) => (own(e) ? store.set(patch) : store.get()))
  ipc.handle('leit:regelAdd', (e, text: unknown) => (own(e) ? stand(store.regelAdd(text)) : store.get()))
  ipc.handle('leit:regelUpdate', (e, id: unknown, patch: unknown) => (own(e) ? stand(store.regelUpdate(id, patch)) : store.get()))
  ipc.handle('leit:regelRemove', (e, id: unknown) => (own(e) ? store.regelRemove(id) : store.get()))
  ipc.handle('leit:hookAdd', (e, text: unknown, notiz: unknown) => (own(e) ? stand(store.hookAdd(text, notiz, 'du')) : store.get()))
  ipc.handle('leit:hookRemove', (e, id: unknown) => (own(e) ? store.hookRemove(id) : store.get()))
}
