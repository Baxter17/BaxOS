# BaxOS

Agentisches Arbeits-OS für Coding, Design, Marketing, Content und Gedächtnis. Electron, TypeScript, React.

## Installieren ohne npm

Bei jedem Push auf `main` baut GitHub Actions Installer für macOS (`.dmg`) und Windows (`.exe`). Auf GitHub unter Actions den neuesten Lauf „Installer bauen“ öffnen und unten das Paket für dein System herunterladen. Die Installer sind nicht signiert: macOS und Windows warnen beim ersten Start, unter macOS per Rechtsklick → Öffnen starten.

Vorher einmal Claude Code anmelden (`claude login`). BaxOS nutzt diese lokale Anmeldung und hat kein eigenes Login.

## Start für die Entwicklung

Voraussetzung: Node 22 oder neuer.

```bash
npm install
npm run dev        # App im Entwicklungsmodus
npm test
npm run typecheck
npm run dist       # Installer für das eigene System
```

## Stand

- Vier Team-Chats (Coding, Design, Marketing, Content), je ein eigener Agent-Prozess mit dem Claude Agent SDK.
- Ablauf jeder Aufgabe: Fable plant und legt Akzeptanzkriterien fest, Sonnet oder Opus führt aus, Haiku prüft nur Ergebnis plus Kriterien. Höchstens zwei Nachbesserungen.
- Token-Budget je Aufgabe (S, M, L). Bei 80 Prozent ohne bestandene Prüfung pausiert die Aufgabe.
- Master: sammelt Rückfragen, gescheiterte Prüfungen, Budget-Pausen, Fehler und Freigaben für schreibende Aktionen. Meldet sich per Systembenachrichtigung, wenn BaxOS nicht im Vordergrund ist.
- Übersicht als Startbildschirm: was dich braucht, Stand der Teams, Schnellfeld für Aufgaben, zuletzt Entstandenes.
- Befehlspalette (Strg/Cmd+K): Bereiche ansteuern, Aufgaben an Teams schicken, Workflows starten, Notizen und Karten finden.
- Gedächtnis als Markdown-Vault mit `[[Links]]` und Live-Aktualisierung. Die Karte zeichnet das Wissen als Netz oder als Regionen je Team oder Typ, mit Filtern, Legende und einstellbaren Kräften, ausgelegt auf einige tausend Notizen. Dazu eine Listenansicht mit Suche. Nach jeder freigegebenen Aufgabe schreibt Haiku eine Sitzungsnotiz.
- Verbindungen (Meta Ads, Lexware Office, Motion-Dienst, Chrome-Erweiterung) in der App verwaltbar. Lesende Werkzeuge laufen direkt, alles andere braucht eine Freigabe im Master.
- Referenz-Board: Karten für Bilder, Links, Texte und Artifacts. Erfassen per Ziehen, Einfügen, Eingabefeld oder „Zum Board“ im Chat. Haiku ordnet Text- und Link-Karten ein, Unsicheres landet unter „Zu prüfen“.
- Artifacts: Agents speichern Ergebnisse mit eigenen Werkzeugen (`artifact_save`, `artifact_update`). Jedes Artifact öffnet einen Tab im Board und ist zugleich eine Karte, jede Änderung ist eine neue Version. HTML wird ohne Skripte angezeigt.
- Board-Werkzeuge für Agents: `board_search`, `board_get`, `board_add`.
- Claude-App als eingebetteter Tab mit eigener Anmeldung. Chats lassen sich in sechs Farben markieren und erscheinen in einer eigenen Liste; in der Chat-Liste von claude.ai bekommen sie einen farbigen Balken. Aus einem Chat entstehen Referenzen im Board: der ganze Chat als Link, markierter Text als Textkarte oder die Ansicht als Bildschirmfoto.
- Skills: jedes Team hat eigene Skills unter `vault/skills/<team>/<name>/SKILL.md`. Nach einer freigegebenen Aufgabe legt Haiku bei einem wiederholbaren Vorgehen einen Skill an oder verbessert einen vorhandenen. Jede Änderung ist eine neue Version mit Changelog, ältere Versionen lassen sich zurückholen.
- Workflows: der Ablauf einer freigegebenen Aufgabe lässt sich speichern und in jedem Team mit neuer Eingabe starten. Der Planungsschritt entfällt dabei.
- Vorschläge zwischen Teams: hilft ein Skill oder eine Notiz einem anderen Team, erscheint ein Vorschlag zum Übernehmen oder Ablehnen. Höchstens fünf pro Tag, nach drei Ablehnungen schweigt diese Art Vorschlag für das Team-Paar.
- Lernen aus Videos und Texten: Transkript einfügen oder Datei wählen. Daraus entsteht eine Gedächtnis-Notiz und bei einem beschriebenen Vorgehen ein Skill-Vorschlag. Video- und Audiodateien brauchen das Programm `whisper` auf dem Rechner.
- Motion: Knoten-Canvas aus Referenz, Prompt, Generierung und Ergebnis. „Ausführen“ übergibt das Board an ein Team, das den verbundenen Generierungsdienst nutzt. Jede Generierung braucht deine Freigabe im Master.
- Verbrauchs-Protokoll pro Lauf, Team, Rolle und Modell.

Agents haben weiterhin nur Leserechte auf dem Rechner (Read, Glob, Grep).

Noch nicht enthalten: Schreibrechte der Agents auf Projektordner, Einordnung von Bildern nach Inhalt, Kostenvorschau im Motion-Board vor dem Start.

## Verbindungen einrichten

Alles läuft in der App unter „Verbindungen“: Verbindung anschalten, Zugangsdaten eintragen, Teams wählen. Zugangsdaten werden mit dem Schlüsselbund des Systems verschlüsselt (`secrets.json`) und nie wieder angezeigt. Alle Verbindungen sind ab Werk aus.

- **Meta Ads:** Zugangstoken eintragen. Voreingestellt ist Metas eigener MCP-Server.
- **Lexware Office:** API-Schlüssel eintragen. Lexware hat keinen eigenen MCP-Server, voreingestellt ist das inoffizielle Paket `@lazyants/lexware-mcp-server`. Vor dem Aktivieren prüfen oder in `settings.json` durch einen anderen Server ersetzen.
- **Bild- und Videogenerierung (Motion):** Adresse und Token des MCP-Servers deines Dienstes, zum Beispiel Higgsfield.
- **Chrome-Erweiterung:** Claude-Erweiterung in Chrome installieren und anmelden.

## Bilder

Der Bereich „Bilder“ erzeugt bis zu vier Bilder pro Auftrag, wahlweise mit Referenzbildern aus dem Board. Ergebnisse landen als Karten im Referenz-Board. Teams können über das Werkzeug `image_generate` selbst Bilder erzeugen (abschaltbar), es gilt ein Tageslimit.

- **ChatGPT-Abo:** läuft über die offizielle Codex-CLI von OpenAI. Codex installieren und einmal `codex login` mit dem ChatGPT-Konto ausführen. Keine Kosten pro Bild, es gilt das Bildkontingent des Abos.
- **OpenAI-API:** eigener API-Schlüssel, Abrechnung pro Bild. Das Modell steht in `settings.json` unter `images.openaiModel`.

## Gestaltung

Richtung: ein Leitstand bei Nacht. Dunkles Grau ist der Raum, Pink (#FF4696) die eine Signallampe. Der Akzent steht nur für die Hauptaktion, den Fokus, eingeschaltete Schalter und offene Punkte im Master. Auswahl ist eine Flächenstufe mit Haarlinie, Status eine kleine Lampe vor ruhigem Text. Abstände liegen auf einem 4-Pixel-Raster, Bedienelemente sind 32 Pixel hoch, Symbole kommen aus einem Satz (Lucide, 16 Pixel, Strich 1,5). Alle Werte stehen in `src/renderer/src/tokens.css`, die Regeln in `docs/DESIGN.md`.

Jeder Bereich ist über die Menüleiste und per Tastenkürzel erreichbar (Strg/Cmd+0 bis 9, Seitenleiste mit Strg/Cmd+B, Einstellungen mit Strg/Cmd+Komma).

Der Gestaltungsdurchgang folgt den Regeln von [unslop](https://github.com/heydamir/unslop) von Damir Sokolovsky (CC BY 4.0) und dem [Apple Design Skill](https://github.com/dickwu/apple-design-skill).

## Daten

Alles liegt lokal unter `~/BaxOS/`:

- `vault/` Markdown-Notizen (`core/`, `shared/`, `teams/<team>/`), direkt in Obsidian nutzbar
- `chats/` Verlauf pro Team
- `usage.jsonl` Verbrauchs-Protokoll
- `attention.json` Einträge des Masters
- `board.json` und `assets/` Referenz-Board, Bilder und Artifact-Versionen
- `library.json` Workflows, Vorschläge und Motion-Boards
- `images.json` Verlauf der Bildaufträge
- `secrets.json` verschlüsselte Zugangsdaten
- `settings.json` Modelle pro Rolle und Verbindungen

## Aufbau

- `src/main/index.ts` Fenster, IPC, Team-Prozesse
- `src/main/agentWorker.ts` Agent SDK im eigenen Prozess
- `src/main/pipeline.ts` Ablauf Plan, Ausführung, Prüfung, Freigabe
- `src/main/attention.ts` Master
- `src/main/board.ts` Referenz-Board und Artifacts
- `src/main/skills.ts`, `library.ts` Skills, Workflows, Vorschläge, Motion
- `src/main/images.ts`, `secrets.ts` Bildgenerierung und Zugangsdaten
- `src/main/settings.ts` Modelle und Verbindungen
- `src/main/vault.ts`, `ledger.ts`, `prompts.ts` Gedächtnis, Verbrauch, Prompts
- `src/preload/index.ts` typisierte Brücke zum Fenster
- `src/renderer/src/` Oberfläche, Farben nur aus `tokens.css`
