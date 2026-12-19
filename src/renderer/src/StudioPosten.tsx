import { useCallback, useEffect, useState } from 'react'
import type { StudioProduktion } from '../../shared/studio'
import { naechsterSlot, type MetaPost, type MetaStatus } from '../../shared/meta'
import { latteCheck, type Leitplanken } from '../../shared/leitplanken'
import { StatePill, niceDate, type PillTone } from './ui'
import { IconCheck, IconSend, IconWarning, IconCalendar, IconExternal, IconSpark } from './icons'

/*
 * STUDIO › POSTEN: Caption, Mindestlatte und Instagram (Meta). Gepostet wird nur auf deinen Klick oder zu einem
 * Zeitpunkt, den du planst. Unter der Mindestlatte nur mit „Trotzdem posten“.
 */

/** Nächster freier Zeitpunkt aus den Posting-Zeiten der Leitplanken, als ISO-Zeit und lesbar. */
function naechsterSlotText(zeiten: string[], posts: MetaPost[]): { iso: string; text: string } | null {
  if (!zeiten.length) return null
  try {
    const iso = naechsterSlot(zeiten, new Date(), posts.filter((x) => x.status === 'geplant' && x.geplantFuer).map((x) => x.geplantFuer!))
    return iso ? { iso, text: niceDate(iso, true) } : null
  } catch {
    return null
  }
}

const POST_STATUS: Record<MetaPost['status'], [PillTone, string]> = { geplant: ['wait', 'geplant'], laeuft: ['live', 'wird gepostet'], veroeffentlicht: ['ok', 'veröffentlicht'], fehler: ['error', 'Fehler'], abgebrochen: ['idle', 'abgebrochen'] }

export function Posten({ p, onCaption, onNachbessern }: { p: StudioProduktion; onCaption: (text: string) => void; onNachbessern: (text: string) => Promise<string | null> }): React.JSX.Element {
  const [caption, setCaption] = useState(p.caption ?? '')
  const [meta, setMeta] = useState<MetaStatus | null>(null)
  const [posts, setPosts] = useState<MetaPost[]>([])
  const [leit, setLeit] = useState<Leitplanken | null>(null)
  const [meldung, setMeldung] = useState('')
  const [laeuft, setLaeuft] = useState(false)
  const [schreibt, setSchreibt] = useState(false)
  const [markieren, setMarkieren] = useState<string | null>(null)
  const laden = useCallback(() => {
    void window.bax.metaStatus().then(setMeta)
    void window.bax.metaPosts().then(setPosts)
  }, [])
  useEffect(() => {
    laden()
    void window.bax.leitplanken().then(setLeit)
    const a = window.bax.onMetaChanged(laden)
    const b = window.bax.onLeitplankenChanged(() => void window.bax.leitplanken().then(setLeit))
    return () => (a(), b())
  }, [laden])
  // Neue Caption vom Team übernehmen, solange du nichts geändert hast.
  const [vorher, setVorher] = useState(p.caption ?? '')
  useEffect(() => {
    // Neue Caption (vom Team oder von BaxOS) übernehmen, solange du nichts Eigenes eingetippt hast.
    setCaption((c) => (c === vorher || !c.trim() ? (p.caption ?? '') : c))
    setVorher(p.caption ?? '')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.caption])
  const latte = leit ? latteCheck(p.bewertung, leit.latte) : null
  const meine = posts.filter((x) => (p.video && x.karte === p.video.karte) || x.produktion === p.id)
  const posten = async (wann?: string, trotzdem = false): Promise<void> => {
    if (!p.video) return
    setLaeuft(true)
    setMeldung('')
    if (caption !== (p.caption ?? '')) onCaption(caption)
    const r = await window.bax.metaPosten({ karte: p.video.karte, caption, produktion: p.id, ...(wann ? { wann } : {}), ...(trotzdem ? { trotzdem: true } : {}) })
    setLaeuft(false)
    if (!('id' in r)) setMeldung(r.fehler)
    else setMeldung(r.status === 'geplant' ? `Geplant für ${niceDate(r.geplantFuer ?? '', true)}.` : 'Wird gepostet.')
    laden()
  }
  const slot = leit ? naechsterSlotText(leit.posting.zeiten, posts) : null
  return (
    <section className="stu-card stu-posten" aria-label="Posten">
      <div className="stu-h">
        <h3>Posten</h3>
        {meta?.verbunden ? <span className="muted stu-klein">Instagram @{meta.konto?.username ?? meta.konto?.igUserId}</span> : <span className="muted stu-klein">Instagram nicht verbunden</span>}
      </div>
      {p.gepostet ? (
        <div className="stu-latte ok">
          <IconCheck size={14} aria-hidden="true" />
          <span>
            Gepostet {p.gepostet.wie === 'instagram' ? 'auf Instagram' : '(von dir markiert)'} am {niceDate(p.gepostet.at, true)}
            {p.gepostet.link && (
              <>
                {' · '}
                <a href={p.gepostet.link} target="_blank" rel="noreferrer">
                  Ansehen
                </a>
              </>
            )}
          </span>
          {p.gepostet.wie === 'manuell' && (
            <button type="button" className="btn ghost" onClick={() => void window.bax.studioGepostet(p.id, false)}>
              Zurücknehmen
            </button>
          )}
        </div>
      ) : (
        p.video && (
          <div className="stu-row">
            {markieren === null ? (
              <button type="button" className="btn ghost" onClick={() => setMarkieren('')}>
                <IconCheck size={14} aria-hidden="true" /> Als gepostet markieren
              </button>
            ) : (
              <>
                <input className="stu-feld stu-wunsch-feld" value={markieren} autoFocus placeholder="Link zum Post (optional)" aria-label="Link zum Post" onChange={(e) => setMarkieren(e.target.value)} />
                <button type="button" className="btn" onClick={() => void window.bax.studioGepostet(p.id, true, markieren.trim() || undefined).then(() => setMarkieren(null))}>
                  Markieren
                </button>
                <button type="button" className="btn ghost" onClick={() => setMarkieren(null)}>
                  Abbrechen
                </button>
              </>
            )}
          </div>
        )
      )}
      {latte && !p.gepostet && (
        <div className={`stu-latte ${latte.ok ? 'ok' : 'offen'}`}>
          {latte.ok ? <IconCheck size={14} aria-hidden="true" /> : <IconWarning size={14} aria-hidden="true" />}
          <span>
            {latte.ok ? 'Mindestlatte erreicht' : 'Unter der Mindestlatte'}
            {!latte.ok && latte.fehlt.length > 0 && <span className="muted"> · {latte.fehlt.join(' · ')}</span>}
          </span>
          {!latte.ok && p.video && p.bewertung && (
            <button
              type="button"
              className="btn"
              disabled={laeuft}
              onClick={async () => {
                const text = [`Bring das Video über die Mindestlatte. Es fehlt: ${latte.fehlt.join('; ')}.`, ...p.bewertung!.aenderungen.map((x) => `Kritiker bei ${x.zeit}: ${x.was}`)].join('\n')
                const f = await onNachbessern(text)
                setMeldung(f ?? 'Als „Verbessern“ an das Team geschickt: Ziel ist die Mindestlatte.')
              }}
            >
              Bis zur Latte nachbessern
            </button>
          )}
        </div>
      )}
      <textarea className="stu-feld stu-gesamt" rows={5} value={caption} maxLength={2200} placeholder="Caption: Hook in der ersten Zeile, dann Nutzen, dann Hashtags. Marketing schreibt sie mit dem Brief." aria-label="Caption" onChange={(e) => setCaption(e.target.value)} onBlur={() => caption !== (p.caption ?? '') && onCaption(caption)} />
      <div className="stu-row">
        <button
          type="button"
          className="btn"
          disabled={schreibt}
          onClick={async () => {
            setSchreibt(true)
            setMeldung('')
            const r = await window.bax.studioCaptionErzeugen(p.id)
            setSchreibt(false)
            if ('fehler' in r) setMeldung(r.fehler)
            else setCaption(r.caption)
          }}
        >
          <IconSpark size={14} aria-hidden="true" /> {schreibt ? 'Schreibt' : caption.trim() ? 'Neu schreiben lassen' : 'Caption schreiben lassen'}
        </button>
        {!caption.trim() && !schreibt && <span className="muted stu-klein">Ohne Caption schreibt BaxOS sie nach dem Render selbst.</span>}
      </div>
      <span className="muted stu-klein num">
        {caption.length} / 2200 Zeichen · {(caption.match(/#[\p{L}\p{N}_]+/gu) ?? []).length} / 30 Hashtags
      </span>
      {meldung && <p className="stu-klein stu-meldung">{meldung}</p>}
      {!p.video ? (
        <p className="muted stu-klein">Posten geht, sobald eine fertige Fassung da ist.</p>
      ) : !meta?.verbunden ? (
        <p className="muted stu-klein">Verbinde Instagram unter Verbindungen › Instagram (Meta), dann postest du hier mit einem Klick.</p>
      ) : (
        <div className="stu-row">
          <button type="button" className="btn primary" disabled={laeuft || !caption.trim() || !latte?.ok} onClick={() => void posten()}>
            <IconSend size={14} aria-hidden="true" /> Jetzt posten
          </button>
          <button type="button" className="btn" disabled={laeuft || !caption.trim() || !latte?.ok || !slot} onClick={() => slot && void posten(slot.iso)}>
            <IconCalendar size={14} aria-hidden="true" /> {slot ? `Planen: ${slot.text}` : 'Planen'}
          </button>
          {latte && !latte.ok && (
            <button type="button" className="btn ghost" disabled={laeuft || !caption.trim()} onClick={() => window.confirm('Das Video ist unter der Mindestlatte. Trotzdem posten?') && void posten(undefined, true)}>
              Trotzdem posten
            </button>
          )}
        </div>
      )}
      {meine.length > 0 && (
        <ul className="stu-posts">
          {meine.map((x) => (
            <li key={x.id}>
              <StatePill tone={POST_STATUS[x.status][0]} small>
                {POST_STATUS[x.status][1]}
              </StatePill>
              <span className="muted stu-klein num">{x.status === 'geplant' && x.geplantFuer ? niceDate(x.geplantFuer, true) : niceDate(x.at, true)}</span>
              {x.schritt && x.status === 'laeuft' && <span className="muted stu-klein">{x.schritt}</span>}
              {x.fehler && <span className="stu-warn stu-klein">{x.fehler}</span>}
              {x.permalink && (
                <a className="stu-klein" href={x.permalink} target="_blank" rel="noreferrer">
                  <IconExternal size={12} aria-hidden="true" /> Ansehen
                </a>
              )}
              {x.status === 'geplant' && (
                <button type="button" className="btn ghost" onClick={() => void window.bax.metaPostAbbrechen(x.id).then(setPosts)}>
                  Abbrechen
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
