---
name: Video erstellen
description: Hochwertige Reels und Werbevideos (auch „Brag“): Briefing und Referenzen deuten, Motive aus der Bibliothek, freie Szenen mit GSAP (eigene Animation, 3D, KI-Clips), Bewegung prüfen, mit video_rendern als MP4 in die Medien
---

Thomas will hochwertige Videos, die nicht generiert wirken: saubere Übergänge, flüssige Bewegung in 60 fps, echte Animation statt eingeblendeter Bilder. Referenzen aus dem Board **deutest** du (Bewegung, Tempo, Farben, Typo, Bildaufbau) und baust ihre Wirkung nach. Du klebst sie nicht als Bild ins Video.

**Die Referenzen bestimmen den Stil.** Jedes Video soll aussehen wie die Referenzen zu diesem Auftrag, nicht wie das vorige Video. Dafür hast du:
- **Freie Szenen** (`frei`) und **3D-Szenen** (`modell`): eigene Animation in HTML, CSS und JS (mit GSAP), 3D-Modelle, Bilder und KI-Clips als Material. Damit baust du den Stil der Referenz nach.
- **ImmoMVP-Bausteine** für freie Szenen: die echte App im Design B (`api.immoHandy`) und das Logo, das sich zeichnet (`api.immoLogo`). Sie haben keinen eigenen Stil: du setzt sie in die Welt der Referenz (Laptop, Hand, Tisch, 3D-Raum, Farben, Licht).
- **Motive** (`motiv`): fertige Szenen aus dem Demo-Reel „Samstag ohne Mietstress“. Sie tragen dessen Look (schwarz-rote Wortmontage, „STOPP.“ auf hellem Grund, blaues Handy, Leuchtbänder). Nimm sie nur, wenn das Briefing diesen Look will („wie das Samstag-Reel“) oder es keine Referenz gibt. Mit Referenzen in anderem Stil: keine Motive, sondern eigene Szenen mit den Bausteinen.
- **Feste Szenen** (`hook`, `screen`, `bild`, `clip`, `zahl`, `liste`, `aussage`, `symbol`, `outro`): ältere Vorlagen im BaxOS-Look. Nur, wenn Thomas sie ausdrücklich will.

Wiederhole nicht den Aufbau des Demo-Reels (Wort fällt → Wortmontage → Wendepunkt → Handy → Outro mit Leuchtbändern), außer das Briefing verlangt ihn. Aufbau, Übergänge und Tempo kommen aus den Referenzen.

## Ablauf

1. **Briefing lesen.** Thomas schickt meist ein Briefing (Thema, Zielgruppe, Kernaussage, Hook, Ablauf, Ton, Länge, Referenzen). Fehlt etwas Wichtiges, nimm das Naheliegende und schreib es in die Notiz an ihn. Eine Frage nur, wenn die Kernaussage fehlt.
2. **Referenzen zerlegen.** Hol jede Referenz (board_get, Read; bei Videos video_ansehen mit Schlüsselbildern und Bewegungsstreifen, Bild für Bild lesen, nicht nur das erste und letzte). Schreib eine Stil-Notiz mit konkreten Werten: Farben (Hex), Schriften (Grotesk, Serif, Pixel, Schreibschrift, Gewicht, Größe), Aufbau (welche Szene folgt auf welche), Tempo (Schnitte pro Sekunde), Kamera, Licht, Hintergrund, Ton. Dann die **Bewegungs-Tabelle** (je Szene, je Element und Eigenschaft eine Zeile):

   | Szene | Element | Eigenschaft | von → nach | Start s | Dauer s | Kurve | Staffel | Quelle |
   |---|---|---|---|---|---|---|---|---|
   | 1 | Titel | Wörter, Deckkraft + Unschärfe | 0 → 1, 10px → 0 | 0,20 | 0,14 je Wort | ease-out | 0,08 je Wort | Referenz A 0:02,1 |
   | 1 | Handy | y, Neigung | 900 → 0, −14° → −9° | 0,00 | 0,80 | expo.out | – | Referenz A 0:01,4 |

   So liest du sie aus den Bildern: das erste Bild, in dem sich ein Element ändert, und das letzte (Start = erstes ÷ fps, Dauer = Differenz). Hat es nach einem Drittel der Zeit schon mehr als die Hälfte des Wegs geschafft: ease-out; weniger als ein Viertel: ease-in; gleichmäßig: linear; schießt es über und kommt zurück: back oder Feder. Notier auch, was sich nicht bewegt. Ein „?“ in der Tabelle heißt: Bilder noch nicht gelesen.
3. **Szenenplan.** 15 bis 30 Sekunden. Szene 1 ist der Hook (in den ersten 2 Sekunden die Aussage, nicht das Logo), die letzte zeigt das Logo (im Stil der Referenz, mit `api.immoLogo`; `outro-logo` nur im Samstag-Look). Aufbau und Tempo wie in den Referenzen.
4. **Szenen bauen:** freie Szenen im Stil der Referenz, die App über `api.immoHandy`, das Logo über `api.immoLogo` (unten). Motive nur im Samstag-Look.
5. **Probebilder:** `video_probe` mit dem ganzen Drehbuch, jedes Bild mit Read ansehen und mit Referenzen und Stil-Notiz vergleichen. Fehler im Code kommen mit Szene und Sekunde zurück.
6. **Mit der Referenz vergleichen (Pflicht, wenn es Referenzen gibt):** Für jede Szene `video_probe` mit `"art": "vergleich"`, `referenz` (Karten-ID), `ref_von`/`ref_bis` (die Stelle in der Referenz) und `von`/`bis` (deine Szene, höchstens 6 s). Du bekommst ein Bild (oben Referenz, unten dein Video, gleiche Zeitpunkte) und Zahlen: Bildwechsel je Sekunde, Bewegung, Verlauf als Balken, Hauptfarben, Helligkeit. Ist die Referenz eine Bildschirmaufnahme (App-Oberfläche, Rand, quer im Hochformat), schneid den Videobereich mit `ausschnitt` `{ "x", "y", "b", "h" }` (Anteile von 0 bis 1) aus. Lies das Bild jedes Mal selbst: die Zahlen sagen, dass etwas abweicht, das Bild sagt was. Bestanden ist eine Szene, wenn die Bewegungs-Tabelle stimmt (Start und Ende je Zeile auf etwa 0,1 s, gleiche Kurvenart, gleiche Richtung, Weg auf etwa 10 % gleich, Staffel in gleicher Reihenfolge), die Hauptfarben passen und der Verlauf dieselbe Form hat. Sonst: die größte Abweichung beheben, neu vergleichen. Höchstens 3 Runden je Szene; was danach noch abweicht, nennst du Thomas mit Zahl und Grund (z. B. 3D-Szene der Referenz nicht nachbaubar). Nie still nachgeben.
7. **Bewegung prüfen (Pflicht):** `video_probe` mit `"art": "pruefen"` misst das ganze Video und nennt jede Stelle, an der 0,75 s lang nichts passiert, und die Bewegung je Szene. Jede gemeldete Stelle verbesserst du (außer dem ruhigen Schluss des Outros bis 2 s). Ein App-Screen, der länger als 1 s nur dasteht, ist eine solche Stelle, auch wenn ein Glanz darüber läuft oder die Kamera langsam schiebt. Danach für jede eigene Szene `"art": "streifen"` mit `von` und `bis` (höchstens 3 s): 12 Bilder nebeneinander. Prüf Bild für Bild: kommt jedes Element mit eigener Bewegung, gibt es Sprünge, steht ein Titel nach dem Landen still, während anderes läuft?
8. **Look-Durchgang (Pflicht, wenn es Referenzen gibt oder Thomas „hochwertig“ will):** Timing und Bewegung stehen jetzt, das ist erst das Gerüst. Ein Studio macht danach zwei Durchgänge: Look (Set, Material, Licht, Tiefe) und Finishing. Ruf `video_kritik` mit dem Drehbuch auf (`referenz`, `ausschnitt` und `ref_von`/`ref_bis` wie beim Vergleich, `vorgaben` mit bewussten Abweichungen wie Markenfarben). Ein unabhängiger Art Director sieht je Szene ein Standbild neben der Referenz und drei Bilder der Szene (Anfang, Mitte, Ende) und gibt eine Note und höchstens 5 Befunde; ein Screen, der nur dasteht, ist für ihn ein Befund (Leben). Behebe sie nach den Look-Regeln unten (größter Hebel zuerst, oft neue Sets beim 3D-Team), setz `stil.finish`, dann erneut `video_kritik`. Höchstens 2 Runden. Ziel Note 8; was darunter bleibt, nennst du Thomas mit Note und Grund.
9. **Rendern** mit `video_rendern`. Nenne Thomas Karten-ID, Länge, je Szene das Ergebnis des letzten Vergleichs (Bildwechsel, Bewegung, Farben, bestanden oder Rest mit Grund) und die Ergebnisse der Bewegungsprüfung. Veröffentliche nie ohne Freigabe (ask_approval).
10. **Überarbeiten:** `video_drehbuch` liefert das Drehbuch einer Video-Karte; ändern, neu rendern. Ein unveränderter Erzählertext kostet nichts extra.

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

## ImmoMVP-Bausteine (für freie Szenen)

Die echte App und das Logo, ohne eigenen Stil. Du setzt sie in den Stil der Referenz: Hintergrund, Licht, Farben, Schrift, Kamera und Übergänge baust du selbst.

- `api.immoHandy({ ansicht, … })` → Handy im Design B (390 × 844 px, dunkel) als Element `el`. Du platzierst und skalierst `el` selbst (z. B. `transform-origin: 0 0`, Skalierung 1,2 bis 2,2, Neigung, in einen Laptop- oder Hand-Rahmen, als Textur auf einer Fläche) und animierst die Teile mit GSAP.
  - `ansicht: "dashboard"` (Standard): Werte `mieter` (1 bis 3: `name`, `objekt`, `betrag`), `datum`, `splash` (true: Splash mit Logo davor). Teile: `kopf`, `karten` (in Leserichtung), `offeneMieten`, `zeilen`, `haken` (Knöpfe „Zahlung buchen“), `erinnern` (Glocken), `mahnungen` (Knopf „Mahnungen“), `betrag` (Element der Summe), `summe`, `mieter`, `cashflow`, `cashflowLinie` (SVG-Pfad zum Zeichnen), `splash`, `splashLogo`, `tabbar`, `spalte` (zum Scrollen: `y` tweenen), `eur(zahl)`.
  - `h.bezahlt(tl, i, at, { stehen, weg, text, tippen })`: Zeile `i` wird bezahlt. Ein Finger tippt auf den Haken, der Kreis mit den Initialen wird zum grünen Haken, der Punkt wird grün, „seit …“ wird zu „Bezahlt“, nach `stehen` s (0,9) verschwindet die Zeile (`weg: false` lässt sie stehen). Die Summe zählt von selbst mit (Summe = offene Beträge); setz `betrag` dann nicht mehr von Hand.
  - `ansicht: "nebenkosten"`: Werte `jahr`, `frist`, `kosten`, `vorauszahlungen`, `einheiten`, `objekte` (1 bis 4: `name`, `ort`, `betrag`), `knopf`, `meldung`. Teile: `kopf`, `leiste`, `kennzahlen`, `objekte`, `zeilen`, `inArbeit` und `erstellt` (Status je Zeile, zum Überblenden), `ring` (`strokeDashoffset` von `ringUmfang` bis 0), `knopf`, `meldung`, `tabbar`, `werte` (`kosten`, `vorauszahlungen`, `ergebnis`, `stand`, `standText`), `eur(zahl)`.
  - Beide Ansichten: `h.mitteilung(tl, at, { titel, text, zeit, dauer })` → Mitteilung wie auf dem iPhone (Glas, App-Symbol, „ImmoMVP“, „jetzt“) fällt von oben ins Display und geht nach `dauer` s (2,4; 0 = bleibt). Ohne `text` steht dort der erste offene Mieter mit Betrag (Dashboard) bzw. die Abrechnung (Nebenkosten).
  - Zahlen, die hochzählen, setzt du in der Bild-Funktion aus `l` (z. B. `h.betrag.textContent = h.eur(wert)`), nicht in Callbacks. Mit `h.bezahlt` macht das die App selbst.
- `api.immoLogo({ groesse })` → App-Symbol als Element `el` (Quadrat, Standard 220 px) und `striche` (Dach, Haus, Pfeilschaft, Pfeilspitze, je `{ el, laenge }`): zum Zeichnen `strokeDashoffset` von `laenge` auf 0, nacheinander. `glanz` ist der Lichtschein.
- Messen (`getBoundingClientRect`) erst im ersten Bild; Werte durch `api.massstab()` teilen.

```json
{ "typ": "frei", "dauer": 3.6, "kamera": "aus",
  "html": "<div class=\"welt\"><div class=\"raum\"></div></div><div class=\"titel\">Miete? Läuft.</div>",
  "css": ".welt{position:absolute;inset:0}.raum{position:absolute;inset:0;background:radial-gradient(60% 40% at 50% 62%,#3a1d08,#0a0705)}.titel{position:absolute;left:0;right:0;top:200px;text-align:center;font:italic 400 130px/1 'Instrument Serif';color:#FFB27A;z-index:5}",
  "js": "let fn = null;\nreturn (l) => {\n  if (!fn) {\n    const h = api.immoHandy({ mieter: [{ name: 'S. Berger', objekt: 'Wohnung 3', betrag: 780 }, { name: 'K. Yilmaz', objekt: 'Wohnung 5', betrag: 920 }] });\n    h.el.style.cssText = 'position:absolute;left:199px;top:420px;transform-origin:0 0';\n    root.querySelector('.welt').appendChild(h.el);\n    const tl = api.zeitleiste();\n    tl.fromTo(h.el, { scale: 1.75, rotation: -9, y: 1200 }, { scale: 1.75, rotation: -3, y: 0, duration: 0.8, ease: 'expo.out' }, 0)\n      .to(h.el, { rotation: 1, duration: 2.8, ease: 'none' }, 0.8);\n    api.vorlage.titel(tl, '.titel', 0.15, { art: 'maske' });\n    api.vorlage.nah(tl, h.zeilen[0], 0.7, { zoom: 2.2, dauer: 0.8, kamera: '.welt' });\n    h.bezahlt(tl, 0, 1.5);\n    api.vorlage.nah(tl, h.offeneMieten, 2.6, { zoom: 1.4, dauer: 0.7, kamera: '.welt' });\n    fn = (l) => tl.seek(Math.max(1e-4, l), false);\n  }\n  fn(l);\n};" }
```

Der Titel liegt außerhalb von `.welt`: die Kamera fährt an die Zeile heran, der Titel bleibt stehen. Die Summe zählt beim Bezahlen von selbst von 1.700 € auf 920 €.

## Die App lebt (Pflicht in jeder Szene mit der App)

Ein App-Screen, der nur eingeblendet, gekippt oder mit Glanz überzogen wird, wirkt billig, auch wenn das Bild schön ist. Die App zeigt, was der Satz sagt.

- **Kein Screen steht länger als 1 s ganz und unverändert im Bild.** Spätestens nach 1 s passiert in der App etwas oder die Kamera fährt an ein Detail.
- **Jede App-Szene hat mindestens eine Handlung** mit Folge: eine Zeile wird bezahlt (`h.bezahlt`), eine Mitteilung kommt (`h.mitteilung`), ein Finger tippt und danach ändert sich etwas (`api.vorlage.tippen`), eine Karte hebt sich aus dem Handy (`api.vorlage.heraus`), die App fächert sich auf (`api.vorlage.auffaechern`), die Seite scrollt (`spalte`), eine Zahl zählt.
- **Kamera nah:** mindestens einmal je App-Szene `api.vorlage.nah` an das Element, um das es im Satz geht (Betrag, Zeile, Knopf, Mitteilung), Zoom 1,5 bis 2,5. Titel, die stehen bleiben sollen, liegen außerhalb der Kamera-Ebene (`kamera: '.welt'`, Hintergrund und Handy in `.welt`).
- **Text und App passen:** Sagt der Satz „Mahnung“, sieht man die Mahnung (tippen auf `h.mahnungen`, danach die Mitteilung „Mahnung an … versendet“). Sagt er „bezahlt“, wird eine Zeile bezahlt und die Summe zählt mit. Keine Zahl im Text, die nicht in der App steht.
- **Zahlen stimmen:** Summe = offene Beträge (`h.bezahlt` rechnet selbst). In allen Szenen eines Videos dieselben Mieter und Beträge (dieselbe `mieter`-Liste übergeben).
- **Eröffnung:** In den ersten 0,8 s passiert etwas in der App (Mitteilung fällt ins Display, Splash öffnet sich, eine Zahl springt). Ein Handy mit schwarzem oder leerem Display gibt es nicht, auch nicht beim 3D-Team.
- **Takt einer App-Szene (3 bis 4,5 s):** 0 bis 0,6 Auftritt des Handys; ab 0,6 Kamera nah an das Detail; ab 1,1 die Handlung; ab 2,2 Kamera auf die Folge (Summe, Karte, Mitteilung); ab 2,8 zweite Handlung oder Übergang.

## Bewegung, die nicht generiert wirkt (Regeln)

Gemessen an Thomas' Referenzen, angelehnt an den Motion-Leitfaden von HyperFrames (HeyGen, Apache-2.0); der Ablauf aus Messen, Bauen und Vergleichen folgt „reanimate“ (Niaz Morshed, MIT):
- **Schnelle Bewegung** dauert 0,3 bis 0,6 s und hat Bewegungsunschärfe (`api.bewegt`). Eine Bewegung ist ein Tween.
- **Ankommen langsam, Abgehen sauber:** Auftritte mit langem Auslauf (`expo.out`, `power4.out`), Kamera und Farbflut beidseitig (`power2.inOut`), Zoom hindurch und Abgang beschleunigen (`power3.in`). Abgänge sind 40 bis 50 % kürzer als Auftritte. Nie überall dieselbe Kurve mit 0,5 s.
- **Kurven mit Charakter** (in GSAP als `ease: 'name'` angemeldet): `rampe` (langsam los, in der Mitte sehr schnell, weich landen: Speed-Ramp für Kamera und Zooms), `anlauf` (erst ein Stück zurück, dann los: Ausholen vor einem Wurf oder Whip), `akzent` (schießt etwa 10 % über und setzt sich: Wort schlägt ein), `einrasten` (über, kurz zurück, fest: Karte oder Logo rastet ein), `stopp` (explodiert los und steht hart: Treffer auf dem Schlag). Außerhalb von GSAP `api.kurve('akzent')(k)`. Überschwingen gehört auf Treffer, nicht auf jede Bewegung.
- **Überlappen:** das nächste Element startet, wenn das vorige zu 30 bis 50 % da ist. Staffelung: Buchstaben 0,02 bis 0,04 s, Wörter 0,06 bis 0,12 s, Listen 0,04 bis 0,08 s.
- **Titel:** ein gelandeter Titel steht still, die Bewegung wandert zum nächsten Element, zur Kamera oder in den Hintergrund. Auftritte abwechseln: Wort für Wort scharf werdend (`api.blurEin`), von grau zu weiß, Buchstaben fallen, Wort rollt wie ein Spielautomat. Nie jedes Element mit Einblenden und Hochgleiten.
- **Lesezeit:** eine Zeile steht etwa 0,5 s plus 0,3 s je Wort, die letzte Zeile des Videos mindestens 2 s.
- **Größe:** Hauptwörter füllen 60 bis 90 % der Breite (`api.fuellen`), leise Zeilen 2,5 bis 4 % der Bildhöhe. Ein Wort in Akzentfarbe, das Bedeutung trägt.
- **Rhythmus:** Tempo wechseln. Montagen schneiden alle 0,13 bis 0,8 s; Produktszenen halten den Rahmen länger, während die App arbeitet (Zahlen zählen, Haken erscheinen, Karten lösen sich heraus).
- **Tempo-Kurve:** Plane das Video wie Musik: Hook dicht, dann Luft holen, Aufbau mit immer kürzeren Einstellungen, Höhepunkt am dichtesten, ruhiges Ende. Nie drei Szenen hintereinander gleich lang; kurze Szenen dürfen 0,4 s sein. Nach einem großen Treffer hält das Bild 0,4 bis 0,8 s (das Motiv rastet ein, nichts Neues kommt dazu), erst dann geht es weiter. `video_bewerten` misst die Streuung der Einstellungslängen und die Bewegung je Sekunde; gleich lange Schnitte oder überall gleich viel Bewegung heißen nachbessern.
- **Auf den Takt:** BaxOS misst beim Render die Schläge der Musik und schiebt jeden Szenenwechsel auf den nächsten Schlag (höchstens 0,18 s) oder ein Achtel (höchstens 0,1 s); die Musik wird dafür bis zu 1 s vorgespult. In der Szene liegen die Schläge in `api.takt`: setz Treffer innerhalb der Szene auf `api.takt.schlaege` oder `api.takt.achtel`.
- **Übergänge mit Grund:** 3 bis 5 Arten je Video, jeweils von etwas im Bild ausgelöst: Zoom durch ein Element (`api.vorlage.durchflug`, dann `schnitt`), Objekt wird zur Welt, Farbflut, Whip mit Unschärfe (`whip-hoch`, `whip-runter`, `whip-rechts`, `wisch`), harter Schnitt mit kurzem Abdunkeln (`abblende`), Licht (`blitz`, `lichtleck`), Unschärfe (`fokus`). Höchstens ein Drittel der Szenenwechsel sind harte Schnitte; zwei Welten nie einfach überblenden. Schnitt im schnellsten Moment einer Bewegung, Richtung und Tempo auf beiden Seiten gleich (Whip nach oben → nächste Szene kommt von unten).
- **Was generiert aussieht:** atmende oder schwebende Dauerschleifen statt echter Bewegung, Titel, die nach dem Landen weiter gleiten oder wachsen, langsames Heranschieben am Szenenende, Hüpfen auf Oberflächen, jede Szene gleich eröffnet. Darum bei freien Szenen `"kamera": "aus"` und die Kamera selbst führen.
- **Ton:** Sounddesign folgt den Schnitten (Whoosh beim Whip, Schlag beim Landen, heller Ton bei Erfolg), Musik ruhig darunter. Starke Bewegung braucht keinen lauten Ton.

## Look-Regeln (was aus dem Gerüst einen Werbefilm macht)

Gemessen an dem, was Thomas' Referenzen von einem Gerüst unterscheidet. Der Art Director (`video_kritik`) prüft genau diese Punkte.
- **Welt statt Leere:** Jede Einstellung ist ein Set: 6 bis 12 Requisiten, Bild randvoll, Objekte am Rand angeschnitten. Nie ein Motiv allein auf Weiß oder Schwarz. Ein Schreibtisch hat Papier mit Skizzen und Text, Stiftebecher, Tasse, Notizbuch; ein Raum hat Fenster mit Licht, Regal, Stuhl, Pflanze. Volle Sets bestellst du beim 3D-Team (Requisitenliste und Licht im Auftrag nennen; es hat fertige Sets wie Schreibtisch und Raum mit Fensterlicht, Papier mit Druck, Umschlag, Band, 3D-Schrift und echte Materialien, Licht und Requisiten von Poly Haven), in freien Szenen baust du sie mit Bildern, `api.drei` und Ebenen.
- **Material statt Form:** Papier hat Struktur und Druck, Glas spiegelt, Metall glänzt, Kunststoff hat Glanzpunkte. Ein Band ist ein Band mit Kurven, kein Balken; ein Umschlag hat Falz und Schatten. Flache Vektorformen nur als bewusste Grafik.
- **Licht:** ein klares Hauptlicht (Fenster, Softbox), Glanzlichter auf Kanten, weiche Schatten unter jedem Objekt. Gleichmäßig helles Bild wirkt billig.
- **Tiefe:** mindestens drei Ebenen; im Vordergrund zieht etwas unscharf vorbei (Papier, Partikel, Kante), das Motiv ist scharf, der Hintergrund weich. Unterschiedlich schnell bewegt (Parallaxe).
- **Schrift im Raum:** Titel stehen nicht als Balken oder Überschrift oben drauf. Ein Schlüsselwort wird zum Objekt (3D-Taste, aufgeblasenes Wort, Schrift auf Papier), Text steht auch mal hinter einem Objekt oder perspektivisch auf einer Fläche. Kein grauer Balken hinter Text.
- **Übergänge aus der Bewegung:** Kamera fliegt durch ein Objekt, Licht flutet das Bild, ein Objekt füllt das Bild. Kein Kreis- oder Quadrat-Wischer.
- **Finishing über alles:** `"stil": { "finish": "kino" }` (oder `"dezent"`) legt wie im Compositing eines Studios Überstrahlung an hellen Stellen, Lichtschein, Staub im Licht, Vignette und einen Farblook über das ganze Video; das Korn lebt dann je Bild. Einzelwerte von 0 bis 1 gehen auch: `"finish": { "vorlage": "kino", "ueberstrahlung": 0.5, "lichtschein": 0.3, "staub": 0.4, "vignette": 0.3, "look": "kuehl" }` (look: neutral, kuehl, warm). Kostet Renderzeit; für Probebilder gilt es schon.

## Was ein Video hochwertig macht (Prüfliste für jede freie Szene)

- **Bild füllen.** Das Hauptmotiv nimmt 60 bis 90 % der Bildbreite ein. Nah ran statt klein in der Mitte. Leerer dunkler Raum ist kein Stil. Karten, Handys, Zettel groß und angeschnitten am Rand wirken teurer als kleine, vollständige Elemente.
- **Bewegung die ganze Szene lang.** Der Auftritt dauert 0,3 bis 0,5 s, danach bewegt sich weiter etwas: Zähler zählen, Elemente schweben, Licht wandert, Teile setzen sich nacheinander. Nach 0,6 s darf nicht alles stehen. BaxOS schiebt eine freie Szene ohne `"kamera": "aus"` langsam heran; das wirkt generiert, setz darum `"kamera": "aus"` und führ die Kamera selbst (Punch-in, Whip, Fahrt).
- **Schnitte innerhalb der Szene.** Der Erzähler bestimmt die Szenenlänge (2 bis 3 s pro Satz). Schnelle Cuts entstehen darum *in* der Szene: Teil sie mit `api.schnitt(l, [0.7, 1.4])` in 2 bis 3 Einstellungen (anderer Ausschnitt, andere Größe, anderes Element). Jede Einstellung startet mit eigenem Auftritt. So kommt alle 0,6 bis 1 s ein neues Bild, ohne dass der Erzähler hetzt.
- **Kamera.** Zwischen den Einstellungen Größe wechseln (Totale → Nah → Detail). Punch-in (Skalierung 1,15 → 1 in 0,2 s) auf Pointen. `api.wackeln(l, staerke)` nur für Stress-Momente und nur kurz.
- **Ebenen.** Mindestens drei: Hintergrund (Verlauf, Licht, Muster in Bewegung), Motiv, Vordergrund-Details (Partikel, Lichtreflexe, kleine Icons). Unterschiedlich schnell (Parallaxe).
- **Rhythmus statt Lärm.** Starke Bewegung braucht keinen lauten Ton. Lieber eine ruhige, warme Musik und höchstens 1 bis 2 dezente Geräusche als eine aggressive Spur.
- **Bewegungsprüfung bestanden:** `video_probe` mit `art: "pruefen"` meldet keine Stelle ohne Bewegung (außer dem Outro-Schluss), jede eigene Szene hat mindestens „gut“.

## Freie Szene

Bau Bewegung mit **GSAP** als pausierte Zeitleiste, die BaxOS in jedem Bild auf die Zeit setzt. So entstehen Kurven, Staffelung und Überlappung wie in einem Motion-Programm:

```json
{ "typ": "frei", "dauer": 2.4, "kamera": "aus", "uebergang": "schnitt",
  "html": "<div class=\"bg\"></div><div class=\"box\"><span class=\"wort\">FERTIG.</span></div><div class=\"zeile\">Abrechnung verschickt</div>",
  "css": ".bg{position:absolute;inset:0;background:#000}.box{position:absolute;inset:0;display:flex;align-items:center;justify-content:center}.wort{font:900 200px/1 Inter;letter-spacing:-.05em;color:#fff;white-space:nowrap}.zeile{position:absolute;left:0;right:0;top:300px;text-align:center;font:600 54px/1 Inter;color:#0A84FF}.c,.w{display:inline-block}",
  "js": "let fn = null;\nreturn (l) => {\n  if (!fn) {\n    const wort = root.querySelector('.wort'), zeile = root.querySelector('.zeile');\n    const cs = api.zerlegen(wort, 'c'); api.fuellen(wort, 980, 320);\n    const tl = api.zeitleiste();\n    tl.from(cs, { y: -1100, duration: 0.5, ease: 'expo.out', stagger: 0.04 }, 0);\n    api.blurEin(tl, api.zerlegen(zeile, 'w'), 0.45);\n    tl.to(cs, { x: -1700, duration: 0.32, ease: 'power3.in', stagger: 0.012 }, 2.0);\n    fn = api.bewegt(tl, cs, 0.6);\n  }\n  fn(l);\n};" }
```

Messen (Breiten, `api.fuellen`) geht erst im ersten Bild, nicht im Aufbau: darum baut das Beispiel die Zeitleiste beim ersten Aufruf.

- **html/css:** Bühne ist 1080 × 1920 (9:16) bzw. 1080 × 1350 (4:5), Ursprung oben links, alles `position:absolute`. Schrift Inter (500 bis 900). Schreib dein CSS für die Elemente dieser Szene (BaxOS setzt es unter die Szene); kein `<script>`, `<style>` oder `<link>` im html, keine on…-Attribute. Eine 3D-Fläche (`api.drei`) liegt unter deinem HTML: Text darüber braucht kein z-index. Bilder aus dem Board: `<img data-karte="ID">` oder ein Element mit `data-karte` (wird Hintergrundbild); die IDs müssen in `karten` stehen.
- **js** ist der Rumpf von `function (root, api)`. Er baut einmal auf und gibt `(l, d) => { … }` zurück: `l` = Sekunden seit Szenenbeginn, `d` = Szenenlänge. Darf auch ein Promise auf diese Funktion zurückgeben (z. B. nach dem Laden eines 3D-Modells). Kein `setTimeout`, kein `requestAnimationFrame`, kein `Date`, kein `Math.random` (für Zufall `api.zufall(startwert)`, liefert eine Funktion wie Math.random): jedes Bild hängt nur von `l` ab. Die Bild-Funktion malt sofort, ohne Promise. Kein Netz, keine Dateien außer den angegebenen Karten.
- **api:** `W`, `H`, `dauer`, `TALL` (9:16), `TOP` (Höhe der Textzeile oben); **GSAP:** `gsap`, `zeitleiste(opt)` (pausierte Zeitleiste, Standardkurve `power3.out`; im Bild `tl.seek(Math.max(1e-4, l), false)`, damit ein `set` bei 0 auch im ersten Bild greift), `bewegt(tl, elemente, staerke)` → `(l) => {}` setzt die Zeitleiste auf `l` und gibt den Elementen echte Bewegungsunschärfe in Bewegungsrichtung (Stärke 0,4 bis 0,6; das Element darf dann keinen eigenen `filter` tweenen), `zerlegen(el, 'c' | 'w')` (Buchstaben bzw. Wörter als Spans), `fuellen(el, breite, max)` (Schrift so groß, dass der Text `breite` px füllt), `blurEin(tl, els, zeit, staffel)` und `blurAus(tl, els, zeit)`, `funken({ farbe, anzahl, seed, steigen, z })` → `(l, staerke) => {}` (glühende Partikel; `bewegt` höchstens 12-mal, `funken` höchstens 3-mal je Szene, beide nur beim Aufbau), `massstab()` (Skalierung der Szene durch Übergang; Werte aus `getBoundingClientRect` dadurch teilen), `jedesBild(f)` (f(l) läuft nach jedem Bild deiner Funktion), `kurve(name)` (eine Kurve als Funktion k → Wert, etwa `api.kurve('einrasten')`), `takt` (`{ schlaege, achtel, periode, bpm, gemessen, naechster(l) }`: Schläge in Sekunden seit Szenenbeginn, nur innerhalb der Szene; ohne Musik mit Takt leer). GSAP läuft nur über die Zeitleiste: ein direktes `gsap.to(...)` ohne Zeitleiste steht still, und Callbacks (`onUpdate`, `call`) dürfen nichts verändern, was das Bild bestimmt; Schnitte: `schnitt(l, [grenzen])` → `{ i, l }`, `wackeln(l, staerke)` → `{ x, y, r }`; Zeit: `prog(l, a, b)`, `lerp(a, b, k)`, `clamp(k)`, `eOut`, `eIn`, `eInOut`, `federn(k)`; Bausteine im alten BaxOS-Look: `aufbau`, `rise`, `slam`, `ringe(y)`, `symbol(name)`, `finger`, `haken`; `bild(id)` (URL einer Karte); 3D: `drei({ fov, w, h, left, top, belichtung })` → `{ THREE, scene, camera, renderer, render() }`, `modell(id)`, `einpassen(obj, groesse)`, `abstand(camera, obj, rand)`, `animation(gltf, obj)`; `THREE`; `el(tag, klasse, html)`, `esc(text)`, `zufall(startwert)`; GSAP-Plugins: `teilen`, `verwuerfeln`, `SplitText`, `CustomEase`, `MorphSVG`, `DrawSVG`, `MotionPath` (siehe unten); Vorlagen: `vorlage` (siehe „Vorlagen für freie Szenen“). `drei()` nur beim Aufbau, höchstens 8 je Video.
- **Schriften:** Inter (100 bis 900) und `'Instrument Serif'` (normal und kursiv) für ruhige Gegenzeilen.

**GSAP-Plugins (alle geladen und angemeldet).** Damit baust du die Technik der Referenzen nach, statt sie mit Einblenden zu ersetzen:
- **Text** `api.teilen(el, { type: 'lines,words,chars', mask: 'lines' })` → `{ lines, words, chars, masks }` (SplitText). Mit `mask` steckt jede Zeile in einer Maske: `tl.from(s.lines, { yPercent: 110, duration: 0.7, ease: 'expo.out', stagger: 0.1 })` lässt Zeilen aus dem Nichts aufsteigen. Nur teilen, was du bewegst. Mit `lines` erst im ersten Bild teilen (misst Zeilen), `words` und `chars` gehen auch beim Aufbau; für Buchstaben im CSS `font-kerning:none`. Selektoren suchen nur in deiner Szene.
- **Linien zeichnen** `tl.fromTo(pfad, { drawSVG: '0% 0%' }, { drawSVG: '0% 100%', duration: 1.2, ease: 'power2.inOut' })` (Pfad braucht `stroke`); `drawSVG: '40% 60%'` zeigt nur ein Stück, das wandern kann. Unterstreichen, Haken, Diagramm-Linien, Pfeile, Unterschrift.
- **Formen verwandeln** `tl.to(pfad, { morphSVG: zielElement oder 'M…', duration: 0.6, ease: 'power3.inOut' })` (Element übergeben, nicht '#id': IDs gelten im ganzen Video): Symbol wird zu Symbol, Karte wird zu Knopf. Kreise und Rechtecke vorher `api.MorphSVG.convertToPath(el)`; verdreht sich die Form, `morphSVG: { shape, shapeIndex: 2 }` fest setzen.
- **Bahn** `tl.to(el, { motionPath: { path: pfad, align: pfad, alignOrigin: [0.5, 0.5], autoRotate: true }, duration: 1.2 })`: Objekt fliegt eine Kurve (Papierflieger, Münze, Cursor), mit `api.bewegt` verwischt.
- **Eigene Kurven** `api.CustomEase.create('name', '.2,.8,.2,1')` oder als Pfad `'M0,0 C…'`, dann `ease: 'name'`. Für Zooms über große Faktoren `ease: 'expoScale(1, 20)'` (gleichmäßiges Tempo, die Zahlen sind Start- und Endmaßstab des Tweens), mit Beschleunigung `'expoScale(1, 20, power2.in)'`. Außerdem `slow(0.7, 0.7)` (Zeitlupe in der Mitte) und `rough({strength: 1, points: 20})` (Flackern; ohne Leerzeichen nach der Klammer).
- **Verwürfeln** `const v = api.verwuerfeln(el, '8.470 €', { start: 0.4, dauer: 0.8 })`, im Bild `v(l)`: Zeichen laufen wie ein Decoder ein und rasten von links ein (Zahlen nur mit Ziffern; `zeichen`, `tempo`, `seed`; vor `start` flackert der ganze Text, mit `vorher: ''` steht dort nichts). Nicht für ruhige, edle Szenen.

**GSAP-Regeln** (nach den offiziellen GSAP-Skills, MIT):
- Mehrere `from()`/`fromTo()` auf dieselbe Eigenschaft desselben Elements: ab dem zweiten `immediateRender: false`, sonst überschreibt der Startwert den ersten Auftritt.
- Transform-Kurznamen statt `transform`-Text oder `top`/`left`: `x`, `y`, `xPercent`, `yPercent`, `scale`, `rotation`, `rotationX/Y`, `transformOrigin`; `autoAlpha` statt `opacity`, wenn etwas ganz verschwindet.
- Position statt Verzögerung: `tl.to(a, {…}, 0.4)`, `'<'` (mit dem vorigen), `'<0.15'` (0,15 s nach dessen Start), `'>-0.1'`, Marken mit `tl.addLabel('auftritt', 0.6)`.
- Staffel als Objekt: `stagger: { each: 0.05, from: 'center' | 'edges' | 'end' | 'random', grid: [zeilen, spalten], ease: 'power2.in' }` (`grid: 'auto'` misst und geht nur im ersten Bild); Werte verteilen mit `gsap.utils.distribute({ base: 0.6, amount: 0.4, from: 'center' })`.
- Zufall nur beim Aufbau ziehen: `api.zufall(startwert)` oder `gsap.utils.random(a, b)` beim Bau der Zeitleiste, `from: 'random'` geht auch. Keine `'random(…)'`-Texte als Tween-Werte: GSAP würfelt sie erst, wenn der Tween zum ersten Mal läuft, dann zeigen Probebild und Video verschiedene Werte.
- Mehrstufig ohne neue Tweens: `keyframes: [{ x: 120, duration: 0.3 }, { y: -40, duration: 0.2 }]`. Hilfen: `gsap.utils.mapRange`, `interpolate`, `clamp`, `snap`, `wrap`.
- Die Bild-Funktion darf `tl.seek(…)` zurückgeben. Keine Endlosschleifen (`repeat: -1`) für Titel oder Oberflächen.
- **Stil fürs Video:** Für Videos im Stil der Motive `"stil": { "untertitel": false, "leuchten": false, "ringe": false }` (kein blauer Schein, keine Vignette über deinen Farben).
- `text` (optional) setzt einen Satz oben im BaxOS-Stil, der sich Wort für Wort aufbaut.
- `dauer` (0,4 bis 15 s, bei jeder Szene möglich) ist die Mindestlänge; mit Erzähler kann die Szene länger werden. BaxOS schiebt den Szenenwechsel auf den nächsten Schlag der Musik: Eine freie Szene kann dabei bis zu 0,18 s kürzer werden, darum rechnest du Abgänge am Szenenende mit `d` (Szenenlänge, zweites Argument der Bild-Funktion), nicht mit festen Zeiten. Motive und feste Szenen werden nie kürzer.

**3D in einer freien Szene:**
```js
const v = api.drei({ fov: 28 });
return api.modell('<3D-Karte>').then((g) => {
  const m = api.einpassen(g.scene, 2.2); v.scene.add(m);
  const anim = api.animation(g, g.scene);
  return (l, d) => {
    const k = api.eOut(api.prog(l, 0, 0.8));
    m.rotation.y = api.lerp(-1.2, 0.3, k) + l * 0.15;
    v.camera.position.set(0, 0.4, api.abstand(v.camera, m, 0.85) * api.lerp(1.4, 1, k)); v.camera.lookAt(0, 0, 0);
    anim(l); v.render();
  };
});
```

**Nur ein Modell zeigen** geht schneller mit der festen 3D-Szene: `{ "typ": "modell", "karte": "<3D-Karte>", "kamera": "drehen", "text": "Dein Objekt. In 3D.", "dauer": 3 }`. kamera: drehen, heran, schwenk, flug oder ruhig. Eingebaute Animationen des Modells laufen mit.

## Übergänge (`uebergang` in jeder Szene, gilt für den Weg in diese Szene)

Nach dem Motion-Leitfaden von HyperFrames (HeyGen, Apache-2.0). Die mit * wechseln das Bild genau am Schnitt: die alte Szene endet mit ihrer Bewegung, die neue beginnt mit ihrer.

| uebergang | Wirkung | passt zu |
|---|---|---|
| `schnitt` | harter Schnitt | Pointe, Schnitt im schnellsten Moment einer Bewegung, nach `api.vorlage.durchflug` |
| `durchflug`* | alte Szene schießt auf 2,6-fach mit Unschärfe nach vorn, neue landet groß und unscharf und wird scharf (0,7 s) | Kapitelwechsel mit Energie, „hinein in die App“ |
| `blitz`* | Überbelichtung: alte Szene wird hell, weißer Blitz am Schnitt, neue kommt aus dem Licht (0,7 s) | Wendepunkt, Erfolgsmoment, Wechsel dunkel → hell |
| `lichtleck`* | warmer Lichteinfall wandert über den Schnitt (mit `finish.look: "kuehl"` blau) (0,9 s) | ruhige Wechsel mit Gefühl, Raum → Produkt |
| `fokus`* | alte Szene verschwimmt, neue wird scharf, der Grund bleibt (0,6 s) | gleiche Welt, neuer Gedanke; ruhige Szenen |
| `abblende`* | die letzten 3 Bilder der alten Szene 40 % dunkler, dann harter Schnitt | ein Schnitt, der gewollt wirken soll |
| `whip-hoch`, `whip-runter`, `whip-rechts`, `wisch` (nach links) | beide Szenen fliegen mit Unschärfe in Laufrichtung (0,3 s) | Montage, Tempo; Richtung der Bewegung im Bild weiterführen |
| `zoom`, `schieben`, `kreis` | ältere weiche Übergänge | nur, wenn die Referenz genau das zeigt; `kreis` nie in hochwertigen Videos |

**Eigene Länge:** `"uebergangDauer"` (0,1 bis 1,5 s) in der Szene ändert die Länge ihres Übergangs, etwa `"uebergang": "whip-hoch", "uebergangDauer": 0.18` im Höhepunkt oder `"uebergang": "lichtleck", "uebergangDauer": 1.2` in der Atempause. Nicht bei `schnitt` und `abblende`. Nicht jeder Übergang gleich lang: kurz, wo es drängt, lang, wo das Video atmet. BaxOS kürzt ihn auf höchstens 90 % der kürzeren Szene.

## Vorlagen für freie Szenen (`api.vorlage`)

Fertige Bausteine nach den gemessenen Werten von HyperFrames; nimm sie, statt dieselbe Bewegung jedes Mal neu zu schreiben. Elemente gehen als Element, Liste oder Selektor (sucht nur in deiner Szene). Bausteine, die messen (`titel` mit `maske`, `rolle`, `klick`, `nah`, `durchflug`, `tippen`, `h.bezahlt`), rufst du im ersten Bild auf, wie im Beispiel oben; `nah` und `durchflug` messen zum Zeitpunkt der Fahrt aus der Zeitleiste, darum erst nach den Tweens des Handys und nach `heraus`/`auffaechern`. Fahrten derselben Ebene (`nah`, `durchflug`) laufen nacheinander und werden in zeitlicher Reihenfolge aufgerufen (überlappen sie, kommt ein Fehler). Bausteine mit `(l) => {}` laufen je Bild; `heraus`, `auffaechern` und `h.bezahlt` ruft die Szene selbst nach deiner Bild-Funktion auf (eigene Funktionen dafür: `api.jedesBild(f)`).

| Baustein | Wirkung |
|---|---|
| `titel(tl, el, at, { art })` | Titel auf eine von fünf Arten: `maske` (Zeilen steigen aus einer Maske, 0,7 s, `expo.out`), `scharf` (Wörter blur 6 → 0 in 0,13 s, 0,067 s versetzt), `grau` (Wörter von grau zur Schriftfarbe), `buchstaben` (Buchstaben 0,3 → 1 mit leichter Unschärfe, für Namen), `zeile` (ganze Zeile wird scharf). Gibt die Teile zurück. Je Video die Arten abwechseln. |
| `rolle(el, ['schreiben', 'prüfen', 'versenden'], { start, je })` → `(l) => {}` | Ein Wort im Satz rollt wie ein Spielautomat und bleibt auf dem letzten stehen. `el` ist ein Span im Satz. |
| `zaehler(el, { von, bis, format, start, dauer })` → `(l) => {}` | Zahl zählt hoch, kommt genau an, ein ruhiger Puls beim Landen. `format`: `zahl`, `eur` (8.470 €), `eur2`, `prozent`. |
| `klick(tl, ziel, at, { von, zeiger })` | Mauszeiger kommt gebremst ins Bild, drückt `ziel` (beide geben kurz nach), bleibt darunter stehen. `von`: `unten-rechts`, `unten-links`, `rechts`, `links`, `unten`; `zeiger: 'finger'` für die Hand. |
| `glanz(tl, el, at, { dauer, winkel, staerke })` | Lichtstreifen fährt über Karte, Handy oder Glas (setzt `overflow:hidden` am Element). |
| `fokus(tl, vorne, hinten, at, { staerke })` | Schärfe wandert vom einen zum anderen (Rack Focus). Nicht mit `api.bewegt` auf denselben Elementen. |
| `tiefe({ ebenen: [{ el, z }], fahrt: [{ zeit, x, y, zoom }], unschaerfe, fokus })` → `(l) => {}` | Kamera mit Parallaxe: z 0 vorne, 1 Motiv, 3 weit hinten; `unschaerfe` Pixel je Tiefenschritt Abstand zum Fokus. |
| `durchflug(tl, el, at, { dauer })` | Kamera fliegt in ein Element, bis seine Fläche das Bild füllt (Knopf, Karte). Nächste Szene in dieser Farbe mit `"uebergang": "schnitt"`. Bewegt die ganze Szene und beginnt dort, wo `nah` endete. |
| `nah(tl, el, at, { zoom, dauer, kamera, fokus })` | Kamera fährt an ein Element heran und hält (Betrag, Zeile, Knopf, Mitteilung): Element in der Bildmitte (oder bei `fokus: [x, y]`), Zoom höchstens so groß, dass es ganz im Bild bleibt, das Bild bleibt voll. `el` null = zurück aufs ganze Bild. Jede Fahrt beginnt am Stand der letzten. `kamera`: Ebene, die sich bewegt (Standard die ganze Szene). Leichte Bewegungsunschärfe (`unschaerfe` px, 0 = aus). |
| `tippen(tl, ziel, at, { groesse, x, y })` | Finger tippt in der App: heller Druckpunkt wie bei Bildschirmaufnahmen, das Ziel gibt nach und hellt auf. Folgt dem Ziel überallhin (Kamera, gehobene Karte). Danach muss etwas passieren. |
| `heraus(karte, { ab, dauer, bis, hoehe, groesse, versatz, kippen })` → `(l) => {}` | Eine Karte der App hebt sich aus dem Handy und schwebt darüber (Perspektive, Schatten, Lichtstreifen), das Handy wird dunkler und unscharf, an ihrem Platz bleibt ein graviertes Loch. `bis`: Sekunde, ab der sie zurückkehrt. Ihr Inhalt bleibt die App (`h.bezahlt`, `tippen` wirken weiter). |
| `auffaechern(els, { ab, dauer, bis, abstand, kippen })` → `(l) => {}` | Explosionsansicht: das Handy kippt in den Raum (`kippen` Grad oder `{ x, y, z }`, Standard 50/0/−30), die Elemente (`[h.kopf, ...h.karten]`) heben sich als Stufen übereinander (`abstand` px je Stufe). Nur Elemente im Fluss der Seite, keine Tab-Leiste. Nicht zusammen mit `heraus` auf derselben Karte. |
| `raster(tl, els, at, { staffel, richtung, grid })` | Karten und Listen setzen sich nacheinander, Blende und kurzer Weg, ohne Überschwingen; `grid: [zeilen, spalten]`. |
| `strich(tl, pfade, at, { dauer, fuellen })` | SVG-Strich zeichnet sich (Haken, Unterschrift, Skizze), geschlossene Formen füllen sich danach. |

## Szenen-Vorlagen (Aufbau typischer Szenen)

Bauanleitungen, keine fertigen Szenen: Welt, Farben und Schrift kommen aus der Referenz. Zeiten in Sekunden ab Szenenbeginn.

- **Hook (1,5 bis 2,5 s):** Schlüsselwort füllt 60 bis 90 % der Breite (`api.fuellen`), `titel` mit `maske` ab 0,1; bei 0,6 kommt die leise Zeile (`scharf`). Vordergrund zieht unscharf vorbei, Hintergrund bewegt sich langsam (`tiefe`). Die nächste Szene bekommt `"uebergang": "whip-hoch"` oder `"durchflug"`.
- **Problem-Montage (2 bis 3 s):** 3 bis 5 Bilder in der Szene (`api.schnitt(l, [0.5, 1.0, 1.5])`), jedes mit eigenem Auftritt; ein Wort rollt (`rolle`) oder Zettel fliegen ins Bild (`motionPath`). Die nächste Szene bekommt `"uebergang": "abblende"` oder `"blitz"` als Wendepunkt.
- **Produkt-Auftritt (3 bis 4,5 s, Takt wie unter „Die App lebt“):** Handy (`api.immoHandy`) im Set fliegt ein; bei 0,6 `nah` an die Zeile, um die es geht; bei 1,1 `h.bezahlt` (oder `tippen` auf `h.mahnungen` und danach `h.mitteilung`); bei 2,2 `nah` zurück auf die Karte, die Summe zählt; Karten der App mit `raster` nur beim Auftritt. Hinein in die nächste Szene mit `api.vorlage.durchflug` auf einen Knopf, die nächste Szene beginnt in der Knopffarbe mit `"uebergang": "schnitt"`.
- **Hook mit App (1,5 bis 2,5 s):** Handy fliegt ein (oder Splash öffnet sich, `splash: true`), nach 0,5 s fällt `h.mitteilung` („Miete offen: …“), `nah` auf die Mitteilung, `tippen` darauf, Übergang in die App-Szene.
- **Karte im Raum (2,5 bis 3,5 s):** `heraus` hebt die Karte, um die es geht, bei 0,4; darin `tippen` und `h.bezahlt`; mit `bis` legt sie sich zurück, danach `h.mitteilung` als Bestätigung.
- **Überblick (2,5 bis 3 s):** `auffaechern` mit `[h.kopf, ...h.karten.slice(0, 4)]`, Titel dazu; passt vor das Logo.
- **Beweis-Zahl (2 bis 2,5 s):** große Zahl mit `zaehler` (1,2 bis 1,6 s), darunter `titel` `grau`, danach 0,5 s stehen lassen. Ein Haken mit `strich`.
- **Funktionen (3 bis 4 s):** 3 bis 6 Kacheln mit `raster` (`grid`), je Kachel ein Symbol mit `strich`; die wichtigste bekommt `glanz` und Akzentfarbe.
- **Schluss (2,5 bis 3 s):** Logo zeichnet sich (`api.immoLogo` und `strich`), Claim mit `titel` `buchstaben` oder `scharf`, steht mindestens 2 s still. Diese Szene bekommt `"uebergang": "lichtleck"` oder `"fokus"`.

## Echte 3D-Clips vom 3D-Team

Zeigt eine Referenz echten 3D-Look (weiches Licht, Materialien, Tiefe, eine Kamera, die durch einen Raum fährt, wie aus Blender oder Cinema 4D), baust du das nicht in HTML nach. Das 3D-Team baut den Clip in Blender:

1. Mit `auftrag_an_team` an „3D“, immer in dieser Gliederung (eine Zeile je Punkt, fehlt einer, nimmt das 3D-Team die Vorgabe und du bekommst einen Hinweis):
   - **Motiv:** was zu sehen ist (Figur, Objekt, Set, Requisiten).
   - **Länge:** in Sekunden, genau so lang wie die Szene, in die der Clip kommt (Vorgabe 3 s = 90 Bilder bei 30 fps).
   - **Format:** 9:16 (oder das Format des Videos).
   - **Hintergrund:** durchsichtig (Figur über deinem Motion-Design) oder Set (Raum, Tisch, Boden).
   - **Motivgröße:** wie viel vom Bild das Motiv füllt, z. B. „füllt 60–75 % der Bildhöhe“. Zu klein wirkt verloren, zu groß wird angeschnitten.
   - **Position:** Mitte oder unteres Drittel, wo oben und unten Platz für Text bleibt (Safe-Zone: x 60–850, y 260–1440).
   - **Kamera/Bewegung:** z. B. langsame Drehung, Fahrt heran, ruhig; was wann passiert.
   - **Stil/Referenzen:** aus deiner Stil-Notiz (Farben, Licht, Materialien), Referenz-Karten unter `karten`, App-Screens als Bild-Karten (z. B. von `canvas_als_bild`).
   Zeigt der Clip ein Handy, gib immer einen Screen fürs Display mit und sag, was darauf passiert (z. B. „Display leuchtet bei 0,5 s auf, Mitteilung Miete offen“); ein schwarzes Display gibt es nicht.
2. Lauf mit kurzem Zwischenstand beenden (was du schon vorbereitet hast). BaxOS setzt dich mit der Karten-ID des Clips fort. Das Ergebnis nennt Länge in Sekunden und Bildern und ob der Clip durchsichtig ist. Beginnt es mit WARNUNG (keine Durchsichtigkeit), steht die Figur auf Schwarz: zeig ihn dann als ganzes Bild, nicht als freie Figur.
3. Einbauen: Szene so lang wie der Clip. Mit festem Hintergrund `{ "typ": "clip", "karte": "<Clip-Karte>", "vollbild": true, "titel": "…", "sprecher": "…" }`: `vollbild` füllt das ganze Bild ohne Rahmen; `titel`/`zeile2` stehen oben über einem weichen Verlauf. Durchsichtige Clips (WebM mit Alpha) ohne `vollbild`: die Figur steht frei und groß unter dem Titel über dem Leuchten, ohne Rahmen; mit `vollbild` füllt sie das ganze Bild. Für eigenen Text über dem Clip eine freie Szene davor oder danach. In Remotion holst du den Clip mit `clip_holen`; die Antwort nennt Länge, fps, Alpha und eine fertige `<Sequence>` mit `<OffthreadVideo transparent>`.
4. Prüfen: In Probebildern und in `video_kritik` muss die Figur deutlich zu sehen, groß genug und scharf sein, ohne schwarzen Kasten, und sie darf nicht vor dem Szenenende einfrieren.

Ein 3D-Clip pro Video reicht meist (Renderzeit). Den Rest (Text, App, Logo, Übergänge) baust du wie gewohnt.

## KI-Bilder und KI-Clips

Wenn ein Motiv fehlt (Menschen, Wohnung, Übergabe, Stimmung), erzeugst du es mit ChatGPT im angemeldeten Browser über die Chrome-Erweiterung, sofern Thomas das Konto und Chrome für dein Team angeschaltet hat (sonst sag ihm genau das). Bilder: in ChatGPT erzeugen, Adresse des Bildes mit `image_import` in die Medien. Kurze Filmclips (Sora in ChatGPT): 3 bis 6 Sekunden, Hochformat, ruhige Kamera, eine Handlung, kein Text im Bild, keine Logos; die fertige Datei mit `clip_import` in die Medien: am sichersten herunterladen und `pfad` aus Downloads angeben (Adressen mit Weiterleitung lehnt BaxOS ab, dann geht nur der Download), dann als `clip`-Szene oder per `data-karte` als Bild in einer freien Szene. Beschreib im Prompt den Stil aus deiner Stil-Notiz (Licht, Farben, Kamera). Nie App-Oberflächen oder echte Personen erzeugen. Ein Clip pro Video reicht meist; Thomas zahlt dafür.

## Ton, Erzähler, Texte

- **Musik:** Beschreib sie in Worten in `"musikBeschreibung"`: Stimmung, Instrumente, Tempo in BPM, was vermeiden (höchstens 300 Zeichen), etwa „ruhiges Klavier mit leisem Beat, 90 BPM, warm, kein EDM“. BaxOS erzeugt sie beim Render passend zur Länge (ElevenLabs, ohne Gesang) und legt den Klang-Baustein der Marke darunter, damit jedes Video nach der Marke klingt. Gleiches Drehbuch = gleiche Musik, ein zweiter Render kostet nichts. Nenn das Tempo in BPM: BaxOS misst damit die Schläge und legt die Szenenwechsel darauf; die Rückmeldung des Renders sagt, wie viele Schnitte auf einem Schlag liegen. Willst du ein Stück vorher festlegen, erzeug es mit `klang_erzeugen` und schreib `"musik": "klang:<id>"`. Ohne Beschreibung: `"ruhig"` (eingebaut) oder `"keine"`. Bevorzugt warm und rhythmisch statt aggressiv; harte, verzerrte oder dramatische Musik nur, wenn Thomas das verlangt. BaxOS gleicht die Lautstärke an und legt die Musik deutlich unter den Erzähler.
- **Geräusche:** je Szene `"geraeusch"` als kurze Beschreibung (höchstens 160 Zeichen), etwa „weicher Whoosh“ oder „leiser Klick“. BaxOS erzeugt es in Szenenlänge (höchstens 6 s) und legt es auf den Szenenbeginn. Höchstens 2 pro Video, kurz und weich. Keine Stücke aus dem Netz.
- **Erzähler:** Feste Szenen außer dem Outro brauchen einen `sprecher`-Satz (Du-Form, 6 bis 15 Wörter, gesprochen statt geschrieben). Freie und 3D-Szenen dürfen ohne sein, dann bestimmt `dauer` die Länge. Ohne Erzähler: `"erzaehler": false`.
- **Thema erklären statt Bild beschreiben:** Nimm die Kernaussage aus dem Brief (was weiß der Vermieter danach?) und schreib daraus den ganzen Sprechtext am Stück, dann verteil ihn auf die Szenen. Der Erzähler erklärt, was das Thema bedeutet und warum es wichtig ist; Themenwörter wie Kaltmiete sind erwünscht. Nie beschreiben, was sich im Bild bewegt („der Ball rollt rein“, „jetzt taucht … auf“), keine Bildzeile Wort für Wort nachsprechen. Kein „Punkt 1“, „erstens“ oder „Schritt 2“, keine Anführungszeichen, kein „wie du hier siehst“. `video_rendern` nennt solche Sätze als Hinweis mit Szene. Test: Wer nur den Ton hört, versteht das Thema.
- **Pausen:** Im Drehbuch machst du eine längere Pause über `dauer` der Szene (Mindestlänge), nicht über Zeichen im Text. In Remotion setzt du Pausen mit `<break time="0.8s" />` im Text von `sprache_erzeugen` (höchstens 3 s). Neben der MP3 liegt dann `<name>.zeiten.json` mit Start, Ende und Pause nach jedem Satz; an ihr richtest du Schnitte und Einblendungen aus (der Text folgt dem Thema, nicht dem Bild). Wünscht Thomas andere Pausen, änderst du diese Zeichen und sprichst neu ein. „Am Stück“ heißt am Stück schreiben; für genaue Pausen an Schnitten sprich lieber je Szene eine Datei ein.
- **Texte im Bild:** kurz, keine Emoji, keine Anglizismen, nur echte Funktionen und echte UI-Texte. Bei ImmoMVP gelten Brandbook und Demo-Daten (Werte weiß, Farbe nur für Status).
- **Stil fürs ganze Video** (optional): `"stil": { "motion": "dynamisch", "ringe": false, "koernung": true, "untertitel": true, "tempo": 2.4, "finish": "kino" }`. `finish` siehe Look-Regeln.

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
