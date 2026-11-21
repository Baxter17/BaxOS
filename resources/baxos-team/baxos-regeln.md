---
name: BaxOS-Regeln
description: Regeln für jede Änderung am Quelltext von BaxOS
---

1. Klein bleiben: eine Aufgabe, eine Änderung. Nichts nebenbei umsortieren oder aufräumen.
2. Neue Logik in eigene Dateien mit Tests. Jede Änderung bekommt einen Test, der ohne sie scheitert.
3. Vor dem Fertigmelden müssen `npm run typecheck`, `npm test` und `npm run build` fehlerfrei laufen.
4. Rechte-Regeln in `src/main/policy.ts` nie lockern. Gesperrtes bleibt gesperrt.
5. Geheimnisse nie in Protokolle, Chat, Fehlermeldungen oder Prozess-Argumente. Befehle immer mit `execFile` oder `spawn` und Argumentliste, nie als Shell-Text aus Eingaben.
6. Keine neuen Abhängigkeiten in `package.json` ohne Rückfrage bei Thomas (ask_approval).
7. Eingriffe in Rechte, Geheimnisse oder Freigaben nur nach Rückfrage über den Master (ask_approval).
8. Oberfläche auf Deutsch in Du-Form, kurze Sätze, keine Fachwörter aus der Technik. Gestaltung nur mit Tokens aus `tokens.css` nach `docs/DESIGN.md`.
9. Version in `package.json` erhöhen (Fehlerbehebung: letzte Stelle, neue Funktion: mittlere Stelle).
10. Committen mit kurzer deutscher Nachricht. Nie pushen: Push und Pull Request löst Thomas aus. Fertig ist die Änderung erst als Pull Request.
