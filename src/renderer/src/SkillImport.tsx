import { useEffect, useRef, useState } from 'react'
import { TEAMS, type SkillInfo, type TeamId } from '../../shared/types'
import type { SkillImportItem, SkillImportLoad, SkillImportPreview, SkillImportResult } from '../../shared/skillImportTypes'
import { Markdown } from './Markdown'
import { Disclosure, fmt, InfoTip, Select, teamName } from './ui'
import { IconDocZip, IconDocument, IconFolderBranch, IconHistory, IconInfo, IconMinus, IconTick, IconWarning } from './icons'

/*
 * Skills importieren: ZIP, SKILL.md oder GitHub-Repo. Erst die Vorschau mit allem, was hereinkäme,
 * dann wählst du aus und ordnest Teams zu. Nichts gilt, bevor du „Übernehmen“ drückst.
 */

type Choice = Record<string, { on: boolean; team: TeamId }>

const TEAM_OPTIONS = TEAMS.map((t) => ({ value: t.id, label: t.name, lead: <span className="dot" aria-hidden="true" style={{ background: `var(${t.colorVar})` }} /> }))

const size = (n: number): string => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1).replace('.', ',')} MB` : `${fmt.format(Math.max(1, Math.round(n / 1024)))} KB`)
const parentOf = (p: string): string => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '')
const nextVersion = (v: string): string => {
  const [a, b] = v.split('.').map(Number)
  return `${a}.${(b || 0) + 1}.0`
}

/** Erste Wahl: jeder gültige Skill an, bei gleichem Namen nur der erste. */
function initialChoice(p: SkillImportPreview, team: TeamId): Choice {
  const seen = new Set<string>()
  const c: Choice = {}
  for (const it of p.items) {
    const on = !it.invalid && !seen.has(it.slug)
    if (on) seen.add(it.slug)
    c[it.id] = { on, team }
  }
  return c
}

export function SkillImport({ skills, onDone }: { skills: SkillInfo[] | null; onDone: () => void }): React.JSX.Element {
  const [team, setTeam] = useState<TeamId>('coding')
  const [repo, setRepo] = useState('')
  const [busy, setBusy] = useState<'' | 'zip' | 'datei' | 'github' | 'drop' | 'install'>('')
  const [error, setError] = useState('')
  const [preview, setPreview] = useState<SkillImportPreview | null>(null)
  const [choice, setChoice] = useState<Choice>({})
  const [filter, setFilter] = useState('')
  const [result, setResult] = useState<SkillImportResult | null>(null)
  const [drag, setDrag] = useState(false)
  const previewId = useRef<string | null>(null)
  const mounted = useRef(true)
  // Beim Verlassen der Seite die Vorschau im Main-Prozess freigeben.
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      if (previewId.current) void window.bax.skillImportCancel(previewId.current)
    }
  }, [])

  const take = (r: SkillImportLoad): void => {
    if (!r) return
    // Seite schon verlassen, während die Quelle lud: Vorschau gleich wieder freigeben.
    if (!mounted.current) {
      if (!('error' in r)) void window.bax.skillImportCancel(r.id)
      return
    }
    if ('error' in r) {
      setError(r.error)
      return
    }
    if (previewId.current) void window.bax.skillImportCancel(previewId.current)
    previewId.current = r.id
    setPreview(r)
    setChoice(initialChoice(r, team))
    setFilter('')
    setResult(null)
  }
  const run = (kind: typeof busy, job: () => Promise<SkillImportLoad>): void => {
    setBusy(kind)
    setError('')
    void job()
      .then(take)
      .catch(() => setError('Die Quelle konnte nicht gelesen werden.'))
      .finally(() => setBusy(''))
  }
  const reset = (): void => {
    if (previewId.current) void window.bax.skillImportCancel(previewId.current)
    previewId.current = null
    setPreview(null)
    setChoice({})
    setError('')
  }

  const items = preview?.items ?? []
  const picked = items.filter((it) => choice[it.id]?.on && !it.invalid)
  // Zwei gewählte Skills mit gleichem Namen im selben Team gehen nicht.
  const byKey = new Map<string, string[]>()
  for (const it of picked) {
    const k = `${choice[it.id].team}/${it.slug}`
    byKey.set(k, [...(byKey.get(k) ?? []), it.id])
  }
  const clash = new Set([...byKey.values()].filter((ids) => ids.length > 1).flat())
  const q = filter.trim().toLowerCase()
  const shown = q ? items.filter((it) => `${it.name} ${it.description} ${it.path}`.toLowerCase().includes(q)) : items
  // Gruppen nach Ordner der Quelle, etwa skills/ und plugins/x/skills/.
  const grouped = new Map<string, SkillImportItem[]>()
  for (const it of shown) grouped.set(parentOf(it.path), [...(grouped.get(parentOf(it.path)) ?? []), it])
  const groups = [...grouped.entries()]
  const pickedBytes = picked.reduce((a, it) => a + it.bytes, 0)

  const setOn = (ids: string[], on: boolean): void => setChoice((c) => Object.fromEntries(Object.entries(c).map(([id, v]) => [id, ids.includes(id) && !items.find((it) => it.id === id)?.invalid ? { ...v, on } : v])))
  const setTeamFor = (id: string, t: TeamId): void => setChoice((c) => ({ ...c, [id]: { ...c[id], team: t } }))
  const setTeamAll = (t: TeamId): void => {
    setTeam(t)
    setChoice((c) => Object.fromEntries(Object.entries(c).map(([id, v]) => [id, { ...v, team: t }])))
  }

  const install = (): void => {
    if (!preview) return
    setBusy('install')
    setError('')
    void window.bax
      .skillImportInstall(
        preview.id,
        picked.map((it) => ({ id: it.id, team: choice[it.id].team }))
      )
      .then((r) => {
        if ('error' in r) {
          setError(r.error)
          return
        }
        if (r.installed.length) {
          previewId.current = null
          setPreview(null)
          setResult(r)
          setRepo('')
          onDone()
        } else setError(r.errors.join(' ') || 'Es wurde nichts übernommen.')
      })
      .catch(() => setError('Das Übernehmen ist fehlgeschlagen.'))
      .finally(() => setBusy(''))
  }

  const onDrop = (e: React.DragEvent): void => {
    e.preventDefault()
    setDrag(false)
    const file = e.dataTransfer.files[0]
    if (file && !busy) run('drop', () => window.bax.skillImportFile(file))
  }

  return (
    <section id="sk-import" className="sk-sec" aria-labelledby="sk-import-h">
      <h2 id="sk-import-h" className="sk-h with-tip">
        Skills importieren
        <InfoTip label="Hinweis zum Import" text="Jede SKILL.md in der Quelle wird ein Skill, die Dateien in ihrem Ordner kommen mit. Befehle, Hooks und MCP-Server aus Plugins übernimmt BaxOS nicht. Skripte führt ein Team nur nach deiner Freigabe im Master aus." />
      </h2>
      <p className="sk-empty">Aus einer ZIP-Datei, einer SKILL.md oder einem GitHub-Repo. Du siehst vorher, was hereinkommt, und wählst aus.</p>

      {!preview && (
        <div
          className={`panel card si-source${drag ? ' drag' : ''}`}
          onDragOver={(e) => {
            if (!e.dataTransfer.types.includes('Files')) return
            e.preventDefault()
            setDrag(true)
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrag(false)
          }}
          onDrop={onDrop}
        >
          <form
            className="flow-run"
            onSubmit={(e) => {
              e.preventDefault()
              if (repo.trim()) run('github', () => window.bax.skillImportGithub(repo))
            }}
          >
            <IconFolderBranch size={16} strokeWidth={1.5} aria-hidden="true" className="si-lead" />
            <input className="grow" aria-label="GitHub-Repo" placeholder="GitHub: owner/repo oder Adresse, auch mit /tree/main/ordner" value={repo} onChange={(e) => setRepo(e.target.value)} disabled={!!busy} />
            <button className="btn" type="submit" disabled={!!busy || !repo.trim()}>
              {busy === 'github' ? 'Lädt Repo' : 'Repo laden'}
            </button>
          </form>
          <div className="flow-run">
            <button className="btn" onClick={() => run('zip', () => window.bax.skillImportPick('zip'))} disabled={!!busy}>
              <IconDocZip size={16} strokeWidth={1.5} aria-hidden="true" />
              {busy === 'zip' ? 'Liest ZIP' : 'ZIP wählen'}
            </button>
            <button className="btn" onClick={() => run('datei', () => window.bax.skillImportPick('datei'))} disabled={!!busy}>
              <IconDocument size={16} strokeWidth={1.5} aria-hidden="true" />
              {busy === 'datei' ? 'Liest Datei' : 'SKILL.md wählen'}
            </button>
            <span className="muted si-drop">{busy === 'drop' ? 'Liest Datei' : 'oder .zip und .md hierher ziehen'}</span>
          </div>
          {error && (
            <div className="error-text" role="alert">
              {error}
            </div>
          )}
          {result && <ImportResult r={result} />}
        </div>
      )}

      {preview && (
        <div className="panel card si-preview" aria-label="Vorschau des Imports">
          <div className="si-head">
            <div className="grow">
              <strong className="si-source-name">{preview.source}</strong>
              <div className="muted">
                {items.length === 1 ? '1 Skill gefunden' : `${fmt.format(items.length)} Skills gefunden`}
                {items.some((it) => it.invalid) && ` · ${items.filter((it) => it.invalid).length} nicht übernehmbar`}
              </div>
            </div>
            <Select label="Team für alle" value={team} onChange={(v) => setTeamAll(v as TeamId)} options={TEAM_OPTIONS} />
          </div>
          {preview.notes.map((n) => (
            <p key={n} className="si-note">
              <IconInfo size={16} strokeWidth={1.5} aria-hidden="true" />
              {n}
            </p>
          ))}

          {items.length > 1 && (
            <div className="si-tools">
              {items.length > 6 && <input className="grow" type="search" aria-label="Skills filtern" placeholder="Filtern nach Name, Beschreibung oder Ordner" value={filter} onChange={(e) => setFilter(e.target.value)} />}
              <button className="btn ghost compact" onClick={() => setOn(shown.map((it) => it.id), true)}>
                {q ? 'Gefundene wählen' : 'Alle wählen'}
              </button>
              <button className="btn ghost compact" onClick={() => setOn(shown.map((it) => it.id), false)}>
                {q ? 'Gefundene abwählen' : 'Keine'}
              </button>
              <span className="si-count num" role="status">
                {fmt.format(picked.length)} von {fmt.format(items.filter((it) => !it.invalid).length)} gewählt{picked.length ? ` · ${size(pickedBytes)}` : ''}
              </span>
            </div>
          )}

          <div className="si-list">
            {shown.length === 0 && <p className="sk-empty">Kein Skill passt zum Filter.</p>}
            {groups.map(([dir, list]) => {
              const valid = list.filter((it) => !it.invalid)
              const onCount = valid.filter((it) => choice[it.id]?.on).length
              return (
                <div key={dir || '.'} className="si-group" role="group" aria-label={dir || 'Oberste Ebene'}>
                  {groups.length > 1 && (
                    <div className="si-group-head">
                      <CheckBox checked={onCount > 0 && onCount === valid.length} mixed={onCount > 0 && onCount < valid.length} disabled={!valid.length} label={`Alle in ${dir || 'oberster Ebene'} wählen`} onChange={(on) => setOn(valid.map((it) => it.id), on)} />
                      <span className="code si-dir">{dir || 'Oberste Ebene'}</span>
                      <span className="muted num">
                        {onCount} von {valid.length}
                      </span>
                    </div>
                  )}
                  {list.map((it) => (
                    <ImportRow key={it.id} previewId={preview.id} item={it} on={!!choice[it.id]?.on} team={choice[it.id]?.team ?? team} clash={clash.has(it.id)} existing={skills?.find((s) => s.team === (choice[it.id]?.team ?? team) && s.slug === it.slug) ?? null} onToggle={(on) => setOn([it.id], on)} onTeam={(t) => setTeamFor(it.id, t)} />
                  ))}
                </div>
              )
            })}
          </div>

          {error && (
            <div className="error-text" role="alert">
              {error}
            </div>
          )}
          <div className="card-actions si-foot">
            <button className="btn primary" onClick={install} disabled={!!busy || picked.length === 0 || clash.size > 0}>
              {busy === 'install' ? 'Übernimmt' : picked.length === 1 ? '1 Skill übernehmen' : `${fmt.format(picked.length)} Skills übernehmen`}
            </button>
            <button className="btn ghost" onClick={reset} disabled={busy === 'install'}>
              Abbrechen
            </button>
            {clash.size > 0 && <span className="si-warn-text">Zwei gewählte Skills heißen gleich und gehen ins selbe Team. Wähl einen ab oder gib ihm ein anderes Team.</span>}
          </div>
        </div>
      )}
    </section>
  )
}

/** Kästchen mit sichtbarem Zustand (an, teilweise, aus). Die Bedeutung trägt das Symbol, nicht nur die Farbe. */
function CheckBox({ checked, mixed, disabled, label, onChange }: { checked: boolean; mixed?: boolean; disabled?: boolean; label: string; onChange: (on: boolean) => void }): React.JSX.Element {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = !!mixed
  }, [mixed])
  return (
    <label className={`si-check${checked ? ' on' : mixed ? ' mixed' : ''}${disabled ? ' off' : ''}`}>
      <input ref={ref} type="checkbox" checked={checked} disabled={disabled} aria-label={label} onChange={(e) => onChange(e.target.checked)} />
      <span aria-hidden="true">{checked ? <IconTick size={12} strokeWidth={2.5} /> : mixed ? <IconMinus size={12} strokeWidth={2.5} /> : null}</span>
    </label>
  )
}

function ImportRow({ previewId, item, on, team, clash, existing, onToggle, onTeam }: { previewId: string; item: SkillImportItem; on: boolean; team: TeamId; clash: boolean; existing: SkillInfo | null; onToggle: (on: boolean) => void; onTeam: (t: TeamId) => void }): React.JSX.Element {
  const [body, setBody] = useState<string | null>(null)
  const files = item.fileCount === 0 ? 'nur SKILL.md' : `SKILL.md und ${fmt.format(item.fileCount)} ${item.fileCount === 1 ? 'Datei' : 'Dateien'}`
  return (
    <div className={`si-row${on ? ' on' : ''}${item.invalid ? ' invalid' : ''}`}>
      <CheckBox checked={on} disabled={!!item.invalid} label={`„${item.name}“ übernehmen`} onChange={onToggle} />
      <div className="grow si-main">
        <div className="si-title">
          <strong>{item.name}</strong>
          {item.path && <span className="code si-path">{item.path}</span>}
        </div>
        {item.description && <div className="card-text">{item.description}</div>}
        <div className="muted si-meta num">
          {files} · {size(item.bytes)}
        </div>
        <ul className="si-notes">
          {item.invalid && (
            <li className="bad">
              <IconWarning size={16} strokeWidth={1.5} aria-hidden="true" />
              Nicht übernehmbar: {item.invalid}
            </li>
          )}
          {!item.invalid && existing && (
            <li>
              <IconHistory size={16} strokeWidth={1.5} aria-hidden="true" />
              Gibt es im Team {teamName(team)} schon (Version {existing.version}). Ist der Inhalt anders, wird es Version {nextVersion(existing.version)}: Die alte Anleitung bleibt abrufbar, Dateien mit gleichem Namen werden ersetzt.
            </li>
          )}
          {clash && (
            <li className="warn">
              <IconWarning size={16} strokeWidth={1.5} aria-hidden="true" />
              Ein anderer gewählter Skill heißt genauso und geht ins selbe Team.
            </li>
          )}
          {item.notes.map((n) => (
            <li key={n}>
              <IconInfo size={16} strokeWidth={1.5} aria-hidden="true" />
              {n}
            </li>
          ))}
        </ul>
        {!item.invalid && (
          <Disclosure
            small
            className="si-more"
            summary="Anleitung und Dateien ansehen"
            onToggle={(e) => {
              if ((e.currentTarget as HTMLDetailsElement).open && body === null) void window.bax.skillImportBody(previewId, item.id).then(setBody)
            }}
          >
            <div className="skill-body">{body === null ? <p className="muted">Lädt</p> : <Markdown text={body} />}</div>
            {item.fileCount > 0 && (
              <ul className="si-files code" aria-label="Dateien des Skills">
                {item.files.map((f) => (
                  <li key={f}>{f}</li>
                ))}
                {item.fileCount > item.files.length && <li className="muted">und {fmt.format(item.fileCount - item.files.length)} weitere</li>}
              </ul>
            )}
          </Disclosure>
        )}
      </div>
      <Select compact label={`Team für „${item.name}“`} value={team} onChange={(v) => onTeam(v as TeamId)} options={TEAM_OPTIONS} disabled={!!item.invalid} />
    </div>
  )
}

function ImportResult({ r }: { r: SkillImportResult }): React.JSX.Element {
  return (
    <div className="si-result" role="status">
      <strong>{r.installed.length === 1 ? '1 Skill übernommen' : `${fmt.format(r.installed.length)} Skills übernommen`}</strong>
      <ul>
        {r.installed.map((x) => (
          <li key={`${x.team}/${x.slug}`}>
            <IconTick size={16} strokeWidth={1.5} aria-hidden="true" />
            <span className="grow">
              {x.name} im Team {teamName(x.team)}
              <span className="muted">
                {' '}
                · {x.unchanged ? 'unverändert' : x.updated ? `neue Version ${x.version}` : 'neu'}
                {x.files ? ` · ${fmt.format(x.files)} ${x.files === 1 ? 'Datei' : 'Dateien'}` : ''}
              </span>
            </span>
          </li>
        ))}
      </ul>
      {r.errors.map((e) => (
        <p key={e} className="error-text">
          {e}
        </p>
      ))}
    </div>
  )
}
