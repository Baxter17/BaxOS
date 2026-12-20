import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, join, relative } from 'node:path'
import type { Task, TeamId } from '../shared/types'
import {
  abschliessen,
  aufgabeMerken,
  fassungErben,
  istTutorialAuftrag,
  youtubeLesen,
  musikAusTakt,
  stimmeAusDateien,
  tonAusMeldung,
  ergebnisAnwenden,
  ereignisAnhaengen,
  MAX_PRODUKTIONEN,
  neueProduktion,
  renderZeile,
  schrittSetzen,
  spurDauer,
  spurenAusMeldung,
  spurenAusZeitplan,
  startetProduktion,
  STUDIO_ID,
  STUDIO_STANDARD,
  stimmeAusZeiten,
  leereSpuren,
  werkzeugAnwenden,
  werkzeugName,
  type StudioBewertung,
  type StudioEinstellungen,
  type StudioProduktion
} from '../shared/studio'

/*
 * STUDIO (Main-Prozess): sammelt je Auftragskette, was die Teams an einem Video tun, und hebt es auf
 * (~/BaxOS/studio/<id>.json, Kontaktbögen in ~/BaxOS/studio/<id>/). Das Fenster bekommt „studio:changed“.
 * Die Logik der Schritte und Spuren steht in src/shared/studio.ts.
 */

export interface StudioDeps {
  dir: string
  /** Oberste Aufgabe einer Kette (Marketing → Content → 3D). */
  wurzel: (taskId: string) => string
  task: (taskId: string) => Task | null | undefined
  /** Karte aus dem Board (Titel, Vorschaubild, Datei). */
  karte: (id: string) => { title: string; poster?: string; asset?: string; kind: string } | null | undefined
  changed: () => void
  now?: () => Date
  /** VERBESSERN: alte Video-Karte, wenn die Aufgabe eine neue Fassung baut. */
  vorgaenger?: (taskId: string) => string | undefined
  /** Eine neue Fassung ist fertig gerendert (etwa: Caption erzeugen, falls keine da ist). */
  nachRender?: (p: StudioProduktion) => void
}

const AKTIV: Task['status'][] = ['planung', 'ausfuehrung', 'pruefung', 'nachbessern']
const FREIGABE_MS = 30 * 60_000

export class StudioHub {
  private p = new Map<string, StudioProduktion>()
  private einst: StudioEinstellungen = { ...STUDIO_STANDARD }
  private speichern = new Set<string>()
  private timer: NodeJS.Timeout | null = null
  private wartende = new Map<string, { done: (r: { ok: boolean; grund?: string }) => void; timer: NodeJS.Timeout }>()

  constructor(private d: StudioDeps) {
    mkdirSync(d.dir, { recursive: true })
    try {
      const e = JSON.parse(readFileSync(join(d.dir, 'einstellungen.json'), 'utf8')) as Partial<StudioEinstellungen>
      this.einst = { ...STUDIO_STANDARD, ...(typeof e.clipFreigabe === 'boolean' ? { clipFreigabe: e.clipFreigabe } : {}) }
    } catch {
      /* Standard */
    }
    for (const f of readdirSync(d.dir).filter((x) => x.endsWith('.json') && x !== 'einstellungen.json')) {
      try {
        const p = JSON.parse(readFileSync(join(d.dir, f), 'utf8')) as StudioProduktion
        if (!p || typeof p.id !== 'string' || !STUDIO_ID.test(p.id) || !Array.isArray(p.schritte)) continue
        // Nach einem Neustart läuft keine Aufgabe mehr in diesem Prozess; offene Freigaben sind verfallen.
        p.aufgaben = (p.aufgaben ?? []).map((a) => ({ ...a, aktiv: false }))
        delete p.wartetAuf
        if (p.status === 'wartet') p.status = 'laeuft'
        this.p.set(p.id, p)
      } catch {
        /* kaputte Datei überspringen */
      }
    }
  }

  private jetzt(): string {
    return (this.d.now?.() ?? new Date()).toISOString()
  }

  /** Produktion der Kette dieser Aufgabe; mit start legt ein Video-Werkzeug sie an. */
  private von(task: Task | null | undefined, start = false): StudioProduktion | null {
    if (!task) return null
    const id = this.d.wurzel(task.id)
    if (!STUDIO_ID.test(id)) return null
    let p = this.p.get(id)
    if (!p && start) {
      const w = this.d.task(id) ?? task
      p = neueProduktion(id, w.original ?? w.text, w.team, this.jetzt(), w.chatId)
      if (istTutorialAuftrag(w.original ?? w.text)) p.format = 'tutorial'
      // FASSUNGEN: Eine Verbessern-Aufgabe gehört zum Video davor und übernimmt dessen Spuren.
      const alt = this.d.vorgaenger?.(id)
      const vor = alt ? [...this.p.values()].find((x) => x.video?.karte === alt || x.fassungen?.some((f) => f.karte === alt)) : undefined
      if (vor) fassungErben(p, vor)
      this.p.set(id, p)
      this.aufraeumen()
    }
    if (p) aufgabeMerken(p, { id: task.id, team: task.team, ...(task.chatId ? { chatId: task.chatId } : {}), aktiv: AKTIV.includes(task.status) })
    return p ?? null
  }

  private geaendert(p: StudioProduktion): void {
    this.speichern.add(p.id)
    if (this.timer) return
    this.timer = setTimeout(() => {
      this.timer = null
      for (const id of this.speichern) {
        const x = this.p.get(id)
        if (x) writeFileSync(join(this.d.dir, `${id}.json`), JSON.stringify(x))
      }
      this.speichern.clear()
      this.d.changed()
    }, 400)
  }

  /** Sofort schreiben (beim Beenden von BaxOS). */
  flush(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    for (const id of this.speichern) {
      const x = this.p.get(id)
      if (x) writeFileSync(join(this.d.dir, `${id}.json`), JSON.stringify(x))
    }
    this.speichern.clear()
  }

  private aufraeumen(): void {
    const alle = [...this.p.values()].sort((a, b) => b.geaendert.localeCompare(a.geaendert))
    for (const x of alle.slice(MAX_PRODUKTIONEN)) this.entfernen(x.id)
  }

  // ── Ereignisse aus dem Main-Prozess ──

  /** Ein Agent ruft ein Werkzeug auf. */
  werkzeug(task: Task | null | undefined, name: string, hint?: string): void {
    const p = this.von(task, startetProduktion(name))
    if (!p || !task) return
    werkzeugAnwenden(p, { team: task.team, name, ...(hint ? { hint } : {}), at: this.jetzt() })
    this.geaendert(p)
  }

  /** Antwort eines Werkzeugs an den Agenten. */
  ergebnis(task: Task | null | undefined, name: string, text: string): void {
    const p = this.von(task)
    if (!p || !task) return
    const n = werkzeugName(name)
    ergebnisAnwenden(p, { team: task.team, name: n, text, at: this.jetzt() })
    // 3D-Clip gerendert: Karte als Clip merken (Freigabe offen).
    const clip = n === 'blender_render' ? /Clip gerendert: Karte (\S+?)[ (]/.exec(text)?.[1] : undefined
    if (clip) this.clipMerken(p, clip)
    this.geaendert(p)
  }

  /** Stand einer Aufgabe der Kette (aus pipeline.onTask). */
  aufgabe(task: Task): void {
    const p = this.von(task)
    if (!p) return
    const ende = task.status === 'freigegeben' || task.status === 'verworfen' || task.status === 'fehler'
    if (task.id === p.id && ende) abschliessen(p, task.status === 'freigegeben', this.jetzt())
    else if (task.status === 'wartet' || task.status === 'eskaliert' || task.status === 'angehalten') p.status = 'wartet'
    else if (AKTIV.includes(task.status) && p.status !== 'fertig') p.status = p.wartetAuf ? 'wartet' : 'laeuft'
    p.geaendert = this.jetzt()
    this.geaendert(p)
  }

  /** Sprechzeile mit Zeitliste (sprache_erzeugen mit ordner). */
  stimme(task: Task | null | undefined, zeiten: unknown): void {
    const p = this.von(task, true)
    if (!p) return
    const s = p.spuren ?? leereSpuren()
    const neu = stimmeAusZeiten(zeiten)
    // Mehrere Zeilen: hinten anhängen, wenn sie nicht schon die ganze Spur sind (der Einsatz kommt mit studio_szenen).
    const ende = s.stimme.length ? Math.max(...s.stimme.map((z) => z.bis)) : 0
    s.stimme = s.stimme.length && s.quelle === 'ton' ? [...s.stimme, ...neu.map((z) => ({ ...z, von: z.von + ende + 0.3, bis: z.bis + ende + 0.3 }))] : neu
    s.dauer = spurDauer(s)
    p.spuren = s
    this.geaendert(p)
  }

  /** Musik mit Takt (klang_erzeugen). */
  musik(task: Task | null | undefined, m: { titel: string; dauer: number; schlaege?: number[] }): void {
    const p = this.von(task, true)
    if (!p) return
    const s = p.spuren ?? leereSpuren()
    s.musik = [{ von: 0, bis: m.dauer, titel: m.titel.slice(0, 60) }]
    s.schlaege = (m.schlaege ?? []).filter((x) => Number.isFinite(x)).slice(0, 2000)
    s.dauer = spurDauer(s)
    p.spuren = s
    this.geaendert(p)
  }

  /** Werkzeug studio_szenen: Content meldet die Szenen einer Remotion-Komposition. */
  szenen(task: Task | null | undefined, params: Record<string, unknown>, projekt?: string): string {
    const p = this.von(task, true)
    if (!p) return 'Nur in einer Aufgabe.'
    const s = spurenAusMeldung(params, p.spuren)
    if (typeof s === 'string') return `Nicht übernommen: ${s}`
    p.spuren = s
    if (projekt) this.tonAusProjekt(p, projekt, params)
    schrittSetzen(p, 'komposition', 'fertig', this.jetzt(), task?.team, `${s.szenen.length} Szenen, ${s.dauer.toFixed(1).replace('.', ',')} s`)
    this.geaendert(p)
    return `Szenen gemeldet: ${s.szenen.length} ${s.szenen.length === 1 ? 'Szene' : 'Szenen'}, ${s.dauer.toFixed(1).replace('.', ',')} s. Thomas sieht sie im Studio als Timeline.`
  }

  /**
   * Stimme und Musik aus dem public-Ordner eines Remotion-Projekts: die gemeldeten Dateien (stimme, musik) mit
   * ihrem Einsatz, sonst genau eine Zeitliste und genau eine Taktdatei. So bleiben Stimme und Musik in der Timeline,
   * auch wenn eine Fassung sie nicht neu erzeugt.
   */
  tonAusProjekt(p: StudioProduktion, projekt: string, params: Record<string, unknown> = {}): void {
    const pub = join(projekt, 'public')
    if (!existsSync(pub)) return
    let wurzel: string
    try {
      wurzel = realpathSync(pub)
    } catch {
      return
    }
    const lesen = (rel: string): unknown => {
      const f = join(wurzel, rel)
      try {
        if (!existsSync(f) || !lstatSync(f).isFile() || statSync(f).size > 2_000_000) return undefined
        const echt = realpathSync(f)
        if (relative(wurzel, echt).startsWith('..') || echt === wurzel) return undefined
        return JSON.parse(readFileSync(echt, 'utf8'))
      } catch {
        return undefined
      }
    }
    const neben = (datei: string, endung: string): string => datei.replace(/\.(mp3|wav|m4a|aac|ogg)$/i, '') + endung
    const ton = tonAusMeldung(params)
    const s = p.spuren ?? leereSpuren()
    const ab = typeof params.stimmeAb === 'number' && Number.isFinite(params.stimmeAb) ? Math.max(0, params.stimmeAb) : 0
    const dateien = (endung: string): string[] => {
      try {
        return readdirSync(wurzel).filter((f) => f.endsWith(endung)).sort().slice(0, 40)
      } catch {
        return []
      }
    }
    if (ton.stimme.length) {
      const z = stimmeAusDateien(ton.stimme.map((e) => ({ ab: e.ab, zeiten: lesen(neben(e.datei, '.zeiten.json')) })))
      if (z.length) s.stimme = z
    } else if (!s.stimme.length || s.quelle === 'ton') {
      const z = dateien('.zeiten.json')
      if (z.length === 1) s.stimme = stimmeAusDateien([{ ab, zeiten: lesen(z[0]) }])
    }
    if (ton.musik.length) {
      const m = ton.musik.map((e) => musikAusTakt(lesen(neben(e.datei, '.takt.json')), e.titel ?? basename(e.datei).replace(/\.[a-z0-9]+$/i, ''), e.ab, e.bis))
      s.musik = m.map((x) => x.klang)
      s.schlaege = m.flatMap((x) => x.schlaege).sort((a, b) => a - b).slice(0, 4000)
    } else if (!s.musik.length) {
      const t = dateien('.takt.json')
      if (t.length === 1) {
        const m = musikAusTakt(lesen(t[0]), t[0].replace(/\.takt\.json$/, ''), 0)
        s.musik = [m.klang]
        s.schlaege = m.schlaege
      }
    }
    s.dauer = s.szenen.length ? s.dauer || spurDauer(s) : spurDauer(s)
    p.spuren = s
    this.geaendert(p)
  }

  /** Remotion-Render startet: Ton aus dem Projekt nachlesen, falls die Spuren noch leer sind. */
  projektTon(task: Task | null | undefined, projekt: string): void {
    const p = this.von(task)
    if (p) this.tonAusProjekt(p, projekt)
  }

  /** Werkzeug studio_caption: Text zum Posten. */
  caption(task: Task | null | undefined, text: unknown): string {
    const p = this.von(task, true)
    const t = typeof text === 'string' ? text.trim() : ''
    if (!p) return 'Nur in einer Aufgabe.'
    if (!t) return 'caption fehlt.'
    if (t.length > 2200) return `Zu lang: ${t.length} Zeichen, Instagram erlaubt 2200.`
    p.caption = t
    this.geaendert(p)
    return 'Caption gespeichert. Thomas sieht und ändert sie im Studio vor dem Posten.'
  }

  /** GEPOSTET: markieren (von Hand oder nach einem Post über Instagram) oder die Markierung entfernen. */
  gepostetSetzen(id: unknown, an: unknown, link?: unknown, wie: 'instagram' | 'dienst' | 'manuell' = 'manuell'): string {
    const p = typeof id === 'string' ? this.p.get(id) : undefined
    if (!p || typeof an !== 'boolean') return 'Ungültig.'
    if (!an) {
      delete p.gepostet
      ereignisAnhaengen(p, { at: this.jetzt(), team: p.team, text: 'Du hast „gepostet“ zurückgenommen.', art: 'du' })
    } else {
      const l = typeof link === 'string' && /^https:\/\/[^\s]{4,300}$/.test(link.trim()) ? link.trim() : undefined
      p.gepostet = { at: this.jetzt(), wie, ...(l ? { link: l } : {}) }
      ereignisAnhaengen(p, { at: this.jetzt(), team: p.team, text: wie === 'instagram' ? 'Auf Instagram veröffentlicht.' : wie === 'dienst' ? 'Über den Posting-Dienst veröffentlicht.' : 'Du hast das Video als gepostet markiert.', art: 'du' })
    }
    this.geaendert(p)
    return 'Gespeichert.'
  }

  /** Werkzeug studio_youtube: Titel, Beschreibung mit Kapitelmarken und Tags eines Tutorials. */
  youtube(task: Task | null | undefined, params: Record<string, unknown>): string {
    const p = this.von(task, true)
    if (!p) return 'Nur in einer Aufgabe.'
    const y = youtubeLesen(params, p.youtube)
    if (typeof y === 'string') return `Nicht gespeichert: ${y}`
    if (!y.titel) return 'Nicht gespeichert: titel fehlt.'
    p.youtube = y
    p.format = 'tutorial'
    this.geaendert(p)
    return 'YouTube-Angaben gespeichert. Thomas sieht und ändert sie im Studio vor dem Posten.'
  }

  /** YouTube-Angaben aus dem Studio (Thomas). */
  youtubeSetzen(id: unknown, patch: unknown): string {
    const p = typeof id === 'string' ? this.p.get(id) : undefined
    if (!p) return 'Ungültig.'
    const y = youtubeLesen(patch, p.youtube)
    if (typeof y === 'string') return y
    p.youtube = y
    this.geaendert(p)
    return 'Gespeichert.'
  }

  /** Caption aus dem Studio (Thomas). */
  captionSetzen(id: unknown, text: unknown): string {
    const p = typeof id === 'string' ? this.p.get(id) : undefined
    if (!p || typeof text !== 'string') return 'Ungültig.'
    p.caption = text.slice(0, 2200)
    this.geaendert(p)
    return 'Gespeichert.'
  }

  /** Eigener Renderer: Zeitplan und Szenen des Drehbuchs. */
  zeitplan(task: Task | null | undefined, z: Parameters<typeof spurenAusZeitplan>[0], szenen: Parameters<typeof spurenAusZeitplan>[1], schlaege?: number[]): void {
    const p = this.von(task, true)
    if (!p) return
    p.spuren = spurenAusZeitplan(z, szenen, p.spuren)
    if (schlaege?.length) p.spuren.schlaege = schlaege.filter((x) => Number.isFinite(x)).slice(0, 2000)
    if (!p.spuren.musik.length && schlaege?.length) p.spuren.musik = [{ von: 0, bis: z.dauer, titel: 'Musik' }]
    this.geaendert(p)
  }

  renderStart(task: Task | null | undefined, weg: 'remotion' | 'eigen'): void {
    const p = this.von(task, true)
    if (!p) return
    p.render = { weg, phase: 'render', bild: 0, bilder: 0, seit: this.jetzt() }
    schrittSetzen(p, 'render', 'laeuft', this.jetzt(), task?.team)
    this.geaendert(p)
  }

  /** Fortschritt als Zeile („Rendern: Bild 480 von 959, noch etwa 3 Min.“) oder als Text des eigenen Renderers. */
  renderFortschritt(task: Task | null | undefined, zeile: string): void {
    const p = this.von(task)
    if (!p?.render) return
    const f = renderZeile(zeile)
    if (f) Object.assign(p.render, f)
    else p.render.text = zeile.slice(0, 160)
    p.geaendert = this.jetzt()
    this.geaendert(p)
  }

  renderEnde(task: Task | null | undefined, ok: boolean, karte?: string, text?: string): void {
    const p = this.von(task)
    if (!p) return
    if (p.render) {
      p.render.phase = ok ? 'fertig' : 'fehler'
      if (ok && p.render.bilder) p.render.bild = p.render.bilder
      if (text) p.render.text = text.slice(0, 200)
    }
    if (ok && karte) {
      const c = this.d.karte(karte)
      p.video = { karte, ...(c?.asset ? { asset: c.asset } : {}) }
    }
    this.geaendert(p)
    if (ok && karte) this.d.nachRender?.(p)
  }

  /** Bewertung des Kritikers samt Kontaktbögen (werden kopiert, die Originale löscht BaxOS nach einem Tag). */
  bewertung(task: Task | null | undefined, b: Omit<StudioBewertung, 'aenderungen' | 'kriterien'> & { kriterien: { name: string; note: number }[]; aenderungen: { zeit: string; was: string }[] }, boegen: string[] = []): void {
    const p = this.von(task, true)
    if (!p) return
    p.bewertung = { runde: b.runde, gesamt: b.gesamt, urteil: b.urteil, kriterien: b.kriterien.map((k) => ({ name: k.name, note: k.note })), aenderungen: b.aenderungen.map((a) => ({ zeit: a.zeit, was: a.was })).slice(0, 8), ...(b.karte ? { karte: b.karte } : {}) }
    const ziel = join(this.d.dir, p.id)
    const neu: string[] = []
    for (const [i, f] of boegen.slice(0, 12).entries()) {
      if (!existsSync(f)) continue
      mkdirSync(ziel, { recursive: true })
      const name = `r${b.runde}-${i === 0 && /hook/i.test(basename(f)) ? 'hook' : `blatt-${String(i).padStart(2, '0')}`}.jpg`
      copyFileSync(f, join(ziel, name))
      neu.push(name)
    }
    if (neu.length) p.boegen = neu
    schrittSetzen(p, 'kritik', b.urteil === 'fertig' ? 'fertig' : 'laeuft', this.jetzt(), task?.team, `Runde ${b.runde}: ${String(b.gesamt).replace('.', ',')} von 10, ${b.urteil}`)
    this.geaendert(p)
  }

  private clipMerken(p: StudioProduktion, karte: string): void {
    if (p.clips.some((c) => c.karte === karte)) return
    const c = this.d.karte(karte)
    p.clips.push({ karte, titel: c?.title ?? `3D-Clip ${karte}`, ...(c?.poster ? { poster: c.poster } : {}), ...(c?.asset ? { asset: c.asset, alpha: /\.webm$/i.test(c.asset) } : {}), freigabe: this.einst.clipFreigabe ? 'offen' : 'frei', at: this.jetzt() })
    p.clips = p.clips.slice(-12)
  }

  /** clip_holen: Länge und Transparenz des Clips nachtragen. */
  clipInfo(task: Task | null | undefined, karte: string, info: { dauer?: number; alpha?: boolean }): void {
    const p = this.von(task, true)
    if (!p) return
    this.clipMerken(p, karte)
    const c = p.clips.find((x) => x.karte === karte)
    if (c) Object.assign(c, info)
    this.geaendert(p)
  }

  /**
   * Vor dem Einbau eines 3D-Clips: Ist die Freigabe an, wartet BaxOS auf Thomas (höchstens 30 Minuten, danach geht es
   * mit einem Hinweis weiter). Abgelehnt kommt der Grund zurück, damit Content den Clip neu beim 3D-Team bestellt.
   */
  async clipFreigabeAbwarten(task: Task | null | undefined, karte: string): Promise<{ ok: boolean; grund?: string; hinweis?: string }> {
    if (!this.einst.clipFreigabe) return { ok: true }
    const p = this.von(task, true)
    if (!p) return { ok: true }
    this.clipMerken(p, karte)
    const c = p.clips.find((x) => x.karte === karte)!
    if (c.freigabe === 'frei') return { ok: true }
    if (c.freigabe === 'abgelehnt') return { ok: false, ...(c.grund ? { grund: c.grund } : {}) }
    p.wartetAuf = { karte, seit: this.jetzt() }
    p.status = 'wartet'
    ereignisAnhaengen(p, { at: this.jetzt(), team: task?.team ?? p.team, text: `Wartet auf deine Freigabe: 3D-Clip „${c.titel}“`, art: 'du', schritt: 'dreiD' })
    this.geaendert(p)
    const key = `${p.id}:${karte}`
    const r = await new Promise<{ ok: boolean; grund?: string; hinweis?: string }>((done) => {
      const timer = setTimeout(() => {
        this.wartende.delete(key)
        done({ ok: true, hinweis: 'Thomas hat den Clip in 30 Minuten nicht freigegeben. Bau ihn ein und nenne das im Ergebnis.' })
      }, FREIGABE_MS)
      const alt = this.wartende.get(key)
      if (alt) this.loesen(key, alt, { ok: true })
      this.wartende.set(key, { done, timer })
    })
    const q = this.p.get(p.id)
    if (q) {
      delete q.wartetAuf
      if (q.status === 'wartet') q.status = 'laeuft'
      this.geaendert(q)
    }
    return r
  }

  // ── Aus dem Fenster ──

  liste(): StudioProduktion[] {
    return [...this.p.values()].sort((a, b) => b.geaendert.localeCompare(a.geaendert))
  }

  get(id: string): StudioProduktion | undefined {
    return this.p.get(id)
  }

  einstellungen(): StudioEinstellungen {
    return { ...this.einst }
  }

  setEinstellungen(patch: unknown): StudioEinstellungen {
    if (patch && typeof patch === 'object' && typeof (patch as { clipFreigabe?: unknown }).clipFreigabe === 'boolean') this.einst.clipFreigabe = (patch as { clipFreigabe: boolean }).clipFreigabe
    writeFileSync(join(this.d.dir, 'einstellungen.json'), JSON.stringify(this.einst))
    // Ausgeschaltet: wartende Clips laufen sofort weiter.
    if (!this.einst.clipFreigabe) for (const [key, w] of this.wartende) this.loesen(key, w, { ok: true })
    return this.einstellungen()
  }

  private loesen(key: string, w: { done: (r: { ok: boolean; grund?: string }) => void; timer: NodeJS.Timeout }, r: { ok: boolean; grund?: string }): void {
    clearTimeout(w.timer)
    this.wartende.delete(key)
    w.done(r)
  }

  clipFreigabe(id: unknown, karte: unknown, ok: unknown, grund: unknown): string {
    if (typeof id !== 'string' || typeof karte !== 'string' || typeof ok !== 'boolean') return 'Ungültig.'
    const p = this.p.get(id)
    const c = p?.clips.find((x) => x.karte === karte)
    if (!p || !c) return 'Diesen Clip gibt es im Studio nicht.'
    const g = typeof grund === 'string' ? grund.replace(/\s+/g, ' ').trim().slice(0, 500) : ''
    if (!ok && !g) return 'Sag kurz, was anders sein soll.'
    c.freigabe = ok ? 'frei' : 'abgelehnt'
    if (g) c.grund = g
    else delete c.grund
    ereignisAnhaengen(p, { at: this.jetzt(), team: p.team, text: ok ? `Du hast „${c.titel}“ freigegeben.` : `Du hast „${c.titel}“ abgelehnt: ${g}`, art: 'du', schritt: 'dreiD' })
    const key = `${id}:${karte}`
    const w = this.wartende.get(key)
    if (w) this.loesen(key, w, ok ? { ok: true } : { ok: false, grund: g })
    this.geaendert(p)
    return ok ? 'Freigegeben.' : 'Abgelehnt.'
  }

  /** Notiz im Verlauf (etwa „Du hast Änderungen geschickt“). */
  notiz(id: string, text: string): void {
    const p = this.p.get(id)
    if (!p) return
    ereignisAnhaengen(p, { at: this.jetzt(), team: p.team, text: text.slice(0, 300), art: 'du' })
    this.geaendert(p)
  }

  entfernen(id: unknown): void {
    if (typeof id !== 'string' || !STUDIO_ID.test(id)) return
    for (const [key, w] of this.wartende) if (key.startsWith(`${id}:`)) this.loesen(key, w, { ok: true })
    this.p.delete(id)
    this.speichern.delete(id)
    rmSync(join(this.d.dir, `${id}.json`), { force: true })
    rmSync(join(this.d.dir, id), { recursive: true, force: true })
    this.d.changed()
  }

  /** Datei eines Kontaktbogens für das Asset-Protokoll (bax-asset://a/studio/<id>/<datei>), sonst null. */
  datei(pathname: string): string | null {
    const m = /^\/studio\/([^/]+)\/([^/]+)$/.exec(pathname)
    if (!m || !STUDIO_ID.test(m[1]) || !/^r\d+-(hook|blatt-\d{2})\.jpg$/.test(m[2])) return null
    const f = join(this.d.dir, m[1], m[2])
    return existsSync(f) ? f : null
  }
}
