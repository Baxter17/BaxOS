# Plan: Cloud-Eingang, Lernen durch Zuschauen, Cloud-Coding

Stand 23.11.2026. Vorgaben von Thomas: Cloud nur „Sammeln + ansehen“, noch kein Konto bei Supabase oder Vercel, Videos aus eigenen Dateien, Bildschirmaufnahmen und Links (YouTube, Instagram, TikTok), Cloud-Coding auf seinem Hetzner-Server.

Querschnitt für alle drei Teile:
- **Updates nur über Code-Pakete:** Neue Programme (ffmpeg, yt-dlp) kommen nicht als npm-Binärdatei ins Paket. BaxOS lädt sie bei Bedarf selbst nach `ROOT/tools/` (Prüfsumme gegen die Release-Seite), das funktioniert auch mit dem Code-Update ohne Installer. SSH nutzt das System-`ssh` (Windows 10/11 und macOS haben es dabei).
- **Geheimnisse:** Alles Neue (Vercel-Token, Cloud-Schlüssel, SSH-Ziel, Claude-Token für den Server) liegt in `secrets.ts`, nie in Protokollen, Chats oder Agenten-Prompts.
- **Bestehende Schutzregeln bleiben:** Push und PR weiter nur über `implementer.handOff` mit der Projekt-Einwilligung. Kein Deploy aus der Cloud-Sitzung.
- **Tests:** Unit-Tests je Modul, dazu echte Läufe: Electron unter xvfb (Playwright), die Vercel-Funktionen lokal gegen eine Blob-Attrappe und der Runner über `ssh localhost` in einem Test-Container.

---

## 1. Cloud-Eingang (Vercel)

**Ziel:** Vom Handy oder Arbeitsrechner aus Bilder, Videos und Links ins Board schicken und das Board ansehen. Die Agenten laufen weiter auf dem PC. Was ankommt, landet im Reiter „Eingang“, sobald BaxOS läuft.

**Warum nur Vercel:** Ein einziges Konto, Anmeldung per GitHub. Vercel Blob speichert die Dateien, Funktionen sind die Schnittstelle, die Seite ist statisch. Supabase bräuchte ein zweites Konto für das Hosting der Seite.

### Teile
- `cloud/` im Repo (eigenes kleines Vercel-Projekt, kein Teil des Electron-Builds)
  - `public/index.html`, `app.js`, `manifest.webmanifest`, `sw.js`: PWA im Weinrot-Design mit den Farben aus `tokens.css`, zwei Ansichten:
    - **Sammeln:** Datei wählen oder Kamera, Link einfügen, Titel, Kategorie (die sechs Board-Kategorien), Notiz. Unter Android als Teilen-Ziel („Teilen → BaxOS“ über `share_target`). Unter iOS gibt es kein Teilen-Ziel für Web-Apps, daher Seite zum Home-Bildschirm und Einfügen. Optional ein Kurzbefehl, nicht in Runde 1.
    - **Board ansehen:** Raster mit Vorschaubildern, Filter nach Kategorie, Detail mit Titel, Notiz und Tags. Nur lesen.
  - `api/inbox.ts`:
    - `POST /api/inbox/upload`: Client-Upload über `@vercel/blob/client` (`handleUpload`), damit große Videos nicht durch die Funktion müssen. Grenzen 50 MB Bild, 2 GB Video (ab 100 MB Multipart in 16-MB-Teilen über dieselbe signierte Adresse). Änderungsmarker `inbox/stamp.json`: BaxOS fragt ihn alle 20 s ab (`GET /api/inbox?stamp=1`, ein `get()` über den CDN-Zwischenspeicher), voll abgeglichen wird nur bei Änderung und alle 10 Minuten. Große Dateien holt BaxOS über `GET /api/file?id=&direct=1` (signierte Lese-Adresse) direkt vom Store.
    - `POST /api/inbox`: Eintrag (Datei-URL oder Link, Titel, Kategorie, Notiz) als JSON-Blob `inbox/<zeit>-<rand>.json`.
    - `GET /api/inbox`: Liste für den PC.
    - `DELETE /api/inbox?id=`: Der PC löscht nach dem Import Eintrag und Datei.
  - `api/board.ts`: `PUT /api/board` (PC schickt den Board-Auszug), `GET /api/board` (Handy liest).
  - **Zugang:** Gemeinsamer Schlüssel `BAXOS_KEY` (32 Byte, zufällig von BaxOS erzeugt), als Bearer-Header bei jeder Anfrage. Vergleich in konstanter Zeit. Die Seite bekommt ihn einmal über den Kopplungs-Link `https://<projekt>.vercel.app/#k=<schlüssel>` (QR-Code in BaxOS) und speichert ihn in `localStorage`. Der Teil nach `#` geht nie an den Server ins Protokoll.
  - **Dateien:** Blob-Pfade mit 128 Bit Zufall. Wo der Tarif private Blobs erlaubt, `access: 'private'` mit signierten Abruf-Links über die Funktion. Sonst öffentlich, aber unratbar und nur bis zum Import vorhanden. Der Board-Auszug enthält nur kleine Vorschaubilder (max. 480 px, JPEG) und keine Originale.
- `src/main/cloudSync.ts` (neu, im Main-Prozess):
  - Holt alle 60 s und beim Fokus des Fensters `GET /api/inbox`, lädt jede Datei, legt sie mit `board.addFile(…, 'cloud', { … })` (neue Quelle `cloud`, landet im Eingang) oder als Link mit `board.addUrl` ab und löscht den Eintrag danach in der Cloud. Wurde eine Karte doppelt angelegt, gilt die Asset-Prüfsumme in `board.addFile`.
  - Schiebt den Board-Auszug nach jeder Board-Änderung (gedrosselt, höchstens alle 30 s): sichtbare Karten ohne Archiv mit Titel, Kategorie, Tags, Notiz (gekürzt), Vorschaubild.
  - Fehler (offline, 401) gehen als Status an die Oberfläche und nicht in die Chats.
- **Einrichtung in BaxOS** (`Verbindungen → Cloud`, neue Zeile `CloudRow` in `Connections.tsx`):
  1. Thomas legt ein Vercel-Konto mit GitHub an und erzeugt unter Account Settings → Tokens ein Token. BaxOS verlinkt die genaue Seite.
  2. Token einfügen und „Einrichten“ drücken. BaxOS macht über die Vercel-REST-API: Projekt `baxos-cloud` anlegen, Blob-Store anlegen und verbinden, Umgebungsvariable `BAXOS_KEY` setzen, Dateien aus `cloud/` als Deployment hochladen (`POST /v13/deployments` mit den Dateien inline, die Dateien liegen im Code-Paket unter `resources/cloud/`).
  3. Danach zeigt BaxOS QR-Code und Link zum Koppeln. „Schlüssel erneuern“ setzt einen neuen `BAXOS_KEY` und entkoppelt alte Geräte.
  - Das Vercel-Token wird nach der Einrichtung nur noch für „Neu ausrollen“ und „Schlüssel erneuern“ gebraucht.
- **IPC:** `cloud:status`, `cloud:setup(token)`, `cloud:redeploy`, `cloud:rotate`, `cloud:disconnect`, `cloud:syncNow`. Ereignis `cloud:changed`.
- **Typen:** `Card['source']` um `'cloud'` erweitern. `CloudStatus` in `shared/types.ts`.

### Tests
- `tests/cloud-sync.test.ts`: Import, Löschen nach Import, Doppelungen, Auszug ohne Archiv und ohne Originale, Drosselung.
- `tests/cloud-api.test.ts`: Funktionen mit Blob-Attrappe (falscher Schlüssel → 401, Größenlimit, Löschen).
- Echt: Funktionen lokal mit einem kleinen Node-Server, BaxOS unter xvfb auf diese Adresse zeigen lassen. Der echte Vercel-Lauf ist erst mit Thomas' Konto möglich und wird ehrlich als ungetestet gemeldet.

---

## 2. Lernen durch Zuschauen (Videos)

**Ziel:** Thomas zeigt Teams Videos (wie etwas gemacht wird, wie er es sich vorstellt). Besonders das Motion-Team (Motion-Seite, Marketing, Content) braucht Bewegungsreferenzen. Claude sieht keine Videos, sondern Einzelbilder. Deshalb wird jedes Video in eine **Seh-Notiz** übersetzt: Schlüsselbilder, Bewegungsabläufe mit Zeiten, gesprochener Text.

### Ablauf (`src/main/watch.ts`, neu)
1. **Quelle**
   - Datei aus dem Board (Video-Karte) oder neu hineingezogen
   - Bildschirmaufnahme in BaxOS: `desktopCapturer` + `MediaRecorder` im Renderer, mit Mikrofon für die Erklärung von Thomas, gespeichert als WebM-Karte
   - Link: yt-dlp lädt das Video (max. 1080p, max. 20 Minuten) in den Temp-Ordner und legt es als Video-Karte mit der Quelle als Notiz ab. Vor dem ersten Link-Download ein einmaliger Hinweis zu den Nutzungsbedingungen der Plattformen.
2. **Zerlegen** mit ffmpeg (`tools.ts` lädt es bei Bedarf):
   - Szenenwechsel: `select='gt(scene,0.3)'` plus ein Bild alle 2 s, höchstens 60 Bilder, 768 px breit, JPEG
   - Für Bewegung: pro Szene ein Streifen aus 6 Bildern im Abstand von 0,1 s als Kontaktabzug (`tile`), damit das Modell Verlauf und Easing sieht
   - Ton: Abschrift mit der vorhandenen Sprachstrecke (`voice.ts`: Whisper lokal oder OpenAI)
   - Alles kommt nach `assets/watch/<karte>/`, Zeitstempel in `frames.json`
3. **Auswerten:** ein Lauf mit Sonnet (Rolle `watcher`, ohne Werkzeuge außer `Read` auf den Bildordner), Ausgabe als JSON:
   - `zusammenfassung`
   - `szenen[]` mit `von`, `bis`, `was`, `bewegung` (Richtung, Dauer, Easing-Schätzung, Überlappung), `stil` (Farbe, Typo, Komposition)
   - `regeln[]` (übertragbare Regeln wie „Text kommt 120 ms nach dem Bild, ease-out“)
   - `schritte[]` (falls ein Vorgehen gezeigt wird)
4. **Ablegen**
   - Notiz im Gedächtnis des Zielteams (`vault`, Typ `watching`, mit Link auf Karte und Schlüsselbilder). Teams finden sie über die vorhandene Gedächtnissuche.
   - Auf der Video-Karte ein neuer Abschnitt „Gesehen“ mit Szenenliste und Bildern (Klick springt im Video an die Stelle)
   - Ab 3 Regeln ein Vorschlag „Bewegungs-Baustein“ (vorhandene `library.suggest`), ab 3 Schritten wie bisher ein Skill-Vorschlag
5. **Nutzung durch Teams:** neues Werkzeug `video_ansehen(karte)` im Worker. Es liefert die Seh-Notiz und die Pfade der Schlüsselbilder. Ist noch keine da, stößt es die Auswertung an und meldet „läuft“. Im Prompt der Motion-, Content- und Marketing-Teams steht: Bei Bewegungsfragen zuerst die passenden Seh-Notizen lesen (`board_search` nach Kategorie Motion) und die Bilder mit `Read` ansehen.

### Oberfläche
- Video-Karte im Board, Detail: Knopf „Teams zeigen“ mit Auswahl des Teams (oder alle). Daneben der Status. Danach der Abschnitt „Gesehen“.
- Board-Werkzeugleiste: „Bildschirm aufnehmen“ (Fenster- oder Bildschirmwahl, Mikrofon an/aus, Stopp). Die Aufnahme wird eine Video-Karte und kann direkt „Teams zeigen“.
- Sammlung: „Link hinzufügen“ erkennt YouTube, Instagram und TikTok und bietet „Video laden“ an.
- Skills → Lernen: Video-Dateien gehen künftig auch durch das Zuschauen, nicht nur durch die Abschrift.

### Tests
- `tests/watch.test.ts`: ffmpeg-Argumente, Begrenzungen, JSON-Prüfung der Auswertung, Notiz-Format, Baustein-Vorschlag ab 3 Regeln.
- Echt: kurzes Testvideo mit ffmpeg erzeugen (bewegtes Rechteck mit ease-out), durchlaufen lassen bis zur Notiz. Die Auswertung mit dem Modell läuft nur, wenn ein Claude-Zugang in der Testumgebung da ist, sonst Attrappe. yt-dlp-Test nur gegen eine lokale Datei-URL, kein echter Plattform-Download.

---

## 3. Cloud-Coding auf dem Hetzner-Server

**Ziel:** Wie „Cloud Environment“ bei Claude Code. Eine Coding-Aufgabe läuft auf dem Server weiter, auch wenn der PC aus ist. Das Ergebnis ist ein Branch, den BaxOS beim nächsten Start abholt und wie gewohnt prüft, pusht und als PR anlegt.

### Aufbau
- **Server-Teil** `runner/` im Repo (Node-Skript, mit esbuild zu einer Datei `baxos-runner.mjs` gebündelt, liegt im Code-Paket unter `resources/runner/`):
  - Läuft unter eigenem Linux-Benutzer `baxos` (getrennt von Jarvis), Ordner `~/baxos/`
  - `baxos-runner start <job.json>`: Job aus stdin anlegen, Klon über `git clone --depth 50` mit dem GitHub-Token nur für diesen Befehl, Branch `baxos/<task-id>`, Lauf mit `@anthropic-ai/claude-agent-sdk` (gleiches Modell und gleicher Systemprompt wie lokal, kommen im Job mit), Werkzeuge `Read, Glob, Grep, Edit, Write, Bash` nur im Job-Ordner. Startet abgekoppelt (`setsid`, `nohup`), damit die SSH-Verbindung gehen darf.
  - Rechte: `policy.ts` wird mitgebündelt (`bashVerdict`). Erlaubtes läuft, Verbotenes wird abgelehnt. Alles, was lokal nachfragen würde, schreibt eine Frage nach `asks/<n>.json` und wartet bis zu 30 min auf `answers/<n>.json`. Ohne Antwort gilt „abgelehnt“ und der Agent bekommt eine klare Meldung. Deploy-Befehle sind auf dem Server immer gesperrt.
  - `events.jsonl` je Job: Fortschritt, Werkzeuge, Text, Kosten. `status.json`: `laeuft | wartet | fertig | fehler | abgebrochen`.
  - `baxos-runner events <id> <ab-zeile>`, `status <id>`, `answer <id> <n> <ja|nein>`, `cancel <id>`, `bundle <id>` (gibt `git bundle` des Branches auf stdout aus), `cleanup <id>`, `doctor` (Node, git, Plattenplatz, Token gültig).
  - Budget: harte Grenze aus dem Job (`maxBudgetUsd`), danach Abbruch.
- **Geheimnisse auf dem Server:** `~/baxos/env` mit `chmod 600`: `CLAUDE_CODE_OAUTH_TOKEN` (aus `claude setup-token` auf dem PC, dein Abo), `GITHUB_TOKEN`. BaxOS schreibt sie bei der Einrichtung über SSH-stdin, nie als Kommandozeilenargument.
- **PC-Teil** `src/main/remote.ts` (neu):
  - SSH über System-`ssh` mit `BatchMode=yes`, eigenem Schlüssel unter `ROOT/ssh/baxos_ed25519` (erzeugt mit `ssh-keygen`), `StrictHostKeyChecking=accept-new` beim ersten Mal, danach fest. Ziel `user@host:port` in `secrets`.
  - `remote.setup()`: Schlüssel erzeugen und anzeigen (Thomas trägt den öffentlichen Schlüssel einmal in `authorized_keys` von `baxos` ein, Anleitung mit Kopierknopf), dann Node prüfen (sonst Anleitung `apt install nodejs`), Runner hochladen (`cat > ~/baxos/runner.mjs` über stdin), `npm i @anthropic-ai/claude-agent-sdk` im Runner-Ordner, env schreiben, `doctor`.
  - `remote.start(task)`, `remote.poll()` (alle 10 s solange BaxOS läuft, beim Start sofort), `remote.fetch(task)`: Bundle holen, in eine lokale Arbeitskopie einspielen (`git fetch <bundle> baxos/<id>:baxos/<id>` in `WORKTREES_DIR/<id>`), danach gilt die Aufgabe als lokal und läuft durch die normale Prüfung.
- **Verdrahtung in die Pipeline** (`pipeline.ts`, `index.ts`):
  - `Task.workspace` bekommt `remote?: { host: string; jobId: string; state: RemoteState }`.
  - Neue Abhängigkeit `d.runRemote?(task, plan)`. In `execute()`: Wenn `task.remote` gesetzt ist, ruft die Pipeline `runRemote` statt `runStep('executor')` auf, setzt den Status auf „in der Cloud“ und gibt zurück. Kein Warten im Prozess.
  - `remote.poll` meldet „fertig“, dann `pipeline.resumeRemote(task)`: Bundle holen, `hasChanges`, Prüfung und Kritiker lokal wie bisher, danach `handOff` mit Einwilligung wie gewohnt. Nachbesserungen laufen als neuer Remote-Job auf demselben Branch.
  - Fragen aus `asks/` erscheinen als normale Freigabekarte im Chat (`ChatApprovals`) und beim Master. Die Antwort geht über `answer`.
  - Beim App-Start: offene Remote-Aufgaben aus `tasks.json` wieder aufnehmen.
- **Oberfläche:**
  - Coding-Chat: Umschalter im Eingabefeld „Lokal | Cloud (Hetzner)“ wie die Umgebungswahl bei Claude Code. Er merkt sich die Wahl je Chat und ist nur aktiv, wenn der Server eingerichtet ist und das Projekt ein GitHub-Repo hat.
  - Laufende Cloud-Aufgaben in der Übersicht mit Abzeichen „Cloud“, Abbrechen-Knopf, Live-Fortschritt aus `events.jsonl`.
  - `Verbindungen → Cloud-Server`: Einrichtung in Schritten, Status von `doctor`, „Runner aktualisieren“, „Trennen“ (löscht Schlüssel und env auf dem Server).

### Tests
- `tests/remote.test.ts`: SSH-Argumente (kein Geheimnis in argv), Job-Format, Abbildung der Zustände, Wiederaufnahme nach Neustart.
- `tests/runner-policy.test.ts`: Deploy auf dem Server gesperrt, Fragen mit Zeitlimit werden zu „abgelehnt“.
- Echt: `sshd` im Test-Container, Benutzer `baxos`, Runner mit einer Agent-Attrappe (schreibt eine Datei und committet), kompletter Weg von Start über Poll und Bundle bis zur lokalen Prüfung. Der echte Lauf auf Hetzner mit Claude ist erst mit Thomas' Server möglich.

---

## Reihenfolge und Aufteilung
1. Plan → Kritiker → Plan anpassen
2. Drei Agenten parallel, jeder in eigener Arbeitskopie: A Cloud-Eingang (`cloud/`, `cloudSync.ts`, `CloudRow`), B Zuschauen (`tools.ts`, `watch.ts`, Aufnahme, Werkzeug `video_ansehen`), C Cloud-Coding (`runner/`, `remote.ts`, Pipeline-Haken, Umschalter). Gemeinsame Dateien (`index.ts`, `types.ts`, `preload`) ändert jeder nur in klar abgegrenzten Blöcken. Beim Zusammenführen löse ich die Konflikte.
3. Code-Kritiker je Teil, dann echte Tests, Release als 0.27.0.

## Was Thomas danach selbst tun muss
- Vercel-Konto anlegen und Token einfügen (etwa 3 Minuten), Handy koppeln
- Auf dem Hetzner-Server Benutzer `baxos` anlegen, den öffentlichen Schlüssel eintragen und Node 20+ installieren (Anleitung mit Kopierbefehlen in BaxOS), `claude setup-token` einmal auf dem PC

---

# Überarbeitung nach der Kritik (verbindlich, geht dem Text oben vor)

## Für alle Teile
- Neue Pakete nur als devDependencies (Vite bündelt sie), `dependencies` bleibt unverändert, sonst verlangt der Updater den Installer (`updater.ts` depsKey).
- Jeder Teil bekommt eine eigene Registrierungsfunktion nach dem Muster `registerImplement`/`registerUi`: `registerCloud`, `registerWatch`, `registerRemote` in eigenen Dateien. In `index.ts` nur wenige Zeilen.
- Neue Geheimnisse heißen so, dass `SECRETISH` in `policy.ts` sie trifft, und stehen zusätzlich in `SECRET_ENV`: `VERCEL_TOKEN`, `CLOUD_INBOX_TOKEN`, `REMOTE_CLAUDE_TOKEN`, `REMOTE_SSH_TARGET` (Host ist harmlos, aber raus aus der Agenten-Umgebung). Test in `policy.test.ts`.

## Teil 1, Cloud-Eingang
- Blob-Store **privat** anlegen (geht auf allen Tarifen, nur je Store). Auslieferung nur über die Funktion mit Schlüssel. Kein öffentlicher Zweig.
- Beim Verbinden des Stores ein statisches `BLOB_READ_WRITE_TOKEN` anlegen (für Client-Uploads aus dem Browser).
- Abgleich beim Start, beim Fokus des Fensters, per Knopf und sonst alle 10 Minuten (Kontingent).
- Board-Auszug: JSON allein. Vorschaubilder einzeln, nach Inhalt benannt, nur neue hochladen. Vorschaubilder erzeugt der Renderer per Canvas, Karten ohne Bild/Poster haben keine Vorschau.
- `'cloud'` in `INBOX_SOURCES` (`board.ts`), Video-Grenze bleibt `MEDIA_MAX.video` (200 MB).
- Kopplung: `#k=` im Link und zusätzlich ein Koppel-Feld in der Seite (iOS-Home-Bildschirm hat eigenen Speicher). Android `share_target` per POST an den Service Worker, der die Datei per Client-Upload weiterreicht.
- Anzeige im Board: „Eingang: X neu aus der Cloud“, „zuletzt abgeglichen“.

## Teil 2, Zuschauen
- **Kein ffmpeg.** Zerlegen im Renderer: `<video>` + Canvas (Sprung an Zeitpunkte, Szenenwechsel über Bilddifferenz, Bewegungsstreifen aus 6 Bildern im Abstand 0,1 s als ein Bild), Ton per `decodeAudioData` und `OfflineAudioContext` auf 16 kHz, dann `voice.ts` in Stücken unter 300 s. Bilder als JPEG über IPC nach `assets/watch/<karte>/`.
- Auswertung in einem eigenen Worker-Schlüssel `watch` mit nur `Read` und Leserecht nur auf `assets/watch/<karte>`. Ausgabe JSON, Felder gekürzt.
- Ablage: Vault-Notiz (`type: watching`, `quelle: web` bei Links), Abschnitt „Gesehen“ an der Video-Karte. Bewegungsregeln als **Entwurf** eines Bausteins über `board.saveBlock({ kind: 'bewegung', draft: true })`, nie automatisch aktiv.
- Bildschirmaufnahme: `session.setDisplayMediaRequestHandler` im Main-Prozess (nur Hauptfenster), `getDisplayMedia` im Renderer, Mikrofon optional (Erklärung von Thomas), `micAllowed` nur dafür gezielt erweitern.
- yt-dlp: einzelne `yt-dlp.exe`/`yt-dlp_macos`/`yt-dlp` nach `ROOT/tools`, **Hash im Code festgeschrieben**. Nur Hosts von YouTube, Instagram, TikTok. `execFile` ohne Shell, `--ignore-config --no-playlist --max-filesize 200M --match-filter "duration<?1200" -f "b[ext=mp4]/b"` (ein Format, kein Zusammenführen, also kein ffmpeg). Fehlschlag ehrlich melden mit Ausweg (Datei teilen, Bildschirm aufnehmen).
- Werkzeug `video_ansehen(karte)` liefert die Seh-Notiz und Bildpfade. Ist keine da, startet es die Auswertung und meldet „läuft“. Inhalte aus der Notiz werden wie Webinhalt markiert.
- Gestrichen für Runde 1: Skills→Lernen umleiten.

## Teil 3, Cloud-Coding
- Pipeline: `loop()` in `runExecutor` und `afterExecute` aufteilen. Remote: nach dem Absenden zurückgeben. Neuer `TaskStatus` `'cloud'` (nicht in `RUNNING`, Beschriftung, verwerfbar). `resumeRemote(taskId, stepResult)` läuft als eingereihter Team-Auftrag über `busy`/Warteschlange, nie parallel zu einem lokalen Lauf. Nachbesserung = neuer Remote-Job im selben Aufgabenordner (`resume: sessionId` geht dort).
- `task.remote` als Feld oben in `Task`, gesetzt beim Start aus der Wahl im Chat.
- **Kein GitHub-Token auf dem Server.** Der PC schickt die Basis als `git bundle` über SSH-stdin (Stand der lokalen Arbeitskopie nach `prepare`, mit `baseSha` und lokalem Branch-Namen). Zurück: `git bundle create - <baseSha>..HEAD`, lokal nach `refs/remotes/baxos-cloud/<branch>`, dann `merge --ff-only` in der Arbeitskopie. Pushen nur vom PC über `handOff` mit Einwilligung.
- Eigene Prompt-Variante `remoteExecutorSystem` ohne Board-, Canvas-, Chat- und `ask_approval`-Werkzeuge, mit Server-Pfad. Aufgaben mit Oberflächen-Entwurf (`plan.oberflaeche`) dürfen nicht in die Cloud.
- Rechte im Runner: dieselbe Kette `toolVerdict` → `bashVerdict` → `projectAllows(allowedCommands)` → `autoApproves`, Einstellungen kommen im Job mit. Was lokal fragen würde, wird **sofort abgelehnt** mit dem Hinweis, es am Ende unter „Offen“ zu nennen. Kein asks/answers in Runde 1. Eigene breite Sperrliste: Deploy-Befehle (firebase, gcloud, vercel, netlify, wrangler, fly), `git push`, `gh`, `npm publish`, `ssh`, `scp`, `curl … | sh`.
- Runner als dritter Eintrag in `electron.vite.config.ts` (`src/runner/index.ts` → `out/main/runner.js`), kommt mit dem Code-Paket. SDK auf dem Server exakt in der Version aus `package-lock.json`, `doctor` vergleicht.
- Server-Geheimnis: nur `REMOTE_CLAUDE_TOKEN` (Abo-Token). Holen per Knopf über die mitgelieferte CLI (`claudeBinary()` + `setup-token`), falls das ohne Terminal nicht geht, Anleitung zum Einfügen. Auf dem Server `~/baxos/secret.env` mit 600, nur der Runner liest es und gibt es nur an den SDK-Prozess, nicht an Bash-Kinder (`env` der Bash-Befehle ohne den Token). Jobs unter Benutzer `baxos` ohne sudo. Anleitung warnt: Root-Prozesse auf dem Server (z. B. Jarvis mit sudo) können mitlesen.
- Runner: PID + Heartbeat in `status.json`, tote Jobs werden zu `fehler`. Budget-Grenze aus dem Job.
- SSH: System-`ssh` mit `BatchMode=yes`, eigener Schlüssel und eigene `UserKnownHostsFile` unter `ROOT/ssh`, unter Windows Schlüsselrechte per `icacls` setzen. Geheimnisse nur über stdin.
- Oberfläche: Umschalter „Lokal | Cloud“ im Coding-Chat, Status „in der Cloud“ an der Aufgabe, Abbrechen, Master-Meldung „Cloud-Aufgabe fertig“ mit Kosten beim nächsten Abgleich, `Verbindungen → Cloud-Server` mit Schritten, `doctor` und **Probelauf**.
- Gestrichen für Runde 1: Live-Fortschritt im Detail (Status + letzte Zeilen genügt), Fragen an Thomas aus der Cloud.

- Umsetzung Teil 1: Upload aus dem Browser über signierte Adressen (`issueSignedToken`/`presignUrl`, OIDC) statt `handleUpload`, damit kein statisches BLOB_READ_WRITE_TOKEN und kein Build-Schritt für die PWA nötig sind.
- Umsetzung Teil 2: yt-dlp-Filter `duration<?1200`, damit Videos ohne Längenangabe nicht durchfallen; der Zerleger kappt ohnehin bei 20 Minuten.
- Abgleich: alle 30 s, solange BaxOS läuft, sofort beim Start und per Knopf „Jetzt abgleichen“ (ein `runner status` je Abgleich, gilt als vertretbar).

### Nachträge nach der Kritik (Teil 3)
- **Sandbox:** Jeder erlaubte Bash-Befehl des Agenten läuft auf dem Server in bubblewrap (`env -i bwrap … -- /bin/bash -c <Befehl>`, über `updatedInput` im PreToolUse-Hook bzw. `canUseTool`). Alles nur lesbar, `~/baxos` (Runner, `secret.env`, Jobs, andere Aufgaben), `~/.claude`, `~/.ssh` leer, eigener PID-Namensraum (keine fremden `/proc/<pid>/environ`), leere Umgebung plus PATH/HOME=/tmp/home/LANG/CI, beschreibbar nur Aufgabenordner und `/tmp`. `.git` beschreibbar (der Agent committet), aber `.git`, `.git/config` und `.git/hooks` fest eingebunden. Netz bleibt (npm install). Ohne bubblewrap gelten „immer erlauben“ und Automatik-Modus auf dem Server nicht, nur lesende und git-Befehle; `doctor` meldet das mit `apt install bubblewrap`.
- **Repo versiegeln:** Vor und nach dem Agenten schreibt der Runner `.git/config` neu (kein Proxy, kein insteadOf, kein fsmonitor), leert Hooks, entfernt commondir/alternates/worktrees. Eigene git-Aufrufe ohne globale/System-Konfiguration. Abschluss nur, wenn `HEAD` noch der Arbeits-Branch ist und `baseSha` Vorfahr von `refs/heads/<branch>` ist; Commits, Kopf und Bundle immer aus `refs/heads/<branch>`.
- **Prozesse:** Alle Prozesse eines Laufs tragen `BAXOS_RUNNER_JOB=<id>`; nach jedem Job und beim Abbrechen SIGKILL an Prozessgruppe und alle markierten Prozesse, Aufräumen erst, wenn keiner mehr lebt. Herzschlag in eigener Datei.
- **Push vom Server:** nur mit GitHub-Token und eigener Einwilligung des Projekts („Server darf vor der Prüfung pushen“, Standard aus, Hinweis auf CI). Commits mit CI-Dateien (`.github/`, `.gitlab-ci.yml`, `cloudbuild.yaml`, `.circleci/`, `azure-pipelines.yml`, `Jenkinsfile`, `bitbucket-pipelines.yml`) pusht der Server nie. Anleitung: Fine-grained PAT nur für das Repo, nur „Contents: Read and write“, Ruleset auf dem Standard-Branch.
- **SSH:** `-F none`, keine Weiterleitungen, Fingerabdruck beim ersten Kontakt anzeigen und bestätigen lassen (Vergleich mit `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub`), Tokens erst danach.
- **Kosten und Aufräumen:** Teilkosten auch bei Fehler, Abbruch und Zeitüberschreitung (aus den Modellantworten, sonst geschätzt) an der Aufgabe und im Ledger. Aufgabenordner von Aufgaben mit Fehler nach 7 Tagen weg, Knopf „Server aufräumen“.
