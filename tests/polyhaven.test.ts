import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { PolyHaven, sichererPfad } from '../src/main/polyhaven'

const md5 = (b: Buffer): string => createHash('md5').update(b).digest('hex')
const DL = 'https://dl.polyhaven.org/file/ph-assets'

/** Unechte API: /assets, /info/<id>, /files/<id> und Downloads. Zählt Aufrufe und merkt sich den User-Agent. */
function api(o: { falschesMd5?: boolean; ohneMd5?: boolean; fremderHost?: boolean; groesse?: number; includePfad?: string; umleiten?: string; ohneLaenge?: boolean; nur1k?: boolean } = {}) {
  const dateien: Record<string, Buffer> = {
    [`${DL}/HDRIs/hdr/2k/studio_small_09_2k.hdr`]: Buffer.from('HDR-DATEN'),
    [`${DL}/Textures/jpg/2k/oak/oak_diff_2k.jpg`]: Buffer.from('DIFF'),
    [`${DL}/Textures/jpg/2k/oak/oak_nor_gl_2k.jpg`]: Buffer.from('NOR'),
    [`${DL}/Textures/jpg/1k/oak/oak_rough_1k.jpg`]: Buffer.from('ROUGH'),
    [`${DL}/Textures/jpg/2k/oak/oak_arm_2k.jpg`]: Buffer.from('ARM'),
    [`${DL}/Models/gltf/1k/plant/plant_1k.gltf`]: Buffer.from('{"asset":{}}'),
    [`${DL}/Models/gltf/1k/plant/plant.bin`]: Buffer.from('BIN'),
    [`${DL}/Models/jpg/1k/plant/plant_diff_1k.jpg`]: Buffer.from('PFLANZE')
  }
  const f = (url: string) => ({ url, ...(o.ohneMd5 ? {} : { md5: o.falschesMd5 ? '0'.repeat(32) : md5(dateien[url] ?? Buffer.alloc(0)) }), size: o.groesse ?? (dateien[url]?.length ?? 0) })
  const info: Record<string, unknown> = { studio_small_09: { name: 'Studio Small 09', type: 0 }, oak_veneer_01: { name: 'Oak Veneer 01', type: 1 }, potted_plant_02: { name: 'Potted Plant 02', type: 2 } }
  const files: Record<string, unknown> = {
    studio_small_09: o.nur1k ? { hdri: { '1k': { hdr: f(`${DL}/HDRIs/hdr/2k/studio_small_09_2k.hdr`) } } } : { hdri: { '1k': { hdr: f(`${DL}/HDRIs/hdr/1k/x.hdr`) }, '2k': { hdr: o.fremderHost ? { url: 'https://boese.example/x.hdr', md5: '0'.repeat(32), size: 1 } : f(`${DL}/HDRIs/hdr/2k/studio_small_09_2k.hdr`) } } },
    oak_veneer_01: {
      Diffuse: { '2k': { jpg: f(`${DL}/Textures/jpg/2k/oak/oak_diff_2k.jpg`) } },
      nor_gl: { '2k': { jpg: f(`${DL}/Textures/jpg/2k/oak/oak_nor_gl_2k.jpg`) } },
      nor_dx: { '2k': { jpg: f(`${DL}/x.jpg`) } },
      Rough: { '1k': { jpg: f(`${DL}/Textures/jpg/1k/oak/oak_rough_1k.jpg`) } },
      arm: { '2k': { jpg: f(`${DL}/Textures/jpg/2k/oak/oak_arm_2k.jpg`) } },
      blend: { '2k': { blend: f(`${DL}/x.blend`) } }
    },
    potted_plant_02: { gltf: { '1k': { gltf: { ...f(`${DL}/Models/gltf/1k/plant/plant_1k.gltf`), include: { 'plant.bin': f(`${DL}/Models/gltf/1k/plant/plant.bin`), [o.includePfad ?? 'textures/plant_diff_1k.jpg']: f(`${DL}/Models/jpg/1k/plant/plant_diff_1k.jpg`) } } } } }
  }
  const liste = { oak_veneer_01: { name: 'Oak Veneer 01', categories: ['wood'], tags: ['oak', 'veneer'], download_count: 900 }, wood_table_worn: { name: 'Wood Table Worn', categories: ['wood'], tags: ['table', 'planks'], download_count: 1200 }, red_brick: { name: 'Red Brick', categories: ['brick'], tags: ['wall'], download_count: 5000 }, '../boese': { name: 'x', categories: [], tags: [] } }
  const aufrufe: string[] = []
  const agents = new Set<string>()
  const fetch = async (url: string, init?: { headers?: Record<string, string> }): Promise<Response> => {
    aufrufe.push(url)
    agents.add(init?.headers?.['User-Agent'] ?? '')
    const u = new URL(url)
    const json = (x: unknown) => new Response(JSON.stringify(x), { status: 200, headers: { 'content-type': 'application/json' } })
    if (u.host === 'api.polyhaven.com') {
      if (u.pathname === '/assets') return json(liste)
      const m = /^\/(info|files)\/(.+)$/.exec(u.pathname)
      const id = m ? decodeURIComponent(m[2]) : ''
      const d = m?.[1] === 'info' ? info[id] : files[id]
      return d ? json(d) : new Response('nicht da', { status: 404 })
    }
    // Weiterleitung vom Download-Host (zum Test der Prüfung jedes Sprungs).
    if (o.umleiten && u.host === 'dl.polyhaven.org' && !aufrufe.slice(0, -1).includes(url)) return new Response(null, { status: 302, headers: { location: o.umleiten } })
    if (u.host === 'cdn.polyhaven.org') {
      const b2 = dateien[url.replace('https://cdn.polyhaven.org', 'https://dl.polyhaven.org')]
      return new Response(new Uint8Array(b2), { status: 200 })
    }
    const b = dateien[url]
    if (b && o.ohneLaenge) return new Response(new ReadableStream({ start(c) { for (let i = 0; i < 4; i++) c.enqueue(new Uint8Array(64 * 1024 * 1024)); c.close() } }), { status: 200 })
    return b ? new Response(new Uint8Array(b), { status: 200, headers: { 'content-length': String(b.length) } }) : new Response('nicht da', { status: 404 })
  }
  const dir = mkdtempSync(join(tmpdir(), 'baxos-ph-'))
  return { ph: new PolyHaven({ dir, fetch, userAgent: 'BaxOS/0.44.0 (+test)' }), aufrufe, agents, dir }
}

describe('Poly Haven: laden mit Zwischenspeicher', () => {
  it('HDRI: lädt die gewünschte Auflösung, legt ein Manifest an und nimmt beim zweiten Mal den Speicher', async () => {
    const a = api()
    const r = await a.ph.holen('studio_small_09', '2k')
    expect(r).toMatchObject({ id: 'studio_small_09', art: 'hdri', name: 'Studio Small 09', aufloesung: '2k' })
    expect(readFileSync(r.dateien.hdri, 'utf8')).toBe('HDR-DATEN')
    expect(existsSync(join(a.dir, 'studio_small_09', '2k', 'manifest.json'))).toBe(true)
    const vorher = a.aufrufe.length
    const r2 = await a.ph.holen('studio_small_09', '2k')
    expect(r2.dateien.hdri).toBe(r.dateien.hdri)
    expect(a.aufrufe.length).toBe(vorher)
    // Jede Anfrage trägt den eigenen User-Agent (Bedingung der API).
    expect([...a.agents]).toEqual(['BaxOS/0.44.0 (+test)'])
  })
  it('Textur: ordnet die Karten zu (Diffuse, nor_gl, Rough in kleinerer Auflösung), arm nur ohne Rough, nor_dx und blend bleiben weg', async () => {
    const a = api()
    const r = await a.ph.holen('oak_veneer_01', '2k')
    expect(r.art).toBe('textur')
    expect(Object.keys(r.dateien).sort()).toEqual(['diffuse', 'normal', 'rauheit'])
    expect(readFileSync(r.dateien.normal, 'utf8')).toBe('NOR')
    expect(readFileSync(r.dateien.rauheit, 'utf8')).toBe('ROUGH')
    expect(a.aufrufe.some((u) => u.endsWith('x.blend') || u.endsWith('/x.jpg') || u.includes('_arm_'))).toBe(false)
  })
  it('Modell: glTF mit allen Begleitdateien an ihren relativen Pfaden', async () => {
    const a = api()
    const r = await a.ph.holen('potted_plant_02', '2k')
    expect(r).toMatchObject({ art: 'modell', aufloesung: '1k' })
    // Abgelegt unter der angefragten Auflösung, die echte steht im Manifest.
    const ordner = r.ordner
    expect(ordner).toBe(join(a.dir, 'potted_plant_02', '2k'))
    expect(readFileSync(r.dateien.gltf, 'utf8')).toBe('{"asset":{}}')
    expect(readFileSync(join(ordner, 'plant.bin'), 'utf8')).toBe('BIN')
    expect(readFileSync(join(ordner, 'textures', 'plant_diff_1k.jpg'), 'utf8')).toBe('PFLANZE')
  })
  it('lehnt Ausbruch aus dem Ordner, fremde Hosts, falsche Prüfsummen und zu große Assets ab, ohne Reste', async () => {
    const boese = api({ includePfad: '../../ausbruch.jpg' })
    await expect(boese.ph.holen('potted_plant_02')).rejects.toThrow(/ungültigen Dateipfad/)
    expect(readdirSync(boese.dir).flatMap((d) => readdirSync(join(boese.dir, d)))).toEqual([])
    await expect(api({ fremderHost: true }).ph.holen('studio_small_09')).rejects.toThrow(/nicht erlaubt/)
    const kaputt = api({ falschesMd5: true })
    await expect(kaputt.ph.holen('studio_small_09')).rejects.toThrow(/Prüfsumme/)
    expect(existsSync(join(kaputt.dir, 'studio_small_09', '2k'))).toBe(false)
    await expect(api({ groesse: 500 * 1024 * 1024 }).ph.holen('studio_small_09')).rejects.toThrow(/zu groß/)
    await expect(api().ph.holen('gibt_es_nicht')).rejects.toThrow(/kennt „gibt_es_nicht“ nicht/)
    await expect(api().ph.holen('../x')).rejects.toThrow(/keine gültige/)
  })
  it('gleichzeitige Aufrufe für dieselbe ID laden nur einmal', async () => {
    const a = api()
    const [x, y] = await Promise.all([a.ph.holen('studio_small_09'), a.ph.holen('studio_small_09')])
    expect(x.dateien.hdri).toBe(y.dateien.hdri)
    expect(a.aufrufe.filter((u) => u.endsWith('studio_small_09_2k.hdr')).length).toBe(1)
  })
  it('sicherer Pfad: nur relative, saubere Pfade', () => {
    for (const ok of ['a.jpg', 'textures/a_1k.jpg', 'x/y/z.bin']) expect(sichererPfad(ok), ok).toBeTruthy()
    for (const bad of ['../a', '/etc/passwd', 'a/../../b', 'a//b', './a', 'C:\\x', 'a b.jpg', '']) expect(sichererPfad(bad), bad).toBeNull()
  })
})

describe('Poly Haven: Sicherheit des Zwischenspeichers und der Downloads', () => {
  it('Weiterleitung: innerhalb von Poly Haven erlaubt, zu fremden Hosts abgelehnt', async () => {
    const gut = api({ umleiten: `https://cdn.polyhaven.org/file/ph-assets/HDRIs/hdr/2k/studio_small_09_2k.hdr` })
    expect(readFileSync((await gut.ph.holen('studio_small_09')).dateien.hdri, 'utf8')).toBe('HDR-DATEN')
    await expect(api({ umleiten: 'http://127.0.0.1:8080/geheim' }).ph.holen('studio_small_09')).rejects.toThrow(/nicht erlaubt/)
  })
  it('ohne Prüfsumme oder ohne Größenangabe mit zu großem Inhalt: kein Speichern', async () => {
    await expect(api({ ohneMd5: true }).ph.holen('studio_small_09')).rejects.toThrow(/keine Prüfsumme/)
    const gross = api({ ohneLaenge: true })
    await expect(gross.ph.holen('studio_small_09')).rejects.toThrow(/zu groß/)
    expect(existsSync(join(gross.dir, 'studio_small_09', '2k'))).toBe(false)
  })
  it('kleinere Auflösung liegt unter der angefragten: zweiter Aufruf lädt nicht neu', async () => {
    const a = api({ nur1k: true })
    const r = await a.ph.holen('studio_small_09', '2k')
    expect(r.aufloesung).toBe('1k')
    const n = a.aufrufe.length
    await a.ph.holen('studio_small_09', '2k')
    expect(a.aufrufe.length).toBe(n)
  })
  it('manipulierter Speicher (absoluter Pfad, fremde Art, Verknüpfung) gilt nicht und wird neu geladen', async () => {
    const a = api()
    const r = await a.ph.holen('studio_small_09')
    const manifest = join(r.ordner, 'manifest.json')
    const echt = JSON.parse(readFileSync(manifest, 'utf8'))
    expect(echt.dateien.hdri).toBe('studio_small_09_2k.hdr')
    for (const boese of [{ ...echt, dateien: { hdri: '/etc/hostname' } }, { ...echt, art: 'skript' }, { ...echt, dateien: { hdri: '../../x.hdr' } }]) {
      writeFileSync(manifest, JSON.stringify(boese))
      const n = a.aufrufe.length
      const neu = await a.ph.holen('studio_small_09')
      expect(neu.dateien.hdri.startsWith(r.ordner)).toBe(true)
      expect(a.aufrufe.length).toBeGreaterThan(n)
    }
    // Eine Verknüpfung im Ordner (z. B. aufs Home-Verzeichnis) macht den Eintrag ungültig.
    const fertig = await a.ph.holen('studio_small_09')
    const link = join(fertig.ordner, 'textures')
    symlinkSync(tmpdir(), link)
    const n = a.aufrufe.length
    const neu = await a.ph.holen('studio_small_09')
    expect(a.aufrufe.length).toBeGreaterThan(n)
    expect(existsSync(join(neu.ordner, 'textures'))).toBe(false)
    if (existsSync(link)) unlinkSync(link)
  })
})

describe('Poly Haven: Suche', () => {
  it('filtert nach allen Wörtern, sortiert nach Downloads, lässt ungültige IDs weg', async () => {
    const a = api()
    const holz = await a.ph.suchen('textur', 'wood')
    expect(holz.map((t) => t.id)).toEqual(['wood_table_worn', 'oak_veneer_01'])
    expect(await a.ph.suchen('textur', 'oak veneer')).toEqual([{ id: 'oak_veneer_01', name: 'Oak Veneer 01', kategorien: ['wood'], tags: ['oak', 'veneer'] }])
    expect((await a.ph.suchen('textur')).map((t) => t.id)).not.toContain('../boese')
    // Die Liste wird zwischengespeichert.
    const n = a.aufrufe.length
    await a.ph.suchen('textur', 'brick')
    expect(a.aufrufe.length).toBe(n)
    expect(a.aufrufe[0]).toBe('https://api.polyhaven.com/assets?type=textures')
  })
})
