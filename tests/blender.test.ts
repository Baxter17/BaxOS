import { execFileSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { BK_KEIN_EXPORT, BlenderJobs, blenderEnv, clipErgebnis, parseFortschritt, parseVersion, PROBE_DATEI, probeAsset, type BlenderDeps } from '../src/main/blenderJobs'
import type { BkArt, BkAsset, BkTreffer } from '../src/main/blendkit'
import type { PhAsset } from '../src/main/polyhaven'

describe('Blender: Hilfen', () => {
  it('liest Version und Fortschritt', () => {
    expect(parseVersion('Blender 4.2.3 LTS\n\tbuild date: …')).toEqual([4, 2, 3])
    expect(parseVersion('Blender 5.0')).toEqual([5, 0, 0])
    expect(parseVersion('kein Blender')).toBeNull()
    expect(parseFortschritt('BAXOS_FORTSCHRITT 12 60 33.5')).toEqual({ k: 12, n: 60, sek: 33.5 })
    expect(parseFortschritt('Fra:12 Mem:...')).toBeNull()
  })
  it('gibt Blender keine Schlüssel und einen eigenen Temp-Ordner', () => {
    const env = blenderEnv({ PATH: '/bin', HOME: '/h', GITHUB_TOKEN: 'g', ELEVENLABS_API_KEY: 'e', OPENAI_API_KEY: 'o', PYTHONPATH: '/evil', PYTHONHOME: '/evil', ANTHROPIC_API_KEY: 'a', TEMP: '/tmp' }, '/job/tmp')
    expect(env).toMatchObject({ PATH: '/bin', HOME: '/h', TEMP: '/job/tmp', TMP: '/job/tmp', TMPDIR: '/job/tmp', PYTHONNOUSERSITE: '1' })
    for (const k of ['GITHUB_TOKEN', 'ELEVENLABS_API_KEY', 'OPENAI_API_KEY', 'PYTHONPATH', 'PYTHONHOME', 'ANTHROPIC_API_KEY']) expect(env[k], k).toBeUndefined()
  })
})

type Verhalten = 'normal' | 'haengt' | 'startfehler'

/** BlenderJobs mit unechtem Blender: der „Prozess“ schreibt das Ergebnis, das der Test vorgibt. */
function harness(antwort: (auftrag: Record<string, unknown>) => Record<string, unknown>, version: string | (() => string) = 'Blender 4.2.1', verhalten: (auftrag: Record<string, unknown>) => Verhalten = () => 'normal', extra: Partial<BlenderDeps> = {}) {
  const base = mkdtempSync(join(tmpdir(), 'baxos-blender-'))
  const res = join(base, 'res')
  mkdirSync(join(res, 'fonts'), { recursive: true })
  const calls: { args: string[]; env: NodeJS.ProcessEnv; signale: (string | undefined)[] }[] = []
  const models: { file: string; taskId?: string }[] = []
  const sceneCards: { id: string; fassung: number; karte?: string; file: string }[] = []
  let sceneCardFehler = ''
  const notes: string[] = []
  const jobs = new BlenderJobs({
    root: join(base, 'daten'),
    resDir: res,
    find: () => '/opt/blender/blender',
    versionText: async () => (typeof version === 'function' ? version() : version),
    card: (id) => (id === 'k1' ? ({ id, kind: 'image', asset: 'k1.png' } as never) : undefined),
    assetPath: (a) => join(base, a),
    probeDir: join(base, 'probe'),
    ffmpeg: () => '/gibt/es/nicht/ffmpeg',
    addClip: async () => 'nicht im Test',
    addModel: async (file, _name, o) => {
      models.push({ file, ...(o.taskId ? { taskId: o.taskId } : {}) })
      return { id: 'm1' } as never
    },
    killMs: { hart: 20, aufgeben: 60 },
    ...extra,
    sceneCard: async (o) => {
      if (sceneCardFehler) throw new Error(sceneCardFehler)
      notes.push(o.note)
      sceneCards.push({ id: o.id, fassung: o.fassung, file: o.file, ...(o.karte ? { karte: o.karte } : {}) })
      return o.karte ?? `karte${sceneCards.length}`
    },
    spawnBlender: ((_cmd: string, args: string[], opts: { env: NodeJS.ProcessEnv }) => {
      const call = { args, env: opts.env, signale: [] as (string | undefined)[] }
      calls.push(call)
      const p = new EventEmitter() as EventEmitter & { stdout: EventEmitter; stderr: EventEmitter; kill: (sig?: string) => void }
      p.stdout = new EventEmitter()
      p.stderr = new EventEmitter()
      // Bewusst ohne pid: unter Windows würde taskkill sonst einen echten Prozess mit dieser Nummer beenden.
      const auftrag = JSON.parse(readFileSync(args[args.length - 1], 'utf8')) as Record<string, unknown>
      const v = verhalten(auftrag)
      // Hängt: ignoriert jedes Beenden (Treiber), sonst endet er beim Beenden.
      p.kill = (sig?: string) => {
        call.signale.push(sig)
        if (v !== 'haengt') setTimeout(() => p.emit('close', null), 1)
      }
      setTimeout(() => {
        if (v === 'haengt') return
        if (v === 'startfehler') {
          p.emit('error', new Error('spawn ENOENT'))
          p.emit('close', -2)
          return
        }
        const r = antwort(auftrag)
        if (auftrag.art === 'szene' && r.ok) writeFileSync(String(auftrag.blend), 'BLEND')
        if (auftrag.art === 'szene' && r.ok && auftrag.glb) {
          writeFileSync(String(auftrag.glb), 'GLB')
          r.modell = auftrag.glb
        }
        if (r.bilder) for (const b of r.bilder as string[]) writeFileSync(b, 'PNG')
        writeFileSync(String(auftrag.ergebnis), JSON.stringify({ fehler: [], warnungen: [], info: {}, bilder: [], ...r }))
        p.emit('exit', 0)
        p.emit('close', 0)
      }, 5)
      return p
    }) as never
  })
  writeFileSync(join(base, 'k1.png'), 'PNG')
  return { jobs, calls, base, models, sceneCards, notes, fehler: (t: string) => (sceneCardFehler = t) }
}

const SZENE_OK = (a: Record<string, unknown>) => ({ ok: true, info: { version: '4.2.1', engine: 'EEVEE', breite: a.breite, hoehe: a.hoehe, bilder: 90, sekunden: 3, fps: 30, kamera: 'Kamera', objekte: { MESH: 2 }, vorschau_bild: 45, vorschau_sekunden: 4 }, bilder: [join(String(a.ordner), 'vorschau.png')] })

describe('Blender: Bilder im Chat und Szenen im Board', () => {
  it('liefert nur Bilder direkt im Probe-Ordner mit gültigem Namen', () => {
    expect(PROBE_DATEI.test('smwwc9pzbe387-0mwwccwni-0012-1-probe_01_0001.png')).toBe(true)
    expect(PROBE_DATEI.test('smwwc9pzbe387-0mwwccwni-0012-0-vorschau.png')).toBe(true)
    for (const bad of ['../x.png', 'smwwc9pzbe387-0mwwccwni-0012-0-..png', 'board.json', 'smwwc9pzbe387-0mwwccwni-0012-0-x.svg']) expect(PROBE_DATEI.test(bad), bad).toBe(false)
    const a = join('/daten', 'assets')
    expect(probeAsset(a, join(a, 'probe', 'blender', 'smwwc9pzbe387-0mwwccwni-0012-0-kachel.png'))).toBe('probe/blender/smwwc9pzbe387-0mwwccwni-0012-0-kachel.png')
    expect(probeAsset(a, join(a, 'probe', 'smwwc9pzbe387-0mwwccwni-0012-0-kachel.png'))).toBeNull()
    expect(probeAsset(a, join('/anders', 'probe', 'blender', 'smwwc9pzbe387-0mwwccwni-0012-0-kachel.png'))).toBeNull()
  })
  it('zeigt Vorschau und Probe im Chat, legt je Szene eine Karte an und ersetzt sie bei jeder Fassung', async () => {
    const h = harness((a) => {
      if (a.art === 'szene') return SZENE_OK(a)
      const bilder = [0, 1, 2, 3].map((i) => join(String(a.ordner), i ? `probe_0${i}_00${i}0.png` : 'kachel.png'))
      return { ok: true, bilder, info: { probe_bilder: [1, 60, 120], sekunden_je_bild: [1, 1, 1], schaetzung_sekunden_voll: 30 } }
    })
    const gezeigt: { art: string; szene: string; bilder: { file: string; label: string }[] }[] = []
    const ctx = { team: '3d' as const, lane: '3d', chatId: 'c3', images: (o: { art: string; szene: string; bilder: { file: string; label: string }[] }) => gezeigt.push(o) }
    const r1 = await h.jobs.tool('blender_szene', { skript: 'x', titel: 'Schwebendes Handy' }, ctx)
    expect(r1).toContain('Fassung 1')
    expect(r1).not.toContain('szene.blend')
    const id = /Szene (s[a-z0-9]+)/.exec(r1)![1]
    expect(gezeigt[0]).toMatchObject({ art: 'vorschau', szene: id, bilder: [{ label: 'Bild 45' }] })
    expect(probeAsset(join(h.base, 'probe', '..'), gezeigt[0].bilder[0].file)).toBe(`probe/blender/${gezeigt[0].bilder[0].file.split(/[\\/]/).pop()}`)
    expect(h.sceneCards).toEqual([{ id, fassung: 1, file: expect.stringMatching(/auftraege.+szene\.glb$/) }])
    // Die temporäre Datei ist nach dem Anlegen weg.
    expect(existsSync(h.sceneCards[0].file)).toBe(false)
    await h.jobs.tool('blender_szene', { skript: 'y', szene: id }, ctx)
    expect(h.sceneCards[1]).toMatchObject({ id, fassung: 2, karte: 'karte1' })
    expect(await h.jobs.tool('blender_probe', { szene: id, bilder: [1, 60, 120] }, ctx)).toContain('Nenne ihm keine Dateipfade')
    expect(gezeigt.at(-1)).toMatchObject({ art: 'probe', bilder: [{ label: 'Bild 1' }, { label: 'Bild 60' }, { label: 'Bild 120' }] })
    expect(h.jobs.scenes()).toEqual([expect.objectContaining({ id, titel: 'Schwebendes Handy', fassung: 2, karte: 'karte1', karteFassung: 2, chatId: 'c3', team: '3d' })])
    expect(h.jobs.blendOf(id)).toBe(join(h.base, 'daten', id, 'szene.blend'))
    for (const bad of ['../daten', 'sgibtsnicht1', 42, 's/../x']) expect(h.jobs.blendOf(bad)).toBeNull()
    // Thomas öffnet eine Kopie der Fassung, die nächste Fassung überschreibt sie nicht.
    expect(h.jobs.blendFuerThomas(id)).toBe(join(h.base, 'daten', id, 'fuer-dich', 'szene-fassung-2.blend'))
    expect(h.jobs.blendFuerThomas('../x')).toBeNull()
    // Klappt die Ansicht im Board nicht, bleibt die Karte, die Fassung zählt weiter und der Agent erfährt den Grund.
    h.fehler('Die 3D-Ansicht ist größer als 100 MB und kommt nicht ins Board.')
    expect(await h.jobs.tool('blender_szene', { skript: 'z', szene: id }, ctx)).toContain('größer als 100 MB')
    expect(h.jobs.scenes()[0]).toMatchObject({ fassung: 3, karte: 'karte1', karteFassung: 2 })
  })
})

describe('Blender: Aufträge', () => {
  const ctx = { team: '3d' as const, lane: '3d' }
  it('nur das 3D-Team, nur ab Blender 4.2, eine fehlende Version sperrt nicht dauerhaft', async () => {
    const h = harness(() => ({ ok: true }))
    expect(await h.jobs.tool('blender_szene', { skript: 'x' }, { team: 'content', lane: 'content' })).toContain('nur das 3D-Team')
    const alt = harness(() => ({ ok: true }), 'Blender 3.6.5')
    expect(await alt.jobs.tool('blender_szene', { skript: 'x' }, ctx)).toContain('zu alt')
    // Erster Start dauert zu lange (keine Ausgabe): beim nächsten Aufruf wird neu gefragt.
    let n = 0
    const langsam = harness(SZENE_OK, () => (n++ === 0 ? '' : 'Blender 4.2.1'))
    expect(await langsam.jobs.tool('blender_szene', { skript: 'x' }, ctx)).toContain('meldet keine Version')
    expect(await langsam.jobs.tool('blender_szene', { skript: 'x' }, ctx)).toContain('gebaut (neu,')
  })
  it('startet Blender abgeschottet und legt die Szene erst nach Erfolg ab', async () => {
    const h = harness(SZENE_OK)
    const r = await h.jobs.tool('blender_szene', { skript: 'import bpy', titel: 'Test', bilder: ['k1'], format: '16:9' }, ctx)
    expect(r).toContain('gebaut (neu,')
    expect(r).toContain('1920×1080')
    const id = /Szene (s[a-z0-9]+)/.exec(r)![1]
    expect(existsSync(join(h.base, 'daten', id, 'szene.blend'))).toBe(true)
    const { args, env } = h.calls[0]
    expect(args.slice(0, 5)).toEqual(['-b', '--factory-startup', '--disable-autoexec', '--offline-mode', '--python-exit-code'])
    expect(env.ANTHROPIC_API_KEY).toBeUndefined()
    const auftrag = JSON.parse(readFileSync(args[args.length - 1], 'utf8'))
    expect(auftrag.bilder).toEqual({ k1: join(h.base, 'k1.png') })
    expect(Object.keys(auftrag.schriften)).toEqual(['inter-400', 'inter-600', 'inter-800', 'serif', 'serif-kursiv'])
    expect(await h.jobs.tool('blender_probe', { szene: 'sgibtsnicht1' }, ctx)).toContain('gibt es nicht')
  })
  it('meldet Fehler des Skripts und hinterlässt bei einer neuen Szene keinen Ordner', async () => {
    const h = harness(() => ({ ok: false, fehler: ['Schutzprüfung: Zeile 1: Import „os“ ist nicht erlaubt.'] }))
    const r = await h.jobs.tool('blender_szene', { skript: 'import os' }, ctx)
    expect(r).toContain('Import „os“')
    expect(existsSync(join(h.base, 'daten')) ? readdirSync(join(h.base, 'daten')) : []).toEqual([])
  })
  it('lehnt unbekannte und falsche Karten ab, bevor Blender startet', async () => {
    const h = harness(() => ({ ok: true }))
    expect(await h.jobs.tool('blender_szene', { skript: 'x', bilder: ['nix'] }, ctx)).toContain('gibt es nicht')
    expect(h.calls).toHaveLength(0)
  })
  it('Abbruch: hängender Blender wird hart beendet, Eingereihtes dieser Spur startet nicht, andere Spuren laufen', async () => {
    const h = harness(SZENE_OK, 'Blender 4.2.1', (a) => (String(a.skript).endsWith('.py') && readFileSync(String(a.skript), 'utf8') === 'haengt' ? 'haengt' : 'normal'))
    const a = h.jobs.tool('blender_szene', { skript: 'haengt' }, ctx)
    await new Promise((r) => setTimeout(r, 20))
    const b = h.jobs.tool('blender_szene', { skript: 'zwei' }, ctx)
    const c = h.jobs.tool('blender_szene', { skript: 'drei' }, { team: '3d', lane: '3d~2' })
    h.jobs.cancel('3d')
    expect(await a).toContain('beendet')
    expect(await b).toMatch(/^Abgebrochen/)
    expect(await c).toContain('gebaut (neu,')
    expect(h.calls).toHaveLength(2)
    expect(h.calls[0].signale).toEqual([undefined, 'SIGKILL'])
  })
  it('Startfehler beendet den Lauf einmal, der nächste läuft normal', async () => {
    let erst = true
    const h = harness(SZENE_OK, 'Blender 4.2.1', () => (erst ? ((erst = false), 'startfehler') : 'normal'))
    expect(await h.jobs.tool('blender_szene', { skript: 'x' }, ctx)).toContain('ließ sich nicht starten')
    expect(await h.jobs.tool('blender_szene', { skript: 'y' }, ctx)).toContain('gebaut (neu,')
  })
  it('Render räumt Einzelbilder auch nach Fehlern weg; Modelle gehören zur Aufgabe des Aufrufs', async () => {
    const h = harness((a) => {
      if (a.art === 'szene') return SZENE_OK(a)
      if (a.art === 'render') {
        mkdirSync(join(String(a.ordner), 'bilder'), { recursive: true })
        writeFileSync(join(String(a.ordner), 'bilder', '00001.png'), 'PNG')
        return { ok: false, fehler: ['Speicher voll'] }
      }
      const m = join(String(a.ordner), 'modell.glb')
      writeFileSync(m, 'GLB')
      return { ok: true, modell: m }
    })
    const id = /Szene (s[a-z0-9]+)/.exec(await h.jobs.tool('blender_szene', { skript: 'x' }, ctx))![1]
    expect(await h.jobs.tool('blender_render', { szene: id }, ctx)).toContain('Speicher voll')
    const auftraege = join(h.base, 'daten', id, 'auftraege')
    for (const j of readdirSync(auftraege)) expect(existsSync(join(auftraege, j, 'bilder')), j).toBe(false)
    expect(await h.jobs.tool('blender_modell', { szene: id }, { ...ctx, taskId: 'aufgabe-7' })).toContain('Karte m1')
    expect(h.models[0].taskId).toBe('aufgabe-7')
  })
})

describe.skipIf(process.platform === 'win32')('Blender: Clip mit durchsichtigem Hintergrund', () => {
  /** Unechtes ffmpeg: schreibt die letzte Angabe als Datei; mit ohneVp9 scheitert libvpx. */
  function ffmpegFake(base: string, ohneVp9: boolean): string {
    const f = join(base, 'ffmpeg-fake.sh')
    writeFileSync(f, `#!/bin/sh\nfor last; do :; done\nargs="$*"\n${ohneVp9 ? 'case "$args" in *libvpx*) echo "Unknown encoder libvpx-vp9" >&2; exit 1;; esac\n' : ''}echo "$args" > "$last"\n`)
    chmodSync(f, 0o755)
    return f
  }
  function lauf(transparent: boolean, ohneVp9: boolean) {
    const clips: { file: string; name: string; inhalt: string; note: string }[] = []
    const base = mkdtempSync(join(tmpdir(), 'baxos-ff-'))
    const h = harness(
      (a) => {
        if (a.art === 'szene') return SZENE_OK(a)
        mkdirSync(join(String(a.ordner), 'bilder'), { recursive: true })
        writeFileSync(join(String(a.ordner), 'bilder', '00001.png'), 'PNG')
        return { ok: true, ordner_bilder: join(String(a.ordner), 'bilder'), info: { fps: 30, renderzeit: 5, transparent } }
      },
      'Blender 4.2.1',
      () => 'normal',
      {
        ffmpeg: () => ffmpegFake(base, ohneVp9),
        addClip: async (file, name, o) => {
          clips.push({ file, name, inhalt: readFileSync(file, 'utf8'), note: o.note })
          return { id: 'c1' } as never
        }
      }
    )
    return { h, clips }
  }
  const ctx = { team: '3d' as const, lane: '3d' }
  async function rendere(l: ReturnType<typeof lauf>): Promise<string> {
    const id = /Szene (s[a-z0-9]+)/.exec(await l.h.jobs.tool('blender_szene', { skript: 'x' }, ctx))![1]
    return l.h.jobs.tool('blender_render', { szene: id }, ctx)
  }
  it('schreibt bei film_transparent eine WebM mit Alpha', async () => {
    const l = lauf(true, false)
    const t = await rendere(l)
    expect(l.clips).toHaveLength(1)
    expect(l.clips[0].name).toMatch(/\.webm$/)
    expect(l.clips[0].file).toMatch(/clip\.webm$/)
    expect(l.clips[0].inhalt).toContain('libvpx-vp9')
    expect(l.clips[0].inhalt).toContain('yuva420p')
    expect(t).toContain('Karte c1')
    expect(t).toContain('durchsichtigen Hintergrund')
    expect(t).toContain('clip_holen')
    expect(t).toContain("<OffthreadVideo transparent src={staticFile('<name>.webm')} />")
    // Beide Wege: auch das Drehbuch des eigenen Renderers, ohne vollbild (die Figur steht frei).
    expect(t).toContain('{"typ": "clip", "karte": "c1", "sprecher": "…"}')
    expect(t).not.toMatch(/^WARNUNG/)
    expect(l.clips[0].note).toContain('mit durchsichtigem Hintergrund')
  })
  it('bleibt ohne Durchsicht beim MP4', async () => {
    const l = lauf(false, false)
    const t = await rendere(l)
    expect(l.clips[0].name).toMatch(/\.mp4$/)
    expect(l.clips[0].inhalt).toContain('libx264')
    expect(l.clips[0].inhalt).toContain('yuv420p')
    expect(t).not.toContain('Durchsichtigkeit')
    expect(t).not.toContain('WARNUNG')
    // Beide Wege: Drehbuch mit vollbild (Hochformat, fester Hintergrund) und Remotion ohne transparent.
    expect(t).toContain('{"typ": "clip", "karte": "c1", "vollbild": true, "sprecher": "…"}')
    expect(t).toContain("<OffthreadVideo src={staticFile('<name>.mp4')} />")
    expect(t).not.toContain('transparent')
  })
  it('fällt ohne libvpx auf MP4 zurück und sagt, dass die Durchsichtigkeit fehlt', async () => {
    const l = lauf(true, true)
    const t = await rendere(l)
    expect(l.clips).toHaveLength(1)
    expect(l.clips[0].name).toMatch(/\.mp4$/)
    expect(l.clips[0].inhalt).toContain('libx264')
    // Laut: der Text beginnt mit der Warnung, die Karte sagt es auch.
    expect(t).toMatch(/^WARNUNG: Der Clip hat KEINEN durchsichtigen Hintergrund/)
    expect(t).toContain('libvpx')
    expect(t).not.toContain('<OffthreadVideo transparent')
    expect(l.clips[0].note).toMatch(/^ACHTUNG: KEIN durchsichtiger Hintergrund/)
  })
  it('nennt Länge in Sekunden und Frames für die Szene', () => {
    const t = clipErgebnis({ karte: 'c9', bilder: 120, fps: 30, breite: 1080, hoehe: 1920, webm: true, verlust: '', renderzeit: '2 Min.' })
    expect(t).toContain('4,0 s = 120 Bilder bei 30 fps')
    expect(t).toContain('mit 30 fps 120 Frames, mit 60 fps 240 Frames')
    expect(t).toContain('<Sequence durationInFrames={120}>')
    // Querformat mit festem Hintergrund: kein vollbild (würde beschnitten), gerahmt.
    const q = clipErgebnis({ karte: 'c9', bilder: 90, fps: 30, breite: 1920, hoehe: 1080, webm: false, verlust: '', renderzeit: '1 Min.' })
    expect(q).toContain('{"typ": "clip", "karte": "c9", "sprecher": "…"}')
    expect(q).toContain('3,0 s')
  })
})

/** Schutzprüfung (Python). Läuft, wenn ein Python 3 da ist. */
function python(): string | null {
  for (const p of ['python3', 'python']) {
    try {
      if (/Python 3/.test(execFileSync(p, ['--version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }))) return p
    } catch {
      // weiter
    }
  }
  return null
}
const py = python()
// Ohne numpy (z. B. nur mit -I nicht auffindbar) wird der Säubern-Test sichtbar übersprungen, nicht still grün.
const numpyDa = ((): boolean => {
  if (!py) return false
  try {
    execFileSync(py, ['-I', '-c', 'import numpy'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
})()
describe.skipIf(!py)('Blender: Schutzprüfung der Skripte (schutz.py)', () => {
  const pruefe = (codes: string[]): string[][] => {
    const script = `import json,sys\nsys.path.insert(0, ${JSON.stringify(join(process.cwd(), 'resources', 'blender'))})\nsys.dont_write_bytecode=True\nimport schutz\nprint(json.dumps([schutz.pruefe(c) for c in json.loads(sys.stdin.read())]))`
    return JSON.parse(execFileSync(py!, ['-I', '-c', script], { input: JSON.stringify(codes), encoding: 'utf8' })) as string[][]
  }
  it('lässt normale Szenen-Skripte durch', () => {
    const ok = ["import bpy, math\nfrom mathutils import Vector\nbpy.ops.mesh.primitive_cube_add(size=2)\no = bpy.context.object\no.modifiers.new(name='R', type='BEVEL')\nm = baxos.material('A', '#FF00AA', art='glanz')\nc = bpy.data.curves.new('T', type='FONT'); c.body = 'Hallo'; c.font = baxos.schrift('inter', 800)\nk = bpy.context.scene.camera\nk.constraints.new('FOLLOW_PATH').use_curve_follow = True\nprint(f'{len([1,2])}')"]
    expect(pruefe(ok)).toEqual([[]])
  })
  it.skipIf(!numpyDa)('säubert Screenshots: Fensterrand, Scrollleiste und runde Ecken weg, echte Apps bleiben', () => {
    const script = `import sys, json
sys.path.insert(0, ${JSON.stringify(join(process.cwd(), 'resources', 'blender'))})
sys.dont_write_bytecode = True
import numpy as np
from bildrand import display_abbildung, rahmen_finden
def fenster():
    a = np.ones((400, 200, 3))
    a[:, :180] = (0.04, 0.1, 0.16)
    a[:, 184:192] = 0.55
    for y in range(12):
        for x in range(12):
            if (12 - x) ** 2 + (12 - y) ** 2 > 144:
                a[y, x] = 1.0; a[y, 179 - x] = 1.0; a[399 - y, x] = 1.0; a[399 - y, 179 - x] = 1.0
    return a
app = np.zeros((400, 200, 3)); app[:] = (0.04, 0.1, 0.16); app[:40] = (0.2, 0.3, 0.8); app[100:110, 20:180] = 1.0
hell = np.ones((400, 200, 3)); hell[50:60, 20:180] = 0.1
linie = fenster(); linie[398:400, :30] = 0.0; linie[398:400, 46] = 1.0
# Saubere dunkle App mit Titel und einer großen Karte mit runden Ecken: kein Fenster, nichts schneiden.
karte = np.zeros((400, 200, 3)); karte[15:18, 20:120] = 1.0; karte[40:380, 8:192] = 0.12
for y in range(10):
    for x in range(10):
        if (10 - x) ** 2 + (10 - y) ** 2 > 100:
            karte[40 + y, 8 + x] = 0; karte[379 - y, 191 - x] = 0
# Freigestelltes Bild mit durchsichtigen Ecken (App-Icon): nichts schneiden.
icon = np.ones((400, 200, 4)); icon[:, :, :3] = 0.9; icon[40:360, 20:180, :3] = 0.2; icon[0, 0, 3] = icon[0, -1, 3] = icon[-1, 0, 3] = icon[-1, -1, 3] = 0
abb = [display_abbildung(0.5, 0.46, 0.0), display_abbildung(1.6, 0.46, 0.0), display_abbildung(0.46, 0.46, 0.1)]
print(json.dumps([rahmen_finden(fenster()), rahmen_finden(app), rahmen_finden(hell), rahmen_finden(linie), rahmen_finden(karte), rahmen_finden(icon), abb]))`
    const out = JSON.parse(execFileSync(py!, ['-I', '-c', script], { encoding: 'utf8' }))
    const [fenster, app, hell, linie, karte, icon, abb] = out as [number[], null, null, number[], null, null, number[][]]
    expect(fenster[0]).toBeGreaterThanOrEqual(12)
    expect(fenster[1]).toBeGreaterThanOrEqual(12)
    expect(fenster[0]).toBeLessThan(40)
    expect(fenster[2]).toBe(0)
    expect(fenster[3]).toBe(20)
    expect(app).toBeNull()
    expect(hell).toBeNull()
    // Dunkle Linie mit hellem Punkt ganz unten (echter Screenshot): die runde Ecke darüber wird trotzdem erkannt.
    expect(linie[1]).toBeGreaterThanOrEqual(12)
    expect(linie[3]).toBe(20)
    expect(karte).toBeNull()
    expect(icon).toBeNull()
    // Display-Abbildung ohne Verzerren: zu breit mittig zugeschnitten, zu hoch oben bündig, Rand oben frei.
    const [breit, quer, mitRand] = abb
    expect(breit[0]).toBeCloseTo(0.92, 2)
    expect(breit[1]).toBe(1)
    expect(breit[2]).toBeCloseTo(0.04, 2)
    expect(quer[0]).toBeCloseTo(0.2875, 3)
    expect(mitRand[1]).toBeCloseTo(1, 3)
    expect(mitRand[3]).toBeCloseTo(0.1, 3)
  })
  it('jedes Beispiel im 3D-Skill besteht die Prüfung', () => {
    const skill = readFileSync(join(process.cwd(), 'resources', 'blender', 'SKILL.md'), 'utf8')
    const beispiele = [...skill.matchAll(/```python\n([\s\S]*?)```/g)].map((m) => m[1])
    expect(beispiele.length).toBeGreaterThanOrEqual(3)
    // Produkt mit Handy oder Welt mit Stil-Rezept.
    for (const b of beispiele) expect(b).toMatch(/baxos\.(handy|stil)\(/)
    expect(beispiele.some((b) => b.includes('baxos.handy('))).toBe(true)
    expect(beispiele.some((b) => b.includes('baxos.schreibtisch('))).toBe(true)
    expect(pruefe(beispiele)).toEqual(beispiele.map(() => []))
  })
  it('sperrt Dateien, System, Interna und Code in der Szene', () => {
    const bad = ['import os', "__import__('os')", "open('x')", "getattr(bpy, 'utils')", 'x = (1).__class__', "'{0.__class__}'.format(1)", "bpy.data.images.load('C:/x.png')", "bpy.context.scene.render.filepath = 'x'", "bpy.ops.wm.save_as_mainfile(filepath='x')", "bpy.ops.export_scene.gltf()", "bpy.data.texts.new('x')", "o.driver_add('location')", "m.node_tree.nodes.new('ShaderNodeScript')", "bpy.context.window_manager.clipboard", 'class A:\n  pass', "g = (x for x in []); g.gi_frame.f_globals", 'import bpy_extras', 'bpy.app.handlers.frame_change_pre.append(f)', "bpy.ops.text.run_script()"]
    for (const [i, r] of pruefe(bad).entries()) expect(r.length, bad[i]).toBeGreaterThan(0)
  })
  it('Modelle aus dem Board: nur eingebettete Daten, jeder Verweis auf eine Datei ist ein Befund (gltf_verweise)', () => {
    const ordner = mkdtempSync(join(tmpdir(), 'baxos-gltf-'))
    const datei = (name: string, inhalt: string | Buffer): string => {
      const f = join(ordner, name)
      writeFileSync(f, inhalt)
      return f
    }
    const zahlen = (...n: number[]): Buffer => Buffer.from(new Uint32Array(n).buffer)
    /** .glb wie in Blender: Kopf, JSON-Stück, BIN-Stück. */
    const glb = (name: string, j: Record<string, unknown>, typ = 'JSON'): string => {
      const text = JSON.stringify({ asset: { version: '2.0' }, ...j })
      const js = Buffer.from(text.padEnd(Math.ceil(text.length / 4) * 4, ' '))
      const bin = Buffer.alloc(16)
      const inhalt = Buffer.concat([zahlen(js.length), Buffer.from(typ.padEnd(4, '\0')), js, zahlen(bin.length), Buffer.from('BIN\0'), bin])
      return datei(name, Buffer.concat([Buffer.from('glTF'), zahlen(2, 12 + inhalt.length), inhalt]))
    }
    const gltf = (name: string, j: Record<string, unknown>): string => datei(name, JSON.stringify({ asset: { version: '2.0' }, ...j }))
    const png64 = 'data:image/png;base64,iVBORw0KGgo='
    const faelle: [string, boolean][] = [
      [glb('eingebettet.glb', { buffers: [{ byteLength: 16 }], images: [{ bufferView: 0, mimeType: 'image/png' }] }), true],
      [glb('ohne_bilder.glb', { buffers: [{ byteLength: 16 }] }), true],
      [gltf('base64.gltf', { buffers: [{ uri: 'data:application/octet-stream;base64,AAAA', byteLength: 3 }], images: [{ uri: png64 }, { uri: null }] }), true],
      [glb('bild_abs.glb', { images: [{ uri: '/etc/passwd', name: 'x' }] }), false],
      [glb('bild_win.glb', { images: [{ uri: 'C:\\Users\\name\\.ssh\\id_rsa' }] }), false],
      [glb('bild_rel.glb', { images: [{ uri: '../../geheim.png' }] }), false],
      [glb('bild_datei.glb', { images: [{ uri: 'textur.png' }] }), false],
      [glb('bild_url.glb', { images: [{ uri: 'file:///etc/passwd' }] }), false],
      // Ohne ;base64, liest der Import ein data: als Pfad (normpath macht aus data:x/../.. einen Weg nach oben).
      [glb('bild_data.glb', { images: [{ uri: 'data:x/../../../geheim.png' }] }), false],
      [glb('bild_leer.glb', { images: [{ uri: '' }] }), false],
      [glb('bild_zahl.glb', { images: [{ uri: 7 }] }), false],
      [glb('puffer.glb', { buffers: [{ byteLength: 16 }, { uri: '../../geheim.png', byteLength: 60 }] }), false],
      [gltf('puffer.gltf', { buffers: [{ uri: 'szene.bin', byteLength: 60 }] }), false],
      [glb('puffer_data.glb', { buffers: [{ uri: 'data:../../../geheim.bin', byteLength: 60 }] }), false],
      [glb('liste.glb', { images: { uri: 'x' } }), false],
      [glb('eintrag.glb', { images: ['../x.png'] }), false],
      [glb('kein_json.glb', { images: [] }, 'BIN'), false],
      // Unlesbar gilt als Befund (lieber ablehnen als ungeprüft importieren).
      [datei('kaputt.gltf', '{"asset": {"version": "2.0"}, "images": [{"uri": "/etc/passwd"}'), false],
      [datei('kurz.glb', 'glTF'), false],
      [join(ordner, 'fehlt.glb'), false]
    ]
    const script = `import json,sys\nsys.path.insert(0, ${JSON.stringify(join(process.cwd(), 'resources', 'blender'))})\nsys.dont_write_bytecode=True\nimport schutz\nprint(json.dumps([schutz.gltf_verweise(p) for p in json.loads(sys.stdin.read())]))`
    const r = JSON.parse(execFileSync(py!, ['-I', '-c', script], { input: JSON.stringify(faelle.map((f) => f[0])), encoding: 'utf8' })) as string[][]
    for (const [i, [f, ok]] of faelle.entries()) {
      if (ok) expect(r[i], f).toEqual([])
      else expect(r[i].length, f).toBeGreaterThan(0)
    }
    expect(r[3][0]).toBe('Bild „x“ verweist auf „/etc/passwd“')
    expect(r[11][0]).toBe('Puffer „1“ verweist auf „../../geheim.png“')
  })
})

/**
 * baxos.modell in echtem Blender: ganze Szene mit texturierter .glb (art_szene) und .glb mit Verweisen auf Dateien.
 * Läuft, wenn BAXOS_BPY_PYTHON auf ein Python mit bpy zeigt (z. B. pip install bpy==4.2.0 in einer venv mit
 * Python 3.11); sonst sichtbar übersprungen.
 */
const pythonMitBpy = process.env.BAXOS_BPY_PYTHON && existsSync(process.env.BAXOS_BPY_PYTHON) ? process.env.BAXOS_BPY_PYTHON : null
describe.skipIf(!pythonMitBpy)('Blender: Modelle aus dem Board in echtem Blender (baxos.modell)', () => {
  type Fall = { ok?: boolean; fehler?: string[]; bilder?: { name: string; pfad: string; eingepackt: boolean; pfad_kopie: string[]; geheim: boolean }[]; glb_bilder?: number; ausnahme?: string }
  let r: Record<string, Fall> = {}
  it('eine Szene mit texturierter .glb baut, die Textur bleibt eingebettet und kommt in die .glb fürs Board', () => {
    const aus = execFileSync(pythonMitBpy!, ['-I', join(process.cwd(), 'tests', 'fixtures', 'blender', 'modell_texturen.py'), join(process.cwd(), 'resources', 'blender')], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 240_000, maxBuffer: 64 * 1024 * 1024 })
    const zeile = aus.split('\n').find((z) => z.startsWith('ERGEBNIS '))
    if (!zeile) throw new Error(`Kein Ergebnis von modell_texturen.py:\n${aus.slice(-2000)}`)
    r = JSON.parse(zeile.slice('ERGEBNIS '.length)) as typeof r
    expect(r.eingebettet).toEqual({ ok: true, fehler: [], bilder: [{ name: '1floor', pfad: '', eingepackt: true, pfad_kopie: [''], geheim: false }], glb_bilder: 1 })
  }, 300_000)
  it('lehnt .glb ab, deren Bild oder Puffer auf eine Datei der Platte verweist (absolut, ../, data: ohne base64)', () => {
    for (const f of ['bild_abs', 'bild_rel', 'bild_data', 'puffer']) {
      expect(r[f]?.ok, f).toBe(false)
      expect((r[f].fehler ?? []).join(' '), f).toMatch(/Das Modell „m1“ ist abgelehnt: (Bild „1floor|Puffer „1)“ verweist auf „[^“]*geheim\.png“\. Nur Modelle, die ihre Texturen eingebettet mitbringen/)
      // Nichts von der Platte in der Szene.
      expect(r[f].bilder, f).toEqual([])
    }
  })
  it('ohne Vorprüfung lehnt die Prüfung beim Import ein Bild als Datei daneben ab (fremde Puffer sieht nur die Vorprüfung)', () => {
    for (const f of ['ohne_vorpruefung_abs', 'ohne_vorpruefung_rel']) {
      expect(r[f]?.ok, f).toBe(false)
      expect((r[f].fehler ?? []).join(' '), f).toMatch(/Das Modell „m1“ ist abgelehnt: die Textur „1floor“ liegt als Datei daneben/)
      expect(r[f].bilder?.every((b) => !b.eingepackt), f).toBe(true)
    }
  })
  it('stellt ein Skript die eingebettete Textur auf Kachelbild oder Bildfolge um, gilt sie nicht mehr', () => {
    for (const f of ['umgestellt_tiled', 'umgestellt_sequence']) {
      expect(r[f]?.ok, f).toBe(false)
      expect((r[f].fehler ?? []).join(' '), f).toMatch(/Das Bild „1floor“ kommt nicht aus dem Board/)
    }
  })
})

describe('Blender: Poly Haven', () => {
  const asset = (id: string, art: PhAsset['art']): PhAsset => ({ id, art, name: id, aufloesung: '2k', ordner: `/cache/${id}/2k`, dateien: art === 'hdri' ? { hdri: `/cache/${id}/2k/${id}.hdr` } : art === 'textur' ? { diffuse: `/cache/${id}/2k/diffuse.jpg` } : { gltf: `/cache/${id}/1k/${id}.gltf` } })
  const ph = (geladen: string[], fehler: Record<string, string> = {}) => ({
    holen: async (id: string, _res?: string, progress?: (t: string) => void) => {
      if (fehler[id]) throw new Error(fehler[id])
      progress?.(`Poly Haven: lade „${id}“ …`)
      geladen.push(id)
      return asset(id, id.startsWith('studio') ? 'hdri' : id.includes('plant') ? 'modell' : 'textur')
    },
    suchen: async (art: string, suche?: string) => (suche === 'nichts' ? [] : [{ id: 'oak_veneer_01', name: 'Oak Veneer 01', kategorien: ['wood'], tags: ['oak'] }])
  })
  it('lädt die IDs vor dem Lauf, gibt Blender nur die Pfade und nennt die Quelle', async () => {
    const geladen: string[] = []
    const zeilen: string[] = []
    let auftragPh: unknown
    let wurzel: unknown
    const h = harness((a) => {
      auftragPh = a.polyhaven
      wurzel = a.polyhaven_dir
      return { ...SZENE_OK(a), info: { ...SZENE_OK(a).info, polyhaven: ['oak_veneer_01', 'studio_small_09'] } }
    }, 'Blender 4.2.1', () => 'normal', { polyhaven: ph(geladen), polyhavenDir: '/cache' })
    const r = await h.jobs.tool('blender_szene', { skript: 'x', polyhaven: ['oak_veneer_01', 'studio_small_09', 'oak_veneer_01'] }, { team: '3d', lane: '3d', progress: (t) => zeilen.push(t) })
    expect(geladen).toEqual(['oak_veneer_01', 'studio_small_09'])
    expect(auftragPh).toEqual({ oak_veneer_01: asset('oak_veneer_01', 'textur'), studio_small_09: asset('studio_small_09', 'hdri') })
    expect(zeilen.some((z) => z.startsWith('Poly Haven: lade'))).toBe(true)
    expect(r).toContain('Quelle: Poly Haven (polyhaven.com, CC0) – oak_veneer_01, studio_small_09')
    expect(wurzel).toBe('/cache')
    expect(zeilen).toContain('Material, Licht und Modelle von Poly Haven (polyhaven.com, CC0): oak_veneer_01, studio_small_09')
    // Quellenangabe auch in der Karte der Szene im Board.
    expect(h.notes.at(-1)).toContain('Poly Haven (polyhaven.com, CC0): oak_veneer_01, studio_small_09')
  })
  it('baut nicht bei ungültigen IDs, Ladefehlern oder ohne Poly Haven, und startet dann kein Blender', async () => {
    const h = harness(SZENE_OK, 'Blender 4.2.1', () => 'normal', { polyhaven: ph([], { kaputt_01: 'nicht gefunden' }) })
    expect(await h.jobs.tool('blender_szene', { skript: 'x', polyhaven: ['../x'] }, { team: '3d', lane: '3d' })).toMatch(/ungültige IDs \(\.\.\/x\)/)
    expect(await h.jobs.tool('blender_szene', { skript: 'x', polyhaven: ['kaputt_01'] }, { team: '3d', lane: '3d' })).toMatch(/Poly Haven ließ sich nicht laden:\n- kaputt_01: nicht gefunden/)
    expect(await h.jobs.tool('blender_szene', { skript: 'x', polyhaven: Array.from({ length: 13 }, (_, i) => `a${i}`) }, { team: '3d', lane: '3d' })).toMatch(/höchstens 12/)
    expect(h.calls.length).toBe(0)
    const ohne = harness(SZENE_OK)
    expect(await ohne.jobs.tool('blender_szene', { skript: 'x', polyhaven: ['oak_veneer_01'] }, { team: '3d', lane: '3d' })).toMatch(/nicht verfügbar/)
    // Ohne polyhaven läuft alles wie bisher.
    expect(await ohne.jobs.tool('blender_szene', { skript: 'x' }, { team: '3d', lane: '3d' })).toContain('Fassung 1')
  })
  it('Suche: liefert IDs mit Quelle und Hinweis aufs Skript, auch ohne Blender', async () => {
    const h = harness(SZENE_OK, 'Blender 4.2.1', () => 'normal', { polyhaven: ph([]), find: () => null })
    const r = await h.jobs.tool('blender_polyhaven', { art: 'textur', suche: 'oak' }, { team: '3d', lane: '3d' })
    expect(r).toContain('Poly Haven (polyhaven.com, CC0)')
    expect(r).toContain('- oak_veneer_01: Oak Veneer 01 (wood) – oak')
    expect(r).toContain('baxos.pbr(objekt, id)')
    expect(await h.jobs.tool('blender_polyhaven', { art: 'textur', suche: 'nichts' }, { team: '3d', lane: '3d' })).toMatch(/nichts gefunden/)
    expect(await h.jobs.tool('blender_polyhaven', { art: 'video' }, { team: '3d', lane: '3d' })).toMatch(/hdri, textur oder modell/)
  })
})


describe('Blender: Blendkit', () => {
  const HAUS = 'aaaaaaaa-1111-4111-8111-111111111111'
  const SCHNEE = 'ffffffff-6666-4666-8666-666666666666'
  const ctx = { team: '3d' as const, lane: '3d' }
  const asset = (id: string): BkAsset => (id === HAUS ? { id, art: 'modell', name: 'Modern House', format: 'glb', datei: `/bk/${id}/asset.glb`, ordner: `/bk/${id}`, lizenz: 'royalty_free', frei: true, flaechen: 5000, masse: [10, 12, 7] } : { id, art: 'material', name: 'Snow', format: 'blend', datei: `/bk/${id}/asset.blend`, ordner: `/bk/${id}`, lizenz: 'royalty_free', frei: true, prozedural: false })
  const treffer: BkTreffer[] = [
    { id: HAUS, art: 'modell', name: 'Modern House', kategorie: 'architecture', lizenz: 'royalty_free', frei: true, flaechen: 50394, masse: [17.48, 20.57, 7.85], bewertung: 8.66, format: 'glb' },
    { id: 'bbbbbbbb-2222-4222-8222-222222222222', art: 'modell', name: 'Villa', kategorie: 'architecture', lizenz: 'royalty_free', frei: false, format: 'glb' }
  ]
  const bk = (geladen: string[], fehler: Record<string, string> = {}, o: { nurFrei?: boolean; suchFehler?: boolean } = {}) => ({
    holen: async (id: string, progress?: (t: string) => void) => {
      if (fehler[id]) throw new Error(fehler[id])
      progress?.(`Blendkit: lade „${id}“ …`)
      geladen.push(id)
      return asset(id)
    },
    suchen: async (art: BkArt, suche: string) => {
      if (o.suchFehler) throw new Error('Blendkit antwortet mit 503')
      return suche === 'nichts' ? { treffer: [], schwer: 3 } : { treffer: art === 'modell' ? treffer : [], schwer: 1 }
    },
    vorschau: async (t: BkTreffer[], ordner: string) => ({ [t[0].id]: join(ordner, `bk-${t[0].id}.png`) }),
    nurFrei: o.nurFrei ?? true
  })

  it('lädt die Bauteile vor dem Lauf, gibt Blender nur die Pfade und nennt sie samt Lizenz', async () => {
    const geladen: string[] = []
    const zeilen: string[] = []
    let auftragBk: unknown
    let wurzel: unknown
    const h = harness((a) => {
      if (a.art === 'szene') {
        auftragBk = a.blendkit
        wurzel = a.blendkit_dir
        return { ...SZENE_OK(a), info: { ...SZENE_OK(a).info, blendkit: [HAUS, '../boese'] } }
      }
      return { ok: true }
    }, 'Blender 4.2.1', () => 'normal', { blendkit: bk(geladen), blendkitDir: '/bk' })
    const r = await h.jobs.tool('blender_szene', { skript: 'x', blendkit: [HAUS, SCHNEE, HAUS] }, { ...ctx, progress: (t) => zeilen.push(t) })
    expect(geladen).toEqual([HAUS, SCHNEE])
    expect(auftragBk).toEqual({ [HAUS]: asset(HAUS), [SCHNEE]: asset(SCHNEE) })
    expect(wurzel).toBe('/bk')
    expect(zeilen).toContain('Bauteile von Blendkit (blendkit.com): Modern House, Snow')
    expect(r).toContain(`Bauteile von Blendkit (blendkit.com): Modern House (${HAUS}), Snow (${SCHNEE}). Nenne sie Thomas im Bericht.`)
    expect(r).toContain('nicht als .glb ausgeben (Lizenz)')
    // Karte im Board: Quelle und Lizenz.
    expect(h.notes.at(-1)).toContain(`Bauteile von Blendkit (blendkit.com): ${HAUS}, ${SCHNEE} (Lizenz: nur eingebaut in Bilder und Videos`)
    // Export als eigene 3D-Datei ist gesperrt, Blender startet dafür gar nicht.
    const id = /Szene (s[a-z0-9]+)/.exec(r)![1]
    const vorher = h.calls.length
    expect(await h.jobs.tool('blender_modell', { szene: id }, ctx)).toBe(BK_KEIN_EXPORT)
    expect(h.calls.length).toBe(vorher)
    expect(h.models).toEqual([])
  })
  it('sperrt den Export auch, wenn Blender die Bauteile nicht meldet; eine neue Fassung ohne Blendkit gibt ihn wieder frei', async () => {
    const h = harness((a) => (a.art === 'szene' ? SZENE_OK(a) : { ok: true }), 'Blender 4.2.1', () => 'normal', { blendkit: bk([]), blendkitDir: '/bk' })
    const id = /Szene (s[a-z0-9]+)/.exec(await h.jobs.tool('blender_szene', { skript: 'x', blendkit: [HAUS] }, ctx))![1]
    expect(await h.jobs.tool('blender_modell', { szene: id }, ctx)).toBe(BK_KEIN_EXPORT)
    // Neue Fassung ohne Blendkit: dann geht der Export wieder (die Szene enthält nichts mehr davon).
    const h2 = harness((a) => {
      if (a.art === 'szene') return SZENE_OK(a)
      const m = join(String(a.ordner), 'modell.glb')
      writeFileSync(m, 'GLB')
      return { ok: true, modell: m }
    }, 'Blender 4.2.1', () => 'normal', { blendkit: bk([]), blendkitDir: '/bk' })
    const id2 = /Szene (s[a-z0-9]+)/.exec(await h2.jobs.tool('blender_szene', { skript: 'x', blendkit: [HAUS] }, ctx))![1]
    expect(await h2.jobs.tool('blender_modell', { szene: id2 }, ctx)).toBe(BK_KEIN_EXPORT)
    await h2.jobs.tool('blender_szene', { szene: id2, skript: 'y' }, ctx)
    expect(await h2.jobs.tool('blender_modell', { szene: id2 }, ctx)).toContain('Karte m1')
  })
  it('baut nicht bei ungültigen IDs, Ladefehlern, zu vielen Bauteilen oder ohne Blendkit, und startet dann kein Blender', async () => {
    const h = harness(SZENE_OK, 'Blender 4.2.1', () => 'normal', { blendkit: bk([], { [SCHNEE]: '„x“ gibt es nur mit dem Full-Plan von Blendkit.' }) })
    expect(await h.jobs.tool('blender_szene', { skript: 'x', blendkit: ['../x'] }, ctx)).toMatch(/blendkit enthält ungültige IDs \(\.\.\/x\)/)
    expect(await h.jobs.tool('blender_szene', { skript: 'x', blendkit: [42] }, ctx)).toMatch(/ungültige IDs \(42\)/)
    expect(await h.jobs.tool('blender_szene', { skript: 'x', blendkit: [SCHNEE] }, ctx)).toMatch(/Blendkit ließ sich nicht laden:\n- ffffffff-.*Full-Plan/)
    const neun = Array.from({ length: 9 }, (_, i) => `aaaaaaaa-1111-4111-8111-${String(i).padStart(12, '0')}`)
    expect(await h.jobs.tool('blender_szene', { skript: 'x', blendkit: neun }, ctx)).toMatch(/höchstens 8 Blendkit-Bauteile/)
    expect(h.calls.length).toBe(0)
    const ohne = harness(SZENE_OK)
    expect(await ohne.jobs.tool('blender_szene', { skript: 'x', blendkit: [HAUS] }, ctx)).toMatch(/Blendkit ist hier nicht verfügbar/)
    expect(ohne.calls.length).toBe(0)
  })
  it('Suche: Maße, Flächen, Qualität, Full-Plan und Vorschaubilder, auch ohne Blender', async () => {
    const h = harness(SZENE_OK, 'Blender 4.2.1', () => 'normal', { blendkit: bk([], {}, { nurFrei: false }), find: () => null })
    const r = await h.jobs.tool('blender_blendkit', { art: 'modell', suche: 'modern house', vorschau: true }, ctx)
    expect(r).toContain('Blendkit (blendkit.com), 2 Treffer (modell), beste zuerst.')
    expect(r).toContain(`- ${HAUS}: Modern House (architecture, 17 × 21 × 7,9 m, 50.394 Flächen, Qualität 8,66/10)`)
    expect(r).toContain('Villa (architecture, Full-Plan)')
    expect(r).toContain(`Vorschau: ${join(h.base, 'probe', 'blendkit', `bk-${HAUS}.png`)}`)
    expect(r).toContain('1 weitere ausgelassen')
    expect(r).toContain('baxos.blendkit_modell(id, ort, hoehe)')
    expect(r).toContain('Sieh dir die Vorschaubilder mit Read an')
    const frei = harness(SZENE_OK, 'Blender 4.2.1', () => 'normal', { blendkit: bk([]) })
    expect(await frei.jobs.tool('blender_blendkit', { art: 'modell', suche: 'house' }, ctx)).toContain('(modell, nur kostenlose)')
    expect(await frei.jobs.tool('blender_blendkit', { art: 'modell', suche: 'house' }, ctx)).toContain('Mit vorschau: true')
    expect(await frei.jobs.tool('blender_blendkit', { art: 'modell', suche: 'nichts' }, ctx)).toMatch(/nichts gefunden.*3 zu schwere oder unpassende ausgelassen/)
    expect(await frei.jobs.tool('blender_blendkit', { art: 'auto', suche: 'house' }, ctx)).toBe('art ist modell oder material.')
    expect(await frei.jobs.tool('blender_blendkit', { art: 'material' }, ctx)).toMatch(/suche fehlt/)
    const kaputt = harness(SZENE_OK, 'Blender 4.2.1', () => 'normal', { blendkit: bk([], {}, { suchFehler: true }) })
    expect(await kaputt.jobs.tool('blender_blendkit', { art: 'modell', suche: 'house' }, ctx)).toMatch(/nicht erreichbar \(Blendkit antwortet mit 503\)\. Nimm Poly Haven/)
    expect(await harness(SZENE_OK).jobs.tool('blender_blendkit', { art: 'modell', suche: 'house' }, ctx)).toBe('Blendkit ist hier nicht verfügbar.')
  })
})

/**
 * Schutz der Blendkit-Hilfen in echtem Blender. Läuft, wenn BAXOS_BPY_PYTHON auf ein Python mit bpy zeigt
 * (z. B. pip install bpy==4.2.0 in einer venv mit Python 3.11); sonst sichtbar übersprungen.
 */
const bpyPython = process.env.BAXOS_BPY_PYTHON && existsSync(process.env.BAXOS_BPY_PYTHON) ? process.env.BAXOS_BPY_PYTHON : null
describe.skipIf(!bpyPython)('Blender: Blendkit-Schutz in echtem Blender', () => {
  let r: Record<string, Record<string, unknown>> = {}
  const lauf = (): void => {
    const aus = execFileSync(bpyPython!, ['-I', join(process.cwd(), 'tests', 'fixtures', 'blender', 'blendkit_schutz.py'), join(process.cwd(), 'resources', 'blender')], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 240_000, maxBuffer: 64 * 1024 * 1024 })
    const zeile = aus.split('\n').find((z) => z.startsWith('ERGEBNIS '))
    if (!zeile) throw new Error(`Kein Ergebnis von blendkit_schutz.py:\n${aus.slice(-2000)}`)
    r = JSON.parse(zeile.slice('ERGEBNIS '.length)) as typeof r
  }
  it('eingebettete Texturen gelten, Verweise auf Dateien der Platte nicht (absolut und relativ)', () => {
    lauf()
    expect(r.glb_eingebettet).toEqual({ pruefen: [] })
    expect(r.glb_fremd_abs.fehler).toMatch(/bringt seine Daten nicht mit: Bild/)
    expect(r.glb_fremd_rel.fehler).toMatch(/bringt seine Daten nicht mit: Bild/)
    // Ein Netz aus einer Datei daneben (Puffer mit uri) fällt schon vor dem Import auf.
    expect(r.glb_fremder_puffer.fehler).toMatch(/bringt seine Daten nicht mit: Puffer .*geheim\.bin/)
  }, 300_000)
  it('ein eingepacktes Bild liest nie von der Platte, auch als Bildfolge oder Kachelbild, und gilt dann nicht mehr', () => {
    for (const f of ['material_tiled', 'material_sequence']) {
      expect(r[f].vorher, f).toEqual({ pfad: '', eingepackt_pfad: '', pruefen: [], marke: 'material' })
      // Blau ist die eingepackte Fassung, gelb läge auf der Platte.
      if (Array.isArray(r[f].pixel) && (r[f].pixel as number[]).length) expect(r[f].pixel, f).toEqual([0, 0, 1, 1])
      expect((r[f].pruefen as string[]).join(' '), f).toMatch(/kommt nicht aus dem Board/)
    }
  })
  it('Python-Treiber im Material und Caches aus fremden Ordnern', () => {
    expect((r.treiber.pruefen as string[]).join(' ')).toMatch(/Treiber mit Python-Ausdruck/)
    expect(r.modell_cache).toEqual({ extern: false, pruefen: [], marke: 'modell' })
  })
  it('in der .glb fürs Board: keine Bauteile und keine Texturen von Blendkit', () => {
    expect(r.ansicht_gemischt.netze).toEqual(['Plane'])
    expect(r.ansicht_gemischt.materialien).toEqual(['Ersatz Schnee'])
    expect(r.ansicht_gemischt.bilder).toBe(0)
    expect((r.ansicht_gemischt.hinweise as string[]).join(' ')).toMatch(/Bauteile von Blendkit fehlen/)
    expect(r.ansicht_nur_blendkit.fehler).toMatch(/nur etwas von Blendkit/)
  })
})

describe('Blender: Bauschritte', () => {
  const ctx = { team: '3d' as const, lane: '3d' }
  const befund = 'Haus steht gerade, Tür und Fenster sind klar zu erkennen.'
  const mit = (fehlt: () => string[] = () => []) => harness((a) => {
    const r = SZENE_OK(a)
    return a.schritt ? { ...r, info: { ...r.info, schritt_fehlt: fehlt() } } : r
  }, undefined, undefined, { ffmpeg: () => null })
  const auftraege = (h: ReturnType<typeof harness>): Record<string, unknown>[] => h.calls.map((c) => JSON.parse(readFileSync(c.args[c.args.length - 1], 'utf8')))
  const idVon = (r: string): string => /Szene (s[a-z0-9]+)/.exec(r)![1]

  it('geht der Reihe nach, verlangt je Schritt einen Befund und rendert erst nach dem letzten', async () => {
    const h = mit()
    const gesagt: string[] = []
    const c = { ...ctx, progress: (t: string) => gesagt.push(t) }
    expect(await h.jobs.tool('blender_szene', { skript: 'x', schritt: 3 }, c)).toContain('Erst kommt Schritt 1 (Formen)')
    const r1 = await h.jobs.tool('blender_szene', { skript: 'x', schritt: 1 }, c)
    expect(r1).toContain('Dann Schritt 2 (Grundfarbe)')
    const szene = idVon(r1)
    expect(await h.jobs.tool('blender_szene', { skript: 'x', szene, schritt: 2 }, c)).toContain('Sag unter befund')
    expect(h.calls).toHaveLength(1)
    await h.jobs.tool('blender_szene', { skript: 'x', szene, schritt: 2, befund }, c)
    expect(gesagt.join('\n')).toContain(`Schritt 1 geprüft (Formen): ${befund}`)
    // Licht lässt sich nicht weglassen, Textur schon.
    expect(await h.jobs.tool('blender_szene', { skript: 'x', szene, schritt: 6, ausgelassen: [3, 4, 5], befund }, c)).toContain('Erst kommt Schritt 4')
    expect(await h.jobs.tool('blender_szene', { skript: 'x', szene, schritt: 4, ausgelassen: [3], befund }, c)).toContain('Dann Schritt 5')
    expect(await h.jobs.tool('blender_render', { szene }, c)).toContain('erst bei Schritt 4 von 8')
    // Ausgelassene Schritte merkt sich die Szene; einer davor darf jederzeit noch einmal.
    await h.jobs.tool('blender_szene', { skript: 'x', szene, schritt: 5, befund }, c)
    expect(await h.jobs.tool('blender_szene', { skript: 'x', szene, schritt: 8, ausgelassen: [3, 6, 7], befund }, c)).toContain('Dann blender_probe')
    expect(await h.jobs.tool('blender_render', { szene }, c)).toContain('fehlt ffmpeg')
    await h.jobs.tool('blender_szene', { skript: 'x', szene, schritt: 1 }, c)
    expect(await h.jobs.tool('blender_render', { szene }, c)).toContain('noch einmal mit schritt 8')
    await h.jobs.tool('blender_szene', { skript: 'x', szene, schritt: 8 }, c)
    expect(await h.jobs.tool('blender_render', { szene }, c)).toContain('fehlt ffmpeg')
    expect(auftraege(h).map((a) => a.schritt)).toEqual([1, 2, 4, 5, 8, 1, 8])
  })
  it('zählt einen Schritt erst, wenn Blender ihn als gebaut meldet', async () => {
    let fehlt = ['Kein Licht in der Szene.']
    const h = mit(() => fehlt)
    const r = await h.jobs.tool('blender_szene', { skript: 'x', schritt: 1 }, ctx)
    expect(r).toContain('noch nicht fertig')
    expect(r).toContain('Kein Licht in der Szene.')
    const szene = idVon(r)
    expect(await h.jobs.tool('blender_szene', { skript: 'x', szene, schritt: 2, befund }, ctx)).toContain('Erst kommt Schritt 1')
    fehlt = []
    expect(await h.jobs.tool('blender_szene', { skript: 'x', szene, schritt: 1 }, ctx)).toContain('Dann Schritt 2')
  })
  it('Szenen ohne Schritte bleiben möglich', async () => {
    const h = mit()
    const r = await h.jobs.tool('blender_szene', { skript: 'x' }, ctx)
    expect(r).toContain('Weiter: blender_probe')
    expect(auftraege(h)[0].schritt).toBeUndefined()
    expect(await h.jobs.tool('blender_render', { szene: idVon(r) }, ctx)).toContain('fehlt ffmpeg')
  })
  it('sagt Bescheid, wenn Thomas den Stil noch nicht freigegeben hat', async () => {
    const antwort = (a: Record<string, unknown>) => ({ ...SZENE_OK(a), info: { ...SZENE_OK(a).info, stil: 'kino' } })
    const zu = harness(antwort, undefined, undefined, { stilFrei: () => false })
    expect(await zu.jobs.tool('blender_szene', { skript: 'x' }, ctx)).toContain('noch nicht freigegeben')
    const frei = harness(antwort, undefined, undefined, { stilFrei: (n) => n === 'kino' })
    expect(await frei.jobs.tool('blender_szene', { skript: 'x' }, ctx)).not.toContain('noch nicht freigegeben')
  })
})

describe.skipIf(!bpyPython)('Blender: Bauschritte und Stile in echtem Blender', () => {
  type Fall = { ok?: boolean; fehler?: string[]; warnungen?: string[]; fehlt?: string[]; stil?: string; glb?: string[]; versteckt?: string[]; pruefreste?: string[]; nachbearbeitung?: boolean; konturen?: number; ausnahme?: string }
  let r: Record<string, Fall> = {}
  it('baut die Testszene in allen drei Stilen und in einzelnen Schritten', () => {
    const aus = execFileSync(bpyPython!, ['-I', join(process.cwd(), 'tests', 'fixtures', 'blender', 'stile_schritte.py'), join(process.cwd(), 'resources', 'blender')], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 280_000, maxBuffer: 64 * 1024 * 1024 })
    const zeile = aus.split('\n').find((z) => z.startsWith('ERGEBNIS '))
    if (!zeile) throw new Error(`Kein Ergebnis von stile_schritte.py:\n${aus.slice(-2000)}`)
    r = JSON.parse(zeile.slice('ERGEBNIS '.length)) as typeof r
    for (const s of ['kino', 'comic', 'voxel']) {
      expect(r[s], s).toMatchObject({ ok: true, fehler: [], fehlt: [], stil: s, nachbearbeitung: true, pruefreste: [] })
      expect(r[s].konturen! > 0, s).toBe(s === 'comic')
    }
  }, 300_000)
  it('die Prüfansicht steht nur im Bild, nicht in der gespeicherten Szene', () => {
    for (const n of [1, 4, 5]) expect(r[`kino_${n}`], String(n)).toMatchObject({ ok: true, fehlt: [], versteckt: [], pruefreste: [] })
  })
  it('meldet, was einem Schritt fehlt', () => {
    expect(r.fehlt_2.fehlt!.join()).toContain('Ohne Farbe')
    expect(r.fehlt_5.fehlt!.join()).toContain('Kein Licht')
    expect(r.fehlt_6.fehlt!.join()).toContain('Kein Nebel')
    expect(r.fehlt_7.fehlt!.join()).toContain('Kein Regen')
    expect(r.fehlt_8.fehlt!.join()).toContain('Keine Nachbearbeitung')
    expect(r.unbekannt.ok).toBe(false)
  })
  it('Regen und Nebel kommen nicht in die 3D-Ansicht fürs Board', () => {
    expect(r.kino.glb!.length).toBeGreaterThan(5)
    expect(r.kino.glb!.filter((n) => /regen|nebel|spritzer/i.test(n))).toEqual([])
  })
})
