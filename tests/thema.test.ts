import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ERZAEHLER_REGEL, erzaehlerMaengel } from '../src/shared/erzaehler'
import { bewertungPrompt } from '../src/shared/videoBewertung'
import { RUECKSCHAU_ERSETZT, RUECKSCHAU_MERKSAETZE } from '../src/main/merksaetze'

/** 0.86: Der Erzähler erklärt das Thema statt die Animation zu beschreiben (Reel Warmmiete/Kaltmiete, Türchen 15). */
describe('Erzähler erklärt das Thema', () => {
  it('die Regel verbietet Themenwörter nicht mehr und verlangt eine Kernaussage', () => {
    expect(ERZAEHLER_REGEL).not.toMatch(/höchstens ein Schlagwort/)
    expect(ERZAEHLER_REGEL).not.toMatch(/was das Bild nicht zeigt/)
    expect(ERZAEHLER_REGEL).toMatch(/erklärt das Thema/)
    expect(ERZAEHLER_REGEL).toMatch(/Kernaussage/)
    expect(ERZAEHLER_REGEL).toMatch(/der Ball rollt rein/)
    expect(ERZAEHLER_REGEL).toMatch(/nur den Ton hört/)
  })

  it('Bildbeschreibung wird als Hinweis erkannt', () => {
    for (const t of ['Der Ball rollt rein.', 'Jetzt taucht die Zahl 800 auf.', 'Die Sprechblase ploppt auf.', 'Der Schein fliegt ins Bild.', 'Dann wird das Logo eingeblendet.', 'Das Haus dreht sich.'])
      expect(erzaehlerMaengel(t).join(' '), t).toMatch(/beschreibt die Animation/)
  })

  it('ein Text, der das Thema erklärt, besteht, auch mit denselben Wörtern wie im Bild', () => {
    const bild = 'Warm oder kalt? Kaltmiete ohne Nebenkosten. Warmmiete mit Nebenkosten und Heizung.'
    const text = 'Kaltmiete ist nur die Miete. Bei der Warmmiete kommen Nebenkosten und Heizung dazu. Schreib im Inserat beides, dann fragt keiner nach.'
    expect(erzaehlerMaengel(text, bild)).toEqual([])
    // Themenwörter, die im Thema vorkommen, sind keine Bildbeschreibung.
    expect(erzaehlerMaengel('Nebenkosten fallen jeden Monat an, und die Heizkosten wachsen im Winter.')).toEqual([])
  })

  it('ganze Bildzeile nachsprechen bleibt Vorlesen', () => {
    expect(erzaehlerMaengel('Kaltmiete ohne Nebenkosten.', 'Kaltmiete ohne Nebenkosten', 'Szene 2')[0]).toMatch(/liest den Bildtext vor/)
  })

  it('der Kritiker prüft nach der neuen Regel', () => {
    const p = bewertungPrompt({ runde: 1, dauer: 30, hochformat: true, blaetter: [], vergleich: [], erzaehler: 'Der Ball rollt rein.' } as never)
    expect(p).toContain('erklärt das Thema')
    expect(p).toContain('nur den Ton hört')
  })

  it('Brief-Vorlage und Skills verlangen die Kernaussage', () => {
    const root = join(__dirname, '..', 'resources')
    const vorlage = readFileSync(join(root, 'marketing', 'video-brief', 'vorlage.md'), 'utf8')
    expect(vorlage).toMatch(/ERZÄHLER\nKernaussage:/)
    expect(readFileSync(join(root, 'marketing', 'video-brief', 'SKILL.md'), 'utf8')).toMatch(/Kernaussage in einem Satz/)
    expect(readFileSync(join(root, 'video', 'SKILL.md'), 'utf8')).toMatch(/Thema erklären statt Bild beschreiben/)
    expect(readFileSync(join(root, 'video', 'SKILL.md'), 'utf8')).not.toMatch(/was das Bild nicht zeigt/)
  })

  it('der alte Merksatz „das Bild ergänzen“ wird ersetzt', () => {
    const alt = 'Sprechtext am Stück erzählen wie zu einem Freund, das Bild ergänzen statt vorlesen; nur die Länge am fertigen Bild messen.'
    expect(RUECKSCHAU_ERSETZT[alt]).toMatch(/Kernaussage/)
    expect(RUECKSCHAU_MERKSAETZE.some((m) => m.regel === alt)).toBe(false)
    for (const neu of Object.values(RUECKSCHAU_ERSETZT)) expect(neu).not.toMatch(/Bild ergänzen/)
  })
})
