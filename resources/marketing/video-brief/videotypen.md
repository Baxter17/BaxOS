# Die vier Videotypen

Jedes Reel hat genau einen Typ. Er steht im Brief unter der Titelzeile als `VIDEOTYP: <Name>`, darunter `GRUND: <ein Satz>`. Der Kritiker liest diese Zeile und misst das Video an seinem Typ. Fehlt sie, misst er es wie ein schnelles Motion-Design-Reel.

## Welcher Typ?

1. Nennt Thomas einen Typ, gilt er.
2. Sonst entscheidet das Ziel:

| Ziel | Typ | Länge | Beispiel |
|---|---|---|---|
| App zeigen, Funktion, Launch | Produkt-Animation | 10 bis 20 s | Ein Beleg wird zur fertigen Nebenkostenabrechnung |
| Reichweite über Gefühl | Story | 20 bis 45 s | „Mein Mieter zahlt seit drei Monaten nicht“ |
| Reichweite über Humor | Dialog | 15 bis 40 s | Vermieter und Mieter streiten über die Nebenkosten |
| Vertrauen, Speichern, Teilen | Wissen | 20 bis 45 s | „Diese Kosten darfst du nicht umlegen“ |

3. Passen zwei, nimm den, bei dem der Hook stärker ist. Mische die Typen nicht.

Was hier steht, geht den Abschnitten „Takt und Tempo“ und „Geschichte und Idee“ im Skill vor. Marke, Safe-Zone, Ton, Fakten und Übergabe gelten für alle Typen.

**Vergleichsvideos:** Karten im Board mit `benchmark` und dem Schlagwort des Typs: `produkt`, `story`, `dialog` oder `wissen`. Karten nur mit `benchmark` zählen zur Produkt-Animation. Gibt es für den Typ keine, sag es Thomas und plan nach dieser Datei. Nimm kein Video eines anderen Typs als Vorbild.

**ImmoMVP im Bild:** Die App ist in keinem Typ Pflicht. Jedes Video endet mit der Endcard (höchstens 2,5 s), damit Zuschauer zur Plattform finden.

## Produkt-Animation

**Zweck:** Ein Ergebnis oder eine Funktion in einem schönen Fluss zeigen.

**Aufbau:** Hook mit Bewegung ab Frame 0 → ein Element verwandelt sich Schritt für Schritt → Ergebnis rastet ein → Endcard.

- Ein Hauptelement je Moment, groß, mit freier Fläche darum.
- **Eine Art wählen und im Brief nennen.** Fließend: Verwandlungen, höchstens 2 harte Schnitte in 15 s. Geschnitten: harte Schnitte auf den Schlägen, Tempo-Kurve aus dem Skill. Die Referenz und die Leitplanken von Thomas entscheiden. Sagen sie nichts, nimm fließend.
- Jeder Übergang im Brief sagt, was woraus wird: „Der Punkt wächst zum Knopf, Frame 40 bis 55“.
- Zahlen zählen hoch, Balken wachsen, Ringe füllen sich. Nur Demo-Zahlen oder belegte Fakten.
- Die Kamera ist leicht in Bewegung und bremst weich ab.

## Story

**Zweck:** Jemand erlebt etwas, das jeder Vermieter oder Mieter kennt. Wer zusieht, will wissen, wie es ausgeht.

**Aufbau (30 s als Beispiel):**

| Teil | Zeit | Was passiert |
|---|---|---|
| Hook | 0 bis 3 s | Mitten im Konflikt. Ein Satz, der eine Frage offen lässt. |
| Lage | 3 bis 9 s | Wer, wo, was steht auf dem Spiel. |
| Druck | 9 bis 18 s | Es wird schlimmer, in zwei Schritten. |
| Wende | 18 bis 24 s | Eine Entscheidung oder Entdeckung. |
| Ende | 24 bis 28 s | Was sich geändert hat, ein Bild, ein Satz. |
| Endcard | 28 bis 30 s | Claim und `immomvp.de`. |

- **Eine Hauptperson, eine Sicht.** Vermieterstory oder Mieterstory, nicht beides. Schreib im Brief, wer sie ist, was sie will und was sie verlieren kann.
- **Gesichtslos erzählen:** Orte, Hände, Briefe, Schlüssel, Klingelschild, Handy, Silhouetten, Licht im Fenster. Figuren nur, wenn das Board Bausteine der Art „Figur“ hat.
- **Orte baut das 3D-Team** (etwa Treppenhaus, Haus bei Regen, Küchentisch). Bestellen tut sie Content mit `auftrag_an_team`. Nenne im Brief je Clip Motiv, Länge, Kamera und genau einen Stil, der im Board bestätigt ist. Alle Clips haben denselben Stil.
- **Schnitte folgen den Sätzen**, nicht dem Takt. Wechsle Totale, Nähe und Detail. Eine ruhige Einstellung darf bis etwa 5 s dauern, wenn sie Gefühl trägt und sich etwas darin bewegt.
- **Stimme:** ein Erzähler, in Ich-Form oder über die Person. Dazu Untertitel, höchstens zwei Zeilen.
- **Musik** liegt leise darunter, wird bis zur Wende dichter und öffnet sich danach.
- **Erfunden ist erlaubt, wahr klingen reicht:** Namen, Sätze und Zeitangaben der Geschichte sind frei. Geldbeträge kommen aus den Demo-Daten. Keine echten Personen, keine echten Fälle. Sagt die Story etwas über Recht oder Fristen, ist das ein Fakt und braucht eine Quelle.

## Dialog

**Zweck:** Zwei Personen, zwei Interessen, eine Pointe.

**Aufbau (25 s als Beispiel):** erster Satz, der eine Antwort verlangt (0 bis 3 s) → vier bis acht kurze Wechsel, jede Antwort dreht die Lage → kurze Pause → Pointe → Endcard.

**Form wählen, in dieser Reihenfolge:**

1. **Chatverlauf:** Mieter und Vermieter schreiben sich, die Nachrichten erscheinen nacheinander, dazwischen tippt jemand. Braucht keine Figuren und keine Stimmen. Das ist der Standard.
2. **Telefonat oder Sprachnachricht:** zwei Stimmen, dazu Wellenform, Silhouetten oder Orte.
3. **Figuren:** nur mit Bausteinen der Art „Figur“ aus dem Board. BaxOS kann Lippen nicht zum Text bewegen. Zeig deshalb Totale, Rücken, Hände oder den Zuhörer, nie einen sprechenden Mund in Nahaufnahme.

- **Man weiß immer, wer spricht:** feste Seite, feste Farbe, Name. Blau gehört der Person, aus deren Sicht erzählt wird.
- **Stimmen:** Jede Person hat ihre eigene Stimmen-ID. Prüf sie mit `voraussetzungen_pruefen` (videotyp „dialog“, die zweite unter weitere_stimmen). Content spricht je Zeile eine Datei ein und gibt immer `stimme` an.
- **Lesezeit:** je Nachricht etwa 1 s je 3 Wörter, danach erst die nächste. Vor der Pointe 0,8 bis 1,2 s Pause.
- **Sprache:** höchstens etwa 12 Wörter je Satz, so wie Leute wirklich schreiben und reden. Die Regeln für den Erzähler gelten hier nicht.
- **Beide bleiben menschlich.** Der Witz steckt in der Lage, nie in Herkunft, Geld oder Aussehen einer Gruppe.
- Ein Chatverlauf darf aussehen wie ein Chat, aber nicht wie eine bestimmte fremde App (kein fremdes Logo, keine fremde Marke).

Im Brief stehen alle Zeilen im Abschnitt DIALOG, wörtlich und in Reihenfolge.

## Wissen

**Zweck:** Etwas lernen, das man speichert oder weiterschickt.

**Aufbau (30 s als Beispiel):** Irrtum oder Frage (0 bis 3 s) → warum das teuer oder riskant ist (3 bis 8 s) → die richtige Antwort (8 bis 15 s) → Beispiel mit Zahlen (15 bis 24 s) → ein Satz zum Merken (24 bis 28 s) → Endcard.

- **Eine Regel je Video.** Drei Regeln sind drei Videos.
- **Das Bild erklärt:** Rechnung, Vergleich, richtig gegen falsch, Zeitstrahl. Der Satz des Erzählers steht nicht noch einmal als Text da.
- Ein Bild darf länger als 2 s bleiben, solange es sich mit der Erklärung aufbaut.
- **Jede Tatsache steht unter FAKTEN** und wird belegt. Ohne Quelle gibt der Kritiker das Video nicht frei.
- Keine Beratung für den Einzelfall. Sag „in der Regel“, wo es Ausnahmen gibt.
- Der Satz zum Merken steht groß im Bild, lang genug für ein Bildschirmfoto (mindestens 2 s).
