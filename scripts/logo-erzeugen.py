# Erzeugt resources/logo/baxos-logo.svg (Kachel), baxos-zeichen.svg und cloud/public/icon.svg. Aufruf: python3 scripts/logo-erzeugen.py .
# PNG, ICO und ICNS entstehen daraus mit Chromium (Playwright) in allen Größen, siehe Pull Request 27.
# BaxOS-Logo, einfarbig: drei Ellipsen in Jade, abwechselnd verflochten (über, unter, über …), Lücken an jeder
# Unterkreuzung exakt berechnet. Kachel in Edelgrün fürs App-Symbol, enges Zeichen für die Oberfläche.
import math, sys, itertools
root = sys.argv[1]
FARBE = '#4FB886'; STRANG = 12; LUECKE = 21
C = (100.0, 100.0); RX, RY = 62.0, 26.0; K = [0, 60, 120]
def P(k, t):
    a = math.radians(k); x, y = RX*math.cos(t), RY*math.sin(t)
    return (C[0] + x*math.cos(a) - y*math.sin(a), C[1] + x*math.sin(a) + y*math.cos(a))
def f(k, p):
    a = math.radians(-k); dx, dy = p[0]-C[0], p[1]-C[1]
    x, y = dx*math.cos(a) - dy*math.sin(a), dx*math.sin(a) + dy*math.cos(a)
    return (x/RX)**2 + (y/RY)**2 - 1
def schnitte(j, k):
    n = 4000; out = []; ts = [2*math.pi*i/n for i in range(n+1)]
    for a, b in zip(ts, ts[1:]):
        if f(k, P(j, a))*f(k, P(j, b)) <= 0:
            for _ in range(60):
                m = (a+b)/2
                if f(k, P(j, a))*f(k, P(j, m)) <= 0: b = m
                else: a = m
            out.append(((a+b)/2) % (2*math.pi))
    return out
def naechstes_t(k, p):
    t = min((2*math.pi*i/4000 for i in range(4000)), key=lambda t: math.dist(P(k, t), p))
    lo, hi = t - 0.01, t + 0.01
    for _ in range(60):
        m1, m2 = lo + (hi-lo)/3, hi - (hi-lo)/3
        if math.dist(P(k, m1), p) < math.dist(P(k, m2), p): hi = m2
        else: lo = m1
    return ((lo+hi)/2) % (2*math.pi)
kr = []
for j, k in itertools.combinations(K, 2):
    for tj in schnitte(j, k):
        p = P(j, tj); kr.append({'s': (j, k), 't': {j: tj, k: naechstes_t(k, p)}, 'p': p})
assert len(kr) == 12
reihe = {s: sorted([(c['t'][s], i) for i, c in enumerate(kr) if s in c['s']]) for s in K}
idx = {s: {i: n for n, (_, i) in enumerate(reihe[s])} for s in K}
# Abwechselnd: Phase 0 für alle Stränge ist stimmig (geprüft)
for c_i, c in enumerate(kr):
    j, k = c['s']; j_ueber = idx[j][c_i] % 2 == 0; k_ueber = idx[k][c_i] % 2 == 0
    assert j_ueber != k_ueber
    c['ueber'], c['unter'] = (j, k) if j_ueber else (k, j)
def tangente(k, t):
    a, b = P(k, t - 1e-4), P(k, t + 1e-4); d = math.dist(a, b); return ((b[0]-a[0])/d, (b[1]-a[1])/d)
def bogen(c):
    u, w = c['ueber'], c['unter']; t0 = c['t'][u]
    a, b = tangente(u, t0), tangente(w, c['t'][w])
    sin = abs(a[0]*b[1] - a[1]*b[0]); cos = abs(a[0]*b[0] + a[1]*b[1])
    halb = (STRANG/2 + 1.5)/max(sin, 0.2) + (LUECKE/2)*cos/max(sin, 0.2) + 1
    def laenge(d, n=60):
        s = 0; prev = P(u, t0)
        for i in range(1, n+1): q = P(u, t0 + d*i/n); s += math.dist(prev, q); prev = q
        return s
    lo, hi = 0.0, 1.5
    for _ in range(50):
        m = (lo+hi)/2
        if laenge(m) < halb: lo = m
        else: hi = m
    pts = [P(u, t0 - lo + 2*lo*i/30) for i in range(31)]
    return 'M' + ' L'.join(f'{x:.2f} {y:.2f}' for x, y in pts)
name = {0: 'mA', 60: 'mB', 120: 'mC'}
masken = []
for s in K:
    wege = ' '.join(bogen(c) for c in kr if c['unter'] == s)
    masken.append(f'<mask id="{name[s]}"><rect width="200" height="200" fill="#fff"/><path d="{wege}" fill="none" stroke="#000" stroke-width="{LUECKE}"/></mask>')
DEFS = '<defs>\n' + '\n'.join(masken) + '\n%s</defs>'
# Maske auf der Gruppe, Drehung am Ring: sonst drehte sich die Maske mit (Masken gelten im Raum des Elements).
KNOTEN = f'''<g fill="none" stroke="{FARBE}" stroke-width="{STRANG}">
<g mask="url(#mA)"><ellipse cx="100" cy="100" rx="62" ry="26"/></g>
<g mask="url(#mB)"><ellipse cx="100" cy="100" rx="62" ry="26" transform="rotate(60 100 100)"/></g>
<g mask="url(#mC)"><ellipse cx="100" cy="100" rx="62" ry="26" transform="rotate(120 100 100)"/></g>
</g>'''
kachel = '''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" width="1024" height="1024" role="img" aria-label="BaxOS Logo">
<title>BaxOS Logo – Verschlungener Knoten in Jade auf Edelgrün</title>
''' + (DEFS % '<linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#16402B"/><stop offset="1" stop-color="#0B2114"/></linearGradient>\n') + '''
<rect x="6" y="6" width="188" height="188" rx="44" fill="url(#g)"/>
<rect x="7" y="7" width="186" height="186" rx="43" fill="none" stroke="#3F9D6E" stroke-opacity="0.55" stroke-width="2"/>
<g transform="translate(100 100) scale(1.16) translate(-100 -100)">
''' + KNOTEN + '''
</g>
</svg>
'''
zeichen = '''<svg xmlns="http://www.w3.org/2000/svg" viewBox="30 30 140 140" width="140" height="140" role="img" aria-label="BaxOS">
<title>BaxOS – Verschlungener Knoten in Jade</title>
''' + (DEFS % '') + '''
''' + KNOTEN + '''
</svg>
'''
open(f'{root}/resources/logo/baxos-logo.svg', 'w').write(kachel)
open(f'{root}/resources/logo/baxos-zeichen.svg', 'w').write(zeichen)
open(f'{root}/cloud/public/icon.svg', 'w').write(kachel)
print('ok', sum(1 for c in kr), 'Kreuzungen;', {s: sum(1 for c in kr if c['unter']==s) for s in K}, 'Unterkreuzungen je Strang')
