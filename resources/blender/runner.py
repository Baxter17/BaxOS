"""
BaxOS: führt Aufträge des 3D-Teams in Blender aus (ohne Oberfläche).

Aufruf durch BaxOS (src/main/blenderJobs.ts):
  blender -b --factory-startup --disable-autoexec --offline-mode --python runner.py -- auftrag.json

Arten:
  szene  : leere Szene, Skript des Teams prüfen (schutz.py) und ausführen, Szene prüfen, als .blend speichern,
           ein Vorschaubild rendern
  probe  : gespeicherte Szene öffnen, einzelne Bilder rendern, als Kachel zusammenlegen
  render : gespeicherte Szene öffnen, Bildfolge als PNG rendern (Fortschritt auf stdout)
  modell : gespeicherte Szene öffnen, als .glb exportieren

Ergebnis immer als JSON-Datei (auftrag["ergebnis"]). Dateipfade setzt ausschließlich BaxOS, nie das Skript.
"""

import json
import math
import os
import random
import sys
import time
import traceback

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import bpy  # noqa: E402
import bmesh  # noqa: E402
import mathutils  # noqa: E402

import schutz  # noqa: E402
from bildrand import display_abbildung, linear_zu_srgb, rahmen_finden  # noqa: E402

MIN_VERSION = (4, 2, 0)
# Eigenschaft für Kulisse (Hohlkehle, Wand, Boden): nicht im .glb und nicht in der 3D-Ansicht im Board.
KULISSE = 'baxos_kulisse'
# Screens fürs Handy-Display: Anteil der Display-Höhe im Video (etwa 70 % der Bildhöhe), den der Screen an Pixeln
# mindestens liefern muss; darunter wird er sichtbar hochgerechnet (9:16: etwa 1140 Pixel).
SCREEN_MIN_ANTEIL = 0.85
FPS_ERLAUBT = (24, 25, 30, 50, 60)
MAX_SEKUNDEN = 60
MAX_PROBE = 8
EEVEE_MAX_SAMPLES = 256
CYCLES_MAX_SAMPLES = 1024

ergebnis = {'ok': False, 'fehler': [], 'warnungen': [], 'info': {}, 'bilder': []}
auftrag = {}


def schreibe_ergebnis():
    pfad = auftrag.get('ergebnis')
    if not pfad:
        print(json.dumps(ergebnis, ensure_ascii=False))
        return
    tmp = pfad + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(ergebnis, f, ensure_ascii=False)
    os.replace(tmp, pfad)


def norm(p):
    return os.path.normcase(os.path.realpath(os.path.abspath(p)))


# ── Rendereinstellungen ───────────────────────────────────────────────────────

ENGINES = {
    'EEVEE': ('BLENDER_EEVEE_NEXT', 'BLENDER_EEVEE'),
    'CYCLES': ('CYCLES',),
    'WORKBENCH': ('BLENDER_WORKBENCH',),
}


def engine_setzen(sc, wunsch):
    for kennung in ENGINES.get(str(wunsch).upper(), ()):
        try:
            sc.render.engine = kennung
            return kennung
        except TypeError:
            continue
    raise ValueError('Unbekannte Render-Engine „%s“. Erlaubt: EEVEE, CYCLES, WORKBENCH.' % wunsch)


def engine_name(kennung):
    for name, kennungen in ENGINES.items():
        if kennung in kennungen:
            return name
    return ''


def cycles_gpu(sc):
    """Cycles auf der Grafikkarte, wenn eine da ist. Ergebnis: Gerätetyp oder ''."""
    try:
        prefs = bpy.context.preferences.addons['cycles'].preferences
    except Exception:
        return ''
    for typ in ('OPTIX', 'CUDA', 'HIP', 'METAL', 'ONEAPI'):
        try:
            prefs.compute_device_type = typ
            prefs.get_devices()
        except Exception:
            continue
        geraete = [d for d in prefs.devices if d.type == typ]
        if geraete:
            for d in prefs.devices:
                d.use = d.type == typ
            sc.cycles.device = 'GPU'
            return typ
    sc.cycles.device = 'CPU'
    return ''


def ausgabe_setzen(sc):
    """Format und Ziel bestimmt BaxOS. Das Skript kann daran nichts ändern (filepath ist gesperrt)."""
    r = sc.render
    r.resolution_x = int(auftrag['breite'])
    r.resolution_y = int(auftrag['hoehe'])
    r.resolution_percentage = 100
    r.pixel_aspect_x = 1
    r.pixel_aspect_y = 1
    r.use_border = False
    r.use_stamp = False
    r.use_file_extension = True
    r.filepath = os.path.join(auftrag['ordner'], 'tmp', 'bild')
    s = r.image_settings
    s.file_format = 'PNG'
    s.color_mode = 'RGBA' if r.film_transparent else 'RGB'
    s.color_depth = '8'
    s.compression = 15


def grundszene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    sc.render.fps = 30
    sc.render.fps_base = 1
    sc.frame_start = 1
    sc.frame_end = 90
    sc.frame_current = 1
    engine_setzen(sc, 'EEVEE')
    welt = bpy.data.worlds.new('Welt')
    welt.use_nodes = True
    hintergrund = welt.node_tree.nodes.get('Background')
    if hintergrund:
        hintergrund.inputs[0].default_value = (0.05, 0.05, 0.06, 1)
        hintergrund.inputs[1].default_value = 1.0
    sc.world = welt
    ausgabe_setzen(sc)
    return sc


# ── Hilfen für die Skripte (Name im Skript: baxos) ───────────────────────────

def hex_linear(farbe):
    """'#RRGGBB' oder (r, g, b) in 0..1 (sRGB) → lineares RGBA, wie Blender es in Materialien erwartet."""
    if isinstance(farbe, str):
        h = farbe.strip().lstrip('#')
        if len(h) == 3:
            h = ''.join(c * 2 for c in h)
        if len(h) not in (6, 8):
            raise ValueError('Farbe „%s“ ist kein Hex-Wert wie #F4E9FF.' % farbe)
        werte = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
        alpha = int(h[6:8], 16) / 255 if len(h) == 8 else 1.0
    else:
        werte = [float(x) for x in list(farbe)[:3]]
        alpha = float(list(farbe)[3]) if len(list(farbe)) > 3 else 1.0

    def lin(c):
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

    return (lin(werte[0]), lin(werte[1]), lin(werte[2]), alpha)


def setze_eingang(knoten, namen, wert):
    for n in namen:
        if n in knoten.inputs:
            knoten.inputs[n].default_value = wert
            return True
    return False


MATERIAL_ARTEN = {
    # rauheit, metall, glanzschicht, durchlässig
    'plastik': (0.42, 0.0, 0.0, 0.0),
    'softplastik': (0.55, 0.0, 0.0, 0.0),
    'glanz': (0.18, 0.0, 1.0, 0.0),
    'matt': (0.85, 0.0, 0.0, 0.0),
    'papier': (0.9, 0.0, 0.0, 0.0),
    'metall': (0.25, 1.0, 0.0, 0.0),
    'chrom': (0.06, 1.0, 0.0, 0.0),
    'glas': (0.04, 0.0, 0.0, 1.0),
    'milchglas': (0.35, 0.0, 0.0, 1.0),
    'leuchten': (0.5, 0.0, 0.0, 0.0),
}


def fcurves_von(id_daten):
    """F-Kurven eines Datenblocks, für Blender 4.x (action.fcurves) und 5.x (Slots und Ebenen)."""
    ad = getattr(id_daten, 'animation_data', None)
    if not ad or not ad.action:
        return []
    a = ad.action
    if hasattr(a, 'fcurves'):
        try:
            return list(a.fcurves)
        except Exception:
            pass
    try:
        from bpy_extras import anim_utils
        cb = anim_utils.action_get_channelbag_for_slot(a, ad.action_slot)
        return list(cb.fcurves) if cb else []
    except Exception:
        kurven = []
        for ebene in getattr(a, 'layers', []):
            for streifen in ebene.strips:
                for cb in getattr(streifen, 'channelbags', []):
                    kurven.extend(cb.fcurves)
        return kurven


def abgerundet(breite, hoehe, radius, n=14):
    """Umriss eines Rechtecks mit runden Ecken (x, z), gegen den Uhrzeigersinn."""
    r = max(0.0, min(radius, breite / 2 - 1e-4, hoehe / 2 - 1e-4))
    punkte = []
    for cx, cz, a0 in ((breite / 2 - r, hoehe / 2 - r, 0), (-breite / 2 + r, hoehe / 2 - r, 90), (-breite / 2 + r, -hoehe / 2 + r, 180), (breite / 2 - r, -hoehe / 2 + r, 270)):
        for i in range(n + 1):
            a = math.radians(a0 + 90 * i / n)
            punkte.append((cx + r * math.cos(a), cz + r * math.sin(a)))
    return punkte


def bild_array(bild):
    """Pixel eines Blender-Bildes als Array (Höhe, Breite, 4), Zeile 0 oben, Werte wie in der Datei (sRGB)."""
    import numpy as np
    w, h = bild.size[0], bild.size[1]
    px = np.empty(w * h * 4, dtype=np.float32)
    bild.pixels.foreach_get(px)
    return px.reshape(h, w, 4)[::-1]


def bildfarbe_oben(bild):
    """Mittlere Farbe der oberen Bildzeilen (mittleres Drittel): Farbe der Statusleiste einer App, linear."""
    try:
        a = bild_array(bild)
        h, w = a.shape[0], a.shape[1]
        streifen = a[1:min(h, 7), w // 3:2 * w // 3, :3]
        if streifen.size == 0:
            return (0.0, 0.0, 0.0, 1.0)
        mittel = [float(c) for c in streifen.reshape(-1, 3).mean(0)]
        if any(c != c for c in mittel):
            return (0.0, 0.0, 0.0, 1.0)
        # 8-Bit-Bilder: pixels liefert die Werte der Datei (sRGB), der Knoten erwartet lineare Farbe.
        # Float-Bilder (16-Bit-PNG, EXR) liefern schon lineare Werte.
        if not bild.is_float and getattr(bild.colorspace_settings, 'name', 'sRGB') != 'Non-Color':
            mittel = [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in mittel]
        return (mittel[0], mittel[1], mittel[2], 1.0)
    except Exception:
        return (0.0, 0.0, 0.0, 1.0)


def platte(name, breite, hoehe, tiefe, radius, fase=0.0, segmente=4):
    """Flache Platte mit runden Ecken (Vorderseite zeigt nach -Y), Kanten weich gefast, glatt schattiert."""
    me = bpy.data.meshes.new(name)
    bm = bmesh.new()
    umriss = abgerundet(breite, hoehe, radius)
    vorn = [bm.verts.new((x, -tiefe / 2, z)) for x, z in umriss]
    hinten = [bm.verts.new((x, tiefe / 2, z)) for x, z in umriss]
    bm.faces.new(vorn)
    bm.faces.new(list(reversed(hinten)))
    n = len(umriss)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((vorn[i], vorn[j], hinten[j], hinten[i]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(me)
    bm.free()
    for poly in me.polygons:
        poly.use_smooth = True
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    if fase > 0:
        md = ob.modifiers.new('Fase', 'BEVEL')
        md.width = fase
        md.segments = segmente
        md.limit_method = 'ANGLE'
        md.angle_limit = math.radians(45)
        md.harden_normals = False
    wn = ob.modifiers.new('Normalen', 'WEIGHTED_NORMAL')
    wn.keep_sharp = True
    return ob


def flaeche_uv(name, breite, hoehe, radius):
    """Fläche mit runden Ecken (Blick nach -Y) und UV von 0 bis 1 über Breite und Höhe (fürs Display)."""
    me = bpy.data.meshes.new(name)
    bm = bmesh.new()
    umriss = abgerundet(breite, hoehe, radius)
    flaeche = bm.faces.new([bm.verts.new((x, 0.0, z)) for x, z in umriss])
    if flaeche.normal.y > 0:
        flaeche.normal_flip()
    uv = bm.loops.layers.uv.new('UVMap')
    for lp in flaeche.loops:
        x, _, z = lp.vert.co
        lp[uv].uv = ((x + breite / 2) / breite, (z + hoehe / 2) / hoehe)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    return ob


def zylinder(name, radius, tiefe, n=48):
    """Zylinder entlang Y (Linsen, Ringe), glatt schattiert, Kanten leicht gefast."""
    me = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=n, radius1=radius, radius2=radius, depth=tiefe, matrix=mathutils.Matrix.Rotation(math.radians(90), 4, 'X'))
    bm.to_mesh(me)
    bm.free()
    for poly in me.polygons:
        poly.use_smooth = True
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    md = ob.modifiers.new('Fase', 'BEVEL')
    md.width = min(radius, tiefe) * 0.2
    md.segments = 3
    md.limit_method = 'ANGLE'
    ob.modifiers.new('Normalen', 'WEIGHTED_NORMAL').keep_sharp = True
    return ob


class Helfer:
    """Was ein Skript über „baxos“ bekommt. Interna liegen in Attributen mit Unterstrich (für Skripte gesperrt)."""

    def __init__(self, job):
        self._job = job
        self._bilder = {k: v for k, v in (job.get('bilder') or {}).items()}
        self._modelle = {k: v for k, v in (job.get('modelle') or {}).items()}
        self._schriften = {k: v for k, v in (job.get('schriften') or {}).items()}
        # Bereinigte Screens (erzeugte Bilder): werden nach der Prüfung in die .blend eingepackt.
        self._erzeugte_bilder = []
        self._bereinigte = {}
        self._handys = []
        self._hinweise = []

    @property
    def breite(self):
        return int(self._job['breite'])

    @property
    def hoehe(self):
        return int(self._job['hoehe'])

    def farbe(self, farbe):
        """Hex (#F4E9FF) → lineares RGBA für Materialien und Licht."""
        return hex_linear(farbe)

    def engine(self, name='EEVEE'):
        """Render-Engine setzen: EEVEE (schnell, Standard), CYCLES (realistisch, langsam), WORKBENCH."""
        return engine_setzen(bpy.context.scene, name)

    def bild(self, karte):
        """Bild-Karte aus dem Board als Blender-Bild (für Bildtextur-Knoten). Nur Karten, die BaxOS freigegeben hat."""
        pfad = self._bilder.get(str(karte))
        if not pfad:
            raise ValueError('Das Bild „%s“ ist nicht freigegeben. Gib die Karten-ID bei blender_szene unter bilder an.' % karte)
        return bpy.data.images.load(pfad, check_existing=True)

    def modell(self, karte):
        """3D-Modell-Karte (.glb) importieren. Gibt die neuen Objekte zurück."""
        pfad = self._modelle.get(str(karte))
        if not pfad:
            raise ValueError('Das Modell „%s“ ist nicht freigegeben. Gib die Karten-ID bei blender_szene unter modelle an.' % karte)
        vorher = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=pfad)
        return [o for o in bpy.data.objects if o not in vorher]

    def schrift(self, name='inter', gewicht=400):
        """Schrift für Text-Objekte: 'inter' (gewicht 400, 600, 800), 'serif' oder 'serif-kursiv' (Instrument Serif)."""
        schluessel = str(name).lower()
        if schluessel == 'inter':
            g = min((400, 600, 800), key=lambda x: abs(x - int(gewicht)))
            schluessel = 'inter-%d' % g
        pfad = self._schriften.get(schluessel)
        if not pfad:
            raise ValueError('Die Schrift „%s“ gibt es nicht. Erlaubt: inter (400, 600, 800), serif, serif-kursiv.' % name)
        return bpy.data.fonts.load(pfad, check_existing=True)

    def material(self, name, farbe, art='plastik', rauheit=None, leuchtkraft=0.0):
        """Material mit Principled BSDF. art: plastik, softplastik, glanz, matt, papier, metall, chrom, glas, milchglas, leuchten."""
        werte = MATERIAL_ARTEN.get(str(art).lower())
        if werte is None:
            raise ValueError('Unbekannte Material-Art „%s“. Erlaubt: %s.' % (art, ', '.join(MATERIAL_ARTEN)))
        r, metall, schicht, durch = werte
        m = bpy.data.materials.new(str(name))
        m.use_nodes = True
        p = m.node_tree.nodes.get('Principled BSDF')
        lin = hex_linear(farbe)
        p.inputs['Base Color'].default_value = lin
        p.inputs['Roughness'].default_value = float(rauheit) if rauheit is not None else r
        p.inputs['Metallic'].default_value = metall
        setze_eingang(p, ('Coat Weight', 'Clearcoat'), schicht)
        setze_eingang(p, ('Coat Roughness', 'Clearcoat Roughness'), 0.08)
        setze_eingang(p, ('Transmission Weight', 'Transmission'), durch)
        if durch:
            setze_eingang(p, ('IOR',), 1.45)
        if str(art).lower() == 'softplastik':
            setze_eingang(p, ('Subsurface Weight', 'Subsurface'), 0.15)
        if str(art).lower() == 'leuchten' or leuchtkraft:
            setze_eingang(p, ('Emission Color', 'Emission'), lin)
            setze_eingang(p, ('Emission Strength',), float(leuchtkraft) if leuchtkraft else 4.0)
        return m

    def fcurves(self, objekt):
        """F-Kurven eines Objekts oder Datenblocks (in Blender 4 und 5 gleich), z. B. für eigene Kurven je Kanal."""
        return fcurves_von(objekt)

    def kurve(self, objekt, interpolation='BEZIER', easing='AUTO'):
        """Alle Keyframes eines Objekts (und seiner Daten) setzen: interpolation BEZIER, LINEAR, CONSTANT, SINE,
        QUAD, CUBIC, QUART, QUINT, EXPO, CIRC, BACK, BOUNCE, ELASTIC; easing AUTO, EASE_IN, EASE_OUT, EASE_IN_OUT."""
        anzahl = 0
        ziele = [objekt]
        if getattr(objekt, 'data', None) is not None:
            ziele.append(objekt.data)
        for z in ziele:
            for fc in fcurves_von(z):
                for kp in fc.keyframe_points:
                    kp.interpolation = interpolation
                    kp.easing = easing
                    anzahl += 1
        return anzahl

    def studio(self, farbe='#EFE6FA', boden=True, licht='weich', staerke=1.0):
        """Hintergrund und Licht wie im Fotostudio: Weltfarbe, optional eine Hohlkehle (Boden, der in die Wand
        übergeht) und drei Flächenlichter. licht: weich, hell, kontrast. Gibt die Objekte als dict zurück."""
        sc = bpy.context.scene
        welt = sc.world or bpy.data.worlds.new('Welt')
        sc.world = welt
        welt.use_nodes = True
        hg = welt.node_tree.nodes.get('Background')
        lin = hex_linear(farbe)
        if hg:
            hg.inputs[0].default_value = lin
            hg.inputs[1].default_value = 0.55 * float(staerke)
        # Kräftigere Farben als der Standard-Look (AgX entsättigt Pastell sonst sichtbar).
        try:
            sc.view_settings.look = 'AgX - Punchy'
        except Exception:
            pass
        teile = {'licht': []}
        if boden:
            me = bpy.data.meshes.new('Hohlkehle')
            bm = bmesh.new()
            # Profil: Boden nach vorn, Bogen, Wand nach oben; dann in X ausziehen. Der Boden bleibt bis 1 hinter
            # der Mitte flach: ein Motiv bei y=0 steht auf ebenem Boden und versinkt nicht im Bogen.
            punkte = [(0, -40, 0), (0, 1, 0)]
            for i in range(1, 12):
                w = (math.pi / 2) * i / 12
                punkte.append((0, 1 + 4 * math.sin(w), 4 - 4 * math.cos(w)))
            punkte.append((0, 5, 4))
            punkte.append((0, 5, 40))
            links = [bm.verts.new((-40, y, z)) for (_, y, z) in punkte]
            rechts = [bm.verts.new((40, y, z)) for (_, y, z) in punkte]
            for i in range(len(punkte) - 1):
                bm.faces.new((links[i], links[i + 1], rechts[i + 1], rechts[i]))
            bm.to_mesh(me)
            bm.free()
            for poly in me.polygons:
                poly.use_smooth = True
            ob = bpy.data.objects.new('Hohlkehle', me)
            sc.collection.objects.link(ob)
            ob.data.materials.append(self.material('Hohlkehle', farbe, 'matt'))
            ob[KULISSE] = True
            teile['boden'] = ob
        stufen = {'weich': (750, 300, 450, 6.0), 'hell': (1000, 450, 550, 8.0), 'kontrast': (1100, 60, 700, 3.0)}
        if not licht or str(licht).lower() == 'aus':
            return teile
        haupt, fuell, kante, groesse = stufen.get(str(licht).lower(), stufen['weich'])
        # Hauptlicht leicht warm, Kante leicht kühl: wirkt wie ein echtes Studio statt grau.
        for name, energie, ort, ton in (('Hauptlicht', haupt, (-4, -5, 6), (1.0, 0.95, 0.9)), ('Fülllicht', fuell, (5, -4, 3), (1.0, 1.0, 1.0)), ('Kantenlicht', kante, (0, 3.2, 7), (0.9, 0.94, 1.0))):
            ld = bpy.data.lights.new(name, 'AREA')
            ld.energy = energie * float(staerke)
            # Kantenlicht schmaler: es steht vor der Wand (y=5) und darf sie nicht schneiden.
            ld.size = min(groesse, 2.5) if name == 'Kantenlicht' else groesse
            ld.color = ton
            lo = bpy.data.objects.new(name, ld)
            sc.collection.objects.link(lo)
            lo.location = ort
            richtung = mathutils.Vector((0, 0, 0.8)) - mathutils.Vector(ort)
            lo.rotation_euler = richtung.to_track_quat('-Z', 'Y').to_euler()
            teile['licht'].append(lo)
            if name == 'Kantenlicht' and teile.get('boden') is not None:
                # Das Kantenlicht trifft nur das Motiv, nicht die Hohlkehle (sonst heller Fleck hinter dem Motiv).
                try:
                    ohne = bpy.data.collections.new('Ohne Kantenlicht')
                    ohne.objects.link(teile['boden'])
                    for eintrag in ohne.collection_objects:
                        eintrag.light_linking.link_state = 'EXCLUDE'
                    lo.light_linking.receiver_collection = ohne
                except Exception:
                    pass
        return teile

    # ── Bausteine für Produkt-Szenen (Handy, Licht, Kamera) ─────────────────────

    def handy(self, display=None, farbe='titan', ort=(0.0, 0.0, 1.6), hoehe=3.0, drehung=0.0, helligkeit=1.6, rand_oben=0.085, saeubern=True):
        """
        Hochwertiges Smartphone (Form wie ein aktuelles Pro-Modell): Titanrahmen, Glasfront, Dynamic Island,
        Kamera auf der Rückseite, Seitentasten. display = Bild-Karte (App-Screen) fürs Display; das Bild wird
        ohne Verzerren eingepasst (oben bündig, unter der Dynamic Island: rand_oben = freier Anteil oben, 0 wenn
        der Screen schon eine Statusleiste hat). saeubern: Fensterrand, Scrollleiste und runde Fensterecken eines
        Screenshots abschneiden. farbe: titan, schwarz, silber, blau, lila oder ein Hex-Wert.
        Gibt {'handy': Leerobjekt zum Bewegen, 'display': Display-Objekt} zurück. Animieren: teile['handy'].
        """
        sc = bpy.context.scene
        H = float(hoehe)
        B = H * 0.4816
        T = H * 0.0563
        R = B * 0.19
        rand = H * 0.016
        farben = {'titan': '#8E8A84', 'schwarz': '#2B2C30', 'silber': '#D8D8DC', 'blau': '#3E4E66', 'lila': '#6E5A8E'}
        ton = farben.get(farbe.lower(), farbe) if isinstance(farbe, str) else farbe
        leer = bpy.data.objects.new('Handy', None)
        sc.collection.objects.link(leer)
        leer.location = ort
        leer.rotation_euler = (0.0, 0.0, math.radians(float(drehung)))
        self._handys.append(leer)

        def teil(name, ob):
            ob.parent = leer
            return ob

        def mat_metall(name, hexwert, rau):
            m = self.material(name, hexwert, 'metall', rauheit=rau)
            setze_eingang(m.node_tree.nodes.get('Principled BSDF'), ('Coat Weight', 'Clearcoat'), 0.3)
            return m

        # Rahmen (Titan, leicht gebürstet) und Rückseite (mattes Farbglas)
        rahmen = teil('Rahmen', platte('Rahmen', B, H, T, R, fase=T * 0.42, segmente=8))
        rahmen.data.materials.append(mat_metall('Titan', ton, 0.32))
        rueck = teil('Rueckseite', platte('Rueckseite', B - rand * 0.6, H - rand * 0.6, T * 0.08, R - rand * 0.3, fase=T * 0.03, segmente=3))
        rueck.location = (0.0, T * 0.47, 0.0)
        rueck.data.materials.append(self.material('Rueckglas', ton, 'glanz', rauheit=0.45))
        # Front: schwarzes Glas über die ganze Fläche, darauf das Display
        front = teil('Front', platte('Front', B - rand * 0.5, H - rand * 0.5, T * 0.06, R - rand * 0.25, fase=T * 0.03, segmente=3))
        front.location = (0.0, -T * 0.48, 0.0)
        fm = self.material('Frontglas', '#050506', 'glanz', rauheit=0.04)
        front.data.materials.append(fm)
        db, dh = B - 2 * rand, H - 2 * rand
        disp = teil('Display', flaeche_uv('Display', db, dh, R - rand))
        disp.location = (0.0, -T * 0.52, 0.0)
        disp.data.materials.append(self._display_material(display, db / dh, helligkeit, rand_oben, saeubern))
        # Dynamic Island
        ib, ih = B * 0.29, B * 0.085
        insel = teil('Insel', platte('Insel', ib, ih, T * 0.02, ih / 2, fase=0.0, segmente=1))
        insel.location = (0.0, -T * 0.535, dh / 2 - ih * 1.45)
        insel.data.materials.append(self.material('Insel', '#000000', 'glanz', rauheit=0.1))
        # Kamera: Plateau mit drei Linsen oben links auf der Rückseite
        kb = B * 0.44
        plateau = teil('Kameraplateau', platte('Kameraplateau', kb, kb, T * 0.12, kb * 0.24, fase=T * 0.05, segmente=4))
        plateau.location = (B / 2 - kb / 2 - rand * 1.6, T * 0.56, H / 2 - kb / 2 - rand * 1.6)
        plateau.data.materials.append(self.material('Plateau', ton, 'glanz', rauheit=0.2))
        linse_mat = self.material('Linse', '#0B0C10', 'glanz', rauheit=0.03)
        ring_mat = mat_metall('Linsenring', ton, 0.22)
        lr = kb * 0.2
        for i, (dx, dz) in enumerate(((-0.22, 0.22), (-0.22, -0.22), (0.22, 0.0))):
            px, pz = plateau.location.x + dx * kb, plateau.location.z + dz * kb
            ring = teil('Linsenring%d' % i, zylinder('Linsenring%d' % i, lr, T * 0.2))
            ring.location = (px, T * 0.66, pz)
            ring.data.materials.append(ring_mat)
            glas = teil('Linse%d' % i, zylinder('Linse%d' % i, lr * 0.78, T * 0.06))
            glas.location = (px, T * 0.76, pz)
            glas.data.materials.append(linse_mat)
        # Seitentasten (links Lautstärke und Aktion, rechts Seitentaste)
        tasten = mat_metall('Tasten', ton, 0.28)
        for i, (sx, pz, lang) in enumerate(((-1, H * 0.27, H * 0.035), (-1, H * 0.17, H * 0.06), (-1, H * 0.07, H * 0.06), (1, H * 0.12, H * 0.1))):
            t = teil('Taste%d' % i, platte('Taste%d' % i, T * 0.16, lang, T * 0.32, T * 0.06, fase=0.0, segmente=1))
            t.location = (sx * (B / 2 + T * 0.03), 0.0, pz)
            t.data.materials.append(tasten)
        return {'handy': leer, 'display': disp}

    def _bereinigt(self, bild):
        """Screenshot ohne Fensterrand, Scrollleiste und runde Ecken (neues Bild), sonst das Bild selbst."""
        if bild.name in self._bereinigte:
            return self._bereinigte[bild.name]
        self._bereinigte[bild.name] = bild
        try:
            a = bild_array(bild)
            if bild.is_float:
                # 16-Bit-PNG und EXR liefern lineare Werte: für Erkennung und neues Bild in sRGB umrechnen.
                a = a.copy()
                a[:, :, :3] = linear_zu_srgb(a[:, :, :3])
            schnitt = rahmen_finden(a)
        except Exception:
            return bild
        if not schnitt:
            return bild
        import numpy as np
        oben, unten, links, rechts = schnitt
        teil = a[oben:a.shape[0] - unten, links:a.shape[1] - rechts]
        neu = bpy.data.images.new(bild.name + ' bereinigt', teil.shape[1], teil.shape[0], alpha=True)
        if not bild.is_float:
            neu.colorspace_settings.name = bild.colorspace_settings.name
        neu.pixels.foreach_set(np.ascontiguousarray(teil[::-1]).reshape(-1))
        self._erzeugte_bilder.append(neu)
        self._bereinigte[bild.name] = neu
        teile = []
        if oben or unten:
            teile.append('oben %d, unten %d px (Fensterrand, runde Ecken)' % (oben, unten))
        if rechts:
            teile.append('rechts %d px (Rand, Scrollleiste)' % rechts)
        if links:
            teile.append('links %d px' % links)
        self._hinweise.append('Screen „%s“ bereinigt: %s abgeschnitten. Mit saeubern=False bleibt er, wie er ist.' % (bild.name, ', '.join(teile)))
        return neu

    def _screen_groesse_pruefen(self, karte, bild, seitenverhaeltnis, rand_oben):
        """Hinweis, wenn der Screen im Video sichtbar hochgerechnet wird (zu wenige Pixel für das Display)."""
        sx, sy, _, _ = display_abbildung(bild.size[0] / bild.size[1], seitenverhaeltnis, rand_oben)
        # Bildpixel über die ganze Display-Höhe (sy = Anteil der Bildhöhe je Display-Höhe; schmale Bilder werden auf
        # die Breite eingepasst und unten beschnitten, zu breite mittig zugeschnitten).
        genutzt = bild.size[1] * sy
        # Das Display ist im Video meist etwa 70 % der Bildhöhe hoch; ab 85 % davon reicht es.
        ziel = 0.7 * bpy.context.scene.render.resolution_y
        if genutzt >= SCREEN_MIN_ANTEIL * ziel:
            return
        hinweis = (
            'Screen „%s“ ist nur %d × %d Pixel. Auf dem Handy im Video wird er etwa %s-fach vergrößert und wirkt '
            'unscharf. Nimm einen größeren Screen (canvas_als_bild oder ein Handy-Screenshot, mindestens %d Pixel '
            'hoch, gut sind etwa 1170 × 2532), sonst sag Thomas, dass ein größerer Screen fehlt.'
            % (karte, bild.size[0], bild.size[1], ('%.1f' % (ziel / genutzt)).replace('.', ','), int(round(SCREEN_MIN_ANTEIL * ziel))))
        if hinweis not in self._hinweise:
            self._hinweise.append(hinweis)

    def _display_material(self, karte, seitenverhaeltnis, helligkeit, rand_oben=0.0, saeubern=True):
        """
        Display: leuchtendes Bild unter Glas (spiegelt Licht). Das Bild füllt die Fläche unter dem freien Rand oben
        ohne Verzerren (zu breit: mittig zugeschnitten, zu hoch: oben bündig); der Rand oben zeigt die oberste
        Bildzeile (wie eine Statusleiste in der Farbe der App).
        """
        m = bpy.data.materials.new('Display')
        m.use_nodes = True
        nt = m.node_tree
        p = nt.nodes.get('Principled BSDF')
        p.inputs['Base Color'].default_value = (0.0, 0.0, 0.0, 1.0)
        p.inputs['Roughness'].default_value = 0.05
        setze_eingang(p, ('Coat Weight', 'Clearcoat'), 1.0)
        setze_eingang(p, ('Coat Roughness', 'Clearcoat Roughness'), 0.02)
        setze_eingang(p, ('Emission Strength',), float(helligkeit))
        if karte is None:
            setze_eingang(p, ('Emission Color', 'Emission'), hex_linear('#0E1424'))
            return m
        bild = self.bild(karte)
        if 0 in tuple(bild.size):
            raise ValueError('Das Bild „%s“ hat keine Pixel (Datei leer oder kaputt). Nimm einen anderen Screen.' % karte)
        if saeubern:
            bild = self._bereinigt(bild)
        self._screen_groesse_pruefen(karte, bild, seitenverhaeltnis, rand_oben)
        tex = nt.nodes.new('ShaderNodeTexImage')
        tex.image = bild
        tex.interpolation = 'Cubic'
        # Außerhalb des Bildes (Rand oben) die Farbe der App statt gestreckter Randpixel (Ecken, Scrollleisten).
        tex.extension = 'CLIP'
        uv = nt.nodes.new('ShaderNodeUVMap')
        abb = nt.nodes.new('ShaderNodeMapping')
        sx, sy, lx, ly = display_abbildung(bild.size[0] / bild.size[1], seitenverhaeltnis, rand_oben)
        abb.inputs['Scale'].default_value = (sx, sy, 1.0)
        abb.inputs['Location'].default_value = (lx, ly, 0.0)
        nt.links.new(uv.outputs['UV'], abb.inputs['Vector'])
        nt.links.new(abb.outputs['Vector'], tex.inputs['Vector'])
        misch = nt.nodes.new('ShaderNodeMixRGB')
        misch.blend_type = 'MIX'
        misch.inputs['Color1'].default_value = bildfarbe_oben(bild)
        nt.links.new(tex.outputs['Alpha'], misch.inputs['Fac'])
        nt.links.new(tex.outputs['Color'], misch.inputs['Color2'])
        ausgang = p.inputs.get('Emission Color') or p.inputs.get('Emission')
        nt.links.new(misch.outputs['Color'], ausgang)
        return m

    def produktlicht(self, hintergrund='#040508', akzent='#0A84FF', staerke=1.0, boden=True, schein=True):
        """
        Licht wie bei Produktfotos: fast schwarze Hohlkehle, gebündelte Softbox von oben vorn, zwei schmale
        Kantenlichter (links in der Akzentfarbe) für Konturen und Glanz auf Glas und Metall, dazu ein weicher
        Schein in der Akzentfarbe hinter dem Motiv. Das Motiv steht am besten bei x=0, y=0, Höhe 1 bis 2.5.
        Gibt die Lichter als dict zurück. Spiegelungen in EEVEE sind eingeschaltet.
        """
        sc = bpy.context.scene
        teile = self.studio(farbe=hintergrund, boden=boden, licht='aus', staerke=0.15 * float(staerke))
        # Welt etwas heller als die Kulisse: Metall und Glas brauchen etwas, das sie spiegeln.
        welt = sc.world.node_tree.nodes.get('Background') if sc.world and sc.world.node_tree else None
        if welt:
            welt.inputs[0].default_value = hex_linear('#2A2F3A')
            welt.inputs[1].default_value = 0.5 * float(staerke)
        if teile.get('boden') is not None:
            # Boden dunkel und leicht glänzend: das Motiv spiegelt sich schwach, der Boden selbst bleibt im Dunkeln.
            mat = teile['boden'].data.materials[0]
            pb = mat.node_tree.nodes.get('Principled BSDF')
            pb.inputs['Roughness'].default_value = 0.38
        st = float(staerke)
        mitte = mathutils.Vector((0.0, 0.0, 1.7))

        def licht(name, energie, ort, groesse, farbe, ziel=mitte, form='RECTANGLE', laenge=None, buendel=None):
            ld = bpy.data.lights.new(name, 'AREA')
            ld.energy = energie * st
            ld.shape = form
            ld.size = groesse
            if laenge is not None:
                ld.size_y = laenge
            if buendel is not None and hasattr(ld, 'spread'):
                ld.spread = math.radians(buendel)
            ld.color = hex_linear(farbe)[:3]
            lo = bpy.data.objects.new(name, ld)
            sc.collection.objects.link(lo)
            lo.location = ort
            richtung = mathutils.Vector(ziel) - mathutils.Vector(ort)
            lo.rotation_euler = richtung.to_track_quat('-Z', 'Y').to_euler()
            return lo

        teile['softbox'] = licht('Softbox', 900, (0.6, -5.0, 6.2), 4.0, '#FFFFFF', buendel=55)
        teile['kante_links'] = licht('Kante links', 2600, (-2.8, 0.9, 2.6), 0.3, akzent, laenge=5.0, buendel=35)
        teile['kante_rechts'] = licht('Kante rechts', 1900, (2.8, 0.9, 2.4), 0.3, '#FFFFFF', laenge=5.0, buendel=35)
        # Softbox und Kantenlichter treffen nur das Motiv, nicht die Hohlkehle: sonst helle Flecken auf dem Boden
        # und ein grauer Schleier auf der Wand. Die Kulisse bleibt schwarz, nur der Schein färbt sie.
        if teile.get('boden') is not None:
            try:
                ohne = bpy.data.collections.new('Ohne Kantenlicht')
                ohne.objects.link(teile['boden'])
                for eintrag in ohne.collection_objects:
                    eintrag.light_linking.link_state = 'EXCLUDE'
                for k in ('softbox', 'kante_links', 'kante_rechts'):
                    teile[k].light_linking.receiver_collection = ohne
            except Exception:
                pass
        if schein:
            teile['schein'] = licht('Schein', 2600, (0.0, 0.8, 1.6), 1.2, akzent, ziel=(0.0, 4.0, 2.4), form='DISK')
        try:
            sc.eevee.use_raytracing = True
        except Exception:
            pass
        try:
            sc.view_settings.look = 'AgX - Punchy'
        except Exception:
            pass
        return teile

    def _motiv_ecken(self, ziel):
        """Eckpunkte (Welt) des Motivs: Objekt samt Kindern, sonst alle Handys aus baxos.handy. Leer, wenn unbekannt."""
        wurzeln = [ziel] if isinstance(ziel, bpy.types.Object) else list(self._handys)
        in_szene = bpy.context.scene.objects
        punkte = []
        for w in wurzeln:
            try:
                objekte = [w] + list(w.children_recursive)
            except ReferenceError:
                continue
            for ob in objekte:
                if ob.type in ('MESH', 'CURVE', 'FONT', 'SURFACE', 'META') and not ob.hide_render and ob.name in in_szene:
                    punkte += [ob.matrix_world @ mathutils.Vector(e) for e in ob.bound_box]
        return punkte

    def kamerafahrt(self, ziel=None, art='orbit', von=None, bis=None, abstand=None, hoehe=None, winkel=(-28.0, 22.0), brennweite=None, unschaerfe=True, fuellen=0.75):
        """
        Fertige Kamerafahrt mit weichem Anfahren und Auslaufen. ziel: Punkt oder Objekt, auf das die Kamera schaut
        (Standard (0, 0, 1.6)). art: orbit (fährt im Bogen um das Ziel, winkel von/bis in Grad), heran (fährt näher,
        leichter Bogen), auftauchen (kommt von unten hoch und dreht ein), schwenk (fährt seitlich vorbei).
        von/bis: Bildnummern (Standard: ganze Szene). hoehe 0.6, brennweite 55, wenn nicht angegeben. Ohne abstand
        rückt die Kamera so nah, dass das Motiv (Objekt als ziel, sonst die Handys aus baxos.handy) höchstens fuellen
        der Bildhöhe (Standard 0.75, meist etwa 70 %) und 90 % der Breite füllt; ohne bekanntes Motiv ist der Abstand 8.
        Mehrere Fahrten: mehrmals aufrufen, zeitlich nacheinander. Jede weitere beginnt dort, wo die vorige endete
        (Pause dazwischen: die Kamera steht), und bewegt von dort weiter: orbit dreht um (bis - von) Grad, heran
        fährt ein Drittel näher, schwenk fährt weiter zur Seite; abstand, hoehe, brennweite und ein neuer Punkt
        als ziel gelten nur, wenn angegeben. auftauchen geht nur als erste Fahrt. Gibt die Kamera zurück.
        """
        sc = bpy.context.scene
        a = int(von) if von is not None else sc.frame_start
        b = int(bis) if bis is not None else sc.frame_end
        if a > b:
            raise ValueError('Kamerafahrt: von (%d) liegt nach bis (%d).' % (a, b))
        art = str(art).lower()
        if art not in ('orbit', 'heran', 'auftauchen', 'schwenk'):
            raise ValueError('Unbekannte Kamerafahrt „%s“. Erlaubt: orbit, heran, auftauchen, schwenk.' % art)
        ist_objekt = isinstance(ziel, bpy.types.Object)
        if ist_objekt:
            # Neu angelegte Objekte haben ihre Weltlage erst nach einem Update.
            bpy.context.view_layer.update()
            punkt = ziel.matrix_world.translation.copy()
        elif ziel is not None:
            punkt = mathutils.Vector(ziel)
        else:
            punkt = None
        w0, w1 = (math.radians(float(winkel[0])), math.radians(float(winkel[1])))
        rig = getattr(self, '_kamera_rig', None)
        stand = getattr(self, '_kamera_stand', None)
        if rig is None:
            punkt = punkt if punkt is not None else mathutils.Vector((0.0, 0.0, 1.6))
            dreh = bpy.data.objects.new('Kameradrehpunkt', None)
            sc.collection.objects.link(dreh)
            dreh.location = punkt
            fokus = bpy.data.objects.new('Kamerafokus', None)
            sc.collection.objects.link(fokus)
            fokus.location = punkt
            if ist_objekt:
                fokus.parent = ziel
                fokus.location = (0.0, 0.0, 0.0)
            kd = bpy.data.cameras.new('Kamera')
            kd.lens = float(brennweite if brennweite is not None else 55)
            kd.sensor_width = 36
            if unschaerfe:
                kd.dof.use_dof = True
                kd.dof.focus_object = fokus
                kd.dof.aperture_fstop = 2.8
            cam = bpy.data.objects.new('Kamera', kd)
            sc.collection.objects.link(cam)
            cam.parent = dreh
            tt = cam.constraints.new('TRACK_TO')
            tt.target = fokus
            tt.track_axis = 'TRACK_NEGATIVE_Z'
            tt.up_axis = 'UP_Y'
            self._kamera_rig = (dreh, cam, fokus)
            h = float(hoehe if hoehe is not None else 0.6)
            auto = None
            if abstand is None:
                auto = self._auto_abstand(sc, ziel, kd.lens, fuellen, punkt, (w0, (w0 + w1) / 2, w1) if art == 'orbit' else (w0, w1), h, a, b)
                if auto is None:
                    self._hinweise.append('Kamerafahrt: Motiv nicht gefunden, Abstand 8. Für den automatischen Abstand baxos.handy vor kamerafahrt aufrufen oder das Motiv als ziel (Objekt) übergeben.')
            dist = float(abstand) if abstand is not None else (auto if auto is not None else 8.0)
            if art == 'orbit':
                start, ende = (w0, dist, h, 0.0), (w1, dist, h, 0.0)
            elif art == 'heran':
                start, ende = (w0 * 0.4, dist * 1.45, h * 1.4, 0.0), (w1 * 0.4, dist, h, 0.0)
            elif art == 'auftauchen':
                # Von unten, aber nicht unter den Boden (z = 0): die Kamera hängt am Drehpunkt in Zielhöhe.
                start, ende = (w0, dist * 0.95, max(-1.2, 0.25 - punkt.z), 0.0), (w1 * 0.3, dist, h, 0.0)
            else:
                start, ende = (0.0, dist, h, -dist * 0.32), (0.0, dist, h, dist * 0.32)
        else:
            dreh, cam, fokus = rig
            if a < stand['bis']:
                raise ValueError('Kamerafahrten nacheinander angeben: diese beginnt bei Bild %d, die vorige endet erst bei Bild %d.' % (a, stand['bis']))
            if art == 'auftauchen':
                raise ValueError('auftauchen geht nur als erste Kamerafahrt; danach orbit, heran oder schwenk.')
            if ist_objekt and fokus.parent is not ziel:
                raise ValueError('Ein Objekt als ziel geht nur bei der ersten Kamerafahrt (oder dasselbe Objekt wie dort).')
            if punkt is not None and not ist_objekt and fokus.parent is not None:
                raise ValueError('Die erste Kamerafahrt folgt einem Objekt; weitere Fahrten behalten dieses Ziel (ziel weglassen).')
            start = (stand['w'], stand['dist'], stand['h'], stand['x'])
            w, dist, h, x = start
            if art == 'orbit':
                ende = (w + (w1 - w0), dist, h, x)
            elif art == 'heran':
                # Ohne abstand nicht näher als bis etwa 90 % Bildhöhe, sonst wird das Motiv abgeschnitten.
                ende = (w + (w1 - w0) * 0.4, max(dist / 1.45, stand.get('nah_min') or 0.0), h / 1.4, x)
            else:
                ende = (w, dist, h, x + dist * 0.64)
            ende = (ende[0], float(abstand) if abstand is not None else ende[1], float(hoehe) if hoehe is not None else ende[2], ende[3])
            if art == 'heran' and dist > 0:
                # Näher heran heißt auch: ein seitlicher Versatz (nach einem Schwenk) schrumpft mit.
                ende = (ende[0], ende[1], ende[2], x * ende[1] / dist)
            # Neuer Punkt als Ziel: Drehpunkt und Schärfe wandern in diesem Abschnitt mit.
            if punkt is not None and not ist_objekt and (punkt - stand['punkt']).length > 1e-6:
                for f, wo in ((a, stand['punkt']), (b, punkt)):
                    for ob in (dreh, fokus):
                        ob.location = wo
                        ob.keyframe_insert('location', frame=f)
            # Neue Brennweite: von der bisherigen zur neuen in diesem Abschnitt.
            if brennweite is not None and abs(float(brennweite) - stand['lens']) > 1e-6:
                for f, wert in ((a, stand['lens']), (b, float(brennweite))):
                    cam.data.lens = wert
                    cam.data.keyframe_insert('lens', frame=f)
        sc.camera = cam

        def setze(frame, werte):
            w, dist, h, x = werte
            dreh.rotation_euler = (0.0, 0.0, w)
            dreh.keyframe_insert('rotation_euler', index=2, frame=frame)
            cam.location = (x, -dist, h)
            cam.keyframe_insert('location', frame=frame)

        # Erste Fahrt: Start und Ende; weitere: Start mit dem bisherigen Stand (die Kamera steht bis dahin).
        setze(a, start)
        setze(b, ende)
        alt = stand['punkt'] if stand else None
        if stand:
            nah_min = stand.get('nah_min')
        else:
            nah_min = auto * float(fuellen) / 0.9 if abstand is None and auto is not None else None
        self._kamera_stand = {
            'nah_min': nah_min,
            'bis': b, 'w': ende[0], 'dist': ende[1], 'h': ende[2], 'x': ende[3], 'lens': float(cam.data.lens),
            'punkt': (punkt if punkt is not None and not ist_objekt else (alt if alt is not None else punkt)).copy(),
        }
        self.kurve(dreh, 'BEZIER', 'EASE_IN_OUT')
        self.kurve(cam, 'BEZIER', 'EASE_IN_OUT')
        self.kurve(fokus, 'BEZIER', 'EASE_IN_OUT')
        return cam

    def _auto_abstand(self, sc, ziel, brennweite, fuellen, punkt, winkel, h, von, bis):
        """
        Abstand, bei dem das Motiv aus Sicht der Kamera fuellen der Bildhöhe und höchstens 90 % der Breite einnimmt.
        Gemessen in drei Bildern im letzten Drittel der Fahrt: dann ist ein Motiv, das wächst, einfliegt oder
        auftaucht, angekommen. Geprüft an Anfang, Mitte und Ende des Bogens (winkel), mit allen Eckpunkten (auch
        Tiefe) in ihrer echten Lage. None, wenn kein Motiv bekannt ist.
        """
        f = min(0.95, max(0.2, float(fuellen)))
        rx, ry = sc.render.resolution_x, sc.render.resolution_y
        # Die Sensorbreite (36) gilt für die längere Bildseite.
        halb_v = (18.0 if ry >= rx else 18.0 * ry / rx) / brennweite * f
        halb_h = (18.0 if rx >= ry else 18.0 * rx / ry) / brennweite * min(0.9, f * 1.3)
        oben = mathutils.Vector((0.0, 0.0, 1.0))

        def passt(ecken, d):
            for w in winkel:
                rot = mathutils.Matrix.Rotation(w, 3, 'Z')
                kam = punkt + rot @ mathutils.Vector((0.0, -d, h))
                vor = (punkt - kam).normalized()
                rechts = vor.cross(oben).normalized()
                hoch = rechts.cross(vor)
                for p in ecken:
                    r = p - kam
                    tief = r.dot(vor)
                    if tief <= 0.05 or abs(r.dot(hoch)) / tief > halb_v or abs(r.dot(rechts)) / tief > halb_h:
                        return False
            return True

        def noetig(ecken):
            nah, fern = 0.3, 300.0
            if not passt(ecken, fern):
                return None
            for _ in range(30):
                mitte = (nah + fern) / 2
                if passt(ecken, mitte):
                    fern = mitte
                else:
                    nah = mitte
            return fern

        jetzt = sc.frame_current
        bester = None
        try:
            for k in (4, 5, 6):
                sc.frame_set(int(round(von + (bis - von) * k / 6.0)))
                ecken = self._motiv_ecken(ziel)
                if not ecken:
                    continue
                d = noetig(ecken)
                if d is not None:
                    bester = d if bester is None else max(bester, d)
        finally:
            sc.frame_set(jetzt)
        return round(bester, 3) if bester is not None else None

    def kulisse(self, *objekte):
        """Hintergrund, Wand oder Boden markieren: im Render sichtbar, in der 3D-Ansicht im Board und im .glb nicht."""
        for o in objekte:
            if isinstance(o, bpy.types.Object):
                o[KULISSE] = True
        return len(objekte)


# ── Prüfung der fertigen Szene ───────────────────────────────────────────────

def alle_ids():
    for name in dir(bpy.data):
        if name.startswith('_'):
            continue
        try:
            sammlung = getattr(bpy.data, name)
        except Exception:
            continue
        if isinstance(sammlung, bpy.types.bpy_prop_collection):
            for item in sammlung:
                if isinstance(item, bpy.types.ID):
                    yield item


def knotenbaeume():
    baeume = []
    for x in list(bpy.data.materials) + list(bpy.data.worlds) + list(bpy.data.lights) + list(bpy.data.textures) + list(bpy.data.linestyles):
        if getattr(x, 'node_tree', None):
            baeume.append(x.node_tree)
    baeume.extend(bpy.data.node_groups)
    for sc in bpy.data.scenes:
        for attr in ('node_tree', 'compositing_node_group'):
            t = getattr(sc, attr, None)
            if t and t not in baeume:
                baeume.append(t)
    return baeume


def nachpruefen(erlaubt, pfade=True):
    """Fehler, wenn die Szene etwas enthält, das Dateien liest oder Code ausführt. pfade=False: Bilder und
    Schriften nicht gegen die Freigabe prüfen (in der gespeicherten Szene sind sie eingepackt)."""
    fehler = []
    for t in list(bpy.data.texts):
        bpy.data.texts.remove(t)
    if len(bpy.data.libraries):
        fehler.append('Die Szene verknüpft andere .blend-Dateien. Das ist nicht erlaubt.')
    for im in (bpy.data.images if pfade else []):
        if im.source in ('GENERATED', 'VIEWER') or im.type in ('RENDER_RESULT', 'COMPOSITING'):
            continue
        if not im.filepath or norm(bpy.path.abspath(im.filepath)) not in erlaubt:
            fehler.append('Das Bild „%s“ kommt nicht aus dem Board. Bilder nur mit baxos.bild(karte).' % im.name)
    for f in (bpy.data.fonts if pfade else []):
        if f.filepath and f.filepath != '<builtin>' and norm(bpy.path.abspath(f.filepath)) not in erlaubt:
            fehler.append('Die Schrift „%s“ ist nicht erlaubt. Schriften nur mit baxos.schrift().' % f.name)
    for sammlung, was in ((bpy.data.sounds, 'Töne'), (bpy.data.movieclips, 'Filmclips'), (bpy.data.cache_files, 'Cache-Dateien')):
        if len(sammlung):
            fehler.append('%s sind in Szenen nicht erlaubt.' % was)
    for v in bpy.data.volumes:
        if v.filepath:
            fehler.append('Volumen aus Dateien sind nicht erlaubt.')
    for baum in knotenbaeume():
        for k in baum.nodes:
            idn = getattr(k, 'bl_idname', '')
            if k.type == 'SCRIPT' or any(idn.startswith(x) for x in schutz.GESPERRTE_KNOTEN_ANFANG):
                fehler.append('Der Knoten „%s“ (%s) ist nicht erlaubt.' % (k.name, idn))
    for item in alle_ids():
        ad = getattr(item, 'animation_data', None)
        if not ad:
            continue
        for d in ad.drivers:
            if d.driver.type == 'SCRIPTED' and not d.driver.is_simple_expression:
                fehler.append('Treiber mit Python-Ausdruck an „%s“ sind nicht erlaubt.' % item.name)
    return fehler


def szene_info(sc):
    r = sc.render
    objekte = {}
    for ob in sc.objects:
        objekte[ob.type] = objekte.get(ob.type, 0) + 1
    kamera = sc.camera
    bilder = sc.frame_end - sc.frame_start + 1
    info = {
        'version': bpy.app.version_string,
        'engine': engine_name(r.engine) or r.engine,
        'breite': r.resolution_x,
        'hoehe': r.resolution_y,
        'fps': r.fps,
        'von': sc.frame_start,
        'bis': sc.frame_end,
        'bilder': bilder,
        'sekunden': round(bilder / float(r.fps), 2),
        'kamera': kamera.name if kamera else None,
        'brennweite': round(kamera.data.lens, 1) if kamera and kamera.type == 'CAMERA' else None,
        'objekte': objekte,
        'materialien': len(bpy.data.materials),
        'bewegungsunschaerfe': bool(r.use_motion_blur),
        'transparent': bool(r.film_transparent),
    }
    if r.engine == 'CYCLES':
        info['samples'] = sc.cycles.samples
    elif hasattr(sc, 'eevee'):
        info['samples'] = sc.eevee.taa_render_samples
    return info


def warnungen_fuer(sc):
    w = []
    lichter = [o for o in sc.objects if o.type == 'LIGHT']
    welt_hell = False
    if sc.world and sc.world.use_nodes:
        hg = sc.world.node_tree.nodes.get('Background')
        if hg:
            c = hg.inputs[0].default_value
            welt_hell = (c[0] + c[1] + c[2]) * hg.inputs[1].default_value > 0.3
    if not lichter and not welt_hell:
        w.append('Kein Licht und eine dunkle Welt: das Bild wird fast schwarz. Licht setzen oder baxos.studio() nutzen.')
    if sc.render.film_transparent:
        w.append('Transparenter Hintergrund: im Clip (MP4) wird er schwarz. Für Überlagerungen lieber eine Hintergrundfarbe setzen.')
    if not any(fcurves_von(o) for o in sc.objects):
        w.append('Nichts ist animiert: der Clip zeigt ein stehendes Bild. Kamera oder Objekte mit Keyframes bewegen.')
    return w


def grenzen_pruefen(sc):
    fehler = []
    r = sc.render
    if r.fps not in FPS_ERLAUBT or abs(r.fps_base - 1) > 1e-6:
        fehler.append('Bildrate %s ist nicht erlaubt. Erlaubt: %s (fps_base 1).' % (r.fps, ', '.join(str(x) for x in FPS_ERLAUBT)))
    bilder = sc.frame_end - sc.frame_start + 1
    if sc.frame_start < 0 or bilder < 1:
        fehler.append('Der Bildbereich ist leer (frame_start %d bis frame_end %d).' % (sc.frame_start, sc.frame_end))
    elif bilder > MAX_SEKUNDEN * r.fps:
        fehler.append('Der Clip ist länger als %d Sekunden.' % MAX_SEKUNDEN)
    if not sc.camera:
        fehler.append('Die Szene hat keine Kamera. Setze bpy.context.scene.camera auf ein Kamera-Objekt.')
    if not engine_name(r.engine):
        fehler.append('Render-Engine „%s“ ist nicht erlaubt. Nutze baxos.engine("EEVEE") oder baxos.engine("CYCLES").' % r.engine)
    if r.engine == 'CYCLES':
        sc.cycles.samples = max(1, min(int(sc.cycles.samples), CYCLES_MAX_SAMPLES))
    elif hasattr(sc, 'eevee'):
        sc.eevee.taa_render_samples = max(1, min(int(sc.eevee.taa_render_samples), EEVEE_MAX_SAMPLES))
    return fehler


def skriptfehler(exc_info):
    """Traceback auf die Zeilen des Skripts kürzen."""
    art, wert, tb = exc_info
    zeilen = []
    for rahmen in traceback.extract_tb(tb):
        if rahmen.filename == 'szene.py':
            zeilen.append('Zeile %d: %s' % (rahmen.lineno, (rahmen.line or '').strip()[:160]))
    text = '%s: %s' % (art.__name__, str(wert)[:600])
    return (zeilen[-3:] if zeilen else []) + [text]


def rendere_bild(sc, ziel, bild, skala=100):
    sc.frame_set(int(bild))
    sc.render.resolution_percentage = int(skala)
    sc.render.filepath = ziel
    sc.render.use_file_extension = False
    t = time.time()
    bpy.ops.render.render(write_still=True)
    return time.time() - t


# ── Arten ────────────────────────────────────────────────────────────────────

def art_szene():
    sc = grundszene()
    quelle = open(auftrag['skript'], encoding='utf-8').read()
    befunde = schutz.pruefe(quelle)
    if befunde:
        ergebnis['fehler'] = ['Schutzprüfung: ' + b for b in befunde]
        return
    helfer = Helfer(auftrag)
    umgebung = {
        '__builtins__': schutz.sichere_builtins(),
        '__name__': 'szene',
        'bpy': bpy,
        'bmesh': bmesh,
        'mathutils': mathutils,
        'Vector': mathutils.Vector,
        'Matrix': mathutils.Matrix,
        'Euler': mathutils.Euler,
        'Quaternion': mathutils.Quaternion,
        'Color': mathutils.Color,
        'math': math,
        'random': random,
        'baxos': helfer,
    }
    try:
        exec(compile(quelle, 'szene.py', 'exec'), umgebung)
    except Exception:
        ergebnis['fehler'] = ['Das Skript ist mit einem Fehler abgebrochen:'] + skriptfehler(sys.exc_info())
        return
    sc = bpy.context.scene
    erlaubt = {norm(p) for p in list(helfer._bilder.values()) + list(helfer._schriften.values())}
    fehler = nachpruefen(erlaubt) + grenzen_pruefen(sc)
    if fehler:
        ergebnis['fehler'] = fehler
        return
    if engine_name(sc.render.engine) == 'CYCLES':
        gpu = cycles_gpu(sc)
        ergebnis['info']['gpu'] = gpu or 'keine (CPU)'
    ausgabe_setzen(sc)
    # Bereinigte Screens sind erzeugte Bilder: einpacken, sonst fehlen sie beim Öffnen für Probe und Render.
    for im in helfer._erzeugte_bilder:
        if im.users:
            im.pack()
    bpy.ops.file.pack_all()
    bpy.ops.wm.save_as_mainfile(filepath=auftrag['blend'], compress=True)
    ergebnis['info'].update(szene_info(sc))
    ergebnis['warnungen'] = warnungen_fuer(sc) + list(helfer._hinweise)
    bild = auftrag.get('vorschau')
    if not isinstance(bild, int) or bild < sc.frame_start or bild > sc.frame_end:
        bild = (sc.frame_start + sc.frame_end) // 2
    ziel = os.path.join(auftrag['ordner'], 'vorschau.png')
    dauer = rendere_bild(sc, ziel, bild, int(round(float(auftrag.get('skala', 0.4)) * 100)))
    ergebnis['bilder'] = [ziel]
    ergebnis['info']['vorschau_bild'] = bild
    ergebnis['info']['vorschau_sekunden'] = round(dauer, 1)
    ergebnis['ok'] = True
    # Schon jetzt festhalten: hängt der Export danach (Zeitlimit), gilt die gebaute Szene trotzdem.
    schreibe_ergebnis()
    # Ansicht fürs Board (Reiter 3D): nach dem Speichern, damit die Umwandlung die .blend nicht verändert.
    ziel_glb = auftrag.get('glb')
    if ziel_glb:
        try:
            ergebnis['warnungen'] += glb_schreiben(sc, ziel_glb)
            ergebnis['modell'] = ziel_glb
        except Exception as e:
            ergebnis['warnungen'].append('Die 3D-Ansicht fürs Board ließ sich nicht erzeugen: %s' % str(e)[:200])


def oeffnen():
    bpy.ops.wm.open_mainfile(filepath=auftrag['blend'], load_ui=False, use_scripts=False)
    sc = bpy.context.scene
    # Bilder und Schriften sind in der .blend eingepackt (pack_all), ihre Pfade spielen hier keine Rolle mehr.
    fehler = nachpruefen(set(), pfade=False)
    if fehler:
        raise RuntimeError(' '.join(fehler))
    ausgabe_setzen(sc)
    if engine_name(sc.render.engine) == 'CYCLES':
        cycles_gpu(sc)
    return sc


def kachel(pfade, ziel, spalten=4, breite=360):
    """Bilder (gleich groß) nebeneinander in ein Bild legen, zeilenweise von links oben."""
    import numpy as np

    bilder = []
    for p in pfade:
        im = bpy.data.images.load(p)
        w, h = im.size
        hoehe = max(1, int(round(breite * h / float(w))))
        im.scale(breite, hoehe)
        px = np.empty(breite * hoehe * 4, dtype=np.float32)
        im.pixels.foreach_get(px)
        bilder.append(px.reshape(hoehe, breite, 4))
        bpy.data.images.remove(im)
    if not bilder:
        return
    h = bilder[0].shape[0]
    sp = min(spalten, len(bilder))
    zeilen = int(math.ceil(len(bilder) / float(sp)))
    rand = 6
    W = sp * breite + (sp + 1) * rand
    H = zeilen * h + (zeilen + 1) * rand
    leinwand = np.ones((H, W, 4), dtype=np.float32)
    leinwand[:, :, :3] = 0.12
    for i, b in enumerate(bilder):
        z, s = divmod(i, sp)
        # Blender-Pixel liegen von unten nach oben: Zeile 0 der Kachel ist oben.
        y0 = H - rand - (z + 1) * h - z * rand
        x0 = rand + s * (breite + rand)
        leinwand[y0:y0 + h, x0:x0 + breite, :] = b[:h, :breite, :]
    out = bpy.data.images.new('kachel', W, H, alpha=False)
    out.pixels.foreach_set(leinwand.ravel())
    out.filepath_raw = ziel
    out.file_format = 'PNG'
    out.save()


def art_probe():
    sc = oeffnen()
    wunsch = [int(x) for x in (auftrag.get('frames') or [])][:MAX_PROBE]
    if not wunsch:
        n = 4
        wunsch = [int(round(sc.frame_start + (sc.frame_end - sc.frame_start) * i / float(n - 1))) for i in range(n)]
    bilder = [min(sc.frame_end, max(sc.frame_start, b)) for b in wunsch]
    skala = int(round(float(auftrag.get('skala', 0.5)) * 100))
    pfade = []
    zeiten = []
    budget = float(auftrag.get('zeit_s') or 0)
    start = time.time()
    for i, b in enumerate(bilder):
        if budget and zeiten and (time.time() - start) + max(zeiten) * 1.2 > budget:
            # Lieber weniger Bilder als gar keine: das nächste würde das Zeitlimit reißen.
            ergebnis['warnungen'].append('Probe nach %d von %d Bildern beendet (Zeitlimit). Für mehr Bilder: weniger auf einmal oder skala 0.5.' % (len(pfade), len(bilder)))
            break
        ziel = os.path.join(auftrag['ordner'], 'probe_%02d_%04d.png' % (i + 1, b))
        zeiten.append(rendere_bild(sc, ziel, b, skala))
        pfade.append(ziel)
    k = os.path.join(auftrag['ordner'], 'kachel.png')
    kachel(pfade, k)
    ergebnis['bilder'] = [k] + pfade
    ergebnis['info'].update(szene_info(sc))
    ergebnis['info']['probe_bilder'] = bilder[:len(pfade)]
    ergebnis['info']['sekunden_je_bild'] = [round(z, 2) for z in zeiten]
    # Erstes Bild enthält das Übersetzen der Shader: für die Schätzung nur die übrigen. Die Zeit wächst in der
    # Praxis eher mit der Kantenlänge als mit der Fläche (fester Anteil je Bild), darum linear hochgerechnet.
    rest = zeiten[1:] or zeiten
    je_bild = sorted(rest)[len(rest) // 2] / max(0.1, skala / 100.0)
    ergebnis['info']['schaetzung_sekunden_voll'] = round(je_bild * szene_info(sc)['bilder'])
    ergebnis['ok'] = True


def art_render():
    sc = oeffnen()
    von = int(auftrag.get('von') or sc.frame_start)
    bis = int(auftrag.get('bis') or sc.frame_end)
    von = max(sc.frame_start, von)
    bis = min(sc.frame_end, bis)
    ordner = os.path.join(auftrag['ordner'], 'bilder')
    os.makedirs(ordner, exist_ok=True)
    gesamt = bis - von + 1
    start = time.time()
    for i, b in enumerate(range(von, bis + 1)):
        rendere_bild(sc, os.path.join(ordner, '%05d.png' % (i + 1)), b, 100)
        print('BAXOS_FORTSCHRITT %d %d %.1f' % (i + 1, gesamt, time.time() - start), flush=True)
    ergebnis['info'].update(szene_info(sc))
    ergebnis['info']['gerendert'] = gesamt
    ergebnis['info']['renderzeit'] = round(time.time() - start, 1)
    ergebnis['ordner_bilder'] = ordner
    ergebnis['ok'] = True


def texte_als_netz(sc):
    """
    Texte und Kurven als Netze (im Speicher, nach dem Speichern der .blend): glTF kennt nur Netze. Material,
    Lage, Eltern und Animation bleiben. Gibt die Namen zurück, die sich nicht umwandeln ließen.
    """
    tiefe = bpy.context.evaluated_depsgraph_get()
    offen = []
    for o in [x for x in sc.objects if x.type in ('FONT', 'CURVE')]:
        try:
            netz = bpy.data.meshes.new_from_object(o.evaluated_get(tiefe), preserve_all_data_layers=True, depsgraph=tiefe)
        except Exception:
            offen.append(o.name)
            continue
        if not netz.polygons:
            # Reine Linien ohne Fläche (Kamerapfade): im Board nicht sichtbar, also weglassen.
            bpy.data.meshes.remove(netz)
            continue
        neu = bpy.data.objects.new(o.name + ' (Netz)', netz)
        for c in o.users_collection:
            c.objects.link(neu)
        if o.get(KULISSE):
            neu[KULISSE] = True
        neu.parent = o.parent
        neu.matrix_parent_inverse = o.matrix_parent_inverse.copy()
        if o.constraints:
            # Constraints (z. B. Track-To zur Kamera) nicht nachbauen: die ausgewertete Lage übernehmen.
            neu.matrix_world = o.evaluated_get(tiefe).matrix_world.copy()
        else:
            neu.matrix_basis = o.matrix_basis.copy()
        if o.animation_data and o.animation_data.action:
            neu.animation_data_create()
            neu.animation_data.action = o.animation_data.action
            # Blender 4.4+: Actions haben Slots; ohne passenden Slot stünde die Animation still.
            if hasattr(neu.animation_data, 'action_slot') and getattr(o.animation_data, 'action_slot', None) is not None:
                try:
                    neu.animation_data.action_slot = o.animation_data.action_slot
                except Exception:
                    pass
        for kind in list(o.children):
            kind.parent = neu
        o.hide_render = True
        o.hide_viewport = True
        for c in list(o.users_collection):
            c.objects.unlink(o)
    return offen


def glb_schreiben(sc, ziel):
    """
    Szene als .glb (ohne Kamera, Lichter und Kulisse, mit Animation). Die Kulisse (Hohlkehle, mit baxos.kulisse
    markierte Wände und Böden) ist meist viel größer als das Motiv und würde es in der Ansicht winzig machen.
    Gibt Hinweise zurück.
    """
    offen = texte_als_netz(sc)
    motiv = [o for o in sc.objects if o.type not in ('CAMERA', 'LIGHT') and not o.get(KULISSE)]
    nur_motiv = bool(motiv)
    if nur_motiv:
        for o in sc.objects:
            try:
                o.select_set(o in motiv)
            except Exception:
                pass
    bpy.ops.export_scene.gltf(filepath=ziel, export_format='GLB', export_apply=True, export_animations=True, export_cameras=False, export_lights=False, use_selection=nur_motiv)
    return ['Diese Objekte ließen sich nicht in Netze umwandeln und fehlen im .glb: %s.' % ', '.join(offen[:8])] if offen else []


def art_modell():
    sc = oeffnen()
    ziel = os.path.join(auftrag['ordner'], 'modell.glb')
    ergebnis['warnungen'] += glb_schreiben(sc, ziel)
    ergebnis['bilder'] = []
    ergebnis['modell'] = ziel
    ergebnis['ok'] = True


def main():
    global auftrag
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    if not argv:
        print('Kein Auftrag angegeben.')
        return 2
    with open(argv[0], encoding='utf-8') as f:
        auftrag = json.load(f)
    try:
        if tuple(bpy.app.version) < MIN_VERSION:
            ergebnis['fehler'] = ['Blender %s ist zu alt. BaxOS braucht Blender 4.2 oder neuer.' % bpy.app.version_string]
            return 0
        os.makedirs(os.path.join(auftrag['ordner'], 'tmp'), exist_ok=True)
        art = auftrag.get('art')
        if art == 'szene':
            art_szene()
        elif art == 'probe':
            art_probe()
        elif art == 'render':
            art_render()
        elif art == 'modell':
            art_modell()
        else:
            ergebnis['fehler'] = ['Unbekannte Art „%s“.' % art]
    except Exception as e:
        ergebnis['fehler'].append('Blender: %s' % str(e)[:800])
        ergebnis['ok'] = False
        traceback.print_exc()
    finally:
        schreibe_ergebnis()
    return 0


if __name__ == '__main__':
    code = main()
    sys.stdout.flush()
    # In Blender selbst nicht hart beenden: -b beendet nach dem Skript ohnehin.
    if code:
        sys.exit(code)
