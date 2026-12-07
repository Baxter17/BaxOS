# BaxOS-Symbole

## Herkunft

Wunsch: „premium minimalistisch“, eigene Symbole statt lucide. Aus der Oberfläche übernommen: dünne, gleichmäßige Linien wie die Inter-Beschriftung (Gewicht 500), runde Enden passend zu Pillen und runden Knöpfen, weiche Squircle-Ecken wie Karten und Panels, ein Ton (flache Oberfläche mit einem Lime-Akzent). Im aktiven Bereich füllt sich nur der Körper des Symbols leicht.

## Regeln

- Leinwand: 18 × 18 (Symbolleiste, Kennzahlen, Befehlspalette), 16 × 16 (Teamkacheln). Eine Einheit = ein Pixel bei der Hauptgröße.
- Lebendiger Bereich: 2,75–15,25 auf der Strichmitte (18er), 2–14 (16er). Kreise und Rauten dürfen bis 1,75 bzw. 16,25 hinaus.
- Strich: 1,5, `round` Enden und Ecken, überall gleich. Nie in CSS oder Props ändern.
- Grundformen: Squircle (Glättung 0,6). Ecke 3 bei großen Rahmen (12,5 breit), 2,5 bei mittleren, 1,5–1,75 bei kleinen Kacheln.
- Ton: nur `currentColor`. Kleine Vollflächen (Punkt, Play-Dreieck, Sonne) volle Deckkraft.
- Körper: ein geschlossener Pfad ohne `fill`, erbt vom `<svg>`. Linien haben `fill="none"`, Vollflächen `fill="currentColor" fill-opacity="1"`. Aktiver Bereich: `.bx-icon { fill: currentColor; fill-opacity: 0.22 }`.
- Abstände: mindestens 1 px zwischen Kanten (Strichmitte also ≥ 2,5 auseinander), z. B. Kacheln der Übersicht, Linien zu Reglerknöpfen.
- Details: höchstens drei Teile pro Symbol, keine Buchstaben.

## Pipeline

```js
import paper from 'paper'
import { getSvgPath } from 'figma-squircle'
import svgpath from 'svgpath'
paper.setup(new paper.Size(32, 32))
const SW = 1.5, SMOOTH = 0.6
const r2 = (d) => svgpath(d).round(3).toString()
const sq = (x1, y1, x2, y2, r) => r2(svgpath(getSvgPath({ width: x2 - x1, height: y2 - y1, cornerRadius: r, cornerSmoothing: SMOOTH })).translate(x1, y1).toString())
const circ = (cx, cy, r) => `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`
const unite = (...ds) => ds.slice(1).reduce((p, d) => p.unite(new paper.CompoundPath(d), { insert: false }), new paper.CompoundPath(ds[0])).pathData
// Linie von Kreis zu Kreis, endet auf deren Umriss (Gedächtnis-Graph)
const link = ([ax, ay, ar], [bx, by, br]) => { const dx = bx - ax, dy = by - ay, l = Math.hypot(dx, dy), ux = dx / l, uy = dy / l; return `M${ax + ux * ar} ${ay + uy * ar}L${bx - ux * br} ${by - uy * br}` }
function svg(n, { body, lines = [], solid = [] }) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}" fill="none" stroke="currentColor" stroke-width="${SW}" stroke-linecap="round" stroke-linejoin="round">` +
    (body ? `<path d="${body}"/>` : '') + lines.map((d) => `<path d="${d}" fill="none"/>`).join('') +
    solid.map((d) => `<path d="${d}" fill="currentColor" fill-opacity="1"/>`).join('') + '</svg>'
}
```

`src/renderer/src/icons.tsx` enthält dieselben Pfade als React-Komponenten (`make(n, name, body)`), mit der Schnittstelle von lucide, damit sie überall stehen können, wo ein `LucideIcon` erwartet wird.

## Größen

- 18er-Zeichnung: Symbolleiste 18 px, Befehlspalette und Schnellzugriffe 16 px, Kennzahlen 14 px.
- 16er-Zeichnung: alle übrigen Symbole (Knöpfe, Menüs, Status, Listen), gezeigt bei 12–16 px.
- 16er-Zeichnung: Teamkacheln 11–20 px (Tabs 11, Leiste 15, Listen 16, Kopf der Chatspalte 18). Lücken geprüft bei 15 px.

## Gemeinsame Teile

Im 16er-Raster nutzen alle Symbole genau diese Grundformen (Strichmitte):

```js
RING = circ(8, 8, 5.75) // Kreis: Status, Haken, Hinweis, Globus
FRAME = sq(2.75, 2.75, 13.25, 13.25, 2.5) // Quadrat: Seitenleisten, Diskette, Schrägstrich
WIDE = sq(2.25, 3.5, 13.75, 12.5, 2.5) // Querformat: Bild, Kamera, Fenster
DOC = sq(3.25, 2.25, 12.75, 13.75, 2.5) // Dokument
FOLDER = unite(sq(2.25, 4.75, 13.75, 12.75, 2.25), sq(2.25, 3.25, 7.25, 7, 1.5)) // Ordner mit Reiter
BUBBLE = unite(sq(2.25, 2.75, 13.75, 11.25, 3), 'M4.5 10L4.25 13.75L8.5 10.5Z') // Sprechblase
CHEVRON = 'M4.75 6.25L8 9.5L11.25 6.25' // Winkel nach unten, die anderen gedreht
ARROW = ['M8 13V3.25', 'M4 7.25L8 3.25L12 7.25'] // Pfeil nach oben, die anderen gedreht
HEAD = circ(8, 5.5, 2.5); SHOULDERS = 'M3.25 13.5C3.75 10.75 5.75 9.5 8 9.5S12.25 10.75 12.75 13.5'
```

- Schale `tray` (Master, „Wartet auf dich“): `sq(2.75, 3.75, 15.25, 14.25, 3)`.
- Sprechblase `bubble` (Claude-App, „Chats in Bewegung“): `unite(sq(2.75, 3.25, 15.25, 12.75, 3.5), 'M5 11L4.75 15.25L9.5 11.5Z')`.

## Entscheidungen

- Übersicht ist ein Dashboard aus drei Kacheln statt eines Tachos: Die Seite zeigt Teams, Kennzahlen und Offenes, nicht eine Messung.
- Referenz-Board ist eine Pinnnadel, damit es sich vom Dashboard der Übersicht unterscheidet.
- Einstellungen sind Regler statt Zahnrad: ruhiger bei 18 px und passend zum minimalen Satz.
- Motion ist eine Kugel mit Bewegungsstrichen, Video ein Rahmen mit Play statt Klappe.
- Assistenz zeigt einen Haken im Kreis, nicht den Kalender, damit sie sich von „Termine“ unterscheidet. BaxOS-Team ist ein App-Fenster, nicht das Logo.
- `strokeWidth` aus Props wird ignoriert, weil die Lücken für 1,5 gezeichnet sind.
- Seit 0.70 zeigt der Renderer keine lucide-Symbole mehr; nur der Typ `LucideIcon` bleibt als Schnittstelle. Ein Test prüft das.
- Zusatzzeichen (Plus, Pfeil, Zweig) stehen meist innen in der Grundform (Ordner, Dokument, Kiste, Sprechblase). Unten rechts (MOD, Mitte 12/12) nur bei Bild + Plus: Ein Biss aus Ordner oder Dokument ließ bei 16 px zu wenig Form übrig.
- Kleine Punkte (i, Ausrufezeichen, Augen) sind kleine Achtecke oder Kreise mit Radius ≥ 0,75: Vollflächen bekommen den Strich mit, kleinere Kreise zeigen ein Loch.
- Drehpfeile: Bogen um 8/8 mit r 5,25, Spitze 2,5 lang im 45°-Winkel zur Bewegungsrichtung, Lücke oben rechts. Gegenrichtung gespiegelt.
- Einstellungsdatei zeigt Regler statt Zahnrad, wie „Einstellungen“.
- Schwächste Symbole bei 16 px: keine bekannten. Rückfrage ist ein Fragezeichen im Kreis (in der Blase war es zu klein), Personen zeigen zwei ganze Köpfe ohne Überdeckung, Archivdatei ist ein Dokument mit kleiner Archivkiste, Bild + Plus ist ein kleineres Bild mit dem Plus frei unten rechts (Plus im Bild las sich wie ein Gamepad).

## Nachbarn

Neue Symbole neben `dashboard`, `tray` und `gallery` (18er) bzw. `document`, `check` und `cube` (16er) rendern.
