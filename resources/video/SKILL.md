---
name: Video erstellen
description: Reels und Werbevideos (auch „Brag“-Videos) nach festem Schema: Drehbuch schreiben, Board-Karten und Figma-Elemente einsetzen, mit video_rendern als MP4 ins Board
---

Videos entstehen in BaxOS immer gleich: Du schreibst nur das Drehbuch. Aussehen, Schnitt, Untertitel, Erzähler und Musik macht BaxOS mit festen Vorlagen nach Thomas' Referenzen, in 60 fps: Schwarz mit blauen Ringen, Text baut sich Wort für Wort auf, Screens kippen in 3D ins Bild, weiße Strichzeichnungen als Motiv, weiche Übergänge. Thomas will dynamische Videos, die nicht generiert wirken: saubere Übergänge, ruhige, flüssige Bewegung, Abwechslung zwischen den Szenentypen. Die App muss nicht in jeder Szene vorkommen. Du baust kein eigenes HTML und erzeugst keine KI-Bilder oder KI-Clips, auch keine Platzhalter-Fotos. Bilder im Video sind immer echte Karten aus dem Board (App-Screens, Aufnahmen, Figma-Grafiken, Logo). Fehlt ein passendes Bild, nimm eine Text-Szene (`aussage`, `zahl`, `liste`) statt ein Bild zu erzeugen.

1. **Material sammeln.** Die aktuellen App-Screens liegen im Canvas (Design-File): Liste sie mit `canvas_list` und nimm die passenden mit `canvas_als_bild` als Bild-Karten auf. Viele Elemente sind Übersichten mit mehreren Screens nebeneinander: Sieh dir die Karte mit Read an und hol einzelne Screens mit `ausschnitt` {x, y, w, h} in Pixeln des Elements (Größe steht in der Antwort). Ein Handy-Screen ist hochkant (etwa 390 × 844), ein Web-Screen breit. Das ist die erste Quelle für Screens, alte Screenshots im Board nur, wenn Thomas sie nennt. Dazu mit board_search: Bildschirmaufnahmen (Video-Karten), Logo. Grafiken aus Figma holst du mit figma_holen (Link von Thomas). Sieh dir jede Karte an, bevor du sie einsetzt (board_get, Read). Für Video-Karten liefert video_ansehen Szenen und Zeiten, damit du `von` richtig setzt. Gibt es Referenzvideos im Board, nimm Rhythmus und Hook-Muster daraus.
2. **Aufbau für ganze Videos.** 6 bis 9 Szenen, 15 bis 30 Sekunden. Für Teile (nur ein Outro, nur ein Intro, ein einzelner Clip) genügen 1 bis 3 passende Szenen:
   - Szene 1 ist der `hook`: höchstens 4 Wörter, eine Frage oder ein Schmerz. Die Aussage steht in den ersten 3 Sekunden, nicht das Logo.
   - Danach Wechsel aus Produkt (`screen`, `bild`, `clip`), `symbol`-Szenen für Fragen und Schritte, Ergebnis (`zahl`) oder Nutzen (`liste`) und eine `aussage` als Pointe.
   - `screen` ist die stärkste Szene (wie die Claude-Referenz): kurzer Satz, Handy daneben, 1 bis 3 Screens wechseln, optional `tipp` auf einen Knopf und `zoom` auf eine Stelle. Die Punkte gibst du als Anteil des Screens an (x und y von 0 bis 1, von links oben); schau dir den Screen vorher an.
   - Die letzte Szene ist das `outro` mit Marke, Claim, CTA und URL.
   - Eine Szene zeigt genau ein Motiv und steht 2 bis 3 Sekunden, nie länger als 4. Lieber mehr kurze Szenen als wenige lange. Nie zwei gleiche Typen direkt hintereinander, außer zwei kurze `bild`.
3. **Ton.** Musik suchst du mit `musik_suchen` bei Openverse (freie Lizenzen, Begriffe auf Englisch, z. B. "calm corporate", "upbeat electronic"), Länge passend zum Video. Im Drehbuch `"musik": "openverse:<id>"`; ohne passendes Stück `"ruhig"`. Akzente wie Whoosh oder Klick: `musik_suchen` mit art `geraeusch`, dann in der Szene `"geraeusch": "openverse:<id>"` (höchstens 3 im Video). Die Namensnennung steht danach in der Notiz der Video-Karte; nenne sie Thomas.
4. **Erzähler.** Jede Szene außer dem Outro hat einen `sprecher`-Satz, Du-Form, kurz, gesprochen statt geschrieben. Etwa 2,5 Wörter pro Sekunde, also 6 bis 15 Wörter je Szene. Der Erzähler ergänzt das Bild und liest Titel nicht wörtlich vor (nur der Hook darf seinen Text sprechen). Zahlen schreibst du wie im Bild („480 Euro“), ElevenLabs spricht sie richtig.
5. **Texte im Bild.** `titel` und `zeile2` je höchstens 30 Zeichen (eine Zeile), `aussage.text` höchstens 48 Zeichen, keine Emoji, keine Anglizismen. Nur echte Funktionen und echte UI-Texte zeigen. Bei ImmoMVP gelten die Demo-Daten und Regeln aus dem Brandbook (Werte weiß, Farbe nur für Status, Null ist neutral).
6. **Drehbuch schreiben** (JSON-Objekt oder JSON-Text) und mit `video_rendern` übergeben. Kommt eine Fehlerliste zurück, korrigierst du genau diese Punkte und rufst erneut auf. Das fertige Video liegt als Karte im Board. Nenne Thomas die Karten-ID und die Länge. Veröffentliche nie ohne Freigabe (ask_approval).
7. **Überarbeiten.** Das Drehbuch einer Video-Karte holst du mit `video_drehbuch`. Für eine neue Fassung änderst du es und renderst neu. Ein unveränderter Erzählertext kostet dabei nichts extra. Am Schema änderst du nichts.

Schema:

```json
{
  "titel": "Belege per Foto",
  "format": "9:16",
  "musik": "ruhig",
  "szenen": [
    { "typ": "hook", "text": "Belege abtippen?", "zeile2": "Das war einmal.", "sprecher": "Belege abtippen? Das war einmal." },
    { "typ": "bild", "karte": "<Bild-Karte>", "titel": "Foto machen.", "zeile2": "Den Rest macht die KI.", "kamera": "rein", "sprecher": "Du fotografierst die Rechnung, die App liest Betrag, Datum und Firma aus." },
    { "typ": "clip", "karte": "<Video-Karte>", "von": 2.5, "titel": "Abgleich mit der Bank.", "sprecher": "Der passende Bankumsatz wird automatisch gefunden." },
    { "typ": "zahl", "wert": "480,00 €", "label": "Betrag erkannt", "farbe": "gruen", "sprecher": "480 Euro, sauber erkannt." },
    { "typ": "symbol", "symbol": "lupe", "text": "Alles auf einen Blick", "sprecher": "Und du siehst sofort, was fehlt." },
    { "typ": "liste", "titel": "Was du sparst", "punkte": ["Kein Abtippen", "Kein Suchen im Konto", "Alles für die Abrechnung"], "sprecher": "Kein Abtippen, kein Suchen, alles bereit für die Abrechnung." },
    { "typ": "aussage", "text": "Ein Foto statt Zettelwirtschaft.", "sprecher": "Ein Foto statt Zettelwirtschaft." },
    { "typ": "outro", "marke": "ImmoMVP", "claim": "Dein ganzes Portfolio. Ein ruhiges Cockpit.", "cta": "Kostenlos starten", "url": "immomvp.de", "karte": "<Logo-Karte>" }
  ]
}
```

Ohne Erzähler: `"erzaehler": false` setzen. Die `sprecher`-Sätze schreibst du trotzdem, kurz (4 bis 8 Wörter): Sie bestimmen nur die Szenenlänge und erscheinen nicht im Bild. Was gelesen werden soll, gehört in `text` oder `titel`.

`screen`: `{ "typ": "screen", "karten": ["<Screen 1>", "<Screen 2>"], "text": "Alle Gruppen. Ein Ort.", "seite": "rechts", "tipp": { "x": 0.58, "y": 0.26 }, "zoom": { "x": 0.5, "y": 0.45 }, "sprecher": "…" }`. seite = wo das Handy steht. text höchstens 40 Zeichen.

`uebergang` (in jeder Szene, gilt für den Weg in diese Szene): zoom, schieben, kreis, wisch oder schnitt. Ohne Angabe wechseln zoom, schieben und kreis ab. Setz ihn nur, wenn ein bestimmter Übergang zur Stelle passt (schnitt für harte Pointen, kreis für den Wechsel zum Produkt).

`symbol`: weiße Strichzeichnung, die sich selbst zeichnet, mit Text darüber (höchstens 48 Zeichen). Symbole: haken, uhr, dokument, euro, haus, lupe, kalender, warnung, pokal, stern, schloss, glocke, handy, ordner, wachstum, frage, beleg, sparschwein, blitz, funken, liste, schutz.

Felder: `format` "9:16" (Reels, Storys, TikTok) oder "4:5" (Feed-Anzeigen). `musik` "ruhig", "keine" oder "openverse:<id>". `kamera` bei `bild`: "rein", "raus", "schwenk" oder "ruhig". `farbe` bei `zahl`: "gruen" (positiv, bezahlt), "rot" (überfällig), "orange" (Warnung), "blau" (neutral). `karte` bei `hook` und `zahl` ist ein optionales, abgedunkeltes Hintergrundbild, beim `outro` das Logo.
