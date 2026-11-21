import { useCallback, useEffect, useState } from 'react'
import type { Note, NoteMeta } from '../../shared/types'

export function Memory(): React.JSX.Element {
  const [query, setQuery] = useState('')
  const [notes, setNotes] = useState<NoteMeta[]>([])
  const [id, setId] = useState<string | null>(null)
  const [note, setNote] = useState<Note | null>(null)

  const load = useCallback(() => {
    void window.bax.notes(query).then(setNotes)
  }, [query])

  useEffect(() => {
    load()
    return window.bax.onVaultChanged(load)
  }, [load])

  useEffect(() => {
    if (!id) return setNote(null)
    let alive = true
    void window.bax.note(id).then((n) => alive && setNote(n))
    return () => {
      alive = false
    }
  }, [id, notes])

  return (
    <>
      <header className="header">
        <div className="grow">
          <div className="crumb">Wissen / Gedächtnis</div>
          <h1 className="title">Gedächtnis</h1>
        </div>
        <button className="btn" onClick={() => void window.bax.openVault()}>
          Vault-Ordner öffnen
        </button>
      </header>
      <div className="memory">
        <section className="panel note-list" aria-label="Notizen">
          <input aria-label="Notizen durchsuchen" placeholder="Suchen …" value={query} onChange={(e) => setQuery(e.target.value)} />
          <div className="note-items">
            {notes.map((n) => (
              <button key={n.id} className="note-item" aria-current={n.id === id} onClick={() => setId(n.id)}>
                <span>{n.title}</span>
                <small>
                  {n.team} · {n.type}
                </small>
              </button>
            ))}
            {notes.length === 0 && <p className="muted" style={{ padding: 'var(--space-3)' }}>Keine Notizen gefunden.</p>}
          </div>
        </section>
        <section className="panel note-view" aria-label="Notiz">
          {!note && <p className="empty">Wähle links eine Notiz.</p>}
          {note && (
            <>
              <span className="chip">
                {note.team} · {note.type}
              </span>
              <h2>{note.title}</h2>
              <div className="note-body">{note.body.replace(/^#\s+.*\n+/, '').trim()}</div>
              <LinkRow label="Verweist auf" ids={note.links} onPick={setId} />
              <LinkRow label="Verlinkt von" ids={note.backlinks} onPick={setId} />
            </>
          )}
        </section>
      </div>
    </>
  )
}

function LinkRow({ label, ids, onPick }: { label: string; ids: string[]; onPick: (id: string) => void }): React.JSX.Element | null {
  if (!ids.length) return null
  return (
    <div>
      <div className="muted" style={{ marginBottom: 'var(--space-2)' }}>{label}</div>
      <div className="links">
        {ids.map((l) => (
          <button key={l} className="link" onClick={() => onPick(l)}>
            {l}
          </button>
        ))}
      </div>
    </div>
  )
}
