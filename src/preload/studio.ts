import { ipcRenderer } from 'electron'
import type { StudioApi } from '../shared/studio'

/** STUDIO: Live-Sicht auf die Video-Produktion der Teams. */
export const studioApi: StudioApi = {
  studioListe: () => ipcRenderer.invoke('studio:liste'),
  onStudioChanged: (cb) => {
    const fn = (): void => cb()
    ipcRenderer.on('studio:changed', fn)
    return () => ipcRenderer.removeListener('studio:changed', fn)
  },
  studioEinstellungen: () => ipcRenderer.invoke('studio:einstellungen'),
  setStudioEinstellungen: (patch) => ipcRenderer.invoke('studio:setEinstellungen', patch),
  studioClipFreigabe: (id, karte, ok, grund) => ipcRenderer.invoke('studio:clipFreigabe', id, karte, ok, grund),
  studioAnhalten: (id) => ipcRenderer.invoke('studio:anhalten', id),
  studioSenden: (id, text) => ipcRenderer.invoke('studio:senden', id, text),
  studioEntfernen: (id) => ipcRenderer.invoke('studio:entfernen', id),
  studioCaption: (id, text) => ipcRenderer.invoke('studio:caption', id, text),
  studioNeu: (text, format) => ipcRenderer.invoke('studio:neu', text, format),
  studioYoutube: (id, patch) => ipcRenderer.invoke('studio:youtube', id, patch),
  studioHochladen: (id, ziel) => ipcRenderer.invoke('studio:hochladen', id, ziel),
  studioCaptionErzeugen: (id) => ipcRenderer.invoke('studio:captionErzeugen', id),
  studioGepostet: (id, gepostet, link) => ipcRenderer.invoke('studio:gepostet', id, gepostet, link)
}
