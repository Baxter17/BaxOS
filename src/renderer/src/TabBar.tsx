import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { TeamId } from '../../shared/types'
import { TeamTile } from './ui'
import { IconCross, IconPlus } from './icons'

export interface TabInfo {
  id: string
  label: string
  team?: TeamId
}

/**
 * Tab-Leiste in der Fensterleiste, wie im Browser: jede Ansicht ist ein Tab, du wechselst ohne die Seitenleiste.
 * Die Leiste zieht das Fenster, nur Tabs und Knöpfe sind anklickbar. Die Fensterknöpfe zeichnet das System rechts daneben.
 */
export function TabBar({ tabs, active, onSelect, onClose, onAdd, extra }: { tabs: TabInfo[]; active: string; onSelect: (id: string) => void; onClose: (id: string) => void; onAdd: () => void; extra?: ReactNode }): React.JSX.Element {
  // Die helle Pille hinter dem aktiven Tab ist ein eigenes Element und gleitet zum neuen Tab (0.71).
  const strip = useRef<HTMLDivElement>(null)
  const [pill, setPill] = useState<{ x: number; y: number; w: number; h: number; moved: boolean } | null>(null)
  useLayoutEffect(() => {
    const el = strip.current
    if (!el) return
    const place = (): void => {
      const tab = el.querySelector<HTMLElement>('.tab.active')
      if (!tab) return setPill(null)
      setPill((p) => {
        const next = { x: tab.offsetLeft, y: tab.offsetTop, w: tab.offsetWidth, h: tab.offsetHeight }
        if (p && p.x === next.x && p.y === next.y && p.w === next.w && p.h === next.h) return p
        return { ...next, moved: p !== null }
      })
    }
    place()
    const ro = new ResizeObserver(place)
    ro.observe(el)
    for (const t of el.querySelectorAll('.tab')) ro.observe(t)
    return () => ro.disconnect()
  }, [active, tabs])
  return (
    <div className={window.bax.platform === 'darwin' ? 'tabbar mac' : 'tabbar'} role="tablist" aria-label="Offene Ansichten">
      {/* Tabs und Plus liegen in einer Pillen-Leiste (0.66), die Leiste selbst zieht weiter das Fenster. */}
      <div ref={strip} className="tab-strip">
        {pill && <span className={pill.moved ? 'tab-pill moved' : 'tab-pill'} aria-hidden="true" style={{ transform: `translate(${pill.x}px, ${pill.y}px)`, width: pill.w, height: pill.h }} />}
        {tabs.map((t) => (
          <div
            key={t.id}
            role="tab"
            tabIndex={0}
            aria-selected={t.id === active}
            className={t.id === active ? 'tab active' : 'tab'}
            title={t.label}
            onClick={() => onSelect(t.id)}
            onAuxClick={(e) => {
              if (e.button === 1 && tabs.length > 1) onClose(t.id)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                onSelect(t.id)
              }
            }}
          >
            {t.team && <TeamTile team={t.team} />}
            <span className="tab-label ellipsis">{t.label}</span>
            {tabs.length > 1 && (
              <button
                type="button"
                className="tab-close"
                aria-label={`Tab „${t.label}“ schließen`}
                onClick={(e) => {
                  e.stopPropagation()
                  onClose(t.id)
                }}
              >
                <IconCross size={14} strokeWidth={1.5} aria-hidden="true" />
              </button>
            )}
          </div>
        ))}
        <button type="button" className="tab-add" aria-label="Neuer Tab" title="Neuer Tab (Strg+T)" onClick={onAdd}>
          <IconPlus size={16} strokeWidth={1.5} aria-hidden="true" />
        </button>
      </div>
      {extra}
    </div>
  )
}
