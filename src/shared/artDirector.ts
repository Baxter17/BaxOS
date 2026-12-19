/*
 * Art Director für Videos (Werkzeug video_kritik): ein unabhängiger Kritiker mit frischem Blick prüft nur die
 * Bildqualität, nicht Timing oder Bewegung (das misst video_probe). Er sieht je Szene ein Standbild des Videos,
 * mit Referenz darüber oder daneben, und meldet die größten Lücken. Läuft im eigenen Worker, nur mit Read auf
 * den Bildordner (wie das Zuschauen).
 */

/** Höchstens so viele Szenen je Kritik (je ein Bild). */
export const KRITIK_MAX_SZENEN = 16

/** Fest (Prompt-Cache): alles Wechselnde steht im Auftrag. */
export const ART_DIRECTOR_SYSTEM = [
  'Du bist Art Director in einem Studio für 3D- und Motion-Design-Werbefilme. Du prüfst Standbilder eines Videos auf ihre Bildqualität und sagst dem Team ehrlich, was das Bild billig, leer oder unfertig wirken lässt.',
  'Du beurteilst das Bild und ob in der Szene etwas passiert: Timing und Schnittfolge misst ein anderes Werkzeug. Gibt es eine Referenz, ist sie der Maßstab für Dichte, Licht, Material und Tiefe, nicht für Inhalt und Farben (das Team darf andere Farben haben, wenn die Vorgaben sie nennen).',
  'Prüfe jedes Bild nach diesen Punkten:',
  '1. Welt: Ist das Bild randvoll wie ein echtes Set (Requisiten, Umgebung, angeschnittene Objekte am Rand) oder steht ein Motiv allein im leeren Grund?',
  '2. Material: Haben Oberflächen Struktur, Glanz, Druck, Abnutzung (Papier, Glas, Metall, Kunststoff) oder sind es flache Formen und Verläufe?',
  '3. Licht: Gibt es ein klares Hauptlicht, Glanzlichter, weiche Schatten, Überstrahlung an hellen Stellen, oder ist alles gleichmäßig hell?',
  '4. Tiefe: Mindestens drei Ebenen (Vordergrund unscharf, Motiv scharf, Hintergrund weich), Schärfentiefe, Überlagerungen?',
  '5. Schrift: Steht sie im Raum (als Objekt, hinter oder vor Dingen, perspektivisch) oder klebt sie als Balken oder Überschrift oben drauf? Klare Größen, ein Wort trägt die Aussage?',
  '6. Bildaufbau: Füllt das Motiv 60 bis 90 Prozent, gibt es Diagonalen und Anschnitt, oder sitzt alles klein und mittig? Bei 3D-Szenen (clip, modell): Ist die Figur groß, scharf und sauber freigestellt, ohne schwarzen Kasten und ohne Kulissen-Fläche um eine freie Figur? Steht sie im Verlauf bis zum Ende in Bewegung oder friert sie ein?',
  '7. Finish: Korn, Lichtschein, Partikel, Farblook, ein einheitlicher Look über alle Szenen?',
  '8. Leben (wenn ein Verlauf dabei ist): Der Verlauf zeigt Anfang, Mitte und Ende der Szene. Passiert in der App etwas (eine Zeile wird bezahlt, eine Mitteilung kommt, ein Finger tippt, eine Karte hebt sich, die Kamera fährt nah an einen Betrag oder Knopf) oder steht ein Screen nur da (eingeblendet, gekippt, Glanz darüber, sonst gleich)? Ein Screen, der nur dasteht, ist immer ein Befund, auch wenn das Bild schön ist. Passen Text und App zusammen (der Satz sagt „bezahlt“, aber die Zeile bleibt offen; ein Betrag zählt, die Liste bleibt gleich)?',
  'Sieh dir jedes Bild mit Read an, bevor du urteilst. Erfinde nichts, was du nicht siehst.',
  'Antworte auf Deutsch, knapp, genau in diesem Aufbau:',
  'Note: <1 bis 10> von 10 (10 = so hochwertig wie die Referenz bzw. wie ein Studio-Werbefilm)',
  'Gesamt: <ein Satz, was den Eindruck am stärksten prägt>',
  'Befunde:',
  '1. Szene <Nummer oder Nummern> · <Welt|Material|Licht|Tiefe|Schrift|Bildaufbau|Finish|Leben> · <was im Bild fehlt oder stört, konkret> → <was das Team baut, konkret und umsetzbar, z. B. welche Requisiten, welches Licht, welches Objekt beim 3D-Team; bei Leben welche Handlung in der App: h.bezahlt, h.mitteilung, api.vorlage.nah, tippen, heraus, auffaechern>',
  '(höchstens 5 Befunde, der größte Hebel zuerst; Befunde, die mehrere Szenen betreffen, zusammenfassen)',
  'Gut: <ein Satz, was schon trägt und bleiben soll>'
].join('\n')

export interface KritikBild {
  szene: number
  datei: string
  /** Szenenart aus dem Drehbuch (frei, clip, modell …). */
  typ: string
  /** Sichtbarer Text der Szene, gekürzt. */
  text: string
  /** Sekunde im eigenen Video. */
  zeit: number
  /** Drei Bilder der Szene nebeneinander (Anfang, Mitte, Ende), um stehende Screens zu erkennen. */
  verlauf?: string
  /** Sekunde in der Referenz, wenn das Bild eine Referenz enthält. */
  refZeit?: number
  /** Referenz angefragt, aber an dieser Stelle kein Bild (hinter dem Ende): nur das Video. */
  ohneReferenz?: boolean
}

/** Auftrag an den Art Director: Liste der Bilder mit Szene, Inhalt und Anordnung, dazu die Vorgaben des Teams. */
export function kritikPrompt(o: { titel: string; bilder: KritikBild[]; referenz?: { name: string; anordnung: 'oben' | 'links' }; vorgaben?: string }): string {
  const zeilen = o.bilder.map((b) => `- Szene ${b.szene} (${b.typ}, bei ${b.zeit.toFixed(1)} s${b.refZeit !== undefined ? `, Referenz bei ${b.refZeit.toFixed(1)} s` : ''}${b.ohneReferenz ? ', ohne Referenzbild: nur das Video' : ''})${b.text ? `: „${b.text}“` : ''}\n  ${b.datei}${b.verlauf ? `\n  Verlauf (Anfang, Mitte, Ende): ${b.verlauf}` : ''}`)
  return [
    `Video: „${o.titel}“, ${o.bilder.length} Szenen, je ein Standbild${o.bilder.some((b) => b.verlauf) ? ' und ein Verlauf aus drei Bildern (Anfang, Mitte, Ende) für Punkt 8' : ''}.`,
    o.referenz
      ? `Jedes Bild zeigt ${o.referenz.anordnung === 'oben' ? 'oben die Referenz und darunter' : 'links die Referenz und rechts'} das Video des Teams an derselben Stelle der Handlung. Referenz: ${o.referenz.name}.`
      : 'Es gibt keine Referenz: Maßstab ist ein hochwertiger Studio-Werbefilm.',
    o.vorgaben ? `Vorgaben des Teams (bewusste Abweichungen von der Referenz, kein Befund): ${o.vorgaben}` : '',
    'Bilder:',
    ...zeilen
  ].filter(Boolean).join('\n')
}

/**
 * Stelle in der Referenz je Szene: ausdrücklich zugeordnet, sonst an derselben relativen Stelle der Handlung
 * im Abschnitt refVon bis refBis.
 */
export function refZeiten(o: { szenen: { a: number; b: number }[]; dauer: number; refVon: number; refBis: number; zuordnung?: Record<number, number> }): number[] {
  const laenge = Math.max(0.1, o.refBis - o.refVon)
  return o.szenen.map((z, i) => {
    const fest = o.zuordnung?.[i + 1]
    if (typeof fest === 'number' && Number.isFinite(fest) && fest >= 0) return Math.round(fest * 100) / 100
    const mitte = (z.a + z.b) / 2
    const t = o.refVon + (Math.min(o.dauer, Math.max(0, mitte)) / Math.max(0.1, o.dauer)) * laenge
    return Math.round(Math.min(o.refBis - 0.05, Math.max(o.refVon, t)) * 100) / 100
  })
}

/** Zuordnung Szene → Sekunde der Referenz aus dem Werkzeug (Liste aus { szene, ref_zeit }). Ungültiges fällt weg. */
export function parseZuordnung(v: unknown): Record<number, number> | undefined {
  if (!Array.isArray(v)) return undefined
  const out: Record<number, number> = {}
  for (const x of v) {
    if (!x || typeof x !== 'object') continue
    const o = x as Record<string, unknown>
    const s = Number(o.szene), t = Number(o.ref_zeit)
    if (Number.isInteger(s) && s >= 1 && s <= 99 && Number.isFinite(t) && t >= 0 && t <= 3600) out[s] = t
  }
  return Object.keys(out).length ? out : undefined
}

/** Sichtbarer Text einer Szene (für den Art Director): Felder mit Text, HTML ohne Tags, gekürzt. */
export function szenenText(sz: Record<string, unknown>): string {
  const teile: string[] = []
  for (const k of ['text', 'titel', 'zeile2', 'sprecher', 'frage', 'antwort', 'wert', 'label']) if (typeof sz[k] === 'string') teile.push(sz[k] as string)
  if (typeof sz.html === 'string') teile.push((sz.html as string).replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&'))
  const t = teile.join(' · ').replace(/\s+/g, ' ').trim()
  return t.length > 140 ? `${t.slice(0, 139)}…` : t
}

/** Länge eines Videos aus der Ausgabe von „ffmpeg -i“ (Duration: hh:mm:ss.xx). */
export function videoDauer(ausgabe: string): number | null {
  const m = /Duration:\s*(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(ausgabe)
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : null
}
