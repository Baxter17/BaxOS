# Plan: Aufnahme-Modus (eigene Videos schneiden)

Stand 22.12.2026. Status: Entwurf, noch nichts gebaut. Anlass: Reel von jens.heitmann (HyperFrames und reanimate).

**Ziel:** Thomas lädt ein Handyvideo hoch, in dem er spricht. BaxOS schneidet Pausen und Versprecher heraus, setzt Untertitel aus seiner Stimme und legt ein fertiges Reel in die Medien. Der Originalton bleibt.

**Nicht in dieser Runde:** App-Einblendungen, Person freistellen, Timeline mit direktem Schnitt (siehe „Danach“).

---

## So benutzt es Thomas

1. Im Video-Editor den neuen Reiter **Aufnahme** öffnen und ein Video aus dem Board wählen oder hineinziehen.
2. BaxOS erkennt die Sprache und zeigt den Text. Pausen sind markiert, mögliche Versprecher vorgeschlagen.
3. Thomas klickt Wörter oder Sätze an, die raus sollen, oder holt Gestrichenes zurück. **Text streichen heißt Video schneiden.**
4. Falsch erkannte Wörter korrigiert er direkt im Text. Das ändert nur den Untertitel, nicht den Schnitt.
5. Vorschau ansehen, Musik und Outro wählen, rendern.

Die Originaldatei wird nie verändert. Versprecher sind nur Vorschläge, sie fallen erst nach einem Klick weg. Pausen kürzt BaxOS von selbst, jede lässt sich zurückholen.

---

## Was heute im Weg steht

| Stelle | Heute | Folge |
|---|---|---|
| `clipAuszug` und `mixArgs` (`src/main/video.ts`) | Clips werden in Einzelbilder zerlegt, gemischt werden nur Erzähler, Musik und Geräusche | Originalton fehlt |
| `whisperArgs` (`src/main/voice.ts`) | Ausgabe als reiner Text | Keine Zeiten je Wort |
| `buildZeitplan` (`src/shared/video.ts`) | Verschiebt Szenen (Vorlauf, Mindestlänge, Schnitt auf den Musiktakt) | Lippen und Ton liefen auseinander |
| `MAX_SPRECHER_GESAMT` | 1100 Zeichen, etwa 60 s | Zu kurz für längere Aufnahmen |

Wiederverwenden lassen sich: `chunkWords` (Untertitel-Stücke), der Vollbild-Clip in `scenes.js` (hält nur wenige Bilder im Speicher), `mixArgs` (Musik unter der Stimme), das Outro, die Safe-Zone und der Kritiker.

---

## Technischer Weg

### 1. Aufnahme vorbereiten: `src/main/aufnahme.ts` (neu)
- Handyvideos auf feste 30 Bilder je Sekunde bringen, Drehung beachten, HDR vom iPhone in normale Farben umrechnen.
- Stimme als eigene Spur auf feste Lautheit bringen, damit die Musik passend darunter liegt.
- Grenze zum Start: 5 Minuten Rohmaterial, 90 s fertiges Video.

### 2. Wörter mit Zeiten: `src/main/voice.ts` erweitern
- **Zuerst lokales Whisper** mit Wortzeiten (JSON-Ausgabe). Der Ton bleibt auf dem Rechner.
- **Sonst ElevenLabs Scribe.** Der Schlüssel ist in BaxOS schon vorgesehen. Vor dem ersten Mal ein Hinweis, dass der Ton zu ElevenLabs geht.
- **Nicht über OpenAI:** Laut deren Anleitung gibt es Wortzeiten nur mit `whisper-1`, und das wird am 26.02.2027 abgeschaltet.
- Das Diktat bleibt unverändert. Ergebnis im Zwischenspeicher, damit dieselbe Aufnahme nur einmal erkannt wird.

### 3. Schnittliste: `src/shared/aufnahme.ts` (neu, reine Logik)
- Eingabe: Wörter mit Zeiten, stille Stellen (ffmpeg `silencedetect`), gestrichene Wörter. Ausgabe: Abschnitte, die bleiben.
- Startwerte: Pausen ab 0,45 s kürzen, 0,12 s Luft vor und nach dem Wort. Die Schwelle für „still“ richtet sich nach dem Grundrauschen der Aufnahme.
- Versprecher-Vorschläge: Fülllaute („äh“, „ähm“), doppelte Wörter, abgebrochene und neu begonnene Sätze.
- Jede Schnittgrenze liegt auf einem Bild und nie in einem Wort. 10 ms Blende am Ton gegen Knacken.

### 4. Schneiden und Rendern
- Bild und Ton in **einem** ffmpeg-Lauf schneiden, damit sie synchron bleiben. Danach die Wortzeiten auf das geschnittene Video umrechnen.
- Neuer Szenentyp `aufnahme` im Drehbuch: Vollbild, Stimme aus der Aufnahme, Untertitel aus den Wortzeiten.
- **Eigener Zeitplan ohne Verschieben:** kein Vorlauf, keine Mindestlänge, kein Einrasten auf den Takt.
- Leichter Zoom im Wechsel (100 % und etwa 108 %) an den Schnitten, damit Sprünge gewollt aussehen. Abschaltbar.

### 5. Oberfläche: `src/renderer/src/Aufnahme.tsx` (neu)
- Links Vorschau, rechts Text mit gestrichenen Stellen, unten Länge vorher und nachher.
- Die Vorschau überspringt gestrichene Stellen im Original, ohne Render.
- Farben nur aus `tokens.css`, dazu `docs/DESIGN.md`.

---

## Reihenfolge und Abnahme

| Paket | Inhalt | Fertig, wenn |
|---|---|---|
| **A. Machbarkeit** | Drei echte Handyvideos von Thomas durch Punkt 1 bis 3, noch ohne Oberfläche | Kein Wort angeschnitten, Wortzeiten im Mittel höchstens 0,1 s daneben, Farben stimmen |
| **B. Schnitt und Ton** | Schnittliste, Szenentyp `aufnahme`, Zeitplan, Render | Bild und Ton am Ende höchstens 40 ms auseinander, bestehende Videotests grün |
| **C. Oberfläche** | Reiter Aufnahme mit Text, Vorschau, Render | Vom Hochladen bis zum MP4 ohne Agent, Streichen und Zurückholen klappt |
| **D. Feinschliff** | Versprecher-Vorschläge, Zoom, Skill-Text für das Content-Team | Kritiker meldet keinen Safe-Zone-Verstoß |

Nach Paket A entscheidet Thomas, ob es weitergeht. Trifft die Erkennung sein Deutsch nicht gut genug, wird zuerst der Weg zur Spracherkennung gewechselt.

**Tests:** `tests/aufnahme.test.ts` (Schnittliste, Umrechnung der Wortzeiten, leere Aufnahme, nur Stille, alles gestrichen), Ergänzungen in `voice.test.ts` und `video.test.ts`. Dazu ein echter ffmpeg-Lauf mit Testvideo.

---

## Schon geprüft

Pausenschnitt an einem 17,5 s langen Testvideo mit zwei eingefügten Pausen (1,5 s und 2 s, leises Rauschen): beide gefunden, Ergebnis 14,5 s, Bild und Ton am Ende 6 ms auseinander.

**Noch nicht geprüft:** echter Raumklang, deutsche Spracherkennung mit Wortzeiten, iPhone-HDR, Lauf unter Windows. Das klärt Paket A.

## Risiken

- **Laute Umgebung:** Stille wird nicht erkannt. Dann zählen die Lücken zwischen den Wörtern.
- **Whisper-Wortzeiten sind ungenau:** Grenzen zusätzlich an der Lautstärke ausrichten, sonst Scribe nutzen.
- **Whisper lässt „äh“ oft weg:** Der Fülllaut steht dann nicht im Text. Lange Lücken mit Ton werden als „unklar“ markiert.
- **Rechenzeit:** Whisper ohne Grafikkarte ist langsam. Fortschritt anzeigen, Abbrechen möglich.

## Danach

1. **App-Einblendungen:** Beim passenden Satz erscheint der ImmoMVP-Screen über oder hinter der Person. Dafür muss die Person freigestellt werden, das Werkzeug dafür wird gesondert geprüft.
2. **Timeline mit direktem Schnitt:** Kürzen, Teilen, Verschieben. Baut auf der Schnittliste aus Paket B auf.
3. **Schnittregeln lernen:** Wiederholte Korrekturen werden als Merksatz vorgeschlagen und gelten erst nach Freigabe.

## Was Thomas dafür liefert

Drei kurze Handyvideos (je 30 bis 60 s, gesprochen, mit normalen Pausen und Versprechern): eins in ruhigem Raum, eins mit Nebengeräuschen, eins so, wie er es wirklich posten würde.
