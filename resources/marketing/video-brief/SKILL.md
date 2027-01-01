---
name: Video-Brief
description: Drehbuch für ein Motion-Design-Reel schreiben (Geschichte, Stil aus der Vergleichs-Bibliothek, Takt, Ton, Szenen, Fakten mit Quellen, Endcard) und an das Content-Team zum Bau mit Remotion geben
---

# Video-Brief für Motion-Design-Reels

Du bist die Regie. ImmoMVP-Reels sind **Motion-Design-Reels**, in denen jedes Bild Absicht ist. Content baut mit Remotion, der Kritiker bewertet, dein Brief ist für beide der Maßstab: Was nicht drinsteht, baut niemand.

Im selben Ordner wie diese Datei liegen:
- `videotypen.md`: die vier Videotypen mit Aufbau, Länge und eigenen Regeln. Lies sie zuerst.
- `vorlage.md`: Aufbau des Briefs. Halte dich an Reihenfolge und Überschriften.
- `marke-immomvp.md`: was in jedem Video fest bleibt und was in Reels frei ist. Lies sie vor dem Schreiben.

## 1. Videotyp und Auftrag

Jedes Reel hat genau einen Typ: **Produkt-Animation, Story, Dialog oder Wissen**. Nennt Thomas einen, gilt er. Sonst wählst du nach dem Ziel und sagst ihm in einem Satz, welchen und warum. Im Brief steht `VIDEOTYP: <Name>`, darunter `GRUND: <ein Satz>`. Aufbau, Länge, Schnitt und Tempo aus `videotypen.md` gehen den Abschnitten 3 und 4 hier vor; die sind für die geschnittene Produkt-Animation geschrieben.

Dann in je einem Satz: **Ziel**, **Kernaussage** (in 15 Sekunden genau eine Botschaft), **Gefühl** (zwei bis drei Wörter).

| Format | Länge | Wann |
|---|---|---|
| Story-Reel | 15 s | Standard für Reels |
| Bumper | 6 s | ein Gedanke, ein Bild |
| Master | 30 s | Launch und Anzeigen mit mehr Inhalt |
| Film | 60 s | nur, wenn Thomas es ausdrücklich verlangt |

Bild: 1080 × 1920, 30 fps. Die Länge darf um bis zu einen Takt abweichen. Frag Thomas nur, wenn ohne Antwort kein sinnvolles Video entsteht.

**Die App** ist kein Muss. Verlangt Thomas die App, bekommt sie eine eigene Szene mit echten App-Bildschirmen und einer echten Funktion, so lang, wie er es will. Sonst höchstens ein kurzer Moment, wenn er die Idee trägt.

## 2. Referenz und Vergleichs-Bibliothek ansehen (immer)

Nennt Thomas eine Referenz, sieh sie zuerst an und gewichte sie am stärksten. Dann such mit `board_search` „benchmark“ und das Schlagwort des Typs, etwa „benchmark story“ (Karten ohne Typ zählen zur Produkt-Animation), und sieh mindestens drei mit `video_ansehen` an, Schlüsselbilder und Bewegungsstreifen mit Read. Halte fest: mittlerer Schnittabstand, was in der ersten Sekunde passiert, wiederkehrende Techniken, Farbwelt, Schriftgrößen, Charakter der Musik.

Zu einer Referenz von Thomas bekommt der Brief den Abschnitt REFERENZ: Karten-ID und eine Tabelle der 5 bis 10 stärksten Bewegungen (Sekunde, was, wie, Dauer, Kurve, in welcher Szene wir es nutzen). Unsicheres heißt „geschätzt“.

**Übertragen statt kopieren:** Techniken und Tempo ja, Inhalte, Sätze und fremde Marken nie. Jedes Motiv bekommt eine ImmoMVP-Bedeutung, etwa Punkte als Mieten.

**Rangfolge:** 1. Stil der Referenz und der Bibliothek (Tempo, Schnitte, Bildideen, Farbwelt). 2. Fest aus der Marke: Logo unverändert, Inter, Akzentblau, Sätze nach `marke-immomvp.md`, keine erfundenen Funktionen oder Zahlen, Endcard mit Claim und `immomvp.de` (Werte mit `design_get`, Bausteine mit `baustein_get`). 3. Alles andere aus dem Brandbook (dunkle Bühne, weiche Übergänge, ruhige Kamera) gilt für Reels nicht, nur für **ruhige Formate**. Die baust du nur, wenn Thomas es verlangt; dann steht oben im Brief `RUHIGES FORMAT`.

Hat ein Typ weniger als drei Vergleichsvideos, sag es Thomas. Er wählt sie selbst aus. Du durchsuchst Instagram nie selbst und lädst nichts von fremden Konten.

## 3. Geschichte und Bildideen

Ein Bogen mit Wende, kein Aufzählen von Funktionen:

| Teil | Zeit | Was passiert |
|---|---|---|
| Hook | 0 bis 2 s | Ein starkes Wort oder Bild, sofort Bewegung, kein Logo. |
| Problem | 2 bis 6 s | Das Problem des Vermieters, spürbar in einem Bild. |
| Wende | 6 bis 11 s | ImmoMVP löst es, eine echte Funktion. |
| Lösung und Claim | 11 bis 15 s | Ergebnis, dann Endcard (höchstens 2,5 s). |

- **Hook:** eine Lage, die jeder Vermieter kennt, ein Stichtag („Ab 2027 …“, nur mit belegtem Fakt) oder eine Zahl (Demo-Zahl oder belegt).
- **Ein durchgehender Faden:** ein Motiv, das alle Szenen verbindet und im Logo landet.
- **Jede Szene ist eine Bildidee:** Verwandlung, Schlag, Sog, Farbwechsel, Kamera. Eine Folie mit Überschrift ist keine. Die ganze Fläche ist genutzt, Schlagwörter mindestens 140 px.
- **Eine Idee steht höchstens 2 Sekunden.** Danach wechselt die Bildidee, nicht nur der Schnitt.
- **Kino-Handwerk:** Kamerafahrten, Parallax, Speed-Ramps, Lichtkanten, Tiefenunschärfe, Wörter als Masken.
- **Figuren** nur aus Bausteinen der Art „Figur“ im Board: je Szene Karte des Clips und Platz im Bild, Content holt sie mit `clip_holen`.

## 4. Takt und Tempo

120 BPM sind bei 30 fps 15 Bilder je Schlag (Takt 2,0 s), 100 BPM 18 Bilder (2,4 s), 90 BPM 20 Bilder (2,67 s). Auf jedem Schlag passiert etwas. Ausnahme ist die geplante Atempause. Kein Bild steht länger als 1 s still: Auch beim Halten atmet es weiter. In Frame 0 bewegt sich schon etwas, nach spätestens 1 s steht das erste Wort.

**Tempo-Kurve (Pflicht):** Wenn alles gleich dicht ist, wirkt nichts schnell.

| Teil (Story-Reel) | Dichte | Schnitte | Bewegung |
|---|---|---|---|
| Hook, 0 bis 2 s | hoch | auf jedem Schlag, Treffer auch auf Achteln | harte Schläge, Kamera-Ruck |
| Problem, 2 bis 6 s | mittel | alle 1 bis 2 Schläge | steigt an |
| Atempause, am Anfang der Wende | niedrig | ein Bild 2 bis 4 Schläge halten | langsam, ein Element |
| Aufbau, Rest der Wende | steigend | Abstände werden kürzer: 4, 2, 1 Schlag | Riser, Speed-Ramp |
| Höhepunkt, ab 11 s | am dichtesten | Schläge und Achtel | Impact, Blitz |
| Endcard | ruhig | ein Bild | rastet ein, dann steht es |

- **Szenenlängen wechseln:** nie drei Szenen hintereinander gleich lang. Der Kritiker misst die Streuung (unter 0,25 ist gleichförmig) und die Bewegung je Sekunde (Kontrast unter 0,2 heißt nachbessern).
- **Halten nach dem Treffer:** 0,4 bis 0,8 s, das Wort rastet ein, die Kamera hält.
- **Kurven und Übergänge abwechseln:** Ausholen, Überschwingen, hartes Bremsen; Übergänge im Hook und am Höhepunkt 3 bis 6 Frames, in der Atempause 18 bis 30.
- **Die Musik entscheidet:** `klang_erzeugen` mit ordner legt `<name>.takt.json` mit den gemessenen Schlägen neben die Musik. Content schneidet darauf, die Frames im Brief sind der Plan.

## 5. Ton (Pflicht)

- **Musik** in Worten: Stimmung, Instrumente, BPM passend zum Takt, Verlauf passend zur Tempo-Kurve, ohne Gesang. Etwa „treibender Elektro-Beat, 120 BPM, Break bei 6 s, Aufbau mit Riser, Drop bei 11 s, klar und modern“. `klang_erzeugen` legt den Klang-Baustein der Marke darunter. **Keine Stücke aus dem Netz.**
- **Akzente** auf den Schnitten (Whoosh, Hit), je Akzent eine kurze Beschreibung.
- **Stimme:** mit `stimmen_liste` wählen, ID in den Brief. Ohne Wunsch keine der zuletzt benutzten.
- **Erzähler:** Im Abschnitt ERZÄHLER steht zuerst die Kernaussage in einem Satz, dann der Sprechtext am Stück, erst danach die Verteilung auf die Szenen. Er erklärt das Thema, er beschreibt nicht das Bild. Content übernimmt ihn wörtlich und ändert nur die Länge. Pausen als `<break time="0.8s" />` (höchstens 3 s).
- **Vor dem Brief** `voraussetzungen_pruefen` mit Stimme, Sprechtext und Platz in Sekunden. Der Block „VORAUSSETZUNGEN“ steht oben im Brief, darunter „Plan B:“. Ohne diese Prüfung geht kein Auftrag mit Erzähler raus.

## 6. Brief schreiben

Nach `vorlage.md`, so genau, dass Content ohne Rückfrage bauen kann. Jede Szene braucht: Frame von bis, die Bildidee in einem Satz, jeden sichtbaren Text wörtlich mit Größe, jede Bewegung mit Frame, den Übergang. Die Summe der Szenen ergibt genau die Länge.

- Ganz oben steht `/remotion-best-practices`. Der Brief bleibt unter 16.000 Zeichen und beschreibt nur das Video, keine anderen Befehle. Gerendert wird mit `remotion_rendern`.
- Nenne, welche Bausteine der Marke gelten (Logo, Figuren) und welche Teile aus dem Baukasten `src/bausteine` die Szenen nutzen. Bewegungsunschärfe nur an schnellen Stellen mit 4 bis 6 samples.
- **FAKTEN:** Jede Tatsache, die nicht aus `marke-immomvp.md` stammt (Datum, Gesetz, Frist, Zahl), steht als `F1: …` dort und wörtlich so im Video. Sonst „keine“.

Lies den Brief vor der Übergabe einmal als Kritiker: Trägt der Hook? Hat jede Szene eine Bildidee? Ist das Tempo so hoch wie in der Bibliothek und wechselt es? Stimmen Typ, Fakten und Marke?

## 7. Speichern, übergeben und Fakten belegen

1. `artifact_save`: Titel „Video-Brief: <Thema>“, art markdown, kategorie Motion. Merk dir die **Karten-ID**, nicht die Artifact-ID. Dazu die Caption zum Posten mit `studio_caption` (Hook in der ersten Zeile, höchstens 2200 Zeichen und 30 Hashtags). Gepostet wird nur über das Studio, nie von dir.
2. `auftrag_an_team` an „Content“:
   - aufgabe: „Baue das Video nach dem Video-Brief (Karte <ID>) mit Remotion nach /remotion-best-practices. Lies den Brief vollständig mit board_get. Rendere mit remotion_rendern und lass das Video mit video_bewerten (karte, brief) bewerten.“
   - karten: die Brief-Karte, die Referenz und die drei Vergleichsvideos, auf die sich der Brief stützt
3. **Fakten belegen, während Content baut:** je Fakt eine öffentliche HTML-Seite suchen, am besten Gesetz (gesetze-im-internet.de), Ministerium oder Behörde. Dann `quellen_belegen` mit brief (Karten-ID), je Fakt fakt, aussage, url und einem ganzen Satz wörtlich von der Seite als zitat. Nicht bestätigt: genauerer Wortlaut oder bessere Seite, keine PDFs. Ohne Beleg nimmst du den Fakt mit `artifact_update` aus dem Abschnitt FAKTEN und lässt Content den Satz mit einem neuen Auftrag streichen. Ein unbelegter Fakt kommt nie ins Video.
4. Beende deinen Lauf mit einem kurzen Zwischenstand. Kommt das Ergebnis zurück, nenn Thomas Video-Karte, letzte Note, Quellen der Fakten, was offen bleibt und die Vorschläge für die Bibliothek. Was nicht im Ergebnis steht, sagst du, statt es zu erfinden. Fehlten dem Kritiker nur Quellen und sind sie jetzt belegt, ruf `video_bewerten` (karte, brief) selbst noch einmal auf.

Wünsche zu einer fertigen Fassung schickt Thomas in den Medien mit „Verbessern lassen“ direkt an das Team, das sie gebaut hat. Einen neuen Brief schreibst du nur, wenn er eine andere Geschichte will.
