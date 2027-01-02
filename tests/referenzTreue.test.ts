import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Board } from '../src/main/board'
import { auftragsReferenzen } from '../src/main/kritikerKontext'
import { Library, MAX_SUGGESTIONS_PER_DAY } from '../src/main/library'
import { taskText } from '../src/main/prompts'
import { findFfmpeg } from '../src/main/video'
import { VideoRenderer } from '../src/main/videoTool'
import { referenzVideos, type ReferenzKarte } from '../src/shared/referenz'
import { verbessernAuftrag } from '../src/shared/verbessern'
import { bewertungKurz, bewertungPrompt, bewertungText, bibliothekAbstand, KRITERIEN, messGrenzen, parseBewertung, referenzMessung, type Messwerte } from '../src/shared/videoBewertung'

const KARTEN: ReferenzKarte[] = [
  { id: 'ref1', kind: 'video', title: 'Reel A', source: 'link', url: 'https://www.instagram.com/reel/ABC/?igsh=1' },
  { id: 'ref2', kind: 'video', title: 'Reel, B (neu)' },
  { id: 'eigen', kind: 'video', title: 'Unser Film', herkunft: { team: 'content' } },
  { id: 'gen', kind: 'video', title: 'Alt', source: 'generiert' },
  { id: 'link', kind: 'url', title: 'Offener Link', url: 'https://www.tiktok.com/@a/video/1' },
  { id: 'bild', kind: 'image', title: 'Bild' },
  { id: 'weg', kind: 'video', title: 'Archiv', archived: true }
]
const antwort = (o: Record<string, unknown> = {}): string => JSON.stringify({ gesamt: 7, kriterien: KRITERIEN.map((k) => ({ name: k.name, note: 7, vergleich: 'gleich', beleg: 'ok' })), aenderungen: [], urteil: 'nachbessern', ...o })

describe('REFERENZ: Welche Videos hat Thomas mitgegeben?', () => {
  it('liest angehängte Karten aus dem echten Aufgabentext, ohne eigene Videos, Bilder und Archiv', () => {
    const text = taskText('Mach ein Reel so', KARTEN.map((c) => ({ id: c.id, title: c.title! })), [])
    expect(referenzVideos(text, KARTEN)).toEqual({ videos: ['ref1', 'ref2'], fehlt: ['Offener Link'] })
  })
  it('findet einen Link im Text trotz anderer Parameter, meldet ungeladene und ignoriert andere Adressen', () => {
    expect(referenzVideos('So wie https://instagram.com/reel/ABC?x=2 bitte', KARTEN)).toEqual({ videos: ['ref1'], fehlt: [] })
    expect(referenzVideos('https://www.instagram.com/reel/NEU/', KARTEN).fehlt).toHaveLength(1)
    expect(referenzVideos('Siehe https://immomvp.de/preise und https://www.instagram.com/immomvp/', KARTEN)).toEqual({ videos: [], fehlt: [] })
  })
  it('erkennt Beiträge bei X, auch über twitter.com, aber keine Profile', () => {
    const x: ReferenzKarte = { id: 'refx', kind: 'video', title: 'Menü', source: 'link', url: 'https://x.com/AltroUIUX/status/2136634226074157075' }
    expect(referenzVideos('So wie https://twitter.com/AltroUIUX/status/2136634226074157075/video/1?s=20', [x])).toEqual({ videos: ['refx'], fehlt: [] })
    expect(referenzVideos('So wie https://x.com/AltroUIUX/status/99', [x]).fehlt).toHaveLength(1)
    expect(referenzVideos('Siehe https://x.com/AltroUIUX und https://netflix.com/a/status/1', [x])).toEqual({ videos: [], fehlt: [] })
  })
  it('zählt nur die Karten von Thomas, nicht die, die Marketing an Content hängt', () => {
    const tasks: Record<string, unknown> = {
      m: { id: 'm', team: 'marketing', text: taskText('Reel bitte', [{ id: 'ref1', title: 'Reel A' }], []) },
      c: { id: 'c', team: 'content', text: taskText('Baue', [{ id: 'ref2', title: 'x' }], []), auftragVon: { taskId: 'm', team: 'marketing' } }
    }
    const byId = (id: string) => (tasks[id] as never) ?? null
    expect(auftragsReferenzen({ task: tasks.c as never, byId, karten: KARTEN }).videos).toEqual(['ref1'])
  })
  it('bleibt beim Verbessern erhalten: aus der Karte und aus der alten Aufgabe', () => {
    const alt = { id: 'a', team: 'content', text: taskText('Reel', [{ id: 'ref2', title: 'x' }], []) }
    const byId = (id: string) => (id === 'a' ? (alt as never) : null)
    const r = auftragsReferenzen({ task: { id: 'v', team: 'content', text: 'Verbessern' } as never, byId, karten: KARTEN, alt: { referenzen: ['ref1', 'weg'], aufgaben: ['a'] } })
    expect(r.videos.sort()).toEqual(['ref1', 'ref2'])
    const a = verbessernAuftrag({ id: 'k1', title: 'Film', note: '', tags: [], herkunft: { team: 'content' } }, 'schneller', 'b1', ['ref1'])
    expect(a.karten).toEqual(['k1', 'b1', 'ref1'])
    expect(a.text).toContain('Meine Referenz gilt weiter: Karte ref1')
  })
  it('die Video-Karte merkt sich die Referenz', () => {
    const b = new Board(mkdtempSync(join(tmpdir(), 'ref-board-')))
    ;(b as unknown as { store: { cards: unknown[] } }).store.cards.push({ id: 'k1', kind: 'video', title: 'x', note: '', category: 'Motion', tags: [], source: 'generiert', review: false, createdAt: '', asset: 'a.mp4' })
    b.setHerkunft('k1', { referenzen: ['ref1', '../böse', 'ref1'] })
    b.setHerkunft('k1', { bewertung: 'b2' })
    expect(b.card('k1')?.herkunft).toMatchObject({ referenzen: ['ref1'], bewertung: 'b2' })
  })
})

describe('REFERENZ: der Kritiker misst daran und Thomas sieht es', () => {
  const lib = [0.5, 0.6, 0.7].map((x) => ({ schnitte: { anzahl: 20, mittlererAbstand: x } }))
  const mess = { schnitte: 6, abstand: 2, stillstand: 0, laengsterStillstand: 0, ton: -14 } as Messwerte
  it('eine ruhige Referenz gibt das Tempo vor, ohne Referenz die Bibliothek', () => {
    expect(messGrenzen(mess, bibliothekAbstand(lib))).toHaveLength(1)
    expect(messGrenzen(mess, bibliothekAbstand([...lib, { referenz: true, schnitte: { anzahl: 5, mittlererAbstand: 1.8 } }]))).toEqual([])
  })
  it('markiert die Referenz im Auftrag und nennt den gemessenen Abstand', () => {
    const v = { id: 'ref1', titel: 'Reel A', notiz: '', bilder: [], referenz: true, schnitte: { anzahl: 20, mittlererAbstand: 0.8 } }
    expect(bewertungPrompt({ blaetter: [], dauer: 12, hochformat: true, runde: 1, vergleich: [v] })).toContain('1. REFERENZ von Thomas für dieses Video:')
    const satz = referenzMessung(mess, [v])[0]
    expect(satz).toContain('Schnitt dort alle 0,8 s, hier alle 2 s, dein Video schneidet langsamer')
    expect(referenzMessung(mess, [{ ...v, referenz: undefined }])).toEqual([])
  })
  it('zeigt im Chat und in der Bewertung, was übernommen ist und was fehlt', () => {
    const b = parseBewertung(antwort({ referenz: { uebernommen: ['Wortschlag im Hook (0,3 s)'], fehlt: ['Kamerafahrt bei 4 s'] } }))!
    expect(bewertungKurz(b, 1)).toContain('Aus deiner Referenz übernommen: Wortschlag im Hook (0,3 s).')
    expect(bewertungKurz(b, 1)).toContain('Aus deiner Referenz fehlt: Kamerafahrt bei 4 s.')
    expect(bewertungText(b, 1)).toContain('- fehlt: Kamerafahrt bei 4 s')
    expect(bewertungKurz(parseBewertung(antwort({ referenz: null }))!, 1)).not.toContain('Referenz')
  })
})

describe('LERNEN: Merksätze gehen nicht mehr verloren', () => {
  it('auch der sechste Vorschlag am Tag bleibt, und Merksätze verdrängen keine anderen', () => {
    const l = new Library(join(mkdtempSync(join(tmpdir(), 'lern-')), 'library.json'))
    const n = MAX_SUGGESTIONS_PER_DAY + 3
    for (let i = 0; i < n; i++) expect(l.suggest({ kind: 'merksatz', title: `M${i}`, fromTeam: 'lernen', toTeam: 'content', why: 'w', ref: `merksatz/${i}` })).not.toBeNull()
    expect(l.suggest({ kind: 'skill', title: 't', fromTeam: 'marketing', toTeam: 'content', why: 'w', ref: 'marketing/a' })).not.toBeNull()
  })
})

const ff = findFfmpeg({ home: homedir(), path: process.env.PATH ?? process.env.Path ?? '' })
describe.skipIf(!ff)('REFERENZ: fertiges Remotion-Video gegen die Referenz messen (echtes ffmpeg)', () => {
  const root = ff ? mkdtempSync(join(tmpdir(), 'karte-vergleich-')) : ''
  const film = (name: string, bild: string): void => void execFileSync(ff!, ['-v', 'error', '-y', '-f', 'lavfi', '-i', bild, '-pix_fmt', 'yuv420p', join(root, name)])
  const aufbau = (): VideoRenderer => {
    // Referenz: Farbe wechselt alle 0,5 s hart. ruhig: ein stehendes Bild.
    film('ref.mp4', "color=c=black:s=360x640:r=30:d=4,geq=lum='if(mod(floor(T*2),2),235,16)':cb=128:cr=128")
    film('ruhig.mp4', 'color=c=0x202020:s=540x960:r=30:d=4')
    writeFileSync(join(root, 'video.json'), JSON.stringify({ ffmpeg: ff }))
    return new VideoRenderer({
      root, configFile: join(root, 'video.json'), resDir: root, home: root,
      card: (id: string) => (existsSync(join(root, `${id}.mp4`)) ? ({ id, kind: 'video', asset: `${id}.mp4` } as never) : undefined),
      assetPath: (a: string) => join(root, a), key: () => undefined, fetch: (() => undefined) as never,
      open: (async () => { throw new Error('darf nicht rendern') }) as never,
      addVideo: async () => 'nein', probeDir: join(root, 'probe'), jpeg: (_b: Uint8Array, w: number, h: number) => Buffer.from(`${w}x${h}`)
    } as never)
  }
  it('erkennt ein zu ruhiges Video, ein gleiches als gleich, und räumt auf', async () => {
    const r = aufbau()
    const p = { art: 'vergleich', referenz: 'ref', von: 0, bis: 3, ref_von: 0, ref_bis: 3 }
    const ruhig = await r.probe({ ...p, karte: 'ruhig' })
    expect(ruhig).toContain('Die Referenz wechselt das Bild deutlich öfter')
    expect(ruhig).toContain('In der Referenz bewegt sich deutlich mehr.')
    const gleich = await r.probe({ ...p, karte: 'ref' })
    expect(gleich).toContain('Rhythmus, Bewegung und Helligkeit liegen nah beieinander')
    expect(readdirSync(join(root, 'video'))).toEqual([])
    expect(await r.probe({ ...p, karte: 'fehlt' })).toContain('karte: Die Karte fehlt gibt es nicht.')
    expect(await r.probe({ karte: 'ref', art: 'pruefen' })).toContain('nur art „vergleich“')
  }, 60_000)
})
