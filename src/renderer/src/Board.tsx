import { useCallback, useEffect, useRef, useState } from 'react'
import { CATEGORIES, type ArtifactView, type Card, type Category } from '../../shared/types'

const FILTERS = ['Alle', ...CATEGORIES, 'Zu prüfen']
const KIND: Record<Card['kind'], string> = { image: 'Bild', url: 'Link', text: 'Text', artifact: 'Artifact' }
const isUrl = (s: string): boolean => /^https?:\/\/\S+$/i.test(s.trim())

export function Board(): React.JSX.Element {
  const [cards, setCards] = useState<Card[]>([])
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('Alle')
  const [tabs, setTabs] = useState<string[]>([])
  const [active, setActive] = useState<string | null>(null)
  const [all, setAll] = useState<Card[]>([])
  const [draft, setDraft] = useState('')
  const [over, setOver] = useState(false)
  const [hint, setHint] = useState('')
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
    setHint(skipped ? `${skipped} Datei(en) übersprungen. Angenommen werden PNG, JPG, WebP und GIF bis 25 MB.` : '')
  }
  const addDraft = async (): Promise<void> => {
    const text = draft.trim()
    if (!text) return
    if (isUrl(text)) setHint((await window.bax.addUrl(text)) ? '' : 'Der Link ist ungültig.')
    else await window.bax.addText(text.split('\n')[0].slice(0, 60), text, 'paste')
    setDraft('')
  }

  const close = (id: string): void => {
    setTabs((t) => t.filter((x) => x !== id))
    setActive((a) => (a === id ? null : a))
  }
  const byId = (id: string): Card | undefined => all.find((c) => c.id === id)
  const current = active ? byId(active) : undefined

  return (
    <>
      <header className="header">
        <div className="grow">
          <div className="crumb">Werkzeuge / Referenz-Board</div>
          <h1 className="title">Referenz-Board</h1>
        </div>
      </header>
      <div className="tabs" role="tablist" aria-label="Offene Karten">
        <button role="tab" aria-selected={!current} className="tab" onClick={() => setActive(null)}>
          Board
        </button>
        {tabs.map((id) => {
          const c = byId(id)
          if (!c) return null
          return (
            <span key={id} className="tab-wrap">
              <button role="tab" aria-selected={active === id} className="tab" onClick={() => setActive(id)}>
                {c.title}
              </button>
              <button className="tab-close" aria-label={`${c.title} schließen`} onClick={() => close(id)}>
                ×
              </button>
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
            <input aria-label="Board durchsuchen" placeholder="Suchen …" value={query} onChange={(e) => setQuery(e.target.value)} />
            <input className="grow" aria-label="Link oder Text hinzufügen" placeholder="Link oder Text einfügen, Bilder hierher ziehen …" value={draft} onChange={(e) => setDraft(e.target.value)} />
            <button className="btn primary" type="submit" disabled={!draft.trim()}>
              Hinzufügen
            </button>
          </form>
          <div className="pills" role="group" aria-label="Kategorie">
            {FILTERS.map((f) => (
              <button key={f} className="pill" aria-pressed={filter === f} onClick={() => setFilter(f)}>
                {f}
              </button>
            ))}
          </div>
          {hint && <p className="muted" role="status">{hint}</p>}
          {cards.length === 0 ? (
            <p className="panel empty-card">Noch keine Karten. Zieh Bilder hierher, füge einen Link ein oder lass ein Team ein Artifact speichern.</p>
          ) : (
            <div className="grid">
              {cards.map((c) => (
                <button key={c.id} className="panel tile" onClick={() => open(c.id)}>
                  {c.kind === 'image' ? <img src={`bax-asset://a/${c.asset}`} alt="" loading="lazy" /> : <span className="tile-kind">{KIND[c.kind]}</span>}
                  <span className="tile-title">{c.title}</span>
                  <span className="tile-meta">
                    <span className="chip">{c.category}</span>
                    {c.review && <span className="chip state-wartet">Zu prüfen</span>}
                    {c.team && <span className="muted">{c.team}</span>}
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

  useEffect(() => {
    if (card.artifactId) void window.bax.artifact(card.artifactId, version).then(setView)
  }, [card.artifactId, version, card])

  const save = (patch: Parameters<typeof window.bax.updateCard>[1]): void => void window.bax.updateCard(card.id, patch)

  return (
    <div className="detail">
      <section className="panel preview" aria-label="Vorschau">
        {card.kind === 'image' && <img src={`bax-asset://a/${card.asset}`} alt={card.title} />}
        {card.kind === 'text' && <pre>{card.text}</pre>}
        {card.kind === 'url' && (
          <p className="empty">
            <a href={card.url} target="_blank" rel="noreferrer">
              {card.url}
            </a>
          </p>
        )}
        {card.kind === 'artifact' && view && (view.artifact.kind === 'html' ? <iframe title={card.title} sandbox="" srcDoc={view.content} /> : <pre>{view.content}</pre>)}
      </section>
      <aside className="panel fields">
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
          Tags (mit Komma getrennt)
          <input value={tags} onChange={(e) => setTags(e.target.value)} onBlur={() => save({ tags: tags.split(',') })} />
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
          {KIND[card.kind]} · Quelle: {card.source}
          {card.team ? ` · ${card.team}` : ''}
        </div>
        <button
          className="btn"
          onClick={() => {
            void window.bax.removeCard(card.id)
            onRemoved()
          }}
        >
          Aus dem Board entfernen
        </button>
      </aside>
    </div>
  )
}
