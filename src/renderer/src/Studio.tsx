import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { TeamId } from '../../shared/types'
import {
  aenderungenText,
  aufSchlag,
  renderAnteil,
  STUDIO_SCHRITTE,
  zeitText,
  type StudioAenderung,
  type StudioClip,
  type StudioEinstellungen,
  type StudioProduktion,
  type StudioSpuren,
  type StudioSpurId,
  SPUR_NAME,
  videosGruppieren
} from '../../shared/studio'
import { Posten } from './StudioPosten'
import { asset } from './boardMedia'
import { niceDate, ProgressBar, Select, StatePill, Switch, TeamTile, teamColor, teamName, type PillTone } from './ui'
import { IconCheck, IconCircleDashed, IconCross, IconExternal, IconFilm, IconNote, IconPlus, IconSend, IconStop, IconTrash, IconWarning } from './icons'
import './studio.css'

/*
 * STUDIO: Live-Sicht auf die Video-Produktion der Teams. Links die Produktionen, daneben Schritte, Bühne und Verlauf,
 * darunter 3D-Clips, Timeline mit Spuren und Render, rechts die Kritik und deine Änderungen. Farben nur aus tokens.css,
 * Teams in ihrer Teamfarbe. Daten aus src/main/studio.ts, Logik in src/shared/studio.ts.
 */

const STATUS: Record<StudioProduktion['status'], [PillTone, string]> = { laeuft: ['live', 'läuft'], wartet: ['wait', 'wartet auf dich'], fertig: ['ok', 'fertig'], fehler: ['error', 'Fehler'] }
const bogenUrl = (id: string, datei: string): string => `bax-asset://a/studio/${id}/${datei}`
const uhr = (iso: string): string => new Date(iso).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', second: '2-digit' })

export interface StudioAktionen {
  onClipFreigabe: (id: string, karte: string, ok: boolean, grund?: string) => void
  onAnhalten: (id: string) => void
  onSenden: (id: string, text: string) => Promise<string | null>
  onEntfernen: (id: string) => void
  onEinstellungen: (patch: Partial<StudioEinstellungen>) => void
  onOpenCard: (id: string) => void
  onNeu: (text: string, format: 'reel' | 'tutorial') => Promise<string | null>
  onCaption: (id: string, text: string) => void
}

/** Studio mit Daten aus dem Main-Prozess. */
export function Studio({ onOpenCard }: { onOpenCard: (id: string) => void }): React.JSX.Element {
  const [liste, setListe] = useState<StudioProduktion[] | null>(null)
  const [einst, setEinst] = useState<StudioEinstellungen>({ clipFreigabe: false })
  const laden = useCallback(() => void window.bax.studioListe().then(setListe), [])
  useEffect(() => {
    laden()
    void window.bax.studioEinstellungen().then(setEinst)
    return window.bax.onStudioChanged(laden)
  }, [laden])
  const aktionen: StudioAktionen = {
    onClipFreigabe: (id, karte, ok, grund) => void window.bax.studioClipFreigabe(id, karte, ok, grund).then(laden),
    onAnhalten: (id) => void window.bax.studioAnhalten(id).then(laden),
    onSenden: async (id, text) => {
      const r = await window.bax.studioSenden(id, text)
      return 'fehler' in r ? r.fehler : null
    },
    onEntfernen: (id) => void window.bax.studioEntfernen(id).then(laden),
    onEinstellungen: (patch) => void window.bax.setStudioEinstellungen(patch).then(setEinst),
    onOpenCard,
    onNeu: async (text, format) => {
      const r = await window.bax.studioNeu(text, format)
      return 'fehler' in r ? r.fehler : null
    },
    onCaption: (id, text) => void window.bax.studioCaption(id, text)
  }
  return <StudioAnsicht liste={liste} einst={einst} {...aktionen} />
}

/** Reine Ansicht (auch für Vorschau und Tests mit Beispieldaten). */
export function StudioAnsicht({ liste, einst, ...a }: { liste: StudioProduktion[] | null; einst: StudioEinstellungen; startId?: string } & StudioAktionen): React.JSX.Element {
  const [wahl, setWahl] = useState<string | null>(null)
  // FASSUNGEN: je Video die gewählte Fassung; ohne Wahl die neueste.
  const [fassungWahl, setFassungWahl] = useState<Record<string, string>>({})
  const videos = useMemo(() => videosGruppieren(liste ?? []), [liste])
  const v = videos.find((x) => x.id === wahl) ?? videos[0]
  const p = v ? (v.fassungen.find((f) => f.id === fassungWahl[v.id]) ?? v.aktuell) : undefined
  if (!liste) return <div className="stu-leer muted">Lädt</div>
  if (!p)
    return (
      <div className="stu-leer">
        <IconFilm size={28} aria-hidden="true" />
        <h2>Noch keine Produktion</h2>
        <p className="muted">Beschreib dein erstes Video. Marketing schreibt den Brief, Content baut, und du siehst hier jeden Schritt live.</p>
        <NeuesVideo onNeu={a.onNeu} offen />
      </div>
    )
  return (
    <div className="stu">
      <nav className="stu-liste" aria-label="Produktionen">
        <NeuesVideo onNeu={a.onNeu} />
        {videos.map((x) => (
          <button key={x.id} type="button" className="stu-prod" aria-current={x.id === v!.id} onClick={() => setWahl(x.id)}>
            <TeamTile team={x.fassungen[0].team} size="s" />
            <span className="stu-prod-main">
              <span className="stu-prod-titel">{x.fassungen[0].titel}</span>
              <span className="stu-prod-meta muted">
                {x.fassungen.length > 1 ? `${x.fassungen.length} Fassungen · ` : ''}
                {fertigeSchritte(x.aktuell)} von {x.aktuell.schritte.length} · {niceDate(x.geaendert, true)}
              </span>
            </span>
            {x.fassungen.some((f) => f.gepostet) && x.status === 'fertig' ? (
              <StatePill tone="accent" small>
                gepostet
              </StatePill>
            ) : (
              <StatePill tone={STATUS[x.status][0]} small>
                {STATUS[x.status][1]}
              </StatePill>
            )}
          </button>
        ))}
      </nav>
      <Produktion
        key={p.id}
        p={p}
        einst={einst}
        fassungen={v!.fassungen}
        onFassung={(id) => setFassungWahl((m) => ({ ...m, [v!.id]: id }))}
        onVideoEntfernen={() => {
          if (window.confirm(v!.fassungen.length > 1 ? `Das Video mit ${v!.fassungen.length} Fassungen aus dem Studio nehmen? Die Videos im Board bleiben.` : 'Das Video aus dem Studio nehmen? Das Video im Board bleibt.')) v!.fassungen.forEach((f) => a.onEntfernen(f.id))
        }}
        {...a}
      />
    </div>
  )
}

function NeuesVideo({ onNeu, offen = false }: { onNeu: (text: string, format: 'reel' | 'tutorial') => Promise<string | null>; offen?: boolean }): React.JSX.Element {
  const [auf, setAuf] = useState(offen)
  const [format, setFormat] = useState<'reel' | 'tutorial'>('reel')
  const [text, setText] = useState('')
  const [meldung, setMeldung] = useState('')
  const [laeuft, setLaeuft] = useState(false)
  if (!auf)
    return (
      <button type="button" className="btn primary stu-neu" onClick={() => setAuf(true)}>
        <IconPlus size={14} aria-hidden="true" /> Neues Video
      </button>
    )
  return (
    <div className="stu-neu-feld">
      <div className="stu-row" role="radiogroup" aria-label="Format">
        <button type="button" role="radio" className="stu-chip" aria-checked={format === 'reel'} aria-pressed={format === 'reel'} onClick={() => setFormat('reel')}>
          Reel (9:16)
        </button>
        <button type="button" role="radio" className="stu-chip" aria-checked={format === 'tutorial'} aria-pressed={format === 'tutorial'} onClick={() => setFormat('tutorial')}>
          Tutorial für YouTube (16:9)
        </button>
      </div>
      <textarea className="stu-feld stu-gesamt" rows={4} autoFocus value={text} placeholder={format === 'tutorial' ? 'Was sollen die Nutzer danach können? Etwa: Nebenkostenabrechnung in ImmoMVP erstellen' : 'Worum geht es? Thema, Zielgruppe, Länge, Stil, was es zeigen soll'} aria-label="Neues Video beschreiben" onChange={(e) => setText(e.target.value)} />
      {meldung && <p className="stu-klein stu-meldung">{meldung}</p>}
      <div className="stu-row">
        <button
          type="button"
          className="btn primary"
          disabled={text.trim().length < 5 || laeuft}
          onClick={async () => {
            setLaeuft(true)
            const f = await onNeu(text.trim(), format)
            setLaeuft(false)
            if (f) setMeldung(f)
            else {
              setText('')
              setMeldung('Marketing schreibt den Brief. Die Produktion erscheint hier, sobald das Team loslegt.')
            }
          }}
        >
          <IconSend size={14} aria-hidden="true" /> An Marketing
        </button>
        {!offen && (
          <button type="button" className="btn ghost" onClick={() => (setAuf(false), setMeldung(''))}>
            Abbrechen
          </button>
        )}
      </div>
    </div>
  )
}

const fertigeSchritte = (p: StudioProduktion): number => p.schritte.filter((s) => s.status === 'fertig').length

function Produktion({ p, einst, fassungen, onFassung, onVideoEntfernen, ...a }: { p: StudioProduktion; einst: StudioEinstellungen; fassungen: StudioProduktion[]; onFassung: (id: string) => void; onVideoEntfernen: () => void } & StudioAktionen): React.JSX.Element {
  const [zeit, setZeit] = useState(0)
  const [aend, setAend] = useState<StudioAenderung[]>([])
  const [meldung, setMeldung] = useState('')
  const [gesamt, setGesamt] = useState('')
  const videoRef = useRef<HTMLVideoElement>(null)
  const teams = [...new Set([p.team, ...p.aufgaben.map((x) => x.team)])]
  const laeuft = p.aufgaben.some((x) => x.aktiv)
  const springe = (t: number): void => {
    setZeit(t)
    if (videoRef.current) videoRef.current.currentTime = t
  }
  const alle: StudioAenderung[] = [...aend, ...(gesamt.trim() ? [{ art: 'gesamt' as const, text: gesamt.trim() }] : [])]
  const senden = async (): Promise<void> => {
    const f = await a.onSenden(p.id, aenderungenText(alle))
    if (f) setMeldung(f)
    else {
      setAend([])
      setGesamt('')
      setMeldung(p.video ? 'Als „Verbessern“ an das Team geschickt. Der Kritiker prüft jede Änderung.' : 'An den laufenden Chat geschickt.')
    }
  }
  return (
    <section className="stu-main" aria-label={p.titel}>
      <header className="stu-kopf">
        <div className="stu-kopf-titel">
          <h2>{fassungen[0].titel}</h2>
          <div className="stu-teams">
            {teams.map((t) => (
              <span key={t} className="stu-team" style={{ '--tc': teamColor(t) } as React.CSSProperties}>
                <span className="stu-dot" aria-hidden="true" />
                {teamName(t)}
                {p.aufgaben.some((x) => x.team === t && x.aktiv) && <span className="stu-live">arbeitet</span>}
              </span>
            ))}
            <StatePill tone={STATUS[p.status][0]} small>
              {STATUS[p.status][1]}
            </StatePill>
          </div>
        </div>
        <div className="stu-kopf-aktion">
          {fassungen.length > 1 && (
            <Select
              compact
              label="Fassung"
              value={p.id}
              options={[...fassungen].reverse().map((f) => ({ value: f.id, label: `Fassung ${f.fassung ?? 1}`, hint: `${STATUS[f.status][1]} · ${niceDate(f.geaendert, true)}` }))}
              onChange={onFassung}
            />
          )}
          <Switch checked={einst.clipFreigabe} onChange={(v) => a.onEinstellungen({ clipFreigabe: v })} label="3D-Clips vor dem Einbau freigeben">
            3D-Clips freigeben
          </Switch>
          {p.video && (
            <button type="button" className="btn" onClick={() => a.onOpenCard(p.video!.karte)}>
              <IconExternal size={14} aria-hidden="true" /> Im Board
            </button>
          )}
          {laeuft ? (
            <button type="button" className="btn" onClick={() => a.onAnhalten(p.id)}>
              <IconStop size={14} aria-hidden="true" /> Anhalten
            </button>
          ) : (
            <button type="button" className="btn ghost" aria-label="Video aus dem Studio nehmen" onClick={onVideoEntfernen}>
              <IconTrash size={14} aria-hidden="true" />
            </button>
          )}
        </div>
      </header>

      <div className="stu-oben">
        <Schritte p={p} />
        <Buehne p={p} videoRef={videoRef} onZeit={setZeit} />
        <Verlauf p={p} />
      </div>

      {p.clips.length > 0 && <Clips p={p} einst={einst} onFreigabe={a.onClipFreigabe} onAenderung={(x) => setAend((l) => [...l, x])} />}

      <Timeline spuren={p.spuren} zeit={zeit} onZeit={springe} aend={aend} onAenderung={(x) => setAend((l) => [...l, x])} />
      <Render p={p} />

      <div className="stu-unten">
        <div className="stu-spalte">
          <Kritik p={p} onZeit={springe} letzte={Math.max(...fassungen.map((f) => f.fassung ?? 1))} />
          <Posten p={p} onCaption={(t) => a.onCaption(p.id, t)} onNachbessern={(t) => a.onSenden(p.id, t)} />
        </div>
        <section className="stu-card" aria-label="Deine Änderungen">
          <div className="stu-h">
            <h3>Deine Änderungen</h3>
            <span className="muted stu-klein">{p.video ? 'gehen als „Verbessern“ an das Team' : 'gehen in den laufenden Chat'}</span>
          </div>
          <textarea
            className="stu-feld stu-gesamt"
            value={gesamt}
            rows={3}
            placeholder="Was soll am ganzen Video besser werden? Etwa: mehr Action, eine zweite Figur, schnellere Schnitte"
            aria-label="Wunsch für das ganze Video"
            onChange={(e) => setGesamt(e.target.value)}
          />
          {aend.length === 0 ? (
            <p className="muted stu-klein">Dazu kannst du in der Timeline jedes Element anklicken und einen Wunsch dazu schreiben, das Ende einer Szene ziehen oder doppelt auf die Zeitleiste klicken für eine Notiz.</p>
          ) : (
            <ul className="stu-aend">
              {aenderungenText(aend)
                .split('\n')
                .map((z, i) => (
                  <li key={i}>
                    <span>{z}</span>
                    <button type="button" className="icon-btn" aria-label="Änderung entfernen" onClick={() => setAend((l) => l.filter((_, j) => j !== i))}>
                      <IconCross size={14} />
                    </button>
                  </li>
                ))}
            </ul>
          )}
          {meldung && <p className="stu-klein stu-meldung">{meldung}</p>}
          <div className="stu-row">
            <button type="button" className="btn primary" disabled={!alle.length || (!p.video && !laeuft)} onClick={() => void senden()}>
              <IconSend size={14} aria-hidden="true" /> An das Team schicken
            </button>
            {!p.video && !laeuft && alle.length > 0 && <span className="muted stu-klein">Es gibt noch kein fertiges Video und keinen laufenden Chat.</span>}
          </div>
        </section>
      </div>
    </section>
  )
}

function Schritte({ p }: { p: StudioProduktion }): React.JSX.Element {
  return (
    <section className="stu-card stu-schritte" aria-label="Arbeitsschritte">
      <h3>Pipeline</h3>
      <ol>
        {STUDIO_SCHRITTE.map((def) => {
          const s = p.schritte.find((x) => x.id === def.id)!
          const ausgelassen = s.status === 'offen' && (p.status === 'fertig' || p.status === 'fehler')
          const uebernommen = s.status === 'offen' && !!p.vorgaenger && ((def.id === 'stimme' || def.id === 'timing') ? !!p.spuren?.stimme.length : def.id === 'musik' ? !!p.spuren?.musik.length : def.id === 'dreiD' ? p.clips.length > 0 : false)
          return (
            <li key={def.id} className={`stu-schritt ${s.status}${ausgelassen ? ' aus' : ''}`} style={s.team ? ({ '--tc': teamColor(s.team) } as React.CSSProperties) : undefined}>
              <span className="stu-schritt-ico" aria-hidden="true">
                {s.status === 'fertig' ? <IconCheck size={14} /> : s.status === 'fehler' ? <IconWarning size={14} /> : s.status === 'laeuft' ? <span className="stu-puls" /> : <IconCircleDashed size={14} />}
              </span>
              <span className="stu-schritt-main">
                <span className="stu-schritt-label">{def.label}</span>
                <span className="stu-schritt-text muted">{uebernommen ? 'aus der Fassung davor übernommen' : ausgelassen ? 'nicht gebraucht' : s.text ? s.text : s.status === 'offen' ? 'wartet' : ''}</span>
              </span>
              {s.team && <span className="stu-schritt-team">{teamName(s.team)}</span>}
            </li>
          )
        })}
      </ol>
    </section>
  )
}

function Buehne({ p, videoRef, onZeit }: { p: StudioProduktion; videoRef: React.RefObject<HTMLVideoElement | null>; onZeit: (t: number) => void }): React.JSX.Element {
  const [bogen, setBogen] = useState(0)
  const clip = p.wartetAuf ? p.clips.find((c) => c.karte === p.wartetAuf!.karte) : undefined
  return (
    <section className="stu-card stu-buehne" aria-label="Bühne">
      <div className="stu-h">
        <h3>{p.video ? 'Fertige Fassung' : clip ? '3D-Clip zur Freigabe' : p.boegen.length ? 'Kontaktbogen' : 'Bühne'}</h3>
        {!p.video && p.boegen.length > 1 && (
          <div className="stu-row">
            {p.boegen.map((b, i) => (
              <button key={b} type="button" className="stu-chip" aria-pressed={i === bogen} onClick={() => setBogen(i)}>
                {/hook/.test(b) ? 'Hook' : `Blatt ${i}`}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="stu-screen">
        {p.video?.asset ? (
          <video ref={videoRef} src={asset(p.video.asset)} controls onTimeUpdate={(e) => onZeit(e.currentTarget.currentTime)} />
        ) : clip?.asset ? (
          <video src={asset(clip.asset)} controls loop autoPlay muted className="stu-alpha" />
        ) : p.boegen.length ? (
          <img src={bogenUrl(p.id, p.boegen[Math.min(bogen, p.boegen.length - 1)])} alt="Kontaktbogen des Videos" />
        ) : (
          <div className="stu-screen-leer muted">
            <IconFilm size={22} aria-hidden="true" />
            <span>{p.render && p.render.phase !== 'fertig' ? 'Wird gerendert' : 'Noch kein Bild'}</span>
          </div>
        )}
      </div>
    </section>
  )
}

function Verlauf({ p }: { p: StudioProduktion }): React.JSX.Element {
  const liste = [...p.ereignisse].reverse().slice(0, 120)
  return (
    <section className="stu-card stu-verlauf" aria-label="Was die Teams tun">
      <div className="stu-h">
        <h3>Live</h3>
        <span className="muted stu-klein num">{p.ereignisse.length} Schritte</span>
      </div>
      <ol>
        {liste.map((e, i) => (
          <li key={`${e.at}-${i}`} className={`stu-ev ${e.art}`} style={{ '--tc': teamColor(e.team) } as React.CSSProperties}>
            <span className="stu-dot" aria-hidden="true" />
            <span className="stu-ev-text">
              <span className="stu-ev-team">{teamName(e.team)}</span> {e.text}
              {e.anzahl && e.anzahl > 1 ? <span className="muted num"> ×{e.anzahl}</span> : null}
            </span>
            <time className="muted num" dateTime={e.at}>
              {uhr(e.at)}
            </time>
          </li>
        ))}
      </ol>
    </section>
  )
}

function Clips({ p, einst, onFreigabe, onAenderung }: { p: StudioProduktion; einst: StudioEinstellungen; onFreigabe: StudioAktionen['onClipFreigabe']; onAenderung: (a: StudioAenderung) => void }): React.JSX.Element {
  return (
    <section className="stu-card" aria-label="3D-Clips">
      <div className="stu-h">
        <h3>3D-Clips</h3>
        <span className="muted stu-klein">{einst.clipFreigabe ? 'Content baut einen Clip erst nach deiner Freigabe ein' : 'Freigabe aus: Content baut Clips direkt ein'}</span>
      </div>
      <div className="stu-clips">
        {p.clips.map((c) => (
          <ClipKarte key={c.karte} c={c} wartet={p.wartetAuf?.karte === c.karte} onFreigabe={(ok, grund) => onFreigabe(p.id, c.karte, ok, grund)} onAenderung={onAenderung} />
        ))}
      </div>
    </section>
  )
}

function ClipKarte({ c, wartet, onFreigabe, onAenderung }: { c: StudioClip; wartet: boolean; onFreigabe: (ok: boolean, grund?: string) => void; onAenderung: (a: StudioAenderung) => void }): React.JSX.Element {
  const [grund, setGrund] = useState('')
  return (
    <article className={`stu-clip${wartet ? ' wartet' : ''}`}>
      <div className="stu-clip-bild stu-alpha">{c.poster ? <img src={asset(c.poster)} alt="" /> : <IconFilm size={20} aria-hidden="true" />}</div>
      <div className="stu-clip-main">
        <strong>{c.titel}</strong>
        <span className="muted stu-klein num">
          {c.dauer ? `${c.dauer.toFixed(1).replace('.', ',')} s` : 'Länge offen'} · {c.alpha === undefined ? 'Hintergrund offen' : c.alpha ? 'durchsichtig' : 'fester Hintergrund'}
        </span>
        {c.alpha === false && <span className="stu-warn stu-klein">Ohne Transparenz: über Motion-Design liegt ein Kasten.</span>}
        {c.freigabe === 'frei' && <StatePill tone="ok" small>freigegeben</StatePill>}
        {c.freigabe === 'abgelehnt' && (
          <StatePill tone="error" small title={c.grund}>
            abgelehnt
          </StatePill>
        )}
        {c.freigabe === 'offen' && (
          <>
            <input className="stu-feld" value={grund} placeholder="Was soll anders sein" aria-label={`Wunsch zu ${c.titel}`} onChange={(e) => setGrund(e.target.value)} />
            <div className="stu-row">
              <button type="button" className={`btn${wartet ? ' primary' : ''}`} onClick={() => onFreigabe(true)}>
                <IconCheck size={14} aria-hidden="true" /> Freigeben
              </button>
              <button type="button" className="btn" disabled={!grund.trim()} onClick={() => (wartet ? onFreigabe(false, grund.trim()) : onAenderung({ art: 'clip', karte: c.karte, titel: c.titel, text: grund.trim() }), setGrund(''))}>
                {wartet ? 'Ablehnen' : 'Als Änderung'}
              </button>
            </div>
          </>
        )}
      </div>
    </article>
  )
}

const SPUREN: { id: string; label: string }[] = [
  { id: 'szenen', label: 'Bild' },
  { id: 'stimme', label: 'Stimme' },
  { id: 'untertitel', label: 'Untertitel' },
  { id: 'musik', label: 'Musik' },
  { id: 'geraeusche', label: 'Geräusche' },
  { id: 'drei', label: '3D' }
]

/** Ein angeklicktes Element der Timeline (i = -1: die ganze Spur). */
interface Wahl {
  spur: StudioSpurId
  i: number
  von: number
  bis: number
  titel: string
  text?: string
}

const VORSCHLAEGE: Record<StudioSpurId, string[]> = {
  szene: ['mehr Action', 'kürzer', 'andere Bildidee', 'Text größer'],
  stimme: ['langsamer', 'mehr Betonung', 'andere Stimme'],
  untertitel: ['kürzer', 'größer', 'anderer Text'],
  musik: ['mehr Energie', 'ruhiger', 'anderes Stück', 'leiser'],
  geraeusch: ['lauter', 'weglassen', 'anderes Geräusch'],
  drei: ['größer', 'näher ran', 'andere Bewegung']
}

function Timeline({ spuren, zeit, onZeit, aend, onAenderung }: { spuren?: StudioSpuren; zeit: number; onZeit: (t: number) => void; aend: StudioAenderung[]; onAenderung: (a: StudioAenderung) => void }): React.JSX.Element {
  const flaeche = useRef<HTMLDivElement>(null)
  const [zieh, setZieh] = useState<{ szene: number; bis: number } | null>(null)
  const [wahl, setWahl] = useState<Wahl | null>(null)
  const dauer = Math.max(1, spuren?.dauer || 0)
  const pct = (t: number): string => `${(Math.max(0, Math.min(dauer, t)) / dauer) * 100}%`
  const breite = (von: number, bis: number): string => `calc(${pct(bis)} - ${pct(von)})`
  const zeitBei = (clientX: number): number => {
    const r = flaeche.current?.getBoundingClientRect()
    if (!r) return 0
    return Math.max(0, Math.min(dauer, ((clientX - r.left) / r.width) * dauer))
  }
  const geaendert = (nr: number): number | undefined => {
    const a = [...aend].reverse().find((x) => x.art === 'laenge' && x.szene === nr)
    return a && a.art === 'laenge' ? a.neuBis : undefined
  }
  const striche = useMemo(() => {
    const schritt = dauer > 40 ? 5 : dauer > 12 ? 2 : 1
    return Array.from({ length: Math.floor(dauer / schritt) + 1 }, (_, i) => i * schritt)
  }, [dauer])
  const waehle = (w: Wahl): void => {
    setWahl(w)
    if (w.i >= 0) onZeit(w.von)
  }
  /** Klick auf eine leere Stelle einer Spur: Wunsch für die ganze Spur (etwa „Musik dazu“). */
  const leer = (spur: StudioSpurId) => (e: React.MouseEvent): void => {
    if (e.target === e.currentTarget) waehle({ spur, i: -1, von: 0, bis: dauer, titel: `ganze Spur ${SPUR_NAME[spur]}` })
  }
  const istWahl = (spur: StudioSpurId, i: number): string => (wahl?.spur === spur && wahl.i === i ? ' gewaehlt' : '')
  const hatWunsch = (spur: StudioSpurId, von: number): boolean => aend.some((a) => (a.art === 'element' && a.spur === spur && a.von === von) || (spur === 'stimme' && a.art === 'sprechtext' && a.von === von))
  if (!spuren)
    return (
      <section className="stu-card stu-tl" aria-label="Timeline">
        <h3>Timeline</h3>
        <p className="muted stu-klein">Die Spuren erscheinen, sobald das Team Stimme, Musik oder Szenen anlegt. Wünsche fürs ganze Video schreibst du unten bei „Deine Änderungen“.</p>
      </section>
    )
  const drei = spuren.szenen.filter((s) => s.clip)
  return (
    <section className="stu-card stu-tl" aria-label="Timeline">
      <div className="stu-h">
        <h3>Timeline</h3>
        <span className="muted stu-klein num">
          {zeitText(zeit)} / {zeitText(dauer)} · {spuren.szenen.length} Szenen · {spuren.quelle === 'drehbuch' ? 'aus dem Drehbuch' : spuren.quelle === 'gemeldet' ? 'vom Team gemeldet' : 'nur Ton bekannt'}
        </span>
      </div>
      <div className="stu-tl-grid">
        <div className="stu-tl-namen" aria-hidden="true">
          <span />
          {SPUREN.map((s) => (
            <span key={s.id}>{s.label}</span>
          ))}
        </div>
        <div
          className="stu-tl-flaeche"
          ref={flaeche}
          onPointerMove={(e) => {
            if (!zieh) return
            const nr = zieh.szene
            const sz = spuren.szenen.find((x) => x.nr === nr)
            if (sz) setZieh({ szene: nr, bis: Math.max(sz.von + 0.2, aufSchlag(zeitBei(e.clientX), spuren.schlaege)) })
          }}
          onPointerUp={() => {
            if (!zieh) return
            const sz = spuren.szenen.find((x) => x.nr === zieh.szene)
            if (sz && Math.abs(zieh.bis - sz.bis) >= 0.05) onAenderung({ art: 'laenge', szene: sz.nr, titel: sz.titel, von: sz.von, bis: sz.bis, neuBis: Math.round(zieh.bis * 100) / 100 })
            setZieh(null)
          }}
        >
          <div
            className="stu-lineal"
            onClick={(e) => onZeit(zeitBei(e.clientX))}
            onDoubleClick={(e) => {
              const t = zeitBei(e.clientX)
              const text = window.prompt(`Notiz bei ${zeitText(t)}`)
              if (text?.trim()) onAenderung({ art: 'notiz', zeit: t, text: text.trim() })
            }}
          >
            {striche.map((t) => (
              <span key={t} className="stu-strich num" style={{ left: pct(t) }}>
                {zeitText(t).replace(/,\d$/, '')}
              </span>
            ))}
            {aend.map((a, i) =>
              a.art === 'notiz' ? (
                <span key={i} className="stu-notiz" style={{ left: pct(a.zeit) }} title={a.text}>
                  <IconNote size={12} />
                </span>
              ) : null
            )}
          </div>
          <div className="stu-spur" onClick={leer('szene')}>
            {spuren.szenen.map((s) => {
              const bis = zieh?.szene === s.nr ? zieh.bis : (geaendert(s.nr) ?? s.bis)
              return (
                <button key={s.nr} type="button" className={`stu-block szene${bis !== s.bis || hatWunsch('szene', s.von) ? ' neu' : ''}${s.clip ? ' drei' : ''}${istWahl('szene', s.nr)}`} style={{ left: pct(s.von), width: breite(s.von, bis) }} onClick={() => waehle({ spur: 'szene', i: s.nr, von: s.von, bis: s.bis, titel: s.titel })} title={`${s.titel} · ${zeitText(s.von)}–${zeitText(bis)}`}>
                  <span className="stu-block-nr num">{String(s.nr).padStart(2, '0')}</span>
                  <span className="stu-block-text">{s.titel}</span>
                  <span
                    className="stu-griff"
                    role="slider"
                    aria-label={`Ende von Szene ${s.nr}`}
                    aria-valuenow={Math.round(bis * 10) / 10}
                    aria-valuemin={s.von}
                    aria-valuemax={dauer}
                    tabIndex={0}
                    onClick={(e) => e.stopPropagation()}
                    onPointerDown={(e) => {
                      e.stopPropagation()
                      e.currentTarget.setPointerCapture?.(e.pointerId)
                      setZieh({ szene: s.nr, bis })
                    }}
                    onKeyDown={(e) => {
                      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
                      e.preventDefault()
                      const neu = Math.max(s.von + 0.2, Math.round((bis + (e.key === 'ArrowRight' ? 0.1 : -0.1)) * 10) / 10)
                      onAenderung({ art: 'laenge', szene: s.nr, titel: s.titel, von: s.von, bis: s.bis, neuBis: neu })
                    }}
                  />
                </button>
              )
            })}
          </div>
          <div className="stu-spur" onClick={leer('stimme')}>
            {spuren.stimme.map((z, i) => (
              <button key={i} type="button" className={`stu-block stimme${hatWunsch('stimme', z.von) ? ' neu' : ''}${istWahl('stimme', i)}`} style={{ left: pct(z.von), width: breite(z.von, z.bis) }} title={`${z.text} (klicken zum Ändern)`} onClick={() => waehle({ spur: 'stimme', i, von: z.von, bis: z.bis, titel: z.text.slice(0, 40), text: z.text })}>
                <Welle n={Math.max(4, Math.round((z.bis - z.von) * 6))} seed={i} />
              </button>
            ))}
          </div>
          <div className="stu-spur" onClick={leer('untertitel')}>
            {spuren.untertitel.map((z, i) => (
              <button key={i} type="button" className={`stu-block untertitel${hatWunsch('untertitel', z.von) ? ' neu' : ''}${istWahl('untertitel', i)}`} style={{ left: pct(z.von), width: breite(z.von, z.bis) }} title={z.text} onClick={() => waehle({ spur: 'untertitel', i, von: z.von, bis: z.bis, titel: z.text.slice(0, 40) })}>
                <span className="stu-block-text">{z.text}</span>
              </button>
            ))}
          </div>
          <div className="stu-spur" onClick={leer('musik')}>
            {spuren.musik.map((m, i) => (
              <button key={i} type="button" className={`stu-block musik${hatWunsch('musik', m.von) ? ' neu' : ''}${istWahl('musik', i)}`} style={{ left: pct(m.von), width: breite(m.von, Math.min(m.bis, dauer)) }} title={m.titel} onClick={() => waehle({ spur: 'musik', i, von: m.von, bis: Math.min(m.bis, dauer), titel: m.titel })}>
                <Welle n={Math.max(8, Math.round((Math.min(m.bis, dauer) - m.von) * 5))} seed={i + 7} />
              </button>
            ))}
            {spuren.schlaege.filter((s) => s <= dauer).map((s, i) => (
              <span key={i} className="stu-schlag" style={{ left: pct(s) }} aria-hidden="true" />
            ))}
          </div>
          <div className="stu-spur" onClick={leer('geraeusch')}>
            {spuren.geraeusche.map((g, i) => (
              <button key={i} type="button" className={`stu-block geraeusch${hatWunsch('geraeusch', g.von) ? ' neu' : ''}${istWahl('geraeusch', i)}`} style={{ left: pct(g.von), width: breite(g.von, g.bis) }} title={g.titel} onClick={() => waehle({ spur: 'geraeusch', i, von: g.von, bis: g.bis, titel: g.titel })}>
                <span className="stu-block-text">{g.titel}</span>
              </button>
            ))}
          </div>
          <div className="stu-spur" onClick={leer('drei')}>
            {drei.map((s) => (
              <button key={s.nr} type="button" className={`stu-block dreispur${hatWunsch('drei', s.von) ? ' neu' : ''}${istWahl('drei', s.nr)}`} style={{ left: pct(s.von), width: breite(s.von, s.bis) }} title={`3D-Clip in Szene ${s.nr}`} onClick={() => waehle({ spur: 'drei', i: s.nr, von: s.von, bis: s.bis, titel: s.titel })}>
                <span className="stu-block-text">{s.titel}</span>
              </button>
            ))}
          </div>
          <span className="stu-kopflinie" style={{ left: pct(zeit) }} aria-hidden="true" />
        </div>
      </div>
      {wahl ? (
        <ElementWunsch key={`${wahl.spur}-${wahl.i}`} wahl={wahl} onZu={() => setWahl(null)} onAenderung={(a) => (onAenderung(a), setWahl(null))} />
      ) : (
        <p className="muted stu-klein">Klick ein Element an (Szene, Satz, Untertitel, Musik, Geräusch, 3D) oder eine leere Stelle einer Spur, um dazu einen Wunsch zu schreiben.</p>
      )}
    </section>
  )
}

/** Wunsch zu einem Element der Timeline: freier Text mit Vorschlägen, bei der Stimme auch neuer Sprechtext. */
function ElementWunsch({ wahl, onZu, onAenderung }: { wahl: Wahl; onZu: () => void; onAenderung: (a: StudioAenderung) => void }): React.JSX.Element {
  const [text, setText] = useState('')
  const [satz, setSatz] = useState(wahl.text ?? '')
  const ganz = wahl.i < 0
  return (
    <div className="stu-wunsch" role="group" aria-label={`Wunsch zu ${SPUR_NAME[wahl.spur]}`}>
      <div className="stu-h">
        <strong>
          {ganz ? wahl.titel : `${SPUR_NAME[wahl.spur]} „${wahl.titel}“`} <span className="muted num">{ganz ? '' : `${zeitText(wahl.von)}–${zeitText(wahl.bis)}`}</span>
        </strong>
        <button type="button" className="icon-btn" aria-label="Schließen" onClick={onZu}>
          <IconCross size={14} />
        </button>
      </div>
      {wahl.spur === 'stimme' && !ganz && (
        <div className="stu-row">
          <input className="stu-feld stu-wunsch-feld" value={satz} aria-label="Neuer Sprechtext" onChange={(e) => setSatz(e.target.value)} />
          <button type="button" className="btn" disabled={!satz.trim() || satz.trim() === wahl.text} onClick={() => onAenderung({ art: 'sprechtext', von: wahl.von, alt: wahl.text ?? '', neu: satz.trim() })}>
            Text ändern
          </button>
        </div>
      )}
      <div className="stu-row">
        {VORSCHLAEGE[wahl.spur].map((v) => (
          <button key={v} type="button" className="stu-chip" aria-pressed={text === v} onClick={() => setText(v)}>
            {v}
          </button>
        ))}
      </div>
      <div className="stu-row">
        <input
          className="stu-feld stu-wunsch-feld"
          value={text}
          autoFocus={wahl.spur !== 'stimme'}
          placeholder={ganz ? `Was soll in der Spur ${SPUR_NAME[wahl.spur]} passieren?` : 'Was soll sich hier ändern?'}
          aria-label="Wunsch"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && text.trim()) onAenderung({ art: 'element', spur: wahl.spur, von: wahl.von, bis: wahl.bis, titel: wahl.titel, text: text.trim() })
          }}
        />
        <button type="button" className="btn" disabled={!text.trim()} onClick={() => onAenderung({ art: 'element', spur: wahl.spur, von: wahl.von, bis: wahl.bis, titel: wahl.titel, text: text.trim() })}>
          <IconPlus size={14} aria-hidden="true" /> Hinzufügen
        </button>
      </div>
    </div>
  )
}

/** Gleichmäßige Wellenform als Andeutung (die echte Lautstärke kennt das Studio nicht). */
function Welle({ n, seed }: { n: number; seed: number }): React.JSX.Element {
  const balken = Array.from({ length: Math.min(n, 80) }, (_, i) => 0.35 + 0.65 * Math.abs(Math.sin((i + 1) * 1.7 + seed * 2.3) * Math.cos(i * 0.6 + seed)))
  return (
    <span className="stu-welle" aria-hidden="true">
      {balken.map((h, i) => (
        <span key={i} style={{ height: `${Math.round(h * 100)}%` }} />
      ))}
    </span>
  )
}

function Render({ p }: { p: StudioProduktion }): React.JSX.Element | null {
  const r = p.render
  if (!r) return null
  const anteil = renderAnteil(r)
  const text =
    r.phase === 'fertig'
      ? `Fertig: ${r.bilder} Bilder`
      : r.phase === 'fehler'
        ? (r.text ?? 'Render fehlgeschlagen')
        : `${r.phase === 'render' ? 'Alle Frames rendern' : 'Zusammensetzen'} · ${r.bild}/${r.bilder} Bilder${r.restSek ? `, noch etwa ${Math.max(1, Math.round(r.restSek / 60))} Min.` : ''}`
  return (
    <section className={`stu-card stu-render ${r.phase}`} aria-label="Render">
      <span className="stu-render-weg">{r.weg === 'remotion' ? 'Remotion' : 'Eigener Renderer'}</span>
      <span className="stu-render-text num">{text}</span>
      <ProgressBar value={anteil} label="Fortschritt des Renders" text={`${Math.round(anteil * 100)} %`} color={r.phase === 'fehler' ? 'var(--error)' : r.phase === 'fertig' ? 'var(--ok)' : 'var(--accent)'} />
    </section>
  )
}

function Kritik({ p, onZeit, letzte }: { p: StudioProduktion; onZeit: (t: number) => void; letzte: number }): React.JSX.Element {
  const b = p.bewertung
  const sek = (z: string): number | null => {
    const m = /(\d+):(\d+(?:[.,]\d+)?)/.exec(z) ?? /(\d+(?:[.,]\d+)?)\s*s/.exec(z)
    if (!m) return null
    return m.length === 3 && m[2] !== undefined && z.includes(':') ? Number(m[1]) * 60 + Number(m[2].replace(',', '.')) : Number(m[1].replace(',', '.'))
  }
  return (
    <section className="stu-card stu-kritik" aria-label="Kritiker">
      <div className="stu-h">
        <h3>Kritiker</h3>
        {b && (
          <StatePill tone={b.urteil === 'fertig' ? 'ok' : 'wait'} small>
            Runde {b.runde} · {b.urteil}
          </StatePill>
        )}
      </div>
      {b && (
        <p className={`stu-klein stu-weiter ${p.aufgaben.some((x) => x.aktiv) ? 'live' : b.urteil === 'fertig' ? 'ok' : 'offen'}`}>
          {p.aufgaben.some((x) => x.aktiv)
            ? 'Das Team arbeitet gerade weiter: es setzt die Punkte um und lässt danach neu bewerten.'
            : b.urteil === 'fertig'
              ? 'Der Kritiker gibt diese Fassung frei.'
              : (p.fassung ?? 1) < letzte
                ? `Diese Fassung ist abgeschlossen. Weiter geht es in Fassung ${letzte} (oben rechts wählen).`
                : `Diese Fassung ist abgeschlossen, das Team macht nicht von selbst weiter. Nachbessern startet Fassung ${(p.fassung ?? 1) + 1}: „Bis zur Latte nachbessern“ unter Posten oder „An das Team schicken“.`}
        </p>
      )}
      {!b ? (
        <p className="muted stu-klein">Nach dem Render bewertet der Kritiker Hook, Energie, Bildideen, Botschaft, Lesbarkeit, Bildqualität und Marke.</p>
      ) : (
        <>
          <div className="stu-note">
            <span className="stu-note-zahl num">{String(b.gesamt).replace('.', ',')}</span>
            <span className="muted">von 10</span>
          </div>
          <ul className="stu-kriterien">
            {b.kriterien.map((k) => (
              <li key={k.name}>
                <span>{k.name}</span>
                <ProgressBar value={k.note / 10} label={`${k.name}: ${k.note} von 10`} text={String(k.note)} color={k.note >= 8 ? 'var(--ok)' : k.note >= 6 ? 'var(--accent)' : 'var(--warn)'} />
              </li>
            ))}
          </ul>
          {b.aenderungen.length > 0 && (
            <ol className="stu-krit-aend">
              {b.aenderungen.map((x, i) => {
                const t = sek(x.zeit)
                return (
                  <li key={i}>
                    {t !== null ? (
                      <button type="button" className="stu-zeit num" onClick={() => onZeit(t)}>
                        {x.zeit}
                      </button>
                    ) : (
                      <span className="stu-zeit num">{x.zeit}</span>
                    )}
                    <span>{x.was}</span>
                  </li>
                )
              })}
            </ol>
          )}
        </>
      )}
    </section>
  )
}

export type { TeamId }
