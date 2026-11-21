# BaxOS

Agentisches Arbeits-OS für Coding, Design, Marketing, Content und Gedächtnis. Electron, TypeScript, React.

## Start

Voraussetzungen: Node 22 oder neuer, Claude Code einmalig angemeldet (`claude login`). BaxOS nutzt diese lokale Anmeldung und hat kein eigenes Login.

```bash
npm install
npm run dev        # App im Entwicklungsmodus
npm test           # Tests für Vault und Verbrauchs-Protokoll
npm run typecheck
npm run dist       # Installer für macOS (dmg) bzw. Windows (nsis), jeweils auf dem Zielsystem bauen
```

## Stand: Phase 1

- Vier Team-Chats (Coding, Design, Marketing, Content), je ein eigener Agent-Prozess mit dem Claude Agent SDK.
- Ausführung mit Sonnet, nur Leserechte (Read, Glob, Grep). Der Chat wird pro Team fortgesetzt und gespeichert.
- Gedächtnis als Markdown-Vault mit `[[Links]]`, Suche, Rückverweisen und Live-Aktualisierung bei Dateiänderungen.
- Verbrauchs-Protokoll pro Lauf, Team und Modell.

Noch nicht enthalten: Fable-Plan, Opus-Verteilung, Haiku-Analyzer, Graph-Ansicht, Referenz-Board, Skills, Vorschläge, Motion-Canvas (Phasen 2 bis 5).

## Daten

Alles liegt lokal unter `~/BaxOS/`:

- `vault/` Markdown-Notizen (`core/`, `shared/`, `teams/<team>/`), direkt in Obsidian nutzbar
- `chats/` Verlauf pro Team
- `usage.jsonl` Verbrauchs-Protokoll
- `settings.json` Modelle pro Rolle

## Aufbau

- `src/main/index.ts` Fenster, IPC, Team-Prozesse
- `src/main/agentWorker.ts` Agent SDK im eigenen Prozess
- `src/main/vault.ts`, `ledger.ts`, `prompts.ts` Gedächtnis, Verbrauch, Team-Prompts
- `src/preload/index.ts` typisierte Brücke zum Fenster
- `src/renderer/src/` Oberfläche, Farben nur aus `tokens.css`
