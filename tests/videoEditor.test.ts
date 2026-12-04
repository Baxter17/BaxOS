import { describe, expect, it } from 'vitest'
import { mkdtempSync, mkdirSync, readdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { editorPlan, skriptZeilen, STANDARD_STIL, symbolFuer, type EditorEingabe } from '../src/shared/videoEditor'
import { buildZeitplan, parseDrehbuch, parseStil } from '../src/shared/video'
import { VideoScripts } from '../src/main/videoScripts'
import { seedSkillFolders } from '../src/main/baxosTeam'
import { Skills } from '../src/main/skills'

const base = (skript: string, screens: string[] = [], extra: Partial<EditorEingabe> = {}): EditorEingabe => ({ titel: 'Test', skript, screens, stil: STANDARD_STIL, ...extra })

describe('Video-Editor: Skript → Drehbuch', () => {
  it('Zeilen: leere und Aufzählungszeichen fallen weg', () => {
    expect(skriptZeilen('- Eins\n\n2. Zwei\n  • Drei  \n')).toEqual(['Eins', 'Zwei', 'Drei'])
  })

  it('Hook, Screens der Reihe nach, Symbol, Zahl, Outro', () => {
    const r = editorPlan(base('Aufträge per Chat?\nAlle Gruppen. Ein Ort.\nDunkel oder hell.\nNichts mehr verpassen.\nSpart 3 Std. pro Woche\nImmoMVP · Das Partnerkonto · immomvp.de', ['k1', 'k2']))
    expect(r.fehler).toEqual([])
    expect(r.szenen.map((s) => s.typ)).toEqual(['hook', 'screen', 'screen', 'aussage', 'zahl', 'outro'])
    const d = r.drehbuch!
    expect(d.szenen[0]).toMatchObject({ typ: 'hook', text: 'AUFTRÄGE PER CHAT?' })
    expect(d.szenen[1]).toMatchObject({ typ: 'screen', karten: ['k1'], seite: 'rechts', tipp: { x: 0.5, y: 0.55 } })
    expect(d.szenen[2]).toMatchObject({ typ: 'screen', karten: ['k2'], seite: 'links' })
    expect(d.szenen[4]).toMatchObject({ typ: 'zahl', wert: '3 Std.' })
    expect(d.szenen[5]).toMatchObject({ typ: 'outro', marke: 'ImmoMVP', claim: 'Das Partnerkonto', url: 'immomvp.de' })
    // Das erzeugte Drehbuch besteht die normale Prüfung (wie bei den Teams).
    const p = parseDrehbuch(JSON.parse(JSON.stringify(d)))
    expect(p.ok).toBe(true)
    if (p.ok) expect(p.drehbuch.stil).toMatchObject({ tempo: 2.6, darstellung: 'handy', ringe: true })
  })

  it('Ohne Screens: Symbol bei Schlagwort, sonst Text; zu lange Zeilen als Hinweis', () => {
    const r = editorPlan(base('Kennst du das?\nBelege per Foto erfassen\nDas ist einfach so\nDiese Zeile ist viel zu lang für eine einzelne Text-Szene im Video und muss geteilt werden'))
    expect(r.szenen.map((s) => s.typ)).toEqual(['hook', 'symbol', 'aussage', 'aussage'])
    expect(r.drehbuch).toBeNull()
    expect(r.fehler[0]).toMatch(/^Zeile 4: Zu lang/)
  })

  it('Lange Text-Zeile wird auf zwei Bildzeilen verteilt', () => {
    const r = editorPlan(base('Hook hier\nWeniger Telefon am Abend, dafür ein ruhiger Feierabend'))
    const s = r.drehbuch!.szenen[1]
    expect(s).toMatchObject({ typ: 'aussage', text: 'Weniger Telefon am Abend,', zeile2: 'dafür ein ruhiger Feierabend' })
  })

  it('Handwahl: Typ, Screen und Punkt je Szene; Schnitt hart; Hook mit zu vielen Wörtern meldet sich', () => {
    const r = editorPlan(base('Das ist ein sehr langer Hook\nZweite Zeile\nDritte Zeile', ['a', 'b'], { wahl: { 0: { typ: 'hook' }, 2: { typ: 'screen', screens: ['a'], punkt: { x: 0.2, y: 0.8 } } }, stil: { ...STANDARD_STIL, schnitt: 'hart', zoom: true } }))
    expect(r.fehler[0]).toMatch(/Zeile 1: Ein Hook hat höchstens 4 Wörter/)
    // Screen „a“ ist der Szene 3 fest zugeordnet, Szene 2 bekommt daher „b“.
    expect(r.szenen[1].screens).toEqual(['b'])
    expect(r.szenen[2].screens).toEqual(['a'])
    const ok = editorPlan(base('Kurzer Hook\nZweite Zeile\nDritte Zeile', ['a', 'b'], { wahl: { 2: { typ: 'screen', screens: ['a'], punkt: { x: 0.2, y: 0.8 } } }, stil: { ...STANDARD_STIL, schnitt: 'hart', zoom: true } }))
    const d = ok.drehbuch!
    expect(d.szenen[2]).toMatchObject({ karten: ['a'], tipp: { x: 0.2, y: 0.8 }, zoom: { x: 0.2, y: 0.8 }, uebergang: 'schnitt' })
    expect(d.szenen[0].uebergang).toBeUndefined()
  })

  it('Befunde der Kritik: Zahl-Einheiten, über 12 Zeilen, leerer Hook, alte Wahl, lange Zeile statt Screen', () => {
    const z = editorPlan(base('Hook\nSpare 10 Minuten täglich\nIn 5 Sekunden erledigt'))
    expect(z.drehbuch!.szenen[1]).toMatchObject({ typ: 'zahl', wert: '10 Minuten', label: 'Spare täglich' })
    expect(z.drehbuch!.szenen[2]).toMatchObject({ typ: 'zahl', wert: '5 Sekunden' })
    const viele = editorPlan(base(Array.from({ length: 14 }, (_, i) => `Zeile ${i + 1}`).join('\n')))
    expect(viele.drehbuch?.szenen).toHaveLength(12)
    expect(viele.warnungen[0]).toMatch(/Höchstens 12/)
    expect(editorPlan(base('!\nZwei')).fehler.join()).toMatch(/Hook braucht Text/)
    const alt = editorPlan(base('Hook\nZwei', ['a', 'b'], { wahl: { 7: { screens: ['a'] } } }))
    expect(alt.szenen[1].screens).toEqual(['a'])
    const lang = editorPlan(base('Hook\nDiese Zeile ist für ein Handy zu lang, gut so\nKurz', ['a']))
    expect(lang.szenen.map((x) => x.typ)).toEqual(['hook', 'symbol', 'screen'])
    expect(lang.szenen[2].screens).toEqual(['a'])
  })

  it('Outro braucht Marke und Claim', () => {
    const r = editorPlan(base('Hook\nImmoMVP · immomvp.de'))
    expect(r.fehler.join()).toMatch(/Outro so schreiben/)
  })

  it('Symbol nach Schlagwort', () => {
    expect(symbolFuer('Nebenkosten in Euro')).toBe('euro')
    expect(symbolFuer('Frist verpasst')).toBe('kalender')
    expect(symbolFuer('Hallo Welt')).toBeNull()
  })
})

describe('Video-Editor: Stil im Zeitplan', () => {
  const d = (stil: object, erzaehler = false) => {
    const p = parseDrehbuch({ titel: 't', erzaehler, stil, szenen: [{ typ: 'aussage', text: 'Eins', sprecher: 'Eins.' }, { typ: 'aussage', text: 'Zwei', sprecher: 'Zwei.' }, { typ: 'aussage', text: 'Drei', sprecher: 'Drei.' }] })
    if (!p.ok) throw new Error(p.fehler.join())
    return p.drehbuch
  }
  it('Tempo setzt die Mindestdauer je Szene', () => {
    const z = buildZeitplan(d({ tempo: 4 }))
    expect(z.szenen[1].a - z.szenen[0].a).toBeGreaterThanOrEqual(4)
    const z2 = buildZeitplan(d({}))
    expect(z2.szenen[1].a - z2.szenen[0].a).toBeLessThan(4)
  })
  it('Untertitel auch ohne Erzähler, wenn eingeschaltet; aus, wenn ausgeschaltet', () => {
    expect(buildZeitplan(d({})).subs.length).toBe(0)
    expect(buildZeitplan(d({ untertitel: true })).subs.length).toBeGreaterThan(0)
    expect(buildZeitplan(d({ untertitel: false }, true)).subs.length).toBe(0)
  })
  it('parseStil übernimmt nur gültige Werte', () => {
    expect(parseStil({ motion: 'wild', tempo: 99, ringe: 'ja', darstellung: 'flach' })).toEqual({ tempo: 6, darstellung: 'flach' })
    expect(parseStil(null)).toBeUndefined()
  })
})

describe('Skripte-Ablage', () => {
  it('anlegen, ändern, listen, löschen', () => {
    const root = mkdtempSync(join(tmpdir(), 'skripte-'))
    const s = new VideoScripts(root)
    expect(s.save({ text: '  ' }, 'content')).toMatch(/leer/)
    const a = s.save({ titel: 'Partnerkonto', text: 'Hook\nZeile' }, 'content', 1000)
    if (typeof a === 'string') throw new Error(a)
    expect(a.von).toBe('content')
    const b = s.save({ text: 'Ohne Titel\nZwei' }, 'du', 2000)
    if (typeof b === 'string') throw new Error(b)
    expect(b.titel).toBe('Ohne Titel')
    expect(s.list().map((x) => x.id)).toEqual([b.id, a.id])
    const a2 = s.save({ id: a.id, titel: 'Neu', text: 'Hook\nZeile\nDrei' }, 'du', 3000)
    if (typeof a2 === 'string') throw new Error(a2)
    expect(a2).toMatchObject({ id: a.id, titel: 'Neu', von: 'content', erstellt: 1000, geaendert: 3000 })
    expect(s.save({ id: 'gibtsnicht1', text: 'x' }, 'du')).toMatch(/gibt es nicht/)
    expect(s.listText()).toMatch(/Neu \(Reel, 3 Zeilen, von content\)/)
    expect(s.remove(a.id)).toBe(true)
    expect(s.get(a.id)).toBeNull()
    expect(s.remove('../../etc')).toBe(false)
  })
})

describe('Instagram-Skills (mitgeliefert)', () => {
  it('liegen vollständig bei und werden mit Daten angelegt, vorhandene bleiben', () => {
    const res = join(__dirname, '..', 'resources', 'instagram')
    const names = readdirSync(res).sort()
    expect(names).toEqual(['ig-audit', 'ig-caption', 'ig-carousel', 'ig-comment', 'ig-dm', 'ig-human', 'ig-plan', 'ig-profile', 'ig-reel', 'ig-reply', 'ig-repurpose', 'ig-story', 'ig-viral'])
    for (const n of names) {
      const t = readFileSync(join(res, n, 'SKILL.md'), 'utf8').replace(/\r\n/g, '\n') // Windows-Checkout: CRLF
      expect(t).toMatch(new RegExp(`^---\\nname: ${n}\\ndescription: .+\\n---`))
      expect(t).toMatch(/BaxOS-Hinweis/)
      expect(t.split("~/.claude/instagram").length).toBe(2) // nur im BaxOS-Hinweis
      expect(existsSync(join(res, n, 'LICENSE'))).toBe(true)
    }
    const vault = mkdtempSync(join(tmpdir(), 'vault-'))
    const skills = new Skills(vault)
    // Ein vorhandener, vom Team geänderter Skill bleibt, bekommt aber fehlende Daten.
    skills.create('content', 'ig-reel', 'eigene Fassung', 'Eigener Text')
    mkdirSync(skills.folder('content', 'ig-reel'), { recursive: true })
    writeFileSync(join(skills.folder('content', 'ig-reel'), 'hooks.json'), '{"eigen":true}')
    const added = seedSkillFolders(res, { has: (slug) => skills.list('content').some((x) => x.slug === slug), create: (x) => void skills.create('content', x.name, x.description, x.body), folder: (slug) => skills.folder('content', slug) })
    expect(added).toHaveLength(12)
    expect(skills.body('content', 'ig-reel')).toBe('Eigener Text')
    expect(readFileSync(join(skills.folder('content', 'ig-reel'), 'hooks.json'), 'utf8')).toBe('{"eigen":true}')
    expect(existsSync(join(skills.folder('content', 'ig-reel'), 'hookscore.py'))).toBe(true)
    expect(existsSync(join(skills.folder('content', 'ig-human'), 'slop.json'))).toBe(true)
    expect(skills.list('content').find((x) => x.slug === 'ig-caption')?.description).toMatch(/Caption/)
    // Zweiter Lauf legt nichts doppelt an.
    expect(seedSkillFolders(res, { has: (slug) => skills.list('content').some((x) => x.slug === slug), create: () => undefined, folder: (slug) => skills.folder('content', slug) })).toEqual([])
  })
})
