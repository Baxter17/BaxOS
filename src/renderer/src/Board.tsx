import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { CATEGORIES, TEAMS, type ArtifactView, type Block, type Card, type Category, type TeamId } from '../../shared/types'
import { BLOCK_LABEL, istMedium, MAIN_ORIGINS, linksIn, originLabel } from '../../shared/boardShared'
import { MAX_SEND_CARDS } from '../../shared/types'
import { Markdown } from './Markdown'
import { categoryFromTeam } from './labels'
import { AutoTextarea, CARD_KIND, IconButton, InfoTip, MenuButton, niceDate, Select, teamName, Tip, useEscAussen } from './ui'
import { addBoardFile, agoLabel, asset, CardPreview, CatDot, dayLabel, fileExt, fmtSize, hostOf, sourceLabel, thumbOf, useReducedMotion } from './boardMedia'
import { BlockEditor, BlocksView, type BlockDraft } from './BoardBlocks'
import { Viewer3D } from './Viewer3D'
import { CanvasView } from './Canvas'
import { RebuildButton } from './canvas/Rebuild'
import { PlayFrame } from './canvas/PlayFrame'
// ZUSCHAUEN: Teams zeigen, Bildschirm aufnehmen, Video laden
import { LinkVideoButton, ScreenRecordButton, WatchPanel } from './Watch'
import { VerbessernPanel } from './VideoVerbessern'
import { kannVerbessern } from '../../shared/verbessern'
import { isVideoLink } from '../../shared/watch'
import { CloudNote } from './Cloud' // Cloud-Eingang
import './board.css'
import { prefillChat } from './Chat'
import { IconArrowLeft, IconBookmark, IconChevronLeft, IconChevronRight, IconCross, IconExpandDiag, IconExternal, IconFolderIn, IconFolderOpen, IconLayers, IconPlus, IconRotateCcw, IconSearch, IconSpark, IconTick } from './icons'
import { useExit } from './bewegung'

/*
 * MEDIEN: Dieselbe Ansicht mit medien=true zeigt, was die Teams erzeugt haben (Bilder, Videos, 3D, Canvas-Screens,
 * Texte, Artifacts), ohne Bereichs-Leiste, ohne Hinzufügen. „Als Referenz merken“ holt eine Karte ins Referenz-Board.
 * Das Referenz-Board zeigt nur, was Thomas sammelt (shared/boardShared.ts, istMedium).
 *
 * Referenz-Board (0.29, freigegebener Entwurf „Sammlung“ und „Karte geöffnet“): Kopf mit Zahlen und Bereichs-Leiste,
 * „Neu im Eingang“, Sammlung mit Kategorie-Pillen und Karten mit großer Vorschau (16:11), geöffnete Karte mit
 * Bühne, Filmstreifen und Seitenfeld. Funktionen wie zuvor: Auswahl, Einordnen, Bausteine, Ziehen und Einfügen,
 * Suche, Eingang, Archiv (Entfernen blendet nur aus), Cloud, Bildschirmaufnahme, Video laden, 3D, Canvas.
 */

type View = 'sammlung' | 'eingang' | 'bausteine' | 'canvas' | 'dreid'
const KIND_FILTERS: { id: string; label: string }[] = [
  { id: 'alle', label: 'Alle Arten' },
  { id: 'image', label: 'Bilder' },
  { id: 'video', label: 'Videos' },
  { id: 'model', label: '3D-Modelle' },
  { id: 'url', label: 'Links' },
  { id: 'text', label: 'Texte' },
  { id: 'artifact', label: 'Artifacts' }
]
const isEditable = (t: EventTarget | null): boolean => t instanceof HTMLElement && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))
const STYLE_TASK =
  'Leite aus den angehängten Referenz-Karten einen Baustein der Art Stil für unsere Marke ab: Bildsprache, Licht, Bewegung, Komposition und was wir vermeiden. Farben und Schrift kommen aus unserem Design-System (design_get), nicht aus den Referenzen. Sieh dir jede Karte mit board_get an. Passt der Stil zu 3D-Szenen, gib dem 3D-Team mit auftrag_an_team den Auftrag, die Testszene in diesem Stil zu bauen: nächstes Rezept (kino, comic oder voxel) mit geänderten Werten für Licht, Kamera, Bewegung und Nachbearbeitung, dann baxos.testszene(). Es soll Karten-ID und den genauen Aufruf von baxos.stil zurückgeben. Lege das Ergebnis mit baustein_vorschlag als Entwurf ab (art stil, karten = die angehängten Karten und zuerst die Karte der Testszene; in der Beschreibung die Zeile „Bauwerte:“ mit dem genauen Aufruf, dazu Licht, Material, Kamera, Bewegung und Verboten) und nenne in der Antwort Name und Kernaussage.'
const giveTask = (c: Card): string =>
  `Sieh dir die Referenz-Karte „${c.title || 'ohne Titel'}“ an und sag kurz, was du davon für deine Arbeit übernimmst.${c.note.trim() ? ` Meine Notiz dazu: ${c.note.trim()}` : ''}`
const n = (k: number, one: string, many: string): string => (k === 1 ? `1 ${one}` : `${k} ${many}`)
const VIEW_LABEL: Record<View, string> = { sammlung: 'Sammlung', eingang: 'Eingang', bausteine: 'Bausteine', canvas: 'Canvas', dreid: '3D' }

/** focus: Karte, die beim Öffnen des Boards direkt im Tab erscheinen soll (aus Palette oder Übersicht). */
/** Wo die zuletzt geöffnete Karte im Raster lag: Ausgangspunkt der Öffnen-Bewegung. */
let openOrigin: DOMRect | null = null

export function Board({ focus, inboxAt, onOpenTeam, medien = false }: { focus?: { id: string; at: number }; /** Zeitpunkt: Eingang zeigen (Meldung „neu vom Handy“) */ inboxAt?: number; onOpenTeam?: (team: TeamId, chatId?: string) => void; /** MEDIEN: Ergebnisse der Teams statt Referenzen. */ medien?: boolean }): React.JSX.Element {
  const [all, setAll] = useState<Card[] | null>(null)
  const [blocks, setBlocks] = useState<Block[]>([])
  const [view, setView] = useState<View>('sammlung')
  const [query, setQuery] = useState('')
  const [origin, setOrigin] = useState('alle')
  const [kind, setKind] = useState('alle')
  const [category, setCategory] = useState('Alle')
  const [selected, setSelected] = useState<string[]>([])
  const [big, setBig] = useState<string | null>(null)
  const [tabs, setTabs] = useState<string[]>([])
  const [active, setActive] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [over, setOver] = useState(false)
  const [hint, setHint] = useState<{
    text: string
    error?: boolean
    team?: TeamId
  } | null>(null)
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<BlockDraft | null>(null)
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const [reveal, setReveal] = useState<{ id: string; at: number } | undefined>(undefined)
  // 3D: „Im Board unter 3D“ aus dem Chat wählt die Szene im Reiter 3D.
  const [scenePick, setScenePick] = useState<{ id: string; at: number } | undefined>(undefined)
  const lastFocus = useRef<HTMLElement | null>(null)
  const addInput = useRef<HTMLInputElement>(null)

  const load = useCallback(() => {
    void window.bax.cards('', '').then(setAll)
    void window.bax.blocks().then(setBlocks)
  }, [])
  const open = useCallback((id: string) => {
    // Übergang: die geöffnete Karte wächst aus der angeklickten Kachel heraus (Detail, useLayoutEffect).
    openOrigin = (document.activeElement as HTMLElement | null)?.closest('.bo-card, .bo-inbox-card')?.getBoundingClientRect() ?? null
    setBig(null)
    setTabs((t) => (t.includes(id) ? t : [...t, id]))
    setActive(id)
  }, [])
  useEffect(load, [load])
  // Ordnet die Einordnung nichts Besseres zu, gilt die Kategorie des Teams, statt die Karte doppelt prüfen zu lassen.
  const fixed = useRef(new Set<string>())
  useEffect(() => {
    const old = Date.now() - 2 * 60_000
    for (const c of all ?? []) {
      const cat = categoryFromTeam(c)
      if (!cat || fixed.current.has(c.id) || Date.parse(c.createdAt) > old) continue
      fixed.current.add(c.id)
      void window.bax.updateCard(c.id, { category: cat })
    }
  }, [all])
  // Sprung zu einer Karte: nur, wenn sie in diesen Bereich gehört (Referenz oder Medium).
  const focused = useRef(0)
  useEffect(() => {
    if (!focus || !all || focused.current === focus.at) return
    focused.current = focus.at
    const c = all.find((x) => x.id === focus.id)
    if (c && istMedium(c) === medien) open(c.id)
  }, [focus, all, medien, open])
  useEffect(() => {
    // Nur ein frischer Sprung (nicht ein alter Wert beim erneuten Öffnen des Boards).
    if (medien || !inboxAt || Date.now() - inboxAt > 5000) return
    setActive(null)
    setView('eingang')
  }, [inboxAt, medien])
  // Sprung aus dem Master („Entwurf ansehen“): Canvas zeigen und das Element wählen.
  useEffect(
    () =>
      window.bax.onCanvasReveal((id) => {
        if (medien) return
        setActive(null)
        setView('canvas')
        setReveal({ id, at: Date.now() })
      }),
    [medien]
  )
  useEffect(
    () =>
      window.bax.onBoardScene((id) => {
        if (medien) return
        setActive(null)
        setView('dreid')
        setScenePick({ id, at: Date.now() })
      }),
    [medien]
  )
  useEffect(
    () =>
      window.bax.onBoardChanged((opened) => {
        void window.bax.cards('', '').then((list) => {
          setAll(list)
          // Ein neues Artifact eines Teams öffnet sich in „Medien“, nicht im Referenz-Board.
          const c = opened ? list.find((x) => x.id === opened) : undefined
          if (c && istMedium(c) === medien) open(c.id)
        })
        void window.bax.blocks().then(setBlocks)
      }),
    [medien, open]
  )

  const cards = useMemo(() => all ?? [], [all])
  const byId = useCallback((id: string): Card | undefined => cards.find((c) => c.id === id), [cards])
  // MEDIEN: Karten dieses Bereichs (Referenzen oder Medien); Bausteine, Canvas und 3D sehen weiter alle Karten.
  const mine = useMemo(() => cards.filter((c) => istMedium(c) === medien), [cards, medien])
  const inbox = useMemo(() => (medien ? [] : mine.filter((c) => c.inbox)), [mine, medien])
  const blockOf = useMemo(() => {
    const m = new Map<string, Block[]>()
    for (const b of blocks) for (const id of b.cards) m.set(id, [...(m.get(id) ?? []), b])
    return m
  }, [blocks])
  const origins = useMemo(() => {
    const count = new Map<string, number>()
    for (const c of mine) if (c.origin && !(MAIN_ORIGINS as readonly string[]).includes(c.origin)) count.set(c.origin, (count.get(c.origin) ?? 0) + 1)
    const extra = [...count.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([o]) => o)
    return ['alle', ...MAIN_ORIGINS, ...extra, 'datei']
  }, [mine])

  // Alles außer der Kategorie: Grundlage für die Zähler der Kategorie-Pillen.
  const base = useMemo(() => {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
    return mine.filter((c) => {
      if (!medien && (view === 'eingang' ? !c.inbox : c.inbox)) return false
      if (origin === 'datei' ? !!c.origin || c.kind === 'text' || c.kind === 'artifact' : origin !== 'alle' && c.origin !== origin) return false
      if (kind !== 'alle' && c.kind !== kind) return false
      const hay = `${c.title} ${c.note} ${c.tags.join(' ')} ${c.text ?? ''} ${c.url ?? ''} ${originLabel(c.origin)}`.toLowerCase()
      return terms.every((t) => hay.includes(t))
    })
  }, [mine, medien, view, origin, kind, query])
  const visible = useMemo(() => base.filter((c) => (category === 'Zu prüfen' ? c.review : category === 'Alle' || c.category === category)), [base, category])
  const catPills = useMemo(() => {
    const list = [{ id: 'Alle', count: base.length }, ...CATEGORIES.map((c) => ({ id: c as string, count: base.filter((x) => x.category === c).length }))].filter((p) => p.id === 'Alle' || p.count > 0 || p.id === category)
    const review = base.filter((c) => c.review).length
    if (review || category === 'Zu prüfen') list.push({ id: 'Zu prüfen', count: review })
    return list
  }, [base, category])

  // Auswahl bleibt nur für sichtbare Karten bestehen.
  useEffect(() => setSelected((s) => s.filter((id) => visible.some((c) => c.id === id))), [visible])
  useEffect(() => setConfirmDiscard(false), [selected.length])

  const say = (text: string, error = false): void => setHint(text ? { text, error } : null)

  // Abgelegte und eingefügte Dateien warten, bis Thomas „Zum Board hinzufügen“ drückt. Vorher ist nichts gespeichert.
  const [pending, setPending] = useState<{ file: File; source: Card['source'] }[]>([])
  const collect = useCallback((files: File[], source: Card['source']): void => {
    if (!files.length) return
    setHint(null)
    setPending((p) => [...p, ...files.map((file) => ({ file, source }))])
  }, [])
  const addFiles = useCallback(async (files: { file: File; source: Card['source'] }[]): Promise<void> => {
    if (!files.length) return
    setPending([])
    say(files.length > 1 ? `${files.length} Dateien werden hinzugefügt` : 'Datei wird hinzugefügt')
    const errors: string[] = []
    for (const f of files) {
      const err = await addBoardFile(f.file, f.source).catch(() => 'Die Datei ließ sich nicht lesen.')
      if (err) errors.push(err)
    }
    const ok = files.length - errors.length
    setView((v) => (v === 'bausteine' ? 'eingang' : v))
    say(errors.length ? `${ok ? `${ok} im Eingang. ` : ''}${errors[0]}${errors.length > 1 ? ` Und ${errors.length - 1} weitere.` : ''}` : `${ok === 1 ? 'Eine Karte' : `${ok} Karten`} im Eingang`, !!errors.length)
  }, [])
  const addLinks = useCallback(async (links: string[]): Promise<void> => {
    let ok = 0
    for (const l of links) if (await window.bax.addUrl(l)) ok++
    // ZUSCHAUEN: Videos von YouTube, Instagram, TikTok und X lassen sich in der Karte laden.
    const video = links.some(isVideoLink) ? '. Videos lädst du in der Karte mit „Video laden“' : ''
    say(ok ? `${ok === 1 ? 'Ein Link' : `${ok} Links`} im Eingang${video}` : 'Der Link ist ungültig. Prüfe, ob er mit http:// oder https:// beginnt.', !ok)
  }, [])
  const addDraft = async (): Promise<void> => {
    const text = draft.trim()
    // Leeres Feld: der Knopf führt ins Feld, Dateien kommen per Ziehen oder Einfügen.
    if (!text) {
      addInput.current?.focus()
      say('Füg einen Link oder Text ein, oder zieh Dateien auf diese Fläche.')
      return
    }
    setAdding(true)
    try {
      const links = linksIn(text)
      // Nur Links (auch mehrere, durch Leerzeichen oder Zeilen getrennt): je eine Karte. Sonst eine Textkarte.
      if (links.length && text.replace(/https?:\/\/\S+/gi, '').trim().length < 3) await addLinks(links)
      else {
        await window.bax.addText(text.split('\n')[0].slice(0, 60), text, 'paste')
        say('Text abgelegt')
      }
      setDraft('')
    } finally {
      setAdding(false)
    }
  }

  // Einfügen überall im Board: Dateien, Bilder, ein oder mehrere Links. In Eingabefeldern nur Dateien.
  useEffect(() => {
    if (medien || active || editing) return
    const onPaste = (e: ClipboardEvent): void => {
      const data = e.clipboardData
      if (!data) return
      const files = [...data.files]
      if (files.length) {
        e.preventDefault()
        collect(files, 'paste')
        return
      }
      if (isEditable(e.target)) return
      const text = data.getData('text/plain').trim()
      if (!text) return
      e.preventDefault()
      const links = linksIn(text)
      if (links.length) void addLinks(links)
      else void window.bax.addText(text.split('\n')[0].slice(0, 60), text, 'paste').then(() => say('Text abgelegt'))
    }
    document.addEventListener('paste', onPaste)
    return () => document.removeEventListener('paste', onPaste)
  }, [medien, active, editing, collect, addLinks])

  const toggle = (id: string): void => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]))
  const close = (id: string): void => {
    setTabs((t) => t.filter((x) => x !== id))
    setActive((a) => (a === id ? null : a))
  }
  const current = active ? byId(active) : undefined
  const triage = async (action: 'keep' | 'discard', cat?: Category, ids = selected): Promise<void> => {
    const k = ids.length
    await window.bax.triageCards(ids, action, cat)
    setSelected((s) => s.filter((id) => !ids.includes(id)))
    say(action === 'discard' ? `${k === 1 ? 'Eine Karte' : `${k} Karten`} verworfen` : cat ? `${k === 1 ? 'Eine Karte' : `${k} Karten`} in ${cat}` : `${k === 1 ? 'Eine Karte' : `${k} Karten`} in der Sammlung`)
  }
  const deriveStyle = async (): Promise<void> => {
    const ids = selected.slice(0, MAX_SEND_CARDS)
    await window.bax.send('design', STYLE_TASK, { cards: ids })
    setSelected([])
    setHint({
      text: `An das Design-Team übergeben${selected.length > ids.length ? `, mit den ersten ${ids.length} Karten` : ''}. Der Stil erscheint als Entwurf unter Bausteine.`,
      team: 'design'
    })
  }
  // „Einem Team geben“: öffnet den Chat des Teams mit vorausgefülltem Auftrag und angehängter Karte, ohne zu senden.
  const give = async (c: Card, team: TeamId): Promise<void> => {
    prefillChat(team, giveTask(c), [c])
    onOpenTeam?.(team)
  }
  const bigIndex = big ? visible.findIndex((c) => c.id === big) : -1

  const views: { id: View; label: string; count: number }[] = [
    { id: 'sammlung', label: 'Sammlung', count: 0 },
    { id: 'eingang', label: 'Eingang', count: inbox.length },
    { id: 'bausteine', label: 'Bausteine', count: 0 },
    { id: 'canvas', label: 'Canvas', count: 0 },
    { id: 'dreid', label: '3D', count: 0 }
  ]
  const kept = mine.length - inbox.length
  const fromPhone = inbox.filter((c) => c.source === 'cloud').length
  const stats = medien
    ? `${n(mine.length, 'Ergebnis', 'Ergebnisse')} der Teams`
    : [n(kept, 'Referenz', 'Referenzen'), inbox.length ? `${inbox.length} neu ${fromPhone === inbox.length ? 'vom Handy' : 'im Eingang'}` : 'Eingang leer', n(blocks.length, 'Baustein', 'Bausteine')].join(' · ')
  // MEDIEN: „Als Referenz merken“ holt Karten ins Referenz-Board.
  const merken = async (ids: string[]): Promise<void> => {
    for (const id of ids) await window.bax.updateCard(id, { referenz: true })
    setSelected((s) => s.filter((id) => !ids.includes(id)))
    if (active && ids.includes(active)) close(active)
    load()
    say(`${ids.length === 1 ? 'Eine Karte' : `${ids.length} Karten`} im Referenz-Board`)
  }

  // Geöffnete Karte: blättern in der Liste, aus der sie kam (sonst in allen Karten ihres Bereichs).
  const navList = current ? (visible.some((c) => c.id === current.id) ? visible : mine.filter((c) => medien || !!c.inbox === !!current.inbox)) : []
  const navIndex = current ? navList.findIndex((c) => c.id === current.id) : -1
  const navTo = (id: string): void => {
    if (!active) return
    setTabs((t) => (t.includes(id) ? t.filter((x) => x !== active) : t.map((x) => (x === active ? id : x))))
    setActive(id)
  }
  const openTabs = tabs.map(byId).filter((c): c is Card => !!c)
  const tabChips = openTabs.length > (current ? 1 : 0) && (
    <div className="bo-open-tabs" role="group" aria-label="Offene Karten">
      {openTabs.map((c) => (
        <span key={c.id} className={c.id === active ? 'bo-open-tab on' : 'bo-open-tab'}>
          <button type="button" className="bo-open-tab-name" aria-current={c.id === active ? 'page' : undefined} title={c.title} onClick={() => setActive(c.id)}>
            <CatDot category={c.category} />
            {c.title}
          </button>
          <IconButton icon={IconCross} className="bo-open-tab-x" label={`${c.title} schließen`} onClick={() => close(c.id)} />
        </span>
      ))}
    </div>
  )

  return (
    <>
      {!current && (
        <header className="bo-head">
          {/* Pfad wie in jeder Kopfzeile (PageHeader): so steht der Titel überall auf derselben Höhe. */}
          <div className="crumb">Bibliothek</div>
          <h1 className="bo-title">{medien ? 'Medien' : 'Referenz-Board'}</h1>
          <p className="bo-stats num">{stats}</p>
        </header>
      )}
      {!current && medien && tabChips && <div className="bo-nav">{tabChips}</div>}
      {!current && !medien && (
        <div className="bo-nav">
          <div className="bo-seg" role="tablist" aria-label="Bereiche">
            {views.map((v) => (
              <button
                key={v.id}
                type="button"
                role="tab"
                aria-selected={view === v.id}
                className="bo-seg-btn"
                onClick={() => {
                  setActive(null)
                  setView(v.id)
                  setSelected([])
                }}
              >
                {v.label}
                {v.count > 0 && (
                  <span className="bo-seg-count num">
                    <span className="sr-only">, </span>
                    {v.count}
                    <span className="sr-only"> neu</span>
                  </span>
                )}
              </button>
            ))}
          </div>
          {tabChips}
          <span className="grow" />
          <CloudNote compact />
          {view === 'bausteine' && blocks.length > 0 && (
            <button type="button" className="bo-btn-main" onClick={() => setEditing({ name: '', kind: 'figur', cards: [] })}>
              <IconPlus size={16} strokeWidth={2} aria-hidden="true" />
              Neuer Baustein
            </button>
          )}
        </div>
      )}
      {!current && pending.length > 0 && (
        <div className="bo-pending" role="status">
          <span className="bo-pending-text">
            <span className="bo-pending-title">{pending.length === 1 ? 'Eine Datei bereit' : `${pending.length} Dateien bereit`}</span>
            <span className="bo-pending-names ellipsis">{pending.map((p) => p.file.name || 'Eingefügtes Bild').join(', ')}</span>
          </span>
          <button type="button" className="btn" onClick={() => setPending([])}>
            Verwerfen
          </button>
          <button type="button" className="bo-btn-main" onClick={() => void addFiles(pending)}>
            Zum Board hinzufügen
          </button>
        </div>
      )}
      {current ? (
        <Detail
          key={current.id}
          card={current}
          blocks={blockOf.get(current.id) ?? []}
          list={navList}
          index={navIndex}
          backLabel={medien ? 'Medien' : VIEW_LABEL[view === 'canvas' || view === 'dreid' || view === 'bausteine' ? view : current.inbox ? 'eingang' : 'sammlung']}
          tabs={tabChips || null}
          onBack={() => setActive(null)}
          onNav={navTo}
          onRemoved={() => close(current.id)}
          onBlock={() => setEditing({ name: '', kind: 'figur', cards: [current.id] })}
          onGive={(t) => void give(current, t)}
          onMerken={istMedium(current) ? () => void merken([current.id]) : undefined}
        />
      ) : !medien && view === 'dreid' ? (
        <Viewer3D cards={cards} onOpenCard={open} pick={scenePick} onOpenChat={onOpenTeam ? (team, chatId) => onOpenTeam(team, chatId) : undefined} />
      ) : !medien && view === 'canvas' ? (
        <CanvasView reveal={reveal} cards={cards} onOpenCard={open} onOpenTeam={onOpenTeam} />
      ) : (
        <div
          className={over ? 'board bo drop' : 'board bo'}
          onDragOver={(e) => {
            if (medien) return
            e.preventDefault()
            setOver(true)
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false)
          }}
          onDrop={(e) => {
            if (medien) return
            e.preventDefault()
            setOver(false)
            const files = [...e.dataTransfer.files]
            if (files.length) return collect(files, 'drop')
            const links = linksIn(`${e.dataTransfer.getData('text/uri-list')}\n${e.dataTransfer.getData('text/plain')}`)
            if (links.length) void addLinks(links)
          }}
        >
          {!medien && view !== 'bausteine' && (
            <form
              className="bo-bar"
              onSubmit={(e) => {
                e.preventDefault()
                void addDraft()
              }}
            >
              <label className="bo-field bo-search">
                <IconSearch size={16} strokeWidth={1.75} aria-hidden="true" />
                <input type="search" aria-label="Board durchsuchen" placeholder="Board durchsuchen…" value={query} onChange={(e) => setQuery(e.target.value)} />
              </label>
              <label className="bo-field bo-add">
                <IconPlus size={16} strokeWidth={1.75} aria-hidden="true" />
                <input ref={addInput} aria-label="Links oder Text hinzufügen" placeholder="Link oder Text einfügen…" value={draft} onChange={(e) => setDraft(e.target.value)} />
              </label>
              <button className="bo-btn-main" type="submit" disabled={adding}>
                <IconPlus size={16} strokeWidth={2} aria-hidden="true" />
                {adding ? 'Fügt hinzu' : 'Hinzufügen'}
              </button>
              <ScreenRecordButton onMessage={say} />
              <InfoTip label="So kommt etwas ins Board" text="Bilder, Videos und 3D-Dateien ziehst du auf diese Fläche oder fügst sie überall mit Einfügen ein, auch mehrere Links auf einmal. Dateien kommen erst mit „Zum Board hinzufügen“ in den Eingang. Referenzen sind Inspiration: Teams übernehmen den Stil, das Design kommt aus ImmoMVP. Ein Klick öffnet eine Karte; im Eingang wählt er aus, Doppelklick oder Enter öffnet die große Ansicht. Leertaste wählt aus, Alt und Klick zeigt jede Karte groß." />
            </form>
          )}
          {!medien && view === 'eingang' && <CloudNote />} {/* Cloud-Eingang */}
          {hint && (
            <p className={hint.error ? 'bo-hint error-text' : 'bo-hint muted'} role={hint.error ? 'alert' : 'status'}>
              {hint.text}
              {hint.team && onOpenTeam && (
                <button className="btn compact" onClick={() => onOpenTeam(hint.team!)}>
                  Zum {teamName(hint.team)}-Team
                </button>
              )}
            </p>
          )}
          {!medien && view === 'sammlung' && inbox.length > 0 && <InboxStrip cards={inbox.slice(0, 3)} onOpen={open} onSort={() => setView('eingang')} onFile={(c, cat) => void triage('keep', cat, [c.id])} />}
          {!medien && view === 'bausteine' ? (
            <BlocksView blocks={blocks} cards={cards} onEdit={(b) => setEditing(b)} onNew={() => setEditing({ name: '', kind: 'figur', cards: [] })} />
          ) : (
            <section className="bo-section" aria-labelledby="bo-list-title">
              <div className="bo-section-head">
                {/* In den Medien steht der Name schon im Titel darüber: die Überschrift bleibt nur für Vorleser. */}
                <h2 id="bo-list-title" className={medien ? 'bo-h2 sr-only' : 'bo-h2'}>
                  {medien ? 'Medien' : view === 'eingang' ? 'Eingang' : 'Sammlung'}
                </h2>
                <div className="bo-pills" role="group" aria-label="Kategorie">
                  {catPills.map((p) => (
                    <button key={p.id} type="button" className="bo-pill" aria-pressed={category === p.id} onClick={() => setCategory(p.id)}>
                      {p.id === 'Alle' ? 'Alle' : p.id}
                      <span className="bo-pill-count num">{p.count}</span>
                    </button>
                  ))}
                </div>
                <span className="grow" />
                {/* Medien: die Suche steht in derselben Zeile wie die Filter, eine Werkzeugleiste statt zwei. */}
                {medien && (
                  <label className="bo-field bo-search bo-search-inline">
                    <IconSearch size={16} strokeWidth={1.75} aria-hidden="true" />
                    <input type="search" aria-label="Medien durchsuchen" placeholder="Medien durchsuchen…" value={query} onChange={(e) => setQuery(e.target.value)} />
                  </label>
                )}
                <Select label="Art" className="bo-select-filter" value={kind} onChange={setKind} options={KIND_FILTERS.map((k) => ({ value: k.id, label: k.label }))} />
                <Select label="Herkunft" className="bo-select-filter" value={origin} onChange={setOrigin} options={origins.map((o) => ({ value: o, label: o === 'alle' ? 'Alle Herkünfte' : o === 'datei' ? 'Dateien' : originLabel(o) }))} />
                {medien && <InfoTip label="Was in den Medien liegt" text="Hier liegt, was die Teams erzeugt oder geholt haben: Bilder, Videos, 3D-Modelle, Canvas-Screens, Texte und Artifacts. Das Referenz-Board bleibt für deine eigenen Referenzen. Gefällt dir ein Ergebnis als Vorlage, hol es mit „Als Referenz merken“ ins Board." />}
              </div>
              {!all ? (
                <p className="muted" role="status">
                  Lädt
                </p>
              ) : visible.length === 0 ? (
                <p className="bo-empty">
                  {medien && !(query || origin !== 'alle' || kind !== 'alle' || category !== 'Alle')
                    ? 'Noch keine Medien. Was die Teams erzeugen (Bilder, Videos, 3D, Texte), landet hier.'
                    : !medien && view === 'eingang'
                    ? inbox.length
                      ? 'Nichts im Eingang zu diesem Filter.'
                      : 'Der Eingang ist leer. Füg Links ein oder zieh Dateien hierher.'
                    : query || origin !== 'alle' || kind !== 'alle' || category !== 'Alle'
                      ? 'Keine Karten zu diesem Filter.'
                      : 'Noch keine Karten. Zieh Bilder hierher oder füg oben einen Link ein.'}
                </p>
              ) : (
                <Grid
                  cards={visible}
                  selected={selected}
                  selecting={(!medien && view === 'eingang') || selected.length > 0}
                  blockOf={blockOf}
                  onToggle={toggle}
                  onDetail={open}
                  onOpen={(id, el) => {
                    lastFocus.current = el
                    setBig(id)
                  }}
                  onSelectAll={() => setSelected(visible.map((c) => c.id))}
                  onClear={() => setSelected([])}
                  onPoster={async (id, f) => {
                    const r = await window.bax.setPoster(id, await f.arrayBuffer())
                    say(typeof r === 'string' ? r : 'Vorschaubild gesetzt', typeof r === 'string')
                  }}
                />
              )}
            </section>
          )}
          {selected.length > 0 && (medien || view !== 'bausteine') && (
            <div className="bo-select" role="toolbar" aria-label="Auswahl">
              <span className="bo-select-count">
                <span className="num">{selected.length}</span> ausgewählt
              </span>
              {medien && (
                <button className="bo-btn-main" onClick={() => void merken(selected)}>
                  <IconBookmark size={16} strokeWidth={2} aria-hidden="true" />
                  Als Referenz merken
                </button>
              )}
              {!medien && view === 'eingang' && (
                <button className="bo-btn-main" onClick={() => void triage('keep')}>
                  <IconTick size={16} strokeWidth={2} aria-hidden="true" />
                  In die Sammlung
                </button>
              )}
              <MenuButton text="Einordnen in" label="Einordnen in Kategorie" icon={IconFolderIn} className="bo-btn" items={CATEGORIES.map((c) => ({ id: c, label: c }))} onSelect={(c) => void triage('keep', c as Category)} />
              <button className="bo-btn" onClick={() => setEditing({ name: '', kind: 'figur', cards: selected })}>
                <IconLayers size={16} strokeWidth={1.5} aria-hidden="true" />
                Baustein anlegen
              </button>
              {!medien && (
                <Tip text="Das Design-Team schlägt aus diesen Karten einen Stil-Baustein vor. Du bestätigst ihn danach.">
                  <button className="bo-btn" onClick={() => void deriveStyle()}>
                    <IconSpark size={16} strokeWidth={1.5} aria-hidden="true" />
                    Stil ableiten
                  </button>
                </Tip>
              )}
              <span className="grow" />
              {confirmDiscard ? (
                <button className="btn danger" onClick={() => void triage('discard')}>
                  Wirklich verwerfen
                </button>
              ) : (
                <button className="bo-btn ghost" onClick={() => setConfirmDiscard(true)}>
                  Verwerfen
                </button>
              )}
              <IconButton icon={IconCross} className="bo-icon-btn" label="Auswahl aufheben (Esc)" tip="Auswahl aufheben (Esc)" onClick={() => setSelected([])} />
            </div>
          )}
        </div>
      )}
      {big && bigIndex >= 0 && (
        <Lightbox
          cards={visible}
          index={bigIndex}
          blocks={blockOf}
          selected={selected.includes(big)}
          onToggle={() => toggle(big)}
          onIndex={(i) => setBig(visible[i].id)}
          onDetails={() => open(big)}
          onClose={() => {
            setBig(null)
            requestAnimationFrame(() => lastFocus.current?.focus())
          }}
        />
      )}
      {editing && (
        <BlockEditor
          draft={editing}
          cards={cards}
          onClose={() => setEditing(null)}
          onSaved={(b, created) => {
            setEditing(null)
            setSelected([])
            setActive(null)
            setView('bausteine')
            say(created ? `Baustein „${b.name}“ angelegt` : `Baustein „${b.name}“ gespeichert`)
          }}
        />
      )}
    </>
  )
}

/** „Neu im Eingang“: die drei neuesten Karten mit kleiner Vorschau und Einordnen mit einem Klick. */
function InboxStrip({ cards, onOpen, onSort, onFile }: { cards: Card[]; onOpen: (id: string) => void; onSort: () => void; onFile: (c: Card, cat: Category) => void }): React.JSX.Element {
  return (
    <section className="bo-section" aria-labelledby="bo-new-title">
      <div className="bo-section-head">
        <h2 id="bo-new-title" className="bo-h2">
          Neu im Eingang
        </h2>
        <span className="grow" />
        <button type="button" className="bo-link" onClick={onSort}>
          Alle sortieren
        </button>
      </div>
      <ul className="bo-inbox">
        {cards.map((c) => (
          <li key={c.id} className="bo-inbox-card">
            <button type="button" className="bo-inbox-thumb" aria-label={`${c.title} öffnen`} onClick={() => onOpen(c.id)}>
              <CardPreview card={c} mini />
            </button>
            <div className="bo-inbox-body">
              <strong className="bo-inbox-title">{c.title}</strong>
              <span className="bo-meta">
                {c.source === 'cloud' ? 'Vom Handy' : sourceLabel(c)} · {agoLabel(c.createdAt)}
              </span>
              <div className="bo-inbox-actions">
                <button type="button" className="bo-quick" aria-label={`„${c.title}“ in ${c.category} einordnen`} onClick={() => onFile(c, c.category)}>
                  {c.category}
                </button>
                <MenuButton text="Andere" label={`„${c.title}“ in andere Kategorie einordnen`} className="bo-quick ghost" items={CATEGORIES.filter((k) => k !== c.category).map((k) => ({ id: k, label: k }))} onSelect={(k) => onFile(c, k as Category)} />
              </div>
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** Raster mit gleich hohen Vorschauen (16:11). Tastatur: Enter öffnet, Leertaste wählt, Strg+A wählt alle, Esc hebt auf. */
function Grid({
  cards,
  selected,
  selecting,
  blockOf,
  onToggle,
  onDetail,
  onOpen,
  onSelectAll,
  onClear,
  onPoster
}: {
  cards: Card[]
  selected: string[]
  selecting: boolean
  blockOf: Map<string, Block[]>
  onToggle: (id: string) => void
  onDetail: (id: string) => void
  onOpen: (id: string, el: HTMLElement) => void
  onSelectAll: () => void
  onClear: () => void
  onPoster: (id: string, f: File) => void
}): React.JSX.Element {
  return (
    <div
      className={selecting ? 'bo-grid selecting' : 'bo-grid'}
      role="list"
      aria-label="Karten"
      onKeyDown={(e) => {
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a' && !isEditable(e.target)) {
          e.preventDefault()
          onSelectAll()
        } else if (e.key === 'Escape' && selected.length) onClear()
      }}
    >
      {cards.map((c) => (
        <Tile key={c.id} card={c} selected={selected.includes(c.id)} selecting={selecting} blocks={blockOf.get(c.id) ?? []} onToggle={onToggle} onDetail={onDetail} onOpen={onOpen} onPoster={onPoster} />
      ))}
    </div>
  )
}

function Tile({
  card,
  selected,
  selecting,
  blocks,
  onToggle,
  onDetail,
  onOpen,
  onPoster
}: {
  card: Card
  selected: boolean
  selecting: boolean
  blocks: Block[]
  onToggle: (id: string) => void
  onDetail: (id: string) => void
  onOpen: (id: string, el: HTMLElement) => void
  onPoster: (id: string, f: File) => void
}): React.JSX.Element {
  const [hot, setHot] = useState(false)
  const [dropping, setDropping] = useState(false)
  // Im Eingang öffnet Enter oder Doppelklick die große Ansicht, in der Sammlung die Karte selbst.
  const inbox = !!card.inbox
  const label = [card.title, CARD_KIND[card.kind], card.category, sourceLabel(card), blocks.length ? `Baustein ${blocks.map((b) => b.name).join(', ')}` : '', card.watch?.state === 'fertig' ? 'Teams haben zugeschaut' : '', selected ? 'ausgewählt' : ''].filter(Boolean).join(', ')
  // Ein Bildschirmfoto auf eine Karte ohne eigenes Bild ziehen: wird ihr Vorschaubild.
  const takesPoster = card.kind !== 'image'
  const openMain = (el: HTMLElement): void => (inbox ? onOpen(card.id, el) : onDetail(card.id))
  return (
    <div
      className={`bo-card${selected ? ' selected' : ''}${dropping ? ' dropping' : ''}`}
      role="listitem"
      onMouseEnter={() => setHot(true)}
      onMouseLeave={() => setHot(false)}
      onDragOver={(e) => {
        if (!takesPoster || !e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        e.stopPropagation()
        setDropping(true)
      }}
      onDragLeave={() => setDropping(false)}
      onDrop={(e) => {
        if (!takesPoster) return
        const f = [...e.dataTransfer.files]
        if (f.length !== 1 || !f[0].type.startsWith('image/')) return
        e.preventDefault()
        e.stopPropagation()
        setDropping(false)
        onPoster(card.id, f[0])
      }}
    >
      <button
        type="button"
        className="bo-card-open"
        aria-label={label}
        onFocus={() => setHot(true)}
        onBlur={() => setHot(false)}
        onClick={(e) => (e.altKey ? onOpen(card.id, e.currentTarget) : selecting ? onToggle(card.id) : openMain(e.currentTarget))}
        onDoubleClick={(e) => selecting && openMain(e.currentTarget)}
        onKeyDown={(e) => {
          if (e.key === ' ') {
            e.preventDefault()
            onToggle(card.id)
          } else if (e.key === 'Enter') {
            e.preventDefault()
            openMain(e.currentTarget)
          }
        }}
      >
        <span className="bo-card-media">
          <CardPreview card={card} active={hot} />
        </span>
        <span className="bo-card-body">
          <span className="bo-card-title">{card.title}</span>
          <span className="bo-meta">
            <CatDot category={card.category} />
            <span className="bo-meta-text">
              {card.category} · {sourceLabel(card)} · {dayLabel(card.createdAt)}
            </span>
            {blocks.length > 0 && (
              <span className="bo-meta-block">
                <IconLayers size={12} strokeWidth={1.5} aria-hidden="true" />
                {blocks.length === 1 ? blocks[0].name : `${blocks.length} Bausteine`}
              </span>
            )}
          </span>
        </span>
      </button>
      <label className="bo-check">
        <input type="checkbox" checked={selected} onChange={() => onToggle(card.id)} aria-label={`${card.title} auswählen`} tabIndex={-1} />
        <span aria-hidden="true">{selected && <IconTick size={12} strokeWidth={2.5} />}</span>
      </label>
    </div>
  )
}

/** Aktionen für 3D-Dateien: in Blender (oder dem Standardprogramm) öffnen, im Ordner zeigen. */
export function ModelActions({ card, onMessage }: { card: Card; onMessage?: (text: string) => void }): React.JSX.Element {
  const [opener, setOpener] = useState<'blender' | 'standard' | null>(null)
  const [msg, setMsg] = useState('')
  useEffect(() => void window.bax.modelOpener().then(setOpener), [])
  const report = (t: string): void => (onMessage ? onMessage(t) : setMsg(t))
  return (
    <>
      <Tip text={opener === 'blender' ? 'Startet Blender und lädt die Datei in eine leere Szene.' : 'Blender wurde auf diesem Rechner nicht gefunden.'}>
        <button className="btn with-icon" disabled={!opener} onClick={() => void window.bax.openModel(card.id, 'open').then(report)}>
          <IconExternal size={16} strokeWidth={1.5} aria-hidden="true" />
          {opener === 'standard' ? 'Mit Standardprogramm öffnen' : 'In Blender öffnen'}
        </button>
      </Tip>
      <Tip text="Zeigt die Datei im Ordner. Von dort kannst du sie in einen Web-Betrachter ziehen, BaxOS lädt sie nirgendwohin hoch.">
        <button className="btn with-icon" onClick={() => void window.bax.openModel(card.id, 'folder').then(report)}>
          <IconFolderOpen size={16} strokeWidth={1.5} aria-hidden="true" />
          Im Ordner zeigen
        </button>
      </Tip>
      {msg && (
        <span className="error-text" role="alert">
          {msg}
        </span>
      )}
    </>
  )
}

/** Große Ansicht mit Pfeiltasten durch die sichtbare Liste. */
function Lightbox({
  cards,
  index,
  blocks,
  selected,
  onToggle,
  onIndex,
  onDetails,
  onClose
}: {
  cards: Card[]
  index: number
  blocks: Map<string, Block[]>
  selected: boolean
  onToggle: () => void
  onIndex: (i: number) => void
  onDetails: () => void
  onClose: () => void
}): React.JSX.Element {
  const card = cards[index]
  const box = useRef<HTMLDivElement>(null)
  const backdrop = useExit<HTMLDivElement>()
  const reduced = useReducedMotion()
  const [msg, setMsg] = useState('')
  useEffect(() => box.current?.focus(), [])
  useEscAussen(box, onClose)
  useEffect(() => setMsg(''), [card.id])
  const go = (d: number): void => onIndex((index + d + cards.length) % cards.length)
  const src = thumbOf(card)
  const inBlocks = blocks.get(card.id) ?? []
  return (
    <div ref={backdrop} className="dialog-backdrop bo-big-backdrop" onClick={onClose}>
      <div
        ref={box}
        tabIndex={-1}
        className="panel bo-big"
        role="dialog"
        aria-modal="true"
        aria-label={`${card.title}, ${index + 1} von ${cards.length}`}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (isEditable(e.target)) return
          if (e.key === 'Escape') onClose()
          else if (e.key === 'ArrowRight') go(1)
          else if (e.key === 'ArrowLeft') go(-1)
          else return
          e.preventDefault()
        }}
      >
        <div className="bo-big-stage">
          {card.kind === 'image' && card.asset && <img src={asset(card.asset)} alt={card.title} />}
          {card.kind === 'video' && card.asset && <video key={card.id} src={asset(card.asset)} poster={card.poster ? asset(card.poster) : undefined} controls muted autoPlay={!reduced} loop playsInline />}
          {(card.kind === 'model' || card.kind === 'url') &&
            (src ? (
              <img src={asset(src)} alt={card.title} />
            ) : (
              <div className="bo-big-empty">
                <span className="bo-ph-big">{card.kind === 'url' ? originLabel(card.origin) || hostOf(card.url) : fileExt(card)}</span>
                <span className="muted">{card.kind === 'url' ? 'Kein Vorschaubild. Zieh ein Bildschirmfoto auf die Karte.' : fmtSize(card.size)}</span>
              </div>
            ))}
          {card.kind === 'text' && (
            <div className="reading">
              <Markdown text={card.text ?? ''} />
            </div>
          )}
          {card.kind === 'artifact' && <div className="bo-big-empty muted">Artifact, Inhalt unter Details</div>}
          {cards.length > 1 && (
            <>
              <IconButton icon={IconChevronLeft} className="bo-big-nav prev" label="Vorherige Karte (Pfeil links)" tip="Vorherige (←)" onClick={() => go(-1)} />
              <IconButton icon={IconChevronRight} className="bo-big-nav next" label="Nächste Karte (Pfeil rechts)" tip="Nächste (→)" onClick={() => go(1)} />
            </>
          )}
        </div>
        <div className="bo-big-info">
          <div className="bo-big-head">
            <h2 title={card.title}>{card.title}</h2>
            <span className="muted num">
              {index + 1} / {cards.length}
            </span>
            <Tip text="Schließen (Esc)">
              <button type="button" className="icon-btn" aria-label="Schließen" onClick={onClose}>
                <IconCross size={16} strokeWidth={1.5} aria-hidden="true" />
              </button>
            </Tip>
          </div>
          <div className="bo-big-meta">
            <span className="chip">{CARD_KIND[card.kind]}</span>
            {card.origin && <span className="chip">{originLabel(card.origin)}</span>}
            <span className="chip">{card.category}</span>
            {inBlocks.map((b) => (
              <span key={b.id} className="chip bo-chip-block">
                <IconLayers size={12} strokeWidth={1.5} aria-hidden="true" />
                {BLOCK_LABEL[b.kind]} {b.name}
              </span>
            ))}
          </div>
          <div className="bo-big-actions">
            <button className="btn with-icon" aria-pressed={selected} onClick={onToggle}>
              <IconTick size={16} strokeWidth={1.5} aria-hidden="true" />
              {selected ? 'Ausgewählt' : 'Auswählen'}
            </button>
            {card.kind === 'model' && <ModelActions card={card} onMessage={setMsg} />}
            {card.kind === 'url' && card.url && (
              <a className="btn with-icon" href={card.url} target="_blank" rel="noreferrer">
                <IconExternal size={16} strokeWidth={1.5} aria-hidden="true" />
                Seite öffnen
              </a>
            )}
            <LinkVideoButton card={card} />
            <span className="grow" />
            <button className="btn with-icon" onClick={onDetails}>
              <IconExpandDiag size={16} strokeWidth={1.5} aria-hidden="true" />
              Details
            </button>
          </div>
          {msg && (
            <p className="error-text" role="alert">
              {msg}
            </p>
          )}
        </div>
      </div>
    </div>
  )
}


/** Geöffnete Karte: Bühne mit Blättern und Filmstreifen links, Seitenfeld rechts (Entwurf „Karte geöffnet“). */
function Detail({
  card,
  blocks,
  list,
  index,
  backLabel,
  tabs,
  onBack,
  onNav,
  onRemoved,
  onBlock,
  onGive,
  onMerken
}: {
  card: Card
  blocks: Block[]
  list: Card[]
  index: number
  backLabel: string
  tabs: React.ReactNode
  onBack: () => void
  onNav: (id: string) => void
  onRemoved: () => void
  onBlock: () => void
  onGive: (team: TeamId) => void
  /** MEDIEN: nur bei einem Medium, holt die Karte ins Referenz-Board. */
  onMerken?: () => void
}): React.JSX.Element {
  const [view, setView] = useState<ArtifactView | null>(null)
  const [playRun, setPlayRun] = useState(0)
  const [version, setVersion] = useState<number | undefined>(undefined)
  const [title, setTitle] = useState(card.title)
  const [note, setNote] = useState(card.note)
  const [tags, setTags] = useState(card.tags)
  const [tagDraft, setTagDraft] = useState('')
  const [confirm, setConfirm] = useState(false)
  const [posterMsg, setPosterMsg] = useState('')
  const [dims, setDims] = useState('')
  const posterInput = useRef<HTMLInputElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const root = useRef<HTMLDivElement>(null)
  const stripRef = useRef<HTMLDivElement>(null)
  // Öffnen: aus der Kachel heraus skalieren (Ursprung = Mitte der Kachel), sonst nur einblenden. Bei „weniger
  // Bewegung“ schaltet ui2.css die Animation ab.
  useLayoutEffect(() => {
    const el = root.current
    if (!el) return
    const from = openOrigin
    openOrigin = null
    const box = el.getBoundingClientRect()
    el.style.transformOrigin = from ? `${from.left + from.width / 2 - box.left}px ${from.top + from.height / 2 - box.top}px` : 'center top'
    el.classList.add(from ? 'opening' : 'fading')
    const done = (e: AnimationEvent): void => {
      if (e.target === el) el.classList.remove('opening', 'fading')
    }
    el.addEventListener('animationend', done)
    return () => el.removeEventListener('animationend', done)
  }, [])
  // Nach dem Öffnen per Klick liegt der Fokus nirgends: auf die Karte setzen, damit Pfeiltasten und Esc wirken.
  useEffect(() => {
    if (!document.activeElement || document.activeElement === document.body) root.current?.focus({ preventScroll: true })
  }, [])
  // Filmstreifen: die offene Karte in die Mitte rollen, nur waagerecht im Streifen selbst.
  useEffect(() => {
    const el = stripRef.current
    const on = el?.querySelector<HTMLElement>('[aria-current="true"]')
    if (el && on) el.scrollLeft = on.offsetLeft - (el.clientWidth - on.offsetWidth) / 2
  }, [card.id])

  useEffect(() => {
    if (card.artifactId) void window.bax.artifact(card.artifactId, version).then(setView)
  }, [card.artifactId, version, card])
  useEffect(() => setTags(card.tags), [card.tags])

  const save = (patch: Parameters<typeof window.bax.updateCard>[1]): void => void window.bax.updateCard(card.id, patch)
  const saveTags = (next: string[]): void => {
    setTags(next)
    save({ tags: next })
  }
  const artifactLoading = card.kind === 'artifact' && !view
  const canRebuild = card.kind === 'image' || !!card.poster
  const go = (d: number): void => {
    if (list.length < 2 || index < 0) return
    onNav(list[(index + d + list.length) % list.length].id)
  }
  // Filmstreifen: Nachbarn um die offene Karte, höchstens neun.
  const strip = useMemo(() => {
    if (index < 0 || list.length < 2) return []
    const from = Math.max(0, Math.min(index - 4, list.length - 9))
    return list.slice(from, from + 9)
  }, [list, index])
  const sizeInfo = [CARD_KIND[card.kind], dims, fmtSize(card.size)].filter(Boolean).join(' · ')

  return (
    <div
      ref={root}
      className="bo-detail-wrap"
      tabIndex={-1}
      onKeyDown={(e) => {
        // Nur Tasten aus der Karte selbst: nicht aus Feldern, Video, Auswahllisten oder Fenstern im Portal.
        const t = e.target as HTMLElement
        if (e.defaultPrevented || !root.current?.contains(t) || isEditable(t) || t instanceof HTMLVideoElement || t.closest('[role="combobox"], [role="listbox"], [role="menu"], [role="dialog"]')) return
        if (e.key === 'ArrowRight') go(1)
        else if (e.key === 'ArrowLeft') go(-1)
        else if (e.key === 'Escape') onBack()
        else return
        e.preventDefault()
      }}
    >
      <div className="bo-detail-top">
          <button type="button" className="bo-back" onClick={onBack}>
            <IconArrowLeft size={16} strokeWidth={1.75} aria-hidden="true" />
            {backLabel}
          </button>
          {index >= 0 && list.length > 1 && (
            <span className="bo-meta num">
              {index + 1} von {list.length}
            </span>
          )}
          {tabs}
          <span className="grow" />
          {list.length > 1 && index >= 0 && (
            <span className="bo-detail-nav">
              <IconButton icon={IconChevronLeft} className="bo-icon-btn" label="Vorherige Karte (Pfeil links)" tip="Vorherige (←)" onClick={() => go(-1)} />
              <IconButton icon={IconChevronRight} className="bo-icon-btn" label="Nächste Karte (Pfeil rechts)" tip="Nächste (→)" onClick={() => go(1)} />
            </span>
          )}
      </div>
      <div className="bo-detail">
      <section className="bo-stage-col" aria-label="Vorschau">
        <div className={card.kind === 'artifact' || card.kind === 'text' ? 'bo-stage bo-stage-doc' : 'bo-stage'}>
          {card.kind === 'image' && <img className="bo-shot" src={asset(card.asset!)} alt={card.title} onLoad={(e) => setDims(`${e.currentTarget.naturalWidth} × ${e.currentTarget.naturalHeight}`)} />}
          {card.kind === 'video' && <video ref={videoRef} className="bo-shot bo-detail-video" src={asset(card.asset!)} poster={card.poster ? asset(card.poster) : undefined} controls muted playsInline preload="metadata" onLoadedMetadata={(e) => setDims(`${e.currentTarget.videoWidth} × ${e.currentTarget.videoHeight}`)} />}
          {card.kind === 'model' &&
            (card.poster ? (
              <img className="bo-shot" src={asset(card.poster)} alt={card.title} />
            ) : (
              <div className="bo-stage-empty bo-pv-model">
                <CardPreview card={card} />
              </div>
            ))}
          {card.kind === 'text' && (
            <div className="reading">
              <Markdown text={card.text ?? ''} />
            </div>
          )}
          {card.kind === 'url' &&
            (card.poster ? (
              <img className="bo-shot" src={asset(card.poster)} alt={card.title} />
            ) : (
              <div className="bo-stage-empty">
                <span className="bo-stage-link">
                  <CardPreview card={card} />
                </span>
              </div>
            ))}
          {artifactLoading && (
            <p className="bo-stage-empty muted" role="status">
              Lädt
            </p>
          )}
          {card.kind === 'artifact' &&
            view &&
            (view.artifact.kind === 'html' && view.play ? (
              // Spielbar aus Claude importiert: durchklicken wie in der Claude-App, abgeschottet wie im Canvas.
              <div className="bo-spiel">
                <PlayFrame id={view.play} title={card.title} w="100%" h="100%" run={playRun} className="bo-spiel-frame" />
                <IconButton icon={IconRotateCcw} className="icon-btn bo-spiel-restart" label="Neu starten" tip="Neu starten: zurück zum Anfangszustand" onClick={() => setPlayRun((r) => r + 1)} />
              </div>
            ) : view.artifact.kind === 'html' ? (
              <iframe title={card.title} sandbox="" srcDoc={view.content} />
            ) : view.artifact.kind === 'markdown' ? (
              <div className="reading">
                <Markdown text={view.content} />
              </div>
            ) : (
              <pre className="plain">{view.content}</pre>
            ))}
        </div>
        {strip.length > 1 && (
          <div ref={stripRef} className="bo-strip" role="group" aria-label="Filmstreifen">
            {strip.map((c) => (
              <button key={c.id} type="button" className="bo-strip-item" aria-label={c.title} aria-current={c.id === card.id ? 'true' : undefined} onClick={() => c.id !== card.id && onNav(c.id)}>
                <CardPreview card={c} mini />
              </button>
            ))}
          </div>
        )}
      </section>

      <aside className="bo-side" aria-label="Angaben zur Karte">
        <div className="bo-side-head">
          <span className="bo-meta">
            <CatDot category={card.category} />
            {card.category} · {card.source === 'cloud' ? 'vom Handy' : sourceLabel(card)}
            {card.team && card.source !== 'agent' ? ` · ${teamName(card.team)}` : ''} · {dayLabel(card.createdAt, true)}
          </span>
          <input className="bo-side-title" aria-label="Titel" value={title} onChange={(e) => setTitle(e.target.value)} onBlur={() => title.trim() && title !== card.title && save({ title })} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
        </div>

        <div className="bo-side-actions">
          {onMerken && (
            <Tip text="Holt das Ergebnis ins Referenz-Board. Dort gilt es als deine Referenz, die Teams als Vorlage nutzen.">
              <button type="button" className="bo-btn wide" onClick={onMerken}>
                <IconBookmark size={16} strokeWidth={1.5} aria-hidden="true" />
                Als Referenz merken
              </button>
            </Tip>
          )}
          {canRebuild && <RebuildButton card={card} label="Auf dem Canvas weiterbauen" className="bo-btn-main wide" icon={<IconPlus size={16} strokeWidth={2} aria-hidden="true" />} />}
          <div className="bo-side-pair">
            <MenuButton text="Einem Team geben" label="Einem Team geben" className="bo-btn" items={TEAMS.map((t) => ({ id: t.id, label: t.name }))} onSelect={(t) => onGive(t as TeamId)} tip="Öffnet den Chat des Teams mit einem vorausgefüllten Auftrag zu dieser Karte. Gesendet wird erst, wenn du willst." />
            <button type="button" className="bo-btn" onClick={onBlock}>
              Als Baustein
            </button>
          </div>
          {card.kind === 'url' && card.url && (
            <div className="bo-side-pair">
              <a className="bo-btn" href={card.url} target="_blank" rel="noreferrer">
                <IconExternal size={16} strokeWidth={1.5} aria-hidden="true" />
                Seite öffnen
              </a>
              <LinkVideoButton card={card} />
            </div>
          )}
          {card.kind === 'model' && (
            <div className="bo-side-pair">
              <ModelActions card={card} />
            </div>
          )}
        </div>

        <div className="bo-side-group">
          <span className="bo-side-label" id={`bo-cat-${card.id}`}>
            Kategorie{card.review ? ' · Vorschlag, bitte prüfen' : ''}
          </span>
          <div className="bo-pills" role="group" aria-labelledby={`bo-cat-${card.id}`}>
            {CATEGORIES.map((c) => (
              <button key={c} type="button" className="bo-pill small" aria-pressed={card.category === c} onClick={() => save({ category: c as Category })}>
                {c}
              </button>
            ))}
          </div>
          {card.review && (
            <button type="button" className="bo-link" onClick={() => save({ category: card.category })}>
              Kategorie bestätigen
            </button>
          )}
        </div>

        <div className="bo-side-group">
          <span className="bo-side-label">Was daran gefällt</span>
          <ul className="bo-tags" aria-label="Tags">
            {tags.map((t) => (
              <li key={t} className="bo-tag">
                {t}
                <button type="button" className="bo-tag-x" aria-label={`Tag ${t} entfernen`} onClick={() => saveTags(tags.filter((x) => x !== t))}>
                  <IconCross size={12} strokeWidth={2} aria-hidden="true" />
                </button>
              </li>
            ))}
            <li>
              <input
                className="bo-tag-add"
                aria-label="Merkmal hinzufügen"
                placeholder="+ Merkmal"
                value={tagDraft}
                onChange={(e) => setTagDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter' && e.key !== ',') return
                  e.preventDefault()
                  const add = tagDraft.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean)
                  if (add.length) saveTags([...new Set([...tags, ...add])])
                  setTagDraft('')
                }}
                onBlur={() => {
                  const add = tagDraft.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean)
                  if (add.length) saveTags([...new Set([...tags, ...add])])
                  setTagDraft('')
                }}
              />
            </li>
          </ul>
        </div>

        <label className="bo-side-group">
          <span className="bo-side-label">Notiz</span>
          <AutoTextarea className="bo-note" rows={3} placeholder="Was soll ein Team davon übernehmen?" value={note} onChange={(e) => setNote(e.target.value)} onBlur={() => note !== card.note && save({ note })} />
        </label>

        {view && (
          <label className="bo-side-group">
            <span className="bo-side-label">Version</span>
            <Select className="full" value={String(view.version)} onChange={(v) => setVersion(Number(v))} options={view.artifact.versions.map((v) => ({ value: String(v.n), label: `Version ${v.n}`, hint: niceDate(v.at, true) }))} />
          </label>
        )}

        {blocks.length > 0 && (
          <div className="bo-side-group">
            <span className="bo-side-label">Benutzt von</span>
            <ul className="bo-used">
              {blocks.map((b) => (
                <li key={b.id} className="bo-used-row">
                  <IconLayers size={14} strokeWidth={1.5} aria-hidden="true" />
                  <span className="grow">
                    {BLOCK_LABEL[b.kind]} · {b.name}
                  </span>
                  <span className="bo-meta">{dayLabel(b.updatedAt)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {kannVerbessern(card) && <VerbessernPanel card={card} />}

        {card.kind === 'video' && <WatchPanel card={card} video={videoRef} />}

        {card.kind !== 'image' && (
          <div className="bo-side-group">
            <span className="bo-side-label">Vorschaubild</span>
            <div className="bo-poster-row">
              <button type="button" className="bo-btn" onClick={() => posterInput.current?.click()}>
                {card.poster ? 'Vorschaubild ersetzen' : 'Vorschaubild wählen'}
              </button>
              <input
                ref={posterInput}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  e.target.value = ''
                  if (f)
                    void f
                      .arrayBuffer()
                      .then((d) => window.bax.setPoster(card.id, d))
                      .then((r) => setPosterMsg(typeof r === 'string' ? r : ''))
                }}
              />
              {posterMsg && (
                <span className="error-text" role="alert">
                  {posterMsg}
                </span>
              )}
            </div>
          </div>
        )}

        <div className="bo-side-foot">
          <span className="bo-meta num">{sizeInfo}</span>
          {confirm ? (
            <span className="bo-side-confirm">
              <button type="button" className="btn danger compact" onClick={() => {
                void window.bax.removeCard(card.id)
                onRemoved()
              }}>
                Endgültig entfernen
              </button>
              <button type="button" className="bo-link" onClick={() => setConfirm(false)}>
                Behalten
              </button>
            </span>
          ) : (
            <button type="button" className="bo-link" onClick={() => setConfirm(true)}>
              Entfernen
            </button>
          )}
        </div>
      </aside>
      </div>
    </div>
  )
}
