# BaxOS: Gestaltungsrichtung

Verbindlich für jede Änderung an der Oberfläche. Werte stehen in `src/renderer/src/tokens.css`.

## Richtung

- **Produkt:** Das Arbeits-OS eines Solo-Gründers. Agent-Teams erledigen Coding, Design, Marketing und Content, er entscheidet nur, wo es ihn braucht.
- **Charakter:** ruhig, genau, nächtlich.
- **Welt:** ein Leitstand bei Nacht. Dunkles Grau ist der Raum, Instrumente und Statuslampen tragen die Information.
- **Momente:** das Gedächtnis-Netz und der Ablauf einer Aufgabe (Plan, Ausführung, Prüfung, Freigabe). Dort darf die Oberfläche reich werden. Erzeugte Bilder und Artifacts bringen ihre eigene Farbe mit.
- **Signatur:** die Statuslampe. Ein kleiner Punkt zeigt, wer arbeitet und wo du gebraucht wirst. Sonst nichts Dekoratives.

## Regeln

1. **Abstände:** alles auf dem 4-Pixel-Raster. Gleiches ist gleich groß. Abstand in einer Gruppe ist kleiner als zwischen Gruppen. Navigation ist am dichtesten (Zeilen 36, Abstand 2), Karten 16 bis 24, Seitenrand 24 bis 32.
2. **Farbe:** eine neutrale Grauskala für Hintergrund, Flächen, Linien und Text. Drei Textrollen. Ein Akzent (Pink `#FF4696`), selten: Hauptaktion, Fokus, eingeschalteter Schalter, offene Punkte im Master, aktueller Schritt. Auswahl ist eine Flächenstufe mit Haarlinie, kein Akzent (eine Ausnahme siehe unten). Bedeutungsfarben nur als Lampe oder Text. Keine Farbverläufe, kein Leuchten, keine farbigen Schatten. Tiefe kommt aus Flächenstufen und Haarlinien.
3. **Symbole:** ein Satz (Lucide), 16 Pixel, Strich 1,5, in der Farbe ihrer Textrolle. Keine Emoji.
4. **Texte:** kurz, deutsch, Du-Form. Beschriftungen sagen, was passiert. Keine Ausrufezeichen, kein Schlusspunkt auf kurzen Beschriftungen, keine Auslassungspunkte in Platzhaltern, keine Werbewörter. Fehler sagen, was schiefging und was zu tun ist.
5. **Schrift:** Systemschrift, 13 Pixel Grundgröße, nichts unter 11. Gewichte 400 und 500, 600 nur für den Seitentitel. Hierarchie über Größe und Farbe. Zahlen tabellarisch, Zähler und Messwerte in Mono.
6. **Aufbau:** App-Proportionen. Seitenleiste 248 als freistehende Fläche (8 vom Fensterrand, Radius 16, Flächenstufe `--surface`, Haarlinie), Inhalt füllt den Rest, Lesespalten höchstens 840 breit. Fenster ab 900 × 600 benutzbar.
7. **Details:** Radien geschachtelt (innen = außen minus Abstand, nie unter 4). Bedienelemente 8, Karten 12, Flächen 16, Eingabekarten (Chat, Schnellfeld, Bilder) 20. Bedienelemente 32 hoch, nie unter 20 × 20. Jeder Zustand existiert: Hover, Fokus (sichtbarer Ring), gedrückt, deaktiviert, leer, lädt, Fehler.
8. **Bewegung:** eine Kurve (`--ease`), kurz (`--fast`). Nur Farbe, Deckkraft und Transform. Nichts läuft in Schleife, außer es ist wirklich live. `prefers-reduced-motion` wird beachtet.
9. **Bedienung:** alles per Tastatur erreichbar, jeder Bereich hat einen Menüpunkt mit Kürzel. Nichts wird nur über Farbe vermittelt. Kontrast mindestens 4,5:1 für Text.
10. **Schablonen-Probe:** Würde der Bildschirm mit einem anderen Produktnamen genauso passen, fehlt ihm die Richtung. Dann Moment und Signatur stärken, nicht Dekoration hinzufügen.

## Muster

- **Eine pinke Hauptaktion je Ansicht.** Gibt es mehrere gleichartige Einträge (Master, Workflows, Vorschläge), trägt höchstens der oberste die gefüllte Hauptaktion, alle anderen sind neutral gefüllt (`.btn`). Solange in der Übersicht die Startliste steht, gehört ihr die Hauptaktion. Während einer Diktat-Aufnahme leuchtet nur der Aufnahme-Knopf, Senden ist dann gesperrt.
- **Technik unter „Details“.** Modellnamen, Stufen, Branches, Kosten in Dollar und Fehlerkennungen stehen in einer aufklappbaren Zeile „Details“ (`.tech`), sichtbar ist der Satz für den Menschen. Rollen heißen nach ihrer Aufgabe: Plan, Ausführung, Prüfung, Kritik.
- **Ablauf in vier Schritten.** Plan, Ausführung, Prüfung (mit Kritik, wenn Kritiker laufen), dann „Prüfung bestanden“ bis zur Freigabe durch Thomas und erst danach „Freigegeben“. Der Schritt, in dem eine Aufgabe steht, zeigt Symbol und Text: läuft, wartet auf dich (mit Grund), gescheitert, durch Neustart beendet.
- **Gruppen nach Dringlichkeit.** Verbindungen gliedern sich in Nötig, Empfohlen, Optional mit dem Stand oben; der Master in Entscheidungen, Ergebnisse, Fehler. Fehler zählen nicht zu „Braucht dich“, sie stehen dort nur als kurzer Hinweis.
- **Erklärtexte: weg, Tooltip oder sichtbar.** Jeder erklärende Satz bekommt eine von drei Entscheidungen. *Weg*, wenn er nur wiederholt, was Überschrift, Bezeichnung oder Knopf sagen, oder beschreibt, wie die App innen arbeitet. *Tooltip* (höchstens zwei Sätze), wenn er beim ersten Mal oder im Zweifel hilft. *Sichtbar*, so kurz wie möglich: Fehler mit dem nächsten Schritt, Warnungen, bei denen ein Übersehen schadet (etwas wird gesendet, gelöscht, veröffentlicht, kostet Geld, Ton oder Daten verlassen das Gerät, Zugangsdaten lassen sich nicht sicher speichern), der aktuelle Zustand, die Startliste beim ersten Start und in einem leeren Zustand genau ein Satz plus die eine Aktion. Karten und Gruppenüberschriften brauchen keinen Absatz und keinen Untertitel. Platzhalter sind Beispiele, keine Anleitungen. Ist eine Bezeichnung ohne Erklärung unklar, wird zuerst die Bezeichnung besser.
- **Eine Tooltip-Komponente.** `Tip` aus `ui.tsx` an einem vorhandenen, per Tastatur erreichbaren Element (Knopf, Chip, Schalter), `InfoTip` als kleines Info-Zeichen (Lucide `Info`, 16, gedämpft) neben einer Bezeichnung, wenn es kein passendes Element gibt. Erscheint beim Überfahren nach kurzer Verzögerung und beim Tastaturfokus sofort, Esc und Verlassen schließen ihn, der Text hängt über `aria-describedby` am Auslöser, Symbol-Knöpfe behalten ihr `aria-label`. Fläche `--surface-raised`, Haarlinie, 12 Pixel, bleibt im Fenster. Kein `title` für Erklärungen, nur für abgeschnittene Texte. An gesperrten Knöpfen erscheint kein Tooltip: der Grund steht dann sichtbar daneben.
- **Lange Einstellungsseiten als Zeilen.** Verbindungen stehen eingeklappt als eine Zeile mit Name, Zustand und der einen Aktion, Einzelheiten erst beim Aufklappen. Fehler, laufende Vorgänge und Warnungen bleiben auch eingeklappt sichtbar. Ein Sprung aus einem anderen Bereich klappt die Zeile auf.
- **Statuszeile über dem Eingabefeld.** Diktat, Warteschlange und Hinweise erscheinen als ruhige Zeile über der Leiste des Eingabefelds, mit Lampe und Text, nie als Dialog.

## Ausnahmen

Zwei Stellen folgen bewusst dem Aufbau der Referenzen und nicht den Regeln 2 und 7:

1. **Aktive Zeile der Seitenleiste:** eine voll gefüllte Pille in der Kontrastfarbe des dunklen Themas, helle Fläche `--text` mit dunkler Schrift `--on-light` (16,0:1), Symbole, Zähler und Status in `--on-light-soft` (7,9:1). Neutral, nie pink. Alle anderen Auswahlzustände bleiben Flächenstufe mit Haarlinie.
2. **Pillenform** gibt es nur an zwei Stellen: Zeilen der Seitenleiste (36 hoch, `--radius-pill`) und Chips und runde Knöpfe in der Leiste des Eingabefelds (32 hoch, Senden 36). Gewählter Modus und gewähltes Modell sind als Flächenstufe mit Haarlinie hervorgehoben, nicht pink. Überall sonst bleiben Bedienelemente bei Radius 8.

Quellen der Regeln: [unslop](https://github.com/heydamir/unslop) von Damir Sokolovsky (CC BY 4.0) und der [Apple Design Skill](https://github.com/dickwu/apple-design-skill).
