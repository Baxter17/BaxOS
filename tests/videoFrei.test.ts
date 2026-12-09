import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildZeitplan, cardsOf, parseDrehbuch, FREI_MAX } from '../src/shared/video'
import { fetchVideo } from '../src/main/imports'

const js = 'return (l) => {}'
const ok = (szenen: unknown[]) => {
  const p = parseDrehbuch({ titel: 't', erzaehler: false, szenen })
  if (!p.ok) throw new Error(p.fehler.join('\n'))
  return p.drehbuch
}
const fehler = (szenen: unknown[]): string => {
  const p = parseDrehbuch({ titel: 't', szenen })
  return p.ok ? '' : p.fehler.join('\n')
}

describe('Freie Szene und 3D-Szene im Drehbuch', () => {
  it('freie Szene: Code bleibt mit Zeilenumbrüchen, Karten und Modelle werden gebraucht', () => {
    const d = ok([{ typ: 'frei', html: '<div class="a"></div>', css: '.a{left:0}', js: 'const a = 1\r\nreturn (l) => {}', karten: ['b1'], modelle: ['m1'], dauer: 3.25 }])
    const s = d.szenen[0]
    expect(s).toMatchObject({ typ: 'frei', js: 'const a = 1\nreturn (l) => {}', karten: ['b1'], modelle: ['m1'], dauer: 3.25 })
    expect(cardsOf(d)).toEqual([
      { id: 'b1', kind: 'image', szene: 0 },
      { id: 'm1', kind: 'model', szene: 0 }
    ])
  })

  it('freie Szene: Fehler mit klaren Sätzen', () => {
    expect(fehler([{ typ: 'frei' }])).toMatch(/js fehlt/)
    expect(fehler([{ typ: 'frei', js, html: '<img src=x onerror="alert(1)">' }])).toMatch(/ohne <script>/)
    expect(fehler([{ typ: 'frei', js, html: '<script>1</script>' }])).toMatch(/ohne <script>/)
    expect(fehler([{ typ: 'frei', js: 'x'.repeat(FREI_MAX.js + 1) }])).toMatch(/js hat höchstens/)
    expect(fehler([{ typ: 'frei', js, dauer: 30 }])).toMatch(/dauer in Sekunden/)
    // Ohne Sprecher erlaubt (stumme Szene), feste Szenen brauchen ihn weiter.
    expect(fehler([{ typ: 'frei', js }])).toBe('')
    expect(fehler([{ typ: 'aussage', text: 'a' }])).toMatch(/sprecher fehlt/)
  })

  it('3D-Szene: Karte ist ein Modell, Kamera geprüft', () => {
    const d = ok([{ typ: 'modell', karte: 'm1', kamera: 'flug', text: 'Dein Objekt' }])
    expect(d.szenen[0]).toEqual({ typ: 'modell', karte: 'm1', kamera: 'flug', text: 'Dein Objekt' })
    expect(cardsOf(d)).toEqual([{ id: 'm1', kind: 'model', szene: 0 }])
    expect(fehler([{ typ: 'modell' }])).toMatch(/karte fehlt/)
    expect(fehler([{ typ: 'modell', karte: 'm1', kamera: 'wild' }])).toMatch(/kamera ist eine von/)
  })

  it('dauer verlängert die Szene im Zeitplan, auch die letzte', () => {
    const z = buildZeitplan(ok([{ typ: 'frei', js, dauer: 5 }, { typ: 'modell', karte: 'm', dauer: 4 }]))
    expect(z.szenen[1].a).toBeGreaterThanOrEqual(5)
    expect(z.dauer - z.szenen[1].a).toBeGreaterThanOrEqual(4)
  })
})

describe('KI-Clips: Video von einer Adresse', () => {
  const pub = async (): Promise<string[]> => ['93.184.216.34']
  const respond = (body: BodyInit | null, init: ResponseInit) => (async () => new Response(body, init)) as never
  it('nimmt MP4 an, lehnt HTML ab', async () => {
    const r = await fetchVideo('https://videos.example.com/a.mp4', respond(new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]), { status: 200, headers: { 'content-type': 'video/mp4' } }), pub)
    expect(r.ext).toBe('mp4')
    await expect(fetchVideo('https://videos.example.com/a', respond('<html>', { status: 200, headers: { 'content-type': 'text/html' } }), pub)).rejects.toThrow(/Kein unterstütztes Video|nicht/)
    await expect(fetchVideo('http://127.0.0.1/a.mp4', respond(null, { status: 200 }), pub)).rejects.toThrow()
  })
})

describe('Video-Skill', () => {
  it('erklärt freie Szenen, 3D, Probebilder und KI-Clips; altes Verbot ist weg', () => {
    const t = readFileSync(join(__dirname, '..', 'resources', 'video', 'SKILL.md'), 'utf8')
    for (const w of ['"typ": "frei"', 'video_probe', 'clip_import', 'api.modell', '"typ": "modell"']) expect(t).toContain(w)
    expect(t).not.toMatch(/Du baust kein eigenes HTML/)
  })

  it('0.77: Tempo-Kurve, Kurven mit Charakter, eigene Übergangslänge und api.takt', () => {
    const t = readFileSync(join(__dirname, '..', 'resources', 'video', 'SKILL.md'), 'utf8')
    for (const w of ['**Tempo-Kurve:**', '**Auf den Takt:**', '`rampe`', '`anlauf`', '`akzent`', '`einrasten`', '`stopp`', "api.kurve('akzent')(k)", '`takt` (`{ schlaege, achtel, periode, bpm, gemessen, naechster(l) }`', '"uebergangDauer"', '`dauer` (0,4 bis 15 s']) expect(t).toContain(w)
    expect(t).not.toContain('`dauer` (0,8 bis 15 s')
  })
})
