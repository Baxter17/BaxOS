"""
Prüft Bauschritte und Stil-Rezepte (stile.py, wetter.py) in echtem Blender (bpy).
Aufruf: <python mit bpy> stile_schritte.py <runner-ordner>. Rendert winzig mit Cycles, damit es ohne Grafikkarte läuft,
und gibt die Ergebnisse als eine JSON-Zeile aus.
"""
import importlib.util
import json
import os
import struct
import sys
import tempfile
import traceback

R = sys.argv[1]
sys.path.insert(0, R)
sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location('runner', os.path.join(R, 'runner.py'))
runner = importlib.util.module_from_spec(spec)
spec.loader.exec_module(runner)
import bpy  # noqa: E402

T = tempfile.mkdtemp(prefix='baxos-stile-')
KLEIN = "baxos.engine('CYCLES')\nbpy.context.scene.cycles.samples = 1\n"
ergebnis = {}


def szene(name, skript, schritt=None):
    ordner = os.path.join(T, name)
    os.makedirs(os.path.join(ordner, 'tmp'), exist_ok=True)
    datei = os.path.join(ordner, 'szene.py')
    with open(datei, 'w', encoding='utf-8') as f:
        f.write(skript)
    runner.auftrag.clear()
    runner.auftrag.update({'art': 'szene', 'ordner': ordner, 'skript': datei, 'blend': os.path.join(ordner, 'szene.blend'),
                           'glb': os.path.join(ordner, 'szene.glb'), 'ergebnis': os.path.join(ordner, 'ergebnis.json'),
                           'breite': 72, 'hoehe': 128, 'bilder': {}, 'modelle': {}, 'schriften': {}, 'polyhaven': {}, 'skala': 0.5})
    if schritt:
        runner.auftrag['schritt'] = schritt
    runner.ergebnis.clear()
    runner.ergebnis.update({'ok': False, 'fehler': [], 'warnungen': [], 'info': {}, 'bilder': []})
    runner.art_szene()
    e = runner.ergebnis
    aus = {'ok': bool(e.get('ok')), 'fehler': list(e.get('fehler') or []), 'warnungen': list(e.get('warnungen') or []),
           'fehlt': e['info'].get('schritt_fehlt'), 'stil': e['info'].get('stil')}
    if os.path.isfile(runner.auftrag['glb']):
        with open(runner.auftrag['glb'], 'rb') as f:
            b = f.read()
        j = json.loads(b[20:20 + struct.unpack('<I', b[12:16])[0]])
        aus['glb'] = [n.get('name', '') for n in j.get('nodes', [])]
    if aus['ok']:
        # Was gespeichert ist, nicht was die Prüfansicht zeigt.
        bpy.ops.wm.open_mainfile(filepath=runner.auftrag['blend'])
        sc = bpy.context.scene
        aus['versteckt'] = sorted(o.name for o in sc.objects if o.type == 'LIGHT' and o.hide_render)
        aus['pruefreste'] = [w.name for w in bpy.data.worlds if w.name.startswith('Prüf')] + [o.name for o in sc.objects if o.name.startswith('Prüf')]
        baum = getattr(sc, 'compositing_node_group', None) if hasattr(sc, 'compositing_node_group') else (sc.node_tree if sc.use_nodes else None)
        aus['nachbearbeitung'] = baum is not None
        aus['konturen'] = sum(1 for o in sc.objects for m in o.modifiers if m.name == 'Kontur')
    return aus


def fall(name, *a):
    try:
        ergebnis[name] = szene(name, *a)
    except Exception as e:
        ergebnis[name] = {'ausnahme': str(e)[:300], 'spur': traceback.format_exc()[-800:]}


for n in (1, 4, 5):
    fall('kino_%d' % n, "baxos.stil('kino')\n%sbaxos.testszene(schritt=%d)\n" % (KLEIN, n), n)
for s in ('kino', 'comic', 'voxel'):
    fall(s, "baxos.stil('%s')\n%sbaxos.testszene()\n" % (s, KLEIN), 8)
LEER = KLEIN + "bpy.ops.mesh.primitive_cube_add()\nbpy.ops.object.camera_add(location=(0, -6, 1), rotation=(1.4, 0, 0))\nbpy.context.scene.camera = bpy.context.object\n"
for n in range(2, 9):
    fall('fehlt_%d' % n, LEER, n)
fall('unbekannt', "baxos.stil('gibtsnicht')\n")

print('ERGEBNIS ' + json.dumps(ergebnis))
sys.stdout.flush()
os._exit(0)
