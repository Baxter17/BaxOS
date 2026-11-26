import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { FINISH_VORLAGEN, parseDrehbuch, parseFinish, parseStil } from '../src/shared/video'
import { ART_DIRECTOR_SYSTEM, kritikPrompt, parseZuordnung, refZeiten, szenenText, videoDauer } from '../src/shared/artDirector'

describe('Finishing (stil.finish)', () => {
  it('Vorlagen dezent und kino, ohne Angabe aus', () => {
    expect(parseStil({ finish: 'kino' })?.finish).toEqual(FINISH_VORLAGEN.kino)
    expect(parseStil({ finish: 'dezent' })?.finish).toEqual(FINISH_VORLAGEN.dezent)
    expect(parseStil({ koernung: true })?.finish).toBeUndefined()
    expect(parseFinish('stark')).toBeUndefined()
    expect(parseFinish(null)).toBeUndefined()
    expect(parseFinish([1, 2])).toBeUndefined()
  })
  it('Einzelwerte werden auf 0 bis 1 begrenzt und überschreiben die Vorlage', () => {
    expect(parseFinish({ vorlage: 'kino', staub: 2, vignette: -1, look: 'warm' })).toEqual({ ...FINISH_VORLAGEN.kino, staub: 1, vignette: 0, look: 'warm' })
    expect(parseFinish({ ueberstrahlung: 0.333 })).toEqual({ ueberstrahlung: 0.33, lichtschein: 0, staub: 0, vignette: 0, look: 'neutral' })
    expect(parseFinish({ look: 'lila', staub: 'viel' })).toBeUndefined()
    expect(parseFinish({ ueberstrahlung: 0, look: 'neutral' })).toBeUndefined()
  })
  it('bleibt im geprüften Drehbuch erhalten', () => {
    const p = parseDrehbuch({ titel: 't', erzaehler: false, stil: { finish: 'kino' }, szenen: [{ typ: 'frei', html: '<div></div>', css: '', js: 'return (l) => {}', dauer: 2 }] })
    expect(p.ok && p.drehbuch.stil?.finish?.look).toBe('kuehl')
  })
  it('Vorlage: Ebenen, SVG-Filter auf den Szenen und lebendes Korn sind eingebaut', () => {
    const dir = join(process.cwd(), 'resources', 'video')
    const html = readFileSync(join(dir, 'index.html'), 'utf8')
    const js = readFileSync(join(dir, 'scenes.js'), 'utf8')
    for (const id of ['f-look', 'f-leak', 'f-staub', 'f-vig', 'f-bloom', 'f-bloom-nah', 'f-bloom-weit']) expect(html).toContain(`id="${id}"`)
    expect(js).toContain("sh.style.filter = 'url(#f-bloom)'")
    expect(js).toContain('const fin = ST.finish ? finishing(ST.finish, P.w, H) : null')
    expect(js).toContain("grain.style.transform")
    // Kein Zufall nach der Uhr: Finishing hängt nur von t ab.
    const teil = js.slice(js.indexOf('const finishing'), js.indexOf('window.__init'))
    expect(teil).not.toMatch(/Math\.random|Date\.now|performance\.now/)
  })
})

describe('Art Director (video_kritik)', () => {
  const szenen = [{ a: 0, b: 2 }, { a: 2, b: 6 }, { a: 6, b: 10 }]
  it('Stelle in der Referenz: dieselbe relative Stelle der Handlung, innerhalb von ref_von bis ref_bis', () => {
    expect(refZeiten({ szenen, dauer: 10, refVon: 0, refBis: 20 })).toEqual([2, 8, 16])
    expect(refZeiten({ szenen, dauer: 10, refVon: 5, refBis: 10 })).toEqual([5.5, 7, 9])
  })
  it('ausdrückliche Zuordnung gewinnt, Ungültiges fällt weg', () => {
    const z = parseZuordnung([{ szene: 2, ref_zeit: 12.345 }, { szene: 0, ref_zeit: 3 }, { szene: 3, ref_zeit: -1 }, 'x'])
    expect(z).toEqual({ 2: 12.345 })
    expect(refZeiten({ szenen, dauer: 10, refVon: 0, refBis: 20, zuordnung: z })).toEqual([2, 12.35, 16])
    expect(parseZuordnung('nein')).toBeUndefined()
    expect(parseZuordnung([])).toBeUndefined()
  })
  it('sichtbarer Text einer Szene: ohne Tags und Stile, gekürzt', () => {
    expect(szenenText({ typ: 'frei', html: '<style>.a{}</style><div class="a">Offene <b>Miete?</b></div>&amp; mehr' })).toBe('Offene Miete? & mehr')
    expect(szenenText({ typ: 'hook', text: 'Kurz', sprecher: 'Satz' })).toBe('Kurz · Satz')
    expect(szenenText({ typ: 'frei', html: 'x'.repeat(300) }).length).toBe(140)
  })
  it('Länge aus der ffmpeg-Ausgabe', () => {
    expect(videoDauer('  Duration: 00:00:26.80, start: 0.000000, bitrate: 15322 kb/s')).toBeCloseTo(26.8)
    expect(videoDauer('Duration: 01:02:03.5,')).toBeCloseTo(3723.5)
    expect(videoDauer('kein Video')).toBeNull()
  })
  it('Auftrag nennt Anordnung, Vorgaben und jedes Bild mit Szene, Zeit und Datei', () => {
    const t = kritikPrompt({ titel: 'Mahnwesen', referenz: { name: 'mwtvnibo9pb4p', anordnung: 'oben' }, vorgaben: 'Farben Weiß, Schwarz, Blau', bilder: [{ szene: 1, datei: '/p/kritik-1/szene-01.jpg', typ: 'frei', text: 'Offene Miete?', zeit: 1.1, refZeit: 0.9 }] })
    expect(t).toContain('oben die Referenz und darunter das Video')
    expect(t).toContain('Vorgaben des Teams')
    expect(t).toContain('Szene 1 (frei, bei 1.1 s, Referenz bei 0.9 s): „Offene Miete?“')
    expect(t).toContain('/p/kritik-1/szene-01.jpg')
    expect(kritikPrompt({ titel: 'x', bilder: [] })).toContain('keine Referenz')
  })
  it('Anweisung: nur Bildqualität, feste Antwortform mit Note und höchstens 5 Befunden', () => {
    for (const w of ['Welt', 'Material', 'Licht', 'Tiefe', 'Schrift', 'Bildaufbau', 'Finish', 'Leben', 'Verlauf', 'nur dasteht', 'Note:', 'höchstens 5 Befunde', 'Read']) expect(ART_DIRECTOR_SYSTEM).toContain(w)
    const t = kritikPrompt({ titel: 'x', bilder: [{ szene: 2, datei: '/p/szene-02.jpg', verlauf: '/p/verlauf-02.jpg', typ: 'frei', text: '', zeit: 3 }] })
    expect(t).toContain('Verlauf (Anfang, Mitte, Ende): /p/verlauf-02.jpg')
    expect(t).toContain('Verlauf aus drei Bildern')
  })
  it('Skill „Video erstellen“ verlangt den Look-Durchgang mit video_kritik und erklärt finish', () => {
    const s = readFileSync(join(process.cwd(), 'resources', 'video', 'SKILL.md'), 'utf8')
    for (const w of ['Look-Durchgang', 'video_kritik', '"finish": "kino"', 'Welt statt Leere', 'Schrift im Raum']) expect(s).toContain(w)
  })
})

// Ende-zu-Ende ohne Modell: Standbilder des Videos und der Referenz werden echt mit ffmpeg zusammengesetzt,
// der Lauf des Art Directors ist ein Platzhalter, der Ordner und Auftrag zurückgibt.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, utimesSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { VideoRenderer } from '../src/main/videoTool'
import { findFfmpeg } from '../src/main/video'
const ffmpegDa = findFfmpeg({ home: homedir(), path: process.env.PATH ?? process.env.Path ?? '' })
const ffprobe = ffmpegDa ? ffmpegDa.replace(/ffmpeg(\.exe)?$/, (_m, e: string | undefined) => `ffprobe${e ?? ''}`) : ''
describe.skipIf(!ffmpegDa)('Art Director: Standbilder mit Referenz (echtes ffmpeg)', () => {
  const ff = ffmpegDa!
  const groesse = (f: string): string => execFileSync(existsSync(ffprobe) ? ffprobe : 'ffprobe', ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', f], { encoding: 'utf8' }).trim()
  const aufbau = (o: { warten?: Promise<void> } = {}) => {
    const root = mkdtempSync(join(tmpdir(), 'kritik-'))
    const blau = join(root, 'blau.jpg')
    execFileSync(ff, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=blue:s=720x1280', '-frames:v', '1', blau])
    writeFileSync(join(root, 'video.json'), JSON.stringify({ ffmpeg: ff }))
    const jpg = readFileSync(blau)
    const lauf = { auftrag: '', ordner: '', n: 0 }
    const r = new VideoRenderer({
      root, configFile: join(root, 'video.json'), resDir: root, home: root,
      card: (id) => (id.startsWith('ref') ? ({ id, kind: 'video', asset: `${id}.mp4` } as never) : undefined),
      assetPath: (a) => join(root, a), key: () => undefined, fetch: (() => undefined) as never,
      open: async () => ({ frame: async () => Buffer.alloc(0), image: async () => ({ toJPEG: () => jpg, resize: () => ({ toJPEG: () => jpg }) }), close: () => undefined }) as never,
      addVideo: async () => 'nein',
      probeDir: join(root, 'probe'),
      kritik: async (dir, system, prompt) => {
        lauf.ordner = dir
        lauf.auftrag = prompt
        lauf.n++
        expect(system).toContain('Art Director')
        if (o.warten) await o.warten
        return 'Note: 6 von 10\nGesamt: leer.\nBefunde:\n1. Szene 1 · Welt · leer → Set bauen'
      }
    })
    return { root, r, lauf }
  }
  const db = { titel: 'Test', erzaehler: false, szenen: [{ typ: 'frei', html: '<div>Offene Miete?</div>', css: '', js: 'return (l) => {}', dauer: 2 }, { typ: 'frei', html: '<div>Bezahlt.</div>', css: '', js: 'return (l) => {}', dauer: 2 }] }

  it('quer: Referenz oben, Video darunter, je Szene ein Bild in probe/kritik/<id>, dann der Auftrag', async () => {
    const { root, r, lauf } = aufbau()
    // Bildschirmaufnahme im Hochformat mit querem Video in der Mitte (wie die Instagram-Referenz).
    execFileSync(ff, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=black:s=1206x2622:d=6', '-f', 'lavfi', '-i', 'testsrc=s=1206x680:d=6', '-filter_complex', '[0][1]overlay=0:847', '-pix_fmt', 'yuv420p', join(root, 'ref1.mp4')])
    const out = await r.kritik({ drehbuch: db, referenz: 'ref1', ausschnitt: { x: 0, y: 0.323, b: 1, h: 0.259 }, vorgaben: 'Weiß, Schwarz, Blau' })
    expect(out).toContain('Note: 6 von 10')
    expect(out).toContain('Referenz ref1 oben im Bild')
    expect(lauf.ordner.startsWith(join(root, 'probe', 'kritik'))).toBe(true)
    expect(readdirSync(lauf.ordner).sort()).toEqual(['szene-01.jpg', 'szene-02.jpg', 'verlauf-01.jpg', 'verlauf-02.jpg'])
    expect(lauf.auftrag).toContain('Verlauf (Anfang, Mitte, Ende)')
    // Verlauf: drei Bilder nebeneinander (Platzhalter ohne Verkleinern: 3 × 720 breit).
    expect(groesse(join(lauf.ordner, 'verlauf-01.jpg'))).toBe('2160,1280')
    expect(lauf.auftrag).toContain('oben die Referenz und darunter das Video')
    expect(lauf.auftrag).toContain('„Offene Miete?“')
    // Breite 720 (wie das Video), Höhe = Referenz-Ausschnitt (1206 × 678 → 720 × 404) + Video (1280).
    expect(groesse(join(lauf.ordner, 'szene-01.jpg'))).toBe('720,1684')
  }, 60_000)

  it('hochkant: Referenz links daneben, gleiche Höhe; Stelle hinter dem Ende fällt auf ein früheres Bild zurück', async () => {
    const { root, r, lauf } = aufbau()
    execFileSync(ff, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=s=540x960:d=3', '-pix_fmt', 'yuv420p', join(root, 'ref2.mp4')])
    const out = await r.kritik({ drehbuch: db, referenz: 'ref2', zuordnung: [{ szene: 2, ref_zeit: 50 }] })
    expect(out).toContain('links im Bild')
    expect(groesse(join(lauf.ordner, 'szene-02.jpg'))).toBe('1440,1280')
    expect(lauf.auftrag).not.toContain('ohne Referenzbild')
  }, 60_000)

  it('ohne Referenz nur das Video; ungültige Szenen werden gemeldet', async () => {
    const { r, lauf } = aufbau()
    const out = await r.kritik({ drehbuch: db, szenen: [2] })
    expect(out).toContain('Art Director (1 Szenen')
    expect(readdirSync(lauf.ordner).sort()).toEqual(['szene-02.jpg', 'verlauf-02.jpg'])
    expect(lauf.auftrag).toContain('keine Referenz')
    expect(await r.kritik({ drehbuch: db, szenen: [20] })).toContain('Keine der angegebenen Szenen')
    expect(lauf.n).toBe(1)
  }, 60_000)

  it('immer nur eine Kritik: die zweite bekommt eine klare Meldung, statt die erste zu stören', async () => {
    let frei: () => void = () => undefined
    const { r, lauf } = aufbau({ warten: new Promise<void>((ok) => (frei = ok)) })
    const erste = r.kritik({ drehbuch: db })
    while (!lauf.n) await new Promise((ok) => setTimeout(ok, 20))
    expect(await r.kritik({ drehbuch: db })).toContain('prüft gerade ein anderes Video')
    frei()
    expect(await erste).toContain('Note: 6 von 10')
    expect(lauf.n).toBe(1)
  }, 60_000)

  it('Aufräumen: alte Kritik-Ordner und Probedateien weg, fremde Ordner wie probe/blender bleiben', async () => {
    const { root, r } = aufbau()
    const probe = join(root, 'probe')
    const alt = Date.now() / 1000 - 3 * 86400
    mkdirSync(join(probe, 'blender'), { recursive: true })
    writeFileSync(join(probe, 'blender', 'probe.jpg'), 'x')
    mkdirSync(join(probe, 'kritik', 'kritik-alt'), { recursive: true })
    writeFileSync(join(probe, 'alt.jpg'), 'x')
    for (const f of [join(probe, 'blender'), join(probe, 'blender', 'probe.jpg'), join(probe, 'kritik', 'kritik-alt'), join(probe, 'alt.jpg')]) utimesSync(f, alt, alt)
    await r.kritik({ drehbuch: db, szenen: [1] })
    expect(existsSync(join(probe, 'blender', 'probe.jpg'))).toBe(true)
    expect(existsSync(join(probe, 'kritik', 'kritik-alt'))).toBe(false)
    expect(existsSync(join(probe, 'alt.jpg'))).toBe(false)
  }, 60_000)
})
