import { useEffect, useMemo, useState } from 'react'
import { TEAMS, type Card, type TeamId } from '../../shared/types'
import { ELEMENT_STATES, STATE_LABEL, type AssetSource, type CanvasElement, type CanvasPage, type DesignSystemView, type DesignToken, type ElementPatch, type ElementState, type ElementSummary, type TokenType } from '../../shared/canvasTypes'
import { applyToken, offSystem, plainText, usedFonts, usedTokens } from '../../shared/designCheck'
import { originLabel } from '../../shared/boardShared'
import { editPart, partLabel, partStyle } from './canvas/edit'
import { requestImplementation } from './canvas/implement'
import { AutoTextarea, CARD_SOURCE, Disclosure, niceDate, Select, Switch, teamName } from './ui'
import type { Pick } from './Canvas'
import { IconCode, IconCopy, IconPicture, IconTick } from './icons'

const who = (a: string): string => (a === 'du' ? 'dir' : `${teamName(a)}`)
const whoNom = (a: string): string => (a === 'du' ? 'du' : `${teamName(a)}`)
const UI_TEAMS: TeamId[] = ['design', 'coding', 'baxos']

interface Props {
  page?: CanvasPage
  pageElements: ElementSummary[]
  els: ElementSummary[]
  full: CanvasElement | null
  system: DesignSystemView | null
  systems: DesignSystemView[]
  pick: Pick | null
  point: { id: string; x: number; y: number } | null
  cards: Card[]
  onChange: (id: string, patch: ElementPatch, label: string) => Promise<string>
  onClearPick: () => void
  onClearPoint: () => void
  onSelect: (id: string) => void
  onOpenCard: (id: string) => void
  onOpenTeam?: (team: TeamId, chatId?: string) => void
  onMode: (m: 'edit' | 'pin') => void
}

/** Knopf mit kurzer Bestätigung („Kopiert“ mit Häkchen), nicht nur Farbe. */
function CopyButton({ label, get, image }: { label: string; get: () => Promise<string> | string; image?: boolean }): React.JSX.Element {
  const [state, setState] = useState<'' | 'ok' | string>('')
  useEffect(() => {
    if (!state) return
    const t = setTimeout(() => setState(''), 1800)
    return () => clearTimeout(t)
  }, [state])
  return (
    <button
      className="btn compact cv-copy"
      onClick={async () => {
        const r = await get()
        setState(r === '' ? 'ok' : r)
      }}
      aria-live="polite"
    >
      {state === 'ok' ? <IconTick size={16} strokeWidth={1.5} aria-hidden="true" /> : image ? <IconPicture size={16} strokeWidth={1.5} aria-hidden="true" /> : <IconCopy size={16} strokeWidth={1.5} aria-hidden="true" />}
      {state === 'ok' ? 'Kopiert' : state ? 'Ging nicht' : label}
    </button>
  )
}

/** Feld, das zuerst Tokens anbietet; freie Werte nur ausdrücklich. */
function TokenField({ label, prop, kinds, tokens, current, inline, onSet }: { label: string; prop: string; kinds: TokenType[]; tokens: DesignToken[]; current: string; inline: string; onSet: (value: string | null) => void }): React.JSX.Element {
  const list = tokens.filter((t) => kinds.includes(t.type))
  const usedVar = /var\(--([\w-]+)/.exec(inline)?.[1] ?? ''
  const [free, setFree] = useState(false)
  const [val, setVal] = useState('')
  const id = `cv-f-${prop}`
  const color = list.some((t) => t.type === 'farbe')
  return (
    <div className="cv-field">
      <label htmlFor={id}>{label}</label>
      <div className="cv-field-row">
        <Select
          id={id}
          compact
          className="full"
          value={free ? '__frei' : usedVar ? `var(--${usedVar})` : ''}
          onChange={(v) => {
            if (v === '__frei') {
              setFree(true)
              setVal(inline || current)
              return
            }
            setFree(false)
            onSet(v || null)
          }}
          options={[
            { value: '', label: inline ? 'Ohne eigenen Wert' : current || 'Wie bisher', hint: inline ? undefined : 'wie bisher', lead: color ? <span className="cv-swatch" style={{ background: current }} aria-hidden="true" /> : undefined },
            ...list.map((t) => ({ value: `var(--${t.name})`, label: t.name, hint: t.value, lead: t.type === 'farbe' ? <span className="cv-swatch" style={{ background: t.value }} aria-hidden="true" /> : undefined })),
            { value: '__frei', label: 'Freier Wert' }
          ]}
        />
      </div>
      {free && (
        <form
          className="cv-field-row"
          onSubmit={(e) => {
            e.preventDefault()
            if (val.trim()) onSet(val.trim())
            setFree(false)
          }}
        >
          <input aria-label={`${label}, freier Wert`} value={val} onChange={(e) => setVal(e.target.value)} placeholder="14px oder #1e5eff" />
          <button className="btn compact" type="submit">
            Setzen
          </button>
        </form>
      )}
    </div>
  )
}

function sourceText(a: AssetSource, cards: Card[]): string {
  const card = a.cardId ? cards.find((c) => c.id === a.cardId) : undefined
  const origin = a.cardOrigin ? `Herkunft ${/^https?:/.test(a.cardOrigin) ? a.cardOrigin.replace(/^https?:\/\//, '').slice(0, 40) : originLabel(a.cardOrigin)}` : card ? CARD_SOURCE[card.source] : 'Datei'
  switch (a.kind) {
    case 'karte':
      return `Board-Karte „${card?.title ?? a.cardTitle ?? a.cardId}“ · ${origin}`
    case 'baustein':
      return `Baustein der Marke „${a.blockName}“ · Karte „${a.cardTitle ?? a.cardId}“`
    case 'erzeugt':
      return `Erzeugt${a.provider ? ` mit ${a.provider}` : ''}${a.taskId ? ' in einer Aufgabe' : ''} · Karte „${a.cardTitle ?? a.cardId}“`
    case 'hand':
      return 'Von Hand eingefügt'
    case 'eingebettet':
      return `Eingebettet von ${whoNom(a.by)}`
    default:
      return 'Quelle unbekannt'
  }
}

export function CanvasPanel(p: Props): React.JSX.Element {
  const { els, full, system, pick } = p
  const tokens = system?.tokens ?? []
  const v = full ? full.versions[full.versions.length - 1] : null
  const [code, setCode] = useState<{ html: string; css: string } | null>(null)
  const [pinText, setPinText] = useState('')
  const [diffTeam, setDiffTeam] = useState<TeamId>('design')
  const [diff, setDiff] = useState<string | null>(null)
  const [busy, setBusy] = useState('')
  const [note, setNote] = useState('')
  const [confirmDel, setConfirmDel] = useState(false)
  useEffect(() => {
    setCode(null)
    setDiff(null)
    setNote(full?.note ?? '')
  }, [full?.id])
  useEffect(() => {
    if (!full) return
    void window.bax.canvasTeamDiff(full.id, diffTeam).then(setDiff)
  }, [full, diffTeam])

  // Aus Claude übernommene Entwürfe haben ihr eigenes Design: ein Abgleich mit deinem System passt dort nicht.
  const foreign = (full?.note ?? '').startsWith('Aus Claude:')
  const off = useMemo(() => (v && !foreign ? offSystem(v.html, v.css, tokens) : []), [v, tokens, foreign])
  const used = useMemo(() => (v ? usedTokens(v.html, v.css, tokens) : []), [v, tokens])
  const fonts = useMemo(() => (v ? usedFonts(v.html, v.css, tokens) : []), [v, tokens])

  // Umsetzen geht nur für freigegebene Elemente; der Grund steht sichtbar daneben.
  const notReady = els.filter((e) => e.state === 'entwurf')
  const implement = async (): Promise<void> => {
    setBusy('Wird beauftragt')
    const r = await requestImplementation(els.map((e) => e.id))
    setBusy(r)
  }

  if (!els.length) {
    const pg = p.page
    return (
      <div className="cv-panel cv-page">
        <h2 tabIndex={-1}>{pg ? `Seite ${pg.name}` : 'Kein Element gewählt'}</h2>
        {pg && (
          <>
            <div className="cv-counts">
              {ELEMENT_STATES.map((s) => (
                <span key={s} className={`cv-state cv-state-${s}`}>
                  {p.pageElements.filter((e) => e.state === s).length} {STATE_LABEL[s]}
                </span>
              ))}
            </div>
            <div className="cv-field">
              <label htmlFor="cv-page-name">Name</label>
              <input id="cv-page-name" key={pg.id} defaultValue={pg.name} onBlur={(e) => e.currentTarget.value.trim() && e.currentTarget.value !== pg.name && void window.bax.canvasRenamePage(pg.id, e.currentTarget.value)} />
            </div>
            <div className="cv-field">
              <label htmlFor="cv-page-sys">Design-System der Seite</label>
              <Select id="cv-page-sys" compact className="full" value={pg.systemId ?? ''} onChange={(v) => void window.bax.canvasRenamePage(pg.id, pg.name, v || null)} options={[{ value: '', label: 'Ohne Design-System' }, ...p.systems.map((s) => ({ value: s.id, label: s.name }))]} />
            </div>
          </>
        )}
        <p className="muted">Klick ein Element an oder leg oben ein neues an.</p>
      </div>
    )
  }
  // Kompakt, nie als breiter Block: gesperrt ist er ruhig, der Grund steht daneben.
  const action = (
    <div className="cv-act">
      <button className={notReady.length > 0 ? 'btn compact' : 'btn primary compact'} disabled={notReady.length > 0 || busy === 'Wird beauftragt'} onClick={() => void implement()}>
        <IconCode size={16} strokeWidth={1.5} aria-hidden="true" />
        In VS Code umsetzen{els.length > 1 ? ` (${els.length})` : ''}
      </button>
      {notReady.length > 0 && <p className="muted cv-act-why">Erst freigeben: {notReady.map((e) => e.name).join(', ')}</p>}
      {busy && notReady.length === 0 && (
        <p className="muted" role="status">
          {busy}
        </p>
      )}
    </div>
  )
  if (els.length > 1 || !full || !v) {
    return (
      <div className="cv-panel">
        <h2 tabIndex={-1}>{els.length > 1 ? `${els.length} Elemente` : els[0].name}</h2>
        {action}
        <ul className="cv-list">
          {els.map((e) => (
            <li key={e.id}>
              <button className="cv-link" onClick={() => p.onSelect(e.id)}>
                {e.name}
              </button>
              <span className={`cv-state cv-state-${e.state}`}>{STATE_LABEL[e.state]}</span>
            </li>
          ))}
        </ul>
      </div>
    )
  }

  const el = full
  const setPart = (patch: { text?: string; style?: Record<string, string | null> }, label: string): void => {
    if (!pick) return
    const html = editPart(v.html, pick.path, patch)
    if (html !== null) void p.onChange(el.id, { html }, label)
  }
  const inline = pick ? partStyle(v.html, pick.path) : {}
  const last = el.versions[el.versions.length - 1]
  const copyImage = async (): Promise<string> => {
    const frame = document.querySelector(`.react-flow__node[data-id="${el.id}"] .cv-frame`)
    if (!frame) return 'Nicht sichtbar'
    const r = frame.getBoundingClientRect()
    return window.bax.canvasCopyImage({ x: r.left, y: r.top, width: r.width, height: r.height })
  }

  return (
    <div className="cv-panel">
      <div className="cv-panel-head">
        <h2 tabIndex={-1}>{el.name}</h2>
        <span className={`cv-state cv-state-${el.state}`}>{STATE_LABEL[el.state]}</span>
      </div>
      {action}

      {p.point && (
        <form
          className="cv-sec cv-pinform"
          onSubmit={async (e) => {
            e.preventDefault()
            if (!pinText.trim()) return
            await window.bax.canvasPin(el.id, { x: p.point!.x, y: p.point!.y, text: pinText })
            setPinText('')
            p.onClearPoint()
            p.onMode('edit')
          }}
        >
          <label htmlFor="cv-pin-text">Notiz an dieser Stelle</label>
          <input id="cv-pin-text" value={pinText} onChange={(e) => setPinText(e.target.value)} placeholder="hier mehr Abstand" />
          <div className="cv-row">
            <button className="btn" type="submit" disabled={!pinText.trim()}>
              Anheften
            </button>
            <button className="btn ghost" type="button" onClick={p.onClearPoint}>
              Abbrechen
            </button>
          </div>
        </form>
      )}

      <Disclosure className="cv-sec" open summary="Anpassen">
        {pick ? (
          <div id="cv-part" className="cv-part">
            <div className="cv-row">
              <span className="code cv-partname">{partLabel(v.html, pick.path)}</span>
              <span className="grow" />
              <button className="btn ghost" onClick={p.onClearPick}>
                Fertig
              </button>
            </div>
            {pick.info && !pick.info.hasChildren && (
              <div className="cv-field">
                <label htmlFor="cv-text">Text</label>
                <input
                  id="cv-text"
                  key={`${pick.path.join('/')}-${last.n}`}
                  defaultValue={pick.info.text}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') setPart({ text: e.currentTarget.value }, 'Text geändert')
                  }}
                  onBlur={(e) => {
                    if (e.currentTarget.value !== pick.info?.text) setPart({ text: e.currentTarget.value }, 'Text geändert')
                  }}
                />
              </div>
            )}
            <TokenField key={`c-${pick.path.join('/')}`} label="Farbe" prop="color" kinds={['farbe']} tokens={tokens} current={pick.info?.styles.color ?? ''} inline={inline.color ?? ''} onSet={(x) => setPart({ style: { color: x } }, 'Farbe geändert')} />
            <TokenField key={`b-${pick.path.join('/')}`} label="Hintergrund" prop="background-color" kinds={['farbe']} tokens={tokens} current={pick.info?.styles['background-color'] ?? ''} inline={inline['background-color'] ?? inline.background ?? ''} onSet={(x) => setPart({ style: { 'background-color': x, background: null } }, 'Hintergrund geändert')} />
            <TokenField key={`r-${pick.path.join('/')}`} label="Rundung" prop="border-radius" kinds={['radius']} tokens={tokens} current={pick.info?.styles['border-radius'] ?? ''} inline={inline['border-radius'] ?? ''} onSet={(x) => setPart({ style: { 'border-radius': x } }, 'Rundung geändert')} />
            <TokenField key={`p-${pick.path.join('/')}`} label="Abstand innen" prop="padding" kinds={['abstand']} tokens={tokens} current={pick.info?.styles.padding ?? ''} inline={inline.padding ?? ''} onSet={(x) => setPart({ style: { padding: x } }, 'Abstand geändert')} />
            <TokenField key={`s-${pick.path.join('/')}`} label="Schriftgröße" prop="font-size" kinds={['schriftgroesse']} tokens={tokens} current={pick.info?.styles['font-size'] ?? ''} inline={inline['font-size'] ?? ''} onSet={(x) => setPart({ style: { 'font-size': x } }, 'Schriftgröße geändert')} />
            <TokenField key={`w-${pick.path.join('/')}`} label="Schriftgewicht" prop="font-weight" kinds={['schriftgewicht']} tokens={tokens} current={pick.info?.styles['font-weight'] ?? ''} inline={inline['font-weight'] ?? ''} onSet={(x) => setPart({ style: { 'font-weight': x } }, 'Schriftgewicht geändert')} />
          </div>
        ) : v.play ? (
          <p className="muted">Spielbar aus Claude importiert. Der Inhalt entsteht durch Skripte, deshalb wird er hier nicht per Klick bearbeitet. Mit „Ansehen“ klickst du ihn durch, „Neu laden“ im Claude-Tab holt eine neue Fassung.</p>
        ) : (
          <p className="muted">Klick im Element auf einen Teil, um Text, Farbe, Abstände oder Schrift zu ändern.</p>
        )}
        <Disclosure className="cv-code" open={!!code} onToggle={(e) => setCode((e.currentTarget as HTMLDetailsElement).open ? { html: v.html, css: v.css } : null)} summary="HTML und CSS">
          {code && (
            <form
              onSubmit={async (e) => {
                e.preventDefault()
                if (!(await p.onChange(el.id, { html: code.html, css: code.css }, 'HTML und CSS geändert'))) setCode(null)
              }}
            >
              <label className="muted" htmlFor="cv-html">
                HTML
              </label>
              <textarea id="cv-html" className="mono" rows={8} spellCheck={false} value={code.html} onChange={(e) => setCode({ ...code, html: e.target.value })} />
              <label className="muted" htmlFor="cv-css">
                CSS
              </label>
              <textarea id="cv-css" className="mono" rows={8} spellCheck={false} value={code.css} onChange={(e) => setCode({ ...code, css: e.target.value })} />
              <button className="btn compact self-start" type="submit">
                Übernehmen
              </button>
            </form>
          )}
        </Disclosure>
      </Disclosure>

      <Disclosure className="cv-sec" open={el.pins.length > 0} summary={<>Notizen <span className="count quiet">{el.pins.filter((x) => !x.done).length}</span></>}>
        {el.pins.length === 0 && <p className="muted">Mit „Notiz anheften“ oben eine Stelle im Element anklicken.</p>}
        <ol className="cv-pins">
          {el.pins.map((x) => (
            <li key={x.id} className={x.done ? 'done' : ''}>
              <span className="grow">
                {x.text} <span className="muted">· {whoNom(x.by)}</span>
              </span>
              <button className="btn ghost compact" onClick={() => void window.bax.canvasPinDone(el.id, x.id, !x.done)}>
                {x.done ? 'Wieder öffnen' : 'Erledigt'}
              </button>
            </li>
          ))}
        </ol>
        <label className="muted" htmlFor="cv-note">
          Notiz zum Element
        </label>
        <AutoTextarea id="cv-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} onBlur={() => note !== el.note && void p.onChange(el.id, { note }, 'Notiz')} />
      </Disclosure>

      <Disclosure className="cv-sec" open summary="Kopieren">
        <div className="cv-copies">
          <CopyButton label="HTML" get={async () => (await window.bax.canvasCopy(v.html), '')} />
          <CopyButton label="CSS" get={async () => (await window.bax.canvasCopy(v.css), '')} />
          <CopyButton label="Beides" get={async () => (await window.bax.canvasCopy(`<style>\n${v.css}\n</style>\n${v.html}`), '')} />
          <CopyButton label="Tokens" get={async () => (await window.bax.canvasCopy(used.length ? used.map((t) => `${t.name}: ${t.value}`).join('\n') : 'Keine Tokens benutzt'), '')} />
          <CopyButton label="Text" get={async () => (await window.bax.canvasCopy(plainText(v.html)), '')} />
          <CopyButton label="Als Bild" image get={copyImage} />
        </div>
      </Disclosure>

      <Disclosure className="cv-sec" open summary="Grunddaten">
        <dl className="cv-dl">
          <dt>
            <label htmlFor="cv-name">Name</label>
          </dt>
          <dd>
            <input id="cv-name" key={el.id} defaultValue={el.name} onBlur={(e) => e.currentTarget.value.trim() && e.currentTarget.value !== el.name && void p.onChange(el.id, { name: e.currentTarget.value }, 'Name')} />
          </dd>
          <dt>
            <label htmlFor="cv-state">Zustand</label>
          </dt>
          <dd>
            <Select id="cv-state" compact className="full" value={el.state} onChange={(v) => void p.onChange(el.id, { state: v as ElementState }, 'Zustand')} options={ELEMENT_STATES.map((s) => ({ value: s, label: STATE_LABEL[s], lead: <span className={`state-lamp cv-state-${s}`} aria-hidden="true" /> }))} />
          </dd>
          <dt>
            <label htmlFor="cv-sys">Design-System</label>
          </dt>
          <dd>
            <Select id="cv-sys" compact className="full" value={el.systemId ?? ''} onChange={(v) => void p.onChange(el.id, { systemId: v || null }, 'System')} options={[{ value: '', label: 'Keins' }, ...p.systems.map((s) => ({ value: s.id, label: s.name }))]} />
          </dd>
          {el.systemId && (
            <>
              <dt>Komponente</dt>
              <dd>
                <Switch checked={!!el.component} onChange={(on) => void p.onChange(el.id, { component: on }, 'Komponente')}>
                  Teil des Systems{el.component && el.state === 'entwurf' ? ' (zählt ab Freigabe)' : ''}
                </Switch>
              </dd>
            </>
          )}
          <dt>Größe</dt>
          <dd className="num">
            {v.w} × {v.h} px
          </dd>
          <dt>Fassungen</dt>
          <dd>
            <span className="num">{last.n}</span>, zuletzt von {who(last.by)} am {niceDate(last.at, true)}
          </dd>
          <dt>Tokens</dt>
          <dd>
            {used.length ? (
              <span className="cv-tokens">
                {used.map((t) => (
                  <span key={t.name} className="cv-token">
                    {t.type === 'farbe' && <span className="cv-swatch" style={{ background: t.value }} aria-hidden="true" />}
                    {t.name}
                  </span>
                ))}
              </span>
            ) : (
              <span className="muted">keine</span>
            )}
          </dd>
          <dt>Schriften</dt>
          <dd>{fonts.length ? fonts.join(', ') : <span className="muted">Systemschrift</span>}</dd>
          <dt>Außerhalb</dt>
          <dd>
            {foreign ? (
              <span className="muted">aus Claude übernommen, hat ein eigenes Design und wird nicht geprüft</span>
            ) : !system ? (
              <span className="muted">ohne Design-System nicht geprüft</span>
            ) : off.length === 0 ? (
              <span className="cv-ok">
                <IconTick size={14} strokeWidth={1.5} aria-hidden="true" /> alles aus dem System
              </span>
            ) : (
              <ul className="cv-offlist">
                <li className="cv-offhead">{off.length} Werte außerhalb des Systems</li>
                {off.map((o) => (
                  <li key={`${o.prop}${o.value}`}>
                    <span className="code">
                      {o.prop}: {o.value}
                    </span>
                    {o.nearest && (
                      <button
                        className="btn ghost compact"
                        onClick={() => {
                          const r = applyToken(v.html, v.css, o, o.nearest!.name)
                          void p.onChange(el.id, r, `Token ${o.nearest!.name} übernommen`)
                        }}
                      >
                        {o.nearest.name} übernehmen
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </dd>
          <dt>Aufgabe</dt>
          <dd>
            {el.task ? (
              <button className="cv-link" onClick={() => p.onOpenTeam?.(el.task!.team, el.task!.chatId)}>
                {teamName(el.task.team)}-Chat öffnen
              </button>
            ) : (
              <span className="muted">von dir angelegt</span>
            )}
          </dd>
        </dl>
      </Disclosure>

      <Disclosure className="cv-sec" open summary="Herkunft">
        <p className="cv-origin">
          {el.origin.kind === 'variante' ? (
            <>
              Variante von{' '}
              <button className="cv-link" onClick={() => p.onSelect(el.origin.variantOf!)}>
                {el.origin.variantOfName ?? el.origin.variantOf}
              </button>
            </>
          ) : el.origin.kind === 'nachbau' ? (
            <>
              Nachgebaut aus{' '}
              <button className="cv-link" onClick={() => p.onOpenCard(el.origin.fromCard!)}>
                {el.origin.fromCardTitle ?? 'Referenz-Karte'}
              </button>
            </>
          ) : (
            <>Neu angelegt von {who(el.origin.by)}</>
          )}
        </p>
        {el.assets.length === 0 ? (
          <p className="muted">Keine Bilder im Element.</p>
        ) : (
          <ul className="cv-assets">
            {el.assets.map((a) => (
              <li key={a.ref}>
                {a.ref.startsWith('data:') ? <span className="cv-thumb" aria-hidden="true" /> : <img className="cv-thumb" src={`bax-asset://a/${a.ref}`} alt="" />}
                <span className="grow">
                  {sourceText(a, p.cards)}
                  <span className="muted"> · eingefügt von {who(a.by)}</span>
                </span>
                {a.cardId && p.cards.some((c) => c.id === a.cardId) && (
                  <button className="btn ghost compact" onClick={() => p.onOpenCard(a.cardId!)}>
                    Karte
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </Disclosure>

      <Disclosure className="cv-sec" summary="Verlauf und Blick des Teams">
        <ol className="cv-versions" reversed>
          {[...el.versions]
            .reverse()
            .slice(0, 8)
            .map((x) => (
              <li key={x.n}>
                <span className="num">{x.n}</span> · {whoNom(x.by)} · {niceDate(x.at, true)}
                {x.label ? ` · ${x.label}` : ''}
              </li>
            ))}
        </ol>
        <div className="cv-field">
          <label htmlFor="cv-diff-team">So sieht es das Team</label>
          <Select id="cv-diff-team" compact className="full" value={diffTeam} onChange={(v) => setDiffTeam(v as TeamId)} options={TEAMS.filter((t) => UI_TEAMS.includes(t.id)).map((t) => ({ value: t.id, label: t.name, lead: <span className="dot" aria-hidden="true" style={{ background: `var(${t.colorVar})` }} /> }))} />
        </div>
        <pre className="cv-diff code">{diff === null ? 'Lädt' : diff || 'Das Team kennt den aktuellen Stand.'}</pre>
      </Disclosure>

      <div className="cv-row cv-more">
        <button className="btn compact" onClick={() => void window.bax.canvasDuplicate(el.id).then((r) => typeof r !== 'string' && p.onSelect(r.id))}>
          Als Variante duplizieren
        </button>
        <button className="btn compact" onClick={() => void window.bax.canvasAsTemplate(el.id).then((r) => setBusy(r || 'Als Vorlage unter Bausteine abgelegt'))}>
          Als Vorlage
        </button>
        <span className="grow" />
        <button className="btn danger compact" onClick={() => (confirmDel ? void window.bax.canvasRemove(el.id) : setConfirmDel(true))} onBlur={() => setConfirmDel(false)}>
          {confirmDel ? 'Wirklich löschen' : 'Löschen'}
        </button>
      </div>
    </div>
  )
}
