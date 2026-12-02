# Plan: Coding-Engine wie Claude Code, aber in BaxOS

Stand 02.12.2026. Ziel von Thomas: kein VS Code mehr. Das Coding-Team arbeitet direkt im lokalen Projektordner (Beispiel ImmoMVP), kennt die Vorgaben des Projekts, Standard-Skills wie Ponytail sind aktiv, neue Oberflächen entstehen als Entwurf im Canvas, und Freigegebenes landet zuverlässig auf GitHub.

## Entscheidungen von Thomas (02.12.2026)

- **Arbeitsort:** ein Branch je Chat im Projektordner. Folgenachrichten bauen darauf auf, die laufende App sieht Änderungen sofort. Belegt schon ein Chat den Ordner, arbeitet ein weiterer Chat in einer Arbeitskopie.
- **Ausliefern:** nach „Freigeben“ automatisch Push, Pull Request und Zusammenführen, sobald die CI grün ist. Nie erzwungen. Danach Branch und Arbeitskopie aufräumen. ImmoMVP deployt beim Zusammenführen nicht (CI auf main sind nur Tests).
- **Projekt-Hooks:** laufen (Einwilligung je Projekt, für ImmoMVP an, für andere Projekte ab Werk aus).
- **Canvas:** erst Entwürfe verbessern, dann die echte App.

## Befund (Prüfung vom 02.12.2026)

- Der Ausführer startet mit `settingSources: []` (agentWorker.ts) und eigenem Systemprompt. Vom Projekt sieht er weder CLAUDE.md noch `.claude/rules`, `.claude/skills`, `.claude/agents` oder `.claude/commands`. `.claude` steht in `policy.ts` sogar auf der Sperrliste.
- Je Aufgabe eine Arbeitskopie unter `~/BaxOS/worktrees/<projekt>/<id>` mit neuem Branch `baxos/<id>` von `origin/<standard>`. Folgenachrichten beginnen von vorn, parallele PRs berühren dieselben Dateien.
- „Das Team arbeitet noch“: „Ergebnis prüfen“ erscheint, bevor der Konsolidierer auf derselben Spur fertig ist (pipeline.ts approve). Im Modus „Im Projektordner“ belegt eine eingereihte Folgeaufgabe den Ordner und checkt ihren Branch aus.
- „Branch hat neuere Commits“: BaxOS rät, den Branch auf GitHub zu aktualisieren („Update branch“, Konfliktlöser), das legt Commits auf den entfernten Branch; jeder weitere Versuch pusht ohne vorher zu holen. Dazu: schmutziger Ordner lässt den Agenten auf main oder einem alten Branch arbeiten, `commit --amend` nach einem Push.

## Phase 1: zuverlässig ausliefern, Projektwissen laden (umgesetzt in 0.60.0)

**1a Arbeitsort und Ausliefern**
- Branch je Chat im Projektordner (`baxos/<chat>`), Folgeaufgaben des Chats setzen darauf fort, bis zusammengeführt oder verworfen. Der Ordner bleibt belegt, bis der Chat ausgeliefert oder verworfen ist (nicht nur bis die Aufgabe endet). Zweiter Chat: Arbeitskopie.
- Nie auf main oder dem Branch eines anderen Chats arbeiten. Schmutziger Ordner: klare Rückfrage statt still weiter.
- Push nach Namen des Branches, vorher `fetch` von `origin/<branch>` und `origin/<ziel>`: schon enthalten → kein Push; Ziel voraus → lokal zusammenführen (vorher `merge-tree`), Prüfungen erneut, dann Push. Nie rebase, nie force.
- „Freigeben“ startet Push, PR und Zusammenführen nach grüner CI automatisch. Statt „auf GitHub lösen“ ein lokales „Branch aktualisieren“.
- „Ergebnis prüfen“ erst nach dem Konsolidierer (oder Konsolidierer außerhalb der Spur). Sperre nur, solange der Ausführer wirklich läuft.
- `commit --amend` und Branch-Wechsel des Agenten fragen nach.
- Nach dem Zusammenführen Arbeitskopie und lokalen Branch entfernen.

**1b Projektwissen**
- SDK mit `settingSources: ['project']` und Preset `claude_code` plus BaxOS-Regeln als `append`: CLAUDE.md, `.claude/rules` (nach `paths:`), Skills, Agenten und Befehle des Projekts. Werkzeug `Skill` (und Subagenten) für den Ausführer.
- `.claude/` lesbar, `settings*.json` und Hook-Skripte nicht beschreibbar. Projekt-`.mcp.json` nur mit eigener Einwilligung (`strictMcpConfig` sonst), Projekt-Hooks nur mit Einwilligung je Projekt.
- PreToolUse von BaxOS für alle Werkzeuge, damit Projektregeln keine Master-Freigabe umgehen.
- Standard-Skills je Team und Projekt: gelten bei jeder Aufgabe ohne `/name`. Ponytail (`DietrichGebert/ponytail`, MIT) über „Skills importieren“, nur die sechs Skills, ohne die Plugin-Hooks.
- Systemprompt: auf CLAUDE.md des Projekts verweisen statt `DesignTokens.dart` fest einzutragen.
- Kein automatisches Öffnen von VS Code mehr.

**Tests:** ImmoMVP als Vorlage (Kopie mit lokalem bare-Remote). Wettlauf Freigabe/Konsolidierer, „Update branch“ auf GitHub, schmutziger Ordner, Folgenachricht im selben Chat, Lesen von `.claude/rules`, SDK-Probe (init meldet 19 Skills, 7 Agenten, 6 Befehle).

## Phase 2: Canvas-Entwürfe

- „Verbessern“ und Kommentar direkt an einem Element oder Teil, mit Bildausschnitt, an einen Chat deiner Wahl.
- Teile innerhalb eines Layouts verschieben und umsortieren, als Absicht („X vor Y“), nicht als Pixel.
- „Umsetzen in Chat …“ statt immer ein neuer Chat „Umsetzung: …“.
- Token-Suche findet `lib/utils/design_tokens.dart` zuverlässig (Grenze von 6000 Einträgen).

## Phase 3 (offener Wunsch): echte App live im Canvas

- ImmoMVP als Flutter-Web-Vorschau (`flutter run -d web-server`) im Canvas, mit Hot Reload. Anzeigen geht ohne größere Hürden.
- Anklicken einzelner Widgets braucht den Flutter-Inspector im Debug-Modus (`--track-widget-creation`, DevTools-Protokoll): Kommentar am echten Widget wird Aufgabe mit Datei und Zeile. Flutter Web zeichnet auf eine Fläche (CanvasKit), es gibt keine HTML-Elemente zum Anklicken.
- Debug-Builds starten langsam; Firebase-Anmeldung und Emulatoren (`build_emulator.ps1`) müssen in der Vorschau laufen.
