import { useEffect, useMemo, useRef, useState } from 'react'
import { BLOCK_KINDS, TEAMS, type Block, type BlockKind, type Card, type TeamId } from '../../shared/types'
import { BLOCK_LABEL, originLabel } from '../../shared/boardShared'
import { AutoTextarea, Dialog, IconButton, InfoTip, MenuButton, Switch, teamName } from './ui'
import { Thumb } from './boardMedia'
import './board.css'
import { IconCross, IconLayers, IconPlus, IconTrash } from './icons'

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
  vorlage: 'Aufbau eines Posts, einer Anzeige oder eines Videos.',
  klang: 'Der Klang der Marke: Instrumente, Tempo, Stimmung und was wir vermeiden. Jede Musik und jedes Geräusch in Videos baut darauf auf.'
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
    usage: 'Dunkles Grau, ein weinroter Akzent, viel Luft'
  },
  vorlage: {
    name: 'Reel in drei Schritten',
    purpose: 'Erklär-Reels',
    usage: 'Haken, Beispiel, Aufruf, je ein Satz'
  },
  klang: {
    name: 'Ruhiger Markenklang',
    purpose: 'Musik und Geräusche in allen Videos',
    usage: 'Warmes Klavier und leise Streicher, 80–95 BPM, ruhig und hochwertig'
  }
}

const teamsText = (t: Block['teams']): string => (t === 'alle' ? 'Alle Teams' : t.length ? t.map(teamName).join(', ') : 'Kein Team')

export function BlocksView({ blocks, cards, onEdit, onNew }: { blocks: Block[]; cards: Card[]; onEdit: (b: Block) => void; onNew: () => void }): React.JSX.Element {
  const byId = useMemo(() => new Map(cards.map((c) => [c.id, c])), [cards])
  if (!blocks.length)
    return (
      <div className="panel empty-card bo-blocks-empty">
        <p>
          Bausteine sind feste Vorgaben für deine Marke, zum Beispiel Stil, Farben oder Schrift. Die Teams halten sich bei jeder passenden Aufgabe daran.
          <br />
          So legst du einen an: In der Sammlung Karten wählen und „Baustein anlegen“, oder im Canvas ein Element wählen und „Als Vorlage“ klicken.
        </p>
        <button className="btn primary with-icon" onClick={onNew}>
          <IconPlus size={16} strokeWidth={1.5} aria-hidden="true" />
          Neuer Baustein
        </button>
      </div>
    )
  return (
    <div className="bo-blocks">
      {BLOCK_KINDS.map((k) => {
        const list = blocks.filter((b) => b.kind === k)
        if (!list.length) return null
        return (
          <section key={k} className="bo-block-group" aria-labelledby={`bo-kind-${k}`}>
            <h2 id={`bo-kind-${k}`} className="bo-group-title">
              {BLOCK_LABEL[k]}
              <span className="count quiet">{list.length}</span>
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
                          <IconLayers size={16} strokeWidth={1.5} />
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
                          <span className="num">{shown.length}</span> {shown.length === 1 ? 'Karte' : 'Karten'} · {teamsText(b.teams)}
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
    <Dialog
      size="l"
      className="bo-editor"
      label={created ? 'Neuer Baustein' : `Baustein ${draft.name} bearbeiten`}
      title={created ? 'Neuer Baustein' : b.name || 'Baustein'}
      titleExtra={b.draft ? <span className="bo-mark bo-mark-draft">Entwurf eines Teams</span> : undefined}
      onClose={onClose}
      flush
      initialFocus={nameRef}
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
      footStart={
        !created &&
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
          <button type="button" className="btn danger ghost" onClick={() => setConfirm(true)}>
            <IconTrash size={16} strokeWidth={1.5} aria-hidden="true" />
            Baustein löschen
          </button>
        ))
      }
      foot={
        <>
          {error && (
            <p className="error-text" role="alert">
              {error}
            </p>
          )}
          <button type="button" className="btn ghost" onClick={onClose}>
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
        </>
      }
    >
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
              <AutoTextarea
                rows={3}
                value={b.details ?? ''}
                placeholder={b.kind === 'stil' ? 'Farben #1A1A1D, #9A2140. Schrift: Systemschrift. Vermeiden: Verläufe' : b.kind === 'klang' ? 'Warmes Klavier und leise Streicher, 80–95 BPM, ruhig und hochwertig. Keine Vocals, kein EDM, keine Effekt-Spielereien.' : 'Was ein Team noch wissen muss'}
                onChange={(e) => set({ details: e.target.value })}
              />
            </label>
            <fieldset className="bo-teams">
              <legend>Für diese Teams</legend>
              {/* Teams wählen wie überall (Verbindungen): ruhige Chips, gewählt als Flächenstufe, nie pink */}
              <div className="pills">
                {TEAMS.map((t) => (
                  <button type="button" key={t.id} className="pill" aria-pressed={hasTeam(t.id)} onClick={() => toggleTeam(t.id)}>
                    {t.name}
                  </button>
                ))}
              </div>
            </fieldset>
            <div className="bo-standard">
              <Switch checked={!!b.standard} onChange={(on) => set({ standard: on })}>
                Standard
              </Switch>
              <InfoTip label="Was heißt Standard" text="Ein Standard-Baustein geht bei jeder passenden Aufgabe der gewählten Teams mit." />
            </div>
          </div>
          <div className="bo-editor-cards">
            <div className="bo-editor-cards-head">
              <span>
                Karten <span className="count quiet">{b.cards.length}</span>
              </span>
              <button type="button" className="btn compact" aria-expanded={picking} onClick={() => setPicking((p) => !p)}>
                <IconPlus size={16} strokeWidth={1.5} aria-hidden="true" />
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
                      <IconButton icon={IconCross} className="remove-x" label={`${c.title} entfernen`} onClick={() => set({ cards: b.cards.filter((x) => x !== id) })} />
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
    </Dialog>
  )
}

/** Auswahl „Mit Baustein“ für Bilder und Motion: gewählte Bausteine als Chips mit Vorschau. */
export function BlockPicker({
  blocks,
  value,
  onChange,
  max = 3,
  kinds,
  className = 'chip-btn',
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
  const items = BLOCK_KINDS.flatMap((k) =>
    usable
      .filter((b) => b.kind === k && !value.includes(b.id))
      .map((b, i) => ({ id: b.id, label: b.name, hint: b.standard ? 'Standard' : undefined, group: i === 0 ? BLOCK_LABEL[k] : undefined }))
  )
  return <MenuButton className={className} text={usable.length ? label : 'Keine Bausteine'} label={label} icon={IconLayers} disabled={!usable.length || value.length >= max} items={items} empty="Alle gewählt" onSelect={(id) => onChange([...value, id].slice(-max))} />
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
                <IconLayers size={16} strokeWidth={1.5} />
              </span>
            )}
            <span className="bo-chosen-text">
              <span className="bo-chosen-name">{b.name}</span>
              <span className="muted">{BLOCK_LABEL[b.kind]}</span>
            </span>
            <IconButton icon={IconCross} className="icon-btn compact bo-chosen-remove" label={`Baustein ${b.name} entfernen`} onClick={() => onChange(value.filter((x) => x !== b.id))} />
          </span>
        )
      })}
    </div>
  )
}
