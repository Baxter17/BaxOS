# Vorlage: Video-Brief für ein Motion-Design-Reel

Ersetze alles in <spitzen Klammern>. Überschriften und Reihenfolge bleiben. Die Länge richtest du nach dem Kanon in `marke-immomvp.md`: Bumper 6 s, Paid 15 s oder Master 28 bis 30 s.

---

/remotion-best-practices

VIDEO-BRIEF · <THEMA>
<Diese Zeile löschen. Nur wenn Thomas ausdrücklich ein ruhiges Format verlangt hat, steht hier die Markierung für ruhige Formate aus dem Skill.>

AUFTRAG
Baue in deinem Arbeitsordner ein Remotion-Projekt und darin die Komposition „<Name>“: ein Motion-Design-Reel, <ein Satz>. Rendere es als MP4 mit Ton.
Gibt es noch kein Remotion-Projekt und ist der Arbeitsordner ein eigenes Video-Projekt (keine andere App), leg eins an mit: npx create-video@latest --yes --blank --no-tailwind <ordner>
Logo: <immomvp-logo.svg im Video-Projekt | Baustein <ID>>. Ins public-Ordner kopieren, nie nachzeichnen. Fehlt es, melden.

ZIEL UND GEFÜHL
- Ziel: <Launch | Funktion | Anzeige>
- Kernaussage: <ein Satz>
- Gefühl: <zwei bis drei Wörter>

IDEE
<Drei bis fünf Sätze: der durchgehende Faden (Motiv, das jede Szene verbindet und im Logo landet), die Aussage und woher die Energie kommt.>

STIL AUS DER BIBLIOTHEK
- Grundlage: <Karten-IDs der Referenz und der angesehenen Vergleichsvideos>
- Schnitt: Median alle <X> s. Dieses Video schneidet alle <Y> s, harte Schnitte auf <Schlägen | Taktstrichen>.
- Hook-Muster: <was in der ersten Sekunde passiert>
- Techniken, die wir übernehmen: <etwa Typo-Schläge, Formverwandlungen, Partikel, Laufschrift, Masken, Farbflächen im Wechsel, Kamera, Bewegungsunschärfe>
- Farbwelt: <etwa dunkel mit Vollflächen in Blau, Weiß und einer kräftigen Zweitfarbe>
- Bildaufbau und Schrift: <etwa randvoll, Schlagwörter 140 bis 220 px>

TECHNIK (FEST)
- 1080 × 1920 px, 30 fps, <N> Frames = <S> s.
- Takt: <120> BPM. 1 Schlag = <15> Frames, 1 Takt = <60> Frames. Auf jedem Schlag passiert etwas.
- Alles aus useCurrentFrame() mit interpolate() und spring(). Keine CSS-Animationen. Zufall nur mit random('name').
- Schrift: Inter über @remotion/google-fonts/Inter, Gewichte 400 bis 900. Schlagwörter 140 bis 220 px, Nebentexte mindestens 32 px. Zahlen mit tabular-nums.
- Bewegungsunschärfe mit @remotion/motion-blur an allen schnellen Bewegungen.
- Kein Bild steht länger als 1 s still. Die ganze Fläche ist genutzt.

TON
- Musik: <Charakter>, etwa <BPM> BPM. Suchbegriffe für musik_suchen: „<…>“, „<…>“. Mit musik_holen nach <ordner>/public/ holen und mit <Audio> einbinden, Schnitte auf den Schlägen.
- Akzente: <Whoosh oder Hit auf Schnitt X, Y>. Suchbegriffe für Geräusche: „<…>“.
- Die Namensnennung des Stücks gehört ins Ergebnis.

MARKE
- Fest: Logo unverändert, Inter, Akzentblau #0A84FF als Signatur, nur freigegebene Sätze, keine erfundenen Funktionen oder Zahlen.
- Frei: <welche kräftigen Farben, harte Schnitte, Überschwingen, Kamera>
- Bausteine, die gelten: <Logo-Baustein … | keine>. Alle anderen Bausteine gelten für dieses Reel nicht.

SZENEN
S1 · Frame <von>–<bis> · Hook
<Bildidee in einem Satz. Texte wörtlich mit Größe. Was auf welchem Schlag (Frame) passiert. Schnitt.>

S2 · …

S<n> · Frame <von>–<bis> · Endcard
<Faden landet im Logo. Master-Claim „Dein ganzes Portfolio. Ein ruhiges Cockpit.“, darunter immomvp.de. Auch hier bewegt sich etwas bis zum letzten Frame.>

PRÜFEN, BEVOR DU RENDERST
1. Standbilder mit npx remotion still <Komposition> out/check-<frame>.png --frame=<frame> bei <Frames, je Szene eins>. Jedes mit Read ansehen.
2. Prüfen:
   - Jedes Bild ist randvoll, nichts ist abgeschnitten.
   - Kein Text ist kleiner als 20 px, Schlagwörter sind groß.
   - Auf jedem Schlag passiert etwas.
   - Der Faden ist sichtbar.
   - Das Logo ist unverändert.
3. Beheben und noch einmal prüfen.
4. Rendern: npx remotion render <Komposition> out/<datei>.mp4 --codec=h264 --crf=18

ABGABE
- Die MP4 mit clip_import (pfad) ins Board legen.
- Mit video_bewerten (karte, brief: <ID dieses Briefs>) bewerten lassen.
- Bei „nachbessern“ umsetzen, neu rendern und noch einmal bewerten, höchstens zwei Bewertungen.
- Nennen:
  - Video-Karte und letzte Note
  - Namensnennung der Musik
  - geänderte Dateien
  - was offen bleibt
  - die Vorschläge des Kritikers für die Vergleichs-Bibliothek
