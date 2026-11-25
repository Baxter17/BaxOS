"""
Screenshots für das Display säubern (BaxOS, Team 3D): Fensterrand, Scrollleiste und runde Fensterecken finden.
Nur numpy, kein Blender: so lässt es sich ohne Blender testen (tests/blender.test.ts).
"""


def rahmen_finden(a):
    """
    Fensterrahmen eines Screenshots finden (Fenster einer App vor hellem Rand, Scrollleiste, runde Fensterecken).
    a: Array (Höhe, Breite, 3 oder 4), Zeile 0 oben. Gibt (oben, unten, links, rechts) in Pixeln zum Abschneiden
    zurück, oder None, wenn das Bild keinen solchen Rahmen hat (dann bleibt es, wie es ist).
    """
    import numpy as np
    rgb = a[:, :, :3]
    h, w, _ = rgb.shape
    if h < 40 or w < 40:
        return None
    # Durchsichtige Ecken (App-Icon, freigestelltes Bild): kein Fenster-Screenshot, nichts schneiden.
    if a.shape[2] > 3 and min(a[0, 0, 3], a[0, w - 1, 3], a[h - 1, 0, 3], a[h - 1, w - 1, 3]) < 0.99:
        return None
    ecken = np.array([rgb[0, 0], rgb[0, w - 1], rgb[h - 1, 0], rgb[h - 1, w - 1]])
    aussen = np.median(ecken, axis=0)
    # Mindestens drei Ecken in derselben Farbe (ein Pixel Schmutz in einer Ecke kommt in Screenshots vor).
    if int((np.abs(ecken - aussen).sum(1) <= 0.12).sum()) < 3:
        return None
    maske = np.abs(rgb - aussen).sum(2) > 0.15

    def laengster_lauf(anteil):
        bester, start = (0, 0), None
        for i, v in enumerate(list(anteil) + [0.0]):
            if v > 0.5 and start is None:
                start = i
            elif v <= 0.5 and start is not None:
                if i - start > bester[1] - bester[0]:
                    bester = (start, i)
                start = None
        return bester

    x0, x1 = laengster_lauf(maske.mean(0))
    if x1 - x0 < 0.6 * w:
        return None
    y0, y1 = laengster_lauf(maske[:, x0:x1].mean(1))
    if y1 - y0 < 0.6 * h:
        return None
    # Ein Fenster-Screenshot ist auf das Fenster zugeschnitten: über und unter dem Fenster höchstens ein
    # schmaler, leerer Streifen. Steht dort Inhalt (Titel, Statusleiste) oder ist der Streifen breit, ist das
    # "Fenster" nur eine große Karte in einer sauberen App, und es wird nichts geschnitten.
    for rand in (maske[:y0, x0:x1], maske[y1:, x0:x1]):
        if rand.shape[0] and (rand.shape[0] > max(4, 0.03 * h) or rand.mean() > 0.01):
            return None
    # Runde Fensterecken: an der linken und rechten Fensterkante zählen, wie viele Zeilen oben und unten noch
    # außerhalb des Fensters liegen (das ist die Höhe des Bogens).
    grenze = min(80, (y1 - y0) // 4)

    def bogen(spalte, innen, start, schritt):
        # Die Ecke endet, wo die Fensterkante drei Zeilen am Stück innen liegt. Eine dünne Linie ganz am Rand
        # (ein, zwei Zeilen) zählt so nicht als Ende, ein dunkler App-Kopf nach der Ecke wird nicht mitgeschnitten.
        # Innen heißt: auch zwei Pixel weiter innen ist Fenster (ein Schmutzpixel zählt nicht).
        am_stueck = 0
        for k in range(grenze):
            zeile = start + k * schritt
            if maske[zeile, spalte] and maske[zeile, spalte + 2 * innen]:
                am_stueck += 1
                if am_stueck == 3:
                    return k - 2
            else:
                am_stueck = 0
        return grenze

    oben_rund = max(bogen(x0, 1, y0, 1), bogen(x1 - 1, -1, y0, 1))
    unten_rund = max(bogen(x0, 1, y1 - 1, -1), bogen(x1 - 1, -1, y1 - 1, -1))
    oben, unten, links, rechts = y0 + oben_rund, (h - y1) + unten_rund, x0, w - x1
    if not (oben or unten or links or rechts):
        return None
    if oben + unten > 0.25 * h or links + rechts > 0.25 * w:
        return None
    return (oben, unten, links, rechts)


def linear_zu_srgb(werte):
    """Lineare Farbwerte (0..1) in sRGB umrechnen (Array)."""
    import numpy as np
    x = np.clip(werte, 0.0, 1.0)
    return np.where(x <= 0.0031308, x * 12.92, 1.055 * np.power(x, 1.0 / 2.4) - 0.055)


def display_abbildung(bild_verhaeltnis, flaechen_verhaeltnis, rand_oben):
    """
    Abbildung eines Bildes (Breite/Höhe) auf eine Display-Fläche (Breite/Höhe) ohne Verzerren, mit freiem Rand oben
    (Anteil der Höhe, 0..0.3). Gibt (Skala x, Skala y, Versatz x, Versatz y) für den Mapping-Knoten zurück:
    zu breit wird mittig zugeschnitten, zu hoch oben bündig (dort steht der wichtige Teil einer App).
    """
    o = min(0.3, max(0.0, float(rand_oben)))
    flaeche = float(flaechen_verhaeltnis) / (1.0 - o)
    bildv = float(bild_verhaeltnis)
    if bildv > flaeche:
        k = flaeche / bildv
        return (k, 1.0 / (1.0 - o), (1.0 - k) / 2, 0.0)
    k = bildv / flaeche
    return (1.0, k / (1.0 - o), 0.0, 1.0 - k)
