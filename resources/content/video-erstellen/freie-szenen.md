# Nachschlagen: freie Szenen

Alles Technische für `"typ": "frei"`: App-Bausteine, api, GSAP, Übergänge, fertige Vorlagen. Lies diese Datei, bevor du die erste freie Szene schreibst. Was ein Video gut macht, steht in der SKILL.md.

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
