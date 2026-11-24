---
name: Video erstellen
description: Hochwertige Reels und Werbevideos (auch „Brag“): Referenzen deuten, feste und freie Szenen (eigene Animation, 3D-Modelle, KI-Clips), Probebilder prüfen, mit video_rendern als MP4 ins Board
---

Thomas will hochwertige Videos, die nicht generiert wirken: saubere Übergänge, flüssige Bewegung in 60 fps, echte Animation statt eingeblendeter Bilder. Referenzen aus dem Board **deutest** du (Bewegung, Tempo, Farben, Typo, Bildaufbau) und baust ihre Wirkung nach. Du klebst sie nicht als Bild ins Video.

Du hast zwei Arten von Szenen:
- **Feste Szenen** (`hook`, `screen`, `bild`, `clip`, `zahl`, `liste`, `aussage`, `symbol`, `outro`): fertige Vorlagen im BaxOS-Look (schwarz, blaue Ringe, Wortaufbau, Handy in 3D). Schnell und sicher.
- **Freie Szenen** (`frei`) und **3D-Szenen** (`modell`): eigene Animation in HTML, CSS und JS, 3D-Modelle aus dem Board, Bilder und KI-Clips als Material. Damit entstehen Geschichten wie „Schlüssel wird übergeben, Haken erscheint“. Ein gutes Video mischt beides: freie Szenen für die Momente, die hängen bleiben sollen, feste Szenen für Screens, Zahlen und Outro.

## Ablauf

1. **Referenzen deuten.** Hol die Referenzen, die Thomas nennt (board_get, Read; bei Videos video_ansehen mit Schlüsselbildern und Bewegungsregeln). Schreib dir eine kurze Stil-Notiz: Farben, Schriftgewicht und -größe, Tempo (Schnitte pro Sekunde), Bewegungsmuster (Federn, Gleiten, Maskieren, Kamera), Bildaufbau, Übergänge. An diese Notiz hältst du dich in jeder freien Szene.
2. **Szenenplan.** Ganze Videos: 6 bis 9 Szenen, 15 bis 30 Sekunden. Szene 1 ist der Hook (höchstens 4 Wörter, in den ersten 3 Sekunden die Aussage, nicht das Logo), die letzte das `outro`. Eine Szene, ein Motiv, 2 bis 4 Sekunden. Nie zwei gleiche Typen hintereinander.
3. **Material.** App-Screens aus dem Canvas (`canvas_list`, `canvas_als_bild`, bei Übersichten mit `ausschnitt`). 3D-Modelle: board_search nach „3d“ oder der Karte, die Thomas nennt (Art model, .glb). Logo und Aufnahmen aus dem Board. Fehlt ein Bild oder eine Filmszene mit Menschen und Stimmung, erzeugst du sie mit **KI** (siehe unten). App-Oberflächen erzeugst du nie mit KI, die kommen immer aus dem Canvas.
4. **Freie Szenen schreiben** (Aufbau unten). Bewegung ist eine reine Funktion der Zeit: gleiche Zeit, gleiches Bild.
5. **Probebilder.** Ruf `video_probe` mit dem ganzen Drehbuch auf (oder `szenen: [3, 5]` für einzelne). Sieh jedes Bild mit Read an und vergleich es mit den Referenzen und deiner Stil-Notiz: Lesbarkeit, Abstände, Größen, Schnitt am Rand, Farben, ob die Animation an der Stelle steht, wo sie soll. Verbessere und prüf erneut. Mindestens eine Runde, bis zu drei. Fehler im Code kommen hier mit Szene und Sekunde zurück.
6. **Rendern** mit `video_rendern`. Nenne Thomas die Karten-ID, die Länge und in einem Satz, was du aus den Referenzen übernommen hast. Veröffentliche nie ohne Freigabe (ask_approval).
7. **Überarbeiten:** `video_drehbuch` liefert das Drehbuch einer Video-Karte; ändern, neu rendern. Ein unveränderter Erzählertext kostet nichts extra.

## Was ein Video hochwertig macht (Prüfliste für jede freie Szene)

- **Bild füllen.** Das Hauptmotiv nimmt 60 bis 90 % der Bildbreite ein. Nah ran statt klein in der Mitte. Leerer dunkler Raum ist kein Stil. Karten, Handys, Zettel groß und angeschnitten am Rand wirken teurer als kleine, vollständige Elemente.
- **Bewegung die ganze Szene lang.** Der Auftritt dauert 0,3 bis 0,5 s, danach bewegt sich weiter etwas: Zähler zählen, Elemente schweben, Licht wandert, Teile setzen sich nacheinander. Nach 0,6 s darf nicht alles stehen. BaxOS schiebt jede freie Szene zusätzlich leicht heran (abschaltbar mit `"kamera": "aus"`, sinnvoll bei 3D mit feinen Linien, dann die Kamera in three.js bewegen).
- **Schnitte innerhalb der Szene.** Der Erzähler bestimmt die Szenenlänge (2 bis 3 s pro Satz). Schnelle Cuts entstehen darum *in* der Szene: Teil sie mit `api.schnitt(l, [0.7, 1.4])` in 2 bis 3 Einstellungen (anderer Ausschnitt, andere Größe, anderes Element). Jede Einstellung startet mit eigenem Auftritt. So kommt alle 0,6 bis 1 s ein neues Bild, ohne dass der Erzähler hetzt.
- **Kamera.** Zwischen den Einstellungen Größe wechseln (Totale → Nah → Detail). Punch-in (Skalierung 1,15 → 1 in 0,2 s) auf Pointen. `api.wackeln(l, staerke)` nur für Stress-Momente und nur kurz.
- **Ebenen.** Mindestens drei: Hintergrund (Verlauf, Licht, Muster in Bewegung), Motiv, Vordergrund-Details (Partikel, Lichtreflexe, kleine Icons). Unterschiedlich schnell (Parallaxe).
- **Rhythmus statt Lärm.** Starke Bewegung braucht keinen lauten Ton. Lieber eine ruhige, warme Musik und höchstens 1 bis 2 dezente Geräusche als eine aggressive Spur.
- **Vergleich in den Probebildern.** Die beiden Probebilder einer Szene (40 % und 90 %) müssen sich deutlich unterscheiden. Sehen sie fast gleich aus, ist die Szene zu statisch: nachbessern. Prüf auch, ob das Motiv groß genug ist.

## Freie Szene

```json
{ "typ": "frei", "dauer": 3.2, "karten": ["<Bild-Karte>"], "modelle": ["<3D-Karte>"],
  "html": "<div class=\"bg\"></div><img class=\"hand\" data-karte=\"<Bild-Karte>\"><div class=\"key\"></div><div class=\"t\">Übergabe erledigt.</div>",
  "css": ".bg{position:absolute;inset:0;background:radial-gradient(60% 40% at 50% 45%,#12305a,#05070c)} .hand{position:absolute;width:620px;left:230px;top:760px} .t{position:absolute;left:80px;right:80px;top:300px;font:800 92px/1.05 Inter;color:#fff;text-align:center}",
  "js": "const t = root.querySelector('.t'); const hand = root.querySelector('.hand');\nreturn (l, d) => {\n  const k = api.eOut(api.prog(l, 0.1, 0.7));\n  hand.style.transform = `translateY(${api.lerp(300, 0, k)}px) rotate(${api.lerp(-8, 0, k)}deg)`;\n  t.style.opacity = api.prog(l, 0.8, 1.2);\n};",
  "sprecher": "Schlüssel übergeben, Protokoll unterschrieben, fertig." }
```

- **html/css:** Bühne ist 1080 × 1920 (9:16) bzw. 1080 × 1350 (4:5), Ursprung oben links, alles `position:absolute`. Schrift Inter (500 bis 900). Schreib dein CSS für die Elemente dieser Szene (BaxOS setzt es unter die Szene); kein `<script>`, `<style>` oder `<link>` im html, keine on…-Attribute. Eine 3D-Fläche (`api.drei`) liegt unter deinem HTML: Text darüber braucht kein z-index. Bilder aus dem Board: `<img data-karte="ID">` oder ein Element mit `data-karte` (wird Hintergrundbild); die IDs müssen in `karten` stehen.
- **js** ist der Rumpf von `function (root, api)`. Er baut einmal auf und gibt `(l, d) => { … }` zurück: `l` = Sekunden seit Szenenbeginn, `d` = Szenenlänge. Darf auch ein Promise auf diese Funktion zurückgeben (z. B. nach dem Laden eines 3D-Modells). Kein `setTimeout`, kein `requestAnimationFrame`, kein `Date`, kein `Math.random` (für Zufall `api.zufall(startwert)`, liefert eine Funktion wie Math.random): jedes Bild hängt nur von `l` ab. Die Bild-Funktion malt sofort, ohne Promise. Kein Netz, keine Dateien außer den angegebenen Karten.
- **api:** `W`, `H`, `dauer`, `TALL` (9:16), `TOP` (Höhe der Textzeile oben); Schnitte: `schnitt(l, [grenzen])` → `{ i, l }` (Nummer der Einstellung, Zeit seit dem Schnitt), `wackeln(l, staerke)` → `{ x, y, r }`; Zeit: `prog(l, a, b)` (0→1 zwischen a und b), `lerp(a, b, k)`, `clamp(k)`, `eOut`, `eIn`, `eInOut`, `federn(k)` (Feder mit Überschwingen); Bausteine im BaxOS-Look: `aufbau(el, l, start, schritt)` (Wort-für-Wort-Aufbau für Elemente mit `api.woerter(text)`), `rise(el, l, start, dauer)`, `slam(el, l, start, dauer)`, `ringe(y)` (gibt `(l) => {}` zurück), `symbol(name)` (SVG-Strich), `finger` und `haken` (SVG); `bild(id)` (URL einer Karte); 3D: `drei({ fov, w, h, left, top, belichtung })` → `{ THREE, scene, camera, renderer, render() }` (render() in jedem Bild aufrufen), `modell(id)` → Promise auf `{ scene, animations }`, `einpassen(obj, groesse)` (mittig, größte Kante = groesse), `abstand(camera, obj, rand)` (Kameraabstand, bei dem obj ins Bild passt; rand 0,7 bis 1), `animation(gltf, obj)` → `(l) => {}` für die eingebaute Animation; `THREE` direkt; `el(tag, klasse, html)` und `esc(text)` als Helfer. `drei()` nur beim Aufbau, höchstens 8 je Video.
- `text` (optional) setzt einen Satz oben im BaxOS-Stil, der sich Wort für Wort aufbaut.
- `dauer` (0,8 bis 15 s, bei jeder Szene möglich) ist die Mindestlänge; mit Erzähler kann die Szene länger werden.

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

## KI-Bilder und KI-Clips

Wenn ein Motiv fehlt (Menschen, Wohnung, Übergabe, Stimmung), erzeugst du es mit ChatGPT im angemeldeten Browser über die Chrome-Erweiterung, sofern Thomas das Konto und Chrome für dein Team angeschaltet hat (sonst sag ihm genau das). Bilder: in ChatGPT erzeugen, Adresse des Bildes mit `image_import` ins Board. Kurze Filmclips (Sora in ChatGPT): 3 bis 6 Sekunden, Hochformat, ruhige Kamera, eine Handlung, kein Text im Bild, keine Logos; die fertige Datei mit `clip_import` ins Board: am sichersten herunterladen und `pfad` aus Downloads angeben (Adressen mit Weiterleitung lehnt BaxOS ab, dann geht nur der Download), dann als `clip`-Szene oder per `data-karte` als Bild in einer freien Szene. Beschreib im Prompt den Stil aus deiner Stil-Notiz (Licht, Farben, Kamera). Nie App-Oberflächen oder echte Personen erzeugen. Ein Clip pro Video reicht meist; Thomas zahlt dafür.

## Ton, Erzähler, Texte

- **Musik:** `musik_suchen` bei Openverse (Begriffe auf Englisch), im Drehbuch `"musik": "openverse:<id>"`, sonst `"ruhig"`. Bevorzugt warm und rhythmisch statt aggressiv („chill electronic“, „lofi beat“, „warm corporate“); harte, verzerrte oder dramatische Stücke nur, wenn Thomas das verlangt. BaxOS gleicht die Lautstärke an und legt die Musik deutlich unter den Erzähler. Akzente (Whoosh, Klick) mit art `geraeusch`, je Szene `"geraeusch": "openverse:<id>"`, höchstens 2, kurze und weiche Geräusche (unter 1 s). Namensnennung steht danach in der Notiz der Video-Karte; nenne sie Thomas.
- **Erzähler:** Feste Szenen außer dem Outro brauchen einen `sprecher`-Satz (Du-Form, 6 bis 15 Wörter, gesprochen statt geschrieben). Freie und 3D-Szenen dürfen ohne sein, dann bestimmt `dauer` die Länge. Ohne Erzähler: `"erzaehler": false`.
- **Texte im Bild:** kurz, keine Emoji, keine Anglizismen, nur echte Funktionen und echte UI-Texte. Bei ImmoMVP gelten Brandbook und Demo-Daten (Werte weiß, Farbe nur für Status).
- **Stil fürs ganze Video** (optional): `"stil": { "motion": "dynamisch", "ringe": false, "koernung": true, "untertitel": true, "tempo": 2.4 }`.

## Feste Szenen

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
