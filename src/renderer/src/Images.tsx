import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowUp, LayoutGrid, Send, Sparkles, X } from 'lucide-react'
import { AutoTextarea, IconButton, InfoTip, teamColor, teamName, Tip } from './ui'
import { CATEGORIES, IMAGE_PROVIDERS, RATIOS, TEAMS, type Block, type Card, type Category, type ImageJob, type ImageStatus, type Ratio, type TeamId } from '../../shared/types'
import { BlockChips, BlockPicker } from './BoardBlocks'

const RATIO_LIST = Object.keys(RATIOS) as Ratio[]
const aspect = (r: Ratio): string => r.replace(':', ' / ')
const who = (s: string): string => (s === 'du' ? 'von dir' : `vom ${teamName(s)}-Team`)

interface Props {
  onOpenConnections: () => void
  onOpenCard: (id: string) => void
  onOpenTeam: (team: TeamId) => void
  onSent: (team: TeamId) => void
}

export function Images({ onOpenConnections, onOpenCard, onOpenTeam, onSent }: Props): React.JSX.Element {
  const [big, setBig] = useState<{ job: ImageJob; card: { id: string; asset: string } } | null>(null)
  const [jobs, setJobs] = useState<ImageJob[]>([])
  const [status, setStatus] = useState<ImageStatus | null>(null)
  const [cards, setCards] = useState<Card[]>([])
  const [prompt, setPrompt] = useState('')
  const [ratio, setRatio] = useState<Ratio>('9:16')
  const [count, setCount] = useState(4)
  const [category, setCategory] = useState<Category>('Content')
  const [refs, setRefs] = useState<string[]>([])
  const [blocks, setBlocks] = useState<Block[]>([])
  const [allCards, setAllCards] = useState<Card[]>([])
  const [chosen, setChosen] = useState<string[]>([])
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
    void window.bax.cards('', '').then((c) => {
      setAllCards(c)
      setCards(c.filter((x) => x.kind === 'image'))
    })
    void window.bax.blocks().then(setBlocks)
    return window.bax.onImagesChanged(load)
  }, [load])

  const submit = (): void => {
    if (!prompt.trim() || sending) return
    setSending(true)
    void window.bax
      .generateImages({ prompt, ratio, count, refCards: refs, category, blocks: chosen })
      .then(
        (err) => {
          setMsg(err)
          setInfo(!err && browser ? 'An das Design-Team übergeben, die Bilder entstehen im Browser' : '')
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
      ? 'Für Bilder über das ChatGPT-Abo fehlt die Codex-CLI.'
      : status.provider === 'openai' && !status.openaiKey
        ? 'Für OpenAI fehlt der API-Schlüssel.'
        : status.provider === 'gemini' && !status.geminiKey
          ? 'Für Gemini fehlt der API-Schlüssel.'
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
        <AutoTextarea ref={input} autoFocus aria-label="Bildbeschreibung" placeholder="Hausfassade bei Nacht, warme Fenster" value={prompt} onChange={(e) => setPrompt(e.target.value)} onEnter={submit} />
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
        <BlockChips blocks={blocks} cards={allCards} value={chosen} onChange={setChosen} />
        <div className="composer-row">
          <BlockPicker blocks={blocks} value={chosen} onChange={setChosen} className="opt bo-opt-block" />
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
          <Tip text="Bilder erzeugen (Enter)">
            <button className="go" type="submit" aria-label="Bilder erzeugen" disabled={!prompt.trim() || sending}>
              <ArrowUp size={20} strokeWidth={1.5} aria-hidden="true" />
            </button>
          </Tip>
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
        <div className="muted with-tip">
          Heute <span className="mono">{status.usedToday}</span> von <span className="mono">{status.dailyLimit}</span> Bildern
          <InfoTip label="Hinweis zu Ergebnissen" text="Ergebnisse landen im Referenz-Board." />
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
                  {j.blocks?.length ? ` · mit ${j.blocks.map((b) => b.name).join(', ')}` : ''}
                </span>
              </div>
              {j.error && (
                <p className={j.status === 'fehler' ? 'error-text' : 'muted'} role={j.status === 'fehler' ? 'alert' : undefined}>
                  {j.error}
                </p>
              )}
              <div className="shots">
                {j.cards.map((c, i) => (
                  <button key={c.id} type="button" className="shot" style={{ aspectRatio: aspect(j.ratio) }} aria-label={`Bild ${i + 1} groß ansehen`} onClick={() => setBig({ job: j, card: c })}>
                    <img src={`bax-asset://a/${c.asset}`} alt={j.prompt.slice(0, 80)} loading="lazy" />
                  </button>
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
      {big && (
        <Lightbox
          job={big.job}
          card={big.card}
          onClose={() => setBig(null)}
          onOpenCard={() => onOpenCard(big.card.id)}
          onVariant={() => {
            setPrompt(big.job.prompt)
            setRatio(big.job.ratio)
            setRefs((r) => (r.includes(big.card.id) ? r : [...r, big.card.id].slice(-4)))
            setBig(null)
            setInfo('Bild als Referenz angehängt')
            requestAnimationFrame(() => input.current?.focus())
          }}
          onGive={async (team, text) => {
            onSent(team)
            await window.bax.send(team, text, { cards: [big.card.id] })
            onOpenTeam(team)
          }}
        />
      )}
    </div>
  )
}

/** Große Ansicht eines Ergebnisses mit den nächsten Schritten. */
function Lightbox({ job, card, onClose, onOpenCard, onVariant, onGive }: { job: ImageJob; card: { id: string; asset: string }; onClose: () => void; onOpenCard: () => void; onVariant: () => void; onGive: (team: TeamId, text: string) => Promise<void> }): React.JSX.Element {
  const [give, setGive] = useState(false)
  const [team, setTeam] = useState<TeamId>(TEAMS.find((t) => t.id === 'design')?.id ?? TEAMS[0].id)
  const [text, setText] = useState('')
  const close = useRef<HTMLButtonElement>(null)
  useEffect(() => close.current?.focus(), [])
  return (
    <div className="diff-backdrop" onClick={onClose}>
      <div className="panel lightbox" role="dialog" aria-modal="true" aria-label="Bild groß" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
        <div className="diff-head">
          <h2 title={job.prompt}>{job.prompt}</h2>
          <span className="muted">
            {job.ratio} · {IMAGE_PROVIDERS[job.provider] ?? job.provider}
          </span>
          <Tip text="Schließen (Esc)">
            <button ref={close} type="button" className="icon-btn" aria-label="Schließen" onClick={onClose}>
              <X size={16} strokeWidth={1.5} aria-hidden="true" />
            </button>
          </Tip>
        </div>
        <div className="lightbox-img">
          <img src={`bax-asset://a/${card.asset}`} alt={job.prompt.slice(0, 120)} />
        </div>
        <div className="lightbox-actions">
          <button className="btn with-icon" onClick={onOpenCard}>
            <LayoutGrid size={16} strokeWidth={1.5} aria-hidden="true" />
            Im Board öffnen
          </button>
          <button className="btn with-icon" onClick={onVariant}>
            <Sparkles size={16} strokeWidth={1.5} aria-hidden="true" />
            Variante erzeugen
          </button>
          <button className="btn with-icon" aria-expanded={give} onClick={() => setGive((g) => !g)}>
            <Send size={16} strokeWidth={1.5} aria-hidden="true" />
            An Team geben
          </button>
        </div>
        {give && (
          <form
            className="lightbox-give"
            onSubmit={(e) => {
              e.preventDefault()
              const t = text.trim()
              void onGive(team, t ? `${t}\n\nDas Bild hängt als Karte an. Ursprüngliche Beschreibung: ${job.prompt}` : `Arbeite mit diesem Bild weiter. Es hängt als Karte an. Ursprüngliche Beschreibung: ${job.prompt}`)
            }}
          >
            <select aria-label="Team" value={team} onChange={(e) => setTeam(e.target.value as TeamId)}>
              {TEAMS.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
            <span className="dot" aria-hidden="true" style={{ background: teamColor(team) }} />
            <input className="grow" autoFocus aria-label="Was soll das Team damit tun" placeholder="Als Banner für Instagram zuschneiden" value={text} onChange={(e) => setText(e.target.value)} />
            <button className="btn primary" type="submit">
              Senden
            </button>
          </form>
        )}
      </div>
    </div>
  )
}
