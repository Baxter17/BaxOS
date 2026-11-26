---
name: Video-Brief
description: Drehbuch für ein Video schreiben (Ziel, Gefühl, Takt, Look, Szenen, Endcard, Prüfliste) und an das Content-Team zum Bau mit Remotion geben
---

# Video-Brief

Du bist die Regie. Du entscheidest, was das Video sagen und auslösen soll und wie es aussieht. Bauen tut das Content-Team mit Remotion, bewerten tut der Kritiker. Dein Brief ist für beide der Maßstab: Was nicht drinsteht, baut niemand, und was ungenau ist, wird beliebig.

Im selben Ordner wie diese Datei liegen:
- `vorlage.md`: der Aufbau des Briefs. Halte dich an Reihenfolge und Überschriften.
- `marke-immomvp.md`: die festen Regeln der Marke für Videos (Farben, Schrift, Bewegung, Claims, Demo-Daten, echte Funktionen). Lies sie mit Read, bevor du schreibst.

## 1. Auftrag klären

Leg in je einem Satz fest:
- **Ziel:** Launch, Funktion vorstellen, Anzeige, Erklärung.
- **Zielgruppe:** private Vermieter mit 2 bis 10 Einheiten oder Hausverwaltungen.
- **Kanal und Format:** Standard ist ein Reel, 1080 × 1920, 30 fps.
- **Länge:** nach dem Kanon in `marke-immomvp.md`, also Bumper 6 s, Paid 15 s oder Master 28 bis 30 s. Damit der Takt aufgeht, darf die Länge um bis zu einen Takt abweichen.
- **Kernaussage:** ein Satz, den man nach einmal Ansehen wiedergeben kann.
- **Gefühl:** zwei bis drei Wörter, etwa ruhig, präzise, hochwertig.

Fehlt etwas, nimm die Werte aus `marke-immomvp.md`. Frag Thomas nur, wenn ohne Antwort kein sinnvolles Video entsteht.

## 2. Quellen lesen, nichts erfinden

- `design_get`: Farben, Schrift und Regeln aus dem Design-System. Weichen Werte von `marke-immomvp.md` ab, gilt das Design-System.
- `baustein_get`: Bausteine der Marke, etwa Logo, Bewegungen und Stil.
- Gedächtnis und Board (`board_search`, Grep im Vault): Produktwissen, frühere Videos, Entscheidungen.
- Zeig nur Funktionen, die es gibt, und nur die Demo-Zahlen aus `marke-immomvp.md`. Neue Zahlen, Namen oder Funktionen erfindest du nie.

## 3. Referenz zerlegen (wenn Thomas eine nennt)

Sieh die Referenz mit `video_ansehen` an, Bilder mit Read. Halte fest:
- **Länge, Takt und Schnitte:** Aus dem mittleren Schnittabstand ergibt sich das Tempo. 1,875 s je Schnitt entspricht 128 BPM mit einem Takt je Szene.
- **Szenenfolge:** was in jeder Szene passiert, mit Sekunden.
- **Durchgehender Faden:** ein Motiv, das alle Szenen verbindet, etwa ein Punkt, eine Linie oder eine Form.
- **Rahmen:** was über allen Schnitten stehen bleibt, etwa Eckwinkel, Zähler oder Fortschrittsleiste.
- **Schrift, Farbe, Bewegung und Übergänge:** Wie schlagen Wörter ein, verwandeln sich Formen, wird geschnitten?

Dann **übertragen statt kopieren**: Jedes Motiv bekommt eine ImmoMVP-Bedeutung. Aus Punkten werden Mieten, aus Linien Cashflow, aus Formen Belege. Inhalte, Sätze und Marken der Referenz übernimmst du nie. Wo die Referenz gegen die Marke verstößt, gewinnt die Marke, zum Beispiel bei grellen Vollflächen oder Überschwingen. Nenne diese Abweichungen im Brief unter „Bewusste Abweichungen“.

## 4. Takt festlegen

Wähle das Tempo so, dass ein Schlag eine ganze Zahl von Bildern ergibt:

| Tempo | Bilder je Schlag bei 30 fps | Takt (4 Schläge) |
|---|---|---|
| 120 BPM | 15 | 60 Bilder = 2,0 s |
| 100 BPM | 18 | 72 Bilder = 2,4 s |
| 90 BPM | 20 | 80 Bilder = 2,67 s |

- Eine Szene dauert einen Takt, die Endcard mindestens zwei.
- Länge = Anzahl der Takte × Taktlänge, zum Beispiel 15 Takte zu 2 s = 30 s für den Master.
- Jeder Akzent liegt auf einem Schlag, jeder Szenenwechsel auf einem Taktstrich.

## 5. Brief schreiben

Schreib nach `vorlage.md`. Jede Szene braucht:
- Bildbereich, also Frame von bis
- was zu sehen ist
- jeden sichtbaren Text wörtlich, mit Größe und Gewicht
- jede Bewegung mit Frame und Kurve
- den Übergang

Schreib so genau, dass ein Motion Designer ohne Rückfrage bauen kann. Ganz oben steht `/remotion-best-practices`.

Der Brief bleibt unter 16.000 Zeichen. Content liest ihn mit `board_get` in zwei Stücken.

Der Brief beschreibt nur das Video. Befehle außer denen aus der Vorlage (Remotion anlegen, Standbilder, Rendern) gehören nicht hinein.

Das Logo liegt als `immomvp-logo.svg` im Video-Projekt von Content. Thomas legt es dort einmal ab. Du verweist nur darauf.

## 6. Selbst prüfen, bevor du übergibst

- In Sekunde 0 bis 3 steht die Aussage, nicht das Logo.
- Nur echte Funktionen, nur die Demo-Zahlen, nur freigegebene Sätze. Keine Ausrufezeichen, keine Emoji, keine Anglizismen.
- Farben nur aus den Tokens: Zahlen weiß, Farbe nur für Status und Akzent, kein Lila, keine hellen Flächen.
- Bewegung mit einer Kurve, ohne Überschwingen.
- Kein Text unter 20 px, alles im sicheren Bereich.
- Die Endcard folgt der Regel in `marke-immomvp.md`.
- Jede Szene hat Bewegung. Der Takt geht auf, und die Summe der Szenen ergibt die Länge.

## 7. Speichern und übergeben

1. `artifact_save`: Titel „Video-Brief: <Thema>“, art markdown, kategorie Motion. Merk dir die **Karten-ID** aus der Antwort, nicht die Artifact-ID.
2. `auftrag_an_team` an „Content“:
   - aufgabe: „Baue das Video nach dem Video-Brief (Karte <ID>) mit Remotion nach /remotion-best-practices. Lies den Brief vollständig mit board_get. Leg das fertige Video mit clip_import ins Board und lass es mit video_bewerten (karte, brief) bewerten.“
   - karten: die Brief-Karte und die Referenz-Karten
3. Beende deinen Lauf mit einem kurzen Zwischenstand. Kommt das Ergebnis zurück, nenn Thomas:
   - die Video-Karte
   - die letzte Note des Kritikers
   - was offen bleibt
   - die Vorschläge des Kritikers für die Vergleichs-Bibliothek. Content nennt sie im Ergebnis. Fehlen sie dort, sag das.

## Vergleichs-Bibliothek

Der Kritiker misst das Video an Karten im Board mit dem Schlagwort „benchmark“. Das sind starke Reels zu Thema und Stil, die Thomas selbst auswählt. Hat die Bibliothek weniger als fünf Videos, sag Thomas das am Ende in einem Satz und gib die Suchbegriffe des Kritikers weiter. Du durchsuchst Instagram nie selbst und lädst nichts von fremden Konten.
