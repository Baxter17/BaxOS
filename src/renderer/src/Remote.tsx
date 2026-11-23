import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Cloud, Copy, Laptop } from 'lucide-react'
import type { Task } from '../../shared/types'
import type { RemoteStatus } from '../../shared/remoteTypes'
import { Menu, Tip } from './ui'
import './remote.css'

/*
 * Cloud-Coding (Teil 3) in der Oberfläche: Umschalter „Lokal | Cloud“ im Eingabefeld des Coding-Chats,
 * Stand einer Cloud-Aufgabe im Verlauf und die Zeile „Cloud-Server“ unter Verbindungen.
 */

export type Where = 'lokal' | 'cloud'

const KEY = 'baxos.where'
/** Wahl je Chat, überlebt einen Neustart des Fensters. */
export function loadWhere(chatId: string | undefined): Where {
  if (!chatId) return 'lokal'
  try {
    const all = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, Where>
    return all[chatId] === 'cloud' ? 'cloud' : 'lokal'
  } catch {
    return 'lokal'
  }
}
export function saveWhere(chatId: string | undefined, where: Where): void {
  if (!chatId) return
  try {
    const all = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, Where>
    if (where === 'cloud') all[chatId] = 'cloud'
    else delete all[chatId]
    localStorage.setItem(KEY, JSON.stringify(all))
  } catch {
    // ohne Speicher gilt die Wahl nur bis zum Neuladen
  }
}

/** Ist der Cloud-Server eingerichtet? Hört auf Änderungen. */
export function useRemoteReady(): boolean {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const load = (): void => void window.bax.remoteStatus().then((s) => setReady(s.ready))
    load()
    return window.bax.onRemoteChanged(load)
  }, [])
  return ready
}

/** Umschalter im Eingabefeld. Nur aktiv mit eingerichtetem Server und Projekt. */
export function WhereChip({ value, onChange, project, open, onToggle, onClose, triggerRef }: { value: Where; onChange: (w: Where) => void; project?: string; open: boolean; onToggle: () => void; onClose: (restore: boolean) => void; triggerRef: (el: HTMLButtonElement | null) => void }): React.JSX.Element | null {
  const ready = useRemoteReady()
  const usable = ready && !!project
  // Ohne Server oder Projekt gilt immer „Lokal“, auch wenn früher „Cloud“ gewählt war.
  const where: Where = usable ? value : 'lokal'
  const why = !ready ? 'Cloud-Server unter Verbindungen einrichten' : !project ? 'Nur mit verbundenem Projekt' : where === 'cloud' ? 'Läuft auf deinem Server, auch wenn der PC aus ist' : 'Läuft auf diesem PC'
  const Icon = where === 'cloud' ? Cloud : Laptop
  return (
    <div className="chip-wrap">
      <Tip text={why}>
        <button ref={triggerRef} type="button" className={where === 'cloud' ? 'chip-btn on' : 'chip-btn'} aria-haspopup="menu" aria-expanded={open} aria-label={`Ausführung ${where === 'cloud' ? 'Cloud' : 'Lokal'}`} aria-disabled={!usable} onClick={() => usable && onToggle()}>
          <Icon size={16} strokeWidth={1.5} aria-hidden="true" />
          {where === 'cloud' ? 'Cloud' : 'Lokal'}
        </button>
      </Tip>
      {open && usable && (
        <Menu
          label="Wo die Aufgabe läuft"
          className="up wide"
          items={[
            { id: 'lokal', label: 'Lokal', icon: Laptop, hint: 'dieser PC', checked: where === 'lokal' },
            { id: 'cloud', label: 'Cloud', icon: Cloud, hint: 'dein Server', checked: where === 'cloud' }
          ]}
          onClose={onClose}
          onSelect={(id) => {
            onChange(id === 'cloud' ? 'cloud' : 'lokal')
            onClose(true)
          }}
        />
      )}
    </div>
  )
}

const clock = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' })
const usd = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'USD' })

/** Stand einer Cloud-Aufgabe im Verlauf: läuft seit, letzte Zeilen, Abbrechen. */
export function CloudLine({ task }: { task: Task }): React.JSX.Element | null {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (task.status !== 'cloud' || !task.remote) return null
  const r = task.remote
  const since = r.since ? clock.format(new Date(r.since)) : ''
  return (
    <div className="tl live cloud-line" role="status">
      <span className="tl-icon" aria-hidden="true">
        <Cloud size={16} strokeWidth={1.5} />
      </span>
      <span className="tl-body">
        <span className="tl-title">In der Cloud{(r.jobs ?? 1) > 1 ? ', Nachbesserung' : ''}</span>
        <span className="tl-meta">
          {since ? `seit ${since}` : 'gestartet'}
          {r.costUsd ? ` · bisher ${usd.format(r.costUsd)}` : ''} · BaxOS holt das Ergebnis ab
        </span>
        {r.lines && r.lines.length > 0 && (
          <ul className="cloud-lines" aria-label="Letzte Zeilen vom Server">
            {r.lines.map((l, i) => (
              <li key={i} className="ellipsis" title={l}>
                {l}
              </li>
            ))}
          </ul>
        )}
        {r.error && <span className="error-text">Abgleich: {r.error}</span>}
        {error && (
          <span className="error-text" role="alert">
            {error}
          </span>
        )}
        <span className="cloud-actions">
          <button type="button" className="btn compact" onClick={() => void window.bax.remotePoll()}>
            Jetzt abgleichen
          </button>
          <button
            type="button"
            className="btn ghost compact"
            disabled={busy}
            onClick={() => {
              setBusy(true)
              void window.bax
                .remoteCancel(task.id)
                .then((e) => setError(e))
                .finally(() => setBusy(false))
            }}
          >
            Abbrechen
          </button>
        </span>
      </span>
    </div>
  )
}

/** Kopierbarer Befehl. */
function Cmd({ text, label }: { text: string; label: string }): React.JSX.Element {
  const [done, setDone] = useState(false)
  return (
    <div className="cloud-cmd">
      <code className="cmd-line grow">{text}</code>
      <Tip text={done ? 'Kopiert' : 'Kopieren'}>
        <button
          type="button"
          className="icon-btn"
          aria-label={`${label} kopieren`}
          onClick={() =>
            void navigator.clipboard.writeText(text).then(() => {
              setDone(true)
              setTimeout(() => setDone(false), 1500)
            })
          }
        >
          <Copy size={16} strokeWidth={1.5} aria-hidden="true" />
        </button>
      </Tip>
    </div>
  )
}

type RowProps = { id: string; title: string; tip?: ReactNode; state?: ReactNode; action?: ReactNode; status?: ReactNode; children?: ReactNode }

/** Verbindungen → Cloud-Server: Schritte, doctor, Probelauf, Trennen. Row ist die Zeile aus Connections.tsx. */
export function CloudServerRow({ Row }: { Row: (p: RowProps) => React.JSX.Element }): React.JSX.Element {
  const [s, setS] = useState<RemoteStatus | null>(null)
  const [target, setTarget] = useState('')
  const [token, setToken] = useState('')
  const [ghToken, setGhToken] = useState('')
  const [msg, setMsg] = useState('')
  const load = useCallback(() => void window.bax.remoteStatus().then(setS), [])
  useEffect(() => {
    load()
    return window.bax.onRemoteChanged(load)
  }, [load])
  const run = (job: () => Promise<string>): void => {
    setMsg('')
    void job().then((err) => {
      setMsg(err)
      load()
    })
  }
  const d = s?.doctor
  const chip = !s ? null : s.ready ? <span className="chip ok">bereit</span> : s.target ? <span className="chip state-wartet">nicht eingerichtet</span> : <span className="chip">aus</span>
  const key = s?.publicKey ?? ''
  return (
    <Row
      id="cloud-server"
      title="Cloud-Server"
      tip="Coding-Aufgaben laufen auf deinem eigenen Server weiter, auch wenn der PC aus ist. Das Ergebnis ist ein Branch, den BaxOS abholt, hier prüft und wie gewohnt mit deiner Freigabe pusht. Auf dem Server liegt nur dein Claude-Token, kein GitHub-Token."
      state={chip}
      status={
        (s?.working || msg) && (
          <>
            {s?.working && (
              <p className="muted notice" role="status">
                <span className="dot live" aria-hidden="true" />
                {s.working}
              </p>
            )}
            {msg && (
              <p className="error-text" role="alert">
                {msg}
              </p>
            )}
          </>
        )
      }
    >
      {s && (
        <ol className="steps-guide cloud-steps">
          <li>
            <span className="num cloud-num">1</span>
            <div className="grow">
              <strong>Benutzer baxos anlegen</strong> (als root auf dem Server, ohne sudo-Rechte für baxos):
              <Cmd label="Befehl" text="adduser --disabled-password --gecos '' baxos" />
              <p className="cloud-warn">Alles, was auf dem Server als root läuft (etwa ein anderer Agent mit sudo), kann Dateien von baxos lesen, auch das Claude-Token. Gib baxos kein sudo.</p>
            </div>
          </li>
          <li>
            <span className="num cloud-num">2</span>
            <div className="grow">
              <strong>Node 20 oder neuer und git</strong> installieren (als root):
              <Cmd label="Befehl" text="curl -fsSL https://deb.nodesource.com/setup_22.x | bash - && apt-get install -y nodejs git" />
            </div>
          </li>
          <li>
            <span className="num cloud-num">3</span>
            <div className="grow">
              <strong>Ziel eintragen</strong>
              <form
                className="secret"
                onSubmit={(e) => {
                  e.preventDefault()
                  if (target.trim()) run(() => window.bax.remoteSetTarget(target).then((err) => (err || setTarget(''), err)))
                }}
              >
                <label htmlFor="remote-target">Ziel</label>
                <input id="remote-target" autoComplete="off" spellCheck={false} placeholder={s.targetLabel ?? 'baxos@dein-server.de'} value={target} onChange={(e) => setTarget(e.target.value)} />
                <button className="btn" type="submit" disabled={!target.trim()}>
                  Speichern
                </button>
                <span className={s.target ? 'chip ok' : 'chip'}>{s.target ? s.targetLabel : 'fehlt'}</span>
              </form>
            </div>
          </li>
          <li>
            <span className="num cloud-num">4</span>
            <div className="grow">
              <strong>Schlüssel eintragen.</strong> BaxOS hat einen eigenen Schlüssel. Trag ihn beim Benutzer baxos ein (als root):
              {key ? (
                <Cmd label="Befehl" text={`mkdir -p /home/baxos/.ssh && echo '${key}' >> /home/baxos/.ssh/authorized_keys && chown -R baxos:baxos /home/baxos/.ssh && chmod 700 /home/baxos/.ssh && chmod 600 /home/baxos/.ssh/authorized_keys`} />
              ) : (
                <div>
                  <button type="button" className="btn" onClick={() => run(() => window.bax.remoteKey().then((r) => (r.startsWith('ssh-') ? '' : r)))}>
                    Schlüssel erzeugen
                  </button>
                </div>
              )}
            </div>
          </li>
          <li>
            <span className="num cloud-num">5</span>
            <div className="grow">
              <strong>Claude-Token</strong> für den Server. Im Terminal auf diesem PC ausführen und das Token hier einfügen:
              <Cmd label="Befehl" text={s.tokenCommand} />
              <form
                className="secret"
                onSubmit={(e) => {
                  e.preventDefault()
                  if (token.trim()) run(() => window.bax.remoteSetToken(token).then((err) => (err || setToken(''), err)))
                }}
              >
                <label htmlFor="remote-token">Token</label>
                <input id="remote-token" type="password" autoComplete="off" spellCheck={false} placeholder={s.token ? '••••••••' : undefined} value={token} onChange={(e) => setToken(e.target.value)} />
                <button className="btn" type="submit" disabled={!token.trim()}>
                  Speichern
                </button>
                <span className={s.token ? 'chip ok' : 'chip'}>{s.token ? 'gesetzt' : 'fehlt'}</span>
              </form>
              <p className="muted cloud-hint">Optional: Mit einem GitHub-Token (nur Inhalte lesen und schreiben, nur dieses Repo) pusht der Server den Arbeits-Branch selbst, wenn das Projekt Pushen ohne Klick erlaubt. Pull Request und Zusammenführen bleiben auf diesem PC.</p>
              <form
                className="secret"
                onSubmit={(e) => {
                  e.preventDefault()
                  if (ghToken.trim()) run(() => window.bax.remoteSetGithubToken(ghToken).then((err) => (err || setGhToken(''), err)))
                }}
              >
                <label htmlFor="remote-gh-token">GitHub-Token</label>
                <input id="remote-gh-token" type="password" autoComplete="off" spellCheck={false} placeholder={s.githubToken ? '••••••••' : 'optional'} value={ghToken} onChange={(e) => setGhToken(e.target.value)} />
                <button className="btn" type="submit" disabled={!ghToken.trim()}>
                  Speichern
                </button>
                {s.githubToken && (
                  <button className="btn" type="button" onClick={() => run(() => window.bax.remoteSetGithubToken(''))}>
                    Entfernen
                  </button>
                )}
                <span className={s.githubToken ? 'chip ok' : 'chip'}>{s.githubToken ? 'gesetzt' : 'ohne'}</span>
              </form>
            </div>
          </li>
          <li>
            <span className="num cloud-num">6</span>
            <div className="grow">
              <strong>Einrichten.</strong> BaxOS prüft Node, lädt den Runner hoch, installiert das Agent-SDK und überträgt das Token.
              <div className="cloud-actions">
                <button type="button" className="btn primary" disabled={!s.target || !!s.working} onClick={() => run(() => window.bax.remoteSetup())}>
                  {s.ready ? 'Runner aktualisieren' : 'Einrichten'}
                </button>
                <button type="button" className="btn" disabled={!s.target || !!s.working} onClick={() => run(() => window.bax.remoteDoctor())}>
                  Prüfen
                </button>
                <button type="button" className="btn" disabled={!s.ready || !!s.working} onClick={() => run(() => window.bax.remoteProbe())}>
                  Probelauf
                </button>
                {(s.target || key) && (
                  <button type="button" className="btn ghost" disabled={!!s.working} onClick={() => run(() => window.bax.remoteDisconnect())}>
                    Trennen
                  </button>
                )}
              </div>
            </div>
          </li>
        </ol>
      )}
      {d && (
        <ul className="rows cloud-doctor" aria-label="Prüfung des Servers">
          <Check ok={d.nodeOk} text={`Node ${d.node}`} />
          <Check ok={d.gitOk} text={d.git || 'git fehlt'} />
          <Check ok={d.diskOk} text={`${Math.round(d.freeMb / 1024)} GB frei`} />
          <Check ok={d.sdkOk} text={d.sdk ? `Agent-SDK ${d.sdk}` : 'Agent-SDK fehlt'} />
          <Check ok={d.token} text={d.token ? 'Claude-Token vorhanden' : 'Claude-Token fehlt'} />
          {s?.githubToken && <Check ok={!!d.githubToken} text={d.githubToken ? 'GitHub-Token auf dem Server' : 'GitHub-Token fehlt auf dem Server'} />}
          <Check ok={!d.root} text={d.root ? 'läuft als root' : `Benutzer ${d.user}`} />
        </ul>
      )}
      {s?.message && !msg && <p className="muted">{s.message}</p>}
      {s?.probe && (
        <p className={s.probe.state === 'fehler' ? 'error-text' : 'muted'} role="status">
          Probelauf: {s.probe.state === 'gestartet' ? 'läuft …' : s.probe.state === 'fertig' ? `fertig${s.probe.costUsd !== undefined ? `, ${usd.format(s.probe.costUsd)}` : ''}. ${s.probe.text ?? ''}` : `${s.probe.state}. ${s.probe.text ?? ''}`}
        </p>
      )}
    </Row>
  )
}

function Check({ ok, text }: { ok: boolean; text: string }): React.JSX.Element {
  return (
    <li className="cloud-check">
      <span className="dot" aria-hidden="true" style={{ background: ok ? 'var(--ok)' : 'var(--warn)' }} />
      <span>{text}</span>
    </li>
  )
}
