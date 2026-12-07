import { useCallback, useEffect, useState } from 'react'
import { agenda, dayOf, shiftDay, timeOf, type AgendaDay } from '../../shared/agenda'
import type { CalEvent, CalendarView, EventInput } from '../../shared/types'
import { InfoTip, PageHeader } from './ui'
import { IconPlus, IconRotateCw } from './icons'

const DAYS = 14
const dayTitle = new Intl.DateTimeFormat('de-DE', { weekday: 'long', day: 'numeric', month: 'long' })
const asDate = (key: string): Date => new Date(`${key}T12:00:00`)

/** Termine der nächsten Tage laden, mit Aktualisierung bei Änderungen. */
export function useAgenda(days: number): { view: CalendarView | null; days: AgendaDay[]; today: string; reload: (force?: boolean) => void } {
  const [view, setView] = useState<CalendarView | null>(null)
  const today = dayOf(Date.now())
  const reload = useCallback(
    (force = false) => {
      const from = new Date(`${today}T00:00:00`).getTime()
      void window.bax.calendarList(from, from + (days + 1) * 86_400_000, force).then(setView)
    },
    [today, days]
  )
  useEffect(() => {
    reload()
    return window.bax.onCalendarChanged(() => reload())
  }, [reload])
  return { view, days: view ? agenda(view.events, today, days) : [], today, reload }
}

export function dayLabel(key: string, today: string): string {
  const name = dayTitle.format(asDate(key))
  return key === today ? `Heute · ${name}` : key === shiftDay(today, 1) ? `Morgen · ${name}` : name
}

const empty = (date: string): EventInput => ({ title: '', date, start: '09:00', end: '10:00', allDay: false, location: '' })

function inputOf(e: CalEvent): EventInput {
  if (e.allDay) {
    const last = shiftDay(e.end, -1)
    return { title: e.title, date: e.start, endDate: last > e.start ? last : undefined, allDay: true, location: e.location ?? '', description: e.description }
  }
  const s = Date.parse(e.start)
  const en = Date.parse(e.end)
  const endDay = dayOf(en)
  return { title: e.title, date: dayOf(s), endDate: endDay !== dayOf(s) && timeOf(en) !== '00:00' ? endDay : undefined, start: timeOf(s), end: timeOf(en), allDay: false, location: e.location ?? '', description: e.description }
}

export function Termine({ onOpenConnections }: { onOpenConnections: () => void }): React.JSX.Element {
  const { view, days, today, reload } = useAgenda(DAYS)
  const [form, setForm] = useState<{ id?: string; input: EventInput } | null>(null)
  const [msg, setMsg] = useState('')
  const [saving, setSaving] = useState(false)
  const [confirm, setConfirm] = useState('')
  const editable = !!view?.editable

  const save = (): void => {
    if (!form || saving) return
    setSaving(true)
    setMsg('')
    const job = form.id ? window.bax.calendarUpdate(form.id, form.input) : window.bax.calendarCreate(form.input)
    void job
      .then((err) => {
        setMsg(err)
        if (!err) setForm(null)
      })
      .finally(() => setSaving(false))
  }
  const remove = (id: string): void => {
    setConfirm('')
    void window.bax.calendarDelete(id).then(setMsg)
  }
  const set = (patch: Partial<EventInput>): void => setForm((f) => (f ? { ...f, input: { ...f.input, ...patch } } : f))

  return (
    <>
      <PageHeader
        crumb="Werkzeuge / Termine"
        title="Termine"
        bar={
          <>
            {editable && (
              <button className="btn primary" onClick={() => setForm({ input: empty(today) })} disabled={!!form}>
                <IconPlus size={16} strokeWidth={1.5} aria-hidden="true" />
                Neuer Termin
              </button>
            )}
            <button className="btn ghost" onClick={() => reload(true)}>
              <IconRotateCw size={16} strokeWidth={1.5} aria-hidden="true" />
              Neu laden
            </button>
          </>
        }
      />
      <div className="scroll">
        <div className="agenda">
          {!view && (
            <p className="muted" role="status">
              Lädt
            </p>
          )}
          {view?.source === 'none' && (
            <div className="panel card">
              <h2>Kein Kalender verbunden</h2>
              <button className="btn self-start" onClick={onOpenConnections}>
                Kalender verbinden
              </button>
            </div>
          )}
          {view && view.source === 'ics' && (
            <p className="muted ov-empty">
              Nur lesen{view.at ? `, Stand ${timeOf(Date.parse(view.at))} Uhr` : ''}
              <InfoTip label="Hinweis zum Lesen" text="Über die iCal-Adresse kann BaxOS nur lesen. Zum Anlegen und Ändern melde dich unter Verbindungen mit Google an." />
              <button className="btn compact" onClick={onOpenConnections}>
                Mit Google verbinden
              </button>
            </p>
          )}
          {(msg || view?.error) && (
            <p className="error-text" role="alert">
              {msg || view?.error}
            </p>
          )}
          {form && <EventForm form={form} saving={saving} onChange={set} onSave={save} onCancel={() => setForm(null)} />}
          {view && view.source !== 'none' && (
            <ol className="days" aria-label={`Termine der nächsten ${DAYS} Tage`}>
              {days.map((d) => (
                <li key={d.date} className="day" aria-current={d.date === today ? 'date' : undefined}>
                  <h2 className="day-head">
                    {d.date === today && <span className="dot" aria-hidden="true" style={{ background: 'var(--accent)' }} />}
                    {dayLabel(d.date, today)}
                  </h2>
                  {d.items.length === 0 && <p className="muted day-free">Keine Termine</p>}
                  {d.items.length > 0 && (
                    <ul className="events">
                      {d.items.map((it) => (
                        <li key={`${it.event.id}-${it.time}`} className="event">
                          <span className="event-time num">{it.time}</span>
                          <span className="event-body">
                            <span className="event-title">{it.event.title}</span>
                            {it.event.location && <span className="muted event-loc">{it.event.location}</span>}
                          </span>
                          {it.event.editable && editable && (
                            <span className={confirm === it.event.id ? 'event-actions' : 'event-actions row-tools'}>
                              {confirm === it.event.id ? (
                                <>
                                  <span className="muted">Wirklich löschen?</span>
                                  <button className="btn danger compact" onClick={() => remove(it.event.id)}>
                                    Löschen
                                  </button>
                                  <button className="btn ghost compact" onClick={() => setConfirm('')}>
                                    Abbrechen
                                  </button>
                                </>
                              ) : (
                                <>
                                  <button className="btn ghost compact" onClick={() => setForm({ id: it.event.id, input: inputOf(it.event) })}>
                                    Bearbeiten
                                  </button>
                                  <button className="btn ghost compact" onClick={() => setConfirm(it.event.id)}>
                                    Löschen
                                  </button>
                                </>
                              )}
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>
    </>
  )
}

function EventForm({ form, saving, onChange, onSave, onCancel }: { form: { id?: string; input: EventInput }; saving: boolean; onChange: (p: Partial<EventInput>) => void; onSave: () => void; onCancel: () => void }): React.JSX.Element {
  const i = form.input
  return (
    <form
      className="panel card event-form"
      aria-label={form.id ? 'Termin bearbeiten' : 'Neuer Termin'}
      onSubmit={(e) => {
        e.preventDefault()
        onSave()
      }}
      onKeyDown={(e) => e.key === 'Escape' && onCancel()}
    >
      <h2>{form.id ? 'Termin bearbeiten' : 'Neuer Termin'}</h2>
      <div className="secret">
        <label htmlFor="ev-title">Titel</label>
        <input id="ev-title" autoFocus value={i.title} onChange={(e) => onChange({ title: e.target.value })} placeholder="Zahnarzt" />
      </div>
      <div className="secret">
        <label htmlFor="ev-date">Datum</label>
        <input id="ev-date" className="date" type="date" value={i.date} onChange={(e) => onChange({ date: e.target.value })} />
        <span className="field-label inline-label" id="ev-allday-label">
          ganztägig
        </span>
        <button type="button" className="switch" role="switch" aria-checked={i.allDay} aria-labelledby="ev-allday-label" onClick={() => onChange({ allDay: !i.allDay, start: i.start ?? '09:00', end: i.end ?? '10:00' })} />
      </div>
      {!i.allDay && (
        <div className="secret">
          <label htmlFor="ev-start">Uhrzeit</label>
          <input id="ev-start" className="time" type="time" value={i.start ?? ''} onChange={(e) => onChange({ start: e.target.value })} />
          <span className="muted">bis</span>
          <input id="ev-end" className="time" type="time" aria-label="Ende" value={i.end ?? ''} onChange={(e) => onChange({ end: e.target.value })} />
          {i.start && i.end && i.end <= i.start && !i.endDate && <span className="muted">endet am Folgetag</span>}
        </div>
      )}
      <div className="secret">
        <label htmlFor="ev-loc">Ort</label>
        <input id="ev-loc" value={i.location ?? ''} onChange={(e) => onChange({ location: e.target.value })} placeholder="optional" />
      </div>
      <div className="change-actions">
        <button className="btn primary" type="submit" disabled={saving || !i.title.trim() || !i.date}>
          {form.id ? 'Änderung speichern' : 'Termin anlegen'}
        </button>
        <button className="btn ghost" type="button" onClick={onCancel}>
          Abbrechen
        </button>
      </div>
    </form>
  )
}
