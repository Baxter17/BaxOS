---
name: BaxOS-Architektur
description: Aufbau von BaxOS auf einer Seite: Prozesse, Pipeline, Datenablage, wo was liegt
---

## Prozesse
1. Main-Prozess (`src/main/index.ts`): Fenster, IPC, Einstellungen, Master, Verdrahtung der Pipeline. Nur hier liegen Zugangsdaten (`secrets.ts`).
2. Agent-Prozess je Team (`src/main/agentWorker.ts`, Electron-utilityProcess): ruft das Claude Agent SDK auf. Bekommt keine Zugangsdaten. Jeder Werkzeugaufruf geht durch `src/main/policy.ts`.
3. Preload (`src/preload/index.ts`): einzige Brücke zum Fenster, stellt `window.bax` bereit (Typ `BaxApi` in `src/shared/types.ts`).
4. Renderer (`src/renderer/src/*.tsx`, React 19): Oberfläche, Gestaltung nur mit Tokens aus `tokens.css` nach `docs/DESIGN.md`.

## Pipeline einer Aufgabe (`src/main/pipeline.ts`)
Plan (Fable, `prompts.ts`) → Ausführung (Sonnet oder Opus mit Werkzeugen) → Prüfung (Haiku gegen die Kriterien) und Kritik (`critic.ts`, Staffelung S/M/L) → Freigabe. Höchstens zwei Nachbesserungen, dann Master. Budget in US-Dollar je Stufe. Konsolidierer schreibt Sitzungsnotiz und pflegt Skills.

## Datenablage unter `~/BaxOS/`
- `settings.json` Einstellungen, Projekte, Verbindungen; `secrets.json` verschlüsselte Zugangsdaten
- `tasks.json` Aufgaben und Warteschlange (`tasks.ts`); `attention.json` Master-Einträge (`attention.ts`)
- `chats/<team>.json` Verläufe; `usage.jsonl` Verbrauch (`ledger.ts`)
- `vault/` Gedächtnis als Markdown (`vault.ts`), `vault/skills/<team>/<name>/SKILL.md` Skills (`skills.ts`)
- `board/` Referenz-Board und Artifacts (`board.ts`); `projects/` Klone, `worktrees/` Arbeitskopien je Aufgabe (`projects.ts`)

## Wo was liegt
- Rechte der Agents: `policy.ts` (Tests in `tests/policy.test.ts`)
- Projekte, Git, Push, Pull Request: `projects.ts`
- Prompts: `prompts.ts`; Kritiker: `critic.ts`; dieses Team: `baxosTeam.ts`
- Tests: `tests/*.test.ts` mit vitest; Pipeline mit Schein-Modell in `tests/pipeline.test.ts`
- Installer: `.github/workflows/build.yml` baut bei jedem Push auf `main` für macOS und Windows
