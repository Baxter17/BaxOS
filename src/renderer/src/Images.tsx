import { useCallback, useEffect, useRef, useState } from 'react'
import { AutoTextarea, Dialog, IconButton, InfoTip, MenuButton, PageHeader, Select, teamColor, teamName, Tip } from './ui'
import { CATEGORIES, IMAGE_PROVIDERS, RATIOS, TEAMS, type Block, type Card, type Category, type ImageJob, type ImageStatus, type Ratio, type TeamId } from '../../shared/types'
import { BlockChips, BlockPicker } from './BoardBlocks'
import { IconArrowUp, IconCross, IconGrid, IconPicture, IconSend, IconSpark } from './icons'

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
    <>
    <PageHeader crumb="Werkzeuge / Bilder" title="Bilder" />
    <div className={jobs.length ? 'studio' : 'studio empty'}>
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
                  <IconButton icon={IconCross} className="ref-remove" label={`Referenz ${c.title} entfernen`} onClick={() => setRefs((r) => r.filter((x) => x !== id))} />
                </span>
              ) : null
            })}
          </div>
        )}
        <BlockChips blocks={blocks} cards={allCards} value={chosen} onChange={setChosen} />
        <div className="composer-row">
          <BlockPicker blocks={blocks} value={chosen} onChange={setChosen} className="chip-btn" />
          <MenuButton
            className="chip-btn"
            text={cards.length ? 'Referenz' : 'Board leer'}
            label="Referenz aus dem Board hinzufügen"
            icon={IconPicture}
            disabled={refs.length >= 4 || cards.length === 0}
            items={cards.filter((c) => !refs.includes(c.id)).map((c) => ({ id: c.id, label: c.title }))}
            empty="Alle angehängt"
            onSelect={(id) => setRefs((r) => (r.includes(id) ? r : [...r, id]))}
          />
          <Tip text="Anbieter, ändern unter Verbindungen">
            <button type="button" className="chip-btn" onClick={onOpenConnections} aria-label={`Anbieter ${provider}, ändern unter Verbindungen`}>
              {provider}
            </button>
          </Tip>
          <Select className="chip-select" label="Format" value={ratio} onChange={(v) => setRatio(v as Ratio)} options={RATIO_LIST.map((r) => ({ value: r, label: r }))} />
          <Select className="chip-select" label="Anzahl" value={String(count)} onChange={(v) => setCount(Number(v))} options={[1, 2, 3, 4].map((n) => ({ value: String(n), label: `${n} ${n === 1 ? 'Bild' : 'Bilder'}` }))} />
          <Select className="chip-select" label="Kategorie im Board" value={category} onChange={(v) => setCategory(v as Category)} options={CATEGORIES.map((c) => ({ value: c, label: c }))} />
          <span className="grow" />
          <Tip text="Bilder erzeugen (Enter)">
            <button className="go" type="submit" aria-label="Bilder erzeugen" disabled={!prompt.trim() || sending}>
              <IconArrowUp size={20} strokeWidth={1.5} aria-hidden="true" />
            </button>
          </Tip>
        </div>
      </form>
      {(msg || notReady) && (
        <div className="statusline error studio-note" role="alert">
          <span className="dot" aria-hidden="true" />
          <span className="statusline-text">{msg || notReadyText}</span>
          <button className="btn compact" onClick={onOpenConnections}>
            Zu den Verbindungen
          </button>
        </div>
      )}
      {info && !msg && (
        <p className="studio-note muted" role="status">
          {info}
        </p>
      )}
      {status && (
        <div className="muted with-tip studio-count">
          Heute <span className="num">{status.usedToday}</span> von <span className="num">{status.dailyLimit}</span> Bildern
          <InfoTip label="Hinweis zu Ergebnissen" text="Ergebnisse landen in den Medien. Mit „Als Referenz merken“ holst du ein Bild ins Referenz-Board." />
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
    </>
  )
}

/** Große Ansicht eines Ergebnisses mit den nächsten Schritten. */
function Lightbox({ job, card, onClose, onOpenCard, onVariant, onGive }: { job: ImageJob; card: { id: string; asset: string }; onClose: () => void; onOpenCard: () => void; onVariant: () => void; onGive: (team: TeamId, text: string) => Promise<void> }): React.JSX.Element {
  const [give, setGive] = useState(false)
  const [team, setTeam] = useState<TeamId>(TEAMS.find((t) => t.id === 'design')?.id ?? TEAMS[0].id)
  const [text, setText] = useState('')
  return (
    <Dialog
      size="l"
      className="lightbox"
      label="Bild groß"
      title={<span title={job.prompt}>{job.prompt}</span>}
      titleExtra={
        <span className="muted lightbox-meta">
          {job.ratio} · {IMAGE_PROVIDERS[job.provider] ?? job.provider}
        </span>
      }
      flush
      onClose={onClose}
      foot={
        <>
          <button className="btn" onClick={onOpenCard}>
            <IconGrid size={16} strokeWidth={1.5} aria-hidden="true" />
            In den Medien öffnen
          </button>
          <button className="btn" onClick={onVariant}>
            <IconSpark size={16} strokeWidth={1.5} aria-hidden="true" />
            Variante erzeugen
          </button>
          <button className="btn" aria-expanded={give} onClick={() => setGive((g) => !g)}>
            <IconSend size={16} strokeWidth={1.5} aria-hidden="true" />
            An Team geben
          </button>
        </>
      }
    >
      <div className="lightbox-img">
        <img src={`bax-asset://a/${card.asset}`} alt={job.prompt.slice(0, 120)} />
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
          <Select label="Team" value={team} onChange={(v) => setTeam(v as TeamId)} options={TEAMS.map((t) => ({ value: t.id, label: t.name, lead: <span className="dot" aria-hidden="true" style={{ background: teamColor(t.id) }} /> }))} />
          <input className="grow" autoFocus aria-label="Was soll das Team damit tun" placeholder="Als Banner für Instagram zuschneiden" value={text} onChange={(e) => setText(e.target.value)} />
          <button className="btn primary" type="submit">
            Senden
          </button>
        </form>
      )}
    </Dialog>
  )
}
