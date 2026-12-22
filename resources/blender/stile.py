"""
Stil-Rezepte (Teil von baxos im Skript): feste Werte für Licht, Material, Kamera, Bewegung und Nachbearbeitung aus
stile/stile.json, dieselbe Testszene für jeden Stil, der Umbau der Szene am Ende (Comic: Farbstufen und Umrisslinien,
Voxel: Klötze) und die Prüfansichten der acht Bauschritte.
"""

import json
import math
import os
import random

import bmesh
import bpy
import mathutils

from werkzeug import BLENDKIT, KULISSE, SCHRITT, fcurves_von, hex_linear, mix_aus, mix_ein, mix_farbe

with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'stile', 'stile.json'), encoding='utf-8') as datei:
    STILE = json.load(datei)

SCHRITTE = ('Formen', 'Grundfarbe', 'Textur', 'Oberfläche', 'Licht', 'Nebel', 'Regen', 'Nachbearbeitung')
MAX_KLOETZE = 350_000
# Fuge zwischen Klötzen: Anteil der Kante, der etwas dunkler ist.
FUGE = 0.035
MAX_PROBEN = 6_000_000


def principled(m):
    nt = getattr(m, 'node_tree', None)
    return nt.nodes.get('Principled BSDF') if nt else None


def leuchtet(m, p):
    """Material, das selbst leuchtet (Leuchte, Fenster), auch wenn die Stärke animiert ist."""
    if m.get('baxos_leuchtet'):
        return True
    s = p.inputs.get('Emission Strength')
    return bool(s and (s.is_linked or s.default_value > 0.05))


def durchsichtig(p):
    t = p.inputs.get('Transmission Weight') or p.inputs.get('Transmission')
    a = p.inputs.get('Alpha')
    return bool((t and t.default_value > 0.3) or (a and (a.is_linked or a.default_value < 0.95)))


def grundton(m, p):
    """Mittlere Farbe eines Materials: gemerkt, am Eingang eingestellt oder aus der Farbtextur gemittelt."""
    if m.get('baxos_grundton'):
        return tuple(m['baxos_grundton'])
    e = p.inputs['Base Color']
    if not e.is_linked:
        return tuple(e.default_value)
    offen, gesehen = [e.links[0].from_node], set()
    while offen:
        k = offen.pop(0)
        if k.as_pointer() in gesehen:
            continue
        gesehen.add(k.as_pointer())
        if k.type == 'VALTORGB':
            f = [tuple(x.color) for x in k.color_ramp.elements]
            return tuple(sum(c[i] for c in f) / len(f) for i in range(3)) + (1.0,)
        if k.type == 'TEX_IMAGE' and k.image and k.image.size[0]:
            klein = k.image.copy()
            klein.scale(1, 1)
            c = [x if klein.is_float else (x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4) for x in klein.pixels[:3]]
            bpy.data.images.remove(klein)
            return tuple(c) + (1.0,)
        offen.extend(li.from_node for s in k.inputs for li in s.links)
    return tuple(e.default_value)


class Stile:
    """Teil von Helfer (runner.py)."""

    def stil(self, name, zeit='nacht', **werte):
        """Stil-Rezept wählen, gleich am Anfang des Skripts: kino, comic oder voxel. Setzt Engine, Samples, Farbansicht,
        Himmel (zeit: nacht, abend, tag) und die Vorgaben aller Bausteine. Am Ende des Baus wendet BaxOS den Stil auf die
        ganze Szene an (Comic: Farbstufen und Umrisse, Voxel: Klötze) und setzt die Nachbearbeitung, falls du sie nicht
        selbst gesetzt hast. Einzelne Werte ändern: baxos.stil('kino', blende=4.0). Gibt die Werte als dict zurück."""
        name = str(name).lower()
        if name not in STILE:
            raise ValueError('Den Stil „%s“ gibt es nicht. Erlaubt: %s.' % (name, ', '.join(STILE)))
        if len(bpy.data.objects):
            raise ValueError('baxos.stil gehört an den Anfang des Skripts, vor alle Objekte und Bausteine.')
        w = json.loads(json.dumps(STILE[name]['werte']))
        falsch = [k for k in werte if k not in w]
        if falsch:
            raise ValueError('Unbekannter Stilwert: %s. Es gibt: %s.' % (', '.join(falsch), ', '.join(w)))
        for k, v in werte.items():
            if isinstance(w[k], dict) and isinstance(v, dict):
                w[k].update(v)
            else:
                w[k] = v
        zeit = str(zeit).lower()
        if zeit not in w['welt']:
            raise ValueError('Unbekannte Zeit „%s“. Erlaubt: %s.' % (zeit, ', '.join(w['welt'])))
        w['name'] = name
        self._stil = w
        sc = bpy.context.scene
        self.engine('EEVEE')
        sc.eevee.taa_render_samples = int(w['samples'])
        if hasattr(sc.eevee, 'use_raytracing'):
            sc.eevee.use_raytracing = bool(w['spiegelungen'])
        sc.view_settings.view_transform = w['ansicht']
        sc.render.use_motion_blur = bool(w['unschaerfe'])
        farbe, kraft = w['welt'][zeit]
        hg = sc.world.node_tree.nodes.get('Background')
        hg.inputs[0].default_value = hex_linear(farbe)
        hg.inputs[1].default_value = float(kraft)
        return dict(w)

    def _stilwert(self, name, sonst=None):
        w = getattr(self, '_stil', None)
        return w.get(name, sonst) if w else sonst

    def ohne_stil(self, *objekte):
        """Objekte vom Umbau des Stils ausnehmen (z. B. ein Logo). Handys aus baxos.handy sind schon ausgenommen."""
        for o in objekte:
            if isinstance(o, bpy.types.Object):
                o['baxos_ohne_stil'] = 1
        return len(objekte)

    # ── Testszene ────────────────────────────────────────────────────────────────

    def fassade(self, breite=7.4, hoehe=9.0, oeffnungen=(), dicke=0.35, name='Fassade'):
        """Hauswand mit echten Öffnungen für Fenster und Türen: oeffnungen = Liste (x, z, breite, hoehe), x und z sind die
        Mitte der Öffnung. Die Wand steht auf z = 0, Vorderseite bei y = 0, Blick nach -Y. Fenster setzt du mit
        baxos.fensterschein(ort=(x, 0.12, z), breite, hoehe) hinein. Gibt das Objekt zurück (ohne Material)."""
        b, h = float(breite), float(hoehe)
        loch = [(x - w / 2, x + w / 2, z - v / 2, z + v / 2) for x, z, w, v in oeffnungen]
        xs = sorted({-b / 2, b / 2} | {min(b / 2, max(-b / 2, v)) for o in loch for v in o[:2]})
        zs = sorted({0.0, h} | {min(h, max(0.0, v)) for o in loch for v in o[2:]})

        def voll(i, j):
            if not (0 <= i < len(xs) - 1 and 0 <= j < len(zs) - 1):
                return False
            mx, mz = (xs[i] + xs[i + 1]) / 2, (zs[j] + zs[j + 1]) / 2
            return not any(x0 < mx < x1 and z0 < mz < z1 for x0, x1, z0, z1 in loch)

        bm = bmesh.new()
        ecken = {}

        def ecke(i, j, hinten):
            k = (i, j, hinten)
            if k not in ecken:
                ecken[k] = bm.verts.new((xs[i], float(dicke) if hinten else 0.0, zs[j]))
            return ecken[k]

        for i in range(len(xs) - 1):
            for j in range(len(zs) - 1):
                if not voll(i, j):
                    continue
                bm.faces.new((ecke(i, j, 0), ecke(i + 1, j, 0), ecke(i + 1, j + 1, 0), ecke(i, j + 1, 0)))
                bm.faces.new((ecke(i, j + 1, 1), ecke(i + 1, j + 1, 1), ecke(i + 1, j, 1), ecke(i, j, 1)))
                for di, dj, p, q in ((-1, 0, (i, j), (i, j + 1)), (1, 0, (i + 1, j + 1), (i + 1, j)), (0, -1, (i + 1, j), (i, j)), (0, 1, (i, j + 1), (i + 1, j + 1))):
                    if not voll(i + di, j + dj):
                        bm.faces.new((ecke(p[0], p[1], 0), ecke(q[0], q[1], 0), ecke(q[0], q[1], 1), ecke(p[0], p[1], 1)))
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        me = bpy.data.meshes.new(name)
        bm.to_mesh(me)
        bm.free()
        ob = bpy.data.objects.new(name, me)
        bpy.context.scene.collection.objects.link(ob)
        return ob

    def testszene(self, schritt=8, regen=True):
        """Die gemeinsame Testszene aller Stile: Mietshaus in einer Regennacht, eine Laterne links, ein Fenster geht an.
        Immer gleiche Formen, Kamera und Handlung (3 Sekunden), damit man Stile vergleichen kann. Vorher baxos.stil
        aufrufen. schritt (1 bis 8) baut nur so weit. Gibt die Teile als dict zurück."""
        sc = bpy.context.scene
        n = int(schritt)
        sc.frame_start, sc.frame_end = 1, 90
        teile = {}

        def kiste(name, mitte, mass, material=None, kulisse=False, fase=0.0):
            bm = bmesh.new()
            bmesh.ops.create_cube(bm, size=1.0, matrix=mathutils.Matrix.Diagonal((mass[0], mass[1], mass[2], 1.0)))
            me = bpy.data.meshes.new(name)
            bm.to_mesh(me)
            bm.free()
            ob = bpy.data.objects.new(name, me)
            sc.collection.objects.link(ob)
            ob.location = mitte
            if fase:
                md = ob.modifiers.new('Fase', 'BEVEL')
                md.width = fase
                md.segments = 2
            if material is not None and n >= 2:
                me.materials.append(material)
            if kulisse:
                ob[KULISSE] = True
            return ob

        def flaeche(name, art, ton, schmutz=0.5):
            return self.oberflaeche(name, art, ton, schmutz) if n >= 3 else self.material(name, ton, 'matt')

        ziegel = flaeche('Ziegel', 'ziegel', '#8A4B3A', 0.7)
        putz = flaeche('Putz', 'putz', '#5D6670', 0.8)
        stein = flaeche('Beton', 'beton', '#8B8B88', 0.7)
        strasse_mat = flaeche('Asphalt', 'asphalt', '#34373C', 0.5)
        holz = self.material('Tür', '#24483F', 'plastik', rauheit=0.45)
        blech = self.material('Blech', '#59626A', 'metall', rauheit=0.5)
        gelb = self.material('Briefkasten', '#E0A81C', 'plastik', rauheit=0.4)

        spalten, etagen = (-2.2, 0.0, 2.2), (1.75, 4.45, 7.15)
        fenster = [(x, z) for z in etagen for x in spalten if not (x == 0.0 and z == etagen[0])]
        haus = self.fassade(7.4, 9.0, [(x, z, 1.05, 1.55) for x, z in fenster] + [(0.0, 1.32, 1.15, 2.4)])
        if n >= 2:
            haus.data.materials.append(ziegel)
        teile['haus'] = haus
        kiste('Innenraum', (0.0, 1.2, 4.5), (7.3, 1.6, 8.9), self.material('Innen', '#0C0E12', 'matt'), kulisse=True)
        for z in (3.05, 9.05):
            kiste('Gesims', (0.0, -0.06, z), (7.6, 0.3, 0.16), stein, fase=0.02)
        for x, z in fenster:
            kiste('Sturz', (x, -0.03, z + 0.87), (1.35, 0.14, 0.16), stein, fase=0.01)
        teile['tuer'] = kiste('Tür', (0.0, 0.16, 1.3), (1.1, 0.08, 2.36), holz, fase=0.01)
        for dz in (0.55, 1.45):
            kiste('Türfüllung', (0.0, 0.11, 0.25 + dz), (0.78, 0.04, 0.7), holz, fase=0.015)
        kiste('Türknauf', (0.4, 0.07, 1.25), (0.06, 0.08, 0.06), blech)
        for i in range(2):
            kiste('Stufe', (0.0, -0.2 - 0.28 * i, 0.12 - 0.07 * i + 0.02), (1.7, 0.4 + 0.1 * i, 0.16), stein, fase=0.015)
        rohr = kiste('Fallrohr', (3.45, -0.1, 4.5), (0.11, 0.11, 9.0), blech)
        teile['rohr'] = rohr
        kiste('Briefkasten', (1.02, -0.09, 1.45), (0.4, 0.16, 0.5), gelb, fase=0.02)
        for x, hoch in ((-6.6, 7.4), (6.6, 8.0)):
            kiste('Nachbarhaus', (x, 0.6, hoch / 2), (5.6, 1.6, hoch), putz, kulisse=True)
        gehweg = kiste('Bodenplatten Gehweg', (0.0, -1.1, 0.03), (26.0, 2.2, 0.14), stein, kulisse=True, fase=0.02)
        strasse = kiste('Bodenfläche Straße', (0.0, -11.2, -0.1), (26.0, 18.1, 0.2), strasse_mat, kulisse=True)
        teile['strasse'], teile['gehweg'] = strasse, gehweg

        # Fenster: Scheiben und Rahmen ab Schritt 1, Licht darin ab Schritt 5. Das mittlere geht an.
        held = (0.0, etagen[1])
        for x, z in fenster:
            an = n >= 5 and (x, z) == held
            kuehl = n >= 5 and (x, z) == (2.2, etagen[0])
            f = self.fensterschein(ort=(x, 0.14, z), breite=1.0, hoehe=1.5, farbe='#FFC27A' if an else '#6FA4FF', staerke=1.0 if an else (0.6 if kuehl else 0.0), ab=38 if an else None)
            if an:
                teile['fenster'] = f
        if n >= 4:
            self.nass(strasse, staerke=1.0, pfuetzen=0.5, ringe=regen and n >= 7, seed=4)
            self.nass(gehweg, staerke=0.8, pfuetzen=0.12, ringe=regen and n >= 7, spiegel=False, seed=2)
        if n >= 5:
            teile['laterne'] = self.strassenlicht(ort=(-2.9, -1.9, 0.1), hoehe=5.3, arm=1.0, staerke=2.2)
            mond = bpy.data.lights.new('Mondlicht', 'SUN')
            mond.energy = 0.5
            mond.angle = math.radians(6)
            mond.color = hex_linear('#8FB4FF')[:3]
            mo = bpy.data.objects.new('Mondlicht', mond)
            sc.collection.objects.link(mo)
            mo.rotation_euler = (math.radians(42), 0.0, math.radians(28))
        if n >= 6:
            teile['nebel'] = self.nebel(mitte=(0.0, -9.0, -0.05), bereich=(26.0, 24.0, 12.0))
        if n >= 7 and regen:
            teile['regen'] = self.regen(mitte=(0.0, -6.0, 0.0), bereich=(11.0, 12.0, 11.5))

        ziel = bpy.data.objects.new('Blickpunkt', None)
        sc.collection.objects.link(ziel)
        ziel.location = (-0.35, 0.0, 3.5)
        kd = bpy.data.cameras.new('Kamera')
        kd.lens = 36
        blende = self._stilwert('blende', 2.8)
        if blende:
            kd.dof.use_dof = True
            kd.dof.focus_object = ziel
            kd.dof.aperture_fstop = float(blende)
        kamera = bpy.data.objects.new('Kamera', kd)
        sc.collection.objects.link(kamera)
        sc.camera = kamera
        tt = kamera.constraints.new('TRACK_TO')
        tt.target = ziel
        for bild, ort in ((1, (4.3, -14.6, 1.2)), (90, (3.3, -13.4, 1.3))):
            kamera.location = ort
            kamera.keyframe_insert('location', frame=bild)
        self.kurve(kamera, 'BEZIER', 'EASE_IN_OUT')
        teile['kamera'] = kamera
        return teile

    # ── Umbau am Ende des Skripts ────────────────────────────────────────────────

    def _stil_abschluss(self, schritt=8):
        """Nach dem Skript: Stil auf die ganze Szene anwenden. Ohne baxos.stil passiert nichts."""
        w = getattr(self, '_stil', None)
        if not w:
            return
        sc = bpy.context.scene
        bpy.context.view_layer.update()
        ausgenommen = set()

        def nimm_aus(o):
            ausgenommen.add(o)
            for k in o.children:
                nimm_aus(k)

        for h in self._handys:
            o = h.get('handy') if isinstance(h, dict) else h
            if isinstance(o, bpy.types.Object):
                nimm_aus(o)
        for o in list(sc.objects):
            if o.get('baxos_ohne_stil') and o not in ausgenommen:
                nimm_aus(o)
        fremd = [o.name for o in sc.objects if o.get(BLENDKIT)]
        eigene = [o for o in sc.objects if o not in ausgenommen and not o.get(BLENDKIT) and not o.get(SCHRITT)]
        if w['name'] == 'voxel':
            self._zu_kloetzen(eigene, float(w['voxel']), float(w['farbspiel']))
        if w['name'] == 'comic':
            self._zu_comic(eigene, w)
        if w['name'] != 'kino' and fremd:
            self._hinweise.append('Stil %s mit Blendkit-Modellen (%s): Sie bleiben realistisch (Lizenz: unverändert) und fallen aus dem Stil. Lieber einfache eigene Formen bauen.' % (STILE[w['name']]['titel'], ', '.join(fremd[:3])))
        if int(w['schrittweite']) > 1:
            for o in eigene:
                if o.type in ('CAMERA', 'LIGHT') or o.name.startswith('Kamera') or (sc.camera and sc.camera.parent == o):
                    continue
                for fc in fcurves_von(o):
                    if not any(md.type in ('STEPPED', 'CYCLES') for md in fc.modifiers):
                        md = fc.modifiers.new('STEPPED')
                        md.frame_step = float(w['schrittweite'])
        if schritt >= 8 and not getattr(self, '_nachbearbeitet', False):
            self.nachbearbeitung()

    def _stil_hinweise(self, sc):
        """Abweichungen vom gewählten Stil, die man messen kann."""
        w = getattr(self, '_stil', None)
        if not w:
            return []
        titel = STILE[w['name']]['titel']
        aus = []
        lo, hi = w['brennweite']
        if sc.camera and sc.camera.type == 'CAMERA' and not (lo - 0.5 <= sc.camera.data.lens <= hi + 0.5):
            aus.append('Stil %s: Brennweite %d mm liegt außerhalb von %d bis %d mm.' % (titel, round(sc.camera.data.lens), lo, hi))
        if not w['blende'] and sc.camera and sc.camera.type == 'CAMERA' and sc.camera.data.dof.use_dof:
            sc.camera.data.dof.use_dof = False
            aus.append('Stil %s: Unschärfe der Kamera ausgeschaltet (alles scharf).' % titel)
        if bool(sc.render.use_motion_blur) != bool(w['unschaerfe']):
            aus.append('Stil %s: Bewegungsunschärfe gehört %s.' % (titel, 'an' if w['unschaerfe'] else 'aus'))
        if w['name'] == 'kino':
            glatt = [m.name for m in bpy.data.materials if m.users and m.name in ('Boden', 'Wand') and principled(m) and not any(s.is_linked for s in principled(m).inputs)]
            if glatt:
                aus.append('Stil %s: %s ohne Struktur. baxos.oberflaeche oder baxos.pbr nehmen.' % (titel, ', '.join(glatt)))
        return aus

    def _zu_comic(self, objekte, w):
        sc = bpy.context.scene
        gemacht = set()
        for o in objekte:
            for slot in o.material_slots:
                m = slot.material
                if m is None or m.name in gemacht or m.get(BLENDKIT):
                    continue
                gemacht.add(m.name)
                p = principled(m)
                if p is None or leuchtet(m, p) or durchsichtig(p) or m.get('baxos_wetter'):
                    continue
                self._comic_material(m, p, w)
        # Umrisslinien: eine dunkle, nach außen versetzte Hülle, von der man nur die Rückseite sieht.
        strich = bpy.data.materials.new('Kontur')
        strich.use_nodes = True
        nt = strich.node_tree
        nt.nodes.remove(nt.nodes.get('Principled BSDF'))
        e = nt.nodes.new('ShaderNodeEmission')
        e.inputs[0].default_value = hex_linear(w['linienfarbe'])
        nt.links.new(e.outputs[0], nt.nodes.get('Material Output').inputs['Surface'])
        strich.use_backface_culling = True
        strich.use_backface_culling_shadow = True
        kam = sc.camera
        if kam is None or kam.type != 'CAMERA':
            return
        jetzt = sc.frame_current
        sc.frame_set((sc.frame_start + sc.frame_end) // 2)
        auge = kam.matrix_world.translation.copy()
        rx, ry = sc.render.resolution_x, sc.render.resolution_y
        # Bildhöhe in Metern je Meter Abstand; die Linie ist ein fester Anteil davon.
        oeffnung = kam.data.sensor_width / kam.data.lens * (1.0 if ry >= rx else ry / float(rx))
        for o in objekte:
            if o.type != 'MESH' or not o.data.polygons or o.hide_render:
                continue
            # Nasser Boden ohne Hülle: sie läge vor der Spiegelung in den Pfützen.
            if any(s.material and (s.material.get('baxos_leuchtet') or s.material.get('baxos_nass')) for s in o.material_slots):
                continue
            ecken = [o.matrix_world @ mathutils.Vector(c) for c in o.bound_box]
            lo = [min(c[i] for c in ecken) for i in range(3)]
            hi = [max(c[i] for c in ecken) for i in range(3)]
            nah = mathutils.Vector([min(max(auge[i], lo[i]), hi[i]) for i in range(3)])
            weit = max((nah - auge).length, 0.5)
            masse = max(abs(s) for s in o.matrix_world.to_scale()) or 1.0
            if not o.data.materials:
                o.data.materials.append(self.material('Ohne Farbe', '#C9C9C9', 'matt'))
            if not any(x is strich for x in o.data.materials):
                o.data.materials.append(strich)
            md = o.modifiers.new('Kontur', 'SOLIDIFY')
            md.thickness = -float(w['linie']) * oeffnung * weit / masse
            md.offset = -1.0
            md.use_flip_normals = True
            md.use_rim = False
            md.material_offset = 999
        sc.frame_set(jetzt)

    def _comic_material(self, m, p, w):
        nt = m.node_tree
        ton = grundton(m, p)
        m['baxos_grundton'] = ton
        weiss = nt.nodes.new('ShaderNodeBsdfDiffuse')
        weiss.inputs['Color'].default_value = (1.0, 1.0, 1.0, 1.0)
        rgb = nt.nodes.new('ShaderNodeShaderToRGB')
        nt.links.new(weiss.outputs[0], rgb.inputs[0])
        hell = nt.nodes.new('ShaderNodeRGBToBW')
        nt.links.new(rgb.outputs[0], hell.inputs[0])
        rampe = nt.nodes.new('ShaderNodeValToRGB')
        r = rampe.color_ramp
        r.interpolation = 'CONSTANT'
        s1, s2 = w['stufen']
        r.elements[0].position, r.elements[0].color = 0.0, hex_linear(w['schatten'])
        r.elements[1].position, r.elements[1].color = float(s1), hex_linear(w['mitte'])
        r.elements.new(float(s2)).color = (1.0, 1.0, 1.0, 1.0)
        nt.links.new(hell.outputs[0], rampe.inputs[0])

        def mische(faktor, a, b, art):
            k = mix_farbe(nt, art)
            for sockel, x in ((k.inputs[0], faktor), (mix_ein(k, 'A'), a), (mix_ein(k, 'B'), b)):
                if isinstance(x, bpy.types.NodeSocket):
                    nt.links.new(x, sockel)
                else:
                    sockel.default_value = x
            return mix_aus(k)

        # Farbe des Lichts ohne seine Helligkeit: die Laterne färbt warm, das Fenster kühl.
        teiler = nt.nodes.new('ShaderNodeMath')
        teiler.operation = 'MAXIMUM'
        nt.links.new(hell.outputs[0], teiler.inputs[0])
        teiler.inputs[1].default_value = 0.0001
        rein = mische(1.0, rgb.outputs[0], teiler.outputs[0], 'DIVIDE')
        licht = mische(float(w['lichtfarbe']), (1.0, 1.0, 1.0, 1.0), rein, 'MIX')
        nass = nt.nodes.get('Pfützenmaske')
        farbe = p.inputs['Base Color'].links[0].from_socket if nass and p.inputs['Base Color'].is_linked else ton
        fertig = mische(1.0, mische(1.0, farbe, rampe.outputs[0], 'MULTIPLY'), licht, 'MULTIPLY')
        aus = nt.nodes.new('ShaderNodeEmission')
        nt.links.new(fertig, aus.inputs[0])
        letzter = aus.outputs[0]
        if nass:
            # Pfützen spiegeln auch im Comic, mit harter Kante.
            glanz = nt.nodes.new('ShaderNodeBsdfGlossy')
            glanz.inputs['Roughness'].default_value = 0.03
            if p.inputs['Normal'].is_linked:
                nt.links.new(p.inputs['Normal'].links[0].from_socket, glanz.inputs['Normal'])
            anteil = nt.nodes.new('ShaderNodeMath')
            anteil.operation = 'MULTIPLY'
            nt.links.new(nass.outputs[0], anteil.inputs[0])
            anteil.inputs[1].default_value = 0.6
            k = nt.nodes.new('ShaderNodeMixShader')
            nt.links.new(anteil.outputs[0], k.inputs[0])
            nt.links.new(aus.outputs[0], k.inputs[1])
            nt.links.new(glanz.outputs[0], k.inputs[2])
            letzter = k.outputs[0]
        nt.links.new(letzter, nt.nodes.get('Material Output').inputs['Surface'])
        m['baxos_comic'] = 1

    def _zu_kloetzen(self, objekte, kante, farbspiel):
        """Netze in gleich große Klötze umbauen. Stehende Objekte liegen im gemeinsamen Raster der Welt, bewegte
        behalten ihr eigenes Raster und bewegen sich als Ganzes."""
        tiefe = bpy.context.evaluated_depsgraph_get()
        andere, gesamt, proben = [], 0, 0
        zufall = random.Random(11)
        belegt = set()

        def bewegt_sich(o):
            return o is not None and (o.animation_data is not None or bewegt_sich(o.parent))

        def rang(o):
            # Wer zuerst kommt, behält den Klotz: Leuchten vor Kleinem vor Großem, Scheiben erst nach ihrem Rahmen.
            hell = any(s.material and s.material.name.startswith('Leuchte') for s in o.material_slots)
            return (o.name.startswith('Scheibe'), not hell, o.dimensions.x * o.dimensions.y * o.dimensions.z)

        for o in sorted(objekte, key=rang):
            if o.hide_render or o.type in ('EMPTY', 'CAMERA', 'LIGHT', 'LIGHT_PROBE'):
                continue
            if o.type != 'MESH':
                andere.append(o.name)
                continue
            if not o.data.polygons:
                continue
            fertig = o.evaluated_get(tiefe)
            netz = fertig.to_mesh()
            ort, dreh, masse = o.matrix_world.decompose()
            masse = [s if abs(s) > 1e-9 else 1.0 for s in masse]
            punkte = [mathutils.Vector([v.co[i] * masse[i] for i in range(3)]) for v in netz.vertices]
            gemeinsam = not bewegt_sich(o) and dreh.angle < 1e-4
            # Winziger Versatz: Flächen genau auf einer Rastergrenze zählen so immer zur selben Seite.
            schub = (ort.copy() if gemeinsam else mathutils.Vector((0.0, 0.0, 0.0))) + mathutils.Vector((0.0007, 0.0011, 0.0013)) * kante
            netz.calc_loop_triangles()
            zellen = {}
            naechster = mathutils.geometry.closest_point_on_tri
            halb = kante / 2
            for t in netz.loop_triangles:
                a, b, c = (punkte[i] + schub for i in t.vertices)
                von = [int(math.floor(min(a[i], b[i], c[i]) / kante)) for i in range(3)]
                bis = [int(math.floor(max(a[i], b[i], c[i]) / kante)) for i in range(3)]
                proben += (bis[0] - von[0] + 1) * (bis[1] - von[1] + 1) * (bis[2] - von[2] + 1)
                if proben > MAX_PROBEN:
                    raise ValueError('Stil Voxel: „%s“ ist zu groß für Klötze von %.2f. Größere Klötze nehmen (baxos.stil("voxel", voxel=%.2f)) oder die Fläche verkleinern.' % (o.name, kante, kante * 2))
                for x in range(von[0], bis[0] + 1):
                    for y in range(von[1], bis[1] + 1):
                        for z in range(von[2], bis[2] + 1):
                            mitte = mathutils.Vector(((x + 0.5) * kante, (y + 0.5) * kante, (z + 0.5) * kante))
                            d = naechster(mitte, a, b, c) - mitte
                            if max(abs(d.x), abs(d.y), abs(d.z)) <= halb:
                                weit = d.length
                                alt = zellen.get((x, y, z))
                                if alt is None or weit < alt[0]:
                                    zellen[(x, y, z)] = (weit, t.material_index)
            fertig.to_mesh_clear()
            sichtbar = zellen
            if gemeinsam:
                sichtbar = {k: v for k, v in zellen.items() if k not in belegt}
                belegt.update(sichtbar)
            gesamt += len(sichtbar)
            if gesamt > MAX_KLOETZE:
                raise ValueError('Stil Voxel: Die Szene bräuchte mehr als %d Klötze. Größere Klötze nehmen (baxos.stil("voxel", voxel=%.2f)) oder weniger Fläche bauen.' % (MAX_KLOETZE, kante * 1.5))
            ecken, index, flaechen, stoffe, ton = [], {}, [], [], []

            def ecke(k):
                if k not in index:
                    index[k] = len(ecken)
                    ecken.append(tuple((k[i] * kante - schub[i]) / masse[i] for i in range(3)))
                return index[k]

            for (x, y, z), (_, stoff) in sichtbar.items():
                spiel = 1.0 + farbspiel * (zufall.random() * 2 - 1)
                for (dx, dy, dz), form in SEITEN:
                    if (x + dx, y + dy, z + dz) in sichtbar:
                        continue
                    flaechen.append([ecke((x + i, y + j, z + k)) for i, j, k in form])
                    stoffe.append(stoff)
                    ton.append(spiel)
            me = bpy.data.meshes.new(o.data.name + ' Klötze')
            me.from_pydata(ecken, [], flaechen)
            for s in o.material_slots:
                me.materials.append(s.material)
            me.polygons.foreach_set('material_index', stoffe)
            attr = me.attributes.new('Klotz', 'FLOAT', 'FACE')
            attr.data.foreach_set('value', ton)
            # Jede Seite von 0 bis 1: daraus rechnet das Material die dunkle Fuge am Rand des Klotzes.
            uv = me.uv_layers.new(name='Klotzseite')
            uv.data.foreach_set('uv', (0.0, 0.0, 1.0, 0.0, 1.0, 1.0, 0.0, 1.0) * len(flaechen))
            me.update()
            o.modifiers.clear()
            o.data = me
            # Material am Objekt statt am Netz: Zuordnung mitnehmen.
            for i, s in enumerate(o.material_slots):
                if s.link == 'OBJECT' and s.material is not None:
                    me.materials[i] = s.material
        for m in {s.material for o in objekte if o.type == 'MESH' for s in o.material_slots if s.material}:
            p = principled(m)
            if p is None or leuchtet(m, p) or m.get(BLENDKIT) or m.get('baxos_wetter'):
                continue
            nt = m.node_tree
            ton_m = grundton(m, p)
            m['baxos_grundton'] = ton_m
            nass = nt.nodes.get('Pfützenmaske')
            farbe = p.inputs['Base Color'].links[0].from_socket if nass and p.inputs['Base Color'].is_linked else None
            a = nt.nodes.new('ShaderNodeAttribute')
            a.attribute_name = 'Klotz'
            k = mix_farbe(nt, 'MULTIPLY')
            k.inputs[0].default_value = 1.0
            if farbe is not None:
                nt.links.new(farbe, mix_ein(k, 'A'))
            else:
                mix_ein(k, 'A').default_value = ton_m
            seite = nt.nodes.new('ShaderNodeUVMap')
            seite.uv_map = 'Klotzseite'
            xyz = nt.nodes.new('ShaderNodeSeparateXYZ')
            nt.links.new(seite.outputs[0], xyz.inputs[0])

            def rechne(op, x, y):
                q = nt.nodes.new('ShaderNodeMath')
                q.operation = op
                for i, v in enumerate((x, y)):
                    if isinstance(v, (int, float)):
                        q.inputs[i].default_value = v
                    else:
                        nt.links.new(v, q.inputs[i])
                return q.outputs[0]

            rand_x = rechne('ABSOLUTE', rechne('SUBTRACT', xyz.outputs[0], 0.5), 0.0)
            rand_y = rechne('ABSOLUTE', rechne('SUBTRACT', xyz.outputs[1], 0.5), 0.0)
            fuge = rechne('GREATER_THAN', rechne('MAXIMUM', rand_x, rand_y), 0.5 - FUGE)
            hell = rechne('MULTIPLY', a.outputs['Fac'], rechne('SUBTRACT', 1.0, rechne('MULTIPLY', fuge, 0.35)))
            nt.links.new(hell, mix_ein(k, 'B'))
            nt.links.new(mix_aus(k), p.inputs['Base Color'])
        if andere:
            self._hinweise.append('Stil Voxel: %s sind Kurven oder Texte und bleiben, wie sie sind. Für Klötze als Netz bauen.' % ', '.join(andere[:4]))


# Seiten eines Klotzes: Nachbar und Ecken (gegen den Uhrzeigersinn von außen).
SEITEN = (
    ((-1, 0, 0), ((0, 0, 0), (0, 0, 1), (0, 1, 1), (0, 1, 0))),
    ((1, 0, 0), ((1, 0, 0), (1, 1, 0), (1, 1, 1), (1, 0, 1))),
    ((0, -1, 0), ((0, 0, 0), (1, 0, 0), (1, 0, 1), (0, 0, 1))),
    ((0, 1, 0), ((0, 1, 0), (0, 1, 1), (1, 1, 1), (1, 1, 0))),
    ((0, 0, -1), ((0, 0, 0), (0, 1, 0), (1, 1, 0), (1, 0, 0))),
    ((0, 0, 1), ((0, 0, 1), (1, 0, 1), (1, 1, 1), (0, 1, 1))),
)


# ── Bauschritte ──────────────────────────────────────────────────────────────

def schritt_fehlt(sc, schritt):
    """Was der Bauschritt laut Szene noch nicht erfüllt (messbar). Leer = der Schritt ist gebaut."""
    formen = [o for o in sc.objects if o.type in ('MESH', 'CURVE', 'FONT') and not o.hide_render and not o.get(SCHRITT) and not o.get(BLENDKIT)]
    bk = any(o.get(BLENDKIT) for o in sc.objects)
    stoffe = {s.material for o in formen for s in o.material_slots if s.material and s.material.name != 'Kontur'}
    echte = [(m, principled(m)) for m in stoffe if principled(m)]
    aus = []
    if schritt == 1 and not formen and not bk:
        aus.append('Es steht noch keine Form in der Szene.')
    if schritt == 2:
        ohne = [o.name for o in formen if not any(s.material for s in o.material_slots)]
        if ohne:
            aus.append('Ohne Farbe: %s.' % ', '.join(ohne[:6]))
    if schritt == 3 and not bk and not any(p.inputs['Base Color'].is_linked or p.inputs['Normal'].is_linked for _, p in echte):
        aus.append('Kein Material hat eine Textur (baxos.oberflaeche, baxos.holz, baxos.pbr). Braucht der Stil keine, Schritt 3 unter ausgelassen nennen.')
    if schritt == 4 and not bk and len(echte) > 1:
        rau = {round(p.inputs['Roughness'].default_value, 2) for _, p in echte if not p.inputs['Roughness'].is_linked}
        if len(rau) <= 1 and not any(p.inputs['Roughness'].is_linked for _, p in echte):
            aus.append('Alle Materialien glänzen gleich. Matt und glänzend trennen (rauheit, baxos.nass).')
    if schritt == 5 and not any(o.type == 'LIGHT' for o in sc.objects) and not (sc.world and sc.world.get('baxos_hdri')):
        aus.append('Kein Licht in der Szene.')
    if schritt == 6 and not any(o.get(SCHRITT) == 6 or o.name.startswith('Dunst') for o in sc.objects):
        aus.append('Kein Nebel in der Szene (baxos.nebel). Braucht die Szene keinen, Schritt 6 unter ausgelassen nennen.')
    if schritt == 7 and not any(o.get(SCHRITT) == 7 for o in sc.objects):
        aus.append('Kein Regen in der Szene (baxos.regen). Braucht die Szene keinen, Schritt 7 unter ausgelassen nennen.')
    if schritt == 8 and not sc.render.film_transparent:
        baum = getattr(sc, 'compositing_node_group', None) if hasattr(sc, 'compositing_node_group') else (sc.node_tree if sc.use_nodes else None)
        if baum is None:
            aus.append('Keine Nachbearbeitung (baxos.nachbearbeitung).')
    return aus


def pruefansicht(sc, schritt):
    """Szene für das Prüfbild eines Bauschritts herrichten: Schritt 1 alles in grauem Ton, bis 4 neutrales Licht, davor
    kein Nebel, Regen und keine Nachbearbeitung. Gibt eine Funktion zurück, die alles zurückstellt."""
    zurueck = []

    def stelle(ziel, name, wert):
        alt = getattr(ziel, name)
        zurueck.append(lambda: setattr(ziel, name, alt))
        setattr(ziel, name, wert)

    if schritt < 8:
        stelle(sc.render, 'use_compositing', False)
    for o in list(sc.objects):
        teil = 6 if o.name.startswith('Dunst') else o.get(SCHRITT)
        if teil and teil > schritt:
            stelle(o, 'hide_render', True)
    if schritt < 7:
        for m in bpy.data.materials:
            k = m.node_tree.nodes.get('Ringstärke') if m.node_tree else None
            if k:
                stelle(k.outputs[0], 'default_value', 0.0)
    if schritt <= 4:
        for o in list(sc.objects):
            if o.type == 'LIGHT':
                stelle(o, 'hide_render', True)
        neutral = bpy.data.worlds.new('Prüfwelt')
        neutral.use_nodes = True
        hg = neutral.node_tree.nodes.get('Background')
        hg.inputs[0].default_value = (0.55, 0.57, 0.6, 1.0)
        hg.inputs[1].default_value = 0.55
        stelle(sc, 'world', neutral)
        stelle(sc.view_settings, 'exposure', 0.0)
        daten = bpy.data.lights.new('Prüflicht', 'SUN')
        daten.energy = 1.8
        daten.angle = math.radians(12)
        lampe = bpy.data.objects.new('Prüflicht', daten)
        sc.collection.objects.link(lampe)
        # Von schräg hinter der Kamera: Kanten und Tiefe sind zu sehen.
        kam = sc.camera
        dreh = kam.matrix_world.to_euler('XYZ').z if kam else 0.0
        lampe.rotation_euler = (math.radians(50), 0.0, dreh + math.radians(-35))

        def weg():
            bpy.data.objects.remove(lampe, do_unlink=True)
            bpy.data.lights.remove(daten)
            bpy.data.worlds.remove(neutral)
        zurueck.insert(0, weg)
    if schritt == 1:
        ton = bpy.data.materials.new('Prüfton')
        ton.use_nodes = True
        p = principled(ton)
        p.inputs['Base Color'].default_value = (0.5, 0.49, 0.47, 1.0)
        p.inputs['Roughness'].default_value = 0.8
        stelle(bpy.context.view_layer, 'material_override', ton)
        for o in sc.objects:
            for md in o.modifiers:
                if md.name == 'Kontur':
                    stelle(md, 'show_render', False)
        zurueck.insert(0, lambda: bpy.data.materials.remove(ton))

    def herstellen():
        for f in reversed(zurueck):
            f()
    return herstellen


def fuer_glb(sc):
    """Für die 3D-Ansicht im Board: glTF kennt nur einfache Materialien. Comic-Umrisse weg, Farbstufen und gerechnete
    Texturen durch ihre Grundfarbe ersetzen. Läuft nach dem Speichern der .blend."""
    for o in sc.objects:
        for md in [x for x in o.modifiers if x.name == 'Kontur']:
            o.modifiers.remove(md)
    for m in bpy.data.materials:
        p = principled(m)
        if p is None or not m.get('baxos_grundton'):
            continue
        nt = m.node_tree
        for name in ('Base Color', 'Roughness', 'Normal'):
            for li in list(p.inputs[name].links):
                nt.links.remove(li)
        p.inputs['Base Color'].default_value = tuple(m['baxos_grundton'])
        if m.get('baxos_comic'):
            nt.links.new(p.outputs[0], nt.nodes.get('Material Output').inputs['Surface'])
