import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowUp, X } from 'lucide-react'
import { AutoTextarea, IconButton, teamName } from './ui'
import { CATEGORIES, IMAGE_PROVIDERS, RATIOS, type Card, type Category, type ImageJob, type ImageStatus, type Ratio } from '../../shared/types'

const RATIO_LIST = Object.keys(RATIOS) as Ratio[]
const aspect = (r: Ratio): string => r.replace(':', ' / ')
const who = (s: string): string => (s === 'du' ? 'von dir' : `vom ${teamName(s)}-Team`)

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
  const [info, setInfo] = useState('')
  const [sending, setSending] = useState(false)
  const input = useRef<HTMLTextAreaElement>(null)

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
    if (!prompt.trim() || sending) return
    setSending(true)
    void window.bax
      .generateImages({ prompt, ratio, count, refCards: refs, category })
      .then(
        (err) => {
          setMsg(err)
          setInfo(!err && browser ? 'An das Design-Team übergeben. Es erzeugt die Bilder im Browser, die Ergebnisse landen im Referenz-Board' : '')
          if (!err) setPrompt('')
        },
        () => setMsg('Der Auftrag konnte nicht gestartet werden. Versuch es noch einmal.')
      )
      .finally(() => {
        setSending(false)
        input.current?.focus()
      })
  }
  const provider = IMAGE_PROVIDERS[status?.provider ?? 'chatgpt']
  const browser = status?.provider === 'chatgpt-browser' || status?.provider === 'gemini-browser'
  const notReadyText = !status
    ? ''
    : status.provider === 'chatgpt' && !status.codexInstalled
      ? 'Die Codex-CLI wurde auf diesem Rechner nicht gefunden. Sie wird für Bilder über das ChatGPT-Abo gebraucht.'
      : status.provider === 'openai' && !status.openaiKey
        ? 'Für OpenAI fehlt der API-Schlüssel. Trag ihn unter Verbindungen ein.'
        : status.provider === 'gemini' && !status.geminiKey
          ? 'Für Gemini fehlt der API-Schlüssel. Trag ihn unter Verbindungen ein.'
          : status.provider === 'chatgpt-browser' || status.provider === 'gemini-browser'
            ? status.browser[status.provider]
            : ''
  const notReady = !!notReadyText

  return (
    <div className={jobs.length ? 'studio' : 'studio empty'}>
      <h1 className="studio-brand">Bilder</h1>
      <form
        className="composer-xl"
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <AutoTextarea ref={input} autoFocus aria-label="Bildbeschreibung" placeholder="Beschreibe, was entstehen soll" value={prompt} onChange={(e) => setPrompt(e.target.value)} onEnter={submit} />
        {refs.length > 0 && (
          <div className="ref-row">
            {refs.map((id) => {
              const c = cards.find((x) => x.id === id)
              return c ? (
                <span key={id} className="ref">
                  <img src={`bax-asset://a/${c.asset}`} alt={c.title} />
                  <IconButton icon={X} className="ref-remove" label={`Referenz ${c.title} entfernen`} onClick={() => setRefs((r) => r.filter((x) => x !== id))} />
                </span>
              ) : null
            })}
          </div>
        )}
        <div className="composer-row">
          <select className="opt" aria-label="Referenz aus dem Board hinzufügen" value="" disabled={refs.length >= 4 || cards.length === 0} onChange={(e) => e.target.value && setRefs((r) => (r.includes(e.target.value) ? r : [...r, e.target.value]))}>
            <option value="">{cards.length ? 'Referenz' : 'Referenz (Board leer)'}</option>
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
          <button className="go" type="submit" aria-label="Bilder erzeugen" title="Bilder erzeugen (Enter)" disabled={!prompt.trim() || sending}>
            <ArrowUp size={20} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </div>
      </form>
      {(msg || notReady) && (
        <p className="studio-note error-text" role="alert">
          {msg || notReadyText}{' '}
          <button className="keep" onClick={onOpenConnections}>
            Zu den Verbindungen
          </button>
        </p>
      )}
      {info && !msg && (
        <p className="studio-note muted" role="status">
          {info}
        </p>
      )}
      {status && (
        <div className="muted">
          Heute <span className="mono">{status.usedToday}</span> von <span className="mono">{status.dailyLimit}</span> Bildern · Ergebnisse landen im Referenz-Board
        </div>
      )}
      {jobs.length > 0 && (
        <div className="jobs">
          {jobs.map((j) => (
            <section key={j.id} aria-label={`Auftrag ${j.prompt.slice(0, 40)}`}>
              <div className="job-head">
                <span className="job-prompt" title={j.prompt}>
                  {j.prompt}
                </span>
                <span className="muted">
                  {j.ratio} · {IMAGE_PROVIDERS[j.provider] ?? j.provider} · {who(j.source)}
                </span>
              </div>
              {j.error && (
                <p className={j.status === 'fehler' ? 'error-text' : 'muted'} role={j.status === 'fehler' ? 'alert' : undefined}>
                  {j.error}
                </p>
              )}
              <div className="shots">
                {j.cards.map((c) => (
                  <a key={c.id} className="shot" style={{ aspectRatio: aspect(j.ratio) }} href={`bax-asset://a/${c.asset}`} target="_blank" rel="noreferrer">
                    <img src={`bax-asset://a/${c.asset}`} alt={j.prompt.slice(0, 80)} loading="lazy" />
                  </a>
                ))}
                {j.status === 'laeuft' &&
                  Array.from({ length: j.count }, (_, i) => (
                    <div key={i} className="shot wait" style={{ aspectRatio: aspect(j.ratio) }} role="status">
                      <span className="dot live" aria-hidden="true" />
                      wird erzeugt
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
