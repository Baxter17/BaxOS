import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { type LucideIcon } from 'lucide-react'
import { MAX_SEND_CARDS, slugify, TEAMS, type Card, type Arbeit, type ChatMessage, type ChatView, type Plan, type SkillInfo, type Task, type TaskChanges, type TeamDef, type TeamId, type Workflow } from '../../shared/types'
import { acceptFiles, MAX_ATTACHMENTS, ownText, parseAttachmentSection, tooMany, type OutgoingFile } from '../../shared/attachments'
import { referenceSection } from '../../shared/referenz'
import { FileChip, readChatFile, SentFiles, type ChatFile } from './ChatFiles'
import { Markdown } from './Markdown'
import { asset } from './boardMedia'
import { ChatApprovals } from './Master'
import { AutoTextarea, CARD_KIND, Dialog, Disclosure, fmt, IconButton, InfoTip, listDate, Menu, PageHeader, STATUS_LABEL, TeamTile, Tip, useMedia, useOutside } from './ui'
import { absender, explainError, isLoginError, roleName, splitDetails, TEAM_CATEGORY } from './labels'
import { arbeitsDauer, einsetzen, falten, schritteText, schrittZeilen } from '../../shared/schritte'
import { istAblegbar, splitSummary } from '../../shared/facts'
import { useMic } from './Mic'
import { flowFields, FlowForm } from './FlowForm'
import { Facts } from './Facts'
import { RenameField } from './Chats'
import { TodoChip } from './Handover'
import { BlenderShots } from './BlenderShots'
import { StudioKnopf, StudioStand, standSichtbar, useRobloxAnsicht } from './RobloxAnsicht' // ROBLOX-ANSICHT
import { TODO_WORK_TEXT } from '../../shared/todos'
// REMOTE: Cloud-Coding (Umschalter, Stand im Verlauf)
import { CloudLine, loadWhere, saveWhere, WhereChip, type Where } from './Remote'
import { frageMoeglich } from '../../shared/zwischenfrage'
import { anhaltbar, fortsetzbar, HALT_ORT } from '../../shared/anhalten'
import type { TeamProjektSkills } from '../../shared/projektwissenTypes'
import { IconArchive, IconArchiveRestore, IconArrowUp, IconBot, IconBranch, IconBubbleText, IconBug, IconCamera, IconChevronRight, IconChip, IconCircleDot, IconCross, IconDocument, IconDots, IconFilm, IconGlobe, IconGrid, IconLink, IconListChecks, IconMegaphone, IconMotion, IconNote, IconPanelRight, IconPause, IconPencil, IconPicture, IconPlay, IconPlug, IconPlus, IconPuzzle, IconReceipt, IconSearch, IconShieldAlert, IconShieldCheck, IconSpark, IconStop, IconTick, IconUpload } from './icons'

interface Props {
  /** null = Chat ohne Team, der beim Master auf die Wahl wartet. */
  team: TeamDef | null
  /** null = noch kein Chat in diesem Team: die erste Nachricht legt ihn an. */
  chat: ChatView | null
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
  { id: 'auto', label: 'Automatisch', hint: 'Plan entscheidet' },
  { id: 'standard', label: 'Standard', hint: 'meiste Aufgaben' },
  { id: 'stark', label: 'Stark', hint: 'schwere Aufgaben' }
]

/** Symbole für Verbindungen und Konten. Unbekanntes bekommt den Stecker. */
/** Modus des Eingabefelds, solange eine Aufgabe dieses Chats läuft, pausiert oder wartet. */
type Modus = 'master' | 'aenderung' | 'auftrag'
const MODI: Record<Modus, { label: string; icon: LucideIcon; hint: string }> = {
  master: { label: 'Nachricht', icon: IconBubbleText, hint: 'beantwortet Fragen, nimmt Änderungen mit' },
  aenderung: { label: 'Änderung', icon: IconPencil, hint: 'gilt sofort, Fertiges bleibt' },
  auftrag: { label: 'Auftrag', icon: IconListChecks, hint: 'startet nach der laufenden Aufgabe' }
}
const LINK_ICON: Record<string, LucideIcon> = { meta: IconMegaphone, lexware: IconReceipt, motion: IconFilm, chrome: IconGlobe, github: IconBranch, instagram: IconCamera, tiktok: IconNote, youtube: IconPlay, chatgpt: IconBot, gemini: IconBot }
const KIND_ICON: Record<Card['kind'], LucideIcon> = { image: IconPicture, url: IconLink, text: IconDocument, artifact: IconDocument, video: IconPicture, model: IconDocument }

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

/** Entwürfe je Chat, damit ein Wechsel nichts verliert. Datei-Anhänge gehören dazu. */
const drafts = new Map<string, string>()
const fileDrafts = new Map<string, ChatFile[]>()

/**
 * Vorausgefüllter Auftrag für den nächsten Chat eines Teams, etwa aus „Einem Team geben“ im Board. Er wird beim
 * Öffnen ins Eingabefeld gelegt, die Karte hängt an; gesendet wird erst, wenn du es willst.
 */
const prefills = new Map<TeamId, { text: string; cards: Card[] }>()
export function prefillChat(team: TeamId, text: string, cards: Card[] = []): void {
  prefills.set(team, { text, cards: cards.slice(0, MAX_SEND_CARDS) })
}

/** Rechte Leiste im Chat: standardmäßig schlank, aufgeklappt gemerkt (über alle Chats). */
const RAIL_KEY = 'baxos.chat.leiste'
const loadRail = (): boolean | null => {
  const v = localStorage.getItem(RAIL_KEY)
  return v === 'offen' ? true : v === 'schlank' ? false : null
}

export function Chat({ team, chat, onSend, onOpenConnections }: Props): React.JSX.Element | null {
  if (!team) return chat ? <MasterChat chat={chat} /> : null
  return <TeamChat team={team} chat={chat} onSend={onSend} onOpenConnections={onOpenConnections} />
}

/** AUFTRAG: Zeile, solange die Aufgabe auf Aufträge an andere Teams wartet. */
function waitsFor(task: Task): string {
  const names = [...new Set((task.auftraege ?? []).filter((i) => i.state === 'laeuft').map((i) => TEAMS.find((t) => t.id === i.team)?.name ?? i.team))]
  return names.length ? `Wartet auf das ${names.join('- und das ')}-Team` : 'Wartet auf ein anderes Team'
}

const UHR = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' })

/** EINE ZEILE: was gerade passiert, in einem Satz. */
function jetztTitel(task: Task | null, halting: boolean, schreibt: boolean, arbeit?: Arbeit): string {
  if (halting) return 'Wird angehalten'
  if (!task) return 'Arbeitet'
  if (task.paused) return task.paused.reason.replace(/\.$/, '')
  if (task.auftragWarten) return waitsFor(task)
  if (schreibt && task.status !== 'pruefung' && task.status !== 'freigegeben') return 'Schreibt dir'
  // Nach dem Ergebnis pflegt BaxOS noch das Gedächtnis.
  if (task.status === 'freigegeben') return 'Merkt sich, was wichtig war'
  if (task.status === 'planung') return 'Liest deine Nachricht'
  if (arbeit?.jetzt) return arbeit.jetzt
  return ({ ausfuehrung: 'Denkt nach', nachbessern: 'Bessert nach', pruefung: 'Prüft das Ergebnis', cloud: 'Arbeitet in der Cloud' } as Partial<Record<Task['status'], string>>)[task.status] ?? 'Arbeitet'
}

/**
 * EINE ZEILE statt Protokoll: was das Team gerade tut, mit Dauer und Zahl der Schritte. Ein Klick zeigt die Schritte in
 * normaler Sprache. Ist die Arbeit fertig, bleibt „Gearbeitet“ zugeklappt stehen.
 */
function ArbeitsZeile({ arbeit, titel, seit, wartet }: { arbeit?: Arbeit; titel?: string; seit?: string; wartet?: boolean }): React.JSX.Element {
  const fertig = !!arbeit?.fertig
  const von = Date.parse(arbeit?.von ?? seit ?? '')
  const [jetzt, setJetzt] = useState(() => Date.now())
  useEffect(() => {
    if (fertig) return
    const t = setInterval(() => setJetzt(Date.now()), 1000)
    return () => clearInterval(t)
  }, [fertig])
  const ms = (fertig && arbeit?.bis ? Date.parse(arbeit.bis) : jetzt) - von
  const meta = [Number.isFinite(ms) ? arbeitsDauer(ms) : '', arbeit?.anzahl ? schritteText(arbeit.anzahl) : ''].filter(Boolean).join(' · ')
  const zeilen = arbeit ? schrittZeilen(arbeit.schritte) : []
  const kopf = (
    <>
      {fertig ? <IconTick size={14} strokeWidth={2} aria-hidden="true" className="arbeit-ok" /> : <span className="tl-lamp" aria-hidden="true" />}
      <span className="arbeit-titel" role={fertig ? undefined : 'status'}>{fertig ? 'Gearbeitet' : titel}</span>
      {meta && (
        <span className="arbeit-meta num" aria-live="off">
          {meta}
        </span>
      )}
    </>
  )
  const klasse = wartet && !fertig ? 'arbeit wait' : 'arbeit'
  if (!zeilen.length) return <div className={klasse}><div className="arbeit-kopf">{kopf}</div></div>
  return (
    <details className={klasse}>
      <summary className="arbeit-kopf">
        {kopf}
        <IconChevronRight size={16} strokeWidth={1.5} aria-hidden="true" className="disclosure-chev" />
      </summary>
      <ol className="arbeit-schritte" aria-live="off">
        {zeilen.map((z, i) => (
          <li key={i}>
            <span className="num">{UHR.format(new Date(z.at))}</span>
            <span>{z.text}</span>
          </li>
        ))}
      </ol>
    </details>
  )
}

function TeamChat({ team, chat, onSend, onOpenConnections }: Props & { team: TeamDef }): React.JSX.Element | null {
  const chatId = chat?.id
  const hidden = false
  const [messages, setMessages] = useState<ChatMessage[] | null>(null)
  const [task, setTask] = useState<Task | null>(null)
  const [draft, setDraftState] = useState(() => drafts.get(chatId ?? `neu-${team.id}`) ?? '')
  const setDraft = useCallback(
    (v: string) => {
      drafts.set(chatId ?? `neu-${team.id}`, v)
      setDraftState(v)
    },
    [chatId, team.id]
  )
  const stand = useRef<Task['status'] | null>(null)
  const [renaming, setRenaming] = useState(false)
  const [menu, setMenu] = useState(false)
  const menuBtn = useRef<HTMLButtonElement>(null)
  // Läuft gerade die Aufgabe dieses Chats? Aufgaben anderer Chats laufen parallel und halten hier nichts auf.
  const running = chat?.state === 'arbeitet'
  // Auch eine pausierte Aufgabe (wartet auf deine Freigabe) läuft noch: neue Nachrichten reihen sich dahinter ein.
  const occupied = running || !!task?.paused
  // ZWISCHENFRAGE: Läuft, pausiert oder wartet die Aufgabe dieses Chats, geht eine Nachricht an den Master. Er
  // beantwortet Fragen und gibt Änderungen selbst ans Team (die Aufgabe macht damit weiter). „Änderung“ geht ohne
  // den Master direkt ans Team, „Auftrag“ reiht sich wie bisher ein.
  const canAsk = !!chatId && (occupied || frageMoeglich(task))
  const [modeChoice, setModeChoice] = useState<Modus | null>(null)
  // Neue Aufgabe oder Aufgabe vorbei: der Modus fällt auf den Standard zurück (Master, solange sie läuft).
  useEffect(() => setModeChoice(null), [canAsk, task?.id])
  const modus: Modus = canAsk ? (modeChoice ?? 'master') : 'auftrag'
  const asking = modus !== 'auftrag'
  // ANHALTEN: Die Aufgabe dieses Chats ist angehalten oder nach einem Neustart fortsetzbar. Neues reiht sich ein.
  const halted = fortsetzbar(task)
  // „Anhalten“ gedrückt, der laufende Schritt läuft noch aus.
  const [halting, setHalting] = useState(false)
  useEffect(() => {
    if (!task || !anhaltbar(task)) setHalting(false)
  }, [task])
  // Auch während einer offenen Freigabe: wer ausschalten will, muss sie nicht erst beantworten.
  const canHalt = (running || !!task?.paused) && anhaltbar(task)
  const [live, setLive] = useState('')
  // In schmalen Fenstern bekommt der Chat den Platz, der Ablauf ist einen Klick entfernt.
  const narrow = useMedia('(max-width: 1099px)')
  const [choice, setChoiceState] = useState<boolean | null>(loadRail)
  const setChoice = (v: boolean): void => {
    localStorage.setItem(RAIL_KEY, v ? 'offen' : 'schlank')
    setChoiceState(v)
  }
  // ROBLOX-ANSICHT: „In Studio öffnen“ in den Chats des Roblox-Teams.
  const ansicht = useRobloxAnsicht(team.id === 'roblox')
  const [project, setProject] = useState<{ name: string; mode: string } | null>(null)
  const [debug, setDebug] = useState(false)
  const [skills, setSkills] = useState<SkillInfo[]>([])
  // PROJEKTWISSEN: Skills und Befehle aus .claude des Projekts, mit /name verbindlich.
  const [projSkills, setProjSkills] = useState<TeamProjektSkills | null>(null)
  const [flows, setFlows] = useState<Workflow[]>([])
  const [links, setLinks] = useState<{ id: string; label: string }[]>([])
  const [attached, setAttached] = useState<Card[]>([])
  const draftKey = chatId ?? `neu-${team.id}`
  const [files, setFilesState] = useState<ChatFile[]>(() => fileDrafts.get(draftKey) ?? [])
  const setFiles = useCallback(
    (f: (x: ChatFile[]) => ChatFile[]): void => {
      const next = f(fileDrafts.get(draftKey) ?? [])
      fileDrafts.set(draftKey, next)
      setFilesState(next)
    },
    [draftKey]
  )
  const [fileError, setFileError] = useState('')
  const [model, setModel] = useState<Model>('auto')
  // REMOTE: „Lokal | Cloud“, gemerkt je Chat.
  const [where, setWhereState] = useState<Where>(() => loadWhere(chatId))
  useEffect(() => setWhereState(loadWhere(chatId)), [chatId])
  const setWhere = (w: Where): void => {
    saveWhere(chatId, w)
    setWhereState(w)
  }
  const [error, setError] = useState('')
  const [flowAsk, setFlowAsk] = useState<{ flow: Workflow; values: Record<string, string> } | null>(null)
  // Ohne eigene Wahl bleibt die Leiste schlank; in schmalen Fenstern immer, bis du sie öffnest.
  const [narrowOpen, setNarrowOpen] = useState(false)
  const panel = narrow ? narrowOpen : (choice ?? false)
  const togglePanel = (v: boolean): void => (narrow ? setNarrowOpen(v) : setChoice(v))
  const end = useRef<HTMLDivElement>(null)
  const unten = useRef(true)
  const input = useRef<HTMLTextAreaElement>(null)

  const loadLibrary = useCallback(() => {
    void window.bax.skills().then((x) => setSkills(x.filter((s) => s.team === team.id)))
    void window.bax.projektSkills(team.id).then(setProjSkills)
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
    if (chatId) {
      void window.bax.chatHistory(chatId).then(setMessages)
      void window.bax.chatTask(chatId).then(setTask)
    } else setMessages([])
    return window.bax.onAgentEvent((e) => {
      if (e.team !== team.id) return
      // Meldungen anderer Chats desselben Teams gehören nicht hierher.
      if (e.type !== 'idle' && e.chatId !== chatId) return
      if (e.type === 'delta') setLive((l) => l + e.text)
      else if (e.type === 'message') {
        setMessages((m) => einsetzen(m ?? [], e.message))
        // Der eben geschriebene Text steht jetzt als Nachricht oder Schritt da. Prüfung und Abschluss ändern daran nichts.
        const a = e.message.arbeit
        if ((a && !a.fertig && a.schritte.at(-1)?.art !== 'pruefen') || (e.message.role === 'assistant' && !e.message.frage)) setLive('')
      } else if (e.type === 'task') {
        setTask(e.task)
        // Das Geschriebene bleibt während der Prüfung stehen und wird dann zum Ergebnis. Bessert das Team nach, verschwindet es.
        const s = e.task.status
        if (!['planung', 'ausfuehrung', 'nachbessern', 'pruefung', 'freigegeben'].includes(s) || (s === 'nachbessern' && stand.current !== s)) setLive('')
        stand.current = s
      } else setLive('')
    })
  }, [team.id, chatId])

  // Projekt, Skills, Workflows und Verbindungen bestimmen, was das Eingabefeld anbietet.
  useEffect(() => {
    if (hidden) return
    void window.bax.teamProject(team.id).then(setProject)
    loadLibrary()
    loadLinks()
    const offLib = window.bax.onLibraryChanged(loadLibrary)
    const offImg = window.bax.onImagesChanged(loadLinks)
    const offWissen = window.bax.onProjektWissenChanged(loadLibrary)
    return () => {
      offLib()
      offImg()
      offWissen()
    }
  }, [hidden, team.id, loadLibrary, loadLinks])

  // Der Verlauf folgt dem Ende nur, solange Thomas dort steht. Liest er weiter oben, springt nichts weg.
  // Eine eigene Nachricht und ein neu geöffneter Chat holen das Ende zurück.
  useEffect(() => {
    unten.current = true
  }, [chatId, hidden, messages?.findLast((m) => m.role === 'user')?.id])
  useEffect(() => {
    if (!hidden && unten.current) end.current?.scrollIntoView({ block: 'end' })
  }, [messages, live, hidden])
  // Wird der Verlauf niedriger (Freigabekarte, Warteschlange), bleibt die unterste Zeile sichtbar.
  useEffect(() => {
    const el = end.current?.closest('.thread')
    if (hidden || !el) return
    const o = new ResizeObserver(() => {
      if (unten.current) end.current?.scrollIntoView({ block: 'end' })
    })
    o.observe(el)
    return () => o.disconnect()
  }, [hidden, chatId])

  // Beim Öffnen des Chats steht der Cursor im Eingabefeld. Ein vorausgefüllter Auftrag (Board) kommt zuerst hinein.
  useEffect(() => {
    if (hidden) return
    const pre = prefills.get(team.id)
    if (pre) {
      prefills.delete(team.id)
      setDraft(pre.text)
      setAttached(pre.cards)
      requestAnimationFrame(() => {
        input.current?.focus()
        input.current?.setSelectionRange(pre.text.length, pre.text.length)
      })
    } else input.current?.focus()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hidden, team.id])

  const commands = useMemo<Command[]>(
    () => [
      ...skills.map((s) => ({ kind: 'skill' as const, slug: s.slug, name: s.name, hint: s.description, id: s.slug })),
      // PROJEKTWISSEN: Skills und Befehle des Projekts, gleichnamige BaxOS-Skills gehen vor.
      ...projektAuswahl(projSkills)
        .filter((e) => !skills.some((s) => s.slug === e.name.toLowerCase()))
        .map((e) => ({ kind: 'skill' as const, slug: e.name.toLowerCase(), name: e.name, hint: `Projekt ${projSkills?.project ?? ''}: ${e.description}`, id: `projekt:${e.name}` })),
      ...flows.map((w) => ({ kind: 'workflow' as const, slug: flowSlug(w), name: w.name, hint: `Workflow, ${w.runs === 1 ? 'ein Lauf' : `${fmt.format(w.runs)} Läufe`}`, id: w.id }))
    ],
    [skills, flows, projSkills]
  )

  if (hidden) return null

  const send = (text: string, options?: Parameters<typeof window.bax.send>[2]): Promise<string> => {
    onSend(team.id)
    return window.bax.send(team.id, text, options, chatId)
  }
  /** Gewählte, gezogene oder eingefügte Dateien. Sie warten hier als Anhang, eine Board-Karte entsteht nicht. */
  const addFiles = (list: File[]): void => {
    const { accepted, error: why } = acceptFiles(files.length, list)
    setFileError(why)
    void Promise.all(accepted.map(readChatFile)).then((read) => {
      const ok = read.filter((r): r is ChatFile => typeof r !== 'string')
      const bad = read.filter((r): r is string => typeof r === 'string')
      // Beim Lesen können schon weitere dazugekommen sein: die Grenze gilt für alle zusammen.
      if ((fileDrafts.get(draftKey) ?? []).length + ok.length > MAX_ATTACHMENTS) bad.push(tooMany)
      setFiles((f) => [...f, ...ok].slice(0, MAX_ATTACHMENTS))
      if (bad.length) setFileError([why, ...bad].filter(Boolean).join(' '))
    })
  }
  const submit = (): void => {
    const text = draft.trim()
    if (!text) return
    setError('')
    setFileError('')
    if (asking && chatId) {
      if (files.length || attached.length) return setFileError('Anhänge und Karten gehen mit einem Auftrag, nicht mit einer Nachricht zwischendurch.')
      void window.bax.ask(team.id, text, chatId, modus === 'aenderung' ? 'aenderung' : undefined).then((err) => err && setError(err))
      setDraft('')
      input.current?.focus()
      return
    }
    const flow = flows.find((w) => named(text).includes(flowSlug(w)))
    const cards = attached.map((c) => c.id)
    if (flow && files.length) return setFileError('Datei-Anhänge gehen mit einer Aufgabe, nicht mit einem Workflow.')
    if (files.length) {
      if (where === 'cloud' && project) return setFileError('Datei-Anhänge gehen nur lokal. Stell auf „Lokal“ um.')
      // Der Main legt die Dateien beim Chat ab. Klappt das nicht, kommen Text und Anhänge zurück ins Feld.
      const kept = files
      const keptCards = attached
      const failed = (err: string): void => {
        if (!err) return
        setFileError(err)
        const typed = drafts.get(draftKey)?.trim()
        setDraft(typed ? `${text}\n${typed}` : text)
        setFiles((f) => [...kept, ...f].slice(0, MAX_ATTACHMENTS))
        setAttached((c) => (c.length ? c : keptCards))
      }
      void send(text, { model: model === 'auto' ? undefined : model, cards, files: kept.map((f) => f.out) }).then(failed, () => failed('Die Anhänge ließen sich nicht ablegen.'))
      setDraft('')
      setAttached([])
      setFiles(() => [])
      input.current?.focus()
      return
    }
    if (flow) {
      // Ein Workflow läuft mit dem übrigen Text als Eingabe, angehängte Karten gehen mit.
      const rest = text.replace(new RegExp(`(^|\\s)/${flowSlug(flow)}(?=\\s|$)`, 'i'), ' ').trim()
      const refs = attached.length ? `\n\n${referenceSection(attached)}` : ''
      const fields = flowFields(flow)
      if (fields.length > 1) {
        // Mehrere Platzhalter: Werte einzeln abfragen, der übrige Text füllt {{eingabe}}.
        setFlowAsk({ flow, values: { [fields[0]]: rest + refs } })
        return
      }
      if (occupied) return setError('In diesem Chat läuft gerade eine Aufgabe. Workflows starten danach.')
      if (halted) return setError('Die Aufgabe in diesem Chat ist angehalten. Workflows starten nach ihr oder in einem neuen Chat.')
      void window.bax.runWorkflow(flow.id, team.id, { [fields[0]]: rest + refs }).then((err) => (err ? setError(err) : onSend(team.id)))
    } else void send(text, { model: model === 'auto' ? undefined : model, cards, ...(where === 'cloud' && project ? { where } : {}) })
    setDraft('')
    setAttached([])
    input.current?.focus()
  }

  const halt = (): void => {
    if (!chatId || halting) return
    setHalting(true)
    void window.bax.halt(team.id, chatId).then((err) => {
      if (!err) return
      setHalting(false)
      setError(err)
    })
  }
  const resume = (): Promise<void> => (chatId ? window.bax.resume(team.id, chatId).then((err) => setError(err)) : Promise.resolve())

  const color = `var(${team.colorVar})`
  const who = (m: ChatMessage): string => absender(team.name, m.role, m.who)
  // EINE ZEILE: Protokollzeilen alter Chats sind zusammengeklappt, die laufende Arbeit steht ganz unten.
  const verlauf = useMemo(() => (messages ? falten(messages) : null), [messages])
  const letzte = verlauf?.[verlauf.length - 1]
  const offen = letzte?.arbeit && !letzte.arbeit.fertig ? letzte.arbeit : undefined
  // „Erneut versuchen“ nach einem Fehler: die letzte eigene Nachricht noch einmal senden, ohne Neustart.
  const lastUser = [...(messages ?? [])].reverse().find((m) => m.role === 'user' && !m.frage)
  const lastError = [...(messages ?? [])].reverse().find((m) => m.role === 'error')
  const retryFiles = (text: string): { files: OutgoingFile[] } | undefined => {
    const list = parseAttachmentSection(text)
    return list.length ? { files: list.map((f) => ({ name: f.name, path: f.path })) } : undefined
  }
  const retry = lastUser && !occupied ? (): void => void send(ownText(lastUser.text), retryFiles(lastUser.text)).then(setError) : undefined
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
  const empty = messages?.length === 0 && !live && !running
  return (
    <>
      <PageHeader crumb={`Teams / ${team.name}`} title={chat?.title ?? 'Neuer Chat'} lead={<TeamTile team={team.id} travel />} bar={team.id === 'roblox' && standSichtbar(ansicht) ? <StudioStand z={ansicht} /> : undefined}>
        {team.id === 'roblox' && <StudioKnopf z={ansicht} />}
        {renaming && chat && <RenameField chat={chat} className="rename-form header-rename" onDone={() => setRenaming(false)} />}
        <TodoChip
          n={chat?.todos}
          onClick={() => {
            // Leiste zeigen und zu den Todos springen.
            togglePanel(true)
            requestAnimationFrame(() => {
              const h = document.getElementById(`fk-${team.id}-todos-h`)
              h?.scrollIntoView({ block: 'start' })
              h?.querySelector('button')?.focus()
            })
          }}
        />
        {chat && (
          <div className="menu-anchor">
            <Tip text="Umbenennen, archivieren, anderes Team">
              <button ref={menuBtn} type="button" className="icon-btn" aria-label="Chat-Aktionen" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu((m) => !m)}>
                <IconDots size={16} strokeWidth={1.5} aria-hidden="true" />
              </button>
            </Tip>
            {menu && (
              <Menu
                label="Chat-Aktionen"
                className="down-right"
                items={[
                  { id: 'rename', label: 'Umbenennen', icon: IconPencil },
                  { id: 'archive', label: chat.archived ? 'Aus dem Archiv holen' : 'Archivieren', icon: chat.archived ? IconArchiveRestore : IconArchive },
                  ...TEAMS.filter((t) => t.id !== team.id).map((t, i) => ({ id: `move:${t.id}`, label: t.name, group: i === 0 ? (chat.started ? 'Abbrechen und im anderen Team neu starten' : 'In anderes Team verschieben') : undefined, lead: <TeamTile team={t.id} size="s" /> }))
                ]}
                onClose={(restore) => {
                  setMenu(false)
                  if (restore) menuBtn.current?.focus()
                }}
                onSelect={(id) => {
                  setMenu(false)
                  if (id === 'rename') setRenaming(true)
                  else if (id === 'archive') void window.bax.archiveChat(chat.id, !chat.archived)
                  else if (id.startsWith('move:')) void window.bax.moveChat(chat.id, id.slice(5) as TeamId).then((err) => err && setError(err))
                }}
              />
            )}
          </div>
        )}
        <IconButton icon={IconPanelRight} label={panel ? 'Leiste einklappen' : 'Leiste aufklappen'} aria-pressed={panel} aria-controls="chat-side" onClick={() => togglePanel(!panel)} />
      </PageHeader>
      <div className="chat-layout">
        <section className="chat" aria-label={`Chat ${chat?.title ?? team.name}, ${team.name}`}>
          <div className="thread" aria-live="polite" onScroll={(e) => (unten.current = e.currentTarget.scrollHeight - e.currentTarget.scrollTop - e.currentTarget.clientHeight < 60)}>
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
                  onExample={(text) => {
                    setDraft(text)
                    requestAnimationFrame(() => {
                      input.current?.focus()
                      input.current?.setSelectionRange(text.length, text.length)
                    })
                  }}
                />
              )}
              {verlauf?.map((m) =>
                m.arbeit ? (
                  m.arbeit.fertig && <ArbeitsZeile key={m.id} arbeit={m.arbeit} />
                ) :                 m.id === chat?.routed?.messageId ? (
                  <RoutedLine key={m.id} chat={chat} team={team} text={m.text} onError={setError} />
                ) : m.role === 'note' && m.images?.length ? (
                  <BlenderShots key={m.id} m={m} />
                ) : m.role === 'note' ? (
                  <NoteLine key={m.id} who={who(m) === team.name ? '' : who(m)} text={m.text} master={m.who === 'Master'} at={m.at} />
                ) : m.role === 'user' ? (
                  <div key={m.id} className={m.frage ? 'msg mine frage' : 'msg mine'}>
                    <span className="sr-only">Du: </span>
                    {m.frage && <span className="msg-frage">{m.aenderung ? 'Änderung' : 'Zwischendurch'}</span>}
                    <div className="msg-text">{withCommands(ownText(m.text))}</div>
                    <AttachedCards text={m.text} />
                    <SentFiles text={m.text} />
                  </div>
                ) : (
                  <Message
                    key={m.id}
                    at={m.at}
                    team={team.id}
                    who={who(m)}
                    text={m.text}
                    rich={m.role === 'assistant'}
                    flach={!!m.who || !!m.zwischen}
                    color={m.who ? 'var(--role)' : color}
                    error={m.role === 'error'}
                    login={m.role === 'error' && isLoginError(m.text) ? { latest: m.id === lastError?.id, onRetry: retry, onOpenConnections: () => onOpenConnections('claude') } : undefined}
                    onKeep={
                      // BOARD: nur bei echten Ergebnissen (Skript, Caption, langer Text), nicht unter jeder Antwort.
                      m.role === 'assistant' && !m.who && !m.zwischen && istAblegbar(m.text)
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
              {task && <CloudLine task={task} />}
              {task && halted && <HaltLine task={task} onResume={resume} onDiscard={() => void window.bax.cancel(team.id, chatId)} />}
              {live && <Message who={team.name} text={live} color={color} rich flach team={team.id} live={task?.status === 'pruefung' ? 'wird geprüft' : 'schreibt'} />}
              {(running || offen) && <ArbeitsZeile key="jetzt" arbeit={offen} titel={jetztTitel(task, halting, !!live, offen)} seit={task?.agents?.find((a) => a.state === 'arbeitet')?.seit} wartet={halting || !!task?.paused || !!task?.auftragWarten} />}
              <div ref={end} />
            </div>
          </div>
          {chat && chat.queued.length > 0 && (
            <section className="queue" aria-label="Warteschlange">
              <div className="muted">
                {chat.queued.length === 1 ? (halted ? `Wartet, startet nach der ${task?.status === 'angehalten' ? 'angehaltenen' : 'unterbrochenen'} Aufgabe` : 'Wartet, startet nach der laufenden Aufgabe') : `${chat.queued.length} Nachrichten warten, sie starten nacheinander`}
              </div>
              <ul>
                {chat.queued.map((q) => (
                  <li key={q.id}>
                    <span className="dot" aria-hidden="true" />
                    <span className="grow ellipsis" title={q.text}>
                      {ownText(q.text)}
                    </span>
                    <button type="button" className="btn ghost compact" onClick={() => void window.bax.unqueue(team.id, q.id)}>
                      Entfernen
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <ChatApprovals team={team.id} chatId={chatId} />
          <Composer
            team={team}
            inputRef={input}
            draft={draft}
            setDraft={setDraft}
            busy={occupied}
            canCancel={running}
            canHalt={canHalt}
            halting={halting}
            onHalt={halt}
            halted={halted}
            onResume={() => void resume()}
            canAsk={canAsk}
            modus={modus}
            setModus={setModeChoice}
            commands={commands}
            skills={skills}
            projekt={projSkills}
            attached={attached}
            setAttached={setAttached}
            files={files}
            fileError={fileError}
            onAddFiles={addFiles}
            onRemoveFile={(id) => (setFiles((f) => f.filter((x) => x.id !== id)), setFileError(''))}
            model={model}
            setModel={setModel}
            where={where}
            setWhere={setWhere}
            links={links}
            project={project?.name}
            error={error}
            onSubmit={submit}
            onCancel={() => void window.bax.cancel(team.id, chatId)}
            onInsert={insert}
            onDebug={() => setDebug(true)}
            onOpenConnections={onOpenConnections}
          />
        </section>
        <div id="chat-side" className={panel ? 'chat-side open' : 'chat-side'}>
          {panel ? (
            <Facts team={team} task={task} links={links} changes={task?.workspace ? <Changes task={task} /> : undefined} chatId={chatId} busy={occupied} onWorkTodos={() => void send(TODO_WORK_TEXT)} />
          ) : (
            <FactsRail team={team} task={task} running={running} todos={chat?.todos ?? 0} onOpen={() => togglePanel(true)} />
          )}
        </div>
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

/**
 * Erste Zeile im verteilten Chat: wer verteilt hat und warum, mit „Anderes Team“. Vor Beginn der Ausführung
 * wandern Chat und Aufgabe, danach heißt es „Abbrechen und im anderen Team neu starten“.
 */
function RoutedLine({ chat, team, text, onError }: { chat: ChatView; team: TeamDef; text: string; onError: (e: string) => void }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [up, setUp] = useState(false)
  const btn = useRef<HTMLButtonElement>(null)
  // Nach oben öffnen, wenn unter der Zeile im Verlauf zu wenig Platz ist.
  const toggle = (): void => {
    const b = btn.current?.getBoundingClientRect()
    const box = btn.current?.closest('.thread')?.getBoundingClientRect()
    setUp(!!b && !!box && box.bottom - b.bottom < 240)
    setOpen((o) => !o)
  }
  return (
    <div className="routed-line">
      <NoteLine who="Master" text={text} master />
      <div className="routed-move">
        <button ref={btn} type="button" className="btn ghost compact" aria-haspopup="menu" aria-expanded={open} onClick={toggle}>
          Anderes Team
        </button>
        {open && (
          <Menu
            label={chat.started ? 'Abbrechen und im anderen Team neu starten' : 'In anderes Team verschieben'}
            className={up ? 'up' : undefined}
            items={TEAMS.filter((t) => t.id !== team.id).map((t, i) => ({ id: t.id, label: t.name, group: i === 0 ? (chat.started ? 'Abbrechen und im anderen Team neu starten' : 'Verschieben zu') : undefined, lead: <TeamTile team={t.id} size="s" /> }))}
            onClose={(restore) => {
              setOpen(false)
              if (restore) btn.current?.focus()
            }}
            onSelect={(id) => {
              setOpen(false)
              void window.bax.moveChat(chat.id, id as TeamId).then((err) => err && onError(err))
            }}
          />
        )}
      </div>
    </div>
  )
}

/** Chat ohne Team: der Auftrag wartet, der Master wählt gerade oder fragt mit Team-Chips. */
function MasterChat({ chat }: { chat: ChatView }): React.JSX.Element {
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [error, setError] = useState('')
  useEffect(() => {
    const load = (): void => void window.bax.chatHistory(chat.id).then(setMessages)
    load()
    return window.bax.onChatsChanged(load)
  }, [chat.id])
  return (
    <>
      <PageHeader crumb="Master" title={chat.title} />
      <div className="chat-layout">
        <section className="chat" aria-label={`Chat ${chat.title}, beim Master`}>
          <div className="thread" aria-live="polite">
            <div className="thread-col">
              {chat.pending && (
                <div className="msg mine pending-msg">
                  <span className="sr-only">Du: </span>
                  <div className="msg-text">{chat.pending}</div>
                </div>
              )}
              {messages.map((m) => (m.role === 'note' && !(chat.pending && !chat.routing && m.text === 'Welches Team soll das machen?') ? <NoteLine key={m.id} who={roleName(m.role, m.who)} text={m.text} master={m.who === 'Master'} /> : null))}
              {chat.routing && (
                <div className="note-line" role="status">
                  <span className="dot live" aria-hidden="true" />
                  <span>Der Master wählt das Team</span>
                </div>
              )}
              {!chat.routing && chat.pending && (
                <section className="pick-team" aria-labelledby={`pick-${chat.id}`}>
                  <h2 id={`pick-${chat.id}`}>Welches Team soll das machen?</h2>
                  <div className="target-chips" role="group" aria-labelledby={`pick-${chat.id}`}>
                    {TEAMS.map((t) => (
                      <button key={t.id} type="button" className="target-chip" onClick={() => void window.bax.moveChat(chat.id, t.id).then((e) => e && setError(e))}>
                        <TeamTile team={t.id} size="s" />
                        {t.name}
                      </button>
                    ))}
                  </div>
                  {error && (
                    <p className="error-text" role="alert">
                      {error}
                    </p>
                  )}
                </section>
              )}
            </div>
          </div>
        </section>
      </div>
    </>
  )
}

/** Beispiele je Team für den leeren Chat: ein Klick setzt den Text ins Eingabefeld, gesendet wird erst mit Enter. */
const EXAMPLES: Record<TeamId, string[]> = {
  coding: ['Login-Maske um ein Feld für die E-Mail ergänzen', 'Fehlermeldung beim Speichern untersuchen', 'Tests für die Mietübersicht schreiben'],
  design: ['Drei Varianten für die Startseite skizzieren', 'Leeren Zustand der Mieterliste gestalten', 'Abstände und Farben als Design-Tokens ordnen'],
  marketing: ['Drei Hooks für Instagram-Reels zu Nebenkosten', 'Landingpage-Text für private Vermieter', 'Anzeigentext für das Mahnwesen'],
  content: ['Newsletter für Bestandskunden im Januar', 'Blogartikel: Nebenkostenabrechnung in fünf Schritten', 'Redaktionsplan Dezember für Instagram'],
  assistenz: ['Plane meine Woche mit drei Besichtigungen', 'Fasse die offenen Mieteranfragen zusammen', 'Recherchiere den Mietspiegel meiner Stadt'],
  baxos: ['Ein Kürzel für die Befehlspalette ergänzen', 'Leeren Zustand im Board verbessern', 'Tests für die Übersicht ergänzen'],
  '3d': ['Kamerafahrt über einen Schreibtisch mit Handy, 6 Sekunden', 'Das ImmoMVP-Logo als 3D-Objekt, langsam drehend', 'Pastellraum mit schwebenden Rechnungen als Clip'],
  roblox: ['Zeig mir per Screenshot den Stand in Studio', 'Einen Fehler aus der Konsole finden und beheben', 'Eine neue Putz-Aufgabe im Hotel als Skript bauen']
}

/** Leerer Chat: Teamkachel, was das Team kann, Beispiele als Chips und echte Einstiege (Workflows, Skills, Fehler untersuchen). */
function ChatStart({ team, flows, skills, project, onCommand, onDebug, onExample }: { team: TeamDef; flows: Workflow[]; skills: SkillInfo[]; project?: string; onCommand: (slug: string) => void; onDebug: () => void; onExample: (text: string) => void }): React.JSX.Element {
  const entries: { key: string; icon: LucideIcon; title: string; hint: string; run: () => void }[] = []
  if (project) entries.push({ key: 'debug', icon: IconBug, title: 'Fehler untersuchen', hint: `in ${project}`, run: onDebug })
  for (const w of [...flows].sort((a, b) => b.runs - a.runs).slice(0, 2)) entries.push({ key: w.id, icon: IconMotion, title: w.name, hint: `Workflow, /${flowSlug(w)}`, run: () => onCommand(flowSlug(w)) })
  for (const s of skills.filter((s) => !(project && s.slug === 'fehler-untersuchen'))) if (entries.length < 3) entries.push({ key: s.slug, icon: IconPuzzle, title: s.name, hint: `Skill, /${s.slug}`, run: () => onCommand(s.slug) })
  return (
    <div className="chat-start">
      <TeamTile team={team.id} size="l" />
      <h2 className="chat-start-title">{team.name}-Team</h2>
      <p className="chat-start-focus">Kann für dich: {team.focus}.</p>
      <div className="example-chips" role="group" aria-label="Beispiele, setzen den Text ins Eingabefeld">
        {EXAMPLES[team.id].map((x) => (
          <button key={x} type="button" className="example-chip" onClick={() => onExample(x)}>
            <IconSpark size={14} strokeWidth={1.75} aria-hidden="true" />
            {x}
          </button>
        ))}
      </div>
      {entries.length > 0 && (
        <ul className="chat-start-list" aria-label="Einstiege">
          {entries.map((e) => (
            <li key={e.key}>
              <button type="button" className="start-entry" onClick={e.run}>
                <span className="start-entry-icon" aria-hidden="true">
                  <e.icon size={16} strokeWidth={1.5} />
                </span>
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

type Open = null | 'plus' | 'cards' | 'skills' | 'mode' | 'model' | 'links' | 'where'

interface ComposerProps {
  team: TeamDef
  inputRef: React.RefObject<HTMLTextAreaElement | null>
  draft: string
  setDraft: (v: string) => void
  busy: boolean
  /** Die Aufgabe dieses Chats läuft und lässt sich abbrechen. */
  canCancel: boolean
  /** ANHALTEN: Die laufende Aufgabe lässt sich anhalten (in ihrer Spur, nicht in der Cloud). */
  canHalt: boolean
  /** „Anhalten“ gedrückt, der laufende Schritt läuft noch aus. */
  halting: boolean
  onHalt: () => void
  /** Die Aufgabe dieses Chats ist angehalten: „Fortsetzen“ statt Senden, eine neue Nachricht reiht sich ein. */
  halted: boolean
  onResume: () => void
  /** ZWISCHENFRAGE: Fragen an den Master sind möglich (Aufgabe läuft, pausiert oder wartet). */
  canAsk: boolean
  /** Modus „Frage“ ist gewählt. */
  modus: Modus
  setModus: (v: Modus) => void
  commands: Command[]
  skills: SkillInfo[]
  /** PROJEKTWISSEN: Skills und Befehle des Projekts für das Skills-Menü. */
  projekt?: TeamProjektSkills | null
  attached: Card[]
  setAttached: (f: (c: Card[]) => Card[]) => void
  /** Datei-Anhänge, noch nicht abgeschickt. */
  files: ChatFile[]
  fileError: string
  onAddFiles: (files: File[]) => void
  onRemoveFile: (id: string) => void
  model: Model
  setModel: (m: Model) => void
  /** REMOTE: Ausführung lokal oder in der Cloud. */
  where: Where
  setWhere: (w: Where) => void
  links: { id: string; label: string }[]
  project?: string
  error: string
  onSubmit: () => void
  onCancel: () => void
  onInsert: (slug: string) => void
  onDebug: () => void
  onOpenConnections: (focus?: string) => void
}

/** PROJEKTWISSEN: Skills (ohne die nur für den Agenten) und Befehle des Projekts, für /name und das Skills-Menü. */
function projektAuswahl(p: TeamProjektSkills | null | undefined): { name: string; description: string; standard?: boolean; befehl?: boolean }[] {
  if (!p) return []
  const seen = new Set<string>()
  return [...p.skills.filter((s) => !s.hidden || s.standard), ...p.commands.map((c) => ({ ...c, befehl: true }))].filter((e) => !seen.has(e.name.toLowerCase()) && !!seen.add(e.name.toLowerCase()))
}

/** Eingabefeld als Karte: Anhänge, Text mit /befehlen, Leiste mit Karten, Verbindungen, Skills, Modus, Modell und Senden. */
function Composer(p: ComposerProps): React.JSX.Element {
  const [open, setOpen] = useState<Open>(null)
  const [slash, setSlash] = useState<{ start: number; query: string } | null>(null)
  const [pick, setPick] = useState(0)
  // Wird gerade eine Datei über das Eingabefeld gezogen? Dann zeigt es die Ablagefläche.
  const [dropping, setDropping] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const hasFiles = (e: React.DragEvent): boolean => e.dataTransfer.types.includes('Files')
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
  // PROJEKTWISSEN: Skills des Teams und darunter die des Projekts, Standard-Skills sind markiert.
  const projektListe = projektAuswahl(p.projekt).filter((e) => !p.skills.some((s) => s.slug === e.name.toLowerCase()))
  const skillMenu = [
    ...p.skills.map((s, i) => ({ id: s.slug, label: s.name, hint: s.standard ? `Standard · /${s.slug}` : `/${s.slug}`, group: projektListe.length && i === 0 ? 'Team' : undefined })),
    ...projektListe.map((e, i) => ({
      id: e.name.toLowerCase(),
      label: e.name,
      hint: e.standard ? `Standard · /${e.name}` : `/${e.name}`,
      group: i === 0 ? `Aus dem Projekt ${p.projekt?.project ?? ''}` : e.befehl && !projektListe[i - 1].befehl ? 'Befehle des Projekts' : undefined
    }))
  ]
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

  const { label: mode, icon: ModeIcon } = MODI[p.modus]
  const current = MODELS.find((m) => m.id === p.model)!
  return (
    <form
      className={dropping ? 'composer dropping' : 'composer'}
      onDragOver={(e) => {
        if (!hasFiles(e)) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'copy'
        setDropping(true)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false)
      }}
      onDrop={(e) => {
        if (!hasFiles(e)) return
        e.preventDefault()
        setDropping(false)
        p.onAddFiles([...e.dataTransfer.files])
        p.inputRef.current?.focus()
      }}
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
              {c.kind === 'skill' ? <IconPuzzle size={16} strokeWidth={1.5} aria-hidden="true" /> : <IconMotion size={16} strokeWidth={1.5} aria-hidden="true" />}
              <span className="slash-name">/{c.slug}</span>
              <span className="menu-hint grow ellipsis">{c.kind === 'skill' ? c.name : c.hint}</span>
            </div>
          ))}
        </div>
      )}
      {dropping && (
        <div className="drop-zone" aria-hidden="true">
          <IconUpload size={20} strokeWidth={1.5} />
          <span>Dateien hier ablegen</span>
          <span className="drop-sub">Alle Dateitypen, höchstens {MAX_ATTACHMENTS}, je bis 500 MB</span>
        </div>
      )}
      {p.attached.length > 0 && <p className="attach-note">Referenz-Karten sind Inspiration: Der Stil wird übernommen, das Design kommt aus ImmoMVP.</p>}
      {(p.attached.length > 0 || p.files.length > 0) && (
        <ul className="attach-row" aria-label="Anhänge">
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
              <Tip text="Entfernen">
                <button
                  type="button"
                  className="attach-remove"
                  aria-label={`${c.title || CARD_KIND[c.kind]} entfernen`}
                  onClick={() => {
                    p.setAttached((a) => a.filter((x) => x.id !== c.id))
                    p.inputRef.current?.focus()
                  }}
                >
                  <IconCross size={12} strokeWidth={2} aria-hidden="true" />
                </button>
              </Tip>
            </li>
          ))}
          {p.files.map((f) => (
            <FileChip
              key={f.id}
              file={f}
              onRemove={() => {
                p.onRemoveFile(f.id)
                p.inputRef.current?.focus()
              }}
            />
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
          placeholder={p.modus === 'master' ? 'Frage oder Änderung, z. B. Wie weit bist du?' : p.modus === 'aenderung' ? 'Änderung für das Team, z. B. Tag 3 und 4 als Beiträge' : p.busy || p.halted ? 'Nächste Aufgabe' : 'Aufgabe an das Team'}
          rows={1}
          spellCheck={false}
          value={p.draft}
          onChange={(e) => {
            p.setDraft(e.target.value)
            track(e.target)
          }}
          onSelect={(e) => track(e.currentTarget)}
          onBlur={() => setSlash(null)}
          onPaste={(e) => {
            // Bildschirmfoto oder kopierte Datei: als Anhang. Mit Text daneben fügt das Feld wie gewohnt Text ein.
            const pasted = [...e.clipboardData.files]
            if (!pasted.length || e.clipboardData.getData('text/plain')) return
            e.preventDefault()
            p.onAddFiles(pasted)
          }}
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
      {p.fileError && (
        <p className="error-text attach-error" role="alert">
          {p.fileError}
        </p>
      )}
      {mic.status}
      <div className="composer-bar">
        <div className="chip-wrap">
          <Tip text="Dateien oder Karten anhängen">
            <button
              ref={(el) => {
                triggers.current.plus = el
                triggers.current.cards = el
              }}
              type="button"
              className="round-btn"
              aria-label="Dateien oder Karten anhängen"
              aria-haspopup="menu"
              aria-expanded={open === 'plus' || open === 'cards'}
              onClick={() => (open === 'cards' ? setOpen(null) : toggle('plus'))}
            >
              <IconPlus size={16} strokeWidth={1.5} aria-hidden="true" />
            </button>
          </Tip>
          <input
            ref={fileInput}
            type="file"
            multiple
            hidden
            aria-hidden="true"
            tabIndex={-1}
            onChange={(e) => {
              p.onAddFiles([...(e.target.files ?? [])])
              // Dieselbe Datei lässt sich nach dem Entfernen noch einmal wählen.
              e.target.value = ''
              p.inputRef.current?.focus()
            }}
          />
          {open === 'plus' && (
            <Menu
              label="Anhängen"
              className="up"
              items={[
                { id: 'files', label: 'Dateien wählen', icon: IconDocument },
                { id: 'cards', label: 'Karten aus dem Board', icon: IconGrid }
              ]}
              onClose={close}
              onSelect={(id) => {
                if (id === 'cards') return setOpen('cards')
                close(true)
                fileInput.current?.click()
              }}
            />
          )}
          {open === 'cards' && <CardPicker attached={p.attached} onToggle={(c) => p.setAttached((a) => (a.some((x) => x.id === c.id) ? a.filter((x) => x.id !== c.id) : a.length >= MAX_SEND_CARDS ? a : [...a, c]))} onClose={close} />}
        </div>
        <div className="chip-wrap">
          <button
            ref={(el) => void (triggers.current.links = el)}
            type="button"
            className="chip-btn"
            aria-haspopup="menu"
            aria-expanded={open === 'links'}
            aria-label={p.links.length ? `${p.links.length} aktive Verbindungen` : 'Keine Verbindung'}
            onClick={() => toggle('links')}
          >
            {p.links.length ? (
              <>
                <span className="link-icons" aria-hidden="true">
                  {p.links.slice(0, 3).map((l) => {
                    const I = LINK_ICON[l.id] ?? IconPlug
                    return <I key={l.id} size={16} strokeWidth={1.5} />
                  })}
                </span>
                <span className="num">{p.links.length}</span>
              </>
            ) : (
              <>
                <span className="dot lamp-off" aria-hidden="true" />
                <span className="chip-quiet-text">Keine Verbindung</span>
              </>
            )}
          </button>
          {open === 'links' && (
            <Menu
              label="Verbindungen dieses Teams"
              className="up"
              items={[...p.links.map((l) => ({ id: `l-${l.id}`, label: l.label, icon: LINK_ICON[l.id] ?? IconPlug, group: undefined as string | undefined })), { id: 'open', label: 'Verbindungen öffnen', icon: IconPlug, group: p.links.length ? 'Einstellen' : undefined }]}
              onClose={close}
              onSelect={(id) => {
                close(id !== 'open')
                if (id === 'open') p.onOpenConnections('verbindungen')
              }}
            />
          )}
        </div>
        {skillMenu.length > 0 && (
          <div className="chip-wrap">
            <Tip text="Skill wählen, oder / im Text tippen">
              <button ref={(el) => void (triggers.current.skills = el)} type="button" className="chip-btn" aria-haspopup="menu" aria-expanded={open === 'skills'} aria-label={`${skillMenu.length} Skills`} onClick={() => toggle('skills')}>
                <IconPuzzle size={16} strokeWidth={1.5} aria-hidden="true" />
                <span className="num">{skillMenu.length}</span>
              </button>
            </Tip>
            {open === 'skills' && (
              <Menu
                label="Skills"
                className="up wide skill-menu"
                items={skillMenu}
                onClose={close}
                onSelect={(slug) => {
                  close(false)
                  p.onInsert(slug)
                }}
              />
            )}
          </div>
        )}
        {(p.project || p.canAsk) && (
          <div className="chip-wrap">
            <button ref={(el) => void (triggers.current.mode = el)} type="button" className="chip-btn on" aria-haspopup="menu" aria-expanded={open === 'mode'} aria-label={`Modus ${mode}`} onClick={() => toggle('mode')}>
              <ModeIcon size={16} strokeWidth={1.5} aria-hidden="true" />
              {mode}
            </button>
            {open === 'mode' && (
              <Menu
                label="Modus"
                className="up wide"
                items={[
                  ...(p.canAsk ? (['master', 'aenderung'] as const).map((id) => ({ id, label: MODI[id].label, icon: MODI[id].icon, checked: p.modus === id, hint: MODI[id].hint })) : []),
                  { id: 'auftrag', label: 'Auftrag', icon: IconListChecks, checked: p.modus === 'auftrag', ...(p.canAsk ? { hint: MODI.auftrag.hint } : {}) },
                  ...(p.project ? [{ id: 'debug', label: 'Fehler untersuchen', icon: IconBug, checked: false, hint: p.project }] : [])
                ]}
                onClose={close}
                onSelect={(id) => {
                  close(id !== 'debug')
                  if (id === 'master' || id === 'aenderung' || id === 'auftrag') p.setModus(id)
                  if (id === 'debug') p.onDebug()
                }}
              />
            )}
          </div>
        )}
        {p.project && <WhereChip value={p.where} onChange={p.setWhere} project={p.project} open={open === 'where'} onToggle={() => toggle('where')} onClose={close} triggerRef={(el) => void (triggers.current.where = el)} />}
        <div className="chip-wrap">
          <button ref={(el) => void (triggers.current.model = el)} type="button" className={p.model === 'auto' ? 'chip-btn' : 'chip-btn on'} aria-haspopup="menu" aria-expanded={open === 'model'} aria-label={`Modell ${current.label}`} onClick={() => toggle('model')}>
            <IconChip size={16} strokeWidth={1.5} aria-hidden="true" />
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
        {/* ANHALTEN: ruhiger runder Knopf wie Stopp (Klasse „stop“ = neutrale Fläche statt Weinrot). */}
        {p.busy && p.canHalt && (
          <Tip text={p.halting ? 'Wird angehalten, sobald der laufende Schritt abbricht' : 'Anhalten, später fortsetzen, etwa vor dem Ausschalten'}>
            <button type="button" className="send stop" aria-label="Anhalten" aria-disabled={p.halting || undefined} onClick={() => !p.halting && p.onHalt()}>
              <IconPause size={16} strokeWidth={1.5} aria-hidden="true" />
            </button>
          </Tip>
        )}
        {p.busy && p.canCancel && (
          <Tip text="Laufende Aufgabe abbrechen">
            <button type="button" className="send stop" aria-label="Laufende Aufgabe abbrechen" onClick={p.onCancel}>
              <IconStop size={12} strokeWidth={1.5} fill="currentColor" aria-hidden="true" />
            </button>
          </Tip>
        )}
        {p.halted && !p.draft.trim() ? (
          <Tip text="Fortsetzen, wo die Aufgabe stand. Erledigtes wird nicht wiederholt">
            <button type="button" className="send" aria-label="Fortsetzen" disabled={mic.recording} onClick={p.onResume}>
              <IconPlay size={16} strokeWidth={1.5} aria-hidden="true" />
            </button>
          </Tip>
        ) : (
          (!p.busy || p.draft.trim()) && (
            <Tip text={p.modus === 'master' ? 'Senden (Enter): das Team antwortet oder nimmt die Änderung mit' : p.modus === 'aenderung' ? 'Ans Team (Enter): es macht mit der Änderung weiter, Fertiges bleibt' : p.halted ? 'Einreihen, startet nach der angehaltenen Aufgabe (Enter)' : p.busy ? 'Einreihen, startet nach der laufenden Aufgabe (Enter)' : 'Senden (Enter), neue Zeile mit Umschalt+Enter'}>
              <button type="submit" className="send" aria-label={p.modus === 'master' ? 'Nachricht senden' : p.modus === 'aenderung' ? 'Änderung senden' : p.busy || p.halted ? 'Einreihen' : 'Senden'} disabled={!p.draft.trim() || mic.recording}>
                <IconArrowUp size={16} strokeWidth={2} aria-hidden="true" />
              </button>
            </Tip>
          )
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
        <IconSearch size={16} strokeWidth={1.5} aria-hidden="true" />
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
                  <IconTick size={16} strokeWidth={1.5} aria-hidden="true" />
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
        <span className="num">{attached.length}</span> von <span className="num">{MAX_SEND_CARDS}</span> Karten{full ? ', mehr gehen nicht' : ''}
      </div>
    </div>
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
  const load = (): void => void window.bax.taskChanges(task.team, task.id).then(setC)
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
          <div className="muted num">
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
          <button className="btn" onClick={() => act('VS Code wird geöffnet', () => window.bax.openTaskInEditor(task.team, undefined, undefined, task.id))}>
            {c.worktree ? 'Arbeitskopie in VS Code öffnen' : 'In VS Code öffnen'}
          </button>
        )}
        {c.approved && !c.pushed && c.files.length > 0 && c.ausliefern !== false && (
          <button className="btn primary" disabled={!!working} onClick={() => act('Wird gepusht', () => window.bax.pushTask(task.team, task.id))}>
            Zu GitHub pushen
          </button>
        )}
        {c.pushed && (
          <button className={c.prUrl ? 'btn' : 'btn primary'} disabled={!!working || !c.repo || (!c.tokenSet && !c.prUrl)} onClick={() => act('Pull Request wird erstellt', () => window.bax.pullRequest(task.team, task.id))}>
            {c.prUrl ? 'Pull Request öffnen' : 'Pull Request erstellen'}
          </button>
        )}
      </div>
      {!c.approved && c.files.length > 0 && <p className="muted">Pushen kannst du nach der Freigabe.</p>}
      {c.worktree && !c.removed && c.path && !RUNNING.has(task.status) && task.status !== 'cloud' && task.status !== 'angehalten' && (c.pushed || task.status !== 'freigegeben' || c.files.length === 0) && !removing && (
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
                act('Arbeitskopie wird entfernt', () => window.bax.removeWorktree(task.team, (c.unpushed ?? 0) > 0 || c.uncommitted > 0, task.id))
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
      {open && <DiffView title={`${c.project} · ${c.branch}`} diff={c.diff} truncated={c.truncated} onClose={() => setOpen(false)} onOpenFile={editor && c.path && !c.removed ? (file, line) => void window.bax.openTaskInEditor(task.team, file, line, task.id).then((err) => err && setError(err)) : undefined} />}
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
    <Dialog size="l" className="diff-dialog" label={`Diff ${title}`} title={title} titleExtra={truncated ? <span className="chip state-wartet">gekürzt</span> : undefined} closeLabel="Diff schließen" initialFocus={close} onClose={onClose} flush>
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
    </Dialog>
  )
}

const SEV: Record<string, string> = { wichtig: 'hoch', mittel: 'mittel', klein: 'niedrig' }

/** Kritik im Verlauf: die Schwere jedes Punkts als Marke mit Wort, damit Wichtiges auffällt. */
function CritiqueText({ text }: { text: string }): React.JSX.Element {
  return (
    <>
      {text.split('\n').map((line, i) => {
        const m = /^•\s*(wichtig|mittel|klein):\s*(.*)$/.exec(line)
        return (
          <span key={i}>
            {i > 0 && '\n'}
            {m ? (
              <>
                <span className={`sev ${SEV[m[1]]}`}>{m[1]}</span> {m[2]}
              </>
            ) : (
              line
            )}
          </span>
        )
      })}
    </>
  )
}

/** Symbol und Ton je Absender einer Meldung im Verlauf (Zeitleiste wie bei Vetted). */
function noteLook(who: string, text: string): { icon: LucideIcon; tone: string } {
  if (who === 'Master') return { icon: IconSpark, tone: 'accent' }
  if (who === 'Plan') return { icon: IconListChecks, tone: '' }
  if (who === 'Kritik') return { icon: IconBubbleText, tone: '' }
  if (who === 'Prüfung') return /nicht bestanden|durchgefallen|fehlgeschlagen/i.test(text) ? { icon: IconShieldAlert, tone: 'error' } : /bestanden/i.test(text) ? { icon: IconShieldCheck, tone: 'ok' } : { icon: IconShieldCheck, tone: '' }
  if (who === 'Ausführung') return { icon: IconPlay, tone: '' }
  return { icon: IconCircleDot, tone: '' }
}

/**
 * ANHALTEN: Zeile im Verlauf, solange die Aufgabe angehalten ist oder nach einem Neustart fortgesetzt werden kann.
 * „Fortsetzen“ macht dort weiter, wo sie stand; „Verwerfen“ beendet sie, Eingereihtes startet danach.
 */
function HaltLine({ task, onResume, onDiscard }: { task: Task; onResume: () => Promise<void>; onDiscard: () => void }): React.JSX.Element | null {
  const [pending, setPending] = useState(false)
  if (!task.halt) return null
  // Was Fortsetzen tut, sagen die Meldung im Verlauf, der Master und der Tooltip: hier nur Zustand, Ort und Zeit.
  const title = task.status === 'angehalten' ? 'Angehalten' : 'Durch Neustart unterbrochen'
  return (
    <div className="tl wait halt-line" role="status">
      <span className="tl-icon" aria-hidden="true">
        <IconPause size={16} strokeWidth={1.5} />
      </span>
      <span className="tl-body">
        <span className="tl-title">{title}</span>
        <span className="tl-meta">
          {HALT_ORT[task.halt.step]} · <span className="num">{listDate(task.halt.at)}</span>
        </span>
        <span className="halt-actions">
          <Tip text="Macht dort weiter, wo die Aufgabe stand, ohne Erledigtes zu wiederholen">
            <button
              type="button"
              className="btn compact"
              disabled={pending}
              onClick={() => {
                setPending(true)
                void onResume().finally(() => setPending(false))
              }}
            >
              <IconPlay size={16} strokeWidth={1.5} aria-hidden="true" />
              Fortsetzen
            </button>
          </Tip>
          <button type="button" className="btn ghost compact" disabled={pending} onClick={onDiscard}>
            Verwerfen
          </button>
        </span>
      </span>
    </div>
  )
}

/**
 * Kurze Meldung im Verlauf als Eintrag einer Zeitleiste: Symbolkachel, Satz in voller Helligkeit, Metazeile mit
 * Absender und Uhrzeit. Technische Angaben (Stufe, Modell, Branch) stehen aufklappbar unter „Details“.
 */
function NoteLine({ who, text, master, at }: { who: string; text: string; master: boolean; at?: string }): React.JSX.Element {
  const { main, details } = splitDetails(text)
  const [head, ...rest] = main.split('\n')
  const look = noteLook(master ? 'Master' : who, main)
  // „Plan steht“ braucht kein zweites „Plan“ davor; sonst steht der Absender in der Metazeile.
  return (
    <div className={look.tone ? `tl ${look.tone}` : 'tl'}>
      <span className="tl-icon" aria-hidden="true">
        <look.icon size={14} strokeWidth={1.75} />
      </span>
      <span className="tl-body">
        <span className="tl-title">{who === 'Kritik' ? <CritiqueText text={head} /> : head}</span>
        {rest.length > 0 && <span className="tl-text">{who === 'Kritik' ? <CritiqueText text={rest.join('\n')} /> : rest.join('\n')}</span>}
        <span className="tl-meta">
          {who}
          {at && (
            <>
              {who && ' · '}
              <span className="num">{listDate(at)}</span>
            </>
          )}
        </span>
        {details.length > 0 && (
          <Disclosure small className="tech" summary="Details">
            <div className="tech-body"><span className="code">{details.join(' · ')}</span></div>
          </Disclosure>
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
      <p className="msg-text">Claude ist auf diesem Rechner nicht angemeldet.</p>
      {latest && (
        <>
          <div className="change-actions">
            <Tip text="Nach der Anmeldung unter Verbindungen geht es hier ohne Neustart weiter.">
              <button className="btn primary" disabled={!onRetry || check === 'laeuft'} onClick={again}>
                {check === 'laeuft' ? 'Wird geprüft' : 'Erneut versuchen'}
              </button>
            </Tip>
            <button className="btn" onClick={onOpenConnections}>
              Zu Verbindungen
            </button>
          </div>
          {check === 'fehlt' && (
            <p className="error-text" role="alert">
              Noch nicht angemeldet. Melde dich unter Verbindungen an und versuch es dann noch einmal.
            </p>
          )}
        </>
      )}
    </div>
  )
}

function Message({ who, text, color, error, rich, flach, login, onKeep, team, at, live }: { who: string; text: string; color: string; error?: boolean; rich?: boolean; /** Nachricht im Gespräch, ohne Karte. Die Karte gehört dem Ergebnis. */ flach?: boolean; login?: { latest: boolean; onRetry?: () => void; onOpenConnections: () => void }; onKeep?: () => Promise<unknown>; team?: TeamId; at?: string; live?: string }): React.JSX.Element {
  const [kept, setKept] = useState<'' | 'ok' | 'fehler'>('')
  if (login)
    return (
      <div className="msg reply error" role="alert">
        <span className="msg-who">
          <span className="dot" aria-hidden="true" style={{ background: 'var(--error)' }} />
          Anmeldung fehlt
        </span>
        <LoginError {...login} />
        <Disclosure small className="tech" summary="Details">
          <div className="tech-body"><span className="code">{text}</span></div>
        </Disclosure>
      </div>
    )
  return (
    <div className={error ? 'msg reply error' : rich && !flach ? 'msg reply result' : 'msg reply'} role={error ? 'alert' : undefined}>
      <span className="msg-who">
        {rich && team && !error ? <TeamTile team={team} size="s" /> : <span className="dot" aria-hidden="true" style={error ? { background: 'var(--error)' } : undefined} />}
        <span className="msg-who-name">{who}</span>
        {live && <span className="msg-live">{live}</span>}
        {at && !live && <span className="num msg-at">{listDate(at)}</span>}
      </span>
      {rich ? (
        <>
          <Markdown text={splitSummary(text).main} />
          {!live && <ChatVideos text={text} />}
        </>
      ) : error && explainError(text).details ? (
        <>
          <div className="msg-text">{explainError(text).main}</div>
          <Disclosure small className="tech" summary="Details">
            <div className="tech-body"><span className="code">{text}</span></div>
          </Disclosure>
        </>
      ) : (
        <div className="msg-text">{text}</div>
      )}
      {(onKeep || (rich && splitSummary(text).summary)) && (
        <div className="msg-foot">
          {onKeep && (
            <button
              className="btn compact"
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
          {rich && splitSummary(text).summary && (
            <Disclosure small className="msg-summary" summary="Erledigt und offen">
              <div className="md-small">
                <Markdown text={splitSummary(text).summary} />
              </div>
            </Disclosure>
          )}
        </div>
      )}
    </div>
  )
}

/** Angehängte Karten an der eigenen Nachricht: kleine Vorschau, Klick öffnet die Karte im Board. */
function AttachedCards({ text }: { text: string }): React.JSX.Element | null {
  const ids = useMemo(() => {
    // Nur die Zeile mit den IDs: danach folgen die Referenz-Regel oder Datei-Anhänge.
    const part = text.split('\n\nReferenz-Karten im Board: ')[1]?.split('\n')[0]
    return part ? [...part.matchAll(/\b([a-z0-9]{10,16}) \(/g)].map((x) => x[1]) : []
  }, [text])
  const [cards, setCards] = useState<Card[]>([])
  useEffect(() => {
    if (!ids.length) return
    let off = false
    void window.bax.cards('', '').then((all) => !off && setCards(ids.map((id) => all.find((c) => c.id === id)).filter((c): c is Card => !!c)))
    return () => {
      off = true
    }
  }, [ids])
  if (!ids.length) return null
  return (
    <div className="msg-cards" aria-label="Angehängte Karten">
      {cards.map((c) => {
        const thumb = c.kind === 'image' && c.asset ? c.asset : c.poster
        return (
          <button key={c.id} className="msg-card" title="Im Board öffnen" onClick={() => void window.bax.openInApp({ kind: 'card', id: c.id })}>
            {thumb ? <img src={asset(thumb)} alt="" /> : <span className="msg-card-kind mono">{c.kind}</span>}
            <span className="ellipsis">{c.title || 'Ohne Titel'}</span>
          </button>
        )
      })}
      {cards.length < ids.length && <span className="muted">{ids.length - cards.length} Karte(n) nicht mehr im Board</span>}
    </div>
  )
}

/** VIDEO: Video-Karten, die eine Antwort nennt, direkt im Chat abspielen statt nur „Zum Board“. */
function ChatVideos({ text }: { text: string }): React.JSX.Element | null {
  const ids = useMemo(() => [...new Set(text.match(/\b[a-z0-9]{12,14}\b/g) ?? [])], [text])
  const [videos, setVideos] = useState<Card[]>([])
  useEffect(() => {
    if (!ids.length) return
    let off = false
    void window.bax.cards('', '').then((all) => {
      if (!off) setVideos(all.filter((c) => c.kind === 'video' && c.asset && !c.archived && c.source === 'generiert' && ids.includes(c.id)).slice(-2))
    })
    return () => {
      off = true
    }
  }, [ids])
  if (!videos.length) return null
  return (
    <div className="msg-videos">
      {videos.map((c) => (
        <figure key={c.id} className="msg-video">
          <video src={asset(c.asset!)} poster={c.poster ? asset(c.poster) : undefined} controls playsInline preload="metadata" />
          <figcaption className="muted">
            {c.title}
            <button className="btn compact" onClick={() => void window.bax.openInApp({ kind: 'card', id: c.id })}>
              In den Medien öffnen
            </button>
          </figcaption>
        </figure>
      ))}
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
    <Dialog
      size="m"
      className="debug-form"
      title={`Fehler untersuchen in ${project}`}
      titleExtra={<InfoTip label="Hinweis zu Fehler untersuchen" text="Das Coding-Team sucht die Ursache, stellt den Fehler mit einem Test nach, behebt ihn und lässt Tests und Analyse laufen. Es arbeitet in einer eigenen Arbeitskopie." />}
      onClose={onClose}
      onSubmit={(e) => {
        e.preventDefault()
        if (!fehler.trim() || sending) return
        setSending(true)
        void onSubmit({ fehler, schritte, erwartet })
          .then(setError, () => setError('Die Aufgabe ließ sich nicht starten.'))
          .finally(() => setSending(false))
      }}
      foot={
        <>
          {error && (
            <p className="error-text" role="alert">
              {error}
            </p>
          )}
          <button className="btn ghost" type="button" onClick={onClose}>
            Abbrechen
          </button>
          <button className="btn primary" type="submit" disabled={!fehler.trim() || sending}>
            Untersuchung starten
          </button>
        </>
      }
    >
      <label className="field">
        Fehlermeldung oder Stacktrace
        <AutoTextarea className="code" autoFocus value={fehler} onChange={(e) => setFehler(e.target.value)} placeholder="TypeError: Cannot read properties of undefined" />
      </label>
      <label className="field">
        Schritte zum Nachstellen
        <AutoTextarea value={schritte} onChange={(e) => setSchritte(e.target.value)} placeholder="Login öffnen, Passwort leer lassen, Absenden" />
      </label>
      <label className="field">
        Erwartetes Verhalten
        <AutoTextarea value={erwartet} onChange={(e) => setErwartet(e.target.value)} placeholder="Hinweis „Passwort fehlt“ erscheint" />
      </label>
    </Dialog>
  )
}

/**
 * Schlanke Info-Leiste (Standard): Teamkachel, Zustand als Lampe und neue Todos. Ein Klick klappt die volle Leiste
 * mit Team, Besetzung und Stand auf.
 */
function FactsRail({ team, task, running, todos, onOpen }: { team: TeamDef; task: Task | null; running: boolean; todos: number; onOpen: () => void }): React.JSX.Element {
  const halted = task?.status === 'angehalten'
  const state = task?.paused ? 'wartet auf dich' : running ? (task ? STATUS_LABEL[task.status] : 'arbeitet') : halted ? 'angehalten' : 'in Ruhe'
  const tone = task?.paused || halted ? 'wait' : running ? 'live' : 'idle'
  return (
    <aside className="facts-rail" aria-label={`Team ${team.name}, Leiste eingeklappt`}>
      <Tip text={`${team.name}: ${state}. Klick zeigt Team, Besetzung und Stand.`}>
        <button type="button" className="rail-btn" aria-label={`Leiste aufklappen: ${team.name}, ${state}`} aria-expanded={false} aria-controls="chat-side" onClick={onOpen}>
          <IconPanelRight size={16} strokeWidth={1.5} aria-hidden="true" />
        </button>
      </Tip>
      <span className="rail-team" aria-hidden="true">
        <TeamTile team={team.id} />
        <span className={`rail-lamp ${tone}`} />
      </span>
      {todos > 0 && (
        <button type="button" className="rail-todos num" onClick={onOpen} aria-label={`${todos} neue Todos, Leiste aufklappen`}>
          {todos}
        </button>
      )}
    </aside>
  )
}
