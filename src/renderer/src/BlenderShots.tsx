import { useEffect, useRef, useState } from 'react'
import type { ChatMessage } from '../../shared/types'
import { IconButton, listDate, Tip, useEscAussen } from './ui'
import './blenderShots.css'
import { IconChevronLeft, IconChevronRight, IconCross, IconCube, IconExpandDiag } from './icons'
import { useExit } from './bewegung'

/*
 * 3D: Vorschau und Probe aus Blender als Bilder im Chat (Entwurf 0.41.1). Klick zeigt ein Bild groß, mit Blättern.
 * „In Blender öffnen“ öffnet die Originalszene, „Im Board unter 3D“ springt zur Szene im Reiter 3D.
 */

const src = (asset: string): string => `bax-asset://a/${asset}`

export function BlenderShots({ m }: { m: ChatMessage }): React.JSX.Element {
  const images = m.images ?? []
  const [big, setBig] = useState<number | null>(null)
  const [msg, setMsg] = useState('')
  const [head, ...rest] = m.text.split('\n')
  const open = async (how: 'blender' | 'folder'): Promise<void> => {
    if (!m.scene) return
    setMsg('')
    const r = await window.bax.blenderOpen(m.scene, how)
    if (r) setMsg(r)
  }
  return (
    <div className="tl">
      <span className="tl-icon" aria-hidden="true">
        <IconCube size={14} strokeWidth={1.75} />
      </span>
      <div className="tl-body">
        <div className="shots">
          <div className="shots-head">
            <span className="shots-title">{head}</span>
            <span className="tl-meta">
              Blender · <span className="num">{listDate(m.at)}</span>
            </span>
          </div>
          {rest.length > 0 && <p className="shots-text">{rest.join('\n')}</p>}
          <ul className="shots-frames" aria-label="Bilder">
            {images.map((im, i) => (
              <li key={im.asset}>
                <button type="button" className="shots-frame" aria-label={`${im.label} groß ansehen`} onClick={() => setBig(i)}>
                  <ShotImg asset={im.asset} label={im.label} />
                  <span className="shots-label num">{im.label}</span>
                </button>
              </li>
            ))}
          </ul>
          <div className="shots-actions">
            <button type="button" className="btn compact with-icon" onClick={() => setBig(0)}>
              <IconExpandDiag size={13} strokeWidth={1.75} aria-hidden="true" />
              Groß ansehen
            </button>
            {m.scene && (
              <>
                <button type="button" className="btn compact" onClick={() => void open('blender')}>
                  In Blender öffnen
                </button>
                <button type="button" className="btn compact" onClick={() => void window.bax.openInApp({ kind: 'scene', id: m.scene! })}>
                  Im Board unter 3D
                </button>
              </>
            )}
          </div>
          {msg && (
            <p className="error-text shots-msg" role="alert">
              {msg}
            </p>
          )}
        </div>
      </div>
      {big !== null && images[big] && <ShotViewer images={images} index={big} title={head} onIndex={setBig} onClose={() => setBig(null)} />}
    </div>
  )
}

/** Bild mit Platzhalter, wenn die Datei fehlt (Probebilder werden nach 60 Tagen aufgeräumt). */
function ShotImg({ asset, label }: { asset: string; label: string }): React.JSX.Element {
  const [fehlt, setFehlt] = useState(false)
  if (fehlt) return <span className="shots-gone muted">Bild nicht mehr vorhanden</span>
  return <img src={src(asset)} alt={label} loading="lazy" onError={() => setFehlt(true)} />
}

/** Großansicht: Bild mittig, Pfeile und Tasten zum Blättern, Esc schließt. */
function ShotViewer({ images, index, title, onIndex, onClose }: { images: { asset: string; label: string }[]; index: number; title: string; onIndex: (i: number) => void; onClose: () => void }): React.JSX.Element {
  const box = useRef<HTMLDivElement>(null)
  const backdrop = useExit<HTMLDivElement>()
  useEffect(() => box.current?.focus(), [])
  useEscAussen(box, onClose)
  const im = images[index]
  const go = (d: number): void => onIndex((index + d + images.length) % images.length)
  return (
    <div ref={backdrop} className="dialog-backdrop bo-big-backdrop" onClick={onClose}>
      <div
        ref={box}
        tabIndex={-1}
        className="panel shots-big"
        role="dialog"
        aria-modal="true"
        aria-label={`${title}: ${im.label}, ${index + 1} von ${images.length}`}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onClose()
          else if (e.key === 'ArrowRight') go(1)
          else if (e.key === 'ArrowLeft') go(-1)
          else return
          e.preventDefault()
        }}
      >
        <div className="shots-big-head">
          <span className="shots-title ellipsis">{title}</span>
          <span className="muted num">
            {im.label} · {index + 1} / {images.length}
          </span>
          <Tip text="Schließen (Esc)">
            <button type="button" className="icon-btn" aria-label="Schließen" onClick={onClose}>
              <IconCross size={16} strokeWidth={1.5} aria-hidden="true" />
            </button>
          </Tip>
        </div>
        <div className="bo-big-stage">
          <img key={im.asset} src={src(im.asset)} alt={im.label} />
          {images.length > 1 && (
            <>
              <IconButton icon={IconChevronLeft} className="bo-big-nav prev" label="Vorheriges Bild (Pfeil links)" tip="Vorheriges (←)" onClick={() => go(-1)} />
              <IconButton icon={IconChevronRight} className="bo-big-nav next" label="Nächstes Bild (Pfeil rechts)" tip="Nächstes (→)" onClick={() => go(1)} />
            </>
          )}
        </div>
      </div>
    </div>
  )
}
