import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { bereitHinweis, folgeAuftrag, serieFelder, startbereit, terminWarnung, termine, termineVerteilen, themenLesen, vorschlagAuftrag, type Serie } from '../src/shared/redaktion'
import { RedaktionHub, type ProduktionStand, type RedaktionDeps } from '../src/main/redaktion'

// Montag, 5. Januar 2027, 9:00 Ortszeit.
const MO = new Date(2027, 0, 5, 9, 0)
const serie = (o: Partial<Serie> = {}): Serie => ({ id: 's1', name: 'Vermieter-Tipps', ziel: 'Private Vermieter, locker', format: 'reel', kanaele: ['tiktok', 'instagram'], tage: [1, 3, 5], zeit: '18:00', start: '2027-01-05', status: 'aktiv', folgen: [], at: '', ...o })

describe('Redaktionsplan: Serie und Termine', () => {
  it('prüft die Felder einer Serie', () => {
    expect(serieFelder({ name: '' })).toMatch(/Namen/)
    expect(serieFelder({ name: 'X', tage: [] })).toMatch(/Wochentag/)
    expect(serieFelder({ name: 'X', tage: [1], zeit: '25:00', start: '2027-01-05' })).toMatch(/HH:MM/)
    expect(serieFelder({ name: 'X', tage: [1], zeit: '18:00', start: '5.1.' })).toMatch(/JJJJ/)
    expect(serieFelder({ name: 'X', format: 'tutorial', kanaele: ['tiktok'], tage: [1], zeit: '18:00', start: '2027-01-05' })).toMatch(/nur auf YouTube/)
    expect(serieFelder({ name: 'X', tage: [5, 1, 1, 9], zeit: '18:00', start: '2027-01-05' })).toMatchObject({ tage: [1, 5], kanaele: ['tiktok', 'instagram'], status: 'aktiv', format: 'reel' })
  })

  it('verteilt Termine auf die Wochentage ab Start, ohne belegte', () => {
    const t = termine(serie(), MO, 4).map((x) => new Date(x))
    // Di 5.1. ist kein Termintag (Mo, Mi, Fr): Mi 6., Fr 8., Mo 11., Mi 13.
    expect(t.map((d) => [d.getDate(), d.getHours()])).toEqual([[6, 18], [8, 18], [11, 18], [13, 18]])
    const belegt = [new Date(2027, 0, 6, 18).toISOString()]
    expect(new Date(termine(serie(), MO, 1, belegt)[0]).getDate()).toBe(8)
  })

  it('gibt freigegebenen Folgen der Reihe nach Termine, Ideen keinen', () => {
    const s = termineVerteilen(serie({ folgen: [
      { id: 'a', nr: 1, thema: 'A', von: 'du', status: 'freigegeben' },
      { id: 'b', nr: 2, thema: 'B', von: 'marketing', status: 'idee' },
      { id: 'c', nr: 3, thema: 'C', von: 'du', status: 'freigegeben' }
    ] }), MO)
    expect(new Date(s.folgen[0].termin!).getDate()).toBe(6)
    expect(s.folgen[1].termin).toBeUndefined()
    expect(new Date(s.folgen[2].termin!).getDate()).toBe(8)
  })

  it('startet erst 3 Tage vor dem Termin und höchstens 2 gleichzeitig', () => {
    const s = termineVerteilen(serie({ folgen: ['A', 'B', 'C', 'D'].map((t, i) => ({ id: t, nr: i + 1, thema: t, von: 'du' as const, status: 'freigegeben' as const })) }), MO)
    // Termine: Mi 6., Fr 8., Mo 11., Mi 13. – am Di 9:00 liegt nur der 6. innerhalb von 3 Tagen.
    expect(startbereit(s, MO).map((f) => f.id)).toEqual(['A'])
    // Di 19:00: auch Fr 18:00 ist in 3 Tagen; Mo 11. noch nicht.
    const abends = new Date(2027, 0, 5, 19)
    expect(startbereit(s, abends).map((f) => f.id)).toEqual(['A', 'B'])
    const zwei = { ...s, folgen: s.folgen.map((f) => (f.id === 'A' || f.id === 'B' ? { ...f, status: 'in_arbeit' as const } : f)) }
    // Fr 9.1.: Mo 11. und Mi 13. wären fällig, aber 2 laufen schon.
    expect(startbereit(zwei, new Date(2027, 0, 9, 9))).toEqual([])
    const eine = { ...s, folgen: s.folgen.map((f) => (f.id === 'A' ? { ...f, status: 'in_arbeit' as const } : f)) }
    expect(startbereit(eine, abends).map((f) => f.id)).toEqual(['B'])
    expect(startbereit({ ...s, status: 'pausiert' }, MO)).toEqual([])
  })

  it('warnt vor knappen und verpassten Terminen', () => {
    const f = { id: 'a', nr: 1, thema: 'A', von: 'du' as const, status: 'in_arbeit' as const, termin: new Date(2027, 0, 5, 18).toISOString() }
    expect(terminWarnung(f, MO)).toMatch(/Termin in 9 Stunden/)
    expect(terminWarnung(f, new Date(2027, 0, 6))).toMatch(/verpasst/)
    expect(terminWarnung({ ...f, status: 'geplant' }, MO)).toBeNull()
    expect(terminWarnung({ ...f, termin: new Date(2027, 0, 9).toISOString() }, MO)).toBeNull()
  })

  it('liest Themen und baut Aufträge', () => {
    expect(themenLesen([{ thema: '  Kaution  ', notiz: 'Hook: 3 Fehler' }, { thema: '' }, 'Mietspiegel'])).toEqual([{ thema: 'Kaution', notiz: 'Hook: 3 Fehler' }, { thema: 'Mietspiegel' }])
    const s = serie()
    const a = folgeAuftrag(s, { id: 'a', nr: 2, thema: 'Kaution', von: 'du', status: 'freigegeben', termin: new Date(2027, 0, 8, 18).toISOString() })
    expect(a).toContain('Folge 2 der Serie „Vermieter-Tipps“')
    expect(a).toContain('studio_caption')
    expect(a).toContain('tiktok, instagram')
    expect(folgeAuftrag({ ...s, format: 'tutorial', kanaele: ['youtube'] }, { id: 'a', nr: 1, thema: 'X', von: 'du', status: 'freigegeben' })).toContain('studio_youtube')
    expect(vorschlagAuftrag({ ...s, folgen: [{ id: 'a', nr: 1, thema: 'Kaution', von: 'du', status: 'idee' }] }, 10)).toMatch(/10 Themen[\s\S]*- Kaution[\s\S]*serie_themen \(serie „s1“\)/)
  })
})

describe('RedaktionHub', () => {
  let dir = ''
  afterEach(() => rmSync(dir, { recursive: true, force: true }))
  const hub = (o: Partial<RedaktionDeps> = {}, jetzt = MO) => {
    dir = mkdtempSync(join(tmpdir(), 'redaktion-'))
    const stand = new Map<string, ProduktionStand>()
    const posts = new Map<string, { status: string; fehler?: string }>()
    let chat = 0
    const d: RedaktionDeps = {
      dir,
      changed: vi.fn(),
      now: () => jetzt,
      starten: vi.fn(() => ({ chatId: `c${++chat}` })),
      vorschlagen: vi.fn(() => ({ chatId: 'v1' })),
      produktion: (c) => stand.get(c) ?? null,
      planen: vi.fn(async (_s, f) => {
        posts.set(`p-${f.id}`, { status: 'geplant' })
        return { postId: `p-${f.id}` }
      }),
      post: (id) => posts.get(id) ?? null,
      melden: vi.fn(),
      ...o
    }
    return { h: new RedaktionHub(d), d, stand, posts }
  }

  it('legt an, nimmt Themen von dir freigegeben und von Marketing als Ideen', async () => {
    const { h } = hub({}, new Date(2027, 0, 5, 19))
    const s = h.anlegen({ name: 'Vermieter-Tipps', tage: [1, 3, 5], zeit: '18:00', start: '2027-01-05' })
    if ('fehler' in s) throw new Error(s.fehler)
    h.folgeHinzu(s.id, 'Kaution zurückfordern')
    expect(h.themenVomTeam(s.id, [{ thema: 'Mietspiegel', notiz: 'Hook' }, { thema: 'kaution zurückfordern' }])).toMatch(/^1 Themen/)
    const f = h.liste()[0].folgen
    expect(f.map((x) => [x.thema, x.status, x.von])).toEqual([
      ['Kaution zurückfordern', 'in_arbeit', 'du'],
      ['Mietspiegel', 'idee', 'marketing']
    ])
    expect(f[1].termin).toBeUndefined()
    h.alleFreigeben(s.id)
    await h.tick()
    expect(h.liste()[0].folgen[1].status).toBe('in_arbeit')
  })

  it('startet, plant fertige Videos über der Latte zum Termin ein und meldet gepostet', async () => {
    const { h, d, stand, posts } = hub({}, new Date(2027, 0, 5, 19))
    const s = h.anlegen({ name: 'S', tage: [1, 3, 5], zeit: '18:00', start: '2027-01-05' }) as Serie
    for (const t of ['A', 'B', 'C']) h.folgeHinzu(s.id, t)
    await h.tick()
    let f = h.liste()[0].folgen
    expect(f.map((x) => x.status)).toEqual(['in_arbeit', 'in_arbeit', 'freigegeben'])
    expect(d.starten).toHaveBeenCalledTimes(2)
    // A: fertig, unter der Latte, niemand arbeitet → Problem mit Grund.
    stand.set(f[0].chatId!, { id: 'pa', video: 'v1', latte: { ok: false, fehlt: ['Gesamt 6,5 statt mindestens 8'] }, text: true, aktiv: false })
    // B: fertig über der Latte mit Caption → eingeplant.
    stand.set(f[1].chatId!, { id: 'pb', video: 'v2', latte: { ok: true, fehlt: [] }, text: true, aktiv: false })
    await h.tick()
    f = h.liste()[0].folgen
    expect(f[0]).toMatchObject({ status: 'problem', hinweis: expect.stringMatching(/Mindestlatte: Gesamt 6,5/) })
    expect(f[1]).toMatchObject({ status: 'geplant', postId: `p-${f[1].id}` })
    expect(d.planen).toHaveBeenCalledTimes(1)
    // A wird nachgebessert (Team arbeitet) → wieder in Arbeit; B ist veröffentlicht.
    stand.set(f[0].chatId!, { id: 'pa2', video: 'v1', latte: { ok: false, fehlt: [] }, text: true, aktiv: true })
    posts.set(`p-${f[1].id}`, { status: 'veroeffentlicht' })
    await h.tick()
    f = h.liste()[0].folgen
    expect(f[0].status).toBe('in_arbeit')
    expect(f[1].status).toBe('gepostet')
    expect(h.istSerienChat(f[0].chatId)).toBe(true)
    expect(h.istSerienChat('fremd')).toBe(false)
  })

  it('warnt einmal vor einem knappen Termin und verschiebt auf Wunsch', async () => {
    const { h, d } = hub({}, new Date(2027, 0, 6, 9))
    const s = h.anlegen({ name: 'S', tage: [3], zeit: '18:00', start: '2027-01-05' }) as Serie
    h.folgeHinzu(s.id, 'A')
    await h.tick()
    await h.tick()
    const f = h.liste()[0].folgen[0]
    expect(f.hinweis).toMatch(/Termin in 9 Stunden/)
    expect(d.melden).toHaveBeenCalledTimes(1)
    const r = h.folgeAendern(s.id, f.id, { verschieben: true }) as Serie
    expect(new Date(r.folgen[0].termin!).getDate()).toBe(13)
    expect(r.folgen[0].hinweis).toBeUndefined()
  })

  it('schützt geplante Folgen und speichert dauerhaft', async () => {
    const { h, stand } = hub()
    const s = h.anlegen({ name: 'S', tage: [3], zeit: '18:00', start: '2027-01-05' }) as Serie
    h.folgeHinzu(s.id, 'A')
    await h.tick()
    const f = h.liste()[0].folgen[0]
    stand.set(f.chatId!, { id: 'p', video: 'v', latte: { ok: true, fehlt: [] }, text: true, aktiv: false })
    await h.tick()
    expect(h.folgeEntfernen(s.id, f.id)).toMatchObject({ fehler: expect.stringMatching(/schon eingeplant/) })
    expect(h.folgeAendern(s.id, f.id, { thema: 'B' })).toMatchObject({ fehler: expect.stringMatching(/Produktion/) })
    const neu = new RedaktionHub({ dir, changed: () => {}, starten: () => ({ chatId: 'x' }), vorschlagen: () => ({ chatId: 'y' }), produktion: () => null, planen: async () => ({ postId: 'z' }), post: () => null })
    expect(neu.liste()[0].folgen[0].status).toBe('geplant')
  })
})

describe('Redaktionsplan 0.95: selbst hochladen', () => {
  it('ohne Posting-Dienst: fertig über der Latte → bereit, Erinnerung, gepostet aus dem Studio', async () => {
    const dir2 = mkdtempSync(join(tmpdir(), 'redaktion2-'))
    const stand = new Map<string, ProduktionStand>()
    const melden = vi.fn()
    const planen = vi.fn(async () => ({ postId: 'x' }))
    const h = new RedaktionHub({ dir: dir2, changed: () => {}, now: () => new Date(2027, 0, 5, 19), starten: () => ({ chatId: 'c1' }), vorschlagen: () => ({ chatId: 'v' }), produktion: (c) => stand.get(c) ?? null, planen, post: () => null, melden, dienst: () => false })
    const s = h.anlegen({ name: 'S', tage: [3], zeit: '18:00', start: '2027-01-05' }) as Serie
    h.folgeHinzu(s.id, 'A')
    await h.tick()
    stand.set('c1', { id: 'prod1', video: 'v1', latte: { ok: true, fehlt: [] }, text: true, aktiv: false })
    await h.tick()
    let f = h.liste()[0].folgen[0]
    // Termin morgen 18:00: die Warnung „jetzt hochladen“ steht über dem Bereit-Hinweis.
    expect(f).toMatchObject({ status: 'bereit', produktion: 'prod1', hinweis: expect.stringMatching(/jetzt hochladen/) })
    expect(planen).not.toHaveBeenCalled()
    expect(melden).toHaveBeenCalledWith('Redaktionsplan: S', 'Folge 1 „A“ ist bereit zum Hochladen.')
    stand.set('c1', { id: 'prod1', video: 'v1', latte: { ok: true, fehlt: [] }, text: true, aktiv: false, gepostet: true })
    await h.tick()
    f = h.liste()[0].folgen[0]
    expect(f.status).toBe('gepostet')
    rmSync(dir2, { recursive: true, force: true })
  })

  it('Hinweise für bereite Folgen', () => {
    const f = { id: 'a', nr: 1, thema: 'A', von: 'du' as const, status: 'bereit' as const, termin: new Date(2027, 0, 20, 18).toISOString() }
    expect(bereitHinweis(f, MO)).toMatch(/erst ab 10 Tagen vorher/)
    expect(bereitHinweis(f, new Date(2027, 0, 15))).toMatch(/hochladen und dort einplanen/)
    expect(terminWarnung(f, new Date(2027, 0, 20, 9))).toMatch(/jetzt hochladen/)
    expect(terminWarnung(f, new Date(2027, 0, 21))).toMatch(/Termin vorbei/)
  })
})
