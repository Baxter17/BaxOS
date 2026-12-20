import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { bereitHinweis, MAX_FOLGEN, serieFelder, startbereit, terminWarnung, termine, termineVerteilen, themenLesen, type Folge, type Serie, type SerieEingabe } from '../shared/redaktion'

/*
 * REDAKTIONSPLAN (Main-Prozess): Serien in ~/BaxOS/studio/redaktion.json. Ein Takt (alle 5 Minuten und nach
 * Änderungen im Studio) startet fällige Folgen bei Marketing, gleicht den Stand mit dem Studio ab, plant fertige
 * Videos über der Mindestlatte beim Posting-Dienst zum Termin ein und warnt vor knappen Terminen.
 */

export interface ProduktionStand {
  id: string
  /** Video-Karte der neuesten Fassung. */
  video?: string
  latte: { ok: boolean; fehlt: string[] }
  /** Caption (Reel) bzw. YouTube-Titel (Tutorial) vorhanden. */
  text: boolean
  /** Arbeitet gerade ein Team daran? */
  aktiv: boolean
  /** Schon gepostet (über BaxOS oder von dir im Studio markiert). */
  gepostet?: boolean
}

export interface RedaktionDeps {
  dir: string
  changed: () => void
  now?: () => Date
  /** Produktion einer Folge bei Marketing starten. Liefert den Chat oder einen Fehlersatz. */
  starten: (s: Serie, f: Folge) => { chatId: string } | { fehler: string }
  /** Marketing um Themen bitten. */
  vorschlagen: (s: Serie, anzahl: number) => { chatId: string } | { fehler: string }
  /** Stand der Produktion zu einem Chat (neueste Fassung im Studio), sonst null. */
  produktion: (chatId: string) => ProduktionStand | null
  /** Video zum Termin der Folge beim Posting-Dienst einplanen. */
  planen: (s: Serie, f: Folge, p: ProduktionStand) => Promise<{ postId: string } | { fehler: string }>
  /** Stand eines geplanten Posts. */
  post: (postId: string) => { status: string; fehler?: string } | null
  /** Hinweis an Thomas (Benachrichtigung), einmal je Folge und Anlass. */
  melden?: (titel: string, text: string) => void
  /** Ist der Posting-Dienst verbunden? Ohne ihn lädst du selbst hoch (Status „bereit“). Fehlt = verbunden. */
  dienst?: () => boolean
}

const TAKT_MS = 5 * 60_000

export class RedaktionHub {
  private serien: Serie[] = []
  private file: string
  private timer: NodeJS.Timeout | null = null
  private planend = new Set<string>()
  private gemeldet = new Set<string>()
  private laeuft = false

  constructor(private d: RedaktionDeps) {
    mkdirSync(d.dir, { recursive: true })
    this.file = join(d.dir, 'redaktion.json')
    try {
      const x = JSON.parse(readFileSync(this.file, 'utf8')) as unknown
      if (Array.isArray(x)) this.serien = x.filter((s): s is Serie => !!s && typeof s === 'object' && typeof (s as Serie).id === 'string' && Array.isArray((s as Serie).folgen))
    } catch {
      /* noch keine Serien */
    }
  }

  private jetzt(): Date {
    return this.d.now?.() ?? new Date()
  }
  private static id(p: string): string {
    return `${p}-${randomBytes(4).toString('hex')}`
  }
  private speichern(): void {
    writeFileSync(this.file, JSON.stringify(this.serien, null, 1))
    this.d.changed()
  }
  private ersetzen(s: Serie): Serie {
    const neu = termineVerteilen(s, this.jetzt())
    this.serien = this.serien.map((x) => (x.id === s.id ? neu : x))
    this.speichern()
    return neu
  }
  private serie(id: unknown): Serie | undefined {
    return typeof id === 'string' ? this.serien.find((s) => s.id === id) : undefined
  }

  liste(): Serie[] {
    return this.serien.map((s) => ({ ...s, folgen: s.folgen.map((f) => ({ ...f })) }))
  }

  /** Gehört dieser Chat zu einer Folge? Dann plant der Redaktionsplan, nicht „Automatisch planen“. */
  istSerienChat(chatId: string | undefined): boolean {
    return !!chatId && this.serien.some((s) => s.folgen.some((f) => f.chatId === chatId))
  }

  anlegen(e: SerieEingabe): Serie | { fehler: string } {
    const f = serieFelder(e)
    if (typeof f === 'string') return { fehler: f }
    const s: Serie = { ...f, id: RedaktionHub.id('s'), folgen: [], at: this.jetzt().toISOString() }
    this.serien.push(s)
    this.speichern()
    return s
  }

  aendern(id: unknown, e: SerieEingabe): Serie | { fehler: string } {
    const s = this.serie(id)
    if (!s) return { fehler: 'Diese Serie gibt es nicht.' }
    const f = serieFelder(e, s)
    if (typeof f === 'string') return { fehler: f }
    const r = this.ersetzen({ ...s, ...f })
    if (f.status === 'aktiv') void this.tick()
    return r
  }

  entfernen(id: unknown): void {
    this.serien = this.serien.filter((s) => s.id !== id)
    this.speichern()
  }

  folgeHinzu(id: unknown, thema: unknown, notiz?: unknown, von: Folge['von'] = 'du'): Serie | { fehler: string } {
    const s = this.serie(id)
    if (!s) return { fehler: 'Diese Serie gibt es nicht.' }
    const [t] = themenLesen([{ thema, notiz }])
    if (!t) return { fehler: 'Schreib ein Thema.' }
    if (s.folgen.length >= MAX_FOLGEN) return { fehler: `Höchstens ${MAX_FOLGEN} Folgen je Serie.` }
    const nr = Math.max(0, ...s.folgen.map((f) => f.nr)) + 1
    // Deine Themen sind gleich freigegeben, Vorschläge von Marketing warten auf dich.
    const f: Folge = { id: RedaktionHub.id('f'), nr, thema: t.thema, ...(t.notiz ? { notiz: t.notiz } : {}), von, status: von === 'du' ? 'freigegeben' : 'idee' }
    const r = this.ersetzen({ ...s, folgen: [...s.folgen, f] })
    void this.tick()
    return r
  }

  /** Werkzeug serie_themen: Vorschläge von Marketing als Ideen. */
  themenVomTeam(id: unknown, themen: unknown): string {
    const s = this.serie(id)
    if (!s) return 'Diese Serie gibt es nicht. Nimm die ID aus deinem Auftrag.'
    const liste = themenLesen(themen)
    if (!liste.length) return 'themen fehlt: eine Liste mit thema und notiz.'
    let n = 0
    for (const t of liste) {
      if (this.serie(id)!.folgen.some((f) => f.thema.toLowerCase() === t.thema.toLowerCase())) continue
      if ('fehler' in this.folgeHinzu(id, t.thema, t.notiz, 'marketing')) break
      n++
    }
    return `${n} Themen im Redaktionsplan gespeichert. Thomas gibt sie im Studio frei, erst dann entstehen Videos.`
  }

  folgeAendern(id: unknown, folgeId: unknown, patch: { thema?: unknown; notiz?: unknown; freigegeben?: unknown; verschieben?: unknown }): Serie | { fehler: string } {
    const s = this.serie(id)
    const f = s?.folgen.find((x) => x.id === folgeId)
    if (!s || !f) return { fehler: 'Diese Folge gibt es nicht.' }
    const neu: Folge = { ...f }
    if (typeof patch.thema === 'string') {
      if (f.status !== 'idee' && f.status !== 'freigegeben') return { fehler: 'Das Thema läuft schon in der Produktion. Änderungen gibst du im Studio.' }
      const [t] = themenLesen([{ thema: patch.thema, notiz: patch.notiz ?? f.notiz }])
      if (!t) return { fehler: 'Schreib ein Thema.' }
      neu.thema = t.thema
      if (t.notiz) neu.notiz = t.notiz
      else delete neu.notiz
    }
    if (patch.freigegeben === true && f.status === 'idee') neu.status = 'freigegeben'
    if (patch.freigegeben === false && f.status === 'freigegeben') neu.status = 'idee'
    // Verschieben: eine Folge mit verpasstem oder zu knappem Termin auf den nächsten freien Termin.
    if (patch.verschieben === true) {
      const belegt = s.folgen.filter((x) => x.id !== f.id && x.termin).map((x) => x.termin!)
      // Hinter den alten Termin und mindestens eine Stunde ab jetzt.
      const ab = Math.max(this.jetzt().getTime() + 3_600_000, f.termin ? Date.parse(f.termin) + 60_000 : 0)
      const [t] = termine(s, new Date(ab), 1, belegt)
      if (!t) return { fehler: 'Kein freier Termin gefunden.' }
      neu.termin = t
      delete neu.hinweis
      if (f.status === 'problem' && !f.postId) neu.status = f.chatId ? 'in_arbeit' : 'freigegeben'
      this.gemeldet.forEach((k) => k.startsWith(f.id) && this.gemeldet.delete(k))
    }
    const r = this.ersetzen({ ...s, folgen: s.folgen.map((x) => (x.id === f.id ? neu : x)) })
    void this.tick()
    return r
  }

  folgeEntfernen(id: unknown, folgeId: unknown): Serie | { fehler: string } {
    const s = this.serie(id)
    const f = s?.folgen.find((x) => x.id === folgeId)
    if (!s || !f) return { fehler: 'Diese Folge gibt es nicht.' }
    if (f.status === 'geplant') return { fehler: 'Die Folge ist schon eingeplant. Brich den Post im Studio unter „Posten“ ab, dann kannst du sie entfernen.' }
    return this.ersetzen({ ...s, folgen: s.folgen.filter((x) => x.id !== f.id) })
  }

  alleFreigeben(id: unknown): Serie | { fehler: string } {
    const s = this.serie(id)
    if (!s) return { fehler: 'Diese Serie gibt es nicht.' }
    const r = this.ersetzen({ ...s, folgen: s.folgen.map((f) => (f.status === 'idee' ? { ...f, status: 'freigegeben' as const } : f)) })
    void this.tick()
    return r
  }

  themenVorschlagen(id: unknown, anzahl: unknown): { chatId: string } | { fehler: string } {
    const s = this.serie(id)
    if (!s) return { fehler: 'Diese Serie gibt es nicht.' }
    const n = typeof anzahl === 'number' && Number.isInteger(anzahl) ? Math.min(30, Math.max(1, anzahl)) : 10
    return this.d.vorschlagen(s, n)
  }

  // ── Takt ──

  start(): void {
    if (this.timer) return
    this.timer = setInterval(() => void this.tick(), TAKT_MS)
    void this.tick()
  }
  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  /** Ein Durchlauf: Termine verteilen, fällige Folgen starten, Stand abgleichen, einplanen, warnen. */
  async tick(): Promise<void> {
    if (this.laeuft) return
    this.laeuft = true
    try {
      const jetzt = this.jetzt()
      let geaendert = false
      for (const alt of [...this.serien]) {
        let s = termineVerteilen(alt, jetzt)
        if (JSON.stringify(s) !== JSON.stringify(alt)) geaendert = true
        const setzen = (f: Folge, patch: Partial<Folge>): void => {
          s = { ...s, folgen: s.folgen.map((x) => (x.id === f.id ? { ...x, ...patch } : x)) }
          geaendert = true
        }
        // 1. Fällige Folgen starten (höchstens PARALLEL gleichzeitig, VORLAUF Tage vor dem Termin).
        for (const f of startbereit(s, jetzt)) {
          const r = this.d.starten(s, f)
          if ('fehler' in r) setzen(f, { status: 'problem', hinweis: `Start ging nicht: ${r.fehler}` })
          else setzen(f, { status: 'in_arbeit', chatId: r.chatId, gestartet: jetzt.toISOString() })
        }
        // 2. Laufende Folgen mit dem Studio abgleichen und fertige einplanen.
        for (const f of s.folgen) {
          if ((f.status === 'in_arbeit' || f.status === 'problem' || f.status === 'bereit') && f.chatId && !f.postId) {
            const p = this.d.produktion(f.chatId)
            if (!p) continue
            if (f.produktion !== p.id) setzen(f, { produktion: p.id })
            if (p.gepostet) {
              setzen(f, { status: 'gepostet', hinweis: undefined })
              continue
            }
            if (p.video && p.latte.ok && p.text && this.d.dienst && !this.d.dienst()) {
              // SELBST HOCHLADEN: fertig über der Latte, du lädst es in TikTok Studio und Meta hoch.
              const h = bereitHinweis(f, jetzt)
              if (f.status !== 'bereit' || (f.hinweis !== h && !terminWarnung(f, jetzt))) setzen(f, { status: 'bereit', hinweis: h })
              const key = `${f.id}:bereit`
              if (!this.gemeldet.has(key) && Date.parse(f.termin ?? '0') - jetzt.getTime() <= 10 * 86_400_000) {
                this.gemeldet.add(key)
                this.d.melden?.(`Redaktionsplan: ${s.name}`, `Folge ${f.nr} „${f.thema}“ ist bereit zum Hochladen.`)
              }
            } else if (p.video && p.latte.ok && p.text) {
              if (this.planend.has(f.id)) continue
              this.planend.add(f.id)
              try {
                const r = await this.d.planen(s, f, p)
                if ('fehler' in r) setzen(f, { status: 'problem', hinweis: `Einplanen ging nicht: ${r.fehler}` })
                else setzen(f, { status: 'geplant', postId: r.postId, hinweis: undefined })
              } finally {
                this.planend.delete(f.id)
              }
            } else if (p.video && !p.aktiv && !p.latte.ok) {
              setzen(f, { status: 'problem', hinweis: `Unter der Mindestlatte: ${p.latte.fehlt.join(' · ')}. Im Studio „Bis zur Latte nachbessern“.` })
            } else if (p.video && !p.aktiv && !p.text) {
              setzen(f, { status: 'problem', hinweis: 'Caption bzw. YouTube-Titel fehlt. Im Studio unter „Posten“ schreiben lassen.' })
            } else if (p.aktiv && f.status === 'problem') {
              setzen(f, { status: 'in_arbeit', hinweis: undefined })
            }
          }
          // 3. Eingeplante Folgen: veröffentlicht oder Fehler beim Dienst.
          if (f.status === 'geplant' && f.postId) {
            const post = this.d.post(f.postId)
            if (post?.status === 'veroeffentlicht' || post?.status === 'teilweise') setzen(f, { status: 'gepostet', ...(post.status === 'teilweise' ? { hinweis: 'Auf einem Teil der Kanäle gepostet.' } : { hinweis: undefined }) })
            else if (post?.status === 'fehler') setzen(f, { status: 'problem', postId: undefined, hinweis: `Posten ging nicht: ${post.fehler ?? 'unbekannter Fehler'}` })
            else if (post?.status === 'abgebrochen') setzen(f, { status: 'problem', postId: undefined, hinweis: 'Der geplante Post wurde abgebrochen.' })
          }
        }
        // 4. Warnungen vor knappen oder verpassten Terminen (einmal je Anlass).
        for (const f of s.folgen) {
          const w = terminWarnung(f, jetzt)
          if (!w) continue
          if (f.hinweis !== w && (f.status !== 'problem' || !f.hinweis)) setzen(f, { hinweis: w })
          const key = `${f.id}:${w.startsWith('Termin verpasst') ? 'verpasst' : 'knapp'}`
          if (!this.gemeldet.has(key)) {
            this.gemeldet.add(key)
            this.d.melden?.(`Redaktionsplan: ${s.name}`, `Folge ${f.nr} „${f.thema}“: ${w}`)
          }
        }
        this.serien = this.serien.map((x) => (x.id === s.id ? s : x))
      }
      if (geaendert) this.speichern()
    } finally {
      this.laeuft = false
    }
  }
}
