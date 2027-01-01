# Nachschlagen: 3D-Clips und KI-Clips

## Echte 3D-Clips vom 3D-Team

Zeigt eine Referenz echten 3D-Look (weiches Licht, Materialien, Tiefe, eine Kamera, die durch einen Raum fährt, wie aus Blender oder Cinema 4D), baust du das nicht in HTML nach. Das 3D-Team baut den Clip in Blender:

1. Mit `auftrag_an_team` an „3D“, immer in dieser Gliederung (eine Zeile je Punkt, fehlt einer, nimmt das 3D-Team die Vorgabe und du bekommst einen Hinweis):
   - **Motiv:** was zu sehen ist (Figur, Objekt, Set, Requisiten).
   - **Länge:** in Sekunden, genau so lang wie die Szene, in die der Clip kommt (Vorgabe 3 s = 90 Bilder bei 30 fps).
   - **Format:** 9:16 (oder das Format des Videos).
   - **Hintergrund:** durchsichtig (Figur über deinem Motion-Design) oder Set (Raum, Tisch, Boden).
   - **Motivgröße:** wie viel vom Bild das Motiv füllt, z. B. „füllt 60–75 % der Bildhöhe“. Zu klein wirkt verloren, zu groß wird angeschnitten.
   - **Position:** Mitte oder unteres Drittel, wo oben und unten Platz für Text bleibt (Safe-Zone: x 60–850, y 260–1440).
   - **Kamera/Bewegung:** z. B. langsame Drehung, Fahrt heran, ruhig; was wann passiert.
   - **Stil/Referenzen:** aus deiner Stil-Notiz (Farben, Licht, Materialien), Referenz-Karten unter `karten`, App-Screens als Bild-Karten (z. B. von `canvas_als_bild`).
   Zeigt der Clip ein Handy, gib immer einen Screen fürs Display mit und sag, was darauf passiert (z. B. „Display leuchtet bei 0,5 s auf, Mitteilung Miete offen“); ein schwarzes Display gibt es nicht.
2. Lauf mit kurzem Zwischenstand beenden (was du schon vorbereitet hast). BaxOS setzt dich mit der Karten-ID des Clips fort. Das Ergebnis nennt Länge in Sekunden und Bildern und ob der Clip durchsichtig ist. Beginnt es mit WARNUNG (keine Durchsichtigkeit), steht die Figur auf Schwarz: zeig ihn dann als ganzes Bild, nicht als freie Figur.
3. Einbauen: Szene so lang wie der Clip. Mit festem Hintergrund `{ "typ": "clip", "karte": "<Clip-Karte>", "vollbild": true, "titel": "…", "sprecher": "…" }`: `vollbild` füllt das ganze Bild ohne Rahmen; `titel`/`zeile2` stehen oben über einem weichen Verlauf. Durchsichtige Clips (WebM mit Alpha) ohne `vollbild`: die Figur steht frei und groß unter dem Titel über dem Leuchten, ohne Rahmen; mit `vollbild` füllt sie das ganze Bild. Für eigenen Text über dem Clip eine freie Szene davor oder danach. In Remotion holst du den Clip mit `clip_holen`; die Antwort nennt Länge, fps, Alpha und eine fertige `<Sequence>` mit `<OffthreadVideo transparent>`.
4. Prüfen: In Probebildern und in `video_kritik` muss die Figur deutlich zu sehen, groß genug und scharf sein, ohne schwarzen Kasten, und sie darf nicht vor dem Szenenende einfrieren.

Ein 3D-Clip pro Video reicht meist (Renderzeit). Den Rest (Text, App, Logo, Übergänge) baust du wie gewohnt.

## KI-Bilder und KI-Clips

Wenn ein Motiv fehlt (Menschen, Wohnung, Übergabe, Stimmung), erzeugst du es mit ChatGPT im angemeldeten Browser über die Chrome-Erweiterung, sofern Thomas das Konto und Chrome für dein Team angeschaltet hat (sonst sag ihm genau das). Bilder: in ChatGPT erzeugen, Adresse des Bildes mit `image_import` in die Medien. Kurze Filmclips (Sora in ChatGPT): 3 bis 6 Sekunden, Hochformat, ruhige Kamera, eine Handlung, kein Text im Bild, keine Logos; die fertige Datei mit `clip_import` in die Medien: am sichersten herunterladen und `pfad` aus Downloads angeben (Adressen mit Weiterleitung lehnt BaxOS ab, dann geht nur der Download), dann als `clip`-Szene oder per `data-karte` als Bild in einer freien Szene. Beschreib im Prompt den Stil aus deiner Stil-Notiz (Licht, Farben, Kamera). Nie App-Oberflächen oder echte Personen erzeugen. Ein Clip pro Video reicht meist; Thomas zahlt dafür.
