import { useEffect, useState } from 'react'
import { VIDEOTYP_IDS, VIDEOTYPEN, type Videotyp } from '../../shared/videotypen'
import { POST_KANAELE, type Latte, type Leitplanken as LP, type PostKanal } from '../../shared/leitplanken'

const KANAL_NAME: Record<PostKanal, string> = { tiktok: 'TikTok', instagram: 'Instagram', youtube: 'YouTube Shorts', facebook: 'Facebook' }
import { Switch, teamName } from './ui'
import { IconCross, IconPlus } from './icons'
import './studio.css'

/*
 * LEITPLANKEN: ein Ort für Regeln, Hook-Ideen, Mindestlatte und Posting-Zeiten. Marketing, Content und der Kritiker
 * richten sich danach; posten geht nur über der Mindestlatte (src/shared/leitplanken.ts).
 */

export function Leitplanken(): React.JSX.Element {
  const [l, setL] = useState<LP | null>(null)
  const [regel, setRegel] = useState('')
  const [hook, setHook] = useState('')
  const [zeit, setZeit] = useState('')
  useEffect(() => {
    const laden = (): void => void window.bax.leitplanken().then(setL)
    laden()
    return window.bax.onLeitplankenChanged(laden)
  }, [])
  if (!l) return <div className="stu-leer muted">Lädt</div>
  const latte = (patch: Partial<Latte>): void => void window.bax.leitplankenSet({ latte: patch }).then(setL)
  const typen = (id: string, t: Videotyp[]): void => void window.bax.leitRegelUpdate(id, { typen: t }).then(setL)
  const zahl = (k: 'gesamt' | 'kriterium', v: string): void => {
    const n = Math.round(Number(v.replace(',', '.')) * 2) / 2
    if (Number.isFinite(n) && n >= 1 && n <= 10) latte({ [k]: n })
  }
  return (
    <div className="stu-leit">
      <section className="stu-card" aria-label="Mindestlatte">
        <div className="stu-h">
          <h3>Mindestlatte</h3>
          <span className="muted stu-klein">Darunter postet BaxOS nicht (nur mit „Trotzdem posten“). Der Kritiker zielt darauf.</span>
        </div>
        <div className="stu-latte-felder">
          <label className="stu-feld-label">
            Gesamtnote mindestens
            <input className="stu-feld num" type="number" min={1} max={10} step={0.5} value={l.latte.gesamt} onChange={(e) => zahl('gesamt', e.target.value)} />
          </label>
          <label className="stu-feld-label">
            Jedes Kriterium mindestens
            <input className="stu-feld num" type="number" min={1} max={10} step={0.5} value={l.latte.kriterium} onChange={(e) => zahl('kriterium', e.target.value)} />
          </label>
          <Switch checked={l.latte.safeZone} onChange={(v) => latte({ safeZone: v })}>
            Safe-Zone sauber
          </Switch>
          <Switch checked={l.latte.quellen} onChange={(v) => latte({ quellen: v })}>
            Fakten belegt
          </Switch>
        </div>
      </section>

      <section className="stu-card" aria-label="Regeln">
        <div className="stu-h">
          <h3>Regeln für Videos</h3>
          <span className="muted stu-klein num">{l.regeln.filter((r) => r.aktiv).length} aktiv</span>
        </div>
        <ul className="stu-leit-liste">
          {l.regeln.map((r) => (
            <li key={r.id} className={r.aktiv ? '' : 'aus'}>
              <Switch checked={r.aktiv} label={`Regel ${r.aktiv ? 'ausschalten' : 'einschalten'}`} onChange={(v) => void window.bax.leitRegelUpdate(r.id, { aktiv: v }).then(setL)} />
              <div className="stu-regel">
                <span>{r.text}</span>
                <div className="stu-row" role="group" aria-label="Regel gilt für">
                  <button type="button" className="stu-chip" aria-pressed={!r.typen?.length} onClick={() => typen(r.id, [])}>
                    Alle Videos
                  </button>
                  {VIDEOTYP_IDS.map((t) => (
                    <button key={t} type="button" className="stu-chip" aria-pressed={!!r.typen?.includes(t)} title={VIDEOTYPEN[t].wofuer} onClick={() => typen(r.id, r.typen?.includes(t) ? r.typen.filter((x) => x !== t) : [...(r.typen ?? []), t])}>
                      {VIDEOTYPEN[t].name}
                    </button>
                  ))}
                </div>
              </div>
              <button type="button" className="icon-btn" aria-label="Regel entfernen" onClick={() => void window.bax.leitRegelRemove(r.id).then(setL)}>
                <IconCross size={14} />
              </button>
            </li>
          ))}
          {!l.regeln.length && <li className="muted stu-klein">Noch keine Regeln. Etwa: „Hook in der ersten Sekunde mit einer Zahl“ oder „Höchstens 6 Wörter je Untertitel“.</li>}
        </ul>
        <Hinzu wert={regel} setWert={setRegel} platzhalter="Neue Regel" onHinzu={() => void window.bax.leitRegelAdd(regel).then((x) => (setL(x), setRegel('')))} />
      </section>

      <section className="stu-card" aria-label="Hook-Ideen">
        <div className="stu-h">
          <h3>Hook-Ideen</h3>
          <span className="muted stu-klein">Marketing nimmt sie als Anregung und legt eigene dazu.</span>
        </div>
        <ul className="stu-leit-liste">
          {l.hooks.map((h) => (
            <li key={h.id}>
              <span className="stu-leit-von">{h.von === 'du' ? 'du' : teamName(h.von)}</span>
              <span>
                {h.text}
                {h.notiz && <span className="muted"> · {h.notiz}</span>}
              </span>
              <button type="button" className="icon-btn" aria-label="Hook entfernen" onClick={() => void window.bax.leitHookRemove(h.id).then(setL)}>
                <IconCross size={14} />
              </button>
            </li>
          ))}
          {!l.hooks.length && <li className="muted stu-klein">Noch keine Hooks gesammelt.</li>}
        </ul>
        <Hinzu wert={hook} setWert={setHook} platzhalter="Neue Hook-Idee" onHinzu={() => void window.bax.leitHookAdd(hook).then((x) => (setL(x), setHook('')))} />
      </section>

      <section className="stu-card" aria-label="Posting">
        <div className="stu-h">
          <h3>Posting</h3>
          <span className="muted stu-klein">„Planen“ nimmt die nächste freie Zeit.</span>
        </div>
        <div className="stu-row">
          {l.posting.zeiten.map((z) => (
            <span key={z} className="stu-team num">
              {z}
              <button type="button" className="icon-btn" aria-label={`${z} entfernen`} onClick={() => void window.bax.leitplankenSet({ posting: { zeiten: l.posting.zeiten.filter((x) => x !== z) } }).then(setL)}>
                <IconCross size={12} />
              </button>
            </span>
          ))}
          <input className="stu-feld num" type="time" value={zeit} aria-label="Neue Posting-Zeit" onChange={(e) => setZeit(e.target.value)} />
          <button type="button" className="btn" disabled={!/^\d{2}:\d{2}$/.test(zeit)} onClick={() => void window.bax.leitplankenSet({ posting: { zeiten: [...l.posting.zeiten, zeit] } }).then((x) => (setL(x), setZeit('')))}>
            <IconPlus size={14} aria-hidden="true" /> Zeit
          </button>
        </div>
        <div className="stu-row" role="group" aria-label="Standard-Kanäle für Reels">
          <span className="muted stu-klein">Reels posten auf:</span>
          {POST_KANAELE.map((k) => (
            <button
              key={k}
              type="button"
              className="stu-chip"
              aria-pressed={l.posting.kanaele.includes(k)}
              onClick={() => void window.bax.leitplankenSet({ posting: { kanaele: l.posting.kanaele.includes(k) ? l.posting.kanaele.filter((x) => x !== k) : [...l.posting.kanaele, k] } }).then(setL)}
            >
              {KANAL_NAME[k]}
            </button>
          ))}
          <span className="muted stu-klein">Tutorials gehen auf YouTube.</span>
        </div>
        <Switch checked={l.posting.auto} onChange={(v) => void window.bax.leitplankenSet({ posting: { auto: v } }).then(setL)}>
          Automatisch planen: Erreicht ein fertiges Video die Mindestlatte und hat eine Caption, plant BaxOS es zur nächsten freien Zeit ein
        </Switch>
      </section>
    </div>
  )
}

function Hinzu({ wert, setWert, platzhalter, onHinzu }: { wert: string; setWert: (v: string) => void; platzhalter: string; onHinzu: () => void }): React.JSX.Element {
  return (
    <div className="stu-row">
      <input className="stu-feld stu-wunsch-feld" value={wert} placeholder={platzhalter} aria-label={platzhalter} onChange={(e) => setWert(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && wert.trim() && onHinzu()} />
      <button type="button" className="btn" disabled={!wert.trim()} onClick={onHinzu}>
        <IconPlus size={14} aria-hidden="true" /> Hinzufügen
      </button>
    </div>
  )
}
