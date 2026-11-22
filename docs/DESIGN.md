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
2. **Farbe:** eine neutrale Grauskala für Hintergrund, Flächen, Linien und Text. Drei Textrollen. Ein Akzent (Pink `#FF4696`) in drei Stärken, siehe „Akzente in drei Stärken“: gefüllt für die eine Hauptaktion, Schimmer für das, was jetzt zählt, pinke Schrift für Schlüsselwerte. Auswahl ist eine Flächenstufe mit Haarlinie, kein Akzent (eine Ausnahme siehe unten). Bedeutungsfarben als Lampe, Text, Schimmer oder kleine Zählermarke, nie als große gefüllte Fläche. Keine Farbverläufe, kein Leuchten, keine farbigen Schatten. Tiefe kommt aus Flächenstufen und Haarlinien.
3. **Symbole:** ein Satz (Lucide), 16 Pixel, Strich 1,5, in der Farbe ihrer Textrolle. Keine Emoji.
4. **Texte:** kurz, deutsch, Du-Form. Beschriftungen sagen, was passiert. Keine Ausrufezeichen, kein Schlusspunkt auf kurzen Beschriftungen, keine Auslassungspunkte in Platzhaltern, keine Werbewörter. Fehler sagen, was schiefging und was zu tun ist.
5. **Schrift:** Systemschrift, Skala 11 / 12 / 13 / 15 / 20 (Tokens `--text-11` bis `--text-20`), 24 nur für die Kennzahl „Token heute“. 13 für Inhalt, 12 für Nebensächliches, 11 für Beschriftungen und Meta. 14 nur in Seitenleiste, Eingabefeldern und im Lesetext des Chats. Gewichte 400 und 500, 600 nur für den Seitentitel. Hierarchie über Größe und Farbe. Ziffern in der Systemschrift mit gleich breiten Ziffern (`tabular-nums`, Klasse `.num`), auch Zähler und Messwerte. Mono nur für Code, Befehle, Pfade und Kennungen (`code`, `.code`).
6. **Aufbau:** App-Proportionen. Seitenleiste 248 als freistehende Fläche (8 vom Fensterrand, Radius 16, Flächenstufe `--surface`, Haarlinie), Inhalt füllt den Rest. Fenster ab 900 × 600 benutzbar. Kopfzeile und Spalte siehe „System“.
7. **Details:** Radien geschachtelt (innen = außen minus Abstand, nie unter 4). Bedienelemente 8, Karten 12, Flächen 16, Eingabekarten (Chat, Schnellfeld, Bilder) 20. Bedienelemente 32 hoch, nie unter 20 × 20. Jeder Zustand existiert: Hover, Fokus (sichtbarer Ring), gedrückt, deaktiviert, leer, lädt, Fehler.
8. **Bewegung:** eine Kurve (`--ease`), kurz (`--fast`). Nur Farbe, Deckkraft und Transform. Nichts läuft in Schleife, außer es ist wirklich live. `prefers-reduced-motion` wird beachtet.
9. **Bedienung:** alles per Tastatur erreichbar, jeder Bereich hat einen Menüpunkt mit Kürzel. Nichts wird nur über Farbe vermittelt. Kontrast mindestens 4,5:1 für Text.
10. **Schablonen-Probe:** Würde der Bildschirm mit einem anderen Produktnamen genauso passen, fehlt ihm die Richtung. Dann Moment und Signatur stärken, nicht Dekoration hinzufügen.

## Akzente in drei Stärken

Die Oberfläche bleibt ruhig, aber der Blick soll das Wichtige in einer Sekunde finden. Dafür gibt es eine Rangfolge, nicht mehr Buntheit. Wenn alles leuchtet, zählt nichts.

| Stärke | Token | Wofür | Beispiele |
|---|---|---|---|
| 1. Volles Pink | `--accent` gefüllt, Schrift `--on-accent` | die eine Hauptaktion je Ansicht | Senden, „Einmal erlauben“ im obersten Master-Eintrag, „Übernehmen“ der obersten Frage in der Leiste, eingeschalteter Schalter, aktueller Schritt (Ziffer) |
| 2. Pinker Schimmer | Fläche `--accent-soft` (14 %), Haarlinie `--accent-line` (36 %) | das, was jetzt zählt | Ergebnis einer Aufgabe nach bestandener Prüfung, der gerade arbeitende Agent, der oberste offene Master-Eintrag, „Braucht dich“ größer null, offene Skill-Vorschläge, ein Zähler größer null in der Kopfleiste, ein wiederverwendbarer Baustein im Board |
| 3. Pinke Schrift oder Marke | `--accent` als Text oder Symbol auf dunkler Fläche, auf Schimmer `--accent-text` | einzelne Schlüsselwerte und Zähler | Zähler neben einem Titel, Lampe „arbeitet“, Zustand eines arbeitenden Agenten |

Bedeutungsfarben haben je einen eigenen Schimmer mit Haarlinie: `--warn-soft`/`--warn-line` für Offenes (Offen in der Leiste, „Nötig“ fehlt noch, Entscheidungen im Master), `--ok-soft`/`--ok-line` für Erledigtes (gute Erfolgsquote), `--error-soft`/`--error-line` für Fehler (schwache Quote, Kritik „wichtig“). Der Zähler für Offenes ist eine kleine gefüllte Marke in der Warnfarbe mit dunkler Schrift.

- **Höchstens ein Schimmer-Block je Bereich im Blickfeld**, im Normalfall ein bis zwei je Ansicht. Gibt es mehrere gleichartige Einträge, schimmert nur der oberste oder der ganze Block, nicht jeder Eintrag.
- **Nie zwei Dinge gleich stark.** In der rechten Leiste leuchtet der arbeitende Agent, solange die Aufgabe läuft, und das Ergebnis, sobald sie die Prüfung bestanden hat (`factsFocus` in `accent.ts`). Pausiert, gescheitert oder durch Neustart beendet leuchtet nichts in Pink, dann sprechen Lampe und Text.
- **Nie hervorgehoben:** Navigation und Seitentitel, Auswahl (bleibt Flächenstufe mit Haarlinie), Erledigtes und Bereites (ruhig, mit Häkchen), nicht gebrauchte Agenten (gedämpft), Technik unter „Details“, Hover und gesperrte Knöpfe, Dekoration.
- **Nie nur Farbe.** Jeder Schimmer hat Text, Symbol oder Marke, die dasselbe sagen: „arbeitet“, Häkchen, Ausrufezeichen-Kreis, „gut 80 %“.
- **Pulsieren** nur an der Lampe von etwas, das wirklich gerade arbeitet: Deckkraft, `--pulse`, steht bei „weniger Bewegung“ still.
- **Kontrast:** Text auf jedem Schimmer über `--bg`, `--surface` und `--surface-raised` mindestens 4,5:1, Marken mindestens 3:1. Pinke Schrift auf Schimmer nimmt `--accent-text`, sonst hält sie über `--surface-raised` nicht. Die Haarlinien (1,7 bis 2,4:1) sind Kante, nicht Bedeutung. Nachgerechnet in `tests/akzent.test.ts`.
- **Im Code immer mit Rückfallwert**, z. B. `background: var(--accent-soft, rgba(255, 70, 150, 0.14))`. Auf einer Fläche wird der Schimmer als einfarbige Ebene über `--surface` gelegt, nicht als sichtbarer Verlauf.

## Muster

- **Eine pinke Hauptaktion je Ansicht** (Stärke 1). Gibt es mehrere gleichartige Einträge (Master, Workflows, Vorschläge), trägt höchstens der oberste die gefüllte Hauptaktion, alle anderen sind neutral gefüllt (`.btn`). Solange in der Übersicht die Startliste steht, gehört ihr die Hauptaktion. Während einer Diktat-Aufnahme leuchtet nur der Aufnahme-Knopf, Senden ist dann gesperrt.
- **Technik unter „Details“.** Modellnamen, Stufen, Branches, Kosten in Dollar und Fehlerkennungen stehen in einer aufklappbaren Zeile „Details“ (`.tech`), sichtbar ist der Satz für den Menschen. Rollen heißen nach ihrer Aufgabe: Plan, Ausführung, Prüfung, Kritik.
- **Ablauf in vier Schritten.** Plan, Ausführung, Prüfung (mit Kritik, wenn Kritiker laufen), dann „Prüfung bestanden“ bis zur Freigabe durch Thomas und erst danach „Freigegeben“. Der Schritt, in dem eine Aufgabe steht, zeigt Symbol und Text: läuft, wartet auf dich (mit Grund), gescheitert, durch Neustart beendet.
- **Gruppen nach Dringlichkeit.** Verbindungen gliedern sich in Nötig, Empfohlen, Optional mit dem Stand oben; der Master in Entscheidungen, Ergebnisse, Fehler. Fehler zählen nicht zu „Braucht dich“, sie stehen dort nur als kurzer Hinweis.
- **Erklärtexte: weg, Tooltip oder sichtbar.** Jeder erklärende Satz bekommt eine von drei Entscheidungen. *Weg*, wenn er nur wiederholt, was Überschrift, Bezeichnung oder Knopf sagen, oder beschreibt, wie die App innen arbeitet. *Tooltip* (höchstens zwei Sätze), wenn er beim ersten Mal oder im Zweifel hilft. *Sichtbar*, so kurz wie möglich: Fehler mit dem nächsten Schritt, Warnungen, bei denen ein Übersehen schadet (etwas wird gesendet, gelöscht, veröffentlicht, kostet Geld, Ton oder Daten verlassen das Gerät, Zugangsdaten lassen sich nicht sicher speichern), der aktuelle Zustand, die Startliste beim ersten Start und in einem leeren Zustand genau ein Satz plus die eine Aktion. Karten und Gruppenüberschriften brauchen keinen Absatz und keinen Untertitel. Platzhalter sind Beispiele, keine Anleitungen. Ist eine Bezeichnung ohne Erklärung unklar, wird zuerst die Bezeichnung besser.
- **Eine Tooltip-Komponente.** `Tip` aus `ui.tsx` an einem vorhandenen, per Tastatur erreichbaren Element (Knopf, Chip, Schalter), `InfoTip` als kleines Info-Zeichen (Lucide `Info`, 16, gedämpft) neben einer Bezeichnung, wenn es kein passendes Element gibt. Erscheint beim Überfahren nach kurzer Verzögerung und beim Tastaturfokus sofort, Esc und Verlassen schließen ihn, der Text hängt über `aria-describedby` am Auslöser, Symbol-Knöpfe behalten ihr `aria-label`. Fläche `--surface-raised`, Haarlinie, 12 Pixel, bleibt im Fenster. Kein `title` für Erklärungen, nur für abgeschnittene Texte. An gesperrten Knöpfen erscheint kein Tooltip: der Grund steht dann sichtbar daneben.
- **Lange Einstellungsseiten als Zeilen.** Verbindungen stehen eingeklappt als eine Zeile mit Name, Zustand und der einen Aktion, Einzelheiten erst beim Aufklappen. Fehler, laufende Vorgänge und Warnungen bleiben auch eingeklappt sichtbar. Ein Sprung aus einem anderen Bereich klappt die Zeile auf.
- **Statuszeile über dem Eingabefeld.** Diktat, Warteschlange und Hinweise erscheinen als ruhige Zeile über der Leiste des Eingabefelds, mit Lampe und Text, nie als Dialog.

## System (0.15)

Ein Satz Bausteine, der überall gilt. Komponenten in `src/renderer/src/ui.tsx`, Stile in `system.css` (wird nach allen Bereichs-Stilen und vor `akzent.css` geladen). Bereiche bringen keine eigenen Knopfgrößen, Fensterköpfe, Segmente oder Schalter mit.

### Gerüst
- **Nur Bereiche rollen**, nie das Fenster (`html, body { overflow: hidden }`, `.main { min-height: 0; overflow: hidden }`). Die Kopfleiste springt nicht.
- **Kopfzeile:** Pfad 12 und Titel 20/600 links, dicht dahinter höchstens kleine Aktionen am Gegenstand selbst (`PageHeader` children, etwa „Chat-Aktionen“). Rechts steht nur die globale Leiste: Master, Vorschläge, Neuer Chat.
- **Werkzeugzeile:** Aktionen einer Ansicht stehen in einer eigenen Zeile unter dem Titel (`PageHeader` bar oder `.view-bar`), linksbündig mit dem Inhalt, in Gruppen (`.group`, 8 innen, 16 zwischen Gruppen). Vorbild Canvas und Motion. Die eine Aktion am rechten Ende einer Reiterzeile (`.tab-action`) ist erlaubt: „Design-System“, „Neuer Baustein“.
- **Spalte:** Listenansichten (Übersicht, Master, Termine, Alle Chats, Skills, Verbindungen) haben eine gemeinsame Höchstbreite `--page-max` (1040) für Kopf, Werkzeugzeile und Inhalt; die globale Leiste endet an derselben rechten Kante. Ist das Fenster breiter, steht die Spalte mittig und die Leiste wandert mit (`.main.page`). Arbeitsflächen (Chat, Board, Canvas, Motion, Gedächtnis-Netz, Bilder, Claude-App) nutzen die volle Breite.
- **Seitenleiste:** Kopf (BaxOS, Suchen) und Fuß („Token heute“) stehen fest, nur Teams und Werkzeuge rollen.
- **Rollbalken:** 8 breit, ohne Pfeilknöpfe, Griff `--surface-active` als Pille, überall gleich.

### Komponenten
| Baustein | Maße und Regeln |
|---|---|
| Knopf `.btn` | 32 hoch, kompakt `.btn.compact` 28 (Leisten, Karten, Zeilen). Radius 8. Vier Arten: Hauptaktion `.primary` (gefüllt pink, höchstens einmal je Ansicht), normal, still `.ghost` (Fläche erst beim Überfahren; nackte Textknöpfe gibt es nicht), Gefahr `.danger` (Fehlerfarbe als Schrift und Haarlinie). Symbol vorn rückt die Polsterung auf 8. Gesperrt ist neutral, der Grund steht sichtbar daneben. |
| Symbolknopf `.icon-btn` | 32, kompakt 28. Entfernen-Kreuz auf Bildern `.remove-x`: rund 20 auf `--surface-raised` mit Haarlinie, erst bei Hover oder Fokus. |
| „Neuer Chat“ | Flächenstufe `--surface-active`, Haarlinie, Schrift in voller Helligkeit, Gewicht 500, Plus. Deutlich, aber nie heller als die pinke Hauptaktion. |
| Auswahlfeld `Select` | Ersetzt jedes native `select`. Knopf mit ChevronDown 16, Aufklappfeld im Stil des Modellmenüs (Zweittext rechts, Häkchen am gewählten Eintrag), bleibt im Fenster (Portal, kippt nach oben). Muster „select-only combobox“: Pfeile, Pos1/Ende, Bild auf/ab, Enter oder Leertaste wählen, Esc schließt, Tab übernimmt, Tippen springt zum Eintrag. `compact` 28 für Prüfer-Raster, `chip-select` als Pille in Eingabekarten. |
| Menüknopf `MenuButton` | Wo eine Auswahl eigentlich eine Aktion ist („Neues Element“, „Einordnen in“, „Mit Baustein“, „Referenz“): Knopf mit Symbol und das gemeinsame `Menu`. |
| Aufklappzeile `Disclosure` | Natives `details` ohne Browser-Dreieck, ChevronRight 16, das sich beim Öffnen dreht (wie `.conn-toggle`). `small` für „Details“ mit Technik (12, gedämpft). |
| Schalter `Switch` | Genau einer, 36 × 20, für jede Wahr/falsch-Wahl, mit Beschriftung rechts (anklickbar). Keine native Checkbox, kein nativer Datei-Knopf. |
| Segment `.segment` | Eines: 32 außen, 4 Polsterung, Knöpfe 24 mit Radius 4. |
| Zähler `.count` | Systemschrift 12/500, steht 8 hinter seinem Titel. Zwei Töne: `.quiet` (gedämpft), `.lit` (Akzent, auf Schimmer `--accent-text`). `.open`: kleine gelbe Marke nur für Offenes. |
| Chip `.chip` | 20 hoch, Radius 4, 12, Lampe 6 davor. |
| Statuszeile `.statusline` | Lampe, ein Satz, Knopf rechts; `warn` oder `error` färbt nur die Lampe. Vorbild Motion („Für Motion fehlt noch ein Dienst“). Für Hinweise über einer Fläche (Canvas, Bilder, Design-System, Einwilligung). |
| Fenster `Dialog` | Ein Rahmen: Kopf 56 (Titel 15/500, Schließen rechts), Inhalt mit 20 Polsterung (`flush` ohne), Fuß mit Haarlinie, Knöpfe rechts, Hauptaktion ganz rechts, Löschen links als Gefahr. Drei Breiten: `s` 560, `m` 760, `l` 1100. Fokus bleibt im Fenster, Esc schließt, der Fokus kehrt zum Auslöser zurück. |
| Schrittliste `.steps` | Eine für Fortschritt und Umsetzung: Kreis 16 mit Ziffer oder Häkchen, Zustand rechts in 12. Läuft: pinke Ziffer, in der Umsetzung eine Lampe. |
| Felder | Beschriftung 12 gedämpft über dem Feld (`.field`). Einstellungen als Raster mit fester Beschriftungsspalte 136 (`.form-grid`), Prüfer im Canvas mit 88. Textfelder wachsen mit dem Inhalt (`AutoTextarea`), nie ein Greifer. |
| Datum | „22. Nov.“, mit Uhrzeit „22. Nov., 14:47“, in Listen heute nur „14:47“ (`niceDate`, `listDate`). Nie ISO im sichtbaren Text. |

### Werte
- Abstände nur aus dem Raster (`--space-1` bis `--space-8`); `--space-0` (2) nur zwischen Zeilen einer Liste und für optische Korrekturen an Symbolen.
- Radien nur über `--radius-*`, rund nur für Lampen, Kreise und Pillen.
- Farben nur über Tokens: `--hover`, `--border-hover`, `--border-focus-soft`, `--selection`, `--btn-on-shimmer`, `--scrim`, `--backdrop`, `--shadow-pop` statt `rgba(...)` von Hand.
- Zustände überall gleich: ein Fokusring (2, `--focus`, 2 Abstand), Überfahren als Flächenstufe, gedrückt `scale(0.98)`, gesperrt neutral. Übergänge 120 bis 160 ms, nur Farbe, Deckkraft und Transform; bei „weniger Bewegung“ aus.
- Technik im sichtbaren Text gehört unter „Details“: Kennungen, Dateinamen, Modelle. Befehle als Code. Ausformulierte Ein- und Mehrzahl statt „(e)“.

## Ausnahmen

Zwei Stellen folgen bewusst dem Aufbau der Referenzen und nicht den Regeln 2 und 7:

1. **Aktive Zeile der Seitenleiste:** eine voll gefüllte Pille in der Kontrastfarbe des dunklen Themas, helle Fläche `--text` mit dunkler Schrift `--on-light` (16,0:1), Symbole, Zähler und Status in `--on-light-soft` (7,9:1). Neutral, nie pink. Alle anderen Auswahlzustände bleiben Flächenstufe mit Haarlinie.
2. **Pillenform** gibt es nur an zwei Stellen: Zeilen der Seitenleiste (36 hoch, `--radius-pill`) und Chips und runde Knöpfe in der Leiste eines Eingabefelds (Chat, Bilder, Schnellfeld; 32 hoch, Senden 36). Gewählter Modus und gewähltes Modell sind als Flächenstufe mit Haarlinie hervorgehoben, nicht pink. Überall sonst bleiben Bedienelemente bei Radius 8. Zähler-Marken (`.count.open`), Schalter und Rollbalken-Griffe sind rund, weil sie Marken sind, keine Bedienflächen.

Quellen der Regeln: [unslop](https://github.com/heydamir/unslop) von Damir Sokolovsky (CC BY 4.0) und der [Apple Design Skill](https://github.com/dickwu/apple-design-skill).
