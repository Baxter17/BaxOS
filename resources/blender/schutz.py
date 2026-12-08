"""
Schutzprüfung für Blender-Skripte der Teams (BaxOS, Team 3D).

Ein Blender-Skript ist vollwertiges Python. Bevor BaxOS ein Skript eines Agenten in Blender ausführt, prüft
diese Datei den Quelltext (ohne ihn auszuführen): erlaubt sind nur Blender- und Rechenbefehle, kein Zugriff
auf Dateien, Netz, System, Zwischenablage oder Einstellungen, kein eigener Python-Code in der Szene (Treiber,
Text-Blöcke, Skript-Knoten). Danach läuft das Skript mit eingeschränkten eingebauten Funktionen (SICHERE_BUILTINS)
und einem eigenen __import__, der nur die erlaubten Module lädt. runner.py prüft die fertige Szene zusätzlich
(nachpruefen in runner.py).

Das ist ein Schutzgeländer gegen Fehler und gegen Anweisungen aus fremdem Inhalt, keine vollständige Sandbox:
Python lässt sich nicht beweisbar abschotten. Darum die Regel „lieber zu viel sperren“: Namen, die Dateien,
Pfade, Skripte oder Einstellungen berühren, sind gesperrt, auch wenn sie an einer Stelle harmlos wären.

Außerdem prüft gltf_verweise() ein 3D-Modell aus dem Board vor dem Import (baxos.modell in runner.py).

Läuft mit jedem Python 3.8+ (für die Tests ohne Blender).
"""

import ast
import json
import struct

MAX_ZEICHEN = 120_000

# Module, die ein Skript laden darf (auch Untermodule davon, z. B. mathutils.noise).
ERLAUBTE_MODULE = ('bpy', 'bmesh', 'mathutils', 'math', 'random', 'colorsys', 'itertools')

# Namen, die nie vorkommen dürfen (Attribut, Variable, Schlüsselwort-Argument, Import).
GESPERRT_GENAU = {
    # Dateien und Pfade
    'filepath', 'filepath_raw', 'filepath_from_user', 'filename', 'files', 'directory', 'abspath', 'relpath',
    'path', 'base_path', 'file', 'cachefile', 'cache_files', 'use_disk_cache', 'use_external', 'disk_cache',
    'cache_directory', 'pack', 'unpack', 'packed_file', 'packed_files', 'reload', 'write_still',
    # Python ausführen oder an Interna kommen
    'exec', 'eval', 'compile', 'open', 'input', 'breakpoint', 'help', 'globals', 'locals', 'vars', 'dir',
    'getattr', 'setattr', 'delattr', 'hasattr', 'super', 'memoryview', 'classmethod',
    'staticmethod', 'property', 'format', 'format_map', 'mro', 'as_module', 'as_string', 'execfile',
    'gi_frame', 'gi_code', 'gi_yieldfrom', 'cr_frame', 'cr_code', 'cr_await', 'ag_frame', 'ag_code', 'f_globals',
    'f_locals', 'f_builtins', 'f_back', 'f_code', 'tb_frame', 'tb_next', 'co_code', 'func_globals', 'func_code',
    'im_func', 'im_self', 'expression',
    # Bereiche von Blender, die Dateien, Skripte, Einstellungen oder das System berühren
    'utils', 'app', 'texts', 'text', 'libraries', 'library', 'wm', 'msgbus', 'extensions', 'asset', 'console',
    'sequencer', 'sequence_editor', 'sequence_editor_create', 'sequences', 'strips', 'sound', 'sounds',
    'movieclips', 'buttons', 'outliner', 'screen', 'workspace', 'ui', 'fluid', 'temp_data',
}

# Verbotene Anfänge (save_as_mainfile, load, export_scene, import_scene, write, read_homefile, open_mainfile …).
GESPERRT_ANFANG = ('save', 'load', 'write', 'read', 'open', 'exec', 'reload', 'unpack', 'pack_all', 'play',
                   'new_movie', 'new_image', 'new_sound', 'new_effect', 'new_meta')

# Verbotene Bestandteile.
GESPERRT_TEIL = ('driver', 'handler', 'script', 'librar', 'addon', 'preference', 'python', 'console', 'shell', 'system',
                 'subprocess', 'socket', 'urllib', 'request', 'http', 'clipboard', 'window_manager', 'tempdir',
                 'temp_dir', 'filepath', 'directory', 'packed', 'online', 'export', 'import', 'external', 'lib_',
                 'copybuffer', 'pastebuffer', 'file_')

# Knoten-Arten, die in der Szene nicht vorkommen dürfen (Prüfung der fertigen Szene in runner.py).
GESPERRTE_KNOTEN_ANFANG = ('ShaderNodeScript', 'GeometryNodeImport', 'CompositorNodeOutputFile', 'GeometryNodeTool', 'GeometryNodeBake')

SICHERE_BUILTIN_NAMEN = (
    'abs', 'all', 'any', 'bool', 'callable', 'chr', 'dict', 'divmod', 'enumerate', 'filter', 'float', 'frozenset',
    'int', 'isinstance', 'iter', 'len', 'list', 'map', 'max', 'min', 'next', 'ord', 'pow', 'print', 'range', 'repr',
    'reversed', 'round', 'set', 'slice', 'sorted', 'str', 'sum', 'tuple', 'zip',
    'Exception', 'ValueError', 'TypeError', 'KeyError', 'IndexError', 'RuntimeError', 'ZeroDivisionError',
    'StopIteration', 'AttributeError', 'ArithmeticError', 'LookupError', 'AssertionError',
)

# Syntax, die ein Szenen-Skript nicht braucht und die Wege an der Prüfung vorbei öffnet.
GESPERRTE_SYNTAX = {
    'AsyncFunctionDef': 'async-Funktionen',
    'AsyncFor': 'async for',
    'AsyncWith': 'async with',
    'Await': 'await',
    'Yield': 'yield (Generatoren)',
    'YieldFrom': 'yield from',
    'Global': 'global',
    'Nonlocal': 'nonlocal',
    'ClassDef': 'Klassen',
}


def name_grund(name):
    """Leerer Text = Name erlaubt, sonst der Grund."""
    if not isinstance(name, str) or not name:
        return ''
    if name.startswith('_'):
        return 'Namen mit Unterstrich am Anfang sind gesperrt'
    n = name.lower()
    if n in GESPERRT_GENAU:
        return 'gesperrter Name'
    for a in GESPERRT_ANFANG:
        if n.startswith(a):
            return 'Dateizugriff (Laden, Speichern, Import, Export) macht BaxOS selbst'
    for t in GESPERRT_TEIL:
        if t in n:
            return 'berührt Dateien, Skripte, Einstellungen oder das System'
    return ''


def modul_erlaubt(modul):
    if not isinstance(modul, str) or not modul:
        return False
    for teil in modul.split('.'):
        if name_grund(teil):
            return False
    wurzel = modul.split('.')[0]
    return wurzel in ERLAUBTE_MODULE


def pruefe(quelle):
    """
    Prüft den Quelltext eines Szenen-Skripts. Gibt eine Liste von Befunden zurück, je „Zeile N: …“.
    Leere Liste = das Skript darf laufen.
    """
    if not isinstance(quelle, str):
        return ['Das Skript ist kein Text.']
    if len(quelle) > MAX_ZEICHEN:
        return ['Das Skript ist länger als %d Zeichen.' % MAX_ZEICHEN]
    try:
        baum = ast.parse(quelle, filename='szene.py', mode='exec')
    except SyntaxError as e:
        return ['Zeile %s: Syntaxfehler: %s' % (e.lineno, e.msg)]
    befunde = []

    def melde(knoten, text):
        zeile = getattr(knoten, 'lineno', '?')
        eintrag = 'Zeile %s: %s' % (zeile, text)
        if eintrag not in befunde:
            befunde.append(eintrag)

    def name_pruefen(knoten, name, art):
        grund = name_grund(name)
        if grund:
            melde(knoten, '%s „%s“: %s.' % (art, name, grund))

    for k in ast.walk(baum):
        art = type(k).__name__
        if art in GESPERRTE_SYNTAX:
            melde(k, '%s sind in Szenen-Skripten nicht erlaubt.' % GESPERRTE_SYNTAX[art])
            continue
        if isinstance(k, ast.Import):
            for a in k.names:
                if not modul_erlaubt(a.name):
                    melde(k, 'Import „%s“ ist nicht erlaubt. Erlaubt: %s.' % (a.name, ', '.join(ERLAUBTE_MODULE)))
                if a.asname:
                    name_pruefen(k, a.asname, 'Name')
        elif isinstance(k, ast.ImportFrom):
            if k.level:
                melde(k, 'Relative Importe sind nicht erlaubt.')
            elif not modul_erlaubt(k.module or ''):
                melde(k, 'Import aus „%s“ ist nicht erlaubt. Erlaubt: %s.' % (k.module, ', '.join(ERLAUBTE_MODULE)))
            for a in k.names:
                if a.name == '*':
                    melde(k, 'import * ist nicht erlaubt.')
                else:
                    name_pruefen(k, a.name, 'Import')
                if a.asname:
                    name_pruefen(k, a.asname, 'Name')
        elif isinstance(k, ast.Attribute):
            name_pruefen(k, k.attr, 'Attribut')
        elif isinstance(k, ast.Name):
            name_pruefen(k, k.id, 'Name')
        elif isinstance(k, ast.keyword):
            if k.arg is not None:
                name_pruefen(k, k.arg, 'Argument')
        elif isinstance(k, ast.arg):
            name_pruefen(k, k.arg, 'Parameter')
        elif isinstance(k, (ast.FunctionDef, ast.Lambda)):
            if isinstance(k, ast.FunctionDef):
                name_pruefen(k, k.name, 'Funktion')
                if k.decorator_list:
                    melde(k, 'Dekoratoren sind nicht erlaubt.')
        elif isinstance(k, ast.ExceptHandler):
            if k.name:
                name_pruefen(k, k.name, 'Name')
        elif isinstance(k, ast.Constant) and isinstance(k.value, str):
            if '__' in k.value:
                melde(k, 'Texte mit „__“ sind nicht erlaubt.')
            for teil in GESPERRTE_KNOTEN_ANFANG:
                if teil.lower() in k.value.lower():
                    melde(k, 'Der Knoten „%s“ ist nicht erlaubt (liest Dateien oder führt Code aus).' % k.value)
        elif isinstance(k, ast.Constant) and isinstance(k.value, bytes):
            melde(k, 'Bytes-Texte sind nicht erlaubt.')
    return befunde


def sicheres_import(erlaubt=ERLAUBTE_MODULE):
    """__import__ für die Skripte: nur erlaubte Module, sonst ImportError."""
    import builtins

    echt = builtins.__import__

    def _import(name, globals=None, locals=None, fromlist=(), level=0):
        if level != 0 or not modul_erlaubt(name):
            raise ImportError('Import „%s“ ist in Szenen-Skripten nicht erlaubt.' % name)
        for n in fromlist or ():
            if n != '*' and name_grund(n):
                raise ImportError('Import „%s“ aus „%s“ ist nicht erlaubt.' % (n, name))
        return echt(name, globals, locals, fromlist, level)

    return _import


def sichere_builtins():
    import builtins

    werte = {n: getattr(builtins, n) for n in SICHERE_BUILTIN_NAMEN}
    werte['__import__'] = sicheres_import()
    werte['True'] = True
    werte['False'] = False
    werte['None'] = None
    return werte


def _gltf_json(pfad):
    """JSON eines Modells, gelesen wie der glTF-Import von Blender: .glb (erstes Stück JSON) oder ganze .gltf."""
    with open(pfad, 'rb') as f:
        kopf = f.read(12)
        if kopf[:4] != b'glTF':
            return json.loads(str(kopf + f.read(), encoding='utf-8'))
        stueck = f.read(8)
        if len(kopf) < 12 or len(stueck) < 8:
            raise ValueError('zu kurz')
        laenge, art = struct.unpack('<I4s', stueck)
        if art != b'JSON':
            raise ValueError('erstes Stück ist kein JSON')
        daten = f.read(laenge)
        if len(daten) != laenge:
            raise ValueError('JSON unvollständig')
        return json.loads(str(daten, encoding='utf-8'))


def gltf_verweise(pfad):
    """
    Verweise eines Modells (.glb/.gltf) auf Dateien: Bilder und Puffer mit uri. Der glTF-Import liest sie von der
    Platte, auch mit absolutem Pfad oder ../, und packt den Inhalt ein. So könnte ein Modell aus dem Board eine
    beliebige Datei als Textur oder Netz in die Szene holen. Erlaubt sind nur eingebettete Daten (Puffer der .glb
    oder data:…;base64,). Ein data: ohne ;base64, liest der Import auch als Pfad, darum zählt es als Verweis.
    Gibt die Befunde als kurze Texte zurück (leer: alles eingebettet). Lässt sich die Datei nicht lesen, ist das
    ebenfalls ein Befund.
    """
    try:
        gltf = _gltf_json(pfad)
    except (OSError, ValueError, RecursionError) as e:
        return ['die Datei lässt sich nicht als glTF lesen (%s)' % str(e)[:80]]
    if not isinstance(gltf, dict):
        return ['die Datei ist kein glTF']
    befunde = []
    for liste, was in (('buffers', 'Puffer'), ('images', 'Bild')):
        eintraege = gltf.get(liste)
        if eintraege is None:
            continue
        if not isinstance(eintraege, list):
            befunde.append('%s: unbekanntes Format' % liste)
            continue
        for i, e in enumerate(eintraege):
            uri = e.get('uri') if isinstance(e, dict) else None
            if not isinstance(e, dict):
                befunde.append('%s %d: unbekanntes Format' % (was, i))
            elif uri is not None and not (isinstance(uri, str) and uri.startswith('data:') and ';base64,' in uri):
                name = e.get('name') if isinstance(e.get('name'), str) else str(i)
                befunde.append('%s „%s“ verweist auf „%s“' % (was, name[:60], str(uri)[:80]))
    return befunde
