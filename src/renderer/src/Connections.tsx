import { useCallback, useEffect, useState } from 'react'
import { IMAGE_PROVIDERS, TEAMS, type AccountInfo, type ConnectorInfo, type ImageProviderId, type ImageStatus, type ProjectInfo, type TeamId } from '../../shared/types'
import { PageHeader } from './ui'

export function Connections(): React.JSX.Element {
  const [list, setList] = useState<ConnectorInfo[] | null>(null)
  const [img, setImg] = useState<ImageStatus | null>(null)
  const [accounts, setAccounts] = useState<AccountInfo[] | null>(null)
  const load = useCallback(() => {
    void window.bax.connectors().then(setList)
    void window.bax.imageStatus().then(setImg)
    void window.bax.accounts().then(setAccounts)
  }, [])
  const githubToken = !!list?.find((c) => c.id === 'github')?.secrets.find((x) => x.name === 'GITHUB_TOKEN')?.set
  useEffect(() => {
    load()
    return window.bax.onImagesChanged(load)
  }, [load])

  return (
    <>
      <PageHeader crumb="Werkzeuge / Verbindungen" title="Verbindungen" />
      <div className="scroll">
        {!list && (
          <p className="muted" role="status">
            Lädt
          </p>
        )}
        {img && !img.secureStorage && (
          <p className="panel empty-card notice" role="alert">
            <span className="dot" aria-hidden="true" style={{ background: 'var(--warn)' }} />
            Auf diesem Rechner ist keine sichere Ablage verfügbar. Zugangsdaten lassen sich deshalb nicht speichern.
          </p>
        )}
        {list && <GitHub tokenSet={githubToken} onChange={load} />}
        {accounts && <Accounts accounts={accounts} onChange={load} />}
        {img && <ImageSettings img={img} onChange={load} />}
        {list?.map((c) => (
          <Connector key={c.id} c={c} onChange={load} />
        ))}
        <p className="muted">Zugangsdaten werden verschlüsselt im Schlüsselbund deines Systems abgelegt und nie wieder angezeigt. Lesende Aktionen laufen direkt, alles andere fragt im Master nach.</p>
      </div>
    </>
  )
}

function Secret({ name, label, set, onChange }: { name: string; label: string; set: boolean; onChange: () => void }): React.JSX.Element {
  const [value, setValue] = useState('')
  const [msg, setMsg] = useState('')
  const [failed, setFailed] = useState(false)
  const store = (v: string): void =>
    void window.bax.setSecret(name, v).then((err) => {
      setMsg(err || (v ? 'Gespeichert' : 'Entfernt'))
      setFailed(!!err)
      if (!err) setValue('')
      onChange()
    })
  const id = `secret-${name}`
  return (
    <form
      className="secret"
      onSubmit={(e) => {
        e.preventDefault()
        if (value.trim()) store(value)
      }}
    >
      <label htmlFor={id}>{label}</label>
      <input id={id} type={/URL/.test(name) ? 'text' : 'password'} autoComplete="off" spellCheck={false} placeholder={set ? 'gespeichert, neuer Wert ersetzt ihn' : 'noch nicht gesetzt'} value={value} onChange={(e) => setValue(e.target.value)} />
      <button className="btn" type="submit" disabled={!value.trim()}>
        Speichern
      </button>
      {set && (
        <button className="btn" type="button" onClick={() => store('')}>
          Entfernen
        </button>
      )}
      <span className={set ? 'chip ok' : 'chip'}>{set ? 'gesetzt' : 'fehlt'}</span>
      {msg && (
        <span className={failed ? 'error-text full' : 'muted'} role={failed ? 'alert' : 'status'}>
          {msg}
        </span>
      )}
    </form>
  )
}

function Connector({ c, onChange }: { c: ConnectorInfo; onChange: () => void }): React.JSX.Element {
  const update = (patch: Parameters<typeof window.bax.updateConnector>[1]): void => void window.bax.updateConnector(c.id, patch).then(onChange)
  const teams = c.teams === 'alle' ? TEAMS.map((t) => t.id) : c.teams
  const toggleTeam = (id: TeamId): void => {
    const next = teams.includes(id) ? teams.filter((t) => t !== id) : [...teams, id]
    update({ teams: next.length === TEAMS.length ? 'alle' : next })
  }
  const state = !c.enabled ? 'aus' : c.ready ? 'aktiv' : 'Zugangsdaten fehlen'
  return (
    <article className="panel card">
      <div className="conn-head">
        <h2 className="grow">{c.label}</h2>
        <span className={c.enabled && c.ready ? 'chip ok' : c.enabled ? 'chip state-wartet' : 'chip'}>{state}</span>
        <button className="switch" role="switch" aria-checked={c.enabled} aria-label={c.label} title={c.enabled ? 'Ausschalten' : 'Einschalten'} onClick={() => update({ enabled: !c.enabled })} />
      </div>
      <p className="card-text">{c.hint}</p>
      {c.secrets.map((s) => (
        <Secret key={s.name} {...s} onChange={onChange} />
      ))}
      <div className="team-checks" role="group" aria-label={`Teams für ${c.label}`}>
        <span className="field-label">Teams</span>
        {TEAMS.map((t) => (
          <button key={t.id} className="pill" aria-pressed={teams.includes(t.id)} onClick={() => toggleTeam(t.id)}>
            {t.name}
          </button>
        ))}
      </div>
    </article>
  )
}

/** Team-Auswahl als Schalter-Pillen, wie bei den Verbindungen. */
function TeamPills({ label, teams, onToggle }: { label: string; teams: TeamId[]; onToggle: (id: TeamId) => void }): React.JSX.Element {
  return (
    <div className="team-checks" role="group" aria-label={label}>
      <span className="field-label">Teams</span>
      {TEAMS.map((t) => (
        <button key={t.id} className="pill" aria-pressed={teams.includes(t.id)} onClick={() => onToggle(t.id)}>
          {t.name}
        </button>
      ))}
    </div>
  )
}

const toggled = (teams: TeamId[], id: TeamId): TeamId[] => (teams.includes(id) ? teams.filter((t) => t !== id) : [...teams, id])

function GitHub({ tokenSet, onChange }: { tokenSet: boolean; onChange: () => void }): React.JSX.Element {
  const [projects, setProjects] = useState<ProjectInfo[] | null>(null)
  const [repo, setRepo] = useState('')
  const [working, setWorking] = useState('')
  const [error, setError] = useState('')
  const load = useCallback(() => void window.bax.projects().then(setProjects), [])
  useEffect(load, [load])
  const run = (label: string, job: () => Promise<string>): void => {
    setWorking(label)
    setError('')
    void job()
      .then(
        (err) => {
          setError(err)
          if (!err) setRepo('')
        },
        () => setError('Das hat nicht geklappt. Versuch es noch einmal.')
      )
      .finally(() => {
        setWorking('')
        load()
      })
  }
  const valid = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo.trim())
  return (
    <article className="panel card" aria-labelledby="gh-title">
      <div className="conn-head">
        <h2 className="grow" id="gh-title">
          GitHub
        </h2>
        <span className={projects?.length ? 'chip ok' : 'chip'}>{projects?.length ? `${projects.length} ${projects.length === 1 ? 'Projekt' : 'Projekte'}` : 'kein Projekt'}</span>
      </div>
      <p className="card-text">Verbinde ein Repo, damit das Coding-Team im Code arbeitet. Es arbeitet auf einem eigenen Branch und committet dort. Pushen und Pull Requests löst du selbst aus.</p>
      <Secret
        name="GITHUB_TOKEN"
        label="Token"
        set={tokenSet}
        onChange={() => {
          onChange()
          load()
        }}
      />
      <form
        className="secret"
        onSubmit={(e) => {
          e.preventDefault()
          if (valid && !working) run('Repo wird geklont', () => window.bax.connectRepo(repo.trim()))
        }}
      >
        <label htmlFor="gh-repo">Repo</label>
        <input id="gh-repo" autoComplete="off" spellCheck={false} placeholder="owner/name" value={repo} onChange={(e) => setRepo(e.target.value)} />
        <button className="btn" type="submit" disabled={!valid || !!working}>
          Repo verbinden
        </button>
        <button className="btn" type="button" disabled={!!working} onClick={() => run('Ordner wird geprüft', () => window.bax.connectFolder())}>
          Lokalen Ordner verbinden
        </button>
      </form>
      {working && (
        <p className="muted notice" role="status">
          <span className="dot live" aria-hidden="true" />
          {working}
        </p>
      )}
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      {!tokenSet && <p className="muted">Ohne Token klappen nur öffentliche Repos und lokale Ordner mit eigener Anmeldung. Pull Requests brauchen das Token.</p>}
      {projects && projects.length > 0 && (
        <ul className="rows" aria-label="Verbundene Projekte">
          {projects.map((p) => (
            <ProjectRow key={p.id} p={p} onChange={load} />
          ))}
        </ul>
      )}
    </article>
  )
}

function ProjectRow({ p, onChange }: { p: ProjectInfo; onChange: () => void }): React.JSX.Element {
  const state = !p.exists ? 'Ordner fehlt' : p.error ? 'nicht lesbar' : p.clean ? 'sauber' : `${p.dirty} ${p.dirty === 1 ? 'Änderung' : 'Änderungen'} offen`
  const chip = !p.exists || p.error ? 'chip state-fehler' : p.clean ? 'chip ok' : 'chip state-wartet'
  return (
    <li className="row-item">
      <div className="conn-head">
        <h3 className="grow">
          {p.name}
          {p.repo && <span className="muted"> · {p.repo}</span>}
        </h3>
        <span className={chip}>{state}</span>
        <button className="btn ghost" onClick={() => void window.bax.removeProject(p.id).then(onChange)} title="Trennt das Projekt von BaxOS. Auf der Platte bleibt alles">
          Trennen
        </button>
      </div>
      <div className="path">
        {p.path}
        {p.branch && ` · ${p.branch}`}
        {p.defaultBranch && p.branch !== p.defaultBranch && ` · Standard ${p.defaultBranch}`}
      </div>
      {p.error && <p className="error-text">{p.error}</p>}
      <TeamPills label={`Teams für ${p.name}`} teams={p.teams} onToggle={(id) => void window.bax.updateProject(p.id, { teams: toggled(p.teams, id) }).then(onChange)} />
      {p.shadowed.length > 0 && <p className="muted">Für {p.shadowed.map((t) => TEAMS.find((x) => x.id === t)?.name).join(' und ')} gilt ein anderes Projekt weiter oben. Je Team arbeitet nur das erste.</p>}
      {p.teams.length === 0 && <p className="muted">Kein Team zugeordnet. Das Projekt ruht.</p>}
    </li>
  )
}

function Accounts({ accounts, onChange }: { accounts: AccountInfo[]; onChange: () => void }): React.JSX.Element {
  const chrome = accounts[0]?.chrome ?? false
  return (
    <article className="panel card" aria-labelledby="acc-title">
      <div className="conn-head">
        <h2 className="grow" id="acc-title">
          Konten
        </h2>
        <span className={chrome ? 'chip ok' : 'chip state-wartet'}>{chrome ? 'Chrome an' : 'Chrome aus'}</span>
      </div>
      <p className="card-text">Die Teams bedienen diese Konten über die Chrome-Erweiterung in deinem angemeldeten Browser. BaxOS speichert dafür keine Passwörter. Vor jedem Veröffentlichen, Senden, Löschen oder Kaufen fragen sie dich im Master.</p>
      {!chrome && (
        <p className="notice" role="note">
          <span className="dot" aria-hidden="true" style={{ background: 'var(--warn)' }} />
          Die Chrome-Erweiterung ist aus. Solange sie aus ist, wirken diese Konten nicht. Du schaltest sie weiter unten an.
        </p>
      )}
      <ul className="rows" aria-label="Konten">
        {accounts.map((a) => (
          <AccountRow key={a.id} a={a} onChange={onChange} />
        ))}
      </ul>
    </article>
  )
}

function AccountRow({ a, onChange }: { a: AccountInfo; onChange: () => void }): React.JSX.Element {
  const [handle, setHandle] = useState(a.handle)
  useEffect(() => setHandle(a.handle), [a.handle])
  const update = (patch: Parameters<typeof window.bax.updateAccount>[1]): void => void window.bax.updateAccount(a.id, patch).then(onChange)
  const state = !a.enabled ? 'aus' : !a.chrome ? 'wirkt nicht' : a.teams.length ? 'aktiv' : 'kein Team'
  const id = `acc-${a.id}`
  return (
    <li className="row-item">
      <div className="conn-head">
        <h3 className="grow">{a.label}</h3>
        <span className={a.enabled && a.chrome && a.teams.length ? 'chip ok' : a.enabled ? 'chip state-wartet' : 'chip'}>{state}</span>
        <button className="switch" role="switch" aria-checked={a.enabled} aria-label={a.label} title={a.enabled ? 'Ausschalten' : 'Einschalten'} onClick={() => update({ enabled: !a.enabled })} />
      </div>
      <div className="secret">
        <label htmlFor={id}>{a.id === 'chatgpt' || a.id === 'gemini' ? 'Adresse' : 'Profilname'}</label>
        <input id={id} autoComplete="off" spellCheck={false} placeholder={a.id === 'chatgpt' ? 'chatgpt.com' : a.id === 'gemini' ? 'gemini.google.com' : a.id === 'youtube' ? '@kanal' : '@profil'} value={handle} onChange={(e) => setHandle(e.target.value)} onBlur={() => handle !== a.handle && update({ handle })} />
      </div>
      <TeamPills label={`Teams für ${a.label}`} teams={a.teams} onToggle={(t) => update({ teams: toggled(a.teams, t) })} />
    </li>
  )
}

function ImageSettings({ img, onChange }: { img: ImageStatus; onChange: () => void }): React.JSX.Element {
  const [limit, setLimit] = useState(String(img.dailyLimit))
  const set = (patch: Parameters<typeof window.bax.setImageSettings>[0]): void => void window.bax.setImageSettings(patch).then(onChange)
  return (
    <article className="panel card">
      <div className="conn-head">
        <h2 className="grow">Bildgenerierung</h2>
        <span className="muted">
          heute <span className="mono">{img.usedToday}</span> von <span className="mono">{img.dailyLimit}</span>
        </span>
      </div>
      <div className="segment self-start wrap" role="group" aria-label="Anbieter">
        {(Object.keys(IMAGE_PROVIDERS) as ImageProviderId[]).map((id) => {
          const blocker = id === 'chatgpt-browser' || id === 'gemini-browser' ? img.browser[id] : ''
          return (
            <button key={id} aria-pressed={img.provider === id} disabled={!!blocker && img.provider !== id} title={blocker || undefined} onClick={() => set({ provider: id })}>
              {IMAGE_PROVIDERS[id]}
            </button>
          )
        })}
      </div>
      {img.provider === 'chatgpt' && (
        <>
          <p className="card-text">Nutzt dein ChatGPT-Abo über die Codex-CLI von OpenAI, ohne Kosten pro Bild, aber mit dem Bildkontingent des Abos. Führe einmalig im Terminal „codex login“ mit deinem ChatGPT-Konto aus.</p>
          <div className="secret">
            <span className="field-label">Codex-CLI</span>
            <span className={img.codexInstalled ? 'chip ok' : 'chip state-wartet'}>{img.codexInstalled ? 'gefunden' : 'nicht gefunden'}</span>
          </div>
        </>
      )}
      {img.provider === 'openai' && (
        <>
          <p className="card-text">Nutzt die Bild-API von OpenAI (Modell {img.openaiModel}) mit eigenem Schlüssel. Abrechnung pro Bild über dein OpenAI-Konto.</p>
          <Secret name="OPENAI_API_KEY" label="API-Schlüssel" set={img.openaiKey} onChange={onChange} />
        </>
      )}
      {img.provider === 'gemini' && (
        <>
          <p className="card-text">Nutzt die Gemini-API von Google (Modell {img.geminiModel}) mit eigenem Schlüssel aus dem Google AI Studio. Abrechnung pro Bild über dein Google-Konto.</p>
          <Secret name="GEMINI_API_KEY" label="API-Schlüssel" set={img.geminiKey} onChange={onChange} />
        </>
      )}
      {(img.provider === 'chatgpt-browser' || img.provider === 'gemini-browser') && (
        <p className="card-text">
          Das Design-Team öffnet {img.provider === 'chatgpt-browser' ? 'ChatGPT' : 'Gemini'} in deinem angemeldeten Chrome, erzeugt dort die Bilder und legt sie im Board ab. Das läuft über dein Abo, dauert aber länger.
          {img.browser[img.provider] ? ` ${img.browser[img.provider]}` : ''}
        </p>
      )}
      {(['chatgpt-browser', 'gemini-browser'] as const).map((id) =>
        img.browser[id] && img.provider !== id ? (
          <p key={id} className="muted">
            {IMAGE_PROVIDERS[id]}: {img.browser[id].replace(' Das schaltest du unter Verbindungen an.', '')} Du schaltest das oben unter Konten und unten bei der Chrome-Erweiterung an.
          </p>
        ) : null
      )}
      <div className="secret">
        <label htmlFor="img-limit">Tageslimit</label>
        <input id="img-limit" className="num" type="number" min={1} max={500} value={limit} onChange={(e) => setLimit(e.target.value)} onBlur={() => Number(limit) > 0 && set({ dailyLimit: Number(limit) })} />
        <span className="muted">Bilder pro Tag</span>
      </div>
      <div className="secret">
        <span className="field-label" id="img-agents">
          Teams
        </span>
        <button className="switch" role="switch" aria-checked={img.agentsMayGenerate} aria-labelledby="img-agents img-agents-text" onClick={() => set({ agentsMayGenerate: !img.agentsMayGenerate })} />
        <span className="muted" id="img-agents-text">
          dürfen selbst Bilder erzeugen
        </span>
      </div>
    </article>
  )
}
