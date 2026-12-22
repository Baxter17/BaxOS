"""
Gemeinsame Helfer für runner.py, wetter.py und stile.py: Farben, Material-Eingänge, Mischknoten, F-Kurven und einfache
Körper. Gleich für Blender 4.2 bis 5.x. Kein Teil des Skripts der Teams (dort heißt alles baxos.…).
"""

import math

import bmesh
import bpy
import mathutils

# Eigenschaft für Kulisse (Hohlkehle, Wand, Boden): nicht im .glb und nicht in der 3D-Ansicht im Board.
KULISSE = 'baxos_kulisse'
# Marke für alles, was von Blendkit kam (Lizenz: nie in eine .glb).
BLENDKIT = 'baxos_blendkit'
# Bauschritt, zu dem ein Objekt gehört (6 Nebel, 7 Regen): davor blendet die Prüfansicht es aus.
SCHRITT = 'baxos_schritt'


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
