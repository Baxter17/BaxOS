# BaxOS: Gestaltungsrichtung

> **Ab 0.62: Grau mit edelgrünen Akzenten.** Grund und Flächen sind Grau (`#1c1d20` bis `#383a3f`), der Akzent ist Edelgrün `#0B2114` als Fläche (immer mit Jade-Kante `#3f9d6e`) und Jade `#4fb886` als Lampe und Schrift, das Licht ein edelgrünes Schimmern. Wo unten noch Weinrot oder Pink steht, gilt Edelgrün in derselben Rolle. Werte: `src/renderer/src/tokens.css`, Kontraste: `tests/akzent.test.ts`, `tests/licht.test.ts`, `tests/edelgruen.test.ts`. Logo: verschlungener Knoten einfarbig in Jade `#4FB886` (abwechselnd verflochten, Lücken an den Unterkreuzungen, ohne Kontur), als App-Symbol auf einer edelgrünen Kachel (`resources/logo/baxos-logo.svg`), in der Oberfläche eng zugeschnitten (`baxos-zeichen.svg`).

> **Ab 0.72: Ein Look für Felder.** Textfeld, Textbereich, Suche und Auswahl nutzen die Tokens `--field-*` aus `tokens.css` (gläsern wie die Eingabe der Übersicht, Pille einzeilig, `--field-radius-area` mehrzeilig, Lime-Kante mit weichem Ring im Fokus). Regeln in `pro.css` „8. Felder“; ältere feste Flächen in anderen Dateien werden dort überstimmt. Menüs, die aus der Symbolleiste aufgehen, hängen als Portal am Fenster, weil die Leiste fürs Aufklappen abschneidet.

> **Ab 0.71: Bewegung.** Bausteine in `src/renderer/src/bewegung.ts`, Regeln in `bewegung.css`, Zeiten in `tokens.css`: Öffnen `--open-in` 220ms und `--view-in` 200ms mit `--ease`, Schließen `--exit` 150ms mit `--ease-in`, wandernde Elemente `--vt-move` 300ms mit `--ease-morph`. Ansichtswechsel laufen über `viewTransition()` (View Transitions), was dieselbe Rolle hat, bekommt einen `view-transition-name` und wandert (Teamkachel: `<TeamTile travel />`). Schließen über `useExit()`/`useExitOf()`: Ein stummes Abbild blendet aus, so deckt jeder Schließweg die Animation ab. Ausklapper animieren die Höhe über `interpolate-size`; Bereiche in Flex-Spalten brauchen `min-block-size: 0`. Bei `prefers-reduced-motion` ist alles aus.

> **Ab 0.70: Alle Symbole eigen.** 97 weitere Symbole im 16er-Raster ersetzen die übrigen lucide-Symbole in 41 Dateien. Gemeinsame Grundformen (Kreis, Quadrat, Dokument, Ordner, Sprechblase, Winkel, Pfeil) stehen in `ICONS.md`. lucide liefert nur noch den Typ `LucideIcon`; `tests/icons.test.ts` prüft das.

> **Ab 0.69: Eigene Symbole** (`icons.tsx`, `assets/icons/*.svg`, `ICONS.md`). 24 Symbole, Linie 1,5, runde Enden, Squircle-Ecken, nur `currentColor`. 18er-Raster für Leiste, Kennzahlen und Palette, 16er für Teamkacheln. Gleiche Schnittstelle wie lucide. Aktiv füllt sich der Körper mit `fill-opacity: 0.22` (`.rail-btn[aria-current] .bx-icon`).

> **Ab 0.68: Leiste aufklappen** (`App.tsx`, `pro.css`). Der Knopf `.rail-toggle` unten (Pfeil, `aria-expanded`, gemerkt in `baxos.rail.open`) setzt `.nav.rail.open`. Morph: nur die Breite ändert sich (`--rail-w` 60 → `--rail-w-open` 232, `--morph` 320 ms, `--ease-morph`), Ecken von Pille zu `--radius-panel`. Jedes Symbol steht in einer festen Spalte `.rail-ico` (36 px) und bleibt an seiner Stelle; Namen (`.rail-label`), Kürzel und Zustand blenden beim Aufklappen nach 90 ms ein und beim Einklappen sofort aus. Zahlen gleiten von der Symbolecke an den rechten Rand, der Pfeil dreht sich um. Aufgeklappt schweigen die Tooltips (`Tip off`). „Weniger Bewegung“ schaltet den Übergang ab.
>
> **Ab 0.67: Lime und Symbolleiste** (`tokens.css`, `pro.css`, `App.tsx`). Akzent Lime: `--accent-fill` #d4f36b mit `--on-accent` #182006, Lampen und Balken `--accent` #c6ec52, Schrift `--accent-text` #d4f36b. Lime tragen nur Hauptaktion (auch „Neuer Chat“), eigene Chat-Nachrichten und Zähler-Marken. Navigation: schmale Pillen-Leiste (`.nav.rail`, Breite `--rail-w` 60, Knöpfe `--rail-btn` 36, rund) nur mit Symbolen, Name als Tooltip und `aria-label`; Teams als farbige Kreise mit Lampe (wartet, läuft). Ist ein Team offen, steht daneben die Chatspalte `.nav-ctx` (`--ctx-w` 264) mit Kopf (Kachel, Name, Zustand) und den Chats; beim Master mit dessen Chats. Knöpfe, Auswahlfelder und Chips sind Pillen, Symbolknöpfe rund. Tooltips der Leiste stehen rechts daneben (`Tip side="right"`); wartet ein Team, trägt sein Kreis einen Ring in `--warn`. Master hat das Posteingang-Symbol. Rahmen wärmer: `--shell` #110f0d mit Oliv oben links, Bronze rechts, Umbra unten (`--shell-umber`); Flächen warm durchscheinend (`--panel-fill`, Karten `--card-fill` rgba(255,240,220,0.05)), Radius `--radius-panel` 22.
>
> **Ab 0.66: Nacht** (`tokens.css`, `pro.css`). Grund `--bg` #121314, Rahmen `--shell` #0c0d0e mit warmem Licht (`--shell-olive` oben links, `--shell-bronze` unten rechts). Seitenleiste und Chat sind schwebende Flächen (`--panel-fill`, Haarlinie `--panel-line`, Radius `--radius-panel` 18). Seiten (Zentrale, Master, Termine, Bibliothek) haben keine eigene Fläche: Titel und Karten liegen direkt im Licht, Karten mit `--card-fill`. Tabs in einer Pillen-Leiste (`.tab-strip`). Auswahl in der Seitenleiste als neutrale graue Pille (`--select-fill`, `--select-line`), Abschnittsnamen 12/400 ohne Versalien, Zahlen rechts ohne Farbe. Titel in Outfit (`--font-display`, Gewicht `--title-weight` 500). Akzent Mint: Hauptaktion flach `--accent-fill` #8fe3b8 mit `--on-accent` #0b2114 und leichtem Schein, keine Verläufe. Kopfzeilen: Pfad und Titel stehen auf jeder Seite oben an derselben Stelle (die Bibliothek trägt den Pfad „Bibliothek“), alle Seiten in einer Spalte von `--page-max` 1180. Chat in der Lesebreite `--chat-max` 820, eingeklappte Leiste ohne zweiten Umschalter. Medien: Suche und Filter in einer Zeile.
>
> **Ab 0.65: Pro-Rahmen und Zentrale** (`src/renderer/src/pro.css`, zuletzt geladen). Fenster, Tabs und Seitenleiste teilen den dunkleren Rahmen `--shell` #161719; der Inhalt liegt als schwebende Fläche (`--bg`, Radius `--radius-panel` 14, Haarlinie, `--panel-shadow`) 8 px vom Rand. Abschnittsköpfe der Seitenleiste und Brotkrumen in kleinen Versalien (11/600, `--label-track`). Zustand der Teams in der Seitenleiste als Lampe mit Wort („läuft“, „wartet“), nicht als Pille. Die Übersicht ist die Zentrale: vier Kennzahlen (Teams aktiv, Wartet auf dich, Chats in Bewegung, Verbrauch heute), darunter alle Agent-Teams als Karten (Zustand, laufende Aufgabe mit vier Schrittbalken, Kosten von Budget, Chats) und rechts „Wartet auf dich“. In der Bibliothek bleibt die Filterleiste beim Scrollen oben. Farben und Auswahl bleiben wie in 0.62.

Verbindlich für jede Änderung an der Oberfläche. Werte stehen in `src/renderer/src/tokens.css`.

## Optik 0.30 (gilt vor den älteren Angaben unten)

Die Sprache des Referenz-Boards gilt in der ganzen App (`ui2.css`, zuletzt geladen):

- **Grund und Flächen:** grauer Grund `--bg` #1c1d20 mit edelgrünem Schimmer oben, Seitenleiste `--bg-nav`, Karten `--surface` mit Haarlinie und Radius 18 (`--radius-tile`), Bühne und Eingabekarten 22 (`--radius-stage`). Kein schwerer Schatten, nur die Lichtkante.
- **Schrift:** Inter (Text) und Inter Tight (Titel, 700), lokal gebündelt (`fonts.css`). Gleich breite Ziffern nur mit `.num`.
- **Knöpfe:** Feldfläche mit Haarlinie, Höhe 34, Radius 10; Hauptaktion als Edelgrün-Verlauf (#133523 zu #0B2114) mit Jade-Kante und grünem Schimmer.
- **Seitenleiste:** am Fensterrand, Teams als Farbpunkte, gewählte Zeile als leichte Fläche mit Innenkante (keine helle Pille).
- **Master:** kleines Abzeichen mit eigener Figur oben rechts („Master ist ruhig“ oder „N warten“ in Akzentschrift).
- **Übergänge:** Bereich und Tab blenden ein und gleiten 6 px hoch (`--view-in` 200 ms), Karten im Board wachsen aus der Kachel (`--open-in` 220 ms), die Info-Leiste im Chat gleitet von rechts. Bei „weniger Bewegung“ entfällt alles.
- **Chats:** Verlauf und Eingabe über die volle Breite, Lesebreite (`--read-max`) nur im Text der Nachrichten. Die Info-Leiste ist standardmäßig schlank und merkt sich, wenn du sie aufklappst.

## Richtung

- **Produkt:** Das Arbeits-OS eines Solo-Gründers. Agent-Teams erledigen Coding, Design, Marketing und Content, er entscheidet nur, wo es ihn braucht.
- **Maßstab:** Thomas will selbst damit arbeiten. Sauber reicht nicht, die Oberfläche muss einladen.
- **Charakter:** warm, dicht, genau. Abends gern geöffnet.
- **Welt (0.16):** eine Werkstatt bei Abendlicht. Material und Dichte wie bei Vetted (mittleres Dunkelgrau in sichtbaren Stufen, Zeilen voller Information), Licht und Akzent wie bei Helios (weinrotes Leuchten als Stimmung, Name in Akzentfarbe, leuchtender Hauptknopf), die Übersicht als Dashboard wie bei Tessera (Kennzahlen, Aktivität, „Dein Tag“).
- **Momente:** die Begrüßung der Übersicht, der Ablauf einer Aufgabe (Plan, Ausführung, Prüfung, Freigabe) als Zeitleiste und das Gedächtnis-Netz. Erzeugte Bilder und Artifacts bringen ihre eigene Farbe mit.
- **Signatur:** die Teamkachel. Jedes Team hat ein pastellenes Quadrat mit dunklem Symbol, überall, wo das Team auftaucht. Dazu die Zustands-Pille mit Symbol und Wort.

## Regeln

1. **Abstände:** alles auf dem 4-Pixel-Raster. Gleiches ist gleich groß. Abstand in einer Gruppe ist kleiner als zwischen Gruppen. Navigation ist am dichtesten (Zeilen 36, Abstand 2), Karten 16 bis 24, Seitenrand 24 bis 32.
2. **Farbe:** eine neutrale Grauskala in fünf sichtbaren Stufen (Grund `--bg` #18181b, Navigation `--bg-nav`, Karte `--surface` #222226, erhöht `--surface-raised` #2b2b30, aktiv `--surface-active` #35353b), nie Schwarz. Drei Textrollen, mehr Text in voller Helligkeit, Grau nur für Nebensächliches. Ein Akzent (Edelgrün `#0B2114` mit Jade `#4fb886`) in drei Stärken plus Schimmern, siehe „Akzente und Licht“. Farbe trägt Orientierung: Teamkacheln in der Teamfarbe, getönte Zustands-Pillen, farbige Fortschrittsbalken. Auswahl ist eine Flächenstufe mit Haarlinie, kein Akzent (eine Ausnahme siehe unten). Bedeutungsfarben als Symbol, Text, Tönung, Balken oder kleine Zählermarke, nie als große gefüllte Fläche. Verläufe nur als Leuchten an den festen Orten und im Hauptknopf, nie als Dekoration auf beliebigen Karten, nie bunt.
3. **Symbole:** ein Satz (Lucide), 16 Pixel, Strich 1,5, in der Farbe ihrer Textrolle. Keine Emoji.
4. **Texte:** kurz, deutsch, Du-Form. Beschriftungen sagen, was passiert. Keine Ausrufezeichen, kein Schlusspunkt auf kurzen Beschriftungen, keine Auslassungspunkte in Platzhaltern, keine Werbewörter. Fehler sagen, was schiefging und was zu tun ist.
5. **Schrift:** Systemschrift, Skala 11 / 12 / 13 / 14 / 15 / 20 / 24 / 28 (Tokens `--text-11` bis `--text-28`). Seitentitel 24/600, Begrüßung der Übersicht 28/600, Abschnittstitel 15/600, Kennzahlen 28/600 mit gleich breiten Ziffern, Inhalt 13 bis 14 in voller oder weicher Helligkeit, Beschriftungen 12 gedämpft, 11 nur für Meta in kleinen Pillen. Gewichte 400 (Text), 500 (Bedienung, Zeilentitel), 600 (`--weight-strong`: Seiten- und Abschnittstitel, Kennzahlen, Teamnamen in Tabellen, Hauptknopf). Hierarchie über Größe, Gewicht und Helligkeit. Ziffern in der Systemschrift mit gleich breiten Ziffern (`tabular-nums`, Klasse `.num`), auch Zähler und Messwerte. Mono nur für Code, Befehle, Pfade und Kennungen (`code`, `.code`).
6. **Aufbau:** App-Proportionen. Seitenleiste 248 als freistehende Fläche (8 vom Fensterrand, Radius 16, Flächenstufe `--surface`, Haarlinie), Inhalt füllt den Rest. Fenster ab 900 × 600 benutzbar. Kopfzeile und Spalte siehe „System“.
7. **Details:** Radien geschachtelt (innen = außen minus Abstand, nie unter 4). Bedienelemente 8 (Knöpfe 8 bis 10), Pillen und kleine Kacheln 6, Karten 14 (`--radius-card`), Seitenleiste 16, Eingabekarten (Chat, Schnellfeld, Bilder) 20. Karten tragen eine feine Haarlinie, eine 1-px-Lichtkante oben (`--edge-light`, als helle Innenlinie) und einen weichen Schatten (`--shadow-card`). Zeilen in Listen zeigen beim Überfahren eine Fläche (`--row-hover`). Bedienelemente 32 hoch, nie unter 20 × 20. Jeder Zustand existiert: Hover, Fokus (sichtbarer Ring), gedrückt, deaktiviert, leer, lädt, Fehler.
8. **Bewegung:** eine Kurve (`--ease`), kurz (`--fast`). Nur Farbe, Deckkraft und Transform. Nichts läuft in Schleife, außer es ist wirklich live (Lampe „arbeitet“). `prefers-reduced-motion` wird beachtet, auch für Leuchten bei Fokus und Balken.
9. **Bedienung:** alles per Tastatur erreichbar, jeder Bereich hat einen Menüpunkt mit Kürzel. Nichts wird nur über Farbe vermittelt. Kontrast mindestens 4,5:1 für Text.
10. **Schablonen-Probe:** Würde der Bildschirm mit einem anderen Produktnamen genauso passen, fehlt ihm die Richtung. Dann Moment und Signatur stärken, nicht Dekoration hinzufügen.
11. **Dichte:** Bildschirme wirken gefüllt und nützlich. Lieber eine gut gebaute Zeile mit Kachel, Titel, Metazeile, Pille, Balken und Zahl rechtsbündig als drei Zeilen Text. Was die App nicht weiß, wird nicht gezeigt, nichts wird erfunden.

## Akzente und Licht

Der Blick soll das Wichtige in einer Sekunde finden, und der Raum soll eine Stimmung haben. Dafür gibt es eine Rangfolge aus drei Stärken des Akzents und dazu das Leuchten an festen Orten. Wenn alles leuchtet, zählt nichts.

| Stärke | Token | Wofür | Beispiele |
|---|---|---|---|
| 1. Volles Edelgrün | Verlauf `--accent-top` zu `--accent-bottom` mit Schein `--accent-glow`, Schrift `--on-accent` 600 | die eine Hauptaktion je Ansicht | Senden, „Für diese Anfrage freigeben“ im obersten Master-Eintrag, „Übernehmen“ der obersten Frage in der Leiste, eingeschalteter Schalter (ohne Schein), aktueller Schritt (Ziffer) |
| 2. Edelgrüner Schimmer | Fläche `--accent-soft` (28 %), Haarlinie `--accent-line` (60 %) | das, was jetzt zählt | Ergebnis einer Aufgabe nach bestandener Prüfung, der gerade arbeitende Agent, der oberste offene Master-Eintrag, „Braucht dich“ größer null (Block und Kennzahl), Pille „arbeitet“, offene Skill-Vorschläge, ein Zähler größer null in der Kopfleiste, ein wiederverwendbarer Baustein im Board |
| 3. Jade-Schrift oder Marke | `--accent` als Text oder Symbol auf dunkler Fläche, auf Schimmer und erhöhten Flächen `--accent-text` | einzelne Schlüsselwerte und Zähler | Name in der Begrüßung, Zähler neben einem Titel, Lampe „arbeitet“, Zustand eines arbeitenden Agenten, Symbole der Beispiel-Chips |

**Farbtöne des Akzents:** Edelgrün hat drei Töne, weil `#0B2114` auf Grau als Schrift oder Lampe nicht zu sehen ist (1,1:1): `--accent-fill` `#0b2114` für Flächen (Hauptknopf mit Verlauf `--accent-top` zu `--accent-bottom`, Schalter, Auswahl `--select-fill`; immer mit Jade-Kante `--select-line` `#3f9d6e`, ab 3,4:1; Schrift darauf hell, `--on-accent`), `--accent` `#4fb886` für Lampen, Balken und Linien, `--accent-text` `#7fd3a8` für Schrift und Zähler. Erledigt ist Lindgrün (`--ok` `#b9e38f`), Fehler orange-rot (`--error` `#ff9466`), damit beide sich vom Akzent unterscheiden.

**Schimmern** (`--glow-pink`, `--glow-mauve`, Namen aus der Weinrot-Zeit, in Edelgrün höchstens 50 % Deckkraft) ist Stimmung, keine Stärke. Es steht nur an vier festen Orten, immer als radialer Verlauf im Hintergrund, nie als `blur`-Filter und nie auf einer rollenden Fläche:

1. hinter dem Kopf der Übersicht (Begrüßung, `.main.lit-main::before`),
2. in der Karte „Dein Tag“ (`.glow`),
3. am gefüllten Hauptknopf (Verlauf und Schein, Stärke 1),
4. an der Eingabekarte bei Fokus (Haarlinie `--accent-line`, weicher Schein).

Sonst nirgends: keine leuchtenden Kennzahlen, Chips oder Schalter. Text liegt auch über dem hellsten Punkt des Leuchtens bei mindestens 4,5:1 (`tests/licht.test.ts`).

Bedeutungsfarben haben je einen eigenen Schimmer mit Haarlinie: `--warn-soft`/`--warn-line` für Offenes (Offen in der Leiste, „Nötig“ fehlt noch, Entscheidungen im Master), `--ok-soft`/`--ok-line` für Erledigtes (gute Erfolgsquote), `--error-soft`/`--error-line` für Fehler (schwache Quote, Kritik „wichtig“). Der Zähler für Offenes ist eine kleine gefüllte Marke in der Warnfarbe mit dunkler Schrift.

- **Höchstens ein Schimmer-Block je Bereich im Blickfeld**, im Normalfall ein bis zwei je Ansicht. Gibt es mehrere gleichartige Einträge, schimmert nur der oberste oder der ganze Block, nicht jeder Eintrag.
- **Nie zwei Dinge gleich stark.** In der rechten Leiste leuchtet der arbeitende Agent, solange die Aufgabe läuft, und das Ergebnis, sobald sie die Prüfung bestanden hat (`factsFocus` in `accent.ts`). Pausiert, gescheitert oder durch Neustart beendet leuchtet nichts in Weinrot, dann sprechen Lampe und Text.
- **Nie hervorgehoben:** Navigation und Seitentitel, Auswahl (bleibt Flächenstufe mit Haarlinie), Erledigtes und Bereites (ruhig, mit Häkchen), nicht gebrauchte Agenten (gedämpft), Technik unter „Details“, Hover und gesperrte Knöpfe, Dekoration.
- **Nie nur Farbe.** Jeder Schimmer hat Text, Symbol oder Marke, die dasselbe sagen: „arbeitet“, Häkchen, Ausrufezeichen-Kreis, „gut 80 %“.
- **Pulsieren** nur an der Lampe von etwas, das wirklich gerade arbeitet: Deckkraft, `--pulse`, steht bei „weniger Bewegung“ still.
- **Kontrast:** Text auf jedem Schimmer über `--bg`, `--surface` und `--surface-raised` mindestens 4,5:1, Marken mindestens 3:1. Weinrote Schrift auf Schimmer und auf `--surface-raised` nimmt `--accent-text`, `--accent` hält nur auf `--bg` und `--surface`. Dunkle Schrift auf Teamkacheln ab 8,9:1. Die Haarlinien (1,7 bis 2,4:1) sind Kante, nicht Bedeutung. Nachgerechnet in `tests/akzent.test.ts` und `tests/licht.test.ts`.
- **Im Code immer mit Rückfallwert**, z. B. `background: var(--accent-soft, rgba(255, 70, 150, 0.14))`. Auf einer Fläche wird der Schimmer als einfarbige Ebene über `--surface` gelegt, nicht als sichtbarer Verlauf.

## Muster

- **Eine weinrote Hauptaktion je Ansicht** (Stärke 1). Gibt es mehrere gleichartige Einträge (Master, Workflows, Vorschläge), trägt höchstens der oberste die gefüllte Hauptaktion, alle anderen sind neutral gefüllt (`.btn`). Solange in der Übersicht die Startliste steht, gehört ihr die Hauptaktion. Während einer Diktat-Aufnahme leuchtet nur der Aufnahme-Knopf, Senden ist dann gesperrt.
- **Technik unter „Details“.** Modellnamen, Stufen, Branches, Kosten in Dollar und Fehlerkennungen stehen in einer aufklappbaren Zeile „Details“ (`.tech`), sichtbar ist der Satz für den Menschen. Rollen heißen nach ihrer Aufgabe: Plan, Ausführung, Prüfung, Kritik.
- **Ablauf in vier Schritten.** Plan, Ausführung, Prüfung (mit Kritik, wenn Kritiker laufen), dann „Prüfung bestanden“ bis zur Freigabe durch Thomas und erst danach „Freigegeben“. Der Schritt, in dem eine Aufgabe steht, zeigt Symbol und Text: läuft, wartet auf dich (mit Grund), gescheitert, durch Neustart beendet.
- **Gruppen nach Dringlichkeit.** Verbindungen gliedern sich in Nötig, Empfohlen, Optional mit dem Stand oben; der Master in Entscheidungen, Ergebnisse, Fehler. Fehler zählen nicht zu „Braucht dich“, sie stehen dort nur als kurzer Hinweis.
- **Erklärtexte: weg, Tooltip oder sichtbar.** Jeder erklärende Satz bekommt eine von drei Entscheidungen. *Weg*, wenn er nur wiederholt, was Überschrift, Bezeichnung oder Knopf sagen, oder beschreibt, wie die App innen arbeitet. *Tooltip* (höchstens zwei Sätze), wenn er beim ersten Mal oder im Zweifel hilft. *Sichtbar*, so kurz wie möglich: Fehler mit dem nächsten Schritt, Warnungen, bei denen ein Übersehen schadet (etwas wird gesendet, gelöscht, veröffentlicht, kostet Geld, Ton oder Daten verlassen das Gerät, Zugangsdaten lassen sich nicht sicher speichern), der aktuelle Zustand, die Startliste beim ersten Start und in einem leeren Zustand genau ein Satz plus die eine Aktion. Karten und Gruppenüberschriften brauchen keinen Absatz und keinen Untertitel. Platzhalter sind Beispiele, keine Anleitungen. Ist eine Bezeichnung ohne Erklärung unklar, wird zuerst die Bezeichnung besser.
- **Eine Tooltip-Komponente.** `Tip` aus `ui.tsx` an einem vorhandenen, per Tastatur erreichbaren Element (Knopf, Chip, Schalter), `InfoTip` als kleines Info-Zeichen (Lucide `Info`, 16, gedämpft) neben einer Bezeichnung, wenn es kein passendes Element gibt. Erscheint beim Überfahren nach kurzer Verzögerung und beim Tastaturfokus sofort, Esc und Verlassen schließen ihn, der Text hängt über `aria-describedby` am Auslöser, Symbol-Knöpfe behalten ihr `aria-label`. Fläche `--surface-raised`, Haarlinie, 12 Pixel, bleibt im Fenster. Kein `title` für Erklärungen, nur für abgeschnittene Texte. An gesperrten Knöpfen erscheint kein Tooltip: der Grund steht dann sichtbar daneben.
- **Lange Einstellungsseiten als Zeilen.** Verbindungen stehen eingeklappt als eine Zeile mit Name, Zustand und der einen Aktion, Einzelheiten erst beim Aufklappen. Fehler, laufende Vorgänge und Warnungen bleiben auch eingeklappt sichtbar. Ein Sprung aus einem anderen Bereich klappt die Zeile auf.
- **Statuszeile über dem Eingabefeld.** Diktat, Warteschlange und Hinweise erscheinen als ruhige Zeile über der Leiste des Eingabefelds, mit Lampe und Text, nie als Dialog.

## System (0.15, Licht 0.16)

Ein Satz Bausteine, der überall gilt. Komponenten in `src/renderer/src/ui.tsx`, Stile in `system.css` (wird nach allen Bereichs-Stilen und vor `akzent.css` geladen; der Abschnitt „Licht“ enthält Material, Schrift, Kachel, Pille, Balken, Kennzahl und Leuchten). `licht.css` kommt zuletzt und trägt Seitenleiste, Kopfleiste, Übersicht, Chat, rechte Leiste und Master in der Richtung von 0.16. Bereiche bringen keine eigenen Knopfgrößen, Fensterköpfe, Segmente oder Schalter mit.

### Gerüst
- **Nur Bereiche rollen**, nie das Fenster (`html, body { overflow: hidden }`, `.main { min-height: 0; overflow: hidden }`). Die Kopfleiste springt nicht.
- **Kopfzeile:** Pfad 12 und Titel 24/600 links (im Chat mit der Teamkachel davor, in der Übersicht die Begrüßung 28/600 mit dem Namen in `--accent-text` und ein Satz zum Stand), dicht dahinter höchstens kleine Aktionen am Gegenstand selbst (`PageHeader` children, etwa „Chat-Aktionen“). Rechts steht nur die globale Leiste: Master, Vorschläge, Neuer Chat.
- **Werkzeugzeile:** Aktionen einer Ansicht stehen in einer eigenen Zeile unter dem Titel (`PageHeader` bar oder `.view-bar`), linksbündig mit dem Inhalt, in Gruppen (`.group`, 8 innen, 16 zwischen Gruppen). Vorbild Canvas und Motion. Die eine Aktion am rechten Ende einer Reiterzeile (`.tab-action`) ist erlaubt: „Design-System“, „Neuer Baustein“.
- **Spalte:** Listenansichten (Übersicht, Master, Termine, Alle Chats, Skills, Verbindungen) haben eine gemeinsame Höchstbreite `--page-max` (1040) für Kopf, Werkzeugzeile und Inhalt; die globale Leiste endet an derselben rechten Kante. Ist das Fenster breiter, steht die Spalte mittig und die Leiste wandert mit (`.main.page`). Arbeitsflächen (Chat, Board, Canvas, Motion, Gedächtnis-Netz, Bilder, Claude-App) nutzen die volle Breite.
- **Seitenleiste:** Kopf (BaxOS, Suchen) und Fuß („Token heute“) stehen fest, nur Teams und Werkzeuge rollen.
- **Rollbalken:** 8 breit, ohne Pfeilknöpfe, Griff `--surface-active` als Pille, überall gleich.

### Komponenten
| Baustein | Maße und Regeln |
|---|---|
| Teamkachel `TeamTile` | Abgerundetes Quadrat in der pastellenen Teamfarbe mit dunklem Lucide-Symbol (`TEAM_ICON`; Symbole, weil Coding und Content denselben Anfangsbuchstaben haben). `s` 20 (Seitenleiste, Menüs, Listen), `m` 28 (Tabellen, Kopf, Master), `l` 40 (leerer Chat). `master`: neutrale Kachel mit weinrotem Funken. Schmückend: Name steht immer als Text daneben. Ersetzt den Team-Punkt. |
| Zustands-Pille `StatePill` | 24 hoch (`small` 20), Radius 6, 12/500, Symbol und Wort, getönt: `live` (Schimmer, pulsierende Lampe), `wait` (Warnton, Ausrufezeichen-Kreis), `ok` (Häkchen-Kreis), `error` (Warndreieck), `idle` (nur Haarlinie, gestrichelter Kreis), `accent` (Ergebnis). Nie nur Farbe. |
| Fortschritt `ProgressBar` | Spur 6 in `--surface-active`, Füllung in der Bedeutungsfarbe (läuft weinrot, wartet gelb, bestanden grün, Fehler orange-rot), Wert rechts in 12 („2/4“, „7 %“). `role="img"` mit Satz für Vorleser. |
| Kennzahl `Kpi` | Karte mit Beschriftung 12 bis 13, Symbol in einer 24er-Kachel, Zahl 28/600, Zusatzzeile 12 gedämpft. `lit` (Schimmer, Zahl in `--accent-text`), wenn der Wert zählt. Ganze Kachel als Knopf, wenn sie wohin führt. |
| Leuchten `.glow` | Radialer Verlauf als `::before` hinter dem Inhalt einer Karte. Nur „Dein Tag“. |
| Knopf `.btn` | 32 hoch, kompakt `.btn.compact` 28 (Leisten, Karten, Zeilen). Radius 8. Vier Arten: Hauptaktion `.primary` (Verlauf und Schein in Weinrot, 600, höchstens einmal je Ansicht), normal, still `.ghost` (Fläche erst beim Überfahren; nackte Textknöpfe gibt es nicht), Gefahr `.danger` (Fehlerfarbe als Schrift und Haarlinie). Symbol vorn rückt die Polsterung auf 8. Gesperrt ist neutral, der Grund steht sichtbar daneben. |
| Symbolknopf `.icon-btn` | 32, kompakt 28. Entfernen-Kreuz auf Bildern `.remove-x`: rund 20 auf `--surface-raised` mit Haarlinie, erst bei Hover oder Fokus. |
| „Neuer Chat“ | Flächenstufe `--surface-active`, Haarlinie, Schrift in voller Helligkeit, Gewicht 500, Plus. Deutlich, aber nie heller als die weinrote Hauptaktion. |
| Auswahlfeld `Select` | Ersetzt jedes native `select`. Knopf mit ChevronDown 16, Aufklappfeld im Stil des Modellmenüs (Zweittext rechts, Häkchen am gewählten Eintrag), bleibt im Fenster (Portal, kippt nach oben). Muster „select-only combobox“: Pfeile, Pos1/Ende, Bild auf/ab, Enter oder Leertaste wählen, Esc schließt, Tab übernimmt, Tippen springt zum Eintrag. `compact` 28 für Prüfer-Raster, `chip-select` als Pille in Eingabekarten. |
| Menüknopf `MenuButton` | Wo eine Auswahl eigentlich eine Aktion ist („Neues Element“, „Einordnen in“, „Mit Baustein“, „Referenz“): Knopf mit Symbol und das gemeinsame `Menu`. |
| Aufklappzeile `Disclosure` | Natives `details` ohne Browser-Dreieck, ChevronRight 16, das sich beim Öffnen dreht (wie `.conn-toggle`). `small` für „Details“ mit Technik (12, gedämpft). |
| Schalter `Switch` | Genau einer, 36 × 20, für jede Wahr/falsch-Wahl, mit Beschriftung rechts (anklickbar). Keine native Checkbox, kein nativer Datei-Knopf. |
| Segment `.segment` | Eines: 32 außen, 4 Polsterung, Knöpfe 24 mit Radius 4. |
| Zeitleiste `.tl` | Meldungen im Chat-Verlauf: Symbolkachel 28 (Plan, Kritik, Prüfung, Master), Satz 13/500 in voller Helligkeit, Metazeile 12 mit Absender und Uhrzeit, Verbindungslinie zur nächsten Meldung. Bestanden grün, Fehler rot, Master weinrot getönt. Das Ergebnis der Ausführung ist eine eigene Karte (`.msg.reply.result`, Lesetext 14). |
| Zähler `.count` | Systemschrift 12/500, steht 8 hinter seinem Titel. Zwei Töne: `.quiet` (gedämpft), `.lit` (Akzent, auf Schimmer `--accent-text`). `.open`: kleine gelbe Marke nur für Offenes. |
| Chip `.chip` | 20 hoch, Radius 4, 12, Lampe 6 davor. |
| Statuszeile `.statusline` | Lampe, ein Satz, Knopf rechts; `warn` oder `error` färbt nur die Lampe. Vorbild Motion („Für Motion fehlt noch ein Dienst“). Für Hinweise über einer Fläche (Canvas, Bilder, Design-System, Einwilligung). |
| Fenster `Dialog` | Ein Rahmen: Kopf 56 (Titel 15/500, Schließen rechts), Inhalt mit 20 Polsterung (`flush` ohne), Fuß mit Haarlinie, Knöpfe rechts, Hauptaktion ganz rechts, Löschen links als Gefahr. Drei Breiten: `s` 560, `m` 760, `l` 1100. Fokus bleibt im Fenster, Esc schließt, der Fokus kehrt zum Auslöser zurück. |
| Schrittliste `.steps` | Eine für Fortschritt und Umsetzung: Kreis 16 mit Ziffer oder Häkchen, Zustand rechts in 12. Läuft: weinrote Ziffer, in der Umsetzung eine Lampe. |
| Felder | Beschriftung 12 gedämpft über dem Feld (`.field`). Einstellungen als Raster mit fester Beschriftungsspalte 136 (`.form-grid`), Prüfer im Canvas mit 88. Textfelder wachsen mit dem Inhalt (`AutoTextarea`), nie ein Greifer. |
| Datum | „22. Nov.“, mit Uhrzeit „22. Nov., 14:47“, in Listen heute nur „14:47“ (`niceDate`, `listDate`). Nie ISO im sichtbaren Text. |

### Werte
- Abstände nur aus dem Raster (`--space-1` bis `--space-8`); `--space-0` (2) nur zwischen Zeilen einer Liste und für optische Korrekturen an Symbolen.
- Radien nur über `--radius-*`, rund nur für Lampen, Kreise und Pillen.
- Farben nur über Tokens: `--hover`, `--border-hover`, `--border-focus-soft`, `--selection`, `--btn-on-shimmer`, `--scrim`, `--backdrop`, `--shadow-pop` statt `rgba(...)` von Hand.
- Zustände überall gleich: ein Fokusring (2, `--focus`, 2 Abstand), Überfahren als Flächenstufe, gedrückt `scale(0.98)`, gesperrt neutral. Übergänge 120 bis 160 ms, nur Farbe, Deckkraft und Transform; bei „weniger Bewegung“ aus.
- Technik im sichtbaren Text gehört unter „Details“: Kennungen, Dateinamen, Modelle. Befehle als Code. Ausformulierte Ein- und Mehrzahl statt „(e)“.

## Ausnahmen

Drei Stellen folgen bewusst dem Aufbau der Referenzen und nicht den Regeln 2 und 7:

1. **Aktive Zeile der Seitenleiste (ab 0.62):** Fläche Edelgrün `--select-fill` mit Jade-Kante `--select-line` und heller Schrift; ebenso gewählte Segmente, Pillen und der Bereich in den Einstellungen. Edelgrün ohne Kante ist auf Grau nicht zu sehen.
2. **Pillenform** gibt es nur an zwei Stellen: Zeilen der Seitenleiste (36 hoch, `--radius-pill`) und Chips und runde Knöpfe in der Leiste eines Eingabefelds (Chat, Bilder, Schnellfeld; 32 hoch, Senden 36). Gewählter Modus und gewähltes Modell sind als Flächenstufe mit Haarlinie hervorgehoben, nicht pink. Überall sonst bleiben Bedienelemente bei Radius 8. Zähler-Marken (`.count.open`), Schalter und Rollbalken-Griffe sind rund, weil sie Marken sind, keine Bedienflächen. Beispiel-Chips im leeren Chat sind Pillen wie die Chips der Eingabekarte, weil sie Text in sie setzen.
3. **Marke BaxOS:** das Logo (`resources/logo/baxos-logo.svg`, 28 px) in der Identitätszeile behält seine eigenen Farben. Alle Icon-Dateien erzeugt `scripts/build-logo.mjs` daraus. Es ist Marke, keine Aktion, und zählt nicht als Hauptaktion der Ansicht.

Quellen der Regeln: [unslop](https://github.com/heydamir/unslop) von Damir Sokolovsky (CC BY 4.0) und der [Apple Design Skill](https://github.com/dickwu/apple-design-skill).
