# Vorlage: Video-Brief

Ersetze alles in <spitzen Klammern>. Überschriften und Reihenfolge bleiben.

Beispielwerte stammen aus dem ersten ImmoMVP-Launch-Video (9:16, 30 fps, 120 BPM, 18 s). Die Länge richtest du nach dem Kanon in `marke-immomvp.md`.

---

/remotion-best-practices

VIDEO-BRIEF · <THEMA>

AUFTRAG
Baue in deinem Arbeitsordner ein Remotion-Projekt und darin die Komposition „<Name>“: <ein Satz, was für ein Video>. Rendere es als MP4.
Gibt es noch kein Remotion-Projekt und ist der Arbeitsordner ein eigenes Video-Projekt (keine andere App), leg eins an mit: npx create-video@latest --yes --blank --no-tailwind <ordner>
Das Logo liegt als immomvp-logo.svg im Video-Projekt. Kopiere es nach <ordner>/public/. Fehlt es, melde das, statt ein Logo zu bauen.

ZIEL UND GEFÜHL
- Ziel: <Launch | Funktion | Anzeige | Erklärung>
- Zielgruppe: <…>
- Kernaussage: <ein Satz>
- Gefühl: <zwei bis drei Wörter>

IDEE
<Drei bis fünf Sätze: der durchgehende Faden, zum Beispiel „Ein blauer Punkt wird Satzpunkt, Datenpunkt, Linienspitze und landet im Logo“, und woher die Energie kommt.>

TECHNIK (FEST)
- <1080 × 1920> px, <30> fps, <540> Frames = <18> s.
- Takt: <120> BPM. 1 Schlag = <15> Frames, 1 Takt = <60> Frames.
- Alles aus useCurrentFrame() mit interpolate() und spring(). Keine CSS-Animationen. Zufall nur mit random('name').
- Aufbau: src/<name>/<Name>.tsx (Sequenzen), brand.ts (Farben, Kurve, Maße), Hud.tsx (Rahmen), je Szene eine Datei.
- Schrift: Inter über @remotion/google-fonts/Inter, Gewichte 400, 600, 700, 800, Zahlen mit tabular-nums.
- Logo nur als <Img src={staticFile('immomvp-logo.svg')} />, nie nachzeichnen. Fehlt die Datei, melden.
- Bewegungsunschärfe (@remotion/motion-blur) nur an den schnellen Stellen: <welche>.
- Musik optional: public/musik.mp3, sonst ohne Ton.

MARKE (VERBINDLICH)
<Die Werte aus marke-immomvp.md bzw. design_get, als Liste für brand.ts: Flächen, Text, Akzent, Status, Kurve, Verbote, Texte, sicherer Bereich.>

DURCHGEHENDER RAHMEN
<Was über alle Schnitte stehen bleibt: Eckwinkel, Labels oben, Schlaganzeige, Fortschritts-Rail, Bildzähler, Korn. Mit Position, Größe und Farbe.>

ÜBERGÄNGE
<Zum Beispiel: Wechsel genau auf dem Taktstrich, Dissolve 9 Frames je Seite (Deckkraft, translateY 26 px, Scale 0,984 → 1), der Faden läuft scharf durch.>

SZENEN
S1 · Frame <von>–<bis> · <Name>
<Bild, Texte wörtlich mit Größe und Gewicht, Bewegungen mit Frame, Übergang.>

S2 · …

S<n> · Frame <von>–<bis> · Endcard
<Nach der Endcard-Regel aus marke-immomvp.md.>

BEWUSSTE ABWEICHUNGEN
<Wo du von der Referenz abweichst und warum (Marke), oder „keine“.>

PRÜFEN, BEVOR DU RENDERST
1. Standbilder mit npx remotion still <Komposition> out/check-<frame>.png --frame=<frame> bei <Frames, je Szene eins>. Jedes mit Read ansehen.
2. Prüfen:
   - Nichts ist abgeschnitten, alles liegt im sicheren Bereich.
   - Kein Text ist kleiner als 20 px.
   - Zahlen sind weiß, Farbe steht nur für Status und Akzent.
   - Der Faden ist sichtbar.
3. Beheben und noch einmal prüfen.
4. Rendern: npx remotion render <Komposition> out/<datei>.mp4 --codec=h264 --crf=18

ABGABE
- Die MP4 mit clip_import (pfad) ins Board legen.
- Mit video_bewerten (karte, brief: <ID dieses Briefs>) bewerten lassen.
- Bei „nachbessern“ umsetzen, neu rendern und noch einmal bewerten, höchstens zwei Bewertungen.
- Nennen: Video-Karte, letzte Note, geänderte Dateien, was offen bleibt und die Vorschläge des Kritikers für die Vergleichs-Bibliothek.
