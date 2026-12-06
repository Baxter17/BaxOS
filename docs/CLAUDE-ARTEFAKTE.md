# Claude-Artifacts spielbar importieren

Stand: v0.64.0. Code: `src/main/playable.ts`, Anbindung in `src/main/index.ts` (`claude:artifactSave`), Anzeige in `src/renderer/src/canvas/PlayFrame.tsx`.

## Wie die Claude-App Artifacts ausliefert

Was wir sicher wissen (aus dem Code von BaxOS und aus öffentlichen Fehlerberichten zu claude.ai):

- Jedes Artifact läuft in einem eigenen Rahmen unter `*.claudeusercontent.com`, also mit fremder Herkunft.
- claude.ai und der Rahmen sprechen per `postMessage`. Der Rahmen lädt zuerst eine Laufzeit und meldet sich. Danach schickt claude.ai den Code des Artifacts als Nachricht.
- Der Quelltext liegt deshalb nicht als Datei unter einer Adresse. Ein erneuter Abruf der Rahmen-Adresse liefert nur die leere Laufzeit.
- Claude Design zeigt jedes Artboard in einem eigenen Unterrahmen.

Was wir nicht prüfen konnten: Die genaue Form der Nachrichten, wie die Laufzeit React kompiliert und wie sie Bibliotheken lädt. claude.ai war in der Testumgebung nicht erreichbar. Die Erfassung setzt deshalb auf nichts davon. Sie liest den laufenden Rahmen und spielt die aufgenommenen Nachrichten nach.

## Ablauf

1. **Aufnahme.** Ein kleines Preload im Claude-Tab läuft nur in Artifact-Rahmen. Es merkt sich Nachrichten vom Elternfenster und erzeugte Blobs. Nachrichten mit Feldern wie `token`, `authorization`, `cookie`, `api_key`, `secret` oder `password` werden nie übernommen.
2. **Erfassung im Rahmen** (`CAPTURE_JS`). Das laufende DOM mit allen Skripten wird gelesen. Dazu kommen Stylesheets (auch solche, die nur im CSSOM stehen), Bilder, Schriften, Import-Map und Unterrahmen. Blob-Inhalte und Dateien der eigenen Herkunft liest das Skript direkt.
3. **Einbettung** (`capturePlayable`). Alles Fremde wird über die Sitzung des Claude-Tabs geholt und als `data:` eingesetzt:
   - Klassische Skripte werden `src="data:…"`. `defer` und `async` bleiben dabei erhalten.
   - Module werden auf feste Adressen umgeschrieben. Eine Import-Map zeigt dann auf `data:`, auch bei Kreisen und `import()`.
   - CSS samt `@import`, Schriften und Hintergrundbildern.
   - Unterrahmen werden einzeln live erfasst und als `srcdoc` eingesetzt (Claude Design).
   - Am Anfang steht ein kleines Skript. Es meldet Fehler, hält Links im Rahmen und spielt die Nachrichten der Laufzeit nach.
4. **Ablage.** `~/BaxOS/spielbar/<sha256>.html` wird einmal geschrieben und nie geändert. Alte Fassungen bleiben so spielbar.
5. **Anzeige.** `bax-canvas://play/<id>` mit `sandbox="allow-scripts"`, ohne `allow-same-origin`, `allow-popups` oder `allow-top-navigation`.

Obergrenze: 15 MB je Paket, 8 MB je Datei. Darüber gibt es ein Standbild mit Hinweis.

## Je Art: spielbar?

| Art | Wie sie läuft | Spielbar? | Test |
| --- | --- | --- | --- |
| HTML-Artifact | DOM mit Inline- und externen Skripten | Ja. Anfangszustand ist der Stand beim Import. | `spielbar-browser.test.ts` (HTML) |
| React/JSX (gebaut, ES-Module mit Chunks) | Module werden neu ausgeführt, React baut den Inhalt neu auf | Ja. „Neu starten“ beginnt am echten Anfang. | React-Fixture (rolldown-Bundle) |
| Code per `postMessage` (Claude-Laufzeit) | Laufzeit-Skripte plus nachgespielte Nachricht | Ja, wenn die Aufnahme die Nachricht hatte. Sonst bleibt der Inhalt sichtbar, reagiert aber nicht. | Laufzeit-Fixture |
| Claude Design (Artboards in Unterrahmen) | Jedes Artboard ein eigenes Paket, das Board zeigt eine Übersicht | Ja, je Artboard | Design-Fixture |
| Ohne Skripte | – | Nein. Es wird ein Standbild, weil es nichts zu klicken gibt. | Unit-Test und BaxOS-Lauf |

## Grenzen

- **Kein Netz im Rahmen.** Artifacts, die zur Laufzeit Daten holen (`fetch`, `window.claude.complete`, Karten-Kacheln), zeigen dort Fehler oder leere Stellen.
- **Kein `history.pushState`.** Der Rahmen hat eine leere Herkunft, das gibt Chromium nicht frei. Router mit Browser-Verlauf brechen ab. Zustands-Navigation (`useState`, Klassen umschalten, Hash) geht.
- **Module über Adresse.** Code, der `import.meta.url` für relative Dateien nutzt, findet diese Dateien nicht.
- **Vanilla-Skripte, die beim Start Elemente anhängen,** können sie doppelt anhängen. Grund: Das DOM ist der Stand beim Import.
- **Wegnavigieren** (`location.href = …`) verhindert der Hauptprozess (`will-frame-navigate`). Es geht keine Anfrage raus. Der Rahmen zeigt danach eine leere Seite, „Neu starten“ holt den Prototyp zurück.

## Für Agents

Jede Fassung behält HTML und CSS als lesbare Momentaufnahme. `canvas_get` nennt zusätzlich die Art und die erkannten Bildschirme (Geschwister mit `screen`, `page`, `view` oder `step` im Namen). Schreibt ein Team mit `canvas_set` neues HTML, wird das Element zum Standbild. Die spielbare Fassung bleibt im Verlauf.
