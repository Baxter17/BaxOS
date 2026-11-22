import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Box, FileText, Film, Link2, Play } from 'lucide-react'
import type { Card } from '../../shared/types'
import { originLabel } from '../../shared/boardShared'
import { plain, useMedia } from './ui'

/** Gemeinsame Teile für Board, Bausteine, Bilder und Motion: Vorschau einer Karte, Marken, Raster. */

export const asset = (name: string): string => `bax-asset://a/${name}`
/** Bilddatei für eine Vorschau: das Bild selbst oder das Vorschaubild. */
export const thumbOf = (c: Card): string | undefined => (c.kind === 'image' ? c.asset : c.poster)
export const fileExt = (c: Card): string => (c.asset?.split('.').pop() ?? '').toUpperCase()
export const fmtSize = (n?: number): string => (!n ? '' : n >= 1024 * 1024 ? `${(n / 1024 / 1024).toLocaleString('de-DE', { maximumFractionDigits: 1 })} MB` : `${Math.max(1, Math.round(n / 1024))} KB`)
export const hostOf = (url?: string): string => {
  try {
    return url ? new URL(url).hostname.replace(/^www\./, '') : ''
  } catch {
    return ''
  }
}
/** Was als kleine Marke auf der Karte steht: Herkunft oder Art. */
export const KIND_MARK: Partial<Record<Card['kind'], string>> = {
  video: 'Video',
  model: '3D',
  artifact: 'Artifact',
  text: 'Text'
}

/** Weniger Bewegung laut System. */
export const useReducedMotion = (): boolean => useMedia('(prefers-reduced-motion: reduce)')

/** Kleine, ruhige Vorschau ohne Wiedergabe (Bausteine, Auswahl, Motion). */
export function Thumb({ card, className = '' }: { card: Card; className?: string }): React.JSX.Element {
  const src = thumbOf(card)
  if (src) return <img className={`bo-thumb ${className}`} src={asset(src)} alt="" loading="lazy" decoding="async" draggable={false} />
  const Icon = card.kind === 'video' ? Film : card.kind === 'model' ? Box : card.kind === 'url' ? Link2 : FileText
  return (
    <span className={`bo-thumb bo-thumb-empty ${className}`} aria-hidden="true">
      <Icon size={16} strokeWidth={1.5} />
    </span>
  )
}

/** GIF und animiertes WebP: ruhiges erstes Bild, Bewegung nur beim Überfahren oder Fokus. */
function AnimatedImage({ src, playing, alt }: { src: string; playing: boolean; alt: string }): React.JSX.Element {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [still, setStill] = useState(false)
  return (
    <>
      <img
        src={src}
        alt={alt}
        loading="lazy"
        decoding="async"
        draggable={false}
        className={playing || !still ? '' : 'bo-hidden'}
        onLoad={(e) => {
          const img = e.currentTarget
          const c = canvas.current
          if (!c || !img.naturalWidth) return
          c.width = img.naturalWidth
          c.height = img.naturalHeight
          c.getContext('2d')?.drawImage(img, 0, 0)
          setStill(true)
        }}
      />
      <canvas ref={canvas} aria-hidden="true" className={playing || !still ? 'bo-hidden' : ''} />
    </>
  )
}

/** Platzhalter für Karten ohne Bild: Art, Herkunft und das Wesentliche in ruhiger Typografie. */
function Placeholder({ card }: { card: Card }): React.JSX.Element {
  if (card.kind === 'text') return <span className="bo-ph bo-ph-text">{plain(card.text ?? '').slice(0, 280)}</span>
  if (card.kind === 'url')
    return (
      <span className="bo-ph">
        <span className="bo-ph-big">{originLabel(card.origin) || hostOf(card.url)}</span>
      </span>
    )
  if (card.kind === 'model')
    return (
      <span className="bo-ph">
        <span className="bo-ph-big mono">{fileExt(card)}</span>
        <span className="bo-ph-sub mono">{fmtSize(card.size)}</span>
      </span>
    )
  if (card.kind === 'video')
    return (
      <span className="bo-ph">
        <span className="bo-ph-big mono">{fileExt(card)}</span>
      </span>
    )
  return (
    <span className="bo-ph">
      <FileText size={16} strokeWidth={1.5} aria-hidden="true" />
      <span className="bo-ph-sub">Artifact</span>
    </span>
  )
}

/**
 * Bildfläche einer Karte im Raster. Videos laden erst beim Überfahren oder Fokus (stumm, Schleife),
 * bei „weniger Bewegung“ gar nicht; bewegte Bilder ebenso.
 */
export function CardMedia({ card, active }: { card: Card; active: boolean }): React.JSX.Element {
  const reduced = useReducedMotion()
  const play = active && !reduced
  const src = thumbOf(card)
  const video = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    const v = video.current
    if (!v) return
    if (play) void v.play().catch(() => {})
  }, [play])
  if (card.kind === 'video') {
    return (
      <>
        {src ? <img src={asset(src)} alt="" loading="lazy" decoding="async" draggable={false} /> : <Placeholder card={card} />}
        {play && card.asset && <video ref={video} className="bo-video" src={asset(card.asset)} muted loop playsInline autoPlay preload="auto" aria-hidden="true" />}
        {!play && (
          <span className="bo-play" aria-hidden="true">
            <Play size={16} strokeWidth={1.5} />
          </span>
        )}
      </>
    )
  }
  if (card.kind === 'image' && card.asset) {
    if (card.animated) return <AnimatedImage src={asset(card.asset)} playing={play} alt="" />
    return <img src={asset(card.asset)} alt="" loading="lazy" decoding="async" draggable={false} />
  }
  if (src) return <img src={asset(src)} alt="" loading="lazy" decoding="async" draggable={false} />
  return <Placeholder card={card} />
}

/** Höhe einer Karte im Raster durch ihre Breite, aus dem gespeicherten Seitenverhältnis. */
export function tileAspect(c: Card): number {
  if (c.ratio) return c.ratio
  if (c.kind === 'text') return 1.3
  if (c.kind === 'url') return 1.6
  return c.kind === 'image' ? 1 : 1.33
}

/**
 * Mauerwerk-Raster: Spaltenzahl aus der Breite, jede Karte in die kürzeste Spalte. So bleibt die
 * Lesereihenfolge ungefähr zeilenweise und die Pfeiltasten folgen der Liste.
 */
export function useMasonry<T>(items: T[], aspect: (t: T) => number, opts: { min: number; gap: number; extra: number }): { ref: React.RefObject<HTMLDivElement | null>; columns: T[][] } {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(() => setWidth(el.clientWidth))
    ro.observe(el)
    setWidth(el.clientWidth)
    return () => ro.disconnect()
  }, [])
  const n = Math.max(1, Math.floor((width + opts.gap) / (opts.min + opts.gap)))
  const colW = width ? (width - opts.gap * (n - 1)) / n : opts.min
  const cols: T[][] = Array.from({ length: n }, () => [])
  const heights = new Array<number>(n).fill(0)
  for (const it of items) {
    let k = 0
    for (let i = 1; i < n; i++) if (heights[i] < heights[k] - 1) k = i
    cols[k].push(it)
    heights[k] += colW / aspect(it) + opts.extra + opts.gap
  }
  return { ref, columns: cols }
}

/**
 * Vorschaubild eines Videos im Fenster erzeugen (ein Bild nach etwa einer Sekunde), dazu das
 * Seitenverhältnis. Klappt das nicht (Format, das Chromium nicht abspielt), bleibt es leer.
 */
export function videoPoster(file: File, timeoutMs = 8000): Promise<{ poster?: ArrayBuffer; ratio?: number }> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file)
    const v = document.createElement('video')
    let done = false
    const finish = (r: { poster?: ArrayBuffer; ratio?: number }): void => {
      if (done) return
      done = true
      clearTimeout(timer)
      URL.revokeObjectURL(url)
      v.removeAttribute('src')
      v.load()
      resolve(r)
    }
    const timer = setTimeout(() => finish({}), timeoutMs)
    v.muted = true
    v.preload = 'auto'
    v.playsInline = true
    v.onerror = () => finish({})
    v.onloadedmetadata = () => {
      v.currentTime = Math.min(1, (v.duration || 0) * 0.1)
    }
    v.onseeked = () => {
      const w = v.videoWidth
      const h = v.videoHeight
      if (!w || !h) return finish({})
      const scale = Math.min(1, 960 / w)
      const c = document.createElement('canvas')
      c.width = Math.round(w * scale)
      c.height = Math.round(h * scale)
      c.getContext('2d')?.drawImage(v, 0, 0, c.width, c.height)
      c.toBlob(
        (b) => {
          if (!b) return finish({ ratio: w / h })
          void b.arrayBuffer().then((poster) => finish({ poster, ratio: w / h }))
        },
        'image/jpeg',
        0.86
      )
    }
    v.src = url
  })
}

const VIDEO_NAME = /\.(mp4|m4v|webm|mov)$/i
/** Eine Datei ins Board: Videos mit Vorschaubild, alles andere direkt. Gibt einen Fehlersatz oder '' zurück. */
export async function addBoardFile(f: File, source: Card['source']): Promise<string> {
  const extra = VIDEO_NAME.test(f.name) || f.type.startsWith('video/') ? await videoPoster(f) : undefined
  const r = await window.bax.addFile(f.name || 'datei.png', await f.arrayBuffer(), source, extra)
  return typeof r === 'string' ? r : ''
}
