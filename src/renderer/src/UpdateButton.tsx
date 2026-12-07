import { useCallback, useEffect, useState } from 'react'
import type { UpdateInfo } from '../../shared/updateTypes'
import { Tip } from './ui'
import { IconDownloadLine, IconRotateCw } from './icons'

/** Sieht beim Start und danach alle 30 Minuten nach einer neuen Fassung. */
const CHECK_EVERY_MS = 30 * 60_000

/**
 * Kleines Update ohne Installer, im Fuß der Seitenleiste. Sichtbar nur, wenn es etwas zu tun gibt:
 * neue Fassung laden, neu starten, oder einmal den Installer holen.
 */
export function UpdateButton(): React.JSX.Element | null {
  const [info, setInfo] = useState<UpdateInfo | null>(null)
  const [busy, setBusy] = useState(false)
  const check = useCallback(() => void window.bax.updateCheck().then(setInfo), [])
  useEffect(() => {
    check()
    const t = setInterval(check, CHECK_EVERY_MS)
    const on = (): void => check()
    window.addEventListener('bax-update-check', on)
    return () => {
      clearInterval(t)
      window.removeEventListener('bax-update-check', on)
    }
  }, [check])
  if (!info) return null
  if (info.state === 'verfuegbar')
    return (
      <Tip text={`BaxOS ${info.latest} lädt in wenigen Sekunden, ohne Installer. Danach einmal neu starten.`}>
        <button
          className="btn update-btn"
          disabled={busy}
          onClick={() => {
            setBusy(true)
            void window.bax
              .updateDownload()
              .then(setInfo)
              .finally(() => setBusy(false))
          }}
        >
          <IconDownloadLine size={16} strokeWidth={1.5} aria-hidden="true" />
          {busy ? 'Lädt' : `Update ${info.latest} laden`}
        </button>
      </Tip>
    )
  if (info.state === 'bereit')
    return (
      <Tip text={`BaxOS ${info.latest} liegt bereit und wird beim Neustart eingesetzt. Laufende Aufgaben werden dabei unterbrochen.`}>
        <button className="btn primary update-btn" onClick={() => void window.bax.updateRestart()}>
          <IconRotateCw size={16} strokeWidth={1.5} aria-hidden="true" />
          Neu starten für {info.latest}
        </button>
      </Tip>
    )
  if (info.state === 'installer')
    return (
      <Tip text={info.message ?? 'Diese Fassung braucht einmal den Installer.'}>
        <button className="btn update-btn" onClick={() => void window.bax.updateOpenPage()}>
          <IconDownloadLine size={16} strokeWidth={1.5} aria-hidden="true" />
          Installer {info.latest} holen
        </button>
      </Tip>
    )
  if (info.rolledBack)
    return (
      <p className="update-note" role="status">
        Update {info.rolledBack} startete nicht und wurde zurückgenommen.
      </p>
    )
  return null
}

/** Ergebnis einer Suche von Hand, für das Menü „Nach Updates suchen“. */
export async function checkNow(): Promise<string> {
  const info = await window.bax.updateCheck()
  window.dispatchEvent(new Event('bax-update-check'))
  if (info.state === 'aktuell') return `BaxOS ${info.current} ist aktuell.`
  if (info.state === 'fehler') return info.message ?? 'Die Suche nach Updates ist fehlgeschlagen.'
  if (info.state === 'installer') return `BaxOS ${info.latest} braucht einmal den Installer.`
  if (info.state === 'bereit') return `BaxOS ${info.latest} liegt bereit. Starte neu.`
  return `BaxOS ${info.latest} ist da. Der Knopf steht unten in der Seitenleiste.`
}
