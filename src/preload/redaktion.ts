import { ipcRenderer } from 'electron'
import type { RedaktionApi } from '../shared/redaktion'

/** REDAKTIONSPLAN: Serien und Folgen. */
export const redaktionApi: RedaktionApi = {
  redaktion: () => ipcRenderer.invoke('redaktion:liste'),
  onRedaktionChanged: (cb) => {
    const fn = (): void => cb()
    ipcRenderer.on('redaktion:changed', fn)
    return () => ipcRenderer.removeListener('redaktion:changed', fn)
  },
  serieAnlegen: (e) => ipcRenderer.invoke('redaktion:anlegen', e),
  serieAendern: (id, e) => ipcRenderer.invoke('redaktion:aendern', id, e),
  serieEntfernen: (id) => ipcRenderer.invoke('redaktion:entfernen', id),
  folgeHinzu: (serie, thema, notiz) => ipcRenderer.invoke('redaktion:folgeHinzu', serie, thema, notiz),
  folgeAendern: (serie, folge, patch) => ipcRenderer.invoke('redaktion:folgeAendern', serie, folge, patch),
  folgeEntfernen: (serie, folge) => ipcRenderer.invoke('redaktion:folgeEntfernen', serie, folge),
  alleFreigeben: (serie) => ipcRenderer.invoke('redaktion:alleFreigeben', serie),
  themenVorschlagen: (serie, anzahl) => ipcRenderer.invoke('redaktion:vorschlagen', serie, anzahl)
}
