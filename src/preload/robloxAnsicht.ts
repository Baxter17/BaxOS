import { ipcRenderer, type IpcRendererEvent } from 'electron'
import type { AnsichtZustand, RobloxAnsichtApi } from '../shared/robloxAnsicht'

/** ROBLOX-ANSICHT: aktuellen Stand von main in Roblox Studio öffnen. */
export const robloxAnsichtApi: RobloxAnsichtApi = {
  robloxAnsicht: () => ipcRenderer.invoke('roblox:ansicht'),
  robloxAnsichtOeffnen: () => ipcRenderer.invoke('roblox:ansichtOeffnen'),
  robloxAnsichtSchliessen: () => ipcRenderer.invoke('roblox:ansichtSchliessen'),
  onRobloxAnsicht: (cb) => {
    const fn = (_e: IpcRendererEvent, z: AnsichtZustand): void => cb(z)
    ipcRenderer.on('roblox:ansichtGeaendert', fn)
    return () => ipcRenderer.removeListener('roblox:ansichtGeaendert', fn)
  }
}
