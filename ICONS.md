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
- 16er-Zeichnung: Teamkacheln 11–20 px (Tabs 11, Leiste 15, Listen 16, Kopf der Chatspalte 18). Lücken geprüft bei 15 px.

## Gemeinsame Teile

- Schale `tray` (Master, „Wartet auf dich“): `sq(2.75, 3.75, 15.25, 14.25, 3)`.
- Sprechblase `bubble` (Claude-App, „Chats in Bewegung“): `unite(sq(2.75, 3.25, 15.25, 12.75, 3.5), 'M5 11L4.75 15.25L9.5 11.5Z')`.

## Entscheidungen

- Übersicht ist ein Dashboard aus drei Kacheln statt eines Tachos: Die Seite zeigt Teams, Kennzahlen und Offenes, nicht eine Messung.
- Referenz-Board ist eine Pinnnadel, damit es sich vom Dashboard der Übersicht unterscheidet.
- Einstellungen sind Regler statt Zahnrad: ruhiger bei 18 px und passend zum minimalen Satz.
- Motion ist eine Kugel mit Bewegungsstrichen, Video ein Rahmen mit Play statt Klappe.
- Assistenz zeigt einen Haken im Kreis, nicht den Kalender, damit sie sich von „Termine“ unterscheidet. BaxOS-Team ist ein App-Fenster, nicht das Logo.
- `strokeWidth` aus Props wird ignoriert, weil die Lücken für 1,5 gezeichnet sind.
- Übrige lucide-Symbole (Pfeile, Status, Menüs) bleiben vorerst. Neue eigene Symbole kommen nach denselben Regeln dazu.

## Nachbarn

Neue Symbole neben `dashboard`, `tray` und `gallery` (18er) bzw. `document` und `cube` (16er) rendern.
