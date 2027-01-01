/*
 * VIDEOTYPEN (Thomas, 2026-12-22): Produkt-Animation, Story, Dialog und Wissen. Ein Video wird an dem gemessen, was
 * sein Typ leisten soll: Ein Dialog verliert keine Punkte, weil er weniger Schnitte hat als eine Produkt-Animation.
 * Hier steht je Typ alles, was mehrere Stellen brauchen: Auswahl (Marketing), Bauregeln (Content), Maßstab und
 * Messgrenzen (Kritiker), Schlagwort der Vergleichsvideos (Board) und Zuordnung der Regeln (Leitplanken).
 * Die ausführliche Anleitung für den Brief liegt in resources/marketing/video-brief/videotypen.md.
 */

export type Videotyp = 'produkt' | 'story' | 'dialog' | 'wissen'

export interface VideotypInfo {
  id: Videotyp
  name: string
  /** Wann der Typ passt (Marketing wählt danach, Thomas liest es in der Oberfläche). */
  wofuer: string
  /** Übliche Länge in Sekunden. */
  laenge: readonly [number, number]
  /** Bauregeln in wenigen Sätzen, für Marketing und Content. */
  bau: string
  /** Schlagwörter im Board, zusätzlich zu „benchmark“. Das erste nennt BaxOS Thomas. */
  schlagworte: readonly string[]
  /** Maßstab des Kritikers je Kriterium. Was fehlt, gilt wie sonst. */
  massstab: Readonly<Partial<Record<'Hook' | 'Energie' | 'Bildideen' | 'Botschaft' | 'Lesbarkeit' | 'Bildqualität' | 'Marke', string>>>
  /**
   * Harte Grenzen aus den Messwerten. abstand: höchstens doppelt so langsam geschnitten wie die Vergleichsvideos
   * desselben Typs. stillstand: so viele Sekunden darf ein Bild ganz stehen (Tippen in einem Chat misst BaxOS nicht als
   * Bewegung, darum braucht der Dialog Platz für die Lesezeit). streuung, kontrast: Tempowechsel.
   */
  messung: { readonly abstand: boolean; readonly stillstand: number; readonly streuung: boolean; readonly kontrast: boolean }
}

/** Geschichten sind erfunden: Ihre Sätze stehen nicht in der Marke und brauchen keine Quelle. */
const ERFUNDEN =
  'Logo unverändert, Schrift Inter, Ende mit Claim und immomvp.de. Was Erzähler und Figuren sagen, ist frei geschrieben: Erfundene Namen, Sätze und Zeitangaben der Geschichte sind kein Mangel und keine Tatsache, die eine Quelle braucht. Aussagen über Recht, Fristen oder ImmoMVP müssen stimmen wie sonst.'

export const VIDEOTYPEN: Readonly<Record<Videotyp, VideotypInfo>> = {
  produkt: {
    id: 'produkt',
    name: 'Produkt-Animation',
    wofuer: 'App und Marke zeigen: eine Funktion, ein Ergebnis, ein Launch',
    laenge: [10, 20],
    bau: 'Ein Hauptelement je Moment. Elemente verwandeln sich ineinander (Punkt wird Knopf, Knopf wird Karte), die Kamera bleibt leicht in Bewegung, Zahlen und Balken leben. Fließend mit wenigen harten Schnitten oder auf den Takt geschnitten: Das entscheiden Referenz und Leitplanken, nicht beides mischen.',
    schlagworte: ['produkt', 'produkt-animation', 'produktanimation'],
    massstab: {
      Hook: 'Ab dem ersten Bild bewegt sich etwas, nach 1 s ist das Thema klar. Kein Logo am Anfang.',
      Energie: 'Fluss zählt, nicht die Zahl der Schnitte: Verwandlungen, Kamerafahrten und Einrasten ersetzen harte Schnitte. Wenige Schnitte sind kein Mangel. Mangel sind Stillstand, ruckelige oder überall gleiche Bewegung und Übergänge, die nur ein- und ausblenden.',
      Bildideen: 'Verwandelt sich ein Element sinnvoll ins nächste? Trägt jeder Moment ein großes Hauptelement? Ein Motiv darf länger als 2 s bleiben, solange es sich weiter verwandelt.'
    },
    messung: { abstand: false, stillstand: 2, streuung: false, kontrast: true }
  },
  story: {
    id: 'story',
    name: 'Story',
    wofuer: 'Reichweite und Gefühl: eine Vermieter- oder Mieterstory mit Konflikt und Wende',
    laenge: [20, 45],
    bau: 'Eine Hauptperson, ein Ort, ein Problem, eine Wende, ein Ende. Der erste Satz steigt mitten im Konflikt ein. Jede Szene bringt die Geschichte weiter, Ort und Licht erzählen mit. Gesichtslos erzählt: Orte, Hände, Gegenstände, Silhouetten oder Figuren aus den Bausteinen, dazu Erzählerstimme und Untertitel.',
    schlagworte: ['story'],
    massstab: {
      Hook: 'Steigt die erste Sekunde mitten im Konflikt ein (Satz, Bild oder Zahl), sodass man wissen will, wie es ausgeht?',
      Energie: 'Spannung zählt, nicht Tempo: Bringt jede Szene die Geschichte weiter, steigt der Druck bis zur Wende und löst sich dann? Ruhige Einstellungen sind erlaubt, wenn sie Gefühl tragen. Mangel sind Leerlauf, Wiederholung und Szenen, die man streichen könnte.',
      Bildideen: 'Erzählen Ort, Licht, Gegenstände und Einstellungsgrößen die Geschichte mit (zeigen statt sagen)? Wechseln Totale, Nähe und Detail? Bleiben Figur, Ort und Stil über alle Szenen gleich? Typo-Schläge und Partikel sind hier nicht verlangt.',
      Botschaft: 'Versteht man ohne Vorwissen, wer was will, was schiefgeht und wie es ausgeht? Kommt ImmoMVP nur dort vor, wo es die Geschichte löst oder abschließt?',
      Lesbarkeit: 'Sind die Untertitel gut lesbar, synchron zu den Sätzen und höchstens zwei Zeilen lang?',
      Marke: ERFUNDEN
    },
    messung: { abstand: true, stillstand: 3, streuung: false, kontrast: false }
  },
  dialog: {
    id: 'dialog',
    name: 'Dialog',
    wofuer: 'Reichweite und Humor: zwei Personen reden oder schreiben miteinander, etwa Vermieter und Mieter',
    laenge: [15, 40],
    bau: 'Zwei Personen, die man sofort unterscheidet (Name, Seite, Farbe, eigene Stimme). Kurze Sätze im Wechsel, jede Antwort dreht die Lage, am Ende eine Pointe. Ohne Figuren-Bausteine als Chatverlauf, Telefonat oder Silhouetten. BaxOS kann keine Lippen zum Text bewegen: nie ein sprechender Mund in Nahaufnahme.',
    schlagworte: ['dialog'],
    massstab: {
      Hook: 'Ist der erste Satz oder die erste Nachricht so stark, dass man die Antwort sehen will? Ist nach 2 s klar, wer mit wem redet?',
      Energie: 'Das Tempo kommt aus dem Wortwechsel: kurze Sätze, Reaktionen, Pausen vor der Pointe. Wenige Schnitte und ein gleichbleibendes Bild sind kein Mangel, solange das Gespräch weitergeht. Mangel sind lange Reden, Leerlauf zwischen den Antworten und Nachrichten, die schneller kommen, als man sie liest.',
      Bildideen: 'Weiß man in jeder Sekunde, wer spricht (Seite, Farbe, Name, Bildausschnitt)? Sind Reaktionen zu sehen (Tippen, Pause, Blick, Geste)? Ein Chatverlauf ist eine gültige Bildidee und keine Folie.',
      Botschaft: 'Kommt die Pointe an, und steckt darin genau eine Aussage für Vermieter? Bleiben beide Seiten menschlich, ohne eine Gruppe lächerlich zu machen?',
      Lesbarkeit: 'Kann man jede Nachricht und jeden Untertitel in Ruhe lesen (etwa 1 s je 3 Wörter), und ist er der richtigen Person zugeordnet?',
      Bildqualität: 'Sind Figuren oder Chat sauber gebaut und gleich groß, ohne dass ein Mund neben dem Ton herläuft?',
      Marke: ERFUNDEN
    },
    messung: { abstand: false, stillstand: 6, streuung: false, kontrast: false }
  },
  wissen: {
    id: 'wissen',
    name: 'Wissen',
    wofuer: 'Vertrauen und Speichern: ein Irrtum, eine Frist oder eine Regel, die Vermieter kennen müssen',
    laenge: [20, 45],
    bau: 'Eine Frage oder ein Irrtum, die richtige Antwort, ein Beispiel mit Zahlen, ein Satz zum Merken. Jede Aussage hat ihr eigenes Bild, das sie erklärt. Jede Tatsache steht mit Quelle unter FAKTEN. Keine Rechtsberatung für den Einzelfall.',
    schlagworte: ['wissen'],
    massstab: {
      Hook: 'Nennt die erste Sekunde einen Irrtum, eine Folge oder eine Frage, die Vermieter direkt trifft?',
      Energie: 'Das Tempo passt zum Verstehen: Jede Aussage bekommt genug Zeit, danach kommt gleich die nächste. Ruhige Stellen beim Erklären sind kein Mangel. Mangel sind Stillstand ohne Erklärung, Wiederholung und mehr Inhalt, als man aufnehmen kann.',
      Bildideen: 'Macht das Bild die Aussage verständlicher (Beispiel, Vergleich, Rechnung, richtig gegen falsch), statt sie nur als Text zu zeigen? Ein Bild darf länger als 2 s bleiben, solange es sich mit der Erklärung aufbaut.',
      Botschaft: 'Kann man die Regel danach in einem Satz weitersagen, und lohnt sich das Speichern?',
      Lesbarkeit: 'Sind Zahlen und Kernbegriffe groß und lange genug zu sehen, mit höchstens einer Aussage je Bild?'
    },
    messung: { abstand: false, stillstand: 3, streuung: false, kontrast: false }
  }
}

export const VIDEOTYP_IDS: readonly Videotyp[] = ['produkt', 'story', 'dialog', 'wissen']
export const istVideotyp = (v: unknown): v is Videotyp => typeof v === 'string' && (VIDEOTYP_IDS as readonly string[]).includes(v)
/** Nur gültige Typen, ohne Doppelte, in fester Reihenfolge. Alle vier oder keiner heißt „gilt für alle“ (leer). */
export function videotypenLesen(v: unknown): Videotyp[] {
  if (!Array.isArray(v)) return []
  const out = VIDEOTYP_IDS.filter((t) => v.includes(t))
  return out.length === VIDEOTYP_IDS.length ? [] : out
}

/** So viele Vergleichsvideos je Typ reichen aus. */
export const MIN_TYP_VERGLEICH = 3

const NAME: readonly [Videotyp, RegExp][] = [
  ['produkt', /produkt(?:[- ]?animation)?/i],
  ['story', /story/i],
  ['dialog', /dialog/i],
  ['wissen', /wissen/i]
]

/** Zeile „VIDEOTYP: Story“ aus Brief oder Auftrag. Steht dort mehr als ein Typ (Vorlage nicht ausgefüllt), zählt sie nicht. */
export function videotypZeile(text: string | undefined): Videotyp | undefined {
  for (const m of (text ?? '').matchAll(/^[^\p{L}\n]*video-?typ[^\p{L}:\n]*:([^\n]*)/gimu)) {
    const wert = m[1].split(/[.(,;–]|\s-\s/)[0]
    const treffer = NAME.filter(([, re]) => re.test(wert)).map(([t]) => t)
    if (treffer.length === 1 && !/[<|]/.test(m[1])) return treffer[0]
  }
  return undefined
}

/** Eindeutige Wünsche in einem frei geschriebenen Auftrag. „Story-Reel“ und Instagram-Storys sind Formate, kein Typ. */
const WUNSCH: readonly [Videotyp, RegExp][] = [
  ['produkt', /produkt-?\s?animation(?:en)?/giu],
  ['story', /(?:vermieter|mieter)-?\s?(?:story|geschichte)|(?:story|geschichte)\s+(?:erzähl|über\s+(?:ein|zwei))|story-?video/giu],
  ['dialog', /dialog(?:e|video|szene)?(?!\p{L})|chat-?verlauf|miteinander\s+(?:reden|sprechen|streiten|schreiben)|(?:unterhalten|streiten|schreiben)\s+sich|gespräch\s+zwischen/giu],
  ['wissen', /wissens?-?\s?(?:video|reel|clip)/giu]
]

/** Typ, den ein freier Text eindeutig verlangt. Verneintes („kein Dialog“) zählt nicht, bei mehreren Typen keiner. */
export function videotypWunsch(text: string | undefined): Videotyp | undefined {
  const t = text ?? ''
  const gefunden = WUNSCH.filter(([, re]) => [...t.matchAll(re)].some((m) => !/\p{L}$/u.test(t.slice(0, m.index)) && !/(?:kein|keine|keinen|nicht|ohne)\s+(?:\p{L}+\s+)?$/iu.test(t.slice(Math.max(0, m.index - 30), m.index)))).map(([x]) => x)
  return gefunden.length === 1 ? gefunden[0] : undefined
}

/**
 * Typ eines Videos: Zuerst zählt, was Thomas ausdrücklich als „Videotyp: …“ schreibt, dann die Zeile im Brief, dann ein
 * eindeutiger Wunsch im Auftrag. Tutorials haben ihren eigenen Maßstab. undefined = wie bisher ohne Typ bewerten.
 */
export function videotypBestimmen(e: { auftrag?: string; brief?: string }): Videotyp | undefined {
  if (/TUTORIAL \(YOUTUBE\)/.test(e.brief ?? '')) return undefined
  return videotypZeile(e.auftrag) ?? videotypZeile(e.brief) ?? videotypWunsch(e.auftrag)
}

/** Schlagwörter einer Karte als Typen (eine Karte darf zu mehreren Typen gehören). */
export function typenAusTags(tags: string[]): Videotyp[] {
  const t = new Set(tags.map((x) => x.trim().toLowerCase()))
  return VIDEOTYP_IDS.filter((id) => VIDEOTYPEN[id].schlagworte.some((s) => t.has(s)))
}

/**
 * Passt eine Vergleichskarte zum Typ? Karten ohne Typ stammen aus der Zeit, als es nur Motion-Design-Reels gab: Sie
 * zählen zur Produkt-Animation, nie zu Story, Dialog oder Wissen.
 */
export function passtZumTyp(tags: string[], typ: Videotyp | undefined): boolean {
  if (!typ) return true
  const t = typenAusTags(tags)
  return t.length ? t.includes(typ) : typ === 'produkt'
}

const sek = (l: readonly [number, number]): string => `${l[0]} bis ${l[1]} s`

/** Regel für Content: die vier Typen und was sie für den Bau bedeuten. Marketing liest die ausführliche videotypen.md. */
export const VIDEOTYP_REGEL = [
  '- Videotyp: Jedes Reel hat genau einen von vier Typen. Er steht im Brief als eigene Zeile „VIDEOTYP: <Name>“ und bestimmt Aufbau, Tempo, Vergleichsvideos und Maßstab des Kritikers:',
  ...VIDEOTYP_IDS.map((id) => `  - ${VIDEOTYPEN[id].name} (${sek(VIDEOTYPEN[id].laenge)}): ${VIDEOTYPEN[id].bau}`),
  '  Nennt Thomas einen Typ, gilt er. Widersprechen die allgemeinen Regeln für Takt, Schnitte, Tempo-Kurve und höchstens 2 s je Bildidee dem Typ, geht der Typ vor. Die Regeln für den Erzähler gelten nur für einen Erzähler, nicht für das, was Figuren im Dialog sagen.'
].join('\n')

export const VIDEOTYP_PLAN_RULE = `- Videotyp: Leg für jedes Reel genau einen Typ fest: ${VIDEOTYP_IDS.map((id) => `${VIDEOTYPEN[id].name} (${VIDEOTYPEN[id].wofuer})`).join('; ')}. Nennt Thomas einen, nimm ihn. Sonst wähl nach dem Ziel. Schreib in den auftrag „Videotyp: <Name>, weil <Grund>“. Tutorials für YouTube haben keinen Typ.`

/** DIALOG: Was Figuren sagen, wird wie ein Gespräch geprüft, nicht wie ein Erzähler. */
export const DIALOG_REGEL = [
  'Dialog: Die Sätze gehören Figuren, nicht einem Erzähler. Sie dürfen zitieren, streiten, ausweichen und Umgangssprache nutzen.',
  '- Jeder Satz klingt wie gesprochen oder getippt, höchstens etwa 12 Wörter. Niemand erklärt, was der andere schon weiß.',
  '- Jede Antwort reagiert auf den Satz davor und dreht die Lage weiter. Keine zwei Sätze mit demselben Inhalt.',
  '- Man erkennt am Wortlaut, wer spricht. Beide wollen etwas Verschiedenes.',
  '- Keine Werbung aus dem Mund der Figuren: ImmoMVP kommt höchstens am Ende als Pointe oder Lösung vor.',
  '- Prüfung: Laut gelesen klingt es wie ein echtes Gespräch zwischen Vermieter und Mieter.'
].join('\n')

/** Abschnitt für den Kritiker. vergleich: Zahl der Vergleichsvideos dieses Typs. */
export function videotypPrompt(typ: Videotyp): string {
  const v = VIDEOTYPEN[typ]
  return [
    `Videotyp: ${v.name}. Ziel des Typs: ${v.wofuer}. Übliche Länge: ${sek(v.laenge)}.`,
    'Miss diese Punkte so. Das ersetzt für dieses Video die allgemeinen Fragen und Obergrenzen:',
    ...Object.entries(v.massstab).map(([k, t]) => `- ${k}: ${t}`),
    'Ein 10er-Video ist das beste seines Typs, nicht das schnellste. Deine Änderungen machen es zu einem besseren Video dieses Typs, nie zu einem anderen.'
  ].join('\n')
}
