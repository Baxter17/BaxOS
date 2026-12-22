"""
Bausteine für Außenszenen mit Stimmung (Teil von baxos im Skript): Oberflächen ohne Download, nasser Boden mit Pfützen
und Regenringen, Straßenlaterne, leuchtendes Fenster, Nebel, Regen und Nachbearbeitung.

Maßstab: 1 Einheit = 1 m (Häuser, Straßen, Blendkit). Im Handy-Maßstab (1 Einheit ≈ 5 cm) überall massstab=20.
Alles läuft gleich in Blender 4.2 bis 5.x; wo sich die Versionen unterscheiden, steht es dabei.
"""

import math
import random

import bmesh
import bpy
import mathutils

from werkzeug import KULISSE, SCHRITT, fcurves_von, hex_linear, mix_aus, mix_ein, mix_farbe, setze_eingang

MAX_TROPFEN = 6000


def _knoten(nt, art, **werte):
    k = nt.nodes.new(art)
    for name, wert in werte.items():
        setattr(k, name, wert)
    return k


def _rechne(nt, op, a, b=None, c=None, begrenzt=False):
    """Rechenknoten: a, b, c sind Zahlen oder Ausgänge. Gibt den Ausgang zurück."""
    m = nt.nodes.new('ShaderNodeMath')
    m.operation = op
    m.use_clamp = begrenzt
    for i, x in enumerate((a, b, c)):
        if x is None:
            continue
        if isinstance(x, (int, float)):
            m.inputs[i].default_value = float(x)
        else:
            nt.links.new(x, m.inputs[i])
    return m.outputs[0]


def _mische(nt, faktor, a, b, art='MIX'):
    """Farben mischen: faktor, a, b sind Werte oder Ausgänge."""
    m = mix_farbe(nt, art)
    for sockel, x in ((m.inputs[0], faktor), (mix_ein(m, 'A'), a), (mix_ein(m, 'B'), b)):
        if isinstance(x, bpy.types.NodeSocket):
            nt.links.new(x, sockel)
        else:
            sockel.default_value = x
    return mix_aus(m)


def _uebersetze(nt, wert, a, b, c=0.0, d=1.0):
    """Wert von a…b weich auf c…d abbilden (außerhalb begrenzt)."""
    k = _knoten(nt, 'ShaderNodeMapRange', interpolation_type='SMOOTHSTEP')
    nt.links.new(wert, k.inputs[0])
    for i, x in enumerate((a, b, c, d)):
        k.inputs[i + 1].default_value = float(x)
    return k.outputs[0]


def endlos(id_daten):
    """Alle Keyframes linear und endlos wiederholt (Schleife), gleich in Blender 4 und 5."""
    for fc in fcurves_von(id_daten):
        for kp in fc.keyframe_points:
            if kp.interpolation != 'CONSTANT':
                kp.interpolation = 'LINEAR'
        if not fc.modifiers:
            fc.modifiers.new('CYCLES')


def _netz(name, bm):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    return ob


def _quader(bm, mitte, mass, kante=0.0):
    m = mathutils.Matrix.Translation(mitte) @ mathutils.Matrix.Diagonal((mass[0], mass[1], mass[2], 1.0))
    bmesh.ops.create_cube(bm, size=1.0, matrix=m)


class Wetter:
    """Teil von Helfer (runner.py). Nutzt self.material, self.kurve und die Werte des gewählten Stils (self._stilwert)."""

    # ── Oberflächen ohne Download ────────────────────────────────────────────────

    def oberflaeche(self, name='Ziegel', art='ziegel', ton=None, schmutz=0.5, massstab=1.0):
        """Material mit Struktur, ohne Download: art ziegel, putz, beton oder asphalt. ton ist die Grundfarbe, schmutz
        (0 bis 1) legt Flecken und dunkle Läufer darüber. In den Stilen comic und voxel bleibt nur die Grundfarbe."""
        art = str(art).lower()
        toene = {'ziegel': '#8A4B3A', 'putz': '#CFC6B6', 'beton': '#8E8E8C', 'asphalt': '#34363A'}
        if art not in toene:
            raise ValueError('Unbekannte Oberfläche „%s“. Erlaubt: %s.' % (art, ', '.join(toene)))
        ton = ton or toene[art]
        m = self.material(name, ton, 'matt')
        if not self._stilwert('textur', True):
            return m
        basis = hex_linear(ton)
        m['baxos_grundton'] = basis
        nt = m.node_tree
        p = nt.nodes.get('Principled BSDF')
        ort = nt.nodes.new('ShaderNodeTexCoord').outputs['Object']
        skala = _knoten(nt, 'ShaderNodeVectorMath', operation='SCALE')
        nt.links.new(ort, skala.inputs[0])
        skala.inputs['Scale'].default_value = 1.0 / float(massstab)
        ort = skala.outputs[0]

        def rauschen(groesse, feinheit=5.0, quelle=None):
            k = nt.nodes.new('ShaderNodeTexNoise')
            k.inputs['Scale'].default_value = groesse
            k.inputs['Detail'].default_value = feinheit
            nt.links.new(quelle or ort, k.inputs['Vector'])
            return k.outputs[0]

        def heller(f):
            return tuple(min(1.0, c * f) for c in basis[:3]) + (1.0,)

        fein = rauschen(45.0, 6.0)
        if art == 'ziegel':
            # Mauerwerk liegt in der Wandebene: Breite aus x und y, Höhe aus z.
            xyz = nt.nodes.new('ShaderNodeSeparateXYZ')
            nt.links.new(ort, xyz.inputs[0])
            flach = nt.nodes.new('ShaderNodeCombineXYZ')
            nt.links.new(_rechne(nt, 'ADD', xyz.outputs[0], xyz.outputs[1]), flach.inputs[0])
            nt.links.new(xyz.outputs[2], flach.inputs[1])
            stein = nt.nodes.new('ShaderNodeTexBrick')
            nt.links.new(flach.outputs[0], stein.inputs['Vector'])
            stein.inputs['Scale'].default_value = 1.0
            stein.inputs['Brick Width'].default_value = 0.25
            stein.inputs['Row Height'].default_value = 0.083
            stein.inputs['Mortar Size'].default_value = 0.006
            stein.inputs['Mortar Smooth'].default_value = 0.3
            stein.inputs['Color1'].default_value = heller(1.25)
            stein.inputs['Color2'].default_value = heller(0.6)
            stein.inputs['Mortar'].default_value = heller(0.42)
            farbe = stein.outputs['Color']
            hoehe = _rechne(nt, 'MULTIPLY_ADD', fein, 0.35, _rechne(nt, 'MULTIPLY', stein.outputs[1], -1.0))
            staerke, tiefe = 0.7, 0.012
        elif art == 'asphalt':
            farbe = _mische(nt, _uebersetze(nt, rauschen(140.0, 3.0), 0.4, 0.68), heller(0.7), heller(1.9))
            riss = _knoten(nt, 'ShaderNodeTexVoronoi', feature='DISTANCE_TO_EDGE')
            riss.inputs['Scale'].default_value = 0.45
            verzug = _knoten(nt, 'ShaderNodeVectorMath', operation='ADD')
            nt.links.new(ort, verzug.inputs[0])
            nt.links.new(rauschen(2.5, 6.0), verzug.inputs[1])
            nt.links.new(verzug.outputs[0], riss.inputs['Vector'])
            spalt = _uebersetze(nt, riss.outputs[0], 0.0, 0.012)
            farbe = _mische(nt, spalt, heller(0.25), farbe)
            hoehe = _rechne(nt, 'MULTIPLY_ADD', spalt, 1.2, rauschen(140.0, 3.0))
            staerke, tiefe = 0.45, 0.01
        else:
            farbe = _mische(nt, _uebersetze(nt, rauschen(1.4, 7.0), 0.35, 0.68), heller(0.78), heller(1.12))
            hoehe = _rechne(nt, 'MULTIPLY_ADD', fein, 0.6, rauschen(9.0, 4.0))
            staerke, tiefe = (0.35, 0.008) if art == 'putz' else (0.22, 0.006)
        if schmutz:
            # Läufer: von oben nach unten gestreckte Flecken, wie Regen sie an Wänden zieht.
            lauf = nt.nodes.new('ShaderNodeMapping')
            lauf.inputs['Scale'].default_value = (1.3, 1.3, 0.16) if art != 'asphalt' else (0.5, 0.5, 0.5)
            nt.links.new(ort, lauf.inputs['Vector'])
            fleck = _uebersetze(nt, rauschen(1.6, 8.0, lauf.outputs[0]), 0.44, 0.66)
            farbe = _mische(nt, _rechne(nt, 'MULTIPLY', fleck, 0.75 * float(schmutz)), farbe, (0.12, 0.115, 0.11, 1.0), 'MULTIPLY')
        nt.links.new(farbe, p.inputs['Base Color'])
        nt.links.new(_uebersetze(nt, fein, 0.3, 0.7, 0.7, 0.95), p.inputs['Roughness'])
        bump = nt.nodes.new('ShaderNodeBump')
        bump.inputs['Strength'].default_value = staerke
        bump.inputs['Distance'].default_value = tiefe * float(massstab)
        nt.links.new(hoehe, bump.inputs['Height'])
        nt.links.new(bump.outputs[0], p.inputs['Normal'])
        return m

    # ── Nässe ────────────────────────────────────────────────────────────────────

    def nass(self, ziel, staerke=1.0, pfuetzen=0.45, ringe=False, spiegel=True, massstab=1.0, seed=1):
        """Boden (oder Dach, Straße) nass machen: Das vorhandene Material wird dunkler und glänzt, in Senken stehen
        spiegelnde Pfützen (pfuetzen 0 bis 1 = Anteil der Fläche). ringe=True: Regentropfen ziehen Ringe in die Pfützen
        (zusammen mit baxos.regen). spiegel=True setzt für ebene Böden eine Spiegelfläche, damit Lampe und Fenster
        sauber in der Pfütze stehen. Erst aufrufen, wenn das Material sitzt. Gibt die Zahl der Materialien zurück."""
        sc = bpy.context.scene
        objekte = list(ziel) if isinstance(ziel, (list, tuple)) else [ziel]
        materialien = []
        for ob in objekte:
            for slot in ob.material_slots:
                if slot.material and slot.material not in materialien:
                    materialien.append(slot.material)
        n = 0
        for m in materialien:
            if m.get('baxos_nass') or not m.node_tree:
                continue
            p = m.node_tree.nodes.get('Principled BSDF')
            if p is None:
                continue
            self._nass_material(m, p, float(staerke), min(1.0, max(0.0, float(pfuetzen))), bool(ringe), float(massstab), int(seed))
            m['baxos_nass'] = 1
            n += 1
        if not n:
            raise ValueError('nass: Das Objekt hat noch kein Material mit Principled BSDF. Erst Material setzen (baxos.oberflaeche, baxos.pbr), dann baxos.nass.')
        if hasattr(sc, 'eevee') and hasattr(sc.eevee, 'use_raytracing'):
            sc.eevee.use_raytracing = True
        if spiegel and pfuetzen:
            bpy.context.view_layer.update()
            for ob in objekte:
                ecken = [ob.matrix_world @ mathutils.Vector(e) for e in ob.bound_box]
                lo = [min(e[i] for e in ecken) for i in range(3)]
                hi = [max(e[i] for e in ecken) for i in range(3)]
                if hi[2] - lo[2] > 0.25 * min(hi[0] - lo[0], hi[1] - lo[1]):
                    continue
                sonde = bpy.data.lightprobes.new('Pfützenspiegel', 'PLANE')
                so = bpy.data.objects.new('Pfützenspiegel', sonde)
                sc.collection.objects.link(so)
                so.location = ((lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, hi[2] + 0.002 * float(massstab))
                so.scale = ((hi[0] - lo[0]) / 2, (hi[1] - lo[1]) / 2, 1.0)
                so[KULISSE] = True
        return n

    def _nass_material(self, m, p, staerke, pfuetzen, ringe, massstab, seed):
        nt = m.node_tree
        geo = nt.nodes.new('ShaderNodeNewGeometry')
        welt = _knoten(nt, 'ShaderNodeVectorMath', operation='SCALE')
        nt.links.new(geo.outputs['Position'], welt.inputs[0])
        welt.inputs['Scale'].default_value = 1.0 / massstab
        ort = welt.outputs[0]
        raster = self._stilwert('voxel', 0.0)
        hart = self._stilwert('name', '') in ('comic', 'voxel')
        if raster:
            # Voxel: Pfützen bestehen aus ganzen Klötzen.
            stufe = _knoten(nt, 'ShaderNodeVectorMath', operation='SNAP')
            nt.links.new(ort, stufe.inputs[0])
            stufe.inputs[1].default_value = (raster, raster, 1000.0)
            ort = stufe.outputs[0]
        versatz = _knoten(nt, 'ShaderNodeVectorMath', operation='ADD')
        nt.links.new(ort, versatz.inputs[0])
        versatz.inputs[1].default_value = (seed * 7.31, seed * 3.17, 0.0)
        senke = nt.nodes.new('ShaderNodeTexNoise')
        senke.inputs['Scale'].default_value = 0.55
        senke.inputs['Detail'].default_value = 1.0 if hart else 3.0
        nt.links.new(versatz.outputs[0], senke.inputs['Vector'])
        # Das Rauschen liegt zu 90 % zwischen 0,33 und 0,67: Schwelle danach.
        schwelle = 0.69 - 0.38 * pfuetzen
        weich = 0.004 if hart else 0.035
        maske = _uebersetze(nt, senke.outputs[0], schwelle - weich, schwelle + weich)
        lot = nt.nodes.new('ShaderNodeSeparateXYZ')
        nt.links.new(geo.outputs['True Normal'], lot.inputs[0])
        flach = _uebersetze(nt, lot.outputs[2], 0.9, 0.97)
        maske = _rechne(nt, 'MULTIPLY', maske, flach if pfuetzen else 0.0)
        nt.nodes.active = p
        maske.node.name = 'Pfützenmaske'

        def bisher(sockel):
            """Was am Eingang hängt (Verbindung) oder steht (Wert)."""
            return sockel.links[0].from_socket if sockel.is_linked else sockel.default_value

        # Farbe: nasse Flächen sind dunkler, unter Pfützen noch etwas mehr.
        farbe = bisher(p.inputs['Base Color'])
        if not isinstance(farbe, bpy.types.NodeSocket):
            farbe = tuple(farbe)
        d = 1.0 - (0.25 if hart else 0.45) * staerke
        dunkel = _mische(nt, maske, (d, d, d, 1.0), (d * 0.6, d * 0.62, d * 0.66, 1.0))
        neu = _mische(nt, 1.0, farbe, dunkel, 'MULTIPLY')
        nt.links.new(neu, p.inputs['Base Color'])
        # Glanz: feuchte Fläche halb rau, Pfütze fast ein Spiegel.
        rau = bisher(p.inputs['Roughness'])
        feucht = _rechne(nt, 'MULTIPLY', rau, 1.0 - 0.55 * staerke)
        nt.links.new(_rechne(nt, 'MULTIPLY_ADD', _rechne(nt, 'SUBTRACT', 1.0, maske), feucht, 0.025), p.inputs['Roughness'])
        # Relief: Pfützen sind glatt, nur Regenringe bewegen die Oberfläche.
        normale = bisher(p.inputs['Normal']) if p.inputs['Normal'].is_linked else geo.outputs['Normal']
        glatt = _knoten(nt, 'ShaderNodeMix', data_type='VECTOR')
        nt.links.new(maske, glatt.inputs[0])
        a = [s for s in glatt.inputs if s.identifier == 'A_Vector'][0]
        b = [s for s in glatt.inputs if s.identifier == 'B_Vector'][0]
        nt.links.new(normale, a)
        nt.links.new(geo.outputs['Normal'], b)
        aus = [s for s in glatt.outputs if s.identifier == 'Result_Vector'][0]
        if ringe:
            hoehe = self._ringe(nt, geo.outputs['Position'], massstab)
            staerke_k = nt.nodes.new('ShaderNodeValue')
            staerke_k.name = 'Ringstärke'
            staerke_k.outputs[0].default_value = 1.0
            bump = nt.nodes.new('ShaderNodeBump')
            bump.inputs['Distance'].default_value = 0.004 * massstab
            nt.links.new(_rechne(nt, 'MULTIPLY', _rechne(nt, 'MULTIPLY', maske, staerke_k.outputs[0]), 0.7), bump.inputs['Strength'])
            nt.links.new(hoehe, bump.inputs['Height'])
            nt.links.new(aus, bump.inputs['Normal'])
            aus = bump.outputs[0]
        nt.links.new(aus, p.inputs['Normal'])

    def _ringe(self, nt, position, massstab):
        """Höhe der Regenringe: drei versetzte Lagen. In jeder Zelle wächst ein Ring und verebbt; mit jedem Durchgang
        springt die Lage weiter, damit nie zweimal dieselbe Stelle getroffen wird (unsichtbar, weil dann alles glatt ist)."""
        sc = bpy.context.scene
        zeit = nt.nodes.new('ShaderNodeValue')
        zeit.name = 'Regenzeit'
        aus = zeit.outputs[0]
        for bild in (0, 1000):
            aus.default_value = bild / float(sc.render.fps) / 0.75
            aus.keyframe_insert('default_value', frame=bild)
        for fc in fcurves_von(nt):
            fc.extrapolation = 'LINEAR'
            for kp in fc.keyframe_points:
                kp.interpolation = 'LINEAR'
        summe = 0.0
        for lage in range(3):
            t = _rechne(nt, 'ADD', aus, lage / 3.0)
            runde = _rechne(nt, 'FLOOR', t)
            teil = _rechne(nt, 'FRACT', t)
            vektor = nt.nodes.new('ShaderNodeCombineXYZ')
            nt.links.new(_rechne(nt, 'MULTIPLY_ADD', runde, 5.37, lage * 11.3), vektor.inputs[0])
            nt.links.new(_rechne(nt, 'MULTIPLY_ADD', runde, 3.71, lage * 4.9), vektor.inputs[1])
            punkt = _knoten(nt, 'ShaderNodeVectorMath', operation='ADD')
            nt.links.new(position, punkt.inputs[0])
            nt.links.new(vektor.outputs[0], punkt.inputs[1])
            zelle = _knoten(nt, 'ShaderNodeTexVoronoi', voronoi_dimensions='2D')
            zelle.inputs['Scale'].default_value = 4.0 / massstab
            nt.links.new(punkt.outputs[0], zelle.inputs['Vector'])
            zufall = nt.nodes.new('ShaderNodeSeparateColor')
            nt.links.new(zelle.outputs['Color'], zufall.inputs[0])
            alter = _rechne(nt, 'MULTIPLY_ADD', teil, 1.6, _rechne(nt, 'MULTIPLY', zufall.outputs[0], -0.6), begrenzt=True)
            abstand = _rechne(nt, 'ABSOLUTE', _rechne(nt, 'MULTIPLY_ADD', alter, -0.48, zelle.outputs['Distance']))
            ring = _uebersetze(nt, abstand, 0.0, 0.07, 1.0, 0.0)
            # Verebbt mit dem Alter und beginnt bei null.
            kraft = _rechne(nt, 'MULTIPLY', _uebersetze(nt, alter, 0.0, 0.08), _rechne(nt, 'SUBTRACT', 1.0, alter))
            summe = _rechne(nt, 'ADD', summe, _rechne(nt, 'MULTIPLY', ring, kraft))
        return summe

    # ── Licht ────────────────────────────────────────────────────────────────────

    def strassenlicht(self, ort=(-3.0, 0.0, 0.0), hoehe=4.6, arm=0.9, drehung=0.0, farbe='#FFB061', staerke=1.0, massstab=1.0):
        """Straßenlaterne: Mast, Arm, Leuchte und warmer Lichtkegel nach unten. ort = Fuß des Masts, arm = Ausladung,
        drehung in Grad (0: Arm zeigt nach +X). Zusammen mit baxos.nebel wird der Kegel sichtbar. Als Gegenpol ein
        kühles Fenster (baxos.fensterschein). Gibt die Teile als dict zurück ('laterne', 'leuchte', 'licht', 'schein')."""
        sc = bpy.context.scene
        f = float(massstab)
        h, a = float(hoehe), float(arm)
        bm = bmesh.new()
        for r0, r1, z0, z1 in ((0.11, 0.1, 0.0, 0.5), (0.055, 0.045, 0.5, h)):
            bmesh.ops.create_cone(bm, cap_ends=True, segments=20, radius1=r0, radius2=r1, depth=z1 - z0, matrix=mathutils.Matrix.Translation((0, 0, (z0 + z1) / 2)))
        _quader(bm, (a / 2, 0, h - 0.03), (a, 0.06, 0.06))
        _quader(bm, (a, 0, h - 0.04), (0.5, 0.24, 0.1))
        mast = _netz('Laterne', bm)
        fase = mast.modifiers.new('Fase', 'BEVEL')
        fase.width = 0.008
        fase.segments = 2
        fase.limit_method = 'ANGLE'
        mast.data.materials.append(self.material('Laternenmast', '#1C2024', 'metall', rauheit=0.5))
        bm = bmesh.new()
        _quader(bm, (a, 0, h - 0.11), (0.42, 0.18, 0.05))
        glas = _netz('Leuchte', bm)
        glas.data.materials.append(self.material('Leuchte', farbe, 'leuchten', leuchtkraft=14.0 * float(staerke)))
        glas.visible_shadow = False
        licht = bpy.data.lights.new('Laternenlicht', 'SPOT')
        licht.energy = 900.0 * float(staerke) * f * f
        licht.spot_size = math.radians(125)
        licht.spot_blend = 0.7
        licht.shadow_soft_size = 0.12
        licht.color = hex_linear(farbe)[:3]
        lo = bpy.data.objects.new('Laternenlicht', licht)
        sc.collection.objects.link(lo)
        lo.location = (a, 0, h - 0.16)
        # Schwacher Rundumschein, damit Mast und Wand nahe der Leuchte nicht schwarz bleiben.
        rund = bpy.data.lights.new('Laternenschein', 'POINT')
        rund.energy = 60.0 * float(staerke) * f * f
        rund.shadow_soft_size = 0.25
        rund.color = licht.color
        ro = bpy.data.objects.new('Laternenschein', rund)
        sc.collection.objects.link(ro)
        ro.location = (a, 0, h - 0.3)
        for ob in (glas, lo, ro):
            ob.parent = mast
        mast.location = ort
        mast.scale = (f, f, f)
        mast.rotation_euler = (0.0, 0.0, math.radians(float(drehung)))
        return {'laterne': mast, 'leuchte': glas, 'licht': lo, 'schein': ro}

    def fensterschein(self, ort=(0.0, 0.0, 2.0), breite=1.1, hoehe=1.5, drehung=0.0, farbe='#6FA4FF', staerke=1.0, ab=None, dauer=8, vorhang=True, massstab=1.0):
        """Leuchtendes Fenster: Rahmen, Sprosse, Scheibe mit Licht von innen (Vorhänge am Rand), dazu Licht nach außen.
        ort = Mitte des Fensters, schaut nach -Y (drehung in Grad um Z). ab=Bild: Das Fenster ist erst dunkel und geht
        ab diesem Bild an (dauer in Bildern, mit kurzem Flackern). staerke=0: Fenster bleibt dunkel. Gibt die Teile als
        dict zurück ('fenster', 'scheibe', 'licht')."""
        sc = bpy.context.scene
        f = float(massstab)
        b, h = float(breite), float(hoehe)
        bm = bmesh.new()
        r = 0.07
        for mitte, mass in (((0, 0, h / 2), (b + r, 0.1, r)), ((0, 0, -h / 2), (b + r, 0.1, r)), ((-b / 2, 0, 0), (r, 0.1, h)), ((b / 2, 0, 0), (r, 0.1, h)), ((0, 0, 0), (r * 0.8, 0.08, h)), ((0, -0.05, -h / 2 - 0.05), (b + 0.25, 0.22, 0.05))):
            _quader(bm, mitte, mass)
        rahmen = _netz('Fensterrahmen', bm)
        rahmen.data.materials.append(self.material('Fensterrahmen', '#B9B4AA', 'plastik', rauheit=0.6))
        bm = bmesh.new()
        _quader(bm, (0, 0.03, 0), (b, 0.02, h))
        scheibe = _netz('Scheibe', bm)
        an = float(staerke) > 0
        glas = self.material('Scheibe', '#0B0F16', 'glanz', rauheit=0.08)
        scheibe.data.materials.append(glas)
        teile = {'fenster': rahmen, 'scheibe': scheibe, 'licht': None}
        kinder = [scheibe]
        if an:
            nt = glas.node_tree
            p = nt.nodes.get('Principled BSDF')
            lin = hex_linear(farbe)
            glas['baxos_leuchtet'] = 1
            if self._stilwert('textur', True):
                # Licht von innen: in der Mitte hell, unten heller als oben; Vorhänge als senkrechte Falten am Rand.
                xyz = nt.nodes.new('ShaderNodeSeparateXYZ')
                nt.links.new(nt.nodes.new('ShaderNodeTexCoord').outputs['Object'], xyz.inputs[0])
                tief = _uebersetze(nt, xyz.outputs[2], -h / 2, h / 2, 1.15, 0.65)
                if vorhang:
                    seite = _rechne(nt, 'ABSOLUTE', xyz.outputs[0])
                    falten = _rechne(nt, 'MULTIPLY_ADD', _rechne(nt, 'SINE', _rechne(nt, 'MULTIPLY', xyz.outputs[0], 75.0)), 0.12, 0.4)
                    offen = _uebersetze(nt, seite, b * 0.27, b * 0.29, 1.0, 0.0)
                    tief = _rechne(nt, 'MULTIPLY', tief, _rechne(nt, 'MAXIMUM', offen, falten))
                nt.links.new(_mische(nt, 1.0, lin, tief, 'MULTIPLY'), p.inputs['Emission Color'])
            else:
                p.inputs['Emission Color'].default_value = lin
            hell = float(self._stilwert('fensterkraft', 2.4)) * float(staerke)
            p.inputs['Emission Strength'].default_value = hell
            ld = bpy.data.lights.new('Fensterlicht außen', 'AREA')
            ld.shape = 'RECTANGLE'
            ld.size, ld.size_y = b * f, h * f
            energie = 130.0 * float(staerke) * f * f
            ld.energy = energie
            ld.color = lin[:3]
            lo = bpy.data.objects.new('Fensterlicht außen', ld)
            sc.collection.objects.link(lo)
            # Vor der Laibung, sonst überstrahlt es Rahmen und Mauerkante (bei Voxel säße es in einem Klotz).
            lo.location = (0, -0.3 - 1.5 * float(self._stilwert('voxel', 0.0)), 0)
            lo.rotation_euler = (math.radians(75), 0, 0)
            kinder.append(lo)
            teile['licht'] = lo
            if ab is not None:
                d = max(3, int(dauer))
                e = p.inputs['Emission Strength']
                # Kurzes Flackern, dann an: wirkt wie eine echte Lampe.
                for bild, anteil in ((int(ab) - 1, 0.0), (int(ab), 0.0), (int(ab) + 1, 0.55), (int(ab) + max(2, d // 3), 0.12), (int(ab) + d, 1.0)):
                    e.default_value = hell * anteil
                    e.keyframe_insert('default_value', frame=bild)
                    ld.energy = energie * anteil
                    ld.keyframe_insert('energy', frame=bild)
                for daten in (nt, ld):
                    for fc in fcurves_von(daten):
                        for kp in fc.keyframe_points:
                            kp.interpolation = 'LINEAR'
        for k in kinder:
            k.parent = rahmen
        rahmen.location = ort
        rahmen.scale = (f, f, f)
        rahmen.rotation_euler = (0.0, 0.0, math.radians(float(drehung)))
        return teile

    # ── Luft: Nebel und Regen ────────────────────────────────────────────────────

    def nebel(self, mitte=(0.0, 0.0, 0.0), bereich=(30.0, 30.0, 10.0), dichte=1.0, farbe='#C9D4E6', schwaden=0.6, treiben=1.0, massstab=1.0):
        """Nebel im Quader über mitte (Boden des Quaders bei mitte.z), unten dichter als oben. Erst damit sieht man Licht
        in der Luft (Kegel der Laterne, Schein vor dem Fenster). dichte 0,5 leichter Dunst, 1 feuchte Nacht, 2 dicker
        Nebel; schwaden (0 bis 1) = Unruhe, treiben = Tempo der Schwaden. Der Quader soll Motiv und Kamera umfassen.
        Kostet Renderzeit. Gibt das Objekt zurück."""
        sc = bpy.context.scene
        f = float(massstab)
        bx, by, bz = (float(x) for x in bereich)
        bm = bmesh.new()
        _quader(bm, (0, 0, bz / 2), (bx, by, bz))
        ob = _netz('Nebel', bm)
        ob.location = mitte
        ob[KULISSE] = True
        ob[SCHRITT] = 6
        ob.visible_shadow = False
        m = bpy.data.materials.new('Nebel')
        m.use_nodes = True
        nt = m.node_tree
        nt.nodes.remove(nt.nodes.get('Principled BSDF'))
        vol = nt.nodes.new('ShaderNodeVolumePrincipled')
        vol.inputs['Color'].default_value = hex_linear(farbe)
        vol.inputs['Anisotropy'].default_value = 0.35
        ort = nt.nodes.new('ShaderNodeTexCoord').outputs['Object']
        xyz = nt.nodes.new('ShaderNodeSeparateXYZ')
        nt.links.new(ort, xyz.inputs[0])
        verlauf = _uebersetze(nt, xyz.outputs[2], 0.0, bz, 1.5, 0.35)
        abb = nt.nodes.new('ShaderNodeMapping')
        nt.links.new(ort, abb.inputs['Vector'])
        abb.inputs['Scale'].default_value = (0.35 / f, 0.35 / f, 0.7 / f)
        if treiben:
            wo = abb.inputs['Location']
            for bild in (0, 1000):
                sek = bild / float(sc.render.fps)
                wo.default_value = (0.12 * sek * float(treiben), 0.0, -0.03 * sek * float(treiben))
                wo.keyframe_insert('default_value', frame=bild)
            for fc in fcurves_von(nt):
                fc.extrapolation = 'LINEAR'
                for kp in fc.keyframe_points:
                    kp.interpolation = 'LINEAR'
        wolke = nt.nodes.new('ShaderNodeTexNoise')
        wolke.inputs['Scale'].default_value = 1.0
        wolke.inputs['Detail'].default_value = 3.0
        nt.links.new(abb.outputs[0], wolke.inputs['Vector'])
        s = min(1.0, max(0.0, float(schwaden)))
        unruhe = _uebersetze(nt, wolke.outputs[0], 0.35, 0.65, 1.0 - 0.8 * s, 1.0 + 0.8 * s)
        grund = 0.028 * float(dichte) * float(self._stilwert('nebel', 1.0)) / f
        nt.links.new(_rechne(nt, 'MULTIPLY', _rechne(nt, 'MULTIPLY', verlauf, unruhe), grund), vol.inputs['Density'])
        nt.links.new(vol.outputs[0], nt.nodes.get('Material Output').inputs['Volume'])
        ob.data.materials.append(m)
        if hasattr(sc, 'eevee'):
            e = sc.eevee
            for name, wert in (('volumetric_tile_size', '4'), ('volumetric_samples', 64), ('use_volumetric_shadows', True)):
                if hasattr(e, name):
                    setattr(e, name, wert)
        return ob

    def regen(self, mitte=(0.0, 0.0, 0.0), bereich=(16.0, 16.0, 9.0), staerke=1.0, wind=0.12, spritzer=True, tempo=1.0, massstab=1.0, seed=5):
        """Regen über mitte (mitte.z = Boden): fallende Tropfen als feine Striche und kleine Spritzer am Boden. staerke 0,5
        Niesel, 1 Regen, 2 Wolkenbruch; wind = Schräge (0 senkrecht). Läuft endlos, ohne sichtbaren Sprung. Die Kamera
        darf mitten drin stehen. Sichtbar wird Regen nur vor dunklem Grund mit Licht von hinten oder der Seite. Für Ringe
        in den Pfützen baxos.nass(boden, ringe=True). Gibt die Teile als dict zurück ('tropfen', 'spritzer')."""
        sc = bpy.context.scene
        rnd = random.Random(int(seed))
        f = float(massstab)
        bx, by, bz = (float(x) for x in bereich)
        stil = self._stilwert('name', '')
        anzahl = int(min(MAX_TROPFEN, 7.0 * (bx / f) * (by / f) * float(staerke) * (bz / f) / 9.0 * self._stilwert('tropfen_menge', 1.0)))
        dick = float(self._stilwert('tropfen_dicke', 0.0028)) * f
        lang = float(self._stilwert('tropfen_laenge', 0.34)) * f
        schraeg = float(wind)
        # Eine Kachel der Höhe bz, zweimal übereinander: fällt sie genau um bz, sieht sie wieder gleich aus.
        verts, faces = [], []
        for _ in range(anzahl):
            x, y, z = (rnd.random() - 0.5) * bx, (rnd.random() - 0.5) * by, rnd.random() * bz
            l = lang * rnd.uniform(0.6, 1.3)
            d = dick * rnd.uniform(0.7, 1.4)
            ecken = 4 if stil == 'voxel' else 3
            for oben in (0.0, bz):
                n0 = len(verts)
                for ende in (0.0, l):
                    for k in range(ecken):
                        w = 2 * math.pi * k / ecken + 0.785
                        verts.append((x + math.cos(w) * d + (z + oben + ende) * schraeg, y + math.sin(w) * d, z + oben + ende))
                for k in range(ecken):
                    k2 = (k + 1) % ecken
                    faces.append((n0 + k, n0 + k2, n0 + ecken + k2, n0 + ecken + k))
        me = bpy.data.meshes.new('Regen')
        me.from_pydata(verts, [], faces)
        me.update()
        ob = bpy.data.objects.new('Regen', me)
        sc.collection.objects.link(ob)
        mat = self._tropfen_material()
        me.materials.append(mat)
        weg = 8.0 * f * float(tempo) / float(sc.render.fps)
        takt = max(4, int(round(bz / weg)))
        # Der Sprung zurück liegt genau zwischen zwei Bildern, damit ihn die Bewegungsunschärfe nie erfasst.
        x0 = mitte[0] - bz * schraeg / 2
        for bild, faellt in ((0.5, 0.0), (0.5 + takt, bz)):
            ob.location = (x0 - faellt * schraeg, mitte[1], mitte[2] - faellt)
            ob.keyframe_insert('location', frame=bild)
        endlos(ob)
        teile = {'tropfen': ob, 'spritzer': []}
        if spritzer:
            teile['spritzer'] = self._spritzer(mitte, bx, by, f, float(staerke), rnd, mat)
        for o in [ob] + teile['spritzer']:
            o[KULISSE] = True
            o[SCHRITT] = 7
            o.visible_shadow = False
        return teile

    def _tropfen_material(self):
        m = self.material('Regentropfen', self._stilwert('tropfen_farbe', '#DCE8F5'), 'glanz', rauheit=0.25)
        p = m.node_tree.nodes.get('Principled BSDF')
        p.inputs['Alpha'].default_value = float(self._stilwert('tropfen_deckung', 0.55))
        leuchten = float(self._stilwert('tropfen_leuchten', 0.12))
        setze_eingang(p, ('Emission Color', 'Emission'), p.inputs['Base Color'].default_value)
        setze_eingang(p, ('Emission Strength',), leuchten)
        m['baxos_wetter'] = 1
        return m

    def _spritzer(self, mitte, bx, by, f, staerke, rnd, mat):
        """Kleine Kronen aus Tropfen: wachsen in wenigen Bildern und verschwinden, jedes Mal an einer anderen Stelle."""
        sc = bpy.context.scene
        klotz = self._stilwert('name', '') == 'voxel'
        netze = []
        for _ in range(3):
            bm = bmesh.new()
            for k in range(7):
                w = 2 * math.pi * k / 7 + rnd.random() * 0.6
                weit, hoch = rnd.uniform(0.02, 0.05), rnd.uniform(0.012, 0.06)
                r = rnd.uniform(0.0025, 0.005) * (3.0 if klotz else 1.0)
                stelle = (math.cos(w) * weit, math.sin(w) * weit, hoch)
                if klotz:
                    _quader(bm, stelle, (2 * r, 2 * r, 2 * r))
                else:
                    bmesh.ops.create_icosphere(bm, subdivisions=1, radius=r, matrix=mathutils.Matrix.Translation(stelle))
            me = bpy.data.meshes.new('Spritzer')
            bm.to_mesh(me)
            bm.free()
            me.materials.append(mat)
            netze.append(me)
        teile = []
        for _ in range(int(min(140, 0.9 * (bx / f) * (by / f) * staerke))):
            o = bpy.data.objects.new('Spritzer', rnd.choice(netze))
            sc.collection.objects.link(o)
            takt, start = rnd.randint(11, 17), rnd.randint(0, 16)
            gross = f * rnd.uniform(0.7, 1.5)
            for runde in range(4):
                b0 = start + runde * takt
                o.location = (mitte[0] + (rnd.random() - 0.5) * bx, mitte[1] + (rnd.random() - 0.5) * by, mitte[2])
                o.keyframe_insert('location', frame=b0)
                for db, breit, hoch in ((0, 0.0, 0.0), (2, 0.6, 1.0), (4, 1.0, 1.1), (7, 1.3, 0.0), (8, 0.0, 0.0)):
                    o.scale = (gross * breit, gross * breit, gross * hoch)
                    o.keyframe_insert('scale', frame=b0 + db)
            b0 = start + 4 * takt
            o.keyframe_insert('scale', frame=b0)
            o.keyframe_insert('location', frame=b0)
            for fc in fcurves_von(o):
                for kp in fc.keyframe_points:
                    kp.interpolation = 'CONSTANT' if fc.data_path == 'location' else 'LINEAR'
            endlos(o)
            teile.append(o)
        return teile

    # ── Nachbearbeitung ──────────────────────────────────────────────────────────

    def nachbearbeitung(self, leuchten=None, kontrast=None, vignette=None, korn=None, belichtung=None):
        """Letzter Schritt, direkt im Render: leuchten (0 bis 1, Schein um helle Stellen), kontrast (weich, normal, hoch,
        sehr hoch), vignette (0 bis 1, dunklere Ecken), korn (0 bis 1, Filmkorn, in jedem Bild anders), belichtung (in
        Blendenstufen). Ohne Angabe gelten die Werte des Stils (baxos.stil), sonst 0,35 / hoch / 0,3 / 0,25. Bei
        durchsichtigem Hintergrund wirken nur Kontrast und Belichtung. Ein zweiter Aufruf ersetzt den ersten."""
        sc = bpy.context.scene
        vorgabe = {'leuchten': 0.35, 'kontrast': 'hoch', 'vignette': 0.3, 'korn': 0.25, 'belichtung': 0.0}
        vorgabe.update(self._stilwert('nachbearbeitung', {}))
        for name, wert in (('leuchten', leuchten), ('kontrast', kontrast), ('vignette', vignette), ('korn', korn), ('belichtung', belichtung)):
            if wert is not None:
                vorgabe[name] = wert
        stufen = {'weich': 'Medium Low Contrast', 'normal': 'None', 'hoch': 'Medium High Contrast', 'sehr hoch': 'High Contrast'}
        k = str(vorgabe['kontrast']).lower()
        if k not in stufen:
            raise ValueError('Unbekannter Kontrast „%s“. Erlaubt: %s.' % (vorgabe['kontrast'], ', '.join(stufen)))
        look = stufen[k]
        for name in ((look,) if look == 'None' else ('AgX - ' + look, look)):
            try:
                sc.view_settings.look = name
                break
            except TypeError:
                continue
        sc.view_settings.exposure = float(vorgabe['belichtung'])
        self._nachbearbeitet = True

        def anteil(name):
            return min(1.0, max(0.0, float(vorgabe[name])))

        if sc.render.film_transparent:
            self._hinweise.append('Nachbearbeitung bei durchsichtigem Hintergrund: nur Kontrast und Belichtung. Leuchten, dunkle Ecken und Korn würden als Fläche hinter der Figur stehen.')
            return dict(vorgabe)
        self._filmknoten(sc, anteil('leuchten'), anteil('vignette'), anteil('korn'))
        return dict(vorgabe)

    @staticmethod
    def _filmknoten(sc, leuchten, vignette, korn):
        neu = hasattr(sc, 'compositing_node_group')
        if neu:
            # Blender 5: eigener Knotenbaum mit Ausgang, Rechenknoten wie im Material.
            alt = sc.compositing_node_group
            nt = bpy.data.node_groups.new('Nachbearbeitung', 'CompositorNodeTree')
            nt.interface.new_socket('Image', in_out='OUTPUT', socket_type='NodeSocketColor')
            sc.compositing_node_group = nt
            if alt is not None and not alt.users:
                bpy.data.node_groups.remove(alt)
            ziel = nt.nodes.new('NodeGroupOutput').inputs[0]
        else:
            sc.use_nodes = True
            nt = sc.node_tree
            nt.nodes.clear()
            ziel = nt.nodes.new('CompositorNodeComposite').inputs[0]
        sc.render.use_compositing = True
        bild = nt.nodes.new('CompositorNodeRLayers').outputs['Image']

        def rechne(op, a, b, begrenzt=False):
            m = nt.nodes.new('ShaderNodeMath' if neu else 'CompositorNodeMath')
            m.operation = op
            m.use_clamp = begrenzt
            for i, x in enumerate((a, b)):
                if isinstance(x, (int, float)):
                    m.inputs[i].default_value = float(x)
                else:
                    nt.links.new(x, m.inputs[i])
            return m.outputs[0]

        def mal(farbe, faktor):
            if neu:
                return _mische(nt, 1.0, farbe, faktor, 'MULTIPLY')
            m = nt.nodes.new('CompositorNodeMixRGB')
            m.blend_type = 'MULTIPLY'
            m.inputs[0].default_value = 1.0
            nt.links.new(farbe, m.inputs[1])
            nt.links.new(faktor, m.inputs[2])
            return m.outputs[0]

        def textur(art, **werte):
            t = bpy.data.textures.new('Nachbearbeitung ' + art, art)
            for name, wert in werte.items():
                setattr(t, name, wert)
            k = nt.nodes.new('CompositorNodeTexture')
            k.texture = t
            return k.outputs['Value']

        if leuchten:
            g = nt.nodes.new('CompositorNodeGlare')
            nt.links.new(bild, g.inputs[0])
            if 'glare_type' in g.bl_rna.properties:
                g.glare_type = 'BLOOM'
            else:
                g.inputs['Type'].default_value = 'Bloom'
            if 'Strength' in g.inputs:
                g.inputs['Threshold'].default_value = 0.9
                g.inputs['Strength'].default_value = leuchten
                g.inputs['Size'].default_value = 0.55
            else:
                g.threshold = 0.9
                g.size = 7
                g.mix = leuchten - 1.0
            bild = g.outputs[0]
        ort = None
        if neu and (vignette or korn):
            ort = nt.nodes.new('CompositorNodeImageCoordinates')
            nt.links.new(bild, ort.inputs[0])
        if vignette:
            if neu:
                mitte = nt.nodes.new('ShaderNodeVectorMath')
                mitte.operation = 'DISTANCE'
                nt.links.new(ort.outputs['Normalized'], mitte.inputs[0])
                mitte.inputs[1].default_value = (0.5, 0.5, 0.0)
                weit = rechne('MULTIPLY', mitte.outputs['Value'], 2.0)
            else:
                weit = rechne('SUBTRACT', 1.0, textur('BLEND', progression='SPHERICAL'))
            # Ab der Bildmitte langsam, zu den Ecken stärker dunkler.
            faktor = rechne('SUBTRACT', 1.0, rechne('MULTIPLY', rechne('POWER', rechne('MULTIPLY', weit, 0.71, True), 2.2), 0.85 * vignette))
            bild = mal(bild, faktor)
        if korn:
            if neu:
                zufall = nt.nodes.new('ShaderNodeTexWhiteNoise')
                zufall.noise_dimensions = '4D'
                nt.links.new(ort.outputs['Pixel'], zufall.inputs['Vector'])
                w = zufall.inputs['W']
                for b in (0, 1000):
                    w.default_value = b * 1.37
                    w.keyframe_insert('default_value', frame=b)
                for fc in fcurves_von(nt):
                    fc.extrapolation = 'LINEAR'
                    for kp in fc.keyframe_points:
                        kp.interpolation = 'LINEAR'
                rausch = zufall.outputs['Value']
            else:
                rausch = textur('NOISE')
            bild = mal(bild, rechne('ADD', rechne('MULTIPLY', rechne('SUBTRACT', rausch, 0.5), 0.55 * korn), 1.0))
        nt.links.new(bild, ziel)
