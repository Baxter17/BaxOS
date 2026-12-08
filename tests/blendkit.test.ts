import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { bildArt, Blendkit, dateiArtStimmt, schluesselOk, suchwoerter } from '../src/main/blendkit'

const API = 'https://www.blendkit.com/api/v1'
const HAUS = 'aaaaaaaa-1111-4111-8111-111111111111'
const PREMIUM = 'bbbbbbbb-2222-4222-8222-222222222222'
const SCHWER = 'cccccccc-3333-4333-8333-333333333333'
const OHNE_DATEI = 'dddddddd-4444-4444-8444-444444444444'
const FREMD = 'eeeeeeee-5555-4555-8555-555555555555'
const SCHNEE = 'ffffffff-6666-4666-8666-666666666666'
const PROZ = '99999999-7777-4777-8777-777777777777'
const UNBEKANNT = '12345678-8888-4888-8888-888888888888'
const RENDER_SCHWER = '11111111-9999-4999-8999-999999999999'
const NUR_BLEND = '22222222-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const KEY = 'geheimer-schluessel-123'

const GLB = Buffer.concat([Buffer.from('glTF'), Buffer.from([2, 0, 0, 0]), Buffer.alloc(32, 7)])
const BLEND = Buffer.concat([Buffer.from('BLENDER-v402'), Buffer.alloc(32, 1)])
const PNG = Buffer.concat([Buffer.from([0x89]), Buffer.from('PNG\r\n\x1a\n'), Buffer.alloc(24, 3)])

type Roh = Record<string, unknown>
const datei = (typ: string, id: string): Roh => ({ fileType: typ, downloadUrl: `${API}/downloads/${id}-${typ}/`, fileUploadSize: 1000 })
const asset = (id: string, o: Roh = {}): Roh => ({
  id,
  assetBaseId: id,
  name: `Asset ${id.slice(0, 4)}`,
  displayName: '',
  assetType: 'model',
  isFree: true,
  license: 'royalty_free',
  category: 'architecture',
  dictParameters: { faceCount: 5000, dimensionX: 10, dimensionY: 12, dimensionZ: 7 },
  files: [datei('thumbnail', id), datei('gltf_godot', id), datei('gltf', id), datei('blend', id)],
  ratingsAverage: { quality: 8.66 },
  thumbnailMiddleUrl: `https://public.blenderkit.com/thumbnails/assets/${id}`,
  ...o
})
const ASSETS: Roh[] = [
  asset(HAUS, { displayName: 'Modern House' }),
  asset(PREMIUM, { isFree: false }),
  asset(SCHWER, { dictParameters: { faceCount: 2_000_000 } }),
  asset(OHNE_DATEI, { files: [datei('thumbnail', OHNE_DATEI)] }),
  asset(FREMD, { license: 'editorial' }),
  asset(SCHNEE, { assetType: 'material', name: 'Snow', dictParameters: { textureSizeMeters: 2, procedural: false }, files: [datei('resolution_1K', SCHNEE), datei('resolution_2K', SCHNEE), datei('blend', SCHNEE)] }),
  asset(PROZ, { assetType: 'material', name: 'Procedural Snow', dictParameters: { procedural: true }, files: [datei('blend', PROZ)] }),
  // Grundnetz klein, mit Unterteilung beim Rendern riesig.
  asset(RENDER_SCHWER, { dictParameters: { faceCount: 4000, faceCountRender: 2_000_000 } }),
  // Material mit Texturen, aber nur als .blend (ohne Fassungen je Auflösung).
  asset(NUR_BLEND, { assetType: 'material', name: 'Bricks', dictParameters: { procedural: false }, files: [datei('blend', NUR_BLEND)] }),
  { id: '../boese', assetType: 'model', isFree: true, license: 'royalty_free', files: [] }
]

interface Opt {
  key?: string
  /** Download-Adresse, die die API für die Datei nennt (Standard: Server von Blendkit). */
  dateiUrl?: (id: string) => string
  /** Antwort des Datei-Servers ersetzen. */
  datei?: (url: string) => Response | undefined
  /** Status der API für alle Anfragen. */
  apiStatus?: number
  /** API antwortet undurchsichtig (wie Chromium bei redirect: manual). */
  undurchsichtig?: string
  /** Schlüssel eines kostenlosen Kontos: Full-Plan-Bauteile lehnt der Download mit 403 ab. */
  freiesKonto?: boolean
  /** Status der Einzelabfrage (/assets/<id>/). */
  detailStatus?: number
}

/** Unechte Blendkit-API mit Datei- und Bild-Server. Merkt sich jede Anfrage mit ihren Headern. */
function api(o: Opt = {}) {
  const aufrufe: { url: string; auth?: string; agent?: string; redirect?: string }[] = []
  const fetch = async (url: string, init?: { headers?: Record<string, string>; redirect?: string }): Promise<Response> => {
    aufrufe.push({ url, auth: init?.headers?.Authorization, agent: init?.headers?.['User-Agent'], redirect: init?.redirect })
    const u = new URL(url)
    const json = (x: unknown) => new Response(JSON.stringify(x), { status: 200, headers: { 'content-type': 'application/json' } })
    if (u.host === 'www.blendkit.com') {
      if (o.apiStatus) return new Response('nein', { status: o.apiStatus })
      if (o.undurchsichtig) {
        if (init?.redirect === 'manual') return Response.error()
        const r = json({ results: [] })
        Object.defineProperty(r, 'url', { value: o.undurchsichtig })
        return r
      }
      if (u.pathname === '/api/v1/search/') return json({ count: ASSETS.length, results: ASSETS })
      let m = /^\/api\/v1\/assets\/([^/]+)\/$/.exec(u.pathname)
      if (m && o.detailStatus) return new Response('kaputt', { status: o.detailStatus })
      if (m) {
        const a = ASSETS.find((x) => x.id === m![1])
        if (!a) return new Response('nicht da', { status: 404 })
        // Die Einzelabfrage liefert die Kennwerte als Liste parameters (wie die echte API).
        const { dictParameters, ...rest } = a
        return json({ ...rest, parameters: Object.entries((dictParameters as Roh) ?? {}).map(([parameterType, value]) => ({ parameterType, value })) })
      }
      m = /^\/api\/v1\/downloads\/(.+)-([a-z0-9_K]+)\/$/.exec(u.pathname)
      if (m) {
        const [, id, typ] = m
        if (!u.searchParams.get('scene_uuid')) return new Response('scene_uuid fehlt', { status: 400 })
        const a = ASSETS.find((x) => x.id === id)
        if (a && a.isFree !== true && !init?.headers?.Authorization) return json({ filePath: '' })
        if (a && a.isFree !== true && o.freiesKonto) return new Response('{"detail":"plan"}', { status: 403 })
        return json({ filePath: o.dateiUrl ? o.dateiUrl(id) : `https://assets.blendkit.com/${id}/${typ}.bin?sig=abc` })
      }
      return new Response('nicht da', { status: 404 })
    }
    if (u.host === 'assets.blendkit.com' || u.host === 'assets.blenderkit.com') {
      const eigen = o.datei?.(url)
      if (eigen) return eigen
      const b = u.pathname.includes('gltf') ? GLB : BLEND
      return new Response(new Uint8Array(b), { status: 200, headers: { 'content-length': String(b.length) } })
    }
    if (u.host === 'public.blenderkit.com') {
      if (u.pathname.endsWith(SCHNEE)) return new Response('<html>kein Bild</html>', { status: 200 })
      return new Response(new Uint8Array(PNG), { status: 200 })
    }
    return new Response(new Uint8Array(GLB), { status: 200 })
  }
  const dir = mkdtempSync(join(tmpdir(), 'baxos-bk-'))
  let jetzt = 1_000_000
  const bk = new Blendkit({ dir, fetch, userAgent: 'BaxOS/0.76.0 (+test)', ...(o.key !== undefined ? { key: () => o.key } : {}), now: () => jetzt })
  return { bk, aufrufe, dir, spaeter: (ms: number) => (jetzt += ms) }
}

describe('Blendkit: Suche', () => {
  it('ohne Schlüssel nur kostenlose, mit bekannter Lizenz, passender Datei und tragbarem Gewicht', async () => {
    const a = api()
    expect(a.bk.nurFrei).toBe(true)
    const r = await a.bk.suchen('modell', 'modern house asset_type:material')
    const q = new URL(a.aufrufe[0].url).searchParams.get('query')
    // Filter-Syntax aus der Suche wird entfernt, die eigenen Filter hängen hinten an.
    expect(q).toBe('modern house asset_type:model is_free:true')
    expect(r.treffer.map((t) => t.id)).toEqual([HAUS])
    // Zu schwer (Grundnetz oder beim Rendern) oder ohne passende Datei.
    expect(r.schwer).toBe(3)
    expect(r.treffer[0]).toMatchObject({ name: 'Modern House', art: 'modell', frei: true, lizenz: 'royalty_free', flaechen: 5000, masse: [10, 12, 7], format: 'glb', bewertung: 8.7, kategorie: 'architecture' })
    expect(a.aufrufe[0].auth).toBeUndefined()
    expect(a.aufrufe[0].agent).toBe('BaxOS/0.76.0 (+test)')
  })
  it('hält Treffer 6 Stunden im Speicher und fragt danach neu', async () => {
    const a = api()
    await a.bk.suchen('modell', 'house')
    await a.bk.suchen('modell', 'house')
    expect(a.aufrufe.length).toBe(1)
    a.spaeter(6 * 60 * 60_000 + 1)
    await a.bk.suchen('modell', 'house')
    expect(a.aufrufe.length).toBe(2)
  })
  it('mit Schlüssel auch Full-Plan-Bauteile, der Schlüssel geht nur an die API', async () => {
    const a = api({ key: KEY })
    expect(a.bk.nurFrei).toBe(false)
    const r = await a.bk.suchen('modell', 'house')
    expect(new URL(a.aufrufe[0].url).searchParams.get('query')).toBe('house asset_type:model')
    expect(r.treffer.map((t) => [t.id, t.frei])).toEqual([
      [HAUS, true],
      [PREMIUM, false]
    ])
    expect(a.aufrufe[0].auth).toBe(`Bearer ${KEY}`)
    // Ein Schlüssel in falscher Form zählt nicht (und geht nirgends hin).
    const b = api({ key: 'kein schluessel\nX-Boese: 1' })
    expect(b.bk.nurFrei).toBe(true)
    await b.bk.suchen('modell', 'house')
    expect(b.aufrufe[0].auth).toBeUndefined()
  })
  it('Materialien: Bildtexturen vor prozedural, Kachelgröße aus den Kennwerten', async () => {
    const a = api()
    const r = await a.bk.suchen('material', 'snow')
    expect(r.treffer.map((t) => [t.id, t.format, t.prozedural])).toEqual([
      [SCHNEE, 'blend', false],
      [PROZ, 'blend', true],
      [NUR_BLEND, 'blend', false]
    ])
    expect(r.treffer[0].kachel).toBe(2)
  })
  it('meldet Schlüssel-Fehler und Bremse der API verständlich', async () => {
    await expect(api({ key: KEY, apiStatus: 401 }).bk.suchen('modell', 'house')).rejects.toThrow(/lehnt den Schlüssel ab/)
    await expect(api({ apiStatus: 429 }).bk.suchen('modell', 'house')).rejects.toThrow(/bremst/)
    await expect(api({ apiStatus: 500 }).bk.suchen('modell', 'house')).rejects.toThrow(/500/)
  })
})

describe('Blendkit: laden mit Zwischenspeicher', () => {
  it('Modell: lädt das glTF, legt ein Manifest an und nimmt beim zweiten Mal den Speicher', async () => {
    const a = api()
    const zeilen: string[] = []
    const r = await a.bk.holen(HAUS, (t) => zeilen.push(t))
    expect(r).toMatchObject({ id: HAUS, art: 'modell', name: 'Modern House', format: 'glb', lizenz: 'royalty_free', flaechen: 5000, masse: [10, 12, 7] })
    expect(r.datei).toBe(join(a.dir, HAUS, 'asset.glb'))
    expect(readFileSync(r.datei).subarray(0, 4).toString()).toBe('glTF')
    expect(existsSync(join(a.dir, HAUS, 'manifest.json'))).toBe(true)
    expect(zeilen).toEqual(['Blendkit: lade „Modern House“ (glTF, 1 MB) …'])
    // glTF ohne Draco zuerst.
    expect(a.aufrufe.some((x) => x.url.includes(`${HAUS}-gltf_godot/`))).toBe(true)
    const vorher = a.aufrufe.length
    const r2 = await a.bk.holen(HAUS)
    expect(r2).toEqual(r)
    expect(a.aufrufe.length).toBe(vorher)
    // Keine Reste vom Laden.
    expect(readdirSync(a.dir).sort()).toEqual([HAUS, 'installation.json'].sort())
  })
  it('der Schlüssel geht an API und Download-Anfrage, nie an den Datei-Server; die Szenen-Kennung bleibt gleich', async () => {
    const a = api({ key: KEY })
    await a.bk.holen(PREMIUM)
    await a.bk.holen(HAUS)
    for (const x of a.aufrufe) {
      const host = new URL(x.url).host
      if (host === 'www.blendkit.com') expect(x.auth, x.url).toBe(`Bearer ${KEY}`)
      else expect(x.auth, x.url).toBeUndefined()
    }
    expect(a.aufrufe.filter((x) => new URL(x.url).host === 'assets.blendkit.com').length).toBe(2)
    const uuids = a.aufrufe.filter((x) => x.url.includes('/downloads/')).map((x) => new URL(x.url).searchParams.get('scene_uuid'))
    expect(uuids.length).toBe(2)
    expect(uuids[0]).toMatch(/^[0-9a-f-]{36}$/)
    expect(uuids[1]).toBe(uuids[0])
    expect(JSON.parse(readFileSync(join(a.dir, 'installation.json'), 'utf8')).uuid).toBe(uuids[0])
  })
  it('Material: .blend mit eingepackten Texturen (2K vor 1K), prozedurale als solche markiert', async () => {
    const a = api()
    const s = await a.bk.holen(SCHNEE)
    expect(s).toMatchObject({ art: 'material', format: 'blend', prozedural: false, kachel: 2, name: 'Snow' })
    expect(a.aufrufe.some((x) => x.url.includes(`${SCHNEE}-resolution_2K/`))).toBe(true)
    expect((await a.bk.holen(PROZ)).prozedural).toBe(true)
  })
  it('gleichzeitige Aufrufe für dieselbe ID laden nur einmal', async () => {
    const a = api()
    const [x, y] = await Promise.all([a.bk.holen(HAUS), a.bk.holen(HAUS)])
    expect(x.datei).toBe(y.datei)
    expect(a.aufrufe.filter((c) => c.url.endsWith(`/assets/${HAUS}/`)).length).toBe(1)
  })
  it('lehnt ab: ungültige ID, unbekannt, Full-Plan ohne Schlüssel, zu schwer, fremde Lizenz, keine Datei', async () => {
    const a = api()
    await expect(a.bk.holen('../x')).rejects.toThrow(/keine gültige Blendkit-ID/)
    await expect(a.bk.holen(UNBEKANNT)).rejects.toThrow(/kennt „12345678.*nicht/)
    await expect(a.bk.holen(PREMIUM)).rejects.toThrow(/Full-Plan/)
    await expect(a.bk.holen(SCHWER)).rejects.toThrow(/2\.000\.000 Flächen/)
    await expect(a.bk.holen(FREMD)).rejects.toThrow(/unbekannte Lizenz/)
    await expect(a.bk.holen(OHNE_DATEI)).rejects.toThrow(/keine passende Datei/)
    // Nichts davon landet im Zwischenspeicher, und keine Datei wurde geladen.
    expect(readdirSync(a.dir).filter((f) => f !== 'installation.json')).toEqual([])
    expect(a.aufrufe.some((x) => new URL(x.url).host === 'assets.blendkit.com')).toBe(false)
  })
})

describe('Blendkit: Schutz beim Download', () => {
  const leer = (dir: string) => readdirSync(dir).filter((f) => f !== 'installation.json')
  it('lädt nur von den Servern von Blendkit', async () => {
    const a = api({ dateiUrl: () => 'https://boese.example/x.glb' })
    await expect(a.bk.holen(HAUS)).rejects.toThrow(/boese\.example ist nicht erlaubt/)
    expect(a.aufrufe.some((x) => x.url.includes('boese.example'))).toBe(false)
    expect(leer(a.dir)).toEqual([])
    const http = api({ dateiUrl: () => 'http://assets.blendkit.com/x.glb' })
    await expect(http.bk.holen(HAUS)).rejects.toThrow(/nicht erlaubt/)
  })
  it('prüft jede Weiterleitung: zu einem fremden Host nie, zum zweiten Server von Blendkit schon', async () => {
    const a = api({ datei: (url) => (url.includes('assets.blendkit.com') ? new Response(null, { status: 302, headers: { location: 'https://boese.example/x.glb' } }) : undefined) })
    await expect(a.bk.holen(HAUS)).rejects.toThrow(/boese\.example ist nicht erlaubt/)
    expect(a.aufrufe.some((x) => x.url.includes('boese.example'))).toBe(false)
    expect(leer(a.dir)).toEqual([])
    const b = api({ datei: (url) => (new URL(url).host === 'assets.blendkit.com' ? new Response(null, { status: 302, headers: { location: 'https://assets.blenderkit.com/x/gltf.bin' } }) : undefined) })
    expect((await b.bk.holen(HAUS)).format).toBe('glb')
    // Endlose Weiterleitungen enden mit einem Fehler.
    const c = api({ datei: (url) => new Response(null, { status: 302, headers: { location: url } }) })
    await expect(c.bk.holen(HAUS)).rejects.toThrow(/Zu viele Weiterleitungen/)
  })
  it('legt nur echte glTF- und .blend-Dateien ab und hält die Größengrenze ein', async () => {
    const html = api({ datei: () => new Response('<html>Login</html>', { status: 200 }) })
    await expect(html.bk.holen(HAUS)).rejects.toThrow(/keine glTF-Datei/)
    await expect(html.bk.holen(SCHNEE)).rejects.toThrow(/keine \.blend-Datei/)
    expect(leer(html.dir)).toEqual([])
    const gross = api({ datei: () => new Response(new Uint8Array(GLB), { status: 200, headers: { 'content-length': String(300 * 1024 * 1024) } }) })
    await expect(gross.bk.holen(HAUS)).rejects.toThrow(/zu groß/)
    expect(leer(gross.dir)).toEqual([])
    const fehlt = api({ datei: () => new Response('weg', { status: 403 }) })
    await expect(fehlt.bk.holen(HAUS)).rejects.toThrow(/Download fehlgeschlagen \(403\)/)
  })
  it('bricht ab, wenn der Lauf beendet wird, und lässt nichts liegen', async () => {
    const a = api()
    await expect(a.bk.holen(HAUS, undefined, { abgebrochen: () => true })).rejects.toThrow(/Abgebrochen/)
    expect(leer(a.dir)).toEqual([])
  })
  it('folgt einer unsichtbaren Weiterleitung mit Schlüssel nie, ohne Schlüssel nur zu Blendkit', async () => {
    await expect(api({ key: KEY, undurchsichtig: 'https://www.blendkit.com/api/v1/search/' }).bk.suchen('modell', 'house')).rejects.toThrow(/unbekannte Adresse/)
    await expect(api({ undurchsichtig: 'https://boese.example/' }).bk.suchen('modell', 'house')).rejects.toThrow(/boese\.example/)
    expect((await api({ undurchsichtig: 'https://www.blendkit.com/api/v1/search/' }).bk.suchen('modell', 'house')).treffer).toEqual([])
  })
  it('traut einem veränderten Zwischenspeicher nicht und lädt neu', async () => {
    const a = api()
    await a.bk.holen(HAUS)
    const m = join(a.dir, HAUS, 'manifest.json')
    const echt = JSON.parse(readFileSync(m, 'utf8'))
    writeFileSync(m, JSON.stringify({ ...echt, datei: '../../anderes.glb' }))
    const vorher = a.aufrufe.length
    const r = await a.bk.holen(HAUS)
    expect(r.datei).toBe(join(a.dir, HAUS, 'asset.glb'))
    expect(a.aufrufe.length).toBeGreaterThan(vorher)
  })
  it.skipIf(process.platform === 'win32')('eine Verknüpfung im Ordner macht den Eintrag ungültig', async () => {
    const a = api()
    await a.bk.holen(HAUS)
    const draussen = mkdtempSync(join(tmpdir(), 'baxos-bk-aussen-'))
    writeFileSync(join(draussen, 'geheim.txt'), 'x')
    symlinkSync(join(draussen, 'geheim.txt'), join(a.dir, HAUS, 'link.txt'))
    const vorher = a.aufrufe.length
    await a.bk.holen(HAUS)
    expect(a.aufrufe.length).toBeGreaterThan(vorher)
    expect(existsSync(join(a.dir, HAUS, 'link.txt'))).toBe(false)
  })
})

describe('Blendkit: Vorschaubilder', () => {
  it('legt nur echte Bilder von den Bild-Servern ab, ohne Schlüssel, und nimmt vorhandene', async () => {
    const a = api({ key: KEY })
    const { treffer } = await a.bk.suchen('modell', 'house')
    const mat = (await a.bk.suchen('material', 'snow')).treffer
    const fremd = { ...treffer[1], vorschauUrl: 'https://boese.example/bild.png' }
    const ordner = join(a.dir, 'vorschau')
    const bilder = await a.bk.vorschau([treffer[0], fremd, mat[0]], ordner)
    expect(Object.keys(bilder)).toEqual([HAUS])
    expect(bilder[HAUS]).toBe(join(ordner, `bk-${HAUS}.png`))
    expect(bildArt(readFileSync(bilder[HAUS]))).toBe('png')
    // Kein HTML als Bild, kein fremder Host, kein Schlüssel an den Bild-Server.
    expect(readdirSync(ordner)).toEqual([`bk-${HAUS}.png`])
    expect(a.aufrufe.some((x) => x.url.includes('boese.example'))).toBe(false)
    for (const x of a.aufrufe.filter((c) => new URL(c.url).host === 'public.blenderkit.com')) expect(x.auth).toBeUndefined()
    const vorher = a.aufrufe.length
    expect(await a.bk.vorschau([treffer[0]], ordner)).toEqual({ [HAUS]: bilder[HAUS] })
    expect(a.aufrufe.length).toBe(vorher)
  })
  it('höchstens 8 Bilder je Suche', async () => {
    const a = api()
    const { treffer } = await a.bk.suchen('modell', 'house')
    const viele = Array.from({ length: 12 }, (_, i) => ({ ...treffer[0], id: `aaaaaaaa-1111-4111-8111-${String(i).padStart(12, '0')}` }))
    const ordner = join(a.dir, 'v')
    mkdirSync(ordner)
    expect(Object.keys(await a.bk.vorschau(viele, ordner)).length).toBe(8)
  })
})

describe('Blendkit: Hilfen', () => {
  it('Suchwörter ohne Filter-Syntax und Sonderzeichen, höchstens 8 Wörter', () => {
    expect(suchwoerter('snowy house, winter; is_free:false')).toBe('snowy house winter')
    expect(suchwoerter('pine-tree "quoted" (x) &y=1')).toBe('pine-tree quoted x y1')
    expect(suchwoerter('a b c d e f g h i j')).toBe('a b c d e f g h')
    expect(suchwoerter('Schnee über Dächern')).toBe('Schnee über Dächern')
  })
  it('erkennt glTF, .blend (auch gepackt) und Bilder an den ersten Bytes', () => {
    expect(dateiArtStimmt(GLB, 'glb')).toBe(true)
    expect(dateiArtStimmt(BLEND, 'glb')).toBe(false)
    expect(dateiArtStimmt(BLEND, 'blend')).toBe(true)
    expect(dateiArtStimmt(Buffer.from([0x28, 0xb5, 0x2f, 0xfd, 0, 0, 0, 0]), 'blend')).toBe(true)
    expect(dateiArtStimmt(Buffer.from([0x1f, 0x8b, 8, 0, 0, 0, 0, 0]), 'blend')).toBe(true)
    expect(dateiArtStimmt(Buffer.from('<html>'), 'blend')).toBe(false)
    expect(bildArt(PNG)).toBe('png')
    expect(bildArt(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0]))).toBe('jpg')
    expect(bildArt(Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 ')]))).toBe('webp')
    expect(bildArt(Buffer.from('<svg onload=x>'))).toBe(null)
  })
})

describe('Blendkit: Korrekturen nach der Prüfung', () => {
  it('ohne Schlüssel auch aus dem Zwischenspeicher nur kostenlose Bauteile', async () => {
    const mit = api({ key: KEY })
    await mit.bk.holen(PREMIUM)
    // Derselbe Speicher, Schlüssel entfernt.
    const ohne = new Blendkit({ dir: mit.dir, fetch: async () => new Response('kein Netz', { status: 599 }), userAgent: 'x' })
    await expect(ohne.holen(PREMIUM)).rejects.toThrow(/nur mit dem Full-Plan/)
    expect((await ohne.holen(HAUS).catch(() => null))?.frei ?? 'nicht im Speicher').toBe('nicht im Speicher')
    const frei = await mit.bk.holen(HAUS)
    expect(frei.frei).toBe(true)
    expect((await ohne.holen(HAUS)).datei).toBe(frei.datei)
  })
  it('zählt die Flächen beim Rendern (mit Unterteilung), nicht nur das Grundnetz', async () => {
    const a = api()
    const { treffer, schwer } = await a.bk.suchen('modell', 'house')
    expect(treffer.map((t) => t.id)).not.toContain(RENDER_SCHWER)
    expect(schwer).toBe(3)
    await expect(a.bk.holen(RENDER_SCHWER)).rejects.toThrow(/2\.000\.000 Flächen/)
  })
  it('ein Material mit Texturen bleibt eines, auch wenn es nur die .blend gibt', async () => {
    const a = api()
    const r = await a.bk.suchen('material', 'bricks')
    expect(r.treffer.find((t) => t.id === NUR_BLEND)?.prozedural).toBe(false)
    expect((await a.bk.holen(NUR_BLEND)).prozedural).toBe(false)
  })
  it('gleichzeitiges Laden: abgebrochen wird erst, wenn alle Wartenden abbrechen; jeder sieht den Fortschritt', async () => {
    const a = api()
    const zeilenA: string[] = []
    const zeilenB: string[] = []
    const [x, y] = await Promise.all([a.bk.holen(HAUS, (t) => zeilenA.push(t), { abgebrochen: () => true }), a.bk.holen(HAUS, (t) => zeilenB.push(t), { abgebrochen: () => false })])
    expect(x.datei).toBe(y.datei)
    expect(zeilenA.length).toBe(1)
    expect(zeilenB).toEqual(zeilenA)
    const b = api()
    const beide = [b.bk.holen(HAUS, undefined, { abgebrochen: () => true }), b.bk.holen(HAUS, undefined, { abgebrochen: () => true })]
    for (const p of beide) await expect(p).rejects.toThrow(/Abgebrochen/)
  })
  it('Suche ohne echte Wörter fragt nicht und findet nichts', async () => {
    const a = api()
    expect(await a.bk.suchen('modell', '?! :: ,,')).toEqual({ treffer: [], schwer: 0 })
    expect(a.aufrufe).toEqual([])
  })
  it('verständliche Fehler: ohne Schlüssel kein „Schlüssel abgelehnt“, Ausfall ist nicht „unbekannt“, freies Konto ohne Full-Plan', async () => {
    await expect(api({ apiStatus: 401 }).bk.suchen('modell', 'house')).rejects.toThrow(/verweigert den Zugriff \(401\)/)
    await expect(api({ key: KEY, apiStatus: 401 }).bk.suchen('modell', 'house')).rejects.toThrow(/lehnt den Schlüssel ab/)
    await expect(api({ detailStatus: 503 }).bk.holen(HAUS)).rejects.toThrow(/nicht erreichbar \(Blendkit antwortet mit 503\)/)
    await expect(api().bk.holen(UNBEKANNT)).rejects.toThrow(/Blendkit kennt „12345678.*“ nicht\. Such mit blender_blendkit/)
    const konto = api({ key: KEY, freiesKonto: true })
    await expect(konto.bk.holen(PREMIUM)).rejects.toThrow(/nur mit dem Full-Plan, und der Schlüssel .* gehört offenbar zu keinem/)
    expect((await konto.bk.holen(HAUS)).frei).toBe(true)
  })
  it('Vorschaubilder über 4 MB werden nicht gelesen, auch ohne Längenangabe', async () => {
    const gross = new Uint8Array(5 * 1024 * 1024)
    gross.set(PNG)
    for (const mitLaenge of [true, false]) {
      const a = api()
      const { treffer } = await a.bk.suchen('modell', 'house')
      const t = { ...treffer[0], vorschauUrl: 'https://public.blenderkit.com/gross.png' }
      const bk = new Blendkit({
        dir: a.dir,
        fetch: async () => new Response(gross, { status: 200, headers: mitLaenge ? { 'content-length': String(gross.length) } : {} }),
        userAgent: 'x'
      })
      expect(await bk.vorschau([t], join(a.dir, 'v'))).toEqual({})
    }
  })
  it('räumt Reste abgebrochener Läufe weg, die älter als eine Stunde sind', async () => {
    const a = api()
    a.spaeter(Date.now() - 1_000_000)
    const alt = join(a.dir, `${HAUS}.laden-1-abc`)
    const frisch = join(a.dir, `${SCHNEE}.laden-2-def`)
    mkdirSync(alt)
    mkdirSync(frisch)
    const vor2h = new Date(Date.now() - 2 * 60 * 60_000)
    utimesSync(alt, vor2h, vor2h)
    await a.bk.holen(PROZ)
    expect(existsSync(alt)).toBe(false)
    expect(existsSync(frisch)).toBe(true)
  })
  it('erkennt Dateien aus dem Zwischenspeicher und genaue Kopien davon (für modell_import)', async () => {
    const a = api()
    const r = await a.bk.holen(HAUS)
    expect(a.bk.kennt(r.datei)).toBe(true)
    const woanders = mkdtempSync(join(tmpdir(), 'baxos-bk-kopie-'))
    const kopie = join(woanders, 'mein-haus.glb')
    copyFileSync(r.datei, kopie)
    expect(a.bk.kennt(kopie)).toBe(true)
    // Gleich groß, anderer Inhalt: kein Bauteil.
    const anders = Buffer.from(readFileSync(r.datei))
    anders[anders.length - 1] ^= 0xff
    writeFileSync(join(woanders, 'anders.glb'), anders)
    expect(a.bk.kennt(join(woanders, 'anders.glb'))).toBe(false)
    expect(a.bk.kennt(join(woanders, 'gibt-es-nicht.glb'))).toBe(false)
    if (process.platform !== 'win32') {
      symlinkSync(r.datei, join(woanders, 'link.glb'))
      expect(a.bk.kennt(join(woanders, 'link.glb'))).toBe(true)
    }
  })
  it('ein Schlüssel zählt nur in gültiger Form', () => {
    expect(schluesselOk(KEY)).toBe(true)
    expect(schluesselOk('  ' + KEY + ' ')).toBe(true)
    expect(schluesselOk('kurz')).toBe(false)
    expect(schluesselOk('mit leerzeichen drin')).toBe(false)
    expect(schluesselOk(undefined)).toBe(false)
  })
})
