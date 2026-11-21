import { useCallback, useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { CATEGORIES, type ArtifactView, type Card, type Category } from '../../shared/types'
import { Markdown } from './Markdown'
import { categoryFromTeam } from './labels'
import { CARD_KIND, CARD_SOURCE, IconButton, InfoTip, PageHeader, plain, teamName } from './ui'

const FILTERS = ['Alle', ...CATEGORIES, 'Zu prüfen']
const isUrl = (s: string): boolean => /^https?:\/\/\S+$/i.test(s.trim())

/** focus: Karte, die beim Öffnen des Boards direkt im Tab erscheinen soll (aus Palette oder Übersicht). */
export function Board({ focus }: { focus?: { id: string; at: number } }): React.JSX.Element {
  const [cards, setCards] = useState<Card[] | null>(null)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('Alle')
  const [tabs, setTabs] = useState<string[]>([])
  const [active, setActive] = useState<string | null>(null)
  const [all, setAll] = useState<Card[]>([])
  const [draft, setDraft] = useState('')
  const [over, setOver] = useState(false)
  const [hint, setHint] = useState('')
  const [adding, setAdding] = useState(false)
  const state = useRef({ query, filter })
  state.current = { query, filter }

  const load = useCallback(() => {
    void window.bax.cards(state.current.query, state.current.filter === 'Alle' ? '' : state.current.filter).then(setCards)
    void window.bax.cards('', '').then(setAll)
  }, [])
  const open = useCallback((id: string) => {
    setTabs((t) => (t.includes(id) ? t : [...t, id]))
    setActive(id)
  }, [])

  useEffect(load, [load, query, filter])
  // Ordnet die Einordnung nichts Besseres zu, gilt die Kategorie des Teams, statt die Karte doppelt prüfen zu lassen.
  const fixed = useRef(new Set<string>())
  useEffect(() => {
    const old = Date.now() - 2 * 60_000
    for (const c of all) {
      const cat = categoryFromTeam(c)
      if (!cat || fixed.current.has(c.id) || Date.parse(c.createdAt) > old) continue
      fixed.current.add(c.id)
      void window.bax.updateCard(c.id, { category: cat })
    }
  }, [all])
  useEffect(() => {
    if (focus) open(focus.id)
  }, [focus, open])
  useEffect(
    () =>
      window.bax.onBoardChanged((opened) => {
        load()
        if (opened) open(opened)
      }),
    [load, open]
  )

  const addFiles = async (files: Iterable<File>, source: Card['source']): Promise<void> => {
    let skipped = 0
    for (const f of files) if (!(await window.bax.addImage(f.name || 'bild.png', await f.arrayBuffer(), source))) skipped++
    setHint(skipped ? `${skipped === 1 ? 'Eine Datei wurde' : `${skipped} Dateien wurden`} übersprungen. Angenommen werden PNG, JPG, WebP und GIF bis 25 MB.` : '')
  }
  const addDraft = async (): Promise<void> => {
    const text = draft.trim()
    if (!text) return
    setAdding(true)
    try {
      if (isUrl(text)) {
        const ok = await window.bax.addUrl(text)
        setHint(ok ? '' : 'Der Link ist ungültig. Prüfe, ob er mit http:// oder https:// beginnt.')
        if (!ok) return
      } else await window.bax.addText(text.split('\n')[0].slice(0, 60), text, 'paste')
      setDraft('')
    } finally {
      setAdding(false)
    }
  }

  const close = (id: string): void => {
    setTabs((t) => t.filter((x) => x !== id))
    setActive((a) => (a === id ? null : a))
  }
  const byId = (id: string): Card | undefined => all.find((c) => c.id === id)
  const current = active ? byId(active) : undefined
  const filtered = query.trim() || filter !== 'Alle'

  return (
    <>
      <PageHeader crumb="Werkzeuge / Referenz-Board" title="Referenz-Board" />
      <div className="tabs" role="tablist" aria-label="Offene Karten">
        <button role="tab" aria-selected={!current} className="tab" onClick={() => setActive(null)}>
          Alle Karten
        </button>
        {tabs.map((id) => {
          const c = byId(id)
          if (!c) return null
          return (
            <span key={id} className="tab-wrap">
              <button role="tab" aria-selected={active === id} className="tab" title={c.title} onClick={() => setActive(id)}>
                {c.title}
              </button>
              <IconButton icon={X} className="tab-close" label={`${c.title} schließen`} onClick={() => close(id)} />
            </span>
          )
        })}
      </div>
      {current ? (
        <Detail key={current.id} card={current} onRemoved={() => close(current.id)} />
      ) : (
        <div
          className={over ? 'board drop' : 'board'}
          onDragOver={(e) => {
            e.preventDefault()
            setOver(true)
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => {
            e.preventDefault()
            setOver(false)
            const link = e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain')
            if (e.dataTransfer.files.length) void addFiles(e.dataTransfer.files, 'drop')
            else if (isUrl(link)) void window.bax.addUrl(link)
          }}
          onPaste={(e) => {
            if (e.clipboardData.files.length) {
              e.preventDefault()
              void addFiles(e.clipboardData.files, 'paste')
            }
          }}
        >
          <form
            className="board-bar"
            onSubmit={(e) => {
              e.preventDefault()
              void addDraft()
            }}
          >
            <input type="search" className="search" aria-label="Board durchsuchen" placeholder="Suchen" value={query} onChange={(e) => setQuery(e.target.value)} />
            <input className="grow" aria-label="Link oder Text hinzufügen" placeholder="https://immomvp.de oder ein Text" value={draft} onChange={(e) => setDraft(e.target.value)} />
            <InfoTip label="Hinweis zu Bildern" text="Bilder ziehst du auf diese Fläche oder fügst sie mit Einfügen ein." />
            <button className="btn primary" type="submit" disabled={!draft.trim() || adding}>
              {adding ? 'Fügt hinzu' : 'Hinzufügen'}
            </button>
          </form>
          <div className="pills" role="group" aria-label="Kategorie">
            {FILTERS.map((f) => (
              <button key={f} className="pill" aria-pressed={filter === f} onClick={() => setFilter(f)}>
                {f}
              </button>
            ))}
          </div>
          {hint && (
            <p className="error-text" role="alert">
              {hint}
            </p>
          )}
          {!cards ? (
            <p className="muted" role="status">
              Lädt
            </p>
          ) : cards.length === 0 ? (
            <p className="panel empty-card">{filtered ? 'Keine Karten zu dieser Suche oder Kategorie.' : 'Noch keine Karten, zieh Bilder hierher oder füg oben einen Link ein.'}</p>
          ) : (
            <div className="grid">
              {cards.map((c) => (
                <button key={c.id} className="panel tile" onClick={() => open(c.id)}>
                  {c.kind === 'image' ? <img src={`bax-asset://a/${c.asset}`} alt="" loading="lazy" /> : <span className="tile-kind">{c.kind === 'text' && c.text ? <span className="tile-excerpt">{plain(c.text).slice(0, 240)}</span> : CARD_KIND[c.kind]}</span>}
                  <span className="tile-title" title={c.title}>
                    {c.title}
                  </span>
                  <span className="tile-meta">
                    <span className="chip">{c.category}</span>
                    {c.review && <span className="chip state-wartet">Zu prüfen</span>}
                    {c.team && teamName(c.team) !== c.category && <span className="muted">{teamName(c.team)}</span>}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </>
  )
}

function Detail({ card, onRemoved }: { card: Card; onRemoved: () => void }): React.JSX.Element {
  const [view, setView] = useState<ArtifactView | null>(null)
  const [version, setVersion] = useState<number | undefined>(undefined)
  const [title, setTitle] = useState(card.title)
  const [note, setNote] = useState(card.note)
  const [tags, setTags] = useState(card.tags.join(', '))
  const [confirm, setConfirm] = useState(false)

  useEffect(() => {
    if (card.artifactId) void window.bax.artifact(card.artifactId, version).then(setView)
  }, [card.artifactId, version, card])

  const save = (patch: Parameters<typeof window.bax.updateCard>[1]): void => void window.bax.updateCard(card.id, patch)
  const artifactLoading = card.kind === 'artifact' && !view

  return (
    <div className="detail">
      <section className={card.kind === 'image' ? 'panel preview media' : 'panel preview'} aria-label="Vorschau">
        {card.kind === 'image' && <img src={`bax-asset://a/${card.asset}`} alt={card.title} />}
        {card.kind === 'text' && (
          <div className="reading">
            <Markdown text={card.text ?? ''} />
          </div>
        )}
        {card.kind === 'url' && (
          <div className="empty">
            <a href={card.url} target="_blank" rel="noreferrer">
              {card.url}
            </a>
          </div>
        )}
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
        <label>
          Titel
          <input value={title} onChange={(e) => setTitle(e.target.value)} onBlur={() => title.trim() && title !== card.title && save({ title })} />
        </label>
        <label>
          Kategorie
          <select value={card.category} onChange={(e) => save({ category: e.target.value as Category })}>
            {CATEGORIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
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
          <textarea rows={4} value={note} onChange={(e) => setNote(e.target.value)} onBlur={() => note !== card.note && save({ note })} />
        </label>
        {view && (
          <label>
            Version
            <select value={view.version} onChange={(e) => setVersion(Number(e.target.value))}>
              {view.artifact.versions.map((v) => (
                <option key={v.n} value={v.n}>
                  Version {v.n} · {new Date(v.at).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="muted">
          {CARD_KIND[card.kind]} · {CARD_SOURCE[card.source] ?? card.source}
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
