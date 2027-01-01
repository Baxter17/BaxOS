# Nachschlagen: Motive und feste Szenen

Nur, wenn das Briefing den Look des Demo-Reels „Samstag ohne Mietstress“ will, es gar keine Referenz gibt oder Thomas eine feste Szene ausdrücklich verlangt.

## Motive (Samstag-Look)

Nur wenn das Briefing den Look des Demo-Reels will oder es keine Referenz gibt (siehe oben). `{ "typ": "motiv", "motiv": "<name>", …Werte }`. Alle Werte sind optional (es gibt Standardwerte), Texte haben Höchstlängen. `dauer` und `uebergang` gehen wie bei jeder Szene; die Dauer passt sich sonst dem Inhalt an. Die Motive sind in der Reihenfolge unten aufeinander abgestimmt (Farbe und Bewegungsrichtung an den Schnitten), funktionieren aber auch einzeln.

| Motiv | Was passiert | Werte |
|---|---|---|
| `wortfall` | Hook: ein Wort fällt Buchstabe für Buchstabe und füllt die Breite, kleine Zeile darüber, Punch-in, Whip nach links | `wort` (14), `zeile` (28), `farbe`, `grund`, `schrift` |
| `montage` | Wörter wechseln alle 0,38 s mit Grund schwarz, rot, hell, jedes kommt anders herein; Uhr oder Zeile läuft mit; Schlusswort mit Glitch, Wackeln, Funken | `woerter` (2 bis 7, je 14), `uhr` (Texte je Wort und eins fürs Schlusswort, je 12), `zeile` (16), `schluss` (10), `farbe` |
| `durchzoom` | Wendepunkt: Wort schlägt auf hellem Grund ein, Punkt in Akzentfarbe im O (sonst im Schlusspunkt), Zeile in Serifenschrift, Kamera fährt hindurch in die Akzentfarbe | `wort` (10), `zeile` (32), `farbe` |
| `app-mieten` | ImmoMVP-App (Design B): Splash mit Logo, Karten treten auf, „Offene Mieten“ löst sich in 3D heraus, je Mieter Push-Meldung und Haken, Betrag zählt auf 0 €, Scroll zum Cashflow | `frage` (24), `antwort` (14, letztes Wort in Akzentfarbe), `datum`, `meldung`, `bezahlt`, `mieter` (1 bis 3: `name`, `objekt`, `betrag` in Euro), `start` (`flut` nach durchzoom, sonst `dunkel`), `farbe` |
| `app-nebenkosten` | ImmoMVP-App: Nebenkosten-Übersicht, Kennzahlen zählen hoch, Objekte springen auf „erstellt“, Ring füllt sich, Knopf, Meldung | `frage`, `antwort`, `jahr`, `frist`, `kosten`, `vorauszahlungen`, `einheiten`, `objekte` (2 bis 4: `name`, `ort`, `betrag`), `knopf`, `meldung`, `farbe` |
| `outro-logo` | Leuchtbänder, Zeile 1 in Serifenschrift, Zeile 2 fett, Logo: Kachel federt ein, Haus zeichnet sich, Pfeil schießt hoch, Marke und Adresse, steht 2 s | `zeile1` (22), `zeile2` (18), `marke`, `url`, `logo` (`immomvp`, `karte` mit `karte`: Bildkarte, oder `keins`), `farbe` |

Beispiel (das freigegebene Demo-Reel „Samstag ohne Mietstress“):
```json
{ "titel": "Samstag ohne Mietstress", "format": "9:16", "erzaehler": false, "stil": { "untertitel": false, "leuchten": false, "ringe": false },
  "szenen": [
    { "typ": "motiv", "motiv": "wortfall", "wort": "SAMSTAG.", "zeile": "SAMSTAG · 09:00" },
    { "typ": "motiv", "motiv": "montage", "zeile": "SAMSTAG", "woerter": ["KONTOAUSZÜGE", "EXCEL", "ZETTEL", "MAHNUNG?", "NEBENKOSTEN"], "uhr": ["09:47", "11:20", "13:05", "14:40", "16:15", "18:30"], "schluss": "STRESS." },
    { "typ": "motiv", "motiv": "durchzoom", "wort": "STOPP.", "zeile": "Es geht auch anders." },
    { "typ": "motiv", "motiv": "app-mieten", "frage": "Deine Mieten?", "antwort": "Kommen an." },
    { "typ": "motiv", "motiv": "app-nebenkosten", "frage": "Nebenkosten?", "antwort": "In Minuten." },
    { "typ": "motiv", "motiv": "outro-logo", "zeile1": "Dein Samstag", "zeile2": "gehört dir." } ] }
```
App-Daten sind Demo-Daten (keine echten Namen von Kunden). Werte bleiben weiß, Farbe nur für Status (Design B).

## Feste Szenen (ältere Vorlagen)

Schema:

```json
{
  "titel": "Belege per Foto",
  "format": "9:16",
  "musikBeschreibung": "Warmes Klavier, leiser Beat, 90 BPM, ruhig und hochwertig",
  "szenen": [
    { "typ": "hook", "text": "Belege abtippen?", "zeile2": "Das war einmal.", "sprecher": "Jeden Monat sitzt du da und tippst Zettel ab. Muss nicht sein." },
    { "typ": "bild", "karte": "<Bild-Karte>", "titel": "Foto machen.", "zeile2": "Den Rest macht die KI.", "kamera": "rein", "sprecher": "Du fotografierst die Rechnung, die App liest Betrag, Datum und Firma aus." },
    { "typ": "clip", "karte": "<Video-Karte>", "von": 2.5, "titel": "Abgleich mit der Bank.", "sprecher": "Der passende Bankumsatz wird automatisch gefunden." },
    { "typ": "zahl", "wert": "480,00 €", "label": "Betrag erkannt", "farbe": "gruen", "sprecher": "480 Euro, sauber erkannt." },
    { "typ": "symbol", "symbol": "lupe", "text": "Alles auf einen Blick", "sprecher": "Und du siehst sofort, was fehlt." },
    { "typ": "liste", "titel": "Was du sparst", "punkte": ["Kein Abtippen", "Kein Suchen im Konto", "Alles für die Abrechnung"], "sprecher": "Du sparst dir die halbe Nacht vor der Nebenkostenabrechnung." },
    { "typ": "aussage", "text": "Ein Foto statt Zettelwirtschaft.", "sprecher": "Und der Schuhkarton mit den Belegen kann in Rente." },
    { "typ": "outro", "marke": "ImmoMVP", "claim": "Dein ganzes Portfolio. Ein ruhiges Cockpit.", "cta": "Kostenlos starten", "url": "immomvp.de", "karte": "<Logo-Karte>" }
  ]
}
```

Stimme: `"stimme": "<ID>"` wählt die Erzählerstimme für dieses Video (IDs und zuletzt benutzte Stimmen mit `stimmen_liste`, Probe mit `sprache_erzeugen`). Ohne `stimme` gilt die Stimme aus den Einstellungen. Wünscht Thomas Abwechslung, nimm keine der zuletzt benutzten.

Alle Sprechzeilen eines Videos sprechen mit derselben Stimme. Bei Remotion legst du jede Zeile mit `sprache_erzeugen` und derselben `stimme` ab; ohne `stimme` nimmt BaxOS die Stimme der anderen Zeilen im Ordner. Sprechen Zeilen im Ordner mit verschiedenen Stimmen, nimmt BaxOS das Video nicht als fertig an. Ton, den du nur gemessen hast, meldest du als „gemessen, nicht gehört“.

Ohne Erzähler: `"erzaehler": false` setzen. Die `sprecher`-Sätze schreibst du trotzdem, kurz (4 bis 8 Wörter): Sie bestimmen nur die Szenenlänge und erscheinen nicht im Bild. Was gelesen werden soll, gehört in `text` oder `titel`.

`screen`: `{ "typ": "screen", "karten": ["<Screen 1>", "<Screen 2>"], "text": "Alle Gruppen. Ein Ort.", "seite": "rechts", "tipp": { "x": 0.58, "y": 0.26 }, "zoom": { "x": 0.5, "y": 0.45 }, "sprecher": "…" }`. seite = wo das Handy steht. text höchstens 40 Zeichen.

`uebergang` (in jeder Szene, gilt für den Weg in diese Szene): siehe „Übergänge“ unter Freie Szene. Ohne Angabe wechseln zoom, schieben und kreis ab (älterer Look); setz in eigenen Videos jeden Übergang selbst.

`symbol`: weiße Strichzeichnung, die sich selbst zeichnet, mit Text darüber (höchstens 48 Zeichen). Symbole: haken, uhr, dokument, euro, haus, lupe, kalender, warnung, pokal, stern, schloss, glocke, handy, ordner, wachstum, frage, beleg, sparschwein, blitz, funken, liste, schutz.

Felder: `format` "9:16" (Reels, Storys, TikTok) oder "4:5" (Feed-Anzeigen). `musik` "ruhig", "keine", "beschreibung" (mit `musikBeschreibung`, das ist auch der Standard, wenn nur `musikBeschreibung` steht) oder "klang:<id>". `kamera` bei `bild`: "rein", "raus", "schwenk" oder "ruhig". `farbe` bei `zahl`: "gruen" (positiv, bezahlt), "rot" (überfällig), "orange" (Warnung), "blau" (neutral). `karte` bei `hook` und `zahl` ist ein optionales, abgedunkeltes Hintergrundbild, beim `outro` das Logo.
