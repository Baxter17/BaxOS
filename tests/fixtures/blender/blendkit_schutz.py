"""
Prüft die Blendkit-Hilfen von runner.py in echtem Blender (bpy). Aufruf: <python mit bpy> blendkit_schutz.py <runner-ordner>
Baut die Testdateien selbst (glTF mit eingebetteter und mit fremder Textur, .blend mit Material und Modell) und gibt
die Ergebnisse als eine JSON-Zeile aus. Endet mit os._exit, weil bpy als Modul nach glTF beim Beenden abstürzen kann.
"""
import importlib.util
import json
import os
import struct
import sys
import tempfile
import traceback
import zlib

R = sys.argv[1]
sys.path.insert(0, R)
sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location('runner', os.path.join(R, 'runner.py'))
runner = importlib.util.module_from_spec(spec)
spec.loader.exec_module(runner)
import bpy  # noqa: E402

T = tempfile.mkdtemp(prefix='baxos-bk-schutz-')
CACHE = os.path.join(T, 'blendkit')
ergebnis = {}


def png(rgb):
    roh = b''.join(b'\x00' + bytes(rgb) * 4 for _ in range(4))

    def stueck(t, d):
        return struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    return b'\x89PNG\r\n\x1a\n' + stueck(b'IHDR', struct.pack('>IIBBBBB', 4, 4, 8, 2, 0, 0, 0)) + stueck(b'IDAT', zlib.compress(roh)) + stueck(b'IEND', b'')


def glb(pfad, uri=None, eingebettet=None, puffer_uri=None):
    daten = struct.pack('<9f', 0, 0, 0, 1, 0, 0, 0, 1, 0) + struct.pack('<6f', 0, 0, 1, 0, 0, 1)
    sichten = [{'buffer': 0, 'byteOffset': 0, 'byteLength': 36}, {'buffer': 0, 'byteOffset': 36, 'byteLength': 24}]
    bilder = []
    if eingebettet is not None:
        sichten.append({'buffer': 0, 'byteOffset': len(daten), 'byteLength': len(eingebettet)})
        daten += eingebettet
        bilder.append({'bufferView': 2, 'mimeType': 'image/png', 'name': 'eingebettet'})
    if uri is not None:
        bilder.append({'uri': uri, 'name': 'fremd'})
    while len(daten) % 4:
        daten += b'\x00'
    j = {'asset': {'version': '2.0'}, 'scene': 0, 'scenes': [{'nodes': [0]}], 'nodes': [{'mesh': 0, 'name': 'Bauteil'}],
         'meshes': [{'name': 'BauteilNetz', 'primitives': [{'attributes': {'POSITION': 0, 'TEXCOORD_0': 1}, 'material': 0}]}],
         'materials': [{'name': 'BauteilMaterial', 'pbrMetallicRoughness': {'baseColorTexture': {'index': 0}}}],
         'textures': [{'source': 0}], 'images': bilder[:1],
         'accessors': [{'bufferView': 0, 'componentType': 5126, 'count': 3, 'type': 'VEC3', 'min': [0, 0, 0], 'max': [1, 1, 0]},
                       {'bufferView': 1, 'componentType': 5126, 'count': 3, 'type': 'VEC2'}],
         'bufferViews': sichten, 'buffers': [dict({'byteLength': len(daten)}, **({'uri': puffer_uri} if puffer_uri else {}))]}
    js = json.dumps(j).encode()
    while len(js) % 4:
        js += b' '
    inhalt = struct.pack('<II', len(js), 0x4E4F534A) + js + struct.pack('<II', len(daten), 0x004E4942) + daten
    os.makedirs(os.path.dirname(pfad), exist_ok=True)
    with open(pfad, 'wb') as f:
        f.write(b'glTF' + struct.pack('<II', 2, 12 + len(inhalt)) + inhalt)


def eintrag(kennung, art, fmt):
    ordner = os.path.join(CACHE, kennung)
    return {'id': kennung, 'art': art, 'format': fmt, 'datei': os.path.join(ordner, 'asset.' + fmt), 'ordner': ordner, 'name': kennung}


# Geheime Datei außerhalb des Zwischenspeichers und ein Bild auf der Platte (gelb), dessen eingepackte Fassung blau ist.
geheim = os.path.join(T, 'geheim.png')
with open(geheim, 'wb') as f:
    f.write(png((255, 0, 0)))
glb(os.path.join(CACHE, 'eingebettet', 'asset.glb'), eingebettet=png((0, 0, 255)))
glb(os.path.join(CACHE, 'fremd_abs', 'asset.glb'), uri=geheim)
glb(os.path.join(CACHE, 'fremd_rel', 'asset.glb'), uri='../../geheim.png')
# Netz aus einer Datei daneben: der Import läse sie als Puffer, danach sähen die Bytes eingebettet aus.
with open(os.path.join(T, 'geheim.bin'), 'wb') as f:
    f.write(struct.pack('<9f', 0, 0, 0, 1, 0, 0, 0, 1, 0) + struct.pack('<6f', 0, 0, 1, 0, 0, 1))
glb(os.path.join(CACHE, 'fremder_puffer', 'asset.glb'), eingebettet=png((0, 0, 255)), puffer_uri='../../geheim.bin')

# Material-.blend: eingepacktes Bild (blau), gespeicherte Pfade zeigen auf eine Datei, die jetzt gelb ist; Python-Treiber.
runner.auftrag.update({'breite': 64, 'hoehe': 64, 'ordner': os.path.join(T, 'out')})
os.makedirs(os.path.join(T, 'out', 'tmp'), exist_ok=True)
runner.grundszene()
platte = os.path.join(T, 'platte.png')
with open(platte, 'wb') as f:
    f.write(png((0, 0, 255)))
im = bpy.data.images.load(platte)
im.pack()
with open(platte, 'wb') as f:
    f.write(png((255, 255, 0)))
m = bpy.data.materials.new('Schnee')
m.use_nodes = True
k = m.node_tree.nodes.new('ShaderNodeTexImage')
k.image = im
m.node_tree.links.new(k.outputs['Color'], m.node_tree.nodes['Principled BSDF'].inputs['Base Color'])
os.makedirs(os.path.join(CACHE, 'material'), exist_ok=True)
bpy.data.libraries.write(os.path.join(CACHE, 'material', 'asset.blend'), {m}, fake_user=True)
fc = m.node_tree.driver_add('nodes["Principled BSDF"].inputs[2].default_value')
fc.driver.type = 'SCRIPTED'
fc.driver.expression = 'int("1") * 0.5'
m.name = 'Treiber'
os.makedirs(os.path.join(CACHE, 'treiber'), exist_ok=True)
bpy.data.libraries.write(os.path.join(CACHE, 'treiber', 'asset.blend'), {m}, fake_user=True)

# Modell-.blend: Würfel in einer Sammlung mit Partikel-Cache aus einem fremden Ordner.
runner.grundszene()
netz = bpy.data.meshes.new('Haus')
netz.from_pydata([(0, 0, 0), (1, 0, 0), (0, 1, 0)], [], [(0, 1, 2)])
o = bpy.data.objects.new('Haus', netz)
s = bpy.data.collections.new('Haus')
s.objects.link(o)
bpy.context.scene.collection.children.link(s)
o.modifiers.new('P', 'PARTICLE_SYSTEM')
o.particle_systems[0].point_cache.use_external = True
o.particle_systems[0].point_cache.filepath = T
os.makedirs(os.path.join(CACHE, 'modell'), exist_ok=True)
bpy.data.libraries.write(os.path.join(CACHE, 'modell', 'asset.blend'), {s}, fake_user=True)

JOB = {'blendkit_dir': CACHE, 'blendkit': {
    'eingebettet': eintrag('eingebettet', 'modell', 'glb'), 'fremd_abs': eintrag('fremd_abs', 'modell', 'glb'),
    'fremd_rel': eintrag('fremd_rel', 'modell', 'glb'), 'fremder_puffer': eintrag('fremder_puffer', 'modell', 'glb'), 'material': eintrag('material', 'material', 'blend'),
    'treiber': eintrag('treiber', 'material', 'blend'), 'modell': eintrag('modell', 'modell', 'blend')}}


def fall(name, f):
    runner.grundszene()
    h = runner.Helfer(JOB)
    try:
        ergebnis[name] = f(h)
    except Exception as e:
        ergebnis[name] = {'fehler': str(e)[:300], 'spur': traceback.format_exc()[-600:] if not isinstance(e, ValueError) else ''}


def pruefen(h):
    return runner.nachpruefen(set(), eingepackt=frozenset(h._eingepackt))


def blau(bild):
    p = list(bild.pixels[:4])
    return [round(x, 2) for x in p]


fall('glb_eingebettet', lambda h: (h.blendkit_modell('eingebettet'), {'pruefen': pruefen(h)})[1])
fall('glb_fremd_abs', lambda h: (h.blendkit_modell('fremd_abs'), {'pruefen': pruefen(h)})[1])
fall('glb_fremd_rel', lambda h: (h.blendkit_modell('fremd_rel'), {'pruefen': pruefen(h)})[1])
fall('glb_fremder_puffer', lambda h: (h.blendkit_modell('fremder_puffer'), {'pruefen': pruefen(h)})[1])


def material(h, quelle):
    mat = h.blendkit_material(None, 'material')
    bild = [b for b in bpy.data.images if b.packed_file][0]
    vorher = {'pfad': bild.filepath, 'eingepackt_pfad': bild.packed_files[0].filepath, 'pruefen': pruefen(h), 'marke': mat.get(runner.BLENDKIT)}
    bild.source = quelle
    try:
        pixel = blau(bild)
    except Exception as e:
        pixel = 'keine Daten: %s' % str(e)[:80]
    return {'vorher': vorher, 'pixel': pixel, 'pruefen': pruefen(h)}


fall('material_tiled', lambda h: material(h, 'TILED'))
fall('material_sequence', lambda h: material(h, 'SEQUENCE'))
fall('treiber', lambda h: (h.blendkit_material(None, 'treiber'), {'pruefen': pruefen(h)})[1])


def modell(h):
    h.blendkit_modell('modell')
    o = [x for x in bpy.data.objects if x.particle_systems][0]
    return {'extern': o.particle_systems[0].point_cache.use_external, 'pruefen': pruefen(h), 'marke': o.get(runner.BLENDKIT)}


fall('modell_cache', modell)


def glb_ansicht(h, eigenes):
    sc = bpy.context.scene
    h.blendkit_modell('eingebettet')
    if eigenes:
        bpy.ops.mesh.primitive_plane_add(size=4)
        h.blendkit_material(bpy.context.active_object, 'material', groesse=2)
    ziel = os.path.join(T, 'ansicht.glb')
    hinweise = runner.glb_schreiben(sc, ziel)
    with open(ziel, 'rb') as f:
        b = f.read()
    n = struct.unpack('<I', b[12:16])[0]
    j = json.loads(b[20:20 + n])
    return {'hinweise': hinweise, 'netze': [x.get('name') for x in j.get('meshes', [])], 'materialien': [x.get('name') for x in j.get('materials', [])], 'bilder': len(j.get('images', []))}


fall('ansicht_gemischt', lambda h: glb_ansicht(h, True))
fall('ansicht_nur_blendkit', lambda h: glb_ansicht(h, False))

print('ERGEBNIS ' + json.dumps(ergebnis))
sys.stdout.flush()
os._exit(0)
