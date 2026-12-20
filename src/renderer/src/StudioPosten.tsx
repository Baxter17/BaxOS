import { useCallback, useEffect, useState } from 'react'
import { HOCHLADEN, type HochladenZiel, type StudioProduktion } from '../../shared/studio'
import { naechsterSlot, type MetaPost, type MetaStatus } from '../../shared/meta'
import { latteCheck, type Leitplanken } from '../../shared/leitplanken'
import { UP_NAME, UP_PLATTFORMEN, type UpPlattform, type UpPost, type UpStatus } from '../../shared/uploadPost'
import { StatePill, niceDate, type PillTone } from './ui'
import { IconCheck, IconSend, IconWarning, IconCalendar, IconExternal, IconSpark } from './icons'

/*
 * STUDIO › POSTEN: Caption, Mindestlatte und Kanäle. Mit dem Posting-Dienst (Upload-Post) gehen Videos auf TikTok,
 * Instagram, YouTube und Facebook, geplante Posts auch bei ausgeschaltetem Rechner; ohne ihn direkt auf Instagram (Meta). Gepostet wird nur auf deinen Klick oder zu einem
 * Zeitpunkt, den du planst. Unter der Mindestlatte nur mit „Trotzdem posten“.
 */

/** Nächster freier Zeitpunkt aus den Posting-Zeiten der Leitplanken, als ISO-Zeit und lesbar. */
function naechsterSlotText(zeiten: string[], posts: { status: string; geplantFuer?: string }[]): { iso: string; text: string } | null {
  if (!zeiten.length) return null
  try {
    const iso = naechsterSlot(zeiten, new Date(), posts.filter((x) => x.status === 'geplant' && x.geplantFuer).map((x) => x.geplantFuer!))
    return iso ? { iso, text: niceDate(iso, true) } : null
  } catch {
    return null
  }
}

const POST_STATUS: Record<UpPost['status'], [PillTone, string]> = { geplant: ['wait', 'geplant'], laeuft: ['live', 'wird gepostet'], veroeffentlicht: ['ok', 'veröffentlicht'], teilweise: ['wait', 'teilweise'], fehler: ['error', 'Fehler'], abgebrochen: ['idle', 'abgebrochen'] }
/** Nur Hochformat: Reels-Kanäle. YouTube nimmt beides (Shorts und lange Videos). */
const HOCHFORMAT: UpPlattform[] = ['tiktok', 'instagram', 'facebook']

export function Posten({ p, onCaption, onNachbessern }: { p: StudioProduktion; onCaption: (text: string) => void; onNachbessern: (text: string) => Promise<string | null> }): React.JSX.Element {
  const [caption, setCaption] = useState(p.caption ?? '')
  const [meta, setMeta] = useState<MetaStatus | null>(null)
  const [posts, setPosts] = useState<MetaPost[]>([])
  const [leit, setLeit] = useState<Leitplanken | null>(null)
  const [meldung, setMeldung] = useState('')
  const [laeuft, setLaeuft] = useState(false)
  const [schreibt, setSchreibt] = useState(false)
  const [markieren, setMarkieren] = useState<string | null>(null)
  const [up, setUp] = useState<UpStatus | null>(null)
  const [upPosts, setUpPosts] = useState<UpPost[]>([])
  const tutorial = p.format === 'tutorial'
  const [kanaele, setKanaele] = useState<UpPlattform[] | null>(null)
  const [yt, setYt] = useState(p.youtube ?? { titel: '', beschreibung: '', tags: [] as string[] })
  const laden = useCallback(() => {
    void window.bax.metaStatus().then(setMeta)
    void window.bax.metaPosts().then(setPosts)
    void window.bax.upStatus().then(setUp)
    void window.bax.upPosts().then(setUpPosts)
  }, [])
  useEffect(() => setYt(p.youtube ?? { titel: '', beschreibung: '', tags: [] }), [p.youtube])
  useEffect(() => {
    laden()
    void window.bax.leitplanken().then(setLeit)
    const a = window.bax.onMetaChanged(laden)
    const b = window.bax.onLeitplankenChanged(() => void window.bax.leitplanken().then(setLeit))
    const c = window.bax.onUpChanged(laden)
    return () => (a(), b(), c())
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
  const meineUp = upPosts.filter((x) => (p.video && x.karte === p.video.karte) || x.produktion === p.id)
  // KANÄLE: Posting-Dienst zuerst, sonst Instagram direkt über Meta.
  const ueberDienst = !!up?.verbunden
  const verbunden = ueberDienst || !!meta?.verbunden
  const verfuegbar = (k: UpPlattform): boolean => !!up?.konten?.[k] && !(tutorial && HOCHFORMAT.includes(k))
  const standard: UpPlattform[] = tutorial ? ['youtube'] : ((leit?.posting.kanaele ?? ['tiktok', 'instagram']) as UpPlattform[])
  const gewaehlt = (kanaele ?? standard).filter(verfuegbar)
  const brauchtCaption = !ueberDienst || gewaehlt.some((k) => k !== 'youtube')
  const brauchtTitel = ueberDienst && gewaehlt.includes('youtube')
  const bereit = (!brauchtCaption || !!caption.trim()) && (!brauchtTitel || !!(yt.titel.trim() || caption.trim())) && (!ueberDienst || gewaehlt.length > 0)
  const ytSpeichern = (n: typeof yt): void => {
    setYt(n)
    void window.bax.studioYoutube(p.id, n)
  }
  const posten = async (wann?: string, trotzdem = false): Promise<void> => {
    if (!p.video) return
    setLaeuft(true)
    setMeldung('')
    if (caption !== (p.caption ?? '')) onCaption(caption)
    const r = ueberDienst
      ? await window.bax.upPosten({ karte: p.video.karte, produktion: p.id, plattformen: gewaehlt, caption: caption || yt.beschreibung, ...(yt.titel.trim() ? { titel: yt.titel.trim() } : {}), ...(yt.beschreibung.trim() ? { beschreibung: yt.beschreibung.trim() } : {}), ...(yt.tags.length ? { tags: yt.tags } : {}), ...(wann ? { wann } : {}), ...(trotzdem ? { trotzdem: true } : {}) })
      : await window.bax.metaPosten({ karte: p.video.karte, caption, produktion: p.id, ...(wann ? { wann } : {}), ...(trotzdem ? { trotzdem: true } : {}) })
    setLaeuft(false)
    if (!('id' in r)) setMeldung(r.fehler)
    else setMeldung(r.status === 'geplant' ? `Geplant für ${niceDate(r.geplantFuer ?? '', true)}${ueberDienst ? ', der Dienst postet auch bei ausgeschaltetem Rechner' : ''}.` : 'Wird gepostet.')
    laden()
  }
  const slot = leit ? naechsterSlotText(leit.posting.zeiten, [...posts, ...upPosts]) : null
  return (
    <section className="stu-card stu-posten" aria-label="Posten">
      <div className="stu-h">
        <h3>Posten</h3>
        <span className="muted stu-klein">{ueberDienst ? `Posting-Dienst${up?.profil ? ` · Profil ${up.profil}` : ''}` : meta?.verbunden ? `Instagram @${meta.konto?.username ?? meta.konto?.igUserId}` : 'Kein Kanal verbunden'}</span>
      </div>
      {p.gepostet ? (
        <div className="stu-latte ok">
          <IconCheck size={14} aria-hidden="true" />
          <span>
            Gepostet {p.gepostet.wie === 'instagram' ? 'auf Instagram' : p.gepostet.wie === 'dienst' ? 'über den Posting-Dienst' : '(von dir markiert)'} am {niceDate(p.gepostet.at, true)}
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
      {ueberDienst && (
        <div className="stu-row" role="group" aria-label="Kanäle">
          {UP_PLATTFORMEN.map((k) => (
            <button
              key={k}
              type="button"
              className="stu-chip"
              aria-pressed={gewaehlt.includes(k)}
              disabled={!verfuegbar(k)}
              title={!up?.konten?.[k] ? `${UP_NAME[k]} ist beim Posting-Dienst nicht verbunden` : tutorial && HOCHFORMAT.includes(k) ? 'Nur für Hochformat-Videos' : undefined}
              onClick={() => setKanaele(gewaehlt.includes(k) ? gewaehlt.filter((x) => x !== k) : [...gewaehlt, k])}
            >
              {k === 'youtube' && !tutorial ? 'YouTube Shorts' : UP_NAME[k]}
            </button>
          ))}
        </div>
      )}
      {(tutorial || gewaehlt.includes('youtube')) && (
        <div className="stu-yt">
          <input className="stu-feld" value={yt.titel} maxLength={100} placeholder="YouTube-Titel (Suchwort zuerst, höchstens 100 Zeichen)" aria-label="YouTube-Titel" onChange={(e) => setYt({ ...yt, titel: e.target.value })} onBlur={() => ytSpeichern(yt)} />
          <textarea className="stu-feld stu-gesamt" rows={tutorial ? 6 : 3} value={yt.beschreibung} maxLength={5000} placeholder="YouTube-Beschreibung mit Kapitelmarken (00:00 Einleitung …)" aria-label="YouTube-Beschreibung" onChange={(e) => setYt({ ...yt, beschreibung: e.target.value })} onBlur={() => ytSpeichern(yt)} />
          <input className="stu-feld" value={yt.tags.join(', ')} placeholder="Tags, mit Komma getrennt" aria-label="YouTube-Tags" onChange={(e) => setYt({ ...yt, tags: e.target.value.split(',').map((t) => t.trim()).filter(Boolean) })} onBlur={() => ytSpeichern(yt)} />
        </div>
      )}
      {(!tutorial || gewaehlt.some((k) => k !== 'youtube')) && (<>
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
      </>)}
      {meldung && <p className="stu-klein stu-meldung">{meldung}</p>}
      {p.video && !p.gepostet && (
        <div className="stu-row" role="group" aria-label="Selbst hochladen">
          <span className="muted stu-klein">Selbst hochladen und dort planen:</span>
          {(tutorial ? (['youtube'] as HochladenZiel[]) : (['tiktok', 'meta'] as HochladenZiel[])).map((z) => (
            <button
              key={z}
              type="button"
              className="btn"
              onClick={async () => {
                if (caption !== (p.caption ?? '')) onCaption(caption)
                const r = await window.bax.studioHochladen(p.id, z)
                setMeldung('fehler' in r ? r.fehler : `${r.seite} ist offen, die Datei im Finder markiert${r.kopiert ? ' und der Text in der Zwischenablage' : ''}. Datei reinziehen, Text einfügen, Zeit wählen, planen. Danach „Als gepostet markieren“.`)
              }}
            >
              <IconExternal size={14} aria-hidden="true" /> {HOCHLADEN[z].name}
            </button>
          ))}
        </div>
      )}
      {!p.video ? (
        <p className="muted stu-klein">Posten geht, sobald eine fertige Fassung da ist.</p>
      ) : !verbunden ? (
        <p className="muted stu-klein">Automatisch posten geht nur mit einem verbundenen Kanal (Verbindungen). Ohne ihn lädst du mit den Knöpfen oben selbst hoch.</p>
      ) : (
        <div className="stu-row">
          <button type="button" className="btn primary" disabled={laeuft || !bereit || !latte?.ok} onClick={() => void posten()}>
            <IconSend size={14} aria-hidden="true" /> Jetzt posten
          </button>
          <button type="button" className="btn" disabled={laeuft || !bereit || !latte?.ok || !slot} onClick={() => slot && void posten(slot.iso)}>
            <IconCalendar size={14} aria-hidden="true" /> {slot ? `Planen: ${slot.text}` : 'Planen'}
          </button>
          {latte && !latte.ok && (
            <button type="button" className="btn ghost" disabled={laeuft || !bereit} onClick={() => window.confirm('Das Video ist unter der Mindestlatte. Trotzdem posten?') && void posten(undefined, true)}>
              Trotzdem posten
            </button>
          )}
        </div>
      )}
      {meineUp.length > 0 && (
        <ul className="stu-posts">
          {meineUp.map((x) => (
            <li key={x.id}>
              <StatePill tone={POST_STATUS[x.status][0]} small>
                {POST_STATUS[x.status][1]}
              </StatePill>
              <span className="muted stu-klein num">{x.status === 'geplant' && x.geplantFuer ? niceDate(x.geplantFuer, true) : niceDate(x.at, true)}</span>
              {x.plattformen.map((k) => {
                const e = x.ergebnisse[k]
                return e?.url ? (
                  <a key={k} className="stu-klein" href={e.url} target="_blank" rel="noreferrer">
                    <IconExternal size={12} aria-hidden="true" /> {UP_NAME[k]}
                  </a>
                ) : (
                  <span key={k} className={`stu-klein ${e && !e.ok ? 'stu-warn' : 'muted'}`} title={e?.fehler}>
                    {UP_NAME[k]}
                    {e && !e.ok ? ': Fehler' : ''}
                  </span>
                )
              })}
              {x.schritt && x.status === 'laeuft' && <span className="muted stu-klein">{x.schritt}</span>}
              {x.fehler && <span className="stu-warn stu-klein">{x.fehler}</span>}
              {x.status === 'geplant' && (
                <button type="button" className="btn ghost" onClick={() => void window.bax.upAbbrechen(x.id).then(setUpPosts)}>
                  Abbrechen
                </button>
              )}
            </li>
          ))}
        </ul>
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
