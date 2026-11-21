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
- Gedächtnis als Markdown-Vault mit `[[Links]]`, Suche, Netz-Ansicht und Live-Aktualisierung. Nach jeder freigegebenen Aufgabe schreibt Haiku eine Sitzungsnotiz.
- Verbindungen (Meta Ads, Lexware Office, Chrome-Erweiterung) als abschaltbare Einträge in `settings.json`. Lesende Werkzeuge laufen direkt, alles andere braucht eine Freigabe im Master.
- Referenz-Board: Karten für Bilder, Links, Texte und Artifacts. Erfassen per Ziehen, Einfügen, Eingabefeld oder „Zum Board“ im Chat. Haiku ordnet Text- und Link-Karten ein, Unsicheres landet unter „Zu prüfen“.
- Artifacts: Agents speichern Ergebnisse mit eigenen Werkzeugen (`artifact_save`, `artifact_update`). Jedes Artifact öffnet einen Tab im Board und ist zugleich eine Karte, jede Änderung ist eine neue Version. HTML wird ohne Skripte angezeigt.
- Board-Werkzeuge für Agents: `board_search`, `board_get`, `board_add`.
- Claude-App als eingebetteter Tab mit eigener Anmeldung. „Ansicht zum Board“ legt ein Bildschirmfoto ab.
- Skills: jedes Team hat eigene Skills unter `vault/skills/<team>/<name>/SKILL.md`. Nach einer freigegebenen Aufgabe legt Haiku bei einem wiederholbaren Vorgehen einen Skill an oder verbessert einen vorhandenen. Jede Änderung ist eine neue Version mit Changelog, ältere Versionen lassen sich zurückholen.
- Workflows: der Ablauf einer freigegebenen Aufgabe lässt sich speichern und in jedem Team mit neuer Eingabe starten. Der Planungsschritt entfällt dabei.
- Vorschläge zwischen Teams: hilft ein Skill oder eine Notiz einem anderen Team, erscheint ein Vorschlag zum Übernehmen oder Ablehnen. Höchstens fünf pro Tag, nach drei Ablehnungen schweigt diese Art Vorschlag für das Team-Paar.
- Lernen aus Videos und Texten: Transkript einfügen oder Datei wählen. Daraus entsteht eine Gedächtnis-Notiz und bei einem beschriebenen Vorgehen ein Skill-Vorschlag. Video- und Audiodateien brauchen das Programm `whisper` auf dem Rechner.
- Motion: Knoten-Canvas aus Referenz, Prompt, Generierung und Ergebnis. „Ausführen“ übergibt das Board an ein Team, das den verbundenen Generierungsdienst nutzt. Jede Generierung braucht deine Freigabe im Master.
- Verbrauchs-Protokoll pro Lauf, Team, Rolle und Modell.

Agents haben weiterhin nur Leserechte auf dem Rechner (Read, Glob, Grep).

Noch nicht enthalten: Schreibrechte der Agents auf Projektordner, Einordnung von Bildern nach Inhalt, Kostenvorschau im Motion-Board vor dem Start.

## Verbindungen einrichten

Alle Verbindungen sind ab Werk aus. In `~/BaxOS/settings.json` unter `connectors` den Eintrag auf `"enabled": true` setzen.

- **Meta Ads:** Zugangstoken als Umgebungsvariable `META_ADS_TOKEN`. Voreingestellt ist Metas eigener MCP-Server.
- **Lexware Office:** API-Token als `LEXWARE_API_TOKEN`. Lexware hat keinen eigenen MCP-Server, voreingestellt ist das inoffizielle Paket `@lazyants/lexware-mcp-server`. Vor dem Aktivieren prüfen oder durch einen anderen Server ersetzen.
- **Chrome-Erweiterung:** Claude-Erweiterung in Chrome installieren und anmelden.
- **Bild- und Videogenerierung:** Adresse und Token des MCP-Servers deines Generierungsdienstes als `MOTION_MCP_URL` und `MOTION_MCP_TOKEN`.

Tokens stehen nie in der Einstellungsdatei, nur der Name der Umgebungsvariable.

## Daten

Alles liegt lokal unter `~/BaxOS/`:

- `vault/` Markdown-Notizen (`core/`, `shared/`, `teams/<team>/`), direkt in Obsidian nutzbar
- `chats/` Verlauf pro Team
- `usage.jsonl` Verbrauchs-Protokoll
- `attention.json` Einträge des Masters
- `board.json` und `assets/` Referenz-Board, Bilder und Artifact-Versionen
- `library.json` Workflows, Vorschläge und Motion-Boards
- `settings.json` Modelle pro Rolle und Verbindungen

## Aufbau

- `src/main/index.ts` Fenster, IPC, Team-Prozesse
- `src/main/agentWorker.ts` Agent SDK im eigenen Prozess
- `src/main/pipeline.ts` Ablauf Plan, Ausführung, Prüfung, Freigabe
- `src/main/attention.ts` Master
- `src/main/board.ts` Referenz-Board und Artifacts
- `src/main/skills.ts`, `library.ts` Skills, Workflows, Vorschläge, Motion
- `src/main/settings.ts` Modelle und Verbindungen
- `src/main/vault.ts`, `ledger.ts`, `prompts.ts` Gedächtnis, Verbrauch, Prompts
- `src/preload/index.ts` typisierte Brücke zum Fenster
- `src/renderer/src/` Oberfläche, Farben nur aus `tokens.css`
