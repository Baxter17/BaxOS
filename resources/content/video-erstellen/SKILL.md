---
name: Video erstellen
description: Hochwertige Reels und Werbevideos (auch „Brag“): Briefing und Referenzen deuten, Motive aus der Bibliothek, freie Szenen mit GSAP (eigene Animation, 3D, KI-Clips), Bewegung prüfen, mit video_rendern als MP4 in die Medien
---

Thomas will Videos, die nicht generiert wirken: flüssige Bewegung, saubere Übergänge, echte Animation. **Die Referenzen zu diesem Auftrag bestimmen den Stil**, nicht das vorige Video. Du deutest sie (Bewegung, Tempo, Farben, Schrift, Bildaufbau) und baust ihre Wirkung mit eigenem Inhalt nach. Du klebst sie nicht als Bild ins Video.

## Womit du baust

- **Freie Szenen** (`frei`) und **3D-Szenen** (`modell`) sind der Normalfall: eigene Animation in HTML, CSS und JS mit GSAP. Die echte App kommt über `api.immoHandy`, das Logo über `api.immoLogo`; beide haben keinen eigenen Stil und gehen in die Welt der Referenz.
- **Motive** (`motiv`) tragen den Look des Demo-Reels „Samstag ohne Mietstress“, **feste Szenen** (`hook`, `bild`, `zahl` …) den alten BaxOS-Look. Nur, wenn Briefing oder Thomas das wollen. Motive gehen auch, wenn es gar keine Referenz gibt.

Im selben Ordner wie diese Datei liegen Nachschlageseiten. Lies sie mit Read, wenn du sie brauchst:
- `freie-szenen.md`: api, GSAP, App-Bausteine, Übergänge und fertige Vorlagen. Vor der ersten freien Szene lesen.
- `3d-und-clips.md`: 3D-Clips beim 3D-Team bestellen und einbauen, KI-Bilder und KI-Clips.
- `motive-und-feste-szenen.md`: Werte der Motive und Schema der festen Szenen.

## Ablauf

1. **Briefing.** Kernaussage, Zielgruppe, Hook, Ablauf, Ton, Länge, Referenzen. Fehlt etwas, nimm das Naheliegende und sag es am Ende. Frag nur, wenn die Kernaussage fehlt.
2. **Referenzen zerlegen.** Hol jede Referenz (`board_get`, Read; bei Videos `video_ansehen`, alle Schlüsselbilder und Bewegungsstreifen lesen). Halte fest: Farben (Hex), Schriften, Aufbau, Schnitte pro Sekunde, Kamera, Licht, Hintergrund, Ton. Dazu eine Tabelle der Bewegungen: Szene, Element, Eigenschaft von → nach, Start, Dauer, Kurve, Staffel. Kurve erkennen: nach einem Drittel der Zeit mehr als die Hälfte des Wegs heißt ease-out, weniger als ein Viertel ease-in.
3. **Szenenplan.** 15 bis 30 s. In den ersten 2 s steht die Aussage, nicht das Logo. Am Ende das Logo im Stil der Referenz. Aufbau und Tempo wie in den Referenzen.
4. **Bauen** und **Probebilder** mit `video_probe`: jedes Bild mit Read ansehen und mit der Referenz vergleichen.
5. **Mit der Referenz messen** (wenn es eine gibt): je Szene `video_probe` mit `"art": "vergleich"`, `referenz`, `ref_von`/`ref_bis` und `von`/`bis` (höchstens 6 s). Bei Bildschirmaufnahmen mit Rand `ausschnitt` `{ "x", "y", "b", "h" }` (0 bis 1). Das Bild sagt, was abweicht, die Zahlen nur, dass etwas abweicht. Behebe die größte Abweichung zuerst, höchstens 3 Runden je Szene. Was bleibt, nennst du mit Grund.
6. **Bewegung prüfen:** `video_probe` mit `"art": "pruefen"` nennt Stellen, an denen 0,75 s nichts passiert. Verbessere sie, außer am ruhigen Schluss bis 2 s. Eigene Szenen zusätzlich mit `"art": "streifen"` (höchstens 3 s) Bild für Bild ansehen.
7. **Look prüfen:** `video_kritik` mit dem Drehbuch (`referenz`, `ausschnitt`, `ref_von`/`ref_bis`, `vorgaben` für bewusste Abweichungen wie Markenfarben). Ein unabhängiger Art Director gibt Note und Befunde. Größter Hebel zuerst, höchstens 2 Runden, Ziel Note 8.
8. **Rendern** mit `video_rendern`. Nenne Karten-ID, Länge, letzte Note und was offen bleibt. Nie ohne Freigabe veröffentlichen (`ask_approval`).
9. **Überarbeiten:** `video_drehbuch` liefert das Drehbuch einer Video-Karte. Ein unveränderter Erzählertext kostet nichts extra.

## Bild

- **Randvoll:** Das Hauptmotiv nimmt 60 bis 90 % der Breite ein, Objekte am Rand sind angeschnitten. Nie ein Motiv allein auf Weiß oder Schwarz.
- **Welt und Material:** Jede Einstellung ist ein Set mit Requisiten, Papier hat Struktur, Glas spiegelt, ein Band hat Kurven. Volle Sets baut das 3D-Team.
- **Licht:** ein klares Hauptlicht, Glanz auf Kanten, weiche Schatten unter jedem Objekt.
- **Tiefe:** mindestens drei Ebenen, die sich verschieden schnell bewegen, vorn zieht etwas unscharf vorbei.
- **Schrift im Raum:** Ein Schlüsselwort wird zum Objekt oder steht auf einer Fläche. Kein Balken hinter Text. Leise Zeilen 2,5 bis 4 % der Bildhöhe, ein Wort in Akzentfarbe.
- **Finish:** `"stil": { "finish": "kino" }` oder `"dezent"` legt Überstrahlung, Lichtschein, Staub, Vignette und Farblook über alles. Einzeln: `"finish": { "vorlage": "kino", "ueberstrahlung": 0.5, "lichtschein": 0.3, "staub": 0.4, "vignette": 0.3, "look": "kuehl" }` (neutral, kuehl, warm).

## Bewegung

- **Kurven:** Auftritte 0,3 bis 0,6 s mit langem Auslauf (`expo.out`, `power4.out`) und Bewegungsunschärfe (`api.bewegt`). Abgänge beschleunigen (`power3.in`) und sind 40 bis 50 % kürzer. Nicht überall dieselbe Kurve und Länge. Überschwingen nur auf Treffern.
- **Eigene Kurven:** `rampe` (Speed-Ramp), `anlauf` (holt aus), `akzent` (schlägt ein), `einrasten` (rastet fest), `stopp` (harter Treffer). In GSAP als `ease`, sonst `api.kurve('akzent')(k)`.
- **Überlappen:** Das nächste Element startet, wenn das vorige zu 30 bis 50 % da ist. Staffel: Buchstaben 0,02 bis 0,04 s, Wörter 0,06 bis 0,12 s, Listen 0,04 bis 0,08 s.
- **Titel:** Gelandet steht er still, die Bewegung wandert weiter. Auftritte abwechseln. Lesezeit 0,5 s plus 0,3 s je Wort, die letzte Zeile mindestens 2 s.
- **Tempo-Kurve:** Hook dicht, Luft holen, Aufbau mit kürzeren Einstellungen, Höhepunkt am dichtesten, ruhiges Ende. Nie drei Szenen hintereinander gleich lang. Nach einem großen Treffer hält das Bild 0,4 bis 0,8 s. Auch innerhalb einer Szene schneiden (`api.schnitt`): alle 0,6 bis 1 s ein neues Bild.
- **Auf den Takt:** BaxOS misst die Schläge der Musik und schiebt Szenenwechsel darauf. Treffer in der Szene legst du auf `api.takt.schlaege` oder `api.takt.achtel`.
- **Übergänge** kommen aus dem Bild (Zoom durch ein Element, Objekt füllt das Bild, Whip, Licht). 3 bis 5 Arten je Video, höchstens ein Drittel harte Schnitte, Richtung und Tempo auf beiden Seiten gleich.
- **Was generiert aussieht:** schwebende Dauerschleifen, Titel, die nach dem Landen weitergleiten, langsames Heranschieben, jede Szene gleich eröffnet, alles mit Einblenden und Hochgleiten. Darum bei freien Szenen `"kamera": "aus"` und die Kamera selbst führen.

## Die App lebt

Die App zeigt, was der Satz sagt. Kein Screen steht länger als 1 s ganz und unverändert im Bild, und ein schwarzes oder leeres Display gibt es nicht.
- **Handlung mit Folge** in jeder App-Szene: eine Zeile wird bezahlt (`h.bezahlt`), eine Mitteilung kommt (`h.mitteilung`), ein Finger tippt (`api.vorlage.tippen`), eine Karte hebt sich heraus (`api.vorlage.heraus`), eine Zahl zählt.
- **Nah ran:** mindestens einmal je App-Szene `api.vorlage.nah` an das Element, um das es geht, Zoom 1,5 bis 2,5.
- **Takt (3 bis 4,5 s):** bis 0,6 Auftritt, ab 0,6 nah ans Detail, ab 1,1 die Handlung, ab 2,2 die Folge, ab 2,8 zweite Handlung oder Übergang.
- **Zahlen stimmen:** Summe = offene Beträge, in allen Szenen dieselben Mieter. Keine Zahl im Text, die nicht in der App steht. Nur Demo-Daten, Werte weiß, Farbe nur für Status.

## Ton, Erzähler, Texte

- **Musik** in Worten unter `"musikBeschreibung"` (höchstens 300 Zeichen): Stimmung, Instrumente, Tempo in BPM, was vermeiden. Eher warm und rhythmisch als aggressiv. BaxOS erzeugt sie passend zur Länge und legt den Klang-Baustein der Marke darunter. Ein vorher mit `klang_erzeugen` gemachtes Stück: `"musik": "klang:<id>"`. Sonst `"ruhig"` oder `"keine"`. Keine Stücke aus dem Netz.
- **Geräusche:** je Szene `"geraeusch"` (höchstens 160 Zeichen), höchstens 2 pro Video, kurz und weich.
- **Erzähler:** Feste Szenen außer dem Outro brauchen einen `sprecher`-Satz (Du-Form, 6 bis 15 Wörter). Freie und 3D-Szenen dürfen ohne sein. Ganz ohne: `"erzaehler": false`.
- **Thema erklären statt Bild beschreiben:** Schreib aus der Kernaussage den Sprechtext am Stück und verteil ihn dann auf die Szenen. Wer nur den Ton hört, versteht das Thema.
- **Pausen** machst du hier über `dauer` der Szene, nicht über Zeichen im Text. In Remotion mit `<break time="0.8s" />` im Text von `sprache_erzeugen`.
- **Stimme:** `"stimme": "<ID>"` aus `stimmen_liste`, für das ganze Video dieselbe. Ohne Angabe gilt die aus den Einstellungen.
- **Texte im Bild:** kurz, keine Emoji, keine Anglizismen, nur echte Funktionen und echte Texte aus der App.
- **Fürs ganze Video:** `"format"` "9:16" oder "4:5", dazu optional `"stil": { "motion": "dynamisch", "ringe": false, "leuchten": false, "koernung": true, "untertitel": true, "tempo": 2.4, "finish": "kino" }`. Bei eigenem Stil `untertitel`, `leuchten` und `ringe` auf false, sonst liegt der BaxOS-Look darüber.
