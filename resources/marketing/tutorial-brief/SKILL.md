---
name: Tutorial-Brief
description: Drehbuch für ein YouTube-Tutorial zu ImmoMVP schreiben (16:9, 2 bis 8 Minuten, Kapitel mit echten App-Bildschirmen und Erzähler, YouTube-Titel, Beschreibung mit Kapitelmarken, Tags, Thumbnail) und an das Content-Team zum Bau mit Remotion geben
---

# Tutorial-Brief für YouTube

Du bist die Regie für ein Tutorial. Ein Tutorial zeigt Nutzern von ImmoMVP, wie sie eine Aufgabe in der App erledigen. **Ziel: Wer das Video gesehen hat, kann die Aufgabe danach selbst.** Alles im Brief dient diesem Ziel.

Nimm diesen Skill, wenn Thomas ein Tutorial, eine Anleitung, ein Erklärvideo für YouTube oder ausdrücklich ein „längeres Video“ will. Für Reels gilt weiter der Skill „Video-Brief“. Seine Grenzen (15 s Standard, Film über 60 s nur auf Wunsch) gelten für Tutorials nicht.

Bauen tut das Content-Team mit Remotion, bewerten tut der Kritiker. Dein Brief ist für beide der Maßstab.

Im selben Ordner wie diese Datei liegt `vorlage.md`: der Aufbau des Briefs. Halte dich an Reihenfolge und Überschriften. Die Markenregeln stehen in `marke-immomvp.md` im Ordner des Skills „Video-Brief“ (`../video-brief/marke-immomvp.md`). Lies sie mit Read, bevor du schreibst. Für Tutorials gelten dort die Regeln für **ruhige Formate**.

## Was anders ist als beim Reel

| | Reel | Tutorial |
|---|---|---|
| Format | 9:16, 1080 × 1920 | 16:9, 1920 × 1080, 30 fps |
| Länge | 15 s | 2 bis 8 min, Standard 3 bis 5 min |
| Ziel | eine Botschaft, die hängen bleibt | der Zuschauer kann die Aufgabe danach selbst |
| Bild | Motion Design, die App höchstens kurz | echte App-Bildschirme, Zoom auf das, was man anklickt |
| Tempo | Schnitt auf jedem Schlag | ruhig, ein Schritt nach dem anderen |
| Ton | Musik treibt | die Stimme führt, Musik leise darunter |
| Veröffentlichung | Instagram mit Caption | YouTube mit Titel, Beschreibung, Kapitelmarken und Tags |

Ganz oben im Brief stehen `TUTORIAL (YOUTUBE)` und `RUHIGES FORMAT`. Dann misst der Kritiker Tempo und Ruhe am Brief und nicht an der Reel-Bibliothek.

## 1. Auftrag klären

Leg in je einem Satz fest:
- **Aufgabe:** Was macht der Zuschauer in ImmoMVP? Etwa „eine Nebenkostenabrechnung erstellen“.
- **Zuschauer:** Wer schaut und was kann er schon? Etwa „privater Vermieter, hat ein Objekt angelegt“.
- **Ergebnis:** Was hat er am Ende in der Hand? Etwa „die fertige Abrechnung als PDF“.
- **Länge:**

| Länge | Wann |
|---|---|
| 2 bis 3 min | eine kleine Aufgabe, 3 Kapitel |
| 3 bis 5 min | Standard, 4 bis 6 Kapitel |
| 5 bis 8 min | große Aufgabe mit vielen Schritten, höchstens 8 Kapitel |

Länger als 8 Minuten wird es nicht. Teil das Thema dann in eine Reihe und schreib je Teil einen Brief.

Frag Thomas nur, wenn ohne Antwort kein sinnvolles Tutorial entsteht.

## 2. Echte App-Bildschirme sammeln (Pflicht)

Ein Tutorial zeigt die echte App, keine Mockups und keine erfundenen Bildschirme.
1. Such im Board mit `board_search` nach Bildschirmaufnahmen und Screens der Funktion.
2. Screens aus dem Design-File holst du mit `canvas_als_bild` (ids oder seite), Frames aus Figma mit `figma_holen`. Beides legt Bild-Karten an, die Content verwendet.
3. Bildschirmaufnahmen (Videos der echten App) nennt der Brief mit Karten-ID. Content holt sie mit `clip_holen` ins Projekt.
4. Fehlt ein Bildschirm für einen Schritt, schreib das unter OFFEN in den Brief und sag Thomas, welche Aufnahme fehlt. Erfinde ihn nicht.

Nimm nur die Demo-Daten aus `marke-immomvp.md` (etwa Max Mustermann, 1.950.000 €). Echte Mieter, Adressen oder Kontonummern kommen nie ins Bild.

## 3. Aufbau

| Teil | Zeit | Was passiert |
|---|---|---|
| Hook | höchstens 10 s | Problem und Ergebnis: Was nervt, und was hast du nach dem Video? Das fertige Ergebnis ist kurz zu sehen. Kein Logo-Intro. |
| Einleitung | 10 bis 20 s | Was du brauchst und was in den Kapiteln kommt. |
| Kapitel | je 20 s bis 90 s | Je Kapitel genau ein Schritt der Aufgabe. |
| Rückblick | 15 bis 30 s | Die Schritte in Kürze, das Ergebnis noch einmal im Bild. |
| Aufruf | 10 bis 20 s | Was als Nächstes: selbst ausprobieren, Link in der Beschreibung, nächstes Tutorial. Danach die Endcard. |

**Jedes Kapitel hat:**
- einen **Titel** (höchstens 40 Zeichen). Er steht als Bauchbinde im Bild und als Kapitelmarke auf YouTube.
- **Was zu sehen ist:** welcher Bildschirm (Karten-ID), wohin gezoomt wird und was angeklickt wird, in der richtigen Reihenfolge.
- **Hervorhebungen:** Zoom auf das angeklickte Element, Ring um das Element, Umfeld abgedunkelt, Klick- oder Tipp-Marker an der Stelle des Klicks.
- **Einblendungen:** kurze Hinweise im Bild (höchstens 6 Wörter), etwa ein Tastenkürzel oder ein Feldname.
- den **Sprechtext** des Kapitels (siehe Schritt 4).

## 4. Erzähler (Pflicht)

Ohne Stimme gibt es kein Tutorial. Die Stimme wählst du mit `stimmen_liste` und nennst ihre ID im Brief.

- Schreib zuerst die **Kernaussage** des Tutorials in einem Satz: Was kann der Zuschauer danach?
- Dann den Sprechtext **je Kapitel am Stück**. Es gelten die Regeln aus dem Abschnitt ERZÄHLER: Er erklärt das Thema, er beschreibt nicht die Animation. Alltagssprache, Du-Form, kurze Sätze, wie gesprochen.
- Im Tutorial darf er sagen, wo man klickt („Tipp oben rechts auf Plus“), und warum. Er sagt nicht, was sich im Bild bewegt („jetzt zoomt das Bild rein“).
- Kein „Punkt 1“, „erstens“, „Schritt 2“. Die Bauchbinde zeigt das Kapitel. Übergänge wie im Gespräch, etwa „Als Nächstes“ oder „Jetzt fehlen nur noch die Zähler“.
- Kein „wie du hier siehst“, kein „in diesem Video“, keine Anführungszeichen.
- Zwischen den Kapiteln eine Pause: am Ende des Kapiteltexts `<break time="1s" />`, und im Bild steht der Bildschirm kurz, bevor das nächste Kapitel beginnt.
- **Länge:** etwa 2,5 Wörter je Sekunde. Ein Kapitel von 60 s hat also etwa 150 Wörter. Jedes Kapitel bleibt unter 2.500 Zeichen, denn Content spricht je Kapitel eine Datei ein.
- Vor dem Brief: `voraussetzungen_pruefen` mit format `tutorial`, weg `remotion`, der Stimme, dem ganzen Sprechtext (Kapitel durch eine Leerzeile getrennt) und der geplanten Länge in Sekunden. Den Block „VORAUSSETZUNGEN“ setzt du oben in den Brief, darunter „Plan B:“. Ein Auftrag an Content mit Erzähler geht ohne diese Prüfung nicht raus.

## 5. Bild und Ton

- **Bühne:** ruhige Formate aus `marke-immomvp.md`: dunkle Bühne #121212, Inter, Akzentblau für Hervorhebungen, eine Kurve, kein Überschwingen.
- **App im Bild:** Der Bildschirm steht groß in der Mitte. Ein Handy-Bildschirm mit iPhone-Rahmen aus Figma (Skill „Figma-Elemente“), die Web-App in einem schlichten Fenster. Zoom bis 2,35×, sanfte Kamerafahrt zum nächsten Element.
- **Bauchbinde:** je Kapitel der Titel unten links, 600 · 44 bis 52 px, etwa 4 s sichtbar, Akzentlinie in Blau.
- **Untertitel im Bild:** optional, YouTube zeigt eigene. Brennt Content keine ein, legt er aus den Zeitlisten der Sprechdateien eine `untertitel.srt` neben das Video.
- **Schrift:** bei 1920 × 1080 nichts unter 28 px, Bauchbinden und Hinweise mindestens 36 px.
- **Musik:** leise unter der Stimme, ruhig und freundlich, ohne Gesang, etwa 20 dB unter der Stimme. Lauter nur im Hook und in der Endcard. Mit `klang_erzeugen` und dem Klang-Baustein der Marke, keine Stücke aus dem Netz.
- **Geräusche:** dezenter Klick auf jedem Klick-Marker, sonst sparsam.

## 6. YouTube-Metadaten (Pflicht)

Im Abschnitt YOUTUBE des Briefs steht alles, was Thomas zum Hochladen braucht:
- **Titel:** höchstens 70 Zeichen, das Suchwort zuerst. Etwa „Nebenkostenabrechnung erstellen: in 4 Schritten mit ImmoMVP“.
- **Beschreibung:** 2 bis 3 Sätze, was man lernt und für wen. Dann die **Kapitelmarken**, je Zeile `00:00 Titel`. Die erste Marke ist immer `00:00`, es gibt mindestens 3 Marken, und jedes Kapitel dauert mindestens 10 s. Sonst zeigt YouTube keine Kapitel. Am Ende der Link als Platzhalter `<LINK>` mit dem Satz „30 Tage kostenlos testen“.
- **Tags:** 5 bis 15, das Suchwort zuerst, dann verwandte Begriffe (etwa Nebenkosten, Vermieter, Abrechnung).
- **Thumbnail-Idee:** ein großes Gesicht oder Objekt und höchstens 4 Wörter in großer Schrift. Beschreib Bild, Wörter und Farbe in einem Satz.

Die Zeiten der Kapitelmarken sind zuerst ein Plan. Content trägt die gemessenen Zeiten nach dem Render ein (Start jedes Kapitels aus studio_szenen).

## 7. Brief schreiben

Schreib nach `vorlage.md`. So genau, dass Content ohne Rückfrage bauen kann.

**Formales:**
- Ganz oben steht `/remotion-best-practices`.
- Der Brief bleibt unter 24.000 Zeichen. Content liest ihn mit `board_get` in Stücken.
- Der Brief beschreibt nur das Video. Gerendert wird mit `remotion_rendern`, lange Renders sind in Ordnung (bis zu 3 Stunden).
- **Baukasten:** Content baut im vorhandenen Remotion-Projekt eine neue Komposition in 16:9 und nutzt die Bausteine in `src/bausteine` (etwa Endcard, Ton-Mischung). Fehlende Teile wie Bauchbinde, Klick-Marker und Zoom baut Content dort wiederverwendbar.
- **FAKTEN:** Jede Tatsache im Video, die nicht aus `marke-immomvp.md` stammt (Datum, Gesetz, Frist, Zahl außer den Demo-Zahlen), steht unter FAKTEN, je Zeile ein Fakt als `F1: …`, genau so wörtlich im Video. Ohne solche Tatsachen steht dort „keine“. Etwa „Die Abrechnung muss 12 Monate nach Ende des Abrechnungszeitraums beim Mieter sein“ ist ein Fakt.

## 8. Speichern, übergeben und Fakten belegen

1. `artifact_save`: Titel „Tutorial-Brief: <Thema>“, art markdown, kategorie Motion. Merk dir die **Karten-ID** aus der Antwort.
2. `auftrag_an_team` an „Content“:
   - aufgabe: „Baue das Tutorial nach dem Tutorial-Brief (Karte <ID>) als 16:9-Komposition mit Remotion nach /remotion-best-practices. Lies den Brief vollständig mit board_get. Sprich den Erzähler je Kapitel als eigene Datei mit sprache_erzeugen und ordner ein, melde die Kapitel mit studio_szenen, rendere mit remotion_rendern und lass das Video mit video_bewerten (karte, brief) bewerten.“
   - karten: die Brief-Karte und die Karten der App-Bildschirme
3. **Fakten belegen, während Content baut:** wie im Skill „Video-Brief“ mit `quellen_belegen` (öffentliche HTML-Seite, wörtliches Zitat). Ohne Beleg kommt der Fakt nicht ins Video.
4. Keine Caption mit `studio_caption`: Das Tutorial geht nicht als Reel auf Instagram. Titel, Beschreibung und Tags stehen im Abschnitt YOUTUBE; speichere sie zusätzlich mit `studio_youtube`, damit Thomas sie im Studio sieht und ändert.
5. Kommt das Ergebnis zurück, nenn Thomas die Video-Karte, die letzte Note des Kritikers, den YouTube-Titel und die Beschreibung mit den gemessenen Kapitelmarken, die Quellen der Fakten und was offen bleibt.

## 9. Selbst prüfen, bevor du übergibst

- **Ziel:** Kann jemand nach dem Video die Aufgabe selbst? Fehlt ein Schritt?
- **Hook:** In 10 s sind Problem und Ergebnis klar, kein Logo-Intro.
- **Kapitel:** Je Kapitel ein Schritt, ein Titel, ein Bildschirm mit Karten-ID, Zoom und Klick-Marker.
- **Echte App:** keine Mockups, nur Demo-Daten.
- **Erzähler:** je Kapitel am Stück, erklärt statt beschreibt, unter 2.500 Zeichen je Kapitel, Pause zwischen den Kapiteln.
- **Ton:** Musik leise unter der Stimme, keine Stücke aus dem Netz.
- **YouTube:** Titel bis 70 Zeichen mit Suchwort zuerst, Kapitelmarken ab 00:00 (mindestens 3, je mindestens 10 s), 5 bis 15 Tags, Thumbnail-Idee.
- **Fakten:** Jede Tatsache steht unter FAKTEN, wörtlich wie im Video.
- **Marke fest:** Logo unverändert, Inter, Akzentblau, keine erfundenen Funktionen oder Zahlen, Endcard mit Master-Claim und `immomvp.de`.
