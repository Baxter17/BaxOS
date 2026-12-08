import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { FigmaGet } from '../src/main/figma'
import { isFigmaCommunity, parseFigmaUrl } from '../src/main/figma'
import { baueIndex, dateiName, elementeText, exportiereElemente, inProjektAblegen, ladeIndex, liesIndex, nameAusLink, remotionAufruf, sucheElemente, svgPruefen, waehleBibliothek, type FigmaIndex } from '../src/main/figmaBibliothek'

const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000001e221bc330000000049454e44ae426082', 'hex')
const json = (v: unknown, status = 200): Response => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } })
const KEY = 'AbCdEf1234567890'

/** Platzhalter für die Figma-API: Antwort je Pfad-Anfang, alle Aufrufe werden mitgeschrieben. */
function fakeGet(antworten: Record<string, unknown | ((path: string) => unknown)>, status: Record<string, number> = {}) {
  const pfade: string[] = []
  const get: FigmaGet = async (path) => {
    pfade.push(path)
    const k = Object.keys(antworten).find((p) => path.startsWith(p))
    const s = Object.keys(status).find((p) => path.startsWith(p))
    if (s) return { ok: false, status: status[s], error: `Fehler ${status[s]}` }
    if (!k) return { ok: false, status: 404, error: 'Figma kennt diese Datei oder diesen Frame nicht.' }
    const a = antworten[k]
    return { ok: true, json: (typeof a === 'function' ? (a as (p: string) => unknown)(path) : a) as Record<string, unknown> }
  }
  return { get, pfade }
}

const kopf = (extra: Record<string, unknown> = {}) => ({
  name: 'iOS and iPadOS 27',
  version: '111',
  document: { id: '0:0', type: 'DOCUMENT', children: [{ id: '1:1', name: 'Devices', type: 'CANVAS' }, { id: '2:1', name: 'Notifications', type: 'CANVAS' }] },
  components: {},
  componentSets: {},
  ...extra
})

describe('Figma-Bibliothek wählen', () => {
  const libs = [{ name: 'iOS and iPadOS 27', key: KEY }]
  it('nimmt die einzige Bibliothek ohne Angabe und findet sie über Name oder Teil des Namens', () => {
    expect(waehleBibliothek(libs, undefined)).toEqual(libs[0])
    expect(waehleBibliothek(libs, 'ios and ipados 27')).toEqual(libs[0])
    expect(waehleBibliothek(libs, 'iPadOS')).toEqual(libs[0])
  })
  it('verlangt eine Angabe bei mehreren und nennt sie', () => {
    const r = waehleBibliothek([...libs, { name: 'Marke', key: 'ZzZz1234567890' }], '')
    expect(r).toContain('Mehrere Figma-Bibliotheken')
    expect(r).toContain('Marke')
  })
  it('nimmt einen Link direkt und erklärt Community-Links', () => {
    expect(waehleBibliothek([], `https://www.figma.com/design/${KEY}/Kit?node-id=1-2`)).toEqual({ key: KEY, name: KEY })
    expect(waehleBibliothek(libs, 'https://www.figma.com/community/file/1651309003795292092/ios-and-ipados-27')).toContain('Open in Figma')
    expect(waehleBibliothek([], '')).toContain('keine Figma-Bibliothek verbunden')
  })
  it('erkennt Community-Links und liest den Dateinamen aus dem Link', () => {
    expect(isFigmaCommunity('https://www.figma.com/community/file/1651309003795292092/ios-and-ipados-27')).toBe(true)
    expect(isFigmaCommunity(`https://www.figma.com/design/${KEY}/x`)).toBe(false)
    expect(parseFigmaUrl('https://www.figma.com/community/file/1651309003795292092/ios-and-ipados-27')).toBeNull()
    expect(nameAusLink(`https://www.figma.com/design/${KEY}/iOS-and-iPadOS-27?node-id=1-2`)).toBe('iOS and iPadOS 27')
  })
})

describe('Verzeichnis der Bauteile', () => {
  it('nimmt veröffentlichte Bauteile mit Seite, Satz und Rahmen', async () => {
    const { get } = fakeGet({
      [`/files/${KEY}/components`]: {
        meta: {
          components: [
            { node_id: '10:1', name: 'iPhone 17 Pro - Silver', description: 'Device frame', containing_frame: { name: 'Bezels', pageName: 'Devices' } },
            { node_id: '20:2', name: 'Appearance=Light, Style=Stacked', containing_frame: { name: 'Notification', pageName: 'Notifications', containingComponentSet: { name: 'Notification', nodeId: '20:1' } } },
            { node_id: 'kaputt', name: 'ohne ID' }
          ]
        }
      }
    })
    const idx = await baueIndex(KEY, get, { kopf: kopf(), now: () => 5 })
    if (typeof idx === 'string') throw new Error(idx)
    expect(idx.quelle).toBe('veroeffentlicht')
    expect(idx.datei).toBe('iOS and iPadOS 27')
    expect(idx.version).toBe('111')
    expect(idx.elemente).toEqual([
      { id: '10:1', name: 'iPhone 17 Pro - Silver', seite: 'Devices', rahmen: 'Bezels', beschreibung: 'Device frame' },
      { id: '20:2', name: 'Appearance=Light, Style=Stacked', set: 'Notification', seite: 'Notifications' }
    ])
  })

  it('nimmt sonst die Bauteil-Liste der Datei, ohne Bauteile aus anderen Dateien', async () => {
    const { get } = fakeGet({}, { [`/files/${KEY}/components`]: 403 })
    const k = kopf({
      components: { '10:1': { name: 'Status Bar - iPhone', remote: false, componentSetId: '10:0' }, '99:9': { name: 'Fremd', remote: true } },
      componentSets: { '10:0': { name: 'Status Bar' } }
    })
    const idx = await baueIndex(KEY, get, { kopf: k })
    if (typeof idx === 'string') throw new Error(idx)
    expect(idx.quelle).toBe('datei')
    expect(idx.elemente).toEqual([{ id: '10:1', name: 'Status Bar - iPhone', set: 'Status Bar' }])
  })

  it('geht sonst die Seiten durch und holt abgeschnittene Ebenen in der nächsten Runde', async () => {
    const runde1 = {
      nodes: {
        '1:1': {
          document: {
            id: '1:1', name: 'Devices', type: 'CANVAS',
            children: [
              { id: '3:1', name: 'Bezels', type: 'SECTION', children: [{ id: '3:2', name: 'iPhone 17 Pro', type: 'COMPONENT', absoluteBoundingBox: { x: 0, y: 0, width: 402.4, height: 874 } }] },
              // Tiefe zu Ende: ohne children, kommt in Runde 2
              { id: '4:1', name: 'Mehr', type: 'FRAME' }
            ]
          }
        },
        '2:1': {
          document: {
            id: '2:1', name: 'Notifications', type: 'CANVAS',
            children: [
              {
                id: '5:1', name: 'Notification', type: 'COMPONENT_SET', description: 'Banner',
                children: [
                  { id: '5:2', name: 'Appearance=Light', type: 'COMPONENT', absoluteBoundingBox: { width: 370, height: 92 } },
                  { id: '5:3', name: 'Appearance=Dark', type: 'COMPONENT', absoluteBoundingBox: { width: 370, height: 92 } }
                ]
              },
              { id: '5:9', name: 'Beispiel', type: 'INSTANCE' }
            ]
          }
        }
      }
    }
    const runde2 = { nodes: { '4:1': { document: { id: '4:1', name: 'Mehr', type: 'FRAME', children: [{ id: '6:1', name: 'Lock Screen', type: 'COMPONENT' }] } } } }
    const { get, pfade } = fakeGet({ [`/files/${KEY}/nodes`]: (p: string) => (p.includes('4%3A1') ? runde2 : runde1) }, { [`/files/${KEY}/components`]: 403 })
    const idx = await baueIndex(KEY, get, { kopf: kopf() })
    if (typeof idx === 'string') throw new Error(idx)
    expect(idx.quelle).toBe('seiten')
    expect(idx.unvollstaendig).toBeUndefined()
    expect(idx.elemente).toEqual([
      { id: '3:2', name: 'iPhone 17 Pro', seite: 'Devices', rahmen: 'Bezels', w: 402, h: 874 },
      { id: '5:2', name: 'Appearance=Light', set: 'Notification', seite: 'Notifications', w: 370, h: 92, beschreibung: 'Banner' },
      { id: '5:3', name: 'Appearance=Dark', set: 'Notification', seite: 'Notifications', w: 370, h: 92, beschreibung: 'Banner' },
      { id: '6:1', name: 'Lock Screen', seite: 'Devices', rahmen: 'Mehr' }
    ])
    const nodes = pfade.filter((p) => p.includes('/nodes'))
    expect(nodes).toHaveLength(2)
    expect(nodes[0]).toContain('ids=1%3A1%2C2%3A1&depth=4')
  })

  it('hört nach der Höchstzahl an Abfragen auf und markiert das Verzeichnis als unvollständig', async () => {
    let n = 0
    const tief = () => ({ nodes: { [`${n}:1`]: { document: { id: `${n}:1`, name: 'x', type: 'FRAME', children: [{ id: `${n}:2`, name: 'Knopf', type: 'COMPONENT' }, { id: `${++n}:1`, name: 'tiefer', type: 'FRAME' }] } } } })
    const k = kopf({ document: { children: [{ id: '0:1', name: 'Seite', type: 'CANVAS' }] } })
    const { get, pfade } = fakeGet({ [`/files/${KEY}/nodes`]: tief }, { [`/files/${KEY}/components`]: 403 })
    const idx = await baueIndex(KEY, get, { kopf: k, maxAnfragen: 3 })
    if (typeof idx === 'string') throw new Error(idx)
    expect(pfade.filter((p) => p.includes('/nodes'))).toHaveLength(3)
    expect(idx.unvollstaendig).toBe(true)
    expect(idx.elemente.length).toBe(3)
  })

  it('meldet Bremsen von Figma und eine Datei ohne Bauteile verständlich', async () => {
    expect(await baueIndex(KEY, fakeGet({}, { [`/files/${KEY}/components`]: 429 }).get, { kopf: kopf() })).toContain('Fehler 429')
    const leer = fakeGet({ [`/files/${KEY}/nodes`]: { nodes: { '1:1': { document: { id: '1:1', type: 'CANVAS', children: [] } }, '2:1': { document: { id: '2:1', type: 'CANVAS', children: [] } } } } }, { [`/files/${KEY}/components`]: 403 })
    expect(await baueIndex(KEY, leer.get, { kopf: kopf() })).toContain('keine Bauteile')
  })
})

describe('Zwischenspeicher', () => {
  const api = (version: string, zaehler: { n: number }) =>
    (async (u: string, init?: RequestInit) => {
      zaehler.n++
      expect(u.startsWith('https://api.figma.com/v1/')).toBe(true)
      expect((init?.headers as Record<string, string>)['X-Figma-Token']).toBe('tok')
      if (u.includes('/components')) return json({ meta: { components: [{ node_id: '1:2', name: `Knopf ${version}` }] } })
      return json({ name: 'Kit', version, document: { children: [] } })
    }) as unknown as typeof fetch

  it('baut einmal, nutzt dann den Speicher und baut nur bei neuer Version neu', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'baxos-figma-'))
    const z = { n: 0 }
    let t = 1_000
    const a = await ladeIndex(KEY, 'tok', { dir, apiFetch: api('1', z), now: () => t })
    expect(typeof a !== 'string' && a.elemente[0].name).toBe('Knopf 1')
    expect(z.n).toBe(2)
    expect(liesIndex(dir, KEY)?.version).toBe('1')
    // jung: keine Abfrage
    t += 60_000
    await ladeIndex(KEY, 'tok', { dir, apiFetch: api('1', z), now: () => t })
    expect(z.n).toBe(2)
    // alt, gleiche Version: nur die Versionsprüfung
    t += 20 * 60_000
    await ladeIndex(KEY, 'tok', { dir, apiFetch: api('1', z), now: () => t })
    expect(z.n).toBe(3)
    // neue Version: neu bauen
    t += 20 * 60_000
    const b = await ladeIndex(KEY, 'tok', { dir, apiFetch: api('2', z), now: () => t })
    expect(typeof b !== 'string' && b.elemente[0].name).toBe('Knopf 2')
  })

  it('nimmt das alte Verzeichnis, wenn Figma nicht antwortet', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'baxos-figma-'))
    let t = 0
    await ladeIndex(KEY, 'tok', { dir, apiFetch: api('1', { n: 0 }), now: () => t })
    t += 60 * 60_000
    const down = (async () => json({}, 500)) as unknown as typeof fetch
    const r = await ladeIndex(KEY, 'tok', { dir, apiFetch: down, now: () => t })
    expect(typeof r !== 'string' && r.version).toBe('1')
    expect(await ladeIndex('../x', 'tok', { dir })).toContain('kein gültiger')
  })
})

describe('Suche', () => {
  const idx: FigmaIndex = {
    key: KEY, datei: 'iOS 27', version: '1', quelle: 'seiten', geprueft: 0,
    elemente: [
      { id: '1:1', name: 'iPhone 17 Pro', seite: 'Devices', rahmen: 'Bezels', w: 402, h: 874 },
      { id: '1:2', name: 'iPhone 17', seite: 'Devices', rahmen: 'Bezels' },
      { id: '2:1', name: 'Appearance=Light', set: 'Lock Screen', seite: 'Lock Screen' },
      { id: '3:1', name: 'Appearance=Dark', set: 'Notification', seite: 'Notifications' },
      { id: '3:2', name: 'Appearance=Light', set: 'Notification', seite: 'Notifications' },
      { id: '4:1', name: 'Status Bar - iPhone', seite: 'Bars' }
    ]
  }
  it('verlangt jedes Wort und sortiert nach Treffern in Name und Satz', () => {
    expect(sucheElemente(idx, 'iPhone 17 Pro').map((e) => e.id)).toEqual(['1:1'])
    expect(sucheElemente(idx, 'notification light').map((e) => e.id)).toEqual(['3:2'])
  })
  it('versteht deutsche Wörter', () => {
    expect(sucheElemente(idx, 'Sperrbildschirm').map((e) => e.id)).toEqual(['2:1'])
    expect(sucheElemente(idx, 'Mitteilung dunkel').map((e) => e.id)).toEqual(['3:1'])
    expect(sucheElemente(idx, 'Statusleiste').map((e) => e.id)).toEqual(['4:1'])
  })
  it('liefert Zeilen mit ID, Satz, Seite und Größe, ohne Suche einen Überblick', () => {
    const t = elementeText(idx, 'iphone 17 pro')
    expect(t).toContain('1:1 | iPhone 17 Pro | Devices › Bezels | 402×874')
    expect(t).toContain('figma_element_holen')
    const u = elementeText(idx, '')
    expect(u).toContain('6 Bauteile')
    expect(u).toContain('- Notifications › Notification (2)')
    expect(elementeText(idx, 'gibtsnicht')).toContain('Nichts gefunden')
  })
})

describe('Export', () => {
  it('holt PNG in voller Größe, Token nur an die Figma-API, Bilder über den sicheren Abruf', async () => {
    const seen: string[] = []
    const apiFetch = (async (u: string, init?: RequestInit) => {
      seen.push(`${u}|${(init?.headers as Record<string, string>)['X-Figma-Token']}`)
      return json({ err: null, images: { '1:2': 'https://s3.example.com/a.png', '1:3': null } })
    }) as unknown as typeof fetch
    const fetchFn = async (_u: string, init: { headers: Record<string, string> }) => {
      expect(init.headers['X-Figma-Token']).toBeUndefined()
      return new Response(png, { headers: { 'content-type': 'image/png' } })
    }
    const r = await exportiereElemente(KEY, ['1-2', '1:3', 'kaputt'], 'tok', { format: 'png', groesse: 9 }, { apiFetch, fetchFn: fetchFn as never, resolve: async () => ['93.184.216.34'] })
    expect(Array.isArray(r) && r.map((x) => [x.id, x.ext])).toEqual([['1:2', 'png']])
    expect(seen).toHaveLength(1)
    expect(seen[0]).toContain(`/v1/images/${KEY}?ids=1%3A2%2C1%3A3&format=png&scale=4&use_absolute_bounds=true|tok`)
  })
  it('holt SVG mit Text als Vektoren und lehnt SVG mit Skript ab', async () => {
    const apiFetch = (async () => json({ err: null, images: { '1:2': 'https://s3.example.com/a.svg' } })) as unknown as typeof fetch
    const svg = (body: string) => (async () => new Response(body, { headers: { 'content-type': 'image/svg+xml' } })) as never
    const ok = await exportiereElemente(KEY, ['1:2'], 'tok', { format: 'svg', groesse: 3 }, { apiFetch, fetchFn: svg('<svg width="10" height="10"><rect/></svg>'), resolve: async () => ['93.184.216.34'] })
    expect(Array.isArray(ok) && ok[0].ext).toBe('svg')
    const bad = await exportiereElemente(KEY, ['1:2'], 'tok', { format: 'svg', groesse: 3 }, { apiFetch, fetchFn: svg('<svg onload="x()"></svg>'), resolve: async () => ['93.184.216.34'] })
    expect(bad).toContain('kein Bild')
    expect(await exportiereElemente(KEY, ['abc'], 'tok', { format: 'png', groesse: 3 })).toContain('Keine gültige ID')
  })
  it('prüft SVG-Inhalte', () => {
    expect(svgPruefen(Buffer.from('<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBeNull()
    expect(svgPruefen(Buffer.from('<html></html>'))).toContain('kein SVG')
    expect(svgPruefen(Buffer.from('<svg><script>alert(1)</script></svg>'))).toContain('Skripte')
    expect(svgPruefen(Buffer.from('<svg><a href="javascript:x">a</a></svg>'))).toContain('Skripte')
  })
  it('bildet Dateinamen aus Satz und Variante', () => {
    expect(dateiName({ name: 'Appearance=Light, Style=Stacked', set: 'Notification' })).toBe('notification-light-stacked')
    expect(dateiName({ name: 'iPhone 17 Pro – Silber' })).toBe('iphone-17-pro-silber')
    expect(dateiName({ name: '***' })).toBe('figma-element')
  })
})

describe('Ablage im Projekt', () => {
  it('legt die Datei unter public ab und nennt den Remotion-Aufruf', () => {
    const ws = mkdtempSync(join(tmpdir(), 'baxos-figma-ws-'))
    const rel = inProjektAblegen(ws, 'reel/public/figma', 'iphone-17-pro.png', png)
    expect(rel).toBe('reel/public/figma/iphone-17-pro.png')
    expect(readFileSync(join(ws, 'reel', 'public', 'figma', 'iphone-17-pro.png'))).toEqual(png)
    expect(remotionAufruf(rel as string)).toBe("<Img src={staticFile('figma/iphone-17-pro.png')} />")
  })
  it('sperrt Ordner außerhalb, .git, node_modules, Verknüpfungen nach außen und fremde Dateinamen', () => {
    const base = mkdtempSync(join(tmpdir(), 'baxos-figma-ws-'))
    const ws = join(base, 'projekt')
    mkdirSync(ws)
    mkdirSync(join(base, 'aussen'))
    symlinkSync(join(base, 'aussen'), join(ws, 'link'))
    expect(inProjektAblegen(ws, '../aussen', 'a.png', png)).toHaveProperty('fehler')
    expect(inProjektAblegen(ws, '.git/x', 'a.png', png)).toHaveProperty('fehler')
    expect(inProjektAblegen(ws, 'node_modules', 'a.png', png)).toHaveProperty('fehler')
    expect(inProjektAblegen(ws, 'link', 'a.png', png)).toHaveProperty('fehler')
    expect(inProjektAblegen(ws, 'public', '../a.png', png)).toHaveProperty('fehler')
    expect(inProjektAblegen(undefined, 'public', 'a.png', png)).toHaveProperty('fehler')
    expect(existsSync(join(base, 'aussen', 'a.png'))).toBe(false)
  })
})

describe('Einbindung: Einstellungen, Regeln, Skill', async () => {
  const { figmaBibliothekenOf, loadSettings } = await import('../src/main/settings')
  const { executorSystem, orchestratorSystem, FIGMA_EXECUTOR_RULE, FIGMA_PLAN_RULE } = await import('../src/main/prompts')
  const { readSeedSkills } = await import('../src/main/baxosTeam')
  const { TEAMS } = await import('../src/shared/types')
  const { writeFileSync } = await import('node:fs')
  const team = (id: string) => TEAMS.find((t) => t.id === id)!

  it('speichert nur gültige Bibliotheken, jede einmal, und behält sie beim Laden', () => {
    expect(figmaBibliothekenOf([{ key: KEY, name: 'Kit\nneu' }, { key: KEY, name: 'doppelt' }, { key: '../x', name: 'böse' }, 'kaputt', { key: 'ZzZz1234567890' }])).toEqual([
      { key: KEY, name: 'Kit neu' },
      { key: 'ZzZz1234567890', name: 'ZzZz1234567890' }
    ])
    expect(figmaBibliothekenOf(undefined)).toEqual([])
    const f = join(mkdtempSync(join(tmpdir(), 'baxos-figma-set-')), 'settings.json')
    writeFileSync(f, JSON.stringify({ figmaBibliotheken: [{ key: KEY, name: 'iOS and iPadOS 27' }] }))
    expect(loadSettings(f).figmaBibliotheken).toEqual([{ key: KEY, name: 'iOS and iPadOS 27' }])
    expect(loadSettings(f).figmaBibliotheken).toEqual([{ key: KEY, name: 'iOS and iPadOS 27' }])
    writeFileSync(f, '{}')
    expect(loadSettings(f).figmaBibliotheken).toBeUndefined()
  })

  it('gibt Content und Design die Figma-Regel, anderen Teams nicht, und der Prompt bleibt je Team gleich', () => {
    for (const id of ['content', 'design']) {
      expect(executorSystem(team(id), '/v', [])).toContain(FIGMA_EXECUTOR_RULE)
      expect(orchestratorSystem(team(id))).toContain(FIGMA_PLAN_RULE)
    }
    for (const id of ['coding', 'marketing', '3d']) {
      expect(executorSystem(team(id), '/v', [])).not.toContain('figma_element_holen')
      expect(orchestratorSystem(team(id))).not.toContain('Figma-Elemente')
    }
    expect(executorSystem(team('content'), '/v', [])).toBe(executorSystem(team('content'), '/v', []))
  })

  it('liefert den Skill „Figma-Elemente“ mit, der die Werkzeuge nennt', () => {
    const [s] = readSeedSkills(join(__dirname, '..', 'resources', 'figma'))
    expect(s.name).toBe('Figma-Elemente')
    expect(s.slug).toBe('figma-elemente')
    expect(s.description.length).toBeGreaterThan(20)
    for (const w of ['figma_elemente', 'figma_element_holen', 'staticFile', 'data-karte', 'unverändert']) expect(s.body).toContain(w)
  })
})

describe('Korrekturen nach der Prüfung', () => {
  it('markiert das Verzeichnis als unvollständig, wenn Figma in einer späteren Runde bremst', async () => {
    const runde1 = { nodes: { '1:1': { document: { id: '1:1', type: 'CANVAS', children: [{ id: '3:2', name: 'Knopf', type: 'COMPONENT' }, { id: '4:1', name: 'Mehr', type: 'FRAME' }] } } } }
    let n = 0
    const get: FigmaGet = async (path) => {
      if (path.includes('/components')) return { ok: false, status: 403, error: 'x' }
      return ++n === 1 ? { ok: true, json: runde1 } : { ok: false, status: 429, error: 'Figma bremst' }
    }
    const idx = await baueIndex(KEY, get, { kopf: kopf({ document: { children: [{ id: '1:1', name: 'Seite', type: 'CANVAS' }] } }) })
    if (typeof idx === 'string') throw new Error(idx)
    expect(idx.elemente.map((e) => e.id)).toEqual(['3:2'])
    expect(idx.unvollstaendig).toBe(true)
  })

  it('baut ein unvollständiges Verzeichnis nach der Wartezeit neu, auch bei gleicher Version', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'baxos-figma-'))
    const { writeFileSync } = await import('node:fs')
    writeFileSync(join(dir, `${KEY}.json`), JSON.stringify({ key: KEY, datei: 'Kit', version: '1', quelle: 'seiten', elemente: [{ id: '1:1', name: 'alt' }], unvollstaendig: true, geprueft: 0 }))
    const api = (async (u: string) => (u.includes('/components') ? json({ meta: { components: [{ node_id: '1:2', name: 'Neu' }] } }) : json({ name: 'Kit', version: '1', document: { children: [] } }))) as unknown as typeof fetch
    const r = await ladeIndex(KEY, 'tok', { dir, apiFetch: api, now: () => 60 * 60_000 })
    expect(typeof r !== 'string' && r.elemente.map((e) => e.name)).toEqual(['Neu'])
    expect(typeof r !== 'string' && r.unvollstaendig).toBeUndefined()
  })

  it('findet deutsche Mehrzahl und Teiltreffer und sagt, wenn nicht alle Wörter passen', () => {
    const idx: FigmaIndex = {
      key: KEY, datei: 'iOS 27', version: '1', quelle: 'seiten', geprueft: 0,
      elemente: [{ id: '1:1', name: 'iPhone 17 Pro', seite: 'Devices' }, { id: '3:1', name: 'Appearance=Dark', set: 'Notification' }]
    }
    expect(sucheElemente(idx, 'Mitteilungen').map((e) => e.id)).toEqual(['3:1'])
    expect(sucheElemente(idx, 'iPhone-Rahmen').map((e) => e.id)).toEqual(['1:1'])
    expect(elementeText(idx, 'iPhone-Rahmen')).toContain('Kein Bauteil passt zu allen Wörtern')
    expect(elementeText(idx, 'iPhone 17 Pro')).toContain('Treffer für')
  })

  it('lehnt SVG mit Verweisen nach außen ab, auch verschlüsselt', () => {
    expect(svgPruefen(Buffer.from('<svg><use href="#a"/><image href="data:image/png;base64,AAAA"/></svg>'))).toBeNull()
    expect(svgPruefen(Buffer.from('<svg><a href="jav&#x61;script:x()">a</a></svg>'))).toContain('nach außen')
    expect(svgPruefen(Buffer.from('<svg><image xlink:href="https://evil.example/x.png"/></svg>'))).toContain('nach außen')
  })

  it('überschreibt ein anderes Bauteil mit gleichem Namen nicht, außer der Name war gewollt', () => {
    const ws = mkdtempSync(join(tmpdir(), 'baxos-figma-ws-'))
    const anders = Buffer.concat([png, Buffer.from('x')])
    expect(inProjektAblegen(ws, 'public/figma', 'knopf.png', png)).toBe('public/figma/knopf.png')
    expect(inProjektAblegen(ws, 'public/figma', 'knopf.png', png)).toBe('public/figma/knopf.png')
    expect(inProjektAblegen(ws, 'public/figma', 'knopf.png', anders)).toBe('public/figma/knopf-2.png')
    expect(readFileSync(join(ws, 'public', 'figma', 'knopf.png'))).toEqual(png)
    expect(inProjektAblegen(ws, 'public/figma', 'knopf.png', anders, { ersetzen: true })).toBe('public/figma/knopf.png')
    expect(readFileSync(join(ws, 'public', 'figma', 'knopf.png'))).toEqual(anders)
  })

  it('sagt dem Agenten, wie er api.immoHandy in den Figma-Rahmen setzt', async () => {
    const { FIGMA_EXECUTOR_RULE } = await import('../src/main/prompts')
    expect(FIGMA_EXECUTOR_RULE).toContain('api.immoHandy')
    expect(FIGMA_EXECUTOR_RULE).toContain('h.mitteilung')
    const skill = readFileSync(join(__dirname, '..', 'resources', 'figma', 'SKILL.md'), 'utf8')
    expect(skill).toContain(".querySelectorAll('.insel, .status, .heim')")
    // Die Klassen gibt es im Handy-Baustein wirklich.
    const kit = readFileSync(join(__dirname, '..', 'resources', 'video', 'immo-kit.js'), 'utf8')
    for (const k of ['insel', 'status', 'heim']) expect(kit).toContain(`class=\\"${k}\\"`)
    expect(kit).toMatch(/\.handy\{[^}]*box-shadow/)
  })
})
