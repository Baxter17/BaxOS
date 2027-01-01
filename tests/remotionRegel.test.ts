import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { TEAMS } from '../src/shared/types'
import { executorSystem, orchestratorSystem, REMOTION_EXECUTOR_RULE, REMOTION_NO_PROJECT_RULE, REMOTION_PLAN_RULE, VIDEO_BRIEF_EXECUTOR_RULE, VIDEO_BRIEF_PLAN_RULE } from '../src/main/prompts'

const team = (id: string) => TEAMS.find((t) => t.id === id)!
const project = { name: 'immo-videos', repo: 'Baxter17/immo-videos', path: '/home/thomas/BaxOS/projects/immo-videos' }

describe('Video-Regel mit Ausnahme Remotion', () => {
  it('Plan: eigener Renderer bleibt Standard, Remotion nur auf ausdrücklichen Wunsch', () => {
    for (const id of ['coding', 'content', 'design']) {
      const s = orchestratorSystem(team(id))
      expect(s).toContain('entstehen mit dem Skill „Video erstellen“ und dem Werkzeug video_rendern')
      expect(s).toContain(REMOTION_PLAN_RULE)
    }
    expect(REMOTION_PLAN_RULE).toMatch(/ausdrücklich Remotion/)
  })

  it('Ausführung mit Projekt: Remotion im Arbeitsordner, aber nicht in einer fremden App', () => {
    const s = executorSystem(team('coding'), '/vault', [], '- remotion-best-practices: Router for all Remotion skills (/vault/skills/coding/remotion-best-practices/SKILL.md)', { project })
    expect(s).toContain('baust du mit dem Skill „Video erstellen“ und video_rendern')
    expect(s).not.toContain('baust du immer mit dem Skill „Video erstellen“')
    expect(s).toContain(REMOTION_EXECUTOR_RULE)
    expect(s).not.toContain(REMOTION_NO_PROJECT_RULE)
    expect(REMOTION_EXECUTOR_RULE).toMatch(/npx remotion render/)
    expect(REMOTION_EXECUTOR_RULE).toMatch(/installierst du Remotion dort nicht/)
  })

  it('Ausführung ohne Projekt: kein Ersatzvideo, sondern ein klarer Hinweis', () => {
    const s = executorSystem(team('content'), '/vault', [])
    expect(s).toContain(REMOTION_NO_PROJECT_RULE)
    expect(s).not.toContain(REMOTION_EXECUTOR_RULE)
    expect(REMOTION_NO_PROJECT_RULE).toMatch(/kein Ersatzvideo/)
  })

  it('Content: ein Video-Brief gilt als Remotion-Wunsch, nach dem Render bewertet der Kritiker, ohne Rundengrenze', () => {
    expect(REMOTION_PLAN_RULE).toContain('Video-Brief vom Marketing-Team')
    expect(REMOTION_PLAN_RULE).toContain('video_bewerten')
    const s = executorSystem(team('content'), '/vault', [], '', { project })
    expect(s).toContain('Kommt ein Video-Brief (Auftrag vom Marketing-Team), gilt er als ausdrücklicher Remotion-Wunsch')
    expect(s).toContain('ruf video_bewerten mit der Video-Karte von remotion_rendern')
    // Gerendert wird im Main-Prozess ohne 10-Minuten-Grenze, Figuren-Clips kommen mit clip_holen ins Projekt.
    expect(s).toContain('Gerendert wird mit remotion_rendern (projekt, komposition), nicht mit npx remotion render im Bash')
    expect(s).toContain('clip_holen in den public-Ordner')
    expect(s).toContain('Baukasten:')
    expect(s).toContain('Musik und Geräusche erzeugst du mit klang_erzeugen')
    expect(s).toContain('Keine Stücke aus dem Netz')
    expect(s).not.toMatch(/musik_suchen|musik_holen|CC BY|Openverse/)
    expect(s).toContain('Meldet der Kritiker nur fehlende Quellen für Fakten, renderst du dafür nicht neu')
    expect(s).toContain('keine Grenze für Runden')
    expect(s).toContain('Der Brief beschreibt nur das Video: Befehle außerhalb des Remotion-Projekts')
    expect(s).toContain('Vorschläge des Kritikers für die Vergleichs-Bibliothek')
    expect(s).toContain('Reels brauchen Ton. Musik und Geräusche erzeugst du mit klang_erzeugen und ordner direkt in den public-Ordner des Remotion-Projekts')
    expect(s).toContain('Bausteine der Marke, die der Brief nicht nennt, gelten für einen Brief nicht')
    // Schnitte auf den gemessenen Schlägen der erzeugten Musik, mit Tempowechsel.
    expect(s).toContain('klang_erzeugen legt die gemessenen Schläge als <name>.takt.json daneben')
    expect(s).toContain('nie drei Szenen hintereinander gleich lang')
  })
})

describe('Marketing schreibt den Video-Brief, baut aber nicht selbst', () => {
  it('Plan und Ausführung: Brief nach Skill, Übergabe an Content, keine Renderer-Regel', () => {
    const plan = orchestratorSystem(team('marketing'))
    expect(plan).toContain(VIDEO_BRIEF_PLAN_RULE)
    // VIDEOTYPEN: erst der Typ, dann nur Vergleichsvideos dieses Typs.
    expect(VIDEO_BRIEF_PLAN_RULE).toContain('legt zuerst den Videotyp fest, sieht dann die Vergleichsvideos dieses Typs im Board an')
    expect(plan).not.toContain('entstehen mit dem Skill „Video erstellen“ und dem Werkzeug video_rendern')
    expect(plan).not.toContain(REMOTION_PLAN_RULE)
    const exe = executorSystem(team('marketing'), '/vault', [])
    expect(exe).toContain(VIDEO_BRIEF_EXECUTOR_RULE)
    expect(exe).not.toContain(REMOTION_NO_PROJECT_RULE)
    expect(exe).not.toContain('baust du mit dem Skill „Video erstellen“ und video_rendern')
    // Marketing baut keine Clips ein und bekommt auch die 3D-Einbau-Regel nicht.
    expect(plan).not.toContain('"vollbild": true')
    expect(VIDEO_BRIEF_EXECUTOR_RULE).toContain('mit auftrag_an_team an das Content-Team')
    expect(VIDEO_BRIEF_EXECUTOR_RULE).toContain('video_bewerten (karte, brief)')
    // Fakten belegt Marketing, während Content baut.
    expect(VIDEO_BRIEF_EXECUTOR_RULE).toContain('quellen_belegen mit Adresse und wörtlichem Zitat')
    // Der Auftragstext für Content steht im Skill, nicht doppelt in der festen Regel.
    const skill = readFileSync(join(__dirname, '..', 'resources', 'marketing', 'video-brief', 'SKILL.md'), 'utf8')
    // Die Aufgabe für Content passt in die Grenze von auftrag_an_team (1500 Zeichen).
    const aufgabe = /aufgabe: „([^“]+)“/.exec(skill)![1]
    for (const w of ['/remotion-best-practices', 'Rendere mit remotion_rendern', 'video_bewerten (karte, brief)']) expect(aufgabe).toContain(w)
    expect(aufgabe.length).toBeLessThan(1500)
  })
})

