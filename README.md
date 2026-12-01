# BaxOS

Agentisches Arbeits-OS für Coding, Design, Marketing, Content und Gedächtnis. Electron, TypeScript, React.

## Installieren ohne npm

Bei jedem Push auf `main` baut GitHub Actions Installer für macOS (`.dmg`) und Windows (`.exe`). Auf GitHub unter Actions den neuesten Lauf „Installer bauen“ öffnen und unten das Paket für dein System herunterladen. Die Installer sind nicht signiert: macOS und Windows warnen beim ersten Start, unter macOS per Rechtsklick → Öffnen starten.

## Erster Start

BaxOS nutzt die Anmeldung von Claude Code auf deinem Rechner und hat kein eigenes Login. Beim ersten Start führt die Übersicht durch drei Schritte: Claude anmelden, Projekt verbinden, erste Aufgabe geben. Unter Verbindungen, Karte „Claude“, startet „Bei Claude anmelden“ die offizielle Anmeldung des mitgelieferten Claude Code: dein Browser öffnet sich, du meldest dich an, BaxOS prüft danach von selbst. Ein Terminal ist dafür nicht nötig, als Ausweg steht der Befehl `claude auth login` zum Kopieren daneben. Der Selbsttest prüft ohne Modellaufruf, ob Claude angemeldet ist und ob Git, Codex, Whisper und VS Code gefunden werden. Aus dem Finder gestartet übernimmt BaxOS den Suchpfad deiner Anmelde-Shell, damit diese Programme auffindbar sind.

## Start für die Entwicklung

Voraussetzung: Node 22 oder neuer.

```bash
npm install
npm run dev        # App im Entwicklungsmodus
npm test
npm run typecheck
npm run dist       # Installer für das eigene System
npm run release:lokal  # Windows: Typecheck, Tests, Build, Update-Paket + Installer in dist/, mit Prüfung (kein Upload, nennt den gh-Befehl fürs Release)
```

## Stand

- Sechs Team-Chats (Coding, Design, Marketing, Content, Assistenz und BaxOS), je ein eigener Agent-Prozess mit dem Claude Agent SDK. Das Team BaxOS arbeitet am Quelltext von BaxOS selbst, in einer eigenen Arbeitskopie. Assistenz übernimmt Termine, Planung, Organisation und Recherche in normaler Sprache und kennt heutiges Datum, Wochentag und Zeitzone.
- Ablauf jeder Aufgabe in vier Schritten: Plan (legt fest, was geprüft wird), Ausführung, Prüfung und Kritik, Freigabe. Ab Stufe M sieht ein Kritiker das Ergebnis aus einem eigenen Blickwinkel an, bei großen Aufgaben zwei bis drei; ein wichtiger Befund löst eine Nachbesserung aus. Höchstens zwei Nachbesserungen. Schritt 4 heißt „Prüfung bestanden“, bis du selbst freigibst. Welches Modell welche Rolle übernimmt (Plan, Ausführung, schwere Ausführung, Prüfung, Kritik), stellst du unter Verbindungen, „Rollen und Modelle“, ein.
- Budget je Aufgabe in Kosten (Stufe S 0,50 $, M 2 $, L 6 $, geschätzt vom SDK inklusive Cache). Bei 80 Prozent ohne bestandene Prüfung pausiert die Aufgabe; das Aufgabenpanel zeigt den Anteil am Budget, Betrag und Token unter „Details“.
- Mehrere Chats je Team: „Neuer Chat“ oben rechts (Strg/⌘+N, Menü, Befehlspalette) mit Team oder „Master entscheidet“. Der Master wählt das Team erst ohne Modell (Schwerpunkt, Skills und Chat-Titel, `src/main/router.ts`), im Zweifel mit genau einem Aufruf des kleinen Modells, sonst fragt er dich „Welches Team soll das machen?“. Die erste Zeile im Chat sagt, wer verteilt hat und warum, mit „Anderes Team“. Titel entstehen aus der ersten Nachricht, Chats lassen sich umbenennen und archivieren. Ein Team arbeitet an einer Aufgabe zur Zeit, Aufgaben aus mehreren Chats reihen sich ein. Daneben in der Kopfleiste: was den Master braucht und offene Vorschläge.
- Warteschlange: schreibst du einem Team, das gerade arbeitet, wird die Nachricht sichtbar eingereiht und startet danach von selbst. Über dem Eingabefeld steht, was wartet, mit „Entfernen“.
- Aufgaben überstehen einen Neustart: sie liegen in `tasks.json`. Was beim Beenden lief, steht im Master als „Durch Neustart beendet“ mit „Aufgabe neu starten“; Arbeitskopien mit ungepushten Änderungen bleiben mit Push und Pull Request erreichbar. Wartet eine Aufgabe auf dich, heißt sie „pausiert, wartet auf dich“ und geht nicht verloren.
- Befehle wie Tests, Analyse oder Installation lassen sich je Projekt „Für dieses Projekt immer erlauben“. Unter Verbindungen beim Projekt stehen sie mit „Entziehen“.
- Diktat: Mikrofon im Chat und im Schnellfeld der Übersicht (Strg/⌘+Umschalt+M). Der Text landet an der Cursor-Stelle und wird nie von selbst gesendet. Erkannt wird mit Whisper auf diesem Rechner oder über OpenAI (Modell einstellbar, Standard `gpt-transcribe`); die Aufnahme wird gleich danach gelöscht. Das Mikrofon darf nur die eigene Oberfläche benutzen, nie der Claude-Tab.
- Master: sammelt Rückfragen, gescheiterte Prüfungen, Budget-Pausen, Fehler und Freigaben für schreibende Aktionen. Meldet sich per Systembenachrichtigung, wenn BaxOS nicht im Vordergrund ist.
- Übersicht als Startbildschirm: was dich braucht, Stand der Teams, Schnellfeld für Aufgaben, zuletzt Entstandenes.
- Befehlspalette (Strg/Cmd+K): Bereiche ansteuern, Aufgaben an Teams schicken, Workflows starten, Notizen und Karten finden.
- Gedächtnis als Markdown-Vault mit `[[Links]]` und Live-Aktualisierung. Die Karte zeichnet das Wissen als Netz oder als Regionen je Team oder Typ, mit Filtern, Legende und einstellbaren Kräften, ausgelegt auf einige tausend Notizen. Dazu eine Listenansicht mit Suche. Nach jeder freigegebenen Aufgabe schreibt Haiku eine Sitzungsnotiz.
- Verbindungen (Meta Ads, Lexware Office, Motion-Dienst, Chrome-Erweiterung) in der App verwaltbar. Lesende Werkzeuge laufen direkt, alles andere braucht eine Freigabe im Master.
- Referenz-Board: Karten für Bilder, Links, Texte und Artifacts. Erfassen per Ziehen, Einfügen, Eingabefeld oder „Zum Board“ im Chat. Haiku ordnet Text- und Link-Karten ein, Unsicheres landet unter „Zu prüfen“.
- Artifacts: Agents speichern Ergebnisse mit eigenen Werkzeugen (`artifact_save`, `artifact_update`). Jedes Artifact öffnet einen Tab im Board und ist zugleich eine Karte, jede Änderung ist eine neue Version. HTML wird ohne Skripte angezeigt.
- Board-Werkzeuge für Agents: `board_search`, `board_get`, `board_add`.
- Claude-App als eingebetteter Tab mit eigener Anmeldung. Chats lassen sich in sechs Farben markieren und erscheinen in einer eigenen Liste; in der Chat-Liste von claude.ai bekommen sie einen farbigen Balken. Aus einem Chat entstehen Referenzen im Board: der ganze Chat als Link, markierter Text als Textkarte oder die Ansicht als Bildschirmfoto.
- Skills: jedes Team hat eigene Skills unter `vault/skills/<team>/<name>/SKILL.md`. Nach einer freigegebenen Aufgabe schlägt die Prüfung bei einem wiederholbaren Vorgehen einen neuen Skill oder eine Verbesserung vor; du übernimmst oder lehnst ab unter „Skills und Lernen“. Automatisch übernommen wird nur, was aus einer von dir freigegebenen Aufgabe ohne Webinhalte stammt. BaxOS zählt je Version, wie oft Aufgaben mit dem Skill die Prüfung bestehen, und bietet bei einer schlechteren neuen Version „Vorherige Version zurückholen“ an.
- Skills importieren (unter „Skills und Lernen“): aus einer ZIP-Datei, einer einzelnen SKILL.md oder einem GitHub-Repo (`owner/repo`, Adresse, auch `…/tree/<branch>/<ordner>`; private Repos mit dem GitHub-Token unter Verbindungen). Jede SKILL.md in der Quelle wird ein Skill, die Dateien in ihrem Ordner kommen mit. Vorher zeigt BaxOS alles, was hereinkäme, nach Ordnern gruppiert mit Filter: Name, Beschreibung, Dateien, Größe, Skripte und Hinweise. Du wählst je Skill an oder ab und ordnest ein Team zu; zwei gleichnamige Skills im selben Team lässt BaxOS nicht zu. Gibt es den Skill im Team schon, wird er eine neue Version, die alte bleibt abrufbar. Versteckte Dateien, Zugangsdaten, Verknüpfungen und Dateien über 25 MB bleiben draußen; Befehle, Hooks und MCP-Server aus Plugins übernimmt BaxOS nicht. Grenzen: Archiv 100 MB, Auswahl 200 MB. Zusatzdateien eines Skills sind kein Gedächtnis, im Vault zählt nur die SKILL.md (`src/main/skillImport.ts`).
- Videos im Team-Ablauf: Bittest du das Marketing-Team um ein Video, schreibt es nach dem mitgelieferten Skill „Video-Brief“ das Drehbuch für ein Motion-Design-Reel (Typo, Formen, Partikel, Rhythmus; die App höchstens als kurzer Moment). Vorher sieht es die Vergleichs-Bibliothek an und übernimmt Schnittrhythmus, Hook-Muster und Techniken. Stil vor Brandbook: fest bleiben nur Logo, Schrift, Akzentblau, freigegebene Sätze und die Endcard; Farbflächen, harte Schnitte und Überschwingen sind in Reels frei. Ton ist Pflicht: Content holt Musik mit `musik_holen` von Openverse ins Remotion-Projekt. Eine ältere, unveränderte Fassung des Skills hebt BaxOS beim Start auf die neue; Geändertes bleibt. Den Brief legt es als Artifact ab und gibt ihn mit `auftrag_an_team` an das Content-Team, das ihn mit Remotion baut. Markenregeln für Videos (Farben, Claims, Demo-Daten, echte Funktionen) liegen als `marke-immomvp.md` neben dem Skill (Auszug aus dem ImmoMVP-Brandbook; bei Abweichung gilt das Design-System).
- Kritiker (`video_bewerten`): Nach jedem Remotion-Render (`remotion_rendern` legt die Karte selbst ins Board) lässt Content das Video bewerten. Der Kritiker läuft in einem eigenen Lauf mit frischem Blick (wie der Art Director), sieht das Video als Kontaktbögen (Hook dicht, Rest alle 0,5 s), den Brief und die Vergleichs-Bibliothek: Video-Karten im Board mit dem Schlagwort „benchmark“ (starke Reels, die du selbst auswählst; Link-Karten erst im Board laden). Dazu misst BaxOS mit ffmpeg harte Schnitte, Stillstand und Ton. Er vergibt Noten für Hook, Energie, Bildideen, Botschaft, Lesbarkeit, Bildqualität und Marke (Energie und Bildideen gemessen an der Bibliothek), nennt bis zu fünf konkrete Änderungen und schlägt Suchbegriffe und Konten für die Bibliothek vor. Kein Ton, deutlich langsamerer Schnitt als die Bibliothek oder mehr als 2 s Stillstand heißen immer „nachbessern“. Die volle Bewertung steht an der Video-Karte, die Kurzfassung auch im Chat des Auftraggebers. Content bessert in derselben Arbeitskopie nach, höchstens zwei Bewertungen je Aufgabe. Eine Bildidee, die sich länger als 2 Sekunden zieht, wertet er als Mangel bei Energie. Die Kurzfassung steht im Chat (`src/shared/videoBewertung.ts`).
- Story-Reels (0.49): Standard sind 15 Sekunden mit Hook, Problem, Wende und Lösung; eine Bildidee steht höchstens 2 Sekunden, 15 Sekunden tragen genau eine Botschaft. Der Skill „Video-Brief“ beschreibt das Rezept (Geschichte, Kino-Handwerk, Ton, Marke fest), den Baukasten (Content baut neue Reels als Komposition im vorhandenen Remotion-Projekt mit den Bausteinen in `src/bausteine`) und Figuren aus 3D-Clips. Ein Film über 60 Sekunden entsteht nur auf ausdrücklichen Wunsch.
- Lange Renders (`remotion_rendern`, `src/main/remotionRender.ts`): Der Main-Prozess rendert eine Komposition im Remotion-Projekt des Arbeitsordners, ohne die 10-Minuten-Grenze eines Bash-Befehls (Frist 3 Stunden), zeigt den Fortschritt im Chat und legt die MP4 selbst als Video-Karte ins Board. Freigabe wie `npx remotion render` im Bash (einmal, für die Aufgabe oder „Immer erlauben“ je Projekt); der Projektcode bekommt keine Zugangsdaten. Endet der Lauf oder stürzt der Agent ab, beendet BaxOS den ganzen Prozessbaum. Jede Fassung bekommt eine eigene Datei unter `out/`.
- Figuren-Clips: Rendert das 3D-Team eine Szene mit `film_transparent`, liefert `blender_render` ein WebM mit durchsichtigem Hintergrund (VP9 mit Alpha, sonst MP4 mit Hinweis). Content holt Video-Karten mit `clip_holen` in den public-Ordner des Remotion-Projekts (`src/main/clipHolen.ts`) und legt sie mit `<OffthreadVideo transparent>` über das Motion-Design.
- Verbessern lassen: Gefällt dir eine Fassung nicht, schreibst du in der Video-Karte im Board unter „Verbessern“, was besser werden soll. BaxOS öffnet beim Team des Videos einen Chat „Verbessern: …“. Der Kritiker macht aus deinen Wünschen konkrete Änderungen (zählt nicht als Runde), das Team setzt sie um und rendert neu, und der Kritiker prüft die neue Fassung je Wunsch; offen gebliebene Wünsche heißen „nachbessern“. Die Video-Karte merkt sich dafür Team, Remotion-Projekt, Arbeits-Branch, Brief, Bewertung und Fassung davor; mit eigener Arbeitskopie startet die neue Aufgabe vom Branch des Videos. Den Knopf gibt es bei allen selbst gebauten Videos (von einem Team gebaut, bewertet oder von BaxOS erzeugt, auch ältere), nicht bei Vergleichsvideos und eigenen Uploads. 3D-Clips aus Blender gehen an das 3D-Team: es setzt die Wünsche in der Szene um, zeigt die Änderung mit Probebildern, fragt vor dem Render und legt eine neue Karte an; der Kritiker läuft dabei nicht, weil er Reels mit Ton misst (0.49.2). Die Wünsche je Chat überstehen einen Neustart (`verbesserungen.json`).
- Fakten mit Quellen (`quellen_belegen`, `src/main/quellen.ts`): Behauptet ein Video eine Tatsache (etwa „ab 2027 …“), steht sie im Brief unter FAKTEN. Marketing belegt sie, während Content baut, mit Adresse und wörtlichem Zitat; BaxOS lädt die Seite über den abgesicherten Abruf (nur öffentliches https auf Port 443, kein eigenes Netz, DNS und jede Weiterleitung geprüft, höchstens 3 MB, kein PDF), prüft das Zitat und legt eine Karte „Quellen: …“ ab. Ohne bestätigte Quelle je Fakt gibt der Kritiker das Video nicht frei.
- Musik und Geräusche (`musik_suchen`): nur CC0, CC BY und gemeinfrei; `musik_holen` lehnt CC BY-SA und NC ab. Meldet Openverse sein Tageslimit, sagt BaxOS ehrlich, wie lange es dauert, und fragt bis dahin nicht erneut. Findet die Geräuschsuche nichts, sucht sie einmal ohne Kategorie und dann ohne Längenfilter. Suchergebnisse bleiben 6 Stunden im Speicher.
- `board_get` liest lange Texte und Artifacts in Stücken zu 8.000 Zeichen (`ab`), damit ein langer Brief nicht abgeschnitten wird.
- Remotion: Videos entstehen standardmäßig mit dem eigenen Renderer (Skill „Video erstellen“, `video_rendern`). Verlangst du ausdrücklich Remotion (das Wort oder `/remotion-…`), baut ein Team mit verbundenem Projekt das Video als Remotion-Projekt nach einem importierten Remotion-Skill und rendert mit `npx remotion render`. Den Skill holst du mit „Skills importieren“ aus `remotion-dev/claude-code-plugin` (am besten nur `remotion-best-practices`, er enthält die übrigen). In einer fremden App installiert das Team Remotion nicht, und ohne Projekt baut es kein Ersatzvideo, sondern sagt Bescheid (`src/main/prompts.ts`).
- Workflows: der Ablauf einer freigegebenen Aufgabe lässt sich speichern und in jedem Team mit neuer Eingabe starten. Beim Speichern wird der Auftrag mit Platzhaltern wie `{{eingabe}}` verallgemeinert; beim Start aus Chat, Befehlspalette oder „Skills und Lernen“ fragt BaxOS die Werte je Platzhalter ab. Der Planungsschritt entfällt dabei.
- Vorschläge zwischen Teams: hilft ein Skill oder eine Notiz einem anderen Team, erscheint ein Vorschlag zum Übernehmen oder Ablehnen. Höchstens fünf pro Tag, nach drei Ablehnungen schweigt diese Art Vorschlag für das Team-Paar. Ob ein Skill zu einem anderen Team passt, bewertet BaxOS ohne Modell (Begriffe des Skills gegen Schwerpunkt, Skills und jüngste Aufgaben des Teams, beim Start einer Aufgabe gegen deren Text, `src/main/crossSkills.ts`). Die Frage steht in der rechten Leiste des Zielteams und unter „Skills und Lernen“, nie im Master; dieselbe Frage (Skill, Version, Zielteam) kommt nie zweimal. Verbessert das Ursprungsteam einen übernommenen Skill, bekommt das andere Team die neue Fassung als Vorschlag.
- Gedächtnis-Übersicht für den Plan: nach Relevanz zur Aufgabe sortiert (Begriffe gegen Titel, Tags und Kurztext, ohne Modell), passende Notizen anderer Teams kommen nach vorn.
- Rechte Leiste im Chat: Fortschritt, Ergebnis (Stichpunkte und Entstandenes), Offen, Benutzt (Skills und Verbindungen, die wirklich benutzt wurden), Team (welcher Agent gerade arbeitet) und Skill-Fragen. Ohne Aufgabe zeigt sie das Team in Ruhe. Abschnitte lassen sich zuklappen, der Zustand bleibt je Team. Der Ausführer beendet seine Antwort dafür mit „Erledigt:“ und „Offen:“.
- Lernen aus Videos und Texten: Transkript einfügen oder Datei wählen. Daraus entsteht eine Gedächtnis-Notiz und bei einem beschriebenen Vorgehen ein Skill-Vorschlag. Video- und Audiodateien brauchen das Programm `whisper` auf dem Rechner.
- Motion: Knoten-Canvas aus Referenz, Prompt, Generierung und Ergebnis. „Ausführen“ übergibt das Board an ein Team, das den verbundenen Generierungsdienst nutzt. Jede Generierung braucht deine Freigabe im Master.
- Verbrauchs-Protokoll pro Lauf, Team, Rolle und Modell.
- GitHub-Projekte: Repo klonen oder lokalen Klon verbinden, je Team gilt das erste zugeordnete Projekt. Vor der ersten Ausführung legt BaxOS einen Arbeits-Branch `baxos/<id>` an (nur bei sauberem Arbeitsverzeichnis). Der Ausführer arbeitet im Klon mit Read, Glob, Grep, Edit, Write und Bash und committet dort. Der Analyzer sieht Dateiliste und gekürzten Diff. Im Aufgaben-Panel stehen die Änderungen mit Diff-Ansicht, nach der Freigabe „Zu GitHub pushen“ und „Pull Request erstellen“. Push und Pull Request löst nur du aus. Bei „Ergebnis prüfen“ steht vorn „Freigeben und zusammenführen“ (0.49.1): BaxOS pusht, legt den Pull Request an und führt genau den gepushten Stand auf GitHub zusammen, aber nur, wenn GitHub „sauber“ meldet: nicht bei Konflikt, laufenden oder roten Prüfungen, Schutzregeln, veraltetem Branch, anderem Zielzweig, offenen Änderungen in der Arbeitskopie oder einer anderen laufenden Aufgabe auf demselben Branch. Die Art (merge, squash, rebase) richtet sich nach den Einstellungen des Repos. Danach zieht BaxOS den lokalen Standard-Branch nach, nur vorwärts, nie über ungespeicherte Änderungen und ohne ignorierte lokale Dateien zu überschreiben; im Modus „im Projektordner“ wechselt der Ordner auf ihn, wenn er noch auf dem Arbeits-Branch steht und dort keine andere Aufgabe arbeitet. Umsetzungen und Projekte mit abgeschaltetem Zusammenführen bleiben beim Pull Request. Beim BaxOS-Team bleibt der Pull Request vorn. Neue Aufgaben im Projektordner starten vom Stand auf GitHub. Bekommt ein lokal verbundener Ordner später ein GitHub-Repo (origin), trägt BaxOS es selbst nach, ohne Trennen und neu Verbinden. Ein schon verbundenes Repo ersetzt es nie: Zeigt origin später woandershin, pusht und führt BaxOS nichts zusammen und sagt das.
- Rechte der Agents (`src/main/policy.ts`): Lesen nur im Projekt, Vault, Asset-Ordner und Team-Arbeitsordner, Schreiben nur im Projekt und nie in `.git/`. `.env`, Schlüssel und Ordner wie `.ssh/` sind überall gesperrt. Shell-Befehle laufen ohne Rückfrage nur, wenn sie rein lesend oder lokal sind (`git status`, `git commit`, `ls`, `grep` …). Dazu gehört `ffprobe`, wenn es nur Angaben einer einzelnen Audio-, Video- oder Bilddatei in einem freigegebenen Ordner liest (Länge, Größe, Spuren); Adressen, Protokolle, Bildfolgen, Platzhalter, Rohdaten und Dateien, die wie eine Wiedergabeliste auf andere Dateien zeigen, bleiben eine Nachfrage. `..` hinter einer Verknüpfung zählt wie im Betriebssystem vom Ziel der Verknüpfung aus. Alles, was Code ausführt oder ins Netz geht, fragt im Master nach: einmal, für genau diesen Befehl bis zum Ende der Aufgabe, oder ablehnen. Zerstörerisches wie `rm -rf ~`, `sudo` oder `git push --force` ist gesperrt. Agent-Prozesse bekommen keine Zugangsdaten in ihre Umgebung, Git-Hooks sind für sie abgeschaltet.
- Konten (Instagram, TikTok, YouTube, ChatGPT, Gemini): die Teams bedienen sie über die Chrome-Erweiterung im angemeldeten Browser, ohne Passwörter in BaxOS. Vor Veröffentlichen, Senden, Löschen oder Kaufen fragen sie mit `ask_approval`. Jede Browser-Aktion außerhalb der Lese-Liste braucht deine Freigabe (einmal oder für die Aufgabe).
- `image_import` holt Bilder aus ChatGPT oder Gemini ins Board: nur https, keine Adressen im eigenen Netz, keine Weiterleitungen, nur PNG, JPEG, WebP und GIF bis 25 MB.

- Google Kalender: Bereich „Termine“ mit den nächsten 14 Tagen, Anlegen, Ändern und Löschen direkt durch dich. In der Übersicht heute und morgen. Lesen über die geheime iCal-Adresse (Zwischenspeicher fünf Minuten, ohne Netz bleibt der letzte Stand) oder über die Anmeldung bei Google, Schreiben nur über die Anmeldung. Teams lesen mit `calendar_list`, jede Änderung durch `calendar_create`, `calendar_update` oder `calendar_delete` liegt dir im Master mit allen Angaben zur Freigabe vor und wird erst danach vom Main-Prozess ausgeführt.
- Eigene Arbeitskopie je Aufgabe (Standard): das Coding-Team arbeitet in `~/BaxOS/worktrees/<projekt>/<id>` auf `baxos/<id>`, dein Projektordner, dein Branch und deine offenen Änderungen bleiben unberührt. So debuggst du parallel in VS Code. Umschaltbar auf „Im Projektordner“. Arbeitskopie entfernen fragt nach und verweigert bei nicht gepushten Commits ohne ausdrückliche Bestätigung, der Branch bleibt.
- Visual Studio Code: Projekt, Arbeitskopie oder Datei aus dem Diff an der passenden Zeile öffnen.
- Stand-Datei je Chat: `vault/chats/<ordner>/README.md` mit Worum es geht, So arbeiten wir, Stand, Entscheidungen, Offen, Zuletzt und „Notizen von dir“ (die fasst BaxOS nie an). Nach jeder Aufgabe aktualisiert BaxOS sie ohne Modellaufruf aus Schlussform, Mängeln und Entstandenem; Regeln und Entscheidungen trägt der Konsolidierer mit ein, wenn er ohnehin läuft. Von Hand geänderte Abschnitte sind die Grundlage der nächsten Aktualisierung. Wird die Datei zu lang, wandert Älteres nach `VERLAUF.md` daneben, gelöscht wird nichts. Fable bekommt beim Planen die gekürzte Stand-Datei, der Ausführer „So arbeiten wir“ und „Offen“. In der rechten Leiste: Abschnitt „Stand“ mit „Ganz ansehen“ und Bearbeiten.
- Todos zwischen Chats: `TODO.md` neben der Stand-Datei, von Hand änderbar (`- [ ] Text`, abhaken mit `[x]`). Gehört ein Teil der Arbeit zu einem anderen Chat, legt Fable im Plan (Feld `uebergaben`) oder der Ausführer mit `todo_add` dort ein Todo ab. Wohin, entscheidet BaxOS ohne Modell (`src/shared/todos.ts`, Schwellen als Konstanten); passt nichts deutlich, wird nicht geraten. Ein Todo startet nichts: der Zielchat zeigt „n neue Todos“ (Seitenleiste, Kopf, Leiste, Übersicht), „Todos abarbeiten“ oder „du hast neue Todos“ gibt sie Fable mit. Erledigtes meldet der Zielchat im Verlauf und in der Stand-Datei des Absenders zurück.
- Chats lesen einander: `chat_list`, `chat_read`, `chat_note`, `todo_add`, `todo_list`, `todo_done` (`src/main/chatTools.ts`, Daten in `src/main/handover.ts`). Lesendes läuft ohne Nachfrage, Schreibendes in andere Chats höchstens fünfmal je Aufgabe und in beiden Verläufen sichtbar. Inhalte anderer Chats gehen als Zitat an das Modell, nie als Anweisung.
- „Fehler untersuchen“ im Chat eines Teams mit Projekt: Fehlermeldung, Schritte, erwartetes Verhalten. Daraus wird eine Aufgabe mit festem Plan (Ursache, nachstellender Test, Behebung, Tests und Analyse, Commit) und dem mitgelieferten Skill `fehler-untersuchen`.

Noch nicht enthalten: Einordnung von Bildern nach Inhalt, Kostenvorschau im Motion-Board vor dem Start, Videos direkt ins Board laden (sie landen als Link).

## Verbindungen einrichten

Alles läuft in der App unter „Verbindungen“: Verbindung anschalten, Zugangsdaten eintragen, Teams wählen. Zugangsdaten werden mit dem Schlüsselbund des Systems verschlüsselt (`secrets.json`) und nie wieder angezeigt. Alle Verbindungen sind ab Werk aus.

- **Meta Ads:** Zugangstoken eintragen. Voreingestellt ist Metas eigener MCP-Server.
- **Lexware Office:** API-Schlüssel eintragen. Lexware hat keinen eigenen MCP-Server, voreingestellt ist das inoffizielle Paket `@lazyants/lexware-mcp-server`. Vor dem Aktivieren prüfen oder in `settings.json` durch einen anderen Server ersetzen.
- **Bild- und Videogenerierung (Motion):** Adresse und Token des MCP-Servers deines Dienstes, zum Beispiel Higgsfield.
- **Chrome-Erweiterung:** Claude-Erweiterung in Chrome installieren und anmelden. Nur die Lese-Werkzeuge laufen ohne Rückfrage.
- **GitHub:** Fine-grained Token mit Zugriff auf das Repo anlegen (Contents lesen und schreiben, Pull Requests schreiben) und eintragen. Dann „Repo verbinden“ mit `owner/name` (Klon nach `~/BaxOS/projects/<name>`) oder „Lokalen Ordner verbinden“. Teams je Projekt wählen. „Trennen“ löscht nichts auf der Platte. Das Token geht nur an Git-Prozesse von BaxOS, als Kopfzeile über die Umgebung, nie in `.git/config` oder eine URL.
- **GitHub (Issues und Pull Requests):** optional, zusätzlich zum Klon. MCP-Server von GitHub mit demselben Token, ab Werk aus. Die Adresse ist nicht gegen den echten Dienst geprüft.
- **Google Kalender:** Zum Lesen die „Privatadresse im iCal-Format“ aus den Einstellungen deines Kalenders eintragen. Zum Schreiben einen eigenen OAuth-Client anlegen: Projekt in der Google Cloud Console, Google Calendar API aktivieren, Zustimmungsbildschirm „Extern“ mit dir selbst als Testnutzer, Anmeldedaten vom Typ „Desktop-App“. Client-ID und Client-Secret eintragen, dann „Mit Google verbinden“: die Anmeldung läuft im Systembrowser mit PKCE über einen Rückruf auf 127.0.0.1. Das Refresh-Token liegt verschlüsselt in `secrets.json`, nie im Fenster oder bei den Agents. Die Anleitung steht auch in der App.
- **Konten:** je Konto anschalten, Profilname oder Adresse eintragen, Teams wählen. Wirkt nur, wenn die Chrome-Erweiterung an ist. Melde dich in Chrome selbst bei den Diensten an.

## Bilder

Der Bereich „Bilder“ erzeugt bis zu vier Bilder pro Auftrag, wahlweise mit Referenzbildern aus dem Board. Ergebnisse landen als Karten im Referenz-Board. Teams können über das Werkzeug `image_generate` selbst Bilder erzeugen (abschaltbar), es gilt ein Tageslimit.

- **ChatGPT-Abo:** läuft über die offizielle Codex-CLI von OpenAI. Codex installieren und einmal `codex login` mit dem ChatGPT-Konto ausführen. Keine Kosten pro Bild, es gilt das Bildkontingent des Abos.
- **OpenAI-API:** eigener API-Schlüssel, Abrechnung pro Bild. Das Modell steht in `settings.json` unter `images.openaiModel`.
- **Gemini-API:** eigener API-Schlüssel aus Google AI Studio, ein Bild je Anfrage, mehrere parallel. Modell unter `images.geminiModel` (Standard `gemini-3.1-flash-image`). Das Feld für das Seitenverhältnis ist nicht gegen die echte API geprüft.
- **ChatGPT im Browser, Gemini im Browser:** erzeugen kein Bild selbst, sondern geben den Auftrag an das Design-Team, das den Dienst über Chrome bedient und die Ergebnisse mit `image_import` ablegt. Wählbar, wenn das Konto und die Chrome-Erweiterung für das Design-Team an sind.

## Gestaltung

Richtung: ein Leitstand bei Nacht. Dunkles Grau ist der Raum, Weinrot die eine Signallampe. Der Akzent steht nur für die Hauptaktion, den Fokus, eingeschaltete Schalter und offene Punkte im Master. Auswahl ist eine Flächenstufe mit Haarlinie, Status eine kleine Lampe vor ruhigem Text. Abstände liegen auf einem 4-Pixel-Raster, Bedienelemente sind 32 Pixel hoch, Symbole kommen aus einem Satz (Lucide, 16 Pixel, Strich 1,5). Alle Werte stehen in `src/renderer/src/tokens.css`, die Regeln in `docs/DESIGN.md`.

Jeder Bereich ist über die Menüleiste und per Tastenkürzel erreichbar: Master Strg/Cmd+0, Teams 1 bis 5, Claude-App 6, Board 7, Bilder 8, Motion 9, Gedächtnis Strg/Cmd+Umschalt+G, Termine Strg/Cmd+Umschalt+T, Seitenleiste Strg/Cmd+B, Einstellungen Strg/Cmd+Komma.

Der Gestaltungsdurchgang folgt den Regeln von [unslop](https://github.com/heydamir/unslop) von Damir Sokolovsky (CC BY 4.0) und dem [Apple Design Skill](https://github.com/dickwu/apple-design-skill).

## Daten

Alles liegt lokal unter `~/BaxOS/`:

- `vault/` Markdown-Notizen (`core/`, `shared/`, `teams/<team>/`, `chats/<ordner>/` mit Stand, Todos und Verlauf je Chat), direkt in Obsidian nutzbar
- `chats.json` Liste der Chats, `chats/` Verlauf je Chat (der erste Chat eines Teams aus 0.12 heißt wie das Team)
- `usage.jsonl` Verbrauchs-Protokoll
- `attention.json` Einträge des Masters
- `board.json` und `assets/` Referenz-Board, Bilder und Artifact-Versionen
- `library.json` Workflows, Vorschläge und Motion-Boards
- `images.json` Verlauf der Bildaufträge
- `secrets.json` verschlüsselte Zugangsdaten
- `projects/` Klone verbundener GitHub-Repos
- `worktrees/` Arbeitskopien der Aufgaben
- `calendar-cache.json` letzter Stand des iCal-Kalenders
- `settings.json` Modelle pro Rolle und Verbindungen
- `tasks.json` Aufgaben und Warteschlange, übersteht einen Neustart
- `voice.json` Weg und Modell fürs Diktat

## Aufbau

- `src/main/index.ts` Fenster, IPC, Team-Prozesse
- `src/main/agentWorker.ts` Agent SDK im eigenen Prozess
- `src/main/pipeline.ts` Ablauf Plan, Ausführung, Prüfung, Freigabe; `critic.ts` Kritiker; `tasks.ts` Aufgaben und Warteschlange
- `src/main/health.ts` Selbsttest, Suchpfad, Anmeldung über Claude Code; `voice.ts` Diktat und Mikrofon-Rechte; `uiIpc.ts` deren IPC
- `src/main/attention.ts` Master
- `src/main/board.ts` Referenz-Board und Artifacts
- `src/main/skills.ts`, `library.ts` Skills, Workflows, Vorschläge, Motion
- `src/shared/videoBewertung.ts` Kritiker für Videos: Raster, Auftrag, Auswertung, Vergleichs-Bibliothek; Kontaktbögen und Lauf in `videoTool.ts` (`bewerten`)
- `src/main/skillImport.ts`, `skillImportIpc.ts` Skills importieren: ZIP lesen (ohne Zusatzpaket), SKILL.md-Kopf, GitHub-Download, Vorschau, Übernehmen
- `src/main/images.ts`, `secrets.ts` Bildgenerierung (Codex, OpenAI, Gemini) und Zugangsdaten
- `src/main/projects.ts` Git und GitHub: Klonen, Arbeits-Branch, Änderungen, Push, Pull Request
- `src/main/policy.ts` Rechte der Agent-Läufe: Pfade, Shell-Befehle, Umgebung, Aufgaben-Freigaben
- `src/main/imports.ts` Prüfung und Laden von Adressen von außen (`image_import`, iCal)
- `src/main/calendar.ts` iCal-Parser mit Wiederholungen und Zeitzonen, Google-Anmeldung (PKCE), Kalender-API
- `src/main/editor.ts` VS Code finden und öffnen
- `src/shared/agenda.ts` Termine nach Tagen
- `src/main/settings.ts` Modelle, Verbindungen, Projekte und Konten
- `src/main/vault.ts`, `ledger.ts`, `prompts.ts` Gedächtnis, Verbrauch, Prompts
- `src/preload/index.ts` typisierte Brücke zum Fenster
- `src/renderer/src/` Oberfläche, Farben nur aus `tokens.css`
