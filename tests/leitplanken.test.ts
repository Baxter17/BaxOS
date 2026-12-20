import { describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { hookHinzu, LATTE_STANDARD, latteCheck, latteZahl, leerLeitplanken, leitplankenLesen, leitplankenPrompt, leitplankenSetzen, regelAendern, regelHinzu, zeitenLesen, type Leitplanken } from '../src/shared/leitplanken'
import { LeitplankenStore, registerLeitplanken } from '../src/main/leitplanken'
import { bewertungPrompt, unterLatte, URTEIL_FERTIG } from '../src/shared/videoBewertung'
import { executorSystem, HOOK_RULE } from '../src/main/prompts'
import { TEAMS } from '../src/shared/types'

const ok = (r: Leitplanken | string): Leitplanken => {
  if (typeof r === 'string') throw new Error(r)
  return r
}

describe('Leitplanken: Prüfen der Eingaben', () => {
  it('Standard: leer, Latte 8/7, Posting 18:00 ohne Automatik', () => {
    const l = leitplankenLesen(undefined)
    expect(l).toEqual({ regeln: [], hooks: [], latte: LATTE_STANDARD, posting: { zeiten: ['18:00'], auto: false, kanaele: ['tiktok', 'instagram'] } })
    expect(leerLeitplanken()).toEqual(l)
  })

  it('Regeln: getrimmt, ohne Doppelte, höchstens 300 Zeichen und 60 Stück', () => {
    let l = ok(regelHinzu(leerLeitplanken(), '  Hook in der ersten   Sekunde mit Zahl  ', 'r-1', '2026-12-19'))
    expect(l.regeln[0]).toEqual({ id: 'r-1', text: 'Hook in der ersten Sekunde mit Zahl', aktiv: true, at: '2026-12-19' })
    expect(regelHinzu(l, 'hook in der ersten sekunde mit zahl.', 'r-2', '')).toBe('Diese Regel gibt es schon.')
    expect(regelHinzu(l, '   ', 'r-3', '')).toBe('Die Regel ist leer.')
    l = ok(regelHinzu(l, 'x'.repeat(400), 'r-4', ''))
    expect(l.regeln[0].text).toHaveLength(300)
    for (let i = 0; i < 58; i++) l = ok(regelHinzu(l, `Regel ${i}`, `r-${i + 10}`, ''))
    expect(l.regeln).toHaveLength(60)
    expect(regelHinzu(l, 'Noch eine', 'r-99', '')).toMatch(/Höchstens 60/)
  })

  it('Regel ändern und abschalten, nicht leer und nicht doppelt', () => {
    let l = ok(regelHinzu(leerLeitplanken(), 'Nie mehr als 6 Wörter pro Untertitel', 'r-1', ''))
    l = ok(regelHinzu(l, 'Logo nur am Ende', 'r-2', ''))
    l = ok(regelAendern(l, 'r-1', { aktiv: false }))
    expect(l.regeln.find((r) => r.id === 'r-1')?.aktiv).toBe(false)
    expect(regelAendern(l, 'r-1', { text: ' ' })).toBe('Die Regel ist leer.')
    expect(regelAendern(l, 'r-1', { text: 'logo nur am ende' })).toBe('Diese Regel gibt es schon.')
    expect(regelAendern(l, 'gibtsnicht', { aktiv: true })).toBe('Diese Regel gibt es nicht.')
  })

  it('Hooks: höchstens 200 Zeichen, ohne Doppelte, bei mehr als 200 fällt der älteste weg', () => {
    let l = ok(hookHinzu(leerLeitplanken(), { text: ` ${'h'.repeat(250)} `, notiz: '  Formel  ', von: 'marketing' }, 'h-0', ''))
    expect(l.hooks[0]).toMatchObject({ text: 'h'.repeat(200), notiz: 'Formel', von: 'marketing' })
    expect(hookHinzu(l, { text: 'H'.repeat(200), von: 'du' }, 'h-x', '')).toBe('Diesen Hook gibt es schon.')
    for (let i = 1; i <= 200; i++) l = ok(hookHinzu(l, { text: `Hook ${i}`, von: 'du' }, `h-${i}`, ''))
    expect(l.hooks).toHaveLength(200)
    expect(l.hooks[0].id).toBe('h-200')
    expect(l.hooks.some((h) => h.id === 'h-0')).toBe(false)
  })

  it('Latte: 1 bis 10 in halben Schritten, auch mit Komma; Ungültiges bleibt beim alten Wert', () => {
    expect(latteZahl(7.3, 8)).toBe(7.5)
    expect(latteZahl('6,5', 8)).toBe(6.5)
    expect(latteZahl(12, 8)).toBe(10)
    expect(latteZahl(0, 8)).toBe(1)
    expect(latteZahl('viel', 8)).toBe(8)
    const l = leitplankenSetzen(leerLeitplanken(), { latte: { gesamt: '8,5', kriterium: 'x', safeZone: false }, posting: { auto: true } })
    expect(l.latte).toEqual({ gesamt: 8.5, kriterium: 7, safeZone: false, quellen: true })
    expect(l.posting).toEqual({ zeiten: ['18:00'], auto: true, kanaele: ['tiktok', 'instagram'] })
  })

  it('Posting-Zeiten: HH:MM, ohne Doppelte, sortiert, höchstens 6', () => {
    expect(zeitenLesen(['18:00', '9:05', '18:00', '25:00', 'abends', 7, '07:30'])).toEqual(['07:30', '09:05', '18:00'])
    expect(zeitenLesen(['01:00', '02:00', '03:00', '04:00', '05:00', '06:00', '07:00'])).toHaveLength(6)
  })

  it('Gespeicherten Stand säubern: kaputte Einträge, fremde Absender und Doppelte fallen weg', () => {
    const l = leitplankenLesen({
      regeln: [{ id: 'a', text: 'Regel', aktiv: false, at: '' }, { id: 'b', text: 'regel' }, { text: 'ohne id' }, null],
      hooks: [{ id: 'h', text: 'Hook', von: 'boese' }, { id: 'i', text: 'Zweiter', von: 'content' }],
      latte: { gesamt: 99 },
      posting: { zeiten: ['20:00'], auto: 'ja' }
    })
    expect(l.regeln).toEqual([{ id: 'a', text: 'Regel', aktiv: false, at: '' }])
    expect(l.hooks.map((h) => h.von)).toEqual(['du', 'content'])
    expect(l.latte.gesamt).toBe(10)
    expect(l.posting).toEqual({ zeiten: ['20:00'], auto: false, kanaele: ['tiktok', 'instagram'] })
  })
})

describe('Leitplanken: Mindestlatte', () => {
  const b = (gesamt: number, noten: Record<string, number>, safeZone?: { ok: boolean }) => ({ gesamt, kriterien: Object.entries(noten).map(([name, note]) => ({ name, note })), ...(safeZone ? { safeZone } : {}) })

  it('ohne Bewertung nicht erreicht', () => {
    expect(latteCheck(undefined, LATTE_STANDARD)).toEqual({ ok: false, fehlt: ['Noch keine Bewertung'] })
  })

  it('nennt Gesamt und schwache Kriterien mit Komma', () => {
    const r = latteCheck(b(6.5, { Hook: 8, Energie: 6, Lesbarkeit: 7 }), LATTE_STANDARD)
    expect(r.ok).toBe(false)
    expect(r.fehlt).toEqual(['Gesamt 6,5 statt mindestens 8', 'Energie 6 statt mindestens 7'])
    expect(latteCheck(b(8, { Hook: 7.5 }), { ...LATTE_STANDARD, kriterium: 7.5 }).ok).toBe(true)
    expect(latteCheck(b(8.4, { Hook: 7.2 }), { ...LATTE_STANDARD, gesamt: 8.5, kriterium: 7.5 }).fehlt).toEqual(['Gesamt 8,4 statt mindestens 8,5', 'Hook 7,2 statt mindestens 7,5'])
  })

  it('Safe-Zone und Quellen nur, wenn die Latte sie verlangt', () => {
    const gut = { Hook: 9, Energie: 9 }
    expect(latteCheck(b(9, gut, { ok: false }), LATTE_STANDARD).fehlt).toEqual(['Safe-Zone verletzt'])
    expect(latteCheck(b(9, gut, { ok: false }), { ...LATTE_STANDARD, safeZone: false }).ok).toBe(true)
    // Kein Reel: keine Safe-Zone-Prüfung, gilt als sauber.
    expect(latteCheck(b(9, gut), LATTE_STANDARD).ok).toBe(true)
    expect(latteCheck(b(9, gut), LATTE_STANDARD, false).fehlt).toEqual(['Fakten ohne bestätigte Quelle'])
    expect(latteCheck(b(9, gut), LATTE_STANDARD, true).ok).toBe(true)
    expect(latteCheck(b(9, gut), { ...LATTE_STANDARD, quellen: false }, false).ok).toBe(true)
  })

  it('unter der Latte: aus „fertig“ wird „nachbessern“, die Punkte stehen dabei, nie eine Sperre', () => {
    const text = `Kritiker, Runde 1: Gesamtnote 7,5 von 10.\n${URTEIL_FERTIG}`
    const neu = unterLatte(text, ['Gesamt 7,5 statt mindestens 8'], false)
    expect(neu).not.toContain(URTEIL_FERTIG)
    expect(neu).toContain('Urteil: nachbessern. Das Video liegt unter der Mindestlatte')
    expect(neu).toContain('video_bewerten noch einmal')
    expect(neu).toMatch(/Mindestlatte nicht erreicht \(vor dem Posten nötig\):\n- Gesamt 7,5 statt mindestens 8$/)
    const letzte = unterLatte(text, ['Gesamt 7,5 statt mindestens 8'], true)
    expect(letzte).toContain('letzte Bewertung')
    expect(letzte).toContain('„Offen“')
    expect(unterLatte(text, [], true)).toBe(text)
  })
})

describe('Leitplanken: Block für die Prompts', () => {
  const mit = (): Leitplanken => {
    let l = ok(regelHinzu(leerLeitplanken(), 'Hook in der ersten Sekunde mit Zahl', 'r-1', '2026-12-01'))
    l = ok(regelHinzu(l, 'Abgeschaltete Regel', 'r-2', '2026-12-02'))
    l = ok(regelAendern(l, 'r-2', { aktiv: false }))
    for (let i = 0; i < 20; i++) l = ok(hookHinzu(l, { text: `Hook ${i}`, ...(i === 19 ? { notiz: 'Zahl vorn' } : {}), von: 'marketing' }, `h-${i}`, `2026-12-${String(i + 1).padStart(2, '0')}`))
    return l
  }

  it('Marketing und Content: aktive Regeln, 15 neueste Hooks, Latte', () => {
    const t = leitplankenPrompt(mit(), 'marketing')
    expect(t).toContain('- Hook in der ersten Sekunde mit Zahl')
    expect(t).not.toContain('Abgeschaltete Regel')
    expect(t).toContain('„Hook 19“ (Zahl vorn)')
    expect(t).toContain('„Hook 5“')
    expect(t).not.toContain('„Hook 4“')
    expect(t.match(/^- „Hook/gm)).toHaveLength(15)
    expect(t).toContain('Mindestlatte für Videos: Gesamtnote mindestens 8, jedes Kriterium mindestens 7, Safe-Zone sauber, jeder Fakt mit bestätigter Quelle.')
    expect(leitplankenPrompt(mit(), 'content')).toBe(t)
  })

  it('Kritiker: Regeln und Latte, keine Hooks', () => {
    const t = leitplankenPrompt(mit(), 'kritiker')
    expect(t).toContain('- Hook in der ersten Sekunde mit Zahl')
    expect(t).not.toContain('Hook 19')
    expect(t).toContain('Mindestlatte vor dem Posten: Gesamtnote mindestens 8')
    expect(t).toContain('„nachbessern“')
  })

  it('ohne Regeln und Hooks nur die Latte (halbe Noten mit Komma)', () => {
    const l = leitplankenSetzen(leerLeitplanken(), { latte: { gesamt: 8.5, safeZone: false, quellen: false } })
    expect(leitplankenPrompt(l, 'content')).toBe('Mindestlatte für Videos: Gesamtnote mindestens 8,5, jedes Kriterium mindestens 7. Darunter wird nicht gepostet. Plan und bau so, dass der Kritiker (video_bewerten) sie erreicht.')
  })

  it('der Kritiker bekommt den Block im Auftrag', () => {
    const block = leitplankenPrompt(mit(), 'kritiker')
    const p = bewertungPrompt({ blaetter: [{ datei: 'b1.jpg', von: 0, bis: 4, abstand: 0.5 }], dauer: 15, hochformat: true, vergleich: [], runde: 1, leitplanken: block })
    expect(p).toContain(block)
  })

  it('Marketing und Content kennen hook_speichern, andere Teams nicht', () => {
    const team = (id: string) => TEAMS.find((t) => t.id === id)!
    expect(executorSystem(team('marketing'), '/vault', [])).toContain(HOOK_RULE)
    expect(executorSystem(team('content'), '/vault', [])).toContain(HOOK_RULE)
    expect(executorSystem(team('coding'), '/vault', [])).not.toContain('hook_speichern')
    const worker = readFileSync(join(__dirname, '..', 'src', 'main', 'agentWorker.ts'), 'utf8')
    expect(worker).toContain("tool('hook_speichern'")
    const index = readFileSync(join(__dirname, '..', 'src', 'main', 'index.ts'), 'utf8')
    expect(index).toContain("if (ev.method === 'hook_speichern')")
  })
})

describe('Leitplanken: Ablage', () => {
  const dir = (): string => join(mkdtempSync(join(tmpdir(), 'leit-')), 'studio')

  it('speichert in studio/leitplanken.json und liest wieder', () => {
    const d = dir()
    let n = 0
    const s = new LeitplankenStore(d, () => n++)
    expect(s.get().regeln).toEqual([])
    const r = s.regelAdd('Hook in der ersten Sekunde mit Zahl')
    expect(typeof r).not.toBe('string')
    expect(s.hookAdd('3 Fehler, die dich 10.000 € kosten', 'Zahl vorn', 'marketing')).not.toBeTypeOf('string')
    s.set({ latte: { gesamt: 7.5 }, posting: { zeiten: ['19:30', '12:00'], auto: true } })
    expect(n).toBe(3)
    expect(existsSync(join(d, 'leitplanken.json'))).toBe(true)
    const neu = new LeitplankenStore(d).get()
    expect(neu.regeln[0].text).toBe('Hook in der ersten Sekunde mit Zahl')
    expect(neu.regeln[0].id).toMatch(/^r-[0-9a-f]{8}$/)
    expect(neu.hooks[0]).toMatchObject({ text: '3 Fehler, die dich 10.000 € kosten', notiz: 'Zahl vorn', von: 'marketing' })
    expect(neu.hooks[0].id).toMatch(/^h-[0-9a-f]{8}$/)
    expect(neu.latte.gesamt).toBe(7.5)
    expect(neu.posting).toEqual({ zeiten: ['12:00', '19:30'], auto: true, kanaele: ['tiktok', 'instagram'] })
  })

  it('Fehler ändern nichts und melden keine Änderung', () => {
    let n = 0
    const s = new LeitplankenStore(dir(), () => n++)
    s.regelAdd('Regel')
    expect(s.regelAdd('regel')).toBe('Diese Regel gibt es schon.')
    expect(s.regelUpdate(5, { aktiv: false })).toBe('Diese Regel gibt es nicht.')
    expect(s.regelRemove('gibtsnicht').regeln).toHaveLength(1)
    expect(n).toBe(1)
    const id = s.get().regeln[0].id
    expect(s.regelRemove(id).regeln).toEqual([])
    expect(n).toBe(2)
  })

  it('kaputte Datei: Standard, die Datei wird gesichert', () => {
    const d = dir()
    const s = new LeitplankenStore(d)
    s.regelAdd('Regel')
    writeFileSync(join(d, 'leitplanken.json'), '{kaputt')
    expect(s.get()).toEqual(leerLeitplanken())
  })

  it('IPC: nur das Hauptfenster ändert, Fehler liefern den unveränderten Stand', async () => {
    const handler = new Map<string, (e: unknown, ...a: unknown[]) => unknown>()
    const ipc = { handle: (ch: string, fn: (e: unknown, ...a: unknown[]) => unknown) => void handler.set(ch, fn) }
    const s = new LeitplankenStore(dir())
    const win = { webContents: { id: 1 } }
    registerLeitplanken(ipc as never, s, () => win as never)
    expect([...handler.keys()].sort()).toEqual(['leit:get', 'leit:hookAdd', 'leit:hookRemove', 'leit:regelAdd', 'leit:regelRemove', 'leit:regelUpdate', 'leit:set'])
    const haupt = { sender: { id: 1 } }
    const fremd = { sender: { id: 2 } }
    const a = (await handler.get('leit:regelAdd')!(haupt, 'Regel A')) as Leitplanken
    expect(a.regeln).toHaveLength(1)
    expect(((await handler.get('leit:regelAdd')!(fremd, 'Regel B')) as Leitplanken).regeln).toHaveLength(1)
    expect(((await handler.get('leit:regelAdd')!(haupt, 'regel a')) as Leitplanken).regeln).toHaveLength(1)
    const h = (await handler.get('leit:hookAdd')!(haupt, 'Wusstest du, dass …', 'Frage')) as Leitplanken
    expect(h.hooks[0]).toMatchObject({ von: 'du', notiz: 'Frage' })
    const g = (await handler.get('leit:set')!(haupt, { latte: { kriterium: 6 } })) as Leitplanken
    expect(g.latte.kriterium).toBe(6)
    expect(((await handler.get('leit:get')!(fremd)) as Leitplanken).latte.kriterium).toBe(6)
  })
})

describe('Leitplanken 0.93: Kanäle', () => {
  it('nimmt nur bekannte Kanäle in fester Reihenfolge, sonst bleibt der alte Wert', () => {
    const l = leitplankenSetzen(leerLeitplanken(), { posting: { kanaele: ['youtube', 'snapchat', 'tiktok'] } })
    expect(l.posting.kanaele).toEqual(['tiktok', 'youtube'])
    expect(leitplankenSetzen(l, { posting: { kanaele: 'tiktok' } }).posting.kanaele).toEqual(['tiktok', 'youtube'])
    expect(leitplankenSetzen(l, { posting: { kanaele: [] } }).posting.kanaele).toEqual([])
  })
})
