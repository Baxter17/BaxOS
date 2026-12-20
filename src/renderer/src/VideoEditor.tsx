import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Dialog, IconButton, MenuButton, PageHeader, Select, teamName } from './ui'
import { asset } from './boardMedia'
import type { Card } from '../../shared/types'
import { SKRIPT_FORMAT_NAME, type EditorCanvasElement, type VideoSkript, type VideoStatus, type VideoVorlage } from '../../shared/uiTypes'
import { ALLE_SYMBOLE, EDITOR_TYPEN, editorPlan, geschaetzteDauer, skriptZeilen, STANDARD_STIL, type EditorEingabe, type EditorStil, type EditorSzene, type EditorTyp, type SzenenWahl } from '../../shared/videoEditor'
import type { Symbol as VSymbol } from '../../shared/video'
import './video-editor.css'
import { Studio } from './Studio'
import { Leitplanken } from './Leitplanken'
import { Redaktion } from './Redaktion'
import { IconCrop, IconCross, IconDisk, IconDocument, IconFilm, IconPlus, IconTrash } from './icons'

/*
 * VIDEO: Reiter Studio (Live-Sicht auf die Produktion der Teams, Studio.tsx), Editor (Skript + Screens + Stil →
 * Drehbuch → Video, ohne Agent), Skripte (Ablage des Content-Teams, getrennt vom Referenz-Board) und Fertige Videos.
 */

type Tab = 'studio' | 'redaktion' | 'leitplanken' | 'editor' | 'skripte' | 'videos'
const TAB_KEY = 'bax.videoTab'
interface Gewaehlt {
  /** Karten-ID der Bild-Karte. */
  id: string
  asset: string
  label: string
}
interface Zustand {
  skriptId: string
  titel: string
  skript: string
  screens: Gewaehlt[]
  stil: EditorStil
  wahl: Record<number, SzenenWahl>
  logo: string
  /** Zuletzt erzeugte Musik-Varianten (zum Anhören und Wählen). */
  klang: KlangVariante[]
}
const LEER: Zustand = { skriptId: '', titel: '', skript: '', screens: [], stil: STANDARD_STIL, wahl: {}, logo: '', klang: [] }
const KEY = 'bax.videoEditor'

function laden(): Zustand {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Zustand> | null
    return v ? { ...LEER, ...v, stil: { ...STANDARD_STIL, ...(v.stil ?? {}) }, klang: Array.isArray(v.klang) ? v.klang.filter((k) => k && /^[0-9a-f]{16}$/.test(k.id) && typeof k.dauer === 'number').slice(0, 2) : [] } : LEER
  } catch {
    return LEER
  }
}

const datum = (ms: number): string => (ms ? new Date(ms).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' }) : '')
const von = (v: string): string => (v === 'du' ? 'du' : `${teamName(v)}-Team`)
const sek = (n: number): string => `${n.toFixed(1).replace('.', ',')} s`
const TYP_LABEL: Record<string, string> = Object.fromEntries(EDITOR_TYPEN.map((t) => [t.id, t.label]))

export function VideoEditor({ onOpenCard }: { onOpenCard: (id: string) => void }): React.JSX.Element {
  // STUDIO: Startreiter ist das Studio; der zuletzt gewählte Reiter bleibt.
  const [tab, setTabNow] = useState<Tab>(() => {
    const t = localStorage.getItem(TAB_KEY)
    return t === 'editor' || t === 'skripte' || t === 'videos' || t === 'leitplanken' || t === 'redaktion' ? t : 'studio'
  })
  const setTab = useCallback((t: Tab) => {
    localStorage.setItem(TAB_KEY, t)
    setTabNow(t)
  }, [])
  const [laufend, setLaufend] = useState(0)
  useEffect(() => {
    const zaehlen = (): void => void window.bax.studioListe().then((l) => setLaufend(l.filter((p) => p.status === 'laeuft' || p.status === 'wartet').length))
    zaehlen()
    return window.bax.onStudioChanged(zaehlen)
  }, [])
  const [z, setZ] = useState<Zustand>(laden)
  const [skripte, setSkripte] = useState<VideoSkript[]>([])
  const [cards, setCards] = useState<Card[]>([])
  const [status, setStatus] = useState<VideoStatus | null>(null)
  const [vorlagen, setVorlagen] = useState<VideoVorlage[]>([])
  // Status (ffmpeg, Schlüssel, laufender Render) beim Zurückkehren ins Fenster und nach jedem Render neu holen.
  const loadStatus = useCallback(() => void window.bax.videoStatus().then(setStatus), [])
  useEffect(() => {
    window.addEventListener('focus', loadStatus)
    return () => window.removeEventListener('focus', loadStatus)
  }, [loadStatus])

  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(z))
    } catch {
      /* Speicher voll oder gesperrt: der Editor geht trotzdem. */
    }
  }, [z])
  const loadSkripte = useCallback(() => void window.bax.videoSkripte().then(setSkripte), [])
  const loadCards = useCallback(() => void window.bax.cards('', '').then(setCards), [])
  useEffect(() => {
    loadSkripte()
    loadCards()
    loadStatus()
    void window.bax.videoVorlagen().then(setVorlagen)
    return window.bax.onVideoSkripteChanged(loadSkripte)
  }, [loadSkripte, loadCards, loadStatus])

  const oeffnen = (s: VideoSkript): void => {
    setZ((v) => ({ ...v, skriptId: s.id, titel: s.titel, skript: s.text, wahl: {} }))
    setTab('editor')
  }
  const videos = useMemo(() => cards.filter((c) => c.kind === 'video' && c.asset && !c.archived && c.source === 'generiert').sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? ''))), [cards])

  return (
    <>
      <PageHeader
        crumb="Werkzeuge / Video"
        title="Video"
        info={tab === 'redaktion' ? 'Serien mit festen Terminen: Themen von dir oder von Marketing, Produktion 3 Tage vorher, Einplanen über der Mindestlatte.' : tab === 'leitplanken' ? 'Regeln, Hook-Ideen, Mindestlatte und Posting-Zeiten für alle Videos. Marketing, Content und der Kritiker richten sich danach.' : tab === 'studio' ? 'Live: was Marketing, Content und das 3D-Team gerade an deinen Videos tun, mit Timeline, 3D-Clips, Render und Kritik.' : 'Kein Agent dazwischen: Aus deinem Skript, deinen Screens und dem Stil baut BaxOS das Video nach festen Regeln, in 60 fps.'}
      >
        {tab === 'editor' && (
          <>
            <MenuButton
              text="Vorlage laden"
              label="Stil-Vorlage laden"
              items={vorlagen.map((v) => ({ id: v.name, label: v.name }))}
              empty="Noch keine Vorlagen"
              onSelect={(name) => {
                const v = vorlagen.find((x) => x.name === name)
                if (v) setZ((s) => ({ ...s, stil: { ...STANDARD_STIL, ...v.stil } }))
              }}
            />
            <VorlageSpeichern stil={z.stil} onSaved={setVorlagen} />
          </>
        )}
      </PageHeader>
      <div className="ve">
        <div className="ve-tabs" role="tablist" aria-label="Video">
          {(
            [
              ['studio', 'Studio', laufend],
              ['redaktion', 'Redaktionsplan', 0],
              ['leitplanken', 'Leitplanken', 0],
              ['editor', 'Editor', 0],
              ['skripte', 'Skripte', skripte.length],
              ['videos', 'Fertige Videos', videos.length]
            ] as const
          ).map(([id, label, n]) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} className="ve-tab" onClick={() => (id === 'videos' ? (loadCards(), setTab(id)) : setTab(id))}>
              {label}
              {n > 0 && <span className="ve-cnt">{n}</span>}
            </button>
          ))}
        </div>
        {tab === 'studio' && <Studio onOpenCard={onOpenCard} />}
        {tab === 'leitplanken' && <Leitplanken />}
        {tab === 'redaktion' && <Redaktion onStudio={() => setTab('studio')} />}
        {tab === 'editor' && <Editor z={z} setZ={setZ} skripte={skripte} cards={cards} status={status} onCards={() => (loadCards(), loadStatus())} onOpenCard={onOpenCard} />}
        {tab === 'skripte' && <Skripte skripte={skripte} onOpen={oeffnen} />}
        {tab === 'videos' && <Videos videos={videos} onOpenCard={onOpenCard} />}
      </div>
    </>
  )
}

function VorlageSpeichern({ stil, onSaved }: { stil: EditorStil; onSaved: (v: VideoVorlage[]) => void }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  return (
    <>
      <button type="button" className="btn" onClick={() => setOpen(true)}>
        Als Vorlage speichern
      </button>
      {open && (
        <Dialog
          size="s"
          title="Stil als Vorlage speichern"
          onClose={() => setOpen(false)}
          onSubmit={(e) => {
            e.preventDefault()
            if (!name.trim()) return
            void window.bax.videoVorlageSave({ name: name.trim(), stil }).then((v) => {
              onSaved(v)
              setOpen(false)
              setName('')
            })
          }}
          foot={
            <button type="submit" className="btn primary" disabled={!name.trim()}>
              Speichern
            </button>
          }
        >
          <label className="ve-field">
            <span>Name</span>
            <input autoFocus value={name} placeholder="Reel ruhig, Handy 3D" onChange={(e) => setName(e.target.value)} />
          </label>
          <p className="muted">Gespeichert werden Format, Motion, Schnitt, Darstellung, Effekte, Tempo, Erzähler und Musik. Gleicher Name ersetzt die alte Vorlage.</p>
        </Dialog>
      )}
    </>
  )
}

// ---------------------------------------------------------------- Editor

function Editor({ z, setZ, skripte, cards, status, onCards, onOpenCard }: { z: Zustand; setZ: React.Dispatch<React.SetStateAction<Zustand>>; skripte: VideoSkript[]; cards: Card[]; status: VideoStatus | null; onCards: () => void; onOpenCard: (id: string) => void }): React.JSX.Element {
  const eingabe: EditorEingabe = { titel: z.titel, skript: z.skript, screens: z.screens.map((s) => s.id), stil: z.stil, wahl: z.wahl, ...(z.logo ? { logo: z.logo } : {}) }
  const plan = useMemo(() => editorPlan(eingabe), [z])
  const [sel, setSel] = useState(0)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState('')
  const [result, setResult] = useState<{ text: string; card?: Card } | null>(null)
  const [saved, setSaved] = useState('')
  useEffect(() => window.bax.onVideoProgress((t) => setProgress(t)), [])
  const stil = (patch: Partial<EditorStil>): void => setZ((v) => ({ ...v, stil: { ...v.stil, ...patch } }))
  const setWahl = (i: number, w: SzenenWahl | null): void =>
    setZ((v) => {
      const next = { ...v.wahl }
      if (w) next[i] = { ...next[i], ...w }
      else delete next[i]
      return { ...v, wahl: next }
    })
  const assetOf = (id: string): string => z.screens.find((s) => s.id === id)?.asset ?? cards.find((c) => c.id === id)?.asset ?? ''
  const images = useMemo(() => cards.filter((c) => c.kind === 'image' && c.asset && !c.archived), [cards])
  const dauer = geschaetzteDauer(eingabe)
  const current = plan.szenen[Math.min(sel, plan.szenen.length - 1)]

  const render = (): void => {
    if (!plan.drehbuch || busy) return
    setBusy(true)
    setResult(null)
    setProgress('Vorbereiten')
    void window.bax
      .videoRender(plan.drehbuch)
      .then(async (text) => {
        const id = /Karte: ([a-z0-9]+)/.exec(text)?.[1]
        const all = id ? await window.bax.cards('', '') : []
        setResult({ text, card: all.find((c) => c.id === id) })
        onCards()
      })
      .catch(() => setResult({ text: 'Der Render konnte nicht gestartet werden.' }))
      .finally(() => {
        setBusy(false)
        setProgress('')
      })
  }
  const speichern = (): void => {
    void window.bax.videoSkriptSave({ ...(z.skriptId ? { id: z.skriptId } : {}), titel: z.titel, text: z.skript }).then((r) => {
      if (typeof r === 'string') setSaved(r)
      else {
        setZ((v) => ({ ...v, skriptId: r.id, titel: r.titel }))
        setSaved('Gespeichert')
        setTimeout(() => setSaved(''), 2000)
      }
    })
  }
  const blocker = !status ? '' : !status.ffmpeg ? 'Für den Render fehlt ffmpeg (Einstellungen › Video).' : z.stil.erzaehler && !status.key ? 'Für den Erzähler fehlt der ElevenLabs-Schlüssel (Einstellungen › Video).' : status.busy && !busy ? `Gerade läuft ein anderer Render („${status.busy}“).` : ''

  return (
    <div className="ve-grid">
      {/* Spalte 1: Skript und Screens */}
      <section className="ve-col">
        <div className="ve-card">
          <div className="ve-h">
            <h2>1. Skript</h2>
            <Select
              compact
              label="Skript wählen"
              value={z.skriptId || '_eigen'}
              options={[{ value: '_eigen', label: 'Eigenes Skript' }, ...skripte.map((s) => ({ value: s.id, label: `${s.titel} · ${von(s.von)} · ${datum(s.geaendert)}` }))]}
              onChange={(v) => {
                if (v === '_eigen') setZ((s) => ({ ...s, skriptId: '' }))
                else {
                  const s = skripte.find((x) => x.id === v)
                  if (s) setZ((old) => ({ ...old, skriptId: s.id, titel: s.titel, skript: s.text, wahl: {} }))
                }
                setSel(0)
              }}
            />
          </div>
          <input className="ve-title" aria-label="Titel des Videos" placeholder="Titel (fürs Board)" value={z.titel} onChange={(e) => setZ((v) => ({ ...v, titel: e.target.value }))} />
          <textarea
            className="ve-script"
            aria-label="Skript, eine Zeile pro Szene"
            spellCheck
            placeholder={'Aufträge per Chat?\nAlle Gruppen. Ein Ort.\nNichts mehr verpassen.\nImmoMVP · Vermieten ohne Verwalten · immomvp.de'}
            value={z.skript}
            onChange={(e) => {
              const skript = e.target.value
              // Handwahl gilt je Zeile; Zeilen, die es nicht mehr gibt, verlieren ihre Wahl.
              const n = skriptZeilen(skript).length
              setZ((v) => ({ ...v, skript, wahl: Object.fromEntries(Object.entries(v.wahl).filter(([k]) => Number(k) < n)) }))
            }}
          />
          <div className="ve-row">
            <span className="muted ve-small">Eine Zeile = eine Szene. Erste Zeile Hook, letzte „Marke · Claim · Adresse“.</span>
            <span className="grow" />
            {saved && <span className="muted ve-small" role="status">{saved}</span>}
            <button type="button" className="btn compact" disabled={!z.skript.trim()} onClick={speichern}>
              <IconDisk size={14} strokeWidth={1.5} aria-hidden="true" /> {z.skriptId ? 'Skript speichern' : 'Als Skript ablegen'}
            </button>
          </div>
        </div>
        <Screens gewaehlt={z.screens} images={images} update={(fn) => setZ((v) => ({ ...v, screens: fn(v.screens) }))} />
        <div className="ve-card">
          <div className="ve-h">
            <h2>Logo im Outro</h2>
            <Select compact label="Logo im Outro" value={z.logo || '_kein'} options={[{ value: '_kein', label: 'Ohne Logo' }, ...images.slice(0, 200).map((c) => ({ value: c.id, label: c.title || c.id }))]} onChange={(v) => setZ((s) => ({ ...s, logo: v === '_kein' ? '' : v }))} />
          </div>
        </div>
      </section>

      {/* Spalte 2: Vorschau und Szenen */}
      <section className="ve-col">
        <div className="ve-card">
          <div className="ve-h">
            <h2>Vorschau</h2>
            <span className="muted ve-small">
              {z.stil.format} · 60 fps · ca. {sek(dauer)}
            </span>
          </div>
          <Skizze szene={current} stil={z.stil} assetOf={assetOf} total={plan.szenen.length} index={Math.min(sel, plan.szenen.length - 1)} />
          <p className="muted ve-small">Skizze der gewählten Szene. Bewegung, Übergänge und Ton entstehen beim Rendern.</p>
        </div>
        <div className="ve-card">
          <div className="ve-h">
            <h2>Szenen</h2>
            <span className="muted ve-small">automatisch, änderbar</span>
          </div>
          {!plan.szenen.length && <p className="muted">Schreib links ein Skript, dann erscheinen hier die Szenen.</p>}
          <ol className="ve-scenes">
            {plan.szenen.map((s, i) => (
              <SzeneZeile key={i} s={s} i={i} active={i === sel} onSelect={() => setSel(i)} wahl={z.wahl[i]} setWahl={(w) => setWahl(i, w)} stil={z.stil} screens={z.screens} assetOf={assetOf} />
            ))}
          </ol>
          {plan.warnungen.map((w) => (
            <p key={w} className="ve-warn">
              {w}
            </p>
          ))}
        </div>
      </section>

      {/* Spalte 3: Stil und Start */}
      <section className="ve-col">
        <div className="ve-card">
          <h2>3. Stil</h2>
          <Seg label="Format" value={z.stil.format} options={[['9:16', '9:16'], ['4:5', '4:5']]} onChange={(v) => stil({ format: v })} />
          <Seg label="Motion" value={z.stil.motion} options={[['ruhig', 'Ruhig'], ['dynamisch', 'Dynamisch']]} onChange={(v) => stil({ motion: v })} />
          <Seg label="Schnitt (Übergänge)" value={z.stil.schnitt} options={[['weich', 'Weich'], ['gemischt', 'Gemischt'], ['hart', 'Hart']]} onChange={(v) => stil({ schnitt: v })} />
          <Seg label="Darstellung der Screens" value={z.stil.darstellung} options={[['handy', 'Handy 3D'], ['flach', 'Flach'], ['vollbild', 'Vollbild']]} onChange={(v) => stil({ darstellung: v })} />
          <div className="ve-field">
            <span>Effekte</span>
            <div className="ve-chips">
              {(
                [
                  ['ringe', 'Ringe'],
                  ['leuchten', 'Leuchten'],
                  ['koernung', 'Körnung'],
                  ['finger', 'Finger tippt'],
                  ['zoom', 'Zoom auf Stelle']
                ] as const
              ).map(([k, l]) => (
                <button key={k} type="button" className="ve-chip" aria-pressed={z.stil[k]} onClick={() => stil({ [k]: !z.stil[k] })}>
                  {l}
                </button>
              ))}
            </div>
          </div>
          <Seg label="Untertitel" value={z.stil.untertitel ? 'an' : 'aus'} options={[['aus', 'Aus'], ['an', 'An']]} onChange={(v) => stil({ untertitel: v === 'an' })} />
          <label className="ve-field">
            <span>
              Tempo · <b>{sek(z.stil.tempo)}</b> je Szene
            </span>
            <input type="range" min={1.2} max={6} step={0.1} value={z.stil.tempo} onChange={(e) => stil({ tempo: Number(e.target.value) })} />
          </label>
          <Seg label="Erzähler" value={z.stil.erzaehler ? 'an' : 'aus'} options={[['aus', 'Aus'], ['an', 'Stimme (ElevenLabs)']]} onChange={(v) => stil({ erzaehler: v === 'an' })} />
          <Musik stil={z.stil} dauer={dauer} keyDa={!!status?.key} varianten={z.klang} onVarianten={(klang) => setZ((v) => ({ ...v, klang }))} onChange={stil} />
        </div>
        <div className="ve-card ve-go">
          {plan.fehler.length > 0 && (
            <ul className="ve-errors" role="alert">
              {plan.fehler.slice(0, 6).map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
          )}
          {blocker && <p className="ve-warn">{blocker}</p>}
          <button type="button" className="btn primary ve-start" disabled={!plan.drehbuch || busy || !!blocker} onClick={render}>
            <IconFilm size={16} strokeWidth={1.5} aria-hidden="true" /> {busy ? 'Video entsteht …' : 'Video erstellen'}
          </button>
          <p className="muted ve-small" role="status">
            {busy ? progress || 'Läuft' : 'Rendert in BaxOS (einige Minuten) und landet in den Medien.'}
          </p>
          {result && (
            <div className="ve-result">
              {result.card?.asset ? (
                <>
                  <video src={asset(result.card.asset)} poster={result.card.poster ? asset(result.card.poster) : undefined} controls playsInline preload="metadata" />
                  <button type="button" className="btn compact" onClick={() => onOpenCard(result.card!.id)}>
                    In den Medien öffnen
                  </button>
                </>
              ) : (
                <p className="ve-warn">{result.text}</p>
              )}
            </div>
          )}
        </div>
      </section>
    </div>
  )
}

function Seg<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void }): React.JSX.Element {
  return (
    <div className="ve-field">
      <span>{label}</span>
      <div className="segment wrap" role="group" aria-label={label}>
        {options.map(([v, l]) => (
          <button key={v} type="button" aria-pressed={value === v} onClick={() => onChange(v)}>
            {l}
          </button>
        ))}
      </div>
    </div>
  )
}

/** Eine erzeugte Musik-Variante (ElevenLabs), abgelegt unter ROOT/video/klang. */
interface KlangVariante {
  id: string
  dauer: number
}

/**
 * Musik: Keine, Ruhig (eingebaut) oder Erzeugt (ElevenLabs auf dem Klang-Baustein der Marke). Bei Erzeugt lassen sich
 * zwei Varianten anhören und eine nehmen; ohne Wahl erzeugt BaxOS die Musik beim Rendern aus der Beschreibung.
 */
function Musik({ stil, dauer, keyDa, varianten, onVarianten, onChange }: { stil: EditorStil; dauer: number; keyDa: boolean; varianten: KlangVariante[]; onVarianten: (v: KlangVariante[]) => void; onChange: (p: Partial<EditorStil>) => void }): React.JSX.Element {
  const [marke, setMarke] = useState<{ name: string; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  useEffect(() => void window.bax.videoKlangMarke().then(setMarke), [])
  const erzeugt = stil.musik === 'beschreibung' || stil.musik.startsWith('klang:')
  const text = stil.musikBeschreibung ?? ''
  const waehlen = (v: 'keine' | 'ruhig' | 'erzeugt'): void => {
    if (v !== 'erzeugt') return onChange({ musik: v })
    if (erzeugt) return
    // Leere Beschreibung mit dem Klang-Baustein vorbelegen.
    onChange({ musik: 'beschreibung', ...(!text.trim() && marke?.text ? { musikBeschreibung: marke.text.slice(0, 300) } : {}) })
  }
  const erzeugen = (): void => {
    if (busy || !text.trim() || !keyDa) return
    setBusy(true)
    setMsg('')
    void window.bax
      .videoKlangVarianten({ beschreibung: text, dauer })
      .then((r) => {
        if (typeof r === 'string') return setMsg(r)
        onVarianten(r)
        // Neue Varianten ersetzen die alten. Bis du eine nimmst, erzeugt BaxOS beim Rendern selbst.
        onChange({ musik: 'beschreibung' })
        if (r.length < 2) setMsg('Nur eine Variante hat geklappt.')
      })
      .catch(() => setMsg('Die Musik konnte nicht erzeugt werden.'))
      .finally(() => setBusy(false))
  }
  return (
    <div className="ve-field">
      <span>Musik</span>
      <div className="segment wrap" role="group" aria-label="Musik">
        <button type="button" aria-pressed={stil.musik === 'keine'} onClick={() => waehlen('keine')}>
          Keine
        </button>
        <button type="button" aria-pressed={stil.musik === 'ruhig'} onClick={() => waehlen('ruhig')}>
          Ruhig
        </button>
        <button type="button" aria-pressed={erzeugt} onClick={() => waehlen('erzeugt')}>
          Erzeugt
        </button>
      </div>
      {stil.musik.startsWith('openverse:') && <span className="muted ve-small">Gewählt ist ein altes Stück aus dem Netz. Wähl neu, wenn du es ersetzen willst.</span>}
      {erzeugt && (
        <div className="ve-klang">
          <label className="ve-field">
            <span>Beschreibung</span>
            <textarea
              className="ve-klang-text"
              rows={3}
              maxLength={300}
              aria-label="Musik beschreiben"
              placeholder="Stimmung, Instrumente, Tempo. Etwa: warmes Klavier, leiser Beat, 90 BPM"
              value={text}
              onChange={(e) => onChange({ musikBeschreibung: e.target.value })}
            />
          </label>
          <span className="muted ve-small">{marke ? `Der Markenklang „${marke.name}“ (Baustein) kommt immer dazu.` : 'Tipp: Leg unter Bausteine einen Klang an, dann klingen alle Videos nach deiner Marke.'}</span>
          {!keyDa && <p className="ve-warn">Für erzeugte Musik fehlt der ElevenLabs-Schlüssel (Einstellungen › Video).</p>}
          <div className="ve-row">
            <button type="button" className="btn compact" disabled={busy || !keyDa || !text.trim()} onClick={erzeugen}>
              {busy ? 'Musik entsteht …' : varianten.length ? 'Neu erzeugen' : '2 Varianten erzeugen'}
            </button>
            <span className="muted ve-small" role="status">
              {busy ? 'Das dauert bis zu ein paar Minuten.' : msg}
            </span>
          </div>
          {varianten.length > 0 && (
            <ul className="ve-klang-list">
              {varianten.map((v, i) => {
                const ref = `klang:${v.id}` as const
                const gewaehlt = stil.musik === ref
                return (
                  <li key={v.id} className="ve-klang-row">
                    <span className="ve-small">
                      Variante {i + 1} · {sek(v.dauer)}
                    </span>
                    <audio controls preload="none" src={`bax-asset://a/klang/${v.id}.mp3`} aria-label={`Variante ${i + 1} anhören`} />
                    <button type="button" className="ve-chip" aria-pressed={gewaehlt} onClick={() => onChange({ musik: gewaehlt ? 'beschreibung' : ref })}>
                      {gewaehlt ? 'Genommen' : 'Nehmen'}
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
          {stil.musik === 'beschreibung' && <span className="muted ve-small">Ohne Wahl erzeugt BaxOS die Musik beim Rendern aus der Beschreibung.</span>}
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- Screens

function Screens({ gewaehlt, images, update }: { gewaehlt: Gewaehlt[]; images: Card[]; update: (fn: (s: Gewaehlt[]) => Gewaehlt[]) => void }): React.JSX.Element {
  const [quelle, setQuelle] = useState<'canvas' | 'board'>('canvas')
  const [els, setEls] = useState<EditorCanvasElement[] | null>(null)
  const [seite, setSeite] = useState('')
  const [thumbs, setThumbs] = useState<Record<string, string | null>>({})
  const [wait, setWait] = useState<string | null>(null)
  const [err, setErr] = useState('')
  const [crop, setCrop] = useState<EditorCanvasElement | null>(null)
  useEffect(() => {
    void window.bax.videoCanvasElements().then((l) => {
      setEls(l)
      if (l.length) setSeite((s) => s || l[0].seite)
    })
  }, [])
  const seiten = useMemo(() => [...new Set((els ?? []).map((e) => e.seite))], [els])
  const shown = useMemo(() => (els ?? []).filter((e) => e.seite === seite), [els, seite])
  // Vorschaubilder nacheinander laden (jedes braucht ein unsichtbares Fenster).
  const queue = useRef(false)
  useEffect(() => {
    if (quelle !== 'canvas' || queue.current) return
    const todo = shown.filter((e) => !(e.id in thumbs))
    if (!todo.length) return
    queue.current = true
    void window.bax
      .videoCanvasThumb(todo[0].id)
      .then((u) => setThumbs((t) => ({ ...t, [todo[0].id]: u })))
      .catch(() => setThumbs((t) => ({ ...t, [todo[0].id]: null })))
      .finally(() => {
        queue.current = false
      })
  }, [shown, thumbs, quelle])

  const toggleCard = (g: Gewaehlt): void => update((cur) => (cur.some((x) => x.id === g.id) ? cur.filter((x) => x.id !== g.id) : [...cur, g]))
  const pickCanvas = (e: EditorCanvasElement, ausschnitt?: { x: number; y: number; w: number; h: number }): void => {
    setWait(e.id)
    setErr('')
    void window.bax
      .videoScreen({ element: e.id, ...(ausschnitt ? { ausschnitt } : {}) })
      .then((r) => {
        if (typeof r === 'string') setErr(r)
        else update((cur) => (cur.some((x) => x.id === r.id) ? cur : [...cur, { id: r.id, asset: r.asset, label: `${e.name}${ausschnitt ? ' (Ausschnitt)' : ''}` }]))
      })
      .finally(() => setWait(null))
  }
  const nr = (id: string): number => gewaehlt.findIndex((x) => x.id === id) + 1

  return (
    <div className="ve-card">
      <div className="ve-h">
        <h2>2. Screens</h2>
        <div className="segment" role="group" aria-label="Quelle der Screens">
          <button type="button" aria-pressed={quelle === 'canvas'} onClick={() => setQuelle('canvas')}>
            Canvas
          </button>
          <button type="button" aria-pressed={quelle === 'board'} onClick={() => setQuelle('board')}>
            Board-Bilder
          </button>
        </div>
      </div>
      {gewaehlt.length > 0 && (
        <ol className="ve-picked" aria-label="Gewählte Screens in Reihenfolge">
          {gewaehlt.map((g, i) => (
            <li key={g.id}>
              <img src={asset(g.asset)} alt="" />
              <span className="ve-num">{i + 1}</span>
              <span className="ve-picked-name" title={g.label}>
                {g.label}
              </span>
              <IconButton icon={IconCross} label={`${g.label} entfernen`} onClick={() => update((cur) => cur.filter((x) => x.id !== g.id))} />
            </li>
          ))}
        </ol>
      )}
      <p className="muted ve-small">Anklicken in der Reihenfolge, in der sie gezeigt werden. Breite Übersichten mit dem Zuschneiden-Knopf auf einen Screen begrenzen.</p>
      {err && <p className="ve-warn">{err}</p>}
      {quelle === 'canvas' &&
        (els === null ? (
          <p className="muted">Lädt …</p>
        ) : !els.length ? (
          <p className="muted">Im Canvas liegen noch keine Elemente.</p>
        ) : (
          <>
            {seiten.length > 1 && <Select compact label="Seite im Canvas" value={seite} options={seiten.map((s) => ({ value: s, label: s || 'Ohne Seite' }))} onChange={setSeite} />}
            <div className="ve-thumbs">
              {shown.map((e) => {
                const t = thumbs[e.id]
                return (
                  <div key={e.id} className="ve-thumb" aria-busy={wait === e.id}>
                    <button type="button" className="ve-thumb-pick" onClick={() => pickCanvas(e)} disabled={wait === e.id} aria-label={`${e.name} als Screen wählen`}>
                      {t ? <img src={t} alt="" /> : <span className="ve-thumb-wait">{t === null ? 'Keine Vorschau' : '…'}</span>}
                    </button>
                    <span className="ve-thumb-name" title={`${e.name} · ${e.w}×${e.h}`}>
                      {e.name}
                    </span>
                    <IconButton icon={IconCrop} label={`Ausschnitt aus ${e.name} wählen`} onClick={() => setCrop(e)} disabled={!t} />
                  </div>
                )
              })}
            </div>
          </>
        ))}
      {quelle === 'board' &&
        (images.length ? (
          <div className="ve-thumbs">
            {images.slice(0, 120).map((c) => (
              <div key={c.id} className="ve-thumb">
                <button type="button" className="ve-thumb-pick" aria-pressed={nr(c.id) > 0} onClick={() => toggleCard({ id: c.id, asset: c.asset!, label: c.title || c.id })} aria-label={`${c.title || c.id} als Screen wählen`}>
                  <img src={asset(c.asset!)} alt="" loading="lazy" />
                  {nr(c.id) > 0 && <span className="ve-num">{nr(c.id)}</span>}
                </button>
                <span className="ve-thumb-name" title={c.title}>
                  {c.title || c.id}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <p className="muted">Im Board liegen keine Bilder.</p>
        ))}
      {crop && thumbs[crop.id] && (
        <CropDialog
          el={crop}
          src={thumbs[crop.id]!}
          onClose={() => setCrop(null)}
          onDone={(a) => {
            setCrop(null)
            pickCanvas(crop, a)
          }}
        />
      )}
    </div>
  )
}

function CropDialog({ el, src, onClose, onDone }: { el: EditorCanvasElement; src: string; onClose: () => void; onDone: (a: { x: number; y: number; w: number; h: number }) => void }): React.JSX.Element {
  const box = useRef<HTMLDivElement>(null)
  const [r, setR] = useState<{ x: number; y: number; w: number; h: number } | null>(null)
  const start = useRef<{ x: number; y: number } | null>(null)
  const rel = (e: React.PointerEvent): { x: number; y: number } => {
    const b = box.current!.getBoundingClientRect()
    return { x: Math.min(1, Math.max(0, (e.clientX - b.left) / b.width)), y: Math.min(1, Math.max(0, (e.clientY - b.top) / b.height)) }
  }
  const px = r ? { x: Math.round(r.x * el.w), y: Math.round(r.y * el.h), w: Math.round(r.w * el.w), h: Math.round(r.h * el.h) } : null
  return (
    <Dialog
      size="l"
      title={`Ausschnitt aus „${el.name}“`}
      onClose={onClose}
      foot={
        <button type="button" className="btn primary" disabled={!px || px.w < 20 || px.h < 20} onClick={() => px && onDone(px)}>
          Ausschnitt als Screen nehmen
        </button>
      }
    >
      <p className="muted ve-small">Zieh einen Rahmen um den Screen, den du zeigen willst.{px ? ` ${px.w} × ${px.h} px` : ''}</p>
      <div
        ref={box}
        className="ve-crop"
        onPointerDown={(e) => {
          ;(e.target as HTMLElement).setPointerCapture(e.pointerId)
          start.current = rel(e)
          setR({ ...start.current, w: 0, h: 0 })
        }}
        onPointerMove={(e) => {
          if (!start.current) return
          const p = rel(e)
          const s = start.current
          setR({ x: Math.min(s.x, p.x), y: Math.min(s.y, p.y), w: Math.abs(p.x - s.x), h: Math.abs(p.y - s.y) })
        }}
        onPointerUp={() => {
          start.current = null
        }}
      >
        <img src={src} alt="" draggable={false} />
        {r && <div className="ve-crop-rect" style={{ left: `${r.x * 100}%`, top: `${r.y * 100}%`, width: `${r.w * 100}%`, height: `${r.h * 100}%` }} />}
      </div>
    </Dialog>
  )
}

// ---------------------------------------------------------------- Szenen

function SzeneZeile({ s, i, active, onSelect, wahl, setWahl, stil, screens, assetOf }: { s: EditorSzene; i: number; active: boolean; onSelect: () => void; wahl?: SzenenWahl; setWahl: (w: SzenenWahl | null) => void; stil: EditorStil; screens: Gewaehlt[]; assetOf: (id: string) => string }): React.JSX.Element {
  const typ: EditorTyp = wahl?.typ ?? 'auto'
  return (
    <li className={`ve-scene${active ? ' on' : ''}${s.hinweis ? ' bad' : ''}`}>
      <button type="button" className="ve-scene-main" onClick={onSelect} aria-current={active}>
        <span className="ve-num">{i + 1}</span>
        <span className="ve-scene-text">{s.text}</span>
      </button>
      <Select
        compact
        label={`Art der Szene ${i + 1}`}
        value={typ}
        options={EDITOR_TYPEN.map((t) => ({ value: t.id, label: t.id === 'auto' ? `Auto: ${TYP_LABEL[s.typ]}` : t.label }))}
        onChange={(v) => setWahl(v === 'auto' && !wahl?.screens && !wahl?.punkt && !wahl?.symbol ? null : { typ: v })}
      />
      {s.typ === 'screen' && (
        <div className="ve-scene-extra">
          {s.screens.map((id) => (
            <Punktwahl key={id} src={assetOf(id)} punkt={stil.finger || stil.zoom ? (wahl?.punkt ?? { x: 0.5, y: 0.55 }) : undefined} onPunkt={(p) => setWahl({ punkt: p })} />
          ))}
          {screens.length > 0 && (
            <Select
              compact
              label={`Screen für Szene ${i + 1}`}
              value={wahl?.screens?.[0] ?? '_auto'}
              options={[{ value: '_auto', label: 'Screen: der Reihe nach' }, ...screens.map((g, k) => ({ value: g.id, label: `Screen ${k + 1}: ${g.label}` }))]}
              onChange={(v) => setWahl({ screens: v === '_auto' ? undefined : [v] })}
            />
          )}
        </div>
      )}
      {s.typ === 'symbol' && (
        <div className="ve-scene-extra">
          <Select compact label={`Symbol für Szene ${i + 1}`} value={(wahl?.symbol ?? '_auto') as string} options={[{ value: '_auto', label: 'Symbol: passend' }, ...ALLE_SYMBOLE.map((x) => ({ value: x, label: x }))]} onChange={(v) => setWahl({ symbol: v === '_auto' ? undefined : (v as VSymbol) })} />
        </div>
      )}
      {s.hinweis && <p className="ve-warn ve-small">{s.hinweis}</p>}
    </li>
  )
}

/** Kleiner Screen; Klick setzt die Stelle, an der der Finger tippt bzw. gezoomt wird. */
function Punktwahl({ src, punkt, onPunkt }: { src: string; punkt?: { x: number; y: number }; onPunkt: (p: { x: number; y: number }) => void }): React.JSX.Element {
  if (!src) return <span className="ve-mini" />
  return (
    <button
      type="button"
      className="ve-mini"
      aria-label={punkt ? 'Stelle zum Tippen oder Zoomen setzen' : 'Screen'}
      disabled={!punkt}
      onClick={(e) => {
        const b = e.currentTarget.getBoundingClientRect()
        onPunkt({ x: Math.round(((e.clientX - b.left) / b.width) * 100) / 100, y: Math.round(((e.clientY - b.top) / b.height) * 100) / 100 })
      }}
    >
      <img src={asset(src)} alt="" />
      {punkt && <span className="ve-dot" style={{ left: `${punkt.x * 100}%`, top: `${punkt.y * 100}%` }} />}
    </button>
  )
}

/** Statische Skizze einer Szene im gewählten Format. */
function Skizze({ szene, stil, assetOf, total, index }: { szene?: EditorSzene; stil: EditorStil; assetOf: (id: string) => string; total: number; index: number }): React.JSX.Element {
  const ratio = stil.format === '9:16' ? '9 / 16' : '4 / 5'
  const src = szene?.screens[0] ? assetOf(szene.screens[0]) : ''
  const cls = ['ve-sketch', stil.ringe ? 'rings' : '', stil.leuchten ? 'glow' : '', stil.darstellung].join(' ')
  return (
    <div className={cls} style={{ aspectRatio: ratio }}>
      {!szene ? (
        <span className="ve-sketch-empty">Noch keine Szene</span>
      ) : szene.typ === 'screen' && src ? (
        <>
          <div className="ve-sketch-side">{szene.text}</div>
          <div className="ve-sketch-phone">
            <img src={asset(src)} alt="" />
          </div>
        </>
      ) : szene.typ === 'outro' ? (
        <div className="ve-sketch-outro">
          {szene.text.split(/\s+[·|]\s+/).map((t, k) => (
            <div key={k} className={k === 0 ? 'b' : ''}>
              {t}
            </div>
          ))}
        </div>
      ) : (
        <div className={`ve-sketch-big${szene.typ === 'hook' ? ' hook' : ''}`}>{szene.typ === 'hook' ? szene.text.toUpperCase() : szene.text}</div>
      )}
      {stil.untertitel && szene && szene.typ !== 'outro' && <div className="ve-sketch-sub">{szene.text}</div>}
      <span className="ve-sketch-meta">
        {index + 1} / {total} · {szene ? TYP_LABEL[szene.typ] : ''}
      </span>
    </div>
  )
}

// ---------------------------------------------------------------- Skripte und Videos

function Skripte({ skripte, onOpen }: { skripte: VideoSkript[]; onOpen: (s: VideoSkript) => void }): React.JSX.Element {
  const [edit, setEdit] = useState<{ id?: string; titel: string; text: string } | null>(null)
  const [msg, setMsg] = useState('')
  const [weg, setWeg] = useState('')
  return (
    <div className="ve-list">
      <div className="ve-row">
        <p className="muted">Eigene Ablage, getrennt vom Referenz-Board. Das Content-Team legt Skripte hier ab („Schreib mir 3 Reel-Skripte zu Nebenkosten“).</p>
        <span className="grow" />
        <button type="button" className="btn" onClick={() => setEdit({ titel: '', text: '' })}>
          <IconPlus size={14} strokeWidth={1.5} aria-hidden="true" /> Neues Skript
        </button>
      </div>
      {!skripte.length && <p className="muted ve-empty">Noch keine Skripte.</p>}
      {msg && !edit && <p className="ve-warn">{msg}</p>}
      <ul className="ve-skripte">
        {skripte.map((s) => {
          const n = skriptZeilen(s.text).length
          return (
            <li key={s.id} className="ve-skript">
              <IconDocument size={16} strokeWidth={1.5} aria-hidden="true" />
              <div className="grow">
                <div className="ve-skript-title">{s.titel}</div>
                <div className="muted ve-small">
                  {SKRIPT_FORMAT_NAME[s.format ?? 'reel']} · {n} {s.format && s.format !== 'reel' ? 'Zeilen' : 'Szenen'} · {s.format && s.format !== 'reel' ? 'Anfang' : 'Hook'} „{skriptZeilen(s.text)[0] ?? ''}“{s.notiz ? ` · ${s.notiz}` : ''}
                </div>
              </div>
              <span className="muted ve-small">{von(s.von)}</span>
              <span className="muted ve-small">{datum(s.geaendert)}</span>
              <button type="button" className="btn compact" onClick={() => setEdit({ id: s.id, titel: s.titel, text: s.text })}>
                Bearbeiten
              </button>
              <button type="button" className="btn compact primary" onClick={() => onOpen(s)}>
                Im Editor öffnen
              </button>
              {weg === s.id ? (
                <button type="button" className="btn compact danger" onClick={() => void window.bax.videoSkriptRemove(s.id).then((ok) => (setWeg(''), setMsg(ok ? '' : 'Löschen ging nicht.')))}>
                  Wirklich löschen
                </button>
              ) : (
                <IconButton icon={IconTrash} label={`${s.titel} löschen`} onClick={() => setWeg(s.id)} />
              )}
            </li>
          )
        })}
      </ul>
      {edit && (
        <Dialog
          size="m"
          title={edit.id ? 'Skript bearbeiten' : 'Neues Skript'}
          onClose={() => setEdit(null)}
          onSubmit={(e) => {
            e.preventDefault()
            void window.bax.videoSkriptSave(edit).then((r) => {
              if (typeof r === 'string') setMsg(r)
              else {
                setMsg('')
                setEdit(null)
              }
            })
          }}
          foot={
            <button type="submit" className="btn primary" disabled={!edit.text.trim()}>
              Speichern
            </button>
          }
        >
          <label className="ve-field">
            <span>Titel</span>
            <input autoFocus value={edit.titel} onChange={(e) => setEdit({ ...edit, titel: e.target.value })} />
          </label>
          <label className="ve-field">
            <span>Skript, eine Zeile pro Szene</span>
            <textarea className="ve-script" value={edit.text} onChange={(e) => setEdit({ ...edit, text: e.target.value })} />
          </label>
          {msg && <p className="ve-warn">{msg}</p>}
        </Dialog>
      )}
    </div>
  )
}

function Videos({ videos, onOpenCard }: { videos: Card[]; onOpenCard: (id: string) => void }): React.JSX.Element {
  if (!videos.length) return <p className="muted ve-empty">Noch keine fertigen Videos.</p>
  return (
    <div className="ve-videos">
      {videos.slice(0, 60).map((c) => (
        <figure key={c.id} className="ve-video">
          <video src={asset(c.asset!)} poster={c.poster ? asset(c.poster) : undefined} controls playsInline preload="none" />
          {/* Ganzer Name über dem Knopf: in einer Zeile schnitt der Knopf ihn ab. */}
          <figcaption>
            <span className="ve-video-title">{c.title}</span>
            <button type="button" className="btn compact" onClick={() => onOpenCard(c.id)}>
              In den Medien öffnen
            </button>
          </figcaption>
        </figure>
      ))}
    </div>
  )
}
