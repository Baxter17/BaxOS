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

MIN_VERSION = (4, 2, 0)
# Eigenschaft für Kulisse (Hohlkehle, Wand, Boden): nicht im .glb und nicht in der 3D-Ansicht im Board.
KULISSE = 'baxos_kulisse'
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


class Helfer:
    """Was ein Skript über „baxos“ bekommt. Interna liegen in Attributen mit Unterstrich (für Skripte gesperrt)."""

    def __init__(self, job):
        self._job = job
        self._bilder = {k: v for k, v in (job.get('bilder') or {}).items()}
        self._modelle = {k: v for k, v in (job.get('modelle') or {}).items()}
        self._schriften = {k: v for k, v in (job.get('schriften') or {}).items()}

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
            # Profil: Boden nach vorn, Bogen, Wand nach oben; dann in X ausziehen.
            punkte = [(0, -40, 0), (0, -2, 0)]
            for i in range(1, 12):
                w = (math.pi / 2) * i / 12
                punkte.append((0, -2 + 6 * math.sin(w), 6 - 6 * math.cos(w)))
            punkte.append((0, 4, 6))
            punkte.append((0, 4, 40))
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
        haupt, fuell, kante, groesse = stufen.get(str(licht).lower(), stufen['weich'])
        # Hauptlicht leicht warm, Kante leicht kühl: wirkt wie ein echtes Studio statt grau.
        for name, energie, ort, ton in (('Hauptlicht', haupt, (-4, -5, 6), (1.0, 0.95, 0.9)), ('Fülllicht', fuell, (5, -4, 3), (1.0, 1.0, 1.0)), ('Kantenlicht', kante, (0, 5, 7), (0.9, 0.94, 1.0))):
            ld = bpy.data.lights.new(name, 'AREA')
            ld.energy = energie * float(staerke)
            ld.size = groesse
            ld.color = ton
            lo = bpy.data.objects.new(name, ld)
            sc.collection.objects.link(lo)
            lo.location = ort
            richtung = mathutils.Vector((0, 0, 0.8)) - mathutils.Vector(ort)
            lo.rotation_euler = richtung.to_track_quat('-Z', 'Y').to_euler()
            teile['licht'].append(lo)
        return teile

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
    bpy.ops.file.pack_all()
    bpy.ops.wm.save_as_mainfile(filepath=auftrag['blend'], compress=True)
    ergebnis['info'].update(szene_info(sc))
    ergebnis['warnungen'] = warnungen_fuer(sc)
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
    for i, b in enumerate(bilder):
        ziel = os.path.join(auftrag['ordner'], 'probe_%02d_%04d.png' % (i + 1, b))
        zeiten.append(rendere_bild(sc, ziel, b, skala))
        pfade.append(ziel)
    k = os.path.join(auftrag['ordner'], 'kachel.png')
    kachel(pfade, k)
    ergebnis['bilder'] = [k] + pfade
    ergebnis['info'].update(szene_info(sc))
    ergebnis['info']['probe_bilder'] = bilder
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
