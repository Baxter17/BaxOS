---
name: Figma-Elemente
description: iPhone-Rahmen, Sperrbildschirm, Statusleiste, Mitteilungen, Sheets, Menüs und Buttons 1:1 aus den Figma-Bibliotheken von Thomas holen und unverändert in Werbung, Reels und Screens einbauen, statt sie nachzuzeichnen
---

Thomas hat Kit-Dateien in Figma verbunden, zum Beispiel das iOS-UI-Kit von Apple. Darin liegen fertige Bauteile: iPhone-Rahmen (etwa iPhone 17 Pro), Sperrbildschirm, Statusleisten, Mitteilungen, Sheets, Menüs, Alerts, Tab-Leisten, Buttons, Schalter, Slider, Seitenanzeigen und Tastaturen. Sie stimmen bis aufs Pixel. Nachbauten in CSS oder React sehen daneben billig aus.

## Regel

Was es als Bauteil gibt, zeichnest du nicht selbst. Das gilt für jedes Gerät und jede iOS-Systemoberfläche in Werbung, Reels, Beiträgen und Screens: Rahmen, Dynamic Island, Statusleiste, Sperrbildschirm, Mitteilung, Sheet, Menü, Alert, Tab-Leiste, Buttons, Schalter.

Ausnahme ist der Inhalt der App selbst (ImmoMVP-Screens aus `api.immoHandy`, `canvas_als_bild` oder echten Screenshots). Er kommt in den Bildschirm des Figma-Rahmens.

## Ablauf

1. **Überblick:** `figma_elemente` ohne `suche`, einmal je Aufgabe. Du siehst Seiten und Gruppen der Bibliothek.
2. **Suchen:** `figma_elemente` mit Begriffen wie im Kit, meist englisch: „iPhone 17 Pro“, „Lock Screen“, „Notification“, „Status Bar“, „Sheet“, „Menu“, „Button“. Deutsche Wörter wie „Sperrbildschirm“ oder „Mitteilung dunkel“ gehen auch. Varianten (Appearance=Light oder Dark, Größen, Zustände) sind eigene IDs: nimm die, die zum Look des Videos passt.
3. **Holen:** `figma_element_holen` mit den IDs (höchstens 8 je Aufruf).
   - Remotion: mit `ordner`, etwa `"<projekt>/public/figma"`. SVG für Teile, an die die Kamera nah heranfährt (bleiben bei jedem Zoom scharf), sonst PNG mit `groesse` 3. Einbinden mit `<Img src={staticFile('figma/…')} />`.
   - Drehbuch mit `video_rendern`: ohne `ordner`, dann kommt eine Bild-Karte. Im HTML `<img data-karte="ID">`, die ID gehört unter `karten`.
   - 3D-Team: die Bild-Karte im Auftrag mitgeben, etwa den Sperrbildschirm als Display.
4. **Ansehen:** Jede geholte Datei oder Karte einmal mit Read ansehen, bevor du sie einbaust. Stimmen Variante, hell oder dunkel und Größe?
5. **Zusammensetzen:** Bauteile bleiben unverändert. Du skalierst nur gleichmäßig und positionierst. Nie verzerren, umfärben, beschneiden, Teile wegretuschieren oder nachzeichnen. Größen in der Liste sind pt: bei `groesse` 3 ist ein Bauteil dreimal so viele Pixel groß. Halte Rahmen, Statusleiste und Inhalt im selben Maßstab.
6. **Ebenen beim Handy:** unten der App-Inhalt im Bildschirmbereich des Rahmens, darüber die Statusleiste aus Figma, oben der Rahmen. Ist der Bildschirm im Rahmen nicht durchsichtig, such eine Variante ohne Inhalt („Screen“, „Clear“, „Empty“); gibt es keine, leg den Inhalt genau in den Bildschirmbereich und lass Dynamic Island und Kanten des Rahmens sichtbar.
7. **Eigener Text:** Texte in Bauteilen lassen sich hier nicht ändern. Brauchst du eigenen Text (etwa „Miete offen: 780 €“ in einer Mitteilung), nimm eine Variante ohne Text, falls es eine gibt. Sonst leg den Text als eigene Ebene genau auf die Textstelle des Bauteils: Inter in gleicher Größe, Stärke und Farbe, darunter eine Fläche in genau der Hintergrundfarbe des Bauteils. Nenne das in deiner Antwort in einem Satz.
8. **Bewegung:** Bewegt werden ganze Bauteile (einfliegen, fallen, skalieren, Kamera nah). Eine Mitteilung kommt als Ganzes von oben, ein Sheet als Ganzes von unten.

## Zusammen mit api.immoHandy (Drehbuch mit video_rendern)

`api.immoHandy` aus dem Skill „Video erstellen“ zeichnet zur App auch einen eigenen Rahmen, die Insel, eine Statusleiste und den Home-Balken. Liegt das Handy in einem Figma-Rahmen, blendest du diese Teile aus und behältst nur die App:

```js
h.el.style.boxShadow = 'none'
h.el.querySelectorAll('.insel, .status, .heim').forEach((x) => { x.style.display = 'none' })
```

- **Größe:** `h.el` ist 390 × 844. Skalier es so, dass es den Bildschirm des Figma-Rahmens ganz füllt, mittig, im selben Maßstab wie der Rahmen. Den Bildschirm findest du als eigenes Bauteil im Kit („Screen“, „Display“, beim iPhone 17 Pro 402 × 874 pt) oder misst ihn am geholten Rahmen mit Read. Beispiel: Rahmen-Bild mit `groesse` 3 und 0,5-fach angezeigt, dann ist der Bildschirm 402 × 1,5 = 603 px breit, Faktor für `h.el` 603 / 390.
- **Ebenen:** `h.el` unten, darüber die Statusleiste aus Figma (`<img data-karte>`), oben der Rahmen (`<img data-karte>`). Bewegst du das Handy, bewegst du alle drei zusammen (gemeinsames Eltern-Element).
- **Mitteilung:** Statt `h.mitteilung` nimmst du die Mitteilung aus Figma und lässt sie als Ganzes von oben ins Display fallen (GSAP auf `y`). Das zählt als Handlung der App-Szene. Eigener Text wie unter 7.
- `h.bezahlt`, `tippen`, `nah` und die übrigen Bausteine der App bleiben wie im Skill „Video erstellen“.
- Ohne verbundene Figma-Bibliothek bleibt `api.immoHandy` so, wie es ist.

## Wenn etwas fehlt

- Meldet `figma_elemente`, dass keine Bibliothek oder kein Token verbunden ist, sag Thomas das in einem Satz („Unter Verbindungen, Figma, die Kit-Datei eintragen“) und bau das Video trotzdem fertig, mit dem, was es gibt.
- Findest du ein Bauteil nicht, such mit weniger oder anderen Wörtern oder schau in den Überblick. Erst wenn es das Bauteil wirklich nicht gibt, darfst du es nachbauen; nenne das in der Antwort.
- Nenne am Ende, welche Bauteile aus Figma kamen (Name und ID).
