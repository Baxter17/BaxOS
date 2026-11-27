import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { FetchLike } from '../src/main/imports'
import { angleichen, faktenAusBrief, pruefeQuelle, quelleErlaubt, quellenGrenzen, quellenMarkdown, quellenPrompt, QuellenStore, seitenText, type QuellenDeps } from '../src/main/quellen'
import { material } from '../src/shared/videoBewertung'

/** Öffentlicher DNS für alle Testhosts, außer dem Haus-Netz-Host. */
const resolve = async (host: string): Promise<string[]> => (host === 'intern.example.de' ? ['192.168.178.1'] : ['93.184.216.34'])
const antwort = (body: string | Buffer, typ = 'text/html; charset=utf-8', status = 200, headers: Record<string, string> = {}): Response => new Response(status >= 300 && status < 400 ? null : typeof body === 'string' ? body : new Uint8Array(body), { status, headers: { 'content-type': typ, ...headers } })
const seite = (body: string | Buffer, typ?: string, status?: number): QuellenDeps => ({ resolve, fetchFn: (async () => antwort(body, typ, status)) as FetchLike })
const eintrag = { fakt: 'F1', aussage: 'Ab 2027 gilt die neue Regel.', url: 'https://www.gesetze-im-internet.de/beispiel/__1.html', zitat: 'Die Regel gilt ab dem 1. Januar 2027 für alle Vermieter.' }
const satz = '<p>Die Regel gilt ab dem 1. Januar 2027 für alle Vermieter.</p>'

describe('Quellen: Fakten im Brief', () => {
  it('liest F1, F2 … nur aus dem Abschnitt FAKTEN', () => {
    const brief = 'SZENEN\nF7: kein Fakt\n\nFAKTEN\n- F1: Ab 2027 gilt X.\nF2 · Frist ist der 31. Juli.\nF1: doppelt\n\nPRÜFEN, BEVOR DU RENDERST\nF3: zu spät'
    expect(faktenAusBrief(brief)).toEqual([
      { id: 'F1', aussage: 'Ab 2027 gilt X.' },
      { id: 'F2', aussage: 'Frist ist der 31. Juli.' }
    ])
    expect(faktenAusBrief('FAKTEN\nkeine\n\nABGABE')).toEqual([])
    expect(faktenAusBrief('ohne Abschnitt\nF1: x')).toEqual([])
    // Mehrere in einer Zeile mit „·“, Markdown-Überschrift und fett.
    expect(faktenAusBrief('## Fakten\n- **F1:** Ab 2027 gilt X. · F2: Frist 31. Juli\n\n## Prüfen\nF3: nicht mehr')).toEqual([
      { id: 'F1', aussage: 'Ab 2027 gilt X.' },
      { id: 'F2', aussage: 'Frist 31. Juli' }
    ])
    // Fail closed: ein Kennzeichen, dessen Text sich nicht lesen ließ, zählt trotzdem.
    expect(faktenAusBrief('FAKTEN\nSiehe F4 weiter unten\nPRÜFEN, BEVOR DU RENDERST')).toEqual([{ id: 'F4', aussage: '(Text im Brief nicht lesbar)' }])
  })
  it('liest den FAKTEN-Abschnitt genau so, wie die Vorlage ihn vorgibt', () => {
    const vorlage = readFileSync(join(__dirname, '..', 'resources', 'marketing', 'video-brief', 'vorlage.md'), 'utf8')
    const abschnitt = vorlage.slice(vorlage.indexOf('FAKTEN\n'), vorlage.indexOf('PRÜFEN, BEVOR DU RENDERST'))
    const ausgefuellt = abschnitt.replace('<keine, oder je Zeile ein Fakt:>\n', '').replace('<Tatsache wörtlich, wie sie im Video steht>', 'Ab 2027 gilt X.').replace('<…>', 'Frist 31. Juli')
    expect(faktenAusBrief(`${ausgefuellt}PRÜFEN, BEVOR DU RENDERST`).map((f) => f.id)).toEqual(['F1', 'F2'])
  })
  it('lässt nur öffentliche https-Seiten zu', () => {
    expect(quelleErlaubt('https://www.bundesfinanzministerium.de/x')).toBe('')
    for (const u of ['http://example.de/x', 'https://127.0.0.1/x', 'https://localhost/x', 'https://localhost./x', 'https://metadata.google.internal./', 'https://router.local/x', 'https://[::1]/x', 'https://user:pw@example.de/', 'https://intern/x', 'https://example.de:8443/x', 'https://8.8.8.8/x', 'kein link']) expect(quelleErlaubt(u), u).not.toBe('')
  })
  it('gleicht Anführungszeichen, Striche, Leerraum und Silbentrennung an', () => {
    expect(angleichen('„Die  Re­gel“ – gilt')).toBe(angleichen('"Die Regel" - gilt'))
    expect(seitenText('<html><script>var x="Regel"</script><p>Die&nbsp;Regel &auml;ndert sich &#167; 1</p></html>')).toContain('Die Regel ändert sich § 1')
  })
})

describe('Quellen: Seite laden und Zitat prüfen', () => {
  it('bestätigt ein wörtliches Zitat, auch mit HTML und anderen Anführungszeichen', async () => {
    const q = await pruefeQuelle(seite('<html><body><p>Die Regel gilt ab dem <b>1. Januar 2027</b> für alle Vermieter.</p></body></html>'), eintrag)
    expect(q.status).toBe('bestaetigt')
    expect((await pruefeQuelle(seite('<p>„Die Regel“ gilt</p>'), { ...eintrag, zitat: '"Die Regel" gilt — und zwar' })).status).toBe('zitat_fehlt')
  })
  it('meldet ein Zitat, das so nicht auf der Seite steht', async () => {
    expect((await pruefeQuelle(seite('<p>Die Regel gilt ab 2028.</p>'), eintrag)).status).toBe('zitat_fehlt')
  })
  it('liest Seiten in ISO-8859-1', async () => {
    const latin = Buffer.from('<p>Für alle Vermieter gilt die Änderung ab 2027.</p>', 'latin1')
    const q = await pruefeQuelle(seite(latin, 'text/html; charset=ISO-8859-1'), { ...eintrag, zitat: 'Für alle Vermieter gilt die Änderung ab 2027.' })
    expect(q.status).toBe('bestaetigt')
  })
  it('PDF, Fehler, zu kurzes Zitat und verbotene Adressen werden nicht bestätigt', async () => {
    expect((await pruefeQuelle(seite('%PDF', 'application/pdf'), eintrag)).status).toBe('nicht_pruefbar')
    expect((await pruefeQuelle(seite('', 'text/html', 404), eintrag)).status).toBe('nicht_erreichbar')
    expect((await pruefeQuelle({ resolve, fetchFn: (async () => { throw new Error('ENOTFOUND') }) as FetchLike }, eintrag)).status).toBe('nicht_erreichbar')
    expect((await pruefeQuelle(seite('x'), { ...eintrag, zitat: 'zu kurz' })).status).toBe('ungueltig')
    let geladen = false
    const q = await pruefeQuelle({ resolve, fetchFn: (async () => ((geladen = true), antwort('x'))) as FetchLike }, { ...eintrag, url: 'https://192.168.0.1/' })
    expect(q.status).toBe('ungueltig')
    expect(geladen).toBe(false)
  })
  it('lädt nichts aus dem eigenen Netz: DNS auf private Adresse, Weiterleitung dorthin, zu große Seite ohne Länge', async () => {
    const aufrufe: string[] = []
    const fetchFn = (async (u: string) => {
      aufrufe.push(u)
      if (u.startsWith('https://umleitung.example.de/')) return antwort('', 'text/html', 302, { location: 'https://intern.example.de/geheim' })
      if (u.startsWith('https://http.example.de/')) return antwort('', 'text/html', 301, { location: 'http://example.de/' })
      if (u === 'https://weiter.example.de/neu') return antwort(satz)
      if (u.startsWith('https://weiter.example.de/')) return antwort('', 'text/html', 301, { location: '/neu' })
      return antwort(satz)
    }) as FetchLike
    // Name, der ins eigene Netz zeigt: wird gar nicht erst geladen.
    const a = await pruefeQuelle({ resolve, fetchFn }, { ...eintrag, url: 'https://intern.example.de/x' })
    expect(a).toMatchObject({ status: 'nicht_erreichbar', grund: 'Der Host zeigt ins eigene Netz.' })
    expect(aufrufe).toEqual([])
    // Weiterleitung ins eigene Netz: das Ziel wird geprüft und nicht geladen.
    expect((await pruefeQuelle({ resolve, fetchFn }, { ...eintrag, url: 'https://umleitung.example.de/r' })).grund).toBe('Der Host zeigt ins eigene Netz.')
    expect(aufrufe).toEqual(['https://umleitung.example.de/r'])
    // Weiterleitung auf http: nicht erlaubt. Auf einen anderen Pfad derselben Seite: erlaubt.
    expect((await pruefeQuelle({ resolve, fetchFn }, { ...eintrag, url: 'https://http.example.de/' })).status).toBe('nicht_erreichbar')
    expect((await pruefeQuelle({ resolve, fetchFn }, { ...eintrag, url: 'https://weiter.example.de/alt' })).status).toBe('bestaetigt')
    // Seite ohne Content-Length, die größer als 3 MB wird: Abbruch beim Lesen.
    const gross = new ReadableStream<Uint8Array>({ pull(c) { c.enqueue(new Uint8Array(1024 * 1024)) } })
    const g = await pruefeQuelle({ resolve, fetchFn: (async () => new Response(gross, { headers: { 'content-type': 'text/html' } })) as FetchLike }, eintrag)
    expect(g).toMatchObject({ status: 'nicht_pruefbar', grund: 'Die Seite ist größer als 3 MB.' })
  })
})

describe('Quellen: Grenzen, Auftrag und Ablage', () => {
  const fakten = [{ id: 'F1', aussage: 'Ab 2027 gilt X.' }, { id: 'F2', aussage: 'Frist 31. Juli' }]
  it('jeder Fakt ohne bestätigte Quelle ist eine harte Grenze für den Kritiker', async () => {
    const f1 = await pruefeQuelle(seite(satz), eintrag)
    const f2 = { ...f1, fakt: 'F2', status: 'zitat_fehlt' as const }
    const g = quellenGrenzen(fakten, [f1, f2])
    expect(g).toHaveLength(1)
    expect(g[0]).toMatch(/^Fakt F2 .*Zitat nicht auf der Seite gefunden.*quellen_belegen/)
    expect(quellenGrenzen(fakten, [])).toHaveLength(2)
    expect(quellenGrenzen([], [])).toEqual([])
    const p = quellenPrompt(fakten, [f1], material)
    expect(p).toContain('<quellen>')
    expect(p).toContain('F1: Ab 2027 gilt X.\n   bestätigt · https://www.gesetze-im-internet.de/')
    expect(p).toContain('F2: Frist 31. Juli\n   noch ohne Quelle')
    expect(quellenMarkdown('Brief', fakten, [f1])).toContain('## F2: Frist 31. Juli\n- Status: **noch ohne Quelle**')
  })
  it('speichert je Brief, neuere Prüfungen ersetzen ältere desselben Fakts', async () => {
    const root = mkdtempSync(join(tmpdir(), 'quellen-'))
    const store = new QuellenStore(root)
    const a = await pruefeQuelle(seite('x'), eintrag)
    const b = await pruefeQuelle(seite(satz), eintrag)
    store.set('brief1', [a])
    store.set('brief1', [b, { ...b, fakt: 'F10' }, { ...b, fakt: 'F2' }], 'karte9')
    expect(store.get('brief1').eintraege.map((q) => [q.fakt, q.status])).toEqual([['F1', 'bestaetigt'], ['F2', 'bestaetigt'], ['F10', 'bestaetigt']])
    expect(new QuellenStore(root).get('brief1').karte).toBe('karte9')
    expect(new QuellenStore(root).get('unbekannt')).toEqual({ eintraege: [] })
    expect(JSON.parse(readFileSync(join(root, 'quellen.json'), 'utf8')).brief1.eintraege).toHaveLength(3)
    // Ausfall der Seite stuft eine bestätigte Prüfung mit gleicher Adresse und gleichem Zitat nicht herab.
    const aus = await pruefeQuelle(seite('', 'text/html', 503), eintrag)
    expect(aus.status).toBe('nicht_erreichbar')
    expect(store.set('brief1', [aus]).find((q) => q.fakt === 'F1')?.status).toBe('bestaetigt')
    // Eine neue Adresse ersetzt aber, und je Fakt bleibt ein Eintrag, der bestätigte geht vor.
    expect(store.set('brief1', [{ ...aus, url: 'https://andere.example.de/' }]).find((q) => q.fakt === 'F1')?.status).toBe('nicht_erreichbar')
    const zwei = store.set('brief2', [{ ...aus, fakt: 'F1' }, { ...b, fakt: 'F1' }])
    expect(zwei).toHaveLength(1)
    expect(zwei[0].status).toBe('bestaetigt')
  })
})
