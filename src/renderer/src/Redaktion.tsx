import { useCallback, useEffect, useMemo, useState } from 'react'
import { PARALLEL, serieStand, VORLAUF_TAGE, WOCHENTAG, type Folge, type FolgeStatus, type Serie } from '../../shared/redaktion'
import { POST_KANAELE, type PostKanal } from '../../shared/leitplanken'
import { VIDEOTYP_IDS, VIDEOTYPEN, type Videotyp } from '../../shared/videotypen'
import { StatePill, Switch, type PillTone } from './ui'
import { IconCalendar, IconCheck, IconCross, IconExternal, IconPlus, IconSend, IconSpark, IconTrash } from './icons'
import { HOCHLADEN, type HochladenZiel } from '../../shared/studio'
import './studio.css'

/*
 * REDAKTIONSPLAN: Serien mit Folgen. Du legst Themen an oder lässt Marketing vorschlagen und gibst sie frei; BaxOS
 * startet jede Folge 3 Tage vor ihrem Termin (höchstens 2 gleichzeitig), prüft die Mindestlatte und plant sie beim
 * Posting-Dienst ein. Logik in src/shared/redaktion.ts, Takt in src/main/redaktion.ts.
 */

const STATUS: Record<FolgeStatus, [PillTone, string]> = {
  idee: ['idle', 'Idee'],
  freigegeben: ['accent', 'freigegeben'],
  in_arbeit: ['live', 'in Arbeit'],
  bereit: ['wait', 'bereit zum Hochladen'],
  geplant: ['wait', 'eingeplant'],
  gepostet: ['ok', 'gepostet'],
  problem: ['error', 'braucht dich']
}
const KANAL: Record<PostKanal, string> = { tiktok: 'TikTok', instagram: 'Instagram', youtube: 'YouTube', facebook: 'Facebook' }
const termin = (iso?: string): string => (iso ? new Date(iso).toLocaleString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '–')
const heute = (): string => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function Redaktion({ onStudio }: { onStudio?: () => void }): React.JSX.Element {
  const [serien, setSerien] = useState<Serie[] | null>(null)
  const [wahl, setWahl] = useState<string | null>(null)
  const [neu, setNeu] = useState(false)
  const laden = useCallback(() => void window.bax.redaktion().then(setSerien), [])
  useEffect(() => {
    laden()
    return window.bax.onRedaktionChanged(laden)
  }, [laden])
  if (!serien) return <div className="stu-leer muted">Lädt</div>
  const s = serien.find((x) => x.id === wahl) ?? serien[0]
  return (
    <div className="stu">
      <nav className="stu-liste" aria-label="Serien">
        <button type="button" className="btn primary stu-neu" onClick={() => setNeu(true)}>
          <IconPlus size={14} aria-hidden="true" /> Neue Serie
        </button>
        {serien.map((x) => {
          const st = serieStand(x)
          return (
            <button key={x.id} type="button" className="stu-prod" aria-current={!neu && x.id === s?.id} onClick={() => (setWahl(x.id), setNeu(false))}>
              <span className="stu-serie-ico" aria-hidden="true">
                <IconCalendar size={12} />
              </span>
              <span className="stu-prod-main">
                <span className="stu-prod-titel">{x.name}</span>
                <span className="stu-prod-meta muted">
                  {x.folgen.length} Folgen · {st.gepostet} gepostet · {st.geplant} eingeplant
                </span>
              </span>
              {st.probleme > 0 ? (
                <StatePill tone="error" small>
                  {st.probleme} braucht dich
                </StatePill>
              ) : (
                <StatePill tone={x.status === 'aktiv' ? 'live' : 'idle'} small>
                  {x.status === 'aktiv' ? 'aktiv' : 'pausiert'}
                </StatePill>
              )}
            </button>
          )
        })}
      </nav>
      <div className="stu-main">
        {!neu && <JetztHochladen serien={serien} />}
      {neu || !s ? <SerieForm onFertig={(id) => (setNeu(false), id && setWahl(id), laden())} onAbbrechen={serien.length ? () => setNeu(false) : undefined} /> : <SerieAnsicht key={s.id} s={s} onStudio={onStudio} />}
      </div>
    </div>
  )
}

/** Knöpfe zum Selbst-Hochladen: Text kopieren, Datei zeigen, Upload-Seite öffnen, danach als gepostet markieren. */
function HochladenKnoepfe({ produktion, format, onMeldung }: { produktion: string; format: Serie['format']; onMeldung: (t: string) => void }): React.JSX.Element {
  const ziele: HochladenZiel[] = format === 'tutorial' ? ['youtube'] : ['tiktok', 'meta']
  return (
    <>
      {ziele.map((z) => (
        <button
          key={z}
          type="button"
          className="btn"
          onClick={() =>
            void window.bax.studioHochladen(produktion, z).then((r) => onMeldung('fehler' in r ? r.fehler : `${r.seite} ist offen, die Datei im Finder markiert${r.kopiert ? ' und der Text kopiert' : ''}. Hochladen, Termin wählen, planen.`))
          }
        >
          <IconExternal size={14} aria-hidden="true" /> {HOCHLADEN[z].name.split(' ')[0]}
        </button>
      ))}
      <button type="button" className="btn ghost" onClick={() => void window.bax.studioGepostet(produktion, true).then(() => onMeldung('Als gepostet markiert.'))}>
        <IconCheck size={14} aria-hidden="true" /> Gepostet
      </button>
    </>
  )
}

/** Sammelansicht: alle Folgen, die bereit zum Hochladen sind, nach Termin. */
function JetztHochladen({ serien }: { serien: Serie[] }): React.JSX.Element | null {
  const [meldung, setMeldung] = useState('')
  const liste = serien
    .flatMap((s) => s.folgen.filter((f) => f.status === 'bereit' && f.produktion).map((f) => ({ s, f })))
    .sort((a, b) => (a.f.termin ?? '').localeCompare(b.f.termin ?? ''))
  if (!liste.length) return null
  return (
    <section className="stu-card stu-hochladen" aria-label="Jetzt hochladen">
      <div className="stu-h">
        <h3>Jetzt hochladen</h3>
        <span className="muted stu-klein">{liste.length} fertige Videos. TikTok plant bis 10 Tage voraus.</span>
      </div>
      {meldung && <p className="stu-klein stu-meldung">{meldung}</p>}
      <ol className="stu-folgen">
        {liste.map(({ s, f }) => (
          <li key={f.id} className="stu-folge bereit">
            <span className="stu-folge-nr num">{String(f.nr).padStart(2, '0')}</span>
            <span className="stu-folge-main">
              <span className="stu-folge-thema">{f.thema}</span>
              <span className="muted stu-klein">{s.name}</span>
            </span>
            <span className="stu-folge-termin num">{termin(f.termin)}</span>
            <span />
            <span className="stu-row stu-folge-aktion">
              <HochladenKnoepfe produktion={f.produktion!} format={s.format} onMeldung={setMeldung} />
            </span>
          </li>
        ))}
      </ol>
    </section>
  )
}

function SerieForm({ s, onFertig, onAbbrechen }: { s?: Serie; onFertig: (id?: string) => void; onAbbrechen?: () => void }): React.JSX.Element {
  const [name, setName] = useState(s?.name ?? '')
  const [ziel, setZiel] = useState(s?.ziel ?? '')
  const [format, setFormat] = useState<Serie['format']>(s?.format ?? 'reel')
  const [videotyp, setVideotyp] = useState<Videotyp | ''>(s?.videotyp ?? '')
  const [kanaele, setKanaele] = useState<PostKanal[]>(s?.kanaele ?? ['tiktok', 'instagram'])
  const [tage, setTage] = useState<number[]>(s?.tage ?? [1, 3, 5])
  const [zeit, setZeit] = useState(s?.zeit ?? '18:00')
  const [start, setStart] = useState(s?.start ?? heute())
  const [fehler, setFehler] = useState('')
  const speichern = async (): Promise<void> => {
    const e = { name, ziel, format, videotyp: format === 'reel' ? videotyp : '', kanaele: format === 'tutorial' ? (['youtube'] as PostKanal[]) : kanaele, tage, zeit, start }
    const r = s ? await window.bax.serieAendern(s.id, e) : await window.bax.serieAnlegen(e)
    if ('fehler' in r) setFehler(r.fehler)
    else onFertig(r.id)
  }
  return (
    <section className="stu-card stu-serie-form" aria-label={s ? 'Serie ändern' : 'Neue Serie'}>
      <h3>{s ? 'Serie ändern' : 'Neue Serie'}</h3>
      <label className="stu-feld-label">
        Name
        <input className="stu-feld" value={name} placeholder="Etwa: Adventskalender 2027 oder Vermieter-Tipps" onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="stu-feld-label">
        Worum geht es? (Zielgruppe, Ton, Stil)
        <textarea className="stu-feld stu-gesamt" rows={3} value={ziel} placeholder="Etwa: Private Vermieter, locker und kurz, Pixel-Look aus dem Adventskalender" onChange={(e) => setZiel(e.target.value)} />
      </label>
      <div className="stu-row" role="radiogroup" aria-label="Format">
        {(['reel', 'tutorial'] as const).map((f) => (
          <button key={f} type="button" role="radio" className="stu-chip" aria-checked={format === f} aria-pressed={format === f} onClick={() => setFormat(f)}>
            {f === 'reel' ? 'Reels (9:16)' : 'Tutorials für YouTube (16:9)'}
          </button>
        ))}
      </div>
      {format === 'reel' && (
        <div className="stu-row" role="radiogroup" aria-label="Videotyp">
          <span className="muted stu-klein">Videotyp:</span>
          {(['', ...VIDEOTYP_IDS] as const).map((t) => (
            <button key={t || 'frei'} type="button" role="radio" className="stu-chip" aria-checked={videotyp === t} aria-pressed={videotyp === t} title={t ? VIDEOTYPEN[t].wofuer : undefined} onClick={() => setVideotyp(t)}>
              {t ? VIDEOTYPEN[t].name : 'Marketing wählt'}
            </button>
          ))}
        </div>
      )}
      {format === 'reel' && (
        <div className="stu-row" role="group" aria-label="Kanäle">
          <span className="muted stu-klein">Posten auf:</span>
          {POST_KANAELE.map((k) => (
            <button key={k} type="button" className="stu-chip" aria-pressed={kanaele.includes(k)} onClick={() => setKanaele(kanaele.includes(k) ? kanaele.filter((x) => x !== k) : [...kanaele, k])}>
              {k === 'youtube' ? 'YouTube Shorts' : KANAL[k]}
            </button>
          ))}
        </div>
      )}
      <div className="stu-row" role="group" aria-label="Wochentage">
        <span className="muted stu-klein">Wann:</span>
        {[1, 2, 3, 4, 5, 6, 0].map((t) => (
          <button key={t} type="button" className="stu-chip" aria-pressed={tage.includes(t)} onClick={() => setTage(tage.includes(t) ? tage.filter((x) => x !== t) : [...tage, t])}>
            {WOCHENTAG[t]}
          </button>
        ))}
        <input className="stu-feld num" type="time" value={zeit} aria-label="Uhrzeit" onChange={(e) => setZeit(e.target.value)} />
        <span className="muted stu-klein">ab</span>
        <input className="stu-feld num" type="date" value={start} aria-label="Startdatum" onChange={(e) => setStart(e.target.value)} />
      </div>
      <p className="muted stu-klein">
        Jede Folge startet {VORLAUF_TAGE} Tage vor ihrem Termin, höchstens {PARALLEL} gleichzeitig. Über der Mindestlatte plant BaxOS sie beim Posting-Dienst ein, darunter meldet sie sich bei dir.
      </p>
      {fehler && <p className="stu-warn stu-klein">{fehler}</p>}
      <div className="stu-row">
        <button type="button" className="btn primary" onClick={() => void speichern()}>
          <IconCheck size={14} aria-hidden="true" /> {s ? 'Speichern' : 'Serie anlegen'}
        </button>
        {onAbbrechen && (
          <button type="button" className="btn ghost" onClick={onAbbrechen}>
            Abbrechen
          </button>
        )}
      </div>
    </section>
  )
}

function SerieAnsicht({ s, onStudio }: { s: Serie; onStudio?: () => void }): React.JSX.Element {
  const [bearbeiten, setBearbeiten] = useState(false)
  const [thema, setThema] = useState('')
  const [anzahl, setAnzahl] = useState(10)
  const [meldung, setMeldung] = useState('')
  const st = serieStand(s)
  const folgen = useMemo(() => [...s.folgen].sort((a, b) => (a.termin && b.termin ? a.termin.localeCompare(b.termin) : a.termin ? -1 : b.termin ? 1 : a.nr - b.nr)), [s.folgen])
  const antwort = (r: Serie | { fehler: string }): void => setMeldung('fehler' in r ? r.fehler : '')
  if (bearbeiten) return <SerieForm s={s} onFertig={() => setBearbeiten(false)} onAbbrechen={() => setBearbeiten(false)} />
  return (
    <section className="stu-main" aria-label={s.name}>
      <header className="stu-kopf">
        <div className="stu-kopf-titel">
          <h2>{s.name}</h2>
          <div className="stu-teams">
            <span className="stu-team">{s.format === 'tutorial' ? 'Tutorials · YouTube' : `Reels · ${s.videotyp ? `${VIDEOTYPEN[s.videotyp].name} · ` : ''}${s.kanaele.map((k) => KANAL[k]).join(', ')}`}</span>
            <span className="stu-team num">
              <IconCalendar size={12} aria-hidden="true" /> {s.tage.map((t) => WOCHENTAG[t]).join(', ')} um {s.zeit}
            </span>
            <span className="muted stu-klein">
              {st.ideen} Ideen · {st.offen} freigegeben · {st.laufend} in Arbeit · {st.bereit} bereit · {st.geplant} eingeplant · {st.gepostet} gepostet
            </span>
          </div>
        </div>
        <div className="stu-kopf-aktion">
          <Switch checked={s.status === 'aktiv'} onChange={(v) => void window.bax.serieAendern(s.id, { status: v ? 'aktiv' : 'pausiert' })}>
            {s.status === 'aktiv' ? 'Aktiv' : 'Pausiert'}
          </Switch>
          <button type="button" className="btn" onClick={() => setBearbeiten(true)}>
            Ändern
          </button>
          <button type="button" className="btn ghost" aria-label="Serie löschen" onClick={() => window.confirm(`Serie „${s.name}“ löschen? Laufende Videos und geplante Posts bleiben.`) && void window.bax.serieEntfernen(s.id)}>
            <IconTrash size={14} aria-hidden="true" />
          </button>
        </div>
      </header>

      <section className="stu-card" aria-label="Themen">
        <div className="stu-h">
          <h3>Themen</h3>
          <div className="stu-row">
            <input className="stu-feld num stu-anzahl" type="number" min={1} max={30} value={anzahl} aria-label="Anzahl Vorschläge" onChange={(e) => setAnzahl(Math.min(30, Math.max(1, Number(e.target.value) || 1)))} />
            <button type="button" className="btn" onClick={() => void window.bax.themenVorschlagen(s.id, anzahl).then((r) => setMeldung('fehler' in r ? r.fehler : `Marketing schlägt ${anzahl} Themen vor. Sie erscheinen hier als Ideen zum Freigeben.`))}>
              <IconSpark size={14} aria-hidden="true" /> Marketing schlägt vor
            </button>
            {st.ideen > 0 && (
              <button type="button" className="btn primary" onClick={() => void window.bax.alleFreigeben(s.id).then(antwort)}>
                <IconCheck size={14} aria-hidden="true" /> Alle {st.ideen} Ideen freigeben
              </button>
            )}
          </div>
        </div>
        <div className="stu-row">
          <input
            className="stu-feld stu-wunsch-feld"
            value={thema}
            placeholder="Eigenes Thema, etwa: Kaution zurückfordern in 3 Schritten"
            aria-label="Neues Thema"
            onChange={(e) => setThema(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && thema.trim() && void window.bax.folgeHinzu(s.id, thema.trim()).then((r) => (antwort(r), setThema('')))}
          />
          <button type="button" className="btn" disabled={!thema.trim()} onClick={() => void window.bax.folgeHinzu(s.id, thema.trim()).then((r) => (antwort(r), setThema('')))}>
            <IconPlus size={14} aria-hidden="true" /> Hinzufügen
          </button>
        </div>
        {meldung && <p className="stu-klein stu-meldung">{meldung}</p>}
        {folgen.length === 0 ? (
          <p className="muted stu-klein">Noch keine Folgen. Schreib eigene Themen oder lass Marketing welche vorschlagen. Deine Themen sind gleich freigegeben, Vorschläge gibst du frei.</p>
        ) : (
          <ol className="stu-folgen">
            {folgen.map((f) => (
              <FolgeZeile key={f.id} s={s} f={f} onStudio={onStudio} onAntwort={antwort} />
            ))}
          </ol>
        )}
      </section>
    </section>
  )
}

function FolgeZeile({ s, f, onStudio, onAntwort }: { s: Serie; f: Folge; onStudio?: () => void; onAntwort: (r: Serie | { fehler: string }) => void }): React.JSX.Element {
  const vor = f.status === 'idee' || f.status === 'freigegeben'
  return (
    <li className={`stu-folge ${f.status}`}>
      <span className="stu-folge-nr num">{String(f.nr).padStart(2, '0')}</span>
      <span className="stu-folge-main">
        <span className="stu-folge-thema">{f.thema}</span>
        <span className="muted stu-klein">
          {f.von === 'marketing' ? 'Vorschlag von Marketing' : 'von dir'}
          {f.notiz ? ` · ${f.notiz}` : ''}
        </span>
        {f.hinweis && <span className={`stu-klein ${f.status === 'problem' ? 'stu-warn' : 'muted'}`}>{f.hinweis}</span>}
      </span>
      <span className="stu-folge-termin num">{termin(f.termin)}</span>
      <StatePill tone={STATUS[f.status][0]} small>
        {STATUS[f.status][1]}
      </StatePill>
      <span className="stu-row stu-folge-aktion">
        {f.status === 'idee' && (
          <button type="button" className="btn" onClick={() => void window.bax.folgeAendern(s.id, f.id, { freigegeben: true }).then(onAntwort)}>
            <IconCheck size={14} aria-hidden="true" /> Freigeben
          </button>
        )}
        {f.status === 'bereit' && f.produktion && <HochladenKnoepfe produktion={f.produktion} format={s.format} onMeldung={(t) => onAntwort({ fehler: t })} />}
        {(f.status === 'in_arbeit' || f.status === 'problem' || f.status === 'geplant') && onStudio && f.chatId && (
          <button type="button" className="btn ghost" onClick={onStudio}>
            <IconSend size={14} aria-hidden="true" /> Im Studio
          </button>
        )}
        {f.status === 'problem' && !f.postId && (
          <button type="button" className="btn ghost" onClick={() => void window.bax.folgeAendern(s.id, f.id, { verschieben: true }).then(onAntwort)}>
            Verschieben
          </button>
        )}
        {vor && (
          <button type="button" className="icon-btn" aria-label={`Folge ${f.nr} entfernen`} onClick={() => void window.bax.folgeEntfernen(s.id, f.id).then(onAntwort)}>
            <IconCross size={14} />
          </button>
        )}
      </span>
    </li>
  )
}
