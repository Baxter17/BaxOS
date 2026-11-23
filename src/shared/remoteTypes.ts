/*
 * Cloud-Coding auf dem eigenen Server (Teil 3): Typen für Aufgabe, Job-Format und Oberfläche.
 * Der Main-Prozess (remote.ts) und der Runner auf dem Server (src/runner) teilen sich diese Datei.
 */

/** Zustand eines Jobs auf dem Server, wie ihn der Runner in status.json führt. */
export type RemoteJobState = 'laeuft' | 'fertig' | 'fehler' | 'abgebrochen'

/** Cloud-Stand an der Aufgabe (überlebt einen Neustart über tasks.json). */
export interface RemoteTaskState {
  /** gewaehlt = beim Start „Cloud“ gewählt, noch kein Job. Sonst der letzte bekannte Stand des Jobs. */
  state: 'gewaehlt' | RemoteJobState
  /** Job der aktuellen Ausführung (eine Nachbesserung ist ein neuer Job im selben Aufgabenordner). */
  jobId?: string
  /** Anzahl Jobs dieser Aufgabe. */
  jobs?: number
  /** Start des aktuellen Jobs (ISO). */
  since?: string
  /** Letzte Zeilen aus dem Protokoll des Jobs, nur Anzeige. */
  lines?: string[]
  /** Stand des Branches auf dem Server nach dem letzten Abholen (für das nächste Basis-Bundle). */
  serverHead?: string
  /** Kosten aller Cloud-Läufe dieser Aufgabe laut SDK. */
  costUsd?: number
  /** Letzte Fehlermeldung beim Abgleich (offline, ssh), nur Anzeige. */
  error?: string
  /** Aufgabenordner auf dem Server ist gelöscht. */
  cleaned?: boolean
  /** Stand, den der Runner selbst auf GitHub gepusht hat. */
  pushedHead?: string
  /** Ende des letzten Jobs mit Fehler oder Abbruch (ISO), für das Aufräumen nach 7 Tagen. */
  endedAt?: string
  /** Teilkosten eines gescheiterten oder abgebrochenen Jobs sind gebucht. */
  booked?: string
}

/** Verbrauch eines Jobs, der nicht fertig wurde (Fehler, Abbruch, Zeitüberschreitung). costUsd 0 = unbekannt, aus den Token schätzen. */
export interface RemotePartial {
  costUsd: number
  tokens: number
  usage: { model: string; inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number; costUsd: number }[]
}

/** Erste Zeile auf stdin bei „runner start“, danach folgen bundleBytes Bytes Git-Bundle. */
export interface RemoteJob {
  /** Job-ID: Kleinbuchstaben, Ziffern, Bindestrich. */
  id: string
  /** Aufgabenordner auf dem Server (tasks/<taskKey>/repo), gleich für alle Jobs einer Aufgabe. */
  taskKey: string
  /** Lokaler Arbeits-Branch, auf dem Server gleich benannt. */
  branch: string
  /** Stand, auf dem der Job beginnt. Das Rück-Bundle enthält baseSha..HEAD. */
  baseSha: string
  /** 0 = kein Bundle, der Server hat baseSha schon. */
  bundleBytes: number
  /** full = Bundle mit ganzer Historie des Branches, sonst nur der Zuwachs seit dem Server-Stand. */
  full: boolean
  model: string
  systemPrompt: string
  prompt: string
  /** Sitzung, die fortgesetzt wird (Nachbesserung). */
  resume?: string
  maxBudgetUsd: number
  maxTurns: number
  /** „Für dieses Projekt immer erlauben“ des Projekts, exakte Befehlstexte. */
  allowedCommands: string[]
  /** Automatik-Modus: Test-, Analyse- und Installationsbefehle laufen ohne Nachfrage. */
  autoApprove: boolean
  /** Probelauf: leeres Repo, kein Bundle. */
  probe?: boolean
  /** Name und E-Mail für Commits auf dem Server (aus der lokalen Arbeitskopie). */
  author?: { name: string; email: string }
  /**
   * Am Ende den Arbeits-Branch selbst pushen (nur mit GitHub-Token auf dem Server und nur, wenn das Projekt
   * die Einwilligung zum Pushen ohne Klick hat). Der Runner pusht, nie der Agent; nie der Zielbranch, nie mit Force.
   */
  pushBranch?: boolean
  /** Ziel des Pushs: https://github.com/<owner>/<repo>.git (oder ein absoluter Pfad, nur für Tests). */
  pushUrl?: string
}

/** Ergebnis eines fertigen Jobs in status.json. */
export interface RemoteJobResult {
  text: string
  sessionId?: string
  costUsd: number
  tokens: number
  stopped?: 'budget'
  /** Anzahl neuer Commits seit baseSha. */
  commits: number
  head?: string
  usage?: { model: string; inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number; costUsd: number }[]
  /** Der Runner hat den Arbeits-Branch gepusht (Stand head). */
  pushed?: boolean
  /** Push versucht, aber gescheitert (Token entfernt). */
  pushError?: string
}

/** Inhalt von status.json eines Jobs, wie ihn „runner status“ ausgibt. */
export interface RemoteJobStatus {
  id: string
  taskKey: string
  state: RemoteJobState
  startedAt: string
  updatedAt: string
  pid?: number
  /** Prozessgruppe des Laufs, bleibt nach dem Ende stehen (Aufräumen erst, wenn nichts mehr lebt). */
  pgid?: number
  /** Letzter Herzschlag; steht in einer eigenen Datei und wird bei „status“ eingesetzt. */
  heartbeat?: string
  error?: string
  result?: RemoteJobResult
  /** Teilkosten bei Fehler, Abbruch oder Zeitüberschreitung. */
  partial?: RemotePartial
  /** Letzte Protokollzeilen (nur bei „status“). */
  tail?: string[]
}

/** Ausgabe von „runner doctor“. */
export interface RemoteDoctor {
  ok: boolean
  node: string
  nodeOk: boolean
  git: string
  gitOk: boolean
  npm: string
  freeMb: number
  diskOk: boolean
  sdk: string
  sdkOk: boolean
  token: boolean
  /** GitHub-Token für den Push des Arbeits-Branches liegt auf dem Server (optional). */
  githubToken?: boolean
  /** Heimatordner des Benutzers auf dem Server, für die Pfade im Prompt. */
  home: string
  user: string
  /** true = Runner läuft als root (nicht erlaubt). */
  root: boolean
  /** Version von bubblewrap, leer = fehlt. */
  bwrap?: string
  /** Sandbox für Bash-Befehle geht. Ohne sie laufen nur lesende und git-Befehle (kein Test, keine Installation). */
  sandbox?: boolean
  /** Warum die Sandbox nicht geht, mit Befehl zur Abhilfe. */
  sandboxProblem?: string
  problems: string[]
}

/** Stand für Verbindungen → Cloud-Server. */
export interface RemoteStatus {
  /** Ziel gespeichert (user@host[:port]), angezeigt ohne Wert. */
  target: boolean
  /** Ziel zur Anzeige, nur Benutzer und Host. */
  targetLabel?: string
  /** Öffentlicher Schlüssel für authorized_keys, leer solange keiner erzeugt ist. */
  publicKey: string
  /** Claude-Token für den Server liegt in BaxOS. */
  token: boolean
  /** Optionales GitHub-Token für den Server liegt in BaxOS. */
  githubToken: boolean
  /** Einrichtung lief durch und doctor war grün. */
  ready: boolean
  doctor?: RemoteDoctor
  /** Zeit der letzten Einrichtung oder Prüfung (ISO). */
  at?: string
  /** Laufende Aktion (Einrichtung, Probelauf …). */
  working?: string
  /** Letzte Meldung (Fehler oder Erfolg). */
  message?: string
  /**
   * Befehl, mit dem Thomas im Terminal ein Token erzeugt. „claude setup-token“ braucht ein echtes Terminal
   * (ohne TTY wartet es endlos, geprüft mit der mitgelieferten CLI), darum gibt es keinen Knopf, nur das Einfügefeld.
   */
  tokenCommand: string
  /** Ergebnis des letzten Probelaufs. */
  probe?: { state: RemoteJobState | 'gestartet'; text?: string; costUsd?: number; at: string }
  /** Fingerabdruck des Servers. confirmed = false: wartet auf Bestätigung durch Thomas, vorher geht nichts hin. */
  hostKey?: { fingerprints: { bits: string; fingerprint: string; type: string }[]; confirmed: boolean }
  /** Befehl, der auf dem Server den echten Fingerabdruck zeigt. */
  hostKeyCommand: string
}

export interface RemoteApi {
  remoteStatus(): Promise<RemoteStatus>
  /** Ziel speichern (user@host oder user@host:port). Gibt Fehlersatz oder '' zurück. */
  remoteSetTarget(target: string): Promise<string>
  /** Claude-Token für den Server speichern (leer = löschen). */
  remoteSetToken(token: string): Promise<string>
  /** Optionales GitHub-Token für den Push vom Server (leer = löschen, auch auf dem Server). */
  remoteSetGithubToken(token: string): Promise<string>
  /** Schlüssel erzeugen (falls nötig) und den öffentlichen Teil liefern. */
  remoteKey(): Promise<string>
  /** Einrichtung: Node prüfen, Runner hochladen, SDK installieren, Token schreiben, doctor. */
  remoteSetup(): Promise<string>
  remoteDoctor(): Promise<string>
  remoteProbe(): Promise<string>
  /** Trennen: Token und Runner auf dem Server löschen, lokal Ziel, Token und Schlüssel vergessen. */
  remoteDisconnect(): Promise<string>
  /** Cloud-Aufgabe abbrechen (Job auf dem Server beenden, Aufgabe verwerfen). */
  remoteCancel(taskId: string): Promise<string>
  /** Jetzt abgleichen statt in 30 Sekunden. */
  remotePoll(): Promise<void>
  /** Fingerabdruck des Servers bestätigen (true) oder verwerfen (false). */
  remoteConfirmHost(ok: boolean): Promise<string>
  /** Aufgabenordner und Jobs auf dem Server löschen, die zu keiner laufenden Cloud-Aufgabe gehören. */
  remotePrune(): Promise<string>
  onRemoteChanged(cb: () => void): () => void
}

/** Gültige Job-ID und Aufgaben-Schlüssel: keine Shell-Zeichen, keine Pfade. */
export const REMOTE_ID = /^[a-z0-9][a-z0-9-]{2,63}$/
