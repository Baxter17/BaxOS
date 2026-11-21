import { useCallback, useEffect, useState } from 'react'
import { TEAMS, type SkillInfo, type Suggestion, type TeamId, type Workflow } from '../../shared/types'
import { Markdown, stripFrontmatter } from './Markdown'
import { AutoTextarea, PageHeader, teamName as nameOf } from './ui'

const teamName = (id: string): string => (id === 'lernen' ? 'Lernmaterial' : nameOf(id))

export function SkillsScreen({ onOpenTeam }: { onOpenTeam: (team: TeamId) => void }): React.JSX.Element {
  const [skills, setSkills] = useState<SkillInfo[] | null>(null)
  const [flows, setFlows] = useState<Workflow[] | null>(null)
  const [sugs, setSugs] = useState<Suggestion[] | null>(null)
  const load = useCallback(() => {
    void window.bax.skills().then(setSkills)
    void window.bax.workflows().then(setFlows)
    void window.bax.suggestions().then(setSugs)
  }, [])
  useEffect(() => {
    load()
    return window.bax.onLibraryChanged(load)
  }, [load])

  const open = sugs?.filter((s) => s.status === 'offen') ?? []
  const loading = (
    <p className="muted" role="status">
      Lädt
    </p>
  )
  return (
    <>
      <PageHeader crumb="Werkzeuge / Skills und Lernen" title="Skills und Lernen" />
      <div className="scroll">
        <section className="panel card">
          <div className="card-head">
            <h2 className="grow">Vorschläge</h2>
            {open.length > 0 && <span className="count">{open.length}</span>}
          </div>
          {!sugs && loading}
          {sugs && open.length === 0 && <p className="card-text muted">Keine offenen Vorschläge. Entsteht in einem Team etwas, das einem anderen hilft, erscheint es hier.</p>}
          {open.map((s) => (
            <div key={s.id} className="row">
              <div className="grow stack">
                <div className="inline">
                  <span className="dot live" aria-hidden="true" />
                  <strong>{s.title}</strong>
                </div>
                <div className="muted">
                  {teamName(s.fromTeam)} an {teamName(s.toTeam)}
                </div>
                <div className="card-text">{s.why}</div>
                {s.payload && (
                  <div className="skill-body">
                    <Markdown text={stripFrontmatter(s.payload.body)} />
                  </div>
                )}
              </div>
              <div className="card-actions">
                <button className="btn primary" onClick={() => void window.bax.decideSuggestion(s.id, true)}>
                  Übernehmen
                </button>
                <button className="btn" onClick={() => void window.bax.decideSuggestion(s.id, false)}>
                  Ablehnen
                </button>
              </div>
            </div>
          ))}
        </section>

        <section className="panel card">
          <h2>Skills der Teams</h2>
          {!skills && loading}
          {skills?.length === 0 && <p className="card-text muted">Noch keine Skills. Sie entstehen, wenn ein Team ein wiederholbares Vorgehen erarbeitet oder du einen Vorschlag übernimmst.</p>}
          {skills?.map((s) => (
            <SkillRow key={`${s.team}/${s.slug}`} skill={s} />
          ))}
        </section>

        <section className="panel card">
          <h2>Workflows</h2>
          {!flows && loading}
          {flows?.length === 0 && <p className="card-text muted">Noch keine Workflows. Nach einer freigegebenen Aufgabe kannst du ihren Ablauf im Chat als Workflow speichern.</p>}
          {flows?.map((w) => (
            <FlowRow key={w.id} flow={w} onOpenTeam={onOpenTeam} />
          ))}
        </section>

        <Learn />
      </div>
    </>
  )
}

function SkillRow({ skill }: { skill: SkillInfo }): React.JSX.Element {
  const [shown, setShown] = useState<string | null>(null)
  const [body, setBody] = useState('')
  useEffect(() => {
    setBody('')
    if (shown) void window.bax.skillBody(skill.team, skill.slug, shown).then(setBody)
  }, [shown, skill])
  return (
    <div className="row col">
      <div className="row-head">
        <div className="grow">
          <div className="inline">
            <strong>{skill.name}</strong>
            <span className="chip">{teamName(skill.team)}</span>
          </div>
          <div className="muted">
            Version {skill.version} · {skill.updated}
            {skill.derivedFrom ? ` · übernommen von ${skill.derivedFrom}` : ''}
          </div>
          <div className="card-text">{skill.description}</div>
        </div>
        <label className="muted inline">
          Text
          <select value={shown ?? ''} onChange={(e) => setShown(e.target.value || null)}>
            <option value="">ausgeblendet</option>
            {[...skill.versions].reverse().map((v) => (
              <option key={v} value={v}>
                Version {v}
              </option>
            ))}
          </select>
        </label>
      </div>
      {shown && (
        <>
          <div className="skill-body">{body ? <Markdown text={stripFrontmatter(body)} /> : <p className="muted">Lädt</p>}</div>
          {shown !== skill.version && (
            <button className="btn self-start" onClick={() => void window.bax.skillRollback(skill.team, skill.slug, shown).then(() => setShown(null))}>
              Version {shown} zurückholen
            </button>
          )}
        </>
      )}
    </div>
  )
}

function FlowRow({ flow, onOpenTeam }: { flow: Workflow; onOpenTeam: (team: TeamId) => void }): React.JSX.Element {
  const [team, setTeam] = useState<TeamId>(flow.team)
  const [input, setInput] = useState('')
  const [msg, setMsg] = useState('')
  const [running, setRunning] = useState(false)
  const [confirm, setConfirm] = useState(false)
  return (
    <div className="row col">
      <div className="row-head">
        <div className="grow">
          <strong>{flow.name}</strong>
          <div className="muted">
            Entstanden im {teamName(flow.team)}-Team · {flow.runs} Läufe · {flow.kriterien.length} Kriterien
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
        <select aria-label="Team" value={team} onChange={(e) => setTeam(e.target.value as TeamId)}>
          {TEAMS.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
        <input className="grow" aria-label="Eingabe für diesen Lauf" placeholder="Eingabe für diesen Lauf, z. B. Thema oder Datei" value={input} onChange={(e) => setInput(e.target.value)} />
        <button className="btn primary" type="submit" disabled={running}>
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

function Learn(): React.JSX.Element {
  const [team, setTeam] = useState<TeamId | 'shared'>('shared')
  const [title, setTitle] = useState('')
  const [text, setText] = useState('')
  const [status, setStatus] = useState('')
  useEffect(() => window.bax.onLearnStatus(setStatus), [])
  return (
    <section className="panel card">
      <h2>Aus Videos und Texten lernen</h2>
      <p className="card-text muted">Füge ein Transkript ein oder wähle eine Datei. Daraus entsteht eine Notiz im Gedächtnis und, wenn ein Vorgehen beschrieben wird, ein Skill-Vorschlag. Video- und Audiodateien brauchen das Programm „whisper“ auf diesem Rechner.</p>
      <div className="flow-run">
        <select aria-label="Ziel" value={team} onChange={(e) => setTeam(e.target.value as TeamId | 'shared')}>
          <option value="shared">Alle Teams</option>
          {TEAMS.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
        <input className="grow" aria-label="Titel" placeholder="Titel, z. B. Name des Videos" value={title} onChange={(e) => setTitle(e.target.value)} />
        <button className="btn" onClick={() => void window.bax.learnFile(team).then((m) => m && setStatus(m))}>
          Datei wählen
        </button>
      </div>
      <AutoTextarea className="tall" aria-label="Transkript" rows={5} placeholder="Transkript einfügen" value={text} onChange={(e) => setText(e.target.value)} />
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
      </div>
      {status && <div className="muted" role="status">{status}</div>}
    </section>
  )
}
