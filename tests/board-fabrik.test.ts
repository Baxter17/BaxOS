import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { assetResponse, parseRange } from '../src/main/assetProtocol'
import { blenderArgs, BLENDER_IMPORT_EXPR, findBlender, insideAssets } from '../src/main/blender'
import { Board } from '../src/main/board'
import { blockBrief, blockRefs, blocksFor, noteBlocksUsed } from '../src/main/blocks'
import { codexWorkdir, Images, openaiProvider, refLimit, type GenRequest } from '../src/main/images'
import { motionBrief } from '../src/main/library'
import { checkMedia, fetchLinkPreview, imageSize, isAnimated, linkOrigin, linksIn, parseLinkMeta, ratioOf, sniffMedia } from '../src/main/media'
import { taskText } from '../src/main/prompts'
import type { Block, Card, Task } from '../src/shared/types'

const tmp = (): string => mkdtempSync(join(tmpdir(), 'baxos-fabrik-'))

/** Kleines PNG mit echter Breite und Höhe im IHDR-Kopf. */
const png = (w: number, h: number, salt = 0): Buffer => {
  const b = Buffer.alloc(33 + 4)
  Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').copy(b, 0)
  b.writeUInt32BE(w, 16)
  b.writeUInt32BE(h, 20)
  b.writeUInt32BE(salt, 33)
  return b
}
const jpg = (w: number, h: number): Buffer => Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, h >> 8, h & 255, w >> 8, w & 255, 0x03, 0, 0, 0, 0, 0, 0])
const gif = (frames: number): Buffer => Buffer.concat([Buffer.from('GIF89a'), Buffer.from([20, 0, 10, 0, 0, 0, 0]), ...Array.from({ length: frames }, () => Buffer.from([0x21, 0xf9, 0x04, 0, 0, 0, 0, 0, 0x2c]))])
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom'), Buffer.alloc(16)])
const MOV = Buffer.concat([Buffer.from([0, 0, 0, 0x14]), Buffer.from('ftypqt  '), Buffer.alloc(12)])
const WEBM = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01])
const GLB = Buffer.concat([Buffer.from('glTF'), Buffer.from([2, 0, 0, 0, 20, 0, 0, 0]), Buffer.alloc(8)])
const GLTF = Buffer.from(JSON.stringify({ asset: { version: '2.0' }, scenes: [] }))

describe('Dateityp am Inhalt', () => {
  it('erkennt Bilder, Videos und 3D-Modelle an den ersten Bytes', () => {
    expect(sniffMedia(png(2, 1))).toEqual({ kind: 'image', ext: 'png' })
    expect(sniffMedia(jpg(4, 3))).toEqual({ kind: 'image', ext: 'jpg' })
    expect(sniffMedia(MP4)).toEqual({ kind: 'video', ext: 'mp4' })
    expect(sniffMedia(MOV)).toEqual({ kind: 'video', ext: 'mov' })
    expect(sniffMedia(WEBM)).toEqual({ kind: 'video', ext: 'webm' })
    expect(sniffMedia(GLB)).toEqual({ kind: 'model', ext: 'glb' })
    expect(sniffMedia(GLTF)).toEqual({ kind: 'model', ext: 'gltf' })
    expect(sniffMedia(Buffer.from('{"nicht":"gltf"}'))).toBeNull()
    expect(sniffMedia(Buffer.from('MZ\x90\x00 ausführbar'))).toBeNull()
  })

  it('entscheidet nach Inhalt, nicht nach Endung, und lehnt Fremdes und Übergroßes ab', () => {
    // Endung sagt Video, Inhalt ist ein PNG: es wird ein Bild.
    expect(checkMedia('clip.mp4', png(1, 1))).toEqual({ kind: 'image', ext: 'png' })
    expect(checkMedia('figur.glb', Buffer.from('kein modell'))).toHaveProperty('error')
    expect(checkMedia('virus.exe', png(1, 1))).toHaveProperty('error')
    expect(checkMedia('leer.png', Buffer.alloc(0))).toHaveProperty('error')
    const big = Buffer.alloc(51 * 1024 * 1024)
    png(1, 1).copy(big)
    expect(checkMedia('riesig.png', big)).toHaveProperty('error')
  })

  it('liest Bildmaße und erkennt Animation', () => {
    expect(imageSize(png(1080, 1920))).toEqual({ w: 1080, h: 1920 })
    expect(imageSize(jpg(1600, 900))).toEqual({ w: 1600, h: 900 })
    expect(imageSize(gif(1))).toEqual({ w: 20, h: 10 })
    expect(ratioOf(imageSize(png(1080, 1920)))).toBe(0.563)
    expect(ratioOf({ w: 10000, h: 1 })).toBe(4)
    expect(isAnimated(gif(3))).toBe(true)
    expect(isAnimated(gif(1))).toBe(false)
    expect(isAnimated(png(1, 1))).toBe(false)
  })
})

describe('Herkunft aus Adressen', () => {
  it('kennt X, Reddit, Pinterest und Mobbin, sonst den Seitennamen', () => {
    expect(linkOrigin('https://x.com/nutzer/status/1')).toBe('x')
    expect(linkOrigin('https://twitter.com/a')).toBe('x')
    expect(linkOrigin('https://old.reddit.com/r/design/comments/1')).toBe('reddit')
    expect(linkOrigin('https://redd.it/abc')).toBe('reddit')
    expect(linkOrigin('https://de.pinterest.com/pin/123/')).toBe('pinterest')
    expect(linkOrigin('https://www.pinterest.co.uk/pin/1')).toBe('pinterest')
    expect(linkOrigin('https://pin.it/xyz')).toBe('pinterest')
    expect(linkOrigin('https://mobbin.com/screens/1')).toBe('mobbin')
    expect(linkOrigin('https://www.dribbble.com/shots/1')).toBe('dribbble.com')
    expect(linkOrigin('https://notx.com/a')).toBe('notx.com')
    expect(linkOrigin('kein link')).toBeUndefined()
  })

  it('findet mehrere Links in eingefügtem Text', () => {
    expect(linksIn('Schau: https://x.com/a, und https://mobbin.com/b). Doppelt https://x.com/a')).toEqual(['https://x.com/a', 'https://mobbin.com/b'])
    expect(linksIn('nur Text')).toEqual([])
  })
})

describe('Link-Vorschau', () => {
  it('liest Open Graph, Twitter Card und title, löst relative Bildadressen auf', () => {
    const html = '<html><head><title>Fallback</title><meta property="og:title" content="Ruhiges &amp; klares Dashboard"><meta name="twitter:image" content="/bild.png"></head></html>'
    expect(parseLinkMeta(html, 'https://beispiel.de/seite')).toEqual({ title: 'Ruhiges & klares Dashboard', image: 'https://beispiel.de/bild.png' })
    expect(parseLinkMeta('<title> Nur \n Titel </title>', 'https://a.de')).toEqual({ title: 'Nur Titel' })
    expect(parseLinkMeta('<title>X</title>', 'https://x.com/a/status/12')).toEqual({})
    expect(parseLinkMeta('<title>X</title>', 'https://a.de')).toEqual({ title: 'X' })
  })

  it('holt Seite und Vorschaubild über den sicheren Abruf und gibt ohne Zugang nichts zurück', async () => {
    const calls: string[] = []
    const fetchFn = async (url: string): Promise<Response> => {
      calls.push(url)
      if (url.endsWith('/og.png')) return new Response(new Uint8Array(png(1200, 630)), { headers: { 'content-type': 'image/png' } })
      return new Response('<meta property="og:image" content="https://cdn.beispiel.de/og.png"><meta property="og:title" content="Schöne Karte">', { headers: { 'content-type': 'text/html; charset=utf-8' } })
    }
    const resolve = async (): Promise<string[]> => ['93.184.216.34']
    const pv = await fetchLinkPreview('https://beispiel.de/pin/1', { fetchFn, resolve })
    expect(pv.title).toBe('Schöne Karte')
    expect(pv.image?.ext).toBe('png')
    expect(calls).toEqual(['https://beispiel.de/pin/1', 'https://cdn.beispiel.de/og.png'])
    // Weiterleitung zur Anmeldung, internes Netz, http: leeres Ergebnis, kein Fehler.
    const redirect = async (): Promise<Response> => new Response(null, { status: 302, headers: { location: '/login' } })
    expect(await fetchLinkPreview('https://x.com/a/status/1', { fetchFn: redirect, resolve })).toEqual({})
    expect(await fetchLinkPreview('https://intern.example', { fetchFn, resolve: async () => ['10.0.0.1'] })).toEqual({})
    expect(await fetchLinkPreview('http://beispiel.de', { fetchFn, resolve })).toEqual({})
  })
})

describe('Board: Sammeln', () => {
  it('legt Video und 3D-Modell mit Vorschaubild an, neue Sammlung landet im Eingang', () => {
    const b = new Board(tmp())
    const v = b.addFile('Kamerafahrt.mp4', MP4, 'drop', { poster: png(1920, 1080) })
    expect(typeof v).not.toBe('string')
    expect(v).toMatchObject({ kind: 'video', title: 'Kamerafahrt', inbox: true, ratio: 1.778, size: MP4.length })
    expect((v as { poster: string }).poster).toMatch(/\.png$/)
    const m = b.addFile('erzaehler.glb', GLB, 'drop')
    expect(m).toMatchObject({ kind: 'model', inbox: true })
    expect((m as { asset: string }).asset).toMatch(/\.glb$/)
    const g = b.addFile('loop.gif', gif(3), 'paste')
    expect(g).toMatchObject({ kind: 'image', animated: true, ratio: 2 })
    expect(b.addFile('figur.glb', Buffer.from('kaputt'), 'drop')).toMatch(/nicht als Bild, Video oder 3D-Modell/)
    // Agenten und erzeugte Bilder gehen nicht in den Eingang.
    expect(b.addImage('gen.png', png(1, 1, 7), 'generiert')!.inbox).toBeUndefined()
  })

  it('erkennt die Herkunft von Links, setzt Vorschau und Vorschaubild', () => {
    const b = new Board(tmp())
    const l = b.addUrl('https://de.pinterest.com/pin/42/', 'url')!
    expect(l).toMatchObject({ origin: 'pinterest', inbox: true })
    const t0 = l.title
    expect(b.applyPreview(l.id, { title: 'Erzähler im Lichtkegel', image: { data: png(600, 900) } }, t0)).toMatchObject({ title: 'Erzähler im Lichtkegel', ratio: 0.667 })
    // Eigener Titel bleibt.
    b.update(l.id, { title: 'Mein Titel' })
    b.applyPreview(l.id, { title: 'Anderer' }, t0)
    expect(b.card(l.id)!.title).toBe('Mein Titel')
    const x = b.addUrl('https://x.com/a/status/1', 'url')!
    expect(b.setPoster(x.id, Buffer.from('kein bild'))).toMatch(/muss ein Bild sein/)
    expect(b.setPoster(x.id, png(400, 400, 3))).toMatchObject({ ratio: 1 })
  })

  it('ordnet mehrere Karten aus dem Eingang ein oder verwirft sie', () => {
    const b = new Board(tmp())
    const a = b.addImage('a.png', png(10, 10, 1), 'drop')!
    const c = b.addImage('c.png', png(10, 10, 2), 'drop')!
    const d = b.addUrl('https://mobbin.com/x', 'url')!
    expect(b.triage([a.id, c.id], 'keep', 'UI-Design')).toBe(2)
    expect(b.card(a.id)).toMatchObject({ category: 'UI-Design', review: false })
    expect(b.card(a.id)!.inbox).toBeUndefined()
    b.triage([d.id], 'discard')
    expect(b.card(d.id)).toBeNull()
  })
})

describe('Bausteine', () => {
  const setup = (): { b: Board; dir: string; ids: string[] } => {
    const dir = tmp()
    const b = new Board(dir)
    const ids = [b.addImage('vorne.png', png(800, 1200, 1), 'drop')!.id, b.addImage('seite.png', png(800, 1200, 2), 'drop')!.id, (b.addFile('erzaehler.glb', GLB, 'drop') as { id: string }).id]
    return { b, dir, ids }
  }

  it('legt an, ändert, prüft Eingaben und nimmt Karten aus dem Eingang', () => {
    const { b, ids } = setup()
    expect(b.saveBlock({ name: '', kind: 'figur' })).toMatch(/Namen/)
    expect(b.saveBlock({ name: 'X', kind: 'unsinn' as never })).toMatch(/Art/)
    const f = b.saveBlock({ name: '  Erzähler  Max ', kind: 'figur', purpose: 'Führt durch jedes Erklärvideo', usage: 'Immer von vorn, Blick in die Kamera', cards: [...ids, 'gibtsnicht', ids[0]], teams: ['content', 'marketing', 'unsinn' as never], standard: true }) as Block
    expect(f).toMatchObject({ name: 'Erzähler Max', kind: 'figur', cards: ids, teams: ['content', 'marketing'], standard: true })
    expect(b.card(ids[0])!.inbox).toBeUndefined()
    const g = b.saveBlock({ id: f.id, name: 'Erzähler', kind: 'figur', cards: [ids[0]], standard: false }) as Block
    expect(g).toMatchObject({ id: f.id, name: 'Erzähler', cards: [ids[0]], standard: false, purpose: 'Führt durch jedes Erklärvideo', createdAt: f.createdAt })
    expect(b.saveBlock({ id: 'fremd', name: 'a', kind: 'stil' })).toMatch(/nicht gefunden/)
    b.remove(ids[0])
    expect(b.block(f.id)!.cards).toEqual([])
    b.removeBlock(f.id)
    expect(b.blocks()).toEqual([])
  })

  it('lädt alte Board-Dateien ohne Bausteine und verwirft unlesbare Einträge', () => {
    const dir = tmp()
    writeFileSync(join(dir, 'board.json'), JSON.stringify({ cards: [{ id: 'c1', kind: 'text', title: 'Alt', note: '', text: 'x', category: 'Content', tags: [], source: 'paste', review: false, createdAt: '2026-01-01T00:00:00Z' }], artifacts: [] }))
    const old = new Board(dir)
    expect(old.cards().map((c) => c.title)).toEqual(['Alt'])
    expect(old.blocks()).toEqual([])
    const s = old.saveBlock({ name: 'Stil Nacht', kind: 'stil', cards: ['c1'] }) as Block
    expect(new Board(dir).block(s.id)).toMatchObject({ name: 'Stil Nacht', cards: ['c1'] })
    const raw = JSON.parse(readFileSync(join(dir, 'board.json'), 'utf8'))
    raw.blocks.push({ id: 'kaputt' }, 'unsinn')
    writeFileSync(join(dir, 'board.json'), JSON.stringify(raw))
    expect(new Board(dir).blocks().map((x) => x.id)).toEqual([s.id])
    writeFileSync(join(dir, 'board.json'), JSON.stringify({ ...raw, blocks: 'kaputt' }))
    expect(new Board(dir).cards()).toHaveLength(1)
  })

  it('liefert den Teams eine kurze Liste, Standard zuerst, ohne Entwürfe und fremde Teams', () => {
    const { b, ids } = setup()
    b.saveBlock({ name: 'Kamerafahrt langsam', kind: 'bewegung', purpose: 'Einstieg in Reels', cards: [ids[0]] })
    b.saveBlock({ name: 'Erzähler', kind: 'figur', purpose: 'Führt durch Videos', standard: true, cards: ids })
    b.saveBlock({ name: 'Nur Coding', kind: 'vorlage', teams: ['coding'] })
    b.saveBlock({ name: 'Entwurf Stil', kind: 'stil', draft: true })
    const brief = blockBrief(b.blocks(), 'content')
    const rows = brief.split('\n').slice(1)
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatch(/Figur \| Erzähler \| Standard \| Führt durch Videos$/)
    expect(rows[1]).toMatch(/Bewegung \| Kamerafahrt langsam \| Einstieg in Reels$/)
    expect(brief).not.toMatch(/Entwurf|Nur Coding|\/|\\/)
    expect(blockBrief(b.blocks(), 'coding')).toBe('')
    expect(blocksFor(b.blocks(), 'coding').map((x) => x.name)).toEqual(['Erzähler', 'Kamerafahrt langsam', 'Nur Coding'])
    // In der Nutzernachricht, nicht im Systemprompt.
    expect(taskText('Reel über Nebenkosten', [], [], brief)).toBe(`Reel über Nebenkosten\n\n${brief}`)
    expect(taskText('Reel', [], [])).toBe('Reel')
  })

  it('baustein_get liefert Beschreibung und Dateipfade und merkt die Benutzung, baustein_vorschlag legt einen Entwurf ab', () => {
    const { b, dir, ids } = setup()
    const f = b.saveBlock({ name: 'Erzähler', kind: 'figur', usage: 'Immer von vorn', cards: ids, teams: ['design'] }) as Block
    const r = b.tool('baustein_get', { id: f.id }, 'design')
    expect(r.text).toContain('So verwenden: Immer von vorn')
    expect(r.text).toContain(join(dir, 'assets'))
    expect(r.text).toMatch(/\.glb/)
    expect(r.used?.map((x) => x.id)).toEqual([f.id])
    expect(b.tool('baustein_get', { id: f.id }, 'content').text).toBe('Baustein nicht gefunden.')
    expect(b.tool('baustein_get', {}, 'design').text).toContain('Erzähler')
    const task = { id: 't', blocksUsed: [{ id: f.id, name: 'Erzähler' }] } as Task
    noteBlocksUsed(task, [f, f])
    expect(task.blocksUsed).toEqual([{ id: f.id, name: 'Erzähler' }])
    const v = b.tool('baustein_vorschlag', { name: 'Stil Nacht', art: 'stil', wofuer: 'Ruhige Anzeigen', verwenden: 'Dunkles Grau, ein pinker Akzent', beschreibung: 'Bildsprache: Nacht', karten: [ids[0]] }, 'design')
    expect(v.blockChanged).toBe(true)
    expect(b.blocks().find((x) => x.name === 'Stil Nacht')).toMatchObject({ draft: true, standard: false, kind: 'stil', cards: [ids[0]] })
  })

  it('Motion-Board nimmt einen Baustein als Eingang', () => {
    const r = motionBrief(
      { id: 'm', name: 'Reel', nodes: [{ id: 'b', type: 'baustein', x: 0, y: 0, data: { blockId: 'b1' } }, { id: 'p', type: 'prompt', x: 0, y: 0, data: { text: 'Winkt' } }, { id: 'g', type: 'generierung', x: 0, y: 0, data: { art: 'video' } }], edges: [{ id: '1', source: 'b', target: 'p' }, { id: '2', source: 'p', target: 'g' }] },
      () => null,
      (id) => (id === 'b1' ? { id: 'b1', name: 'Erzähler', kind: 'figur', usage: 'Immer von vorn' } : null)
    )
    expect('text' in r && r.text).toContain('Bausteine der Marke: b1 (Erzähler, figur: Immer von vorn)')
  })
})

describe('Referenzbilder je Bildweg', () => {
  const withBlock = (n: number): { b: Board; block: Block } => {
    const b = new Board(tmp())
    const ids = Array.from({ length: n }, (_, i) => b.addImage(`v${i}.png`, png(100, 100, i + 10), 'drop')!.id)
    const l = b.addUrl('https://x.com/a', 'url')!
    const block = b.saveBlock({ name: 'Erzähler', kind: 'figur', usage: 'Immer von vorn', cards: [...ids, l.id] }) as Block
    return { b, block }
  }

  it('gibt Bilder der Bausteine an den Weg und die Beschreibung in den Prompt', async () => {
    const { b, block } = withBlock(2)
    let seen: GenRequest | null = null
    const imgs = new Images(join(tmp(), 'images.json'), b, () => ({ id: 'chatgpt', run: async (r) => ((seen = r), [png(10, 10, 99)]) }), () => 40, () => {})
    const job = await imgs.generate({ prompt: 'Erzähler vor Haus', ratio: '1:1', count: 1, refCards: [], blocks: [block.id] }, 'du')
    expect(job.status).toBe('fertig')
    expect(job.blocks).toEqual([{ id: block.id, name: 'Erzähler' }])
    expect(seen!.refs).toHaveLength(2)
    expect(seen!.prompt).toContain('Vorgaben der Marke')
    expect(seen!.prompt).toContain('Immer von vorn')
    expect(job.error).toMatch(/1 Karte der Bausteine ohne Bild/)
  })

  it('begrenzt je Weg und sagt klar, wenn ein Weg keine Referenzbilder kann', async () => {
    const { b, block } = withBlock(5)
    let seen: GenRequest | null = null
    const gem = new Images(join(tmp(), 'images.json'), b, () => ({ id: 'gemini', run: async (r) => ((seen = r), [png(10, 10, 98)]) }), () => 40, () => {})
    const job = await gem.generate({ prompt: 'a', ratio: '1:1', count: 1, refCards: [], blocks: [block.id] }, 'du')
    expect(seen!.refs).toHaveLength(refLimit('gemini'))
    expect(job.error).toMatch(/Nur 3 von 5 Referenzbildern/)
    const dalle = new Images(join(tmp(), 'images.json'), b, () => ({ id: 'openai', model: 'dall-e-3', run: async () => [] }), () => 40, () => {})
    await expect(dalle.generate({ prompt: 'a', ratio: '1:1', count: 1, refCards: [], blocks: [block.id] }, 'du')).rejects.toThrow(/kann keine Referenzbilder/)
    expect(refLimit('chatgpt-browser')).toBe(0)
    await expect(gem.generate({ prompt: 'a', ratio: '1:1', count: 1, refCards: [], blocks: ['weg'] }, 'du')).rejects.toThrow(/nicht mehr im Board/)
  })

  it('OpenAI schickt die Bausteinbilder an den Bearbeiten-Endpunkt', async () => {
    const { b, block } = withBlock(3)
    const refs = blockRefs([block], (id) => b.card(id), b.assets)
    const sent: { url: string; images: number }[] = []
    const fake = (async (url: string, init: RequestInit) => {
      sent.push({ url, images: (init.body as FormData).getAll('image[]').length })
      return new Response(JSON.stringify({ data: [{ b64_json: png(1, 1).toString('base64') }] }), { status: 200 })
    }) as unknown as typeof fetch
    await openaiProvider('sk', 'gpt-image-2', fake)({ prompt: 'a', ratio: '1:1', count: 1, refs: refs.files })
    expect(sent).toEqual([{ url: 'https://api.openai.com/v1/images/edits', images: 3 }])
  })

  it('Codex bekommt die Dateien im Arbeitsordner, im Auftrag genannt und als -i angehängt', () => {
    const { b, block } = withBlock(2)
    const refs = blockRefs([block], (id) => b.card(id), b.assets).files
    const w = codexWorkdir({ prompt: 'Erzähler', ratio: '9:16', count: 1, refs })
    expect(w.refs).toEqual(['ref-1.png', 'ref-2.png'])
    expect(w.args.filter((a, i) => w.args[i - 1] === '-i')).toEqual(['ref-1.png', 'ref-2.png'])
    expect(readFileSync(join(w.dir, 'ref-1.png'))).toEqual(readFileSync(refs[0]))
    expect(readFileSync(join(w.dir, 'AUFTRAG.md'), 'utf8')).toContain('./ref-1.png, ./ref-2.png')
  })
})

describe('Asset-Protokoll', () => {
  const file = (): string => {
    const p = join(tmp(), 'abcdef0123456789.mp4')
    writeFileSync(p, Buffer.from('0123456789'))
    return p
  }
  it('liest Range-Köpfe', () => {
    expect(parseRange('bytes=2-5', 10)).toEqual({ start: 2, end: 5 })
    expect(parseRange('bytes=4-', 10)).toEqual({ start: 4, end: 9 })
    expect(parseRange('bytes=-3', 10)).toEqual({ start: 7, end: 9 })
    expect(parseRange('bytes=8-100', 10)).toEqual({ start: 8, end: 9 })
    expect(parseRange('bytes=10-', 10)).toBe('invalid')
    expect(parseRange('bytes=5-2', 10)).toBe('invalid')
    expect(parseRange('bytes=0-1,4-5', 10)).toBeNull()
    expect(parseRange(null, 10)).toBeNull()
  })
  it('liefert Teilabrufe mit 206 und Content-Range, sonst die ganze Datei', async () => {
    const p = file()
    const part = assetResponse(p, 'bytes=2-5')
    expect(part.status).toBe(206)
    expect(part.headers.get('content-range')).toBe('bytes 2-5/10')
    expect(part.headers.get('content-type')).toBe('video/mp4')
    expect(await part.text()).toBe('2345')
    const all = assetResponse(p, null)
    expect(all.status).toBe(200)
    expect(all.headers.get('accept-ranges')).toBe('bytes')
    expect(await all.text()).toBe('0123456789')
    expect(assetResponse(p, 'bytes=50-').status).toBe(416)
    expect(assetResponse(join(tmp(), 'fehlt.mp4'), null).status).toBe(404)
  })
})

describe('3D-Datei in Blender öffnen', () => {
  it('gibt den Pfad als eigenes Argument hinter -- weiter, nie im Python-Text', () => {
    const evil = join(tmp(), 'a"); import os; os.system("x.glb')
    const args = blenderArgs(evil)
    expect(args).toEqual(['--python-expr', BLENDER_IMPORT_EXPR, '--', evil])
    expect(BLENDER_IMPORT_EXPR).not.toContain(evil)
    expect(BLENDER_IMPORT_EXPR).toContain('sys.argv[sys.argv.index("--") + 1]')
    expect(BLENDER_IMPORT_EXPR).toContain('bpy.ops.import_scene.gltf(filepath=p)')
  })
  it('findet Blender im Suchpfad, im macOS-Programmordner und unter Windows', () => {
    expect(findBlender({ platform: 'linux', path: '/usr/bin:/opt/b', exists: (p) => p === '/opt/b/blender' })).toBe('/opt/b/blender')
    expect(findBlender({ platform: 'darwin', path: '', env: { HOME: '/Users/t' }, exists: (p) => p === '/Applications/Blender.app/Contents/MacOS/Blender' })).toBe('/Applications/Blender.app/Contents/MacOS/Blender')
    const win = findBlender({ platform: 'win32', path: 'C:\\Tools', env: { ProgramFiles: 'C:\\Program Files' }, list: () => ['Blender 3.6', 'Blender 4.2', 'Sonstiges'], exists: (p) => p.endsWith('blender.exe') && !p.startsWith('C:\\Tools') })
    expect(win).toBe('C:\\Program Files\\Blender Foundation\\Blender 4.2\\blender.exe')
    // Ein Skript im Suchpfad unter Windows bräuchte eine Shell: wird übergangen.
    expect(findBlender({ platform: 'win32', path: 'C:\\Tools', env: {}, list: () => [], exists: (p) => p === 'C:\\Tools\\blender.cmd' })).toBeNull()
    expect(findBlender({ platform: 'linux', path: '', exists: () => false })).toBeNull()
  })
  it('lässt nur Dateien direkt im Asset-Ordner zu', () => {
    const assets = join(tmp(), 'assets')
    expect(insideAssets(assets, join(assets, 'abcdef0123456789.glb'))).toBe(true)
    expect(insideAssets(assets, join(assets, '..', 'board.json'))).toBe(false)
    expect(insideAssets(assets, join(assets, 'sub', 'x.glb'))).toBe(false)
    expect(insideAssets(assets, assets)).toBe(false)
    expect(insideAssets(assets, join(tmp(), 'x.glb'))).toBe(false)
  })
})

describe('VERBESSERN: Herkunft einer Video-Karte', () => {
  it('merkt sich Team, Projekt, Brief und Vorgänger, nur gültige Werte, und überlebt den Neustart', () => {
    const root = tmp()
    const b = new Board(root)
    const v = b.addFile('Reel.mp4', MP4, 'generiert') as Card
    expect(b.setHerkunft(v.id, { team: 'content', projekt: 'immomvp-launchfilm', komposition: 'Reel15' })?.herkunft).toEqual({ team: 'content', projekt: 'immomvp-launchfilm', komposition: 'Reel15' })
    b.setHerkunft(v.id, { brief: 'abc123', bewertung: 'def456', vorgaenger: 'alt789', team: 'niemand' as never, komposition: 'x; rm -rf', szene: '../x' })
    expect(b.setHerkunft(v.id, {})?.herkunft?.szene).toBeUndefined()
    expect(b.setHerkunft(v.id, { szene: 'smwysaivuiuss' })?.herkunft?.szene).toBe('smwysaivuiuss')
    expect(new Board(root).card(v.id)?.herkunft).toEqual({ team: 'content', projekt: 'immomvp-launchfilm', komposition: 'Reel15', brief: 'abc123', bewertung: 'def456', vorgaenger: 'alt789', szene: 'smwysaivuiuss' })
    const bild = b.addFile('a.png', png(2, 2), 'drop') as Card
    expect(b.setHerkunft(bild.id, { team: 'content' })).toBeNull()
  })
})
