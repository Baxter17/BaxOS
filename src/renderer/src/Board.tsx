import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronLeft, ChevronRight, ExternalLink, FolderInput, FolderOpen, Layers, Maximize2, Plus, Sparkles, X } from 'lucide-react'
import { CATEGORIES, type ArtifactView, type Block, type Card, type Category, type TeamId } from '../../shared/types'
import { BLOCK_LABEL, MAIN_ORIGINS, linksIn, originLabel } from '../../shared/boardShared'
import { MAX_SEND_CARDS } from '../../shared/types'
import { Markdown } from './Markdown'
import { categoryFromTeam } from './labels'
import { AutoTextarea, CARD_KIND, CARD_SOURCE, IconButton, InfoTip, MenuButton, niceDate, PageHeader, Select, teamName, Tip } from './ui'
import { addBoardFile, asset, CardMedia, fileExt, fmtSize, hostOf, KIND_MARK, thumbOf, tileAspect, useMasonry, useReducedMotion } from './boardMedia'
import { BlockEditor, BlocksView, type BlockDraft } from './BoardBlocks'
import { Viewer3D } from './Viewer3D'
import { CanvasView } from './Canvas'
import { RebuildButton } from './canvas/Rebuild'
// ZUSCHAUEN: Teams zeigen, Bildschirm aufnehmen, Video laden
import { LinkVideoButton, ScreenRecordButton, WatchPanel } from './Watch'
import { isVideoLink } from '../../shared/watch'
import { CloudNote } from './Cloud' // Cloud-Eingang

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
  'Leite aus den angehängten Referenz-Karten einen Baustein der Art Stil für unsere Marke ab: Bildsprache, Farben (mit Hex-Werten, wenn erkennbar), Schrift, Komposition und was wir vermeiden. Sieh dir jede Karte mit board_get an. Lege das Ergebnis mit baustein_vorschlag als Entwurf ab (art stil, karten = die angehängten Karten) und nenne in der Antwort Name und Kernaussage.'

/** focus: Karte, die beim Öffnen des Boards direkt im Tab erscheinen soll (aus Palette oder Übersicht). */
export function Board({ focus, onOpenTeam }: { focus?: { id: string; at: number }; onOpenTeam?: (team: TeamId, chatId?: string) => void }): React.JSX.Element {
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
  const lastFocus = useRef<HTMLElement | null>(null)

  const load = useCallback(() => {
    void window.bax.cards('', '').then(setAll)
    void window.bax.blocks().then(setBlocks)
  }, [])
  const open = useCallback((id: string) => {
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
  useEffect(() => {
    if (focus) open(focus.id)
  }, [focus, open])
  // Sprung aus dem Master („Entwurf ansehen“): Canvas zeigen und das Element wählen.
  useEffect(
    () =>
      window.bax.onCanvasReveal((id) => {
        setActive(null)
        setView('canvas')
        setReveal({ id, at: Date.now() })
      }),
    []
  )
  useEffect(
    () =>
      window.bax.onBoardChanged((opened) => {
        load()
        if (opened) open(opened)
      }),
    [load, open]
  )

  const cards = useMemo(() => all ?? [], [all])
  const byId = useCallback((id: string): Card | undefined => cards.find((c) => c.id === id), [cards])
  const inbox = useMemo(() => cards.filter((c) => c.inbox), [cards])
  const blockOf = useMemo(() => {
    const m = new Map<string, Block[]>()
    for (const b of blocks) for (const id of b.cards) m.set(id, [...(m.get(id) ?? []), b])
    return m
  }, [blocks])
  const origins = useMemo(() => {
    const count = new Map<string, number>()
    for (const c of cards) if (c.origin && !(MAIN_ORIGINS as readonly string[]).includes(c.origin)) count.set(c.origin, (count.get(c.origin) ?? 0) + 1)
    const extra = [...count.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([o]) => o)
    return ['alle', ...MAIN_ORIGINS, ...extra, 'datei']
  }, [cards])

  const visible = useMemo(() => {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
    return cards.filter((c) => {
      if (view === 'eingang' ? !c.inbox : c.inbox) return false
      if (origin === 'datei' ? !!c.origin || c.kind === 'text' || c.kind === 'artifact' : origin !== 'alle' && c.origin !== origin) return false
      if (kind !== 'alle' && c.kind !== kind) return false
      if (category === 'Zu prüfen' ? !c.review : category !== 'Alle' && c.category !== category) return false
      const hay = `${c.title} ${c.note} ${c.tags.join(' ')} ${c.text ?? ''} ${c.url ?? ''} ${originLabel(c.origin)}`.toLowerCase()
      return terms.every((t) => hay.includes(t))
    })
  }, [cards, view, origin, kind, category, query])

  // Auswahl bleibt nur für sichtbare Karten bestehen.
  useEffect(() => setSelected((s) => s.filter((id) => visible.some((c) => c.id === id))), [visible])
  useEffect(() => setConfirmDiscard(false), [selected.length])

  const say = (text: string, error = false): void => setHint(text ? { text, error } : null)

  const addFiles = useCallback(async (files: File[], source: Card['source']): Promise<void> => {
    if (!files.length) return
    say(files.length > 1 ? `${files.length} Dateien werden hinzugefügt` : 'Datei wird hinzugefügt')
    const errors: string[] = []
    for (const f of files) {
      const err = await addBoardFile(f, source).catch(() => 'Die Datei ließ sich nicht lesen.')
      if (err) errors.push(err)
    }
    const ok = files.length - errors.length
    setView((v) => (v === 'bausteine' ? 'eingang' : v))
    say(errors.length ? `${ok ? `${ok} im Eingang. ` : ''}${errors[0]}${errors.length > 1 ? ` Und ${errors.length - 1} weitere.` : ''}` : `${ok === 1 ? 'Eine Karte' : `${ok} Karten`} im Eingang`, !!errors.length)
  }, [])
  const addLinks = useCallback(async (links: string[]): Promise<void> => {
    let ok = 0
    for (const l of links) if (await window.bax.addUrl(l)) ok++
    // ZUSCHAUEN: Videos von YouTube, Instagram und TikTok lassen sich in der Karte laden.
    const video = links.some(isVideoLink) ? '. Videos lädst du in der Karte mit „Video laden“' : ''
    say(ok ? `${ok === 1 ? 'Ein Link' : `${ok} Links`} im Eingang${video}` : 'Der Link ist ungültig. Prüfe, ob er mit http:// oder https:// beginnt.', !ok)
  }, [])
  const addDraft = async (): Promise<void> => {
    const text = draft.trim()
    if (!text) return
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
    if (active || editing) return
    const onPaste = (e: ClipboardEvent): void => {
      const data = e.clipboardData
      if (!data) return
      const files = [...data.files]
      if (files.length) {
        e.preventDefault()
        void addFiles(files, 'paste')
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
  }, [active, editing, addFiles, addLinks])

  const toggle = (id: string): void => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]))
  const close = (id: string): void => {
    setTabs((t) => t.filter((x) => x !== id))
    setActive((a) => (a === id ? null : a))
  }
  const current = active ? byId(active) : undefined
  const triage = async (action: 'keep' | 'discard', cat?: Category): Promise<void> => {
    const n = selected.length
    await window.bax.triageCards(selected, action, cat)
    setSelected([])
    say(action === 'discard' ? `${n === 1 ? 'Eine Karte' : `${n} Karten`} verworfen` : cat ? `${n === 1 ? 'Eine Karte' : `${n} Karten`} in ${cat}` : `${n === 1 ? 'Eine Karte' : `${n} Karten`} in der Sammlung`)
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
  const bigIndex = big ? visible.findIndex((c) => c.id === big) : -1

  const views: { id: View; label: string; count: number }[] = [
    { id: 'sammlung', label: 'Sammlung', count: cards.length - inbox.length },
    { id: 'eingang', label: 'Eingang', count: inbox.length },
    { id: 'bausteine', label: 'Bausteine', count: blocks.length },
    { id: 'canvas', label: 'Canvas', count: -1 },
    { id: 'dreid', label: '3D', count: cards.filter((c) => c.kind === 'model' && !c.archived).length }
  ]

  return (
    <>
      <PageHeader crumb="Werkzeuge / Referenz-Board" title="Referenz-Board" />
      <div className="tabs bo-tabs" role="tablist" aria-label="Ansicht und offene Karten">
        {views.map((v) => (
          <button
            key={v.id}
            role="tab"
            aria-selected={!current && view === v.id}
            className="tab"
            onClick={() => {
              setActive(null)
              setView(v.id)
              setSelected([])
            }}
          >
            {v.label}
            {v.count >= 0 && <span className={v.id === 'eingang' && v.count > 0 ? 'count lit' : 'count quiet'}>{v.count}</span>}
          </button>
        ))}
        {tabs.map((id) => {
          const c = byId(id)
          if (!c) return null
          return (
            <span key={id} className="tab-wrap">
              <button role="tab" aria-selected={active === id} className="tab" title={c.title} onClick={() => setActive(id)}>
                {c.title}
              </button>
              <IconButton icon={X} className="icon-btn compact tab-close" label={`${c.title} schließen`} onClick={() => close(id)} />
            </span>
          )
        })}
        {!current && view === 'bausteine' && blocks.length > 0 && (
          <>
            <span className="grow" />
            <button className="btn primary compact tab-action" onClick={() => setEditing({ name: '', kind: 'figur', cards: [] })}>
              <Plus size={16} strokeWidth={1.5} aria-hidden="true" />
              Neuer Baustein
            </button>
          </>
        )}
      </div>
      {current ? (
        <Detail key={current.id} card={current} blocks={blockOf.get(current.id) ?? []} onRemoved={() => close(current.id)} />
      ) : view === 'dreid' ? (
        <Viewer3D cards={cards} onOpenCard={open} />
      ) : view === 'canvas' ? (
        <CanvasView reveal={reveal} cards={cards} onOpenCard={open} onOpenTeam={onOpenTeam} />
      ) : (
        <div
          className={over ? 'board bo drop' : 'board bo'}
          onDragOver={(e) => {
            e.preventDefault()
            setOver(true)
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false)
          }}
          onDrop={(e) => {
            e.preventDefault()
            setOver(false)
            const files = [...e.dataTransfer.files]
            if (files.length) return void addFiles(files, 'drop')
            const links = linksIn(`${e.dataTransfer.getData('text/uri-list')}\n${e.dataTransfer.getData('text/plain')}`)
            if (links.length) void addLinks(links)
          }}
        >
          {view !== 'bausteine' && (
            <form
              className="bo-bar"
              onSubmit={(e) => {
                e.preventDefault()
                void addDraft()
              }}
            >
              <input type="search" className="search" aria-label="Board durchsuchen" placeholder="Suchen" value={query} onChange={(e) => setQuery(e.target.value)} />
              <input className="grow" aria-label="Links oder Text hinzufügen" placeholder="https://x.com/… https://mobbin.com/…" value={draft} onChange={(e) => setDraft(e.target.value)} />
              <button className={view === 'sammlung' ? 'btn primary' : 'btn'} type="submit" disabled={!draft.trim() || adding}>
                {adding ? 'Fügt hinzu' : 'Hinzufügen'}
              </button>
              <InfoTip label="So kommt etwas ins Board" text="Bilder, Videos und 3D-Dateien ziehst du auf diese Fläche oder fügst sie überall mit Einfügen ein, auch mehrere Links auf einmal. Neues landet im Eingang. Im Eingang wählt ein Klick aus, Doppelklick oder Enter öffnet die große Ansicht." />
              <ScreenRecordButton onMessage={say} />
            </form>
          )}
          {view !== 'bausteine' && (
            <div className="bo-filters">
              <div className="pills" role="group" aria-label="Herkunft">
                {origins.map((o) => (
                  <button key={o} className="pill" aria-pressed={origin === o} onClick={() => setOrigin(o)}>
                    {o === 'alle' ? 'Alle' : o === 'datei' ? 'Dateien' : originLabel(o)}
                  </button>
                ))}
              </div>
              <span className="grow" />
              <Select label="Art" value={kind} onChange={setKind} options={KIND_FILTERS.map((k) => ({ value: k.id, label: k.label }))} />
              <Select label="Kategorie" value={category} onChange={setCategory} options={[{ value: 'Alle', label: 'Alle Kategorien' }, ...CATEGORIES.map((c) => ({ value: c, label: c })), { value: 'Zu prüfen', label: 'Zu prüfen' }]} />
            </div>
          )}
          {view === 'eingang' && <CloudNote />} {/* Cloud-Eingang */}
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
          {view === 'bausteine' ? (
            <BlocksView blocks={blocks} cards={cards} onEdit={(b) => setEditing(b)} onNew={() => setEditing({ name: '', kind: 'figur', cards: [] })} />
          ) : !all ? (
            <p className="muted" role="status">
              Lädt
            </p>
          ) : visible.length === 0 ? (
            <p className="panel empty-card">
              {view === 'eingang'
                ? inbox.length
                  ? 'Nichts im Eingang zu diesem Filter.'
                  : 'Der Eingang ist leer. Füg Links ein oder zieh Dateien hierher.'
                : query || origin !== 'alle' || kind !== 'alle' || category !== 'Alle'
                  ? 'Keine Karten zu diesem Filter.'
                  : 'Noch keine Karten, zieh Bilder hierher oder füg oben einen Link ein.'}
            </p>
          ) : (
            <Masonry
              cards={visible}
              selected={selected}
              selecting={view === 'eingang' || selected.length > 0}
              blockOf={blockOf}
              onToggle={toggle}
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
          {selected.length > 0 && view !== 'bausteine' && (
            <div className="bo-select panel" role="toolbar" aria-label="Auswahl">
              <span className="bo-select-count">
                <span className="num">{selected.length}</span> ausgewählt
              </span>
              {view === 'eingang' && (
                <button className="btn primary with-icon" onClick={() => void triage('keep')}>
                  <Check size={16} strokeWidth={1.5} aria-hidden="true" />
                  In die Sammlung
                </button>
              )}
              <MenuButton text="Einordnen in" label="Einordnen in Kategorie" icon={FolderInput} items={CATEGORIES.map((c) => ({ id: c, label: c }))} onSelect={(c) => void triage('keep', c as Category)} />
              <button className="btn with-icon" onClick={() => setEditing({ name: '', kind: 'figur', cards: selected })}>
                <Layers size={16} strokeWidth={1.5} aria-hidden="true" />
                Baustein anlegen
              </button>
              <Tip text="Das Design-Team schlägt aus diesen Karten einen Stil-Baustein vor. Du bestätigst ihn danach.">
                <button className="btn with-icon" onClick={() => void deriveStyle()}>
                  <Sparkles size={16} strokeWidth={1.5} aria-hidden="true" />
                  Stil ableiten
                </button>
              </Tip>
              <span className="grow" />
              {confirmDiscard ? (
                <button className="btn danger" onClick={() => void triage('discard')}>
                  Wirklich verwerfen
                </button>
              ) : (
                <button className="btn ghost" onClick={() => setConfirmDiscard(true)}>
                  Verwerfen
                </button>
              )}
              <IconButton icon={X} label="Auswahl aufheben (Esc)" tip="Auswahl aufheben (Esc)" onClick={() => setSelected([])} />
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
            setView('bausteine')
            say(created ? `Baustein „${b.name}“ angelegt` : `Baustein „${b.name}“ gespeichert`)
          }}
        />
      )}
    </>
  )
}

/** Mauerwerk-Raster in Originalproportionen. Tastatur: Enter öffnet groß, Leertaste wählt, Strg+A wählt alle, Esc hebt auf. */
function Masonry({
  cards,
  selected,
  selecting,
  blockOf,
  onToggle,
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
  onOpen: (id: string, el: HTMLElement) => void
  onSelectAll: () => void
  onClear: () => void
  onPoster: (id: string, f: File) => void
}): React.JSX.Element {
  const { ref, columns } = useMasonry(cards, tileAspect, {
    min: 220,
    gap: 12,
    extra: 0
  })
  return (
    <div
      ref={ref}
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
      {columns.map((col, i) => (
        <div key={i} className="bo-col">
          {col.map((c) => (
            <Tile key={c.id} card={c} selected={selected.includes(c.id)} selecting={selecting} blocks={blockOf.get(c.id) ?? []} onToggle={onToggle} onOpen={onOpen} onPoster={onPoster} />
          ))}
        </div>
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
  onOpen,
  onPoster
}: {
  card: Card
  selected: boolean
  selecting: boolean
  blocks: Block[]
  onToggle: (id: string) => void
  onOpen: (id: string, el: HTMLElement) => void
  onPoster: (id: string, f: File) => void
}): React.JSX.Element {
  const [hot, setHot] = useState(false)
  const [dropping, setDropping] = useState(false)
  const media = card.kind === 'image' || ((card.kind === 'video' || card.kind === 'model' || card.kind === 'url' || card.kind === 'artifact') && !!card.poster)
  const mark = card.origin ? originLabel(card.origin) : ''
  const kindMark = card.animated ? 'GIF' : KIND_MARK[card.kind]
  const label = [card.title, CARD_KIND[card.kind], mark, blocks.length ? `Baustein ${blocks.map((b) => b.name).join(', ')}` : '', selected ? 'ausgewählt' : ''].filter(Boolean).join(', ')
  // Ein Bildschirmfoto auf eine Karte ohne eigenes Bild ziehen: wird ihr Vorschaubild.
  const takesPoster = card.kind !== 'image'
  return (
    <div
      className={`bo-tile${selected ? ' selected' : ''}${blocks.length ? ' in-block' : ''}${dropping ? ' dropping' : ''}`}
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
        className="bo-open"
        aria-label={label}
        onFocus={() => setHot(true)}
        onBlur={() => setHot(false)}
        onClick={(e) => (selecting && !e.altKey ? onToggle(card.id) : onOpen(card.id, e.currentTarget))}
        onDoubleClick={(e) => selecting && onOpen(card.id, e.currentTarget)}
        onKeyDown={(e) => {
          if (e.key === ' ') {
            e.preventDefault()
            onToggle(card.id)
          } else if (e.key === 'Enter') {
            e.preventDefault()
            onOpen(card.id, e.currentTarget)
          }
        }}
      >
        <span className={media ? 'bo-media' : 'bo-media bo-media-plain'} style={{ aspectRatio: String(tileAspect(card)) }}>
          <CardMedia card={card} active={hot} />
        </span>
        {(!media || card.kind === 'url') && (
          <span className="bo-caption">
            <span className="bo-caption-title">{card.title}</span>
            {card.kind === 'model' && card.poster && <span className="bo-caption-sub num">{`${fileExt(card)} · ${fmtSize(card.size)}`}</span>}
          </span>
        )}
        {media && card.kind !== 'url' && (
          <span className="bo-hover-title" aria-hidden="true">
            {card.title}
          </span>
        )}
      </button>
      <span className="bo-marks" aria-hidden="true">
        {mark && <span className="bo-mark">{mark}</span>}
        {kindMark && <span className="bo-mark">{kindMark}</span>}
        {blocks.length > 0 && (
          <span className="bo-mark bo-mark-block">
            <Layers size={12} strokeWidth={1.5} />
            {blocks.length === 1 ? blocks[0].name : `${blocks.length} Bausteine`}
          </span>
        )}
      </span>
      <label className="bo-check">
        <input type="checkbox" checked={selected} onChange={() => onToggle(card.id)} aria-label={`${card.title} auswählen`} tabIndex={-1} />
        <span aria-hidden="true">{selected && <Check size={12} strokeWidth={2} />}</span>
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
          <ExternalLink size={16} strokeWidth={1.5} aria-hidden="true" />
          {opener === 'standard' ? 'Mit Standardprogramm öffnen' : 'In Blender öffnen'}
        </button>
      </Tip>
      <Tip text="Zeigt die Datei im Ordner. Von dort kannst du sie in einen Web-Betrachter ziehen, BaxOS lädt sie nirgendwohin hoch.">
        <button className="btn with-icon" onClick={() => void window.bax.openModel(card.id, 'folder').then(report)}>
          <FolderOpen size={16} strokeWidth={1.5} aria-hidden="true" />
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
  const reduced = useReducedMotion()
  const [msg, setMsg] = useState('')
  useEffect(() => box.current?.focus(), [])
  useEffect(() => setMsg(''), [card.id])
  const go = (d: number): void => onIndex((index + d + cards.length) % cards.length)
  const src = thumbOf(card)
  const inBlocks = blocks.get(card.id) ?? []
  return (
    <div className="dialog-backdrop bo-big-backdrop" onClick={onClose}>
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
              <IconButton icon={ChevronLeft} className="bo-big-nav prev" label="Vorherige Karte (Pfeil links)" tip="Vorherige (←)" onClick={() => go(-1)} />
              <IconButton icon={ChevronRight} className="bo-big-nav next" label="Nächste Karte (Pfeil rechts)" tip="Nächste (→)" onClick={() => go(1)} />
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
                <X size={16} strokeWidth={1.5} aria-hidden="true" />
              </button>
            </Tip>
          </div>
          <div className="bo-big-meta">
            <span className="chip">{CARD_KIND[card.kind]}</span>
            {card.origin && <span className="chip">{originLabel(card.origin)}</span>}
            <span className="chip">{card.category}</span>
            {inBlocks.map((b) => (
              <span key={b.id} className="chip bo-chip-block">
                <Layers size={12} strokeWidth={1.5} aria-hidden="true" />
                {BLOCK_LABEL[b.kind]} {b.name}
              </span>
            ))}
          </div>
          <div className="bo-big-actions">
            <button className="btn with-icon" aria-pressed={selected} onClick={onToggle}>
              <Check size={16} strokeWidth={1.5} aria-hidden="true" />
              {selected ? 'Ausgewählt' : 'Auswählen'}
            </button>
            {card.kind === 'model' && <ModelActions card={card} onMessage={setMsg} />}
            {card.kind === 'url' && card.url && (
              <a className="btn with-icon" href={card.url} target="_blank" rel="noreferrer">
                <ExternalLink size={16} strokeWidth={1.5} aria-hidden="true" />
                Seite öffnen
              </a>
            )}
            <LinkVideoButton card={card} />
            <span className="grow" />
            <button className="btn with-icon" onClick={onDetails}>
              <Maximize2 size={16} strokeWidth={1.5} aria-hidden="true" />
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

function Detail({ card, blocks, onRemoved }: { card: Card; blocks: Block[]; onRemoved: () => void }): React.JSX.Element {
  const [view, setView] = useState<ArtifactView | null>(null)
  const [version, setVersion] = useState<number | undefined>(undefined)
  const [title, setTitle] = useState(card.title)
  const [note, setNote] = useState(card.note)
  const [tags, setTags] = useState(card.tags.join(', '))
  const [confirm, setConfirm] = useState(false)
  const [posterMsg, setPosterMsg] = useState('')
  const posterInput = useRef<HTMLInputElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)

  useEffect(() => {
    if (card.artifactId) void window.bax.artifact(card.artifactId, version).then(setView)
  }, [card.artifactId, version, card])

  const save = (patch: Parameters<typeof window.bax.updateCard>[1]): void => void window.bax.updateCard(card.id, patch)
  const artifactLoading = card.kind === 'artifact' && !view
  const media = card.kind === 'image' || card.kind === 'video' || card.kind === 'model' || (card.kind === 'url' && !!card.poster)

  return (
    <div className="detail">
      <section className={media ? 'panel preview media' : 'panel preview'} aria-label="Vorschau">
        {card.kind === 'image' && <img src={asset(card.asset!)} alt={card.title} />}
        {card.kind === 'video' && <video ref={videoRef} className="bo-detail-video" src={asset(card.asset!)} poster={card.poster ? asset(card.poster) : undefined} controls muted playsInline preload="metadata" />}
        {card.kind === 'model' &&
          (card.poster ? (
            <img src={asset(card.poster)} alt={card.title} />
          ) : (
            <div className="bo-big-empty">
              <span className="bo-ph-big">{fileExt(card)}</span>
              <span className="muted">{fmtSize(card.size)}</span>
            </div>
          ))}
        {card.kind === 'text' && (
          <div className="reading">
            <Markdown text={card.text ?? ''} />
          </div>
        )}
        {card.kind === 'url' &&
          (card.poster ? (
            <img src={asset(card.poster)} alt={card.title} />
          ) : (
            <div className="empty">
              <a href={card.url} target="_blank" rel="noreferrer">
                {card.url}
              </a>
            </div>
          ))}
        {artifactLoading && (
          <p className="empty" role="status">
            Lädt
          </p>
        )}
        {card.kind === 'artifact' &&
          view &&
          (view.artifact.kind === 'html' ? (
            <iframe title={card.title} sandbox="" srcDoc={view.content} />
          ) : view.artifact.kind === 'markdown' ? (
            <div className="reading">
              <Markdown text={view.content} />
            </div>
          ) : (
            <pre className="plain">{view.content}</pre>
          ))}
      </section>
      <aside className="panel fields" aria-label="Angaben zur Karte">
        {(card.kind === 'image' || !!card.poster) && <RebuildButton card={card} />}
        <label>
          Titel
          <input value={title} onChange={(e) => setTitle(e.target.value)} onBlur={() => title.trim() && title !== card.title && save({ title })} />
        </label>
        <label>
          Kategorie
          <Select className="full" value={card.category} onChange={(c) => save({ category: c as Category })} options={CATEGORIES.map((c) => ({ value: c, label: c }))} />
        </label>
        {card.review && (
          <button className="btn" onClick={() => save({ category: card.category })}>
            Kategorie bestätigen
          </button>
        )}
        <label>
          Tags
          <input value={tags} placeholder="Fassade, Nacht" onChange={(e) => setTags(e.target.value)} onBlur={() => save({ tags: tags.split(',') })} />
        </label>
        <label>
          Notiz
          <AutoTextarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} onBlur={() => note !== card.note && save({ note })} />
        </label>
        {view && (
          <label>
            Version
            <Select className="full" value={String(view.version)} onChange={(n) => setVersion(Number(n))} options={view.artifact.versions.map((v) => ({ value: String(v.n), label: `Version ${v.n}`, hint: niceDate(v.at, true) }))} />
          </label>
        )}
        {blocks.length > 0 && (
          <div className="bo-detail-blocks">
            {blocks.map((b) => (
              <span key={b.id} className="chip bo-chip-block">
                <Layers size={12} strokeWidth={1.5} aria-hidden="true" />
                {BLOCK_LABEL[b.kind]} {b.name}
              </span>
            ))}
          </div>
        )}
        {card.kind === 'model' && (
          <div className="field-actions">
            <ModelActions card={card} />
          </div>
        )}
        {card.kind === 'video' && <WatchPanel card={card} video={videoRef} />}
        {card.kind === 'url' && (
          <div className="field-actions">
            <LinkVideoButton card={card} />
          </div>
        )}
        {card.kind !== 'image' && (
          <div className="bo-poster-row">
            <button className="btn" onClick={() => posterInput.current?.click()}>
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
        )}
        <div className="muted">
          {CARD_KIND[card.kind]} · {card.origin ? `${originLabel(card.origin)} · ` : ''}
          {CARD_SOURCE[card.source] ?? card.source}
          {card.team ? ` · ${teamName(card.team)}` : ''} · {new Date(card.createdAt).toLocaleDateString('de-DE')}
        </div>
        <div className="field-actions">
          {confirm ? (
            <>
              <button
                className="btn danger"
                onClick={() => {
                  void window.bax.removeCard(card.id)
                  onRemoved()
                }}
              >
                Endgültig entfernen
              </button>
              <button className="btn" onClick={() => setConfirm(false)}>
                Behalten
              </button>
            </>
          ) : (
            <button className="btn" onClick={() => setConfirm(true)}>
              Aus dem Board entfernen
            </button>
          )}
        </div>
      </aside>
    </div>
  )
}
