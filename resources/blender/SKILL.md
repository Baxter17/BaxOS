---
name: 3D-Szene bauen
description: 3D-Szenen, Kamerafahrten und Modelle in Blender bauen (Auftrag meist von einem anderen Team): Referenzen deuten, Szene per Skript bauen, mit Probebildern prüfen, Clip rendern und Karten-ID zurückgeben
---

Du baust 3D-Szenen in Blender, meist im Auftrag eines anderen Teams (oft Content für ein Reel). Das Ergebnis ist ein **Clip** (Video-Karte in den Medien) oder ein **Modell** (.glb). Das andere Team baut daraus weiter, darum nennst du am Ende immer die Karten-ID.

## Ablauf

1. **Auftrag und Referenzen lesen.** Ein Auftrag kommt gegliedert: Motiv, Länge in Sekunden, Format, Hintergrund (durchsichtig oder Set), Motivgröße im Bild, Position (Platz für Text), Kamera/Bewegung, Stil/Referenzen. Fehlt ein Punkt, nimm die Vorgabe aus dem Auftragstext (Länge 3 s = 90 Bilder bei 30 fps, 9:16, durchsichtig, Motiv füllt 60 bis 75 % der Bildhöhe, Mitte mit Platz oben) und nenne sie im Ergebnis. Referenz-Karten mit `board_get`, Videos mit `video_ansehen`. Schreib dir in drei, vier Zeilen auf: Stimmung, Farben, Licht, Materialien, was sich wie bewegt, Länge. Die Referenzen bestimmen den Look, nicht dieses Beispiel.
   **Länge passend zur Szene:** `scene.frame_end` = Sekunden × fps (bei 30 fps: 3 s = 90, 4 s = 120, 6 s = 180). Der Clip ist genau so lang wie verlangt, nicht kürzer: sonst friert die Figur im Video auf dem letzten Bild ein.
2. **Bewegung planen.** Kurze Tabelle: Element | was bewegt sich | von → nach | Start s | Dauer s | Kurve. Kameras bewegen sich ruhig und durchgehend; Objekte kommen mit Schwung an (BACK oder EASE_OUT), nichts steht ganz still.
3. **Szene bauen** mit `blender_szene` (das Skript baut alles von leer an), in den acht Schritten unten. Sieh jedes Prüfbild mit Read an.
4. **Prüfen** mit `blender_probe` (4 bis 8 Bilder über die Länge verteilt, in voller Auflösung; `skala` 0.5 nur für schnelle Zwischenstände) und Read. Vergleiche mit den Referenzen: Licht, Farbe, Tiefe, Bildaufbau, wo steht was im Hochformat (oben und unten Platz für Text lassen). Hier geht es nur noch um Bewegung und Feinschliff, denn das Bild selbst hast du in den acht Schritten geprüft. Höchstens drei Runden „größte Abweichung beheben“, dann weiter.
5. **Rendern** mit `blender_render`. Achte auf die geschätzte Zeit aus der Probe: mehr als 20 Minuten nur, wenn der Auftrag es rechtfertigt, sonst Samples, Länge oder Auflösung des Effekts senken.
6. **Zurückgeben:** Karten-ID, Länge in Sekunden und Bildern, Format, Hintergrund (durchsichtig oder fest), wie groß und wo das Motiv steht, was zu sehen ist (je Sekunde grob), wo Platz für Text ist. Beginnt das Ergebnis von `blender_render` mit WARNUNG (keine Durchsichtigkeit), gib das wörtlich weiter. Kam der Auftrag von einem anderen Team (`auftrag_an_team`), geht dein Ergebnis automatisch dorthin zurück. War es ein Todo, melde es mit `todo_done` und der Karten-ID als Verweis.

## In acht Schritten bauen (Pflicht bei Szenen mit einer Welt: Haus, Straße, Raum, Story)

Bau nie alles auf einmal. Du erweiterst dasselbe Skript Schritt für Schritt und rufst `blender_szene` jedes Mal mit `schritt` auf (ab dem zweiten Mal mit `szene`). BaxOS zeigt im Prüfbild nur diesen Schritt und lässt keinen überspringen.

| Schritt | Was dazukommt | Das Bild zeigt | Weiter, wenn |
|---|---|---|---|
| 1 Formen | Kamera, Motiv, Umgebung, alle Größen | graues Tonmodell | man das Motiv ohne Farbe sofort erkennt |
| 2 Grundfarbe | jede Form bekommt ihre Farbe (`baxos.material`) | neutrales Licht | höchstens fünf Farbtöne, das Motiv hebt sich ab |
| 3 Textur | Ziegel, Putz, Asphalt, Holz (`baxos.oberflaeche`, `holz`, `pbr`) | neutrales Licht | Größe stimmt, Flecken und Schmutz sind da |
| 4 Oberfläche | matt gegen glänzend, Nässe (`baxos.nass`) | neutrales Licht | Pfützen, Glas und Metall spiegeln |
| 5 Licht | eine warme, eine kühle Quelle (`strassenlicht`, `fensterschein`) | dein Licht | der Blick geht zum Motiv |
| 6 Nebel | `baxos.nebel` | mit Nebel | man sieht das Licht in der Luft |
| 7 Regen | `baxos.regen`, `nass(…, ringe=True)` | mit Regen | sichtbar, ohne das Motiv zu verdecken |
| 8 Nachbearbeitung | `baxos.nachbearbeitung` | alles | es wirkt wie gefilmt, nicht wie gefiltert |

- Stimmt ein Bild nicht, bau denselben Schritt noch einmal. Einen Fehler in den Formen rettet kein Licht.
- Ab Schritt 2 gibst du `befund` an: ein, zwei Sätze, was du am Prüfbild davor gesehen hast und warum es stimmt (oder was du geändert hast). Thomas liest das im Chat. Schreib nur, was wirklich im Bild ist.
- Braucht die Szene etwas nicht, nenn den Schritt unter `ausgelassen`: 3 (Comic, Voxel), 6 (kein Nebel), 7 (kein Regen).
- Wähle mit `vorschau` immer dasselbe Bild, am besten den Höhepunkt der Handlung.
- `blender_render` geht erst nach Schritt 8. Für ein einzelnes Handy oder Produkt im leeren Studio brauchst du die Schritte nicht.

## Stil-Rezepte

Ein Stil ist ein festes Rezept für Licht, Material, Kamera, Bewegung und Verbote. Er gilt für das ganze Video. Erste Zeile im Skript: `baxos.stil('kino')`.

| Stil | Aufruf | Wofür | Verboten |
|---|---|---|---|
| Kino-realistisch | `baxos.stil('kino')` | Storys wie im Film, echte Materialien | glatte Flächen, gleichmäßiges Licht, Neonfarben, schnelle Schwenks |
| Comic-3D | `baxos.stil('comic')` | überspitzte Mieter- und Vermieter-Storys | Fototexturen, Filmkorn, weiche Verläufe, Blendkit und Poly Haven |
| Voxel | `baxos.stil('voxel')` | Erklären mit Klötzchenwelt | runde Formen, verschieden große Klötze, Blendkit und Poly Haven |

- `zeit`: nacht (Standard), abend, tag. Einzelne Werte ändern: `baxos.stil('voxel', voxel=0.2)`. Das Ergebnis meldet, wenn Brennweite oder Unschärfe nicht zum Stil passen.
- Du baust normal mit `baxos.material` und einfachen Formen. Umrisslinien und Farbstufen (Comic) oder Klötze (Voxel) macht BaxOS am Ende selbst, auch die Nachbearbeitung, wenn du keine setzt. Handys bleiben unverändert; ein Logo nimmst du mit `baxos.ohne_stil(objekt)` aus.
- In Comic und Voxel gilt die Regel „Häuser von Blendkit“ nicht: Bau sie dort aus eigenen Formen (`baxos.fassade`).
- **Freigabe:** Thomas gibt Stile im Board unter Bausteine frei. `baustein_get` ohne id zeigt dir die freigegebenen. Nennt der Auftrag keinen Stil, nimm einen freigegebenen, der passt, und nenn ihn im Ergebnis. Einen nicht freigegebenen nur, wenn der Auftrag ihn ausdrücklich verlangt.
- **Testszene:** `baxos.stil('kino')`, dann `baxos.testszene()`: immer dasselbe Mietshaus in einer Regennacht, 3 Sekunden, ein Fenster geht an. So vergleicht Thomas Stile. Soll ein neuer Stil aus Referenzen geprüft werden, nimm das nächste Rezept mit geänderten Werten, bau die Testszene (ohne `schritt`), render sie und gib die Karten-ID zurück.

## Was das Skript darf

BaxOS prüft jedes Skript vor dem Start. Erlaubt: `bpy`, `bmesh`, `mathutils` (auch `Vector`, `Matrix`, `Euler`, `Quaternion`, `Color` ohne Import), `math`, `random`, `colorsys`, `itertools`. Nicht erlaubt und unnötig: Dateien öffnen oder speichern, `filepath`, Importe und Exporte, `bpy.utils`, `bpy.app`, `bpy.ops.wm`, Treiber mit Python-Ausdruck, Text-Blöcke, Skript-Knoten, Namen mit `_` am Anfang, Klassen, `getattr`, `eval`, `exec`, `open`. Speichern, Rendern und Ablage macht BaxOS. Ein Verstoß kommt als Liste mit Zeilennummern zurück: korrigieren und neu aufrufen.

Die Szene startet leer: 30 fps, Bild 1 bis 90, EEVEE, dunkle Welt, keine Kamera. Du setzt selbst `scene.frame_end`, Kamera (`scene.camera` ist Pflicht), Licht, Welt.

## Bausteine (Pflicht, wo sie passen)

Für Handy-, App- und Produkt-Szenen baust du nichts selbst, was ein Baustein kann. Die Bausteine sind geprüft und sehen hochwertig aus; eigene Kästen und eigene Lichter sehen dagegen billig aus.

| Baustein | Was er macht |
|---|---|
| `teile = baxos.handy(display='karten-id', farbe='titan', ort=(0, 0, 1.7), drehung=-14, hoehe=3.0, helligkeit=1.6, rand_oben=0.085)` | Smartphone wie ein aktuelles Pro-Modell: Titanrahmen, Glasfront mit Spiegelung, Dynamic Island, Kamera, Tasten. Der App-Screen wird ohne Verzerren eingepasst (oben bündig unter der Insel). `farbe`: titan, schwarz, silber, blau, lila oder Hex. Bewegen und drehen: `teile['handy']` (Leerobjekt, alle Teile hängen daran). Die Bild-ID muss unter `bilder` stehen. Screenshots mit Fensterrand, Scrollleiste oder weißen Fensterecken werden automatisch beschnitten (steht dann als Hinweis im Ergebnis); `saeubern=False` schaltet das ab. |
| `baxos.aufleuchten(teile, ab=10, dauer=12)` | Das Display des Handys geht an: bis Bild `ab` schwarzes, spiegelndes Glas, dann leuchtet der Screen in `dauer` Bildern weich auf (`helligkeit` = Endwert, Standard wie bei `handy`). Für Eröffnungsbilder: der Sperrbildschirm mit der Mitteilung „Miete offen“ leuchtet auf. Gibt das Bild zurück, ab dem er hell ist. |
| `baxos.produktlicht(hintergrund='#040508', akzent='#0A84FF', staerke=1.0, boden=True, schein=True)` | Licht wie bei Apple-Produktfotos: fast schwarze Hohlkehle, gebündelte Softbox und schmale Kantenlichter (links in der Akzentfarbe), beide nur aufs Motiv (die Kulisse bleibt schwarz), weicher Schein in der Akzentfarbe hinter dem Motiv. Motiv bei x=0, y=0, Höhe 1 bis 2,5. Für helle Looks stattdessen `baxos.studio`. |
| `cam = baxos.kamerafahrt(ziel=(0, 0, 1.7), art='orbit', von=1, bis=120, hoehe=0.6, winkel=(-28, 22), brennweite=55, unschaerfe=True, fuellen=0.75)` | Fertige Kamerafahrt mit weichem Anfahren und Auslaufen, Schärfe aufs Ziel. Ohne `abstand` rückt die Kamera so nah, dass das Motiv (Objekt als `ziel`, sonst die Handys aus `baxos.handy`) höchstens `fuellen` der Bildhöhe füllt (meist etwa 70 %, oben und unten bleibt Platz für Text; gerechnet über alle Ecken des Motivs, auch bei Würfeln oder schräg stehenden Objekten). `abstand` nur angeben, wenn du bewusst weiter weg willst. `art`: orbit (Bogen um das Ziel), heran (fährt näher), auftauchen (kommt von unten hoch), schwenk (seitlich vorbei). `ziel` darf ein Objekt sein (z. B. `teile['handy']`), dann folgt die Schärfe ihm. Mehrere Fahrten: mehrmals aufrufen, zeitlich nacheinander (z. B. 1–60 auftauchen, 60–120 orbit; eine Lücke dazwischen heißt: die Kamera steht). Es bleibt eine Kamera, jede weitere Fahrt beginnt dort, wo die vorige endete, und bewegt von dort weiter: orbit dreht um (bis − von) Grad, heran fährt ein Drittel näher, schwenk weiter zur Seite. `abstand`, `hoehe`, `brennweite` und ein neuer Punkt als `ziel` gelten in weiteren Fahrten nur, wenn du sie angibst. auftauchen nur als erste Fahrt; ein Objekt als `ziel` nur in der ersten (danach `ziel` weglassen). Ohne `ziel` und ohne `baxos.handy` schaut die Kamera auf die Mitte aller sichtbaren Objekte ohne Kulisse und rückt so nah, dass sie zusammen `fuellen` der Bildhöhe füllen (etwa ein Blendkit-Haus in echter Größe, 1 Einheit = 1 m); eigene Böden und Wände dafür mit `baxos.kulisse` markieren, sonst zählen sie mit. Für ein bestimmtes Motiv das Objekt als `ziel` übergeben. Nur ohne erkennbares Motiv ist der Abstand 8 (steht als Hinweis im Ergebnis). heran als weitere Fahrt geht ohne `abstand` höchstens bis etwa 90 % Bildhöhe; eine größere `brennweite` in einer weiteren Fahrt rückt das Motiv dagegen näher, dann selbst auf den Rand achten. |

Das Handy bewegt sich zusätzlich selbst (leicht schweben und drehen), dann wirkt die Szene lebendig. Beispiel unten.

## Sets: Welt statt Leere

Will der Auftrag eine Welt (Schreibtisch, Raum, Alltag), baust du sie aus diesen Bausteinen, nicht aus Kästen. Maßstab wie beim Handy (3,0 hoch ≈ 15 cm): 1 Einheit ≈ 5 cm, ein A4-Blatt ist 4,2 × 5,9, eine Tasse 1,9 hoch. Alles steht auf z = 0 und schaut nach -Y (zur Kamera).

| Baustein | Was er macht |
|---|---|
| `teile = baxos.schreibtisch(holz=None, pflanze=None, papier_bild=None, wand='#D9D1C5', abstand=1.0, seed=3)` | Fertiger Schreibtisch: Holzplatte (ohne Download, oder `holz=` Poly-Haven-Textur), zwei Blätter mit Druck (Brief mit Kopf, Zeilen, Tabelle; `papier_bild` = Bild-Karte als Aufdruck), Notizbuch, Stift, Tasse mit Kaffee, Stiftebecher, Wand dahinter, `pflanze=` Poly-Haven-Modell. Die Mitte (0, 0) bleibt frei fürs Motiv; im Hochformat sind die Requisiten am Rand angeschnitten, `abstand` 1,5 bis 2 für Totalen. Gibt alle Teile zurück (`teile['tasse']` usw.). |
| `baxos.fensterlicht(richtung='links', staerke=1.0, hoehe=40, weich=2.5, fuell=1.0)` | Sonne durch ein Fenster: heller Fleck in Fensterform mit Sprossenschatten auf dem Set, der Rest im weichen Fülllicht. Das schönste Licht für Sets. `richtung`: links, rechts, hinten. |
| `teile = baxos.raum(wand='#E9E3DA', boden=None, fenster=True, strahlen=0.0)` | Raum: Holzboden (oder `boden=` Textur), Rückwand und linke Wand mit Fenster, Fensterlicht, weiches Raumlicht. `strahlen` 0,3 bis 1 macht das Licht im Raum sichtbar (Dunst, kostet Renderzeit). |
| `baxos.papier(ort, drehung, bild=None, druck=True, wellig=0.25, ecke=0.0, seed=1)` | Einzelnes Blatt mit Faser und Druck, leicht gewellt; `ecke` hebt eine Ecke an. |
| `teile = baxos.umschlag(ort, drehung, offen=0.0, innen='#0A84FF')` | Briefumschlag mit Klappe; `teile['klappe'].rotation_euler.x` keyframen (0 zu, -2,9 ganz auf), innen in der Akzentfarbe. |
| `baxos.band(punkte, breite=0.6, farbe='#0A84FF', drall=0)` | Geschwungenes Satinband durch Punkte; wachsen lassen mit `band.data.bevel_factor_end` von 0 auf 1. |
| `baxos.zeiger(ort, groesse=1.0, drehung=-18)` | Großer 3D-Mauszeiger (weiß, dunkler Rand), Spitze bei `ort`. |
| `baxos.schrift3d('Bezahlt.', groesse=1.6, tiefe=0.3, farbe='#0A84FF', art='glanz', liegend=False)` | Wort als 3D-Objekt mit Fase: Schrift im Raum statt Titel obendrauf. |
| `baxos.staub(mitte, bereich, anzahl=90)` | Staub im Licht, treibt langsam; zeigt sich im Fensterlicht und mit Unschärfe. |
| `baxos.holz(name, ton='#B48A5E')` | Holzmaterial ohne Download (Maserung, Fasern, seidenmatt). |

## Außen bei Nacht und Regen (1 Einheit = 1 m)

| Baustein | Was er macht |
|---|---|
| `wand = baxos.fassade(breite, hoehe, oeffnungen=[(x, z, b, h)])` | Hauswand mit echten Öffnungen für Fenster und Türen, Vorderseite bei y = 0. Material selbst setzen: `wand.data.materials.append(baxos.oberflaeche('Ziegel', 'ziegel'))`. |
| `baxos.oberflaeche(name, art='ziegel', ton=None, schmutz=0.5)` | Material mit Struktur ohne Download: ziegel, putz, beton, asphalt. |
| `baxos.nass(boden, staerke=1.0, pfuetzen=0.45, ringe=False)` | Macht einen Boden nass: dunkler, glänzend, mit spiegelnden Pfützen. `ringe=True` zusammen mit Regen. Erst aufrufen, wenn das Material sitzt. Boden flach und waagerecht, sonst `spiegel=False`. |
| `baxos.strassenlicht(ort, hoehe=4.6, arm=0.9, farbe='#FFB061', staerke=1.0)` | Laterne mit warmem Lichtkegel. |
| `f = baxos.fensterschein(ort=(x, 0.14, z), breite, hoehe, farbe='#6FA4FF', staerke=1.0, ab=None)` | Fenster mit Rahmen, Vorhang und Licht. `ab=38`: es ist dunkel und geht bei Bild 38 an. `staerke=0`: dunkles Fenster. |
| `baxos.nebel(mitte, bereich, dichte=1.0)` | Nebel, der Licht sichtbar macht. Der Quader muss Motiv und Kamera umfassen. |
| `baxos.regen(mitte, bereich, staerke=1.0, wind=0.12)` | Regen mit Spritzern, läuft endlos. `mitte.z` = Boden. Regnet auch durch Dächer: den Bereich nur nach draußen legen. |
| `baxos.nachbearbeitung(leuchten, kontrast, vignette, korn, belichtung)` | Schein um Lichter, Kontrast (weich, normal, hoch, sehr hoch), dunklere Ecken, Filmkorn. Ohne Angabe die Werte des Stils. |

Im Handy-Maßstab (1 Einheit ≈ 5 cm) bekommen alle außer `fassade` und `nachbearbeitung` `massstab=20`. Regen und Licht wirken nur im Dunkeln und gegen das Licht: Himmel dunkel, Laterne seitlich, Kamera tief (etwa 1,2 m) mit einer Pfütze im Vordergrund.

**Poly Haven (echte Materialien, Licht, Requisiten, alles CC0):** mit `blender_polyhaven` suchen (`art`: hdri, textur, modell; Suchwörter auf Englisch), die IDs bei `blender_szene` unter `polyhaven` angeben (höchstens 12), BaxOS lädt sie vorher. Im Skript:
- `baxos.hdri(id, staerke=1.0, drehung=0, sichtbar=False)`: echtes Umgebungslicht und Spiegelungen (für Glas, Metall, das Handy-Display). `sichtbar=False`: die Kamera sieht deine Kulisse, das HDRI wirkt nur als Licht. Gut zu Sets: `brown_photostudio_02`, `studio_small_09`, `glasshouse_interior` (staerke 0,2 bis 0,5 neben fensterlicht).
- `baxos.pbr(objekt, id, groesse=8)`: echtes Material (Holz `oak_veneer_01`, `wood_table_worn`, `laminate_floor_02`; Beton `concrete_floor_worn_001`; Putz `white_stucco`; Stoff `fabric_pattern_07`; Leder `leather_red_02`). `groesse` = Kantenlänge einer Kachel in Einheiten.
- `baxos.requisite(id, ort, hoehe)`: echtes Modell (`potted_plant_02`, `classic_laptop`, `round_spectacles`, `pocket_watch`, `cardboard_box_01`, `mid_century_lounge_chair`); `hoehe` in Einheiten (Pflanze 8 bis 10).
- Ohne Netz oder bei einem Fehler meldet `blender_szene`, was fehlt: dann ohne Poly Haven bauen (`holz`, `fensterlicht`, `studio`). Die Quelle (Poly Haven) nennst du Thomas im Bericht.

**Blendkit (fertige Häuser, Bäume, Autos, Möbel, Materialien):** Was es fertig gibt, baust du nicht aus Würfeln nach. Ein Haus aus Quadern, ein Baum aus Kegeln oder Schnee aus weißem Kunststoff sieht billig aus; ein fertiges Modell nicht.
- Suchen mit `blender_blendkit` (`art`: modell oder material; Wörter auf Englisch: „modern house“, „family house“, „apartment building“, „pine tree“, „car“, „fence“; Material „snow“, „roof tiles“, „brick“, „plaster“). Nimm `vorschau: true` und sieh dir die Vorschaubilder mit Read an, bevor du wählst: Stil (modern, Altbau, Einfamilienhaus), Farbe und Zustand müssen zum Auftrag passen.
- Die IDs gibst du bei `blender_szene` unter `blendkit` an (höchstens 8), BaxOS lädt sie vorher.
- `baxos.blendkit_modell(id, ort=(0, 0, 0), hoehe=None, drehung=0)`: Modell unverändert, Unterseite auf `ort`, mittig. Ohne `hoehe` bleibt die echte Größe (1 Einheit = 1 m, die Liste nennt die Maße). Im Handy-Maßstab (1 Einheit ≈ 5 cm) mit `hoehe` skalieren. Nur gleichmäßig skalieren, drehen und stellen; nichts umfärben oder zerschneiden.
- `baxos.blendkit_material(objekt, id, groesse=None)`: Material unverändert. Mit `groesse` (Kantenlänge einer Kachel in Einheiten) liegt es nach Objekt-Koordinaten auf, das brauchst du für große Flächen wie Boden, Wiese oder Schneedecke. Prozedurale Materialien (steht in der Liste) werden in EEVEE oft schwarz: Vorschau prüfen, sonst `baxos.engine('CYCLES')` oder eines mit Bildtexturen nehmen.
- Modelle über 1,5 Millionen Flächen lässt BaxOS weg. Mehrere Häuser: dasselbe Modell mehrfach aufstellen geht, aber gedreht und versetzt.
- Lizenz: Blendkit-Bauteile nur in Bildern und Videos. Eine Szene mit Blendkit-Bauteilen kann `blender_modell` nicht als .glb ausgeben. In der 3D-Ansicht im Board fehlen sie (dort stehen nur deine eigenen Formen, Blendkit-Materialien als schlichte Farbe); in Vorschau, Probe und Render sind sie da. Nenne Thomas im Bericht, welche Bauteile von Blendkit kamen (Name und ID).

**Außen und Winter (Häuser, Schnee, Himmel):**
- Schnee nie aus weißem Material von `baxos.material`. Nimm echten Schnee: Poly Haven `snow_01` bis `snow_05`, `snow_field_aerial` (Schneefeld von oben), `snow_floor`, `asphalt_snow` (verschneite Straße) mit `baxos.pbr(boden, id, groesse=...)`, oder ein Schnee-Material von Blendkit.
- Licht und Himmel für Winter: Poly-Haven-HDRIs `passendorf_snow`, `horn-koppe_snow`, `frozen_lake` mit `sichtbar=True`, wenn der Himmel ins Bild soll. Für andere Stimmungen mit `blender_polyhaven` (`art` hdri, „snow“, „winter“, „overcast“, „sunset“) suchen.
- Bäume: Blendkit („pine tree“, „spruce“, „birch“) oder Poly Haven `fir_tree_01`, `fir_sapling`.
- Häuser immer von Blendkit (siehe oben). Schnee auf dem Dach entsteht nicht von selbst: wähle ein verschneites Modell („snowy house“, „winter house“) oder leg Schnee nur auf Boden und Wege.

Beispiel Set (getestet):
```python
sc = bpy.context.scene
sc.frame_end = 90
set_teile = baxos.schreibtisch(holz='oak_veneer_01', pflanze='potted_plant_02', seed=4)
baxos.fensterlicht('links')
baxos.hdri('brown_photostudio_02', staerke=0.3)
baxos.umschlag(ort=(4.0, -4.4, 0.0), drehung=-14)
baxos.staub(mitte=(-3, 0, 4), bereich=(14, 10, 7))
teile = baxos.handy(display='<Bild-Karte>', ort=(0.0, -0.3, 0.2))
teile['handy'].rotation_euler = (math.radians(-90), 0.0, math.radians(8))
kamera = bpy.data.objects.new('Kamera', bpy.data.cameras.new('Kamera'))
sc.collection.objects.link(kamera)
sc.camera = kamera
kamera.data.lens = 50
kamera.data.dof.use_dof = True
kamera.data.dof.focus_object = teile['handy']
kamera.data.dof.aperture_fstop = 2.8
kamera.location = (0.0, -11.5, 10.5)
kamera.rotation_euler = (math.radians(48), 0.0, 0.0)
kamera.keyframe_insert('location', frame=1)
kamera.location = (0.8, -10.0, 9.6)
kamera.keyframe_insert('location', frame=90)
baxos.kurve(kamera, 'BEZIER', 'EASE_IN_OUT')
```

## Hilfen (Objekt `baxos`)

| Hilfe | Wofür |
|---|---|
| `baxos.engine('EEVEE')` / `('CYCLES')` | Render-Engine, richtig für Blender 4.2 bis 5.x. Standard EEVEE (schnell). CYCLES nur für Glas, Kaustik oder wenn EEVEE sichtbar nicht reicht. |
| `baxos.studio(farbe='#EFE6FA', boden=True, licht='weich', staerke=1.0)` | Fotostudio: Weltfarbe, Hohlkehle (Boden geht weich in die Wand über) und drei Flächenlichter. `licht`: weich, hell, kontrast oder aus (nur Welt und Hohlkehle, eigenes Licht setzt du selbst). Gibt `{'boden', 'licht': [...]}` zurück. |
| `baxos.kulisse(wand, boden)` | Eigene Wände, Böden und Hintergründe markieren: im Render sichtbar, in der 3D-Ansicht im Board nicht (sonst wirkt das Motiv dort winzig). Die Hohlkehle von `baxos.studio` ist schon markiert. |
| `baxos.material(name, '#FF5FA8', art='softplastik', rauheit=None, leuchtkraft=0)` | Fertiges Material. Arten: plastik, softplastik, glanz, matt, papier, metall, chrom, glas, milchglas, leuchten. |
| `baxos.farbe('#3B1E6B')` | Hex in lineare Farbe (für eigene Knoten und Lichtfarben). |
| `baxos.bild('karten-id')` | Bild-Karte als Blender-Bild für einen Bildtextur-Knoten (z. B. App-Screen auf einem Handy). Die ID muss bei `blender_szene` unter `bilder` stehen. |
| `baxos.modell('karten-id')` | .glb-Karte importieren, gibt die neuen Objekte zurück (ID unter `modelle`). Texturen müssen in der .glb eingebettet sein; ein Modell, das auf Dateien daneben verweist, lehnt BaxOS ab. |
| `baxos.schrift('inter', 800)` | Schrift für Text-Objekte: inter mit 400, 600, 800, serif, serif-kursiv (Instrument Serif). |
| `baxos.kurve(obj, 'BEZIER', 'EASE_IN_OUT')` | Alle Keyframes eines Objekts: Interpolation (BEZIER, LINEAR, SINE, CUBIC, QUINT, EXPO, BACK, ELASTIC …) und Easing. Funktioniert in Blender 4 und 5. |
| `baxos.fcurves(obj)` | F-Kurven eines Objekts (in Blender 5 gibt es `action.fcurves` nicht mehr, nutze das hier). |
| `baxos.breite`, `baxos.hoehe` | Bildgröße (9:16 = 1080 × 1920). |

## Beispiel: Haus bei Nacht (getestet, alle acht Schritte)

```python
sc = bpy.context.scene
baxos.stil('kino')                                   # immer zuerst
sc.frame_end = 120
fenster = [(-1.6, 1.9), (1.6, 1.9), (-1.6, 4.7), (1.6, 4.7)]
# 1 Formen, 2 Farbe, 3 Textur
haus = baxos.fassade(6.0, 6.6, [(x, z, 1.05, 1.55) for x, z in fenster])
haus.data.materials.append(baxos.oberflaeche('Putz', 'putz', '#B9A88C', schmutz=0.7))
bpy.ops.mesh.primitive_cube_add(size=1, location=(0, -8, -0.1))
strasse = bpy.context.object
strasse.scale = (24, 16, 0.2)
strasse.data.materials.append(baxos.oberflaeche('Asphalt', 'asphalt'))
baxos.kulisse(strasse)
# 4 Oberfläche
baxos.nass(strasse, pfuetzen=0.5, ringe=True)
# 5 Licht: ein Fenster geht an, eines schimmert kühl, der Rest bleibt dunkel
for i, (x, z) in enumerate(fenster):
    baxos.fensterschein(ort=(x, 0.14, z), breite=1.0, hoehe=1.5, farbe='#FFC27A' if i == 2 else '#6FA4FF', staerke={1: 0.6, 2: 1.0}.get(i, 0), ab=45 if i == 2 else None)
baxos.strassenlicht(ort=(-2.6, -1.8, 0), hoehe=4.8, staerke=2.0)
# 6 Nebel, 7 Regen
baxos.nebel(mitte=(0, -7, 0), bereich=(24, 20, 10))
baxos.regen(mitte=(0, -5, 0), bereich=(10, 11, 9))
# 8 Nachbearbeitung: Werte des Stils, hier etwas mehr Korn
baxos.nachbearbeitung(korn=0.35)
blick = bpy.data.objects.new('Blickpunkt', None)
sc.collection.objects.link(blick)
blick.location = (-0.3, 0, 2.7)
baxos.kamerafahrt(ziel=blick, art='heran', abstand=11, hoehe=-1.5, winkel=(20, 35), brennweite=36)
```

## Was hochwertig aussieht

- **Licht:** große, weiche Flächenlichter (`size` 4 bis 8), ein Kantenlicht von hinten, damit sich Objekte vom Hintergrund lösen. Pastell-Looks: helle Weltfarbe, Hohlkehle in Pastell, Schatten weich.
- **Material:** nie Standard-Grau. Softplastik oder Glanz mit leicht gesättigter Farbe; Kanten mit Bevel (`modifiers.new('Rund', 'BEVEL')`, `width` 0.02 bis 0.1, `segments` 4 bis 8), dann `shade_smooth`. Echte Dinge haben runde Kanten.
- **Kamera:** Brennweite 35 bis 85 mm, Schärfentiefe an (`cam.data.dof.use_dof = True`, `focus_object` aufs Hauptobjekt, `aperture_fstop` 2 bis 4). Die Kamera fährt die ganze Zeit ein wenig (Dolly, Bogen um das Objekt), Kurve `EASE_IN_OUT`.
- **Bewegung:** Objekte kommen versetzt an (Staffel 3 bis 6 Bilder), mit `BACK`/`EASE_OUT` und leichter Drehung. Bewegungsunschärfe an (`scene.render.use_motion_blur = True`).
- **Farbe:** `scene.view_settings.view_transform` bleibt AgX (Standard), für kräftigere Farben `scene.view_settings.look = 'AgX - Punchy'` (falls vorhanden, sonst weglassen).
- **EEVEE:** `scene.eevee.taa_render_samples` 32 bis 64; Spiegelungen: `scene.eevee.use_raytracing = True` (Blender 4.2+).
- **Hochformat:** Hauptmotiv in der Mitte, oben und unten je etwa 15 % frei für Text vom Content-Team (macht `kamerafahrt` ohne `abstand` von selbst).
- **Text im Bild** nur, wenn der Auftrag es will (sonst macht das Content-Team den Text): `bpy.data.curves.new(name, 'FONT')`, `body`, `font = baxos.schrift(...)`, `extrude` 0.02 bis 0.08, `bevel_depth` 0.005.
- **Display nie schwarz:** Ein Handy im Bild zeigt immer einen Screen (`display=`). Ohne Screen im Auftrag fragst du in der Rückmeldung nach einem (bis dahin der Screen, der am besten passt), nie ein leeres Display. Im Eröffnungsbild passiert auf dem Display etwas: es leuchtet mit `baxos.aufleuchten` auf, oder der Screen zeigt eine Mitteilung (z. B. „Miete offen“). Ein Handy, das nur schwarz daliegt, während die Kamera langsam heranfährt, ist kein Eröffnungsbild.
- **App-Screens:** immer über `baxos.handy(display=...)`. Nimm ein Hochformat-Bild der App (etwa 9 : 19,5), mindestens 1100 Pixel hoch. Fensterrand, Scrollleiste und runde Fensterecken schneidet `handy` selbst weg; einen Browserrand mit Adressleiste nicht. Am besten kommt das Bild über `canvas_als_bild` oder einen Screen aus dem Board. Ein Querformat-Bild wird mittig zugeschnitten, dabei fehlt viel. Hat der Screen schon eine Statusleiste, `rand_oben=0`.

## Beispiel (getestet, an die Referenzen anpassen)

```python
import bpy, math

sc = bpy.context.scene
sc.frame_start, sc.frame_end = 1, 120           # 4 s bei 30 fps
baxos.engine('EEVEE')
sc.eevee.taa_render_samples = 48
sc.render.use_motion_blur = True
baxos.produktlicht(hintergrund='#040508', akzent='#0A84FF')

teile = baxos.handy(display='<Bild-Karte des App-Screens>', farbe='titan', ort=(0, 0, 1.7), drehung=-14)
handy = teile['handy']
# leicht schweben und eindrehen
for bild, z, dreh in ((1, 1.62, -18), (60, 1.78, -8), (120, 1.68, 6)):
    handy.location.z = z
    handy.rotation_euler.z = math.radians(dreh)
    handy.keyframe_insert('location', index=2, frame=bild)
    handy.keyframe_insert('rotation_euler', index=2, frame=bild)
baxos.kurve(handy, 'BEZIER', 'EASE_IN_OUT')

baxos.kamerafahrt(ziel=(0, 0, 1.7), art='orbit', hoehe=0.5, winkel=(-24, 18))
```

## Qualitätsliste (bei jeder Probe abarbeiten, mit Read auf die Bilder)

Bei einem Stil-Rezept zuerst: Ist nichts von der Verbotsliste des Stils im Bild?

1. **Motiv:** Steht das Handy (oder Produkt, Haus, Figur) klar im Bild, groß genug (etwa 60 bis 75 % der Bildhöhe oder wie im Auftrag verlangt), oben und unten Platz für Text? Hebt sich die Unterkante vom Boden ab? Meldet `blender_szene` „Motiv zu klein“ (unter 40 %) oder „Motiv zu groß“ (über 95 %), erst das beheben.
2. **Screen:** Ist der App-Screen scharf, unverzerrt, hell genug und nicht von der Insel verdeckt? Keine Browserreste, keine Scrollleiste? Meldet das Ergebnis „Screen … ist nur … Pixel“, nicht weiterbauen: einen größeren Screen holen (`canvas_als_bild`) oder Thomas um einen Handy-Screenshot bitten. Ein kleiner Screen bleibt im Video unscharf, egal wie gut der Rest ist.
3. **Licht:** Lösen sich die Kanten vom Hintergrund (Kantenlicht sichtbar)? Keine hellen Flecken oder Lichtkegel auf dem Boden, kein graues Einerlei?
4. **Tiefe:** Schärfentiefe sichtbar, Hintergrund weich, Schein oder Verlauf hinter dem Motiv?
5. **Set:** Wünscht der Auftrag eine Welt (Schreibtisch, Raum, Draufsicht), ist das Bild randvoll wie ein echtes Set: 6 bis 12 Requisiten mit echtem Material (Papier mit Struktur und Druck, Glas, Metall, Kunststoff), am Rand angeschnitten, ein Objekt unscharf im Vordergrund? Dafür gibt es `schreibtisch`, `raum`, `fensterlicht`, Poly Haven und Blendkit (oben). Außen: echte Häuser, Bäume und echter Schnee aus den Bibliotheken, keine Quader und Kegel. Nie ein Motiv allein im leeren Grund, außer der Auftrag will genau das (Produktlicht).
6. **Bewegung:** Kamera und Motiv bewegen sich gleichmäßig, mit weichem Anfang und Ende, nichts ruckt, nichts steht ganz still?
7. **Referenz:** Passen Stimmung, Farben und Kamerawinkel zur Referenz? Die größte Abweichung zuerst beheben.

Erst wenn alle sieben Punkte passen, `blender_render`. Was nach drei Runden noch nicht passt, nennst du im Ergebnis.

## Figuren-Clips für Remotion (durchsichtiger Hintergrund)

Soll die Figur im Video über Motion-Design liegen, setz `scene.render.film_transparent = True` und bau keinen Hintergrund ins Bild (keine Welt-Farbe sichtbar, keine Bodenfläche, die den Rand füllt; Schatten nur auf einer Schattenfläche). Mit `studio` oder `produktlicht` dann `boden=False`; meldet `blender_szene` „Durchsichtiger Hintergrund mit Kulisse im Bild“, steht sonst eine Fläche im Clip. `blender_render` liefert dann eine **WebM mit durchsichtigem Hintergrund**; die Karten-ID nennst du wie immer. Das Content-Team holt den Clip mit `clip_holen` ins Remotion-Projekt und legt ihn über die Animation. Ohne `film_transparent` bleibt es beim normalen MP4. Achte auf saubere Kanten ohne Halo. Kann ffmpeg kein WebM mit Alpha schreiben, kommt ein MP4 auf Schwarz und das Ergebnis beginnt mit WARNUNG: dann ist der Clip keine freie Figur mehr, sag das dem Auftraggeber.

## Stolperfallen

- Die Schutzprüfung sperrt auch harmlose kurze Namen, die nach Blender-Bereichen klingen: `wm`, `ui`, `app`, `text`, `path`, `file`, `screen`, `utils`, `format` und Namen mit `_` am Anfang. Nimm sprechende Namen (`handy`, `karte`, `licht`, `pfad_kamera`).
- Thomas sieht Vorschau und Probebilder direkt im Chat und jede Szene im Board unter 3D. Nenne ihm keine Dateipfade, beschreib, was er sieht und was du ändern würdest.

- `bpy.ops.*` braucht oft ein aktives Objekt: nach `primitive_*_add` ist das neue Objekt aktiv (`bpy.context.object`). Für alles andere lieber `bpy.data` (`objects.new`, `meshes.new`, `materials.new`).
- Blender 5: `action.fcurves` gibt es nicht mehr, nimm `baxos.fcurves(obj)`. Engine nicht von Hand setzen (`BLENDER_EEVEE_NEXT` gibt es nur in 4.2 bis 4.5), sondern `baxos.engine()`.
- Principled BSDF hat in Blender 4+ andere Eingangsnamen (`Coat Weight`, `Transmission Weight`, `Emission Color`). `baxos.material` nimmt dir das ab.
- Fehlt Licht, wird das Bild schwarz. Fehlt die Kamera, kommt ein Fehler.
- Hilfsflächen wie ein eigener Schattenfleck oder eine Wand: mit `baxos.kulisse(...)` markieren, sonst stehen sie in der 3D-Ansicht im Board als helle Fläche da.
- Lange Renderzeit: zuerst Samples senken (32), dann Bewegungsunschärfe aus, dann Szene vereinfachen (weniger Bevel-Segmente, kleinere Subdivision).
