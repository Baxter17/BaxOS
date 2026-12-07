import { useId, useState } from 'react'
import { num, type GraphSettings, type Group } from './model'
import { Tip } from '../ui'
import { IconChevronDown, IconCross, IconRotateCcw, IconSearch } from '../icons'

interface Props {
  settings: GraphSettings
  onChange: (patch: Partial<GraphSettings>) => void
  onReset: () => void
  onClose: () => void
  query: string
  onQuery: (q: string) => void
  onSubmitQuery: () => void
  matchCount: number | null
  groups: Group[]
  hidden: Set<string>
  onToggleGroup: (key: string) => void
}

/** Einklappbares Einstellungs-Panel am rechten Rand der Netz-Fläche. */
export function Panel(p: Props): React.JSX.Element {
  const { settings: s, onChange } = p
  return (
    <aside className="gx-panel" aria-label="Netz-Einstellungen">
      <div className="gx-panel-head">
        <span className="gx-panel-title">Einstellungen</span>
        <Tip text="Zurücksetzen">
          <button className="gx-icon" onClick={p.onReset} aria-label="Einstellungen zurücksetzen">
            <IconRotateCcw size={16} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </Tip>
        <Tip text="Schließen">
          <button className="gx-icon" onClick={p.onClose} aria-label="Einstellungen schließen">
            <IconCross size={16} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </Tip>
      </div>
      <div className="gx-panel-body">
        <Section title="Filter">
          <label className="gx-search">
            <IconSearch size={16} strokeWidth={1.5} aria-hidden="true" />
            <input
              type="search"
              aria-label="Notizen im Netz suchen"
              placeholder="Notizen suchen"
              value={p.query}
              onChange={(e) => p.onQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') p.onSubmitQuery()
                if (e.key === 'Escape' && p.query) {
                  e.stopPropagation()
                  p.onQuery('')
                }
              }}
            />
          </label>
          {p.matchCount !== null && (
            <p className="gx-hint" aria-live="polite">
              {p.matchCount === 0 ? 'Keine Treffer' : `${num(p.matchCount)} Treffer, Enter öffnet den ersten`}
            </p>
          )}
          <Toggle label="Sitzungsnotizen" checked={s.showSessions} onChange={(v) => onChange({ showSessions: v })} />
          <Toggle label="Skills" checked={s.showSkills} onChange={(v) => onChange({ showSkills: v })} />
          <Toggle label="Unverbundene Notizen" checked={s.showOrphans} onChange={(v) => onChange({ showOrphans: v })} />
        </Section>
        <Section title="Gruppen">
          <div className="segment gx-seg" role="radiogroup" aria-label="Gruppieren nach">
            {(['team', 'type'] as const).map((g) => (
              <button key={g} role="radio" aria-checked={s.groupBy === g} onClick={() => onChange({ groupBy: g })}>
                {g === 'team' ? 'Team' : 'Typ'}
              </button>
            ))}
          </div>
          <ul className="gx-groups">
            {p.groups.map((g) => (
              <li key={g.key}>
                <Toggle
                  label={
                    <>
                      <span className="gx-dot" style={{ background: `var(${g.colorVar})` }} aria-hidden="true" />
                      <span className="gx-grow">{g.name}</span>
                      <span className="gx-num">{num(g.count)}</span>
                    </>
                  }
                  aria={`${g.name} anzeigen`}
                  checked={!p.hidden.has(g.key)}
                  onChange={() => p.onToggleGroup(g.key)}
                />
              </li>
            ))}
          </ul>
        </Section>
        <Section title="Darstellung">
          <Range label="Beschriftung ab Zoom" value={s.labelZoom} min={0.3} max={4} step={0.1} format={(v) => `${v.toFixed(1)}×`} onChange={(v) => onChange({ labelZoom: v })} />
          <Range label="Knotengröße" value={s.nodeSize} min={0.4} max={2.5} step={0.05} format={(v) => `${v.toFixed(2)}×`} onChange={(v) => onChange({ nodeSize: v })} />
          <Range label="Linienstärke" value={s.linkWidth} min={0.2} max={3} step={0.1} format={(v) => `${v.toFixed(1)}×`} onChange={(v) => onChange({ linkWidth: v })} />
        </Section>
        <Section title="Kräfte">
          <Range label="Zentrum" value={s.center} min={0} max={1} step={0.01} format={pct} onChange={(v) => onChange({ center: v })} />
          <Range label="Abstoßung" value={s.repel} min={0} max={1} step={0.01} format={pct} onChange={(v) => onChange({ repel: v })} />
          <Range label="Verbindungskraft" value={s.linkStrength} min={0} max={1} step={0.01} format={pct} onChange={(v) => onChange({ linkStrength: v })} />
          <Range label="Verbindungslänge" value={s.linkDistance} min={0} max={1} step={0.01} format={pct} onChange={(v) => onChange({ linkDistance: v })} />
        </Section>
      </div>
    </aside>
  )
}

const pct = (v: number): string => `${Math.round(v * 100)} %`

function Section({ title, children }: { title: string; children: React.ReactNode }): React.JSX.Element {
  const [open, setOpen] = useState(true)
  const id = useId()
  return (
    <section className="gx-section">
      <button className="gx-section-head" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
        <IconChevronDown size={16} strokeWidth={1.5} aria-hidden="true" className="gx-chevron" />
        {title}
      </button>
      <div id={id} className="gx-section-body" hidden={!open}>
        {children}
      </div>
    </section>
  )
}

function Toggle({ label, checked, onChange, aria }: { label: React.ReactNode; checked: boolean; onChange: (v: boolean) => void; aria?: string }): React.JSX.Element {
  const id = useId()
  return (
    <div className="gx-toggle">
      <span id={id} className="gx-toggle-label">
        {label}
      </span>
      <button className="switch" role="switch" aria-checked={checked} aria-labelledby={aria ? undefined : id} aria-label={aria} onClick={() => onChange(!checked)} />
    </div>
  )
}

function Range(p: { label: string; value: number; min: number; max: number; step: number; format: (v: number) => string; onChange: (v: number) => void }): React.JSX.Element {
  const id = useId()
  return (
    <div className="gx-range">
      <div className="gx-range-row">
        <label htmlFor={id}>{p.label}</label>
        <output htmlFor={id} className="gx-num">
          {p.format(p.value)}
        </output>
      </div>
      <input id={id} type="range" min={p.min} max={p.max} step={p.step} value={p.value} onChange={(e) => p.onChange(Number(e.target.value))} />
    </div>
  )
}
