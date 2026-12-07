import type { ReactNode } from 'react'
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
  return (
    <div className={window.bax.platform === 'darwin' ? 'tabbar mac' : 'tabbar'} role="tablist" aria-label="Offene Ansichten">
      {/* Tabs und Plus liegen in einer Pillen-Leiste (0.66), die Leiste selbst zieht weiter das Fenster. */}
      <div className="tab-strip">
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
