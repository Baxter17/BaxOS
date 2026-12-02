import type { Task } from './types'
import type { FlowStep, FlowStepState, ShipPhase } from './implementTypes'

/*
 * Ablauf einer Umsetzung als Schritte für die rechte Leiste: Umsetzung, Projektprüfung, Prüfung und Kritik,
 * Push, Prüfungen von GitHub, Zusammengeführt. Reine Funktion aus dem Stand der Aufgabe, ohne Modell.
 */

const ORDER: ShipPhase[] = ['pruefen', 'push', 'pr', 'warten', 'zusammenfuehren', 'fertig']
/** Schritt der Leiste, zu dem eine Phase gehört. */
const STEP_OF: Record<Exclude<ShipPhase, 'offen' | 'fertig'>, 'push' | 'github' | 'zusammengefuehrt'> = { pruefen: 'push', push: 'push', pr: 'github', warten: 'github', zusammenfuehren: 'zusammengefuehrt' }

export function flowSteps(task: Task): FlowStep[] {
  const im = task.implement
  if (!im) return []
  const s = task.status
  const stopped = !!task.interrupted || s === 'fehler' || s === 'verworfen'
  const running = s === 'ausfuehrung' || s === 'nachbessern'
  // ANHALTEN: angehalten in der Umsetzung oder in der Prüfung, wartet auf „Fortsetzen“.
  const haltStep = s === 'angehalten' ? task.halt?.step : undefined
  const attempt = Math.max(1, task.attempts)
  const gate = im.gate
  const ship = im.ship

  // 1. Umsetzung
  let umsetzung: FlowStepState = 'open'
  let uNote: string | undefined
  if (running) {
    umsetzung = task.paused ? 'wait' : 'now'
    uNote = task.paused ? 'wartet auf dich' : attempt > 1 ? `Nachbesserung ${attempt - 1}` : undefined
  } else if (haltStep === 'planung' || haltStep === 'ausfuehrung') {
    umsetzung = 'wait'
    uNote = 'angehalten'
  } else if (s === 'pruefung' || s === 'freigegeben' || s === 'eskaliert' || (s === 'wartet' && !!task.result)) umsetzung = 'done'
  else if (stopped && task.failedStep === 'ausfuehrung') umsetzung = 'failed'
  else if (task.result) umsetzung = 'done'

  // 2. Projektprüfung durch BaxOS
  let projekt: FlowStepState = 'open'
  let pNote: string | undefined
  if (gate) {
    const current = gate.round === attempt && !running
    if (!current) {
      projekt = 'open'
      if (gate.state === 'rot') pNote = 'war rot, Nachbesserung läuft'
    } else if (gate.state === 'laeuft') projekt = stopped ? 'failed' : 'now'
    else if (gate.state === 'ok') projekt = 'done'
    else if (gate.state === 'keine') {
      projekt = 'wait'
      pNote = 'keine Prüfbefehle'
    } else {
      projekt = 'failed'
      pNote = `${gate.problems.length || gate.runs.filter((r) => !r.ok).length} Befund${(gate.problems.length || gate.runs.filter((r) => !r.ok).length) === 1 ? '' : 'e'}`
    }
    if (gate.state === 'ok' && current) pNote = gate.runs.length ? `${gate.runs.length} Befehl${gate.runs.length === 1 ? '' : 'e'} grün` : undefined
  }

  // 3. Prüfung und Kritik der Pipeline (läuft nur nach grüner Projektprüfung)
  let pruefung: FlowStepState = 'open'
  const gateOk = gate?.round === attempt && (gate.state === 'ok' || gate.state === 'keine')
  if (s === 'pruefung' && gateOk) pruefung = task.paused ? 'wait' : 'now'
  else if (haltStep === 'pruefung' || haltStep === 'kritik') pruefung = 'wait'
  else if (s === 'freigegeben') pruefung = 'done'
  else if (s === 'eskaliert' && gateOk) pruefung = 'failed'
  else if (stopped && gateOk && (task.failedStep === 'pruefung' || task.failedStep === 'kritik')) pruefung = 'failed'

  // 4. bis 6. Push, GitHub, Zusammengeführt
  const tail: FlowStep[] = []
  const mk = (id: 'push' | 'github' | 'zusammengefuehrt', label: string): FlowStep => ({ id, label, state: 'open' })
  const push = mk('push', 'Push')
  const github = mk('github', 'Prüfungen von GitHub')
  const merged = mk('zusammengefuehrt', 'Zusammengeführt')
  tail.push(push, github, merged)
  if (!im.merge) {
    for (const t of tail) t.state = 'off'
    merged.note = 'machst du selbst'
  } else if (ship) {
    const at = ship.phase === 'offen' ? (ship.stoppedAt ?? 'pruefen') : ship.phase
    const reached = at === 'fertig' ? 'fertig' : STEP_OF[at]
    const idx = (id: string): number => (id === 'push' ? 0 : id === 'github' ? 1 : id === 'zusammengefuehrt' ? 2 : 3)
    // Hielt es beim Abwarten trotz grüner Prüfungen (Durchsicht verlangt, Zielzweig weiter), hängt es am Zusammenführen.
    const checksOk = ship.checks?.state === 'gruen' || ship.checks?.state === 'keine'
    const cur = reached === 'fertig' ? 3 : ship.phase === 'offen' && at === 'warten' && checksOk ? 2 : idx(reached)
    tail.forEach((t, i) => {
      if (i < cur) t.state = 'done'
      else if (i === cur) t.state = ship.phase === 'offen' ? (i === 2 ? 'wait' : 'failed') : 'now'
    })
    if (ship.phase === 'fertig') merged.note = im.target
    if (ship.phase === 'offen') (tail[Math.min(cur, 2)] as FlowStep).note = ship.prUrl ? 'Pull Request offen' : 'nichts gepusht'
    if (ship.checks && (at === 'warten' || at === 'zusammenfuehren' || at === 'fertig')) {
      const c = ship.checks
      github.note = c.state === 'keine' ? 'keine, eigene Prüfung gilt' : c.state === 'gruen' ? `${c.total} grün` : c.state === 'rot' ? `${c.failed.length} rot` : `${c.pending.length} laufen`
    }
    if (at === 'pr' && ship.phase !== 'offen') github.note = 'Pull Request wird angelegt'
  } else if (s === 'freigegeben' && task.approval === 'nutzer') {
    // Von Thomas selbst freigegeben (nach einer Eskalation): kein Zusammenführen durch BaxOS.
    for (const t of tail) t.state = 'off'
    merged.note = 'machst du selbst'
  }

  return [
    { id: 'umsetzung', label: 'Umsetzung', state: umsetzung, ...(uNote ? { note: uNote } : {}) },
    { id: 'projektpruefung', label: 'Projektprüfung', state: projekt, ...(pNote ? { note: pNote } : {}) },
    { id: 'pruefung', label: 'Prüfung und Kritik', state: pruefung },
    ...tail
  ]
}

/** Position einer Phase, für „nicht zurückfallen“ beim Fortsetzen. */
export const phaseIndex = (p: ShipPhase): number => (p === 'offen' ? -1 : ORDER.indexOf(p))
