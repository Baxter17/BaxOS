import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { CloudStatus } from '../../shared/cloudTypes'
import { qrMatrix, qrPath } from '../../shared/qr'
import { Disclosure } from './ui'
import './cloud.css'
import { IconCross, IconRefresh } from './icons'

/*
 * Cloud-Eingang in der Oberfläche: Zeile unter Verbindungen (CloudRow), Hinweis im Board (CloudNote) und
 * die Vorschaubilder für den Board-Auszug (CloudThumbs, unsichtbar, erzeugt sie per Canvas).
 */

const OUTDATED = 'Für den automatischen Abgleich braucht die Cloud die neue Fassung: einmal „Neu ausrollen“. Bis dahin gleicht BaxOS alle 10 Minuten ab.'
/** Nach einem Update: auf Vercel läuft noch die vorige Handy-Seite (mit Token rollt BaxOS sie beim Start selbst neu aus). */
const STALE = 'Auf Vercel läuft noch die vorige Fassung der Handy-Seite. „Neu ausrollen“ bringt die neue.'
const STALE_NO_TOKEN = 'Auf Vercel läuft noch die vorige Fassung der Handy-Seite. Für die neue einmal das Vercel-Token einfügen und ausrollen.'
const TOKEN_PAGE = 'https://vercel.com/account/settings/tokens'
const SIGNUP_PAGE = 'https://vercel.com/signup'

/** Stand der Cloud, neu geladen bei jeder Meldung aus dem Main-Prozess. */
export function useCloud(): [CloudStatus | null, () => void] {
  const [st, setSt] = useState<CloudStatus | null>(null)
  const load = useCallback(() => void window.bax.cloudStatus().then(setSt), [])
  useEffect(() => {
    load()
    return window.bax.onCloudChanged(load)
  }, [load])
  return [st, load]
}

/** Uhrzeit, ab gestern mit Datum. */
export function cloudTime(iso: string | undefined, now = new Date()): string {
  if (!iso) return 'noch nie'
  const d = new Date(iso)
  const time = d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })
  return d.toDateString() === now.toDateString() ? time : `${d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' })} ${time}`
}

function QrCode({ text }: { text: string }): React.JSX.Element {
  const m = qrMatrix(text)
  const n = m.length + 8
  return (
    <svg className="cl-qr" viewBox={`0 0 ${n} ${n}`} role="img" aria-label="QR-Code zum Koppeln" shapeRendering="crispEdges">
      <rect width={n} height={n} className="cl-qr-bg" />
      <path d={qrPath(m)} className="cl-qr-fg" />
    </svg>
  )
}

const STEPS: [string, ReactNode][] = [
  [
    'Vercel-Konto anlegen',
    <>
      Auf <a href={SIGNUP_PAGE} target="_blank" rel="noreferrer">vercel.com</a> mit GitHub anmelden. Der kostenlose Hobby-Tarif reicht.
    </>
  ],
  [
    'Token erzeugen',
    <>
      Unter <a href={TOKEN_PAGE} target="_blank" rel="noreferrer">Account Settings → Tokens</a> ein Token anlegen, Bereich: dein Konto. Es bleibt in BaxOS und geht an keinen Agenten.
    </>
  ],
  ['Einfügen und einrichten', 'BaxOS legt das Projekt „baxos-cloud“ an, dazu einen privaten Speicher und einen Schlüssel, und rollt die Seite aus. Dauert etwa eine Minute.']
]

/** Verbindungen → Cloud-Eingang */
export function CloudRow({ Row }: { Row: (p: { id: string; title: string; tip?: ReactNode; state?: ReactNode; action?: ReactNode; status?: ReactNode; children?: ReactNode }) => React.JSX.Element }): React.JSX.Element {
  const [st, load] = useCloud()
  const [token, setToken] = useState('')
  const [msg, setMsg] = useState<{ text: string; error: boolean } | null>(null)
  const [link, setLink] = useState('')
  const [confirm, setConfirm] = useState<'rotate' | 'disconnect' | null>(null)
  if (!st) return <></>
  const working = !!st.working
  const done = (ok: string) => (err: string): void => {
    setMsg(err ? { text: err, error: true } : { text: ok, error: false })
    setLink('')
    load()
  }
  const setup = (): void => {
    setMsg(null)
    void window.bax.cloudSetup(token.trim() || undefined).then((err) => {
      if (!err) setToken('')
      done('Eingerichtet. Jetzt das Handy koppeln.')(err)
    })
  }
  const showLink = (): void => void window.bax.cloudPairLink().then(setLink)
  const copy = (): void =>
    void window.bax.cloudPairLink().then((l) => {
      void navigator.clipboard.writeText(l)
      setMsg({ text: 'Kopplungs-Link kopiert. Er enthält den Schlüssel, nur an eigene Geräte geben.', error: false })
    })

  const chip = st.configured ? <span className="chip ok">verbunden</span> : working ? <span className="chip state-wartet">wird eingerichtet</span> : <span className="chip">nicht eingerichtet</span>
  const action = st.configured && (
    <button className="btn compact" disabled={st.syncing} onClick={() => void window.bax.cloudSyncNow().then(load)}>
      {st.syncing ? 'Gleicht ab' : 'Jetzt abgleichen'}
    </button>
  )
  const old = st.configured && (st.outdated || st.stale)
  const status = (working || st.setupError || st.lastError || msg || old) && (
    <>
      {working && (
        <p className="muted notice" role="status">
          <span className="dot live" aria-hidden="true" />
          {st.working}
        </p>
      )}
      {!working && st.setupError && (
        <p className="error-text" role="alert">
          {st.setupError}
        </p>
      )}
      {st.configured && st.lastError && (
        <p className="error-text" role="alert">
          {st.lastError}
        </p>
      )}
      {old && !working && <p className="muted">{st.outdated ? OUTDATED : st.tokenSet ? STALE : STALE_NO_TOKEN}</p>}
      {msg && !working && !(msg.error && msg.text === st.setupError) && (
        <p className={msg.error ? 'error-text' : 'muted'} role={msg.error ? 'alert' : 'status'}>
          {msg.text}
        </p>
      )}
    </>
  )

  const tokenField = (label: string, button: string): React.JSX.Element => (
    <form
      className="secret"
      onSubmit={(e) => {
        e.preventDefault()
        setup()
      }}
    >
      <label htmlFor="cloud-token">{label}</label>
      <input id="cloud-token" type="password" autoComplete="off" spellCheck={false} value={token} onChange={(e) => setToken(e.target.value)} placeholder={st.tokenSet ? '••••••••' : undefined} />
      <button className="btn primary" type="submit" disabled={working || (!token.trim() && !st.tokenSet)}>
        {button}
      </button>
      <span className={st.tokenSet ? 'chip ok' : 'chip'}>{st.tokenSet ? 'Token gesetzt' : 'Token fehlt'}</span>
    </form>
  )

  return (
    <Row
      id="cloud"
      title="Cloud-Eingang"
      tip="Vom Handy oder einem anderen Rechner Bilder, Videos und Links ins Board schicken und das Board ansehen. Läuft in deinem eigenen Vercel-Konto, die Dateien liegen privat und nur bis BaxOS sie abholt. Die Teams arbeiten weiter auf diesem PC."
      state={chip}
      action={action}
      status={status}
    >
      {!st.configured ? (
        <>
          <ol className="cl-steps">
            {STEPS.map(([t, d], i) => (
              <li key={t}>
                <span className="cl-num" aria-hidden="true">
                  {i + 1}
                </span>
                <span>
                  <strong>{t}</strong>
                  <span className="muted">{d}</span>
                </span>
              </li>
            ))}
          </ol>
          {tokenField('Vercel-Token', st.tokenSet && !token.trim() ? 'Einrichten fortsetzen' : 'Einrichten')}
        </>
      ) : (
        <>
          <div className="secret">
            <span className="field-label">Adresse</span>
            <a className="path cl-url" href={st.url} target="_blank" rel="noreferrer">
              {st.url}
            </a>
          </div>
          <div className="secret">
            <span className="field-label">Handy koppeln</span>
            <button className="btn" onClick={link ? () => setLink('') : showLink}>
              {link ? 'QR-Code ausblenden' : 'QR-Code zeigen'}
            </button>
            <button className="btn" onClick={copy}>
              Link kopieren
            </button>
          </div>
          {link && (
            <div className="cl-pair">
              <QrCode text={link} />
              <p className="muted">Mit der Handy-Kamera scannen und die Seite zum Home-Bildschirm hinzufügen. Unter Android erscheint BaxOS dann beim Teilen. Auf dem iPhone in der Seite vom Home-Bildschirm den kopierten Link ins Koppelfeld einfügen.</p>
            </div>
          )}
          <dl className="cl-facts">
            <dt>Zuletzt abgeglichen</dt>
            <dd>{cloudTime(st.lastSync)}</dd>
            <dt>Board hochgeladen</dt>
            <dd>{cloudTime(st.boardAt)}</dd>
            <dt>Neu im Eingang</dt>
            <dd>{st.newInInbox}</dd>
          </dl>
          {st.rejected.length > 0 && (
            <p className="error-text" role="status">
              Nicht übernommen: {st.rejected.join(' ')}
            </p>
          )}
          {st.tokenSet ? (
            <div className="secret">
              <span className="field-label">Vercel</span>
              <button className="btn" disabled={working} onClick={() => void window.bax.cloudRedeploy().then(done('Neu ausgerollt.'))}>
                Neu ausrollen
              </button>
              {confirm === 'rotate' ? (
                <>
                  <span className="conn-hint">Alte Geräte müssen danach neu koppeln.</span>
                  <button
                    className="btn danger"
                    disabled={working}
                    onClick={() => {
                      setConfirm(null)
                      void window.bax.cloudRotate().then(done('Neuer Schlüssel gilt. Geräte neu koppeln.'))
                    }}
                  >
                    Schlüssel erneuern
                  </button>
                  <button className="btn" onClick={() => setConfirm(null)}>
                    Abbrechen
                  </button>
                </>
              ) : (
                <button className="btn" disabled={working} onClick={() => setConfirm('rotate')}>
                  Schlüssel erneuern
                </button>
              )}
            </div>
          ) : (
            tokenField('Vercel-Token', 'Speichern und ausrollen')
          )}
          <div className="secret">
            <span className="field-label">Trennen</span>
            {confirm === 'disconnect' ? (
              <>
                <span className="conn-hint">
                  {st.tokenSet
                    ? 'Leert den Board-Auszug in der Cloud, sperrt gekoppelte Geräte aus (neuer Schlüssel bei Vercel, neu ausrollen) und vergisst Adresse, Schlüssel und Token hier. Das Projekt bei Vercel bleibt, du kannst es dort löschen.'
                    : 'Leert den Board-Auszug in der Cloud und vergisst Adresse und Schlüssel hier. Ohne Vercel-Token: Gekoppelte Geräte haben weiter Zugriff, bis du das Projekt bei Vercel löschst.'}
                </span>
                <button
                  className="btn danger"
                  disabled={working}
                  onClick={() => {
                    setConfirm(null)
                    setMsg(null)
                    void window.bax.cloudDisconnect().then((note) => {
                      setMsg(note ? { text: `Getrennt. ${note}`, error: true } : { text: 'Getrennt. Gekoppelte Geräte kommen nicht mehr hinein.', error: false })
                      setLink('')
                      load()
                    })
                  }}
                >
                  Trennen
                </button>
                <button className="btn" onClick={() => setConfirm(null)}>
                  Abbrechen
                </button>
              </>
            ) : (
              <button className="btn" disabled={working} onClick={() => setConfirm('disconnect')}>
                Trennen
              </button>
            )}
          </div>
          <Disclosure className="guide" summary="So funktioniert es">
            <ol>
              <li>
                <strong>Sammeln</strong>
                <span>Auf dem Handy beliebig viele Fotos und Videos auf einmal, Kamera oder Link wählen, auf Wunsch Kategorie und Notiz für alle, Senden. Bilder bis 50 MB, Videos bis 2 GB. Die Seite lädt drei gleichzeitig hoch und versucht Abgebrochenes von selbst neu.</span>
              </li>
              <li>
                <strong>Abholen</strong>
                <span>BaxOS merkt Neues von selbst (fragt alle 20 Sekunden einen kleinen Marker ab), holt es in den Eingang und löscht es danach in der Cloud. Dazu einmal pro Stunde ein voller Abgleich.</span>
              </li>
              <li>
                <strong>Ansehen</strong>
                <span>Die Seite zeigt das Board mit kleinen Vorschaubildern, ohne Originale und ohne Archiv. Nur lesen.</span>
              </li>
            </ol>
          </Disclosure>
        </>
      )}
    </Row>
  )
}

/** Im Board: was aus der Cloud kam und wann zuletzt abgeglichen wurde. Im Kopf (compact) dazu „Jetzt abgleichen“ für den Notfall. */
export function CloudNote({ compact = false }: { compact?: boolean }): React.JSX.Element | null {
  const [st, load] = useCloud()
  if (!st?.configured) return null
  const now = (): void => void window.bax.cloudSyncNow().then(load)
  // Kopf des Referenz-Boards: Lampe mit Stand des Abgleichs und ein kleiner Knopf.
  if (compact)
    return (
      <span className="bo-sync-wrap">
        <span className={st.lastError ? 'bo-sync error' : 'bo-sync'} role="status" title={st.lastError || undefined}>
          <span className="bo-sync-dot" aria-hidden="true" />
          {st.syncing ? 'Gleicht ab' : st.lastError ? 'Abgleich gestört' : `Handy abgeglichen ${cloudTime(st.lastSync)}`}
        </span>
        <button type="button" className="btn compact" disabled={st.syncing} onClick={now}>
          <IconRefresh size={14} strokeWidth={1.75} aria-hidden="true" />
          Jetzt abgleichen
        </button>
      </span>
    )
  return (
    <p className="bo-hint muted cl-note" role="status">
      <span>
        Eingang: {st.newInInbox === 1 ? 'eine Karte' : st.newInInbox} neu aus der Cloud · zuletzt abgeglichen {cloudTime(st.lastSync)}
      </span>
      {st.lastError && <span className="error-text">{st.lastError}</span>}
      {st.outdated ? <span>{OUTDATED}</span> : st.stale && !st.working && <span>{st.tokenSet ? STALE : STALE_NO_TOKEN}</span>}
      {/* „Jetzt abgleichen“ steht im Kopf des Boards (compact), hier nicht noch einmal. */}
    </p>
  )
}

/** Text der kurzen Meldung: „Eine neue Referenz vom Handy“, „2 neue Referenzen vom Handy“. */
export const arrivedText = (n: number): string => (n === 1 ? 'Eine neue Referenz vom Handy' : `${n} neue Referenzen vom Handy`)

/**
 * Kurze, unaufdringliche Meldung unten rechts, wenn neue Karten vom Handy angekommen sind. Verschwindet nach
 * 8 Sekunden von selbst; „Ansehen“ öffnet den Eingang. Was schon vor dem Öffnen da war, wird nicht gemeldet.
 */
export function CloudArrivals({ onOpen }: { onOpen: () => void }): React.JSX.Element | null {
  const [st] = useCloud()
  const seen = useRef<string | null>(null)
  const [show, setShow] = useState<{ count: number; at: string } | null>(null)
  useEffect(() => {
    if (!st) return
    const at = st.arrived?.at ?? ''
    if (seen.current === null) {
      seen.current = at
      return
    }
    if (at && at !== seen.current && st.arrived) {
      seen.current = at
      setShow(st.arrived)
    }
  }, [st])
  useEffect(() => {
    if (!show) return
    const t = setTimeout(() => setShow(null), 8000)
    return () => clearTimeout(t)
  }, [show])
  if (!show) return null
  return (
    <div className="cl-toast" role="status">
      <span className="cl-toast-dot" aria-hidden="true" />
      <span>{arrivedText(show.count)}</span>
      <button
        type="button"
        className="btn compact"
        onClick={() => {
          setShow(null)
          onOpen()
        }}
      >
        Ansehen
      </button>
      <IconButtonX onClick={() => setShow(null)} />
    </div>
  )
}

function IconButtonX({ onClick }: { onClick: () => void }): React.JSX.Element {
  return (
    <button type="button" className="cl-toast-x" aria-label="Meldung schließen" onClick={onClick}>
      <IconCross size={14} strokeWidth={1.75} aria-hidden="true" />
    </button>
  )
}

const THUMB_EDGE = 480
const THUMB_BYTES = 400 * 1024

/** Verkleinert ein Bild auf höchstens 480 px Kantenlänge als JPEG. Null, wenn es sich nicht lesen lässt. */
export async function makeThumb(data: Uint8Array): Promise<ArrayBuffer | null> {
  try {
    const bmp = await createImageBitmap(new Blob([data as BlobPart]))
    const scale = Math.min(1, THUMB_EDGE / Math.max(bmp.width, bmp.height))
    const w = Math.max(1, Math.round(bmp.width * scale))
    const h = Math.max(1, Math.round(bmp.height * scale))
    const canvas = new OffscreenCanvas(w, h)
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.drawImage(bmp, 0, 0, w, h)
    bmp.close()
    for (const quality of [0.8, 0.6, 0.4]) {
      const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality })
      if (blob.size <= THUMB_BYTES) return await blob.arrayBuffer()
    }
    return null
  } catch {
    return null
  }
}

/** Unsichtbar: erzeugt fehlende Vorschaubilder, sobald die Cloud welche braucht. */
export function CloudThumbs(): null {
  const running = useRef(false)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null
    const work = async (): Promise<void> => {
      if (running.current) return
      running.current = true
      try {
        for (let round = 0; round < 10; round++) {
          const jobs = await window.bax.cloudThumbJobs()
          if (!jobs.length) break
          for (const asset of jobs) {
            const src = await window.bax.cloudThumbSource(asset)
            await window.bax.cloudThumbPut(asset, src ? await makeThumb(src) : null)
          }
        }
      } finally {
        running.current = false
      }
    }
    const soon = (): void => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => void work(), 1500)
    }
    soon()
    // Neue Karten im Board brauchen ihr Vorschaubild schon vor dem nächsten Hochladen.
    const off = window.bax.onCloudChanged(soon)
    const offBoard = window.bax.onBoardChanged(() => soon())
    return () => {
      off()
      offBoard()
      if (timer) clearTimeout(timer)
    }
  }, [])
  return null
}
