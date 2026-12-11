import { useCallback, useEffect, useState } from 'react'
import { TEAMS, type MerksatzInfo, type SkillInfo, type Suggestion, type TeamId, type Workflow } from '../../shared/types'
import type { ProjektEintrag, ProjektWissen } from '../../shared/projektwissenTypes'
import { lineDiff, outcomeText } from '../../shared/diff'
import { placeholderLabel } from '../../shared/placeholders'
import { Markdown, stripFrontmatter } from './Markdown'
import { AutoTextarea, Disclosure, InfoTip, niceDate, PageHeader, Select, Switch, TeamTile, teamName as nameOf } from './ui'
import { rateLevel } from './accent'
import { SkillImport } from './SkillImport'
import './skills.css'
import { IconBook, IconBot, IconFolderBranch, IconHistory, IconMinus, IconSquareSlash, IconTick, IconWarning } from './icons'

const teamName = (id: string): string => (id === 'lernen' ? 'Lernmaterial' : nameOf(id))

export function SkillsScreen({ onOpenTeam }: { onOpenTeam: (team: TeamId) => void }): React.JSX.Element {
  const [skills, setSkills] = useState<SkillInfo[] | null>(null)
  const [flows, setFlows] = useState<Workflow[] | null>(null)
  const [sugs, setSugs] = useState<Suggestion[] | null>(null)
  const [removed, setRemoved] = useState('')
  // PROJEKTWISSEN: was in .claude der verbundenen Projekte liegt (nur lesen, Standard umschaltbar).
  const [wissen, setWissen] = useState<ProjektWissen[]>([])
  const load = useCallback(() => {
    void window.bax.skills().then(setSkills)
    void window.bax.workflows().then(setFlows)
    void window.bax.suggestions().then(setSugs)
    void window.bax.projektWissen().then(setWissen)
  }, [])
  useEffect(() => {
    load()
    const off = window.bax.onLibraryChanged(load)
    const offWissen = window.bax.onProjektWissenChanged(load)
    return () => {
      off()
      offWissen()
    }
  }, [load])

  const open = sugs?.filter((s) => s.status === 'offen') ?? []
  const loading = (
    <p className="muted" role="status">
      Lädt
    </p>
  )
  // Skills je Team, in der Reihenfolge der Teams; Lernmaterial und Unbekanntes am Ende.
  const groups = [...TEAMS.map((t) => t.id as string), ...new Set((skills ?? []).map((x) => x.team).filter((t) => !TEAMS.some((x) => x.id === t)))]
    .map((team) => ({ team, list: (skills ?? []).filter((x) => x.team === team) }))
    .filter((g) => g.list.length > 0)
  return (
    <>
      <PageHeader crumb="Werkzeuge / Skills und Lernen" title="Skills und Lernen" />
      <div className="scroll sk-page">
        <nav className="sk-jump" aria-label="Abschnitte">
          <a href="#sk-wait">
            Wartet auf dich{open.length > 0 && <span className="count">{open.length}</span>}
          </a>
          <a href="#sk-teams">Skills je Team</a>
          <a href="#sk-import">Importieren</a>
          <a href="#sk-flows">Workflows</a>
          <a href="#sk-merk">Merksätze</a>
          <a href="#sk-learn">Lernen</a>
        </nav>

        {/* Offene Vorschläge stehen oben und sind der eine Schimmer-Block der Seite. */}
        <section id="sk-wait" className="sk-sec" aria-labelledby="sk-wait-h">
          <h2 id="sk-wait-h" className="sk-h">
            Wartet auf dich
            {open.length > 0 && <span className="count">{open.length}</span>}
          </h2>
          {!sugs && loading}
          {sugs && open.length === 0 && <p className="sk-empty">Keine offenen Vorschläge. Neue und geänderte Skills erscheinen hier, bevor sie gelten.</p>}
          {open.length > 0 && (
            <ul className="sk-sugs">
              {open.map((x) => (
                <li key={x.id}>
                  <SuggestionRow s={x} onDone={load} />
                </li>
              ))}
            </ul>
          )}
        </section>

        <section id="sk-teams" className="sk-sec" aria-labelledby="sk-teams-h">
          <h2 id="sk-teams-h" className="sk-h">
            Skills je Team
            {skills && skills.length > 0 && <span className="count quiet">{skills.length}</span>}
          </h2>
          {!skills && loading}
          {skills?.length === 0 && <p className="sk-empty">Noch keine Skills. Sie entstehen, wenn du ein Team darum bittest.</p>}
          {removed && (
            <p className="sk-removed" role="status">
              {removed}
            </p>
          )}
          {wissen
            .filter((w) => w.skills.length + w.commands.length + w.agents.length > 0)
            .map((w) => (
              <ProjektGruppe key={w.projectId} w={w} />
            ))}
          {groups.map((g) => (
            <Disclosure
              key={g.team}
              className="panel sk-team"
              summary={
                <>
                  {TEAMS.some((t) => t.id === g.team) ? <TeamTile team={g.team as TeamId} size="s" /> : null}
                  <span>{teamName(g.team)}</span>
                  <span className="count quiet">{g.list.length}</span>
                </>
              }
            >
              <div className="sk-team-body">
                {g.list.map((x) => (
                  <SkillRow key={`${x.team}/${x.slug}`} skill={x} onDone={load} onRemoved={setRemoved} />
                ))}
              </div>
            </Disclosure>
          ))}
        </section>

        <SkillImport skills={skills} onDone={load} />

        <section id="sk-flows" className="sk-sec" aria-labelledby="sk-flows-h">
          <h2 id="sk-flows-h" className="sk-h">
            Workflows
            {flows && flows.length > 0 && <span className="count quiet">{flows.length}</span>}
          </h2>
          {!flows && loading}
          {flows?.length === 0 && <p className="sk-empty">Noch keine Workflows. Du speicherst sie im Chat nach einer freigegebenen Aufgabe.</p>}
          {flows && flows.length > 0 && (
            <div className="panel card">
              {flows.map((w) => (
                <FlowRow key={w.id} flow={w} onOpenTeam={onOpenTeam} />
              ))}
            </div>
          )}
        </section>

        <Merksaetze />

        <Learn />
      </div>
    </>
  )
}

const count = (k: number, one: string, many: string): string => `${k} ${k === 1 ? `Zeile ${one}` : `Zeilen ${many}`}`

/** Unterschied zweier Fassungen. Neu und entfallen sind mit Zeichen und Text markiert, nicht nur über Farbe. */
function Diff({ before, after }: { before: string; after: string }): React.JSX.Element {
  const lines = lineDiff(stripFrontmatter(before).trim(), stripFrontmatter(after).trim())
  const added = lines.filter((l) => l.op === '+').length
  const removed = lines.filter((l) => l.op === '-').length
  return (
    <div className="diff-wrap">
      <div className="muted diff-sum">
        {before.trim() ? `${count(added, 'neu', 'neu')}, ${count(removed, 'entfällt', 'entfallen')}` : 'Ganz neuer Skill'}
      </div>
      <ol className="diff" aria-label="Unterschied zur aktuellen Fassung">
        {lines.map((l, i) => (
          <li key={i} className={`diff-line diff-${l.op === '+' ? 'add' : l.op === '-' ? 'del' : 'same'}`}>
            <span className="diff-sign" aria-hidden="true">
              {l.op === '+' ? '+' : l.op === '-' ? '−' : ''}
            </span>
            {l.op !== '=' && <span className="sr-only">{l.op === '+' ? 'Neu: ' : 'Entfällt: '}</span>}
            <span className="diff-text">{l.text || ' '}</span>
          </li>
        ))}
      </ol>
    </div>
  )
}

function SuggestionRow({ s, onDone }: { s: Suggestion; onDone: () => void }): React.JSX.Element {
  const own = s.fromTeam === s.toTeam
  const [before, setBefore] = useState<string | null>(null)
  const [after, setAfter] = useState<string | null>(s.payload?.body ?? null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (s.kind === 'skill-update' && s.payload?.slug) void window.bax.skillBody(s.toTeam, s.payload.slug).then(setBefore)
    else if (s.kind === 'skill-neu') setBefore('')
    else if (s.kind === 'skill') {
      const [from, slug] = s.ref.split('/')
      void window.bax.skillBody(from as TeamId, slug).then(setAfter)
      void window.bax.skillBody(s.toTeam, slug).then(setBefore)
    }
  }, [s])
  const decide = (accept: boolean): void => {
    setBusy(true)
    void window.bax.decideSuggestion(s.id, accept).finally(() => {
      setBusy(false)
      onDone()
    })
  }
  const hasDiff = (s.kind === 'skill-update' || s.kind === 'skill') && before !== null && after !== null
  return (
    <article className="sk-sug" aria-label={`Vorschlag: ${s.title}`}>
      <div className="sk-sug-head">
        <span className="sk-sug-team">
          {TEAMS.some((t) => t.id === s.toTeam) && <TeamTile team={s.toTeam} size="s" />}
          {own ? `Für ${teamName(s.toTeam)}` : `${teamName(s.fromTeam)} an ${teamName(s.toTeam)}`}
        </span>
        <span className="sk-sug-kind">{s.kind === 'skill-update' ? 'Änderung' : s.kind === 'notiz' ? 'Notiz' : s.kind === 'merksatz' ? 'Merksatz' : 'Neuer Skill'}</span>
      </div>
      <h3 className="sk-sug-title">{s.title}</h3>
      {s.why && <p className="sk-sug-why">{s.why}</p>}
      {(hasDiff || (s.kind === 'skill-neu' && after !== null)) && (
        <Disclosure small className="sk-sug-more" summary={hasDiff && before?.trim() ? 'Änderung ansehen' : 'Anleitung ansehen'}>
          {s.kind === 'skill-update' && before !== null && after !== null && <Diff before={before} after={after} />}
          {s.kind === 'skill' && before !== null && after !== null && (before.trim() ? <Diff before={before} after={after} /> : <div className="skill-body"><Markdown text={stripFrontmatter(after)} /></div>)}
          {s.kind === 'skill-neu' && after !== null && (
            <div className="skill-body">
              <Markdown text={stripFrontmatter(after)} />
            </div>
          )}
        </Disclosure>
      )}
      <div className="sk-sug-actions">
        <button className="btn primary" disabled={busy} onClick={() => decide(true)}>
          Übernehmen
        </button>
        <button className="btn ghost" disabled={busy} onClick={() => decide(false)}>
          {s.kind === 'skill' && !own ? 'Nicht für dieses Team' : 'Verwerfen'}
        </button>
      </div>
    </article>
  )
}

const RATE_ICON = { gut: IconTick, mittel: IconMinus, schwach: IconWarning } as const

/** Erfolgsquote als Schlüsselwert: Marke mit Symbol, Wort und Zahl, nie nur Farbe. */
function Rate({ o }: { o: { runs: number; passed: number } | undefined }): React.JSX.Element | null {
  const r = rateLevel(o)
  if (!r) return null
  const Icon = RATE_ICON[r.level]
  return (
    <span className={`rate ${r.level}`}>
      <Icon size={12} strokeWidth={2} aria-hidden="true" />
      {r.level}
      <span className="num">{r.share} %</span>
    </span>
  )
}

function SkillRow({ skill, onDone, onRemoved }: { skill: SkillInfo; onDone: () => void; onRemoved: (text: string) => void }): React.JSX.Element {
  const [shown, setShown] = useState<string | null>(null)
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    setBody('')
    if (shown) void window.bax.skillBody(skill.team, skill.slug, shown).then(setBody)
  }, [shown, skill])
  const current = skill.outcomes?.[skill.version]
  const reg = skill.regression
  const rollback = (version: string): void => {
    setBusy(true)
    void window.bax.skillRollback(skill.team, skill.slug, version).finally(() => {
      setBusy(false)
      setShown(null)
      onDone()
    })
  }
  const remove = (): void => {
    setBusy(true)
    setError('')
    void window.bax
      .skillRemove(skill.team, skill.slug)
      .then((e) => {
        if (e) return setError(e)
        onRemoved(`„${skill.name}“ ist aus ${teamName(skill.team)} entfernt.`)
        onDone()
      })
      .finally(() => setBusy(false))
  }
  const older = [...skill.versions].reverse().filter((v) => v !== skill.version)
  return (
    <div className="row col">
      <div className="row-head">
        <div className="grow">
          <div className="inline">
            <strong>{skill.name}</strong>
            <span className="chip">{teamName(skill.team)}</span>
          </div>
          <div className="card-text">{skill.description}</div>
          {/* PROJEKTWISSEN: Standard-Skills gelten bei jeder Aufgabe des Teams ohne /name. */}
          <div className="skill-standard">
            <Switch checked={!!skill.standard} onChange={(v) => void window.bax.setStandardSkill({ team: skill.team, slug: skill.slug }, v)}>
              Standard für dieses Team
            </Switch>
          </div>
          <div className="muted skill-rate">
            <Rate o={current} />
            {outcomeText(current)}
            {skill.versions.length > 1 && current?.runs ? ' seit der letzten Änderung' : ''}
          </div>
        </div>
        <button className="btn ghost compact" aria-expanded={shown === skill.version} onClick={() => setShown(shown === skill.version ? null : skill.version)}>
          <IconBook size={16} strokeWidth={1.5} aria-hidden="true" />
          {shown === skill.version ? 'Anleitung ausblenden' : 'Anleitung ansehen'}
        </button>
      </div>
      {reg && (
        <div className="skill-warn" role="status">
          <IconWarning size={16} strokeWidth={1.5} aria-hidden="true" />
          <div className="grow">
            <strong>Seit der letzten Änderung besteht dieser Skill seltener.</strong>
            <div className="muted">
              Jetzt {reg.current.passed} von {reg.current.runs} Aufgaben, vorher {reg.before.passed} von {reg.before.runs}.
            </div>
          </div>
          <button className="btn" disabled={busy} onClick={() => rollback(reg.previous)}>
            <IconHistory size={16} strokeWidth={1.5} aria-hidden="true" />
            Vorherige Version zurückholen
          </button>
        </div>
      )}
      {shown && (
        <>
          {shown !== skill.version && <div className="muted">Ältere Fassung, Version {shown}</div>}
          <div className="skill-body">{body ? <Markdown text={stripFrontmatter(body)} /> : <p className="muted">Lädt</p>}</div>
          {shown !== skill.version && (
            <div className="card-actions">
              <button className="btn" disabled={busy} onClick={() => rollback(shown)}>
                Diese Fassung zurückholen
              </button>
              <button className="btn ghost" onClick={() => setShown(null)}>
                Schließen
              </button>
            </div>
          )}
        </>
      )}
      <Disclosure small className="skill-details" summary="Details">
        <div className="skill-meta">
          <span className="muted grow">
            Version {skill.version}
            {skill.updated ? ` · geändert am ${niceDate(skill.updated)}` : ''}
            {skill.derivedFrom ? ` · übernommen von ${skill.derivedFrom}` : ''}
          </span>
          {skill.removable && !confirm && (
            <button className="btn ghost compact" onClick={() => setConfirm(true)}>
              Aus Team entfernen
            </button>
          )}
        </div>
        {older.length > 0 && (
          <ul className="skill-versions">
            {older.map((v) => (
              <li key={v}>
                <span className="grow">
                  Version {v} · {outcomeText(skill.outcomes?.[v])}
                </span>
                <button className="btn ghost compact" aria-label={`Version ${v} ansehen`} onClick={() => setShown(v)}>
                  Ansehen
                </button>
              </li>
            ))}
          </ul>
        )}
      </Disclosure>
      {confirm && (
        <div className="skill-remove" role="group" aria-label={`${skill.name} entfernen`}>
          <div className="grow">
            <strong>
              „{skill.name}“ aus {teamName(skill.team)} entfernen?
            </strong>
            <div className="muted">Das Team benutzt den Skill ab der nächsten Aufgabe nicht mehr. Skills anderer Teams bleiben, auch gleichnamige. Der Ordner liegt danach im Papierkorb deines Rechners.</div>
            {error && (
              <div className="error-text" role="alert">
                {error}
              </div>
            )}
          </div>
          <button className="btn danger" disabled={busy} onClick={remove}>
            Entfernen
          </button>
          <button
            className="btn ghost"
            disabled={busy}
            onClick={() => {
              setConfirm(false)
              setError('')
            }}
          >
            Behalten
          </button>
        </div>
      )}
    </div>
  )
}

/**
 * PROJEKTWISSEN: Skills, Befehle und Agenten aus .claude eines Projekts. Nur lesen: BaxOS ändert die Dateien nie.
 * Skills lassen sich als Standard für das Projekt markieren, dann gelten sie bei jeder Aufgabe darin.
 */
function ProjektGruppe({ w }: { w: ProjektWissen }): React.JSX.Element {
  const total = w.skills.length + w.commands.length + w.agents.length
  return (
    <Disclosure
      className="panel sk-team sk-projekt"
      summary={
        <>
          <span className="sk-projekt-tile" aria-hidden="true">
            <IconFolderBranch size={16} strokeWidth={1.5} />
          </span>
          <span>Aus dem Projekt {w.name}</span>
          <span className="count quiet">{total}</span>
        </>
      }
    >
      <div className="sk-team-body">
        <p className="sk-projekt-note muted">
          Aus {w.path}/.claude, nur zum Lesen. Mit /name im Chat wird ein Skill für die Aufgabe verbindlich, das Team ruft ihn dann selbst auf.
        </p>
        {w.skills.map((s) => (
          <ProjektZeile key={`s-${s.name}`} e={s} kind="Skill" projectId={w.projectId} />
        ))}
        {w.commands.length > 0 && <h3 className="sk-projekt-h">Befehle</h3>}
        {w.commands.map((c) => (
          <ProjektZeile key={`c-${c.name}`} e={c} kind="Befehl" />
        ))}
        {w.agents.length > 0 && <h3 className="sk-projekt-h">Agenten</h3>}
        {w.agents.map((a) => (
          <ProjektZeile key={`a-${a.name}`} e={a} kind="Agent" />
        ))}
      </div>
    </Disclosure>
  )
}

const KIND_ICON = { Skill: IconSquareSlash, Befehl: IconSquareSlash, Agent: IconBot } as const

function ProjektZeile({ e, kind, projectId }: { e: ProjektEintrag; kind: 'Skill' | 'Befehl' | 'Agent'; projectId?: string }): React.JSX.Element {
  const Icon = KIND_ICON[kind]
  return (
    <div className="row col">
      <div className="row-head">
        <div className="grow">
          <div className="inline">
            <Icon size={16} strokeWidth={1.5} aria-hidden="true" className="sk-projekt-icon" />
            <strong>{e.name}</strong>
            <span className="chip">{kind === 'Agent' ? 'Agent' : e.hidden ? 'nur für den Agenten' : `/${e.name}`}</span>
          </div>
          {e.description && <div className="card-text">{e.description}</div>}
          {kind === 'Skill' && projectId && (
            <div className="skill-standard">
              <Switch checked={!!e.standard} onChange={(v) => void window.bax.setStandardSkill({ projectId, name: e.name }, v)}>
                Standard für dieses Projekt
              </Switch>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

function FlowRow({ flow, onOpenTeam }: { flow: Workflow; onOpenTeam: (team: TeamId) => void }): React.JSX.Element {
  const [team, setTeam] = useState<TeamId>(flow.team)
  const fields = flow.platzhalter ?? []
  const [values, setValues] = useState<Record<string, string>>({})
  const [msg, setMsg] = useState('')
  const [running, setRunning] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const input = fields.length ? values : (values.eingabe ?? '')
  return (
    <div className="row col">
      <div className="row-head">
        <div className="grow">
          <strong>{flow.name}</strong>
          <div className="muted">
            Entstanden im {teamName(flow.team)}-Team · {flow.runs} {flow.runs === 1 ? 'Lauf' : 'Läufe'} · {outcomeText(flow.outcome, { one: 'Lauf', many: 'Läufen', none: 'Noch kein Lauf geprüft' })}
          </div>
        </div>
        {confirm ? (
          <div className="card-actions">
            <button className="btn danger" onClick={() => void window.bax.removeWorkflow(flow.id)}>
              Endgültig löschen
            </button>
            <button className="btn" onClick={() => setConfirm(false)}>
              Behalten
            </button>
          </div>
        ) : (
          <button className="btn" onClick={() => setConfirm(true)}>
            Löschen
          </button>
        )}
      </div>
      <form
        className="flow-run"
        onSubmit={(e) => {
          e.preventDefault()
          setRunning(true)
          setMsg('')
          void window.bax
            .runWorkflow(flow.id, team, input)
            .then((err) => (err ? setMsg(err) : onOpenTeam(team)))
            .finally(() => setRunning(false))
        }}
      >
        <Select label="Team" value={team} onChange={(v) => setTeam(v as TeamId)} options={TEAMS.map((t) => ({ value: t.id, label: t.name, lead: <span className="dot" aria-hidden="true" style={{ background: `var(${t.colorVar})` }} /> }))} />
        {(fields.length ? fields : ['eingabe']).map((f) => (
          <input
            key={f}
            className="grow"
            aria-label={fields.length ? placeholderLabel(f) : 'Eingabe für diesen Lauf'}
            placeholder={fields.length ? placeholderLabel(f) : 'Thema'}
            value={values[f] ?? ''}
            onChange={(e) => setValues({ ...values, [f]: e.target.value })}
          />
        ))}
        <button className="btn" type="submit" disabled={running}>
          {running ? 'Startet' : 'Starten'}
        </button>
      </form>
      {msg && (
        <div className="error-text" role="alert">
          {msg}
        </div>
      )}
    </div>
  )
}

/** MERKSÄTZE: „Stichwort → Regel“ je Team. Entstehen aus Wünschen von Thomas, hier ändern oder löschen. */
function Merksaetze(): React.JSX.Element {
  const [list, setList] = useState<MerksatzInfo[] | null>(null)
  const [edit, setEdit] = useState<{ id: string; stichwort: string; regel: string } | null>(null)
  const load = useCallback(() => void window.bax.merksaetze().then(setList), [])
  useEffect(() => {
    load()
    return window.bax.onLibraryChanged(load)
  }, [load])
  const save = (): void => {
    if (!edit) return
    void window.bax.merksatzAendern(edit.id, { stichwort: edit.stichwort, regel: edit.regel }).then((r) => {
      if (r) setEdit(null)
      load()
    })
  }
  return (
    <section id="sk-merk" className="sk-sec" aria-labelledby="sk-merk-h">
      <h2 id="sk-merk-h" className="sk-h with-tip">
        Merksätze
        {list && list.length > 0 && <span className="count">{list.length}</span>}
        <InfoTip label="Hinweis zu Merksätzen" text="Was du einem Team einmal sagst („beim Adventskalender-Reel steht Türchen X im Outro“), merkt es sich als Stichwort und Regel. Bei jeder passenden Aufgabe gilt die Regel wieder, bis du sie hier änderst oder löschst." />
      </h2>
      {!list && <p className="muted" role="status">Lädt</p>}
      {list && list.length === 0 && <p className="sk-empty">Noch keine Merksätze. Sie entstehen, wenn du einem Team sagst, wie etwas künftig sein soll.</p>}
      {list && list.length > 0 && (
        <ul className="sk-sugs">
          {list.map((m) => (
            <li key={m.id}>
              <article className="sk-sug" aria-label={`Merksatz: ${m.stichwort}`}>
                <div className="sk-sug-head">
                  <span className="sk-sug-team">
                    {TEAMS.some((t) => t.id === m.team) && <TeamTile team={m.team as TeamId} size="s" />}
                    {m.team === 'alle' ? 'Alle Teams' : teamName(m.team)}
                  </span>
                  <span className="sk-sug-kind">{niceDate(m.at)}</span>
                </div>
                {edit?.id === m.id ? (
                  <>
                    <input aria-label="Stichwort" value={edit.stichwort} maxLength={60} onChange={(e) => setEdit({ ...edit, stichwort: e.target.value })} />
                    <AutoTextarea aria-label="Regel" rows={2} maxLength={300} value={edit.regel} onChange={(e) => setEdit({ ...edit, regel: e.target.value })} />
                    <div className="card-actions">
                      <button className="btn primary" disabled={edit.stichwort.trim().length < 3 || edit.regel.trim().length < 5} onClick={save}>
                        Speichern
                      </button>
                      <button className="btn ghost" onClick={() => setEdit(null)}>
                        Abbrechen
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <h3 className="sk-sug-title">{m.stichwort}</h3>
                    <p className="sk-sug-why">{m.regel}</p>
                    {m.quelle && <p className="muted">Aus: {m.quelle}</p>}
                    <div className="card-actions">
                      <button className="btn" onClick={() => setEdit({ id: m.id, stichwort: m.stichwort, regel: m.regel })}>
                        Ändern
                      </button>
                      <button className="btn ghost" onClick={() => void window.bax.merksatzLoeschen(m.id).then(load)}>
                        Löschen
                      </button>
                    </div>
                  </>
                )}
              </article>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function Learn(): React.JSX.Element {
  const [team, setTeam] = useState<TeamId | 'shared'>('shared')
  const [title, setTitle] = useState('')
  const [text, setText] = useState('')
  const [status, setStatus] = useState('')
  useEffect(() => window.bax.onLearnStatus(setStatus), [])
  return (
    <section id="sk-learn" className="sk-sec" aria-labelledby="sk-learn-h">
      <h2 id="sk-learn-h" className="sk-h with-tip">
        Lernen
        <InfoTip label="Hinweis zum Lernen" text="Aus Transkript oder Datei entsteht eine Notiz im Gedächtnis und, wenn ein Vorgehen beschrieben ist, ein Skill-Vorschlag. Video und Audio brauchen Whisper auf diesem Rechner." />
      </h2>
      <p className="sk-empty">Gib den Teams Material: ein Video, eine Aufnahme oder ein Transkript. Daraus entsteht Wissen und, wenn es passt, ein Vorschlag oben.</p>
      <div className="panel card sk-learn">
        <div className="flow-run">
          <Select label="Ziel" value={team} onChange={(v) => setTeam(v as TeamId | 'shared')} options={[{ value: 'shared', label: 'Alle Teams' }, ...TEAMS.map((t) => ({ value: t.id, label: t.name, lead: <span className="dot" aria-hidden="true" style={{ background: `var(${t.colorVar})` }} /> }))]} />
          <input className="grow" aria-label="Titel" placeholder="Titel" value={title} onChange={(e) => setTitle(e.target.value)} />
          <button className="btn" onClick={() => void window.bax.learnFile(team).then((m) => m && setStatus(m))}>
            Video oder Datei wählen
          </button>
        </div>
        <AutoTextarea className="tall" aria-label="Transkript" rows={4} placeholder="Oder Transkript einfügen" value={text} onChange={(e) => setText(e.target.value)} />
        <div className="card-actions">
          <button
            className="btn primary"
            disabled={!text.trim()}
            onClick={() =>
              void window.bax.learnText(team, title, text).then((m) => {
                setStatus(m)
                if (m.startsWith('Auswertung')) setText('')
              })
            }
          >
            Auswerten
          </button>
          <span className="grow" />
          <span className="sk-learn-status" role="status">
            {status ? (
              <>
                <span className="dot live" aria-hidden="true" />
                {status}
              </>
            ) : (
              <span className="muted">Noch nichts in Arbeit</span>
            )}
          </span>
        </div>
      </div>
    </section>
  )
}
