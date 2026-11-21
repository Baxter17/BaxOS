import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowUp, Bot, Bug, Check, Camera, CircleSlash, CircleX, Hourglass, Clapperboard, Cpu, FileText, GitBranch, Globe, Image as ImageIcon, Link2, Megaphone, MessageSquareText, Music2, PanelRight, Play, Plug, Plus, Puzzle, Receipt, Search, Square, Workflow as WorkflowIcon, X, type LucideIcon } from 'lucide-react'
import { MAX_SEND_CARDS, slugify, type Card, type ChatMessage, type Plan, type SkillInfo, type Task, type TaskChanges, type TeamDef, type TeamId, type Workflow } from '../../shared/types'
import { Markdown } from './Markdown'
import { AutoTextarea, CARD_KIND, fmt, IconButton, Menu, PageHeader, STATUS_LABEL, useMedia, useOutside } from './ui'
import { budgetUse, explainError, isLoginError, roleName, splitDetails, taskSteps, TEAM_CATEGORY } from './labels'
import { useMic } from './Mic'
import { flowFields, FlowForm } from './FlowForm'

interface Props {
  team: TeamDef
  hidden: boolean
  busy: boolean
  onSend: (team: TeamId) => void
  onOpenConnections: (focus?: string) => void
}

/** Ein Eintrag für /befehle: Skill des Teams oder gespeicherter Workflow. */
interface Command {
  kind: 'skill' | 'workflow'
  slug: string
  name: string
  hint: string
  id: string
}

type Model = 'auto' | Plan['modell']
const MODELS: { id: Model; label: string; hint: string }[] = [
  { id: 'auto', label: 'Automatisch', hint: 'der Plan entscheidet' },
  { id: 'standard', label: 'Standard', hint: 'Sonnet, für die meisten Aufgaben' },
  { id: 'stark', label: 'Stark', hint: 'Opus, für schwere Aufgaben' }
]

/** Symbole für Verbindungen und Konten. Unbekanntes bekommt den Stecker. */
const LINK_ICON: Record<string, LucideIcon> = { meta: Megaphone, lexware: Receipt, motion: Clapperboard, chrome: Globe, github: GitBranch, instagram: Camera, tiktok: Music2, youtube: Play, chatgpt: Bot, gemini: Bot }
const KIND_ICON: Record<Card['kind'], LucideIcon> = { image: ImageIcon, url: Link2, text: FileText, artifact: FileText }

const SLASH = /(^|\s)\/([a-z0-9][a-z0-9-]*)/gi
const slashAt = (text: string, caret: number): { start: number; query: string } | null => {
  const m = /(^|\s)\/([a-z0-9-]*)$/i.exec(text.slice(0, caret))
  return m ? { start: caret - m[2].length - 1, query: m[2].toLowerCase() } : null
}
const named = (text: string): string[] => [...text.matchAll(SLASH)].map((m) => m[2].toLowerCase())
const flowSlug = (w: Workflow): string => slugify(w.name) || w.id
/** /befehle in eigenen Nachrichten hervorheben, wie im Eingabefeld. */
const withCommands = (text: string): React.ReactNode[] => {
  const out: React.ReactNode[] = []
  let last = 0
  for (const m of text.matchAll(SLASH)) {
    const at = m.index + m[1].length
    out.push(text.slice(last, at), <b key={at} className="cmd">{`/${m[2]}`}</b>)
    last = at + m[2].length + 1
  }
  out.push(text.slice(last))
  return out
}
/** Aufgabentext ohne die angehängten Abschnitte für Karten und Skills. */
const ownText = (text: string): string => text.split(/\n\n(?:Referenz-Karten im Board|Verbindliche Skills für diese Aufgabe):/)[0]

export function Chat({ team, hidden, busy, onSend, onOpenConnections }: Props): React.JSX.Element | null {
  const [messages, setMessages] = useState<ChatMessage[] | null>(null)
  const [task, setTask] = useState<Task | null>(null)
  const [draft, setDraft] = useState('')
  const [live, setLive] = useState('')
  // In schmalen Fenstern bekommt der Chat den Platz, der Ablauf ist einen Klick entfernt.
  const narrow = useMedia('(max-width: 1099px)')
  const [choice, setChoice] = useState<boolean | null>(null)
  const [project, setProject] = useState<{ name: string; mode: string } | null>(null)
  const [debug, setDebug] = useState(false)
  const [skills, setSkills] = useState<SkillInfo[]>([])
  const [flows, setFlows] = useState<Workflow[]>([])
  const [links, setLinks] = useState<{ id: string; label: string }[]>([])
  const [attached, setAttached] = useState<Card[]>([])
  const [model, setModel] = useState<Model>('auto')
  const [error, setError] = useState('')
  const [flowAsk, setFlowAsk] = useState<{ flow: Workflow; values: Record<string, string> } | null>(null)
  const panel = choice ?? !narrow
  const end = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)

  const loadLibrary = useCallback(() => {
    void window.bax.skills().then((x) => setSkills(x.filter((s) => s.team === team.id)))
    void window.bax.workflows().then((x) => setFlows(x.filter((w) => w.team === team.id)))
  }, [team.id])
  const loadLinks = useCallback(() => {
    void Promise.all([window.bax.connectors(), window.bax.accounts()]).then(([c, a]) =>
      setLinks([
        ...c.filter((x) => x.enabled && x.ready && (x.teams === 'alle' || x.teams.includes(team.id))).map((x) => ({ id: x.id, label: x.label })),
        ...a.filter((x) => x.enabled && x.chrome && x.teams.includes(team.id)).map((x) => ({ id: x.id, label: `${x.label}-Konto` }))
      ])
    )
  }, [team.id])

  useEffect(() => {
    void window.bax.history(team.id).then(setMessages)
    void window.bax.task(team.id).then(setTask)
    return window.bax.onAgentEvent((e) => {
      if (e.team !== team.id) return
      if (e.type === 'delta') setLive((l) => l + e.text)
      else if (e.type === 'message') setMessages((m) => (!m ? [e.message] : m.some((x) => x.id === e.message.id) ? m : [...m, e.message]))
      else if (e.type === 'task') {
        setTask(e.task)
        if (e.task.status !== 'ausfuehrung' && e.task.status !== 'nachbessern') setLive('')
      } else setLive('')
    })
  }, [team.id])

  // Projekt, Skills, Workflows und Verbindungen bestimmen, was das Eingabefeld anbietet.
  useEffect(() => {
    if (hidden) return
    void window.bax.teamProject(team.id).then(setProject)
    loadLibrary()
    loadLinks()
    const offLib = window.bax.onLibraryChanged(loadLibrary)
    const offImg = window.bax.onImagesChanged(loadLinks)
    return () => {
      offLib()
      offImg()
    }
  }, [hidden, team.id, loadLibrary, loadLinks])

  useEffect(() => {
    if (!hidden) end.current?.scrollIntoView({ block: 'end' })
  }, [messages, live, hidden])

  // Beim Öffnen des Chats steht der Cursor im Eingabefeld.
  useEffect(() => {
    if (!hidden) input.current?.focus()
  }, [hidden])

  const commands = useMemo<Command[]>(
    () => [
      ...skills.map((s) => ({ kind: 'skill' as const, slug: s.slug, name: s.name, hint: s.description, id: s.slug })),
      ...flows.map((w) => ({ kind: 'workflow' as const, slug: flowSlug(w), name: w.name, hint: `Workflow, ${w.runs === 1 ? 'ein Lauf' : `${fmt.format(w.runs)} Läufe`}`, id: w.id }))
    ],
    [skills, flows]
  )

  if (hidden) return null

  const submit = (): void => {
    const text = draft.trim()
    if (!text) return
    setError('')
    const flow = flows.find((w) => named(text).includes(flowSlug(w)))
    const cards = attached.map((c) => c.id)
    if (flow) {
      // Ein Workflow läuft mit dem übrigen Text als Eingabe, angehängte Karten gehen mit.
      const rest = text.replace(new RegExp(`(^|\\s)/${flowSlug(flow)}(?=\\s|$)`, 'i'), ' ').trim()
      const refs = attached.length ? `\n\nReferenz-Karten im Board: ${attached.map((c) => `${c.id} (${c.title || 'ohne Titel'})`).join(', ')}. Lies sie mit board_get.` : ''
      const fields = flowFields(flow)
      if (fields.length > 1) {
        // Mehrere Platzhalter: Werte einzeln abfragen, der übrige Text füllt {{eingabe}}.
        setFlowAsk({ flow, values: { [fields[0]]: rest + refs } })
        return
      }
      if (busy) return setError('Das Team arbeitet gerade. Workflows starten, wenn es frei ist.')
      void window.bax.runWorkflow(flow.id, team.id, { [fields[0]]: rest + refs }).then((err) => (err ? setError(err) : onSend(team.id)))
    } else {
      onSend(team.id)
      void window.bax.send(team.id, text, { model: model === 'auto' ? undefined : model, cards })
    }
    setDraft('')
    setAttached([])
    input.current?.focus()
  }

  const color = `var(${team.colorVar})`
  const who = (m: ChatMessage): string => roleName(m.role, m.who)
  // „Erneut versuchen“ nach einem Fehler: die letzte eigene Nachricht noch einmal senden, ohne Neustart.
  const lastUser = [...(messages ?? [])].reverse().find((m) => m.role === 'user')
  const lastError = [...(messages ?? [])].reverse().find((m) => m.role === 'error')
  const retry = lastUser && !busy ? (): void => {
    onSend(team.id)
    void window.bax.send(team.id, ownText(lastUser.text))
  } : undefined
  const insert = (slug: string): void => {
    const el = input.current
    const at = el ? el.selectionStart : draft.length
    const before = draft.slice(0, at)
    const pad = before && !/\s$/.test(before) ? ' ' : ''
    const next = `${before}${pad}/${slug} ${draft.slice(at)}`
    setDraft(next)
    const caret = before.length + pad.length + slug.length + 2
    requestAnimationFrame(() => {
      input.current?.focus()
      input.current?.setSelectionRange(caret, caret)
    })
  }
  const empty = messages?.length === 0 && !live && !busy
  return (
    <>
      <PageHeader crumb={`Teams / ${team.name}`} title={team.name}>
        {task && <IconButton icon={PanelRight} label={panel ? 'Ablauf ausblenden' : 'Ablauf einblenden'} aria-pressed={panel} onClick={() => setChoice(!panel)} />}
      </PageHeader>
      <div className="chat-layout">
        <section className="chat" aria-label={`Chat ${team.name}`}>
          <div className="thread" aria-live="polite">
            <div className={empty ? 'thread-col start' : 'thread-col'}>
              {!messages && (
                <p className="muted" role="status">
                  Lädt
                </p>
              )}
              {empty && (
                <ChatStart
                  team={team}
                  flows={flows}
                  skills={skills}
                  project={project?.name}
                  onCommand={insert}
                  onDebug={() => setDebug(true)}
                />
              )}
              {messages?.map((m) =>
                m.role === 'note' ? (
                  <NoteLine key={m.id} who={who(m)} text={m.text} master={m.who === 'Master'} />
                ) : m.role === 'user' ? (
                  <div key={m.id} className="msg mine">
                    <span className="sr-only">Du: </span>
                    <div className="msg-text">{withCommands(m.text)}</div>
                  </div>
                ) : (
                  <Message
                    key={m.id}
                    who={who(m)}
                    text={m.text}
                    rich={m.role === 'assistant'}
                    color={m.who ? 'var(--role)' : color}
                    error={m.role === 'error'}
                    login={m.role === 'error' && isLoginError(m.text) ? { latest: m.id === lastError?.id, onRetry: retry, onOpenConnections: () => onOpenConnections('claude') } : undefined}
                    onKeep={
                      m.role === 'assistant' && !m.who
                        ? async () => {
                            const card = await window.bax.addText(m.text.replace(/^#+\s*/, '').split('\n')[0].slice(0, 60), m.text, 'chat', team.id)
                            // Kategorie aus dem Team übernehmen, statt sie doppelt einordnen zu lassen.
                            const cat = TEAM_CATEGORY[team.id]
                            if (card && cat) await window.bax.updateCard(card.id, { category: cat })
                          }
                        : undefined
                    }
                  />
                )
              )}
              {live && <Message who={roleName('assistant')} text={live} color={color} rich />}
              {busy && !live && (
                <div className="note-line" role="status">
                  <span className="dot live" aria-hidden="true" />
                  <span>{task?.paused ? `wartet auf dich: ${task.paused.reason}` : task ? STATUS_LABEL[task.status] : 'arbeitet'}</span>
                </div>
              )}
              <div ref={end} />
            </div>
          </div>
          {task?.queued && task.queued.length > 0 && (
            <section className="queue" aria-label="Warteschlange">
              <div className="muted">
                {task.queued.length === 1 ? 'Wartet, startet nach der laufenden Aufgabe' : `${task.queued.length} Nachrichten warten, sie starten nacheinander`}
              </div>
              <ul>
                {task.queued.map((q) => (
                  <li key={q.id}>
                    <span className="dot" aria-hidden="true" />
                    <span className="grow ellipsis" title={q.text}>
                      {ownText(q.text)}
                    </span>
                    <button type="button" className="btn ghost queue-remove" onClick={() => void window.bax.unqueue(team.id, q.id)}>
                      Entfernen
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <Composer
            team={team}
            inputRef={input}
            draft={draft}
            setDraft={setDraft}
            busy={busy}
            commands={commands}
            skills={skills}
            attached={attached}
            setAttached={setAttached}
            model={model}
            setModel={setModel}
            links={links}
            project={project?.name}
            error={error}
            onSubmit={submit}
            onCancel={() => void window.bax.cancel(team.id)}
            onInsert={insert}
            onDebug={() => setDebug(true)}
            onOpenConnections={onOpenConnections}
          />
        </section>
        {task && panel && <TaskPanel task={task} />}
      </div>
      {flowAsk && (
        <FlowForm
          flow={flowAsk.flow}
          initial={flowAsk.values}
          onClose={() => {
            setFlowAsk(null)
            input.current?.focus()
          }}
          onSubmit={async (values) => {
            const err = await window.bax.runWorkflow(flowAsk.flow.id, team.id, values)
            if (!err) {
              onSend(team.id)
              setFlowAsk(null)
            }
            return err
          }}
        />
      )}
      {debug && project && (
        <DebugForm
          project={project.name}
          onClose={() => {
            setDebug(false)
            input.current?.focus()
          }}
          onSubmit={async (r) => {
            const err = await window.bax.startDebug(team.id, r)
            if (!err) {
              onSend(team.id)
              setDebug(false)
            }
            return err
          }}
        />
      )}
    </>
  )
}

/** Leerer Chat: Team, Schwerpunkt und echte Einstiege, die es für dieses Team gibt. */
function ChatStart({ team, flows, skills, project, onCommand, onDebug }: { team: TeamDef; flows: Workflow[]; skills: SkillInfo[]; project?: string; onCommand: (slug: string) => void; onDebug: () => void }): React.JSX.Element {
  const entries: { key: string; icon: LucideIcon; title: string; hint: string; run: () => void }[] = []
  if (project) entries.push({ key: 'debug', icon: Bug, title: 'Fehler untersuchen', hint: `Ursache in ${project} finden, mit Test nachstellen, beheben`, run: onDebug })
  for (const w of [...flows].sort((a, b) => b.runs - a.runs).slice(0, 2)) entries.push({ key: w.id, icon: WorkflowIcon, title: w.name, hint: `Workflow, /${flowSlug(w)}`, run: () => onCommand(flowSlug(w)) })
  for (const s of skills.filter((s) => !(project && s.slug === 'fehler-untersuchen'))) if (entries.length < 3) entries.push({ key: s.slug, icon: Puzzle, title: s.name, hint: `Skill, /${s.slug}`, run: () => onCommand(s.slug) })
  return (
    <div className="chat-start">
      <div className="chat-start-team">
        <span className="dot lamp-lg" aria-hidden="true" style={{ background: `var(${team.colorVar})` }} />
        <h2>{team.name}-Team</h2>
      </div>
      <p className="chat-start-focus">{team.focus}</p>
      {entries.length > 0 && (
        <ul className="chat-start-list" aria-label="Einstiege">
          {entries.map((e) => (
            <li key={e.key}>
              <button type="button" className="start-entry" onClick={e.run}>
                <e.icon size={16} strokeWidth={1.5} aria-hidden="true" />
                <span className="grow">
                  <span className="start-title">{e.title}</span>
                  <span className="start-hint ellipsis">{e.hint}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

type Open = null | 'cards' | 'skills' | 'mode' | 'model' | 'links'

interface ComposerProps {
  team: TeamDef
  inputRef: React.RefObject<HTMLTextAreaElement | null>
  draft: string
  setDraft: (v: string) => void
  busy: boolean
  commands: Command[]
  skills: SkillInfo[]
  attached: Card[]
  setAttached: (f: (c: Card[]) => Card[]) => void
  model: Model
  setModel: (m: Model) => void
  links: { id: string; label: string }[]
  project?: string
  error: string
  onSubmit: () => void
  onCancel: () => void
  onInsert: (slug: string) => void
  onDebug: () => void
  onOpenConnections: (focus?: string) => void
}

/** Eingabefeld als Karte: Anhänge, Text mit /befehlen, Leiste mit Karten, Verbindungen, Skills, Modus, Modell und Senden. */
function Composer(p: ComposerProps): React.JSX.Element {
  const [open, setOpen] = useState<Open>(null)
  const [slash, setSlash] = useState<{ start: number; query: string } | null>(null)
  const [pick, setPick] = useState(0)
  const mirror = useRef<HTMLDivElement>(null)
  const triggers = useRef<Partial<Record<Exclude<Open, null>, HTMLButtonElement | null>>>({})
  const close = (restore: boolean): void => {
    const was = open
    setOpen(null)
    if (restore && was) triggers.current[was]?.focus()
  }
  const toggle = (o: Exclude<Open, null>): void => setOpen((x) => (x === o ? null : o))
  const mic = useMic({ target: p.inputRef, value: p.draft, setValue: p.setDraft, onOpenConnections: () => p.onOpenConnections('diktat') })

  const known = new Set(p.commands.map((c) => c.slug))
  const matches = slash ? p.commands.filter((c) => c.slug.includes(slash.query) || c.name.toLowerCase().includes(slash.query)).slice(0, 8) : []
  const suggest = !!slash && matches.length > 0

  const track = (el: HTMLTextAreaElement): void => {
    const s = el.selectionStart === el.selectionEnd ? slashAt(el.value, el.selectionStart) : null
    setSlash(s)
    setPick(0)
  }
  const choose = (c: Command): void => {
    const el = p.inputRef.current
    if (!el || !slash) return
    const caret = el.selectionStart
    const next = `${p.draft.slice(0, slash.start)}/${c.slug} ${p.draft.slice(caret).replace(/^\s+/, '')}`
    p.setDraft(next)
    setSlash(null)
    const at = slash.start + c.slug.length + 2
    requestAnimationFrame(() => el.setSelectionRange(at, at))
  }

  // Gespiegelte Ebene hinter dem Textfeld: gleiche Schrift, /befehle hervorgehoben.
  const parts: React.ReactNode[] = []
  let last = 0
  for (const m of p.draft.matchAll(SLASH)) {
    const at = m.index + m[1].length
    if (!known.has(m[2].toLowerCase())) continue
    parts.push(p.draft.slice(last, at), <b key={at}>{`/${m[2]}`}</b>)
    last = at + m[2].length + 1
  }
  parts.push(p.draft.slice(last), '​')

  const mode = 'Auftrag'
  const current = MODELS.find((m) => m.id === p.model)!
  return (
    <form
      className="composer"
      onSubmit={(e) => {
        e.preventDefault()
        p.onSubmit()
      }}
    >
      {suggest && (
        <div className="menu up suggest" role="listbox" id={`slash-${p.team.id}`} aria-label="Skills und Workflows">
          {matches.map((c, i) => (
            <div
              key={`${c.kind}-${c.id}`}
              id={`slash-${p.team.id}-${i}`}
              role="option"
              aria-selected={i === pick}
              className="menu-item"
              onMouseDown={(e) => {
                e.preventDefault()
                choose(c)
              }}
              onMouseEnter={() => setPick(i)}
            >
              {c.kind === 'skill' ? <Puzzle size={16} strokeWidth={1.5} aria-hidden="true" /> : <WorkflowIcon size={16} strokeWidth={1.5} aria-hidden="true" />}
              <span className="slash-name">/{c.slug}</span>
              <span className="menu-hint grow ellipsis">{c.kind === 'skill' ? c.name : c.hint}</span>
            </div>
          ))}
        </div>
      )}
      {p.attached.length > 0 && (
        <ul className="attach-row" aria-label="Angehängte Karten">
          {p.attached.map((c) => (
            <li key={c.id} className={c.kind === 'image' && c.asset ? 'attach thumb' : 'attach'} title={c.title}>
              {c.kind === 'image' && c.asset ? (
                <img src={`bax-asset://a/${c.asset}`} alt={c.title || 'Bild'} />
              ) : (
                <>
                  {(() => {
                    const I = KIND_ICON[c.kind]
                    return <I size={16} strokeWidth={1.5} aria-hidden="true" />
                  })()}
                  <span className="ellipsis">{c.title || CARD_KIND[c.kind]}</span>
                </>
              )}
              <button
                type="button"
                className="attach-remove"
                aria-label={`${c.title || CARD_KIND[c.kind]} entfernen`}
                title="Entfernen"
                onClick={() => {
                  p.setAttached((a) => a.filter((x) => x.id !== c.id))
                  p.inputRef.current?.focus()
                }}
              >
                <X size={12} strokeWidth={2} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="composer-field">
        <div ref={mirror} className="composer-mirror" aria-hidden="true">
          {parts}
        </div>
        <AutoTextarea
          ref={p.inputRef}
          className="composer-input"
          aria-label={`Aufgabe an das ${p.team.name}-Team`}
          aria-autocomplete="list"
          aria-controls={suggest ? `slash-${p.team.id}` : undefined}
          aria-activedescendant={suggest ? `slash-${p.team.id}-${pick}` : undefined}
          placeholder={p.busy ? 'Das Team arbeitet. Deine Nachricht wird eingereiht und startet danach' : p.commands.length ? 'Aufgabe an das Team, / für Skills' : 'Aufgabe an das Team'}
          rows={1}
          spellCheck={false}
          value={p.draft}
          onChange={(e) => {
            p.setDraft(e.target.value)
            track(e.target)
          }}
          onSelect={(e) => track(e.currentTarget)}
          onBlur={() => setSlash(null)}
          onScroll={(e) => {
            if (mirror.current) mirror.current.scrollTop = e.currentTarget.scrollTop
          }}
          onKeyDown={(e) => {
            if (!suggest) return
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              setPick((i) => (i + (e.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length)
            } else if (e.key === 'Enter' || e.key === 'Tab') {
              e.preventDefault()
              choose(matches[pick])
            } else if (e.key === 'Escape') {
              e.preventDefault()
              setSlash(null)
            }
          }}
          onEnter={p.onSubmit}
        />
      </div>
      {mic.status}
      <div className="composer-bar">
        <div className="chip-wrap">
          <button ref={(el) => void (triggers.current.cards = el)} type="button" className="round-btn" aria-label="Karten aus dem Board anhängen" title="Karten aus dem Board anhängen" aria-haspopup="dialog" aria-expanded={open === 'cards'} onClick={() => toggle('cards')}>
            <Plus size={16} strokeWidth={1.5} aria-hidden="true" />
          </button>
          {open === 'cards' && <CardPicker attached={p.attached} onToggle={(c) => p.setAttached((a) => (a.some((x) => x.id === c.id) ? a.filter((x) => x.id !== c.id) : a.length >= MAX_SEND_CARDS ? a : [...a, c]))} onClose={close} />}
        </div>
        <div className="chip-wrap">
          <button
            ref={(el) => void (triggers.current.links = el)}
            type="button"
            className={p.links.length ? 'chip-btn' : 'chip-btn quiet'}
            aria-haspopup="menu"
            aria-expanded={open === 'links'}
            aria-label={p.links.length ? `${p.links.length} aktive Verbindungen` : 'Keine Verbindung'}
            onClick={() => toggle('links')}
          >
            {p.links.length ? (
              <>
                <span className="link-icons" aria-hidden="true">
                  {p.links.slice(0, 3).map((l) => {
                    const I = LINK_ICON[l.id] ?? Plug
                    return <I key={l.id} size={16} strokeWidth={1.5} />
                  })}
                </span>
                <span className="mono">{p.links.length}</span>
              </>
            ) : (
              'Keine Verbindung'
            )}
          </button>
          {open === 'links' && (
            <Menu
              label="Verbindungen dieses Teams"
              className="up"
              items={[...p.links.map((l) => ({ id: `l-${l.id}`, label: l.label, icon: LINK_ICON[l.id] ?? Plug, group: undefined as string | undefined })), { id: 'open', label: 'Verbindungen öffnen', icon: Plug, group: p.links.length ? 'Einstellen' : undefined }]}
              onClose={close}
              onSelect={(id) => {
                close(id !== 'open')
                if (id === 'open') p.onOpenConnections()
              }}
            />
          )}
        </div>
        {p.skills.length > 0 && (
          <div className="chip-wrap">
            <button ref={(el) => void (triggers.current.skills = el)} type="button" className="chip-btn" aria-haspopup="menu" aria-expanded={open === 'skills'} aria-label={`${p.skills.length} Skills des Teams`} title="Skill wählen" onClick={() => toggle('skills')}>
              <Puzzle size={16} strokeWidth={1.5} aria-hidden="true" />
              <span className="mono">{p.skills.length}</span>
            </button>
            {open === 'skills' && (
              <Menu
                label="Skills des Teams"
                className="up wide"
                items={p.skills.map((s) => ({ id: s.slug, label: s.name, hint: `/${s.slug}` }))}
                onClose={close}
                onSelect={(slug) => {
                  close(false)
                  p.onInsert(slug)
                }}
              />
            )}
          </div>
        )}
        {p.project && (
          <div className="chip-wrap">
            <button ref={(el) => void (triggers.current.mode = el)} type="button" className="chip-btn on" aria-haspopup="menu" aria-expanded={open === 'mode'} aria-label={`Modus ${mode}`} onClick={() => toggle('mode')}>
              <MessageSquareText size={16} strokeWidth={1.5} aria-hidden="true" />
              {mode}
            </button>
            {open === 'mode' && (
              <Menu
                label="Modus"
                className="up"
                items={[
                  { id: 'auftrag', label: 'Auftrag', icon: MessageSquareText, checked: true },
                  { id: 'debug', label: 'Fehler untersuchen', icon: Bug, checked: false, hint: p.project }
                ]}
                onClose={close}
                onSelect={(id) => {
                  close(id === 'auftrag')
                  if (id === 'debug') p.onDebug()
                }}
              />
            )}
          </div>
        )}
        <div className="chip-wrap">
          <button ref={(el) => void (triggers.current.model = el)} type="button" className={p.model === 'auto' ? 'chip-btn' : 'chip-btn on'} aria-haspopup="menu" aria-expanded={open === 'model'} aria-label={`Modell ${current.label}`} onClick={() => toggle('model')}>
            <Cpu size={16} strokeWidth={1.5} aria-hidden="true" />
            {current.label}
          </button>
          {open === 'model' && (
            <Menu
              label="Modell"
              className="up wide"
              items={MODELS.map((m) => ({ id: m.id, label: m.label, hint: m.hint, checked: m.id === p.model }))}
              onClose={close}
              onSelect={(id) => {
                p.setModel(id as Model)
                close(true)
              }}
            />
          )}
        </div>
        <span className="grow" />
        {p.error && (
          <span className="error-text composer-error" role="alert">
            {p.error}
          </span>
        )}
        {mic.button}
        {p.busy && (
          <button type="button" className="send stop" aria-label="Laufende Aufgabe abbrechen" title="Laufende Aufgabe abbrechen" onClick={p.onCancel}>
            <Square size={12} strokeWidth={1.5} fill="currentColor" aria-hidden="true" />
          </button>
        )}
        {(!p.busy || p.draft.trim()) && (
          <button type="submit" className="send" aria-label={p.busy ? 'Einreihen' : 'Senden'} title={p.busy ? 'Einreihen, startet nach der laufenden Aufgabe (Enter)' : 'Senden (Enter), neue Zeile mit Umschalt+Enter'} disabled={!p.draft.trim() || mic.recording}>
            <ArrowUp size={16} strokeWidth={2} aria-hidden="true" />
          </button>
        )}
      </div>
    </form>
  )
}

/** Auswahl von Board-Karten mit Suche. Pfeiltasten wandern, Enter hängt an oder ab, Esc schließt. */
function CardPicker({ attached, onToggle, onClose }: { attached: Card[]; onToggle: (c: Card) => void; onClose: (restore: boolean) => void }): React.JSX.Element {
  const [q, setQ] = useState('')
  const [cards, setCards] = useState<Card[] | null>(null)
  const [at, setAt] = useState(0)
  const box = useRef<HTMLDivElement>(null)
  useOutside(box, () => onClose(false))
  useEffect(() => {
    const t = setTimeout(() => void window.bax.cards(q, '').then((c) => setCards([...c].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 40))), q ? 120 : 0)
    return () => clearTimeout(t)
  }, [q])
  useEffect(() => setAt(0), [q])
  const full = attached.length >= MAX_SEND_CARDS
  const list = cards ?? []
  return (
    <div ref={box} className="menu up picker" role="dialog" aria-label="Karten aus dem Board">
      <div className="picker-search">
        <Search size={16} strokeWidth={1.5} aria-hidden="true" />
        <input
          autoFocus
          role="combobox"
          aria-expanded="true"
          aria-controls="picker-list"
          aria-activedescendant={list[at] ? `pick-${list[at].id}` : undefined}
          aria-label="Karten suchen"
          placeholder="Karten suchen"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              if (list.length) setAt((i) => (i + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length)
            } else if (e.key === 'Enter') {
              e.preventDefault()
              if (list[at]) onToggle(list[at])
            } else if (e.key === 'Escape') {
              e.preventDefault()
              e.stopPropagation()
              onClose(true)
            } else if (e.key === 'Tab') onClose(false)
          }}
        />
      </div>
      <div className="picker-list" id="picker-list" role="listbox" aria-multiselectable="true" aria-label="Karten">
        {!cards && <div className="menu-empty">Lädt</div>}
        {cards && list.length === 0 && <div className="menu-empty">{q ? 'Keine Karte passt' : 'Das Board ist noch leer'}</div>}
        {list.map((c, i) => {
          const on = attached.some((x) => x.id === c.id)
          const I = KIND_ICON[c.kind]
          return (
            <div
              key={c.id}
              id={`pick-${c.id}`}
              role="option"
              aria-selected={on}
              aria-disabled={!on && full}
              className={i === at ? 'menu-item active' : 'menu-item'}
              onMouseEnter={() => setAt(i)}
              onMouseDown={(e) => {
                e.preventDefault()
                onToggle(c)
              }}
            >
              {c.kind === 'image' && c.asset ? (
                <img className="pick-thumb" src={`bax-asset://a/${c.asset}`} alt="" />
              ) : (
                <span className="pick-icon" aria-hidden="true">
                  <I size={16} strokeWidth={1.5} />
                </span>
              )}
              <span className="grow ellipsis">{c.title || CARD_KIND[c.kind]}</span>
              {on ? (
                <span className="menu-hint pick-on">
                  <Check size={16} strokeWidth={1.5} aria-hidden="true" />
                  angehängt
                </span>
              ) : (
                <span className="menu-hint">{CARD_KIND[c.kind]}</span>
              )}
            </div>
          )
        })}
      </div>
      <div className="picker-foot">
        <span className="mono">{attached.length}</span> von <span className="mono">{MAX_SEND_CARDS}</span> Karten{full ? ', mehr gehen nicht' : ''}
      </div>
    </div>
  )
}

const STEP_ICON = { done: Check, failed: CircleX, stopped: CircleSlash, wait: Hourglass } as const

function TaskPanel({ task }: { task: Task }): React.JSX.Element {
  const steps = taskSteps(task)
  const use = budgetUse(task)
  const share = use.share
  const [flowName, setFlowName] = useState('')
  const [saved, setSaved] = useState('')
  useEffect(() => {
    setFlowName('')
    setSaved('')
  }, [task.id])
  return (
    <aside className="panel task" aria-label="Aktuelle Aufgabe">
      <div className="task-head">
        <h2>Aufgabe</h2>
        <span className={`chip state-${task.interrupted ? 'fehler' : task.paused ? 'wartet' : task.status}`}>{task.interrupted ? 'durch Neustart beendet' : task.paused ? 'wartet auf dich' : task.status === 'freigegeben' && task.approval !== 'nutzer' ? 'Prüfung bestanden' : STATUS_LABEL[task.status]}</span>
      </div>
      <p className="task-text" title={ownText(task.text)}>
        {ownText(task.text)}
      </p>
      <ol className="steps">
        {steps.map((st, i) => {
          const Icon = st.state in STEP_ICON ? STEP_ICON[st.state as keyof typeof STEP_ICON] : null
          const current = st.state === 'now' || st.state === 'wait' || st.state === 'failed' || st.state === 'stopped'
          return (
            <li key={i} className={st.state} aria-current={current ? 'step' : undefined}>
              {Icon && st.state !== 'done' ? <Icon size={20} strokeWidth={1.5} aria-hidden="true" className="step-icon" /> : <span aria-hidden="true">{st.state === 'done' ? <Check size={12} strokeWidth={2} /> : i + 1}</span>}
              <div className="step-body">
                {st.label}
                <small className="sr-only">{st.state === 'done' ? ', erledigt' : st.state === 'now' ? ', läuft' : st.state === 'open' ? ', offen' : ''}</small>
                {st.note && <small className="step-note">{st.note}</small>}
              </div>
            </li>
          )
        })}
      </ol>
      {task.critiques && task.critiques.length > 0 && (
        <details className="critiques">
          <summary>
            Kritik: {task.critiques.length} {task.critiques.length === 1 ? 'Blickwinkel' : 'Blickwinkel'}, {(() => {
              const n = task.critiques.reduce((k, c) => k + c.punkte.length, 0)
              return n === 1 ? '1 Punkt' : `${n} Punkte`
            })()}
            {task.critiques.some((c) => c.punkte.some((p) => p.schwere === 'hoch')) ? ', davon wichtige' : ''}
          </summary>
          {task.critiques.map((c) => (
            <div key={c.blickwinkel} className="critique">
              <strong>{c.blickwinkel}</strong> <span className="muted">{c.urteil}</span>
              <ul className="criteria">
                {c.punkte.map((p, k) => (
                  <li key={k}>
                    <span className="muted">{p.schwere === 'hoch' ? 'Wichtig' : p.schwere === 'mittel' ? 'Mittel' : 'Klein'}: </span>
                    {p.befund}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </details>
      )}
      {task.plan && !task.plan.rueckfrage && task.plan.kriterien.length > 0 && (
        <div>
          <div className="muted">Geprüft wird</div>
          <ul className="criteria">
            {task.plan.kriterien.map((k) => (
              <li key={k}>{k}</li>
            ))}
          </ul>
        </div>
      )}
      {task.verdict && !task.verdict.pass && (
        <div>
          <div className="muted">Offene Mängel</div>
          <ul className="criteria">
            {task.verdict.verletzt.map((k) => (
              <li key={k}>{k}</li>
            ))}
          </ul>
        </div>
      )}
      <div className="task-meta">
        <div className="muted">Versuch {Math.max(1, task.attempts)}</div>
        <div className="muted">{use.text}</div>
        <div className="meter" role="img" aria-label={`${share} Prozent des Budgets verbraucht`}>
          <div style={{ width: `${share}%`, background: share >= 80 ? 'var(--warn)' : 'var(--text-muted)' }} />
        </div>
        {(

          <details className="tech">
            <summary>Details</summary>
            <span className="mono">{[use.detail, task.plan && `Stufe ${task.plan.komplexitaet}`, task.model && `Modell ${task.model}`, task.workspace && `Branch ${task.workspace.branch}`].filter(Boolean).join(' · ')}</span>
          </details>
        )}
      </div>
      {task.workspace && <Changes task={task} />}
      {task.status === 'freigegeben' && !task.workflowId && !task.plan?.rueckfrage && (
        <form
          className="save-flow"
          onSubmit={(e) => {
            e.preventDefault()
            void window.bax.saveWorkflow(task.team, flowName).then((w) => setSaved(w ? `Als Workflow „${w.name}“ gespeichert` : 'Speichern nicht möglich. Gib einen anderen Namen ein.'))
          }}
        >
          <input aria-label="Name des Workflows" placeholder="Name des Workflows" value={flowName} onChange={(e) => setFlowName(e.target.value)} />
          <button className="btn" type="submit" disabled={!flowName.trim() || saved.startsWith('Als')}>
            Als Workflow speichern
          </button>
          {saved && (
            <span className="muted" role="status">
              {saved}
            </span>
          )}
        </form>
      )}
    </aside>
  )
}

/** Was die Aufgabe im Projekt geändert hat. Push und Pull Request löst nur Thomas aus. */
const RUNNING = new Set(['planung', 'ausfuehrung', 'pruefung', 'nachbessern'])

function Changes({ task }: { task: Task }): React.JSX.Element {
  const [c, setC] = useState<TaskChanges | null>(null)
  const [editor, setEditor] = useState(false)
  const [removing, setRemoving] = useState(false)
  useEffect(() => void window.bax.editorStatus().then((s) => setEditor(s.found)), [])
  const [open, setOpen] = useState(false)
  const [working, setWorking] = useState('')
  const [error, setError] = useState('')
  const load = (): void => void window.bax.taskChanges(task.team).then(setC)
  // Neu laden, wenn sich Status oder Versuch der Aufgabe ändern (nach jeder Ausführung).
  useEffect(load, [task.id, task.status, task.attempts, task.team])
  const act = (label: string, job: () => Promise<string>): void => {
    setWorking(label)
    setError('')
    void job()
      .then(setError, () => setError('Das hat nicht geklappt. Versuch es noch einmal.'))
      .finally(() => {
        setWorking('')
        load()
      })
  }
  if (!c) return <div className="changes muted">Änderungen werden gelesen</div>
  const plus = c.files.reduce((n, f) => n + f.added, 0)
  const minus = c.files.reduce((n, f) => n + f.removed, 0)
  return (
    <section className="changes" aria-label="Änderungen im Projekt">
      <h3>Änderungen</h3>
      <div className="path">{c.project}</div>
      {c.note && <p className="muted">{c.note}</p>}
      {c.error && (
        <p className="error-text" role="alert">
          {c.error}
        </p>
      )}
      {!c.error && c.files.length === 0 && <p className="muted">Noch keine Änderungen gegenüber {c.base}.</p>}
      {c.files.length > 0 && (
        <>
          <div className="muted mono">
            {c.files.length} {c.files.length === 1 ? 'Datei' : 'Dateien'} · <span className="plus-text">+{plus}</span> <span className="minus-text">−{minus}</span>
          </div>
          <ul className="files">
            {c.files.map((f) => (
              <li key={f.path} title={f.path}>
                <span className="fname">{f.path}</span>
                {f.sensitive ? <span className="minus">geschützt</span> : f.untracked ? <span className="muted">neu</span> : f.binary ? <span className="muted">binär</span> : <><span className="plus">+{f.added}</span><span className="minus">−{f.removed}</span></>}
              </li>
            ))}
          </ul>
        </>
      )}
      {c.files.some((f) => f.sensitive) && (
        <p className="error-text" role="alert">
          Der Branch enthält eine geschützte Datei wie .env. BaxOS pusht ihn so nicht.
        </p>
      )}
      {c.uncommitted > 0 && <p className="muted">{c.uncommitted} {c.uncommitted === 1 ? 'Änderung ist' : 'Änderungen sind'} nicht committet und gehen beim Push nicht mit.</p>}
      {c.worktree && !c.removed && c.path && <p className="muted">Eigene Arbeitskopie, dein Projektordner bleibt unberührt.</p>}
      {c.removed && <p className="muted">Arbeitskopie entfernt. Der Branch {c.branch} bleibt im Repo.</p>}
      <div className="change-actions">
        {c.diff && (
          <button className="btn" onClick={() => setOpen(true)}>
            Diff ansehen
          </button>
        )}
        {editor && c.path && !c.removed && (
          <button className="btn" onClick={() => act('VS Code wird geöffnet', () => window.bax.openTaskInEditor(task.team))}>
            {c.worktree ? 'Arbeitskopie in VS Code öffnen' : 'In VS Code öffnen'}
          </button>
        )}
        {c.approved && !c.pushed && c.files.length > 0 && (
          <button className="btn primary" disabled={!!working} onClick={() => act('Wird gepusht', () => window.bax.pushTask(task.team))}>
            Zu GitHub pushen
          </button>
        )}
        {c.pushed && (
          <button className={c.prUrl ? 'btn' : 'btn primary'} disabled={!!working || !c.repo || (!c.tokenSet && !c.prUrl)} onClick={() => act('Pull Request wird erstellt', () => window.bax.pullRequest(task.team))}>
            {c.prUrl ? 'Pull Request öffnen' : 'Pull Request erstellen'}
          </button>
        )}
      </div>
      {!c.approved && c.files.length > 0 && <p className="muted">Pushen kannst du nach der Freigabe.</p>}
      {c.worktree && !c.removed && c.path && !RUNNING.has(task.status) && (c.pushed || task.status !== 'freigegeben' || c.files.length === 0) && !removing && (
        <button className="btn ghost self-start" onClick={() => setRemoving(true)}>
          Arbeitskopie entfernen
        </button>
      )}
      {removing && (
        <div className="confirm" role="group" aria-label="Arbeitskopie entfernen">
          <p className={(c.unpushed ?? 0) > 0 || c.uncommitted > 0 ? 'error-text' : 'muted'}>
            {(c.unpushed ?? 0) > 0 || c.uncommitted > 0
              ? `In der Arbeitskopie ${[(c.unpushed ?? 0) > 0 ? `liegen ${c.unpushed} nicht gepushte Commits` : '', c.uncommitted > 0 ? `gibt es ${c.uncommitted} nicht committete Änderungen` : ''].filter(Boolean).join(' und ')}. Die Commits bleiben im Branch, offene Änderungen gehen verloren.`
              : 'Die Arbeitskopie wird gelöscht, der Branch bleibt im Repo.'}
          </p>
          <div className="change-actions">
            <button
              className="btn danger"
              onClick={() => {
                setRemoving(false)
                act('Arbeitskopie wird entfernt', () => window.bax.removeWorktree(task.team, (c.unpushed ?? 0) > 0 || c.uncommitted > 0))
              }}
            >
              {(c.unpushed ?? 0) > 0 || c.uncommitted > 0 ? 'Trotzdem entfernen' : 'Entfernen'}
            </button>
            <button className="btn ghost" onClick={() => setRemoving(false)}>
              Abbrechen
            </button>
          </div>
        </div>
      )}
      {c.pushed && !c.prUrl && <p className="muted">Branch {c.branch} ist auf GitHub.</p>}
      {c.pushed && !c.repo && <p className="muted">Das Projekt liegt nicht auf GitHub, einen Pull Request gibt es deshalb nicht.</p>}
      {c.pushed && c.repo && !c.tokenSet && !c.prUrl && <p className="muted">Für den Pull Request fehlt das GitHub-Token unter Verbindungen.</p>}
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
      {open && <DiffView title={`${c.project} · ${c.branch}`} diff={c.diff} truncated={c.truncated} onClose={() => setOpen(false)} onOpenFile={editor && c.path && !c.removed ? (file, line) => void window.bax.openTaskInEditor(task.team, file, line).then((err) => err && setError(err)) : undefined} />}
    </section>
  )
}

/** Diff in Mono, Zeilen mit + und − nur über die Textfarbe gekennzeichnet, dazu das Zeichen selbst. */
function DiffView({ title, diff, truncated, onClose, onOpenFile }: { title: string; diff: string; truncated: boolean; onClose: () => void; onOpenFile?: (file: string, line: number) => void }): React.JSX.Element {
  const close = useRef<HTMLButtonElement>(null)
  useEffect(() => close.current?.focus(), [])
  const lines = diff.split('\n')
  const cls = (l: string): string => (l.startsWith('diff --git') ? 'file' : l.startsWith('+++') || l.startsWith('---') || l.startsWith('index ') ? 'hunk' : l.startsWith('@@') ? 'hunk' : l.startsWith('+') ? 'add' : l.startsWith('-') ? 'del' : '')
  return (
    <div className="diff-backdrop" onClick={onClose}>
      <div className="diff-dialog panel" role="dialog" aria-modal="true" aria-label={`Diff ${title}`} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
        <div className="diff-head">
          <h2>{title}</h2>
          {truncated && <span className="chip state-wartet">gekürzt</span>}
          <button ref={close} type="button" className="icon-btn" aria-label="Diff schließen" title="Schließen (Esc)" onClick={onClose}>
            <X size={16} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </div>
        <div className="diff" tabIndex={0} role="document">
          {lines.map((l, i) => {
            // Dateikopf und Abschnittskopf öffnen die Datei in VS Code, an der Zeile des Abschnitts.
            const file = /^diff --git a\/(.+) b\/(.+)$/.exec(l)?.[2]
            const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(l)
            const current = hunk ? [...lines.slice(0, i)].reverse().map((x) => /^diff --git a\/(.+) b\/(.+)$/.exec(x)?.[2]).find(Boolean) : undefined
            if (onOpenFile && (file || (hunk && current)))
              return (
                <div key={i} className={cls(l)}>
                  <button type="button" className="diff-link" onClick={() => onOpenFile(file ?? current!, hunk ? Number(hunk[1]) : 1)} title="In VS Code öffnen">
                    {l}
                  </button>
                </div>
              )
            return (
              <div key={i} className={cls(l)}>
                {l}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}

/** Kurze Meldung im Verlauf. Technische Angaben (Stufe, Modell, Branch) stehen aufklappbar unter „Details“. */
function NoteLine({ who, text, master }: { who: string; text: string; master: boolean }): React.JSX.Element {
  const { main, details } = splitDetails(text)
  return (
    <div className="note-line">
      <span className="dot" aria-hidden="true" style={{ background: master ? 'var(--text-muted)' : 'var(--role)' }} />
      <span className="grow">
        {/* „Plan steht“ braucht kein zweites „Plan“ davor. */}
        {!main.toLowerCase().startsWith(who.toLowerCase()) && <strong>{who} </strong>}
        {main}
        {details.length > 0 && (
          <details className="tech">
            <summary>Details</summary>
            <span className="mono">{details.join(' · ')}</span>
          </details>
        )}
      </span>
    </div>
  )
}

/** Fehlende Claude-Anmeldung: was los ist, „Erneut versuchen“ ohne Neustart, Sprung zu Verbindungen. */
function LoginError({ latest, onRetry, onOpenConnections }: { latest: boolean; onRetry?: () => void; onOpenConnections: () => void }): React.JSX.Element {
  const [check, setCheck] = useState<'' | 'laeuft' | 'fehlt'>('')
  const again = (): void => {
    setCheck('laeuft')
    void window.bax.health().then(
      (h) => {
        const claude = h.items.find((i) => i.id === 'claude')
        if (claude?.state === 'fehlt') return setCheck('fehlt')
        setCheck('')
        onRetry?.()
      },
      () => {
        setCheck('')
        onRetry?.()
      }
    )
  }
  return (
    <div className="login-error">
      <p className="msg-text">Claude ist auf diesem Rechner nicht angemeldet. Ohne Anmeldung kann das Team nicht arbeiten.</p>
      {latest && (
        <>
          <p className="muted">Die Anmeldung dauert zwei Minuten, die Anleitung steht unter Verbindungen. Danach geht es hier ohne Neustart weiter.</p>
          <div className="change-actions">
            <button className="btn primary" disabled={!onRetry || check === 'laeuft'} onClick={again}>
              {check === 'laeuft' ? 'Wird geprüft' : 'Erneut versuchen'}
            </button>
            <button className="btn" onClick={onOpenConnections}>
              Zu Verbindungen
            </button>
          </div>
          {check === 'fehlt' && (
            <p className="error-text" role="alert">
              Noch nicht angemeldet. Folge den zwei Schritten unter Verbindungen und versuch es dann noch einmal.
            </p>
          )}
        </>
      )}
    </div>
  )
}

function Message({ who, text, color, error, rich, login, onKeep }: { who: string; text: string; color: string; error?: boolean; rich?: boolean; login?: { latest: boolean; onRetry?: () => void; onOpenConnections: () => void }; onKeep?: () => Promise<unknown> }): React.JSX.Element {
  const [kept, setKept] = useState<'' | 'ok' | 'fehler'>('')
  if (login)
    return (
      <div className="msg reply error" role="alert">
        <span className="msg-who">
          <span className="dot" aria-hidden="true" style={{ background: 'var(--error)' }} />
          Anmeldung fehlt
        </span>
        <LoginError {...login} />
        <details className="tech">
          <summary>Details</summary>
          <span className="mono">{text}</span>
        </details>
      </div>
    )
  return (
    <div className={error ? 'msg reply error' : 'msg reply'} role={error ? 'alert' : undefined}>
      <span className="msg-who">
        <span className="dot" aria-hidden="true" style={{ background: error ? 'var(--error)' : color }} />
        {who}
      </span>
      {rich ? (
        <Markdown text={text} />
      ) : error && explainError(text).details ? (
        <>
          <div className="msg-text">{explainError(text).main}</div>
          <details className="tech">
            <summary>Details</summary>
            <span className="mono">{text}</span>
          </details>
        </>
      ) : (
        <div className="msg-text">{text}</div>
      )}
      {onKeep && (
        <button
          className="keep"
          disabled={kept === 'ok'}
          onClick={() =>
            void onKeep().then(
              () => setKept('ok'),
              () => setKept('fehler')
            )
          }
        >
          {kept === 'ok' ? 'Im Board abgelegt' : kept === 'fehler' ? 'Ablegen fehlgeschlagen, noch einmal' : 'Zum Board'}
        </button>
      )}
    </div>
  )
}

/** Formular „Fehler untersuchen“: daraus wird eine Aufgabe mit festem Plan. */
function DebugForm({ project, onClose, onSubmit }: { project: string; onClose: () => void; onSubmit: (r: { fehler: string; schritte: string; erwartet: string }) => Promise<string> }): React.JSX.Element {
  const [fehler, setFehler] = useState('')
  const [schritte, setSchritte] = useState('')
  const [erwartet, setErwartet] = useState('')
  const [error, setError] = useState('')
  const [sending, setSending] = useState(false)
  return (
    <div className="diff-backdrop" onClick={onClose}>
      <form
        className="panel debug-form"
        role="dialog"
        aria-modal="true"
        aria-labelledby="debug-title"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === 'Escape' && onClose()}
        onSubmit={(e) => {
          e.preventDefault()
          if (!fehler.trim() || sending) return
          setSending(true)
          void onSubmit({ fehler, schritte, erwartet })
            .then(setError, () => setError('Die Aufgabe ließ sich nicht starten.'))
            .finally(() => setSending(false))
        }}
      >
        <div className="diff-head flush">
          <h2 id="debug-title">Fehler untersuchen in {project}</h2>
          <button type="button" className="icon-btn" aria-label="Schließen" title="Schließen (Esc)" onClick={onClose}>
            <X size={16} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </div>
        <p className="muted">Das Coding-Team sucht die Ursache, schreibt einen Test, der den Fehler nachstellt, behebt ihn und lässt Tests und Analyse laufen. Es arbeitet in einer eigenen Arbeitskopie, du kannst parallel debuggen.</p>
        <label>
          Fehlermeldung oder Stacktrace
          <textarea className="mono" autoFocus value={fehler} onChange={(e) => setFehler(e.target.value)} placeholder="Einfügen, was die Konsole oder VS Code zeigt" />
        </label>
        <label>
          Schritte zum Nachstellen
          <textarea value={schritte} onChange={(e) => setSchritte(e.target.value)} placeholder="Zum Beispiel: Login öffnen, leeres Passwort, Absenden" />
        </label>
        <label>
          Erwartetes Verhalten
          <textarea value={erwartet} onChange={(e) => setErwartet(e.target.value)} placeholder="Was stattdessen passieren soll" />
        </label>
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
        <div className="change-actions">
          <button className="btn primary" type="submit" disabled={!fehler.trim() || sending}>
            Untersuchung starten
          </button>
          <button className="btn ghost" type="button" onClick={onClose}>
            Abbrechen
          </button>
        </div>
      </form>
    </div>
  )
}
