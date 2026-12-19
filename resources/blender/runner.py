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
NUR_EINGEBETTET = 'Nur Modelle, die ihre Texturen eingebettet mitbringen (.glb).'
# Marke für alles, was von Blendkit kam (Objekte, Netze, Materialien, Bilder …): Die Lizenz erlaubt es nur in Bildern
# und Videos, darum kommt es nie in eine .glb (3D-Ansicht im Board, Export).
BLENDKIT = 'baxos_blendkit'
BK_MARKIEREN = ('objects', 'meshes', 'curves', 'materials', 'images', 'node_groups', 'collections', 'textures', 'fonts')
BK_DATEN = tuple(sorted(set(BK_MARKIEREN) | {'sounds', 'movieclips', 'cache_files', 'volumes'}))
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


def mix_farbe(nt, art='MIX'):
    """Farb-Mischknoten (Blender 4 und 5: ShaderNodeMix mit RGBA)."""
    m = nt.nodes.new('ShaderNodeMix')
    m.data_type = 'RGBA'
    m.blend_type = art
    return m


def mix_ein(m, ab):
    for s in m.inputs:
        if s.identifier == ab + '_Color':
            return s
    raise RuntimeError('Mischknoten ohne Farbeingang %s.' % ab)


def mix_aus(m):
    for s in m.outputs:
        if s.identifier == 'Result_Color':
            return s
    raise RuntimeError('Mischknoten ohne Farbausgang.')


def ph_ordner(a, wurzel):
    """Echter Ordner eines Poly-Haven-Assets, nur wenn er unter der Wurzel des Zwischenspeichers liegt, sonst None."""
    if not wurzel or not isinstance(a, dict) or not a.get('ordner'):
        return None
    w = os.path.realpath(str(wurzel))
    o = os.path.realpath(str(a['ordner']))
    return o if o.startswith(w + os.sep) else None


def ph_dateien(polyhaven, wurzel):
    """Alle Dateien der Poly-Haven-Assets dieses Auftrags (Modelle bringen Texturen in Unterordnern mit). Nur echte
    Dateien unter der Wurzel des Zwischenspeichers, keine Verknüpfungen."""
    out = []
    for a in (polyhaven or {}).values():
        ordner = ph_ordner(a, wurzel)
        if not ordner:
            continue
        for w, _, namen in os.walk(ordner, followlinks=False):
            for n in namen:
                pfad = os.path.join(w, n)
                if not os.path.islink(pfad) and os.path.isfile(pfad):
                    out.append(pfad)
    return out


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
        # Poly Haven: Dateien setzt BaxOS vor dem Lauf (polyhaven.ts); _quellen nennt, was die Szene davon nutzt.
        self._polyhaven = {k: v for k, v in (job.get('polyhaven') or {}).items() if isinstance(v, dict)}
        self._quellen = set()
        # Blendkit: Dateien setzt BaxOS vor dem Lauf (blendkit.ts).
        self._blendkit = {k: v for k, v in (job.get('blendkit') or {}).items() if isinstance(v, dict)}
        self._bk_quellen = set()
        # _eingepackt: Zeiger der Bilder, die beim Import eines Modells (baxos.modell) oder Blendkit-Bauteils eingebettet
        # mitkamen (eingepackt, ohne Pfad); nur diese Bilder ohne Pfad lässt die Nachprüfung zu.
        self._eingepackt = set()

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
        """3D-Modell-Karte (.glb) importieren. Gibt die neuen Objekte zurück. Texturen nur eingebettet."""
        pfad = self._modelle.get(str(karte))
        if not pfad:
            raise ValueError('Das Modell „%s“ ist nicht freigegeben. Gib die Karten-ID bei blender_szene unter modelle an.' % karte)
        # Vor dem Import: Verweise auf Dateien (Bilder, Puffer) würde der Import von der Platte lesen. Fremde Puffer
        # erkennt nur diese Prüfung, nach dem Import sehen ihre Bytes eingebettet aus.
        verweise = schutz.gltf_verweise(pfad)
        if verweise:
            raise ValueError('Das Modell „%s“ ist abgelehnt: %s. %s' % (karte, '; '.join(verweise[:3]), NUR_EINGEBETTET))
        vorher = set(bpy.data.objects)
        bilder_vorher = set(bpy.data.images)
        # Nicht einpacken: eingebettete Texturen sind ohnehin eingepackt, ein Verweis auf eine Datei bleibt so als
        # Pfad sichtbar und wird abgelehnt (statt eine beliebige Datei der Platte einzupacken).
        bpy.ops.import_scene.gltf(filepath=pfad, import_pack_images=False)
        self._eingebettet([im for im in bpy.data.images if im not in bilder_vorher], karte)
        return [o for o in bpy.data.objects if o not in vorher]

    def _eingebettet(self, bilder, karte):
        """Neue Bilder eines Imports: nur eingebettete gelten (eingepackt, ein einzelnes Bild, ohne Pfad). Die Pfade
        der eingepackten Kopie werden gelöscht, sonst liest Blender als Bildfolge oder Kachelbild doch von der Platte."""
        for im in bilder:
            if im.source in ('GENERATED', 'VIEWER'):
                continue
            if im.packed_file and im.source == 'FILE' and len(im.packed_files) == 1 and not im.filepath:
                im.filepath_raw = ''
                im.packed_files[0].filepath = ''
                self._eingepackt.add(im.as_pointer())
            else:
                raise ValueError('Das Modell „%s“ ist abgelehnt: die Textur „%s“ liegt als Datei daneben. %s' % (karte, im.name, NUR_EINGEBETTET))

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
        if display is None:
            hinweis = ('Handy ohne display: das Display bleibt dunkel. Ein Handy im Video zeigt immer einen Screen '
                       '(display=\'Bild-Karte\'); im Eröffnungsbild lässt baxos.aufleuchten(teile, ab=...) ihn aufleuchten.')
            if hinweis not in self._hinweise:
                self._hinweise.append(hinweis)
        return {'handy': leer, 'display': disp}

    def aufleuchten(self, teile, ab=1, dauer=12, helligkeit=None):
        """
        Display geht an: bis Bild ab schwarzes Glas (spiegelt), dann leuchtet der Screen in dauer Bildern weich auf.
        Für Eröffnungsbilder (Sperrbildschirm mit der Mitteilung „Miete offen“). teile = Ergebnis von baxos.handy.
        helligkeit: Endwert (Standard die Helligkeit aus baxos.handy). Gibt das Bild zurück, ab dem er ganz hell ist.
        """
        disp = teile.get('display') if isinstance(teile, dict) else teile
        mats = getattr(getattr(disp, 'data', None), 'materials', None)
        if not mats or mats[0] is None or not mats[0].node_tree:
            raise ValueError('aufleuchten: teile aus baxos.handy übergeben.')
        m = mats[0]
        p = m.node_tree.nodes.get('Principled BSDF')
        eingang = p.inputs.get('Emission Strength') if p else None
        if eingang is None:
            raise ValueError('aufleuchten: das Display hat kein Leuchten (Material verändert?).')
        ziel = float(helligkeit) if helligkeit is not None else float(eingang.default_value)
        ab = int(ab)
        ende = ab + max(1, int(dauer))
        eingang.default_value = 0.0
        eingang.keyframe_insert('default_value', frame=ab)
        eingang.default_value = ziel
        eingang.keyframe_insert('default_value', frame=ende)
        for fc in fcurves_von(m.node_tree):
            for kp in fc.keyframe_points:
                kp.interpolation = 'SINE'
                kp.easing = 'EASE_OUT'
        return ende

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
        """Eckpunkte (Welt) des Motivs: Objekt samt Kindern, sonst alle Handys aus baxos.handy, sonst alle sichtbaren
        Formen der Szene ohne Kulisse (Boden, Wände, Hohlkehle), etwa ein Blendkit-Haus in echter Größe. Leer, wenn unbekannt."""
        if not isinstance(ziel, bpy.types.Object) and not self._handys:
            return szene_motiv_ecken(bpy.context.scene)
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
        (Standard (0, 0, 1.6); ohne Handys die Mitte aller sichtbaren Formen ohne Kulisse). art: orbit (fährt im Bogen um das Ziel, winkel von/bis in Grad), heran (fährt näher,
        leichter Bogen), auftauchen (kommt von unten hoch und dreht ein), schwenk (fährt seitlich vorbei).
        von/bis: Bildnummern (Standard: ganze Szene). hoehe 0.6, brennweite 55, wenn nicht angegeben. Ohne abstand
        rückt die Kamera so nah, dass das Motiv (Objekt als ziel, sonst die Handys aus baxos.handy, sonst alle sichtbaren
        Formen ohne Kulisse) höchstens fuellen der Bildhöhe (Standard 0.75, meist etwa 70 %) und 90 % der Breite füllt;
        ohne erkennbares Motiv ist der Abstand 8.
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
        # Ohne ziel und ohne Handys: auf die Mitte aller sichtbaren Formen schauen (Blendkit-Modelle in echter Größe).
        szene_weit = rig is None and not ist_objekt and not self._handys
        if szene_weit and punkt is None:
            punkt = szene_mitte(sc, int(round(a + (b - a) * 5 / 6.0)))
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
                elif szene_weit:
                    self._hinweise.append('Kamerafahrt ohne Objekt als ziel und ohne Handys: Abstand aus allen sichtbaren Objekten ohne Kulisse (fuellen %.2f). Für ein bestimmtes Motiv das Objekt als ziel übergeben; eigene Böden und Wände mit baxos.kulisse markieren.' % float(fuellen))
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

    # ── Sets: Welt statt Leere ───────────────────────────────────────────────────
    # Maßstab wie beim Handy (3,0 hoch ≈ 14,7 cm): 1 Einheit ≈ 5 cm. Ein A4-Blatt ist 4,2 × 5,9, eine Tasse 1,9 hoch.
    # Alles steht auf z = 0 (Tischplatte oder Boden), Vorderseite Richtung -Y (zur Kamera).

    def _ph(self, kennung, art):
        """Geladenes Poly-Haven-Asset (Dateien setzt BaxOS) oder ein klarer Fehler."""
        a = self._polyhaven.get(str(kennung))
        if not a:
            raise ValueError('„%s“ ist nicht geladen. Gib die ID bei blender_szene unter polyhaven an (suchen mit blender_polyhaven).' % kennung)
        if a.get('art') != art:
            namen = {'hdri': 'HDRI', 'textur': 'Textur', 'modell': 'Modell'}
            raise ValueError('„%s“ ist ein %s, kein %s.' % (kennung, namen.get(a.get('art'), a.get('art')), namen.get(art, art)))
        ordner = ph_ordner(a, self._job.get('polyhaven_dir'))
        dateien = a.get('dateien') or {}
        if not ordner or not all(isinstance(p, str) and os.path.realpath(p).startswith(ordner + os.sep) and not os.path.islink(p) for p in dateien.values()):
            raise ValueError('„%s“ liegt nicht im Zwischenspeicher von BaxOS.' % kennung)
        self._quellen.add(str(kennung))
        return dateien

    def hdri(self, kennung, staerke=1.0, drehung=0.0, sichtbar=False, hintergrund='#0B0D12'):
        """Licht und Spiegelungen aus einem HDRI von Poly Haven (echte Umgebung: Studio, Raum, Himmel). sichtbar=False:
        die Kamera sieht hintergrund (Hex) bzw. deine Kulisse, das HDRI wirkt nur als Licht und in Spiegelungen.
        drehung in Grad dreht das Licht um die Hochachse. Gibt die Welt zurück."""
        dateien = self._ph(kennung, 'hdri')
        sc = bpy.context.scene
        welt = sc.world or bpy.data.worlds.new('Welt')
        sc.world = welt
        welt.use_nodes = True
        nt = welt.node_tree
        nt.nodes.clear()
        aus = nt.nodes.new('ShaderNodeOutputWorld')
        koord = nt.nodes.new('ShaderNodeTexCoord')
        abb = nt.nodes.new('ShaderNodeMapping')
        abb.inputs['Rotation'].default_value[2] = math.radians(float(drehung))
        env = nt.nodes.new('ShaderNodeTexEnvironment')
        env.image = bpy.data.images.load(dateien['hdri'], check_existing=True)
        welt['baxos_hdri'] = str(kennung)
        licht = nt.nodes.new('ShaderNodeBackground')
        licht.inputs[1].default_value = float(staerke)
        nt.links.new(koord.outputs['Generated'], abb.inputs['Vector'])
        nt.links.new(abb.outputs['Vector'], env.inputs['Vector'])
        nt.links.new(env.outputs['Color'], licht.inputs['Color'])
        if sichtbar:
            nt.links.new(licht.outputs[0], aus.inputs['Surface'])
        else:
            # Kamerastrahlen sehen die Hintergrundfarbe, alles andere (Licht, Spiegelung) das HDRI.
            grund = nt.nodes.new('ShaderNodeBackground')
            grund.inputs[0].default_value = hex_linear(hintergrund)
            grund.inputs[1].default_value = 1.0
            weg = nt.nodes.new('ShaderNodeLightPath')
            mix = nt.nodes.new('ShaderNodeMixShader')
            nt.links.new(weg.outputs['Is Camera Ray'], mix.inputs[0])
            nt.links.new(licht.outputs[0], mix.inputs[1])
            nt.links.new(grund.outputs[0], mix.inputs[2])
            nt.links.new(mix.outputs[0], aus.inputs['Surface'])
        try:
            sc.eevee.use_raytracing = True
        except Exception:
            pass
        return welt

    def pbr(self, ziel, kennung, groesse=1.0, farbe=None, relief=1.0):
        """Echtes Material aus einer Textur von Poly Haven (Holz, Beton, Stoff, Leder, Fliesen …) mit Farbe, Rauheit,
        Normalen und Relief. groesse: Kantenlänge einer Kachel in Einheiten (Holz meist 6 bis 12). farbe (Hex)
        tönt die Textur. ziel: Objekt (bekommt das Material) oder None. Gibt das Material zurück."""
        dateien = self._ph(kennung, 'textur')
        m = bpy.data.materials.new('Poly Haven ' + str(kennung))
        m.use_nodes = True
        nt = m.node_tree
        p = nt.nodes.get('Principled BSDF')
        koord = nt.nodes.new('ShaderNodeTexCoord')
        abb = nt.nodes.new('ShaderNodeMapping')
        s = 1.0 / max(0.01, float(groesse))
        abb.inputs['Scale'].default_value = (s, s, s)
        nt.links.new(koord.outputs['Object'], abb.inputs['Vector'])

        def karte(name, farbig):
            pfad = dateien.get(name)
            if not pfad:
                return None
            k = nt.nodes.new('ShaderNodeTexImage')
            k.image = bpy.data.images.load(pfad, check_existing=True)
            if not farbig:
                k.image.colorspace_settings.name = 'Non-Color'
            k.projection = 'BOX'
            k.projection_blend = 0.25
            nt.links.new(abb.outputs['Vector'], k.inputs['Vector'])
            return k

        diff = karte('diffuse', True)
        farbe_aus = diff.outputs['Color']
        if farbe:
            mix = mix_farbe(nt, 'MULTIPLY')
            mix.inputs[0].default_value = 1.0
            nt.links.new(diff.outputs['Color'], mix_ein(mix, 'A'))
            mix_ein(mix, 'B').default_value = hex_linear(farbe)
            farbe_aus = mix_aus(mix)
        nt.links.new(farbe_aus, p.inputs['Base Color'])
        rau = karte('rauheit', False)
        arm = karte('arm', False)
        if rau:
            nt.links.new(rau.outputs['Color'], p.inputs['Roughness'])
        elif arm:
            teil = nt.nodes.new('ShaderNodeSeparateColor')
            nt.links.new(arm.outputs['Color'], teil.inputs[0])
            nt.links.new(teil.outputs[1], p.inputs['Roughness'])
            nt.links.new(teil.outputs[2], p.inputs['Metallic'])
        met = karte('metall', False)
        if met:
            nt.links.new(met.outputs['Color'], p.inputs['Metallic'])
        nor = karte('normal', False)
        normale = None
        if nor:
            nm = nt.nodes.new('ShaderNodeNormalMap')
            nt.links.new(nor.outputs['Color'], nm.inputs['Color'])
            normale = nm.outputs['Normal']
        hoehe = karte('verschiebung', False)
        if hoehe and relief:
            bump = nt.nodes.new('ShaderNodeBump')
            bump.inputs['Strength'].default_value = 0.25 * float(relief)
            bump.inputs['Distance'].default_value = 0.02 * float(groesse)
            nt.links.new(hoehe.outputs['Color'], bump.inputs['Height'])
            if normale is not None:
                nt.links.new(normale, bump.inputs['Normal'])
            normale = bump.outputs['Normal']
        if normale is not None:
            nt.links.new(normale, p.inputs['Normal'])
        if isinstance(ziel, bpy.types.Object) and getattr(ziel, 'data', None) is not None and hasattr(ziel.data, 'materials'):
            ziel.data.materials.clear()
            ziel.data.materials.append(m)
        return m

    def requisite(self, kennung, ort=(0.0, 0.0, 0.0), hoehe=None, drehung=0.0):
        """Echtes 3D-Modell von Poly Haven (Pflanze, Lampe, Stuhl, Bücher, Kamera …). Steht mit der Unterseite auf
        ort (z), hoehe in Einheiten skaliert es (Topfpflanze etwa 8, Laptop zu 1,8). Gibt das Leerobjekt zum Bewegen zurück."""
        dateien = self._ph(kennung, 'modell')
        vorher = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=dateien['gltf'])
        neu = [o for o in bpy.data.objects if o not in vorher]
        if not neu:
            raise ValueError('Das Modell „%s“ ist leer.' % kennung)
        return self._aufstellen(neu, 'Requisite ' + str(kennung), ort, hoehe, drehung)

    def _aufstellen(self, neu, name, ort, hoehe, drehung):
        """Neue Objekte unter ein Leerobjekt hängen: Unterseite auf ort (z), mittig, auf hoehe skaliert (None: Größe
        bleibt), um drehung Grad um die Hochachse gedreht. Gibt das Leerobjekt zurück."""
        sc = bpy.context.scene
        wurzel = bpy.data.objects.new(name, None)
        sc.collection.objects.link(wurzel)
        for o in neu:
            if o.parent is None or o.parent not in neu:
                o.parent = wurzel
        bpy.context.view_layer.update()
        punkte = []
        for o in neu:
            if o.type == 'MESH':
                punkte += [o.matrix_world @ mathutils.Vector(e) for e in o.bound_box]
        if punkte:
            unten = min(p.z for p in punkte)
            oben = max(p.z for p in punkte)
            mx = (min(p.x for p in punkte) + max(p.x for p in punkte)) / 2
            my = (min(p.y for p in punkte) + max(p.y for p in punkte)) / 2
            k = float(hoehe) / max(1e-6, oben - unten) if hoehe else 1.0
            for o in neu:
                if o.parent is wurzel:
                    o.location = (o.location - mathutils.Vector((mx, my, unten))) * k
                    o.scale = o.scale * k
        wurzel.location = ort
        wurzel.rotation_euler = (0.0, 0.0, math.radians(float(drehung)))
        return wurzel

    # ── Blendkit: fertige Modelle und Materialien (Dateien setzt BaxOS) ──

    def _bk(self, kennung, art):
        """Geladenes Blendkit-Bauteil (Datei im Zwischenspeicher) oder ein klarer Fehler."""
        a = self._blendkit.get(str(kennung))
        if not a:
            raise ValueError('„%s“ ist nicht geladen. Gib die ID bei blender_szene unter blendkit an (suchen mit blender_blendkit).' % kennung)
        if a.get('art') != art:
            namen = {'modell': 'Modell', 'material': 'Material'}
            raise ValueError('„%s“ ist ein %s, kein %s.' % (kennung, namen.get(a.get('art'), a.get('art')), namen.get(art, art)))
        ordner = ph_ordner(a, self._job.get('blendkit_dir'))
        datei = a.get('datei')
        if not ordner or not isinstance(datei, str) or os.path.islink(datei) or not os.path.isfile(datei) or not os.path.realpath(datei).startswith(ordner + os.sep):
            raise ValueError('„%s“ liegt nicht im Zwischenspeicher von BaxOS.' % kennung)
        if a.get('format') not in ('glb', 'blend') or not datei.endswith('.' + a.get('format')):
            raise ValueError('„%s“ hat ein unbekanntes Format.' % kennung)
        self._bk_quellen.add(str(kennung))
        return a, datei

    @staticmethod
    def _bk_stand():
        """Was vor dem Laden eines Bauteils da war (zum Vergleich danach)."""
        return {n: set(getattr(bpy.data, n)) for n in BK_DATEN}

    def _bk_pruefen(self, vorher, kennung):
        """
        Was ein Bauteil mitgebracht hat, prüfen und markieren. Bilder und Schriften nur eingepackt (ohne Pfad nach
        außen; der gespeicherte Pfad wird gelöscht, damit nichts mehr von der Platte liest). Töne fallen weg (die
        Lautsprecher auch), Filme, Cache- und Volumen-Dateien sind ein Fehler. Simulationen schreiben und lesen nur im
        eigenen Temp-Ordner. Alles Neue trägt die Marke BLENDKIT: es kommt nie in eine .glb (Lizenz).
        """
        neu = {n: [x for x in getattr(bpy.data, n) if x not in vorher[n]] for n in BK_DATEN}
        name = 'Das Blendkit-Bauteil „%s“' % kennung
        for im in neu['images']:
            if im.source in ('GENERATED', 'VIEWER'):
                pass
            elif im.packed_file and im.source == 'FILE' and len(im.packed_files) == 1:
                # Die Pfade aus der Datei des Uploaders bleiben nicht stehen (Bild und eingepackte Kopie), sonst
                # liest Blender als Bildfolge oder Kachelbild doch von der Platte. Eingepackt reicht zum Rendern.
                im.filepath_raw = ''
                im.packed_files[0].filepath = ''
                self._eingepackt.add(im.as_pointer())
            else:
                raise ValueError('%s bringt seine Texturen nicht mit (Bild „%s“). Nimm ein anderes.' % (name, im.name))
        for f in neu['fonts']:
            if f.filepath == '<builtin>':
                continue
            if not f.packed_file:
                raise ValueError('%s braucht eine Schrift, die es nicht mitbringt. Nimm ein anderes.' % name)
            # Eingepackte Schriften liest Blender immer aus der eingepackten Kopie.
            self._eingepackt.add(f.as_pointer())
        for s in neu['sounds']:
            bpy.data.sounds.remove(s)
        for n, was in (('movieclips', 'Filme'), ('cache_files', 'Cache-Dateien'), ('volumes', 'Volumen')):
            if neu[n]:
                raise ValueError('%s bringt %s mit. Das ist nicht erlaubt; nimm ein anderes.' % (name, was))
        tmp = bpy.app.tempdir or ''
        for o in neu['objects']:
            for mod in getattr(o, 'modifiers', []):
                pc = getattr(mod, 'point_cache', None)
                if pc is not None:
                    pc.use_external = False
                if mod.type == 'FLUID' and getattr(mod, 'domain_settings', None) is not None:
                    mod.domain_settings.cache_directory = os.path.join(tmp, 'blendkit_fluid_%d' % len(self._bk_quellen))
                elif mod.type == 'OCEAN':
                    mod.filepath = os.path.join(tmp, 'blendkit_ocean')
                elif mod.type == 'NODES':
                    mod.bake_directory = ''
                    for b in getattr(mod, 'bakes', []):
                        b.use_custom_path = False
                elif mod.type == 'DYNAMIC_PAINT' and mod.canvas_settings:
                    for fl in mod.canvas_settings.canvas_surfaces:
                        fl.point_cache.use_external = False
            for ps in getattr(o, 'particle_systems', []):
                ps.point_cache.use_external = False
        for n in BK_MARKIEREN:
            for x in neu[n]:
                x[BLENDKIT] = str(kennung)
        return neu

    def _bk_anhaengen(self, datei, art):
        """Daten aus einer .blend von Blendkit anhängen (nicht verknüpfen). Die Verknüpfung zur Datei wird danach
        entfernt, die Daten bleiben in der Szene. art material: alle Materialien; modell: die Sammlungen (sonst Objekte)."""
        libs_vorher = set(bpy.data.libraries)
        with bpy.data.libraries.load(datei, link=False) as (quelle, ziel):
            if art == 'material':
                ziel.materials = list(quelle.materials)
            elif quelle.collections:
                ziel.collections = list(quelle.collections)
            else:
                ziel.objects = list(quelle.objects)
        for lib in list(bpy.data.libraries):
            if lib not in libs_vorher:
                bpy.data.libraries.remove(lib)
        return ziel

    def blendkit_modell(self, kennung, ort=(0.0, 0.0, 0.0), hoehe=None, drehung=0.0):
        """Fertiges 3D-Modell von Blendkit (Haus, Baum, Auto, Möbel …), unverändert. Steht mit der Unterseite auf
        ort (z), mittig. Ohne hoehe bleibt die echte Größe (1 Einheit = 1 m); hoehe in Einheiten skaliert es
        gleichmäßig (im Handy-Maßstab, 1 Einheit ≈ 5 cm, ist ein 7-m-Haus 140 hoch). Gibt das Leerobjekt zum Bewegen zurück."""
        a, datei = self._bk(kennung, 'modell')
        vorher = set(bpy.data.objects)
        stand = self._bk_stand()
        sc = bpy.context.scene
        if a.get('format') == 'glb':
            # Vor dem Import wie bei baxos.modell: Verweise auf Dateien (Bilder, Puffer) läse der Import von der Platte.
            # Fremde Puffer erkennt nur diese Prüfung, nach dem Import sehen ihre Bytes eingebettet aus.
            verweise = schutz.gltf_verweise(datei)
            if verweise:
                raise ValueError('Das Blendkit-Modell „%s“ bringt seine Daten nicht mit: %s.' % (kennung, '; '.join(verweise[:3])))
            # Nicht einpacken: eingebettete Texturen sind ohnehin eingepackt, ein Verweis auf eine Datei bleibt so
            # als Pfad sichtbar und wird abgelehnt (statt eine beliebige Datei der Platte einzupacken).
            bpy.ops.import_scene.gltf(filepath=datei, import_pack_images=False)
        else:
            ziel = self._bk_anhaengen(datei, 'modell')
            sammlungen = [c for c in getattr(ziel, 'collections', []) or [] if c is not None]
            kinder = {k for c in sammlungen for k in c.children}
            for c in sammlungen:
                if c not in kinder:
                    sc.collection.children.link(c)
            if not sammlungen:
                for o in getattr(ziel, 'objects', []) or []:
                    if o is not None and o.name not in sc.collection.objects:
                        sc.collection.objects.link(o)
        neu = [o for o in bpy.data.objects if o not in vorher]
        # Kameras, Lichter und Lautsprecher der Upload-Szene gehören nicht zum Bauteil.
        for o in [o for o in neu if o.type in ('CAMERA', 'LIGHT', 'LIGHT_PROBE', 'SPEAKER')]:
            bpy.data.objects.remove(o, do_unlink=True)
        self._bk_pruefen(stand, kennung)
        neu = [o for o in bpy.data.objects if o not in vorher]
        if not any(o.type == 'MESH' for o in neu):
            raise ValueError('Das Blendkit-Modell „%s“ ist leer.' % kennung)
        halter = self._aufstellen(neu, 'Blendkit ' + str(a.get('name') or kennung)[:50], ort, hoehe, drehung)
        halter[BLENDKIT] = str(kennung)
        return halter

    def blendkit_material(self, ziel, kennung, groesse=None):
        """Fertiges Material von Blendkit (Schnee, Ziegel, Dachziegel, Putz, Gras …), unverändert. ziel: Objekt (bekommt
        das Material) oder None. groesse: Kantenlänge einer Kachel in Einheiten; dann liegt das Material nach
        Objekt-Koordinaten auf (gut für große Flächen wie Boden und Wände), ohne bleibt die Abbildung des Materials.
        Gibt das Material zurück."""
        a, datei = self._bk(kennung, 'material')
        stand = self._bk_stand()
        ziel_daten = self._bk_anhaengen(datei, 'material')
        self._bk_pruefen(stand, kennung)
        neu = [m for m in getattr(ziel_daten, 'materials', []) or [] if m is not None]
        if not neu:
            raise ValueError('„%s“ enthält kein Material.' % kennung)
        name = str(a.get('name') or '').lower()
        m = next((x for x in neu if name and x.name.lower().startswith(name[:24])), neu[0])
        if groesse and m.node_tree:
            self._bk_kacheln(m, groesse)
        if a.get('prozedural'):
            self._hinweise.append('Das Blendkit-Material „%s“ ist prozedural: in EEVEE wird es oft schwarz. Prüf die Vorschau; sonst baxos.engine("CYCLES") oder ein Material mit Bildtexturen.' % (a.get('name') or kennung))
        if isinstance(ziel, bpy.types.Object) and getattr(ziel, 'data', None) is not None and hasattr(ziel.data, 'materials'):
            ziel.data.materials.clear()
            ziel.data.materials.append(m)
        return m

    def _bk_kacheln(self, m, groesse):
        """Bildtexturen nach Objekt-Koordinaten (Würfel-Projektion), eine Kachel = groesse Einheiten."""
        nt = m.node_tree
        s = 1.0 / max(0.01, float(groesse))
        koord = None
        # UV, Generated und UV-Map-Knoten auf Objekt-Koordinaten umstellen: sonst passen Würfel-Projektion und
        # Maßstab nicht zu der Quelle der Koordinaten.
        for l in list(nt.links):
            von, ausgang, ziel = l.from_node, l.from_socket.identifier, l.to_socket
            if von.bl_idname == 'ShaderNodeTexCoord' and ausgang in ('UV', 'Generated'):
                nt.links.new(von.outputs['Object'], ziel)
            elif von.bl_idname == 'ShaderNodeUVMap':
                if koord is None:
                    koord = nt.nodes.new('ShaderNodeTexCoord')
                nt.links.new(koord.outputs['Object'], ziel)
        for n in nt.nodes:
            if n.bl_idname == 'ShaderNodeMapping':
                n.inputs['Scale'].default_value = tuple(v * s for v in n.inputs['Scale'].default_value)
        abb = None
        for n in list(nt.nodes):
            if n.bl_idname != 'ShaderNodeTexImage':
                continue
            if not n.inputs['Vector'].is_linked:
                if abb is None:
                    if koord is None:
                        koord = nt.nodes.new('ShaderNodeTexCoord')
                    abb = nt.nodes.new('ShaderNodeMapping')
                    abb.inputs['Scale'].default_value = (s, s, s)
                    nt.links.new(koord.outputs['Object'], abb.inputs['Vector'])
                nt.links.new(abb.outputs['Vector'], n.inputs['Vector'])
            n.projection = 'BOX'
            n.projection_blend = 0.25

    # ── Requisiten aus eigener Herstellung (ohne Download) ──

    def _druckbild(self, seed=1, akzent='#0A84FF', art='brief'):
        """Bedrucktes Blatt als erzeugtes Bild (Kopf, Textzeilen, Tabelle, Summe), wird mit der Szene eingepackt."""
        import numpy as np  # noqa: PLC0415 (bpy bringt numpy mit; das Skript selbst darf es nicht laden)
        w, h = 620, 877
        rnd = random.Random(int(seed))
        img = np.ones((h, w, 4), dtype=np.float32)

        def block(x, y, b, hh, farbe):
            # y von oben gemessen, Blender-Bilder beginnen unten; was unten herausragt, entfällt.
            oben, unten = h - y - hh, h - y
            if unten <= 0:
                return
            img[max(0, oben):unten, x:min(w, x + b), :3] = farbe

        ak = [c ** (1 / 2.2) for c in hex_linear(akzent)[:3]]
        dunkel, mittel, hell = (0.16, 0.17, 0.2), (0.45, 0.47, 0.52), (0.78, 0.8, 0.84)
        block(48, 48, 56, 56, ak)
        block(120, 56, 170, 16, dunkel)
        block(120, 82, 110, 10, mittel)
        block(420, 56, 150, 10, mittel)
        block(420, 74, 120, 10, mittel)
        y = 170
        block(48, y, 300, 20, dunkel)
        y += 50
        for _ in range(3 if art == 'brief' else 1):
            for _ in range(rnd.randint(2, 4)):
                block(48, y, rnd.randint(380, 524), 9, mittel)
                y += 22
            block(48, y, rnd.randint(140, 330), 9, mittel)
            y += 40
        # Tabelle mit Beträgen
        y += 8
        block(48, y, 524, 2, hell)
        for i in range(rnd.randint(3, 5)):
            y += 34
            block(48, y, rnd.randint(150, 260), 9, mittel)
            block(472, y, rnd.randint(60, 100), 9, dunkel)
            block(48, y + 18, 524, 1, hell)
        y += 50
        block(352, y, 220, 3, dunkel)
        block(352, y + 18, 110, 12, dunkel)
        block(492, y + 18, 80, 12, ak)
        bild = bpy.data.images.new('Druck %d' % int(seed), w, h, alpha=False)
        bild.pixels.foreach_set(img.ravel())
        # Wird nach der Prüfung mit der Szene eingepackt (wie die bereinigten Screens).
        self._erzeugte_bilder.append(bild)
        return bild

    def _papier_material(self, name, farbe, bild=None):
        m = self.material(name, farbe, 'papier')
        nt = m.node_tree
        p = nt.nodes.get('Principled BSDF')
        setze_eingang(p, ('Sheen Weight', 'Sheen'), 0.25)
        # Faser: feines Rauschen als Relief, damit Licht auf dem Blatt Struktur zeigt.
        rausch = nt.nodes.new('ShaderNodeTexNoise')
        rausch.inputs['Scale'].default_value = 900.0
        rausch.inputs['Detail'].default_value = 6.0
        bump = nt.nodes.new('ShaderNodeBump')
        bump.inputs['Strength'].default_value = 0.06
        nt.links.new(rausch.outputs['Fac'], bump.inputs['Height'])
        nt.links.new(bump.outputs['Normal'], p.inputs['Normal'])
        if bild is not None:
            tex = nt.nodes.new('ShaderNodeTexImage')
            tex.image = bild
            mix = mix_farbe(nt, 'MULTIPLY')
            mix.inputs[0].default_value = 1.0
            mix_ein(mix, 'A').default_value = hex_linear(farbe)
            nt.links.new(tex.outputs['Color'], mix_ein(mix, 'B'))
            nt.links.new(mix_aus(mix), p.inputs['Base Color'])
        return m

    def papier(self, ort=(0.0, 0.0, 0.0), drehung=0.0, breite=4.2, hoehe=5.9, bild=None, druck=True, farbe='#F6F4EF', wellig=0.25, ecke=0.0, seed=1, akzent='#0A84FF'):
        """Blatt Papier (Standard A4) liegt flach auf z, leicht gewellt, mit Faser im Licht. bild: Bild-Karte als
        Aufdruck (z. B. eine Abrechnung), sonst ein erzeugter Brief mit Kopf, Zeilen und Tabelle (druck=False: leer).
        ecke hebt die vordere rechte Ecke an (0 bis 1). Gibt das Objekt zurück."""
        nx, ny = 26, 36
        me = bpy.data.meshes.new('Papier')
        bm = bmesh.new()
        uv = bm.loops.layers.uv.new('UVMap')
        rnd = random.Random(int(seed))
        ph1, ph2 = rnd.uniform(0, 6.28), rnd.uniform(0, 6.28)
        verts = {}
        for j in range(ny + 1):
            for i in range(nx + 1):
                u, v = i / nx, j / ny
                x, y = (u - 0.5) * breite, (v - 0.5) * hoehe
                z = 0.004 + float(wellig) * 0.035 * (math.sin(u * 3.1 + ph1) * 0.6 + math.sin(v * 2.3 + ph2) * 0.4 + 1)
                if ecke:
                    d = max(0.0, (u - 0.6) / 0.4) * max(0.0, (0.4 - v) / 0.4)
                    z += float(ecke) * 0.9 * d * d
                verts[i, j] = bm.verts.new((x, y, z))
        for j in range(ny):
            for i in range(nx):
                f = bm.faces.new((verts[i, j], verts[i + 1, j], verts[i + 1, j + 1], verts[i, j + 1]))
                for lp, (a, b) in zip(f.loops, ((i, j), (i + 1, j), (i + 1, j + 1), (i, j + 1))):
                    lp[uv].uv = (a / nx, b / ny)
        bm.to_mesh(me)
        bm.free()
        for poly in me.polygons:
            poly.use_smooth = True
        ob = bpy.data.objects.new('Papier', me)
        bpy.context.scene.collection.objects.link(ob)
        dick = ob.modifiers.new('Dicke', 'SOLIDIFY')
        dick.thickness = 0.012
        dick.offset = -1.0
        aufdruck = self.bild(bild) if bild else (self._druckbild(seed, akzent) if druck else None)
        ob.data.materials.append(self._papier_material('Papier', farbe, aufdruck))
        ob.location = ort
        ob.rotation_euler = (0.0, 0.0, math.radians(float(drehung)))
        return ob

    def umschlag(self, ort=(0.0, 0.0, 0.0), drehung=0.0, breite=4.4, hoehe=2.2, farbe='#F1ECE2', offen=0.0, innen='#0A84FF'):
        """Briefumschlag liegt flach auf z, Klappe oben (hinten). offen von 0 (zu) bis 1 (ganz auf); zum Animieren
        teile['klappe'].rotation_euler.x keyframen (0 = zu, -2.9 = auf). Gibt {'umschlag', 'klappe'} zurück."""
        sc = bpy.context.scene
        koerper = platte('Umschlag', breite, hoehe, 0.06, 0.06, fase=0.01)
        koerper.rotation_euler = (math.radians(90), 0.0, 0.0)
        koerper.location = (0.0, 0.0, 0.035)
        mat = self._papier_material('Umschlag', farbe)
        koerper.data.materials.append(mat)
        leer = bpy.data.objects.new('Umschlag', None)
        sc.collection.objects.link(leer)
        koerper.parent = leer
        # Klappe: Dreieck an der hinteren Kante, Gelenk entlang X.
        gelenk = bpy.data.objects.new('Klappe', None)
        sc.collection.objects.link(gelenk)
        gelenk.parent = leer
        gelenk.location = (0.0, hoehe / 2, 0.066)
        me = bpy.data.meshes.new('Klappe')
        bm = bmesh.new()
        a = bm.verts.new((-breite / 2, 0.0, 0.0))
        b = bm.verts.new((breite / 2, 0.0, 0.0))
        c = bm.verts.new((0.0, -hoehe * 0.62, 0.0))
        bm.faces.new((a, b, c))
        bm.to_mesh(me)
        bm.free()
        klappe = bpy.data.objects.new('Klappe Papier', me)
        sc.collection.objects.link(klappe)
        klappe.parent = gelenk
        dicke = klappe.modifiers.new('Dicke', 'SOLIDIFY')
        dicke.thickness = 0.012
        fase = klappe.modifiers.new('Fase', 'BEVEL')
        fase.width = 0.02
        klappe.data.materials.append(mat)
        # Innenseite in der Akzentfarbe (sichtbar, wenn die Klappe offen ist).
        futter = bpy.data.objects.new('Futter', me.copy())
        sc.collection.objects.link(futter)
        futter.parent = gelenk
        futter.location = (0.0, 0.0, -0.004)
        futter.scale = (0.94, 0.94, 1.0)
        futter.data.materials.clear()
        futter.data.materials.append(self.material('Futter', innen, 'matt'))
        gelenk.rotation_euler = (-2.9 * max(0.0, min(1.0, float(offen))), 0.0, 0.0)
        leer.location = ort
        leer.rotation_euler = (0.0, 0.0, math.radians(float(drehung)))
        return {'umschlag': leer, 'klappe': gelenk}

    def band(self, punkte, breite=0.6, farbe='#0A84FF', drall=0.0, glanz=0.35):
        """Geschwungenes Band (Satin) durch punkte [(x, y, z), …], weich interpoliert. drall dreht das Band entlang
        der Kurve (Grad je Punkt). Wachsen lassen: band.data.bevel_factor_end von 0 auf 1 keyframen. Gibt das Objekt zurück."""
        pk = [mathutils.Vector(p) for p in punkte]
        if len(pk) < 2:
            raise ValueError('Ein Band braucht mindestens zwei Punkte.')
        cu = bpy.data.curves.new('Band', 'CURVE')
        cu.dimensions = '3D'
        cu.twist_mode = 'MINIMUM'
        cu.extrude = float(breite) / 2
        cu.use_fill_caps = False
        sp = cu.splines.new('BEZIER')
        sp.bezier_points.add(len(pk) - 1)
        for i, (bp, p) in enumerate(zip(sp.bezier_points, pk)):
            bp.co = p
            bp.handle_left_type = bp.handle_right_type = 'AUTO'
            bp.tilt = math.radians(float(drall) * i)
        cu.resolution_u = 24
        ob = bpy.data.objects.new('Band', cu)
        bpy.context.scene.collection.objects.link(ob)
        dicke = ob.modifiers.new('Dicke', 'SOLIDIFY')
        dicke.thickness = 0.03
        m = self.material('Band', farbe, 'plastik', rauheit=float(glanz))
        setze_eingang(m.node_tree.nodes.get('Principled BSDF'), ('Sheen Weight', 'Sheen'), 0.6)
        setze_eingang(m.node_tree.nodes.get('Principled BSDF'), ('Coat Weight', 'Clearcoat'), 0.25)
        cu.materials.append(m)
        return ob

    def zeiger(self, ort=(0.0, 0.0, 0.0), groesse=1.0, drehung=-18.0, farbe='#FFFFFF', rand='#14161A'):
        """Großer 3D-Mauszeiger (Pfeil, weiß mit dunklem Rand, weich gefast) zum Klicken im Bild. Spitze bei ort,
        steht senkrecht und schaut nach -Y. Gibt das Leerobjekt zurück (Spitze ist der Ursprung)."""
        sc = bpy.context.scene
        umriss = [(0.0, 0.0), (0.0, -0.82), (0.2, -0.64), (0.33, -0.94), (0.45, -0.89), (0.32, -0.6), (0.58, -0.6)]
        leer = bpy.data.objects.new('Zeiger', None)
        sc.collection.objects.link(leer)

        def teil(name, s, tiefe, y, farbe_hex, art):
            me = bpy.data.meshes.new(name)
            bm = bmesh.new()
            mx = sum(p[0] for p in umriss) / len(umriss)
            my = sum(p[1] for p in umriss) / len(umriss)
            pts = [((px - mx) * s + mx, (py - my) * s + my) for px, py in umriss]
            vorn = [bm.verts.new((x * groesse, y - tiefe / 2, z * groesse)) for x, z in pts]
            hinten = [bm.verts.new((x * groesse, y + tiefe / 2, z * groesse)) for x, z in pts]
            bm.faces.new(vorn)
            bm.faces.new(list(reversed(hinten)))
            for i in range(len(pts)):
                j = (i + 1) % len(pts)
                bm.faces.new((vorn[i], vorn[j], hinten[j], hinten[i]))
            bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
            bm.to_mesh(me)
            bm.free()
            ob = bpy.data.objects.new(name, me)
            sc.collection.objects.link(ob)
            ob.parent = leer
            f = ob.modifiers.new('Fase', 'BEVEL')
            f.width = 0.03 * groesse
            f.segments = 4
            ob.data.materials.append(self.material(name, farbe_hex, art))
            return ob

        teil('Zeiger Rand', 1.16, 0.12 * groesse, 0.02 * groesse, rand, 'plastik')
        teil('Zeiger', 1.0, 0.16 * groesse, -0.01 * groesse, farbe, 'glanz')
        leer.location = ort
        leer.rotation_euler = (0.0, 0.0, 0.0)
        leer.rotation_euler.y = math.radians(float(drehung))
        return leer

    def schrift3d(self, text, groesse=1.0, tiefe=0.25, schrift='inter', gewicht=800, farbe='#FFFFFF', art='glanz', fase=0.03, ort=(0.0, 0.0, 0.0), drehung=0.0, liegend=False):
        """Wort als 3D-Objekt (ausgezogen, Kanten gefast, glänzend): Schrift im Raum statt Titel obendrauf. Steht
        senkrecht und schaut nach -Y (liegend=True: liegt auf z). Mittig um ort. Gibt das Objekt zurück."""
        cu = bpy.data.curves.new('Schrift', 'FONT')
        cu.body = str(text)[:80]
        cu.font = self.schrift(schrift, gewicht)
        cu.size = float(groesse)
        cu.extrude = float(tiefe) / 2
        cu.bevel_depth = float(fase)
        cu.bevel_resolution = 4
        cu.align_x = 'CENTER'
        cu.align_y = 'CENTER'
        ob = bpy.data.objects.new('Schrift', cu)
        bpy.context.scene.collection.objects.link(ob)
        cu.materials.append(self.material('Schrift', farbe, art))
        ob.location = ort
        ob.rotation_euler = (0.0 if liegend else math.radians(90), 0.0, math.radians(float(drehung)))
        return ob

    def staub(self, anzahl=90, mitte=(0.0, 0.0, 3.0), bereich=(14.0, 10.0, 8.0), groesse=0.01, helligkeit=0.05, drift=(0.6, 0.0, 0.25), seed=7):
        """Staub im Licht: winzige helle Teilchen in einem Quader um mitte, die langsam treiben (drift in Einheiten über
        den ganzen Clip). Sie leuchten kaum selbst und zeigen sich vor allem im Licht (Fenster, Gegenlicht) und mit
        Unschärfe der Kamera. Gibt das Objekt zurück."""
        sc = bpy.context.scene
        rnd = random.Random(int(seed))
        me = bpy.data.meshes.new('Staub')
        bm = bmesh.new()
        for _ in range(max(1, min(2000, int(anzahl)))):
            r = groesse * rnd.uniform(0.5, 1.6)
            m = mathutils.Matrix.Translation(((rnd.random() - 0.5) * bereich[0], (rnd.random() - 0.5) * bereich[1], (rnd.random() - 0.5) * bereich[2]))
            bmesh.ops.create_icosphere(bm, subdivisions=1, radius=r, matrix=m)
        bm.to_mesh(me)
        bm.free()
        ob = bpy.data.objects.new('Staub', me)
        sc.collection.objects.link(ob)
        mat = self.material('Staub', '#FFF6E8', 'matt', leuchtkraft=max(0.0, float(helligkeit)))
        ob.data.materials.append(mat)
        ob.visible_shadow = False
        # Kulisse: in der 3D-Ansicht im Board würde der große Bereich das Motiv klein machen.
        ob[KULISSE] = True
        ob.location = mitte
        ob.keyframe_insert('location', frame=sc.frame_start)
        ob.location = (mitte[0] + drift[0], mitte[1] + drift[1], mitte[2] + drift[2])
        ob.keyframe_insert('location', frame=sc.frame_end)
        self.kurve(ob, 'LINEAR')
        ob.location = mitte
        return ob

    def holz(self, name='Holz', ton='#B48A5E', maserung=1.0):
        """Holz ohne Download: Maserung längs zur X-Achse (gestreckte, verzogene Bänder und feine Fasern), ruhige
        Farbunterschiede, seidenmatt lackiert. ton ist die mittlere Holzfarbe."""
        m = bpy.data.materials.new(name)
        m.use_nodes = True
        nt = m.node_tree
        p = nt.nodes.get('Principled BSDF')
        koord = nt.nodes.new('ShaderNodeTexCoord')
        abb = nt.nodes.new('ShaderNodeMapping')
        g = float(maserung)
        abb.inputs['Scale'].default_value = (0.08 * g, 1.0 * g, 1.0)
        nt.links.new(koord.outputs['Object'], abb.inputs['Vector'])
        welle = nt.nodes.new('ShaderNodeTexWave')
        welle.wave_type = 'BANDS'
        welle.bands_direction = 'Y'
        welle.inputs['Scale'].default_value = 0.9
        welle.inputs['Distortion'].default_value = 5.0
        welle.inputs['Detail'].default_value = 4.0
        welle.inputs['Detail Scale'].default_value = 1.6
        nt.links.new(abb.outputs['Vector'], welle.inputs['Vector'])
        faser_abb = nt.nodes.new('ShaderNodeMapping')
        faser_abb.inputs['Scale'].default_value = (0.4 * g, 18.0 * g, 1.0)
        nt.links.new(koord.outputs['Object'], faser_abb.inputs['Vector'])
        faser = nt.nodes.new('ShaderNodeTexNoise')
        faser.inputs['Scale'].default_value = 6.0
        faser.inputs['Detail'].default_value = 8.0
        nt.links.new(faser_abb.outputs['Vector'], faser.inputs['Vector'])
        summe = nt.nodes.new('ShaderNodeMath')
        summe.operation = 'MULTIPLY_ADD'
        nt.links.new(welle.outputs['Fac'], summe.inputs[0])
        summe.inputs[1].default_value = 0.7
        nt.links.new(faser.outputs['Fac'], summe.inputs[2])
        rampe = nt.nodes.new('ShaderNodeValToRGB')
        basis = hex_linear(ton)
        e0, e1 = rampe.color_ramp.elements[0], rampe.color_ramp.elements[1]
        e0.position, e1.position = 0.35, 1.05
        e0.color = tuple(c * 0.62 for c in basis[:3]) + (1.0,)
        e1.color = tuple(min(1.0, c * 1.12) for c in basis[:3]) + (1.0,)
        nt.links.new(summe.outputs[0], rampe.inputs['Fac'])
        nt.links.new(rampe.outputs['Color'], p.inputs['Base Color'])
        p.inputs['Roughness'].default_value = 0.38
        setze_eingang(p, ('Coat Weight', 'Clearcoat'), 0.2)
        setze_eingang(p, ('Coat Roughness', 'Clearcoat Roughness'), 0.25)
        bump = nt.nodes.new('ShaderNodeBump')
        bump.inputs['Strength'].default_value = 0.05
        nt.links.new(faser.outputs['Fac'], bump.inputs['Height'])
        nt.links.new(bump.outputs['Normal'], p.inputs['Normal'])
        return m

    def _tasse(self, ort, farbe='#F4F2EE'):
        sc = bpy.context.scene
        me = bpy.data.meshes.new('Tasse')
        bm = bmesh.new()
        profil = [(0.0, 0.0), (0.72, 0.0), (0.8, 0.06), (0.85, 1.85), (0.78, 1.88), (0.74, 0.2), (0.0, 0.18)]
        rand = [bm.verts.new((r, 0.0, z)) for r, z in profil]
        kanten = [bm.edges.new((rand[i], rand[i + 1])) for i in range(len(rand) - 1)]
        bmesh.ops.spin(bm, geom=rand + kanten, cent=(0, 0, 0), axis=(0, 0, 1), angle=math.radians(360), steps=48, use_duplicate=False)
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
        bm.to_mesh(me)
        bm.free()
        for poly in me.polygons:
            poly.use_smooth = True
        tasse = bpy.data.objects.new('Tasse', me)
        sc.collection.objects.link(tasse)
        keramik = self.material('Keramik', farbe, 'glanz', rauheit=0.12)
        tasse.data.materials.append(keramik)
        cu = bpy.data.curves.new('Henkel', 'CURVE')
        cu.dimensions = '3D'
        cu.bevel_depth = 0.085
        cu.bevel_resolution = 4
        sp = cu.splines.new('BEZIER')
        sp.bezier_points.add(2)
        for bp, p in zip(sp.bezier_points, ((0.82, 0.0, 1.5), (1.32, 0.0, 1.0), (0.82, 0.0, 0.45))):
            bp.co = p
            bp.handle_left_type = bp.handle_right_type = 'AUTO'
        henkel = bpy.data.objects.new('Henkel', cu)
        sc.collection.objects.link(henkel)
        cu.materials.append(keramik)
        henkel.parent = tasse
        kaffee_me = bpy.data.meshes.new('Kaffee')
        bm = bmesh.new()
        bmesh.ops.create_circle(bm, cap_ends=True, segments=48, radius=0.76)
        bm.to_mesh(kaffee_me)
        bm.free()
        kaffee = bpy.data.objects.new('Kaffee', kaffee_me)
        sc.collection.objects.link(kaffee)
        kaffee.location = (0.0, 0.0, 1.62)
        kaffee.parent = tasse
        kaffee.data.materials.append(self.material('Kaffee', '#2A160B', 'glanz', rauheit=0.08))
        tasse.location = ort
        return tasse

    def _notizbuch(self, ort, drehung, farbe='#1F2A3A'):
        sc = bpy.context.scene
        leer = bpy.data.objects.new('Notizbuch', None)
        sc.collection.objects.link(leer)
        deckel = platte('Notizbuch', 3.0, 4.2, 0.26, 0.12, fase=0.03)
        deckel.rotation_euler = (math.radians(90), 0.0, 0.0)
        deckel.location = (0.0, 0.0, 0.13)
        deckel.parent = leer
        deckel.data.materials.append(self.material('Einband', farbe, 'softplastik', rauheit=0.7))
        seiten = platte('Seiten', 2.92, 4.12, 0.2, 0.1)
        seiten.rotation_euler = (math.radians(90), 0.0, 0.0)
        seiten.location = (0.06, 0.0, 0.13)
        seiten.scale = (1.0, 1.0, 1.04)
        seiten.parent = leer
        seiten.data.materials.append(self._papier_material('Seiten', '#F3EFE6'))
        gummi = platte('Gummiband', 0.14, 4.26, 0.3, 0.0)
        gummi.rotation_euler = (math.radians(90), 0.0, 0.0)
        gummi.location = (1.1, 0.0, 0.13)
        gummi.parent = leer
        gummi.data.materials.append(self.material('Gummiband', '#111318', 'matt'))
        leer.location = ort
        leer.rotation_euler = (0.0, 0.0, math.radians(drehung))
        return leer

    def _stift(self, ort, drehung, farbe='#16181D'):
        sc = bpy.context.scene
        leer = bpy.data.objects.new('Stift', None)
        sc.collection.objects.link(leer)
        schaft = zylinder('Stift', 0.1, 2.5)
        schaft.rotation_euler = (0.0, 0.0, math.radians(90))
        schaft.location = (0.0, 0.0, 0.1)
        schaft.parent = leer
        schaft.data.materials.append(self.material('Stiftschaft', farbe, 'glanz'))
        me = bpy.data.meshes.new('Spitze')
        bm = bmesh.new()
        bmesh.ops.create_cone(bm, cap_ends=True, segments=32, radius1=0.1, radius2=0.012, depth=0.36, matrix=mathutils.Matrix.Rotation(math.radians(-90), 4, 'Y'))
        bm.to_mesh(me)
        bm.free()
        spitze = bpy.data.objects.new('Spitze', me)
        sc.collection.objects.link(spitze)
        spitze.location = (-1.43, 0.0, 0.1)
        spitze.parent = leer
        spitze.data.materials.append(self.material('Spitze', '#C9CDD3', 'chrom'))
        leer.location = ort
        leer.rotation_euler = (0.0, 0.0, math.radians(drehung))
        return leer

    def _stiftebecher(self, ort, farbe='#2B2F36'):
        sc = bpy.context.scene
        becher = zylinder('Stiftebecher', 0.78, 2.0)
        becher.rotation_euler = (math.radians(90), 0.0, 0.0)
        becher.location = (ort[0], ort[1], ort[2] + 1.0)
        becher.data.materials.append(self.material('Becher', farbe, 'metall', rauheit=0.45))
        rnd = random.Random(3)
        for i, ton in enumerate(('#E8B04A', '#0A84FF', '#F2F2F2')):
            st = zylinder('Bleistift %d' % (i + 1), 0.08, 2.6)
            st.rotation_euler = (math.radians(90 + rnd.uniform(-12, 12)), math.radians(rnd.uniform(-12, 12)), 0.0)
            st.location = (ort[0] + (i - 1) * 0.28, ort[1] + rnd.uniform(-0.2, 0.2), ort[2] + 1.9)
            st.data.materials.append(self.material('Bleistift %d' % (i + 1), ton, 'plastik'))
        return becher

    def schreibtisch(self, breite=30.0, tiefe=16.0, holz=None, holz_ton='#B48A5E', requisiten=True, papier_bild=None, pflanze=None, akzent='#0A84FF', wand='#D9D1C5', abstand=1.0, seed=3):
        """Schreibtisch als Set: Tischplatte (Holz ohne Download oder Poly-Haven-Textur holz=ID), dazu Blätter mit
        Druck, Notizbuch, Stift, Tasse mit Kaffee, Stiftebecher und optional eine Pflanze von Poly Haven (pflanze=ID).
        wand (Hex oder None): Wand hinter dem Tisch, damit über der Kante kein leerer Raum bleibt. Die Requisiten liegen
        so, dass sie im Hochformat bei einem Handy in der Mitte am Bildrand angeschnitten sind; abstand (1 bis 2)
        rückt sie für Totalen oder Querformat nach außen.
        Die Mitte (x 0, y 0) bleibt frei fürs Motiv (z. B. ein liegendes Handy). Licht setzt du dazu (fensterlicht,
        hdri). Gibt alle Teile als dict zurück, 'platz' ist die freie Mitte."""
        rnd = random.Random(int(seed))
        teile = {'platz': (0.0, 0.0, 0.0)}
        platte_ob = platte('Tischplatte', breite, tiefe, 0.7, 0.4, fase=0.06)
        platte_ob.rotation_euler = (math.radians(90), 0.0, 0.0)
        platte_ob.location = (0.0, 0.0, -0.35)
        if holz:
            self.pbr(platte_ob, holz, groesse=8.0)
        else:
            platte_ob.data.materials.append(self.holz('Tischplatte', holz_ton))
        # Kulisse: in der 3D-Ansicht im Board zählen nur die Requisiten und das Motiv.
        platte_ob[KULISSE] = True
        teile['tisch'] = platte_ob
        if wand:
            w = platte('Wand hinter dem Tisch', breite * 3, 44.0, 0.4, 0.0)
            w.location = (0.0, tiefe / 2 + 0.8, 18.0)
            w.data.materials.append(self.material('Wand hinter dem Tisch', wand, 'matt'))
            w[KULISSE] = True
            teile['wand'] = w
        if not requisiten:
            return teile
        f = float(abstand)
        teile['papier'] = [
            self.papier(ort=(-3.9 * f, -1.9 * f, 0.0), drehung=rnd.uniform(8, 16), bild=papier_bild, seed=seed, akzent=akzent),
            self.papier(ort=(-3.3 * f, -0.9 * f, 0.03), drehung=rnd.uniform(-10, -4), seed=seed + 1, akzent=akzent, ecke=0.35),
        ]
        teile['notizbuch'] = self._notizbuch((3.9 * f, 2.3 * f, 0.0), rnd.uniform(-18, -8))
        teile['stift'] = self._stift((2.7 * f, -3.2 * f, 0.0), rnd.uniform(20, 35))
        teile['tasse'] = self._tasse((-3.4 * f, 3.9 * f, 0.0))
        teile['becher'] = self._stiftebecher((4.4 * f, 6.0 * f, 0.0))
        if pflanze:
            teile['pflanze'] = self.requisite(pflanze, ort=(-6.0 * f, 6.8 * f, 0.0), hoehe=9.0)
        return teile

    def fensterlicht(self, richtung='links', staerke=1.0, farbe='#FFE9CF', sprossen=True, mitte=(0.0, 0.0, 0.0), hoehe=40.0, weich=2.5, fuell=1.0):
        """Licht wie durch ein Fenster: Sonne fällt schräg durch eine Fensteröffnung, auf dem Set liegt ein heller
        Fleck in Fensterform mit den Schatten der Sprossen, der Rest liegt im weichen Fülllicht (fuell). richtung:
        links, rechts, hinten (woher das Licht kommt); hoehe: Sonnenhöhe in Grad; weich: Weichheit der Schattenkanten.
        Gibt die Teile als dict zurück ('sonne', 'fenster', 'fuell')."""
        sc = bpy.context.scene
        az = {'links': 200.0, 'rechts': -20.0, 'hinten': 110.0}.get(str(richtung), 200.0)
        h, a = math.radians(float(hoehe)), math.radians(az)
        # Richtung zur Sonne (vom Set aus).
        zur_sonne = mathutils.Vector((math.cos(h) * math.cos(a), math.cos(h) * math.sin(a), math.sin(h)))
        so = bpy.data.lights.new('Fenstersonne', 'SUN')
        so.energy = 5.0 * float(staerke)
        so.angle = math.radians(float(weich))
        so.color = hex_linear(farbe)[:3]
        sob = bpy.data.objects.new('Fenstersonne', so)
        sc.collection.objects.link(sob)
        sob.rotation_euler = (-zur_sonne).to_track_quat('-Z', 'Y').to_euler()
        teile = {'sonne': sob}
        # Fensterwand zwischen Sonne und Set: große Fläche mit Öffnung (12 × 15) und Sprossenkreuz.
        me = bpy.data.meshes.new('Fensteroeffnung')
        bm = bmesh.new()
        A, fb, fh, st = 90.0, 6.0, 7.5, 0.35
        rechtecke = [(-A, A, fh, A), (-A, A, -A, -fh), (-A, -fb, -fh, fh), (fb, A, -fh, fh)]
        if sprossen:
            rechtecke += [(-st, st, -fh, fh), (-fb, fb, -st, st)]
        for x0, x1, y0, y1 in rechtecke:
            bm.faces.new([bm.verts.new(v) for v in ((x0, y0, 0), (x1, y0, 0), (x1, y1, 0), (x0, y1, 0))])
        bm.to_mesh(me)
        bm.free()
        wand = bpy.data.objects.new('Fensteroeffnung', me)
        sc.collection.objects.link(wand)
        wand.location = mathutils.Vector(mitte) + zur_sonne * 14.0
        wand.rotation_euler = zur_sonne.to_track_quat('Z', 'Y').to_euler()
        wand.data.materials.append(self.material('Fensteroeffnung', '#000000', 'matt'))
        for attr in ('visible_camera', 'visible_glossy', 'visible_diffuse', 'visible_transmission', 'visible_volume_scatter'):
            if hasattr(wand, attr):
                setattr(wand, attr, False)
        wand[KULISSE] = True
        teile['fenster'] = wand
        fd = bpy.data.lights.new('Fülllicht', 'AREA')
        fd.size = 24.0
        fd.energy = 2600 * float(fuell) * float(staerke)
        fd.color = (0.88, 0.93, 1.0)
        fo = bpy.data.objects.new('Fülllicht', fd)
        sc.collection.objects.link(fo)
        fo.location = (mitte[0] - zur_sonne.x * 10.0, mitte[1] - 16.0, mitte[2] + 14.0)
        fo.rotation_euler = (mathutils.Vector(mitte) - fo.location).to_track_quat('-Z', 'Y').to_euler()
        teile['fuell'] = fo
        # Die Fensterwand hält nur die Sonne ab: für das Fülllicht wirft sie keinen Schatten (Schatten-Verknüpfung).
        try:
            ohne = bpy.data.collections.new('Ohne Fensterwand')
            ohne.objects.link(wand)
            for eintrag in ohne.collection_objects:
                eintrag.light_linking.link_state = 'EXCLUDE'
            fo.light_linking.blocker_collection = ohne
        except Exception:
            pass
        try:
            sc.view_settings.look = 'AgX - Punchy'
        except Exception:
            pass
        return teile

    def raum(self, breite=60.0, tiefe=40.0, hoehe=30.0, wand='#E9E3DA', boden=None, boden_ton='#9C6B43', fenster=True, strahlen=0.0, sonne='#FFE2B8', staerke=1.0):
        """Raum als Set: Boden (Holz ohne Download oder Poly-Haven-Textur boden=ID), Rückwand und linke Wand mit
        Fenster; Sonne fällt herein (Lichtfleck mit Sprossenschatten auf Boden und Rückwand, wie bei fensterlicht). strahlen (0 bis 1)
        macht das Licht im Raum sichtbar (Dunst). Mitte des Bodens bei (0, 0, 0). Gibt die Teile als dict zurück."""
        sc = bpy.context.scene
        teile = {}
        bo = platte('Boden', breite, tiefe, 0.4, 0.0)
        bo.rotation_euler = (math.radians(90), 0.0, 0.0)
        bo.location = (0.0, 0.0, -0.2)
        if boden:
            self.pbr(bo, boden, groesse=10.0)
        else:
            bo.data.materials.append(self.holz('Boden', boden_ton))
        teile['boden'] = bo
        wmat = self.material('Wand', wand, 'matt')
        hinten = platte('Rückwand', breite, hoehe, 0.6, 0.0)
        hinten.location = (0.0, tiefe / 2, hoehe / 2)
        hinten.data.materials.append(wmat)
        teile['rueckwand'] = hinten
        me = bpy.data.meshes.new('Linke Wand')
        bm = bmesh.new()
        # Wand in der YZ-Ebene bei x = -breite/2 mit Fensteröffnung (Breite 14, Höhe 16, Unterkante 8).
        fy0, fy1, fz0, fz1 = -4.0, 10.0, 8.0, 24.0
        y0, y1 = -tiefe / 2, tiefe / 2
        for a0, a1, b0, b1 in ((y0, fy0, 0, hoehe), (fy1, y1, 0, hoehe), (fy0, fy1, 0, fz0), (fy0, fy1, fz1, hoehe)):
            vs = [bm.verts.new((-breite / 2, a, b)) for a, b in ((a0, b0), (a1, b0), (a1, b1), (a0, b1))]
            bm.faces.new(vs)
        if fenster:
            s = 0.5
            for a0, a1, b0, b1 in (((fy0 + fy1) / 2 - s / 2, (fy0 + fy1) / 2 + s / 2, fz0, fz1), (fy0, fy1, (fz0 + fz1) / 2 - s / 2, (fz0 + fz1) / 2 + s / 2)):
                vs = [bm.verts.new((-breite / 2 + 0.1, a, b)) for a, b in ((a0, b0), (a1, b0), (a1, b1), (a0, b1))]
                bm.faces.new(vs)
        bm.to_mesh(me)
        bm.free()
        links = bpy.data.objects.new('Linke Wand', me)
        sc.collection.objects.link(links)
        dicke = links.modifiers.new('Dicke', 'SOLIDIFY')
        dicke.thickness = 0.6
        links.data.materials.append(wmat)
        teile['linke_wand'] = links
        for ob in (bo, hinten, links):
            ob[KULISSE] = True
        # Licht: die Wände werfen keinen Sonnenschatten, das Fensterlicht (Sonne durch eine Öffnung mit Sprossen)
        # legt den Lichtfleck auf Boden und Rückwand; dazu weiches Raumlicht von der Kameraseite.
        for ob in (hinten, links):
            if hasattr(ob, 'visible_shadow'):
                ob.visible_shadow = False
        fl = self.fensterlicht('links', staerke=float(staerke), farbe=sonne, mitte=(-breite * 0.12, tiefe * 0.1, 0.0), hoehe=34.0, fuell=0.4) if fenster else {}
        teile.update({'sonne': fl.get('sonne'), 'fenster': fl.get('fenster')})
        rd = bpy.data.lights.new('Raumlicht', 'AREA')
        rd.size = 30.0
        rd.energy = 7000 * float(staerke)
        rd.color = (1.0, 0.97, 0.93)
        ro = bpy.data.objects.new('Raumlicht', rd)
        sc.collection.objects.link(ro)
        ro.location = (breite * 0.15, -tiefe / 2 - 6.0, hoehe * 0.55)
        ro.rotation_euler = (mathutils.Vector((0.0, 0.0, hoehe * 0.25)) - ro.location).to_track_quat('-Z', 'Y').to_euler()
        teile['raumlicht'] = ro
        welt = sc.world or bpy.data.worlds.new('Welt')
        sc.world = welt
        welt.use_nodes = True
        hg = welt.node_tree.nodes.get('Background')
        # Hat das Skript schon ein HDRI gesetzt (baxos.hdri), bleibt die Welt, wie sie ist.
        if hg and not welt.get('baxos_hdri'):
            hg.inputs[0].default_value = hex_linear('#1A1D24')
            hg.inputs[1].default_value = 0.35
        if strahlen:
            me = bpy.data.meshes.new('Dunst')
            bm = bmesh.new()
            bmesh.ops.create_cube(bm, size=1.0)
            bm.to_mesh(me)
            bm.free()
            dunst = bpy.data.objects.new('Dunst', me)
            sc.collection.objects.link(dunst)
            dunst.scale = (breite, tiefe, hoehe)
            dunst.location = (0.0, 0.0, hoehe / 2)
            m = bpy.data.materials.new('Dunst')
            m.use_nodes = True
            nt = m.node_tree
            nt.nodes.remove(nt.nodes.get('Principled BSDF'))
            vol = nt.nodes.new('ShaderNodeVolumePrincipled')
            vol.inputs['Density'].default_value = 0.012 * float(strahlen)
            nt.links.new(vol.outputs[0], nt.nodes.get('Material Output').inputs['Volume'])
            dunst.data.materials.append(m)
            dunst[KULISSE] = True
            teile['dunst'] = dunst
        try:
            sc.view_settings.look = 'AgX - Punchy'
        except Exception:
            pass
        return teile

    def _hauptmotiv(self):
        """Eckpunkte des Hauptmotivs im aktuellen Bild (für die Qualitätsliste): Ziel der Kamerafahrt, sonst die Handys,
        sonst alle sichtbaren Formen ohne Kulisse, aber nur ohne Set oder bei durchsichtigem Hintergrund (ein volles Set
        darf randvoll sein). Leer = kein Hauptmotiv bekannt."""
        sc = bpy.context.scene
        ziel = None
        rig = getattr(self, '_kamera_rig', None)
        if rig is not None:
            try:
                ziel = rig[2].parent
            except ReferenceError:
                ziel = None
        if ziel is not None or self._handys:
            return self._motiv_ecken(ziel)
        if any(o.get(KULISSE) for o in sc.objects) and not sc.render.film_transparent:
            return []
        return szene_motiv_ecken(sc)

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


def nachpruefen(erlaubt, pfade=True, eingepackt=frozenset()):
    """Fehler, wenn die Szene etwas enthält, das Dateien liest oder Code ausführt. pfade=False: Bilder und
    Schriften nicht gegen die Freigabe prüfen (in der gespeicherten Szene sind sie eingepackt). eingepackt: Zeiger
    von Bildern, die ein Modell (baxos.modell) oder Blendkit-Bauteil eingebettet mitbrachte; solange sie eingepackt
    sind, gelten sie."""
    fehler = []
    for t in list(bpy.data.texts):
        bpy.data.texts.remove(t)
    if len(bpy.data.libraries):
        fehler.append('Die Szene verknüpft andere .blend-Dateien. Das ist nicht erlaubt.')
    for im in (bpy.data.images if pfade else []):
        if im.source in ('GENERATED', 'VIEWER') or im.type in ('RENDER_RESULT', 'COMPOSITING'):
            continue
        # Eingepackt von einem Bauteil: gilt nur als einzelnes Bild ohne Pfad (eine Bildfolge läse von der Platte).
        if im.packed_file and im.as_pointer() in eingepackt and im.source == 'FILE' and not im.filepath and not any(pf.filepath for pf in im.packed_files):
            continue
        if not im.filepath or norm(bpy.path.abspath(im.filepath)) not in erlaubt:
            fehler.append('Das Bild „%s“ kommt nicht aus dem Board. Bilder nur mit baxos.bild(karte).' % im.name)
    for f in (bpy.data.fonts if pfade else []):
        if f.packed_file and f.as_pointer() in eingepackt:
            continue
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
    # Knotenbäume in Materialien und Welten sind keine eigenen Einträge in bpy.data: ihre Treiber extra prüfen.
    for item in list(alle_ids()) + [b for b in knotenbaeume() if b not in set(bpy.data.node_groups)]:
        ad = getattr(item, 'animation_data', None)
        if not ad:
            continue
        for d in ad.drivers:
            if d.driver.type == 'SCRIPTED' and not d.driver.is_simple_expression:
                fehler.append('Treiber mit Python-Ausdruck an „%s“ sind nicht erlaubt.' % item.name)
    # Simulations-Caches aus fremden Ordnern (das Skript kann use_external nicht setzen, eine angehängte Datei schon).
    for pc, wo in punkt_caches():
        if pc.use_external:
            fehler.append('Der Cache an „%s“ liest aus einem fremden Ordner. Das ist nicht erlaubt.' % wo)
    return fehler


def punkt_caches():
    """Alle Punkt-Caches der Szene (Partikel, Stoff, Softbody, Dynamic Paint, Rigid Body) mit dem Namen des Besitzers."""
    for o in bpy.data.objects:
        for ps in getattr(o, 'particle_systems', []):
            yield ps.point_cache, o.name
        for mod in getattr(o, 'modifiers', []):
            pc = getattr(mod, 'point_cache', None)
            if pc is not None:
                yield pc, o.name
            if mod.type == 'DYNAMIC_PAINT' and mod.canvas_settings:
                for fl in mod.canvas_settings.canvas_surfaces:
                    yield fl.point_cache, o.name
    for sc in bpy.data.scenes:
        rbw = sc.rigidbody_world
        if rbw is not None and rbw.point_cache is not None:
            yield rbw.point_cache, sc.name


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


FORMEN = ('MESH', 'CURVE', 'FONT', 'SURFACE', 'META')
# Namen, die nach Kulisse klingen, auch ohne Markierung (eigene Böden und Wände im Skript): deutsche Wortanfänge
# (Bodenplatte, Wandfläche) und englische ganze Wörter (nicht „Wallet“).
KULISSE_ANFANG = ('boden', 'wand', 'hintergrund', 'hohlkehle', 'himmel', 'rückwand')
KULISSE_WORT = ('floor', 'ground', 'wall', 'backdrop', 'sky', 'background')
# Kulisse, die im durchsichtigen Clip nicht als Fläche stört (Lichtstaub, Dunst).
KULISSE_LUFT = ('staub', 'dunst')


def kulisse_name(name):
    """Klingt der Name nach Boden, Wand oder Hintergrund?"""
    woerter = ''.join(z if z.isalnum() else ' ' for z in name.lower()).split()
    return any(w.startswith(KULISSE_ANFANG) or w in KULISSE_WORT for w in woerter)


def gerendert(ob):
    """Wird das Objekt gerendert (selbst und seine Sammlungen nicht ausgeblendet)?"""
    if ob.hide_render:
        return False
    return not any(getattr(c, 'hide_render', False) for c in ob.users_collection)


def szene_motiv_ecken(sc):
    """
    Eckpunkte (Welt) aller sichtbaren Formen ohne Kulisse: nicht markiert, kein Boden oder keine Wand im Namen,
    keine Schattenfläche, keine flache Riesenplatte (ungemarkierter Boden). Leer, wenn nichts bleibt.
    """
    teile = []
    for ob in sc.objects:
        if ob.type not in FORMEN or not gerendert(ob) or ob.get(KULISSE):
            continue
        if getattr(ob, 'is_shadow_catcher', False) or getattr(ob, 'is_holdout', False):
            continue
        if kulisse_name(ob.name):
            continue
        ecken = [ob.matrix_world @ mathutils.Vector(e) for e in ob.bound_box]
        mass = [max(p[i] for p in ecken) - min(p[i] for p in ecken) for i in range(3)]
        teile.append((ecken, max(mass), min(mass)))
    if len(teile) > 1:
        groessen = sorted(t[1] for t in teile)
        mitte = groessen[len(groessen) // 2]
        # Flache Platte, viel größer als der Rest: Boden oder Hintergrund ohne Markierung.
        rest = [t for t in teile if not (t[1] > 4 * mitte and t[2] < 0.02 * t[1])]
        teile = rest or teile
    return [p for t in teile for p in t[0]]


def szene_mitte(sc, bild):
    """Mitte der Hüllbox aller sichtbaren Formen ohne Kulisse im Bild bild. None, wenn keine da sind."""
    jetzt = sc.frame_current
    try:
        sc.frame_set(bild)
        bpy.context.view_layer.update()
        ecken = szene_motiv_ecken(sc)
    finally:
        sc.frame_set(jetzt)
    if not ecken:
        return None
    return mathutils.Vector([(min(p[i] for p in ecken) + max(p[i] for p in ecken)) / 2 for i in range(3)])


def motiv_hoehen(sc, ecken_fn):
    """Anteil der Bildhöhe, den das Motiv aus Sicht der Kamera einnimmt, am Anfang, in der Mitte und am Ende."""
    from bpy_extras.object_utils import world_to_camera_view
    cam = sc.camera
    if cam is None or ecken_fn is None:
        return []
    jetzt = sc.frame_current
    werte = []
    try:
        for k in (1, 3, 5):
            sc.frame_set(int(round(sc.frame_start + (sc.frame_end - sc.frame_start) * k / 6.0)))
            ecken = ecken_fn()
            if not ecken:
                continue
            ys = [v.y for v in (world_to_camera_view(sc, cam, p) for p in ecken) if v.z > 0]
            if ys:
                werte.append(max(ys) - min(ys))
    finally:
        sc.frame_set(jetzt)
    return werte


def warnungen_fuer(sc, hauptmotiv=None):
    """Hinweise zur fertigen Szene. hauptmotiv: Funktion, die die Eckpunkte des Hauptmotivs im aktuellen Bild liefert."""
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
        w.append('Transparenter Hintergrund: blender_render liefert ein WebM mit Alpha, das Content in Remotion über Motion-Design legt. Nur wenn ffmpeg kein WebM schreiben kann, wird es ein MP4 mit schwarzem Hintergrund.')
        kulisse = [o.name for o in sc.objects if o.type in FORMEN and gerendert(o) and (o.get(KULISSE) or kulisse_name(o.name)) and not getattr(o, 'is_shadow_catcher', False) and not getattr(o, 'is_holdout', False) and not any(n in o.name.lower() for n in KULISSE_LUFT)]
        if kulisse:
            w.append('Durchsichtiger Hintergrund mit Kulisse im Bild (%s): Boden, Hohlkehle, Tisch oder Wände erscheinen im durchsichtigen Clip als Fläche statt freier Figur. studio(boden=False) bzw. produktlicht(boden=False) nehmen oder die Kulisse ausblenden (hide_render = True); Schatten nur auf einer Schattenfläche (is_shadow_catcher).' % ', '.join(kulisse[:4]))
    try:
        hoehen = motiv_hoehen(sc, hauptmotiv)
    except Exception:
        hoehen = []
    if hoehen and max(hoehen) < 0.40:
        w.append('Motiv zu klein: Es füllt aus Sicht der Kamera höchstens %d %% der Bildhöhe (Ziel 60 bis 75 %%). Näher heran (kamerafahrt ohne abstand, fuellen 0.7) oder größere Brennweite.' % round(max(hoehen) * 100))
    if hoehen and max(hoehen) > 0.95:
        w.append('Motiv zu groß: In einem Teil des Clips füllt es %d %% der Bildhöhe oder ragt aus dem Bild (Ziel 60 bis 75 %%, oben und unten Platz für Text). Weiter weg oder fuellen kleiner, außer der Auftrag will es so nah.' % round(max(hoehen) * 100))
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
    erlaubt = {norm(p) for p in list(helfer._bilder.values()) + list(helfer._schriften.values()) + ph_dateien(helfer._polyhaven, auftrag.get('polyhaven_dir'))}
    fehler = nachpruefen(erlaubt, eingepackt=frozenset(helfer._eingepackt)) + grenzen_pruefen(sc)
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
    ergebnis['warnungen'] = warnungen_fuer(sc, helfer._hauptmotiv) + list(helfer._hinweise)
    if helfer._quellen:
        ergebnis['info']['polyhaven'] = sorted(helfer._quellen)
    if helfer._bk_quellen:
        ergebnis['info']['blendkit'] = sorted(helfer._bk_quellen)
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
    bk = [o for o in sc.objects if von_blendkit(o)]
    frei = [o for o in sc.objects if o.type not in ('CAMERA', 'LIGHT') and o not in bk]
    motiv = [o for o in frei if not o.get(KULISSE)] or frei
    if not motiv:
        raise ValueError('In der Szene ist nur etwas von Blendkit, das kommt nicht in eine .glb (Lizenz)')
    for o in sc.objects:
        try:
            o.select_set(o in motiv)
        except Exception:
            pass
    hinweise = []
    # Materialien und Texturen von Blendkit auf eigenen Formen: in der .glb nur als schlichte Farbe.
    # Die .blend ist schon gespeichert, die Änderung bleibt in diesem Lauf.
    ersatz = {}
    for o in motiv:
        for slot in getattr(o, 'material_slots', []):
            m = slot.material
            if m is not None and material_von_blendkit(m):
                if m not in ersatz:
                    e = bpy.data.materials.new('Ersatz ' + m.name[:50])
                    e.diffuse_color = m.diffuse_color
                    e.use_nodes = True
                    p = e.node_tree.nodes.get('Principled BSDF')
                    if p:
                        p.inputs['Base Color'].default_value = m.diffuse_color
                    ersatz[m] = e
                slot.material = ersatz[m]
    if bk:
        hinweise.append('Bauteile von Blendkit fehlen in der .glb (%d Objekte; Lizenz: nur in Bildern und Videos).' % len(bk))
    if ersatz:
        hinweise.append('Materialien von Blendkit sind in der .glb nur schlichte Farben (Lizenz).')
    bpy.ops.export_scene.gltf(filepath=ziel, export_format='GLB', export_apply=True, export_animations=True, export_cameras=False, export_lights=False, use_selection=True)
    if offen:
        hinweise.append('Diese Objekte ließen sich nicht in Netze umwandeln und fehlen im .glb: %s.' % ', '.join(offen[:8]))
    return hinweise


def von_blendkit(o):
    """Objekt von Blendkit: selbst markiert, seine Daten (Netz) markiert, oder es zeigt eine Sammlung mit solchen."""
    if o.get(BLENDKIT) or (o.data is not None and o.data.get(BLENDKIT)):
        return True
    if o.instance_type == 'COLLECTION' and o.instance_collection is not None:
        return any(von_blendkit(k) for k in o.instance_collection.all_objects)
    return False


def material_von_blendkit(m):
    """Material von Blendkit oder eines, das ein Bild oder eine Knotengruppe von Blendkit nutzt."""
    return bool(m.get(BLENDKIT)) or baum_von_blendkit(getattr(m, 'node_tree', None), set())


def baum_von_blendkit(baum, gesehen):
    if baum is None or baum in gesehen:
        return False
    if baum.get(BLENDKIT):
        return True
    gesehen.add(baum)
    for k in baum.nodes:
        bild = getattr(k, 'image', None)
        if bild is not None and bild.get(BLENDKIT):
            return True
        if baum_von_blendkit(getattr(k, 'node_tree', None), gesehen):
            return True
    return False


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
