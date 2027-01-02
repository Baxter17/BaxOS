import { describe, expect, it } from 'vitest'
import type { ChatMessage, Schritt, Task } from '../src/shared/types'
import { arbeitsDauer, einsetzen, falten, istAnsage, leiserSchritt, schrittZeilen, teilFeld, werkzeugSchritt } from '../src/shared/schritte'
import { ArbeitsZeilen } from '../src/main/arbeit'
import { werkzeugHinweis } from '../src/shared/zwischenfrage'

const at = (min: number): string => `2026-01-02T15:${String(min).padStart(2, '0')}:00.000Z`
const note = (text: string, min = 0, extra: Partial<ChatMessage> = {}): ChatMessage => ({ id: `n${min}-${text.length}`, role: 'note', who: 'Master', text, at: at(min), ...extra })
const s = (art: Schritt['art'], was: string, min = 0): Schritt => ({ art, was, at: at(min) })

describe('Schritte in normaler Sprache', () => {
  it('Dateien, Suche, Dienste', () => {
    expect(werkzeugSchritt('Read', 'client/Hud.luau')).toEqual({ art: 'lesen', was: 'Hud.luau', jetzt: 'Liest Hud.luau' })
    expect(werkzeugSchritt('Edit', 'client\\Effekte.luau')).toMatchObject({ art: 'aendern', was: 'Effekte.luau' })
    expect(werkzeugSchritt('Read', 'ui-regeln/SKILL.md')?.was).toBe('Anleitung „ui-regeln“ gelesen')
    expect(werkzeugSchritt('mcp__Roblox_Studio__search_assets', 'ruhiger Ton')).toMatchObject({ was: 'In Roblox Studio nach „ruhiger Ton“ gesucht', jetzt: 'Sucht in Roblox Studio nach „ruhiger Ton“' })
    expect(werkzeugSchritt('mcp__baxos__video_rendern')?.jetzt).toBe('Rendert das Video')
    expect(werkzeugSchritt('ToolSearch', 'x')).toBeNull()
    expect(werkzeugSchritt('mcp__baxos__ask_approval')).toBeNull()
  })
  it('Befehle ohne Technik, und Texte in Anführungszeichen entscheiden nichts', () => {
    const b = (c: string): string | undefined => werkzeugSchritt('Bash', c)?.was
    expect(b('npx vitest run tests/erfolge.test.ts tests/hud.test.ts')).toBe('Tests gestartet: erfolge, hud')
    expect(b('cd "C:/Spiel" && lune run tests/regeln.luau')).toBe('Tests gestartet: regeln')
    expect(b('git commit -m "Tests und Build repariert"')).toBe('Stand gesichert')
    expect(b('git add -A')).toBeUndefined()
    expect(b('git diff --stat')).toBe('Änderungen angesehen')
    expect(b('grep -rn "deploy" src')).toBe('Im Projekt nachgesehen')
    expect(b('npx tsc --noEmit')).toBe('Code geprüft')
    expect(b('rojo build -o spiel.rbxl')).toBe('Projekt gebaut')
    expect(b('firebase deploy --only hosting')).toBe('Online gestellt')
    expect(b('blubb --los')).toBe('Befehl ausgeführt: blubb --los')
  })
  it('fasst Gleiches zusammen, Freigaben stehen in einer Zeile am Ende', () => {
    const z = schrittZeilen([s('lesen', 'Hud.luau'), s('sonst', 'Töne gesucht', 1), s('frei', 'a', 1), s('sonst', 'Töne gesucht', 1), s('sonst', 'Töne gesucht', 2), s('aendern', 'A.luau', 3), s('aendern', 'B.luau', 3), s('aendern', 'A.luau', 4), s('frei', 'b', 4), s('pruefen', 'Ergebnis geprüft', 5), s('pruefen', 'Ergebnis geprüft', 6)])
    expect(z.map((x) => x.text)).toEqual(['Hud.luau gelesen', '3 Mal Töne gesucht', 'A.luau und B.luau geändert', 'Ergebnis geprüft', '2 Schritte automatisch geprüft und freigegeben'])
    expect(schrittZeilen(['a', 'b', 'c', 'd', 'e'].map((x) => s('lesen', x)))[0].text).toBe('5 Dateien gelesen')
  })
  it('Dauer', () => {
    expect([9_000, 60_000, 7 * 60_000 + 5, 65 * 60_000, 120 * 60_000].map(arbeitsDauer)).toEqual(['9 Sek', '1 Min', '7 Min', '1 Std 5 Min', '2 Std'])
  })
  it('Skill zeigt seinen Namen', () => expect(werkzeugHinweis('Skill', { skill: 'ig-reel' })).toBe('ig-reel'))
})

describe('Ansage oder Nachricht', () => {
  it('Routine ist eine Ansage', () => {
    for (const t of ['Ich sehe mir jetzt die Datei an.', 'Jetzt lasse ich die Tests laufen.', 'Gut, jetzt passe ich den Ton an:', 'Let me check the file.', 'Tests laufen lassen:']) expect(istAnsage(t), t).toBe(true)
  })
  it('Antworten, Erkenntnisse und Planänderungen sind Nachrichten', () => {
    for (const t of ['**Zum Menü:** Das öffnest du mit Tab.', 'Jetzt klar: Der laute Ton kommt aus Effekte.luau.', 'Ich ändere den Plan. Der Ton fehlt im Katalog, ich nehme einen eigenen.', 'Ich lese gerade nach.\n\nDas Menü öffnet mit Tab.', 'Soll das Banner ganz weg?', 'Der Ton ist zu laut, weil er doppelt abgespielt wird.']) expect(istAnsage(t), t).toBe(false)
  })
})

describe('Was in den Chat gehört', () => {
  it('Freigaben und Technik gehen in die Schritte', () => {
    for (const t of ['Automatisch geprüft und freigegeben: npx vitest run (harmlos)', 'Automatisch freigegeben: npm test', 'Mit der Anfrage freigegeben: x', 'Intern, ohne Freigabe: ls', 'Plan steht (Stufe M, Modell x). Geprüft wird:\n• A', 'Arbeits-Branch baxos/x im Projekt Spiel.', 'Weiter auf baxos/x im Projektordner.', 'Arbeits-Branch baxos/x im Projektordner, vom Stand von main. Folgende Nachrichten in diesem Chat arbeiten darauf weiter.']) expect(leiserSchritt(t)?.was, t).toBeTruthy()
    expect(leiserSchritt('Fertig.')?.was).toBe('')
    expect(leiserSchritt('Nachbesserung nötig:\n• Ton zu laut\n• Banner noch da')?.was).toBe('Nachgebessert: Ton zu laut (und 1 mehr)')
  })
  it('Was Thomas wissen oder entscheiden muss, bleibt stehen', () => {
    for (const t of ['Arbeits-Branch baxos/x im Projektordner, vom Stand von main. Folgende Nachrichten in diesem Chat arbeiten darauf weiter. GitHub war nicht erreichbar.', 'Fertig. Die Freigabe liegt bei dir: im Master unter „Ergebnis prüfen“.', 'Prüfung bestanden. Die Freigabe liegt bei dir: im Master unter „Ergebnis prüfen“.', 'Zwei Nachbesserungen haben nicht gereicht. Die Aufgabe wartet auf deine Entscheidung.', 'Nicht ausgeliefert: Konflikt', 'Fertig, aber unter der Mindestnote.', 'In der Warteschlange, startet nach der laufenden Aufgabe dieses Chats.', '1 Änderung ist nicht committet geblieben. Zusammenführen geht erst, wenn sie committet oder verworfen ist.']) expect(leiserSchritt(t), t).toBeNull()
  })
  it('alte Chats: Protokollzeilen klappen zu einer Zeile zusammen', () => {
    const m: ChatMessage[] = [
      { id: 'u', role: 'user', text: 'Mach', at: at(0) },
      note('Plan steht (Stufe M, Modell x). Geprüft wird:\n• A', 1),
      note('Automatisch geprüft und freigegeben: npx vitest run tests/a.test.ts (Tests)', 2),
      note('Automatisch geprüft und freigegeben: Roblox_Studio → execute_luau ausführen. {}', 8),
      { id: 'a', role: 'assistant', text: 'Ergebnis', at: at(9) },
      note('Fertig.', 9)
    ]
    const f = falten(m)
    expect(f.map((x) => x.arbeit ? 'arbeit' : x.id)).toEqual(['u', 'arbeit', 'a'])
    expect(f[1].arbeit).toMatchObject({ fertig: true, von: at(1), bis: at(8), anzahl: 3 })
    expect(f[1].arbeit!.schritte.map((x) => x.was)).toEqual(['Plan gemacht', 'Tests gestartet: a', 'In Roblox Studio gearbeitet'])
    expect(falten([note('Meldung mit Bild', 1, { who: 'Kritik', images: [{ asset: 'x', label: 'y' }] })])[0].arbeit).toBeUndefined()
  })
})

describe('Arbeitszeile im Chat', () => {
  const task = (patch: Partial<Task> = {}): Task => ({ id: 't', team: 'roblox', chatId: 'c', text: 'x', status: 'ausfuehrung', attempts: 1, tokens: 0, budget: 1, createdAt: at(0), ...patch })
  const aufbau = () => {
    let list: ChatMessage[] = []
    let min = 0
    const z = new ArbeitsZeilen((_c, m) => (list = einsetzen(list, m)), () => at(min))
    return { z, get list() { return list }, push: (m: ChatMessage) => (list = einsetzen(list, m)), zeit: (m: number) => (min = m) }
  }
  it('steht unten, solange gearbeitet wird, und über dem Ergebnis, wenn sie fertig ist', () => {
    const h = aufbau()
    h.z.stand(task())
    h.zeit(1)
    expect(h.z.schritt(task(), werkzeugSchritt('Read', 'Hud.luau')!)).toBe(true)
    h.push({ id: 'z', role: 'assistant', text: 'Zum Menü: Tab.', at: at(1), zwischen: true })
    expect(h.list.map((m) => m.arbeit ? 'arbeit' : m.id)).toEqual(['z', 'arbeit'])
    h.z.schritt(task(), { art: 'frei', was: 'npm test' })
    expect(h.list[1].arbeit).toMatchObject({ anzahl: 1, jetzt: 'Liest Hud.luau', von: at(0) })
    h.zeit(7)
    h.z.stand(task({ status: 'freigegeben' }))
    h.push({ id: 'e', role: 'assistant', text: 'Fertig', at: at(7) })
    expect(h.list.map((m) => m.arbeit ? 'arbeit' : m.id)).toEqual(['z', 'arbeit', 'e'])
    expect(h.list[1].arbeit).toMatchObject({ fertig: true, bis: at(7) })
    expect(h.list[1].arbeit!.jetzt).toBeUndefined()
    expect(h.z.schritt(task({ status: 'freigegeben' }), werkzeugSchritt('Read', 'x')!)).toBe(false)
  })
  it('eine Freigabe unterbricht die Zeile nicht, Anhalten schon', () => {
    const h = aufbau()
    h.z.schritt(task(), werkzeugSchritt('Read', 'a')!)
    h.z.stand(task({ status: 'wartet', paused: { reason: 'x', since: at(0) } }))
    h.z.schritt(task(), werkzeugSchritt('Read', 'b')!)
    expect(h.list).toHaveLength(1)
    h.z.stand(task({ status: 'angehalten' }))
    h.z.schritt(task(), werkzeugSchritt('Read', 'c')!)
    expect(h.list.map((m) => m.arbeit!.fertig ?? false)).toEqual([true, false])
  })
  it('jede Prüfung zählt einmal', () => {
    const h = aufbau()
    const p = task({ status: 'pruefung', agents: [{ role: 'pruefung', model: 'x', state: 'arbeitet', runs: 0, costUsd: 0, seit: at(1) }] })
    h.z.stand(p)
    h.z.stand(p)
    expect(h.list[0].arbeit).toMatchObject({ anzahl: 1, jetzt: 'Prüft das Ergebnis' })
  })
  it('ein Fehlschlag steht nicht als erledigt da', () => {
    const h = aufbau()
    h.z.schritt(task(), { ...werkzeugSchritt('Bash', 'git push')!, id: 'a' })
    h.z.schritt(task(), { ...werkzeugSchritt('Edit', 'A.luau')!, id: 'b' })
    h.z.fehler(task(), 'a')
    h.z.fehler(task(), 'gibt-es-nicht')
    expect(schrittZeilen(h.list[0].arbeit!.schritte).map((x) => x.text)).toEqual(['Stand hochgeladen (hat nicht geklappt)', 'A.luau geändert'])
  })
  it('ohne Schritte keine Zeile', () => {
    const h = aufbau()
    h.z.stand(task())
    h.z.stand(task({ status: 'freigegeben' }))
    expect(h.list).toEqual([])
  })
})

describe('Antwort erscheint, während der Plan noch entsteht', () => {
  it('liest das angefangene Feld', () => {
    const json = JSON.stringify({ rueckfrage: null, antwort: 'Alles klar:\n1. „Ton“ wird "leiser" ä', art: 'aufgabe' })
    let vorher = ''
    for (let i = 0; i <= json.length; i++) {
      const t = teilFeld(json.slice(0, i), 'antwort')
      expect(t.startsWith(vorher)).toBe(true)
      vorher = t
    }
    expect(vorher).toBe('Alles klar:\n1. „Ton“ wird "leiser" ä')
    expect(teilFeld('{"antwort": null, "art": "aufgabe"', 'antwort')).toBe('')
    expect(teilFeld('{"antwort": "a\\u00', 'antwort')).toBe('a')
  })
})
