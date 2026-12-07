import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { TEAMS, type Card, type Category } from '../../shared/types'
import { originLabel } from '../../shared/boardShared'
import { plain, useMedia } from './ui'
import { IconCube, IconDocument, IconFilm, IconLink, IconPlay } from './icons'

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
  const Icon = card.kind === 'video' ? IconFilm : card.kind === 'model' ? IconCube : card.kind === 'url' ? IconLink : IconDocument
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
      <IconDocument size={16} strokeWidth={1.5} aria-hidden="true" />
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
            <IconPlay size={16} strokeWidth={1.5} />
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

/* ── Referenz-Board 0.29: Vorschau je Art, Metazeile, Kategoriepunkt ─────────────────────────────── */

/** Farbe des Kategoriepunkts. */
export const CAT_COLOR: Record<Category, string> = {
  'UI-Design': 'var(--cat-ui-design)',
  Motion: 'var(--cat-motion)',
  Content: 'var(--cat-content)',
  Marketing: 'var(--cat-marketing)',
  Coding: 'var(--cat-coding)',
  Sonstiges: 'var(--cat-sonstiges)'
}

export function CatDot({ category }: { category: Category }): React.JSX.Element {
  return <span className="bo-dot" style={{ background: CAT_COLOR[category] }} aria-hidden="true" />
}

const sameDay = (a: Date, b: Date): boolean => a.toDateString() === b.toDateString()
const DAY = new Intl.DateTimeFormat('de-DE', { day: 'numeric', month: 'short' })
const WEEKDAY = new Intl.DateTimeFormat('de-DE', { weekday: 'short' })
const CLOCK = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' })

/** Datum der Metazeile: heute, gestern, Wochentag der letzten Tage, sonst „21. Nov.“. Mit Uhrzeit auf Wunsch. */
export function dayLabel(iso: string, withTime = false, now = new Date()): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const y = new Date(now)
  y.setDate(now.getDate() - 1)
  const days = (now.getTime() - d.getTime()) / 86_400_000
  const day = sameDay(d, now) ? 'heute' : sameDay(d, y) ? 'gestern' : days < 6 ? WEEKDAY.format(d) : DAY.format(d)
  return withTime ? `${day} ${CLOCK.format(d)}` : day
}

/** Für Neues im Eingang: „vor 4 Min.“, „vor 2 Std.“, sonst wie dayLabel. */
export function agoLabel(iso: string, now = new Date()): string {
  const min = Math.floor((now.getTime() - new Date(iso).getTime()) / 60_000)
  if (Number.isNaN(min)) return ''
  if (min < 1) return 'gerade eben'
  if (min < 60) return `vor ${min} Min.`
  if (min < 12 * 60) return `vor ${Math.floor(min / 60)} Std.`
  return dayLabel(iso, false, now)
}

/** Woher die Karte kommt, kurz: Handy, Figma, Link-Domain, Team, Aufnahme, Datei. */
export function sourceLabel(c: Card): string {
  if (c.source === 'cloud') return 'Handy'
  if (c.origin) return originLabel(c.origin)
  if (c.kind === 'url') return hostOf(c.url) || 'Link'
  if (c.kind === 'video' && /^Bildschirmaufnahme/.test(c.title)) return 'Aufnahme'
  if (c.source === 'claude') return 'Claude'
  if (c.source === 'agent' && c.team) return TEAMS.find((t) => t.id === c.team)?.name ?? 'Team'
  if (c.source === 'generiert') return 'Bilder'
  if (c.source === 'chat') return 'Chat'
  if (c.source === 'paste') return c.kind === 'text' ? 'Notiz' : 'Einfügen'
  return 'Datei'
}

/** Länge eines Videos aus den Metadaten, einmal je Datei gelesen. */
const durations = new Map<string, number>()
export function useDuration(card: Card): number | undefined {
  const name = card.kind === 'video' ? card.asset : undefined
  const [d, setD] = useState<number | undefined>(name ? durations.get(name) : undefined)
  useEffect(() => {
    if (!name || durations.has(name)) return
    const v = document.createElement('video')
    v.preload = 'metadata'
    v.muted = true
    v.onloadedmetadata = () => {
      if (Number.isFinite(v.duration)) {
        durations.set(name, v.duration)
        setD(v.duration)
      }
      v.removeAttribute('src')
      v.load()
    }
    v.src = asset(name)
  }, [name])
  return d
}
const clockOf = (s: number): string => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`

/** Kleines Abzeichen auf der Vorschau. */
function Badge({ tone, at, children }: { tone: 'ok' | 'violet' | 'blue' | 'plain'; at: 'tl' | 'bl' | 'br'; children: React.ReactNode }): React.JSX.Element {
  return <span className={`bo-badge ${tone} at-${at}`}>{children}</span>
}

/** Stilisierte Mini-Oberfläche für ein Artifact ohne Vorschaubild. */
function MiniUi(): React.JSX.Element {
  return (
    <span className="bo-mini-ui" aria-hidden="true">
      <span className="bo-mini-side" />
      <span className="bo-mini-main">
        <span className="bo-mini-hero" />
        <span className="bo-mini-row">
          <span />
          <span />
          <span />
        </span>
      </span>
    </span>
  )
}

function Cube({ size = 96 }: { size?: number }): React.JSX.Element {
  return (
    <svg className="bo-cube" width={size} height={size} viewBox="0 0 100 100" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
      <path d="M50 12 86 32v38L50 90 14 70V32z" />
      <path d="M50 12v40M14 32l36 20 36-20M50 52v38" strokeOpacity=".6" />
    </svg>
  )
}

/**
 * Vorschau einer Karte im Board (16:11). Bild, Video mit Play-Kreis und Dauer, 3D mit Würfel, Artifact mit
 * Mini-Oberfläche, Link mit Domain und großem Titel, Text als Auszug. mini = kleine Vorschau ohne Abzeichen.
 */
export function CardPreview({ card, active = false, mini = false }: { card: Card; active?: boolean; mini?: boolean }): React.JSX.Element {
  const duration = useDuration(card)
  const reduced = useReducedMotion()
  const src = thumbOf(card)
  const playing = active && !mini && !reduced && !!card.asset
  if (card.kind === 'image') return <CardMedia card={card} active={active} />
  if (card.kind === 'video')
    return (
      <span className="bo-pv bo-pv-video">
        {src && <img src={asset(src)} alt="" loading="lazy" decoding="async" draggable={false} />}
        {playing && <video className="bo-video" src={asset(card.asset!)} muted loop playsInline autoPlay preload="auto" aria-hidden="true" />}
        {!playing && (
          <span className="bo-playring" aria-hidden="true">
            <IconPlay size={mini ? 14 : 22} strokeWidth={0} fill="currentColor" />
          </span>
        )}
        {!mini && duration !== undefined && (
          <Badge tone="plain" at="br">
            <span className="num">{clockOf(duration)}</span>
          </Badge>
        )}
        {!mini && card.watch?.state === 'fertig' && (
          <Badge tone="ok" at="tl">
            Teams haben zugeschaut
          </Badge>
        )}
      </span>
    )
  if (card.kind === 'model')
    return (
      <span className="bo-pv bo-pv-model">
        {src ? <img src={asset(src)} alt="" loading="lazy" decoding="async" draggable={false} /> : <Cube size={mini ? 36 : 96} />}
        {!mini && (
          <Badge tone="violet" at="tl">
            3D · .{fileExt(card).toLowerCase() || 'glb'}
          </Badge>
        )}
      </span>
    )
  if (card.kind === 'artifact')
    return (
      <span className="bo-pv bo-pv-artifact">
        {src ? <img src={asset(src)} alt="" loading="lazy" decoding="async" draggable={false} /> : <MiniUi />}
        {!mini && (
          <Badge tone="blue" at="bl">
            Artifact
          </Badge>
        )}
      </span>
    )
  if (card.kind === 'url') {
    const host = originLabel(card.origin) || hostOf(card.url) || 'Link'
    if (src)
      return (
        <span className="bo-pv">
          <img src={asset(src)} alt="" loading="lazy" decoding="async" draggable={false} />
          {!mini && (
            <Badge tone="plain" at="bl">
              {host}
            </Badge>
          )}
        </span>
      )
    return (
      <span className="bo-pv bo-pv-link">
        <span className="bo-link-host">
          <span className="bo-link-mark" aria-hidden="true">
            {host.charAt(0).toUpperCase()}
          </span>
          {!mini && <span className="bo-link-name">{hostOf(card.url) || host}</span>}
        </span>
        {!mini && <span className="bo-link-title">{card.title}</span>}
      </span>
    )
  }
  return (
    <span className="bo-pv bo-pv-text">
      {mini ? <IconDocument size={18} strokeWidth={1.5} aria-hidden="true" /> : <span className="bo-text-quote">{plain(card.text ?? '').slice(0, 220)}</span>}
    </span>
  )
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
/** Darüber geht eine Datei nicht als Bytes über IPC, sondern als Pfad (wie READ_WHOLE_MAX in media.ts). */
const WHOLE_MAX = 64 * 1024 * 1024
/** Eine Datei ins Board: Videos mit Vorschaubild, alles andere direkt. Gibt einen Fehlersatz oder '' zurück. */
export async function addBoardFile(f: File, source: Card['source']): Promise<string> {
  const extra = VIDEO_NAME.test(f.name) || f.type.startsWith('video/') ? await videoPoster(f) : undefined
  // Große Dateien nicht in den Speicher laden: BaxOS liest sie direkt von der Platte.
  if (f.size > WHOLE_MAX) {
    const r = await window.bax.addFileFromDisk(f, source, extra)
    if (r === null) return `„${f.name}“ ist zu groß zum Einfügen. Zieh die Datei aus dem Ordner aufs Board.`
    return typeof r === 'string' ? r : ''
  }
  const r = await window.bax.addFile(f.name || 'datei.png', await f.arrayBuffer(), source, extra)
  return typeof r === 'string' ? r : ''
}
