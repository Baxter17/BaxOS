import { useEffect, useMemo, useRef, useState } from 'react'
import { Layers, Plus, X } from 'lucide-react'
import { BLOCK_KINDS, TEAMS, type Block, type BlockKind, type Card, type TeamId } from '../../shared/types'
import { BLOCK_LABEL, originLabel } from '../../shared/boardShared'
import { IconButton, InfoTip, teamName, Tip } from './ui'
import { Thumb } from './boardMedia'
import './board.css'

/** Bausteine der Marke im Board: Übersicht nach Art und Bearbeiten. */

export type BlockDraft = Partial<Block> & {
  name: string
  kind: BlockKind
  cards: string[]
}

const KIND_HINT: Record<BlockKind, string> = {
  figur: 'Eine wiederkehrende Figur, etwa der Erzähler: mehrere Ansichten, gern auch die 3D-Datei.',
  bewegung: 'Eine Bewegung, die immer wieder vorkommt: Clip und wofür sie dient.',
  stil: 'Bildsprache, Farben, Schrift und was wir vermeiden, mit Beispielen.',
  vorlage: 'Aufbau eines Posts, einer Anzeige oder eines Videos.'
}
const PLACEHOLDER: Record<BlockKind, { name: string; purpose: string; usage: string }> = {
  figur: {
    name: 'Erzähler Max',
    purpose: 'Führt durch Erklärvideos und Reels',
    usage: 'Immer frontal, warmes Licht, Hände sichtbar'
  },
  bewegung: {
    name: 'Langsame Fahrt auf die Fassade',
    purpose: 'Einstieg in Reels',
    usage: 'Drei Sekunden, ohne Schnitt, endet auf dem Logo'
  },
  stil: {
    name: 'Ruhige Nacht',
    purpose: 'Anzeigen und Social Posts',
    usage: 'Dunkles Grau, ein pinker Akzent, viel Luft'
  },
  vorlage: {
    name: 'Reel in drei Schritten',
    purpose: 'Erklär-Reels',
    usage: 'Haken, Beispiel, Aufruf, je ein Satz'
  }
}

const teamsText = (t: Block['teams']): string => (t === 'alle' ? 'Alle Teams' : t.length ? t.map(teamName).join(', ') : 'Kein Team')

export function BlocksView({ blocks, cards, onEdit, onNew }: { blocks: Block[]; cards: Card[]; onEdit: (b: Block) => void; onNew: () => void }): React.JSX.Element {
  const byId = useMemo(() => new Map(cards.map((c) => [c.id, c])), [cards])
  if (!blocks.length)
    return (
      <div className="panel empty-card bo-blocks-empty">
        <p>Noch keine Bausteine. Wähl in der Sammlung Karten aus und leg daraus einen an.</p>
        <button className="btn primary with-icon" onClick={onNew}>
          <Plus size={16} strokeWidth={1.5} aria-hidden="true" />
          Neuer Baustein
        </button>
      </div>
    )
  return (
    <div className="bo-blocks">
      <div className="bo-blocks-bar">
        <button className="btn primary with-icon" onClick={onNew}>
          <Plus size={16} strokeWidth={1.5} aria-hidden="true" />
          Neuer Baustein
        </button>
      </div>
      {BLOCK_KINDS.map((k) => {
        const list = blocks.filter((b) => b.kind === k)
        if (!list.length) return null
        return (
          <section key={k} className="bo-block-group" aria-labelledby={`bo-kind-${k}`}>
            <h2 id={`bo-kind-${k}`} className="bo-group-title">
              {BLOCK_LABEL[k]}
              <span className="mono muted">{list.length}</span>
              <InfoTip label={`Was ist ein Baustein der Art ${BLOCK_LABEL[k]}`} text={KIND_HINT[k]} />
            </h2>
            <div className="bo-block-list">
              {list.map((b) => {
                const shown = b.cards.map((id) => byId.get(id)).filter((c): c is Card => !!c)
                return (
                  <button
                    key={b.id}
                    className={`bo-block${b.standard ? ' standard' : ''}`}
                    onClick={() => onEdit(b)}
                    aria-label={`${b.name}, ${BLOCK_LABEL[b.kind]}${b.standard ? ', Standard' : ''}${b.draft ? ', Entwurf' : ''}, bearbeiten`}
                  >
                    <span className={`bo-mosaic n${Math.min(4, Math.max(1, shown.length))}`}>
                      {shown.length ? (
                        shown.slice(0, 4).map((c) => <Thumb key={c.id} card={c} />)
                      ) : (
                        <span className="bo-thumb bo-thumb-empty">
                          <Layers size={16} strokeWidth={1.5} />
                        </span>
                      )}
                    </span>
                    <span className="bo-block-body">
                      <span className="bo-block-name">{b.name}</span>
                      {b.purpose && <span className="bo-block-purpose">{b.purpose}</span>}
                      <span className="bo-block-meta">
                        {b.standard && <span className="bo-mark bo-mark-block">Standard</span>}
                        {b.draft && <span className="bo-mark bo-mark-draft">Entwurf</span>}
                        <span className="muted">
                          <span className="mono">{shown.length}</span> {shown.length === 1 ? 'Karte' : 'Karten'} · {teamsText(b.teams)}
                        </span>
                      </span>
                    </span>
                  </button>
                )
              })}
            </div>
          </section>
        )
      })}
    </div>
  )
}

/** Dialog zum Anlegen und Bearbeiten. Karten hinzufügen über eine Auswahl aus der Sammlung. */
export function BlockEditor({ draft, cards, onClose, onSaved }: { draft: BlockDraft; cards: Card[]; onClose: () => void; onSaved: (b: Block, created: boolean) => void }): React.JSX.Element {
  const [b, setB] = useState<BlockDraft>({
    purpose: '',
    usage: '',
    details: '',
    teams: 'alle',
    standard: false,
    ...draft
  })
  const [picking, setPicking] = useState(false)
  const [query, setQuery] = useState('')
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState(false)
  const nameRef = useRef<HTMLInputElement>(null)
  useEffect(() => nameRef.current?.focus(), [])
  const byId = useMemo(() => new Map(cards.map((c) => [c.id, c])), [cards])
  const set = (p: Partial<BlockDraft>): void => setB((x) => ({ ...x, ...p }))
  const created = !draft.id
  const ph = PLACEHOLDER[b.kind]
  const teams = b.teams ?? 'alle'
  const hasTeam = (t: TeamId): boolean => teams === 'alle' || teams.includes(t)
  const toggleTeam = (t: TeamId): void => {
    const cur = teams === 'alle' ? TEAMS.map((x) => x.id) : teams
    const next = cur.includes(t) ? cur.filter((x) => x !== t) : [...cur, t]
    set({ teams: next.length === TEAMS.length ? 'alle' : next })
  }
  const save = async (extra: Partial<BlockDraft> = {}): Promise<void> => {
    const r = await window.bax.saveBlock({ ...b, ...extra })
    if (typeof r === 'string') return setError(r)
    onSaved(r, created)
  }
  const candidates = cards.filter((c) => !b.cards.includes(c.id) && `${c.title} ${c.note} ${c.tags.join(' ')} ${originLabel(c.origin)}`.toLowerCase().includes(query.toLowerCase())).slice(0, 60)

  return (
    <div className="diff-backdrop" onClick={onClose}>
      <form
        className="panel bo-editor"
        role="dialog"
        aria-modal="true"
        aria-label={created ? 'Neuer Baustein' : `Baustein ${draft.name} bearbeiten`}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === 'Escape' && onClose()}
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <div className="diff-head">
          <h2>{created ? 'Neuer Baustein' : b.name || 'Baustein'}</h2>
          {b.draft && <span className="bo-mark bo-mark-draft">Entwurf eines Teams</span>}
          <Tip text="Schließen (Esc)">
            <button type="button" className="icon-btn" aria-label="Schließen" onClick={onClose}>
              <X size={16} strokeWidth={1.5} aria-hidden="true" />
            </button>
          </Tip>
        </div>
        <div className="bo-editor-body">
          <div className="bo-editor-fields fields">
            <div className="segment self-start wrap" role="group" aria-label="Art">
              {BLOCK_KINDS.map((k) => (
                <button type="button" key={k} aria-pressed={b.kind === k} onClick={() => set({ kind: k })}>
                  {BLOCK_LABEL[k]}
                </button>
              ))}
            </div>
            <label>
              Name
              <input ref={nameRef} value={b.name} placeholder={ph.name} onChange={(e) => set({ name: e.target.value })} />
            </label>
            <label>
              Wofür
              <input value={b.purpose ?? ''} placeholder={ph.purpose} onChange={(e) => set({ purpose: e.target.value })} />
            </label>
            <label>
              So verwenden
              <input value={b.usage ?? ''} placeholder={ph.usage} onChange={(e) => set({ usage: e.target.value })} />
            </label>
            <label>
              Beschreibung
              <textarea
                rows={4}
                value={b.details ?? ''}
                placeholder={b.kind === 'stil' ? 'Farben #1A1A1D, #FF4696. Schrift: Systemschrift. Vermeiden: Verläufe' : 'Was ein Team noch wissen muss'}
                onChange={(e) => set({ details: e.target.value })}
              />
            </label>
            <fieldset className="bo-teams">
              <legend>Für diese Teams</legend>
              <div className="pills">
                {TEAMS.map((t) => (
                  <button type="button" key={t.id} className="pill" aria-pressed={hasTeam(t.id)} onClick={() => toggleTeam(t.id)}>
                    {t.name}
                  </button>
                ))}
              </div>
            </fieldset>
            <div className="bo-standard">
              <button type="button" className="switch" role="switch" aria-checked={!!b.standard} aria-labelledby="bo-std-label" onClick={() => set({ standard: !b.standard })} />
              <span id="bo-std-label">Standard</span>
              <InfoTip label="Was heißt Standard" text="Ein Standard-Baustein geht bei jeder passenden Aufgabe der gewählten Teams mit." />
            </div>
          </div>
          <div className="bo-editor-cards">
            <div className="bo-editor-cards-head">
              <span>
                Karten <span className="mono muted">{b.cards.length}</span>
              </span>
              <button type="button" className="btn with-icon" aria-expanded={picking} onClick={() => setPicking((p) => !p)}>
                <Plus size={16} strokeWidth={1.5} aria-hidden="true" />
                Karten hinzufügen
              </button>
            </div>
            {b.cards.length > 0 ? (
              <ul className="bo-editor-grid">
                {b.cards.map((id) => {
                  const c = byId.get(id)
                  if (!c) return null
                  return (
                    <li key={id} className="bo-editor-card">
                      <Thumb card={c} />
                      <span className="bo-editor-card-title" title={c.title}>
                        {c.title}
                      </span>
                      <IconButton icon={X} className="bo-editor-remove" label={`${c.title} entfernen`} onClick={() => set({ cards: b.cards.filter((x) => x !== id) })} />
                    </li>
                  )
                })}
              </ul>
            ) : (
              <p className="muted">Noch keine Karten.</p>
            )}
            {picking && (
              <div className="bo-picker">
                <input type="search" className="search" aria-label="Karten suchen" placeholder="Suchen" value={query} onChange={(e) => setQuery(e.target.value)} autoFocus />
                <ul className="bo-editor-grid">
                  {candidates.map((c) => (
                    <li key={c.id}>
                      <button type="button" className="bo-editor-card bo-pick" aria-label={`${c.title} hinzufügen`} onClick={() => set({ cards: [...b.cards, c.id] })}>
                        <Thumb card={c} />
                        <span className="bo-editor-card-title">{c.title}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </div>
        {error && (
          <p className="error-text bo-editor-error" role="alert">
            {error}
          </p>
        )}
        <div className="lightbox-actions">
          {!created &&
            (confirm ? (
              <button
                type="button"
                className="btn danger"
                onClick={() =>
                  void window.bax.removeBlock(draft.id!).then(() => {
                    onClose()
                  })
                }
              >
                Wirklich löschen
              </button>
            ) : (
              <button type="button" className="btn ghost" onClick={() => setConfirm(true)}>
                Baustein löschen
              </button>
            ))}
          <span className="grow" />
          <button type="button" className="btn" onClick={onClose}>
            Abbrechen
          </button>
          {b.draft ? (
            <button type="button" className="btn primary" onClick={() => void save({ draft: false })}>
              Bestätigen
            </button>
          ) : (
            <button type="submit" className="btn primary" disabled={!b.name.trim()}>
              {created ? 'Anlegen' : 'Speichern'}
            </button>
          )}
        </div>
      </form>
    </div>
  )
}

/** Auswahl „Mit Baustein“ für Bilder und Motion: gewählte Bausteine als Chips mit Vorschau. */
export function BlockPicker({
  blocks,
  value,
  onChange,
  max = 3,
  kinds,
  className = 'opt',
  label = 'Mit Baustein'
}: {
  blocks: Block[]
  value: string[]
  onChange: (ids: string[]) => void
  max?: number
  kinds?: BlockKind[]
  className?: string
  label?: string
}): React.JSX.Element {
  const usable = blocks.filter((b) => !b.draft && (!kinds || kinds.includes(b.kind)))
  return (
    <>
      <select className={className} aria-label={label} value="" disabled={!usable.length || value.length >= max} onChange={(e) => e.target.value && onChange([...value, e.target.value].slice(-max))}>
        <option value="">{usable.length ? label : `${label} (keine)`}</option>
        {BLOCK_KINDS.map((k) => {
          const list = usable.filter((b) => b.kind === k && !value.includes(b.id))
          return list.length ? (
            <optgroup key={k} label={BLOCK_LABEL[k]}>
              {list.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                  {b.standard ? ' (Standard)' : ''}
                </option>
              ))}
            </optgroup>
          ) : null
        })}
      </select>
    </>
  )
}

/** Gewählte Bausteine als Zeile (Vorschau, Name, Art, entfernen). */
export function BlockChips({ blocks, cards, value, onChange }: { blocks: Block[]; cards: Card[]; value: string[]; onChange: (ids: string[]) => void }): React.JSX.Element | null {
  const byId = new Map(cards.map((c) => [c.id, c]))
  const chosen = value.map((id) => blocks.find((b) => b.id === id)).filter((b): b is Block => !!b)
  if (!chosen.length) return null
  return (
    <div className="bo-chosen" aria-label="Gewählte Bausteine">
      {chosen.map((b) => {
        const first = b.cards.map((id) => byId.get(id)).find((c): c is Card => !!c)
        return (
          <span key={b.id} className="bo-chosen-chip">
            {first ? (
              <Thumb card={first} />
            ) : (
              <span className="bo-thumb bo-thumb-empty">
                <Layers size={16} strokeWidth={1.5} />
              </span>
            )}
            <span className="bo-chosen-text">
              <span className="bo-chosen-name">{b.name}</span>
              <span className="muted">{BLOCK_LABEL[b.kind]}</span>
            </span>
            <IconButton icon={X} className="bo-chosen-remove" label={`Baustein ${b.name} entfernen`} onClick={() => onChange(value.filter((x) => x !== b.id))} />
          </span>
        )
      })}
    </div>
  )
}
