import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { angleichen, faktenAusBrief, pruefeQuelle, quelleErlaubt, quellenGrenzen, quellenMarkdown, quellenPrompt, QuellenStore, seitenText, type QuellenFetch } from '../src/main/quellen'
import { material } from '../src/shared/videoBewertung'

const seite = (body: string | Buffer, typ = 'text/html; charset=utf-8', status = 200): QuellenFetch => async () => ({
  ok: status < 400,
  status,
  headers: { get: (n: string) => (n.toLowerCase() === 'content-type' ? typ : null) },
  arrayBuffer: async () => {
    const b = typeof body === 'string' ? Buffer.from(body) : body
    return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer
  }
})
const eintrag = { fakt: 'F1', aussage: 'Ab 2027 gilt die neue Regel.', url: 'https://www.gesetze-im-internet.de/beispiel/__1.html', zitat: 'Die Regel gilt ab dem 1. Januar 2027 für alle Vermieter.' }

describe('Quellen: Fakten im Brief', () => {
  it('liest F1, F2 … nur aus dem Abschnitt FAKTEN', () => {
    const brief = 'SZENEN\nF7: kein Fakt\n\nFAKTEN\n- F1: Ab 2027 gilt X.\nF2 · Frist ist der 31. Juli.\nF1: doppelt\n\nPRÜFEN, BEVOR DU RENDERST\nF3: zu spät'
    expect(faktenAusBrief(brief)).toEqual([
      { id: 'F1', aussage: 'Ab 2027 gilt X.' },
      { id: 'F2', aussage: 'Frist ist der 31. Juli.' }
    ])
    expect(faktenAusBrief('FAKTEN\nkeine\n\nABGABE')).toEqual([])
    expect(faktenAusBrief('ohne Abschnitt\nF1: x')).toEqual([])
  })
  it('lässt nur öffentliche https-Seiten zu', () => {
    expect(quelleErlaubt('https://www.bundesfinanzministerium.de/x')).toBe('')
    for (const u of ['http://example.de/x', 'https://127.0.0.1/x', 'https://localhost/x', 'https://router.local/x', 'https://[::1]/x', 'https://user:pw@example.de/', 'https://intern/x', 'kein link']) expect(quelleErlaubt(u), u).not.toBe('')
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
    expect((await pruefeQuelle(async () => { throw new Error('ENOTFOUND') }, eintrag)).status).toBe('nicht_erreichbar')
    expect((await pruefeQuelle(seite('x'), { ...eintrag, zitat: 'zu kurz' })).status).toBe('ungueltig')
    let geladen = false
    const q = await pruefeQuelle(async () => ((geladen = true), seite('x')('')), { ...eintrag, url: 'https://192.168.0.1/' })
    expect(q.status).toBe('ungueltig')
    expect(geladen).toBe(false)
  })
})

describe('Quellen: Grenzen, Auftrag und Ablage', () => {
  const fakten = [{ id: 'F1', aussage: 'Ab 2027 gilt X.' }, { id: 'F2', aussage: 'Frist 31. Juli' }]
  it('jeder Fakt ohne bestätigte Quelle ist eine harte Grenze für den Kritiker', async () => {
    const f1 = await pruefeQuelle(seite('<p>Die Regel gilt ab dem 1. Januar 2027 für alle Vermieter.</p>'), eintrag)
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
    const b = await pruefeQuelle(seite('<p>Die Regel gilt ab dem 1. Januar 2027 für alle Vermieter.</p>'), eintrag)
    store.set('brief1', [a])
    store.set('brief1', [b, { ...b, fakt: 'F10' }, { ...b, fakt: 'F2' }], 'karte9')
    expect(store.get('brief1').eintraege.map((q) => [q.fakt, q.status])).toEqual([['F1', 'bestaetigt'], ['F2', 'bestaetigt'], ['F10', 'bestaetigt']])
    expect(new QuellenStore(root).get('brief1').karte).toBe('karte9')
    expect(new QuellenStore(root).get('unbekannt')).toEqual({ eintraege: [] })
    expect(JSON.parse(readFileSync(join(root, 'quellen.json'), 'utf8')).brief1.eintraege).toHaveLength(3)
  })
})
