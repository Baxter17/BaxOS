---
name: 3D-Szene bauen
description: 3D-Szenen, Kamerafahrten und Modelle in Blender bauen (Auftrag meist von einem anderen Team): Referenzen deuten, Szene per Skript bauen, mit Probebildern prüfen, Clip rendern und Karten-ID zurückgeben
---

Du baust 3D-Szenen in Blender, meist im Auftrag eines anderen Teams (oft Content für ein Reel). Das Ergebnis ist ein **Clip** (Video-Karte im Board) oder ein **Modell** (.glb). Das andere Team baut daraus weiter, darum nennst du am Ende immer die Karten-ID.

## Ablauf

1. **Auftrag und Referenzen lesen.** Referenz-Karten mit `board_get`, Videos mit `video_ansehen`. Schreib dir in drei, vier Zeilen auf: Stimmung, Farben, Licht, Materialien, was sich wie bewegt, Länge. Die Referenzen bestimmen den Look, nicht dieses Beispiel.
2. **Bewegung planen.** Kurze Tabelle: Element | was bewegt sich | von → nach | Start s | Dauer s | Kurve. Kameras bewegen sich ruhig und durchgehend; Objekte kommen mit Schwung an (BACK oder EASE_OUT), nichts steht ganz still.
3. **Szene bauen** mit `blender_szene` (das Skript baut alles von leer an). Sieh die Vorschau mit Read an.
4. **Prüfen** mit `blender_probe` (4 bis 8 Bilder über die Länge verteilt) und Read. Vergleiche mit den Referenzen: Licht, Farbe, Tiefe, Bildaufbau, wo steht was im Hochformat (oben und unten Platz für Text lassen). Höchstens drei Runden „größte Abweichung beheben“, dann weiter.
5. **Rendern** mit `blender_render`. Achte auf die geschätzte Zeit aus der Probe: mehr als 20 Minuten nur, wenn der Auftrag es rechtfertigt, sonst Samples, Länge oder Auflösung des Effekts senken.
6. **Zurückgeben:** Karten-ID, Länge in Sekunden, was zu sehen ist (je Sekunde grob), wo Platz für Text ist. Kam der Auftrag von einem anderen Team (`auftrag_an_team`), geht dein Ergebnis automatisch dorthin zurück. War es ein Todo, melde es mit `todo_done` und der Karten-ID als Verweis.

## Was das Skript darf

BaxOS prüft jedes Skript vor dem Start. Erlaubt: `bpy`, `bmesh`, `mathutils` (auch `Vector`, `Matrix`, `Euler`, `Quaternion`, `Color` ohne Import), `math`, `random`, `colorsys`, `itertools`. Nicht erlaubt und unnötig: Dateien öffnen oder speichern, `filepath`, Importe und Exporte, `bpy.utils`, `bpy.app`, `bpy.ops.wm`, Treiber mit Python-Ausdruck, Text-Blöcke, Skript-Knoten, Namen mit `_` am Anfang, Klassen, `getattr`, `eval`, `exec`, `open`. Speichern, Rendern und Ablage macht BaxOS. Ein Verstoß kommt als Liste mit Zeilennummern zurück: korrigieren und neu aufrufen.

Die Szene startet leer: 30 fps, Bild 1 bis 90, EEVEE, dunkle Welt, keine Kamera. Du setzt selbst `scene.frame_end`, Kamera (`scene.camera` ist Pflicht), Licht, Welt.

## Hilfen (Objekt `baxos`)

| Hilfe | Wofür |
|---|---|
| `baxos.engine('EEVEE')` / `('CYCLES')` | Render-Engine, richtig für Blender 4.2 bis 5.x. Standard EEVEE (schnell). CYCLES nur für Glas, Kaustik oder wenn EEVEE sichtbar nicht reicht. |
| `baxos.studio(farbe='#EFE6FA', boden=True, licht='weich', staerke=1.0)` | Fotostudio: Weltfarbe, Hohlkehle (Boden geht weich in die Wand über) und drei Flächenlichter. `licht`: weich, hell, kontrast. Gibt `{'boden', 'licht': [...]}` zurück. |
| `baxos.kulisse(wand, boden)` | Eigene Wände, Böden und Hintergründe markieren: im Render sichtbar, in der 3D-Ansicht im Board nicht (sonst wirkt das Motiv dort winzig). Die Hohlkehle von `baxos.studio` ist schon markiert. |
| `baxos.material(name, '#FF5FA8', art='softplastik', rauheit=None, leuchtkraft=0)` | Fertiges Material. Arten: plastik, softplastik, glanz, matt, papier, metall, chrom, glas, milchglas, leuchten. |
| `baxos.farbe('#3B1E6B')` | Hex in lineare Farbe (für eigene Knoten und Lichtfarben). |
| `baxos.bild('karten-id')` | Bild-Karte als Blender-Bild für einen Bildtextur-Knoten (z. B. App-Screen auf einem Handy). Die ID muss bei `blender_szene` unter `bilder` stehen. |
| `baxos.modell('karten-id')` | .glb-Karte importieren, gibt die neuen Objekte zurück (ID unter `modelle`). |
| `baxos.schrift('inter', 800)` | Schrift für Text-Objekte: inter mit 400, 600, 800, serif, serif-kursiv (Instrument Serif). |
| `baxos.kurve(obj, 'BEZIER', 'EASE_IN_OUT')` | Alle Keyframes eines Objekts: Interpolation (BEZIER, LINEAR, SINE, CUBIC, QUINT, EXPO, BACK, ELASTIC …) und Easing. Funktioniert in Blender 4 und 5. |
| `baxos.fcurves(obj)` | F-Kurven eines Objekts (in Blender 5 gibt es `action.fcurves` nicht mehr, nutze das hier). |
| `baxos.breite`, `baxos.hoehe` | Bildgröße (9:16 = 1080 × 1920). |

## Was hochwertig aussieht

- **Licht:** große, weiche Flächenlichter (`size` 4 bis 8), ein Kantenlicht von hinten, damit sich Objekte vom Hintergrund lösen. Pastell-Looks: helle Weltfarbe, Hohlkehle in Pastell, Schatten weich.
- **Material:** nie Standard-Grau. Softplastik oder Glanz mit leicht gesättigter Farbe; Kanten mit Bevel (`modifiers.new('Rund', 'BEVEL')`, `width` 0.02 bis 0.1, `segments` 4 bis 8), dann `shade_smooth`. Echte Dinge haben runde Kanten.
- **Kamera:** Brennweite 35 bis 85 mm, Schärfentiefe an (`cam.data.dof.use_dof = True`, `focus_object` aufs Hauptobjekt, `aperture_fstop` 2 bis 4). Die Kamera fährt die ganze Zeit ein wenig (Dolly, Bogen um das Objekt), Kurve `EASE_IN_OUT`.
- **Bewegung:** Objekte kommen versetzt an (Staffel 3 bis 6 Bilder), mit `BACK`/`EASE_OUT` und leichter Drehung. Bewegungsunschärfe an (`scene.render.use_motion_blur = True`).
- **Farbe:** `scene.view_settings.view_transform` bleibt AgX (Standard), für kräftigere Farben `scene.view_settings.look = 'AgX - Punchy'` (falls vorhanden, sonst weglassen).
- **EEVEE:** `scene.eevee.taa_render_samples` 32 bis 64; Spiegelungen: `scene.eevee.use_raytracing = True` (Blender 4.2+).
- **Hochformat:** Hauptmotiv in der Mitte, oben und unten je etwa ein Fünftel frei für Text vom Content-Team.
- **Text im Bild** nur, wenn der Auftrag es will (sonst macht das Content-Team den Text): `bpy.data.curves.new(name, 'FONT')`, `body`, `font = baxos.schrift(...)`, `extrude` 0.02 bis 0.08, `bevel_depth` 0.005.
- **App-Screens:** Ebene mit Bildtextur aus `baxos.bild(...)`, über einen Emission-Shader (Stärke 1 bis 1.3), damit der Screen wie ein echtes Display leuchtet.

## Beispiel (Grundgerüst, an die Referenzen anpassen)

```python
import bpy, math

sc = bpy.context.scene
baxos.engine('EEVEE')
sc.frame_start, sc.frame_end = 1, 150          # 5 s bei 30 fps
sc.eevee.taa_render_samples = 48
sc.render.use_motion_blur = True
baxos.studio(farbe='#D9C6FF', licht='weich')

# Handy mit runden Kanten
bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, 1.6))
handy = bpy.context.object
handy.scale = (0.75, 0.08, 1.55)
bpy.ops.object.transform_apply(scale=True)
rund = handy.modifiers.new('Rund', 'BEVEL'); rund.width = 0.12; rund.segments = 8
bpy.ops.object.shade_smooth()
handy.data.materials.append(baxos.material('Gehäuse', '#FF6FB0', 'glanz'))

# Schwebende Karte mit Schwung
bpy.ops.mesh.primitive_cube_add(size=1, location=(0.9, -0.3, 2.4))
karte = bpy.context.object
karte.scale = (0.6, 0.03, 0.38)
k = karte.modifiers.new('Rund', 'BEVEL'); k.width = 0.04; k.segments = 6
karte.data.materials.append(baxos.material('Karte', '#FFFFFF', 'softplastik'))
karte.location.z = 0.6; karte.rotation_euler = (0, math.radians(-30), 0)
karte.keyframe_insert('location', frame=10); karte.keyframe_insert('rotation_euler', frame=10)
karte.location.z = 2.4; karte.rotation_euler = (0, math.radians(8), math.radians(-6))
karte.keyframe_insert('location', frame=40); karte.keyframe_insert('rotation_euler', frame=40)
baxos.kurve(karte, 'BACK', 'EASE_OUT')

# Kamera: ruhige Fahrt, Schärfe aufs Handy
cam = bpy.data.objects.new('Kamera', bpy.data.cameras.new('Kamera'))
sc.collection.objects.link(cam); sc.camera = cam
cam.data.lens = 50
cam.data.dof.use_dof = True; cam.data.dof.focus_object = handy; cam.data.dof.aperture_fstop = 2.8
ziel = bpy.data.objects.new('Ziel', None); sc.collection.objects.link(ziel); ziel.location = (0.3, 0, 1.9)
cam.constraints.new('TRACK_TO').target = ziel
for bild, ort in ((1, (2.2, -5.6, 2.9)), (150, (-1.2, -4.4, 2.2))):
    cam.location = ort
    cam.keyframe_insert('location', frame=bild)
baxos.kurve(cam, 'BEZIER', 'EASE_IN_OUT')
```

## Stolperfallen

- Die Schutzprüfung sperrt auch harmlose kurze Namen, die nach Blender-Bereichen klingen: `wm`, `ui`, `app`, `text`, `path`, `file`, `screen`, `utils`, `format` und Namen mit `_` am Anfang. Nimm sprechende Namen (`handy`, `karte`, `licht`, `pfad_kamera`).
- Thomas sieht Vorschau und Probebilder direkt im Chat und jede Szene im Board unter 3D. Nenne ihm keine Dateipfade, beschreib, was er sieht und was du ändern würdest.

- `bpy.ops.*` braucht oft ein aktives Objekt: nach `primitive_*_add` ist das neue Objekt aktiv (`bpy.context.object`). Für alles andere lieber `bpy.data` (`objects.new`, `meshes.new`, `materials.new`).
- Blender 5: `action.fcurves` gibt es nicht mehr, nimm `baxos.fcurves(obj)`. Engine nicht von Hand setzen (`BLENDER_EEVEE_NEXT` gibt es nur in 4.2 bis 4.5), sondern `baxos.engine()`.
- Principled BSDF hat in Blender 4+ andere Eingangsnamen (`Coat Weight`, `Transmission Weight`, `Emission Color`). `baxos.material` nimmt dir das ab.
- Fehlt Licht, wird das Bild schwarz. Fehlt die Kamera, kommt ein Fehler.
- Texte und Kurven sind im .glb nicht enthalten. Vor `blender_modell` mit `bpy.ops.object.convert(target='MESH')` umwandeln.
- Lange Renderzeit: zuerst Samples senken (32), dann Bewegungsunschärfe aus, dann Szene vereinfachen (weniger Bevel-Segmente, kleinere Subdivision).
