# Vorlage: Tutorial-Brief für YouTube

Ersetze alles in <spitzen Klammern>. Überschriften und Reihenfolge bleiben. Länge 2 bis 8 Minuten, Standard 3 bis 5 Minuten.

---

/remotion-best-practices

TUTORIAL (YOUTUBE) · <THEMA>
RUHIGES FORMAT

<Block VORAUSSETZUNGEN aus voraussetzungen_pruefen (format tutorial), darunter „Plan B: …“>

AUFTRAG
Baue im Remotion-Projekt <ordner> in deinem Arbeitsordner die neue Komposition „<Name>“: ein Tutorial in 16:9, <ein Satz>. Nutze die Bausteine in src/bausteine, fehlende (Bauchbinde, Klick-Marker, Zoom auf ein Element) baust du dort wiederverwendbar. Rendere mit remotion_rendern als MP4 mit Ton.
Logo: <immomvp-logo.svg im Video-Projekt | Baustein <ID>>. Ins public-Ordner kopieren, nie nachzeichnen. Fehlt es, melden.

ZIEL
- Aufgabe: <was der Zuschauer in ImmoMVP erledigt>
- Zuschauer: <wer schaut, was er schon kann>
- Ergebnis: <was er am Ende in der Hand hat>
- Kernaussage: <ein Satz: was kann der Zuschauer nach dem Video?>
- Länge: etwa <M> min

TECHNIK (FEST)
- 1920 × 1080 px, 30 fps, etwa <N> Frames = <S> s. Die gemessenen Sprechdateien bestimmen die genaue Länge.
- Alles aus useCurrentFrame() mit interpolate() und spring() (damping 200). Keine CSS-Animationen. Eine Kurve: Easing.bezier(0.33, 1, 0.68, 1), kein Überschwingen.
- Schrift: Inter über @remotion/google-fonts/Inter. Nichts unter 28 px, Bauchbinden und Hinweise mindestens 36 px. Zahlen mit tabular-nums.
- Bühne #121212, Akzentblau #0A84FF für Ring, Klick-Marker und Bauchbinde.
- App-Bildschirm groß in der Mitte, Zoom bis 2,35× auf das angeklickte Element, Ring 2 px Blau mit Schein, Umfeld abgedunkelt.
- Bewegungsunschärfe nur, wenn nötig, mit 4 bis 6 samples.

APP-BILDSCHIRME
<je Bildschirm: Karte (Bild oder Aufnahme), was er zeigt, in welchem Kapitel. Bilder kommen aus canvas_als_bild oder figma_holen, Aufnahmen holt Content mit clip_holen.>

TON
- Erzähler: Stimme <ID aus stimmen_liste>. Je Kapitel eine Datei mit sprache_erzeugen (ordner <ordner>/public, name kapitel-01, kapitel-02 …), alle mit derselben Stimme.
- Musik: <ruhig, freundlich, Instrumente>, ohne Gesang, etwa 20 dB unter der Stimme, lauter nur im Hook und in der Endcard. Mit klang_erzeugen (art musik, ordner <ordner>/public). Der Klang-Baustein der Marke kommt von selbst dazu.
- Geräusche: dezenter Klick auf jedem Klick-Marker, mit klang_erzeugen (art geraeusch).
- Keine Stücke aus dem Netz.

ERZÄHLER
Kernaussage: <ein Satz>
<Je Kapitel unten der Sprechtext am Stück. Er erklärt, was man tut und warum, wie ein Freund, der sich auskennt. Er darf sagen, wo man klickt, aber nicht, was sich im Bild bewegt. Kein „Punkt 1“, „erstens“ oder „Schritt 2“, keine Anführungszeichen, kein „wie du hier siehst“. Am Ende jedes Kapitels <break time="1s" />. Jedes Kapitel unter 2.500 Zeichen.>

KAPITEL
K0 · Hook · 0–<höchstens 10> s
- Bild: <Problem in einem Bild, dann kurz das fertige Ergebnis>
- Sprechtext: <…>

K1 · Einleitung · <von>–<bis> s
- Bild: <was du brauchst, die Kapitel als kurze Liste>
- Sprechtext: <…>

K2 · <Kapitel-Titel, höchstens 40 Zeichen> · <von>–<bis> s
- Bildschirm: <Karte>
- Ablauf: <was in welcher Reihenfolge angeklickt wird, mit Zoom und Klick-Marker>
- Hinweise im Bild: <höchstens 6 Wörter je Hinweis | keine>
- Bauchbinde: <Kapitel-Titel>
- Sprechtext: <…>

K3 · …

K<n> · Rückblick · <von>–<bis> s
- Bild: <die Schritte in Kürze, das Ergebnis noch einmal>
- Sprechtext: <…>

K<n+1> · Aufruf und Endcard · <von>–<bis> s
- Bild: <Aufruf, dann Endcard: Master-Claim „Dein ganzes Portfolio. Ein ruhiges Cockpit.“, darunter immomvp.de>
- Sprechtext: <…>

UNTERTITEL
<eingebrannt (Stil aus marke-immomvp.md) | nicht eingebrannt: Content legt aus den Zeitlisten (*.zeiten.json) eine untertitel.srt neben das Video>

YOUTUBE
- Titel: <höchstens 70 Zeichen, Suchwort zuerst>
- Beschreibung:
  <2 bis 3 Sätze: was man lernt und für wen>

  00:00 <Hook und Einleitung>
  <mm:ss> <Kapitel-Titel>
  <mm:ss> <Kapitel-Titel>
  <mm:ss> <Rückblick>

  30 Tage kostenlos testen: <LINK>
- Kapitelmarken: die erste bei 00:00, mindestens 3, jedes Kapitel mindestens 10 s. Die Zeiten trägt Content nach dem Render aus den gemessenen Kapitelanfängen ein.
- Tags: <5 bis 15, Suchwort zuerst>
- Thumbnail-Idee: <großes Gesicht oder Objekt, höchstens 4 Wörter, Farbe>

FAKTEN
<keine, oder je Zeile ein Fakt:>
F1: <Tatsache wörtlich, wie sie im Video steht oder gesprochen wird>
Jede Tatsache außer den Demo-Zahlen und den Sätzen aus marke-immomvp.md steht hier. Marketing belegt sie mit quellen_belegen, während Content baut.

OFFEN
<fehlende Bildschirmaufnahmen oder Fragen an Thomas | nichts>

PRÜFEN, BEVOR DU RENDERST
1. Standbilder mit npx remotion still <Komposition> out/check-<frame>.png --frame=<frame>, je Kapitel eins. Jedes mit Read ansehen.
2. Prüfen:
   - Der Bildschirm ist groß und scharf, das angeklickte Element ist hervorgehoben.
   - Kein Text ist kleiner als 28 px, die Bauchbinde zeigt den Kapitel-Titel.
   - Die Kapitel beginnen dort, wo die Sprechdatei des Kapitels einsetzt.
   - Nur Demo-Daten im Bild, das Logo ist unverändert.
3. studio_szenen: je Kapitel eine Szene (titel = Kapitel-Titel), unter stimme jede Sprechdatei mit ab, die Musik unter musik.
4. Rendern mit remotion_rendern (projekt <ordner>, komposition <Komposition>). Lange Renders sind in Ordnung.

ABGABE
- Mit video_bewerten (karte von remotion_rendern, brief: <ID dieses Briefs>) bewerten lassen.
- Meldet der Kritiker nur fehlende Quellen, nicht neu rendern: das belegt Marketing. Unter „Offen“ nennen.
- Bei „nachbessern“ umsetzen, neu rendern und wieder bewerten lassen, bis die Mindestlatte erreicht ist. Es gibt keine Grenze für Runden.
- Nennen:
  - Video-Karte und letzte Note
  - die Kapitelmarken mit den gemessenen Zeiten (00:00 Titel …)
  - Beschreibung der Musik, so wie sie erzeugt wurde
  - geänderte Dateien
  - was offen bleibt
