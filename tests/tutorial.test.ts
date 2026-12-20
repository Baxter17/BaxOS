import { mkdtempSync, readdirSync, readFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import { readSeedSkills, seedSkillFolders } from '../src/main/baxosTeam'
import { Skills } from '../src/main/skills'
import { FORMAT_GRENZEN, kapitelTexte, pruefungText, voraussetzungenPruefen, voraussetzungsEingabe, ZEICHEN_JE_DATEI, type VoraussetzungsDeps } from '../src/main/voraussetzungen'
import { ERZAEHLER_REGEL, erzaehlerMaengel } from '../src/shared/erzaehler'
import { TEAMS } from '../src/shared/types'
import { executorSystem, orchestratorSystem, TUTORIAL_BAU_RULE, TUTORIAL_CONTENT_PLAN_RULE, TUTORIAL_EXECUTOR_RULE, TUTORIAL_PLAN_RULE, VIDEO_BRIEF_EXECUTOR_RULE, REMOTION_EXECUTOR_RULE } from '../src/main/prompts'

/** TUTORIAL: längere Videos für YouTube (Anleitung für Nutzer von ImmoMVP), neben den Reels. */
const GEORGE = 'JBFqnCBsd6RMkjVDRZzb'
const dir = join(__dirname, '..', 'resources', 'marketing')
const team = (id: string) => TEAMS.find((t) => t.id === id)!
const project = { name: 'immo-videos', repo: 'Baxter17/immo-videos', path: '/home/thomas/BaxOS/projects/immo-videos' }

type Antwort = { ok: boolean; status: number; body: unknown }
const fetchVon = (r: Record<string, Antwort>): VoraussetzungsDeps['fetch'] => async (url) => {
  const a = Object.entries(r).find(([k]) => url.endsWith(k))?.[1] ?? { ok: false, status: 404, body: {} }
  return { ok: a.ok, status: a.status, json: async () => a.body, text: async () => JSON.stringify(a.body) }
}
const deps = (rest = 100000): VoraussetzungsDeps => ({
  key: 'k',
  standardStimme: GEORGE,
  ffmpeg: true,
  fetch: fetchVon({ '/v1/voices': { ok: true, status: 200, body: { voices: [{ voice_id: GEORGE, name: 'George', labels: {} }] } }, '/v1/user/subscription': { ok: true, status: 200, body: { character_count: 100000 - rest, character_limit: 100000 } } })
})

/** Ein Kapitel aus verschiedenen, erzählenden Sätzen (keine Liste, keine Bildbeschreibung). */
const SAETZE = [
  'Die Nebenkosten legst du einmal im Jahr auf deine Mieter um.',
  'Dafür brauchst du die Belege des Jahres und die Zählerstände.',
  'Wer das sauber macht, bekommt keine Rückfragen und keine Nachzahlung zu spät.',
  'Tipp oben rechts auf Plus, damit eine neue Abrechnung entsteht.',
  'Jeder Beleg landet in seiner Kategorie, und die Umlage rechnet ImmoMVP selbst.',
  'Prüf am Ende die Summe, bevor du das PDF an deine Mieter schickst.'
]
const kapitel = (n: number): string => Array.from({ length: n }, (_, i) => SAETZE[i % SAETZE.length]).join(' ')

describe('Skill „Tutorial-Brief“ fürs Marketing-Team', () => {
  it('liegt mit Vorlage bei und nennt Hook, Kapitel und YouTube-Metadaten mit Kapitelmarken ab 00:00', () => {
    const [s] = readSeedSkills(join(dir, 'tutorial-brief'), 'SKILL.md')
    expect(s).toMatchObject({ name: 'Tutorial-Brief', slug: 'tutorial-brief' })
    expect(s.description).toContain('YouTube-Tutorial')
    for (const w of [
      'kann die Aufgabe danach selbst',
      '16:9, 1920 × 1080, 30 fps',
      '2 bis 8 min, Standard 3 bis 5 min',
      '| Hook | höchstens 10 s |',
      '**Jedes Kapitel hat:**',
      'Bauchbinde',
      'Klick- oder Tipp-Marker',
      'canvas_als_bild',
      'figma_holen',
      'clip_holen',
      'voraussetzungen_pruefen` mit format `tutorial`',
      'unter 2.500 Zeichen',
      '## 6. YouTube-Metadaten (Pflicht)',
      'höchstens 70 Zeichen, das Suchwort zuerst',
      'Die erste Marke ist immer `00:00`, es gibt mindestens 3 Marken, und jedes Kapitel dauert mindestens 10 s',
      '5 bis 15',
      'höchstens 4 Wörter',
      '**FAKTEN:**',
      'quellen_belegen',
      'RUHIGES FORMAT',
      'remotion_rendern',
      'video_bewerten',
      '../video-brief/marke-immomvp.md',
      'Keine Caption mit `studio_caption`'
    ])
      expect(s.body).toContain(w)
    // Die Reel-Grenzen gelten nicht, der Reel-Skill bleibt für Reels.
    expect(s.body).toContain('gelten für Tutorials nicht')
    const vorlage = readFileSync(join(dir, 'tutorial-brief', 'vorlage.md'), 'utf8')
    for (const w of ['/remotion-best-practices', 'TUTORIAL (YOUTUBE)', 'RUHIGES FORMAT', 'VORAUSSETZUNGEN', 'K0 · Hook · 0–<höchstens 10> s', 'KAPITEL', 'ERZÄHLER', 'YOUTUBE', '00:00 <Hook und Einleitung>', 'Tags: <5 bis 15', 'Thumbnail-Idee', 'FAKTEN', 'studio_szenen', 'kapitel-01', '1920 × 1080'])
      expect(vorlage).toContain(w)
  })

  it('die Aufgabe für Content passt in die Grenze von auftrag_an_team und nennt den Erzähler', () => {
    const [s] = readSeedSkills(join(dir, 'tutorial-brief'), 'SKILL.md')
    const aufgabe = /aufgabe: „([^“]+)“/.exec(s.body)![1]
    expect(aufgabe.length).toBeLessThan(1500)
    expect(aufgabe).toMatch(/Erzähler/)
    expect(aufgabe).toContain('16:9')
  })

  it('wird beim Start neben dem Video-Brief ins Marketing-Team eingespielt', () => {
    const vault = mkdtempSync(join(tmpdir(), 'seed-tutorial-'))
    const skills = new Skills(vault)
    const added = seedSkillFolders(dir, {
      has: (slug) => skills.list('marketing').some((x) => x.slug === slug),
      create: (x) => void skills.create('marketing', x.name, x.description, x.body),
      folder: (slug) => skills.folder('marketing', slug)
    })
    expect(added).toEqual(['Tutorial-Brief', 'Video-Brief'])
    expect(readdirSync(join(vault, 'skills', 'marketing', 'tutorial-brief')).sort()).toEqual(['CHANGELOG.md', 'SKILL.md', 'versions', 'vorlage.md'])
    expect(skills.indexText('marketing')).toContain('Tutorial-Brief: Drehbuch für ein YouTube-Tutorial')
    // Der Verweis auf die Markenregeln führt in den Ordner des Video-Briefs.
    expect(readdirSync(join(vault, 'skills', 'marketing', 'tutorial-brief', '..', 'video-brief'))).toContain('marke-immomvp.md')
  })
})

describe('Regeln für Tutorials', () => {
  it('Marketing: Tutorial-Brief statt Reel-Rezept, Reel-Regeln bleiben', () => {
    const plan = orchestratorSystem(team('marketing'))
    expect(plan).toContain(TUTORIAL_PLAN_RULE)
    expect(TUTORIAL_PLAN_RULE).toContain('Skill „Tutorial-Brief“ statt nach dem Reel-Rezept')
    expect(TUTORIAL_PLAN_RULE).toMatch(/„längeres Video“/)
    expect(TUTORIAL_PLAN_RULE).toContain('gelten dafür nicht')
    const exe = executorSystem(team('marketing'), '/vault', [])
    expect(exe).toContain(VIDEO_BRIEF_EXECUTOR_RULE)
    expect(exe).toContain(TUTORIAL_EXECUTOR_RULE)
    expect(TUTORIAL_EXECUTOR_RULE).toContain('voraussetzungen_pruefen mit format tutorial')
    expect(TUTORIAL_EXECUTOR_RULE).toContain('Kapitelmarken ab 00:00')
    expect(TUTORIAL_EXECUTOR_RULE).toContain('Eine Caption mit studio_caption schreibst du für ein Tutorial nicht')
    const aufgabe = /aufgabe „([^“]+)“/.exec(TUTORIAL_EXECUTOR_RULE)![1]
    expect(aufgabe.length).toBeLessThan(1500)
    // Content bekommt die Marketing-Regeln nicht.
    expect(orchestratorSystem(team('content'))).not.toContain(TUTORIAL_PLAN_RULE)
  })

  it('Content: 16:9 im selben Projekt, je Kapitel eine Sprechdatei, Szenen je Kapitel, lange Renders', () => {
    expect(orchestratorSystem(team('content'))).toContain(TUTORIAL_CONTENT_PLAN_RULE)
    const s = executorSystem(team('content'), '/vault', [], '', { project })
    expect(s).toContain(TUTORIAL_BAU_RULE)
    expect(s).toContain(REMOTION_EXECUTOR_RULE)
    for (const w of ['16:9 (1920 × 1080, 30 fps)', 'src/bausteine', 'je Kapitel eine Datei mit sprache_erzeugen und ordner', 'derselben Stimme', 'titel = Kapitel-Titel', 'unter stimme jede Datei mit ab', 'remotion_rendern (lange Renders bis 3 Stunden', 'video_bewerten mit karte und brief', '00:00 Titel'])
      expect(TUTORIAL_BAU_RULE).toContain(w)
    // Ohne Projekt keine Bau-Regel, andere Teams bekommen sie nicht.
    expect(executorSystem(team('content'), '/vault', [])).not.toContain(TUTORIAL_BAU_RULE)
    expect(executorSystem(team('coding'), '/vault', [], '', { project })).not.toContain(TUTORIAL_BAU_RULE)
  })
})

describe('Voraussetzungen für ein Tutorial', () => {
  const tutorialText = [kapitel(10), kapitel(14), kapitel(14), kapitel(14), kapitel(12), kapitel(8)].join('\n\n')

  it('ein Tutorial mit 3.000 bis 6.000 Zeichen gilt nicht als zu lang', async () => {
    expect(tutorialText.length).toBeGreaterThan(4000)
    expect(tutorialText.length).toBeLessThan(6500)
    const e = voraussetzungsEingabe({ stimme: GEORGE, sprechtext: tutorialText, dauer: 300, format: 'tutorial' })
    expect(e).toMatchObject({ format: 'tutorial', weg: 'remotion', dauer: 300 })
    expect(e.sprechtext).toBe(tutorialText)
    const p = await voraussetzungenPruefen(e, deps())
    const by = Object.fromEntries(p.punkte.map((x) => [x.punkt, x]))
    expect(by['Sprechlänge'].ok).toBe(true)
    expect(by['Tutorial-Länge']).toMatchObject({ ok: true })
    expect(by.Kapitel).toMatchObject({ ok: true })
    expect(by.Kapitel.text).toContain('6 Kapitel')
    expect(by['Render-Weg'].text).toContain('je Kapitel eine Datei')
    expect(by['Erzählweise']).toMatchObject({ ok: true })
    expect(by.Guthaben).toMatchObject({ ok: true })
    expect(p.ok).toBe(true)
    expect(pruefungText(p)).toMatch(/^VORAUSSETZUNGEN \(von BaxOS geprüft, .*, Tutorial\): alles da\./)
  })

  it('als Reel gekürzt und mit Reel-Platz zu lang, als Tutorial nicht', () => {
    const lang = 'a '.repeat(4000)
    expect(voraussetzungsEingabe({ sprechtext: lang }).sprechtext).toHaveLength(FORMAT_GRENZEN.reel.zeichen)
    expect(voraussetzungsEingabe({ sprechtext: lang, format: 'tutorial' }).sprechtext).toHaveLength(8000)
    expect(voraussetzungsEingabe({ dauer: 800 }).dauer).toBe(600)
    expect(voraussetzungsEingabe({ dauer: 800, format: 'tutorial' }).dauer).toBe(800)
    // Ohne Format bleibt alles wie bisher.
    expect(voraussetzungsEingabe({ weg: 'remotion' })).toEqual({ weg: 'remotion', format: 'reel' })
    expect(voraussetzungsEingabe({})).toEqual({ weg: 'video_rendern', format: 'reel' })
  })

  it('zu langes Kapitel, über 8 Minuten oder video_rendern sind Hindernisse', async () => {
    const riesig = kapitel(60)
    expect(riesig.length).toBeGreaterThan(ZEICHEN_JE_DATEI)
    const p = await voraussetzungenPruefen({ stimme: GEORGE, sprechtext: [kapitel(6), riesig, kapitel(6)].join('\n\n'), format: 'tutorial', weg: 'video_rendern' }, deps())
    const by = Object.fromEntries(p.punkte.map((x) => [x.punkt, x]))
    expect(by.Kapitel).toMatchObject({ ok: false })
    expect(by.Kapitel.text).toContain('Kapitel 2 hat')
    expect(by['Render-Weg']).toMatchObject({ ok: false })
    expect(p.ok).toBe(false)
    const zuLang = Array.from({ length: 12 }, () => kapitel(24)).join('\n\n')
    const q = await voraussetzungenPruefen({ stimme: GEORGE, sprechtext: zuLang, format: 'tutorial' }, deps(1000000))
    expect(q.punkte.find((x) => x.punkt === 'Tutorial-Länge')).toMatchObject({ ok: false })
  })

  it('Guthaben: Tutorial rechnet mit Nachbesserung je Kapitel (doppelt), Reel bleibt dreifach', async () => {
    const t = await voraussetzungenPruefen({ stimme: GEORGE, sprechtext: tutorialText, format: 'tutorial' }, deps(tutorialText.length * 2 + 10))
    expect(t.punkte.find((x) => x.punkt === 'Guthaben')).toMatchObject({ ok: true })
    const r = await voraussetzungenPruefen({ stimme: GEORGE, sprechtext: tutorialText }, deps(tutorialText.length * 2 + 10))
    expect(r.punkte.find((x) => x.punkt === 'Guthaben')?.text).toContain('zwei Nachbesserungen')
    // Reel-Prüfung unverändert: keine Tutorial-Punkte, kein Format im Ergebnis.
    expect(r.punkte.map((x) => x.punkt)).toEqual(['Schlüssel', 'Stimme', 'Guthaben', 'Render-Weg', 'Sprechlänge', 'Erzählweise'])
    expect(r.format).toBeUndefined()
  })

  it('Kapitel trennt eine Leerzeile', () => {
    expect(kapitelTexte('Eins.\n\nZwei.\r\n\r\nDrei.\n  \nVier.\nnoch vier.')).toEqual(['Eins.', 'Zwei.', 'Drei.', 'Vier.\nnoch vier.'])
  })
})

describe('Erzähler im Tutorial', () => {
  it('„Als Nächstes“ ist im Tutorial erlaubt, im Reel weiter ein Hinweis; Abzählen bleibt ein Mangel', () => {
    const t = 'Als Nächstes trägst du die Zählerstände ein. Dann stimmt die Umlage.'
    expect(erzaehlerMaengel(t).join(' ')).toMatch(/Aufzählung/)
    expect(erzaehlerMaengel(t, '', 'Kapitel 2', 'tutorial')).toEqual([])
    expect(erzaehlerMaengel('Schritt 2: die Zählerstände.', '', 'Kapitel 2', 'tutorial').join(' ')).toMatch(/Aufzählung/)
    expect(erzaehlerMaengel('Jetzt zoomt das Bild auf den Knopf.', '', 'Kapitel 2', 'tutorial').join(' ')).toMatch(/beschreibt die Animation/)
    expect(erzaehlerMaengel('Tipp oben rechts auf Plus, dann legst du die Abrechnung an.', '', 'Kapitel 1', 'tutorial')).toEqual([])
  })

  it('die Regel nennt das Tutorial: je Kapitel eine Datei', () => {
    expect(ERZAEHLER_REGEL).toContain('Im Tutorial (YouTube, 16:9) spricht er je Kapitel am Stück und eine Datei je Kapitel')
  })

  it('ein Kapitel passt in einen Aufruf von sprache_erzeugen', () => {
    expect(ZEICHEN_JE_DATEI).toBe(2500)
    const schema = readFileSync(join(__dirname, '..', 'src', 'main', 'agentWorker.ts'), 'utf8')
    expect(schema).toContain("tool('sprache_erzeugen'")
    expect(schema).toMatch(/text: z\.string\(\)\.max\(2500\)/)
    expect(schema).toContain("format: z.enum(['reel', 'tutorial'])")
    expect(schema).toContain('sprechtext: z.string().max(12000)')
  })
})
