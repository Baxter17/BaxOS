import { useCallback, useEffect, useState } from 'react'
import { CATEGORIES, RATIOS, TEAMS, type Card, type Category, type ImageJob, type ImageStatus, type Ratio } from '../../shared/types'

const RATIO_LIST = Object.keys(RATIOS) as Ratio[]
const aspect = (r: Ratio): string => r.replace(':', ' / ')
const who = (s: string): string => (s === 'du' ? 'von dir' : `vom ${TEAMS.find((t) => t.id === s)?.name ?? s}-Team`)

export function Images({ onOpenConnections }: { onOpenConnections: () => void }): React.JSX.Element {
  const [jobs, setJobs] = useState<ImageJob[]>([])
  const [status, setStatus] = useState<ImageStatus | null>(null)
  const [cards, setCards] = useState<Card[]>([])
  const [prompt, setPrompt] = useState('')
  const [ratio, setRatio] = useState<Ratio>('9:16')
  const [count, setCount] = useState(4)
  const [category, setCategory] = useState<Category>('Content')
  const [refs, setRefs] = useState<string[]>([])
  const [msg, setMsg] = useState('')

  const load = useCallback(() => {
    void window.bax.images().then(setJobs)
    void window.bax.imageStatus().then(setStatus)
  }, [])
  useEffect(() => {
    load()
    void window.bax.cards('', '').then((c) => setCards(c.filter((x) => x.kind === 'image')))
    return window.bax.onImagesChanged(load)
  }, [load])

  const submit = (): void => {
    if (!prompt.trim()) return
    void window.bax.generateImages({ prompt, ratio, count, refCards: refs, category }).then((err) => {
      setMsg(err)
      if (!err) setPrompt('')
    })
  }
  const provider = status?.provider === 'openai' ? 'OpenAI-API' : 'ChatGPT-Abo'
  const notReady = status && ((status.provider === 'chatgpt' && !status.codexInstalled) || (status.provider === 'openai' && !status.openaiKey))

  return (
    <div className={jobs.length ? 'studio' : 'studio empty'}>
      <div className="studio-brand">
        <span className="brand-mark" aria-hidden="true">B</span>
        <h1 style={{ fontSize: 'inherit' }}>Bilder</h1>
      </div>
      <form
        className="composer-xl"
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <textarea
          aria-label="Bildbeschreibung"
          placeholder="Beschreibe, was entstehen soll …"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              submit()
            }
          }}
        />
        {refs.length > 0 && (
          <div className="ref-row">
            {refs.map((id) => {
              const c = cards.find((x) => x.id === id)
              return c ? (
                <span key={id} className="ref">
                  <img src={`bax-asset://a/${c.asset}`} alt={c.title} />
                  <button type="button" aria-label={`Referenz ${c.title} entfernen`} onClick={() => setRefs((r) => r.filter((x) => x !== id))}>
                    ×
                  </button>
                </span>
              ) : null
            })}
          </div>
        )}
        <div className="composer-row">
          <select className="opt" aria-label="Referenz aus dem Board hinzufügen" value="" disabled={refs.length >= 4 || cards.length === 0} onChange={(e) => e.target.value && setRefs((r) => (r.includes(e.target.value) ? r : [...r, e.target.value]))}>
            <option value="">{cards.length ? '+ Referenz' : '+ Referenz (Board leer)'}</option>
            {cards.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title}
              </option>
            ))}
          </select>
          <button type="button" className="opt" onClick={onOpenConnections} aria-label={`Anbieter ${provider}, ändern unter Verbindungen`}>
            {provider}
          </button>
          <select className="opt" aria-label="Format" value={ratio} onChange={(e) => setRatio(e.target.value as Ratio)}>
            {RATIO_LIST.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
          <select className="opt" aria-label="Anzahl" value={count} onChange={(e) => setCount(Number(e.target.value))}>
            {[1, 2, 3, 4].map((n) => (
              <option key={n} value={n}>
                {n} {n === 1 ? 'Bild' : 'Bilder'}
              </option>
            ))}
          </select>
          <select className="opt" aria-label="Kategorie im Board" value={category} onChange={(e) => setCategory(e.target.value as Category)}>
            {CATEGORIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
          <span className="grow" />
          <button className="go" type="submit" aria-label="Bilder erzeugen" disabled={!prompt.trim()}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 19V5M5 12l7-7 7 7" />
            </svg>
          </button>
        </div>
      </form>
      {(msg || notReady) && (
        <p className="muted" role="status">
          {msg || (status?.provider === 'chatgpt' ? 'Die Codex-CLI wurde auf diesem Rechner nicht gefunden. Sie wird für Bilder über das ChatGPT-Abo gebraucht.' : 'Für OpenAI fehlt der API-Schlüssel.')}{' '}
          <button className="keep" style={{ display: 'inline-block' }} onClick={onOpenConnections}>
            Zu den Verbindungen
          </button>
        </p>
      )}
      {status && (
        <div className="muted">
          Heute {status.usedToday} von {status.dailyLimit} Bildern · Ergebnisse landen im Referenz-Board
        </div>
      )}
      {jobs.length > 0 && (
        <div className="jobs">
          {jobs.map((j) => (
            <section key={j.id} aria-label={`Auftrag ${j.prompt.slice(0, 40)}`}>
              <div className="job-head">
                <span className="job-prompt">{j.prompt}</span>
                <span className="muted">
                  {j.ratio} · {j.provider === 'openai' ? 'OpenAI-API' : 'ChatGPT-Abo'} · {who(j.source)}
                </span>
              </div>
              {j.error && <p className={j.status === 'fehler' ? 'card-text' : 'muted'} style={j.status === 'fehler' ? { color: 'var(--error)' } : undefined}>{j.error}</p>}
              <div className="shots">
                {j.cards.map((c) => (
                  <a key={c.id} className="shot" style={{ aspectRatio: aspect(j.ratio) }} href={`bax-asset://a/${c.asset}`} target="_blank" rel="noreferrer">
                    <img src={`bax-asset://a/${c.asset}`} alt={j.prompt.slice(0, 80)} loading="lazy" />
                  </a>
                ))}
                {j.status === 'laeuft' &&
                  Array.from({ length: j.count }, (_, i) => (
                    <div key={i} className="shot wait" style={{ aspectRatio: aspect(j.ratio) }} role="status">
                      wird erzeugt …
                    </div>
                  ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  )
}
