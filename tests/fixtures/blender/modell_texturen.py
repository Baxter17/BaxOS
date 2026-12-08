"""
Prüft baxos.modell (runner.py) in echtem Blender (bpy). Aufruf: <python mit bpy> modell_texturen.py <runner-ordner>
Baut die Testdateien selbst (.glb mit eingebetteter Textur und mit Verweisen auf eine Datei der Platte), lässt je
eine ganze Szene bauen (art_szene: Schutzprüfung, Skript, Nachprüfung, Speichern, Vorschau, .glb fürs Board) und
gibt die Ergebnisse als eine JSON-Zeile aus. Endet mit os._exit, weil bpy als Modul nach glTF beim Beenden abstürzen kann.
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

T = tempfile.mkdtemp(prefix='baxos-modell-')
KARTEN = os.path.join(T, 'daten', 'assets')
ergebnis = {}


def png(rgb):
    roh = b''.join(b'\x00' + bytes(rgb) * 4 for _ in range(4))

    def stueck(t, d):
        return struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    return b'\x89PNG\r\n\x1a\n' + stueck(b'IHDR', struct.pack('>IIBBBBB', 4, 4, 8, 2, 0, 0, 0)) + stueck(b'IDAT', zlib.compress(roh)) + stueck(b'IEND', b'')


def glb(name, bild=None, puffer_uri=None):
    """Dreieck mit Textur. bild: {'eingebettet': png} (in der .glb) oder {'uri': …}. puffer_uri: die Textur liegt in
    einem zweiten Puffer, der auf eine Datei verweist."""
    daten = struct.pack('<9f', 0, 0, 0, 1, 0, 0, 0, 1, 0) + struct.pack('<6f', 0, 0, 1, 0, 0, 1)
    sichten = [{'buffer': 0, 'byteOffset': 0, 'byteLength': 36}, {'buffer': 0, 'byteOffset': 36, 'byteLength': 24}]
    puffer = []
    if bild and 'eingebettet' in bild:
        sichten.append({'buffer': 0, 'byteOffset': len(daten), 'byteLength': len(bild['eingebettet'])})
        daten += bild['eingebettet']
        bilder = [{'bufferView': 2, 'mimeType': 'image/png', 'name': '1floor'}]
    elif bild:
        bilder = [{'uri': bild['uri'], 'name': '1floor'}]
    else:
        sichten.append({'buffer': 1, 'byteOffset': 0, 'byteLength': 60})
        puffer.append({'uri': puffer_uri, 'byteLength': 60})
        bilder = [{'bufferView': 2, 'mimeType': 'image/png', 'name': '1floor'}]
    while len(daten) % 4:
        daten += b'\x00'
    j = {'asset': {'version': '2.0'}, 'scene': 0, 'scenes': [{'nodes': [0]}], 'nodes': [{'mesh': 0, 'name': 'Haus'}],
         'meshes': [{'name': 'HausNetz', 'primitives': [{'attributes': {'POSITION': 0, 'TEXCOORD_0': 1}, 'material': 0}]}],
         'materials': [{'name': 'Boden', 'pbrMetallicRoughness': {'baseColorTexture': {'index': 0}}}],
         'textures': [{'source': 0}], 'images': bilder,
         'accessors': [{'bufferView': 0, 'componentType': 5126, 'count': 3, 'type': 'VEC3', 'min': [0, 0, 0], 'max': [1, 1, 0]},
                       {'bufferView': 1, 'componentType': 5126, 'count': 3, 'type': 'VEC2'}],
         'bufferViews': sichten, 'buffers': [{'byteLength': len(daten)}] + puffer}
    js = json.dumps(j).encode()
    while len(js) % 4:
        js += b' '
    inhalt = struct.pack('<II', len(js), 0x4E4F534A) + js + struct.pack('<II', len(daten), 0x004E4942) + daten
    pfad = os.path.join(KARTEN, name + '.glb')
    os.makedirs(KARTEN, exist_ok=True)
    with open(pfad, 'wb') as f:
        f.write(b'glTF' + struct.pack('<II', 2, 12 + len(inhalt)) + inhalt)
    return pfad


# Geheime Datei außerhalb der Karten (ein gültiges PNG, damit Blender sie als Textur nehmen würde).
geheim = os.path.join(T, 'geheim.png')
with open(geheim, 'wb') as f:
    f.write(png((255, 0, 0)))
MODELLE = {
    'eingebettet': glb('eingebettet', {'eingebettet': png((0, 0, 255))}),
    'bild_abs': glb('bild_abs', {'uri': geheim}),
    'bild_rel': glb('bild_rel', {'uri': '../../geheim.png'}),
    # Ohne ;base64, liest der Import auch ein data: als Pfad (normpath macht daraus ../../geheim.png).
    'bild_data': glb('bild_data', {'uri': 'data:x/../../../geheim.png'}),
    'puffer': glb('puffer', puffer_uri='../../geheim.png'),
}

SKRIPT = """baxos.engine('CYCLES')
bpy.context.scene.cycles.samples = 1
objekte = baxos.modell(MODELL)
bpy.ops.object.camera_add(location=(0.5, -3.0, 1.5), rotation=(1.1, 0.0, 0.0))
bpy.context.scene.camera = bpy.context.object
"""


def szene(name, modell, zusatz=''):
    """Ganze Szene wie in BaxOS bauen (art_szene) und das Ergebnis zurückgeben."""
    ordner = os.path.join(T, 'szenen', name)
    os.makedirs(os.path.join(ordner, 'tmp'), exist_ok=True)
    skript = os.path.join(ordner, 'szene.py')
    with open(skript, 'w', encoding='utf-8') as f:
        f.write(SKRIPT.replace('MODELL', repr('m1')) + zusatz)
    runner.auftrag.clear()
    runner.auftrag.update({'art': 'szene', 'ordner': ordner, 'skript': skript, 'blend': os.path.join(ordner, 'szene.blend'),
                           'glb': os.path.join(ordner, 'szene.glb'), 'ergebnis': os.path.join(ordner, 'ergebnis.json'),
                           'breite': 64, 'hoehe': 64, 'bilder': {}, 'modelle': {'m1': MODELLE[modell]}, 'schriften': {},
                           'polyhaven': {}, 'skala': 0.5})
    runner.ergebnis.clear()
    runner.ergebnis.update({'ok': False, 'fehler': [], 'warnungen': [], 'info': {}, 'bilder': []})
    runner.art_szene()
    e = runner.ergebnis
    aus = {'ok': bool(e.get('ok')), 'fehler': list(e.get('fehler') or [])}
    # Was von der Textur in der Szene ist: eingepackte Daten müssen die eigenen (blau) sein, nie die geheime Datei.
    aus['bilder'] = [{'name': im.name, 'pfad': im.filepath, 'eingepackt': bool(im.packed_file),
                      'pfad_kopie': [pf.filepath for pf in im.packed_files],
                      'geheim': bool(im.packed_file) and bytes(im.packed_file.data) == png((255, 0, 0))}
                     for im in bpy.data.images if im.source == 'FILE']
    if aus['ok'] and os.path.isfile(runner.auftrag['glb']):
        with open(runner.auftrag['glb'], 'rb') as f:
            b = f.read()
        n = struct.unpack('<I', b[12:16])[0]
        j = json.loads(b[20:20 + n])
        aus['glb_bilder'] = len(j.get('images', []))
    return aus


def fall(name, f):
    try:
        ergebnis[name] = f()
    except Exception as e:
        ergebnis[name] = {'ausnahme': str(e)[:300], 'spur': traceback.format_exc()[-800:]}


fall('eingebettet', lambda: szene('eingebettet', 'eingebettet'))
for n in ('bild_abs', 'bild_rel', 'bild_data', 'puffer'):
    fall(n, lambda n=n: szene(n, n))
# Ein Skript stellt die eingebettete Textur auf Kachelbild oder Bildfolge um: dann läse Blender vom Pfad.
fall('umgestellt_tiled', lambda: szene('umgestellt_tiled', 'eingebettet', "bpy.data.images['1floor'].source = 'TILED'\n"))
fall('umgestellt_sequence', lambda: szene('umgestellt_sequence', 'eingebettet', "bpy.data.images['1floor'].source = 'SEQUENCE'\n"))

# Zweite Stufe allein (ohne Vorprüfung der .glb): ein Bild, das als Datei daneben liegt, gilt trotzdem nicht.
# Fremde Puffer und data: ohne ;base64, sieht nur die Vorprüfung: deren Bytes sehen nach dem Import eingebettet aus.
vorpruefung = runner.schutz.gltf_verweise
runner.schutz.gltf_verweise = lambda pfad: []
fall('ohne_vorpruefung_abs', lambda: szene('ohne_vorpruefung_abs', 'bild_abs'))
fall('ohne_vorpruefung_rel', lambda: szene('ohne_vorpruefung_rel', 'bild_rel'))
runner.schutz.gltf_verweise = vorpruefung

print('ERGEBNIS ' + json.dumps(ergebnis))
sys.stdout.flush()
os._exit(0)
