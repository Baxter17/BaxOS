import { describe, expect, it } from 'vitest'
import { budgetUse, explainError, explainLines, taskSteps, validModel } from '../src/renderer/src/labels'
import { LOGIN_ARGS, readLogin } from '../src/main/health'
import type { Task } from '../src/shared/types'

const plan = { komplexitaet: 'M' as const, modell: 'standard' as const, kriterien: ['A'], auftrag: 'x' }
const t = (p: Partial<Task>): Task => ({ id: '1', team: 'coding', text: 'x', status: 'ausfuehrung', attempts: 1, tokens: 0, budget: 100, createdAt: '', plan, ...p })
const view = (x: Task): string => taskSteps(x).map((s) => `${s.label}:${s.state}${s.note ? `(${s.note})` : ''}`).join(' | ')

describe('Ablauf der Aufgabe', () => {
  it('Schritt 4 heißt „Prüfung bestanden“, bis Thomas freigibt', () => {
    const ws = { projectId: 'p', project: 'App', branch: 'baxos/1' }
    expect(view(t({ status: 'freigegeben', approval: 'pruefung' }))).toBe('Plan:done | Ausführung:done | Prüfung:done | Prüfung bestanden:done')
    expect(view(t({ status: 'freigegeben', approval: 'pruefung', workspace: ws }))).toBe('Plan:done | Ausführung:done | Prüfung:done | Prüfung bestanden:wait(Freigabe durch dich offen)')
    expect(view(t({ status: 'freigegeben', approval: 'nutzer' }))).toBe('Plan:done | Ausführung:done | Prüfung:done | Freigegeben:done')
  })
  it('laufend, pausiert, durch Neustart beendet, gescheitert', () => {
    expect(view(t({ status: 'ausfuehrung' }))).toBe('Plan:done | Ausführung:now | Prüfung:open | Prüfung bestanden:open')
    expect(view(t({ status: 'ausfuehrung', paused: { reason: 'Freigabe für einen Befehl', since: '' } }))).toContain('Ausführung:wait(wartet auf dich: Freigabe für einen Befehl)')
    expect(view(t({ status: 'wartet', paused: { reason: 'Wartet auf deine Freigabe im Master.', since: '' } }))).toBe('Plan:done | Ausführung:wait(Wartet auf deine Freigabe im Master.) | Prüfung:open | Prüfung bestanden:open')
    expect(view(t({ status: 'wartet', result: 'r', verdict: { pass: false, verletzt: [], hinweise: '' }, paused: { reason: 'Budget', since: '' } }))).toContain('Prüfung:wait(wartet auf dich: Budget)')
    expect(view(t({ status: 'ausfuehrung', interrupted: true }))).toContain('Ausführung:stopped(durch Neustart beendet)')
    expect(view(t({ status: 'fehler', failedStep: 'kritik' }))).toContain('Prüfung:failed(gescheitert in der Kritik)')
    expect(view(t({ status: 'wartet' }))).toContain('Prüfung:wait(wartet auf dich)')
    expect(view(t({ status: 'verworfen' }))).toBe('Plan:open | Ausführung:open | Prüfung:open | Prüfung bestanden:open')
  })
  it('Kritik steckt in Schritt 3, ohne die vier Schritte zu sprengen', () => {
    const s = taskSteps(t({ status: 'pruefung', critiques: [{ blickwinkel: 'Nutzer', urteil: 'ok', punkte: [] }] }))
    expect(s).toHaveLength(4)
    expect(s[2]).toEqual({ label: 'Prüfung und Kritik', state: 'now' })
    expect(taskSteps(t({ plan: { ...plan, kritiker: [{ blickwinkel: 'Sicherheit' }] } }))[2].label).toBe('Prüfung und Kritik')
  })
})

describe('Verbrauch nach dem Wert der Bremse', () => {
  it('Kosten vor Token', () => {
    expect(budgetUse(t({ costUsd: 0.5, budgetUsd: 2, tokens: 900 }))).toMatchObject({ share: 25, text: '25 % des Budgets dieser Aufgabe' })
    expect(budgetUse(t({ costUsd: 0.5, budgetUsd: 2, tokens: 900 })).detail).toMatch(/0,50.*\$.*2,00/)
    expect(budgetUse(t({ costUsd: 9, budgetUsd: 2 })).share).toBe(100)
    expect(budgetUse(t({ tokens: 40, budget: 100 })).share).toBe(40)
  })
})

describe('Klartext statt Kennung', () => {
  it('übersetzt bekannte Kennungen, die Kennung bleibt in den Details', () => {
    expect(explainError('Lauf abgebrochen (error_max_turns).')).toEqual({ main: expect.stringMatching(/mehr Schritte als erlaubt/), details: 'Lauf abgebrochen (error_max_turns).' })
    expect(explainError('API Error: 529 overloaded').main).toMatch(/überlastet/)
    expect(explainError('Der Agent-Prozess wurde unerwartet beendet.')).toEqual({ main: 'Der Agent-Prozess wurde unerwartet beendet.', details: '' })
    const m = explainLines('„Aufgabe“\nLauf abgebrochen (error_during_execution).')
    expect(m.main).toBe('„Aufgabe“\nBeim Ausführen ist ein Fehler aufgetreten. Versuch es noch einmal.')
    expect(m.details).toContain('error_during_execution')
  })
})

describe('Modelle und Anmeldung', () => {
  it('nur Kurznamen des SDK oder volle Kennungen', () => {
    for (const ok of ['fable', 'opus', 'sonnet', 'haiku', 'claude-sonnet-4-5', 'claude-opus-4-1-20250805']) expect(validModel(ok)).toBe(true)
    for (const bad of ['', 'gpt-4o', 'sonnet; rm -rf ~', 'claude-', 'Claude-Opus']) expect(validModel(bad)).toBe(false)
  })
  it('startet die offizielle Anmeldung und deutet ihr Ende', () => {
    expect(LOGIN_ARGS).toEqual(['auth', 'login', '--claudeai'])
    expect(readLogin({ code: 0, stdout: '' })).toBe('')
    expect(readLogin({ code: 1, stdout: '', timedOut: true })).toMatch(/nicht abgeschlossen/)
    expect(readLogin({ code: 1, stdout: '', missing: true })).toMatch(/nicht auffindbar/)
    expect(readLogin({ code: 2, stdout: '' })).toMatch(/nicht geklappt/)
  })
})

describe('Neustart vor Fehler', () => {
  it('eine durch Neustart beendete Aufgabe gilt nicht als gescheitert', () => {
    expect(view(t({ status: 'fehler', interrupted: true, failedStep: 'ausfuehrung' }))).toContain('Ausführung:stopped(durch Neustart beendet)')
  })
})

describe('Git-Fehler im Klartext', () => {
  it('fehlendes Repo und abgelehnter Zugriff', () => {
    expect(explainError("Push fehlgeschlagen: fatal: 'origin' does not appear to be a git repository").main).toMatch(/kein erreichbares Repo/)
    expect(explainError('remote: Permission denied. fatal: Authentication failed for https://github.com/x').main).toMatch(/Token/)
  })
})
